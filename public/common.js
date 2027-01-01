function h(tag,props={},...kids){const e=document.createElement(tag);for(const k in props)if(props[k]!=null)e[k]=props[k];e.append(...kids.filter(Boolean));return e;}
const note=t=>{const m=document.getElementById('msg');m.textContent=t;clearTimeout(note.t);note.t=setTimeout(()=>m.textContent='',6000)};
const run=fn=>async e=>{e?.preventDefault();try{await fn(e)}catch(x){note(x.message)}};
async function api(path,method='GET',body){
 const file=body instanceof Blob;
 const r=await fetch('/api'+path,{method,body:file?body:body&&JSON.stringify(body),headers:body?{'Content-Type':file?body.type:'application/json'}:{}});
 const d=await r.json().catch(()=>({}));
 if(r.ok)return d;
 if(r.status===401&&document.body.dataset.nav)location.href=store('welcomed')?'/login.html':'/welcome.html';
 throw new Error(r.status===429?'Too many tries. Please wait 15 minutes.':d.error||'Something went wrong ('+r.status+')');
}
const submit=(id,fn)=>{const f=document.getElementById(id);f.onsubmit=run(async()=>{const b=f.querySelector('button');b.disabled=true;try{await fn(Object.fromEntries(new FormData(f)))}finally{b.disabled=false}})};
const input=(name,label,type='text',p={})=>h('label',{},label,h('input',{name,type,required:true,...p}));
const form=(label,fields,send)=>h('form',{onsubmit:run(e=>send(Object.fromEntries(new FormData(e.target))))},...fields,h('button',{textContent:label}));
const btn=(t,fn,cls)=>h('button',{type:'button',textContent:t,className:cls,onclick:run(fn)});
const box=(title,...kids)=>h('section',{className:'card'},h('h2',{textContent:title}),...kids);
const pic=u=>u.avatar_url?h('img',{className:'av',src:u.avatar_url,alt:''}):h('span',{className:'av',textContent:(u.full_name||'?')[0].toUpperCase()});
const badge=u=>u.owner?h('i',{textContent:' 🔹',title:'Owner'}):u.verified&&h('i',{textContent:' ✔\uFE0E',title:'Verified'});
const dot=(el,on)=>on?h('span',{className:'dot',title:'Online'},el):el;
const person=u=>h('a',{className:'item',href:'/profile.html?u='+u.username},dot(pic(u),u.online),h('span',{},h('b',{},u.full_name,badge(u)),h('small',{textContent:'@'+u.username})));
function store(k,v){try{if(v===undefined)return localStorage[k];localStorage[k]=v}catch{}}
async function alerts(){
 const [m,groups]=await Promise.all([api('/me'),api('/groups')]),owner=!!m.profile.role;
 return {owner,requests:m.requests,unread:groups.filter(g=>g.at&&g.from!==m.profile.id&&g.last&&g.at>(store('seen:'+g.id)||'')),reports:owner?await api('/reports'):[]};
}
async function enablePush(){
 const reg=await navigator.serviceWorker.ready,{key}=await api('/push/key');
 const s=await reg.pushManager.getSubscription()||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
 await api('/push/subscribe','POST',s.toJSON());store('push','1');
}
function sheet(options){const close=()=>el.remove(),el=h('div',{className:'sheet',onclick:e=>{if(e.target===el)close()}},h('div',{className:'card'},...options.map(([t,fn])=>btn(t,async()=>{close();await fn()})),btn('Cancel',close,'chip')));document.body.append(el)}
function longPress(el,fn){let t;const stop=()=>clearTimeout(t);el.onpointerdown=()=>{t=setTimeout(fn,500)};el.onpointerup=el.onpointerleave=el.onpointercancel=el.onpointermove=stop;el.oncontextmenu=e=>e.preventDefault()}
try{const a=localStorage.accent;if(a){const s=document.documentElement.style,n=parseInt(a.slice(1),16);s.setProperty('--a',a);s.setProperty('--on',((n>>16)*299+((n>>8)&255)*587+(n&255)*114)/1000>140?'#111':'#fff')}}catch{}
try{const d=document.documentElement.dataset;d.look=localStorage.look||'m3';if(localStorage.theme&&localStorage.theme!=='auto')d.theme=localStorage.theme}catch{}
if(document.body.dataset.nav){
 const ICON={Chats:'M4 4h16v12H9l-5 4z',Friends:'M9 11a4 4 0 100-8 4 4 0 000 8zm-7 9c0-6 14-6 14 0zm14-9a3 3 0 000-6m2 9c3 1 4 3 4 6',Alerts:'M6 16v-5a6 6 0 0112 0v5l2 2H4zm4 5h4',Settings:'M4 7h16M4 17h16M9 4v6m6 4v6'};
 const link=(href,text,more=[])=>{const a=h('a',{href,className:[href,...more].includes(location.pathname)?'on':''});a.innerHTML=`<svg viewBox="0 0 24 24"><path d="${ICON[text]}"/></svg>`;a.append(text);return a};
 const count=h('span',{className:'count',hidden:true}),bell=link('/notifications.html','Alerts');bell.append(count);
 document.body.append(h('nav',{},link('/','Chats',['/index.html','/group.html']),link('/friends.html','Friends'),bell,link('/settings.html','Settings',['/profile.html','/password.html','/theme.html','/about.html'])));
 navigator.serviceWorker?.register('/sw.js');
 const check=async()=>{const n=await alerts(),keys=[...n.requests.map(u=>['r'+u.id,'Friend request from '+u.full_name]),...n.unread.map(g=>[g.id+g.at,g.name+': '+g.last]),...n.reports.map(r=>[r.id,'Veyra Police report: '+r.topic])];
  count.textContent=keys.length;count.hidden=!keys.length;
  const old=JSON.parse(store('told')||'[]'),fresh=keys.filter(k=>!old.includes(k[0]));store('told',JSON.stringify(keys.map(k=>k[0])));
  if(fresh.length&&!store('push')&&window.Notification?.permission==='granted'){const sw=await navigator.serviceWorker.ready;for(const [tag,body] of fresh.slice(0,3))sw.showNotification('Veyra',{body,tag})}};
 if(store('push')&&window.Notification?.permission==='granted')enablePush().catch(()=>{});
 check().catch(()=>{});setInterval(()=>check().catch(()=>{}),15000);
 const ping=()=>{if(!document.hidden)api('/ping').catch(()=>{})};ping();setInterval(ping,25000);document.addEventListener('visibilitychange',ping);
}
