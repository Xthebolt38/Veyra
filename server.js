
const {sdk,client,db,Q,hash,endpoint,project,users,storage,admin}=require('./db');
const express=require('express'),helmet=require('helmet'),rateLimit=require('express-rate-limit'),cookieParser=require('cookie-parser');

const {APP_URL='http://localhost:3000',PORT=3000}=process.env;
const push=require('./push');

const app=express();
app.set('trust proxy',1);

// Render health check
app.get('/health',(req,res)=>{
  res.status(200).json({
    status:'ok',
    app:'Veyra',
    online:true
  });
});

// Allow exactly the inline scripts that ship in public/*.html
const fs=require('fs'),crypto=require('crypto');

const scripts=fs.readdirSync(__dirname+'/public')
.filter(n=>n.endsWith('.html'))
.flatMap(n=>[
  ...fs.readFileSync(__dirname+'/public/'+n,'utf8')
  .replace(/\r/g,'')
  .matchAll(/<script>([\s\S]*?)<\/script>/g)
].map(m=>"'sha256-"+crypto.createHash('sha256').update(m[1]).digest('base64')+"'"));

app.use(helmet({
  contentSecurityPolicy:{
    directives:{
      scriptSrc:["'self'",...scripts],
      imgSrc:["'self'",new URL(endpoint).origin]
    }
  }
}));

app.use(express.json({limit:'20kb'}),cookieParser(),express.static('public'));
app.use('/api',rateLimit({windowMs:60000,limit:300}));

const strict=rateLimit({windowMs:900000,limit:20});
const fail=(res,msg,code=400)=>res.status(code).json({error:msg});

const USER=/^[a-z0-9_.]{3,24}$/;
const clean=v=>String(v||'').trim().toLowerCase();
const text=v=>String(v||'').trim();

const cookie={
  httpOnly:true,
  sameSite:'strict',
  secure:APP_URL.startsWith('https'),
  maxAge:30*864e5
};

const account=session=>new sdk.Account(session?client().setSession(session):client());
const signIn=(email,password)=>new sdk.Account(admin).createEmailPasswordSession({email,password});
const byName=async u=>(await db.list('profiles',Q.equal('username',clean(u).replace(/^@/,''))))[0];

app.get('/api/available',async(req,res)=>{
  const u=clean(req.query.u);
  res.json({ok:USER.test(u)&&u!=='veyra'&&!await byName(u)});
});

const seen=new Map();
const online=id=>Date.now()-(seen.get(id)||0)<60000;

const startSession=async(res,email,password)=>
  res.cookie('sess',(await signIn(email,password)).secret,cookie).json({});

app.post('/api/register',strict,async(req,res)=>{
  const password=String(req.body.password||'');
  const email=clean(req.body.email);
  const born=new Date(String(req.body.dob));
  const adult=new Date(born);
  adult.setFullYear(born.getFullYear()+18);

  if(!(adult<=new Date()))
    return fail(res,'Veyra is only for people aged 18 or older');

  if(!email.includes('@')||password.length<8)
    return fail(res,'Enter your email and a password of 8+ characters');

  let username=email.split('@')[0]
    .replace(/[^a-z0-9_.]/g,'').slice(0,18)||'user';

  if(await db.get('audit',hash('ban',email)))
    return fail(res,'This email is banned',403);

  if(username.length<3||username==='veyra'||
     await db.get('audit',hash('banu',username))||
     await byName(username))
    username+=Math.floor(1000+Math.random()*9000);

  const user=await users.create({
    userId:sdk.ID.unique(),
    email,
    password,
    name:username
  });

  try{
    await db.add('profiles',{
      username,
      full_name:username,
      bio:'',
      verified:false,
      role:''
    },user.$id);
  }catch(e){
    await users.delete({userId:user.$id});
    throw e;
  }

  await db.add('members',{
    group_id:'world',
    user_id:user.$id,
    role:'member'
  },hash('world',user.$id));

  await startSession(res,email,password);
});

app.post('/api/login',strict,async(req,res)=>{
  let email=clean(req.body.id);

  if(!email.includes('@')){
    const p=await byName(email);
    email=p?(await users.get({userId:p.id})).email:'';
  }

  await startSession(res,email,String(req.body.password))
    .catch(()=>fail(res,'Wrong email or password',401));
});

app.post('/api/forgot',strict,async(req,res)=>{
  await account().createRecovery({
    email:clean(req.body.email),
    url:APP_URL+'/reset.html'
  }).catch(e=>console.error(e.message));

  res.json({
    message:'If that account exists, a reset link is on its way.'
  });
});

