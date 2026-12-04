import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ensureStateSchema,stateSchemaVersion} from '../src/state-schema.mjs';

test('fresh data directory initializes the schema marker',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'schema-fresh-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const record=await ensureStateSchema(dir);
  assert.equal(record.schema,stateSchemaVersion);
  assert.ok(record.createdAt);
});

test('same-version marker passes through unchanged',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'schema-same-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const first=await ensureStateSchema(dir);
  const second=await ensureStateSchema(dir);
  assert.equal(second.schema,first.schema);
  assert.equal(second.migrated,undefined);
});

test('older schema version is migrated with a backup',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'schema-migrate-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  // Simulate a legacy marker from an older release.
  const file=path.join(dir,'state-schema.json');
  await fs.writeFile(file,JSON.stringify({schema:0,createdAt:'2026-01-01T00:00:00.000Z'})+'\n',{mode:0o600});
  const record=await ensureStateSchema(dir);
  assert.equal(record.schema,stateSchemaVersion);
  assert.equal(record.migrated,true);
  assert.equal(record.from,0);
  const entries=await fs.readdir(dir);
  assert.ok(entries.some(e=>e.startsWith('state-schema.json.backup-')),'migration must leave a backup');
  const saved=JSON.parse(await fs.readFile(file,'utf8'));
  assert.equal(saved.schema,stateSchemaVersion);
  assert.equal(saved.from,0);
});

test('newer schema version is refused, never downgraded',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'schema-future-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'state-schema.json');
  await fs.writeFile(file,JSON.stringify({schema:stateSchemaVersion+5,createdAt:new Date().toISOString()})+'\n',{mode:0o600});
  await assert.rejects(ensureStateSchema(dir),/no automatic downgrade/);
});
