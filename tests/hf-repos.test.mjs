import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createHfRepos, validateRepoId, validateRepoPath} from '../src/hf-repos.mjs';
import {createAiEngine} from '../src/ai-engine.mjs';
import {createPanel} from '../src/server.mjs';
import {initializeAdministrator} from '../src/identity.mjs';

const REPO = 'acme/tiny-gguf';
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

function makeHub(state) {
  return async url => {
    const u = String(url);
    if (u.includes('/api/models?')) {
      return Response.json([{id: REPO, downloads: 1234, likes: 7, pipeline_tag: 'text-generation', tags: ['gguf', 'test']}]);
    }
    if (u.includes('/resolve/')) {
      const rel = decodeURIComponent(u.split('/resolve/')[1].split('/').slice(1).join('/'));
      const buf = state.files.get(rel);
      if (!buf) return new Response('not found', {status: 404});
      if (state.corrupt.has(rel)) return new Response(Buffer.alloc(buf.length, 88), {status: 200});
      return new Response(buf, {status: 200, headers: {'content-length': String(buf.length)}});
    }
    if (u.includes('/api/models/')) {
      const siblings = [...state.files.entries()].map(([p, b]) => ({
        rfilename: p, size: b.length, blobId: 'blob-' + p, lfs: {sha256: sha256(b), size: b.length}
      }));
      return Response.json({sha: state.sha, gated: false, pipeline_tag: 'text-generation', downloads: 5, likes: 1, lastModified: '2026-01-01T00:00:00.000Z', siblings});
    }
    return new Response('nf', {status: 404});
  };
}

async function fixture(t, {env = {}, fetchImpl, mountsText} = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hf-repos-test-'));
  t.after(async () => { await fs.rm(dir, {recursive: true, force: true}); });
  const dataDir = path.join(dir, 'data');
  const mirrorDir = path.join(dir, 'mirror');
  const modelDir = path.join(dir, 'models');
  const cacheDir = path.join(dir, 'cache', 'hub');
  const driveDir = path.join(dir, 'driveA');
  await Promise.all([dataDir, mirrorDir, modelDir, cacheDir, driveDir].map(p => fs.mkdir(p, {recursive: true})));
  const state = {
    sha: 'a'.repeat(40),
    files: new Map([
      ['model.gguf', Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(2048, 1)])],
      ['config.json', Buffer.from('{"architecture":"test"}')],
      ['nested/tokenizer.json', Buffer.from('{"vocab":1}')]
    ]),
    corrupt: new Set(),
    resolveHits: []
  };
  const baseHub = makeHub(state);
  const hub = fetchImpl || (async (url, opts) => {
    if (String(url).includes('/resolve/')) state.resolveHits.push(String(url));
    return baseHub(url, opts);
  });
  const svc = createHfRepos({
    dataDir, mirrorDir, modelDir, cacheDir, fetchImpl: hub, env,
    mountsText: mountsText ?? ('/dev/root / ext4 rw 0 0\n/dev/sda1 ' + driveDir + ' ext4 rw 0 0\ntmpfs /tmp tmpfs rw 0 0\n')
  });
  return {dir, dataDir, mirrorDir, modelDir, cacheDir, driveDir, state, svc};
}

test('validateRepoId and validateRepoPath reject traversal and malformed ids', () => {
  assert.equal(validateRepoId('Qwen/Qwen2.5-1.5B-Instruct-GGUF'), 'Qwen/Qwen2.5-1.5B-Instruct-GGUF');
  for (const badId of ['../evil', 'a/b/c', 'noslash', '/leading', 'owner/', 'a..b/c', '', 'a b/c']) {
    assert.throws(() => validateRepoId(badId), /Invalid Hugging Face repository id/);
  }
  assert.equal(validateRepoPath('nested/model.gguf'), 'nested/model.gguf');
  for (const badPath of ['../secret.gguf', '/abs.gguf', 'a/../b.gguf', 'a//b.gguf', 'a\\b.gguf', '']) {
    assert.throws(() => validateRepoPath(badPath), /Invalid repository file path/);
  }
});

