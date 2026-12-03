import fs from 'node:fs/promises';
import path from 'node:path';
import {bad} from '../management.mjs';

export async function readLatestDailyBackupManifest(backupRoot = '/mnt/Main1/Backups/daily') {
  try {
    const dirs = (await fs.readdir(backupRoot)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse();
    if (!dirs.length) {
      return {available: false, latestDate: null, verifiedAt: null, lastRestoreCheck: null, coveredAssets: [], verifiedSqliteDbs: [], missingComponents: []};
    }
    const latestDate = dirs[0];
    const manifestPath = path.join(backupRoot, latestDate, 'manifest.txt');
    const raw = await fs.readFile(manifestPath, 'utf8').catch(() => '');
    const map = Object.fromEntries(raw.split('\n').filter(Boolean).map(l => {
      const i = l.indexOf('=');
      return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : [l, ''];
    }));
    const parseList = val => (val && val !== 'none' ? val.split(/\s+/).filter(Boolean) : []);
    return {
      available: true,
      latestDate,
      verifiedAt: map.verified_at || null,
      lastRestoreCheck: map.last_restore_check || map.verified_at || null,
      coveredAssets: parseList(map.covered_assets),
      verifiedSqliteDbs: parseList(map.verified_sqlite_dbs),
      missingComponents: parseList(map.missing_components)
    };
  } catch {
    return {available: false, latestDate: null, verifiedAt: null, lastRestoreCheck: null, coveredAssets: [], verifiedSqliteDbs: [], missingComponents: []};
  }
}

function isPrivateBindAddress(addr) {
  const s = String(addr || '').trim().toLowerCase().replace(/^\[|\]$/g, '').split(':')[0];
  if (!s) return false;
  if (s === 'localhost' || s === '::1' || s.startsWith('127.') || s.startsWith('10.') || s.startsWith('192.168.')) return true;
  const m172 = s.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  if (s.endsWith('.local') || s.endsWith('.internal') || s.startsWith('fd') || s.startsWith('fc') || s.startsWith('fe80')) return true;
  return false;
}

function deriveExposure(assetType, rawAsset) {
  if (assetType === 'website') {
    if (rawAsset.exposure === 'public') return {exposed: true, scope: 'public', reason: 'Explicit public route'};
    if (rawAsset.exposure === 'internal' || rawAsset.privateOnly === true) return {exposed: false, scope: 'internal', reason: 'Private-only website profile'};
    const binds = []
      .concat(Array.isArray(rawAsset.listeners) ? rawAsset.listeners : [])
      .concat(Array.isArray(rawAsset.bindAddresses) ? rawAsset.bindAddresses : [])
      .concat(typeof rawAsset.listen === 'string' ? [rawAsset.listen] : [])
      .map(x => String(x || '').trim())
      .filter(Boolean);
    if (!binds.length) {
      return {exposed: 'unknown', scope: 'unknown', reason: 'No verified listener bindings recorded for this site'};
    }
    const anyPublic = binds.some(b => {
      const host = b.replace(/^https?:\/\//i, '').replace(/:\d+.*$/, '').replace(/^\[|\]$/g, '').trim().toLowerCase();
      if (!host || host === '0.0.0.0' || host === '::' || host === '*') return true;
      return !isPrivateBindAddress(host);
    });
    return anyPublic
      ? {exposed: true, scope: 'public', reason: `Public listener binding (${binds.join(', ')})`}
      : {exposed: false, scope: 'internal', reason: `Bound only to private/loopback listener (${binds.join(', ')})`};
  }
  if (assetType === 'container') {
    if (rawAsset.Ports === undefined || rawAsset.Ports === null) {
      return {exposed: 'unknown', scope: 'unknown', reason: 'No container port mapping data available'};
    }
    const ports = String(rawAsset.Ports).trim();
    if (!ports) return {exposed: false, scope: 'internal', reason: 'No published host ports'};
    const anyPublic = /(?:^|,\s*)(?:0\.0\.0\.0|:::|\*):/.test(ports);
    return anyPublic
      ? {exposed: true, scope: 'public', reason: `Public host port binding (${ports})`}
      : {exposed: false, scope: 'internal', reason: `Published only on loopback/private interface (${ports})`};
  }
  if (assetType === 'repository') {
    if (typeof rawAsset.private === 'boolean') {
      return rawAsset.private
        ? {exposed: false, scope: 'internal', reason: 'Private repository'}
        : {exposed: true, scope: 'public', reason: 'Public repository'};
    }
    return {exposed: 'unknown', scope: 'unknown', reason: 'Repository visibility unknown'};
  }
  return {exposed: 'unknown', scope: 'unknown', reason: 'No exposure evidence'};
}

function deriveRecoverability(assetType, asset, backup) {
  if (!backup || !backup.available) {
    return {recoverable: 'unknown', coverage: 'none', reason: 'No verified backup manifest found'};
  }
  const covered = Array.isArray(backup.coveredAssets) ? backup.coveredAssets : [];
  if (assetType === 'website') {
    const rootPath = asset.root ? path.resolve(String(asset.root)) : '';
    const dataCovered = Boolean(rootPath && covered.some(c => c.startsWith('/') && (rootPath === c || rootPath.startsWith(c.replace(/\/+$/, '') + '/'))));
    const configCovered = covered.includes('/etc/nginx/conf.d');
    if (dataCovered) {
      return {recoverable: true, coverage: 'data_and_config', reason: `Website root (${rootPath}) is covered by verified backup manifest`};
    }
    if (configCovered) {
      return {recoverable: 'unknown', coverage: 'config_only', reason: 'Nginx route config is backed up, but website root/data is not listed in backup manifest'};
    }
    return {recoverable: 'unknown', coverage: 'none', reason: 'Website root and route config are not listed in backup manifest'};
  }
  if (assetType === 'container') {
    const exactKey = `container:${asset.name}`;
    if (covered.includes(exactKey) || covered.includes(`container:${asset.id}`)) {
      return {recoverable: true, coverage: 'matched', reason: `Container (${asset.name}) is explicitly covered in backup manifest`};
    }
    return {recoverable: 'unknown', coverage: 'none', reason: `Container "${asset.name}" has no matching backup entry in manifest`};
  }
  if (assetType === 'repository') {
    if (covered.includes('/opt/gitea') || covered.includes(`repository:${asset.id}`)) {
      return {recoverable: true, coverage: 'matched', reason: 'Repository storage is covered by verified backup manifest'};
    }
    return {recoverable: 'unknown', coverage: 'none', reason: 'Gitea repository storage is not listed in backup manifest'};
  }
  return {recoverable: 'unknown', coverage: 'none', reason: 'Asset not listed in backup manifest'};
}

export async function handleFindingsRoutes({
  req,
  url,
  user,
  admin,
  body,
  send,
  audit,
  findingsStore,
  websites,
  dockerSnapshot,
  aiEngine,
  getGiteaAuthHeaders,
  backupRoot = '/mnt/Main1/Backups/daily'
}) {
  if (!url.pathname.startsWith('/api/findings')) return false;

  const ep = url.pathname.slice('/api/findings'.length);
  const isAdmin = user.role === 'admin';
  const requireContributor = () => {
    if (!['admin', 'ai-user'].includes(user.role)) {
      throw bad('Findings permission required (admin or ai-user)', 403);
    }
  };

  // Global asset inventory is strictly admin-only
  if (req.method === 'GET' && ep === '/inventory') {
    admin();
    const [sitesInv, dock, aiOv, repos] = await Promise.all([
      websites.inventory().catch(() => ({sites: [], existing: [], external: []})),
      dockerSnapshot().catch(() => ({containers: []})),
      aiEngine.overview().catch(() => ({offline: true, workers: []})),
      getGiteaAuthHeaders().then(headers => fetch('http://127.0.0.1:3000/api/v1/user/repos', {headers, signal: AbortSignal.timeout(2500)})).then(r => r.ok ? r.json() : []).catch(() => [])
    ]);

    const openByAsset = findingsStore.getOpenCountsByAsset();
    const {summary} = findingsStore.listFindings({limit: 1});
    const assets = [];
    const seenSites = new Set();

    const allSites = [
      ...(sitesInv.sites || []),
      ...(sitesInv.existing || []),
      ...(sitesInv.external || [])
    ];
    for (const s of allSites) {
      const canonicalId = String(s.domain || s.name || s.id || '').trim().toLowerCase();
      if (!canonicalId || seenSites.has(canonicalId)) continue;
      seenSites.add(canonicalId);
      const counts = openByAsset.get(`website:${canonicalId}`) || openByAsset.get(`website:${s.id}`) || {open: 0, critical: 0, high: 0};
      assets.push({
        type: 'website',
        id: canonicalId,
        rawId: s.id || canonicalId,
        name: s.domain || s.name || canonicalId,
        status: s.status || (s.enabled === false ? 'disabled' : 'active'),
        https: Boolean(s.https || s.tls),
        findings: counts
      });
    }

    for (const c of (dock.containers || [])) {
      const canonicalId = String(c.Names || c.ID || '').replace(/^\/+/, '').trim().toLowerCase();
      const counts = openByAsset.get(`container:${canonicalId}`) || openByAsset.get(`container:${c.ID}`) || {open: 0, critical: 0, high: 0};
      assets.push({
        type: 'container',
        id: canonicalId,
        rawId: c.ID || canonicalId,
        name: c.Names || canonicalId,
        image: c.Image || '',
        status: c.State || c.Status || 'unknown',
        findings: counts
      });
    }

    if (Array.isArray(repos)) {
      for (const r of repos) {
        const canonicalId = String(r.name || r.full_name || '').trim().toLowerCase();
        const counts = openByAsset.get(`repository:${canonicalId}`) || openByAsset.get(`repository:${r.full_name}`) || {open: 0, critical: 0, high: 0};
        assets.push({
          type: 'repository',
          id: canonicalId,
          fullName: r.full_name || canonicalId,
          name: r.name || canonicalId,
          mirror: Boolean(r.mirror),
          private: Boolean(r.private),
          findings: counts
        });
      }
    }

    for (const w of (aiOv.workers || [])) {
      const canonicalId = String(w.name || '').trim().toLowerCase();
      assets.push({
        type: 'ai-worker',
        id: canonicalId,
        name: `${w.name} (${w.loaded_model || 'idle'})`,
        status: w.healthy ? 'ready' : (w.state || 'offline'),
        findings: openByAsset.get(`ai-worker:${canonicalId}`) || {open: 0, critical: 0, high: 0}
      });
    }

    send(200, {generatedAt: new Date().toISOString(), summary, totalAssets: assets.length, assets});
    return true;
  }

  // Unified Asset Detail ("Is this site healthy, exposed, and recoverable?")
  if (req.method === 'GET' && ep.startsWith('/asset/')) {
    admin();
    const rest = ep.slice('/asset/'.length).split('/').filter(Boolean);
    if (rest.length < 2) throw bad('Provide /api/findings/asset/:type/:id', 400);
    const assetType = decodeURIComponent(rest[0]).trim().toLowerCase();
    const assetId = decodeURIComponent(rest.slice(1).join('/')).trim().toLowerCase();

    const [sitesInv, dock, repos, backup] = await Promise.all([
      websites.inventory().catch(() => ({sites: [], existing: [], external: []})),
      dockerSnapshot().catch(() => ({containers: []})),
      getGiteaAuthHeaders().then(headers => fetch('http://127.0.0.1:3000/api/v1/user/repos', {headers, signal: AbortSignal.timeout(2500)})).then(r => r.ok ? r.json() : []).catch(() => []),
      readLatestDailyBackupManifest(backupRoot)
    ]);

    const allSites = [...(sitesInv.sites || []), ...(sitesInv.existing || []), ...(sitesInv.external || [])];
    const allContainers = dock.containers || [];
    const allRepos = Array.isArray(repos) ? repos : [];

    let asset = null;
    let rawAsset = null;
    if (assetType === 'website') {
      const s = allSites.find(x => [x.domain, x.name, x.id].some(v => String(v || '').trim().toLowerCase() === assetId));
      if (!s) throw bad('Website asset not found', 404);
      rawAsset = s;
      asset = {
        type: 'website',
        id: String(s.domain || s.name || s.id).trim().toLowerCase(),
        rawId: s.id || null,
        name: s.domain || s.name || assetId,
        status: s.status || (s.enabled === false ? 'disabled' : 'active'),
        https: Boolean(s.https || s.tls),
        upstream: s.upstream || (Array.isArray(s.upstreams) ? s.upstreams[0] : null) || null,
        root: s.root || s.documentRoot || null
      };
    } else if (assetType === 'container') {
      const c = allContainers.find(x => [String(x.Names || '').replace(/^\/+/, ''), x.ID].some(v => String(v || '').trim().toLowerCase() === assetId));
      if (!c) throw bad('Container asset not found', 404);
      rawAsset = c;
      asset = {
        type: 'container',
        id: String(c.Names || c.ID).replace(/^\/+/, '').trim().toLowerCase(),
        rawId: c.ID || null,
        name: String(c.Names || c.ID).replace(/^\/+/, ''),
        image: c.Image || '',
        status: c.State || c.Status || 'unknown',
        ports: c.Ports || ''
      };
    } else if (assetType === 'repository') {
      const r = allRepos.find(x => [x.name, x.full_name].some(v => String(v || '').trim().toLowerCase() === assetId));
      if (!r) throw bad('Repository asset not found', 404);
      rawAsset = r;
      asset = {
        type: 'repository',
        id: String(r.name || r.full_name).trim().toLowerCase(),
        fullName: r.full_name || r.name,
        name: r.name,
        mirror: Boolean(r.mirror),
        private: Boolean(r.private),
        updatedAt: r.updated_at || null
      };
    } else {
      throw bad(`Unsupported asset type "${assetType}"`, 400);
    }

    const tokenSlug = asset.name.split('.')[0].toLowerCase();
    const relatedContainers = allContainers
      .filter(c => {
        const cname = String(c.Names || '').toLowerCase();
        return cname.includes(tokenSlug) || (asset.upstream && String(c.Ports || '').includes(String(asset.upstream).split(':').pop()));
      })
      .map(c => ({id: c.ID, name: String(c.Names || '').replace(/^\/+/, ''), image: c.Image, status: c.State || c.Status}));
    const relatedRepos = allRepos
      .filter(r => String(r.name || '').toLowerCase().includes(tokenSlug))
      .map(r => ({name: r.name, fullName: r.full_name, mirror: Boolean(r.mirror), private: Boolean(r.private)}));

    // Uncapped SQL aggregation for open/severity counts (independent of pagination)
    const secSummary = findingsStore.getAssetSecuritySummary(assetType, asset.id);
    const openPage = findingsStore.listFindings({assetType, assetId: asset.id, status: 'open', limit: 50});
    const recentPage = findingsStore.listFindings({assetType, assetId: asset.id, limit: 20});

    const healthy = ['active', 'running'].includes(String(asset.status || '').toLowerCase()) && secSummary.openCritical === 0;
    const exposureInfo = deriveExposure(assetType, rawAsset);
    const recoveryInfo = deriveRecoverability(assetType, asset, backup);

    send(200, {
      generatedAt: new Date().toISOString(),
      asset,
      related: {containers: relatedContainers, repositories: relatedRepos},
      security: {
        openCount: secSummary.open,
        openCritical: secSummary.openCritical,
        openHigh: secSummary.openHigh,
        openMedium: secSummary.openMedium,
        openLow: secSummary.openLow,
        totalFindings: secSummary.total,
        openFindings: openPage.items,
        recentFindings: recentPage.items
      },
      recovery: {
        ...backup,
        coverage: recoveryInfo.coverage,
        coverageReason: recoveryInfo.reason
      },
      exposure: exposureInfo,
      verdict: {
        healthy,
        exposed: exposureInfo.exposed,
        recoverable: recoveryInfo.recoverable
      }
    });
    return true;
  }

  if (req.method === 'GET' && (!ep || ep === '/')) {
    requireContributor();
    send(200, findingsStore.listFindings({
      status: url.searchParams.get('status') || '',
      severity: url.searchParams.get('severity') || '',
      assetType: url.searchParams.get('assetType') || '',
      assetId: url.searchParams.get('assetId') || '',
      owner: isAdmin ? (url.searchParams.get('owner') || '') : user.username,
      q: url.searchParams.get('q') || '',
      limit: url.searchParams.get('limit') || 100,
      offset: url.searchParams.get('offset') || 0
    }));
    return true;
  }

  if (req.method === 'POST' && (!ep || ep === '/')) {
    requireContributor();
    const b = await body(req);
    if (!b.title && !b.ruleId) throw bad('Provide title or ruleId for finding');
    const owner = isAdmin ? (b.owner || user.username) : user.username;
    const saved = findingsStore.upsertFinding({...b, owner, scopeOwner: isAdmin ? '' : user.username});
    await audit('findings.upserted');
    send(201, saved);
    return true;
  }

  if (ep.startsWith('/') && ep.length > 1) {
    const id = decodeURIComponent(ep.slice(1));
    if (req.method === 'PATCH') {
      requireContributor();
      const existing = findingsStore.getFinding(id);
      if (!existing) throw bad('Finding not found', 404);
      const b = await body(req);

      if (!isAdmin) {
        if (existing.owner !== user.username) {
          throw bad('You can only triage findings you own', 403);
        }
        if (b.owner !== undefined && b.owner !== user.username) {
          throw bad('Only administrators can reassign finding ownership', 403);
        }
        if (b.status !== undefined && !['open', 'retesting'].includes(b.status)) {
          throw bad('Only administrators can suppress or resolve findings', 403);
        }
      }

      const updated = findingsStore.updateFinding(id, isAdmin ? b : {
        status: b.status,
        retestNotes: b.retestNotes
      });
      await audit('findings.updated');
      send(200, updated);
      return true;
    }
    if (req.method === 'DELETE') {
      admin();
      const r = findingsStore.deleteFinding(id);
      if (!r.deleted) throw bad('Finding not found', 404);
      await audit('findings.deleted');
      send(200, r);
      return true;
    }
  }

  return false;
}
