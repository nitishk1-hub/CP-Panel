let aiEngineTab = 'overview';
let aiModelsTab = 'local';
let hfSearchCache = {q: '', results: null, offline: false, reason: null, mirrored: {}, selected: []};

function aiFmtBytes(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'N/A';
  const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const i = v > 0 ? Math.min(4, Math.floor(Math.log(v) / Math.log(1024))) : 0;
  return (v / 1024 ** i).toFixed(i ? 1 : 0) + ' ' + u[i];
}
function aiFmtNum(v, suffix = '', digits = 1) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return 'N/A';
  return Number(v).toFixed(digits) + suffix;
}
function aiFmtUptime(secs) {
  if (secs === null || secs === undefined) return 'N/A';
  const d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60);
  return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m` : `${m}m ${secs % 60}s`;
}
function aiFmtAgo(iso) {
  if (!iso) return 'never';
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(s) || s < 0) return 'unknown';
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}
function aiOfflineBanner(svc, detail = '') {
  const notInstalled = svc && !svc.installed;
  return `<div class="access-notice">
    <span class="access-notice-icon">${icon('cpu')}</span>
    <div>
      <strong>${notInstalled ? 'CP-LGB Rust service is not installed yet' : 'CP-LGB AI Engine service is stopped'}</strong>
      <p>${esc(detail || (notInstalled ? 'Install cp-lgb.service to run the modular Rust gateway and isolated CPU/GPU Vulkan workers automatically at boot.' : 'Start cp-lgb.service to enable live inference, workers, model switching, and telemetry.'))}</p>
    </div>
    <div class="row-actions">
      ${notInstalled ? button('ai-banner-install', 'Install CP-LGB Service', 'plus', 'primary') : button('ai-banner-start', 'Start Service', 'play', 'primary')}
      ${button('ai-banner-services', 'Open Services', 'server', 'secondary')}
    </div>
  </div>`;
}
function bindAiOfflineBanner() {
  bind('ai-banner-install', async () => {
    if (!await confirmOperation('Install CP-LGB Service?', 'Installs /opt/cp-lgb/bin/cp-lgb, /etc/cp-lgb/config.toml, and enables cp-lgb.service at boot. NVIDIA drivers and existing panel services are untouched.', 'Install')) return;
    watch(await post('/api/ai-engine/install', {confirm: true}), null, () => render());
  });
  bind('ai-banner-start', async () => {
    await post('/api/ai-engine/service', {action: 'start', confirm: true});
    notify('CP-LGB service started. Workers are initializing…');
    await render();
  });
  bind('ai-banner-services', () => { aiEngineTab = 'services'; render(); });
}

function aiHistoryChart(points = []) {
  const el = document.getElementById('ai-mon-chart');
  const w = Math.max(360, Math.floor((el?.clientWidth || 720) - 24)), h = 210, l = 42, r = w - 16, t = 18, b = 176;
  const line = fn => {
    let d = '', pen = false;
    points.forEach((p, i) => {
      const v = fn(p);
      if (v === null || v === undefined || !Number.isFinite(v)) { pen = false; return; }
      const x = l + (r - l) * i / Math.max(1, points.length - 1);
      const y = b - (b - t) * Math.max(0, Math.min(100, v)) / 100;
      d += `${pen ? 'L' : 'M'}${x},${y} `;
      pen = true;
    });
    return d;
  };
  const cpuD = line(p => p.cpu_percent);
  const ramD = line(p => p.ram_total_bytes ? (p.ram_used_bytes / p.ram_total_bytes) * 100 : null);
  const tempD = line(p => p.gpu_temp_c);
  const vramD = line(p => p.gpu_vram_total_mib ? (p.gpu_vram_used_mib / p.gpu_vram_total_mib) * 100 : null);
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="AI Engine CPU, RAM, GPU Temperature and VRAM history">
    ${[0, 25, 50, 75, 100].map(p => `<path class="chart-grid" d="M${l} ${b - (b - t) * p / 100}H${r}"/><text class="chart-label" x="4" y="${b - (b - t) * p / 100 + 3}">${p}</text>`).join('')}
    ${points.length > 1 ? `${cpuD ? `<path class="chart-cpu" d="${cpuD}"/>` : ''}${ramD ? `<path class="chart-ram" d="${ramD}"/>` : ''}${tempD ? `<path class="chart-gpu-temp" d="${tempD}"/>` : ''}${vramD ? `<path class="chart-gpu-mem" d="${vramD}"/>` : ''}` : ''}
    <text class="chart-label" x="${l}" y="202">${points.length ? new Date(points[0].timestamp).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'}) : 'Waiting for samples'}</text>
    <text class="chart-label" text-anchor="end" x="${r}" y="202">${points.length > 1 ? new Date(points.at(-1).timestamp).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'}) : '5s sampling interval'}</text>
  </svg>`;
}

async function aiEnginePage(id) {
  if (me.role !== 'admin') {
    content.innerHTML = empty('Administrator access required', 'CP-LGB AI Engine management requires an administrator account.', 'lock');
    return;
  }
  const tab = aiEngineTab || 'overview';
  if (tab === 'overview') return aiEngineOverview(id);
  if (tab === 'models') return aiEngineModels(id);
  if (tab === 'knowledge') return aiEngineKnowledge(id);
  if (tab === 'sandbox') return aiEngineSandbox(id);
  if (tab === 'hardware') return aiEngineHardware(id);
  if (tab === 'workers') return aiEngineWorkers(id);
  if (tab === 'api') return aiEngineApiManagement(id);
  if (tab === 'mapping') return aiEngineApiMapping(id);
  if (tab === 'performance') return aiEnginePerformance(id);
  if (tab === 'monitoring') return aiEngineMonitoring(id);
  if (tab === 'services') return aiEngineServices(id);
  if (tab === 'logs') return aiEngineLogs(id);
  if (tab === 'settings') return aiEngineSettings(id);
  if (tab === 'updates') return aiEngineUpdates(id);
  return aiEngineOverview(id);
}

