import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import {DatabaseSync} from 'node:sqlite';
import {bad} from './management.mjs';

const DEFAULT_MONITORS = [
  {name: 'CP-Panel Health', kind: 'http', target: 'http://127.0.0.1:8787/api/health', intervalSec: 60, timeoutMs: 5000, expectedStatus: 200},
  {name: 'CP-LGB AI Gateway', kind: 'http', target: 'http://127.0.0.1:17400/health', intervalSec: 60, timeoutMs: 5000, expectedStatus: 200},
  {name: 'CP-Sandbox Daemon', kind: 'http', target: 'http://127.0.0.1:17420/health', intervalSec: 60, timeoutMs: 5000, expectedStatus: 200},
  {name: 'Local Gitea Server', kind: 'http', target: 'http://127.0.0.1:3000/api/v1/version', intervalSec: 60, timeoutMs: 5000, expectedStatus: 200}
];

function checkTlsExpiry(hostname, port = 443, timeoutMs = 4000) {
  return new Promise(resolve => {
    let done = false;
    const finish = val => { if (!done) { done = true; resolve(val); } };
    try {
      // Expiry-only probe: certificate is read solely for its expiry date, never used for trust decisions.
      // codeql[js/disabling-certificate-validation]
      const sock = tls.connect({host: hostname, port: Number(port) || 443, servername: hostname, rejectUnauthorized: false, timeout: timeoutMs}, () => {
        try {
          const cert = sock.getPeerCertificate();
          sock.end();
          if (cert && cert.valid_to) {
            const expMs = Date.parse(cert.valid_to);
            if (Number.isFinite(expMs)) {
              const daysLeft = Math.floor((expMs - Date.now()) / 86400000);
              return finish({expiresAt: new Date(expMs).toISOString(), daysLeft});
            }
          }
          finish(null);
        } catch {
          finish(null);
        }
      });
      sock.on('error', () => finish(null));
      sock.on('timeout', () => { sock.destroy(); finish(null); });
    } catch {
      finish(null);
    }
  });
}

function checkTcpPort(host, port, timeoutMs = 5000) {
  return new Promise(resolve => {
    const t0 = Date.now();
    let done = false;
    const finish = res => { if (!done) { done = true; resolve(res); } };
    const sock = net.createConnection({host, port: Number(port), timeout: timeoutMs}, () => {
      const latencyMs = Date.now() - t0;
      sock.end();
      finish({ok: true, statusCode: 0, latencyMs, error: ''});
    });
    sock.on('error', err => finish({ok: false, statusCode: 0, latencyMs: Date.now() - t0, error: err.message || 'TCP connect failed'}));
    sock.on('timeout', () => { sock.destroy(); finish({ok: false, statusCode: 0, latencyMs: Date.now() - t0, error: 'TCP timeout'}); });
  });
}

export async function runProbe(monitor, {fetchImpl = fetch} = {}) {
  const t0 = Date.now();
  const timeoutMs = Math.max(1000, Math.min(30000, Number(monitor.timeoutMs) || 5000));
  if (monitor.kind === 'tcp') {
    const parts = String(monitor.target || '').split(':');
    const host = parts[0];
    const port = Number(parts[1]);
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      return {ok: false, statusCode: 0, latencyMs: 0, tlsDaysLeft: null, error: 'Invalid host:port target'};
    }
    const r = await checkTcpPort(host, port, timeoutMs);
    return {...r, tlsDaysLeft: null};
  }
  let parsed;
  try {
    parsed = new URL(String(monitor.target || ''));
    if (!['http:', 'https:'].includes(parsed.protocol)) throw Error('Unsupported protocol');
  } catch {
    return {ok: false, statusCode: 0, latencyMs: 0, tlsDaysLeft: null, error: 'Invalid HTTP(S) URL'};
  }
  try {
    const resp = await fetchImpl(parsed.href, {method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(timeoutMs)});
    const latencyMs = Date.now() - t0;
    const expected = Number(monitor.expectedStatus) || 0;
    const ok = expected ? resp.status === expected : (resp.status >= 200 && resp.status < 400);
    let tlsDaysLeft = null;
    if (parsed.protocol === 'https:') {
      const tlsInfo = await checkTlsExpiry(parsed.hostname, parsed.port || 443, Math.min(timeoutMs, 4000));
      if (tlsInfo) tlsDaysLeft = tlsInfo.daysLeft;
    }
    return {
      ok,
      statusCode: resp.status,
      latencyMs,
      tlsDaysLeft,
      error: ok ? '' : `Unexpected HTTP ${resp.status}${expected ? ` (expected ${expected})` : ''}`
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: 0,
      latencyMs: Date.now() - t0,
      tlsDaysLeft: null,
      error: err?.name === 'TimeoutError' ? `Timeout after ${timeoutMs}ms` : (err?.message || 'Probe failed')
    };
  }
}