test('syncRepo mirrors a whole repository locally with SHA-256 verification and manifest', async t => {
  const {svc, mirrorDir, state} = await fixture(t);
  const result = await svc.syncRepo(REPO);
  assert.equal(result.status, 'updated');
  assert.equal(result.offline, false);
  assert.equal(state.resolveHits.length, 3);
  const repoPath = path.join(mirrorDir, 'acme__tiny-gguf');
  assert.equal(await fs.readFile(path.join(repoPath, 'config.json'), 'utf8'), '{"architecture":"test"}');
  assert.equal((await fs.stat(path.join(repoPath, 'model.gguf'))).size, state.files.get('model.gguf').length);
  assert.equal((await fs.stat(path.join(repoPath, 'nested/tokenizer.json'))).size, state.files.get('nested/tokenizer.json').length);

  const catalog = await svc.catalog();
  assert.equal(catalog.repos.length, 1);
  assert.equal(catalog.repos[0].repoId, REPO);
  assert.equal(catalog.repos[0].commitSha, state.sha);
  assert.equal(catalog.repos[0].files.length, 3);
  assert.equal(catalog.repos[0].files.find(f => f.path === 'model.gguf').sha256, sha256(state.files.get('model.gguf')));

  const again = await svc.syncRepo(REPO);
  assert.equal(again.status, 'up-to-date');
  assert.equal(state.resolveHits.length, 3, 'unchanged files must not be re-downloaded');
});

test('checkSync reports update-available and sync fetches only changed files', async t => {
  const {svc, state} = await fixture(t);
  await svc.syncRepo(REPO);
  state.sha = 'b'.repeat(40);
  state.files.set('config.json', Buffer.from('{"architecture":"v2"}'));
  state.resolveHits.length = 0;

  const check = await svc.checkSync(REPO);
  assert.equal(check.results[0].status, 'update-available');
  assert.deepEqual(check.results[0].changedFiles, ['config.json']);
  assert.equal(check.results[0].remoteSha, 'b'.repeat(40));

  const synced = await svc.syncRepo(REPO);
  assert.deepEqual(synced.downloaded, ['config.json']);
  assert.equal(state.resolveHits.length, 1);

  const after = await svc.checkSync(REPO);
  assert.equal(after.results[0].status, 'up-to-date');
});

test('corrupt download is rejected, partial file discarded, nothing registered', async t => {
  const {svc, mirrorDir, state} = await fixture(t);
  state.corrupt.add('model.gguf');
  await assert.rejects(() => svc.syncRepo(REPO, {filenames: ['model.gguf']}), /Checksum mismatch/);
  const repoPath = path.join(mirrorDir, 'acme__tiny-gguf');
  await assert.rejects(() => fs.stat(path.join(repoPath, 'model.gguf')));
  await assert.rejects(() => fs.stat(path.join(repoPath, 'model.gguf.part')));
  const failedCatalog = await svc.catalog();
  assert.equal(failedCatalog.repos.length, 1, 'failed mirror should stay visible with resumable state');
  assert.equal(failedCatalog.repos[0].syncStatus, 'failed');
  assert.equal(failedCatalog.repos[0].lastSyncStatus, 'failed');
  assert.ok(!failedCatalog.repos[0].files.some(f => f.path === 'model.gguf'));

  state.corrupt.clear();
  const retry = await svc.syncRepo(REPO, {filenames: ['model.gguf']});
  assert.equal(retry.status, 'updated');
  assert.ok(await fs.stat(path.join(repoPath, 'model.gguf')));
  assert.equal((await svc.catalog()).repos[0].syncStatus, 'complete');
});

