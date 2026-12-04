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

test('automatic requests validate all selections, return observed outputs and stop after a failed action', async () => {
  const {automaticResult} = await import('../src/vm-operations.mjs');
  let calls = 0;
  const run = plan => automaticResult({question:'test', signal:new AbortController().signal,
    host:async () => {calls++;throw Error('offline');},
    attachments:[{name:'lines.txt',content:'b\na\nb\n'}], select:async () => JSON.stringify(plan)});
  assert.match(await run(['host.metrics','unavailable']), /No action ran/);
  assert.equal(calls,0);
  assert.equal(await run(['attachment.countLines','host.metrics','attachment.sha256']), 'attachment.countLines\nlines.txt\n3\n\nhost.metrics failed: offline');
  assert.equal(calls,1);
  assert.equal(await run(['answer']),null);
});
