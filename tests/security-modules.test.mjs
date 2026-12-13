import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createWAF,validateWAF} from '../src/waf.mjs';
const route={domain:'app.example.com',upstream:'http://127.0.0.1:28555'};
const fixture=async()=>fs.mkdtemp('/tmp/panel-security-unit-');
test('WAF rejects external upstreams, config injection, duplicate domains and gateway loops',()=>{
 for(const upstream of ['https://127.0.0.1:80','http://example.com:80','http://127.0.0.1:18180','http://user:pass@localhost:9000','http://localhost:9000/private'])assert.throws(()=>validateWAF({sites:[{...route,upstream}]}));
 for(const domain of ['example.com; return 200;','UPPER.example.com','*.example.com'])assert.throws(()=>validateWAF({sites:[{...route,domain}]}));
 assert.throws(()=>validateWAF({sites:[route,route]}));
 assert.equal(validateWAF({sites:[route]}).mode,'DetectionOnly');
});
test('WAF failed configuration validation restores previous routes without updating revision',async()=>{
 const dir=await fixture();let running=false;const id='a'.repeat(64);let w;
 const read=async a=>({stdout:a[0]==='ps'?(running?id:''):a[0]==='inspect'?JSON.stringify([{Id:id,Config:{Labels:{'org.server-panel.security':'waf','org.server-panel.directory':path.join(dir,'waf')}},State:{Running:true,Status:'running'}}]):a[0]==='exec'&&a.includes('-t')?(()=>{throw Error('invalid nginx configuration');})():''});
 try{w=createWAF({dataDir:dir,read});const c=await w.prepare({port:28300,sites:[route]});const file=path.join(dir,'waf/default.conf.template'),before=await fs.readFile(file);running=true;await assert.rejects(w.setRoutes({revision:c.revision,sites:[{...route,domain:'other.example.com'}]}),/invalid nginx/);assert.deepEqual(await fs.readFile(file),before);assert.equal((await w.service.config()).revision,c.revision);}finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('Removed Vault endpoints remain unavailable',async()=>{const {createPanel}=await import('../src/server.mjs');const dir=await fs.mkdtemp('/tmp/panel-security-api-');let panel;try{panel=await createPanel({dataDir:dir,port:0,automaticVerification:false});const credentials=panel.initialCredentials;await new Promise(r=>panel.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+panel.server.address().port;const post=(url,data={},headers={})=>fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json','X-Panel-Intent':'manage',...headers},body:JSON.stringify(data)});const login=await (await post('/api/login',{username:credentials.username,password:credentials.password})).json();const a={Authorization:'Bearer '+login.token};await post('/api/account/password',{currentPassword:credentials.password,newPassword:'AdminApiTesting9!'},a);const signed=await (await post('/api/login',{username:'admin',password:'AdminApiTesting9!'})).json();const admin={Authorization:'Bearer '+signed.token};for(const ep of ['status','config','secrets','deploy']){const r=await fetch(base+'/api/operations/vault/'+ep,{headers:admin});assert.equal(r.status,404);} }finally{if(panel){panel.server.closeAllConnections();await new Promise(r=>panel.server.close(r));}await fs.rm(dir,{recursive:true,force:true});}});
