import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {EventEmitter} from 'node:events';
import {parseToolCall, runAgentStream, isActionRequest} from '../src/ai-agent.mjs';

test('parseToolCall parses inline, fenced, bare JSON, and rejects non-tool text', () => {
  assert.deepEqual(parseToolCall('TOOL_CALL: {"tool":"vm_exec","command":"id"}'), {tool: 'vm_exec', command: 'id'});
  assert.deepEqual(
    parseToolCall('Thinking...\nTOOL_CALL:\n```json\n{"tool":"browse","url":"https://example.com"}\n```'),
    {tool: 'browse', url: 'https://example.com'}
  );
  assert.deepEqual(parseToolCall('{"tool":"vm_exec","command":"uname -r"}'), {tool: 'vm_exec', command: 'uname -r'});
  assert.equal(parseToolCall('Just a normal answer'), null);
});

test('isActionRequest separates task requests from questions', () => {
  assert.equal(isActionRequest('Show available memory and disk space in the VM.'), true);
  assert.equal(isActionRequest('Run nmap against scanme.nmap.org inside the VM.'), true);
  assert.equal(isActionRequest('How do I install nginx?'), false);
  assert.equal(isActionRequest('Explain the Linux boot process.'), false);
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
        // Turn 1: call vm_exec; Turn 2: repeat exact same call -> circuit breaker should stop loop!
        const content = turn <= 2 ? 'TOOL_CALL: {"tool":"vm_exec","command":"uname -a"}' : 'Final verified report.';
        res.write(`data: ${JSON.stringify({choices: [{delta: {content}}]})}\n\n`);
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
      body: {model: 'cp-lgb-coder', maxSteps: 5, confirm: true, messages: [{role: 'user', content: 'check kernel'}]}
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

test('runAgentStream nudges an action request into tool execution', async () => {
  const replies = [
    'You should run uname -r in the VM.',
    'TOOL_CALL: {"tool":"vm_exec","command":"uname -r"}',
    'Kernel 6.8.0 from the isolated VM.'
  ];
  let turn = 0;
  const mockLlm = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const content = replies[Math.min(turn, replies.length - 1)];
      turn++;
      res.writeHead(200, {'Content-Type': 'text/event-stream'});
      res.write(`data: ${JSON.stringify({choices: [{delta: {content}}]})}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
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
      req, res, sandbox, knowledge, gatewayUrl: gwUrl,
      mgmtTokenPath: '/nonexistent/token',
      body: {model: 'cp-lgb-coder', maxSteps: 5, confirm: true, messages: [{role: 'user', content: 'check kernel'}]}
    });
    assert.equal(vmCalls, 1, 'The nudge should make the agent execute the requested command');
    const out = written.join('');
    assert(out.includes('Requesting tool execution'));
    assert(out.includes('Kernel 6.8.0'));
    assert(out.includes('[DONE]'));
  } finally {
    mockLlm.closeAllConnections();
    await new Promise(r => mockLlm.close(r));
  }
});

test('action requests require approval and return an execution plan', async () => {
  let turn = 0;
  const mockLlm = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const content = turn === 0
        ? 'TOOL_CALL: {"tool":"vm_exec","command":"uname -a"}'
        : 'Plan ready for review.';
      turn++;
      res.writeHead(200, {'Content-Type': 'text/event-stream'});
      res.write(`data: ${JSON.stringify({choices: [{delta: {content}}]})}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise(r => mockLlm.listen(0, '127.0.0.1', r));
  const gwUrl = `http://127.0.0.1:${mockLlm.address().port}`;
  let vmCalls = 0;
  const sandbox = { async vmExec() { vmCalls++; return {ok:true,exit_code:0,stdout:'x',stderr:'',elapsed_ms:1}; } };
  const knowledge = {async searchHybrid() { return {hits: [], context: ''}; }};
  const req = new EventEmitter();
  const written = [];
  const res = Object.assign(new EventEmitter(), {destroyed:false,writableEnded:false,writeHead(){},write(chunk){written.push(String(chunk));},end(){this.writableEnded=true;}});
  try {
    await runAgentStream({req,res,sandbox,knowledge,gatewayUrl:gwUrl,mgmtTokenPath:'/nonexistent/token',
      body:{model:'cp-lgb-coder',maxSteps:3,messages:[{role:'user',content:'check kernel'}]}});
    assert.equal(vmCalls, 0, 'unconfirmed action request must not execute');
    const out = written.join('');
    assert(out.includes('agent_plan'));
    assert(out.includes('approval-required'));
  } finally { mockLlm.closeAllConnections(); await new Promise(r => mockLlm.close(r)); }
});

test('dry-run plan mode previews tool calls without executing them', async () => {
  let turn = 0;
  const mockLlm = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const content = turn === 0
        ? 'TOOL_CALL: {"tool":"vm_exec","command":"rm -rf /tmp/old-builds"}'
        : 'Plan ready for review.';
      turn++;
      res.writeHead(200, {'Content-Type': 'text/event-stream'});
      res.write(`data: ${JSON.stringify({choices: [{delta: {content}}]})}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise(r => mockLlm.listen(0, '127.0.0.1', r));
  const gwUrl = `http://127.0.0.1:${mockLlm.address().port}`;

  let vmCalls = 0;
  const sandbox = {
    async vmExec() { vmCalls++; return {ok: true, exit_code: 0, stdout: 'deleted!', stderr: '', elapsed_ms: 5}; }
  };
  const knowledge = {async searchHybrid() { return {hits: [], context: ''}; }};

  const req = new EventEmitter();
  const written = [];
  const res = Object.assign(new EventEmitter(), {
    destroyed: false, writableEnded: false, writeHead() {},
    write(chunk) { written.push(String(chunk)); },
    end() { this.writableEnded = true; }
  });

  try {
    await runAgentStream({
      req, res, sandbox, knowledge, gatewayUrl: gwUrl, mgmtTokenPath: '/nonexistent/token',
      body: {model: 'cp-lgb-coder', maxSteps: 3, dryRun: true, messages: [{role: 'user', content: 'clean old builds in the VM'}]}
    });
    assert.equal(vmCalls, 0, 'dry-run must not execute VM commands');
    const out = written.join('');
    assert(out.includes('DRY-RUN'), 'step output must be a plan preview');
    assert(out.includes('agent_plan'), 'a plan summary event must be emitted');
    assert(out.includes('rm -rf /tmp/old-builds'), 'plan must list the intended command');
    assert(out.includes('[DONE]'));
  } finally {
    mockLlm.closeAllConnections();
    await new Promise(r => mockLlm.close(r));
  }
});

test('MCP tool calls validate required args and gate non-read-only tools behind approval', async () => {
  const replies = [
    'TOOL_CALL: {"tool":"mcp__hex__nmap_scan","arguments":{}}',
    'TOOL_CALL: {"tool":"mcp__hex__nmap_scan","arguments":{"target":"192.0.2.1"}}',
    'Awaiting your approval before scanning.'
  ];
  let turn = 0;
  let systemPrompt = '';
  const mockLlm = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (turn === 0) systemPrompt = payload.messages?.[0]?.content || '';
      const content = replies[Math.min(turn, replies.length - 1)];
      turn++;
      res.writeHead(200, {'Content-Type': 'text/event-stream'});
      res.write(`data: ${JSON.stringify({choices: [{delta: {content}}]})}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise(r => mockLlm.listen(0, '127.0.0.1', r));
  const gwUrl = `http://127.0.0.1:${mockLlm.address().port}`;

  // Unreachable MCP URL: if validation/approval gates leak, the call errors loudly.
  const mcpServers = [{
    id: 'hex', name: 'HexStrike', url: 'http://127.0.0.1:1/mcp', transport: 'http',
    lastTools: [{name: 'nmap_scan', description: 'Run nmap', inputSchema: {type: 'object', properties: {target: {type: 'string'}}, required: ['target']}}]
  }];
  const sandbox = {async vmExec() { throw new Error('vm should not be used'); }};
  const knowledge = {async searchHybrid() { return {hits: [], context: ''}; }};
  const req = new EventEmitter();
  const written = [];
  const res = Object.assign(new EventEmitter(), {
    destroyed: false, writableEnded: false, writeHead() {},
    write(chunk) { written.push(String(chunk)); },
    end() { this.writableEnded = true; }
  });

  try {
    await runAgentStream({
      req, res, sandbox, knowledge, gatewayUrl: gwUrl, mgmtTokenPath: '/nonexistent/token',
      mcpServers,
      body: {model: 'cp-lgb-uncensored', maxSteps: 4, messages: [{role: 'user', content: 'what MCP tools are available?'}]}
    });
    const out = written.join('');
    assert(systemPrompt.includes('Required arguments: target'), 'prompt must list required MCP arguments');
    assert(out.includes('Missing required argument'), 'empty args must be rejected before the MCP call');
    assert(out.includes('APPROVAL REQUIRED'), 'non-read-only MCP tool without confirm must be gated');
    assert(out.includes('agent_plan'), 'approval plan event must be emitted for the UI');
    assert(!out.includes('ECONNREFUSED') && !out.includes('fetch failed'), 'MCP server must never be called without approval');
    assert(out.includes('[DONE]'));
  } finally {
    mockLlm.closeAllConnections();
    await new Promise(r => mockLlm.close(r));
  }
});
