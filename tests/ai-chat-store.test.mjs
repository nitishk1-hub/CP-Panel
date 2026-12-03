import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAiChatStore} from '../src/ai-chat-store.mjs';

test('createAiChatStore enforces per-user isolation, search, import, and cascade deletes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-chat-store-'));
  const store = createAiChatStore({dataDir: dir});
  try {
    const saved = store.saveThreadMessages('alice', 't_alpha', {
      title: 'Nmap audit',
      model: 'cp-lgb-deep',
      messages: [
        {role: 'user', content: 'scan port 443'},
        {role: 'assistant', content: 'nmap -p 443', model: 'cp-lgb-deep', agentSteps: [{step: 1, tool: 'vm_exec', status: 'done'}]}
      ]
    });
    assert.equal(saved.id, 't_alpha');
    assert.equal(saved.messages.length, 2);
    assert.equal(saved.messages[1].agentSteps[0].tool, 'vm_exec');

    // Cross-user isolation: bob cannot read, overwrite, or delete alice's thread
    assert.equal(store.getThread('bob', 't_alpha'), null);
    assert.equal(store.listThreads('bob').length, 0);
    assert.throws(() => store.saveThreadMessages('bob', 't_alpha', {title: 'hijack', messages: []}), /another user/i);
    assert.deepEqual(store.deleteThread('bob', 't_alpha'), {deleted: false});

    // Search & import
    assert.equal(store.listThreads('alice', 'nmap').length, 1);
    assert.equal(store.listThreads('alice', 'nomatch').length, 0);
    const imp = store.importThreads('bob', [{id: 't_bob1', title: 'Imported', messages: [{role: 'user', content: 'hi'}]}]);
    assert.equal(imp.imported, 1);
    assert.equal(store.listThreads('bob').length, 1);

    // Owner delete succeeds
    assert.deepEqual(store.deleteThread('alice', 't_alpha'), {deleted: true});
    assert.equal(store.getThread('alice', 't_alpha'), null);
  } finally {
    store.close();
    await fs.rm(dir, {recursive: true, force: true});
  }
});
