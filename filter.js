const fs=require('fs');
const FILE=__dirname+'/hidden.json';
let hidden={}; try{hidden=JSON.parse(fs.readFileSync(FILE))}catch{}
// add one banned word per line to words.txt
const banned=text=>{let words=[];try{words=fs.readFileSync(__dirname+'/words.txt','utf8').split('\n').map(w=>w.trim().toLowerCase()).filter(Boolean)}catch{}
 const t=' '+String(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu,' ')+' ';return words.some(w=>t.includes(' '+w+' '))};
const hide=(mid,report)=>{if(report)hidden[mid]=report;else delete hidden[mid];fs.writeFileSync(FILE,JSON.stringify(hidden))};
module.exports={hidden,hide,banned};
