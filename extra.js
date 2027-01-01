const fs=require('fs'),crypto=require('crypto'),{Transform}=require('stream'),{pipeline}=require('stream/promises');
const {db,Q,hash,users}=require('./db'),safe=require('./filter');
const push=require('./push');

const DIR=__dirname+'/uploads';
fs.mkdirSync(DIR,{recursive:true});

const SHOW=[
 'image/jpeg',
 'image/png',
 'image/gif',
 'image/webp',
 'video/mp4',
 'video/webm'
];

// Streams request body to disk
async function save(req,mb){
 const id=crypto.randomBytes(16).toString('hex');
 let size=0;

 const limit=new Transform({
  transform(c,e,done){
   size+=c.length;
   done(
    size>mb*1048576
     ? Object.assign(
        new Error('File is larger than '+mb+' MB'),
        {code:400}
       )
     : null,
    c
   );
  }
 });

 try{
  await pipeline(
   req,
   limit,
   fs.createWriteStream(DIR+'/'+id)
  );
 }catch(e){
  fs.rmSync(DIR+'/'+id,{force:true});
  throw e;
 }

 if(!size) fs.rmSync(DIR+'/'+id);

 return size?id:'';
}

const send=(res,file,type,name)=>{
 const show=SHOW.includes(type);

 res.sendFile(DIR+'/'+file,{
  headers:{
   'Content-Type':show?type:'application/octet-stream',
   'Content-Disposition':
    (show?'inline':'attachment')+
    "; filename*=UTF-8''"+
    encodeURIComponent(name||'file')
  }
 });
};