export function createUptimeMonitor({dataDir, notifications = null, fetchImpl = fetch, seedDefaults = true} = {}) {
  const dbPath = path.join(dataDir, 'uptime.db');
  let db = null;
  let timer = null;
  const inFlight = new Set();

  function openDb() {
    if (db) return db;
    db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS monitors (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'http',
        target TEXT NOT NULL,
        interval_sec INTEGER NOT NULL DEFAULT 60,
        timeout_ms INTEGER NOT NULL DEFAULT 5000,
        expected_status INTEGER NOT NULL DEFAULT 200,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_status TEXT DEFAULT 'pending',
        last_code INTEGER DEFAULT 0,
        last_latency_ms INTEGER DEFAULT 0,
        last_tls_days INTEGER,
        last_error TEXT DEFAULT '',
        last_checked_at TEXT,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS checks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        monitor_id TEXT NOT NULL,
        ok INTEGER NOT NULL,
        status_code INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        tls_days_left INTEGER,
        error TEXT DEFAULT '',
        checked_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_checks_monitor_time ON checks(monitor_id, checked_at DESC);
    `);
    if (seedDefaults) {
      const cnt = db.prepare('SELECT COUNT(*) AS c FROM monitors').get()?.c || 0;
      if (cnt === 0) {
        const ins = db.prepare(`INSERT INTO monitors (id, name, kind, target, interval_sec, timeout_ms, expected_status, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`);
        const now = new Date().toISOString();
        for (const m of DEFAULT_MONITORS) {
          ins.run(crypto.randomUUID(), m.name, m.kind, m.target, m.intervalSec, m.timeoutMs, m.expectedStatus, now);
        }
      }
    }
    return db;
  }

  function validateMonitorInput(data, partial = false) {
    if (!partial && (!data.name || !String(data.name).trim())) throw bad('Monitor name is required');
    const kind = data.kind !== undefined ? String(data.kind).toLowerCase() : (partial ? undefined : 'http');
    if (kind !== undefined && !['http', 'tcp'].includes(kind)) throw bad('Monitor kind must be "http" or "tcp"');
    if (!partial || data.target !== undefined) {
      const target = String(data.target || '').trim();
      if (!target) throw bad('Monitor target URL or host:port is required');
      const effectiveKind = kind || 'http';
      if (effectiveKind === 'http') {
        let u;
        try { u = new URL(target); } catch { throw bad('Target must be a valid http:// or https:// URL'); }
        if (!['http:', 'https:'].includes(u.protocol)) throw bad('HTTP monitor target must use http:// or https://');
      } else {
        if (!/^[a-zA-Z0-9._-]+:\d{1,5}$/.test(target)) throw bad('TCP monitor target must use host:port format');
      }
    }
  }

  function hydrateMonitor(row, database) {
    const cutoff24h = new Date(Date.now() - 86400000).toISOString();
    const stats = database.prepare(`
      SELECT COUNT(*) AS total, SUM(ok) AS ok_count, AVG(latency_ms) AS avg_lat
      FROM checks WHERE monitor_id = ? AND checked_at >= ?
    `).get(row.id, cutoff24h);
    const spark = database.prepare(`
      SELECT ok, latency_ms, status_code, checked_at, error
      FROM checks WHERE monitor_id = ? ORDER BY id DESC LIMIT 36
    `).all(row.id).reverse();
    const total = Number(stats?.total || 0);
    const okCount = Number(stats?.ok_count || 0);
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      target: row.target,
      intervalSec: row.interval_sec,
      timeoutMs: row.timeout_ms,
      expectedStatus: row.expected_status,
      enabled: Boolean(row.enabled),
      lastStatus: row.last_status || 'pending',
      lastCode: row.last_code || 0,
      lastLatencyMs: row.last_latency_ms || 0,
      lastTlsDays: row.last_tls_days ?? null,
      lastError: row.last_error || '',
      lastCheckedAt: row.last_checked_at || null,
      consecutiveFailures: row.consecutive_failures || 0,
      uptime24h: total ? Number(((okCount / total) * 100).toFixed(2)) : null,
      avgLatency24h: total ? Math.round(Number(stats.avg_lat || 0)) : null,
      checks24h: total,
      sparkline: spark.map(s => ({ok: Boolean(s.ok), latencyMs: s.latency_ms, code: s.status_code, at: s.checked_at, error: s.error}))
    };
  }

  async function probeRow(row) {
    if (!row || inFlight.has(row.id)) return null;
    inFlight.add(row.id);
    try {
      const database = openDb();
      const res = await runProbe({
        kind: row.kind,
        target: row.target,
        timeoutMs: row.timeout_ms,
        expectedStatus: row.expected_status
      }, {fetchImpl});
      const now = new Date().toISOString();
      const prevStatus = row.last_status || 'pending';
      const nextStatus = res.ok ? 'up' : 'down';
      const nextFails = res.ok ? 0 : (Number(row.consecutive_failures || 0) + 1);

      database.prepare(`
        INSERT INTO checks (monitor_id, ok, status_code, latency_ms, tls_days_left, error, checked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(row.id, res.ok ? 1 : 0, res.statusCode || 0, res.latencyMs || 0, res.tlsDaysLeft ?? null, res.error || '', now);

      database.prepare(`
        UPDATE monitors
        SET last_status = ?, last_code = ?, last_latency_ms = ?, last_tls_days = ?, last_error = ?, last_checked_at = ?, consecutive_failures = ?
        WHERE id = ?
      `).run(nextStatus, res.statusCode || 0, res.latencyMs || 0, res.tlsDaysLeft ?? null, res.error || '', now, nextFails, row.id);

      // Prune checks older than 7 days to keep DB compact
      const cutoff7d = new Date(Date.now() - 7 * 86400000).toISOString();
      database.prepare('DELETE FROM checks WHERE checked_at < ?').run(cutoff7d);

      // Alert transitions (down or recovered, or TLS < 14 days)
      if (notifications?.dispatchAlert) {
        if (!res.ok && prevStatus !== 'down') {
          await notifications.dispatchAlert({
            event: 'container_down',
            title: `Endpoint Down: ${row.name}`,
            message: `${row.target} failed probe (${res.error || 'HTTP ' + res.statusCode}).`,
            severity: 'critical',
            details: {monitorId: row.id, target: row.target, statusCode: res.statusCode, latencyMs: res.latencyMs}
          }).catch(() => {});
        } else if (res.ok && prevStatus === 'down') {
          await notifications.dispatchAlert({
            event: 'container_down',
            title: `Endpoint Recovered: ${row.name}`,
            message: `${row.target} is back UP (${res.latencyMs}ms).`,
            severity: 'info',
            details: {monitorId: row.id, target: row.target, latencyMs: res.latencyMs}
          }).catch(() => {});
        }
        if (res.tlsDaysLeft !== null && res.tlsDaysLeft <= 14) {
          await notifications.dispatchAlert({
            event: 'ssl_expiry',
            title: `TLS Certificate Expiring: ${row.name}`,
            message: `${row.target} certificate expires in ${res.tlsDaysLeft} day(s).`,
            severity: res.tlsDaysLeft <= 5 ? 'critical' : 'warning'
          }).catch(() => {});
        }
      }
      return {id: row.id, status: nextStatus, ...res, checkedAt: now};
    } finally {
      inFlight.delete(row.id);
    }
  }

  async function tick() {
    try {
      const database = openDb();
      const rows = database.prepare('SELECT * FROM monitors WHERE enabled = 1').all();
      const nowMs = Date.now();
      for (const row of rows) {
        const lastMs = row.last_checked_at ? Date.parse(row.last_checked_at) : 0;
        if (!lastMs || (nowMs - lastMs) >= (Number(row.interval_sec) || 60) * 1000) {
          await probeRow(row);
        }
      }
    } catch {}
  }

  return {
    async list() {
      await fs.mkdir(dataDir, {recursive: true});
      const database = openDb();
      const rows = database.prepare('SELECT * FROM monitors ORDER BY created_at ASC').all();
      const items = rows.map(r => hydrateMonitor(r, database));
      const up = items.filter(i => i.lastStatus === 'up').length;
      const down = items.filter(i => i.lastStatus === 'down').length;
      return {
        items,
        summary: {total: items.length, up, down, pending: items.length - up - down}
      };
    },
    async create(data) {
      await fs.mkdir(dataDir, {recursive: true});
      validateMonitorInput(data, false);
      const database = openDb();
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      database.prepare(`
        INSERT INTO monitors (id, name, kind, target, interval_sec, timeout_ms, expected_status, enabled, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        String(data.name).trim(),
        String(data.kind || 'http').toLowerCase(),
        String(data.target).trim(),
        Math.max(15, Math.min(3600, Number(data.intervalSec) || 60)),
        Math.max(1000, Math.min(30000, Number(data.timeoutMs) || 5000)),
        Number(data.expectedStatus ?? 200) || 0,
        data.enabled !== false ? 1 : 0,
        now
      );
      const row = database.prepare('SELECT * FROM monitors WHERE id = ?').get(id);
      if (row.enabled) await probeRow(row);
      return hydrateMonitor(database.prepare('SELECT * FROM monitors WHERE id = ?').get(id), database);
    },
    async update(id, data) {
      const database = openDb();
      const existing = database.prepare('SELECT * FROM monitors WHERE id = ?').get(id);
      if (!existing) throw bad('Uptime monitor not found', 404);
      validateMonitorInput({...existing, ...data, kind: data.kind ?? existing.kind}, true);
      database.prepare(`
        UPDATE monitors
        SET name = ?, kind = ?, target = ?, interval_sec = ?, timeout_ms = ?, expected_status = ?, enabled = ?
        WHERE id = ?
      `).run(
        data.name !== undefined ? String(data.name).trim() : existing.name,
        data.kind !== undefined ? String(data.kind).toLowerCase() : existing.kind,
        data.target !== undefined ? String(data.target).trim() : existing.target,
        data.intervalSec !== undefined ? Math.max(15, Math.min(3600, Number(data.intervalSec) || 60)) : existing.interval_sec,
        data.timeoutMs !== undefined ? Math.max(1000, Math.min(30000, Number(data.timeoutMs) || 5000)) : existing.timeout_ms,
        data.expectedStatus !== undefined ? (Number(data.expectedStatus) || 0) : existing.expected_status,
        data.enabled !== undefined ? (data.enabled ? 1 : 0) : existing.enabled,
        id
      );
      return hydrateMonitor(database.prepare('SELECT * FROM monitors WHERE id = ?').get(id), database);
    },
    async remove(id) {
      const database = openDb();
      database.prepare('DELETE FROM checks WHERE monitor_id = ?').run(id);
      database.prepare('DELETE FROM monitors WHERE id = ?').run(id);
      return {ok: true};
    },
    async probeOne(id) {
      const database = openDb();
      const row = database.prepare('SELECT * FROM monitors WHERE id = ?').get(id);
      if (!row) throw bad('Uptime monitor not found', 404);
      const res = await probeRow(row);
      return {probe: res, monitor: hydrateMonitor(database.prepare('SELECT * FROM monitors WHERE id = ?').get(id), database)};
    },
    async probeAll() {
      const database = openDb();
      const rows = database.prepare('SELECT * FROM monitors WHERE enabled = 1').all();
      const results = [];
      for (const row of rows) results.push(await probeRow(row));
      return {probed: results.filter(Boolean).length, results: results.filter(Boolean)};
    },
    async history(id, limit = 100) {
      const database = openDb();
      const lim = Math.max(1, Math.min(500, Number(limit) || 100));
      return database.prepare('SELECT ok, status_code AS statusCode, latency_ms AS latencyMs, tls_days_left AS tlsDaysLeft, error, checked_at AS checkedAt FROM checks WHERE monitor_id = ? ORDER BY id DESC LIMIT ?').all(id, lim);
    },
    start() {
      if (timer) return;
      fs.mkdir(dataDir, {recursive: true}).then(() => {
        openDb();
        timer = setInterval(() => { tick().catch(() => {}); }, 20000);
        timer.unref();
        setTimeout(() => { tick().catch(() => {}); }, 4000).unref();
      }).catch(() => {});
    },
    stop() {
      if (timer) { clearInterval(timer); timer = null; }
      if (db) { try { db.close(); } catch {} db = null; }
    }
  };
}
