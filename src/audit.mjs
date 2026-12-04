import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
const GENESIS='cp-audit-genesis';
function recordHash(record,prev){const copy={...record};delete copy.hash;return crypto.createHash('sha256').update(prev+'\n'+JSON.stringify(copy)).digest('hex');}
export function createAudit({dataDir,maxBytes=4*1024*1024,retained=3,readBytes=256*1024}={}){
 const file=path.join(dataDir,'audit.jsonl');let queue=Promise.resolve();let chainHead=null;let chainLoaded=false;
 async function safeFile(name){const st=await fs.lstat(name).catch(e=>{if(e.code==='ENOENT')return null;throw e;});if(st&&(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.uid!==process.getuid?.()||(st.mode&0o077)))throw Error('Audit file ownership or permissions are unsafe');return st;}
 // Seed the chain head from the last valid record of a file (used after startup and rotation).
 async function loadChainHead(fromFile=file){if(chainLoaded)return;chainLoaded=true;try{const st=await fs.lstat(fromFile);if(!st.isFile())return;const fd=await fs.open(fromFile,'r');try{const start=Math.max(0,st.size-readBytes),buffer=Buffer.alloc(Math.min(st.size,readBytes));const {bytesRead}=await fd.read(buffer,0,buffer.length,start);const lines=buffer.subarray(0,bytesRead).toString('utf8').split('\n').filter(Boolean);for(let i=lines.length-1;i>=0;i--){try{const rec=JSON.parse(lines[i]);if(rec&&typeof rec.hash==='string'){chainHead=rec.hash;return;}}catch{}}}finally{await fd.close();}}catch{}}
 async function tail(limit=100){await queue;const st=await safeFile(file);if(!st)return [];const fd=await fs.open(file,'r');try{const start=Math.max(0,st.size-readBytes),buffer=Buffer.alloc(Math.min(st.size,readBytes));const {bytesRead}=await fd.read(buffer,0,buffer.length,start);const lines=buffer.subarray(0,bytesRead).toString('utf8').split('\n');if(start)lines.shift();return lines.filter(Boolean).slice(-Math.min(100,limit)).flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}});}finally{await fd.close();}}
 function write(action,actor,details={}){const next=queue.then(async()=>{await loadChainHead();await fs.mkdir(dataDir,{recursive:true,mode:0o700});const st=await safeFile(file);if(st&&st.size>=maxBytes){for(let i=retained;i>=1;i--){const from=i===1?file:file+'.'+(i-1),to=file+'.'+i;await safeFile(from);await safeFile(to);if(i===retained)await fs.rm(to,{force:true});await fs.rename(from,to).catch(e=>{if(e.code!=='ENOENT')throw e;});}
  // Continue the chain across rotation: seed from the tail of the rotated file.
  chainHead=null;chainLoaded=false;await loadChainHead(file+'.1');}
  const record={time:new Date().toISOString(),actor:String(actor).slice(0,200),action:String(action).slice(0,200),prev:chainHead||GENESIS};for(const key of ['target','outcome','requestId','ip'])if(typeof details[key]==='string')record[key]=details[key].replace(/[\x00-\x1f]/g,' ').slice(0,200);record.hash=recordHash(record,record.prev);chainHead=record.hash;await fs.appendFile(file,JSON.stringify(record)+'\n',{mode:0o600});});queue=next.catch(()=>{});return next;}
 // Verify the hash chain across every retained audit file, oldest first.
 // Each record embeds the hash of its predecessor, so records remain verifiable
 // even after older files are pruned by rotation. Consecutive surviving records
 // are additionally link-checked, which catches tampering with the newest record.
 async function verify(){const ordered=[];for(let i=retained;i>=1;i--)ordered.push(file+'.'+i);ordered.push(file);let checked=0,roots=0;let prevRec=null;let havePrevFile=false;for(const name of ordered){let st;try{st=await safeFile(name);}catch{return {ok:false,checked,brokenAt:checked,reason:'unsafe audit file'};}if(!st){havePrevFile=false;continue;}const content=await fs.readFile(name,'utf8');let first=true;for(const line of content.split('\n')){if(!line.trim())continue;let rec;try{rec=JSON.parse(line);}catch{return {ok:false,checked,brokenAt:checked,reason:'unparsable line'};}
  if(typeof rec.hash!=='string'||typeof rec.prev!=='string')return {ok:false,checked,brokenAt:checked,reason:'missing chain fields'};
  if(rec.hash!==recordHash(rec,rec.prev))return {ok:false,checked,brokenAt:checked,reason:'hash mismatch'};
  if(prevRec&&rec.prev!==prevRec.hash)return {ok:false,checked,brokenAt:checked,reason:'broken chain link'};
  if(first&&!havePrevFile)roots++;
  prevRec=rec;first=false;checked++;}
  havePrevFile=true;}
 return {ok:true,checked,roots};}
 return {write,tail,verify,close:()=>queue};
}
