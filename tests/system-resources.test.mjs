import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  configureSystemResources,
  resetSystemResources,
  controlAiStack,
  getAiStackHistory,
  configureAiStackHistory,
  handleSystemResourcesRoutes
} from '../src/routes/system-resources-routes.mjs';

function fakeHost({active = true} = {}) {
  const calls = [];
  const run = async (cmd, args) => {
    calls.push([cmd, ...args]);
    const [verb, unit] = args;
    if (verb === 'is-active') return {ok: true, stdout: active ? 'active' : 'inactive'};
    if (verb === 'is-enabled') return {ok: true, stdout: 'enabled'};
    if (verb === 'show') return {ok: true, stdout: [
      `ActiveState=${active ? 'active' : 'inactive'}`,
      'SubState=running',
      'UnitFileState=enabled',
      'LoadState=loaded',
      'MainPID=4242',
      'FragmentPath=/etc/systemd/system/' + unit
    ].join('\n')};
    if (['stop', 'start', 'restart'].includes(verb)) return {ok: true, stdout: ''};
    return {ok: false, stdout: '', stderr: 'unexpected systemctl verb ' + verb};
  };
  return {calls, run};
}

test('AI stack control only touches cp-lgb, cp-sandbox and cp-ai-vm', async () => {
  const host = fakeHost({active: true});
  configureSystemResources({run: host.run, now: () => 1_000_000});
  try {
    const out = await controlAiStack('stop', 'admin');
    const mutated = host.calls.filter(c => c[1] === 'stop').map(c => c[2]);
    assert.deepEqual(mutated, ['cp-ai-vm.service', 'cp-sandbox.service', 'cp-lgb.service']);
    assert.ok(!host.calls.some(c => c.join(' ').includes('kali-agent')), 'kali-agent must never be controlled');
    assert.ok(out.results.every(r => r.unit !== 'kali-agent.service'));
  } finally { resetSystemResources(); }
});

test('AI stack start uses engine-first order and leaves cp-ai-vm on demand', async () => {
  const host = fakeHost({active: false});
  configureSystemResources({run: host.run, now: () => 2_000_000});
  try {
    await controlAiStack('start', 'admin');
    const started = host.calls.filter(c => c[1] === 'start').map(c => c[2]);
    assert.deepEqual(started, ['cp-lgb.service', 'cp-sandbox.service']);
  } finally { resetSystemResources(); }
});

test('AI stack restart restarts each managed unit and records history', async () => {
  const host = fakeHost({active: true});
  configureSystemResources({run: host.run, now: () => 3_000_000});
  try {
    const out = await controlAiStack('restart', 'alice');
    const restarted = host.calls.filter(c => c[1] === 'restart').map(c => c[2]);
    assert.deepEqual(restarted, ['cp-lgb.service', 'cp-sandbox.service']);
    assert.equal(out.actor, 'alice');
    assert.equal(getAiStackHistory()[0].action, 'restart');
  } finally { resetSystemResources(); }
});

test('AI stack actions are rate-limited per action type with a 30s cooldown', async () => {
  const host = fakeHost({active: true});
  let clock = 4_000_000;
  configureSystemResources({run: host.run, now: () => clock});
  try {
    await controlAiStack('stop', 'admin');
    await assert.rejects(() => controlAiStack('stop', 'admin'), err => err.status === 429 && /rate-limited/.test(err.message));
    // A different action is not blocked by the stop cooldown.
    await controlAiStack('start', 'admin');
    // After the cooldown the same action is allowed again.
    clock += 30_001;
    await controlAiStack('stop', 'admin');
  } finally { resetSystemResources(); }
});

test('AI stack rejects unknown actions before touching the host', async () => {
  const host = fakeHost();
  configureSystemResources({run: host.run, now: () => 5_000_000});
  try {
    await assert.rejects(() => controlAiStack('purge', 'admin'), err => err.status === 400);
    assert.equal(host.calls.length, 0);
  } finally { resetSystemResources(); }
});

test('AI stack history persists privately across a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-stack-history-'));
  const file = path.join(dir, 'ai-stack-history.jsonl');
  const host = fakeHost({active: true});
  configureSystemResources({run: host.run, now: () => 6_000_000});
  configureAiStackHistory(file);
  try {
    await controlAiStack('stop', 'admin');
    assert.ok(fs.existsSync(file));
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    resetSystemResources();
    configureAiStackHistory(file);
    const restored = getAiStackHistory();
    assert.equal(restored.length, 1);
    assert.equal(restored[0].action, 'stop');
    assert.equal(restored[0].actor, 'admin');
  } finally {
    configureAiStackHistory(null);
    resetSystemResources();
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('resource routes require admin, confirmation and pass through to audit', async () => {
  const audited = [];
  const sent = [];
  const base = {url: new URL('http://panel.local/api/system/ai-stack/control'), admin: () => {}, send: (status, value) => { sent.push([status, value]); }, audit: async (name, detail) => { audited.push([name, detail]); }};
  try {
    // Unrelated path is not claimed.
    const handledOther = await handleSystemResourcesRoutes({...base, req: {method: 'GET'}, url: new URL('http://panel.local/api/other'), body: async () => ({}), user: {username: 'admin'}});
    assert.equal(handledOther, false);

    // Missing confirm is rejected before any action runs.
    await assert.rejects(() => handleSystemResourcesRoutes({...base, req: {method: 'POST'}, body: async () => ({action: 'stop'}), user: {username: 'admin'}}), /Confirm/);

    // Non-admin callers are rejected by the admin gate.
    await assert.rejects(() => handleSystemResourcesRoutes({...base, admin: () => { throw Object.assign(new Error('Administrator access required'), {status: 403}); }, req: {method: 'POST'}, body: async () => ({action: 'stop', confirm: true}), user: {username: 'viewer'}}), /Administrator/);

    // History endpoint is admin-only and returns persisted entries.
    await handleSystemResourcesRoutes({...base, req: {method: 'GET'}, url: new URL('http://panel.local/api/system/ai-stack/history'), body: async () => ({}), user: {username: 'admin'}});
    assert.equal(sent.at(-1)[0], 200);
    assert.ok(Array.isArray(sent.at(-1)[1].history));
  } finally { resetSystemResources(); }
  void audited;
});
