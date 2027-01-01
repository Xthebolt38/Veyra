const fs=require('fs'),webpush=require('web-push');
const KEYS=__dirname+'/vapid.json', SUBS=__dirname+'/subs.json';
const read=(f,d)=>{try{return JSON.parse(fs.readFileSync(f))}catch{return d}};
// keys are created once and kept on this device, so .env stays untouched
let keys=read(KEYS); if(!keys){keys=webpush.generateVAPIDKeys();fs.writeFileSync(KEYS,JSON.stringify(keys),{mode:0o600});}
webpush.setVapidDetails('mailto:businessbd07@gmail.com',keys.publicKey,keys.privateKey);
const subs=read(SUBS,{}), save=()=>fs.writeFileSync(SUBS,JSON.stringify(subs),{mode:0o600});
const HOSTS=/(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
function add(user,sub){
 let u; try{u=new URL(sub.endpoint)}catch{return false}
 if(u.protocol!=='https:'||!HOSTS.test(u.hostname)||!sub.keys) return false;
 subs[sub.endpoint]={user,sub:{endpoint:sub.endpoint,keys:sub.keys}}; save(); return true;
}
function drop(user){for(const k in subs) if(subs[k].user===user) delete subs[k]; save();}
function send(ids,data){
 const to=new Set(ids);
 for(const [k,v] of Object.entries(subs)) if(to.has(v.user))
  webpush.sendNotification(v.sub,JSON.stringify(data),{TTL:86400}).catch(e=>{if(e.statusCode===404||e.statusCode===410){delete subs[k];save();}else console.error('Push:',e.message);});
}
module.exports={key:keys.publicKey,add,drop,send};
