import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createFtpService} from '../src/ftp.mjs';
import {createPanel} from '../src/server.mjs';
import {initializeAdministrator} from '../src/identity.mjs';
import {createBridge} from '../src/mcp-tools.mjs';

test('createFtpService validates accounts, folder mappings, hashed storage and config safely', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-ftp-unit-'));
  const mediaDir = path.join(dir, 'Media');
  const altDir = path.join(dir, 'Uploads');
  await fs.mkdir(mediaDir, {recursive: true});
  await fs.mkdir(altDir, {recursive: true});

  try {
    const ftp = createFtpService({dataDir: dir, systemMode: false});

    // Reject reserved/bad usernames and protected system folders
    await assert.rejects(() => ftp.createAccount({username: 'root', password: 'StrongPassword!1', homeDir: mediaDir}), /Username/);
    await assert.rejects(() => ftp.createAccount({username: 'cyberpross', password: 'short', homeDir: mediaDir}), /Password/);
    await assert.rejects(() => ftp.createAccount({username: 'cyberpross', password: 'StrongPassword!1', homeDir: '/etc'}), /protected system directory/i);
    await assert.rejects(() => ftp.createAccount({username: 'cyberpross', password: 'StrongPassword!1', homeDir: path.join(dir, 'missing')}), /does not exist/i);

    // Create valid account mapped to mediaDir
    const created = await ftp.createAccount({
      username: 'cyberpross',
      password: 'Sadguru@1996!!',
      homeDir: mediaDir,
      description: 'Media Library'
    });
    assert.equal(created.username, 'cyberpross');
    assert.equal(created.homeDir, await fs.realpath(mediaDir));
    assert.equal(created.readOnly, false);
    assert.equal(created.enabled, true);

    // Verify password is stored scrypt-hashed, never plaintext
    const rawJson = await fs.readFile(path.join(dir, 'ftp.json'), 'utf8');
    assert(!rawJson.includes('Sadguru@1996!!'));

    // Update folder mapping and readOnly
    const updated = await ftp.updateAccount({username: 'cyberpross', homeDir: altDir, readOnly: true});
    assert.equal(updated.homeDir, await fs.realpath(altDir));
    assert.equal(updated.readOnly, true);

    // Config validation rejects invalid domain / port collision / invalid TLS mode
    await assert.rejects(() => ftp.updateConfig({domain: 'bad domain!'}), /valid domain/i);
    await assert.rejects(() => ftp.updateConfig({ftpProxyPort: 2121, backendPort: 2121}), /distinct/i);
    await assert.rejects(() => ftp.updateConfig({tlsMode: 9}), /TLS mode/i);

    const cfgStatus = await ftp.updateConfig({domain: 'ft.cyberpross.cc', tlsMode: 2});
    assert.equal(cfgStatus.config.domain, 'ft.cyberpross.cc');
    assert.equal(cfgStatus.config.tlsMode, 2);

    // Delete account
    const del = await ftp.deleteAccount('cyberpross');
    assert.equal(del.deleted, 'cyberpross');
    assert.equal((await ftp.status()).accounts.length, 0);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('CP-Panel FTP APIs, built-in HTTPS portal, WebDAV and MCP tools work end-to-end', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-ftp-e2e-'));
  const mediaDir = path.join(dir, 'Media');
  await fs.mkdir(path.join(mediaDir, 'Movies'), {recursive: true});
  await fs.writeFile(path.join(mediaDir, 'Movies', 'sample.txt'), 'hello-media');

  await initializeAdministrator(dir, {
    username: 'admin',
    password: 'StrongPanelPassword!9',
    confirmation: 'StrongPanelPassword!9'
  });

  const ftp = createFtpService({dataDir: dir, systemMode: false});
  const panel = await createPanel({
    dataDir: dir,
    port: 0,
    automaticVerification: false,
    ftpService: ftp
  });
  await new Promise(resolve => panel.server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + panel.server.address().port;

  try {
    // 1. Static /ftp.js asset serves cleanly
    const jsRes = await fetch(base + '/ftp.js');
    assert.equal(jsRes.status, 200);

    // 2. Admin routes require authentication
    assert.equal((await fetch(base + '/api/ftp/status')).status, 401);

    // 3. Sign in as panel admin
    const loginRes = await fetch(base + '/api/login', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'admin', password: 'StrongPanelPassword!9'})
    });
    const {token} = await loginRes.json();
    const adminHeaders = {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-Panel-Intent': 'manage'};

    // 4. Create FTP account via MCP bridge (panel_ftp_account)
    const mcp = createBridge({origin: base, token});
    const createCall = await mcp({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'panel_ftp_account',
        arguments: {action: 'create', username: 'cyberpross', password: 'Sadguru@1996!!', homeDir: mediaDir, confirm: true}
      }
    });
    assert(!createCall.result.isError, createCall.result.content[0].text);

    // 5. Inspect via MCP panel_ftp_status
    const statusCall = await mcp({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {name: 'panel_ftp_status', arguments: {target: 'status'}}
    });
    const statusObj = JSON.parse(statusCall.result.content[0].text);
    assert.equal(statusObj.accounts.length, 1);
    assert.equal(statusObj.accounts[0].username, 'cyberpross');

    // 6. Built-in HTTPS FTP Portal UI & login
    const portalPage = await fetch(base + '/ftp-portal/');
    assert.equal(portalPage.status, 200);
    assert((portalPage.headers.get('content-security-policy') || '').includes('nonce-'));

    const portalLogin = await fetch(base + '/ftp-portal/api/login', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: 'cyberpross', password: 'Sadguru@1996!!'})
    });
    assert.equal(portalLogin.status, 200);
    const cookie = portalLogin.headers.get('set-cookie').split(';')[0];

    // 7. List directory, download file, upload file, block traversal
    const listRes = await fetch(base + '/ftp-portal/api/list?path=Movies', {headers: {Cookie: cookie}});
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.items[0].name, 'sample.txt');

    const dlRes = await fetch(base + '/ftp-portal/api/download?path=Movies/sample.txt', {headers: {Cookie: cookie}});
    assert.equal(await dlRes.text(), 'hello-media');

    const upRes = await fetch(base + '/ftp-portal/api/upload?path=Movies&name=new.txt', {
      method: 'POST',
      headers: {Cookie: cookie},
      body: 'uploaded-bytes'
    });
    assert.equal(upRes.status, 201);
    assert.equal(await fs.readFile(path.join(mediaDir, 'Movies', 'new.txt'), 'utf8'), 'uploaded-bytes');

    const travRes = await fetch(base + '/ftp-portal/api/list?path=../../etc', {headers: {Cookie: cookie}});
    assert.equal(travRes.status, 403);

    // 8. HTTPS WebDAV (/ftp-portal/dav/) enforces auth & lists Movies
    assert.equal((await fetch(base + '/ftp-portal/dav/', {method: 'PROPFIND'})).status, 401);
    const basic = Buffer.from('cyberpross:Sadguru@1996!!').toString('base64');
    const davRes = await fetch(base + '/ftp-portal/dav/', {
      method: 'PROPFIND',
      headers: {Authorization: 'Basic ' + basic, Depth: '1'}
    });
    assert.equal(davRes.status, 207);
    const davXml = await davRes.text();
    assert(davXml.includes('/dav/Movies/'));

    // 9. Enforce readOnly mode dynamically
    await fetch(base + '/api/ftp/accounts/update', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({username: 'cyberpross', readOnly: true, confirm: true})
    });
    const roUp = await fetch(base + '/ftp-portal/api/upload?path=Movies&name=blocked.txt', {
      method: 'POST',
      headers: {Cookie: cookie},
      body: 'nope'
    });
    assert.equal(roUp.status, 403);
  } finally {
    await panel.shutdown();
    await fs.rm(dir, {recursive: true, force: true});
  }
});
