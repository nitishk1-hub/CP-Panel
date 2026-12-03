import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {createCloudBackup} from '../src/cloud-backup.mjs';
import {handleSecurityScan} from '../src/security-scanner.mjs';
import {createNotifications} from '../src/notifications.mjs';
import {createCronManager, validateCronSchedule, isCronDue} from '../src/cron-manager.mjs';
import {createAiChatStore} from '../src/ai-chat-store.mjs';
import {createFindingsStore} from '../src/findings-store.mjs';
import {createSandbox, ownerKeyForUser} from '../src/sandbox.mjs';
import {handleAiEngineRoutes} from '../src/routes/ai-engine-routes.mjs';
import {handleFindingsRoutes} from '../src/routes/findings-routes.mjs';

async function mkTmp(prefix) {
  return await fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

test('ai-engine routes strip caller-controlled allowPrivate for ai-user and isolate screenshots', async () => {
  let capturedBrowse = null;
  const fakeSandbox = {
    async browse(args) { capturedBrowse = args; return {ok: true, url: args.url}; },
    async getScreenshot(name, opts) {
      const real = createSandbox({gatewayUrl: 'http://127.0.0.1:1'});
      return real.getScreenshot(name, opts);
    }
  };
  let statusCode = 0;
  let payload = null;
  const send = (code, body) => { statusCode = code; payload = body; };

  await handleAiEngineRoutes({
    req: {method: 'POST'},
    res: {writeHead() {}, end() {}},
    url: new URL('http://localhost/api/ai-engine/sandbox/browse'),
    user: {username: 'alice', role: 'ai-user'},
    admin: () => { throw new Error('admin required'); },
    body: async () => ({url: 'http://127.0.0.1:8787/api/health', allowPrivate: true}),
    send,
    audit: async () => {},
    sandbox: fakeSandbox
  });
  assert.equal(statusCode, 200);
  assert.equal(capturedBrowse.allowPrivate, false);
  assert.equal(capturedBrowse.actor, 'alice');
  assert.equal(capturedBrowse.ownerKey, ownerKeyForUser({username: 'alice'}));

  // Verify immutable owner keys never collide for alice vs alice_bob vs a.lice
  const aliceKey = ownerKeyForUser({id: 'u1', username: 'alice'});
  const aliceBobKey = ownerKeyForUser({id: 'u2', username: 'alice_bob'});
  const aLiceKey = ownerKeyForUser({id: 'u3', username: 'a.lice'});
  assert.notEqual(aliceKey, aliceBobKey);
  assert.notEqual(aliceKey, aLiceKey);

  // Cross-user screenshot access is rejected with 403 even for prefix-similar usernames
  for (const foreignShot of [`own_${aliceBobKey}_shot_12345.png`, `own_${aLiceKey}_shot_12345.png`, 'u_alice_bob_shot_12345.png']) {
    await assert.rejects(
      () => handleAiEngineRoutes({
        req: {method: 'GET'},
        res: {writeHead() {}, end() {}},
        url: new URL(`http://localhost/api/ai-engine/sandbox/screenshots/${foreignShot}`),
        user: {id: 'u1', username: 'alice', role: 'ai-user'},
        admin: () => {},
        body: async () => ({}),
        send,
        audit: async () => {},
        sandbox: fakeSandbox
      }),
      err => err.status === 403
    );
  }
});

test('findings routes restrict inventory to admin, scope ai-user reads/writes to own findings, and aggregate counts in SQL', async () => {
  const dir = await mkTmp('cp-fnd-rbac-');
  const store = createFindingsStore({dataDir: dir});
  try {
    const adminFinding = store.upsertFinding({assetType: 'website', assetId: 'ext.example.com', assetName: 'ext.example.com', ruleId: 'hdr-1', title: 'Missing HSTS', severity: 'HIGH', owner: 'admin'});
    const aliceFinding = store.upsertFinding({assetType: 'website', assetId: 'ext.example.com', assetName: 'ext.example.com', ruleId: 'hdr-2', title: 'Missing CSP', severity: 'MEDIUM', owner: 'alice'});

    let code = 0, data = null;
    const send = (c, b) => { code = c; data = b; };
    const denyAdmin = () => { const e = new Error('Admin required'); e.status = 403; throw e; };

    // ai-user blocked from global inventory
    await assert.rejects(
      () => handleFindingsRoutes({
        req: {method: 'GET'}, url: new URL('http://localhost/api/findings/inventory'),
        user: {username: 'alice', role: 'ai-user'}, admin: denyAdmin, body: async () => ({}), send, audit: async () => {}, findingsStore: store
      }),
      err => err.status === 403
    );

    // ai-user GET /api/findings sees only own findings
    await handleFindingsRoutes({
      req: {method: 'GET'}, url: new URL('http://localhost/api/findings'),
      user: {username: 'alice', role: 'ai-user'}, admin: denyAdmin, body: async () => ({}), send, audit: async () => {}, findingsStore: store
    });
    assert.equal(code, 200);
    assert.equal(data.items.length, 1);
    assert.equal(data.items[0].id, aliceFinding.id);

    // ai-user cannot PATCH admin's finding
    await assert.rejects(
      () => handleFindingsRoutes({
        req: {method: 'PATCH'}, url: new URL(`http://localhost/api/findings/${adminFinding.id}`),
        user: {username: 'alice', role: 'ai-user'}, admin: denyAdmin, body: async () => ({status: 'resolved'}), send, audit: async () => {}, findingsStore: store
      }),
      err => err.status === 403
    );

    // ai-user cannot resolve or suppress even own finding
    await assert.rejects(
      () => handleFindingsRoutes({
        req: {method: 'PATCH'}, url: new URL(`http://localhost/api/findings/${aliceFinding.id}`),
        user: {username: 'alice', role: 'ai-user'}, admin: denyAdmin, body: async () => ({status: 'resolved'}), send, audit: async () => {}, findingsStore: store
      }),
      err => err.status === 403
    );

    // ai-user CAN triage own finding (retesting + notes)
    await handleFindingsRoutes({
      req: {method: 'PATCH'}, url: new URL(`http://localhost/api/findings/${aliceFinding.id}`),
      user: {username: 'alice', role: 'ai-user'}, admin: denyAdmin, body: async () => ({status: 'retesting', retestNotes: 're-checking headers'}), send, audit: async () => {}, findingsStore: store
    });
    assert.equal(code, 200);
    assert.equal(data.status, 'retesting');

    // Two-owner POST isolation: ai-user POSTing matching assetId/ruleId/location NEVER modifies or reopens admin's resolved finding
    store.updateFinding(adminFinding.id, {status: 'resolved', retestNotes: 'fixed by admin'});
    await handleFindingsRoutes({
      req: {method: 'POST'}, url: new URL('http://localhost/api/findings'),
      user: {username: 'alice', role: 'ai-user'}, admin: denyAdmin,
      body: async () => ({assetType: 'website', assetId: 'ext.example.com', assetName: 'ext.example.com', ruleId: 'hdr-1', title: 'Hijack attempt', severity: 'CRITICAL', evidence: 'alice-evidence'}),
      send, audit: async () => {}, findingsStore: store
    });
    assert.equal(code, 201);
    assert.notEqual(data.id, adminFinding.id);
    assert.equal(data.owner, 'alice');
    const adminAfter = store.getFinding(adminFinding.id);
    assert.equal(adminAfter.status, 'resolved');
    assert.equal(adminAfter.title, 'Missing HSTS');
    assert.equal(adminAfter.occurrences, 1);

    // Repeat POST by alice deduplicates against alice's own record only
    const firstAlicePostId = data.id;
    await handleFindingsRoutes({
      req: {method: 'POST'}, url: new URL('http://localhost/api/findings'),
      user: {username: 'alice', role: 'ai-user'}, admin: denyAdmin,
      body: async () => ({assetType: 'website', assetId: 'ext.example.com', assetName: 'ext.example.com', ruleId: 'hdr-1', title: 'Alice repeat', severity: 'HIGH'}),
      send, audit: async () => {}, findingsStore: store
    });
    assert.equal(data.id, firstAlicePostId);
    assert.equal(data.occurrences, 2);
    assert.equal(store.getFinding(adminFinding.id).occurrences, 1);

    // admin inventory includes `external` websites and SQL-aggregated counts
    await handleFindingsRoutes({
      req: {method: 'GET'}, url: new URL('http://localhost/api/findings/inventory'),
      user: {username: 'admin', role: 'admin'}, admin: () => {}, body: async () => ({}), send, audit: async () => {},
      findingsStore: store,
      websites: {async inventory() { return {sites: [], existing: [], external: [{id: 'ext-1', domain: 'ext.example.com', status: 'active'}]}; }},
      dockerSnapshot: async () => ({containers: []}),
      aiEngine: {async overview() { return {offline: true, workers: []}; }},
      getGiteaAuthHeaders: async () => ({})
    });
    assert.equal(code, 200);
    const siteAsset = data.assets.find(a => a.id === 'ext.example.com');
    assert.ok(siteAsset);
    assert.equal(siteAsset.findings.open, 1);
    assert.equal(siteAsset.findings.high, 1);
  } finally {
    store.close();
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('SMTP refuses to send credentials when STARTTLS is rejected', async () => {
  const dir = await mkTmp('cp-smtp-tls-');
  let sawAuthCommand = false;
  const server = net.createServer(sock => {
    sock.write('220 test.local ESMTP\r\n');
    sock.on('data', buf => {
      const txt = buf.toString('utf8');
      if (txt.startsWith('EHLO')) sock.write('250-test.local\r\n250 AUTH LOGIN\r\n');
      else if (txt.startsWith('STARTTLS')) sock.write('502 STARTTLS disabled\r\n');
      else if (txt.startsWith('AUTH')) { sawAuthCommand = true; sock.write('334 VXNlcm5hbWU6\r\n'); }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address();
  try {
    const notif = createNotifications({dataDir: dir});
    await notif.saveConfig({
      smtp: {enabled: true, host: '127.0.0.1', port, secure: false, user: 'alerts', pass: 'topsecret', from: 'a@test.local', to: 'b@test.local'}
    });
    const res = await notif.testNotification('smtp');
    assert.equal(res.ok, false);
    assert.match(res.dispatches[0].error, /STARTTLS|TLS/i);
    assert.equal(sawAuthCommand, false);
  } finally {
    server.close();
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('cloud backup rejects requested encryption when no password is configured', async () => {
  const dir = await mkTmp('cp-cb-');
  try {
    const cb = createCloudBackup({dataDir: dir});
    await cb.saveConfig({
      endpoint: 'https://s3.example.invalid',
      bucket: 'test-bucket',
      accessKeyId: 'AKIAEXAMPLE',
      secretAccessKey: 'secret-example',
      encryptionPassword: ''
    });
    await assert.rejects(
      () => cb.runBackup({targets: ['panel'], encrypt: true}),
      err => err.status === 400 && /encryption password/i.test(err.message)
    );
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('security scanner reports explicit scanner statuses instead of hiding failures behind ok:true', async () => {
    const missing = await handleSecurityScan({directory: '/tmp/definitely-nonexistent-cp-scan-dir-99999', target: 'secrets'});
    assert.equal(missing.ok, false);
    assert.equal(missing.status, 'failed');
    assert.equal(missing.scanners.secrets.status, 'failed');

    // target: 'container' without an image must fail with 400
    await assert.rejects(
      () => handleSecurityScan({directory: '/tmp', target: 'container'}),
      err => err.status === 400 && /image/i.test(err.message)
    );

    const dir = await mkTmp('cp-scan-');
    try {
      // Valid request with no applicable scanner (dependencies in folder without package.json/composer.json) returns skipped
      const skipped = await handleSecurityScan({directory: dir, target: 'dependencies'});
      assert.equal(skipped.ok, true);
      assert.equal(skipped.status, 'skipped');
      assert.match(skipped.reason, /No applicable scanner/i);

      await fs.writeFile(path.join(dir, 'a.txt'), 'clean content\n');
      await fs.writeFile(path.join(dir, 'b.txt'), 'clean content 2\n');
      const partial = await handleSecurityScan({directory: dir, target: 'secrets', maxFiles: 1});
      assert.equal(partial.ok, true);
      assert.equal(partial.status, 'partial');
      assert.equal(partial.scanners.secrets.truncated, true);
    } finally {
      await fs.rm(dir, {recursive: true, force: true});
    }
});

test('notifications test targets only requested channel and deduplicates per channel only after success', async () => {
  const dir = await mkTmp('cp-notif-');
  let webhookHits = 0;
  let secondWebhookOk = false;
  let secondHits = 0;
  const srv = (await import('node:http')).default.createServer((req, res) => {
    if (req.url === '/ok') {
      webhookHits++;
      res.writeHead(200);
      return res.end('ok');
    }
    secondHits++;
    res.writeHead(secondWebhookOk ? 200 : 500);
    res.end(secondWebhookOk ? 'ok' : 'fail');
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const {port} = srv.address();
  try {
    const notif = createNotifications({dataDir: dir, dedupWindowMs: 60000});
    await notif.saveConfig({
      discord: {enabled: true, webhookUrl: `http://127.0.0.1:${port}/ok`},
      webhook: {enabled: true, url: `http://127.0.0.1:${port}/flaky`},
      smtp: {enabled: false, host: '', from: '', to: ''}
    });
    const res = await notif.testNotification('smtp');
    assert.equal(res.ok, false);
    assert.equal(res.dispatches.length, 1);
    assert.equal(res.dispatches[0].channel, 'smtp');
    assert.equal(webhookHits, 0);

    // First alert: discord succeeds, webhook fails
    const first = await notif.dispatchAlert({event: 'backup_failed', title: 'S3 Fail', message: 'boom', severity: 'critical'});
    assert.equal(first.ok, false);
    assert.equal(webhookHits, 1);
    assert.equal(secondHits, 1);

    // Retry inside dedup window: discord is skipped (no duplicate!), webhook IS retried and now succeeds!
    secondWebhookOk = true;
    const retry = await notif.dispatchAlert({event: 'backup_failed', title: 'S3 Fail', message: 'boom', severity: 'critical'});
    assert.equal(retry.ok, true);
    assert.equal(webhookHits, 1); // discord NOT duplicated
    assert.equal(secondHits, 2);  // failed webhook retried!
    assert.deepEqual(retry.skippedChannels, ['discord']);

    // Third attempt inside dedup window: both succeeded -> fully deduplicated
    const dup = await notif.dispatchAlert({event: 'backup_failed', title: 'S3 Fail', message: 'boom', severity: 'critical'});
    assert.equal(dup.skipped, true);
    assert.equal(dup.reason, 'deduplicated');

    const hist = await notif.getHistory(10);
    assert.ok(hist.length >= 2);
  } finally {
    srv.close();
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('cloud backup records explicit skipped outcome per target and exposes recoverableTargets', async () => {
  const dir = await mkTmp('cp-cb-cov-');
  try {
    const cb = createCloudBackup({dataDir: dir});
    await cb.saveConfig({
      endpoint: 'https://s3.example.invalid',
      bucket: 'test-bucket',
      accessKeyId: 'AKIAEXAMPLE',
      secretAccessKey: 'secret-example',
      encryptionPassword: 'pass'
    });
    const r = await cb.runBackup({targets: ['nonexistent-target'], encrypt: false});
    assert.equal(r.ok, false);
    assert.equal(r.status, 'skipped');
    assert.equal(r.skippedCount, 1);
    assert.deepEqual(r.recoverableTargets, []);
    assert.equal(r.results.length, 1);
    assert.equal(r.results[0].status, 'skipped');
    assert.equal(r.results[0].recoverable, false);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('findings asset detail endpoint derives exposure/recoverability from evidence and counts findings in SQL past 100 rows', async () => {
  const dir = await mkTmp('cp-asset-det-');
  const backupRoot = path.join(dir, 'backups');
  const dayDir = path.join(backupRoot, '2026-12-03');
  await fs.mkdir(dayDir, {recursive: true});
  await fs.writeFile(path.join(dayDir, 'manifest.txt'), [
    'backup_date=2026-12-03',
    'verified_at=2026-12-03T00:00:00Z',
    'last_restore_check=2026-12-03T00:01:00Z',
    'covered_assets=/var/lib/server-panel /etc/nginx/conf.d /srv/covered-site',
    'verified_sqlite_dbs=ai-chat.db',
    'missing_components=none'
  ].join('\n'));
  const store = createFindingsStore({dataDir: dir});
  try {
    // Insert 105 distinct open findings to prove SQL aggregation is NOT capped at 100
    for (let i = 0; i < 105; i++) {
      store.upsertFinding({assetType: 'website', assetId: 'lan.example.com', assetName: 'lan.example.com', ruleId: `rule-${i}`, title: `Finding ${i}`, severity: i === 0 ? 'HIGH' : 'LOW', location: `line:${i}`, owner: 'admin'});
    }
    let code = 0, data = null;
    const callDetail = async (id, siteObj) => {
      await handleFindingsRoutes({
        req: {method: 'GET'},
        url: new URL(`http://localhost/api/findings/asset/website/${id}`),
        user: {username: 'admin', role: 'admin'},
        admin: () => {},
        body: async () => ({}),
        send: (c, b) => { code = c; data = b; },
        audit: async () => {},
        findingsStore: store,
        websites: {async inventory() { return {sites: [siteObj], existing: [], external: []}; }},
        dockerSnapshot: async () => ({containers: [{ID: 'c1', Names: '/lan-web', Image: 'nginx', State: 'running', Ports: '127.0.0.1:4100->80/tcp'}]}),
        aiEngine: {async overview() { return {offline: true, workers: []}; }},
        getGiteaAuthHeaders: async () => ({}),
        backupRoot
      });
    };

    // 1. LAN-only website whose root is NOT in backup manifest: exposed=false, recoverable='unknown', openCount=105
    await callDetail('lan.example.com', {id: 's1', domain: 'lan.example.com', status: 'active', https: true, listeners: ['127.0.0.1:8080'], root: '/var/www/uncovered'});
    assert.equal(code, 200);
    assert.equal(data.security.openCount, 105);
    assert.equal(data.security.openHigh, 1);
    assert.equal(data.verdict.exposed, false);
    assert.equal(data.verdict.recoverable, 'unknown');
    assert.equal(data.recovery.coverage, 'config_only');
    assert.equal(data.recovery.lastRestoreCheck, '2026-12-03T00:01:00Z');

    // 2. Website with no listener evidence and covered root: exposed='unknown', recoverable=true
    await callDetail('covered.example.com', {id: 's2', domain: 'covered.example.com', status: 'active', root: '/srv/covered-site/public'});
    assert.equal(code, 200);
    assert.equal(data.verdict.exposed, 'unknown');
    assert.equal(data.verdict.recoverable, true);
    assert.equal(data.recovery.coverage, 'data_and_config');

    // 3. Website with public 0.0.0.0 listener: exposed=true
    await callDetail('pub.example.com', {id: 's3', domain: 'pub.example.com', status: 'active', listeners: ['0.0.0.0:443']});
    assert.equal(code, 200);
    assert.equal(data.verdict.exposed, true);
  } finally {
    store.close();
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('cron manager validates schedules, supports timezone, and prevents overlapping runs', async () => {
  assert.equal(validateCronSchedule('*/15 * * * *'), true);
  assert.equal(validateCronSchedule('@daily'), true);
  assert.equal(validateCronSchedule('99 * * * *'), false);
  assert.equal(validateCronSchedule('not a cron'), false);
  assert.equal(isCronDue('0 0 * * *', new Date('2026-01-01T00:00:00Z'), 'UTC'), true);

  const dir = await mkTmp('cp-cron-');
  try {
    const cm = createCronManager({dataDir: dir});
    await assert.rejects(() => cm.create({name: 'bad', schedule: '99 * * * *', type: 'shell', command: 'echo hi'}), err => err.status === 400);
    const task = await cm.create({name: 'slow', schedule: '@hourly', timezone: 'UTC', type: 'shell', command: 'sleep 0.4; echo done'});
    const [r1, r2] = await Promise.all([cm.runNow(task.id), cm.runNow(task.id)]);
    const skipped = [r1, r2].filter(r => r.skipped && r.reason === 'already_running');
    const ran = [r1, r2].filter(r => !r.skipped);
    assert.equal(skipped.length, 1);
    assert.equal(ran.length, 1);
    assert.equal(ran[0].exitCode, 0);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('ai-chat store enforces optimistic concurrency revision checks and pagination', async () => {
  const dir = await mkTmp('cp-chat-rev-');
  try {
    const store = createAiChatStore({dataDir: dir});
    const t = store.createThread('alice', {title: 'Tab test'});
    assert.equal(t.revision, 1);
    const saved = store.saveThreadMessages('alice', t.id, {
      title: 'Tab test',
      expectedRevision: 1,
      messages: [{role: 'user', content: 'hi'}]
    });
    assert.equal(saved.revision, 2);
    assert.throws(
      () => store.saveThreadMessages('alice', t.id, {
        title: 'Stale tab overwrite',
        expectedRevision: 1,
        messages: [{role: 'user', content: 'stale'}]
      }),
      err => err.status === 409 && err.code === 'THREAD_REVISION_CONFLICT'
    );
    store.createThread('alice', {title: 'Second thread'});
    const page1 = store.listThreads('alice', '', {limit: 1, offset: 0});
    const page2 = store.listThreads('alice', '', {limit: 1, offset: 1});
    assert.equal(page1.length, 1);
    assert.equal(page2.length, 1);
    assert.notEqual(page1[0].id, page2[0].id);
    store.close();
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('findings store deduplicates findings, ingests scans, and reopens expired suppressions', async () => {
  const dir = await mkTmp('cp-fnd-');
  try {
    const store = createFindingsStore({dataDir: dir});
    const f1 = store.upsertFinding({assetType: 'website', assetId: 'site-1', assetName: 'example.com', ruleId: 'tls-weak', title: 'Weak TLS', severity: 'HIGH', location: '443'});
    const f2 = store.upsertFinding({assetType: 'website', assetId: 'site-1', assetName: 'example.com', ruleId: 'tls-weak', title: 'Weak TLS', severity: 'HIGH', location: '443'});
    assert.equal(f1.id, f2.id);
    assert.equal(f2.occurrences, 2);

    // Expired suppression automatically reopens
    store.updateFinding(f1.id, {status: 'suppressed', suppressionExpiresAt: Date.now() - 1000, retestNotes: 'temporary'});
    const listed = store.listFindings({status: 'open'});
    assert.equal(listed.items.some(x => x.id === f1.id), true);

    const ing = store.ingestSecurityScan({
      directory: '/srv/app',
      secrets: [{file: 'a.env', line: 3, type: 'AWS Access Key ID', severity: 'CRITICAL', preview: 'AKIA...1234'}],
      dependencies: [],
      containerVulnerabilities: []
    });
    assert.equal(ing.ingested, 1);
    assert.equal(store.listFindings().summary.openCritical, 1);
    store.close();
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});
