import fs from 'fs/promises';
import {readFileSync, writeFileSync, mkdirSync} from 'fs';
import path from 'path';
import {execFile} from 'child_process';
import {promisify} from 'util';
import {bad} from '../management.mjs';

const exec = promisify(execFile);
const AI_UNITS = ['cp-lgb.service', 'cp-sandbox.service', 'cp-ai-vm.service'];

// Dependencies are injectable so the control logic can be tested without
// touching the host. Production callers get the real systemctl/exec defaults.
const deps = {
  run: (...args) => run(...args),
  now: () => Date.now(),
  units: AI_UNITS
};
export function configureSystemResources(overrides = {}) {
  if (overrides.run) deps.run = overrides.run;
  if (overrides.now) deps.now = overrides.now;
  if (overrides.units) deps.units = overrides.units;
  return { ...deps };
}
export function resetSystemResources() {
  deps.run = (...args) => run(...args);
  deps.now = () => Date.now();
  deps.units = AI_UNITS;
  actionCooldowns.clear();
  actionHistory.length = 0;
  lastDropAt = 0;
}

// --- Rate limiting: 30s cooldown per action type ---
const actionCooldowns = new Map(); // action -> lastRunMs
const COOLDOWN_MS = 30000;

// --- Action history: last 10 actions, persisted privately so restarts keep it ---
const actionHistory = []; // {time, actor, action, results}
let historyFile = null;

export function configureAiStackHistory(file) {
  historyFile = file || null;
  if (!historyFile) return;
  try {
    const lines = readFileSync(historyFile, 'utf8').split('\n').filter(Boolean).slice(-10);
    actionHistory.length = 0;
    for (const line of lines.reverse()) {
      try { actionHistory.push(JSON.parse(line)); } catch {}
    }
  } catch {}
}

function pushHistory(entry) {
  actionHistory.unshift(entry);
  if (actionHistory.length > 10) actionHistory.pop();
  if (!historyFile) return;
  try {
    mkdirSync(path.dirname(historyFile), {recursive: true, mode: 0o700});
    writeFileSync(historyFile, actionHistory.slice().reverse().map(e => JSON.stringify(e)).join('\n') + '\n', {mode: 0o600});
  } catch {}
}

async function run(cmd, args, timeoutMs = 30000) {
  try {
    const {stdout, stderr} = await exec(cmd, args, {timeout: timeoutMs, maxBuffer: 1024 * 1024});
    return {ok: true, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim()};
  } catch (e) {
    // When not running as root (dev), retry systemctl with sudo -n.
    if (cmd === 'systemctl' && process.getuid && process.getuid() !== 0) {
      try {
        const r = await exec('sudo', ['-n', 'systemctl', ...args], {timeout: timeoutMs, maxBuffer: 1024 * 1024});
        return {ok: true, stdout: String(r.stdout || '').trim(), stderr: String(r.stderr || '').trim()};
      } catch (e2) {
        return {ok: false, code: e2.code, stdout: String(e2.stdout || '').trim(), stderr: String(e2.stderr || e2.message || '').trim()};
      }
    }
    return {ok: false, code: e.code, stdout: String(e.stdout || '').trim(), stderr: String(e.stderr || e.message || '').trim()};
  }
}

export async function aiStackStatus() {
  const units = [];
  for (const unit of deps.units) {
    const [active, enabled] = await Promise.all([
      deps.run('systemctl', ['show', unit, '--property=ActiveState,SubState,UnitFileState,LoadState,MainPID,FragmentPath', '--no-page']),
      deps.run('systemctl', ['is-enabled', unit])
    ]);
    const props = Object.fromEntries(String(active.stdout || '').split('\n').filter(Boolean).map(line => {
      const i = line.indexOf('=');
      return i > 0 ? [line.slice(0, i), line.slice(i + 1)] : [line, ''];
    }));
    units.push({
      unit,
      name: unit.replace(/\.service$/, ''),
      activeState: props.ActiveState || (active.ok ? 'unknown' : 'unknown'),
      subState: props.SubState || '',
      loadState: props.LoadState || '',
      unitFileState: props.UnitFileState || enabled.stdout || '',
      enabled: enabled.stdout || '',
      mainPid: Number(props.MainPID || 0) || 0,
      exists: props.LoadState !== 'not-found'
    });
  }
  const running = units.filter(u => u.activeState === 'active').length;
  return {units, running, total: units.length, stopped: running === 0};
}

export async function controlAiStack(action, actor) {
  if (!['stop', 'start', 'restart'].includes(action)) throw Object.assign(new Error('Invalid AI stack action'), {status: 400});

  // Rate limit: 30s cooldown per action type
  const now = deps.now();
  const last = actionCooldowns.get(action) || 0;
  const waitMs = COOLDOWN_MS - (now - last);
  if (last && waitMs > 0) {
    const err = new Error(`${action} action rate-limited. Try again in ${Math.ceil(waitMs / 1000)}s.`);
    err.status = 429;
    throw err;
  }
  actionCooldowns.set(action, now);

  const order = action === 'stop'
    ? ['cp-ai-vm.service', 'cp-sandbox.service', 'cp-lgb.service']
    : ['cp-lgb.service', 'cp-sandbox.service']; // cp-ai-vm is on-demand; don't auto-start
  const results = [];
  for (const unit of order) {
    const before = await deps.run('systemctl', ['is-active', unit]);
    const beforeState = before.stdout || 'unknown';
    if (action === 'stop' && ['inactive', 'failed', 'unknown'].includes(beforeState)) {
      results.push({unit, action, ok: true, skipped: true, before: beforeState, after: beforeState, message: 'Already stopped'});
      continue;
    }
    if (action === 'start' && beforeState === 'active') {
      results.push({unit, action, ok: true, skipped: true, before: beforeState, after: beforeState, message: 'Already running'});
      continue;
    }
    if (action === 'restart') {
      const r1 = await deps.run('systemctl', ['restart', unit], 60000);
      const after = await deps.run('systemctl', ['is-active', unit]);
      results.push({
        unit,
        action: 'restart',
        ok: r1.ok,
        skipped: false,
        before: beforeState,
        after: after.stdout || 'unknown',
        message: r1.ok ? 'restarted' : (r1.stderr || r1.stdout || 'Command failed').slice(0, 400)
      });
      continue;
    }
    const r = await deps.run('systemctl', [action, unit], 60000);
    const after = await deps.run('systemctl', ['is-active', unit]);
    results.push({
      unit,
      action,
      ok: r.ok,
      skipped: false,
      before: beforeState,
      after: after.stdout || 'unknown',
      message: r.ok ? `${action}ed` : (r.stderr || r.stdout || 'Command failed').slice(0, 400)
    });
  }
  const status = await aiStackStatus();
  const outcome = {action, results, status, actor, time: new Date().toISOString()};
  pushHistory(outcome);
  return outcome;
}

