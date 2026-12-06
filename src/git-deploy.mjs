import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {bad} from './management.mjs';

const exec = promisify(execFile);

export function verifyGiteaSignature(rawBody, signatureHeader, secret) {
  if (!secret || !signatureHeader) return false;
  const sig = String(signatureHeader).trim().replace(/^sha256=/i, '');
  if (!/^[a-f0-9]{64}$/i.test(sig)) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

export function createGitDeploy({dataDir, notifications = null, fetchImpl = fetch, runExec = exec} = {}) {
  const filePath = path.join(dataDir, 'git-deploy.json');
  const activeDeploys = new Set();
  let writeChain = Promise.resolve();

  function withLock(fn) {
    const next = writeChain.then(fn, fn);
    writeChain = next.catch(() => {});
    return next;
  }

  async function readPipelines() {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async function savePipelines(items) {
    await fs.mkdir(dataDir, {recursive: true});
    const tmp = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(items, null, 2), {mode: 0o600});
    await fs.rename(tmp, filePath);
  }

  function sanitizePipeline(p, includeSecret = false) {
    return {
      ...p,
      webhookSecret: includeSecret ? p.webhookSecret : (p.webhookSecret ? '••••' + p.webhookSecret.slice(-6) : ''),
      deploying: activeDeploys.has(p.id)
    };
  }

  async function runShell(cmd, cwd, timeoutMs = 180000) {
    const res = await runExec('/bin/bash', ['-lc', cmd], {cwd, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024});
    return `${res.stdout || ''}${res.stderr ? '\n' + res.stderr : ''}`.trim();
  }

  async function executeDeploy(pipeline, {trigger = 'manual', commitHint = ''} = {}, log = () => {}) {
    if (activeDeploys.has(pipeline.id)) throw bad(`Deploy already running for ${pipeline.name}`, 409);
    activeDeploys.add(pipeline.id);
    const t0 = Date.now();
    const logs = [];
    const appendLog = line => {
      const msg = `[${new Date().toISOString().slice(11, 19)}] ${line}`;
      logs.push(msg);
      log(msg);
    };
    let prevSha = '';
    let newSha = commitHint || '';
    let status = 'failed';
    let rolledBack = false;
    let errorMsg = '';

    try {
      const workDir = path.resolve(pipeline.workDir);
      await fs.access(workDir);
      appendLog(`Deploying "${pipeline.name}" (${pipeline.repo}@${pipeline.branch}) in ${workDir} [trigger: ${trigger}]`);

      // Capture current commit SHA for rollback
      try {
        const cur = await runExec('git', ['rev-parse', 'HEAD'], {cwd: workDir, timeout: 10000});
        prevSha = cur.stdout.trim();
        appendLog(`Previous commit: ${prevSha.slice(0, 10)}`);
      } catch {
        appendLog('Directory has no prior git HEAD (skipping git pull rollback anchor).');
      }

      if (prevSha) {
        appendLog(`Fetching & fast-forwarding branch ${pipeline.branch}...`);
        await runExec('git', ['fetch', '--all', '--prune'], {cwd: workDir, timeout: 60000});
        await runExec('git', ['checkout', pipeline.branch], {cwd: workDir, timeout: 15000});
        await runExec('git', ['pull', '--ff-only', 'origin', pipeline.branch], {cwd: workDir, timeout: 60000});
        const after = await runExec('git', ['rev-parse', 'HEAD'], {cwd: workDir, timeout: 10000});
        newSha = after.stdout.trim();
        appendLog(`Checked out commit: ${newSha.slice(0, 10)}`);
      }

      if (pipeline.testCmd && pipeline.testCmd.trim()) {
        appendLog(`Running test command: ${pipeline.testCmd}`);
        const out = await runShell(pipeline.testCmd, workDir, 180000);
        if (out) appendLog(out.slice(-2000));
      }

      if (pipeline.buildCmd && pipeline.buildCmd.trim()) {
        appendLog(`Running build command: ${pipeline.buildCmd}`);
        const out = await runShell(pipeline.buildCmd, workDir, 300000);
        if (out) appendLog(out.slice(-2000));
      }

      if (pipeline.deployCmd && pipeline.deployCmd.trim()) {
        appendLog(`Running deploy/restart command: ${pipeline.deployCmd}`);
        const out = await runShell(pipeline.deployCmd, workDir, 180000);
        if (out) appendLog(out.slice(-2000));
      }

      if (pipeline.healthUrl && pipeline.healthUrl.trim()) {
        appendLog(`Verifying health endpoint: ${pipeline.healthUrl}`);
        let healthy = false;
        for (let attempt = 1; attempt <= 5; attempt++) {
          try {
            const resp = await fetchImpl(pipeline.healthUrl, {signal: AbortSignal.timeout(5000)});
            if (resp.ok) { healthy = true; appendLog(`Health check passed (HTTP ${resp.status}) on attempt ${attempt}`); break; }
            appendLog(`Health attempt ${attempt}: HTTP ${resp.status}`);
          } catch (e) {
            appendLog(`Health attempt ${attempt}: ${e.message}`);
          }
          await new Promise(r => setTimeout(r, 1500));
        }
        if (!healthy) throw Error(`Health check failed for ${pipeline.healthUrl}`);
      }

      status = 'succeeded';
      appendLog(`Deployment succeeded in ${Date.now() - t0}ms.`);
    } catch (err) {
      errorMsg = err?.message || 'Deployment failed';
      appendLog(`ERROR: ${errorMsg}`);
      if (prevSha && newSha && prevSha !== newSha) {
        try {
          const workDir = path.resolve(pipeline.workDir);
          appendLog(`Rolling back to ${prevSha.slice(0, 10)}...`);
          await runExec('git', ['reset', '--hard', prevSha], {cwd: workDir, timeout: 15000});
          if (pipeline.deployCmd && pipeline.deployCmd.trim()) {
            await runShell(pipeline.deployCmd, workDir, 120000);
          }
          rolledBack = true;
          appendLog('Rollback completed.');
        } catch (rbErr) {
          appendLog(`Rollback error: ${rbErr.message}`);
        }
      }
      if (notifications?.dispatchAlert) {
        await notifications.dispatchAlert({
          event: 'backup_failed',
          title: `Git Deploy Failed: ${pipeline.name}`,
          message: `${pipeline.repo}@${pipeline.branch} failed (${errorMsg})${rolledBack ? ' — rolled back automatically.' : '.'}`,
          severity: 'critical'
        }).catch(() => {});
      }
    } finally {
      activeDeploys.delete(pipeline.id);
      const entry = {
        at: new Date().toISOString(),
        trigger,
        status,
        rolledBack,
        commit: (newSha || prevSha || '').slice(0, 12),
        durationMs: Date.now() - t0,
        error: errorMsg,
        output: logs.join('\n').slice(-12000)
      };
      await withLock(async () => {
        const list = await readPipelines();
        const idx = list.findIndex(x => x.id === pipeline.id);
        if (idx >= 0) {
          list[idx].lastDeploy = entry;
          list[idx].history = [entry, ...(list[idx].history || [])].slice(0, 20);
          await savePipelines(list);
        }
      });
    }
    return {ok: status === 'succeeded', status, rolledBack, commit: newSha || prevSha, error: errorMsg, logs: logs.join('\n')};
  }

  return {
    async list() {
      const items = await readPipelines();
      return items.map(p => sanitizePipeline(p, false));
    },
    async create(data) {
      const name = String(data.name || '').trim();
      const repo = String(data.repo || '').trim();
      const workDir = String(data.workDir || '').trim();
      if (!name || !repo || !workDir) throw bad('Provide pipeline name, Gitea repo (owner/name), and host workDir');
      if (!path.isAbsolute(workDir)) throw bad('workDir must be an absolute host path');
      const pipeline = {
        id: crypto.randomUUID(),
        name,
        repo,
        branch: String(data.branch || 'main').trim() || 'main',
        workDir,
        testCmd: String(data.testCmd || '').trim(),
        buildCmd: String(data.buildCmd || '').trim(),
        deployCmd: String(data.deployCmd || '').trim(),
        healthUrl: String(data.healthUrl || '').trim(),
        autoDeploy: data.autoDeploy !== false,
        enabled: data.enabled !== false,
        webhookSecret: crypto.randomBytes(24).toString('hex'),
        createdAt: new Date().toISOString(),
        lastDeploy: null,
        history: []
      };
      await withLock(async () => {
        const list = await readPipelines();
        list.push(pipeline);
        await savePipelines(list);
      });
      return sanitizePipeline(pipeline, true);
    },
    async update(id, data) {
      let updated;
      await withLock(async () => {
        const list = await readPipelines();
        const idx = list.findIndex(x => x.id === id);
        if (idx < 0) throw bad('Deploy pipeline not found', 404);
        const cur = list[idx];
        if (data.workDir !== undefined && !path.isAbsolute(String(data.workDir))) throw bad('workDir must be an absolute path');
        updated = {
          ...cur,
          name: data.name !== undefined ? String(data.name).trim() : cur.name,
          repo: data.repo !== undefined ? String(data.repo).trim() : cur.repo,
          branch: data.branch !== undefined ? String(data.branch).trim() : cur.branch,
          workDir: data.workDir !== undefined ? String(data.workDir).trim() : cur.workDir,
          testCmd: data.testCmd !== undefined ? String(data.testCmd).trim() : cur.testCmd,
          buildCmd: data.buildCmd !== undefined ? String(data.buildCmd).trim() : cur.buildCmd,
          deployCmd: data.deployCmd !== undefined ? String(data.deployCmd).trim() : cur.deployCmd,
          healthUrl: data.healthUrl !== undefined ? String(data.healthUrl).trim() : cur.healthUrl,
          autoDeploy: data.autoDeploy !== undefined ? Boolean(data.autoDeploy) : cur.autoDeploy,
          enabled: data.enabled !== undefined ? Boolean(data.enabled) : cur.enabled,
          id
        };
        list[idx] = updated;
        await savePipelines(list);
      });
      return sanitizePipeline(updated, false);
    },
    async remove(id) {
      await withLock(async () => {
        const list = (await readPipelines()).filter(x => x.id !== id);
        await savePipelines(list);
      });
      return {ok: true};
    },
    async trigger(id, log = () => {}) {
      const list = await readPipelines();
      const pipeline = list.find(x => x.id === id);
      if (!pipeline) throw bad('Deploy pipeline not found', 404);
      return await executeDeploy(pipeline, {trigger: 'manual'}, log);
    },
    async rollback(id, log = () => {}) {
      const list = await readPipelines();
      const pipeline = list.find(x => x.id === id);
      if (!pipeline) throw bad('Deploy pipeline not found', 404);
      const prev = (pipeline.history || []).find(h => h.status === 'succeeded' && h.commit);
      if (!prev) throw bad('No previous successful deploy commit found for rollback', 409);
      const fake = {...pipeline};
      // run a minimal rollback using executeDeploy-like steps
      if (activeDeploys.has(pipeline.id)) throw bad(`Deploy already running for ${pipeline.name}`, 409);
      activeDeploys.add(pipeline.id);
      const t0 = Date.now(); const logs=[]; const appendLog=l=>{const msg=`[${new Date().toISOString().slice(11,19)}] ${l}`;logs.push(msg);log(msg);};
      let status='failed', errorMsg='';
      try {
        const workDir = path.resolve(pipeline.workDir);
        appendLog(`Rolling back "${pipeline.name}" to ${prev.commit} in ${workDir}`);
        await runExec('git', ['fetch', '--all', '--prune'], {cwd: workDir, timeout: 60000});
        await runExec('git', ['checkout', pipeline.branch], {cwd: workDir, timeout: 15000});
        await runExec('git', ['reset', '--hard', prev.commit], {cwd: workDir, timeout: 15000});
        if (pipeline.deployCmd && pipeline.deployCmd.trim()) { appendLog(`Running deploy command: ${pipeline.deployCmd}`); const out = await runShell(pipeline.deployCmd, workDir, 180000); if (out) appendLog(out.slice(-2000)); }
        if (pipeline.healthUrl && pipeline.healthUrl.trim()) {
          appendLog(`Verifying health endpoint: ${pipeline.healthUrl}`);
          let healthy=false; for(let attempt=1;attempt<=5;attempt++){ try{ const resp=await fetchImpl(pipeline.healthUrl,{signal:AbortSignal.timeout(5000)}); if(resp.ok){healthy=true;appendLog(`Health check passed (HTTP ${resp.status})`);break;} appendLog(`Health attempt ${attempt}: HTTP ${resp.status}`);}catch(e){appendLog(`Health attempt ${attempt}: ${e.message}`);} await new Promise(r=>setTimeout(r,1500)); }
          if(!healthy) throw Error(`Health check failed for ${pipeline.healthUrl}`);
        }
        status='succeeded'; appendLog(`Rollback succeeded in ${Date.now()-t0}ms.`);
      } catch(err){ errorMsg=err?.message||'Rollback failed'; appendLog(`ERROR: ${errorMsg}`); }
      finally {
        activeDeploys.delete(pipeline.id);
        const entry={at:new Date().toISOString(),trigger:'rollback',status,rolledBack:status==='succeeded',commit:prev.commit,durationMs:Date.now()-t0,error:errorMsg,output:logs.join('\n').slice(-12000)};
        await withLock(async()=>{ const l=await readPipelines(); const idx=l.findIndex(x=>x.id===pipeline.id); if(idx>=0){ l[idx].lastDeploy=entry; l[idx].history=[entry,...(l[idx].history||[])].slice(0,20); await savePipelines(l);} });
      }
      return {ok: status==='succeeded', status, commit: prev.commit, error: errorMsg, logs: logs.join('\n')};
    },
    async handleWebhook({pipelineId, rawBody, signatureHeader, payload}, startJob = null) {
      const list = await readPipelines();
      const pipeline = list.find(x => x.id === pipelineId);
      if (!pipeline) throw bad('Deploy pipeline not found', 404);
      if (!pipeline.enabled || !pipeline.autoDeploy) return {accepted: false, reason: 'Pipeline disabled or autoDeploy off'};
      if (!verifyGiteaSignature(rawBody, signatureHeader, pipeline.webhookSecret)) {
        throw bad('Invalid Gitea webhook signature', 403);
      }
      const ref = String(payload?.ref || '');
      const pushedBranch = ref.replace(/^refs\/heads\//, '');
      if (pushedBranch && pushedBranch !== pipeline.branch) {
        return {accepted: false, reason: `Ignored push to branch "${pushedBranch}" (configured: "${pipeline.branch}")`};
      }
      const commitHint = String(payload?.after || payload?.head_commit?.id || '');
      if (typeof startJob === 'function') {
        const job = startJob(`Auto-Deploy: ${pipeline.name}`, log => executeDeploy(pipeline, {trigger: 'webhook', commitHint}, log));
        return {accepted: true, job};
      }
      const result = await executeDeploy(pipeline, {trigger: 'webhook', commitHint});
      return {accepted: true, result};
    }
  };
}
