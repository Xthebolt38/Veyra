const {sdk,tables,storage,db,D}=require('./db');
const s=(k,size=64)=>['createVarcharColumn',{key:k,size,required:false}], i=k=>['createIntegerColumn',{key:k,required:false}], b=k=>['createBooleanColumn',{key:k,required:false}];
const schema={
 profiles:[s('username',24),s('full_name',80),s('bio',6000),s('avatar_url',400),s('role',8),b('verified')],
 friendships:[s('requester'),s('addressee'),s('status',8)], blocks:[s('blocker'),s('blocked')],
 groups:[s('name',60),s('description',500),s('owner_id'),b('is_world')],
 members:[s('group_id'),s('user_id'),s('role',8)], messages:[s('group_id'),s('sender_id'),s('body',4000),s('file'),s('file_name',200),s('file_type',60)],
 invites:[s('group_id'),s('expires',30),i('uses'),i('max_uses')], reports:[s('reporter'),s('target'),s('topic',80),s('details',1000),s('file'),s('file_type',60)],
 audit:[s('actor'),s('action',40),s('target')]};
const exists=p=>p.catch(e=>{if(e.code!==409)throw e});
const retry=async fn=>{for(let n=0;;n++)try{return await exists(fn())}catch(e){if(n>20)throw e;await new Promise(r=>setTimeout(r,1500))}};
(async()=>{
 await exists(tables.create({databaseId:D,name:'Veyra'}));
 for(const [t,cols] of Object.entries(schema)){
  await exists(tables.createTable({databaseId:D,tableId:t,name:t,permissions:[]}));
  for(const [fn,c] of cols) await exists(tables[fn]({databaseId:D,tableId:t,...c}));
  console.log('table',t);
 }
 const index=(t,c,type='key')=>retry(()=>tables.createIndex({databaseId:D,tableId:t,key:c,type,columns:[c]}));
 await index('profiles','username','unique');
 for(const [t,c] of [['members','group_id'],['members','user_id'],['messages','group_id']]) await index(t,c);
 await exists(storage.createBucket({bucketId:'avatars',name:'Avatars',permissions:[sdk.Permission.read(sdk.Role.any())],maximumFileSize:2097152,allowedFileExtensions:['jpg','png','webp']}));
 await exists(db.add('groups',{name:'WORLD CHAT',description:'',is_world:true},'world'));
 console.log('Appwrite is ready');
})().catch(e=>{console.error(e.message);process.exit(1)});
