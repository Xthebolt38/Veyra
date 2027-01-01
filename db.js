require('dotenv').config();
const sdk=require('node-appwrite'),crypto=require('crypto');
const {APPWRITE_ENDPOINT:endpoint,APPWRITE_PROJECT_ID:project,APPWRITE_API_KEY:key}=process.env;
const client=()=>new sdk.Client().setEndpoint(endpoint).setProject(project);
const admin=client().setKey(key), tables=new sdk.TablesDB(admin), D='veyra', Q=sdk.Query;
const at=(tableId,rowId)=>({databaseId:D,tableId,rowId});
const miss=e=>{if(e.code!==404)throw e;return null};
const out=r=>r&&({...r,id:r.$id,created_at:r.$createdAt});
const db={
 get:(t,id)=>tables.getRow(at(t,id)).then(out,miss),
 list:async(t,...queries)=>(await tables.listRows({databaseId:D,tableId:t,queries:[...queries,...(queries.some(q=>q.includes('"limit"'))?[]:[Q.limit(100)])]})).rows.map(out),
 count:async(t,...queries)=>(await tables.listRows({databaseId:D,tableId:t,queries:[...queries,Q.limit(1)]})).total,
 add:(t,data,id=sdk.ID.unique())=>tables.createRow({...at(t,id),data}).then(out),
 set:(t,id,data)=>tables.updateRow({...at(t,id),data}),
 del:(t,id)=>tables.deleteRow(at(t,id)).catch(miss),
 wipe:(t,...queries)=>tables.deleteRows({databaseId:D,tableId:t,queries}),
 bump:(t,id,column,max)=>tables.incrementRowColumn({...at(t,id),column,value:1,max})
};
const hash=(...v)=>crypto.createHash('sha256').update(v.join(':')).digest('hex').slice(0,36);
module.exports={sdk,admin,client,tables,db,Q,D,hash,endpoint,project,users:new sdk.Users(admin),storage:new sdk.Storage(admin)};
