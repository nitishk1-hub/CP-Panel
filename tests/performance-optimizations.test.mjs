import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {panelBuild} from '../src/panel-build.mjs';
import {createPanel} from '../src/server.mjs';
import {createThreatSecurity} from '../src/threat-security.mjs';
import {dockerSnapshot, invalidateDockerSnapshotCache} from '../src/management.mjs';

function rawRequest(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port, path: reqPath, method: 'GET', headers}, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
    });
    req.on('error', reject);
    req.end();
  });
}

test('Static assets serve brotli/gzip with immutable cache headers on versioned URLs and no-store on HTML', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-panel-perf-'));
  const app = await createPanel({port: 0, dataDir, automaticVerification: false});
  try {
    await new Promise((resolve, reject) => {
      app.server.once('error', reject);
      app.server.listen(0, '127.0.0.1', resolve);
    });
    const port = app.server.address().port;
    const build = await panelBuild(process.cwd());
    assert.ok(build && build.length >= 8);

    // HTML stays no-store even with query params
    const htmlRes = await rawRequest(port, '/?v=' + build, {'Accept-Encoding': 'gzip, br'});
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers['cache-control'], 'no-store');

    // Versioned JS gets immutable cache + brotli compression
    const brRes = await rawRequest(port, `/app.js?v=${build}`, {'Accept-Encoding': 'gzip, br'});
    assert.equal(brRes.status, 200);
    assert.equal(brRes.headers['content-encoding'], 'br');
    assert.equal(brRes.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.match(String(brRes.headers['vary'] || ''), /Accept-Encoding/i);
    const decodedBr = zlib.brotliDecompressSync(brRes.body).toString('utf8');
    assert.ok(decodedBr.length > 1000);

    // Versioned JS with gzip only gets gzip
    const gzRes = await rawRequest(port, `/app.js?v=${build}`, {'Accept-Encoding': 'br;q=0, gzip'});
    assert.equal(gzRes.status, 200);
    assert.equal(gzRes.headers['content-encoding'], 'gzip');
    assert.equal(gzRes.headers['cache-control'], 'public, max-age=31536000, immutable');
    const decodedGz = zlib.gunzipSync(gzRes.body).toString('utf8');
    assert.equal(decodedGz, decodedBr);

    // Unversioned JS stays no-store
    const unversioned = await rawRequest(port, '/app.js', {'Accept-Encoding': 'identity'});
    assert.equal(unversioned.status, 200);
    assert.equal(unversioned.headers['cache-control'], 'no-store');
    assert.equal(unversioned.headers['content-encoding'], undefined);
  } finally {
    await app.shutdown();
    await fs.rm(dataDir, {recursive: true, force: true});
  }
});

test('dockerSnapshot coalesces concurrent calls and supports fast mode without docker stats', async () => {
  invalidateDockerSnapshotCache();
  const [a, b] = await Promise.all([
    dockerSnapshot({includeStats: false}),
    dockerSnapshot({includeStats: false})
  ]);
  assert.strictEqual(a, b, 'Concurrent calls should coalesce to the exact same promise/object');
  assert.ok(Array.isArray(a.containers));
  assert.deepEqual(a.stats, [], 'Fast snapshot should omit blocking docker stats');

  const c = await dockerSnapshot({includeStats: false});
  assert.strictEqual(c, a, 'Subsequent call within TTL should reuse cached snapshot');

  invalidateDockerSnapshotCache();
});

test('createThreatSecurity backs off IDS watcher when protection mode is off', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-panel-threat-'));
  let idsWatchCalls = 0;
  let idsCloseCalls = 0;
  const fakeIds = {
    watch: () => { idsWatchCalls++; },
    close: () => { idsCloseCalls++; },
    status: async () => ({prepared: false, active: false, events: []}),
    action: async () => {},
    test: async () => {}
  };
  const fakeWeb = {
    status: async () => ({ready: false}),
    config: async () => ({mode: 'off', revision: 'r1'}),
    mode: async () => {},
    test: async () => {},
    reports: async () => ({events: [], geo: {}, retained: 0})
  };
  const fakeResp = {status: async () => ({active: false}), disable: async () => {}, enable: async () => {}};
  const fakeEdge = {status: async () => ({mode: 'off', active: false}), apply: async () => {}};
  const sec = createThreatSecurity({dataDir, webProvider: fakeWeb, ids: fakeIds, response: fakeResp, edge: fakeEdge});
  try {
    sec.watch();
    await new Promise(r => setTimeout(r, 40));
    assert.equal(idsWatchCalls, 0, 'IDS watch should not run when protection mode is off');
    assert.ok(idsCloseCalls >= 1, 'IDS watch should be ensured stopped when mode is off');
  } finally {
    sec.close();
    await fs.rm(dataDir, {recursive: true, force: true});
  }
});
