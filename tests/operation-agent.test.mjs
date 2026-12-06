import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createOperationAgentServer, callOperationAgent, createReadOnlyCommandRegistry} from '../src/operation-agent.mjs';

test('operation agent serves typed read-only commands over unix socket', async (t) => {
  const dir = await fs.mkdtemp('/tmp/op-agent-');
  const socketPath = path.join(dir, 'agent.sock');
  const calls = [];
  const srv = createOperationAgentServer({
    socketPath,
    handlers: {
      ...createReadOnlyCommandRegistry({
        metrics: async () => ({ok: true, cpu: 1}),
        dockerSnapshot: async (p) => ({ok: true, p}),
      }),
    },
    audit: async (name, meta) => calls.push({name, meta}),
  });
  await srv.start();
  t.after(async () => { await srv.close(); await fs.rm(dir, {recursive: true, force: true}); });

  const r1 = await callOperationAgent({socketPath, name: 'metrics.read', actor: 'tester'});
  assert.deepEqual(r1, {ok: true, cpu: 1});
  const r2 = await callOperationAgent({socketPath, name: 'docker.snapshot.read', payload: {fast: true}, actor: 'tester'});
  assert.deepEqual(r2, {ok: true, p: {fast: true}});
  assert.equal(calls.length, 2);
  assert.equal(calls[0].name, 'op_agent.rpc.metrics.read');

  await assert.rejects(() => callOperationAgent({socketPath, name: 'nope'}), /unknown_command/);
});