// 1. OVERVIEW
async function aiEngineOverview(id) {
  const draw = async () => {
    const d = await api('/api/ai-engine/overview');
    if (id !== generation || view !== 'ai-engine' || aiEngineTab !== 'overview') return;
    const svc = d.service || {};
    const hw = d.hardware;
    const gpu0 = hw?.gpus?.[0] || d.hostGpu?.gpus?.[0] || null;
    const m = d.metrics;
    const workers = d.workers || [];
    const models = d.models || [];
    const loadedModels = models.filter(x => x.active);

    const gpuTemp = gpu0?.temperature_c ?? gpu0?.temperatureC ?? null;
    const vramUsed = gpu0?.vram_used_mib ?? gpu0?.memoryUsedMiB ?? null;
    const vramTotal = gpu0?.vram_total_mib ?? gpu0?.memoryTotalMiB ?? null;
    const gpuUtil = gpu0?.utilization_percent ?? gpu0?.utilizationPercent ?? null;
    const ramPct = hw?.memory?.total_bytes ? ((hw.memory.used_bytes / hw.memory.total_bytes) * 100) : null;

    content.innerHTML = `
      ${d.offline ? aiOfflineBanner(svc, d.error) : ''}
      <div class="system-status-strip">
        <div><span>Engine Health</span><strong>${pill(d.offline ? (svc.installed ? 'Stopped' : 'Not Installed') : (d.status === 'online' ? 'Online · Rust v' + (d.version || 'unknown') : 'Degraded'), d.offline ? 'amber' : (d.status === 'online' ? 'green' : 'amber'))}</strong></div>
        <div><span>Workers Ready</span><strong>${workers.filter(w => w.healthy || w.state === 'standby').length} / ${workers.length}</strong></div>
        <div><span>Loaded Model</span><strong><code>${esc(d.active_model || 'None')}</code></strong></div>
        <div><span>Inference Throughput</span><strong>${aiFmtNum(m?.avg_gen_tps, ' tok/s')}</strong></div>
      </div>

      <div class="metric-grid">
        <div class="card metric">
          <div class="metric-top"><span>Host CPU Usage</span><span class="metric-icon">${icon('cpu')}</span></div>
          <div class="metric-value">${hw?.cpu?.usage_percent !== null && hw?.cpu?.usage_percent !== undefined ? aiFmtNum(hw.cpu.usage_percent, '<span>%</span>') : 'N/A'}</div>
          <div class="meter"><div class="meter-fill" data-meter-pct="${percent(hw?.cpu?.usage_percent || 0)}"></div></div>
          <div class="metric-foot">${hw ? `${hw.cpu.physical_cores}C / ${hw.cpu.logical_cores}T · Load ${hw.cpu.load_avg[0].toFixed(2)}` : 'Service offline'}</div>
        </div>
        <div class="card metric">
          <div class="metric-top"><span>System RAM</span><span class="metric-icon green">${icon('memory')}</span></div>
          <div class="metric-value">${ramPct !== null ? aiFmtNum(ramPct, '<span>%</span>') : 'N/A'}</div>
          <div class="meter"><div class="meter-fill green" data-meter-pct="${percent(ramPct || 0)}"></div></div>
          <div class="metric-foot">${hw ? `${aiFmtBytes(hw.memory.used_bytes)} / ${aiFmtBytes(hw.memory.total_bytes)}` : 'Service offline'}</div>
        </div>
        <div class="card metric">
          <div class="metric-top"><span>GPU Temp &amp; VRAM</span><span class="metric-icon amber">${icon('thermometer')}</span></div>
          <div class="metric-value">${gpuTemp !== null ? `${gpuTemp}<span>°C</span>` : 'N/A'}</div>
          <div class="meter"><div class="meter-fill ${gpuTemp >= 85 ? 'red' : gpuTemp >= 78 ? 'amber' : 'green'}" data-meter-pct="${percent(gpuTemp || 0)}"></div></div>
          <div class="metric-foot">${vramTotal ? `VRAM ${vramUsed} / ${vramTotal} MiB · Util ${gpuUtil !== null ? gpuUtil + '%' : 'N/A'}` : 'No GPU telemetry'}</div>
        </div>
        <div class="card metric">
          <div class="metric-top"><span>Inference Requests</span><span class="metric-icon violet">${icon('overview')}</span></div>
          <div class="metric-value">${m ? m.completed_requests : 'N/A'}</div>
          <div class="meter"><div class="meter-fill violet" data-meter-pct="${m && m.active_requests ? 100 : 0}"></div></div>
          <div class="metric-foot">${m ? `Active ${m.active_requests} · Queued ${m.queued_requests} · Failed ${m.failed_requests}` : 'Start service to collect telemetry'}</div>
        </div>
      </div>

      <div class="overview-chart-grid">
        <div class="card management-card">
          <div class="toolbar">
            <div class="section-table-heading"><h2>Inference Workers</h2><span class="count-inline">${workers.length} configured</span></div>
            <button id="ai-ov-workers" class="text-button" type="button">Manage ${icon('arrow')}</button>
          </div>
          <div class="table-wrap">
            <table class="management-table">
              <thead><tr><th>WORKER</th><th>STATE</th><th>DEVICE / LAYERS</th><th>LOAD / REQS</th></tr></thead>
              <tbody>
                ${workers.map(w => `<tr>
                  <td><strong>${esc(w.name.toUpperCase())}</strong><small>127.0.0.1:${w.port} · PID ${w.pid || '—'}</small></td>
                  <td>${pill(w.state === 'standby' ? 'standby (on-demand)' : w.state, w.healthy && !w.busy ? 'green' : (w.state === 'busy' || w.state === 'standby') ? 'blue' : w.state === 'throttled' || w.state === 'crashed' ? 'red' : 'amber')}</td>
                  <td>${esc(w.device)} <small>${w.gpu_layers} layers · ${w.threads}T</small></td>
                  <td>${w.requests} reqs <small>${w.load_duration_ms ? (w.load_duration_ms / 1000).toFixed(1) + 's load' : 'N/A'}</small></td>
                </tr>`).join('') || `<tr><td colspan="4"><div class="table-empty-state"><strong>No active workers</strong><p>Start cp-lgb.service to launch CPU and Vulkan GPU workers.</p></div></td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card management-card">
          <div class="toolbar">
            <div class="section-table-heading"><h2>Loaded Models &amp; Quick Controls</h2></div>
            <div class="row-actions">
              ${svc.installed ? button('ai-ov-restart', 'Restart', 'refresh', 'secondary small') : ''}
              <a href="https://ii.cyberpross.cc/" target="_blank" rel="noopener" class="button secondary small">${icon('terminal')}Open AI Chat</a>
              <button id="ai-ov-play" class="button primary small" type="button">${icon('play')}Playground</button>
            </div>
          </div>
          <div class="card-pad">
            ${loadedModels.length ? loadedModels.map(mod => `<div class="info-row"><span><strong>${esc(mod.filename)}</strong><br><small class="muted">${esc(mod.architecture || 'GGUF')} · ${esc(mod.quantization)} · ${aiFmtBytes(mod.size_bytes)}</small></span><strong>${pill('Loaded (' + (mod.loaded_workers.join(', ') || 'active') + ')', 'green')}</strong></div>`).join('') : '<p class="muted">No active GGUF model loaded yet.</p>'}
            <div class="info-row"><span>Gateway Uptime</span><strong>${aiFmtUptime(m?.uptime_secs)}</strong></div>
            <div class="info-row"><span>TTFT / P95 Latency</span><strong>${m?.avg_ttft_ms ? aiFmtNum(m.avg_ttft_ms, ' ms') : 'N/A'} / ${m?.latency_p95_ms ? aiFmtNum(m.latency_p95_ms, ' ms') : 'N/A'}</strong></div>
            <div class="info-row"><span>Thermal Policy</span><strong>${pill(hw?.thermal_status || 'unknown', hw?.thermal_status === 'throttled' ? 'red' : hw?.thermal_status === 'warning' ? 'amber' : 'green')}</strong></div>
          </div>
        </div>
      </div>

      <div class="card management-card">
        <div class="toolbar">
          <div class="section-table-heading"><h2>Recent Failures</h2><span class="count-inline">${m?.recent_failures?.length || 0}</span></div>
          <button id="ai-ov-logs" class="text-button" type="button">Inspect Logs ${icon('arrow')}</button>
        </div>
        <div class="table-wrap">
          <table class="management-table">
            <thead><tr><th>TIMESTAMP</th><th>MODEL</th><th>WORKER</th><th>STATUS</th><th>REASON</th></tr></thead>
            <tbody>
              ${(m?.recent_failures || []).map(f => `<tr><td class="mono">${esc(new Date(f.timestamp).toLocaleTimeString())}</td><td><code>${esc(f.model)}</code></td><td>${esc(f.worker || 'scheduler')}</td><td>${pill(String(f.status), 'red')}</td><td>${esc(f.reason)}</td></tr>`).join('') || '<tr><td colspan="5" class="u-empty-cell">No inference failures recorded in this session.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
    $$('[data-meter-pct]').forEach(el => { el.style.width = `${el.dataset.meterPct || 0}%`; });
    bindAiOfflineBanner();
    bind('ai-ov-workers', () => { aiEngineTab = 'workers'; render(); });
    bind('ai-ov-play', () => { aiEngineTab = 'api'; render(); });
    bind('ai-ov-logs', () => { aiEngineTab = 'logs'; render(); });
    bind('ai-ov-restart', async () => {
      if (!await confirmOperation('Restart CP-LGB Service?', 'Restarts the Rust gateway and reloads all configured workers.', 'Restart')) return;
      await post('/api/ai-engine/service', {action: 'restart', confirm: true});
      notify('CP-LGB service restarting…');
      await draw();
    });
  };
  await draw();
  if (id === generation) {
    window.__cpVisibilityRefresh = () => { if (id === generation) draw().catch(() => {}); };
    poll = setInterval(() => { if (!document.hidden) draw().catch(() => {}); }, 5000);
  }
}

// 2. MODELS
async function aiEngineModels(id) {
  let d = null, gatewayError = null;
  try {
    d = await api('/api/ai-engine/models');
  } catch (e) {
    gatewayError = e;
  }
  const [hfStatus, hfCatalog] = await Promise.all([
    api('/api/ai-engine/hf-repos/status').catch(() => null),
    api('/api/ai-engine/hf-repos/catalog').catch(() => null)
  ]);
  if (id !== generation) return;
  if (!d) {
    const svc = await api('/api/ai-engine/service').catch(() => ({}));
    if (id !== generation) return;
    d = {storage_dir: hfCatalog?.modelDir || '—', models: [], downloads: [], active_model: null, _offlineSvc: svc};
  }
  const models = d.models || [];
  const downloads = d.downloads || [];
  const hfRepos = hfCatalog?.repos || [];
  const hfCached = (hfCatalog?.cachedRepos || []).filter(c => !c.alreadyMirrored);
  const hfOffline = !hfStatus || hfStatus.offlineMode || !hfStatus.online;
  const hfDrives = hfStatus?.drives || [];
  let hfDriveMount = hfDrives.find(dv => dv.isDefault)?.mountPoint || hfDrives.find(dv => dv.selectable)?.mountPoint || '';
  let hfDriveSub = 'cp-panel-hf-repos';
  try {
    const savedMount = localStorage.getItem('cp-panel-hf-drive');
    const savedSub = localStorage.getItem('cp-panel-hf-drive-sub');
    if (savedMount && hfDrives.some(dv => dv.mountPoint === savedMount && dv.selectable)) hfDriveMount = savedMount;
    if (savedSub) hfDriveSub = savedSub;
  } catch {}
  const hfStorageBase = () => {
    if (!hfDriveMount) return null;
    const clean = String(hfDriveSub || '').trim().replace(/^\/+|\/+$/g, '').split('/').filter(p => p && p !== '.' && p !== '..').join('/');
    return hfDriveMount.replace(/\/+$/, '') + (clean ? '/' + clean : '');
  };
  try {
    const savedTab = localStorage.getItem('cp-panel-models-tab');
    if (savedTab === 'hf' || savedTab === 'local') aiModelsTab = savedTab;
  } catch {}

  content.innerHTML = `
    ${gatewayError ? aiOfflineBanner(d._offlineSvc || {}, gatewayError.message) : ''}
    <div class="system-status-strip">
      <div><span>Managed Model Directory</span><strong><code>${esc(d.storage_dir)}</code></strong></div>
      <div><span>Discovered GGUF Models</span><strong>${models.length}</strong></div>
      <div><span>Active Model</span><strong><code>${esc(d.active_model || 'None')}</code></strong></div>
      <div><span>Active Downloads</span><strong>${downloads.filter(x => x.status === 'downloading' || x.status === 'verifying').length}</strong></div>
    </div>

    <div class="row-actions u-mb-12" role="tablist" aria-label="Model source">
      <button type="button" id="ai-models-tab-local" role="tab" aria-selected="${aiModelsTab === 'local'}" class="button ${aiModelsTab === 'local' ? 'primary' : 'secondary'} small">${icon('layers')} Local GGUF Models (${models.length})</button>
      <button type="button" id="ai-models-tab-hf" role="tab" aria-selected="${aiModelsTab === 'hf'}" class="button ${aiModelsTab === 'hf' ? 'primary' : 'secondary'} small">${icon('download')} Hugging Face Repos (${hfRepos.length})</button>
      ${hfCached.length ? `<span class="muted tiny">${hfCached.length} repo(s) in HF cache ready to import</span>` : ''}
    </div>
    ${aiModelsTab === 'hf' && !hfCatalog ? '<div class="notice warning u-mb-12">Hugging Face repositories unavailable (status check failed). Local GGUF models still work.</div>' : ''}

    ${aiModelsTab === 'local' ? `<div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>Local GGUF Model Registry</h2><span class="count-inline">${models.length} models</span></div>
        <div class="row-actions">
          ${gatewayError ? '' : button('ai-models-unload', 'Unload All Workers', 'stop', 'secondary small')}
          ${gatewayError ? '' : button('ai-models-download-open', 'Download GGUF Model', 'download', 'primary small')}
        </div>
      </div>
      <div class="table-wrap">
        <table class="management-table">
          <thead><tr><th>MODEL / GGUF HEADER</th><th>SIZE</th><th>QUANTIZATION</th><th>CONTEXT / ARCH</th><th>WORKERS</th><th class="actions-column">ACTIONS</th></tr></thead>
          <tbody>
            ${models.map((m, i) => `<tr>
              <td><div class="table-name"><span class="table-icon">${icon('layers')}</span><span><strong>${esc(m.filename)}</strong> ${m.valid_gguf ? pill('Valid GGUF', 'green') : pill('Invalid Header', 'red')} ${m.is_embedding_model ? pill('Embeddings', 'blue') : ''}<small>${esc(m.model_name || m.path)}</small></span></div></td>
              <td>${aiFmtBytes(m.size_bytes)}</td>
              <td><span class="badge">${esc(m.quantization)}</span></td>
              <td>${m.context_length ? m.context_length.toLocaleString() + ' ctx' : 'N/A'}<small>${esc(m.architecture || 'Unknown arch')}</small></td>
              <td>${m.loaded_workers?.length ? m.loaded_workers.map(w => pill(w.toUpperCase(), 'green')).join(' ') : (m.active ? pill('Configured', 'blue') : pill('Idle', ''))}</td>
              <td class="actions-column"><div class="row-actions">
                <button class="button ${m.active ? 'secondary' : 'primary'} small ai-model-activate" data-file="${esc(m.filename)}">${m.active ? 'Reload' : 'Activate'}</button>
                <button class="icon-button danger ai-model-delete" data-file="${esc(m.filename)}" ${m.active || m.loaded_workers?.length ? 'disabled title="Unload model before deleting"' : 'title="Delete model"'}>${icon('trash')}</button>
              </div></td>
            </tr>`).join('') || `<tr><td colspan="6">${empty('No GGUF models found', 'Download a GGUF model or copy one into ' + d.storage_dir, 'layers')}</td></tr>`}
          </tbody>
        </table>
      </div>
      <div class="table-footer"><span>All model paths are strictly confined to managed storage. Symlinks and path traversal are blocked.</span><span>Active models cannot be deleted.</span></div>
    </div>` : ''}

    ${hfCatalog && aiModelsTab === 'hf' ? `<div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>Hugging Face Repositories</h2><span class="count-inline">${hfRepos.length} mirrored</span> ${hfStatus ? pill(hfOffline ? 'Offline · local mirror only' : 'Hub online', hfOffline ? 'amber' : 'green') : ''}</div>
        <div class="row-actions">
          ${button('hf-open-search', 'Add Repository', 'plus', 'primary small')}
          ${hfCached.length ? button('hf-open-import', 'Import from Cache', 'download', 'secondary small') : ''}
          <button type="button" id="hf-sync-selected" class="button secondary small" disabled>Sync Selected (0)</button>
          ${button('hf-sync-all', 'Sync All', 'refresh', 'secondary small')}
          ${button('hf-check-all', 'Check Sync', 'check', 'secondary small')}
          ${button('hf-open-storage', 'Storage & Token', 'server', 'secondary small')}
        </div>
      </div>
      <div class="card-pad">
        <p class="field-help u-m-0">Stored in <code>${esc(hfStorageBase() || hfCatalog.mirrorDir)}</code> · ${hfRepos.length} repo(s) · ${aiFmtBytes(hfRepos.reduce((s, r) => s + (r.totalBytes || 0), 0))} on disk · Token ${hfStatus?.hasToken ? esc(hfStatus.tokenSource === 'panel' ? 'in panel' : 'via environment') : 'not set (public only)'} <button type="button" class="text-button hf-open-storage">Change settings ${icon('arrow')}</button></p>
        ${hfOffline && hfStatus?.reason ? `<div class="notice warning u-mt-10">Hugging Face unavailable (${esc(hfStatus.reason)}). Mirrored repositories below remain fully usable locally; inference is unaffected.</div>` : ''}
      </div>
      <div class="table-wrap"><table class="management-table">
        <thead><tr><th></th><th>REPOSITORY</th><th>SIZE</th><th>LAST SYNC</th><th class="actions-column">ACTIONS</th></tr></thead>
        <tbody>
          ${hfRepos.map(r => `<tr>
            <td><input type="checkbox" class="hf-repo-check" value="${esc(r.repoId)}" aria-label="Select ${esc(r.repoId)} for batch sync"></td>
            <td><div class="table-name"><span class="table-icon">${icon('layers')}</span><span><strong>${esc(r.repoId)}</strong> ${pill(r.source === 'cache' ? 'Cached import' : 'Hub mirror', r.source === 'cache' ? 'blue' : 'green')} ${r.syncStatus === 'mirroring' ? pill('Downloading…', 'blue') : r.syncStatus === 'failed' ? pill('Failed — Sync to resume', 'red') : ''}<small>${esc(r.commitSha ? r.commitSha.slice(0, 10) : r.revision || 'main')} · ${r.files.length}${r.expectedFiles && r.expectedFiles !== r.files.length ? '/' + r.expectedFiles : ''} files · ${esc((r.mirrorBase || '').replace(/\/cp-panel-hf-repos$/, '') || 'default drive')}</small></span></div></td>
            <td>${aiFmtBytes(r.totalBytes)}${r.syncStatus === 'mirroring' && r.expectedBytes ? `<div class="meter"><div class="meter-fill" data-meter-pct="${Math.min(100, Math.round((r.totalBytes / r.expectedBytes) * 100))}"></div></div><small>${Math.min(100, Math.round((r.totalBytes / r.expectedBytes) * 100))}% of ${aiFmtBytes(r.expectedBytes)}</small>` : r.syncStatus === 'failed' && r.lastError ? `<small class="u-text-red">${esc(r.lastError.slice(0, 120))}</small>` : ''}</td>
            <td>${r.lastSyncAt ? esc(aiFmtAgo(r.lastSyncAt)) : 'Never'}<small>${esc(r.lastSyncStatus || '')}</small></td>
            <td class="actions-column"><div class="row-actions">
              <button type="button" class="icon-button hf-repo-files" data-repo="${esc(r.repoId)}" title="Browse files" aria-label="Browse files in ${esc(r.repoId)}">${icon('folder')}</button>
              <button type="button" class="icon-button hf-repo-sync" data-repo="${esc(r.repoId)}" data-base="${esc(r.mirrorBase || '')}" title="Sync repository" aria-label="Sync ${esc(r.repoId)}">${icon('refresh')}</button>
              <button type="button" class="icon-button danger hf-repo-delete" data-repo="${esc(r.repoId)}" title="Delete local mirror" aria-label="Delete local mirror of ${esc(r.repoId)}">${icon('trash')}</button>
            </div></td>
          </tr>`).join('') || `<tr><td colspan="5">${empty('No repositories mirrored yet', 'Use Search Hub or Mirror by ID to add your first repository backup.', 'layers')}</td></tr>`}
        </tbody>
      </table></div>
      ${hfCached.length ? `<div class="table-footer"><span>${hfCached.length} repo(s) ready in the local HF cache (${esc(hfCatalog.cacheDir)}) — no network needed.</span><button type="button" class="text-button hf-open-import">Import from Cache ${icon('arrow')}</button></div>` : ''}
    </div>` : ''}

    ${aiModelsTab === 'local' && downloads.length ? `<div class="card management-card">
      <div class="toolbar"><div class="section-table-heading"><h2>Model Download Queue</h2><span class="count-inline">${downloads.length}</span></div>${button('ai-dl-refresh', 'Refresh', 'refresh', 'secondary small')}</div>
      <div class="table-wrap"><table class="management-table"><thead><tr><th>FILENAME</th><th>STATUS</th><th>PROGRESS</th><th>CHECKSUM / ERROR</th></tr></thead><tbody>
        ${downloads.map(j => `<tr><td><strong>${esc(j.filename)}</strong><small>${esc(j.url)}</small></td><td>${pill(j.status, j.status === 'completed' ? 'green' : j.status === 'failed' ? 'red' : 'blue')}</td><td>${aiFmtBytes(j.bytes_downloaded)}${j.total_bytes ? ' / ' + aiFmtBytes(j.total_bytes) : ''}${j.progress_percent !== null ? ` (${j.progress_percent}%)` : ''}</td><td>${j.error ? `<span class="u-text-red">${esc(j.error)}</span>` : j.actual_sha256 ? `<code class="mono">${esc(j.actual_sha256.slice(0, 16))}…</code>` : 'Pending'}</td></tr>`).join('')}
      </tbody></table></div>
    </div>` : ''}
  `;
  $$('[data-meter-pct]').forEach(el => { el.style.width = `${el.dataset.meterPct || 0}%`; });

  bind('ai-models-tab-local', () => { aiModelsTab = 'local'; try { localStorage.setItem('cp-panel-models-tab', 'local'); } catch {} aiEngineModels(generation); });
  bind('ai-models-tab-hf', () => { aiModelsTab = 'hf'; try { localStorage.setItem('cp-panel-models-tab', 'hf'); } catch {} aiEngineModels(generation); });
  bind('ai-models-unload', async () => {
    if (!await confirmOperation('Unload all workers?', 'Stops all active inference workers and releases RAM/VRAM until a model is activated again.', 'Unload')) return;
    await post('/api/ai-engine/models/unload', {confirm: true});
    notify('All models unloaded from workers.');
    await aiEngineModels(generation);
  });
  bind('ai-dl-refresh', () => aiEngineModels(generation));
  bind('ai-models-download-open', () => {
    openModal('Download GGUF Model', `<form id="ai-dl-form" class="modal-body">
      <label>Direct HTTPS GGUF URL<input id="ai-dl-url" type="url" placeholder="https://huggingface.co/.../model-q4_k_m.gguf" required></label>
      <label>Target Filename (.gguf)<input id="ai-dl-name" placeholder="my-model-q4_k_m.gguf" required></label>
      <label>Expected SHA-256 Checksum (optional)<input id="ai-dl-sha" placeholder="64-character hex digest for verification"></label>
      <p class="field-help">Downloads to a temporary <code>.part</code> file with resumable Range support, blocks private/SSRF targets, validates the binary GGUF header, and atomically renames on success.</p>
      <p class="form-error" role="alert"></p>
      <div class="form-actions"><button type="submit" class="button primary">${icon('download')}Start Download</button></div>
    </form>`);
    form('ai-dl-form', async () => {
      await post('/api/ai-engine/models/download', {
        url: $('#ai-dl-url').value.trim(),
        filename: $('#ai-dl-name').value.trim(),
        expected_sha256: $('#ai-dl-sha').value.trim() || null,
        confirm: true
      });
      modal.close();
      notify('Resumable GGUF download started.');
      await aiEngineModels(generation);
    });
  });
  $$('.ai-model-activate').forEach(b => b.onclick = action(async () => {
    const fn = b.dataset.file;
    if (!await confirmOperation('Activate model?', `Load ${fn} across enabled inference workers. Active workers will reload cleanly.`, 'Activate')) return;
    notify(`Loading ${fn} into workers…`);
    await post('/api/ai-engine/models/activate', {filename: fn, confirm: true});
    notify(`Model ${fn} activated.`);
    await aiEngineModels(generation);
  }));
  $$('.ai-model-delete').forEach(b => b.onclick = action(async () => {
    const fn = b.dataset.file;
    if (!await confirmOperation('Delete model?', `Permanently delete ${fn} from managed storage? This cannot be undone.`, 'Delete')) return;
    await post('/api/ai-engine/models/delete', {filename: fn, confirm: true});
    notify(`Deleted ${fn}.`);
    await aiEngineModels(generation);
  }));

  if (gatewayError) bindAiOfflineBanner();
  if (hfCatalog) {
    const hfOpenStorage = () => {
      openModal('Storage & Token', `<div class="modal-body">
        <form id="hf-storage-form">
          <div class="form-grid">
            <label>Storage drive<select id="hf-drive" aria-label="Storage drive for mirrored repositories">
              ${hfDrives.map(dv => `<option value="${esc(dv.mountPoint)}" ${dv.mountPoint === hfDriveMount ? 'selected' : ''} ${dv.selectable ? '' : 'disabled'}>${esc(dv.mountPoint)} · ${esc(dv.fstype)}${dv.freeBytes !== null ? ' · ' + aiFmtBytes(dv.freeBytes) + ' free / ' + aiFmtBytes(dv.totalBytes) : ''}${dv.isDefault ? ' · default' : ''}${dv.selectable ? '' : ' · unavailable'}</option>`).join('') || '<option value="">No drives detected</option>'}
            </select></label>
            <label>Subfolder on drive<input id="hf-drive-sub" value="${esc(hfDriveSub)}"></label>
          </div>
          <p class="field-help">New mirrors are stored under <code id="hf-storage-preview">${esc(hfStorageBase() || '—')}</code>. Repos already mirrored stay on their current drive. Free space is checked before downloading.</p>
          <p class="form-error" role="alert"></p>
          <div class="form-actions"><button type="submit" class="button primary small">Apply Storage Settings</button></div>
        </form>
        <form id="hf-token-form" class="u-mt-16">
          <label>Hugging Face access token<input id="hf-token-input" type="password" autocomplete="off" placeholder="hf_… — only needed for gated/private repos"></label>
          <p class="field-help">Public repos download with no token. Stored owner-only on this server; never shown again. Status: <strong>${hfStatus?.hasToken ? esc(hfStatus.tokenSource === 'panel' ? 'Configured in panel' : 'Configured via environment') : 'Not set'}</strong></p>
          <p class="form-error" role="alert"></p>
          <div class="form-actions u-mt-8">
            <button type="submit" class="button secondary small">Save Token</button>
            ${hfStatus?.tokenSource === 'panel' ? button('hf-token-clear', 'Clear Saved Token', 'trash', 'secondary small') : ''}
          </div>
        </form>
      </div>`);
      const updPreview = () => {
        const m = ($('#hf-drive')?.value || '').trim();
        const s = ($('#hf-drive-sub')?.value || '').trim().replace(/^\/+|\/+$/g, '').split('/').filter(p => p && p !== '.' && p !== '..').join('/');
        const el = $('#hf-storage-preview');
        if (el) el.textContent = m ? m.replace(/\/+$/, '') + (s ? '/' + s : '') : '—';
      };
      $('#hf-drive')?.addEventListener('change', updPreview);
      $('#hf-drive-sub')?.addEventListener('input', updPreview);
      form('hf-storage-form', async () => {
        hfDriveMount = $('#hf-drive').value;
        hfDriveSub = $('#hf-drive-sub').value.trim() || 'cp-panel-hf-repos';
        try { localStorage.setItem('cp-panel-hf-drive', hfDriveMount); localStorage.setItem('cp-panel-hf-drive-sub', hfDriveSub); } catch {}
        modal.close();
        notify('Storage settings updated: ' + (hfStorageBase() || hfDriveMount));
        await aiEngineModels(generation);
      });
      form('hf-token-form', async () => {
        const token = $('#hf-token-input').value.trim();
        if (!token) throw new Error('Paste a token first');
        await post('/api/ai-engine/hf-repos/token', {token, confirm: true});
        modal.close();
        notify('Hugging Face token saved.');
        await aiEngineModels(generation);
      });
      bind('hf-token-clear', async () => {
        if (!await confirmOperation('Clear saved token?', 'Removes the token stored in the panel. An environment token, if set, will be used instead.', 'Clear')) return;
        await post('/api/ai-engine/hf-repos/token/clear', {confirm: true});
        modal.close();
        notify('Saved token cleared.');
        await aiEngineModels(generation);
      });
    };
    bind('hf-open-storage', hfOpenStorage);
    $$('.hf-open-storage').forEach(b => b.onclick = action(async () => hfOpenStorage()));
    const hfConfirmMirror = async repoId => {
      let detail = '';
      try {
        const info = await api('/api/ai-engine/hf-repos/repo?repo=' + encodeURIComponent(repoId));
        const files = info.files || [];
        const total = files.reduce((s, f) => s + (f.size || 0), 0);
        const gguf = files.filter(f => f.path.toLowerCase().endsWith('.gguf')).length;
        detail = 'Size: ~' + aiFmtBytes(total) + ' · ' + files.length + ' file(s) · ' + gguf + ' GGUF.';
        if (!gguf) detail += ' Note: this repo has no .gguf files — CP-LGB cannot run it directly; mirroring only stores the files locally.';
      } catch {}
      return confirmOperation('Mirror repository?', 'Downloads ' + repoId + ' from Hugging Face into ' + (hfStorageBase() || 'the default mirror directory') + '. ' + detail + ' Progress and errors appear in Tasks; downloaded files appear here as they complete.', 'Mirror');
    };
    const hfOpenFiles = (repoId, files, sourceLabel, storageBaseForMirror = null) => {
      const ggufCount = files.filter(f => f.path.toLowerCase().endsWith('.gguf')).length;
      openModal('Repository Files · ' + repoId, `<div class="modal-body">
        <p class="field-help">${esc(sourceLabel)} · ${files.length} file(s)${ggufCount ? ' · ' + ggufCount + ' GGUF' : ''}. Exposing a GGUF hardlinks/copies it into the AI Engine model directory so it can be activated like any local model.</p>
        <div class="table-wrap"><table class="management-table"><thead><tr><th>FILE</th><th>SIZE</th><th>SHA-256</th><th class="actions-column">ACTIONS</th></tr></thead><tbody>
        ${files.map(f => `<tr><td><strong>${esc(f.path)}</strong></td><td>${aiFmtBytes(f.size)}</td><td><code class="mono">${f.sha256 ? esc(f.sha256.slice(0, 12)) + '…' : '—'}</code></td><td class="actions-column"><div class="row-actions">
          ${f.path.toLowerCase().endsWith('.gguf') ? `<button class="button primary small hf-file-expose" data-repo="${esc(repoId)}" data-file="${esc(f.path)}">Expose to AI Engine</button>` : ''}
          <button class="button secondary small hf-file-mirror" data-repo="${esc(repoId)}" data-file="${esc(f.path)}">Mirror File</button>
        </div></td></tr>`).join('') || '<tr><td colspan="4" class="u-empty-cell">No files.</td></tr>'}
        </tbody></table></div>
      </div>`);
      $$('.hf-file-expose').forEach(b => b.onclick = action(async () => {
        if (!await confirmOperation('Expose model file?', 'Makes ' + b.dataset.file + ' available in the AI Engine model registry (hardlink/copy from the local mirror).', 'Expose')) return;
        await post('/api/ai-engine/hf-repos/expose', {repoId: b.dataset.repo, filename: b.dataset.file, confirm: true});
        modal.close(); notify('Model exposed to the AI Engine registry.'); await aiEngineModels(generation);
      }));
      $$('.hf-file-mirror').forEach(b => b.onclick = action(async () => {
        if (!await confirmOperation('Mirror file?', 'Downloads ' + b.dataset.file + ' from ' + b.dataset.repo + ' into the local mirror.', 'Mirror')) return;
        await post('/api/ai-engine/hf-repos/sync', {repoId: b.dataset.repo, filenames: [b.dataset.file], ...(storageBaseForMirror ? {storageBase: storageBaseForMirror} : {}), confirm: true});
        modal.close(); notify('Repository file mirror started in background.'); await aiEngineModels(generation);
      }));
    };
    $$('.hf-repo-files').forEach(b => b.onclick = action(async () => {
      const local = hfRepos.find(r => r.repoId === b.dataset.repo);
      hfOpenFiles(b.dataset.repo, local?.files || [], 'Local mirror', local?.mirrorBase || null);
    }));
    $$('.hf-repo-sync').forEach(b => b.onclick = action(async () => {
      if (!await confirmOperation('Sync repository?', 'Downloads any changed files for ' + b.dataset.repo + ' from Hugging Face into the local mirror. Already-current files are skipped.', 'Sync')) return;
      await post('/api/ai-engine/hf-repos/sync', {repoId: b.dataset.repo, storageBase: b.dataset.base || null, confirm: true});
      notify('Repository sync started in background.'); await aiEngineModels(generation);
    }));
    $$('.hf-repo-delete').forEach(b => b.onclick = action(async () => {
      if (!await confirmOperation('Delete local mirror?', 'Permanently deletes the local mirror of ' + b.dataset.repo + ' (and files exposed from it to the AI Engine). The Hub copy is unaffected.', 'Delete')) return;
      await post('/api/ai-engine/hf-repos/delete', {repoId: b.dataset.repo, confirm: true});
      notify('Local mirror deleted.'); await aiEngineModels(generation);
    }));
    const hfOpenImport = () => {
      openModal('Import from HF Cache', `<div class="modal-body">
        <p class="field-help">Repositories already in the local HF cache at <code>${esc(hfCatalog.cacheDir)}</code> can be mirrored without network. Stored in <code>${esc(hfStorageBase() || hfCatalog.mirrorDir)}</code>.</p>
        ${hfCached.length ? `<div class="table-wrap"><table class="management-table"><thead><tr><th>REPOSITORY</th><th>REVISION</th><th>FILES</th><th>SIZE</th><th class="actions-column">ACTIONS</th></tr></thead><tbody>
        ${hfCached.map(c => `<tr><td><strong>${esc(c.repoId)}</strong></td><td>${esc(c.revision || 'main')}</td><td>${c.fileCount}</td><td>${aiFmtBytes(c.totalBytes)}</td><td class="actions-column"><button class="button primary small hf-import-one" data-repo="${esc(c.repoId)}">Import</button></td></tr>`).join('')}
        </tbody></table></div>
        <div class="form-actions u-mt-12"><button type="button" class="button secondary small" id="hf-import-all">Import All (${hfCached.length})</button></div>` : '<p class="muted">No unmirrored repositories found in the local HF cache.</p>'}
      </div>`);
      $$('.hf-import-one').forEach(b => b.onclick = action(async () => {
        if (!await confirmOperation('Import repository?', 'Mirrors ' + b.dataset.repo + ' from the local HF cache. No network is used.', 'Import')) return;
        await post('/api/ai-engine/hf-repos/import-cache', {repoId: b.dataset.repo, storageBase: hfStorageBase(), confirm: true});
        modal.close(); notify('Cache import started in background.'); await aiEngineModels(generation);
      }));
      const importAll = $('#hf-import-all');
      if (importAll) importAll.onclick = action(async () => {
        if (!await confirmOperation('Import all cached repositories?', 'Mirrors every unmirrored repository found in the local HF cache. No network is used.', 'Import All')) return;
        await post('/api/ai-engine/hf-repos/import-cache', {storageBase: hfStorageBase(), confirm: true});
        modal.close(); notify('Cache import started in background.'); await aiEngineModels(generation);
      });
    };
    bind('hf-open-import', hfOpenImport);
    $$('.hf-open-import').forEach(b => b.onclick = action(async () => hfOpenImport()));
    const updSyncSelBtn = () => {
      const n = [...$$('.hf-repo-check')].filter(c => c.checked).length;
      const btn = $('#hf-sync-selected');
      if (btn) { btn.disabled = n === 0; btn.textContent = 'Sync Selected (' + n + ')'; }
    };
    $$('.hf-repo-check').forEach(c => c.addEventListener('change', updSyncSelBtn));
    bind('hf-sync-selected', async () => {
      const ids = [...$$('.hf-repo-check')].filter(c => c.checked).map(c => c.value);
      if (!ids.length) { notify('Tick at least one mirrored repository first.'); return; }
      if (!await confirmOperation('Sync selected repositories?', 'Syncs ' + ids.length + ' repositories on their current drives — up to 2 at a time.', 'Sync Selected')) return;
      await post('/api/ai-engine/hf-repos/sync-many', {repoIds: ids, storageBase: null, confirm: true});
      notify('Sync started for ' + ids.length + ' repositories in background.');
      await aiEngineModels(generation);
    });
    bind('hf-sync-all', async () => {
      if (!hfRepos.length) { notify('No mirrored repositories to sync yet.'); return; }
      if (!await confirmOperation('Sync all repositories?', 'Checks every mirrored repository against Hugging Face and downloads changed files into the local mirrors.', 'Sync All')) return;
      for (const r of hfRepos) await post('/api/ai-engine/hf-repos/sync', {repoId: r.repoId, storageBase: r.mirrorBase || null, confirm: true});
      notify('Sync started for ' + hfRepos.length + ' repositories in background.');
      await aiEngineModels(generation);
    });
    bind('hf-check-all', async () => {
      const r = await api('/api/ai-engine/hf-repos/check');
      openModal('Repository sync status', `<div class="modal-body">
        ${r.offline ? '<div class="notice warning u-mb-12">Offline mode: sync state cannot be checked against the Hub; local mirrors remain usable.</div>' : ''}
        <div class="table-wrap"><table class="management-table"><thead><tr><th>REPOSITORY</th><th>SYNC STATUS</th><th>CHANGED FILES</th></tr></thead><tbody>
        ${(r.results || []).map(x => `<tr><td><strong>${esc(x.repoId)}</strong></td><td>${pill(x.status, x.status === 'up-to-date' ? 'green' : x.status === 'update-available' ? 'amber' : 'blue')}</td><td>${(x.changedFiles || []).length ? esc((x.changedFiles || []).slice(0, 3).join(', ')) + ((x.changedFiles || []).length > 3 ? '…' : '') : '—'}</td></tr>`).join('') || '<tr><td colspan="3" class="u-empty-cell">No mirrored repositories yet.</td></tr>'}
        </tbody></table></div>
      </div>`);
    });
    bind('hf-open-search', () => {
      let searchDirty = false;
      const hfInlineConfirm = (title, text, label) => new Promise(resolve => {
        const zone = $('#hf-inline-confirm');
        if (!zone) { resolve(false); return; }
        zone.innerHTML = `<div class="notice warning"><strong>${esc(title)}</strong> ${esc(text)}<div class="form-actions u-mt-8"><button type="button" class="button primary small" id="hf-inline-go">${esc(label)}</button><button type="button" class="button secondary small" id="hf-inline-cancel">Cancel</button></div></div>`;
        zone.hidden = false;
        const done = v => { zone.hidden = true; zone.innerHTML = ''; resolve(v); };
        $('#hf-inline-go').onclick = () => done(true);
        $('#hf-inline-cancel').onclick = () => done(false);
        $('#hf-inline-go')?.focus();
      });
      const hfConfirmMirrorInline = async repoId => {
        let detail = '';
        try {
          const info = await api('/api/ai-engine/hf-repos/repo?repo=' + encodeURIComponent(repoId));
          const files = info.files || [];
          const total = files.reduce((s, f) => s + (f.size || 0), 0);
          const gguf = files.filter(f => f.path.toLowerCase().endsWith('.gguf')).length;
          detail = 'Size: ~' + aiFmtBytes(total) + ' · ' + files.length + ' file(s) · ' + gguf + ' GGUF.';
          if (!gguf) detail += ' Note: no .gguf files — CP-LGB cannot run it directly.';
        } catch {}
        return hfInlineConfirm('Mirror repository?', 'Downloads ' + repoId + ' into ' + (hfStorageBase() || 'the default mirror directory') + '. ' + detail, 'Mirror');
      };
      const renderSearchResults = () => {
        const box = $('#hf-search-results');
        if (!box) return;
        const results = hfSearchCache.results || [];
        box.innerHTML = (hfSearchCache.offline ? `<div class="notice warning u-mb-12">Hub unavailable · showing local results (${esc(hfSearchCache.reason || 'offline')}).</div>` : '') +
          '<div class="table-wrap"><table class="management-table"><thead><tr><th><input type="checkbox" id="hf-search-check-all" aria-label="Select all search results"></th><th>REPOSITORY</th><th>DOWNLOADS</th><th>LIKES</th><th>ACTIONS</th></tr></thead><tbody>' +
          results.map(m => `<tr><td><input type="checkbox" class="hf-search-check" value="${esc(m.id)}" ${hfSearchCache.mirrored[m.id] ? 'disabled' : ''} ${hfSearchCache.selected.includes(m.id) ? 'checked' : ''} aria-label="Select ${esc(m.id)}"></td><td><strong>${esc(m.id)}</strong><small>${esc(m.pipelineTag || '')}</small></td><td>${m.downloads ?? '—'}</td><td>${m.likes ?? '—'}</td><td><div class="row-actions"><button type="button" class="button secondary small hf-search-files" data-repo="${esc(m.id)}">Files</button>${hfSearchCache.mirrored[m.id] ? '<span class="badge">Queued ✓</span>' : `<button type="button" class="button primary small hf-search-mirror" data-repo="${esc(m.id)}">Mirror</button>`}</div></td></tr>`).join('') +
          (results.length ? '' : '<tr><td colspan="5" class="u-empty-cell">No repositories found.</td></tr>') + '</tbody></table></div>' +
          (results.length ? '<div class="form-actions u-mt-8"><button type="button" class="button primary small" id="hf-search-mirror-selected" disabled>Mirror selected (0)</button></div>' : '');
        const updSearchSel = () => {
          hfSearchCache.selected = [...$$('.hf-search-check')].filter(c => c.checked).map(c => c.value);
          const btn = $('#hf-search-mirror-selected');
          if (btn) { btn.disabled = hfSearchCache.selected.length === 0; btn.textContent = 'Mirror selected (' + hfSearchCache.selected.length + ')'; }
        };
        $$('.hf-search-check').forEach(c => c.addEventListener('change', updSearchSel));
        const searchAll = $('#hf-search-check-all');
        if (searchAll) searchAll.addEventListener('change', () => { $$('.hf-search-check').forEach(c => { if (!c.disabled) c.checked = searchAll.checked; }); updSearchSel(); });
        $$('.hf-search-files').forEach(b => b.onclick = action(async () => {
          const info = await api('/api/ai-engine/hf-repos/repo?repo=' + encodeURIComponent(b.dataset.repo));
          hfOpenFiles(b.dataset.repo, info.files || [], info.source === 'local' ? 'Local mirror (Hub unavailable)' : 'Hugging Face Hub', info.source === 'local' ? (hfRepos.find(r => r.repoId === b.dataset.repo)?.mirrorBase || null) : hfStorageBase());
        }));
        $$('.hf-search-mirror').forEach(b => b.onclick = action(async () => {
          if (!await hfConfirmMirrorInline(b.dataset.repo)) return;
          await post('/api/ai-engine/hf-repos/sync', {repoId: b.dataset.repo, storageBase: hfStorageBase(), confirm: true});
          hfSearchCache.mirrored[b.dataset.repo] = true;
          searchDirty = true;
          renderSearchResults();
          notify('Mirror started for ' + b.dataset.repo + ' — progress in Tasks; the repos list refreshes when you close this popup.');
        }));
        const selBtn = $('#hf-search-mirror-selected');
        if (selBtn) selBtn.onclick = action(async () => {
          const ids = [...hfSearchCache.selected];
          if (!ids.length) return;
          if (!await hfInlineConfirm('Mirror selected repositories?', 'Downloads ' + ids.length + ' repositories into ' + (hfStorageBase() || 'the default mirror directory') + ' — up to 2 at a time.', 'Mirror All')) return;
          await post('/api/ai-engine/hf-repos/sync-many', {repoIds: ids, storageBase: hfStorageBase(), confirm: true});
          ids.forEach(id => { hfSearchCache.mirrored[id] = true; });
          hfSearchCache.selected = [];
          searchDirty = true;
          renderSearchResults();
          notify(ids.length + ' repository mirrors started — progress in Tasks.');
        });
        updSearchSel();
      };
      openModal('Add Repositories', `<div class="modal-body">
        <form id="hf-add-form">
          <label>Repository ids — one or more, separated by spaces or commas<input id="hf-add-id" placeholder="owner/name · e.g. Qwen/Qwen2.5-1.5B-Instruct-GGUF"></label>
          <div class="form-actions u-mt-8"><button type="submit" class="button primary small">${icon('download')}Mirror by ID</button></div>
          <p class="form-error" role="alert"></p>
        </form>
        <div class="u-mt-16"><strong>…or search the Hub</strong></div>
        <form id="hf-search-form" class="u-mt-8">
          <label>Search Hugging Face (GGUF)<input id="hf-search-q" placeholder="e.g. qwen2.5 coder gguf" value="${esc(hfSearchCache.q || '')}"></label>
          <div class="form-actions u-mt-8"><button type="submit" class="button secondary small">${icon('search')}Search Hub</button></div>
        </form>
        <div id="hf-search-results" class="u-mt-12"></div>
        <div id="hf-inline-confirm" hidden></div>
        <p class="field-help u-mt-12">Stored in <code>${esc(hfStorageBase() || hfCatalog.mirrorDir)}</code> — change drive/token under <strong>Storage &amp; Token</strong>. This popup stays open while you select; the repos list behind it refreshes when you close it. Full progress is in <strong>Tasks</strong>.</p>
      </div>`);
      if (hfSearchCache.results) renderSearchResults();
      modal.addEventListener('close', () => { if (searchDirty) aiEngineModels(generation); }, {once: true});
      form('hf-add-form', async () => {
        const repoIds = $('#hf-add-id').value.split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
        if (!repoIds.length) return;
        if (repoIds.length === 1) {
          if (!await hfConfirmMirrorInline(repoIds[0])) return;
          await post('/api/ai-engine/hf-repos/sync', {repoId: repoIds[0], storageBase: hfStorageBase(), confirm: true});
          hfSearchCache.mirrored[repoIds[0]] = true;
          notify('Mirror started for ' + repoIds[0] + ' — progress in Tasks.');
        } else {
          if (!await hfInlineConfirm('Mirror repositories?', 'Downloads ' + repoIds.length + ' repositories into ' + (hfStorageBase() || 'the default mirror directory') + ' — up to 2 at a time.', 'Mirror All')) return;
          await post('/api/ai-engine/hf-repos/sync-many', {repoIds, storageBase: hfStorageBase(), confirm: true});
          repoIds.forEach(id => { hfSearchCache.mirrored[id] = true; });
          notify(repoIds.length + ' repository mirrors started — progress in Tasks.');
        }
        searchDirty = true;
        $('#hf-add-id').value = '';
        renderSearchResults();
      });
      form('hf-search-form', async () => {
        const q = $('#hf-search-q').value.trim();
        const box = $('#hf-search-results');
        if (!box) return;
        box.innerHTML = '<p class="muted">Searching Hugging Face…</p>';
        const r = await api('/api/ai-engine/hf-repos/search?q=' + encodeURIComponent(q) + '&limit=25');
        hfSearchCache = {q, results: r.results || [], offline: !!r.offline, reason: r.reason || null, mirrored: hfSearchCache.mirrored || {}, selected: []};
        renderSearchResults();
      });
    });
    if (hfRepos.some(r => r.syncStatus === 'mirroring')) {
      try { clearInterval(poll); } catch {}
      poll = setInterval(() => { if (!document.hidden && id === generation) aiEngineModels(id).catch(() => {}); }, 10000);
    }
  }
}

// 3. HARDWARE
async function aiEngineHardware(id) {
  const d = await api('/api/ai-engine/hardware');
  if (id !== generation) return;
  if (d.offline) {
    const svc = await api('/api/ai-engine/service').catch(() => ({}));
    content.innerHTML = aiOfflineBanner(svc, 'Start cp-lgb.service for full Vulkan device capability probing and hardware profile management.');
    bindAiOfflineBanner();
    return;
  }
  const hw = d.hardware;
  const profiles = d.profiles || [];
  const workers = d.workers || [];

  content.innerHTML = `
    <div class="system-status-strip">
      <div><span>CPU Instruction Sets</span><strong>${hw.cpu.avx2 ? pill('AVX2', 'green') : ''} ${hw.cpu.fma ? pill('FMA', 'green') : ''} ${hw.cpu.sse4_2 ? pill('SSE4.2', 'blue') : ''}</strong></div>
      <div><span>Physical Vulkan GPUs</span><strong>${hw.physical_gpu_count} physical · ${hw.software_vulkan_count} software</strong></div>
      <div><span>FP16 Arithmetic</span><strong>${hw.fp16_supported ? pill('Supported', 'green') : pill('Unsupported · Safe FP32 Active', 'amber')}</strong></div>
      <div><span>Thermal Status</span><strong>${pill(hw.thermal_status, hw.gpu_throttled ? 'red' : hw.thermal_status === 'warning' ? 'amber' : 'green')}</strong></div>
    </div>

    ${hw.compatibility_profile_required ? notice('Legacy Kepler GPU lacks native FP16/DP4A ALUs in silicon. CP-LGB maximizes throughput using Q4/Q8 quantized VRAM weights dequantized into native FP32 Vulkan FMA (GGML_VK_DISABLE_F16=1, ub=64 48KiB SM sweet spot) while unlocking AVX2 + F16C + Flash Attention + Q8_0 KV-cache on Xeon CPU and dual-bus PARALLEL execution.', 'info') : ''}

    <div class="overview-chart-grid">
      <div class="card management-card">
        <div class="card-header"><div><h2>CPU &amp; System Memory</h2><p>${esc(hw.cpu.model)}</p></div></div>
        <div class="card-pad">
          <div class="info-row"><span>Physical / Logical Cores</span><strong>${hw.cpu.physical_cores} / ${hw.cpu.logical_cores}</strong></div>
          <div class="info-row"><span>CPU Utilization</span><strong>${hw.cpu.usage_percent !== null ? hw.cpu.usage_percent + '%' : 'N/A'}</strong></div>
          <div class="info-row"><span>Load Average (1m / 5m / 15m)</span><strong>${hw.cpu.load_avg.map(n => n.toFixed(2)).join(' · ')}</strong></div>
          <div class="info-row"><span>Usable RAM</span><strong>${aiFmtBytes(hw.memory.used_bytes)} / ${aiFmtBytes(hw.memory.total_bytes)}</strong></div>
          <div class="info-row"><span>Swap Usage</span><strong>${aiFmtBytes(hw.memory.swap_used_bytes)} / ${aiFmtBytes(hw.memory.swap_total_bytes)}</strong></div>
        </div>
      </div>

      <div class="card management-card">
        <div class="card-header"><div><h2>Physical GPU Telemetry</h2><p>Cached 5s sensor snapshots · Never spawns nvidia-smi per request</p></div></div>
        <div class="card-pad">
          ${hw.gpus.length ? hw.gpus.map(g => `
            <div class="info-row"><span>GPU #${g.index} Model</span><strong>${esc(g.name)} (${esc(g.vendor)})</strong></div>
            <div class="info-row"><span>Driver Version</span><strong>${esc(g.driver_version || 'N/A')}</strong></div>
            <div class="info-row"><span>Temperature / Fan</span><strong>${g.temperature_c !== null ? g.temperature_c + '°C' : 'N/A'} · Fan ${g.fan_speed_percent !== null ? g.fan_speed_percent + '%' : 'N/A'}</strong></div>
            <div class="info-row"><span>VRAM Used / Total</span><strong>${g.vram_used_mib !== null ? `${g.vram_used_mib} / ${g.vram_total_mib} MiB (${g.vram_percent}%)` : 'N/A'}</strong></div>
            <div class="info-row"><span>GPU Compute Utilization</span><strong>${g.utilization_percent !== null ? g.utilization_percent + '%' : 'N/A (not exposed by driver)'}</strong></div>
          `).join('') : '<p class="muted">No NVIDIA GPU telemetry detected.</p>'}
        </div>
      </div>
    </div>

    <div class="card management-card">
      <div class="toolbar"><div class="section-table-heading"><h2>Vulkan Device Inventory (Physical vs Software)</h2></div></div>
      <div class="table-wrap">
        <table class="management-table">
          <thead><tr><th>DEVICE</th><th>CLASSIFICATION</th><th>VULKAN API</th><th>DRIVER</th><th>FP16 / BF16</th><th>VENDOR / DEVICE ID</th></tr></thead>
          <tbody>
            ${hw.vulkan_devices.map(v => `<tr>
              <td><strong>Vulkan${v.index}: ${esc(v.name)}</strong><small>${esc(v.device_type)}</small></td>
              <td>${v.is_physical ? pill('Physical GPU', 'green') : pill('Software / CPU', 'amber')}</td>
              <td><code>${esc(v.api_version || 'N/A')}</code></td>
              <td>${esc(v.driver_info || v.vendor)}</td>
              <td>${v.fp16_supported === true ? pill('FP16 OK', 'green') : v.fp16_supported === false ? pill('FP16 Unsupported', 'amber') : pill('Unknown', '')}</td>
              <td class="mono">${esc(v.vendor_id || '—')} / ${esc(v.device_id || '—')}</td>
            </tr>`).join('') || '<tr><td colspan="6" class="u-empty-cell">No Vulkan devices reported.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card management-card">
      <div class="toolbar"><div class="section-table-heading"><h2>Hardware Execution Profiles</h2><span class="count-inline">${profiles.length} profiles</span></div>${button('ai-hw-new-profile', 'Edit / Save Profile', 'plus', 'primary small')}</div>
      <div class="table-wrap">
        <table class="management-table">
          <thead><tr><th>PROFILE</th><th>DEVICE</th><th>GPU LAYERS / THREADS</th><th>CTX / BATCH / UBATCH</th><th>SAFETY</th></tr></thead>
          <tbody>
            ${profiles.map(p => `<tr>
              <td><strong>${esc(p.name)}</strong><small>${esc(p.description)}</small></td>
              <td><code>${esc(p.device)}</code></td>
              <td>${p.gpu_layers} layers · ${p.threads} threads</td>
              <td>${p.context_size} ctx · b=${p.batch_size} · ub=${p.ubatch_size}</td>
              <td>${p.disable_fp16 ? pill('FP16 Off', 'blue') : pill('FP16 On', '')} ${pill('Max ' + p.temp_limit_c + '°C', 'amber')}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  bind('ai-hw-new-profile', () => {
    const p = profiles[1] || profiles[0] || {id: 'custom', name: 'Custom Profile', description: '', device: 'Vulkan0', gpu_layers: 99, threads: 2, context_size: 2048, batch_size: 128, ubatch_size: 16, flash_attn: false, disable_fp16: true, temp_limit_c: 85};
    openModal('Save Hardware Profile', `<form id="ai-hw-form" class="modal-body">
      <div class="form-grid">
        <label>Profile ID<input id="hw-id" value="${esc(p.id)}" required></label>
        <label>Display Name<input id="hw-name" value="${esc(p.name)}" required></label>
        <label>Device<input id="hw-dev" value="${esc(p.device)}" placeholder="none or Vulkan0" required></label>
        <label>Apply to Worker (optional)<select id="hw-worker"><option value="">Save profile only</option>${workers.map(w => `<option value="${esc(w.name)}">${esc(w.name)} (port ${w.port})</option>`).join('')}</select></label>
        <label>CPU Threads<input id="hw-threads" type="number" min="1" max="128" value="${p.threads}" required></label>
        <label>GPU Layers (-ngl)<input id="hw-layers" type="number" min="0" max="200" value="${p.gpu_layers}" required></label>
        <label>Context Size (-c)<input id="hw-ctx" type="number" min="256" max="131072" value="${p.context_size}" required></label>
        <label>Batch / Micro-batch<div class="u-flex"><input id="hw-batch" type="number" min="16" max="2048" value="${p.batch_size}" required><input id="hw-ubatch" type="number" min="8" max="2048" value="${p.ubatch_size}" required></div></label>
        <label>Temp Limit (°C)<input id="hw-temp" type="number" min="50" max="100" value="${p.temp_limit_c}" required></label>
        <label>Description<input id="hw-desc" value="${esc(p.description)}"></label>
      </div>
      <label class="ops-check-label u-mt-10"><input id="hw-nof16" type="checkbox" ${p.disable_fp16 ? 'checked' : ''}><span>Disable FP16 arithmetic (<code>GGML_VK_DISABLE_F16=1</code> — required for Kepler GPUs)</span></label>
      <label class="checkbox-label"><input id="hw-fa" type="checkbox" ${p.flash_attn ? 'checked' : ''}> Enable Flash Attention (disable for Kepler GT 740)</label>
      <p class="form-error" role="alert"></p>
      <div class="form-actions"><button type="submit" class="button primary">Save Profile</button></div>
    </form>`);
    form('ai-hw-form', async () => {
      await post('/api/ai-engine/hardware/profile', {
        profile: {
          id: $('#hw-id').value.trim(),
          name: $('#hw-name').value.trim(),
          description: $('#hw-desc').value.trim(),
          device: $('#hw-dev').value.trim(),
          gpu_layers: Number($('#hw-layers').value),
          threads: Number($('#hw-threads').value),
          context_size: Number($('#hw-ctx').value),
          batch_size: Number($('#hw-batch').value),
          ubatch_size: Number($('#hw-ubatch').value),
          flash_attn: $('#hw-fa').checked,
          disable_fp16: $('#hw-nof16').checked,
          temp_limit_c: Number($('#hw-temp').value)
        },
        apply_to_worker: $('#hw-worker').value || null
      });
      modal.close();
      notify('Hardware profile saved to /etc/cp-lgb/config.toml. Restart workers to apply changes.');
      await aiEngineHardware(generation);
    });
  });
}

// 4. WORKERS
async function aiEngineWorkers(id) {
  let d;
  try {
    d = await api('/api/ai-engine/workers');
  } catch (e) {
    const svc = await api('/api/ai-engine/service').catch(() => ({}));
    content.innerHTML = aiOfflineBanner(svc, e.message);
    bindAiOfflineBanner();
    return;
  }
  if (id !== generation) return;
  const workers = d.workers || [];

  content.innerHTML = `
    <div class="gpu-grid">
      ${workers.map(w => `
        <div class="card management-card u-m-0">
          <div class="toolbar">
            <div class="section-table-heading">
              <h2>${esc(w.name.toUpperCase())} Worker</h2>
              ${pill(w.state === 'standby' ? 'standby (on-demand)' : w.state, w.healthy && !w.busy ? 'green' : (w.state === 'busy' || w.state === 'standby') ? 'blue' : w.state === 'throttled' || w.state === 'crashed' ? 'red' : 'amber')}
            </div>
            <div class="row-actions">
              <button class="button secondary small ai-w-logs" data-name="${esc(w.name)}">Logs</button>
              <button class="icon-button ai-w-act" data-name="${esc(w.name)}" data-action="${w.healthy ? 'restart' : 'start'}" title="${w.healthy ? 'Restart' : 'Start'} worker">${icon(w.healthy ? 'refresh' : 'play')}</button>
              ${w.healthy || w.pid ? `<button class="icon-button danger ai-w-act" data-name="${esc(w.name)}" data-action="stop" title="Stop worker">${icon('stop')}</button>` : ''}
            </div>
          </div>
          <div class="card-pad">
            <div class="info-row"><span>Internal Endpoint</span><strong class="mono">${esc(w.url)}</strong></div>
            <div class="info-row"><span>Process PID / Restarts</span><strong>${w.pid || 'Stopped'} · ${w.restarts} restarts</strong></div>
            <div class="info-row"><span>Device &amp; Offload</span><strong>${esc(w.device)} (${w.gpu_layers} layers · ${w.threads}T)</strong></div>
            <div class="info-row"><span>Loaded Model</span><strong><code>${esc(w.loaded_model || 'None')}</code></strong></div>
            <div class="info-row"><span>Model Load Time</span><strong>${w.load_duration_ms ? (w.load_duration_ms / 1000).toFixed(2) + ' s' : 'N/A'}</strong></div>
            <div class="info-row"><span>Context / Batch / Micro-batch</span><strong>${w.context_size} / ${w.batch_size} / ${w.ubatch_size}</strong></div>
            <div class="info-row"><span>Slots Available</span><strong>${w.available_slots} / ${w.parallel_slots}</strong></div>
            <div class="info-row"><span>Completed / Failed Requests</span><strong>${w.requests} / ${w.failures}</strong></div>
            ${w.last_error ? `<div class="notice warning u-mt-10">${esc(w.last_error)}</div>` : ''}
          </div>
        </div>
      `).join('')}
    </div>
  `;

  $$('.ai-w-act').forEach(b => b.onclick = action(async () => {
    const name = b.dataset.name, act = b.dataset.action;
    if (!await confirmOperation(`${act[0].toUpperCase() + act.slice(1)} ${name} worker?`, `Executes isolated ${act} on the ${name} llama-server worker without stopping the gateway.`, act[0].toUpperCase() + act.slice(1))) return;
    notify(`Executing ${act} on ${name} worker…`);
    await post('/api/ai-engine/workers/action', {name, action: act, confirm: true});
    notify(`Worker ${name}: ${act} completed.`);
    await aiEngineWorkers(generation);
  }));
  $$('.ai-w-logs').forEach(b => b.onclick = action(async () => {
    const r = await api('/api/ai-engine/logs?source=' + encodeURIComponent(b.dataset.name) + '&limit=200');
    openModal(`${b.dataset.name.toUpperCase()} Worker Logs`, `<div class="modal-body"><pre class="ops-log-pre u-pre-tall">${esc(r.output || 'No worker log output yet.')}</pre></div>`);
  }));
}

// 5. API MANAGEMENT + PLAYGROUND
async function aiEngineApiManagement(id) {
  let keysData, aliasesData;
  try {
    [keysData, aliasesData] = await Promise.all([api('/api/ai-engine/keys'), api('/api/ai-engine/aliases')]);
  } catch (e) {
    const svc = await api('/api/ai-engine/service').catch(() => ({}));
    content.innerHTML = aiOfflineBanner(svc, e.message);
    bindAiOfflineBanner();
    return;
  }
  if (id !== generation) return;
  const keys = keysData.keys || [];
  const aliases = (aliasesData.aliases || []).filter(a => a.enabled);
  const originUrl = window.location.origin + '/api/ai-engine/v1';

  content.innerHTML = `
    <div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>Inference API Keys</h2><span class="count-inline">${keys.filter(k => !k.revoked).length} active</span>${pill(keysData.require_inference_key ? 'Auth Enforced' : 'Auth Optional', keysData.require_inference_key ? 'green' : 'amber')}</div>
        ${button('ai-key-create', 'Create API Key', 'plus', 'primary small')}
      </div>
      <div id="ai-key-once" class="card-pad" hidden></div>
      <div class="table-wrap">
        <table class="management-table">
          <thead><tr><th>NAME / PREFIX</th><th>SCOPES</th><th>RATE LIMIT</th><th>USAGE</th><th>EXPIRES</th><th class="actions-column">ACTIONS</th></tr></thead>
          <tbody>
            ${keys.map(k => `<tr>
              <td><strong>${esc(k.name)}</strong> ${k.revoked ? pill('Revoked', 'red') : pill('Active', 'green')}<small class="mono">${esc(k.prefix)}••••••••</small></td>
              <td>${k.scopes.map(s => `<span class="badge">${esc(s)}</span>`).join(' ')}</td>
              <td>${k.rate_limit_rpm} req/min</td>
              <td>${k.request_count} reqs<small>${k.total_tokens.toLocaleString()} tokens</small></td>
              <td>${k.expires_at ? esc(new Date(k.expires_at).toLocaleDateString()) : 'Never'}</td>
              <td class="actions-column"><div class="row-actions">
                ${!k.revoked ? `<button class="button secondary small ai-key-rotate" data-id="${esc(k.id)}">Rotate</button><button class="button danger small ai-key-revoke" data-id="${esc(k.id)}">Revoke</button>` : '<span class="muted tiny">Revoked</span>'}
              </div></td>
            </tr>`).join('') || `<tr><td colspan="6">${empty('No inference API keys yet', 'Create an API key to connect n8n, Open WebUI, ODS, or curl clients securely.', 'key')}</td></tr>`}
          </tbody>
        </table>
      </div>
      <div class="table-footer"><span>API keys are stored exclusively as SHA-256 hashes. Plaintext keys are displayed once at creation or rotation.</span></div>
    </div>

    <div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>Built-In Inference Playground</h2><span class="count-inline">OpenAI-compatible /v1/chat/completions</span></div>
        <button id="ai-pg-curl-copy" class="button secondary small" type="button">${icon('copy')}Copy curl Example</button>
      </div>
      <form id="ai-playground-form" class="card-pad">
        <div class="form-grid">
          <label>Model / Alias
            <select id="ai-pg-model">${aliases.map(a => `<option value="${esc(a.alias)}">${esc(a.alias)} (${esc(a.execution_mode)})</option>`).join('') || '<option value="cp-lgb">cp-lgb</option>'}</select>
          </label>
          <label>Max Tokens &amp; Streaming
            <div class="aie-form-row">
              <input id="ai-pg-max" type="number" min="8" max="2048" value="128">
              <label class="ops-check-label"><input id="ai-pg-stream" type="checkbox" checked><span>SSE Streaming</span></label>
            </div>
          </label>
          <label class="span-2">Prompt
            <textarea id="ai-pg-prompt" rows="3" placeholder="Ask CP-LGB something to test latency, streaming, and backend routing…" required>Explain why Vulkan FP32 mode helps legacy Kepler GPUs run local LLMs in 2 sentences.</textarea>
          </label>
        </div>
        <div class="form-actions u-mt-12">
          <button type="submit" class="button primary">${icon('play')}Run Inference</button>
        </div>
      </form>
      <div id="ai-pg-result" class="card-pad" hidden>
        <div id="ai-pg-meta" class="ops-pill-list u-mb-12"></div>
        <pre id="ai-pg-output" class="aie-pre-box"></pre>
      </div>
      <div class="card-pad">
        <small class="muted">Authenticated curl example:</small>
        <pre id="ai-pg-curl" class="aie-pre-box u-mt-6"></pre>
      </div>
    </div>
  `;

  const updateCurl = () => {
    const mod = $('#ai-pg-model')?.value || 'cp-lgb';
    const stream = $('#ai-pg-stream')?.checked;
    const cmd = `curl -N ${originUrl}/chat/completions \\\n  -H "Authorization: Bearer YOUR_CP_LGB_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${mod}","stream":${Boolean(stream)},"max_tokens":128,"messages":[{"role":"user","content":"Hello CP-LGB"}]}'`;
    if ($('#ai-pg-curl')) $('#ai-pg-curl').textContent = cmd;
  };
  updateCurl();
  $('#ai-pg-model').onchange = updateCurl;
  $('#ai-pg-stream').onchange = updateCurl;
  bind('ai-pg-curl-copy', async () => {
    await navigator.clipboard.writeText($('#ai-pg-curl').textContent);
    notify('Copied curl command to clipboard.');
  });

  bind('ai-key-create', () => {
    openModal('Create Inference API Key', `<form id="ai-key-form" class="modal-body">
      <label>Key Name<input id="ak-name" placeholder="e.g. n8n-automation or open-webui" required></label>
      <div class="form-grid">
        <label>Rate Limit (req/min)<input id="ak-rpm" type="number" min="0" max="10000" value="120"></label>
        <label>Expires In Days (blank = never)<input id="ak-exp" type="number" min="1" max="3650" placeholder="e.g. 90"></label>
      </div>
      <div class="ops-check-row u-mt-10">
        <label class="ops-check-label"><input id="ak-sc-inf" type="checkbox" checked><code>inference</code></label>
        <label class="ops-check-label"><input id="ak-sc-mod" type="checkbox" checked><code>models:read</code></label>
        <label class="ops-check-label"><input id="ak-sc-emb" type="checkbox"><code>embeddings</code></label>
      </div>
      <p class="form-error" role="alert"></p>
      <div class="form-actions"><button type="submit" class="button primary">Generate Key</button></div>
    </form>`);
    form('ai-key-form', async () => {
      const scopes = [];
      if ($('#ak-sc-inf').checked) scopes.push('inference');
      if ($('#ak-sc-mod').checked) scopes.push('models:read');
      if ($('#ak-sc-emb').checked) scopes.push('embeddings');
      const exp = $('#ak-exp').value.trim();
      const res = await post('/api/ai-engine/keys', {
        name: $('#ak-name').value.trim(),
        scopes,
        rate_limit_rpm: Number($('#ak-rpm').value || 120),
        expires_in_days: exp ? Number(exp) : null
      });
      modal.close();
      await aiEngineApiManagement(generation);
      const box = $('#ai-key-once');
      if (box) {
        box.hidden = false;
        box.innerHTML = `<div class="aie-key-reveal"><strong>Save this API key now — it will never be shown again:</strong><pre class="git-code-pre">${esc(res.plaintext_key)}</pre><div>${button('ai-copy-new-key', 'Copy API Key', 'copy', 'secondary small')}</div></div>`;
        bind('ai-copy-new-key', async () => { await navigator.clipboard.writeText(res.plaintext_key); notify('API key copied.'); });
      }
    });
  });

  $$('.ai-key-rotate').forEach(b => b.onclick = action(async () => {
    if (!await confirmOperation('Rotate API key?', 'Immediately invalidates the previous key secret and generates a replacement.', 'Rotate')) return;
    const res = await post('/api/ai-engine/keys/rotate', {id: b.dataset.id, confirm: true});
    await aiEngineApiManagement(generation);
    const box = $('#ai-key-once');
    if (box) {
      box.hidden = false;
      box.innerHTML = `<div class="aie-key-reveal"><strong>Rotated API key (shown once):</strong><pre class="git-code-pre">${esc(res.plaintext_key)}</pre></div>`;
    }
  }));
  $$('.ai-key-revoke').forEach(b => b.onclick = action(async () => {
    if (!await confirmOperation('Revoke API key?', 'Permanently revokes this inference key. Clients using it will immediately receive HTTP 401.', 'Revoke')) return;
    await post('/api/ai-engine/keys/revoke', {id: b.dataset.id, confirm: true});
    notify('API key revoked.');
    await aiEngineApiManagement(generation);
  }));

  form('ai-playground-form', async () => {
    const model = $('#ai-pg-model').value;
    const max_tokens = Number($('#ai-pg-max').value || 128);
    const stream = $('#ai-pg-stream').checked;
    const prompt = $('#ai-pg-prompt').value;
    const resBox = $('#ai-pg-result'), metaEl = $('#ai-pg-meta'), outEl = $('#ai-pg-output');
    resBox.hidden = false;
    metaEl.innerHTML = pill('Running inference…', 'blue');
    outEl.textContent = '';

    const t0 = performance.now();
    let ttft = null, chunks = 0;
    const r = await fetch('/api/ai-engine/playground', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {'Content-Type': 'application/json', 'X-Panel-Intent': 'manage'},
      body: JSON.stringify({model, stream, max_tokens, messages: [{role: 'user', content: prompt}]})
    });
    const backend = r.headers.get('x-cp-lgb-backend') || 'unknown';
    const fallback = r.headers.get('x-cp-lgb-fallback') === 'true';

    if (!r.ok) {
      const errText = await r.text();
      metaEl.innerHTML = pill('Error HTTP ' + r.status, 'red');
      outEl.textContent = errText;
      return;
    }

    if (stream && r.body) {
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        buf += dec.decode(value, {stream: true});
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload);
            const delta = parsed.choices?.[0]?.delta?.content || '';
            if (delta) {
              if (ttft === null) ttft = performance.now() - t0;
              chunks++;
              outEl.textContent += delta;
            }
          } catch {}
        }
      }
      const totalMs = performance.now() - t0;
      const tps = chunks > 1 ? (chunks / (totalMs / 1000)).toFixed(1) : 'N/A';
      metaEl.innerHTML = `${pill('Backend: ' + backend.toUpperCase(), 'green')} ${fallback ? pill('Fallback Used', 'amber') : ''} ${pill('TTFT: ' + (ttft ? Math.round(ttft) + ' ms' : 'N/A'), 'blue')} ${pill('Total: ' + Math.round(totalMs) + ' ms', '')} ${pill('~' + tps + ' tok/s', 'blue')}`;
    } else {
      const data = await r.json();
      const totalMs = performance.now() - t0;
      const text = data.choices?.[0]?.message?.content || JSON.stringify(data, null, 2);
      const usage = data.usage || {};
      const tps = data.timings?.predicted_per_second ? data.timings.predicted_per_second.toFixed(1) : 'N/A';
      outEl.textContent = text;
      metaEl.innerHTML = `${pill('Backend: ' + backend.toUpperCase(), 'green')} ${fallback ? pill('Fallback Used', 'amber') : ''} ${pill('Latency: ' + Math.round(totalMs) + ' ms', 'blue')} ${pill('Tokens: ' + (usage.prompt_tokens || 0) + ' in / ' + (usage.completion_tokens || 0) + ' out', '')} ${pill(tps + ' tok/s', 'blue')}`;
    }
  });
}

