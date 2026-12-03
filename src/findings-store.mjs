import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const VALID_SEVERITIES = new Set(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO']);
const VALID_STATUSES = new Set(['open', 'suppressed', 'resolved', 'retesting']);

function fingerprint(assetId, ruleId, location, scopeOwner = '') {
  const scopePrefix = scopeOwner ? `owner:${String(scopeOwner).trim().toLowerCase()}|` : '';
  return crypto
    .createHash('sha256')
    .update(`${scopePrefix}${String(assetId || '').trim().toLowerCase()}|${String(ruleId || '').trim().toLowerCase()}|${String(location || '').trim().toLowerCase()}`)
    .digest('hex')
    .slice(0, 32);
}

export function createFindingsStore({dataDir}) {
  const dbPath = path.join(dataDir, 'findings.db');
  let db = null;

  function openDb() {
    if (db) return db;
    fs.mkdirSync(dataDir, {recursive: true, mode: 0o700});
    db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS findings (
        id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL UNIQUE,
        asset_type TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        asset_name TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'security-scanner',
        rule_id TEXT NOT NULL,
        title TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'MEDIUM',
        status TEXT NOT NULL DEFAULT 'open',
        location TEXT NOT NULL DEFAULT '',
        evidence TEXT NOT NULL DEFAULT '',
        owner TEXT NOT NULL DEFAULT '',
        suppression_expires_at INTEGER,
        retest_notes TEXT NOT NULL DEFAULT '',
        occurrences INTEGER NOT NULL DEFAULT 1,
        first_seen INTEGER NOT NULL,
        last_seen INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_findings_status_sev ON findings(status, severity, last_seen DESC);
      CREATE INDEX IF NOT EXISTS idx_findings_asset ON findings(asset_type, asset_id);
    `);
    return db;
  }

  function normalizeRow(r) {
    if (!r) return null;
    const now = Date.now();
    const expired = r.status === 'suppressed' && r.suppression_expires_at && r.suppression_expires_at < now;
    return {
      id: r.id,
      fingerprint: r.fingerprint,
      assetType: r.asset_type,
      assetId: r.asset_id,
      assetName: r.asset_name,
      source: r.source,
      ruleId: r.rule_id,
      title: r.title,
      severity: r.severity,
      status: expired ? 'open' : r.status,
      location: r.location,
      evidence: r.evidence,
      owner: r.owner,
      suppressionExpiresAt: r.suppression_expires_at || null,
      retestNotes: r.retest_notes || '',
      occurrences: r.occurrences,
      firstSeen: r.first_seen,
      lastSeen: r.last_seen
    };
  }

  function upsertFinding(input = {}) {
    const d = openDb();
    const assetType = String(input.assetType || 'host').trim().slice(0, 32) || 'host';
    const assetId = String(input.assetId || input.assetName || 'host').trim().slice(0, 160) || 'host';
    const assetName = String(input.assetName || assetId).trim().slice(0, 160) || assetId;
    const source = String(input.source || 'manual').trim().slice(0, 48) || 'manual';
    const ruleId = String(input.ruleId || input.title || 'finding').trim().slice(0, 120);
    const title = String(input.title || ruleId).trim().slice(0, 240);
    const sevRaw = String(input.severity || 'MEDIUM').trim().toUpperCase();
    const severity = VALID_SEVERITIES.has(sevRaw) ? sevRaw : 'MEDIUM';
    const location = String(input.location || '').trim().slice(0, 240);
    const evidence = String(input.evidence || '').trim().slice(0, 2000);
    const owner = String(input.owner || '').trim().slice(0, 64);
    const scopeOwner = String(input.scopeOwner || '').trim().slice(0, 64);
    const fp = fingerprint(assetId, ruleId, location, scopeOwner);
    const now = Date.now();

    const existing = d.prepare(`SELECT * FROM findings WHERE fingerprint = ?`).get(fp);
    if (existing) {
      if (scopeOwner && existing.owner !== scopeOwner) {
        const err = new Error('Finding belongs to another owner');
        err.status = 403;
        throw err;
      }
      const nextStatus = existing.status === 'resolved' ? 'open' : existing.status;
      d.prepare(`
        UPDATE findings
        SET title = ?, severity = ?, status = ?, evidence = ?, source = ?, occurrences = occurrences + 1, last_seen = ?
        WHERE id = ?
      `).run(title, severity, nextStatus, evidence || existing.evidence, source, now, existing.id);
      return normalizeRow(d.prepare(`SELECT * FROM findings WHERE id = ?`).get(existing.id));
    }

    const id = `fnd_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    d.prepare(`
      INSERT INTO findings (
        id, fingerprint, asset_type, asset_id, asset_name, source, rule_id, title,
        severity, status, location, evidence, owner, suppression_expires_at, retest_notes,
        occurrences, first_seen, last_seen
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, NULL, '', 1, ?, ?)
    `).run(id, fp, assetType, assetId, assetName, source, ruleId, title, severity, location, evidence, owner, now, now);
    return normalizeRow(d.prepare(`SELECT * FROM findings WHERE id = ?`).get(id));
  }

  function ingestSecurityScan(report, {assetType = 'repository', assetId = '', assetName = ''} = {}) {
    if (!report || typeof report !== 'object') return {ingested: 0, items: []};
    const rawId = assetId || report.directory || 'host';
    const canonicalId = assetType === 'repository'
      ? path.basename(String(rawId).replace(/\/+$/, '')).replace(/\.git$/i, '').toLowerCase() || rawId
      : rawId;
    const aname = assetName || path.basename(String(rawId)) || canonicalId;
    const aid = canonicalId;
    const items = [];

    for (const s of (report.secrets || [])) {
      items.push(upsertFinding({
        assetType,
        assetId: aid,
        assetName: aname,
        source: 'security-scanner',
        ruleId: `secret:${s.type}`,
        title: `Exposed secret (${s.type}) in ${s.file}`,
        severity: s.severity || 'HIGH',
        location: `${s.file}:${s.line || 1}`,
        evidence: `Preview: ${s.preview || '********'}`
      }));
    }
    for (const dep of (report.dependencies || [])) {
      items.push(upsertFinding({
        assetType,
        assetId: aid,
        assetName: aname,
        source: 'security-scanner',
        ruleId: `dep:${dep.package}:${dep.cve || dep.title}`,
        title: `Vulnerable dependency ${dep.package}: ${dep.title}`,
        severity: dep.severity || 'MEDIUM',
        location: dep.package || '',
        evidence: dep.range ? `Affected range: ${dep.range}${dep.fixAvailable ? ' (fix available)' : ''}` : ''
      }));
    }
    for (const cv of (report.containerVulnerabilities || [])) {
      if (cv.status === 'notice') continue;
      items.push(upsertFinding({
        assetType: 'image',
        assetId: cv.package ? `${aid}:${cv.package}` : aid,
        assetName: aname,
        source: 'trivy',
        ruleId: cv.vulnerabilityId || cv.title || 'container-vuln',
        title: `${cv.vulnerabilityId || 'CVE'} in ${cv.package || 'image'}: ${cv.title || ''}`.trim(),
        severity: cv.severity || 'MEDIUM',
        location: `${cv.package || ''}@${cv.installedVersion || ''}`,
        evidence: cv.fixedVersion ? `Fixed in: ${cv.fixedVersion}` : ''
      }));
    }
    return {ingested: items.length, items};
  }

  function getFinding(id) {
    const d = openDb();
    return normalizeRow(d.prepare(`SELECT * FROM findings WHERE id = ?`).get(String(id || '')));
  }

  function getAssetSecuritySummary(assetType, assetId) {
    const d = openDb();
    const now = Date.now();
    d.prepare(`UPDATE findings SET status = 'open', suppression_expires_at = NULL WHERE status = 'suppressed' AND suppression_expires_at IS NOT NULL AND suppression_expires_at < ?`).run(now);
    const rows = d.prepare(`
      SELECT status, severity, COUNT(*) AS cnt
      FROM findings
      WHERE asset_type = ? AND asset_id = ?
      GROUP BY status, severity
    `).all(String(assetType || '').trim(), String(assetId || '').trim());
    const out = {total: 0, open: 0, openCritical: 0, openHigh: 0, openMedium: 0, openLow: 0, suppressed: 0, resolved: 0, retesting: 0};
    for (const r of rows) {
      const c = Number(r.cnt || 0);
      out.total += c;
      if (out[r.status] !== undefined) out[r.status] += c;
      if (r.status === 'open') {
        if (r.severity === 'CRITICAL') out.openCritical += c;
        else if (r.severity === 'HIGH') out.openHigh += c;
        else if (r.severity === 'MEDIUM') out.openMedium += c;
        else if (r.severity === 'LOW') out.openLow += c;
      }
    }
    return out;
  }

  function getOpenCountsByAsset() {
    const d = openDb();
    const now = Date.now();
    d.prepare(`UPDATE findings SET status = 'open', suppression_expires_at = NULL WHERE status = 'suppressed' AND suppression_expires_at IS NOT NULL AND suppression_expires_at < ?`).run(now);
    const rows = d.prepare(`
      SELECT asset_type AS assetType, asset_id AS assetId,
             COUNT(*) AS open,
             SUM(CASE WHEN severity = 'CRITICAL' THEN 1 ELSE 0 END) AS critical,
             SUM(CASE WHEN severity = 'HIGH' THEN 1 ELSE 0 END) AS high
      FROM findings
      WHERE status = 'open'
      GROUP BY asset_type, asset_id
    `).all();
    const map = new Map();
    for (const r of rows) {
      map.set(`${r.assetType}:${r.assetId}`, {open: Number(r.open || 0), critical: Number(r.critical || 0), high: Number(r.high || 0)});
    }
    return map;
  }

  function listFindings({status = '', severity = '', assetType = '', assetId = '', owner = '', q = '', limit = 100, offset = 0} = {}) {
    const d = openDb();
    const now = Date.now();
    // Auto-reopen expired suppressions
    d.prepare(`UPDATE findings SET status = 'open', suppression_expires_at = NULL WHERE status = 'suppressed' AND suppression_expires_at IS NOT NULL AND suppression_expires_at < ?`).run(now);

    const clauses = [];
    const params = [];
    if (status && VALID_STATUSES.has(status)) { clauses.push('status = ?'); params.push(status); }
    if (severity && VALID_SEVERITIES.has(severity.toUpperCase())) { clauses.push('severity = ?'); params.push(severity.toUpperCase()); }
    if (assetType) { clauses.push('asset_type = ?'); params.push(String(assetType).trim()); }
    if (assetId) { clauses.push('asset_id = ?'); params.push(String(assetId).trim()); }
    if (owner) { clauses.push('owner = ?'); params.push(String(owner).trim()); }
    if (q) {
      const like = `%${String(q).trim().toLowerCase()}%`;
      clauses.push('(lower(title) LIKE ? OR lower(asset_name) LIKE ? OR lower(location) LIKE ? OR lower(rule_id) LIKE ?)');
      params.push(like, like, like, like);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const lim = Math.min(200, Math.max(1, Number(limit) || 100));
    const off = Math.max(0, Number(offset) || 0);
    const rows = d.prepare(`
      SELECT * FROM findings ${where}
      ORDER BY CASE severity WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 WHEN 'LOW' THEN 4 ELSE 5 END ASC, last_seen DESC
      LIMIT ? OFFSET ?
    `).all(...params, lim, off).map(normalizeRow);

    const summaryWhere = owner ? 'WHERE owner = ?' : '';
    const counts = owner
      ? d.prepare(`SELECT status, severity, COUNT(*) AS cnt FROM findings ${summaryWhere} GROUP BY status, severity`).all(String(owner).trim())
      : d.prepare(`SELECT status, severity, COUNT(*) AS cnt FROM findings GROUP BY status, severity`).all();
    const summary = {total: 0, open: 0, suppressed: 0, resolved: 0, retesting: 0, openCritical: 0, openHigh: 0};
    for (const c of counts) {
      summary.total += c.cnt;
      if (summary[c.status] !== undefined) summary[c.status] += c.cnt;
      if (c.status === 'open' && c.severity === 'CRITICAL') summary.openCritical += c.cnt;
      if (c.status === 'open' && c.severity === 'HIGH') summary.openHigh += c.cnt;
    }
    return {summary, items: rows};
  }

  function updateFinding(id, patch = {}) {
    const d = openDb();
    const existing = d.prepare(`SELECT * FROM findings WHERE id = ?`).get(String(id || ''));
    if (!existing) return null;
    const nextStatus = patch.status !== undefined && VALID_STATUSES.has(patch.status) ? patch.status : existing.status;
    const nextOwner = patch.owner !== undefined ? String(patch.owner).trim().slice(0, 64) : existing.owner;
    const nextNotes = patch.retestNotes !== undefined ? String(patch.retestNotes).trim().slice(0, 1000) : existing.retest_notes;
    let nextExp = existing.suppression_expires_at;
    if (patch.suppressionExpiresAt !== undefined) {
      nextExp = patch.suppressionExpiresAt ? Number(patch.suppressionExpiresAt) : null;
    }
    if (nextStatus !== 'suppressed') nextExp = null;

    d.prepare(`
      UPDATE findings SET status = ?, owner = ?, retest_notes = ?, suppression_expires_at = ?, last_seen = ?
      WHERE id = ?
    `).run(nextStatus, nextOwner, nextNotes, nextExp, Date.now(), existing.id);
    return normalizeRow(d.prepare(`SELECT * FROM findings WHERE id = ?`).get(existing.id));
  }

  function deleteFinding(id) {
    const d = openDb();
    const r = d.prepare(`DELETE FROM findings WHERE id = ?`).run(String(id || ''));
    return {deleted: r.changes > 0};
  }

  function close() {
    if (db) {
      try { db.close(); } catch {}
      db = null;
    }
  }

  return {
    getFinding,
    getAssetSecuritySummary,
    getOpenCountsByAsset,
    upsertFinding,
    ingestSecurityScan,
    listFindings,
    updateFinding,
    deleteFinding,
    close
  };
}
