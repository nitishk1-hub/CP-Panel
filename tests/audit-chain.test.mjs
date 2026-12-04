import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAudit} from '../src/audit.mjs';

test('audit records carry a verifiable hash chain',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'audit-chain-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const audit=createAudit({dataDir:dir});
  await audit.write('account.login','alice',{target:'/api/login',outcome:'ok',requestId:'req-1',ip:'203.0.113.5'});
  await audit.write('operation.file-edit','bob',{target:'file-1',outcome:'applied'});
  await audit.write('ai.command','carol',{target:'/api/ai/command',outcome:'requested'});
  const records=await audit.tail(10);
  assert.equal(records.length,3);
  assert.ok(records.every(r=>typeof r.hash==='string'&&r.hash.length===64));
  const verification=await audit.verify();
  assert.equal(verification.ok,true);
  assert.equal(verification.checked,3);
});

test('tampering with any record breaks the chain',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'audit-tamper-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const audit=createAudit({dataDir:dir});
  await audit.write('a','x',{});
  await audit.write('b','y',{});
  await audit.close();
  const file=path.join(dir,'audit.jsonl');
  const lines=(await fs.readFile(file,'utf8')).trim().split('\n').map(l=>JSON.parse(l));
  lines[0].actor='attacker';
  await fs.writeFile(file,lines.map(l=>JSON.stringify(l)).join('\n')+'\n');
  const fresh=createAudit({dataDir:dir});
  const result=await fresh.verify();
  assert.equal(result.ok,false);
  assert.equal(result.reason,'hash mismatch');
});

test('chain survives rotation across retained files',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'audit-rotate-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const audit=createAudit({dataDir:dir,maxBytes:2000,retained:2});
  for(let i=0;i<12;i++)await audit.write('event.'+i,'user'+i,{target:'t'+i});
  await audit.close();
  const fresh=createAudit({dataDir:dir,maxBytes:2000,retained:2});
  const result=await fresh.verify();
  assert.equal(result.ok,true,'chain must stay verifiable across rotation');
  assert.ok(result.checked>=8,'expected most records to survive rotation, got '+result.checked);
});

test('chain head persists across process restarts',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'audit-restart-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const first=createAudit({dataDir:dir});
  await first.write('before-restart','alice',{});
  await first.close();
  const second=createAudit({dataDir:dir});
  await second.write('after-restart','bob',{});
  const result=await second.verify();
  assert.equal(result.ok,true);
  const records=await second.tail(10);
  assert.equal(records.length,2);
});