test('HF CDN redirect hosts (*.hf.co) are accepted, unknown hosts refused', async t => {
  const fakeResponse = (buf, url) => ({
    ok: true, status: 200, url,
    body: new ReadableStream({start(c) { c.enqueue(new Uint8Array(buf)); c.close(); }})
  });
  let hubFn = async () => { throw new Error('unset'); };
  const ok = await fixture(t, {fetchImpl: (url, opts) => hubFn(url, opts)});
  hubFn = async (url, opts) => {
    const res = await makeHub(ok.state)(url, opts);
    if (!String(url).includes('/resolve/')) return res;
    const rel = decodeURIComponent(String(url).split('/resolve/')[1].split('/').slice(1).join('/'));
    return fakeResponse(Buffer.from(await res.arrayBuffer()), 'https://us.aws.cdn.hf.co/' + rel);
  };
  const mirrored = await ok.svc.syncRepo(REPO, {filenames: ['model.gguf']});
  assert.equal(mirrored.status, 'updated');

  let evilFn = async () => { throw new Error('unset'); };
  const evil = await fixture(t, {fetchImpl: (url, opts) => evilFn(url, opts)});
  evilFn = async (url, opts) => {
    const res = await makeHub(evil.state)(url, opts);
    if (!String(url).includes('/resolve/')) return res;
    return fakeResponse(Buffer.from(await res.arrayBuffer()), 'https://evil.example.com/steal');
  };
  await assert.rejects(() => evil.svc.syncRepo(REPO, {filenames: ['model.gguf']}), /untrusted host/);
  assert.equal((await evil.svc.catalog()).repos[0].syncStatus, 'failed');
});

test('offline mode and Hub outages fall back to the local mirror', async t => {
  const f = await fixture(t);
  await f.svc.syncRepo(REPO);

  let calls = 0;
  const offlineSvc = createHfRepos({
    dataDir: f.dataDir, mirrorDir: f.mirrorDir, modelDir: f.modelDir, cacheDir: f.cacheDir,
    env: {HF_HUB_OFFLINE: '1'},
    fetchImpl: async () => { calls++; throw new Error('network must not be called in offline mode'); }
  });

  const found = await offlineSvc.search('tiny');
  assert.equal(found.source, 'local');
  assert.equal(found.offline, true);
  assert.deepEqual(found.results.map(r => r.id), [REPO]);

  const info = await offlineSvc.repoInfo(REPO);
  assert.equal(info.source, 'local');
  assert.equal(info.files.length, 3);

  const check = await offlineSvc.checkSync(REPO);
  assert.equal(check.results[0].status, 'offline-unknown');

  const localOnly = await offlineSvc.syncRepo(REPO);
  assert.equal(localOnly.status, 'local-only');
  assert.equal(localOnly.offline, true);

  await assert.rejects(() => offlineSvc.syncRepo('acme/not-mirrored'), /offline mode.*not mirrored locally/);
  await assert.rejects(() => offlineSvc.repoInfo('acme/not-mirrored'), /not mirrored locally yet/);
  assert.equal(calls, 0);

  const status = await offlineSvc.status();
  assert.equal(status.online, false);
  assert.equal(status.offlineMode, true);
  assert.equal(status.trackedRepos, 1);

  const downSvc = createHfRepos({
    dataDir: f.dataDir, mirrorDir: f.mirrorDir, modelDir: f.modelDir, cacheDir: f.cacheDir,
    env: {},
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); }
  });
  const fallback = await downSvc.search('tiny');
  assert.equal(fallback.offline, true);
  assert.equal(fallback.source, 'local');
  assert.deepEqual(fallback.results.map(r => r.id), [REPO]);
  assert.equal((await downSvc.status()).online, false);
});