// 6. API MAPPING
async function aiEngineApiMapping(id) {
  let d, modData;
  try {
    [d, modData] = await Promise.all([api('/api/ai-engine/aliases'), api('/api/ai-engine/models')]);
  } catch (e) {
    const svc = await api('/api/ai-engine/service').catch(() => ({}));
    content.innerHTML = aiOfflineBanner(svc, e.message);
    bindAiOfflineBanner();
    return;
  }
  if (id !== generation) return;
  const aliases = d.aliases || [];
  const modes = d.supported_modes || [];
  const models = modData.models || [];
  const hints = d.networkHints || {};
  const reachableUrl = hints.panelAuthenticatedBridge || (window.location.origin + '/api/ai-engine/v1');

  content.innerHTML = `
    <div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>Model Alias &amp; Execution Mapping</h2><span class="count-inline">${aliases.length} aliases</span></div>
        ${button('ai-alias-new', 'Create Alias', 'plus', 'primary small')}
      </div>
      <div class="table-wrap">
        <table class="management-table">
          <thead><tr><th>EXTERNAL ALIAS</th><th>LOCAL GGUF MODEL</th><th>EXECUTION MODE</th><th>FALLBACK</th><th>CLIENT PRESET</th><th class="actions-column">ACTIONS</th></tr></thead>
          <tbody>
            ${aliases.map(a => `<tr>
              <td><strong><code>${esc(a.alias)}</code></strong><small>${esc(a.description || 'Custom mapping')}</small></td>
              <td><code>${esc(a.model_file)}</code></td>
              <td>${pill(a.execution_mode, a.execution_mode === 'COMPATIBILITY' || a.execution_mode === 'GPU' ? 'amber' : 'blue')}</td>
              <td><span class="badge">${esc(a.fallback_policy)}</span></td>
              <td><span class="badge">${esc(a.client_preset)}</span></td>
              <td class="actions-column"><div class="row-actions">
                <button class="button secondary small ai-alias-test" data-alias="${esc(a.alias)}">Test</button>
                <button class="icon-button danger ai-alias-del" data-alias="${esc(a.alias)}" title="Delete alias">${icon('trash')}</button>
              </div></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div id="ai-alias-test-out" class="card-pad" hidden></div>
    </div>

    <div class="overview-chart-grid">
      <div class="card management-card">
        <div class="card-header"><div><h2>Execution Mode Support Matrix</h2><p>Unsupported modes are refused rather than advertised as operational</p></div></div>
        <div class="table-wrap">
          <table class="management-table">
            <thead><tr><th>MODE</th><th>STATUS</th><th>DETAILS</th></tr></thead>
            <tbody>
              ${modes.map(m => `<tr><td><strong>${esc(m.mode)}</strong></td><td>${pill(m.supported ? 'Operational' : 'Unsupported', m.supported ? 'green' : 'amber')}</td><td><small>${esc(m.reason)}</small></td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card management-card">
        <div class="card-header"><div><h2>Client Integration Endpoints (Docker / n8n / Open WebUI / ODS)</h2><p>Authenticated reachable endpoints — never container-local localhost</p></div></div>
        <div class="card-pad">
          <div class="info-row"><span>Authenticated Panel Endpoint (HTTPS / Remote / Docker)</span><strong class="mono">${esc(reachableUrl)}</strong></div>
          <div class="info-row"><span>Host Loopback Direct</span><strong class="mono">${esc(hints.localhost || 'http://127.0.0.1:17400/v1')}</strong></div>
          <div class="info-row"><span>Docker Bridge Direct (if enabled in Settings)</span><strong class="mono">${esc(hints.dockerBridgeDirect || 'http://172.17.0.1:17400/v1')}</strong></div>
          <details class="u-mt-12"><summary>n8n OpenAI Credentials Config</summary><pre class="git-code-pre">Base URL: ${esc(reachableUrl)}
API Key:  cp_lgb_... (created under API Management)
Model:    ${esc(aliases[0]?.alias || 'cp-lgb')}</pre></details>
          <details class="u-mt-8"><summary>Open WebUI Docker Environment</summary><pre class="git-code-pre">OPENAI_API_BASE_URL=${esc(reachableUrl)}
OPENAI_API_KEY=cp_lgb_...</pre></details>
          <details class="u-mt-8"><summary>ODS / OpenAI SDK Client</summary><pre class="git-code-pre">base_url="${esc(reachableUrl)}"
api_key="cp_lgb_..."
model="${esc(aliases[0]?.alias || 'cp-lgb')}"</pre></details>
        </div>
      </div>
    </div>
  `;

  bind('ai-alias-new', () => {
    const supportedOnly = modes.filter(m => m.supported);
    openModal('Create / Update Model Alias', `<form id="ai-alias-form" class="modal-body">
      <div class="form-grid">
        <label>External Model Name (Alias)<input id="al-name" placeholder="e.g. gpt-4o-mini or n8n-assistant" required></label>
        <label>Target Local GGUF Model
          <select id="al-model">${models.map(m => `<option value="${esc(m.filename)}">${esc(m.filename)}</option>`).join('') || '<option value="qwen2.5-1.5b-instruct-q4_k_m.gguf">qwen2.5-1.5b-instruct-q4_k_m.gguf</option>'}</select>
        </label>
        <label>Execution Mode
          <select id="al-mode">${supportedOnly.map(m => `<option value="${esc(m.mode)}">${esc(m.mode)}</option>`).join('')}</select>
        </label>
        <label>Fallback Policy
          <select id="al-fb"><option value="fallback_to_cpu">Fallback to CPU</option><option value="queue_wait">Queue Wait</option><option value="fail_fast">Fail Fast</option></select>
        </label>
        <label>Client Preset
          <select id="al-preset"><option value="general">General OpenAI Client</option><option value="n8n">n8n Workflow</option><option value="openwebui">Open WebUI</option><option value="ods">ODS</option></select>
        </label>
        <label>Description<input id="al-desc" placeholder="Optional note"></label>
      </div>
      <p class="form-error" role="alert"></p>
      <div class="form-actions"><button type="submit" class="button primary">Save Alias</button></div>
    </form>`);
    form('ai-alias-form', async () => {
      await post('/api/ai-engine/aliases', {
        alias: $('#al-name').value.trim(),
        model_file: $('#al-model').value,
        execution_mode: $('#al-mode').value,
        fallback_policy: $('#al-fb').value,
        client_preset: $('#al-preset').value,
        description: $('#al-desc').value.trim(),
        enabled: true
      });
      modal.close();
      notify('Model alias saved.');
      await aiEngineApiMapping(generation);
    });
  });

  $$('.ai-alias-test').forEach(b => b.onclick = action(async () => {
    const out = $('#ai-alias-test-out');
    out.hidden = false;
    out.innerHTML = notice(`Testing alias ${b.dataset.alias}…`);
    const r = await post('/api/ai-engine/aliases/test', {alias: b.dataset.alias});
    out.innerHTML = `<div class="notice ${r.ok ? 'success' : 'warning'}"><strong>${r.ok ? 'Connection OK' : 'Failed'}:</strong> <code>${esc(r.alias)}</code> → Worker <strong>${esc(r.worker)}</strong> (${r.latency_ms} ms${r.used_fallback ? ', fallback used' : ''}) · Reply: "${esc(r.preview)}"</div>`;
  }));

  $$('.ai-alias-del').forEach(b => b.onclick = action(async () => {
    if (!await confirmOperation('Delete alias?', `Remove external alias ${b.dataset.alias}?`, 'Delete')) return;
    await post('/api/ai-engine/aliases/delete', {alias: b.dataset.alias});
    notify('Alias deleted.');
    await aiEngineApiMapping(generation);
  }));
}

// 7. PERFORMANCE BENCHMARKING
async function aiEnginePerformance(id) {
  let d, modData;
  try {
    [d, modData] = await Promise.all([api('/api/ai-engine/benchmarks'), api('/api/ai-engine/models')]);
  } catch (e) {
    const svc = await api('/api/ai-engine/service').catch(() => ({}));
    content.innerHTML = aiOfflineBanner(svc, e.message);
    bindAiOfflineBanner();
    return;
  }
  if (id !== generation) return;
  const runs = d.runs || [];
  const latest = runs[0] || null;
  const models = modData.models || [];

  content.innerHTML = `
    <div class="system-status-strip">
      <div><span>Benchmark Engine</span><strong><code>llama-bench</code> (Vulkan + AVX2)</strong></div>
      <div><span>Scheduler Recommendation</span><strong>${pill(d.recommended_worker ? 'Prefer ' + d.recommended_worker.toUpperCase() : 'Run Benchmark First', d.recommended_worker ? 'green' : 'blue')}</strong></div>
      <div><span>Recorded Runs</span><strong>${runs.length}</strong></div>
      <div><span>Status</span><strong>${pill(d.running ? 'Running…' : 'Idle', d.running ? 'amber' : 'green')}</strong></div>
    </div>

    ${latest ? `<div class="notice success u-mb-16"><strong>Evidence-Based Scheduler Recommendation (${esc(latest.model)}):</strong> ${esc(latest.recommendation_reason)}</div>` : ''}

    <div class="card management-card">
      <div class="card-header"><div><h2>Run Controlled Hardware Benchmark</h2><p>Compares CPU-only sequential, CPU-only concurrent, and CPU+GPU concurrent execution using measured llama-bench runs</p></div></div>
      <form id="ai-bench-form" class="card-pad">
        <div class="form-grid">
          <label>Model<select id="bn-model">${models.map(m => `<option value="${esc(m.filename)}">${esc(m.filename)}</option>`).join('') || '<option value="qwen2.5-1.5b-instruct-q4_k_m.gguf">qwen2.5-1.5b-instruct-q4_k_m.gguf</option>'}</select></label>
          <label>Benchmark Suite
            <select id="bn-mode">
              <option value="compare_all">Full Comparison (CPU Seq vs CPU Conc vs CPU+GPU Conc)</option>
              <option value="cpu">CPU-Only Sequential</option>
              <option value="gpu">GPU Vulkan Compatibility Only</option>
              <option value="hybrid">Hybrid Partial Offload</option>
            </select>
          </label>
          <label>Prompt Tokens (-p)<input id="bn-prompt" type="number" min="16" max="4096" value="128"></label>
          <label>Generated Tokens (-n)<input id="bn-gen" type="number" min="16" max="1024" value="64"></label>
          <label>Repetitions (-r)<input id="bn-reps" type="number" min="1" max="10" value="2"></label>
          <label>CPU Threads / GPU Layers<div class="u-flex"><input id="bn-threads" type="number" min="1" max="64" value="8"><input id="bn-layers" type="number" min="0" max="200" value="99"></div></label>
          <label>Batch Size (-b)<input id="bn-batch" type="number" min="16" max="2048" value="128"></label>
          <label>Micro-batch (-ub)<input id="bn-ubatch" type="number" min="16" max="2048" value="128"></label>
        </div>
        <label class="ops-check-label u-mt-10"><input id="bn-force" type="checkbox"><span>Allow running even while active inference requests are in flight</span></label>
        <p class="form-error" role="alert"></p>
        <div class="form-actions u-mt-12"><button type="submit" class="button primary" ${d.running ? 'disabled' : ''}>${icon('play')}Execute Benchmark</button></div>
      </form>
    </div>

    ${latest ? `<div class="card management-card">
      <div class="toolbar"><div class="section-table-heading"><h2>Latest Measured Comparison · ${esc(latest.model)}</h2><span class="count-inline">${esc(new Date(latest.timestamp).toLocaleString())}</span></div></div>
      <div class="table-wrap"><table class="management-table"><thead><tr><th>EXECUTION MODE</th><th>PROMPT (tok/s)</th><th>GENERATION (tok/s)</th><th>DURATION</th><th>PARAMETERS</th></tr></thead><tbody>
        ${latest.cases.map(c => `<tr><td><strong>${esc(c.label)}</strong></td><td>${aiFmtNum(c.prompt_tps, ' tok/s', 2)}</td><td><strong>${aiFmtNum(c.gen_tps, ' tok/s', 2)}</strong></td><td>${(c.duration_ms / 1000).toFixed(1)}s</td><td><small>${esc(c.notes)}</small></td></tr>`).join('')}
      </tbody></table></div>
    </div>` : ''}
  `;

  form('ai-bench-form', async () => {
    if (!await confirmOperation('Start hardware benchmark?', 'Runs llama-bench locally on CPU/Vulkan GPU. May take 30–120 seconds depending on repetitions.', 'Run Benchmark')) return;
    notify('Running llama-bench comparison… please wait.');
    await post('/api/ai-engine/benchmarks', {
      model: $('#bn-model').value,
      mode: $('#bn-mode').value,
      n_prompt: Number($('#bn-prompt').value),
      n_gen: Number($('#bn-gen').value),
      repetitions: Number($('#bn-reps').value),
      threads: Number($('#bn-threads').value),
      gpu_layers: Number($('#bn-layers').value),
      batch_size: Number($('#bn-batch').value),
      ubatch_size: Number($('#bn-ubatch').value),
      force: $('#bn-force').checked,
      confirm: true
    });
    notify('Benchmark finished and scheduler recommendation updated.');
    await aiEnginePerformance(generation);
  });
}

// 8. MONITORING
async function aiEngineMonitoring(id) {
  const draw = async () => {
    let d;
    try {
      d = await api('/api/ai-engine/monitoring?limit=180');
    } catch (e) {
      const svc = await api('/api/ai-engine/service').catch(() => ({}));
      content.innerHTML = aiOfflineBanner(svc, e.message);
      bindAiOfflineBanner();
      return;
    }
    if (id !== generation || view !== 'ai-engine' || aiEngineTab !== 'monitoring') return;
    const s = d.summary || {};
    const hist = d.history || [];

    content.innerHTML = `
      <div class="system-status-strip">
        <div><span>Sampling Interval</span><strong>${d.monitoring?.sample_interval_secs || 5}s (bounded ${d.monitoring?.history_retention_samples || 720} pts)</strong></div>
        <div><span>Latency P50 / P95 / P99</span><strong>${aiFmtNum(s.latency_p50_ms, 'ms', 0)} / ${aiFmtNum(s.latency_p95_ms, 'ms', 0)} / ${aiFmtNum(s.latency_p99_ms, 'ms', 0)}</strong></div>
        <div><span>Avg TTFT / Gen tok/s</span><strong>${aiFmtNum(s.avg_ttft_ms, 'ms', 0)} / ${aiFmtNum(s.avg_gen_tps, ' tok/s', 1)}</strong></div>
        <div><span>Thermal Policy</span><strong>${esc(d.thermal?.throttle_action || 'fallback_cpu')} @ ${d.thermal?.throttle_temp_c || 85}°C</strong></div>
      </div>

      <div class="card management-card">
        <div class="card-header">
          <div><h2>Live Resource &amp; Thermal Telemetry</h2><p>0–100 scale · Real 5s sampled history persisted across restarts</p></div>
          <div class="legend"><span><i></i>CPU %</span><span><i class="ram"></i>RAM %</span><span><i class="gpu-temp"></i>GPU °C</span><span><i class="gpu-mem"></i>VRAM %</span></div>
        </div>
        <div class="chart-container" id="ai-mon-chart">${aiHistoryChart(hist)}</div>
      </div>

      <div class="card management-card">
        <div class="toolbar">
          <div class="section-table-heading"><h2>Prometheus Metrics Exposition (<code>/metrics</code>)</h2></div>
          ${button('ai-prom-load', 'Load Live /metrics', 'refresh', 'primary small')}
        </div>
        <div class="card-pad">
          <pre id="ai-prom-out" class="ops-log-pre">Click "Load Live /metrics" to inspect raw Prometheus gauges and counters.</pre>
        </div>
      </div>
    `;
    bind('ai-prom-load', async () => {
      const r = await fetch('/api/ai-engine/prometheus', {credentials: 'same-origin'});
      $('#ai-prom-out').textContent = await r.text();
    });
  };
  await draw();
  if (id === generation) {
    window.__cpVisibilityRefresh = () => { if (id === generation) draw().catch(() => {}); };
    poll = setInterval(() => { if (!document.hidden) draw().catch(() => {}); }, 5000);
  }
}

// 9. SERVICES
async function aiEngineServices(id) {
  const s = await api('/api/ai-engine/service');
  if (id !== generation) return;

  content.innerHTML = `
    <div class="system-status-strip">
      <div><span>Systemd Unit</span><strong><code>${esc(s.unit)}</code></strong></div>
      <div><span>Active State</span><strong>${pill(s.activeState + ' (' + s.subState + ')', s.active ? 'green' : 'amber')}</strong></div>
      <div><span>Boot Startup</span><strong>${pill(s.enabled ? 'Enabled on Boot' : 'Disabled on Boot', s.enabled ? 'green' : 'amber')}</strong></div>
      <div><span>Gateway Health</span><strong>${pill(s.gatewayHealthy ? 'Healthy (200 OK)' : 'Unavailable', s.gatewayHealthy ? 'green' : 'amber')}</strong></div>
    </div>

    <div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>Systemd Lifecycle Controls</h2><span class="count-inline">Restricted cp-lgb.service controller</span></div>
        <div class="row-actions">
          ${!s.installed ? button('ai-svc-install', 'Install CP-LGB Service', 'plus', 'primary') : `
            ${!s.active ? button('ai-svc-start', 'Start', 'play', 'primary') : ''}
            ${s.active ? button('ai-svc-restart', 'Restart', 'refresh', 'secondary') : ''}
            ${s.active ? button('ai-svc-stop', 'Stop', 'stop', 'danger') : ''}
            ${s.enabled ? button('ai-svc-disable', 'Disable Boot', 'lock', 'secondary') : button('ai-svc-enable', 'Enable Boot', 'check', 'secondary')}
          `}
        </div>
      </div>
      <div class="card-pad">
        <div class="info-row"><span>Binary Installed</span><strong>${s.binaryInstalled ? pill('/opt/cp-lgb/bin/cp-lgb', 'green') : pill('Missing', 'amber')}</strong></div>
        <div class="info-row"><span>Configuration File</span><strong>${s.configExists ? pill('/etc/cp-lgb/config.toml', 'green') : pill('Missing', 'amber')}</strong></div>
        <div class="info-row"><span>Main PID</span><strong>${s.mainPid || 'Not running'}</strong></div>
        <div class="info-row"><span>Memory Footprint</span><strong>${s.memoryMiB !== null ? s.memoryMiB + ' MiB' : 'N/A'}</strong></div>
        <div class="info-row"><span>Started At</span><strong>${esc(s.startedAt || 'N/A')}</strong></div>
        <div class="info-row"><span>Cold-Boot GPU Prep</span><strong><code>ExecStartPre=+/opt/cp-lgb/bin/cp-lgb-boot-prep.sh</code> (initializes NVIDIA nodes before privilege drop)</strong></div>
        <div class="info-row"><span>Child Isolation Policy</span><strong><code>KillMode=control-group</code> (terminates all llama-server workers cleanly on stop)</strong></div>
      </div>
    </div>

    ${(() => {
      const bv = s.bootVerification;
      if (!bv) return `<div class="card management-card"><div class="toolbar"><div class="section-table-heading"><h2>Boot Startup Verification</h2><span class="count-inline">cp-lgb-boot-verify.service</span></div></div><div class="card-pad"><p class="muted">No boot verification report recorded yet. Install or restart the service to generate <code>/var/lib/cp-lgb/boot-verify.json</code>.</p></div></div>`;
      const badge = bv.passed && bv.currentBootMatched
        ? pill('Verified on Current Boot', 'green')
        : bv.passed
          ? pill('Passed (Prior Boot)', 'blue')
          : pill('Attention Required', 'amber');
      const workersSummary = (bv.workers || []).map(w => `${w.name}: ${w.state}`).join(' · ') || 'N/A';
      return `<div class="card management-card">
        <div class="toolbar">
          <div class="section-table-heading"><h2>Boot Startup Verification</h2><span class="count-inline">cp-lgb-boot-verify.service</span></div>
          ${badge}
        </div>
        <div class="card-pad">
          <div class="info-row"><span>Verified At</span><strong>${esc(new Date(bv.verified_at).toLocaleString())}</strong></div>
          <div class="info-row"><span>Kernel Boot ID</span><strong><code>${esc((bv.boot_id || '').slice(0, 18))}…</code> ${bv.currentBootMatched ? pill('Matches Current Boot', 'green') : pill('Differs', 'amber')}</strong></div>
          <div class="info-row"><span>Workers Verified</span><strong>${esc(workersSummary)}</strong></div>
          <div class="info-row"><span>Worker Isolation</span><strong>${bv.loopback_only ? pill('Loopback Only (127.0.0.1)', 'green') : pill('Check Listeners', 'amber')}</strong></div>
          <div class="info-row"><span>GPU Device Nodes</span><strong>/dev/nvidia0: ${bv.gpu_nodes?.nvidia0 ? 'Present' : 'N/A'} · /dev/dri/renderD128: ${bv.gpu_nodes?.dri_render ? 'Present' : 'N/A'}</strong></div>
        </div>
      </div>`;
    })()}
  `;

  bind('ai-svc-install', async () => {
    if (!await confirmOperation('Install cp-lgb.service?', 'Installs /opt/cp-lgb/bin/cp-lgb, writes /etc/cp-lgb/config.toml if missing, enables automatic boot startup, and starts the engine.', 'Install')) return;
    watch(await post('/api/ai-engine/install', {confirm: true}), null, () => aiEngineServices(generation));
  });
  for (const act of ['start', 'stop', 'restart', 'enable', 'disable']) {
    bind('ai-svc-' + act, async () => {
      if (!await confirmOperation(`${act[0].toUpperCase() + act.slice(1)} cp-lgb.service?`, `Execute scoped systemctl ${act} on cp-lgb.service.`, act[0].toUpperCase() + act.slice(1))) return;
      await post('/api/ai-engine/service', {action: act, confirm: true});
      notify(`Service action '${act}' completed.`);
      await aiEngineServices(generation);
    });
  }
}

// 10. LOGS
async function aiEngineLogs(id) {
  content.innerHTML = `
    <div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>CP-LGB Logs &amp; Audit Trail</h2><span class="count-inline">Secrets redacted · Prompt logging disabled</span></div>
        <div class="row-actions">
          <select id="ai-log-source" class="filters-select" aria-label="Log source">
            <option value="systemd">systemd journal (cp-lgb.service)</option>
            <option value="gateway">Gateway log</option>
            <option value="cpu">CPU Worker log</option>
            <option value="gpu">GPU Worker log</option>
            <option value="hybrid">Hybrid Worker log</option>
            <option value="events">Live Gateway Events</option>
            <option value="audit">Management Audit Trail</option>
          </select>
          <select id="ai-log-lines" class="filters-select" aria-label="Line count">
            <option value="100">100 lines</option>
            <option value="250" selected>250 lines</option>
            <option value="500">500 lines</option>
          </select>
          ${button('ai-log-refresh', 'Refresh', 'refresh', 'primary small')}
        </div>
      </div>
      <div class="card-pad">
        <pre id="ai-log-output" class="ops-log-pre u-pre-tall">Loading logs…</pre>
      </div>
    </div>
  `;
  const load = async () => {
    const src = $('#ai-log-source').value;
    const lim = $('#ai-log-lines').value;
    try {
      const r = await api(`/api/ai-engine/logs?source=${encodeURIComponent(src)}&limit=${lim}`);
      if (src === 'audit') {
        const lines = (r.events || []).map(e => `${e.timestamp} [${e.status.toUpperCase()}] ${e.actor} ${e.action} (${e.target}) — ${e.detail}`);
        $('#ai-log-output').textContent = lines.join('\n') || 'No audit entries recorded yet.';
      } else {
        $('#ai-log-output').textContent = r.output || r.error || 'No log lines available.';
      }
    } catch (e) {
      $('#ai-log-output').textContent = 'Unable to fetch logs: ' + e.message;
    }
  };
  $('#ai-log-source').onchange = action(load);
  $('#ai-log-lines').onchange = action(load);
  bind('ai-log-refresh', load);
  await load();
}

// 11. SETTINGS
async function aiEngineSettings(id) {
  const d = await api('/api/ai-engine/config');
  if (id !== generation) return;

  content.innerHTML = `
    <div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>Engine Configuration (<code>${esc(d.path || '/etc/cp-lgb/config.toml')}</code>)</h2>${d.offline ? pill('Offline Read-Only Preview', 'amber') : pill('Live Config', 'green')}</div>
        <div class="row-actions">
          ${d.has_backup && !d.offline ? button('ai-cfg-rollback', 'Rollback Previous Config', 'refresh', 'secondary small') : ''}
        </div>
      </div>
      <form id="ai-cfg-form" class="card-pad">
        <label>TOML Configuration (validated &amp; written atomically with backup)
          <textarea id="ai-cfg-toml" rows="24" spellcheck="false" class="mono" ${d.offline ? 'readonly' : ''}>${esc(d.toml || '')}</textarea>
        </label>
        <p class="field-help">Bind host remains restricted to localhost by default. Changes are strictly validated before atomic rename, preserving the previous working configuration in <code>config.toml.bak</code>.</p>
        <p class="form-error" role="alert"></p>
        <div class="form-actions u-mt-12">
          <button type="submit" class="button primary" ${d.offline ? 'disabled' : ''}>${icon('check')}Validate &amp; Save Configuration</button>
        </div>
      </form>
    </div>
  `;

  form('ai-cfg-form', async () => {
    if (!await confirmOperation('Save CP-LGB configuration?', 'Validates TOML syntax and safety constraints, backs up the existing file, and writes atomically.', 'Save Config')) return;
    await post('/api/ai-engine/config', {toml: $('#ai-cfg-toml').value, confirm: true});
    notify('Configuration validated and saved. Restart cp-lgb.service under Services to apply worker changes.');
    await aiEngineSettings(generation);
  });
  bind('ai-cfg-rollback', async () => {
    if (!await confirmOperation('Rollback configuration?', 'Restores /etc/cp-lgb/config.toml from the previous verified backup.', 'Rollback')) return;
    await post('/api/ai-engine/config/rollback', {confirm: true});
    notify('Previous configuration restored.');
    await aiEngineSettings(generation);
  });
}

// 12. UPDATES
async function aiEngineUpdates(id) {
  const v = await api('/api/ai-engine/updates');
  if (id !== generation) return;

  content.innerHTML = `
    <div class="system-status-strip">
      <div><span>Installed Binary</span><strong>${v.installed ? pill('v' + (v.liveVersion || v.sourceVersion), 'green') : pill('Not Installed', 'amber')}</strong></div>
      <div><span>Source Version</span><strong><code>v${esc(v.sourceVersion)}</code></strong></div>
      <div><span>Rollback Snapshot</span><strong>${v.previousBinaryAvailable ? pill('Previous Binary Ready', 'green') : pill('None Yet', '')}</strong></div>
      <div><span>NVIDIA Driver Policy</span><strong>${pill((v.nvidiaDriverVersion || '470.256.02') + ' · Protected', 'blue')}</strong></div>
    </div>

    ${notice(v.driverPolicy, '')}

    <div class="card management-card u-mt-16">
      <div class="toolbar">
        <div class="section-table-heading"><h2>Build Verification, Staged Upgrade &amp; Rollback</h2></div>
        <div class="row-actions">
          ${v.previousBinaryAvailable ? button('ai-upd-rollback', 'Rollback Previous Binary', 'refresh', 'secondary') : ''}
          ${button('ai-upd-upgrade', 'Run Staged Build, Test & Upgrade', 'download', 'primary')}
        </div>
      </div>
      <div class="card-pad">
        <div class="info-row"><span>Rust Source Directory</span><strong class="mono">${esc(v.sourceDir)}</strong></div>
        <div class="info-row"><span>Installed Binary Path</span><strong class="mono">${esc(v.binaryPath)}</strong></div>
        <div class="info-row"><span>Active Binary SHA-256</span><strong class="mono">${esc(v.binarySha256 || 'Not installed')}</strong></div>
        <div class="info-row"><span>Previous Binary SHA-256</span><strong class="mono">${esc(v.previousBinarySha256 || 'N/A')}</strong></div>
        <div class="info-row"><span>llama.cpp Source Commit</span><strong class="mono">${esc(v.llamaCppCommit || 'N/A')}</strong></div>
      </div>
      <div class="table-footer"><span>Staged upgrades compile in /opt/cp-lgb/staging, run cargo test, preserve the prior binary &amp; config, and auto-rollback if /health fails.</span></div>
    </div>
  `;

  bind('ai-upd-upgrade', async () => {
    if (!await confirmOperation('Run staged CP-LGB upgrade?', 'Stages source, runs Rust unit tests, builds release binary, swaps atomically, and auto-rolls back if /health fails. Legacy NVIDIA drivers are never modified.', 'Run Upgrade')) return;
    watch(await post('/api/ai-engine/updates/upgrade', {confirm: true}), null, () => aiEngineUpdates(generation));
  });
  bind('ai-upd-rollback', async () => {
    if (!await confirmOperation('Rollback CP-LGB binary?', 'Restores /opt/cp-lgb/bin/cp-lgb.previous and restarts cp-lgb.service.', 'Rollback')) return;
    watch(await post('/api/ai-engine/updates/rollback', {restoreConfig: false, confirm: true}), null, () => aiEngineUpdates(generation));
  });
}

// 13. KNOWLEDGE BASE (LOCAL RAG — UBUNTU, KALI, OWASP & CUSTOM DOCS)
async function aiEngineKnowledge(id) {
  const kb = await api('/api/ai-engine/knowledge');
  if (id !== generation) return;
  const cats = kb.categories || [];
  const recent = kb.recentDocuments || [];

  content.innerHTML = `
    <div class="system-status-strip">
      <div><span>Indexed Documents</span><strong>${(kb.totalDocuments || 0).toLocaleString()}</strong></div>
      <div><span>Searchable Chunks (FTS5 BM25)</span><strong>${(kb.totalChunks || 0).toLocaleString()}</strong></div>
      <div><span>Index Size</span><strong>${aiFmtBytes(kb.dbSizeBytes)}</strong></div>
      <div><span>RAG Search Engine</span><strong>${pill('SQLite FTS5 · <5ms', 'green')}</strong></div>
    </div>

    <div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>Knowledge Sources</h2><span class="count-inline"><code>${esc(kb.knowledgeDir)}</code></span></div>
        <div class="row-actions">
          ${button('ai-kb-add', 'Add Learning Material', 'plus', 'primary small')}
          ${button('ai-kb-sync', 'Sync Folder Now', 'refresh', 'secondary small')}
        </div>
      </div>
      <div class="table-wrap">
        <table class="management-table">
          <thead><tr><th>CATEGORY</th><th>DOCUMENTS</th><th>INDEXED CHUNKS</th><th>HOW TO ADD MORE</th></tr></thead>
          <tbody>
            ${cats.length ? cats.map(c => `<tr>
              <td><strong>${esc(c.category)}</strong></td>
              <td>${Number(c.documents).toLocaleString()}</td>
              <td>${Number(c.chunks).toLocaleString()}</td>
              <td><code>${esc(kb.knowledgeDir)}/${esc(c.category)}/</code></td>
            </tr>`).join('') : '<tr><td colspan="4" class="u-empty-cell">No documents indexed yet. Click "Sync Folder Now".</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="table-footer"><span>Drop .md, .txt, .pdf, .sh, .conf, .json, or .yaml files into <code>${esc(kb.knowledgeDir)}/custom/</code> (or via CP-Panel FTP) and sync — AI Copilot &amp; Workbench retrieve matching docs automatically.</span></div>
    </div>

    <div class="card management-card">
      <div class="card-header"><div><h2>Live Knowledge Search Test</h2><p>Verify exact Ubuntu, Kali Linux, OWASP, or custom document retrieval latency</p></div></div>
      <form id="ai-kb-search-form" class="card-pad">
        <div class="aie-form-row">
          <input id="kb-q" class="u-flex-1" placeholder="e.g. nmap stealth scan flags, ffuf directory fuzzing, ufw allow port, libssl-dev" required>
          <select id="kb-cat" class="filters-select"><option value="">All Categories</option>${cats.map(c => `<option value="${esc(c.category)}">${esc(c.category)}</option>`).join('')}</select>
          <button type="submit" class="button primary">${icon('search')}Search</button>
        </div>
        <div id="kb-results" class="u-mt-14"></div>
      </form>
    </div>

    ${recent.length ? `<div class="card management-card">
      <div class="toolbar"><div class="section-table-heading"><h2>Recently Indexed Materials</h2></div></div>
      <div class="table-wrap"><table class="management-table"><thead><tr><th>TITLE</th><th>CATEGORY</th><th>PATH</th><th>CHUNKS</th></tr></thead><tbody>
        ${recent.map(r => `<tr><td><strong>${esc(r.title)}</strong></td><td>${pill(r.category, 'blue')}</td><td><code>${esc(r.path)}</code></td><td>${r.chunk_count}</td></tr>`).join('')}
      </tbody></table></div>
    </div>` : ''}
  `;

  bind('ai-kb-sync', async () => {
    notify('Indexing knowledge folder…');
    const r = await post('/api/ai-engine/knowledge/sync', {force: false});
    const sr = r.syncResult || {};
    notify(`Knowledge synced in ${sr.durationMs || 0}ms (+${sr.addedOrUpdated || 0} updated, ${sr.skipped || 0} unchanged, -${sr.removed || 0} removed).`);
    await aiEngineKnowledge(generation);
  });

  bind('ai-kb-add', () => {
    openModal('Add Learning Material', `<form id="ai-kb-add-form" class="modal-form">
      <div class="modal-body ftp-modal-form">
        <div class="ops-form-grid">
          <div class="ops-field"><label for="kba-title">Title</label><input id="kba-title" placeholder="e.g. Custom Kali Recon Cheat Sheet" required></div>
          <div class="ops-field"><label for="kba-cat">Category</label><input id="kba-cat" value="custom" placeholder="custom"></div>
          <div class="ops-field span-2"><label for="kba-file">Upload .md / .txt File (optional)</label><input id="kba-file" type="file" accept=".md,.txt,.sh,.conf,.json,.yaml,.yml"></div>
          <div class="ops-field span-2"><label for="kba-body">Content (Markdown or plain text)</label><textarea id="kba-body" rows="10" required placeholder="Paste commands, flags, library notes, or documentation here…"></textarea></div>
        </div>
        <p class="form-error" role="alert"></p>
      </div>
      <div class="form-actions"><button type="button" class="button secondary" data-modal-close>Cancel</button><button type="submit" class="button primary">Save &amp; Index Immediately</button></div>
    </form>`, 'editor');
    const fileInput = $('#kba-file');
    if (fileInput) fileInput.onchange = async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      if (!$('#kba-title').value) $('#kba-title').value = f.name.replace(/\.[^.]+$/, '');
      $('#kba-body').value = await f.text();
    };
    form('ai-kb-add-form', async () => {
      await post('/api/ai-engine/knowledge/add', {
        title: $('#kba-title').value.trim(),
        category: $('#kba-cat').value.trim() || 'custom',
        content: $('#kba-body').value
      });
      modal.close();
      notify('Learning material saved and indexed.');
      await aiEngineKnowledge(generation);
    });
  });

  form('ai-kb-search-form', async () => {
    const r = await post('/api/ai-engine/knowledge/search', {
      query: $('#kb-q').value.trim(),
      category: $('#kb-cat').value,
      limit: 5
    });
    const out = $('#kb-results');
    if (!r.hits?.length) {
      out.innerHTML = notice(`No matches found (${r.elapsedMs}ms). Try shorter command or tool keywords.`, 'warning');
      return;
    }
    out.innerHTML = `<div class="notice success u-mb-12">Found <strong>${r.hits.length}</strong> ranked excerpts in <strong>${r.elapsedMs} ms</strong></div>` +
      r.hits.map(h => `<div class="ops-section-box u-mb-12">
        <div class="u-flex-between">
          <strong>${esc(h.title)}</strong>
          <span>${pill(h.category, 'blue')} <code>${esc(h.path)}</code></span>
        </div>
        <pre class="ops-log-pre">${esc(h.snippet)}</pre>
      </div>`).join('');
  });
}

async function aiEngineSandbox(id) {
  const [st, aud] = await Promise.all([
    api('/api/ai-engine/sandbox/status').catch(e => ({online: false, error: e.message})),
    api('/api/ai-engine/sandbox/audit?limit=60').catch(() => ({items: []}))
  ]);
  if (id !== generation) return;
  const online = Boolean(st?.ok || st?.online || st?.status === 'ok' || st?.service === 'cp-sandbox');
  const vm = st?.vm || {};
  const vmRunning = Boolean(vm.running || vm.active || vm.state === 'running');
  const entries = Array.isArray(aud?.items) ? aud.items : (Array.isArray(aud?.entries) ? aud.entries : []);

  content.innerHTML = `
    <div class="ops-page">
      <div class="ops-header-bar">
        <div class="ops-header-meta">
          ${pill(online ? 'CP-Sandbox Online' : 'CP-Sandbox Offline', online ? 'green' : 'amber')}
          ${pill(vmRunning ? 'KVM Micro-VM Running' : 'KVM Micro-VM Stopped', vmRunning ? 'green' : 'amber')}
          ${st?.chrome_sandbox !== false ? pill('Native Chrome Sandbox', 'blue') : ''}
        </div>
        <div class="ops-header-actions">
          ${!vmRunning ? button('sb-vm-start', 'Start VM', 'play', 'primary small') : ''}
          ${vmRunning ? button('sb-vm-restart', 'Restart VM', 'refresh', 'secondary small') : ''}
          ${button('sb-vm-reset', 'Reset Clean Snapshot', 'disk', 'secondary small')}
          ${vmRunning ? button('sb-vm-stop', 'Stop VM', 'stop', 'danger small') : ''}
          ${button('sb-refresh', 'Refresh', 'refresh', 'secondary small')}
        </div>
      </div>

      <div class="ops-stats-grid">
        <div class="ops-stat-card">
          <span class="ops-stat-label">Rust Sandbox Service</span>
          <span class="ops-stat-value">${online ? '127.0.0.1:17420' : 'Unavailable'}</span>
          <span class="ops-stat-sub">${esc(st?.error || 'SSRF-guarded browser, fetch & Firejail exec')}</span>
        </div>
        <div class="ops-stat-card">
          <span class="ops-stat-label">KVM Micro-VM</span>
          <span class="ops-stat-value">${vmRunning ? 'Running' : esc(vm.state || 'Stopped')}</span>
          <span class="ops-stat-sub mono">${esc(vm.unit || 'cp-ai-vm.service')} · Copy-on-write golden qcow2</span>
        </div>
        <div class="ops-stat-card">
          <span class="ops-stat-label">Audit Trail</span>
          <span class="ops-stat-value">${entries.length} recent events</span>
          <span class="ops-stat-sub mono">/var/lib/cp-sandbox/audit.jsonl</span>
        </div>
      </div>

      <div class="card management-card">
        <div class="toolbar">
          <div class="section-table-heading">
            <h2>Sandbox &amp; Agent Execution Audit Log</h2>
            <span class="count-inline">Per-user owner-key isolated browser &amp; exec events</span>
          </div>
        </div>
        <div class="table-wrap">
          <table class="management-table">
            <thead>
              <tr>
                <th>TIMESTAMP</th>
                <th>ACTOR</th>
                <th>ACTION</th>
                <th>TARGET / COMMAND</th>
                <th>OUTCOME</th>
              </tr>
            </thead>
            <tbody>
              ${entries.length ? entries.map(e => `
                <tr>
                  <td class="muted u-nowrap">${esc(e.ts || e.timestamp ? new Date(e.ts || e.timestamp).toLocaleString() : '—')}</td>
                  <td><strong>${esc(e.actor || 'system')}</strong>${e.owner_key ? `<small class="mono muted">${esc(e.owner_key)}</small>` : ''}</td>
                  <td>${pill(e.action || e.kind || 'exec', 'blue')}</td>
                  <td><code class="mono u-break">${esc((e.target || e.url || e.command || e.tool || '—').slice(0, 140))}</code></td>
                  <td>${pill(e.ok === false ? (e.error || 'blocked') : 'ok', e.ok === false ? 'red' : 'green')}${e.elapsed_ms != null ? `<small class="muted">${e.elapsed_ms}ms</small>` : ''}</td>
                </tr>
              `).join('') : '<tr><td colspan="5" class="u-empty-cell">No sandbox audit events recorded yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  bind('sb-refresh', () => aiEngineSandbox(generation));
  for (const act of ['start', 'stop', 'restart', 'reset']) {
    bind('sb-vm-' + act, async () => {
      const desc = act === 'reset'
        ? 'Wipes the ephemeral overlay and recreates a clean copy-on-write snapshot from the read-only golden VM image.'
        : `Executes '${act}' on the isolated KVM Micro-VM (cp-ai-vm.service).`;
      if (!await confirmOperation(`${act[0].toUpperCase() + act.slice(1)} AI Sandbox Micro-VM?`, desc, act[0].toUpperCase() + act.slice(1))) return;
      await post('/api/ai-engine/sandbox/vm/control', {action: act, confirm: true});
      notify(`Sandbox Micro-VM '${act}' completed.`);
      await aiEngineSandbox(generation);
    });
  }
}
