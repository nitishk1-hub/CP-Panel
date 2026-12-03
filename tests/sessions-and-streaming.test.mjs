import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {identityStore} from '../src/identity.mjs';
import {createGrafana} from '../src/grafana.mjs';
import {handleSecurityScan} from '../src/security-scanner.mjs';

test('identityStore tracks multiple active sessions, revokes single session, and revokes other devices', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-sessions-test-'));
  try {
    const id = await identityStore(dir);
    const {username, password} = id.initialCredentials;
    const s1 = await id.login(username, password, '10.0.0.1', '', {ip: '10.0.0.1', userAgent: 'Chrome/130'});
    const s2 = await id.login(username, password, '10.0.0.2', '', {ip: '10.0.0.2', userAgent: 'Firefox/132'});
    const s3 = await id.login(username, password, '10.0.0.3', '', {ip: '10.0.0.3', userAgent: 'Safari/18'});

    const list1 = id.listSessions(s1.user.id, s1.token);
    assert.equal(list1.length, 3);
    assert.equal(list1[0].current, true);
    assert.equal(list1[0].ip, '10.0.0.1');

    // Revoke single non-current session (s2)
    const target2 = list1.find(x => x.ip === '10.0.0.2');
    id.revokeSession(s1.user.id, target2.id);
    assert.equal(id.resolve(s2.token), null);
    assert.ok(id.resolve(s1.token));

    // Revoke all other sessions
    const res = id.revokeOtherSessions(s1.user.id, s1.token);
    assert.equal(res.revoked, 1);
    assert.equal(id.resolve(s3.token), null);
    assert.ok(id.resolve(s1.token));
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('grafana.streamAi executes diagnostic tools and streams SSE delta chunks cleanly', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-stream-test-'));
  try {
    let uptimeCalled = false;
    const g = createGrafana({
      dataDir: dir,
      localAiStream: async () => {
        const enc = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"All endpoints "}}]}\n\n'));
            controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"are healthy."}}],"timings":{"predicted_per_second":14.2}}\n\n'));
            controller.enqueue(enc.encode('data: [DONE]\n\n'));
            controller.close();
          }
        });
        return {ok: true, body: stream};
      },
      diagTools: {
        uptime: async () => {
          uptimeCalled = true;
          return {summary: '4/4 up', snippet: 'CP-Panel: UP 12ms'};
        }
      }
    });

    const chunks = [];
    let headers = {};
    let ended = false;
    const fakeRes = {
      writableEnded: false,
      destroyed: false,
      writeHead(code, h) { headers = {code, ...h}; },
      write(chunk) { chunks.push(chunk); },
      end() { this.writableEnded = true; ended = true; },
      on() {}
    };

    await g.streamAi({prompt: 'Check uptime probes and SSL status'}, async () => ({metrics: {hostname: 'test-host', cpu: 5, memory: {used: 1e9, total: 4e9}, disk: {available: 50e9}}, docker: {containers: []}}), fakeRes);
    assert.equal(headers.code, 200);
    assert.match(headers['Content-Type'], /text\/event-stream/);
    assert.equal(ended, true);
    assert.equal(uptimeCalled, true);

    const events = chunks
      .join('')
      .split('\n\n')
      .filter(Boolean)
      .map(line => JSON.parse(line.replace(/^data:\s*/, '')));
    assert.ok(events.some(e => e.tool && e.tool.name === 'uptime' && e.tool.status === 'done'));
    assert.ok(events.some(e => e.delta === 'All endpoints '));
    const doneEv = events.find(e => e.done === true);
    assert.ok(doneEv);
    assert.equal(doneEv.answer, 'All endpoints are healthy.');
    assert.equal(doneEv.tokensPerSec, 14.2);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('handleSecurityScan validates web target URL strictly', async () => {
  await assert.rejects(() => handleSecurityScan({target: 'web', url: 'javascript:alert(1)'}), /http\(s\) URL/i);
  await assert.rejects(() => handleSecurityScan({target: 'web'}), /http\(s\) URL/i);
});