function meminfoValue(text, key) {
  const m = String(text || '').match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm'));
  return m ? Number(m[1]) * 1024 : null;
}

export async function readMeminfo() {
  const text = await fs.readFile('/proc/meminfo', 'utf8');
  const total = meminfoValue(text, 'MemTotal');
  const free = meminfoValue(text, 'MemFree');
  const available = meminfoValue(text, 'MemAvailable');
  const buffers = meminfoValue(text, 'Buffers');
  const cached = meminfoValue(text, 'Cached');
  const sreclaimable = meminfoValue(text, 'SReclaimable');
  const shmem = meminfoValue(text, 'Shmem');
  const swapTotal = meminfoValue(text, 'SwapTotal');
  const swapFree = meminfoValue(text, 'SwapFree');
  const cache = (cached ?? 0) + (buffers ?? 0);
  const used = total != null && available != null ? Math.max(0, total - available) : null;
  return {total, free, available, buffers, cached, sreclaimable, shmem, swapTotal, swapFree, cache, used, at: new Date().toISOString()};
}

let lastDropAt = 0;
export async function dropCaches() {
  const now = Date.now();
  const waitMs = 60000 - (now - lastDropAt);
  if (lastDropAt && waitMs > 0) {
    const err = new Error(`Cache clear rate-limited. Try again in ${Math.ceil(waitMs / 1000)}s.`);
    err.status = 429;
    throw err;
  }
  const before = await readMeminfo();
  await run('sync', [], 15000);
  try {
    await fs.writeFile('/proc/sys/vm/drop_caches', '3');
  } catch (e) {
    if (e && (e.code === 'EACCES' || e.code === 'EPERM')) {
      try {
        await exec('bash', ['-lc', "echo 3 | sudo -n tee /proc/sys/vm/drop_caches >/dev/null"], {timeout: 10000});
      } catch {
        const err = new Error('Permission denied writing /proc/sys/vm/drop_caches. This action requires the panel service to run as root (or passwordless sudo for drop_caches).');
        err.status = 403;
        throw err;
      }
    } else {
      throw e;
    }
  }
  await new Promise(r => setTimeout(r, 500));
  const after = await readMeminfo();
  lastDropAt = Date.now();
  return {
    ok: true,
    before,
    after,
    freed: {
      cacheBytes: Math.max(0, (before.cache || 0) - (after.cache || 0)),
      availableBytesDelta: (after.available || 0) - (before.available || 0),
      usedBytesDelta: (after.used || 0) - (before.used || 0)
    }
  };
}

export function getAiStackHistory() {
  return [...actionHistory];
}

export async function handleSystemResourcesRoutes({req, url, user, admin, body, send, audit}) {
  if (!url.pathname.startsWith('/api/system/ai-stack') && !url.pathname.startsWith('/api/system/memory')) return false;

  // GET /api/system/ai-stack/status
  if (req.method === 'GET' && url.pathname === '/api/system/ai-stack/status') {
    admin();
    send(200, await aiStackStatus()); return true;
  }

  // POST /api/system/ai-stack/control
  if (req.method === 'POST' && url.pathname === '/api/system/ai-stack/control') {
    admin();
    const b = await body(req);
    if (b.confirm !== true) throw bad('Confirm the AI stack action');
    const action = String(b.action || '');
    if (!['stop', 'start', 'restart'].includes(action)) throw bad('Invalid AI stack action');
    const result = await controlAiStack(action, user.username);
    await audit(action === 'stop' ? 'ai_stack.stopped' : action === 'start' ? 'ai_stack.started' : 'ai_stack.restarted',
      {results: result.results.map(r => ({unit: r.unit, ok: r.ok, before: r.before, after: r.after, skipped: r.skipped})), actor: user.username});
    send(200, result); return true;
  }

  // GET /api/system/ai-stack/history
  if (req.method === 'GET' && url.pathname === '/api/system/ai-stack/history') {
    admin();
    send(200, {history: getAiStackHistory()}); return true;
  }

  // GET /api/system/memory
  if (req.method === 'GET' && url.pathname === '/api/system/memory') {
    admin();
    send(200, await readMeminfo()); return true;
  }

  // POST /api/system/memory/drop-caches
  if (req.method === 'POST' && url.pathname === '/api/system/memory/drop-caches') {
    admin();
    const b = await body(req);
    if (b.confirm !== true) throw bad('Confirm disk cache clear');
    const result = await dropCaches();
    await audit('system.memory.drop_caches', {freedCacheBytes: result.freed.cacheBytes, availableBefore: result.before.available, availableAfter: result.after.available, actor: user.username});
    send(200, result); return true;
  }

  return true;
}