test('importFromCache mirrors cached repos without network; exposeModel links GGUF into model dir', async t => {
  const f = await fixture(t, {fetchImpl: async () => { throw new Error('offline'); }});
  const rev = 'c'.repeat(40);
  const cacheRepo = path.join(f.cacheDir, 'models--acme--tiny-gguf', 'snapshots', rev);
  const blobDir = path.join(f.cacheDir, 'models--acme--tiny-gguf', 'blobs');
  await fs.mkdir(cacheRepo, {recursive: true});
  await fs.mkdir(blobDir, {recursive: true});
  const gguf = Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(512, 2)]);
  const blobPath = path.join(blobDir, sha256(gguf));
  await fs.writeFile(blobPath, gguf);
  await fs.symlink(blobPath, path.join(cacheRepo, 'model.gguf'));
  await fs.writeFile(path.join(cacheRepo, 'config.json'), '{"cached":true}');

  const catalogBefore = await f.svc.catalog();
  assert.equal(catalogBefore.cachedRepos.length, 1);
  assert.equal(catalogBefore.cachedRepos[0].repoId, REPO);
  assert.equal(catalogBefore.cachedRepos[0].alreadyMirrored, false);

  const imported = await f.svc.importFromCache({repoId: REPO});
  assert.equal(imported.imported.length, 1);
  assert.deepEqual(imported.imported[0].files.sort(), ['config.json', 'model.gguf']);
  const mirrored = path.join(f.mirrorDir, 'acme__tiny-gguf', 'model.gguf');
  assert.equal((await fs.stat(mirrored)).size, gguf.length);

  const exposed = await f.svc.exposeModel(REPO, 'model.gguf');
  assert.equal(exposed.exposedAs, 'model.gguf');
  assert.equal((await fs.readFile(path.join(f.modelDir, 'model.gguf'))).length, gguf.length);
  const localFiles = (await f.svc.catalog()).localModelFiles;
  assert.deepEqual(localFiles.map(x => x.filename), ['model.gguf']);

  await assert.rejects(() => f.svc.exposeModel(REPO, 'config.json'), /Only \.gguf files/);
  await assert.rejects(() => f.svc.exposeModel(REPO, 'missing.gguf'), /not part of the local mirror/);
  await assert.rejects(() => f.svc.deleteRepo('acme/nope'), /not mirrored locally/);
});

test('drives are detected and mirroring honours the selected drive', async t => {
  const f = await fixture(t);
  const drives = await f.svc.drives();
  const root = drives.find(d => d.mountPoint === '/');
  assert.ok(root, 'root drive should be detected');
  assert.equal(root.isDefault, true);
  const chosen = drives.find(d => d.mountPoint === f.driveDir);
  assert.ok(chosen, 'injected drive should be detected');
  assert.equal(chosen.selectable, true);
  assert.ok(chosen.freeBytes > 0);
  assert.ok(!drives.some(d => d.mountPoint === '/tmp'), 'tmpfs must be excluded');

  const base = path.join(f.driveDir, 'cp-panel-hf-repos');
  const res = await f.svc.syncRepo(REPO, {storageBase: base});
  assert.equal(res.status, 'updated');
  assert.ok(await fs.stat(path.join(base, 'acme__tiny-gguf', 'model.gguf')));
  await assert.rejects(() => fs.stat(path.join(f.mirrorDir, 'acme__tiny-gguf', 'model.gguf')));

  const catalog = await f.svc.catalog();
  assert.equal(catalog.repos[0].mirrorBase, base);
  assert.ok(catalog.repos[0].mirrorDir.startsWith(base));

  await assert.rejects(() => f.svc.syncRepo(REPO, {storageBase: path.join(f.driveDir, 'elsewhere')}), /already mirrored on/);
  await assert.rejects(() => f.svc.syncRepo('acme/other', {storageBase: '/etc/evil'}), /Storage location is not allowed/);

  const removed = await f.svc.deleteRepo(REPO);
  assert.equal(removed.dir, path.join(base, 'acme__tiny-gguf'));
  await assert.rejects(() => fs.stat(removed.dir));
});

test('panel-stored token is used for Hub requests and never exposed in status', async t => {
  const seen = [];
  let hubFn = async () => { throw new Error('unset'); };
  const f = await fixture(t, {fetchImpl: (url, opts) => hubFn(url, opts)});
  hubFn = async (url, opts) => { seen.push(opts?.headers?.Authorization || null); return makeHub(f.state)(url, opts); };

  assert.equal((await f.svc.status()).hasToken, false);
  assert.deepEqual(await f.svc.setToken('hf_testtoken1234567890'), {hasToken: true, tokenSource: 'panel'});
  await f.svc.syncRepo(REPO, {filenames: ['config.json']});
  assert.ok(seen.includes('Bearer hf_testtoken1234567890'), 'saved token should be sent to the Hub');
  const st = await f.svc.status();
  assert.equal(st.hasToken, true);
  assert.equal(st.tokenSource, 'panel');
  assert.ok(!JSON.stringify(st).includes('hf_testtoken1234567890'), 'token value must never be returned');
  assert.deepEqual(await f.svc.clearToken(), {hasToken: false, tokenSource: null});
  await assert.rejects(() => f.svc.setToken('short'), /Invalid token/);
});

