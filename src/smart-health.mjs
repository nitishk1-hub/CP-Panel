import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readLatestDailyBackupManifest} from './routes/findings-routes.mjs';

const exec = promisify(execFile);

export async function readSmartHealth({runExec = exec} = {}) {
  const checkedAt = new Date().toISOString();
  let devices = [];
  try {
    const ls = await runExec('lsblk', ['-dn', '-o', 'NAME,TYPE,SIZE,MODEL,TRAN', '--json'], {timeout: 5000});
    const parsed = JSON.parse(ls.stdout || '{}');
    devices = (parsed.blockdevices || []).filter(d => d.type === 'disk' && !/^loop|^ram|^zram/.test(d.name));
  } catch {
    return {available: false, checkedAt, disks: [], summary: {total: 0, healthy: 0, warning: 0, critical: 0}};
  }

  const disks = [];
  for (const dev of devices) {
    const devPath = `/dev/${dev.name}`;
    let smartJson = null;
    try {
      const res = await runExec('smartctl', ['-H', '-A', '-i', '--json', devPath], {timeout: 10000});
      smartJson = JSON.parse(res.stdout || '{}');
    } catch (err) {
      // smartctl returns non-zero bitmask even when JSON is valid (e.g. warning flags)
      if (err?.stdout) {
        try { smartJson = JSON.parse(err.stdout); } catch {}
      }
    }

    if (!smartJson || !smartJson.device) {
      disks.push({
        device: devPath,
        model: (dev.model || 'Unknown disk').trim(),
        size: dev.size || '—',
        transport: dev.tran || 'unknown',
        status: 'unavailable',
        healthPassed: null,
        temperatureC: null,
        powerOnHours: null,
        reallocatedSectors: null,
        pendingSectors: null,
        wearPercent: null,
        note: 'SMART telemetry unavailable (virtual disk or permission required)'
      });
      continue;
    }

    const passed = smartJson.smart_status?.passed ?? null;
    const temp = smartJson.temperature?.current ?? smartJson.nvme_smart_health_information_log?.temperature ?? null;
    const poh = smartJson.power_on_time?.hours ?? smartJson.nvme_smart_health_information_log?.power_on_hours ?? null;
    const wear = smartJson.nvme_smart_health_information_log?.percentage_used ?? null;
    const ataAttrs = smartJson.ata_smart_attributes?.table || [];
    const attrVal = id => {
      const a = ataAttrs.find(x => x.id === id);
      return a?.raw?.value !== undefined ? Number(a.raw.value) : null;
    };
    const reallocated = attrVal(5);
    const pending = attrVal(197);

    let status = 'healthy';
    const reasons = [];
    if (passed === false) { status = 'critical'; reasons.push('SMART overall health FAILED'); }
    if (reallocated !== null && reallocated > 0) { status = reallocated >= 16 ? 'critical' : 'warning'; reasons.push(`${reallocated} reallocated sectors`); }
    if (pending !== null && pending > 0) { status = 'critical'; reasons.push(`${pending} pending sectors`); }
    if (temp !== null && temp >= 60) { status = temp >= 68 ? 'critical' : (status === 'healthy' ? 'warning' : status); reasons.push(`High drive temp ${temp}°C`); }
    if (wear !== null && wear >= 85) { status = wear >= 95 ? 'critical' : (status === 'healthy' ? 'warning' : status); reasons.push(`NVMe wear ${wear}%`); }

    disks.push({
      device: devPath,
      model: smartJson.model_name || (dev.model || 'Unknown disk').trim(),
      serial: smartJson.serial_number || '',
      size: dev.size || '—',
      transport: smartJson.device?.protocol || dev.tran || 'unknown',
      status,
      healthPassed: passed,
      temperatureC: temp,
      powerOnHours: poh,
      reallocatedSectors: reallocated,
      pendingSectors: pending,
      wearPercent: wear,
      note: reasons.length ? reasons.join(' · ') : 'All monitored SMART indicators normal'
    });
  }

  return {
    available: true,
    checkedAt,
    disks,
    summary: {
      total: disks.length,
      healthy: disks.filter(d => d.status === 'healthy').length,
      warning: disks.filter(d => d.status === 'warning').length,
      critical: disks.filter(d => d.status === 'critical').length
    }
  };
}

export async function runLocalBackupRestoreDrill({backupRoot = '/mnt/Main1/Backups/daily', runExec = exec} = {}) {
  const t0 = Date.now();
  const manifest = await readLatestDailyBackupManifest(backupRoot);
  if (!manifest.available || !manifest.latestDate) {
    return {ok: false, status: 'missing', error: `No daily backup directory found under ${backupRoot}`, durationMs: Date.now() - t0};
  }
  const latestDir = path.join(backupRoot, manifest.latestDate);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-restore-drill-'));
  const archiveChecks = [];
  const sqliteChecks = [];

  try {
    const entries = await fs.readdir(latestDir, {withFileTypes: true});
    const tarFiles = entries.filter(e => e.isFile() && /\.(tar\.gz|tgz)$/i.test(e.name)).map(e => e.name).sort();
    for (const name of tarFiles) {
      const full = path.join(latestDir, name);
      try {
        const listRes = await runExec('tar', ['-tzf', full], {timeout: 30000, maxBuffer: 8 * 1024 * 1024});
        const files = listRes.stdout.split('\n').filter(Boolean);
        archiveChecks.push({archive: name, ok: true, entryCount: files.length});
        // Extract any SQLite databases inside the archive to run PRAGMA integrity_check
        const dbEntries = files.filter(f => /\.db$/i.test(f) && !f.includes('..') && !path.isAbsolute(f)).slice(0, 6);
        if (dbEntries.length) {
          await runExec('tar', ['-xzf', full, '-C', tmpDir, ...dbEntries], {timeout: 30000});
          for (const relDb of dbEntries) {
            const extractedPath = path.join(tmpDir, relDb);
            try {
              const {DatabaseSync} = await import('node:sqlite');
              const db = new DatabaseSync(extractedPath, {readOnly: true});
              const row = db.prepare('PRAGMA integrity_check').get();
              db.close();
              const verdict = Object.values(row || {})[0] || 'unknown';
              sqliteChecks.push({archive: name, db: relDb, ok: verdict === 'ok', verdict});
            } catch (dbErr) {
              sqliteChecks.push({archive: name, db: relDb, ok: false, verdict: dbErr.message || 'sqlite check failed'});
            }
          }
        }
      } catch (tarErr) {
        archiveChecks.push({archive: name, ok: false, error: tarErr.message || 'tar verification failed'});
      }
    }

    const allArchivesOk = archiveChecks.length > 0 && archiveChecks.every(a => a.ok);
    const allDbsOk = sqliteChecks.every(d => d.ok);
    const ok = allArchivesOk && allDbsOk;
    return {
      ok,
      status: ok ? 'verified' : 'failed',
      latestDate: manifest.latestDate,
      verifiedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      archiveChecks,
      sqliteChecks
    };
  } finally {
    await fs.rm(tmpDir, {recursive: true, force: true}).catch(() => {});
  }
}
