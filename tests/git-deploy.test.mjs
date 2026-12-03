import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {createGitDeploy, verifyGiteaSignature} from '../src/git-deploy.mjs';

test('verifyGiteaSignature validates HMAC-SHA256 signatures strictly', () => {
  const secret = 'super-secret-gitea-key';
  const body = Buffer.from(JSON.stringify({ref: 'refs/heads/main'}));
  const sig = crypto.createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(verifyGiteaSignature(body, sig, secret), true);
  assert.equal(verifyGiteaSignature(body, 'sha256=' + sig, secret), true);
  assert.equal(verifyGiteaSignature(body, 'deadbeef', secret), false);
  assert.equal(verifyGiteaSignature(body, '', secret), false);
});

test('Git Auto-Deploy creates pipeline, enforces HMAC webhook signature, ignores other branches, and rolls back on health failure', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-gitdeploy-test-'));
  const commands = [];
  const alerts = [];
  let shaCall = 0;

  const deploy = createGitDeploy({
    dataDir: dir,
    notifications: {
      async dispatchAlert(a) { alerts.push(a); }
    },
    runExec: async (cmd, args) => {
      commands.push([cmd, ...args].join(' '));
      if (cmd === 'git' && args[0] === 'rev-parse') {
        shaCall++;
        return {stdout: shaCall === 1 ? '111111111111\n' : '222222222222\n', stderr: ''};
      }
      return {stdout: 'ok\n', stderr: ''};
    },
    fetchImpl: async () => ({ok: false, status: 503})
  });

  try {
    const p = await deploy.create({
      name: 'Demo Service',
      repo: 'cyber/demo',
      branch: 'main',
      workDir: dir,
      testCmd: 'echo test-ok',
      deployCmd: 'echo deploy-ok',
      healthUrl: 'http://127.0.0.1:19999/health'
    });
    assert.ok(p.webhookSecret && p.webhookSecret.length >= 32);

    // List masks secret
    const listed = await deploy.list();
    assert.equal(listed.length, 1);
    assert.match(listed[0].webhookSecret, /^••••/);
    assert.notEqual(listed[0].webhookSecret, p.webhookSecret);

    // Invalid signature rejected
    const rawMain = Buffer.from(JSON.stringify({ref: 'refs/heads/main', after: '222222222222'}));
    await assert.rejects(
      () => deploy.handleWebhook({pipelineId: p.id, rawBody: rawMain, signatureHeader: 'bad', payload: {ref: 'refs/heads/main'}}),
      err => err.status === 403
    );

    // Non-matching branch ignored even with valid signature
    const rawDev = Buffer.from(JSON.stringify({ref: 'refs/heads/dev'}));
    const sigDev = crypto.createHmac('sha256', p.webhookSecret).update(rawDev).digest('hex');
    const ignored = await deploy.handleWebhook({pipelineId: p.id, rawBody: rawDev, signatureHeader: sigDev, payload: {ref: 'refs/heads/dev'}});
    assert.equal(ignored.accepted, false);

    // Valid main webhook triggers deploy, fails health check, and auto-rolls back to prevSha!
    const sigMain = crypto.createHmac('sha256', p.webhookSecret).update(rawMain).digest('hex');
    const run = await deploy.handleWebhook({pipelineId: p.id, rawBody: rawMain, signatureHeader: sigMain, payload: {ref: 'refs/heads/main', after: '222222222222'}});
    assert.equal(run.accepted, true);
    assert.equal(run.result.ok, false);
    assert.equal(run.result.rolledBack, true);
    assert.ok(commands.some(c => c.includes('git reset --hard 111111111111')));
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].title, /Git Deploy Failed/);

    await deploy.remove(p.id);
    assert.equal((await deploy.list()).length, 0);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});