module.exports=(api,{fail,strict,card,people,wipeUser})=>{

 const roleOf=async id=>
  (await db.get('profiles',id))?.role||'';

 const staff=async(req,res,next)=>{
  const role=await roleOf(req.user.id);

  if(!['owner','admin'].includes(role)){
   return fail(res,'Admins only',403);
  }

  next();
 };

 const inGroup=(g,u)=>
  db.get('members',hash(g,u));

 // ==================================
 // FILE UPLOAD
 // WORLD CHAT: ADMINS AND OWNER ONLY
 // PRIVATE GROUPS: ALL MEMBERS
 // ==================================

 api.post('/groups/:id/files',strict,async(req,res)=>{

  // World Chat upload permission
  if(req.params.id==='world'){

   const role=await roleOf(req.user.id);

   if(!['owner','admin'].includes(role)){
    return fail(
     res,
     'Only Veyra admins can upload media in World Chat',
     403
    );
   }
  }

  // Filename safety filter
  if(require('./filter').banned(req.query.name)){
   return fail(
    res,
    'This file is not allowed here',
    403
   );
  }

  // Check group membership
  if(!await inGroup(req.params.id,req.user.id)){
   return fail(res,'You are not a member',403);
  }

  // Save uploaded file
  const file=await save(req,500);

  if(!file){
   return fail(res,'Empty file');
  }

  await db.add('messages',{
   group_id:req.params.id,
   sender_id:req.user.id,
   body:'',
   file,
   file_name:String(req.query.name||'file').slice(0,200),
   file_type:String(req.query.type||'').slice(0,60)
  });

  require('./groups')
   .notify(req.params.id,req.user.id,'Sent a file')
   .catch(e=>console.error(e.message));

  res.json({});
 });

 // ==================================
 // FILE VIEW
 // ==================================

 api.get('/files/:mid',async(req,res)=>{

  const m=await db.get('messages',req.params.mid);

  if(
   !m?.file||
   !await inGroup(m.group_id,req.user.id)||
   (safe.hidden[m.id]&&!await roleOf(req.user.id))
  ){
   return fail(res,'Not found',404);
  }

  send(res,m.file,m.file_type,m.file_name);
 });

 // ==================================
 // NOTIFY ADMINS
 // ==================================

 const alertStaff=async body=>
  push.send(
   (await db.list(
    'profiles',
    Q.equal('role',['owner','admin'])
   )).map(p=>p.id),
   {
    title:'Veyra Police report',
    body,
    tag:'report'
   }
  );

 // ==================================
 // HIDE MESSAGE
 // ==================================

 api.post('/hide/:mid',strict,async(req,res)=>{

  const m=await db.get('messages',req.params.mid);

  if(
   !m||
   m.sender_id===req.user.id||
   safe.hidden[m.id]||
   !await inGroup(m.group_id,req.user.id)
  ){
   return fail(res,'Not allowed',403);
  }

  const r=await db.add('reports',{
   reporter:req.user.id,
   target:m.sender_id,
   topic:'Hidden message',
   details:(m.body||m.file_name||'').slice(0,1000),
   file:m.file||'',
   file_type:m.file_type||''
  });

  safe.hide(m.id,r.id);

  await alertStaff('A message was hidden');

  res.json({});
 });

 // ==================================
 // USER REPORTS
 // ==================================

 api.post('/reports/:uid',strict,async(req,res)=>{

  const topic=String(req.query.topic||'')
   .trim().slice(0,80);

  const details=String(req.query.details||'')
   .trim().slice(0,1000);

  const type=String(req.query.type||'');

  if(
   !topic||
   req.params.uid===req.user.id||
   !await db.get('profiles',req.params.uid)
  ){
   return fail(res,'Choose a user and a topic');
  }

  if(type&&!type.startsWith('image/')){
   return fail(res,'Only an image can be attached');
  }

  const file='';

  await db.add('reports',{
   reporter:req.user.id,
   target:req.params.uid,
   topic,
   details,
   file,
   file_type:type
  });

  await alertStaff(topic);

  res.json({});
 });

 // ==================================
 // ADMIN REPORT LIST
 // ==================================

 api.get('/reports',staff,async(req,res)=>{

  const rows=await db.list(
   'reports',
   Q.orderDesc('$createdAt'),
   Q.limit(50)
  );

  const linked=new Set(Object.values(safe.hidden));

  const who=new Map(
   (await people([
    ...new Set(
     rows.flatMap(r=>[r.reporter,r.target])
    )
   ])).map(p=>[p.id,p])
  );

  res.json(rows.map(r=>({
   id:r.id,
   topic:r.topic,
   details:r.details,
   file:!!r.file,
   file_type:r.file_type,
   message:linked.has(r.id),
   reporter:who.get(r.reporter),
   target:who.get(r.target)
  })));
 });

 // ==================================
 // REPORT IMAGE
 // ==================================

 api.get('/reports/:id/image',staff,async(req,res)=>{

  const r=await db.get('reports',req.params.id);

  r?.file
   ? send(res,r.file,r.file_type,'report')
   : fail(res,'Not found',404);
 });

 // ==================================
 // DELETE REPORT
 // ==================================

 api.delete('/reports/:id',staff,async(req,res)=>{

  const r=await db.get('reports',req.params.id);

  if(!r){
   return fail(res,'Not found',404);
  }

  const mid=Object.keys(safe.hidden)
   .find(k=>safe.hidden[k]===r.id);

  const remove=req.query.remove==='1';

  if(mid&&remove){
   await db.del('messages',mid);
  }

  if(r.file&&(!mid||remove)){
   fs.rmSync(DIR+'/'+r.file,{force:true});
  }

  if(mid) safe.hide(mid);

  await db.del('reports',r.id);

  res.json({});
 });

 // ==================================
 // ADMIN MODERATION
 // ==================================

 api.post('/mod/:id/:action',async(req,res)=>{

  const {id,action}=req.params;

  const me=await db.get('profiles',req.user.id);
  const target=await db.get('profiles',id);

  if(!['owner','admin'].includes(me.role)){
   return fail(res,'Admins only',403);
  }

  if(
   !target||
   id===me.id||
   target.role==='owner'||
   (target.role==='admin'&&me.role!=='owner')
  ){
   return fail(
    res,
    'You cannot do this to that account',
    403
   );
  }

  if(action!=='ban'&&action!=='remove'){
   return fail(res,'Unknown action',404);
  }

  if(action==='ban'){

   const email=(await users.get({userId:id}))
    .email.toLowerCase();

   for(const [kind,value] of [
    ['ban',email],
    ['banu',target.username]
   ]){

    await db.add(
     'audit',
     {
      actor:me.id,
      action:kind,
      target:id
     },
     hash(kind,value)
    ).catch(e=>{
     if(e.code!==409) throw e;
    });
   }
  }

  await wipeUser(id);

  await db.add('audit',{
   actor:me.id,
   action:action+'_done',
   target:id
  });

  res.json({});
 });

};