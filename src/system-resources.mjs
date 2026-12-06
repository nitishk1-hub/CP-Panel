import fs from 'fs/promises';
import {execFile} from 'child_process';
import {promisify} from 'util';

const exec = promisify(execFile);
const AI_UNITS = ['cp-lgb.service', 'cp-sandbox.service', 'cp-ai-vm.service'];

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
  for (const unit of AI_UNITS) {
    const [active, enabled] = await Promise.all([
      run('systemctl', ['show', unit, '--property=ActiveState,SubState,UnitFileState,LoadState,MainPID,FragmentPath', '--no-page']),
      run('systemctl', ['is-enabled', unit])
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

export async function controlAiStack(action) {
  if (!['stop', 'start', 'restart'].includes(action)) throw Object.assign(new Error('Invalid AI stack action'), {status: 400});
  const order = action === 'stop'
    ? ['cp-ai-vm.service', 'cp-sandbox.service', 'cp-lgb.service']
    : ['cp-lgb.service', 'cp-sandbox.service']; // cp-ai-vm is on-demand; don't auto-start
  const results = [];
  for (const unit of order) {
    const before = await run('systemctl', ['is-active', unit]);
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
      // restart = stop then start; treat inactive units as stop+start too
      const r1 = await run('systemctl', ['restart', unit], 60000);
      const after = await run('systemctl', ['is-active', unit]);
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
    const r = await run('systemctl', [action, unit], 60000);
    const after = await run('systemctl', ['is-active', unit]);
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
  return {action, results, status};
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
  // "cache" that drop_caches targets is mostly pagecache+dentries/inodes; Cached+Buffers is a good user-facing proxy.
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
      // Dev/non-root fallback: requires passwordless sudo for this exact command.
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
  // give kernel a moment to update meminfo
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
