import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {bad} from './management.mjs';

// Hugging Face repository mirroring for CP-Panel.
//
// This is deliberately a *repository* feature, not a built-in model: any
// public (or token-authorized gated) Hugging Face repo id (`owner/name`) can
// be mirrored to a local directory, kept in sync with the Hub revision, and
// used fully offline afterwards. Mirrored `.gguf` files can optionally be
// exposed (hardlink/copy) into the CP-LGB managed model directory so the
// existing AI Engine can activate them, but nothing is bundled with the panel.
//
// Offline contract:
// - PANEL_HF_OFFLINE=1 / HF_HUB_OFFLINE=1 forces offline mode (no network).
// - Any Hub network failure degrades reads to the local mirror/catalog
//   instead of failing, and sync reports `offline-unknown`.
// - Inference (CP-LGB/llama-server) never depends on the Hub.

const USER_AGENT = 'cp-panel-hf-repos/1.0';

function forcedOffline(env) {
  return env.PANEL_HF_OFFLINE === '1' || env.HF_HUB_OFFLINE === '1' || env.HF_HUB_OFFLINE === 'true';
}

export function validateRepoId(repoId) {
  if (typeof repoId !== 'string') throw bad('Repository id is required (owner/name)');
  const id = repoId.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(id) || id.includes('..')) {
    throw bad('Invalid Hugging Face repository id. Use owner/name, for example Qwen/Qwen2.5-1.5B-Instruct-GGUF');
  }
  return id;
}

export function validateRepoPath(relPath) {
  if (typeof relPath !== 'string' || !relPath || relPath.includes('\0') || relPath.startsWith('/') || relPath.includes('\\')) {
    throw bad('Invalid repository file path');
  }
  const parts = relPath.split('/');
  if (parts.some(p => !p || p === '.' || p === '..')) throw bad('Invalid repository file path: ' + relPath);
  return relPath;
}

function validateRevision(revision) {
  const rev = String(revision || 'main').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,127}$/.test(rev) || rev.includes('..')) {
    throw bad('Invalid revision. Use a branch, tag or commit hash, for example main');
  }
  return rev;
}

function isAllowedDownloadHost(hostname, hubBase) {
  let hubHost = '';
  try { hubHost = new URL(hubBase).hostname; } catch { return false; }
  return hostname === hubHost || hostname === 'huggingface.co' || hostname.endsWith('.huggingface.co') || hostname === 'hf.co' || hostname.endsWith('.hf.co');
}

async function pathExists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const handle = await fs.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let pos = 0;
    for (;;) {
      const {bytesRead} = await handle.read(buf, 0, buf.length, pos);
      if (!bytesRead) break;
      hash.update(buf.subarray(0, bytesRead));
      pos += bytesRead;
    }
  } finally {
    await handle.close();
  }
  return hash.digest('hex');
}

export async function resolveModelStorageDir({dataDir, env = process.env, configPath = '/etc/cp-lgb/config.toml'} = {}) {
  const fromEnv = env.PANEL_MODEL_DIR || env.CP_LGB_MODEL_DIR;
  if (fromEnv) return fromEnv;
  try {
    const toml = await fs.readFile(configPath, 'utf8');
    const m = toml.match(/^\s*model_storage_dir\s*=\s*"([^"]+)"/m);
    if (m && m[1]) return m[1];
  } catch {}
  return path.join(dataDir, 'models');
}

const PSEUDO_FSTYPES = new Set(['proc', 'sysfs', 'devpts', 'tmpfs', 'cgroup', 'cgroup2', 'devtmpfs', 'mqueue', 'pstore', 'securityfs', 'debugfs', 'tracefs', 'configfs', 'fusectl', 'binfmt_misc', 'autofs', 'overlay', 'squashfs', 'ramfs']);
const DENIED_STORAGE_MOUNTS = new Set(['/boot', '/boot/efi', '/efi', '/proc', '/sys', '/dev', '/run', '/etc']);
const DENIED_STORAGE_PREFIXES = ['/etc', '/proc', '/sys', '/dev', '/run', '/boot'];