test('syncMany mirrors multiple repos in one batch and isolates per-repo failures', async t => {
  const f = await fixture(t);
  const sum = await f.svc.syncMany([REPO, 'acme/second-repo', 'badid-no-slash']);
  assert.equal(sum.results.length, 3);
  assert.equal(sum.results[0].status, 'updated');
  assert.equal(sum.results[1].status, 'updated');
  assert.equal(sum.results[2].status, 'failed');
  assert.deepEqual(sum.failed, ['badid-no-slash']);
  const catalog = await f.svc.catalog();
  assert.deepEqual(catalog.repos.map(r => r.repoId).sort(), [REPO, 'acme/second-repo'].sort());
  await assert.rejects(() => f.svc.syncMany([]), /at least one repository/);
  const again = await f.svc.syncMany([REPO, 'acme/second-repo'], {concurrency: 1});
  assert.ok(again.results.every(r => r.status === 'up-to-date'));
});

test('panel routes: auth, confirm gates, background mirror job, check, expose, delete', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hf-repos-panel-'));
  const dataDir = path.join(dir, 'data');
  const mirrorDir = path.join(dir, 'mirror');
  const modelDir = path.join(dir, 'models');
  const cacheDir = path.join(dir, 'cache');
  await Promise.all([dataDir, mirrorDir, modelDir, cacheDir].map(p => fs.mkdir(p, {recursive: true})));
  await fs.writeFile(path.join(dir, 'cp-lgb.service'), '[Unit]\n');
  await fs.writeFile(path.join(dir, 'cp-lgb'), 'bin');
  await fs.writeFile(path.join(dir, 'config.toml'), 'x');

  const state = {sha: 'd'.repeat(40), files: new Map([['model.gguf', Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(256, 3)])], ['README.md', Buffer.from('# tiny')]]), corrupt: new Set()};
  const hf = createHfRepos({dataDir, mirrorDir, modelDir, cacheDir, fetchImpl: makeHub(state), env: {}});
  const aiEngine = createAiEngine({
    root: process.cwd(), dataDir: dir,
    unitPath: path.join(dir, 'cp-lgb.service'), binaryPath: path.join(dir, 'cp-lgb'),
    configPath: path.join(dir, 'config.toml'), stateDir: dir,
    execute: async () => 'LoadState=loaded\nActiveState=active\nSubState=running\nUnitFileState=enabled\nMainPID=1\n',
    request: async () => new Response(JSON.stringify({status: 'ok'}), {status: 200})
  });
  await initializeAdministrator(dataDir, {username: 'admin', password: 'StrongTestPassword!123', confirmation: 'StrongTestPassword!123'});
  const panel = await createPanel({dataDir, port: 0, automaticVerification: false, aiEngineService: aiEngine, hfReposService: hf});
  await new Promise(resolve => panel.server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + panel.server.address().port;
  try {
    assert.equal((await fetch(base + '/api/ai-engine/hf-repos/catalog')).status, 401);
    const login = await (await fetch(base + '/api/login', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({username: 'admin', password: 'StrongTestPassword!123'})})).json();
    const auth = {Authorization: 'Bearer ' + login.token, 'Content-Type': 'application/json', 'X-Panel-Intent': 'manage'};

    const search = await (await fetch(base + '/api/ai-engine/hf-repos/search?q=tiny', {headers: auth})).json();
    assert.equal(search.results[0].id, REPO);
    assert.equal(search.source, 'huggingface');

    const drivesRes = await (await fetch(base + '/api/ai-engine/hf-repos/drives', {headers: auth})).json();
    assert.ok(drivesRes.drives.some(d => d.mountPoint === '/'), 'drives endpoint should list the root drive');

    const noTokConfirm = await fetch(base + '/api/ai-engine/hf-repos/token', {method: 'POST', headers: auth, body: JSON.stringify({token: 'hf_routetoken123456'})});
    assert.equal(noTokConfirm.status, 400);
    const tokRes = await fetch(base + '/api/ai-engine/hf-repos/token', {method: 'POST', headers: auth, body: JSON.stringify({token: 'hf_routetoken123456', confirm: true})});
    assert.equal(tokRes.status, 200);
    const tokText = await tokRes.text();
    assert.ok(tokText.includes('"hasToken":true'));
    assert.ok(!tokText.includes('hf_routetoken123456'), 'token value must never be returned by the API');
    const tokStatus = await (await fetch(base + '/api/ai-engine/hf-repos/status', {headers: auth})).json();
    assert.equal(tokStatus.tokenSource, 'panel');

    const noManyConfirm = await fetch(base + '/api/ai-engine/hf-repos/sync-many', {method: 'POST', headers: auth, body: JSON.stringify({repoIds: [REPO]})});
    assert.equal(noManyConfirm.status, 400);

    const noConfirm = await fetch(base + '/api/ai-engine/hf-repos/sync', {method: 'POST', headers: auth, body: JSON.stringify({repoId: REPO})});
    assert.equal(noConfirm.status, 400);

    const started = await fetch(base + '/api/ai-engine/hf-repos/sync', {method: 'POST', headers: auth, body: JSON.stringify({repoId: REPO, confirm: true})});
    assert.equal(started.status, 202);

    let catalog = null;
    for (let i = 0; i < 50 && catalog?.repos?.length !== 1; i++) {
      await new Promise(r => setTimeout(r, 100));
      catalog = await (await fetch(base + '/api/ai-engine/hf-repos/catalog', {headers: auth})).json();
    }
    assert.equal(catalog.repos.length, 1, 'background mirror job should register the repo');
    assert.equal((await fs.stat(path.join(mirrorDir, 'acme__tiny-gguf', 'model.gguf'))).size, 260);

    const check = await (await fetch(base + '/api/ai-engine/hf-repos/check?repo=' + encodeURIComponent(REPO), {headers: auth})).json();
    assert.equal(check.results[0].status, 'up-to-date');

    const exposed = await (await fetch(base + '/api/ai-engine/hf-repos/expose', {method: 'POST', headers: auth, body: JSON.stringify({repoId: REPO, filename: 'model.gguf', confirm: true})})).json();
    assert.equal(exposed.exposedAs, 'model.gguf');
    assert.ok(await fs.stat(path.join(modelDir, 'model.gguf')));

    const deleted = await fetch(base + '/api/ai-engine/hf-repos/delete', {method: 'POST', headers: auth, body: JSON.stringify({repoId: REPO, confirm: true})});
    assert.equal(deleted.status, 200);
    await assert.rejects(() => fs.stat(path.join(mirrorDir, 'acme__tiny-gguf')));
    await assert.rejects(() => fs.stat(path.join(modelDir, 'model.gguf')));

    const manyRes = await fetch(base + '/api/ai-engine/hf-repos/sync-many', {method: 'POST', headers: auth, body: JSON.stringify({repoIds: [REPO, 'acme/second-repo'], confirm: true})});
    assert.equal(manyRes.status, 202);
    let cat2 = null;
    for (let i = 0; i < 50 && cat2?.repos?.length !== 2; i++) {
      await new Promise(r => setTimeout(r, 100));
      cat2 = await (await fetch(base + '/api/ai-engine/hf-repos/catalog', {headers: auth})).json();
    }
    assert.equal(cat2.repos.length, 2, 'batch job should mirror both repositories');
  } finally {
    await panel.shutdown();
    await fs.rm(dir, {recursive: true, force: true});
  }
});
