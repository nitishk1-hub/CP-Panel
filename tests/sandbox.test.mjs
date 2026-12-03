import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createSandbox} from '../src/sandbox.mjs';

test('createSandbox authenticates requests, validates screenshot paths, and reports offline cleanly', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-sandbox-test-'));
  const tokPath = path.join(dir, 'sandbox.token');
  await fs.writeFile(tokPath, 'test-sandbox-secret-token-123456\n');

  const mock = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      return res.end(JSON.stringify({status: 'ok', daemon_rss_mib: 5.2, vm: {ssh_ready: true}}));
    }
    if (req.headers['x-cp-sandbox-token'] !== 'test-sandbox-secret-token-123456') {
      res.writeHead(401, {'Content-Type': 'application/json'});
      return res.end(JSON.stringify({error: 'Unauthorized'}));
    }
    if (req.url === '/api/v1/browser/interact') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      return res.end(JSON.stringify({ok: true, mode: 'rust-cdp-interactive', title: 'Example'}));
    }
    if (req.url === '/api/v1/audit?limit=10') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      return res.end(JSON.stringify({entries: [{action: 'vm_exec', ok: true}]}));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(r => mock.listen(0, '127.0.0.1', r));

  try {
    const sb = createSandbox({gatewayUrl: `http://127.0.0.1:${mock.address().port}`, tokenPath: tokPath});
    const st = await sb.status();
    assert.equal(st.offline, false);
    assert.equal(st.vm.ssh_ready, true);

    const inter = await sb.interact({url: 'https://example.com', actions: [{type: 'click', selector: 'a'}]});
    assert.equal(inter.mode, 'rust-cdp-interactive');

    const aud = await sb.auditTail(10);
    assert.equal(aud.entries.length, 1);

    // Path traversal rejection on screenshots
    await assert.rejects(() => sb.getScreenshot('../sandbox.token'), /Invalid screenshot/i);
    await assert.rejects(() => sb.getScreenshot('bad.jpg'), /Invalid screenshot/i);
    await assert.rejects(() => sb.vmControl('destroy'), /start, stop, restart, or reset/i);

    // Honest offline fallback
    const offlineSb = createSandbox({gatewayUrl: 'http://127.0.0.1:1', tokenPath: tokPath});
    const off = await offlineSb.status();
    assert.equal(off.offline, true);
  } finally {
    mock.closeAllConnections();
    await new Promise(r => mock.close(r));
    await fs.rm(dir, {recursive: true, force: true});
  }
});
