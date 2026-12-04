import test from 'node:test';
import assert from 'node:assert/strict';
import {runVmOperations} from '../src/vm-operations.mjs';

test('VM operations return real outputs in selection order and reject an invalid batch before execution', async () => {
  const calls = [];
  const sandbox = {vmExec: async ({command}) => {calls.push(command); return {ok:true, stdout:String(calls.length)};}};
  const run = reply => runVmOperations({sandbox, select: async () => reply});
  assert.equal(await run('["disk","unknown"]'), null);
  assert.equal(await run('["memory","clock","memory"]'), 'memory\n1\n\nclock\n2');
  assert.deepEqual(calls, ['free -h','date -Is']);
});