export function createHfRepos({
  dataDir,
  mirrorDir,
  modelDir,
  cacheDir,
  hubBase = 'https://huggingface.co',
  fetchImpl = fetch,
  env = process.env,
  now = () => new Date(),
  mountsText = null
} = {}) {
  if (!dataDir) throw new Error('createHfRepos requires dataDir');
  const baseHub = String(hubBase).replace(/\/+$/, '');
  const mirrorRoot = mirrorDir || env.PANEL_HF_MIRROR_DIR || path.join(dataDir, 'hf-repos');
  const modelsDir = modelDir || path.join(dataDir, 'models');
  const hfCacheDir = cacheDir || env.HF_HUB_CACHE || (env.HF_HOME ? path.join(env.HF_HOME, 'hub') : path.join(os.homedir(), '.cache', 'huggingface', 'hub'));
  const envToken = String(env.HF_TOKEN || env.HUGGINGFACE_TOKEN || env.HF_HUB_TOKEN || '').trim();
  const tokenFilePath = path.join(dataDir, 'hf-token.txt');
  let activeToken = envToken;
  let tokenSource = envToken ? 'environment' : null;
  let tokenLoaded = false;
  const manifestPath = path.join(dataDir, 'hf-repos.json');
  const busy = new Set();
  let manifestPromise = null;
  let manifestWriteQueue = Promise.resolve();
  let probeCache = null;

  const offlineMode = () => forcedOffline(env);

  // Memoized load + serialized writes: parallel repo syncs must share one
  // manifest object and never overwrite each other's entries.
  function loadManifest() {
    if (!manifestPromise) {
      manifestPromise = (async () => {
        try {
          const parsed = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
          if (parsed && typeof parsed === 'object' && parsed.schema === 1 && parsed.repos && typeof parsed.repos === 'object') {
            return {schema: 1, repos: parsed.repos, exposed: parsed.exposed || {}, lastSyncAt: parsed.lastSyncAt || null};
          }
        } catch {}
        return {schema: 1, repos: {}, exposed: {}, lastSyncAt: null};
      })();
    }
    return manifestPromise;
  }

  async function saveManifest() {
    const task = manifestWriteQueue.then(async () => {
      const manifest = await loadManifest();
      await fs.mkdir(dataDir, {recursive: true, mode: 0o700});
      const tmp = manifestPath + '.' + crypto.randomUUID();
      try {
        await fs.writeFile(tmp, JSON.stringify(manifest, null, 2), {mode: 0o600, flag: 'wx'});
        await fs.rename(tmp, manifestPath);
      } finally {
        await fs.rm(tmp, {force: true}).catch(() => {});
      }
    });
    manifestWriteQueue = task.catch(() => {});
    return task;
  }

  function repoDirName(repoId) {
    return repoId.replace('/', '__');
  }

  function repoMirrorDir(repoId, base) {
    const rootResolved = path.resolve(base || mirrorRoot);
    const dir = path.resolve(rootResolved, repoDirName(repoId));
    if (dir !== rootResolved && !dir.startsWith(rootResolved + path.sep)) throw bad('Repository path escapes the mirror directory', 403);
    return dir;
  }

  // Detected drives/mounts the admin can choose as mirror storage. Sizes come
  // from statfs; pseudo filesystems are excluded, sensitive mounts are listed
  // but marked non-selectable.
  async function listDrives() {
    let text = mountsText;
    if (text === null) {
      try { text = await fs.readFile('/proc/mounts', 'utf8'); } catch { text = ''; }
    }
    const drives = [];
    const seen = new Set();
    for (const line of String(text).split('\n')) {
      const parts = line.split(' ');
      if (parts.length < 3) continue;
      const mountPoint = parts[1].replace(/\\040/g, ' ');
      const fstype = parts[2];
      if (!mountPoint.startsWith('/') || PSEUDO_FSTYPES.has(fstype) || seen.has(mountPoint)) continue;
      if (mountPoint.startsWith('/run/') || mountPoint.startsWith('/sys/') || mountPoint.startsWith('/dev/') || mountPoint.startsWith('/proc/')) continue;
      seen.add(mountPoint);
      let totalBytes = null, freeBytes = null, writable = false;
      try {
        const st = await fs.statfs(mountPoint);
        totalBytes = Number(st.blocks) * Number(st.bsize);
        freeBytes = Number(st.bavail) * Number(st.bsize);
      } catch {}
      try { await fs.access(mountPoint, fs.constants.W_OK); writable = true; } catch {}
      const denied = DENIED_STORAGE_MOUNTS.has(mountPoint);
      drives.push({
        mountPoint,
        fstype,
        totalBytes: Number.isFinite(totalBytes) ? totalBytes : null,
        freeBytes: Number.isFinite(freeBytes) ? freeBytes : null,
        writable,
        selectable: writable && !denied,
        reason: denied ? 'System mount — not offered for model storage' : !writable ? 'Not writable by the panel service' : null
      });
    }
    const defaultResolved = path.resolve(mirrorRoot);
    let best = null;
    for (const d of drives) {
      if (defaultResolved === d.mountPoint || defaultResolved.startsWith(d.mountPoint === '/' ? '/' : d.mountPoint + path.sep)) {
        if (!best || d.mountPoint.length > best.mountPoint.length) best = d;
      }
    }
    if (best) best.isDefault = true;
    return drives;
  }

  // A requested storage base (drive + optional subfolder, chosen in the panel)
  // must live on a detected selectable drive.
  async function resolveStorageBase(base) {
    if (!base) return null;
    const resolved = path.resolve(String(base));
    if (DENIED_STORAGE_PREFIXES.some(p => resolved === p || resolved.startsWith(p + path.sep))) {
      throw bad('Storage location is not allowed: ' + resolved, 400);
    }
    const drives = await listDrives();
    const match = drives
      .filter(d => resolved === d.mountPoint || resolved.startsWith(d.mountPoint === '/' ? '/' : d.mountPoint + path.sep))
      .sort((a, b) => b.mountPoint.length - a.mountPoint.length)[0];
    if (!match) throw bad('Storage location must be on a detected drive: ' + resolved, 400);
    if (!match.selectable) throw bad('Drive ' + match.mountPoint + ' cannot be used for repository storage (' + (match.reason || 'not selectable') + ')', 400);
    return resolved;
  }

  function containedPath(baseDir, relPath) {
    const target = path.resolve(baseDir, relPath);
    if (target !== baseDir && !target.startsWith(baseDir + path.sep)) throw bad('File path escapes the repository mirror', 403);
    return target;
  }

  async function ensureToken() {
    if (tokenLoaded) return;
    tokenLoaded = true;
    try {
      const fileToken = (await fs.readFile(tokenFilePath, 'utf8')).trim();
      if (fileToken) { activeToken = fileToken; tokenSource = 'panel'; }
    } catch {}
  }

  async function setToken(value) {
    const v = String(value || '').trim();
    if (!/^[^\s]{8,512}$/.test(v)) throw bad('Invalid token. Paste a Hugging Face access token (hf_…) with no spaces');
    await fs.mkdir(dataDir, {recursive: true, mode: 0o700});
    const tmp = tokenFilePath + '.' + crypto.randomUUID();
    try {
      await fs.writeFile(tmp, v + '\n', {mode: 0o600, flag: 'wx'});
      await fs.rename(tmp, tokenFilePath);
    } finally {
      await fs.rm(tmp, {force: true}).catch(() => {});
    }
    activeToken = v;
    tokenSource = 'panel';
    tokenLoaded = true;
    probeCache = null;
    return {hasToken: true, tokenSource};
  }

  async function clearToken() {
    await fs.rm(tokenFilePath, {force: true});
    activeToken = envToken;
    tokenSource = envToken ? 'environment' : null;
    tokenLoaded = true;
    probeCache = null;
    return {hasToken: Boolean(activeToken), tokenSource};
  }

  async function probeOnline() {
    if (offlineMode()) return {online: false, reason: 'offline-mode'};
    if (probeCache && Date.now() - probeCache.at < 60000) return probeCache.value;
    await ensureToken();
    let value;
    try {
      const res = await fetchImpl(baseHub + '/api/models?limit=1', {
        headers: {'User-Agent': USER_AGENT, ...(activeToken ? {Authorization: 'Bearer ' + activeToken} : {})},
        signal: AbortSignal.timeout(4000)
      });
      value = res.ok ? {online: true, reason: null} : {online: false, reason: 'Hub returned HTTP ' + res.status};
    } catch (e) {
      value = {online: false, reason: e.name === 'TimeoutError' || e.name === 'AbortError' ? 'Hub request timed out' : 'Hub unreachable (' + e.message + ')'};
    }
    probeCache = {at: Date.now(), value};
    return value;
  }

  async function hubFetch(urlPath, {timeoutMs = 30000} = {}) {
    await ensureToken();
    const headers = {'User-Agent': USER_AGENT, Accept: 'application/json'};
    if (activeToken) headers.Authorization = 'Bearer ' + activeToken;
    let res;
    try {
      res = await fetchImpl(baseHub + urlPath, {headers, signal: AbortSignal.timeout(timeoutMs)});
    } catch (e) {
      const err = new Error('Hugging Face Hub is unreachable: ' + e.message);
      err.status = 503;
      err.offline = true;
      throw err;
    }
    return res;
  }

  async function hubJson(urlPath, opts) {
    const res = await hubFetch(urlPath, opts);
    const text = await res.text().catch(() => '');
    let data = null;
    try { data = JSON.parse(text); } catch {}
    if (!res.ok) {
      const detail = data?.error || text.slice(0, 200);
      const err = new Error('Hugging Face Hub returned HTTP ' + res.status + (detail ? ': ' + detail : ''));
      err.status = res.status === 401 || res.status === 403 ? res.status : 502;
      if (res.status >= 500) err.offline = true;
      throw err;
    }
    return data;
  }

  function mapRemoteFiles(info) {
    return (info.siblings || []).map(s => ({
      path: s.rfilename,
      size: Number(s.size ?? s.lfs?.size ?? 0) || 0,
      sha256: s.lfs?.sha256 || null,
      blobId: s.blobId || null
    })).filter(f => typeof f.path === 'string' && f.path);
  }

  async function fetchRepoInfo(repoId, revision) {
    const id = validateRepoId(repoId);
    const rev = validateRevision(revision);
    const info = await hubJson('/api/models/' + id.split('/').map(encodeURIComponent).join('/') + '?blobs=true&revision=' + encodeURIComponent(rev));
    return {
      repoId: id,
      revision: rev,
      sha: info.sha || null,
      gated: info.gated || false,
      pipelineTag: info.pipeline_tag || null,
      downloads: info.downloads ?? null,
      likes: info.likes ?? null,
      lastModified: info.lastModified || null,
      files: mapRemoteFiles(info)
    };
  }

  async function localRepoFiles(repoId) {
    const manifest = await loadManifest();
    const entry = manifest.repos[repoId];
    const dir = repoMirrorDir(repoId, entry?.mirrorBase);
    const files = [];
    if (entry) {
      for (const [rel, meta] of Object.entries(entry.files || {})) {
        const abs = containedPath(dir, rel);
        let size = meta.size ?? null;
        try { size = (await fs.stat(abs)).size; } catch {}
        files.push({path: rel, size, sha256: meta.sha256 || null, blobId: meta.blobId || null});
      }
    }
    return {entry: entry || null, dir, files};
  }

  async function scanModelDir() {
    let names = [];
    try { names = await fs.readdir(modelsDir); } catch { return []; }
    const out = [];
    for (const name of names.filter(n => n.toLowerCase().endsWith('.gguf')).sort()) {
      const abs = path.join(modelsDir, name);
      try {
        const st = await fs.stat(abs);
        if (st.isFile()) out.push({filename: name, size: st.size, path: abs});
      } catch {}
    }
    return out;
  }

  async function scanCache() {
    const repos = [];
    let dirs = [];
    try { dirs = await fs.readdir(hfCacheDir, {withFileTypes: true}); } catch { return repos; }
    for (const d of dirs.filter(x => x.isDirectory() && x.name.startsWith('models--')).sort((a, b) => a.name.localeCompare(b.name))) {
      const rest = d.name.slice('models--'.length);
      const sep = rest.indexOf('--');
      if (sep <= 0) continue;
      const repoId = rest.slice(0, sep) + '/' + rest.slice(sep + 2);
      const snapshotsDir = path.join(hfCacheDir, d.name, 'snapshots');
      let revs = [];
      try { revs = await fs.readdir(snapshotsDir, {withFileTypes: true}); } catch { continue; }
      for (const rev of revs.filter(x => x.isDirectory())) {
        const revDir = path.join(snapshotsDir, rev.name);
        const files = [];
        const walk = async (dir, prefix, depth) => {
          if (depth > 4) return;
          let entries = [];
          try { entries = await fs.readdir(dir, {withFileTypes: true}); } catch { return; }
          for (const e of entries) {
            const rel = prefix ? prefix + '/' + e.name : e.name;
            const abs = path.join(dir, e.name);
            if (e.isDirectory()) await walk(abs, rel, depth + 1);
            else {
              try {
                const st = await fs.stat(abs);
                if (st.isFile()) files.push({path: rel, size: st.size, sourcePath: abs});
              } catch {}
            }
          }
        };
        await walk(revDir, '', 0);
        if (files.length) repos.push({repoId, revision: rev.name, files});
      }
    }
    return repos;
  }

  async function status() {
    const manifest = await loadManifest();
    await ensureToken();
    const probe = await probeOnline();
    return {
      hubBase: baseHub,
      online: probe.online,
      offlineMode: offlineMode(),
      reason: probe.reason,
      hasToken: Boolean(activeToken),
      tokenSource,
      mirrorDir: mirrorRoot,
      modelDir: modelsDir,
      cacheDir: hfCacheDir,
      trackedRepos: Object.keys(manifest.repos).length,
      lastSyncAt: manifest.lastSyncAt,
      drives: await listDrives()
    };
  }

  async function catalog() {
    const manifest = await loadManifest();
    const repos = [];
    for (const repoId of Object.keys(manifest.repos).sort()) {
      const entry = manifest.repos[repoId];
      const {files, dir} = await localRepoFiles(repoId);
      repos.push({
        repoId,
        mirrorBase: entry.mirrorBase || mirrorRoot,
        mirrorDir: dir,
        revision: entry.revision || 'main',
        commitSha: entry.commitSha || null,
        source: entry.source || 'huggingface',
        mirroredAt: entry.mirroredAt || null,
        lastSyncAt: entry.lastSyncAt || null,
        lastSyncStatus: entry.lastSyncStatus || null,
        syncStatus: entry.syncStatus || null,
        expectedFiles: entry.expectedFiles || null,
        expectedBytes: entry.expectedBytes || null,
        lastError: entry.lastError || null,
        totalBytes: files.reduce((sum, f) => sum + (f.size || 0), 0),
        files
      });
    }
    const cached = await scanCache();
    const mirroredIds = new Set(Object.keys(manifest.repos));
    return {
      mirrorDir: mirrorRoot,
      modelDir: modelsDir,
      cacheDir: hfCacheDir,
      repos,
      cachedRepos: cached.map(c => ({
        repoId: c.repoId,
        revision: c.revision,
        fileCount: c.files.length,
        totalBytes: c.files.reduce((s, f) => s + f.size, 0),
        alreadyMirrored: mirroredIds.has(c.repoId)
      })),
      localModelFiles: await scanModelDir(),
      exposed: manifest.exposed
    };
  }

  async function search(query, {limit = 20} = {}) {
    const q = String(query || '').trim().slice(0, 200);
    const lim = Math.max(1, Math.min(100, Number(limit) || 20));
    if (offlineMode()) {
      const {repos, cachedRepos} = await catalog();
      const local = [...repos.map(r => ({id: r.repoId, source: 'mirror'})), ...cachedRepos.filter(c => !c.alreadyMirrored).map(c => ({id: c.repoId, source: 'cache'}))]
        .filter(r => !q || r.id.toLowerCase().includes(q.toLowerCase()));
      return {query: q, offline: true, source: 'local', results: local.slice(0, lim)};
    }
    try {
      const params = new URLSearchParams({limit: String(lim), sort: 'downloads', direction: '-1'});
      if (q) params.set('search', q);
      params.set('filter', 'gguf');
      const data = await hubJson('/api/models?' + params.toString(), {timeoutMs: 20000});
      return {
        query: q,
        offline: false,
        source: 'huggingface',
        results: data.map(m => ({
          id: m.id,
          downloads: m.downloads ?? null,
          likes: m.likes ?? null,
          pipelineTag: m.pipeline_tag || null,
          gated: Boolean(m.gated),
          tags: (m.tags || []).filter(t => typeof t === 'string').slice(0, 8)
        }))
      };
    } catch (e) {
      const {repos, cachedRepos} = await catalog();
      const local = [...repos.map(r => ({id: r.repoId, source: 'mirror'})), ...cachedRepos.filter(c => !c.alreadyMirrored).map(c => ({id: c.repoId, source: 'cache'}))]
        .filter(r => !q || r.id.toLowerCase().includes(q.toLowerCase()));
      return {query: q, offline: true, source: 'local', reason: e.message, results: local.slice(0, lim)};
    }
  }

  async function repoInfo(repoId, {revision} = {}) {
    const id = validateRepoId(repoId);
    if (!offlineMode()) {
      try {
        return {...await fetchRepoInfo(id, revision), source: 'huggingface', offline: false};
      } catch (e) {
        if (!e.offline && e.status < 500) throw e;
        const local = await localRepoFiles(id);
        if (local.entry) {
          return {
            repoId: id, revision: local.entry.revision || revision || 'main', sha: local.entry.commitSha || null,
            gated: false, pipelineTag: null, downloads: null, likes: null, lastModified: null,
            files: local.files, source: 'local', offline: true, reason: e.message
          };
        }
        throw e;
      }
    }
    const local = await localRepoFiles(id);
    if (local.entry) {
      return {
        repoId: id, revision: local.entry.revision || revision || 'main', sha: local.entry.commitSha || null,
        gated: false, pipelineTag: null, downloads: null, likes: null, lastModified: null,
        files: local.files, source: 'local', offline: true, reason: 'offline-mode'
      };
    }
    throw bad('Hugging Face is in offline mode and repository ' + id + ' is not mirrored locally yet', 503);
  }

  async function downloadFile(repoId, revision, file, destDir, log) {
    const rel = validateRepoPath(file.path);
    const dest = containedPath(destDir, rel);
    await fs.mkdir(path.dirname(dest), {recursive: true});
    const part = dest + '.part';
    const url = baseHub + '/' + repoId + '/resolve/' + encodeURIComponent(revision) + '/' + rel.split('/').map(encodeURIComponent).join('/');
    await ensureToken();
    const headers = {'User-Agent': USER_AGENT};
    if (activeToken) headers.Authorization = 'Bearer ' + activeToken;

    let resumeBytes = 0;
    try { resumeBytes = (await fs.stat(part)).size; } catch {}
    if (file.size && resumeBytes >= file.size) resumeBytes = 0;
    if (resumeBytes > 0) headers.Range = 'bytes=' + resumeBytes + '-';

    let res;
    try {
      res = await fetchImpl(url, {headers, signal: AbortSignal.timeout(60 * 60 * 1000)});
    } catch (e) {
      const err = new Error('Hugging Face Hub is unreachable while downloading ' + rel + ': ' + e.message);
      err.status = 503;
      err.offline = true;
      throw err;
    }
    if (res.url) {
      let host = '';
      try { host = new URL(res.url).hostname; } catch {}
      if (host && !isAllowedDownloadHost(host, baseHub)) throw bad('Refusing download redirect to untrusted host ' + host, 502);
    }
    if (resumeBytes > 0 && res.status !== 206) resumeBytes = 0;
    if (!res.ok) throw bad('Download failed for ' + rel + ' (HTTP ' + res.status + ')', res.status >= 500 ? 502 : res.status);

    const hash = crypto.createHash('sha256');
    if (resumeBytes > 0) hash.update(await fs.readFile(part));
    const handle = await fs.open(part, resumeBytes > 0 ? 'a' : 'w');
    let written = resumeBytes;
    let lastPct = -1;
    try {
      const reader = res.body.getReader();
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        if (!value?.length) continue;
        hash.update(value);
        await handle.write(value);
        written += value.length;
        if (file.size && log) {
          const pct = Math.floor((written / file.size) * 100);
          if (pct !== lastPct && pct % 5 === 0) { lastPct = pct; log('Downloading ' + rel + ': ' + pct + '% (' + written + '/' + file.size + ' bytes)'); }
        }
      }
    } finally {
      await handle.close().catch(() => {});
    }
    const actualSha = hash.digest('hex');
    if (file.size && written !== file.size) {
      throw bad('Incomplete download for ' + rel + ': got ' + written + ' of ' + file.size + ' bytes. Retry to resume.', 502);
    }
    if (file.sha256 && actualSha !== file.sha256) {
      await fs.rm(part, {force: true}).catch(() => {});
      throw bad('Checksum mismatch for ' + rel + ' (expected ' + file.sha256.slice(0, 12) + '…, got ' + actualSha.slice(0, 12) + '…). Partial file discarded.', 502);
    }
    await fs.rename(part, dest);
    return {path: rel, size: written, sha256: actualSha, blobId: file.blobId || null};
  }

  async function assertDiskSpace(neededBytes, baseDir) {
    if (!neededBytes) return;
    const targetDir = baseDir || mirrorRoot;
    try {
      await fs.mkdir(targetDir, {recursive: true});
      const st = await fs.statfs(targetDir);
      const free = Number(st.bavail) * Number(st.bsize);
      if (Number.isFinite(free) && free < neededBytes * 1.05) {
        throw bad('Insufficient disk space in mirror directory: need about ' + neededBytes + ' bytes, only ' + free + ' free', 507);
      }
    } catch (e) {
      if (e.status === 507) throw e;
    }
  }

  async function syncRepo(repoId, {revision, filenames = null, storageBase = null, log = () => {}} = {}) {
    const id = validateRepoId(repoId);
    const rev = validateRevision(revision);
    if (busy.has(id)) throw bad('A sync/download for ' + id + ' is already running', 409);
    busy.add(id);
    try {
      const manifest = await loadManifest();
      const existing = manifest.repos[id] || null;
      const requestedBase = await resolveStorageBase(storageBase);
      if (existing && requestedBase && existing.mirrorBase && path.resolve(existing.mirrorBase) !== requestedBase) {
        throw bad('Repository ' + id + ' is already mirrored on ' + existing.mirrorBase + '. Delete the local mirror first to move it to another drive.', 400);
      }
      const base = existing?.mirrorBase || requestedBase || mirrorRoot;
      const dir = repoMirrorDir(id, base);

      if (offlineMode()) {
        if (existing) {
          existing.lastSyncAt = now().toISOString();
          existing.lastSyncStatus = 'offline-local';
          existing.syncStatus = 'idle';
          manifest.lastSyncAt = existing.lastSyncAt;
          await saveManifest();
          log('Offline mode: repository ' + id + ' is already mirrored locally at ' + dir + '; skipping Hub sync.');
          return {repoId: id, offline: true, status: 'local-only', commitSha: existing.commitSha || null, downloaded: [], dir};
        }
        throw bad('Hugging Face is in offline mode and repository ' + id + ' is not mirrored locally yet. Mirror it while online or import it from the local HF cache.', 503);
      }

      let info;
      try {
        info = await fetchRepoInfo(id, rev);
      } catch (e) {
        if (existing && e.offline) {
          existing.lastSyncAt = now().toISOString();
          existing.lastSyncStatus = 'offline-local';
          existing.syncStatus = 'idle';
          manifest.lastSyncAt = existing.lastSyncAt;
          await saveManifest();
          log('Hub unreachable (' + e.message + '); keeping existing local mirror for ' + id + '.');
          return {repoId: id, offline: true, status: 'local-only', commitSha: existing.commitSha || null, downloaded: [], dir};
        }
        throw e;
      }

      let wanted = info.files;
      if (filenames !== null) {
        if (!Array.isArray(filenames) || !filenames.length) throw bad('Select at least one repository file to mirror');
        const requested = filenames.map(f => validateRepoPath(f));
        const known = new Set(info.files.map(f => f.path));
        const unknown = requested.filter(f => !known.has(f));
        if (unknown.length) throw bad('Files not found in repository ' + id + ': ' + unknown.join(', '), 404);
        wanted = info.files.filter(f => requested.includes(f.path));
      }

      const previous = existing?.files || {};
      const toFetch = [];
      for (const f of wanted) {
        const prev = previous[f.path];
        const dest = containedPath(dir, f.path);
        const unchanged = prev && prev.sha256 && f.sha256 && prev.sha256 === f.sha256 && await pathExists(dest);
        if (!unchanged) toFetch.push(f);
      }
      const needed = toFetch.reduce((s, f) => s + (f.size || 0), 0);
      await assertDiskSpace(needed, base);

      const files = {...previous};
      const stamp0 = now().toISOString();
      manifest.repos[id] = {
        repoId: id,
        mirrorBase: base,
        revision: rev,
        commitSha: info.sha || existing?.commitSha || null,
        source: 'huggingface',
        mirroredAt: existing?.mirroredAt || stamp0,
        lastSyncAt: stamp0,
        lastSyncStatus: 'mirroring',
        syncStatus: 'mirroring',
        expectedFiles: wanted.length,
        expectedBytes: wanted.reduce((s, f) => s + (f.size || 0), 0),
        files
      };
      manifest.lastSyncAt = stamp0;
      await saveManifest();
      log('Mirroring ' + id + ' @ ' + rev + ' (' + (info.sha ? info.sha.slice(0, 12) : 'unknown revision') + '): ' + wanted.length + ' file(s), ' + toFetch.length + ' to download. Progress is visible under AI Engine → Models and in Tasks.');
      const downloaded = [];
      try {
        for (const f of toFetch) {
          const done = await downloadFile(id, rev, f, dir, log);
          downloaded.push(done);
          files[done.path] = {size: done.size, sha256: done.sha256, blobId: done.blobId, downloadedAt: now().toISOString()};
          manifest.repos[id].lastSyncAt = now().toISOString();
          await saveManifest();
          log('Stored ' + f.path + ' (' + done.size + ' bytes, sha256 verified where available).');
        }
      } catch (e) {
        manifest.repos[id].lastSyncStatus = 'failed';
        manifest.repos[id].syncStatus = 'failed';
        manifest.repos[id].lastError = e.message;
        manifest.repos[id].lastSyncAt = now().toISOString();
        await saveManifest().catch(() => {});
        throw e;
      }
      for (const f of wanted) if (!files[f.path]) files[f.path] = {size: f.size, sha256: f.sha256, blobId: f.blobId, downloadedAt: now().toISOString()};
      const stamp = now().toISOString();
      manifest.repos[id].lastSyncAt = stamp;
      manifest.repos[id].lastSyncStatus = downloaded.length ? 'updated' : 'up-to-date';
      manifest.repos[id].syncStatus = 'complete';
      delete manifest.repos[id].lastError;
      manifest.lastSyncAt = stamp;
      await saveManifest();
      log('Repository ' + id + ' mirrored locally at ' + dir + ' (' + Object.keys(files).length + ' tracked file(s)).');
      return {repoId: id, offline: false, status: downloaded.length ? 'updated' : 'up-to-date', commitSha: manifest.repos[id].commitSha, downloaded: downloaded.map(d => d.path), dir};
    } finally {
      busy.delete(id);
    }
  }

  // Mirror several repositories in one background job, up to `concurrency`
  // at a time. Per-repo failures are recorded and do not stop the batch.
  async function syncMany(repoIds, {storageBase = null, concurrency = 2, log = () => {}} = {}) {
    if (!Array.isArray(repoIds) || !repoIds.length) throw bad('Select at least one repository');
    const ids = [...new Set(repoIds.map(id => String(id).trim()).filter(Boolean))].slice(0, 20);
    if (!ids.length) throw bad('Select at least one repository');
    const limit = Math.max(1, Math.min(4, Number(concurrency) || 2));
    const results = new Array(ids.length);
    let next = 0;
    const worker = async () => {
      while (next < ids.length) {
        const i = next++;
        const repoId = ids[i];
        try {
          const r = await syncRepo(repoId, {storageBase, log: s => log('[' + repoId + '] ' + s)});
          results[i] = {repoId, status: r.status, downloaded: r.downloaded || []};
        } catch (e) {
          results[i] = {repoId, status: 'failed', error: e.message};
          log('[' + repoId + '] FAILED: ' + e.message);
        }
      }
    };
    log('Mirroring ' + ids.length + ' repositories with up to ' + limit + ' in parallel…');
    await Promise.all(Array.from({length: Math.min(limit, ids.length)}, worker));
    const failed = results.filter(r => r.status === 'failed');
    log('Batch mirror finished: ' + (results.length - failed.length) + ' ok, ' + failed.length + ' failed.');
    return {results, failed: failed.map(r => r.repoId)};
  }

  async function checkSync(repoId = null) {
    const manifest = await loadManifest();
    const ids = repoId ? [validateRepoId(repoId)] : Object.keys(manifest.repos).sort();
    const results = [];
    for (const id of ids) {
      const entry = manifest.repos[id];
      if (!entry) { results.push({repoId: id, status: 'not-mirrored'}); continue; }
      if (offlineMode()) { results.push({repoId: id, status: 'offline-unknown', localSha: entry.commitSha || null, remoteSha: null}); continue; }
      try {
        const info = await fetchRepoInfo(id, entry.revision || 'main');
        const dir = repoMirrorDir(id, entry.mirrorBase);
        const changed = [];
        for (const f of info.files) {
          const prev = entry.files?.[f.path];
          if (!prev || (f.sha256 && prev.sha256 !== f.sha256) || !await pathExists(containedPath(dir, f.path))) changed.push(f.path);
        }
        results.push({
          repoId: id,
          status: changed.length || info.sha !== entry.commitSha ? 'update-available' : 'up-to-date',
          localSha: entry.commitSha || null,
          remoteSha: info.sha || null,
          changedFiles: changed
        });
      } catch (e) {
        results.push({repoId: id, status: e.offline ? 'offline-unknown' : 'error', localSha: entry.commitSha || null, remoteSha: null, error: e.message});
      }
    }
    return {offline: offlineMode(), checkedAt: now().toISOString(), results};
  }

  async function importFromCache({repoId = null, storageBase = null, log = () => {}} = {}) {
    const wantedId = repoId ? validateRepoId(repoId) : null;
    const requestedBase = await resolveStorageBase(storageBase);
    const cached = (await scanCache()).filter(c => !wantedId || c.repoId === wantedId);
    const imported = [];
    const manifest = await loadManifest();
    for (const entry of cached) {
      if (busy.has(entry.repoId)) throw bad('A sync/download for ' + entry.repoId + ' is already running', 409);
      busy.add(entry.repoId);
      try {
        const base = manifest.repos[entry.repoId]?.mirrorBase || requestedBase || mirrorRoot;
        const dir = repoMirrorDir(entry.repoId, base);
        const files = {...(manifest.repos[entry.repoId]?.files || {})};
        for (const f of entry.files) {
          const rel = validateRepoPath(f.path);
          const dest = containedPath(dir, rel);
          await fs.mkdir(path.dirname(dest), {recursive: true});
          if (!await pathExists(dest)) {
            try { await fs.link(f.sourcePath, dest); }
            catch { await fs.copyFile(f.sourcePath, dest); }
          }
          let sha = null;
          try {
            const real = await fs.realpath(f.sourcePath);
            const base = path.basename(real);
            sha = /^[a-f0-9]{64}$/.test(base) ? base : await sha256File(dest);
          } catch { sha = await sha256File(dest).catch(() => null); }
          files[rel] = {size: f.size, sha256: sha, blobId: null, downloadedAt: now().toISOString()};
        }
        const stamp = now().toISOString();
        manifest.repos[entry.repoId] = {
          repoId: entry.repoId,
          mirrorBase: base,
          revision: entry.revision,
          commitSha: entry.revision && entry.revision.length >= 40 ? entry.revision : manifest.repos[entry.repoId]?.commitSha || null,
          source: 'cache',
          mirroredAt: manifest.repos[entry.repoId]?.mirroredAt || stamp,
          lastSyncAt: stamp,
          lastSyncStatus: 'imported-from-cache',
          syncStatus: 'complete',
          expectedFiles: Object.keys(files).length,
          expectedBytes: Object.values(files).reduce((s, f) => s + (f.size || 0), 0),
          files
        };
        manifest.lastSyncAt = stamp;
        imported.push({repoId: entry.repoId, files: entry.files.map(f => f.path), dir});
        log('Imported ' + entry.repoId + ' from local HF cache (' + entry.files.length + ' file(s)) to ' + dir + '.');
      } finally {
        busy.delete(entry.repoId);
      }
    }
    if (imported.length) await saveManifest();
    return {imported, cacheDir: hfCacheDir};
  }

  async function deleteRepo(repoId) {
    const id = validateRepoId(repoId);
    const manifest = await loadManifest();
    if (!manifest.repos[id]) throw bad('Repository ' + id + ' is not mirrored locally', 404);
    const dir = repoMirrorDir(id, manifest.repos[id].mirrorBase);
    await fs.rm(dir, {recursive: true, force: true});
    for (const [name, exp] of Object.entries(manifest.exposed || {})) {
      if (exp.repoId === id && exp.target && path.dirname(path.resolve(exp.target)) === path.resolve(modelsDir)) {
        await fs.rm(exp.target, {force: true}).catch(() => {});
        delete manifest.exposed[name];
      }
    }
    delete manifest.repos[id];
    await saveManifest();
    return {deleted: id, dir};
  }

  async function exposeModel(repoId, filename, {log = () => {}} = {}) {
    const id = validateRepoId(repoId);
    const rel = validateRepoPath(filename);
    if (!rel.toLowerCase().endsWith('.gguf')) throw bad('Only .gguf files can be exposed to the AI Engine model directory');
    const base = path.basename(rel);
    const manifest = await loadManifest();
    const entry = manifest.repos[id];
    if (!entry?.files?.[rel]) throw bad('File ' + rel + ' is not part of the local mirror for ' + id + '. Mirror the repository first.', 404);
    const source = containedPath(repoMirrorDir(id, entry.mirrorBase), rel);
    if (!await pathExists(source)) throw bad('Mirrored file is missing locally: ' + source, 404);
    await fs.mkdir(modelsDir, {recursive: true});
    const target = path.resolve(modelsDir, base);
    if (!target.startsWith(path.resolve(modelsDir) + path.sep)) throw bad('Target escapes the model directory', 403);
    const manifest2 = await loadManifest();
    const previous = manifest2.exposed[base];
    let method = 'already-present';
    if (!await pathExists(target)) {
      try { await fs.link(source, target); method = 'hardlink'; }
      catch { await fs.copyFile(source, target); method = 'copy'; }
    }
    manifest2.exposed[base] = {
      repoId: id, filename: rel, target, method: previous?.method === 'hardlink' || previous?.method === 'copy' ? previous.method : method,
      exposedAt: previous?.exposedAt || now().toISOString()
    };
    await saveManifest();
    log('Exposed ' + rel + ' from ' + id + ' to AI Engine model directory as ' + base + ' (' + manifest2.exposed[base].method + ').');
    return {repoId: id, filename: rel, exposedAs: base, target, method: manifest2.exposed[base].method};
  }

  return {
    status,
    drives: listDrives,
    catalog,
    search,
    repoInfo,
    syncRepo,
    syncMany,
    checkSync,
    importFromCache,
    deleteRepo,
    exposeModel,
    setToken,
    clearToken,
    mirrorDir: mirrorRoot,
    modelDir: modelsDir,
    cacheDir: hfCacheDir
  };
}
