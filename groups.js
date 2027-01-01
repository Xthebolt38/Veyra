const crypto=require('crypto'),{db,Q,hash}=require('./db');
const push=require('./push'), typing=new Map(), safe=require('./filter');
module.exports=(api,{fail,strict,card,people,blockedSet,byName,openDm,dmId})=>{
 const member=async(req,res,next)=>{
  const id=req.params.id, m=await db.get('members',hash(id,req.user.id)), g=m&&await db.get('groups',id);
  if(!g) return fail(res,'You are not a member',403);
  req.group=g; req.role=g.owner_id===req.user.id?'owner':m.role; next();
 };
 const staff=(req,res,next)=>req.role==='member'?fail(res,'Admins only',403):next();
 const owner=(req,res,next)=>req.role==='owner'?next():fail(res,'Owner only',403);
 const join=(group_id,user_id,role='member')=>db.add('members',{group_id,user_id,role},hash(group_id,user_id)).catch(e=>{if(e.code!==409)throw e;return false});
 const info=b=>{const name=String(b.name||'').trim(),description=String(b.description||'');return name&&!safe.banned(name+' '+description)&&name.length<=60&&description.length<=500&&{name,description}};

 api.get('/groups',async(req,res)=>{
  const me=req.user.id;
  const rows=[...await db.list('friendships',Q.equal('requester',me)),...await db.list('friendships',Q.equal('addressee',me))].filter(f=>f.status==='accepted');
  const friends=await people(rows.map(f=>f.requester===me?f.addressee:f.requester));
  const peers=new Map(friends.map(p=>[dmId(me,p.id),p]));
  let ids=(await db.list('members',Q.equal('user_id',me))).map(m=>m.group_id);
  for(const [id,p] of peers) if(!ids.includes(id)){await openDm(me,p.id);ids.push(id);}
  ids=ids.filter(id=>!id.startsWith('dm_')||peers.has(id));
  const list=ids.length?await db.list('groups',Q.equal('$id',ids)):[], hidden=await blockedSet(me);
  const out=await Promise.all(list.map(async g=>{
   const [m]=await db.list('messages',Q.equal('group_id',g.id),Q.orderDesc('$createdAt'),Q.limit(1)), p=peers.get(g.id);
   return {id:g.id,is_world:g.is_world,name:p?p.full_name:g.name,username:p?.username,avatar_url:p?.avatar_url,online:!!p?.online,last:m&&!hidden.has(m.sender_id)&&!safe.hidden[m.id]&&!m.file&&!safe.banned(m.body||'')?(safe.banned(m.body||'')?'':m.body||'').slice(0,60):'',at:m?.created_at,from:m?.sender_id};
  }));
  res.json(out.sort((a,b)=>b.is_world-a.is_world||a.name.localeCompare(b.name)));
 });
 api.post('/groups',strict,async(req,res)=>{
  const data=info(req.body); if(!data) return fail(res,'Name up to 60 characters, description up to 500');
  const g=await db.add('groups',{...data,owner_id:req.user.id,is_world:false}), hidden=await blockedSet(req.user.id);
  await join(g.id,req.user.id,'admin');
  for(const n of String(req.body.members||'').split(',').filter(x=>x.trim()).slice(0,30)){const p=await byName(n);if(p&&!hidden.has(p.id))await join(g.id,p.id);}
  res.json(g);
 });
 api.get('/groups/:id',member,async(req,res)=>{
  const g=req.group, rows=await db.list('members',Q.equal('group_id',g.id),Q.limit(100));
  const roles=new Map(rows.map(m=>[m.user_id,m.user_id===g.owner_id?'owner':m.role]));
  res.json({...g,me:req.user.id,myRole:req.role,count:await db.count('members',Q.equal('group_id',g.id)),members:(await people([...roles.keys()])).map(p=>({...p,role:roles.get(p.id)}))});
 });
 api.get('/groups/:id/messages',member,async(req,res)=>{
  const hidden=await blockedSet(req.user.id);
  const rows=(await db.list('messages',Q.equal('group_id',req.group.id),Q.orderDesc('$createdAt'),Q.limit(60))).filter(m=>m.sender_id&&!hidden.has(m.sender_id)&&!safe.hidden[m.id]).reverse();
  const who=new Map((await people([...new Set(rows.map(m=>m.sender_id).filter(Boolean))])).map(p=>[p.id,p]));
  const now=Date.now(), active=[...(typing.get(req.group.id)||[])].filter(([u,t])=>u!==req.user.id&&!hidden.has(u)&&now-t.at<6000).map(([,t])=>t.name);
  res.json({typing:active,messages:rows.map(m=>({id:m.id,body:m.body,file:!!m.file,file_name:m.file_name,file_type:m.file_type,sender_id:m.sender_id,created_at:m.created_at,profiles:who.get(m.sender_id)}))});
 });
 api.post('/groups/:id/typing',member,async(req,res)=>{
  const p=await db.get('profiles',req.user.id);
  if(!typing.has(req.group.id)) typing.set(req.group.id,new Map());
  typing.get(req.group.id).set(req.user.id,{name:p.full_name,at:Date.now()}); res.json({});
 });
 api.post('/groups/:id/messages',member,async(req,res)=>{
  const body=String(req.body.body||'').trim();
  if(!body||body.length>4000) return fail(res,'Write 1 to 4000 characters');
  if(safe.banned(body)){
   await db.add('reports',{reporter:req.user.id,target:req.user.id,topic:'Blocked by Veyra Police',details:body.slice(0,1000),file:'',file_type:''});
   return fail(res,'Veyra Police blocked this message');
  }
  await db.add('messages',{group_id:req.group.id,sender_id:req.user.id,body});
  typing.get(req.group.id)?.delete(req.user.id);
  notify(req.group.id,req.user.id,body).catch(e=>console.error(e.message));
  res.json({});
 });
 api.delete('/groups/:id/messages/:mid',member,async(req,res)=>{
  const m=await db.get('messages',req.params.mid);
  if(!m||m.group_id!==req.group.id||(req.role==='member'&&m.sender_id!==req.user.id)) return fail(res,'Not allowed',403);
  await db.del('messages',m.id); res.json({});
 });
 api.post('/groups/:id/members',member,staff,async(req,res)=>{
  const p=await byName(req.body.username);
  if(!p||(await blockedSet(req.user.id)).has(p.id)) return fail(res,'User not found');
  await join(req.group.id,p.id); res.json({});
 });
 api.post('/groups/:id/members/:uid/:action',member,staff,async(req,res)=>{
  const {uid,action}=req.params, row=hash(req.group.id,uid), m=await db.get('members',row), boss=req.role==='owner';
  if(!m||uid===req.group.owner_id||(!boss&&m.role!=='member')) return fail(res,'Not allowed',403);
  if(action==='remove') await db.del('members',row);
  else if(boss&&(action==='promote'||action==='demote')) await db.set('members',row,{role:action==='promote'?'admin':'member'});
  else return fail(res,'Not allowed',403);
  res.json({});
 });
 api.put('/groups/:id',member,owner,async(req,res)=>{
  const data=info(req.body); if(!data) return fail(res,'Name or description is too long or empty');
  await db.set('groups',req.group.id,req.group.is_world?{description:data.description}:data); res.json({});
 });
 api.delete('/groups/:id',member,owner,async(req,res)=>{
  if(req.group.is_world) return fail(res,'World Chat cannot be deleted',403);
  for(const t of ['members','messages','invites']) await db.wipe(t,Q.equal('group_id',req.group.id));
  await db.del('groups',req.group.id); res.json({});
 });
 api.post('/groups/:id/invite',member,staff,async(req,res)=>{
  if(req.group.is_world) return fail(res,'Everyone already joins World Chat');
  const token=crypto.randomBytes(18).toString('base64url');
  await db.add('invites',{group_id:req.group.id,expires:new Date(Date.now()+7*864e5).toISOString(),uses:0,max_uses:50},hash(token));
  res.json({path:'/invite/'+token});
 });
 api.delete('/groups/:id/invite',member,staff,async(req,res)=>{await db.wipe('invites',Q.equal('group_id',req.group.id));res.json({});});
 const invite=async token=>{const i=await db.get('invites',hash(token));return i&&i.uses<i.max_uses&&new Date(i.expires)>new Date()&&i};
 const gone='This invite is no longer valid';
 api.get('/invite/:token',async(req,res)=>{
  const i=await invite(req.params.token), g=i&&await db.get('groups',i.group_id);
  if(!g) return fail(res,gone,404);
  res.json({name:g.name,description:g.description,count:await db.count('members',Q.equal('group_id',g.id))});
 });
 api.post('/invite/:token',async(req,res)=>{
  const i=await invite(req.params.token); if(!i) return fail(res,gone,404);
  if(!await db.get('members',hash(i.group_id,req.user.id))){await db.bump('invites',i.id,'uses',i.max_uses);await join(i.group_id,req.user.id);}
  res.json({id:i.group_id});
 });
 api.post('/owner',strict,async(req,res)=>{
  const code=process.env.OWNER_CODE, me=req.user.id;
  if(!code||!crypto.timingSafeEqual(Buffer.from(hash(code)),Buffer.from(hash(req.body.code)))) return fail(res,'Activation failed',403);
  // the fixed row id makes the claim atomic: only the first insert succeeds
  await db.add('audit',{actor:me,action:'owner_claimed',target:me},'owner');
  await db.set('profiles',me,{role:'owner',verified:true});
  await db.set('groups','world',{owner_id:me});
  await join('world',me); await db.set('members',hash('world',me),{role:'admin'});
  res.json({});
 });
 api.post('/platform/admins',strict,async(req,res)=>{
  if((await db.get('profiles',req.user.id)).role!=='owner') return fail(res,'Platform owner only',403);
  const p=await byName(req.body.username); if(!p||p.id===req.user.id) return fail(res,'User not found');
  const add=req.body.action==='add';
  await db.set('profiles',p.id,{role:add?'admin':'',verified:add});
  await join('world',p.id); await db.set('members',hash('world',p.id),{role:add?'admin':'member'});
  await db.add('audit',{actor:req.user.id,action:add?'admin_added':'admin_removed',target:p.id});
  res.json({});
 });
};
// push to everyone else in the chat, except people in a block with the sender
async function notify(groupId,from,text){
 const ids=(await db.list('members',Q.equal('group_id',groupId),Q.limit(500))).map(m=>m.user_id);
 const blocked=new Set([...(await db.list('blocks',Q.equal('blocker',from))).map(b=>b.blocked),...(await db.list('blocks',Q.equal('blocked',from))).map(b=>b.blocker)]);
 const p=await db.get('profiles',from), g=await db.get('groups',groupId);
 push.send(ids.filter(id=>id!==from&&!blocked.has(id)),{title:groupId.startsWith('dm_')?p.full_name:p.full_name+' · '+g.name,body:text.slice(0,120),tag:groupId,url:'/?g='+groupId});
}
module.exports.notify=notify;
