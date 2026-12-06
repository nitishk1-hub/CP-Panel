// Shared UI helpers for AI stack resource controls.
// Used by both Overview page and System → Resources & AI page.
// Keeps stop/start/restart/clear-cache logic in one place.
// Attached to window.SystemResourcesUI so regular script pages can use it.

(function(){
  const windowScope = typeof window !== 'undefined' ? window : globalThis;

  function fmtBytes(v) {
    const n = Number(v || 0);
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    const units = ['B','KB','MB','GB','TB']; let i=0, x=n; while(x>=1024&&i<units.length-1){x/=1024;i++;}
    return `${i===0 ? x.toFixed(0) : x.toFixed(1)} ${units[i]}`;
  }

  function aiStackTone(status) {
    if (status === 'active') return 'green';
    if (status === 'failed') return 'red';
    return 'amber';
  }

  function escapeHtml(s) { return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":"&#39;"}[c])); }

  windowScope.SystemResourcesUI = {
    fmtBytes,
    aiStackTone,
    escapeHtml,

    renderAiStackStatus(containerId, status) {
      const el = document.getElementById(containerId);
      if (!el) return;
      const units = (status.units || []).map(u => {
        const tone = aiStackTone(u.activeState);
        return `<tr><td><strong>${escapeHtml(u.name)}</strong><small class="muted mono">${escapeHtml(u.unit)}</small></td><td><span class="pill ${tone}">${escapeHtml(u.activeState || 'unknown')}</span></td><td>${escapeHtml(u.subState || '—')}</td><td class="mono">${u.mainPid || '—'}</td></tr>`;
      }).join('');
      el.innerHTML = `
      <div class="system-status-strip">
        <div><span>AI stack</span><strong><span class="pill ${status.stopped ? 'amber' : 'green'}">${status.stopped ? 'Stopped' : 'Running'}</span></strong></div>
        <div><span>Services active</span><strong>${status.running}/${status.total}</strong></div>
      </div>
      <div class="card management-card">
        <div class="toolbar">
          <div>
            <h2>AI stack &amp; sandbox control</h2>
            <p class="field-help">Full stop/start for CP-LGB (AI engine/models), cp-sandbox, and cp-ai-vm. Does <strong>not</strong> stop the kali-agent Docker container or HexStrike.</p>
          </div>
          <div class="row-actions">
            <button id="res-ai-stop" class="button danger small" type="button">${status.stopped ? 'Stopped' : 'Stop AI & tools'}</button>
            <button id="res-ai-restart" class="button secondary small" type="button">${status.stopped ? 'Start AI stack' : 'Restart AI & tools'}</button>
            <button id="res-ai-start" class="button secondary small" type="button">${!status.stopped && status.running === status.total ? 'Running' : 'Start AI stack'}</button>
            <button id="res-ai-refresh" class="button secondary small" type="button">Refresh</button>
          </div>
        </div>
        <div class="table-wrap"><table class="management-table"><thead><tr><th>SERVICE</th><th>STATE</th><th>DETAIL</th><th>PID</th></tr></thead><tbody id="res-ai-units">${units || '<tr><td colspan="4">No AI services found.</td></tr>'}</tbody></table></div>
        <div class="card-pad field-help">Stopping frees model RAM/CPU used by loaded llama.cpp workers. Active AI chats/agent runs may fail until started again. Kali/HexStrike MCP remains managed manually.</div>
      </div>`;
    },

    renderMemoryStats(containerId, mem) {
      const el = document.getElementById(containerId);
      if (!el) return;
      el.innerHTML = `
      <div class="card management-card">
        <div class="toolbar">
          <div>
            <h2>Memory (RAM)</h2>
            <p class="field-help">Manual disk-cache clear only. It does <strong>not</strong> unload model memory or stop apps.</p>
          </div>
          <div class="row-actions">
            <button id="res-clear-cache" class="button secondary small" type="button"><i class="icon trash"></i>Clear disk cache</button>
          </div>
        </div>
        <div class="card-pad">
          <div class="system-status-strip" style="margin:0">
            <div><span>Total RAM</span><strong>${fmtBytes(mem.total)}</strong></div>
            <div><span>Used</span><strong>${fmtBytes(mem.used)}</strong></div>
            <div><span>Available</span><strong>${fmtBytes(mem.available)}</strong></div>
            <div><span>Cache + buffers</span><strong>${fmtBytes(mem.cache)}</strong></div>
          </div>
          <p id="res-mem-note" class="field-help u-mt-10">“Clear disk cache” runs <code>sync</code> then <code>drop_caches=3</code> (page cache, dentries, inodes). Use it to reclaim filesystem cache; it can briefly slow disk reads while caches rebuild.</p>
        </div>
      </div>`;
    },

    renderActionHistory(containerId, history) {
      const el = document.getElementById(containerId);
      if (!el) return;
      const rows = (history || []).map(h => {
        const ok = h.results.every(r => r.ok);
        return `<tr><td>${escapeHtml(new Date(h.time).toLocaleString())}</td><td><strong>${escapeHtml(h.action)}</strong></td><td><span class="pill ${ok ? 'green' : 'amber'}">${ok ? 'Completed' : 'Some failed'}</span></td><td class="mono">${escapeHtml(h.actor || '—')}</td><td>${h.results.map(r => `${escapeHtml(r.unit.replace('.service',''))}:${escapeHtml(r.after)}`).join(', ')}</td></tr>`;
      }).join('');
      el.innerHTML = `
      <div class="card management-card">
        <div class="toolbar"><h2>Action History</h2></div>
        <div class="table-wrap"><table class="management-table"><thead><tr><th>TIME</th><th>ACTION</th><th>RESULT</th><th>ACTOR</th><th>DETAILS</th></tr></thead><tbody>${rows || '<tr><td colspan="5">No actions recorded.</td></tr>'}</tbody></table></div>
      </div>`;
    },

    bindAiStackActions({onStop, onStart, onRestart, onClearCache, onRefresh}) {
      const stopBtn = document.getElementById('res-ai-stop');
      const restartBtn = document.getElementById('res-ai-restart');
      const startBtn = document.getElementById('res-ai-start');
      const refreshBtn = document.getElementById('res-ai-refresh');
      const cacheBtn = document.getElementById('res-clear-cache');

      const setBtn = (btn, busy, text) => { if (btn) { btn.disabled = busy; btn.textContent = text; } };

      if (stopBtn) stopBtn.onclick = async () => {
        if (!await confirmOperation('Stop AI & tools?', 'Fully stop cp-lgb, cp-sandbox, and cp-ai-vm to free RAM/CPU. Active AI chats, agent runs, and sandbox tasks will fail until started. Kali/HexStrike container is not touched.', 'Stop AI & tools')) return;
        setBtn(stopBtn, true, 'Stopping…');
        try { await onStop(); } catch (e) { notify(e.message); setBtn(stopBtn, false, 'Stop AI & tools'); }
      };

      if (restartBtn) restartBtn.onclick = async () => {
        if (!await confirmOperation('Restart AI & tools?', 'This will restart cp-lgb and cp-sandbox (and cp-ai-vm if running) to reload the AI engine, sandbox, and models. Active AI chats and agent runs may fail during the restart.', 'Restart AI & tools')) return;
        setBtn(restartBtn, true, 'Restarting…');
        try { await onRestart(); } catch (e) { notify(e.message); setBtn(restartBtn, false, 'Restart AI & tools'); }
      };

      if (startBtn) startBtn.onclick = async () => {
        if (!await confirmOperation('Start AI stack?', 'Start cp-lgb and cp-sandbox. The 3B model loads lazily on first request and may take a moment.', 'Start AI stack')) return;
        setBtn(startBtn, true, 'Starting…');
        try { await onStart(); } catch (e) { notify(e.message); setBtn(startBtn, false, 'Start AI stack'); }
      };

      if (refreshBtn) refreshBtn.onclick = async () => { await onRefresh(); };

      if (cacheBtn) cacheBtn.onclick = async () => {
        if (!await confirmOperation('Clear disk cache?', 'Runs sync and drops Linux page/dentry/inode caches (drop_caches=3). This frees reclaimable filesystem cache but does NOT stop apps or unload model RAM. Disk reads may be briefly slower while caches rebuild.', 'Clear disk cache')) return;
        setBtn(cacheBtn, true, 'Clearing…');
        try { await onClearCache(); } catch (e) { notify(e.message); setBtn(cacheBtn, false, 'Clear disk cache'); }
      };
    }
  };
})();
