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

test('a remote version scan in the automatic chat workflow never falls back to local inventory', async () => {
  const {handleAiEngineRoutes} = await import('../src/routes/ai-engine-routes.mjs');
  for (const autoExecute of [true,false]) {
    let output;
    await handleAiEngineRoutes({
      url:new URL('http://localhost/api/ai-engine/chat'), req:{method:'POST'},
      user:{role:'ai-user',username:'test'}, res:{writeHead(){},end(s){output=s;}},
      body:async () => ({autoExecute, messages:[{role:'user',content:'Run a fast nmap version scan on scanme.nmap.org inside the KVM VM, inspect open services, and output a concise risk assessment table.'}]})
    });
    assert.match(output,/No scan ran/);
  }
});

test('agent mode executes scan and VM task prompts through the agent loop', async () => {
  const {handleAiEngineRoutes} = await import('../src/routes/ai-engine-routes.mjs');
  const prompts = [
    'Run a fast nmap version scan on scanme.nmap.org inside the KVM VM, inspect open services, and output a concise risk assessment table.',
    'Install nginx inside the KVM VM and confirm the service is running.'
  ];
  for (const content of prompts) {
    let seen = null;
    const res = {writeHead(){},end(){},setTimeout(){}};
    await handleAiEngineRoutes({
      url:new URL('http://localhost/api/ai-engine/agent'), req:{method:'POST',setTimeout(){}},
      user:{role:'ai-user',username:'test'}, res,
      body:async () => ({messages:[{role:'user',content}]}),
      agentRunner:async ({body}) => {seen=body.messages.at(-1).content;res.end();}
    });
    assert.equal(seen, content);
  }
});