app.post('/api/reset',strict,async(req,res)=>{
  const {userId,secret,password}=req.body;

  await account().updateRecovery({userId,secret,password});
  res.json({message:'Password changed. Log in.'});
});

const api=express.Router();

api.use(async(req,res,next)=>{
  const s=req.cookies.sess;
  const user=s&&await account(s).get().catch(()=>null);

  if(!user) return fail(res,'Please log in',401);

  req.user={id:user.$id,email:user.email};
  seen.set(user.$id,Date.now());
  next();
});

const card=p=>({
  id:p.id,
  username:p.username,
  full_name:p.full_name,
  avatar_url:p.avatar_url,
  verified:p.verified,
  owner:p.role==='owner',
  online:online(p.id)
});

api.get('/ping',(req,res)=>res.json({}));

const people=async ids=>ids.length?
  (await db.list('profiles',Q.equal('$id',ids.slice(0,100)))).map(card):[];

const blockedSet=async me=>new Set([
  ...(await db.list('blocks',Q.equal('blocker',me))).map(b=>b.blocked),
  ...(await db.list('blocks',Q.equal('blocked',me))).map(b=>b.blocker)
]);

const pairId=(a,b)=>hash(...[a,b].sort());
const dmId=(a,b)=>'dm_'+pairId(a,b).slice(0,32);
const ignore=e=>{if(e.code!==409)throw e};

const openDm=async(a,b)=>{
  const id=dmId(a,b);

  await db.add('groups',{
    name:'Direct chat',
    description:'',
    is_world:false
  },id).catch(ignore);

  for(const u of [a,b]){
    await db.add('members',{
      group_id:id,
      user_id:u,
      role:'member'
    },hash(id,u)).catch(ignore);
  }
};

const closeDm=async(a,b)=>{
  for(const u of [a,b])
    await db.del('members',hash(dmId(a,b),u));
};

api.get('/me',async(req,res)=>{
  const me=req.user.id;

  const [profile,sent,got,blocks]=await Promise.all([
    db.get('profiles',me),
    db.list('friendships',Q.equal('requester',me)),
    db.list('friendships',Q.equal('addressee',me)),
    db.list('blocks',Q.equal('blocker',me))
  ]);

  res.json({
    profile,
    requests:await people(
      got.filter(f=>f.status==='pending').map(f=>f.requester)
    ),
    friends:await people([
      ...sent.filter(f=>f.status==='accepted').map(f=>f.addressee),
      ...got.filter(f=>f.status==='accepted').map(f=>f.requester)
    ]),
    blocked:(await people(blocks.map(b=>b.blocked)))
      .map(p=>({...p,online:false}))
  });
});

api.get('/search',async(req,res)=>{
  const q=clean(req.query.q);

  if(q.length<2) return res.json([]);

  const hidden=await blockedSet(req.user.id);

  res.json(
    (await db.list('profiles',Q.startsWith('username',q),Q.limit(10)))
      .filter(p=>!hidden.has(p.id))
      .map(card)
  );
});

api.get('/users/:u',async(req,res)=>{
  const p=await byName(req.params.u);
  const me=req.user.id;

  if(!p||await db.get('blocks',hash(p.id,me)))
    return fail(res,'Profile not found',404);

  const f=await db.get('friendships',pairId(me,p.id));

  res.json({
    ...card(p),
    bio:p.bio,
    self:p.id===me,
    blocked:!!await db.get('blocks',hash(me,p.id)),
    relation:!f?'none':
      f.status==='accepted'?'friends':
      f.requester===me?'sent':'incoming'
  });
});

api.post('/users/:id/:action',async(req,res)=>{
  const me=req.user.id;
  const {id,action}=req.params;
  const pair=pairId(me,id);

  if(id===me||!await db.get('profiles',id))
    return fail(res,'User not found',404);

  if(action==='add'){
    if((await blockedSet(me)).has(id))
      return fail(res,'Not allowed',403);

    await db.add('friendships',{
      requester:me,
      addressee:id,
      status:'pending'
    },pair);

    push.send([id],{
      title:'Veyra',
      body:'New friend request',
      tag:'friends'
    });

  }else if(action==='accept'){
    if((await db.get('friendships',pair))?.addressee!==me)
      return fail(res,'No request',403);

    await db.set('friendships',pair,{status:'accepted'});
    await openDm(me,id);

  }else if(action==='remove'){
    await db.del('friendships',pair);
    await closeDm(me,id);

  }else if(action==='block'){
    await db.add('blocks',{
      blocker:me,
      blocked:id
    },hash(me,id));

    await db.del('friendships',pair);
    await closeDm(me,id);

  }else if(action==='unblock'){
    await db.del('blocks',hash(me,id));

  }else{
    return fail(res,'Unknown action',404);
  }

  res.json({});
});

