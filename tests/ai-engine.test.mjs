import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createAiEngine} from '../src/ai-engine.mjs';
import {parseToolCall} from '../src/ai-agent.mjs';
import {createPanel} from '../src/server.mjs';
import {initializeAdministrator} from '../src/identity.mjs';

test('createAiEngine enforces strict systemd action allowlist and unit scoping', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-lgb-unit-test-'));
  try {
    const unitFile = path.join(dir, 'cp-lgb.service');
    const binFile = path.join(dir, 'cp-lgb');
    await fs.writeFile(unitFile, '[Unit]\nDescription=CP-LGB\n');
    await fs.writeFile(binFile, 'bin');
    const currentBootId = (await fs.readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim();
    await fs.writeFile(path.join(dir, 'boot-verify.json'), JSON.stringify({
      verified_at: '2026-12-02T08:00:00Z',
      boot_id: currentBootId,
      passed: true,
      loopback_only: true,
      workers: [{name: 'cpu', state: 'ready', healthy: true}]
    }));

    const calls = [];
    const engine = createAiEngine({
      root: process.cwd(),
      dataDir: dir,
      unitPath: unitFile,
      binaryPath: binFile,
      configPath: path.join(dir, 'config.toml'),
      stateDir: dir,
      execute: async () => 'LoadState=loaded\nActiveState=active\nSubState=running\nUnitFileState=enabled\nMainPID=4242\nMemoryCurrent=104857600\nNRestarts=0\n',
      elevate: async (cmd, args) => {
        calls.push({cmd, args});
        return '';
      },
      request: async () => new Response(JSON.stringify({status: 'ok'}), {status: 200})
    });

    for (const badAction of ['daemon-reload', 'mask', 'restart; id', '../stop', '']) {
      await assert.rejects(() => engine.serviceAction(badAction), /valid service action/i);
    }
    assert.equal(calls.length, 0);

    const status = await engine.serviceAction('restart');
    assert.deepEqual(calls, [{cmd: 'systemctl', args: ['restart', 'cp-lgb.service']}]);
    assert.equal(status.active, true);
    assert.equal(status.enabled, true);
    assert.equal(status.mainPid, 4242);
    assert.equal(status.memoryMiB, 100);
    assert.equal(status.gatewayHealthy, true);
    assert.equal(status.bootVerification.passed, true);
    assert.equal(status.bootVerification.currentBootMatched, true);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('createAiEngine redacts API keys and bearer tokens from service logs', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-lgb-log-test-'));
  try {
    const engine = createAiEngine({
      root: process.cwd(),
      dataDir: dir,
      stateDir: dir,
      elevate: async () => '2026-12-02 INFO key=cp_lgb_secret123456789 Authorization: Bearer tok_super_secret\n'
    });
    const res = await engine.serviceLogs(50);
    assert.equal(res.source, 'systemd');
    assert(!res.output.includes('cp_lgb_secret123456789'));
    assert(!res.output.includes('tok_super_secret'));
    assert(res.output.includes('[REDACTED_KEY]'));
    assert(res.output.includes('[REDACTED]'));
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('createAiEngine returns honest offline overview when service is stopped', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-lgb-offline-'));
  try {
    const engine = createAiEngine({
      root: process.cwd(),
      dataDir: dir,
      unitPath: path.join(dir, 'missing.service'),
      binaryPath: path.join(dir, 'missing-bin'),
      configPath: path.join(dir, 'config.toml'),
      stateDir: dir,
      execute: async () => 'LoadState=not-found\nActiveState=inactive\nSubState=dead\nUnitFileState=disabled\nMainPID=0\n',
      request: async () => {
        throw new Error('ECONNREFUSED');
      }
    });
    const ov = await engine.overview();
    assert.equal(ov.offline, true);
    assert.equal(ov.status, 'stopped');
    assert.equal(ov.service.active, false);
    assert.deepEqual(ov.workers, []);
    assert.equal(ov.metrics, null);
    await assert.rejects(() => engine.gatewayFetch('bad-path'), /Invalid AI Engine endpoint/);
    await assert.rejects(() => engine.gatewayFetch('/api/v1/overview'), /offline or unreachable/i);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('createAiEngine authenticates gateway calls and panel routes enforce auth + stream SSE', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-lgb-panel-test-'));
  const mgmtToken = 'mgmt-secret-token-for-test';
  await fs.writeFile(path.join(dir, 'mgmt.token'), mgmtToken + '\n');
  await fs.writeFile(path.join(dir, 'cp-lgb.service'), '[Unit]\n');
  await fs.writeFile(path.join(dir, 'cp-lgb'), 'binary');
  await fs.writeFile(path.join(dir, 'config.toml'), '[gateway]\nport = 17400\n');

  const received = [];
  const mockGateway = http.createServer((req, res) => {
    received.push({
      method: req.method,
      url: req.url,
      mgmt: req.headers['x-cp-lgb-mgmt-token'] || null,
      auth: req.headers.authorization || null
    });
    if (req.url === '/health') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({status: 'ok', workers: {cpu: true, gpu: true}}));
      return;
    }
    if (req.url === '/api/v1/overview') {
      if (req.headers['x-cp-lgb-mgmt-token'] !== mgmtToken) {
        res.writeHead(401, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'Unauthorized'}}));
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({status: 'ok', workers: [{id: 'cpu', healthy: true}], models: [], metrics: {total_requests: 3}}));
      return;
    }
    if (req.url === '/v1/models') {
      if (req.headers.authorization !== 'Bearer cp_lgb_valid_key') {
        res.writeHead(401, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'Invalid API key'}}));
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({object: 'list', data: [{id: 'qwen2.5-1.5b', object: 'model'}]}));
      return;
    }
    if (req.url === '/v1/chat/completions') {
      if (req.headers.authorization !== 'Bearer cp_lgb_valid_key') {
        res.writeHead(401, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'Invalid API key'}}));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'x-cp-lgb-backend': 'cpu'
      });
      res.write('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    if (req.url === '/api/v1/playground') {
      if (req.headers['x-cp-lgb-mgmt-token'] !== mgmtToken) {
        res.writeHead(401, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'Unauthorized'}}));
        return;
      }
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (parsed.messages?.some(m => String(m.content || '').includes('SLOW_STREAM_ABORT'))) {
          res.writeHead(200, {'Content-Type': 'text/event-stream', 'x-cp-lgb-backend': 'gpu'});
          res.write('data: {"choices":[{"delta":{"content":"First"}}]}\n\n');
          const timer = setInterval(() => {
            if (res.writableEnded || res.destroyed) return clearInterval(timer);
            res.write('data: {"choices":[{"delta":{"content":" more"}}]}\n\n');
          }, 50);
          res.on('close', () => {
            clearInterval(timer);
            received.push({aborted: true});
          });
          return;
        }
        res.writeHead(200, {'Content-Type': 'text/event-stream', 'x-cp-lgb-backend': 'gpu'});
        res.write(`data: {"choices":[{"delta":{"content":"Model:${parsed.model}"}}]}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise(resolve => mockGateway.listen(0, '127.0.0.1', resolve));
  const gwPort = mockGateway.address().port;

  const aiEngine = createAiEngine({
    root: process.cwd(),
    dataDir: dir,
    gatewayUrl: `http://127.0.0.1:${gwPort}`,
    unitPath: path.join(dir, 'cp-lgb.service'),
    binaryPath: path.join(dir, 'cp-lgb'),
    configPath: path.join(dir, 'config.toml'),
    stateDir: dir,
    execute: async (cmd, _args) => {
      if (cmd === 'ip') return '3: docker0    inet 172.17.0.1/16 brd 172.17.255.255 scope global docker0\n';
      return 'LoadState=loaded\nActiveState=active\nSubState=running\nUnitFileState=enabled\nMainPID=1234\n';
    }
  });

  await initializeAdministrator(dir, {
    username: 'admin',
    password: 'StrongTestPassword!123',
    confirmation: 'StrongTestPassword!123'
  });

  const panel = await createPanel({
    root: process.cwd(),
    dataDir: dir,
    port: 0,
    automaticVerification: false,
    aiEngineService: aiEngine
  });
  await new Promise(resolve => panel.server.listen(0, '127.0.0.1', resolve));
  const port = panel.server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Static asset /ai-engine.js serves cleanly and /app.js does not expose web Forgot Password
    const jsRes = await fetch(`${base}/ai-engine.js`);
    assert.equal(jsRes.status, 200);
    assert((jsRes.headers.get('content-type') || '').includes('javascript'));
    const appJs = await (await fetch(`${base}/app.js`)).text();
    assert(!appJs.includes('Forgot your password?'));
    assert(!appJs.includes('/api/account/reset'));

    // 1b. Web password reset endpoint is disabled (CLI-only)
    const resetBlocked = await fetch(`${base}/api/account/reset`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'admin', recoveryCode: 'fake', newPassword: 'NewPassword123!'})
    });
    assert.equal(resetBlocked.status, 403);

    // 2. Management endpoint requires authenticated panel session
    const unauthOv = await fetch(`${base}/api/ai-engine/overview`);
    assert.equal(unauthOv.status, 401);

    // 3. Sign in as administrator
    const loginRes = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'admin', password: 'StrongTestPassword!123'})
    });
    assert.equal(loginRes.status, 200);
    const {token} = await loginRes.json();
    assert.ok(token);

    // 4. Authenticated admin fetches overview -> proxies with mgmt token
    const ovRes = await fetch(`${base}/api/ai-engine/overview`, {
      headers: {Authorization: 'Bearer ' + token}
    });
    assert.equal(ovRes.status, 200);
    const ovJson = await ovRes.json();
    assert.equal(ovJson.offline, false);
    assert.equal(ovJson.metrics.total_requests, 3);
    assert.equal(ovJson.service.active, true);

    // 5. OpenAI bridge enforces CP-LGB API key without needing browser cookie
    const noKeyModels = await fetch(`${base}/api/ai-engine/v1/models`);
    assert.equal(noKeyModels.status, 401);

    const okModels = await fetch(`${base}/api/ai-engine/v1/models`, {
      headers: {Authorization: 'Bearer cp_lgb_valid_key'}
    });
    assert.equal(okModels.status, 200);
    const modelsData = await okModels.json();
    assert.equal(modelsData.data[0].id, 'qwen2.5-1.5b');

    // 6. SSE streaming inference pass-through preserves chunks and backend header
    const sseRes = await fetch(`${base}/api/ai-engine/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer cp_lgb_valid_key'
      },
      body: JSON.stringify({model: 'qwen2.5-1.5b', stream: true, messages: [{role: 'user', content: 'hi'}]})
    });
    assert.equal(sseRes.status, 200);
    assert.equal(sseRes.headers.get('x-cp-lgb-backend'), 'cpu');
    assert((sseRes.headers.get('content-type') || '').includes('text/event-stream'));
    const sseText = await sseRes.text();
    assert(sseText.includes('"Hello"'));
    assert(sseText.includes('[DONE]'));

    // 7. Standalone AI Chat page requires auth and serves cleanly once authenticated
    const chatPage = await fetch(`${base}/ai-chat/`, {headers: {Authorization: 'Bearer ' + token}});
    assert.equal(chatPage.status, 200);
    const chatHtml = await chatPage.text();
    assert(chatHtml.includes('id="stop-btn"'));
    assert(chatHtml.includes('/ai-chat.js?v='));

    // 8. Authenticated /api/ai-engine/chat resolves /gpu & /deep slash commands, attaches files, and persists SQLite threads
    const chatRes = await fetch(`${base}/api/ai-engine/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Panel-Intent': 'manage',
        Authorization: 'Bearer ' + token
      },
      body: JSON.stringify({
        model: 'cp-lgb-coder',
        useRag: true,
        stream: true,
        attachments: [{name: 'nmap_scan.xml', content: '<host><port portid="22"/></host>'}],
        messages: [{role: 'user', content: '/gpu list open ports'}]
      })
    });
    assert.equal(chatRes.status, 200);
    assert.equal(chatRes.headers.get('x-cp-lgb-model'), 'cp-lgb-gpu');
    assert.ok(chatRes.headers.get('x-cp-lgb-rag'));
    const chatText = await chatRes.text();
    assert(chatText.includes('Model:cp-lgb-gpu'));

    const deepRes = await fetch(`${base}/api/ai-engine/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Panel-Intent': 'manage',
        Authorization: 'Bearer ' + token
      },
      body: JSON.stringify({
        model: 'cp-lgb-coder',
        useRag: false,
        stream: true,
        messages: [{role: 'user', content: '/deep audit nginx config'}]
      })
    });
    assert.equal(deepRes.status, 200);
    assert.equal(deepRes.headers.get('x-cp-lgb-model'), 'cp-lgb-deep');

    // Server-side SQLite thread persistence CRUD + telemetry endpoint
    const saveThreadRes = await fetch(`${base}/api/ai-engine/chat/threads/t_sync_test`, {
      method: 'PUT',
      headers: {'Content-Type': 'application/json', 'X-Panel-Intent': 'manage', Authorization: 'Bearer ' + token},
      body: JSON.stringify({
        title: 'Nmap audit',
        model: 'cp-lgb-deep',
        messages: [{role: 'user', content: 'scan'}, {role: 'assistant', content: 'nmap -sV'}]
      })
    });
    assert.equal(saveThreadRes.status, 200);
    const listThreadsRes = await fetch(`${base}/api/ai-engine/chat/threads`, {
      headers: {Authorization: 'Bearer ' + token}
    });
    assert.equal(listThreadsRes.status, 200);
    const listThreadsJson = await listThreadsRes.json();
    assert.equal(listThreadsJson.threads.length, 1);
    assert.equal(listThreadsJson.threads[0].id, 't_sync_test');

    const telRes = await fetch(`${base}/api/ai-engine/telemetry`, {
      headers: {Authorization: 'Bearer ' + token}
    });
    assert.equal(telRes.status, 200);
    const telJson = await telRes.json();
    assert.ok(telJson.timestamp);

    // 9. Aborting the browser stream immediately cancels the upstream inference request
    const abortCtrl = new AbortController();
    const abortRes = await fetch(`${base}/api/ai-engine/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Panel-Intent': 'manage',
        Authorization: 'Bearer ' + token
      },
      signal: abortCtrl.signal,
      body: JSON.stringify({
        model: 'cp-lgb-gpu',
        useRag: false,
        stream: true,
        messages: [{role: 'user', content: 'SLOW_STREAM_ABORT'}]
      })
    });
    const reader = abortRes.body.getReader();
    const firstChunk = await reader.read();
    assert(new TextDecoder().decode(firstChunk.value).includes('First'));
    abortCtrl.abort();
    await new Promise(r => setTimeout(r, 120));
    assert(received.some(r => r.aborted === true), 'Expected upstream stream to be aborted on client Stop');

    // 10. Agent TOOL_CALL parser handles inline JSON and fenced JSON cleanly
    assert.deepEqual(
      parseToolCall('TOOL_CALL: {"tool":"vm_exec","command":"nmap -sV example.com"}'),
      {tool: 'vm_exec', command: 'nmap -sV example.com'}
    );
    assert.deepEqual(
      parseToolCall('TOOL_CALL:\n```json\n{"tool":"interact","url":"https://example.com","actions":[{"type":"click","selector":"a"}]}\n```'),
      {tool: 'interact', url: 'https://example.com', actions: [{type: 'click', selector: 'a'}]}
    );
    assert.equal(parseToolCall('Final answer with no tool call.'), null);

    // 10b. Dedicated ai-user role can use AI Workbench but is blocked (403) from host admin routes
    const createAiUser = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Panel-Intent': 'manage', Authorization: 'Bearer ' + token},
      body: JSON.stringify({username: 'teammate', password: 'AiUserPassword!2026', role: 'ai-user'})
    });
    assert.equal(createAiUser.status, 201);
    const aiLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'teammate', password: 'AiUserPassword!2026'})
    });
    const {token: aiTok} = await aiLogin.json();
    // Clear forced temporary password change so ai-user can use workbench
    const chPass = await fetch(`${base}/api/account/password`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Panel-Intent': 'manage', Authorization: 'Bearer ' + aiTok},
      body: JSON.stringify({currentPassword: 'AiUserPassword!2026', newPassword: 'AiUserPermanent!2026'})
    });
    assert.equal(chPass.status, 200);
    const aiLogin2 = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'teammate', password: 'AiUserPermanent!2026'})
    });
    const {token: aiTok2} = await aiLogin2.json();
    const aiThreads = await fetch(`${base}/api/ai-engine/chat/threads`, {headers: {Authorization: 'Bearer ' + aiTok2}});
    assert.equal(aiThreads.status, 200);
    const aiBlockedKeys = await fetch(`${base}/api/ai-engine/keys`, {headers: {Authorization: 'Bearer ' + aiTok2}});
    assert.equal(aiBlockedKeys.status, 403);
    const aiBlockedUsers = await fetch(`${base}/api/users`, {headers: {Authorization: 'Bearer ' + aiTok2}});
    assert.equal(aiBlockedUsers.status, 403);

    // 10b. Server-side AI Chat auth gating: unauthenticated requests NEVER receive chat HTML/JS/CSS
    const unauthChat = await fetch(`${base}/ai-chat/`, {redirect: 'manual'});
    assert.equal(unauthChat.status, 302);
    assert.equal(unauthChat.headers.get('location'), '/ai-login');
    const unauthChatJs = await fetch(`${base}/ai-chat.js`);
    assert.equal(unauthChatJs.status, 401);
    const unauthChatCss = await fetch(`${base}/ai-chat.css`);
    assert.equal(unauthChatCss.status, 401);
    const loginPage = await fetch(`${base}/ai-login`);
    assert.equal(loginPage.status, 200);
    const loginHtml = await loginPage.text();
    assert(loginHtml.includes('id="login-form"'));
    assert(!loginHtml.includes('id="composer-form"'));

    // Authenticated ai-user receives the clean chat HTML (without any client-side auth-gate overlay)
    const authChat = await fetch(`${base}/ai-chat/`, {headers: {Authorization: 'Bearer ' + aiTok2}});
    assert.equal(authChat.status, 200);
    const authChatHtml = await authChat.text();
    assert(authChatHtml.includes('id="composer-form"'));
    assert(authChatHtml.includes('id="model-menu"'));
    assert(!authChatHtml.includes('id="auth-gate"'));

    // 11. Docker network hints report docker0 bridge IP
    const hints = await aiEngine.dockerNetworkHints('https://cyber.cyberpross.cc');
    assert.equal(hints.dockerBridgeIp, '172.17.0.1');
    assert.equal(hints.panelAuthenticatedBridge, 'https://cyber.cyberpross.cc/api/ai-engine/v1');
    assert.equal(hints.dockerBridgePanel, 'http://172.17.0.1:8787/api/ai-engine/v1');
  } finally {
    await panel.shutdown();
    mockGateway.closeAllConnections();
    await new Promise(resolve => mockGateway.close(resolve));
    await fs.rm(dir, {recursive: true, force: true});
  }
});
