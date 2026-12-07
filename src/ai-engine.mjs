import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import {run, privileged, bad, gpuMetrics} from './management.mjs';

const SERVICE_UNIT = 'cp-lgb.service';
const ALLOWED_SERVICE_ACTIONS = new Set(['start', 'stop', 'restart', 'enable', 'disable']);

function redactLogs(text) {
  return String(text || '')
    .replace(/cp_lgb_[A-Za-z0-9_-]+/g, '[REDACTED_KEY]')
    .replace(/(Bearer\s+|Authorization:\s*Bearer\s+)[^\s"',;]+/gi, '$1[REDACTED]');
}

async function fileSha256(filePath) {
  try {
    const buf = await fs.readFile(filePath);
    return crypto.createHash('sha256').update(buf).digest('hex');
  } catch {
    return null;
  }
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export function createAiEngine({
  root,
  dataDir: _dataDir,
  execute = run,
  elevate = privileged,
  gatewayUrl = 'http://127.0.0.1:17400',
  configPath = '/etc/cp-lgb/config.toml',
  stateDir = '/var/lib/cp-lgb',
  binaryPath = '/opt/cp-lgb/bin/cp-lgb',
  unitPath = '/etc/systemd/system/' + SERVICE_UNIT,
  sourceDir = '/home/cyber/CyberPross/CP-LGB/rust-bridge',
  sourceVersionFile = '/home/cyber/CyberPross/CP-LGB/source-version.txt',
  request = fetch
} = {}) {
  const tokenPath = path.join(stateDir, 'mgmt.token');
  const prevBinaryPath = binaryPath + '.previous';

  async function readMgmtToken() {
    try {
      return (await fs.readFile(tokenPath, 'utf8')).trim();
    } catch {
      return '';
    }
  }

  async function serviceStatus() {
    const [unitExists, binaryInstalled, configExists, prevBinaryExists] = await Promise.all([
      exists(unitPath),
      exists(binaryPath),
      exists(configPath),
      exists(prevBinaryPath)
    ]);

    let props = {};
    try {
      const out = await execute('systemctl', [
        'show',
        SERVICE_UNIT,
        '--no-page',
        '-p',
        'LoadState,ActiveState,SubState,UnitFileState,MainPID,MemoryCurrent,ActiveEnterTimestamp,NRestarts'
      ]);
      for (const line of out.split('\n')) {
        const idx = line.indexOf('=');
        if (idx > 0) props[line.slice(0, idx)] = line.slice(idx + 1).trim();
      }
    } catch {}

    const active = props.ActiveState === 'active';
    const enabled = props.UnitFileState === 'enabled';
    const mainPid = Number(props.MainPID || 0) || null;
    const memBytes = Number(props.MemoryCurrent);
    const memoryMiB = Number.isFinite(memBytes) && memBytes > 0 && memBytes < 1e15
      ? Number((memBytes / (1024 * 1024)).toFixed(1))
      : null;

    let gatewayHealthy = false;
    let healthPayload = null;
    try {
      const r = await request(gatewayUrl + '/health', {signal: AbortSignal.timeout(2500)});
      healthPayload = await r.json().catch(() => null);
      gatewayHealthy = r.ok;
    } catch {}

    let bootVerification = null;
    try {
      const [rawVerify, currentBootId] = await Promise.all([
        fs.readFile(path.join(stateDir, 'boot-verify.json'), 'utf8'),
        fs.readFile('/proc/sys/kernel/random/boot_id', 'utf8').then(v => v.trim(), () => null)
      ]);
      const parsed = JSON.parse(rawVerify);
      if (parsed && typeof parsed === 'object') {
        bootVerification = {
          ...parsed,
          currentBootId,
          currentBootMatched: Boolean(currentBootId && parsed.boot_id === currentBootId)
        };
      }
    } catch {}

    return {
      unit: SERVICE_UNIT,
      installed: unitExists && binaryInstalled,
      unitExists,
      binaryInstalled,
      prevBinaryExists,
      configExists,
      loadState: props.LoadState || 'not-found',
      activeState: props.ActiveState || 'inactive',
      subState: props.SubState || 'dead',
      unitFileState: props.UnitFileState || 'disabled',
      active,
      enabled,
      mainPid,
      memoryMiB,
      startedAt: props.ActiveEnterTimestamp || null,
      restarts: Number(props.NRestarts || 0),
      gatewayUrl,
      gatewayHealthy,
      health: healthPayload,
      bootVerification
    };
  }

  async function serviceAction(action) {
    if (!ALLOWED_SERVICE_ACTIONS.has(action)) {
      throw bad('Choose a valid service action: start, stop, restart, enable or disable');
    }
    if (!await exists(unitPath)) {
      throw bad('cp-lgb.service is not installed yet. Run Install Service first.');
    }
    await elevate('systemctl', [action, SERVICE_UNIT], {timeout: 30000});
    return serviceStatus();
  }

  async function serviceLogs(lines = 150) {
    const count = Math.max(10, Math.min(1000, Number(lines) || 150));
    try {
      const out = await elevate('journalctl', ['-u', SERVICE_UNIT, '-n', String(count), '--no-pager', '--output=short-iso'], {timeout: 10000});
      return {source: 'systemd', output: redactLogs(out)};
    } catch (e) {
      return {source: 'systemd', output: '', error: e.message};
    }
  }

  async function gatewayFetch(endpoint, {method = 'GET', body, timeoutMs = 30000} = {}) {
    if (typeof endpoint !== 'string' || !endpoint.startsWith('/')) {
      throw bad('Invalid AI Engine endpoint');
    }
    const token = await readMgmtToken();
    const headers = {
      'Content-Type': 'application/json',
      ...(token ? {'X-CP-LGB-Mgmt-Token': token} : {})
    };
    let r;
    try {
      r = await request(gatewayUrl + endpoint, {
        method,
        headers,
        ...(body !== undefined ? {body: JSON.stringify(body)} : {}),
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch {
      const err = new Error('CP-LGB Rust gateway is offline or unreachable on ' + gatewayUrl);
      err.status = 503;
      err.offline = true;
      throw err;
    }
    const text = await r.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = {raw: text};
    }
    if (!r.ok) {
      const msg = data?.error?.message || data?.error || `CP-LGB returned HTTP ${r.status}`;
      const err = new Error(msg);
      err.status = r.status;
      throw err;
    }
    return data;
  }

  async function overview() {
    const svc = await serviceStatus();
    if (!svc.active) {
      const gpu = await gpuMetrics().catch(() => null);
      return {
        offline: true,
        status: 'stopped',
        service: svc,
        hostGpu: gpu,
        workers: [],
        models: [],
        metrics: null
      };
    }
    try {
      const data = await gatewayFetch('/api/v1/overview');
      return {...data, offline: false, service: svc};
    } catch (e) {
      const gpu = await gpuMetrics().catch(() => null);
      return {
        offline: true,
        status: 'starting',
        error: e.message,
        service: svc,
        hostGpu: gpu,
        workers: [],
        models: [],
        metrics: null
      };
    }
  }

  async function versionInfo() {
    const [binSha, prevSha, llamaCommit, cargoToml, svc] = await Promise.all([
      fileSha256(binaryPath),
      fileSha256(prevBinaryPath),
      fs.readFile(sourceVersionFile, 'utf8').then(s => s.trim(), () => null),
      fs.readFile(path.join(sourceDir, 'Cargo.toml'), 'utf8').catch(() => ''),
      serviceStatus()
    ]);
    const sourceVersion = cargoToml.match(/^\s*version\s*=\s*"([^"]+)"/m)?.[1] || 'unknown';
    let liveVersion = null;
    if (svc.active) {
      liveVersion = await gatewayFetch('/api/v1/version').catch(() => null);
    }
    const gpu = await gpuMetrics().catch(() => null);
    const nvidiaDriver = gpu?.gpus?.[0]?.driverVersion || null;

    return {
      installed: svc.binaryInstalled,
      serviceActive: svc.active,
      sourceDir,
      sourceVersion,
      liveVersion: liveVersion?.version || null,
      binaryPath,
      binarySha256: binSha,
      previousBinaryAvailable: Boolean(prevSha),
      previousBinarySha256: prevSha,
      llamaCppCommit: llamaCommit,
      nvidiaDriverVersion: nvidiaDriver,
      driverPolicy: 'Locked — legacy NVIDIA driver is never modified by CP-LGB updates'
    };
  }

  async function readConfigFallback() {
    try {
      const toml = await fs.readFile(configPath, 'utf8');
      const hasBackup = await exists(configPath.replace(/\.toml$/, '.toml.bak'));
      return {path: configPath, toml, has_backup: hasBackup, offline: true};
    } catch {
      return {path: configPath, toml: '', has_backup: false, offline: true};
    }
  }

  async function dockerNetworkHints(panelOrigin) {
    let dockerBridgeIp = '172.17.0.1';
    try {
      const out = await execute('ip', ['-4', '-o', 'addr', 'show', 'docker0']);
      const m = out.match(/inet\s+(\d+\.\d+\.\d+\.\d+)/);
      if (m) dockerBridgeIp = m[1];
    } catch {}
    return {
      localhost: `${gatewayUrl}/v1`,
      panelAuthenticatedBridge: panelOrigin ? `${panelOrigin}/api/ai-engine/v1` : `http://127.0.0.1:8787/api/ai-engine/v1`,
      dockerBridgePanel: `http://${dockerBridgeIp}:8787/api/ai-engine/v1`,
      dockerBridgeDirect: `http://${dockerBridgeIp}:17400/v1`,
      dockerBridgeIp
    };
  }

  async function installService(log = () => {}) {
    const script = path.join(root, 'scripts', 'install-cp-lgb.sh');
    log('Executing CP-LGB service installer (Rust build + systemd setup)...');
    const out = await elevate('/bin/bash', [script], {timeout: 300000});
    if (out) log(out);
    return serviceStatus();
  }

  async function upgradeEngine(log = () => {}) {
    const script = path.join(root, 'scripts', 'cp-lgb-upgrade.sh');
    log('Starting staged CP-LGB upgrade (cargo test -> release build -> atomic swap -> health verification)...');
    const out = await elevate('/bin/bash', [script], {timeout: 300000});
    if (out) log(out);
    return versionInfo();
  }

  async function rollbackEngine(restoreConfig = false, log = () => {}) {
    const script = path.join(root, 'scripts', 'cp-lgb-rollback.sh');
    log('Rolling back CP-LGB to previous verified binary...');
    const args = restoreConfig ? [script, '--restore-config'] : [script];
    const out = await elevate('/bin/bash', args, {timeout: 120000});
    if (out) log(out);
    return versionInfo();
  }

  // Raw HTTP streaming proxy for SSE / OpenAI-compatible inference endpoints
  async function proxyStream(req, res, targetPath, {useMgmtToken = false, forwardAuth = true, rawBody = null, extraHeaders = null} = {}) {
    const target = new URL(gatewayUrl);
    const headers = {
      'Content-Type': req.headers['content-type'] || 'application/json',
      Accept: req.headers.accept || '*/*'
    };
    if (useMgmtToken) {
      const tok = await readMgmtToken();
      if (tok) headers['X-CP-LGB-Mgmt-Token'] = tok;
    } else if (forwardAuth && req.headers.authorization) {
      headers.Authorization = req.headers.authorization;
    }

    const bodyBuf = rawBody !== null ? Buffer.from(rawBody) : null;
    if (bodyBuf) headers['Content-Length'] = String(bodyBuf.length);

    return new Promise(resolve => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const upstream = http.request(
        {
          hostname: target.hostname,
          port: Number(target.port || 17400),
          path: targetPath,
          method: req.method || 'POST',
          headers,
          timeout: 300000
        },
        upRes => {
          const outHeaders = {
            'Content-Type': upRes.headers['content-type'] || 'application/json',
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff',
            ...(extraHeaders && typeof extraHeaders === 'object' ? extraHeaders : {})
          };
          for (const h of ['x-cp-lgb-backend', 'x-cp-lgb-latency-ms', 'x-cp-lgb-fallback']) {
            if (upRes.headers[h]) outHeaders[h] = upRes.headers[h];
          }
          if (!res.destroyed && !res.writableEnded) {
            res.writeHead(upRes.statusCode || 502, outHeaders);
            upRes.pipe(res);
          } else {
            upRes.destroy();
          }
          upRes.on('end', done);
          upRes.on('close', done);
          upRes.on('error', done);
        }
      );

      // True stream cancellation: when browser clicks Stop (AbortController), destroy upstream immediately
      const abortUpstream = () => {
        if (!res.writableEnded) {
          upstream.destroy();
          done();
        }
      };
      req.once('aborted', abortUpstream);
      res.once('close', abortUpstream);

      upstream.on('error', () => {
        if (!res.headersSent && !res.destroyed && !res.writableEnded) {
          res.writeHead(503, {'Content-Type': 'application/json; charset=utf-8'});
          res.end(JSON.stringify({error: {message: 'CP-LGB Rust gateway is offline', type: 'service_unavailable'}}));
        } else if (!res.destroyed && !res.writableEnded) {
          res.end();
        }
        done();
      });

      if (bodyBuf) {
        upstream.end(bodyBuf);
      } else {
        req.pipe(upstream);
      }
    });
  }

  async function gatewayStream(endpoint, {method = 'POST', body, timeoutMs = 90000, signal} = {}) {
    if (typeof endpoint !== 'string' || !endpoint.startsWith('/')) {
      throw bad('Invalid AI Engine endpoint');
    }
    const token = await readMgmtToken();
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token ? {'X-CP-LGB-Mgmt-Token': token} : {})
    };
    return request(gatewayUrl + endpoint, {
      method,
      headers,
      ...(body !== undefined ? {body: JSON.stringify(body)} : {}),
      signal: signal || AbortSignal.timeout(timeoutMs)
    });
  }

  return {
    serviceStatus,
    serviceAction,
    serviceLogs,
    gatewayFetch,
    gatewayStream,
    overview,
    versionInfo,
    readConfigFallback,
    dockerNetworkHints,
    installService,
    upgradeEngine,
    rollbackEngine,
    proxyStream
  };
}