api.put('/profile',async(req,res)=>{
  const bio=String(req.body.bio||'').replace(/\r/g,'');
  const username=clean(req.body.username);
  const full_name=text(req.body.full_name);

  if(!USER.test(username)||username==='veyra'||
     !full_name||full_name.length>80)
    return fail(res,'Check your name and username');

  if(bio.length>6000||bio.split('\n').length>60)
    return fail(res,'Bio is too long');

  if(await db.get('audit',hash('banu',username)))
    return fail(res,'That username is not available');

  await db.set('profiles',req.user.id,{
    bio,
    username,
    full_name
  });

  res.json({});
});

const dropAvatar=async id=>{
  const old=(await db.get('profiles',id))
    ?.avatar_url?.match(/files\/([^/]+)\/view/);

  if(old)
    await storage.deleteFile({
      bucketId:'avatars',
      fileId:old[1]
    }).catch(()=>{});
};

api.put('/avatar',
  express.raw({
    type:['image/jpeg','image/png','image/webp'],
    limit:'2mb'
  }),
  async(req,res)=>{
    if(!Buffer.isBuffer(req.body))
      return fail(res,'Use a JPG, PNG or WebP under 2 MB');

    const {InputFile}=require('node-appwrite/file');

    const ext={
      'image/jpeg':'jpg',
      'image/png':'png',
      'image/webp':'webp'
    }[req.get('content-type')];

    const f=await storage.createFile({
      bucketId:'avatars',
      fileId:sdk.ID.unique(),
      file:InputFile.fromBuffer(req.body,'avatar.'+ext)
    });

    await dropAvatar(req.user.id);

    await db.set('profiles',req.user.id,{
      avatar_url:`${endpoint}/storage/buckets/avatars/files/${f.$id}/view?project=${project}`
    });

    res.json({});
  }
);

api.put('/password',strict,async(req,res)=>{
  if(!await signIn(req.user.email,String(req.body.current)).catch(()=>null))
    return fail(res,'Current password is wrong');

  await users.updatePassword({
    userId:req.user.id,
    password:String(req.body.password)
  });

  res.json({});
});

api.post('/logout',async(req,res)=>{
  await account(req.cookies.sess)
    .deleteSession({sessionId:'current'});

  seen.delete(req.user.id);
  push.drop(req.user.id);
  res.clearCookie('sess').json({});
});

const wipeUser=async me=>{
  for(const g of await db.list('groups',Q.equal('owner_id',me))){
    for(const t of ['members','messages','invites'])
      await db.wipe(t,Q.equal('group_id',g.id));

    await db.del('groups',g.id);
  }

  for(const [t,c] of [
    ['friendships','requester'],
    ['friendships','addressee'],
    ['blocks','blocker'],
    ['blocks','blocked'],
    ['members','user_id'],
    ['messages','sender_id']
  ]){
    await db.wipe(t,Q.equal(c,me));
  }

  await dropAvatar(me);
  await db.del('profiles',me);
  await users.delete({userId:me});

  seen.delete(me);
  push.drop(me);
};

api.get('/push/key',(req,res)=>res.json({key:push.key}));

api.post('/push/subscribe',(req,res)=>
  push.add(req.user.id,req.body)?
    res.json({}):
    fail(res,'This browser cannot receive push')
);

api.delete('/account',async(req,res)=>{
  if((await db.get('profiles',req.user.id)).role==='owner')
    return fail(res,'The platform owner account cannot be deleted',403);

  await wipeUser(req.user.id);
  res.clearCookie('sess').json({});
});

require('./extra')(api,{fail,strict,card,people,wipeUser});

require('./groups')(api,{
  fail,
  strict,
  card,
  people,
  blockedSet,
  byName,
  openDm,
  dmId
});

app.use('/api',api);

app.get('/invite/:token',(req,res)=>
  res.redirect('/group.html?invite='+encodeURIComponent(req.params.token))
);

app.use((e,req,res,next)=>{
  console.error(e.message);

  fail(
    res,
    e.code===409?'Already exists':
    e.code===400||e.code===401?e.message:
    'Something went wrong',
    e.code===409?409:400
  );
});

// Start server using Render's assigned port
const server=app.listen(Number(PORT),'0.0.0.0',()=>{
  console.log('Veyra is online on port '+PORT);
});

server.requestTimeout=36e5;
