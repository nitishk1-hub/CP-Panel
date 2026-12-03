import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {EventEmitter} from 'node:events';
import {parseToolCall, runAgentStream} from '../src/ai-agent.mjs';

test('parseToolCall parses inline, fenced, and rejects non-tool text', () => {
  assert.deepEqual(parseToolCall('TOOL_CALL: {"tool":"vm_exec","command":"id"}'), {tool: 'vm_exec', command: 'id'});
  assert.deepEqual(
    parseToolCall('Thinking...\nTOOL_CALL:\n```json\n{"tool":"browse","url":"https://example.com"}\n```'),
    {tool: 'browse', url: 'https://example.com'}
  );
  assert.equal(parseToolCall('Just a normal answer'), null);
});

test('runAgentStream executes multi-step tools and trips duplicate-call circuit breaker', async () => {
  let turn = 0;
  const mockLlm = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      turn++;
      if (payload.stream) {
        res.writeHead(200, {'Content-Type': 'text/event-stream'});
        res.write('data: {"choices":[{"delta":{"content":"Final verified report."}}]}\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      // Turn 1: call vm_exec; Turn 2: repeat exact same call -> circuit breaker should stop loop!
      res.end(JSON.stringify({
        choices: [{message: {content: 'TOOL_CALL: {"tool":"vm_exec","command":"uname -a"}'}}]
      }));
    });
  });
  await new Promise(r => mockLlm.listen(0, '127.0.0.1', r));
  const gwUrl = `http://127.0.0.1:${mockLlm.address().port}`;

  let vmCalls = 0;
  const sandbox = {
    async vmExec({command}) {
      vmCalls++;
      return {ok: true, exit_code: 0, stdout: `Linux cp-ai-vm (${command})`, stderr: '', elapsed_ms: 12};
    }
  };
  const knowledge = {async searchHybrid() { return {hits: [], context: ''}; }};

  const req = new EventEmitter();
  const written = [];
  const res = Object.assign(new EventEmitter(), {
    destroyed: false,
    writableEnded: false,
    writeHead() {},
    write(chunk) { written.push(String(chunk)); },
    end() { this.writableEnded = true; }
  });

  try {
    await runAgentStream({
      req,
      res,
      sandbox,
      knowledge,
      gatewayUrl: gwUrl,
      mgmtTokenPath: '/nonexistent/token',
      body: {model: 'cp-lgb-coder', maxSteps: 5, messages: [{role: 'user', content: 'check kernel'}]}
    });
    assert.equal(vmCalls, 1, 'Circuit breaker should prevent duplicate tool execution');
    const out = written.join('');
    assert(out.includes('Duplicate tool call avoided'));
    assert(out.includes('Final verified report.'));
    assert(out.includes('[DONE]'));
  } finally {
    mockLlm.closeAllConnections();
    await new Promise(r => mockLlm.close(r));
  }
});
