// Native CP-Panel FTP / FTPS & Reverse Proxy Manager (Zero Docker)
let ftpTab = 'accounts';

async function ftpPage(id) {
  $$('[data-ftp-nav]').forEach(b => {
    const active = b.dataset.ftpNav === ftpTab;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });

  if (ftpTab === 'settings') return ftpSettingsView(id);
  if (ftpTab === 'service') return ftpServiceView(id);
  return ftpAccountsView(id);
}

function ftpGenPassword(len = 16) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*';
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return [...arr].map(x => chars[x % chars.length]).join('');
}

async function ftpAccountsView(id) {
  const d = await api('/api/ftp/status');
  if (id !== generation) return;
  const s = d.service || {};
  const cfg = d.config || {};
  const ep = d.endpoints || {};
  const accounts = d.accounts || [];

  content.innerHTML = `
    <div class="system-status-strip">
      <div><span>Pure-FTPd Engine</span><strong>${pill(s.active ? 'Running (Native · Loopback)' : 'Stopped', s.active ? 'green' : 'amber')}</strong></div>
      <div><span>FTP Stream Reverse Proxy</span><strong>${pill(s.nginxActive && s.streamProxyConfigured ? `:${cfg.ftpProxyPort} / :${cfg.ftpsImplicitPort} TLS` : 'Inactive', s.nginxActive && s.streamProxyConfigured ? 'green' : 'amber')}</strong></div>
      <div><span>HTTPS Endpoint</span><strong><a href="${esc(ep.httpsPortal)}" target="_blank" rel="noopener">${esc(cfg.domain)}</a></strong></div>
      <div><span>FTPS Security</span><strong>${pill(cfg.tlsMode === 2 ? 'Mandatory FTPS (TLS 2)' : 'Explicit & Implicit FTPS', 'green')}</strong></div>
    </div>

    <div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>Managed FTP Endpoints</h2><span class="count-inline">Nginx Stream + HTTPS Reverse Proxy · Zero Docker</span></div>
      </div>
      <div class="card-pad">
        <div class="info-row"><span>HTTPS Web File Transfer Portal</span><strong><a href="${esc(ep.httpsPortal)}" target="_blank" rel="noopener"><code>${esc(ep.httpsPortal)}</code></a> ${pill('Works via Cloudflare Tunnel', 'green')}</strong></div>
        <div class="info-row"><span>HTTPS WebDAV Network Drive</span><strong><code>${esc(ep.httpsWebdav)}</code> ${cfg.webdavEnabled ? pill('Enabled · Works via Cloudflare', 'green') : pill('Disabled', 'amber')}</strong></div>
        <div class="info-row"><span>FTP / Explicit FTPS (Nginx Stream Proxy)</span><strong><code>${esc(ep.ftpsExplicit)}</code> · <code>${esc(ep.ftpReverseProxy)}</code></strong></div>
        <div class="info-row"><span>Implicit FTPS (Nginx TLS Terminated)</span><strong><code>${esc(ep.ftpsImplicit)}</code></strong></div>
        <div class="info-row"><span>Direct LAN / WireGuard Fallback</span><strong><code>${esc(ep.lanFallback || '')}</code> (when <code>${esc(cfg.domain)}</code> uses Cloudflare proxy, which blocks TCP :21/:990)</strong></div>
        <div class="info-row"><span>Private Backend Isolation</span><strong><code>${esc(ep.privateBackend)}</code> · Passive <code>${cfg.passiveStart}–${cfg.passiveEnd}</code> proxied via Nginx</strong></div>
      </div>
    </div>

    <div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>FTP Accounts &amp; Folder Mapping</h2><span class="count-inline">${accounts.length} account(s)</span></div>
        <div class="row-actions">
          ${button('ftp-create-btn', 'New FTP Account', 'plus', 'primary small')}
        </div>
      </div>
      <div class="table-wrap">
        <table class="management-table">
          <thead><tr><th>USERNAME</th><th>MAPPED FOLDER</th><th>ACCESS</th><th>LIMITS</th><th>STATUS</th><th class="actions-column">ACTIONS</th></tr></thead>
          <tbody>
            ${accounts.length ? accounts.map(a => `<tr>
              <td><strong>${esc(a.username)}</strong>${a.description ? `<small>${esc(a.description)}</small>` : ''}</td>
              <td><code>${esc(a.homeDir)}</code></td>
              <td>${a.readOnly ? pill('Read-Only', 'amber') : pill('Read / Write', 'green')}</td>
              <td>${a.uploadKbps || a.downloadKbps || a.quotaMb ? `${a.uploadKbps ? '↑' + a.uploadKbps + ' KB/s ' : ''}${a.downloadKbps ? '↓' + a.downloadKbps + ' KB/s ' : ''}${a.quotaMb ? a.quotaMb + ' MB' : ''}` : '<span class="muted">Unlimited</span>'}</td>
              <td>${a.enabled ? pill('Active', 'green') : pill('Disabled', 'red')}</td>
              <td class="actions-column"><div class="row-actions">
                <button class="button secondary small ftp-edit" data-user="${esc(a.username)}">${icon('edit')}Edit / Map</button>
                <button class="button secondary small ftp-toggle" data-user="${esc(a.username)}" data-enabled="${a.enabled ? '1' : '0'}">${a.enabled ? 'Disable' : 'Enable'}</button>
                <button class="button danger small ftp-del" data-user="${esc(a.username)}">${icon('trash')}Delete</button>
              </div></td>
            </tr>`).join('') : '<tr><td colspan="6" class="muted" style="text-align:center;padding:24px">No FTP accounts yet. Click "New FTP Account" to create one and map it to any directory.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;

  bind('ftp-create-btn', () => ftpAccountModal(null));
  $$('.ftp-edit').forEach(b => b.onclick = () => {
    const acc = accounts.find(x => x.username === b.dataset.user);
    if (acc) ftpAccountModal(acc);
  });
  $$('.ftp-toggle').forEach(b => b.onclick = action(async () => {
    const user = b.dataset.user, enable = b.dataset.enabled !== '1';
    if (!await confirmOperation(`${enable ? 'Enable' : 'Disable'} FTP account?`, `${enable ? 'Re-enable' : 'Suspend'} FTP, FTPS, WebDAV, and HTTPS portal access for ${user}.`, enable ? 'Enable' : 'Disable')) return;
    if (enable) {
      const acc = accounts.find(x => x.username === user);
      return ftpAccountModal({...acc, enabled: true}, true);
    }
    await post('/api/ftp/accounts/update', {username: user, enabled: false, confirm: true});
    notify(`FTP account '${user}' disabled.`);
    await ftpAccountsView(generation);
  }));
  $$('.ftp-del').forEach(b => b.onclick = action(async () => {
    const user = b.dataset.user;
    if (!await confirmOperation('Delete FTP account?', `Remove FTP account '${user}' from PureDB and CP-Panel? Files in the mapped directory are NOT deleted.`, 'Delete Account')) return;
    await post('/api/ftp/accounts/delete', {username: user, confirm: true});
    notify(`FTP account '${user}' deleted.`);
    await ftpAccountsView(generation);
  }));
}

function ftpAccountModal(existing, requirePasswordOnEnable = false) {
  const isEdit = Boolean(existing);
  openModal(isEdit ? `Edit FTP Account · ${existing.username}` : 'Create New FTP Account', `
    <form id="ftp-acc-form" class="modal-body">
      <div class="form-grid">
        <label>Username<input id="fa-user" value="${esc(existing?.username || '')}" ${isEdit ? 'readonly' : 'required'} placeholder="e.g. cyberpross"></label>
        <label>${isEdit ? (requirePasswordOnEnable ? 'Password (required to re-enable in PureDB)' : 'New Password (leave blank to keep current)') : 'Password'}
          <div style="display:flex;gap:6px"><input id="fa-pass" type="text" autocomplete="new-password" ${!isEdit || requirePasswordOnEnable ? 'required minlength="8"' : ''} placeholder="${isEdit ? 'Leave blank to keep' : 'Min 8 characters'}"><button type="button" id="fa-gen" class="button secondary small">Generate</button></div>
        </label>
        <label>Mapped Host Directory<input id="fa-dir" value="${esc(existing?.homeDir || '/mnt/Main1/Media')}" required placeholder="/mnt/Main1/Media"></label>
        <label>Description<input id="fa-desc" value="${esc(existing?.description || '')}" placeholder="e.g. Jellyfin Media Library"></label>
        <label>Upload Limit (KB/s, 0=unlimited)<input id="fa-up" type="number" min="0" value="${existing?.uploadKbps || 0}"></label>
        <label>Download Limit (KB/s, 0=unlimited)<input id="fa-dn" type="number" min="0" value="${existing?.downloadKbps || 0}"></label>
        <label>Disk Quota (MB, 0=unlimited)<input id="fa-quota" type="number" min="0" value="${existing?.quotaMb || 0}"></label>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0">
        <button type="button" class="button secondary small fa-preset" data-dir="/mnt/Main1/Media">/mnt/Main1/Media</button>
        <button type="button" class="button secondary small fa-preset" data-dir="/mnt/Main1/Media/Movies">/mnt/Main1/Media/Movies</button>
        <button type="button" class="button secondary small fa-preset" data-dir="/mnt/Main1/Media/TV">/mnt/Main1/Media/TV</button>
        <button type="button" class="button secondary small fa-preset" data-dir="/mnt/Main1/AI-Knowledge/custom">/mnt/Main1/AI-Knowledge/custom</button>
        <button type="button" class="button secondary small fa-preset" data-dir="/var/www">/var/www</button>
      </div>
      <label class="checkbox-label"><input id="fa-ro" type="checkbox" ${existing?.readOnly ? 'checked' : ''}> Read-Only access (blocks uploads, edits and deletions)</label>
      <label class="checkbox-label"><input id="fa-en" type="checkbox" ${existing?.enabled !== false ? 'checked' : ''}> Account enabled</label>
      <p class="form-error" role="alert"></p>
      <div class="form-actions"><button type="submit" class="button primary">${isEdit ? 'Save Changes' : 'Create FTP Account'}</button></div>
    </form>
  `);
  bind('fa-gen', () => { $('#fa-pass').value = ftpGenPassword(16); });
  $$('.fa-preset').forEach(b => b.onclick = () => { $('#fa-dir').value = b.dataset.dir; });
  form('ftp-acc-form', async () => {
    const payload = {
      username: $('#fa-user').value.trim(),
      homeDir: $('#fa-dir').value.trim(),
      description: $('#fa-desc').value.trim(),
      uploadKbps: Number($('#fa-up').value || 0),
      downloadKbps: Number($('#fa-dn').value || 0),
      quotaMb: Number($('#fa-quota').value || 0),
      readOnly: $('#fa-ro').checked,
      enabled: $('#fa-en').checked,
      confirm: true
    };
    const pass = $('#fa-pass').value;
    if (pass) payload.password = pass;
    await post(isEdit ? '/api/ftp/accounts/update' : '/api/ftp/accounts/create', payload);
    modal.close();
    notify(isEdit ? `Updated FTP account '${payload.username}'.` : `Created FTP account '${payload.username}' mapped to ${payload.homeDir}.`);
    await ftpAccountsView(generation);
  });
}

async function ftpSettingsView(id) {
  const d = await api('/api/ftp/status');
  if (id !== generation) return;
  const cfg = d.config || {};
  const tls = d.tls || {};

  content.innerHTML = `
    <div class="card management-card">
      <div class="card-header"><div><h2>Reverse Proxy &amp; FTP Security Configuration</h2><p>Manages Nginx TCP Stream FTP/FTPS proxy, HTTPS portal proxy, Pure-FTPd isolation, and TLS encryption</p></div></div>
      <form id="ftp-cfg-form" class="card-pad">
        <div class="form-grid">
          <label>Public Domain (HTTPS &amp; WebDAV)<input id="fc-domain" value="${esc(cfg.domain)}" required></label>
          <label>Passive / LAN Proxy IP<input id="fc-ip" value="${esc(cfg.passiveIp)}" required></label>
          <label>FTP / Explicit FTPS Proxy Port<input id="fc-port" type="number" min="1" max="65535" value="${cfg.ftpProxyPort}" required></label>
          <label>Implicit FTPS (TLS) Proxy Port<input id="fc-ftps" type="number" min="1" max="65535" value="${cfg.ftpsImplicitPort}" required></label>
          <label>Private Backend Port (127.0.0.1)<input id="fc-back" type="number" min="1024" max="65535" value="${cfg.backendPort}" required></label>
          <label>FTPS TLS Policy
            <select id="fc-tls">
              <option value="1" ${cfg.tlsMode === 1 ? 'selected' : ''}>Explicit FTPS Supported + Implicit FTPS (TLS 1)</option>
              <option value="2" ${cfg.tlsMode === 2 ? 'selected' : ''}>Mandatory FTPS Only — Reject Cleartext FTP (TLS 2)</option>
            </select>
          </label>
          <label>Passive Port Start<input id="fc-pstart" type="number" min="1024" max="65535" value="${cfg.passiveStart}" required></label>
          <label>Passive Port End<input id="fc-pend" type="number" min="1024" max="65535" value="${cfg.passiveEnd}" required></label>
          <label>Max Clients / Per IP<div style="display:flex;gap:8px"><input id="fc-max" type="number" min="1" max="500" value="${cfg.maxClients}"><input id="fc-perip" type="number" min="1" max="50" value="${cfg.maxClientsPerIp}"></div></label>
          <label>Idle Timeout (minutes)<input id="fc-idle" type="number" min="1" max="120" value="${cfg.maxIdleMinutes}"></label>
        </div>
        <label class="checkbox-label" style="margin-top:10px"><input id="fc-web" type="checkbox" ${cfg.webPortalEnabled ? 'checked' : ''}> Enable built-in Secured HTTPS Web File Transfer Portal at <code>https://${esc(cfg.domain)}</code></label>
        <label class="checkbox-label"><input id="fc-dav" type="checkbox" ${cfg.webdavEnabled ? 'checked' : ''}> Enable HTTPS WebDAV endpoint at <code>https://${esc(cfg.domain)}/dav/</code></label>
        <p class="form-error" role="alert"></p>
        <div class="form-actions" style="margin-top:12px"><button type="submit" class="button primary">${icon('check')}Save &amp; Reload Pure-FTPd + Nginx</button></div>
      </form>
    </div>

    <div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>FTPS TLS Certificate</h2><span class="count-inline"><code>${esc(tls.path || '/etc/ssl/private/pure-ftpd.pem')}</code></span></div>
        ${button('ftp-regen-tls', 'Regenerate 4096-bit TLS Cert', 'lock', 'secondary small')}
      </div>
      <div class="card-pad">
        <div class="info-row"><span>Certificate Status</span><strong>${tls.present ? pill('Installed (0600)', 'green') : pill('Not generated', 'amber')}</strong></div>
        <div class="info-row"><span>Subject</span><strong>${esc(tls.subject || 'N/A')}</strong></div>
        <div class="info-row"><span>Expires</span><strong>${esc(tls.expiresAt || 'N/A')}</strong></div>
        <div class="info-row"><span>SHA-256 Fingerprint</span><strong class="mono">${esc(tls.sha256 || 'N/A')}</strong></div>
      </div>
    </div>
  `;

  form('ftp-cfg-form', async () => {
    if (!await confirmOperation('Apply FTP & Reverse Proxy Config?', 'Validates Nginx stream + HTTP reverse proxy configs (with automatic rollback on error) and reloads Pure-FTPd and Nginx.', 'Apply & Reload')) return;
    await post('/api/ftp/config', {
      domain: $('#fc-domain').value.trim(),
      passiveIp: $('#fc-ip').value.trim(),
      ftpProxyPort: Number($('#fc-port').value),
      ftpsImplicitPort: Number($('#fc-ftps').value),
      backendPort: Number($('#fc-back').value),
      tlsMode: Number($('#fc-tls').value),
      passiveStart: Number($('#fc-pstart').value),
      passiveEnd: Number($('#fc-pend').value),
      maxClients: Number($('#fc-max').value),
      maxClientsPerIp: Number($('#fc-perip').value),
      maxIdleMinutes: Number($('#fc-idle').value),
      webPortalEnabled: $('#fc-web').checked,
      webdavEnabled: $('#fc-dav').checked,
      confirm: true
    });
    notify('FTP configuration and Nginx reverse proxy updated.');
    await ftpSettingsView(generation);
  });

  bind('ftp-regen-tls', async () => {
    if (!await confirmOperation('Regenerate FTPS TLS Certificate?', 'Generates a fresh 4096-bit SAN certificate and restarts Pure-FTPd and Nginx.', 'Regenerate')) return;
    await post('/api/ftp/service', {action: 'regenerate_tls', confirm: true});
    notify('FTPS TLS certificate regenerated.');
    await ftpSettingsView(generation);
  });
}

async function ftpServiceView(id) {
  const [d, logData] = await Promise.all([api('/api/ftp/status'), api('/api/ftp/logs?lines=120')]);
  if (id !== generation) return;
  const s = d.service || {};
  const sessions = d.activeSessions || [];

  content.innerHTML = `
    <div class="card management-card">
      <div class="toolbar">
        <div class="section-table-heading"><h2>Native FTP Service Controls</h2><span class="count-inline"><code>pure-ftpd.service</code> + Nginx Stream Proxy</span></div>
        <div class="row-actions">
          ${!s.active ? button('ftp-act-start', 'Start', 'play', 'primary small') : ''}
          ${s.active ? button('ftp-act-restart', 'Restart', 'refresh', 'secondary small') : ''}
          ${s.active ? button('ftp-act-reload', 'Sync & Reload Proxy', 'check', 'secondary small') : ''}
          ${s.active ? button('ftp-act-stop', 'Stop', 'stop', 'danger small') : ''}
        </div>
      </div>
      <div class="card-pad">
        <div class="info-row"><span>Engine</span><strong>${esc(d.engine)}</strong></div>
        <div class="info-row"><span>Pure-FTPd State</span><strong>${pill(s.active ? `active (${s.subState})` : s.subState, s.active ? 'green' : 'amber')} · PID ${s.mainPid || 'N/A'}</strong></div>
        <div class="info-row"><span>Nginx Reverse Proxy</span><strong>${pill(s.nginxActive ? 'Active' : 'Stopped', s.nginxActive ? 'green' : 'red')}</strong></div>
        <div class="info-row"><span>Active Listeners</span><strong><code>${esc((s.listeners || []).join(', ') || 'None')}</code></strong></div>
      </div>
    </div>

    <div class="card management-card">
      <div class="toolbar"><div class="section-table-heading"><h2>Active FTP Sessions</h2><span class="count-inline">${sessions.length} connected</span></div></div>
      <div class="table-wrap"><table class="management-table"><thead><tr><th>USER</th><th>CLIENT IP</th><th>STATE</th><th>FILE</th><th>DURATION</th></tr></thead><tbody>
        ${sessions.length ? sessions.map(x => `<tr><td><strong>${esc(x.user)}</strong></td><td class="mono">${esc(x.clientIp)}</td><td>${pill(x.state, 'blue')}</td><td><code>${esc(x.file || '—')}</code></td><td>${x.durationSec}s</td></tr>`).join('') : '<tr><td colspan="5" class="muted" style="text-align:center;padding:20px">No active FTP transfer sessions right now.</td></tr>'}
      </tbody></table></div>
    </div>

    <div class="card management-card">
      <div class="toolbar"><div class="section-table-heading"><h2>Transfer &amp; Service Logs</h2></div></div>
      <div class="card-pad">
        <h3 style="margin-top:0">Pure-FTPd Transfer Log</h3>
        <pre style="max-height:240px;overflow:auto">${esc(logData.transferLog || 'No transfers logged yet.')}</pre>
        <h3>Systemd Service Journal</h3>
        <pre style="max-height:240px;overflow:auto">${esc(logData.serviceLog || 'No systemd journal entries yet.')}</pre>
      </div>
    </div>
  `;

  for (const act of ['start', 'stop', 'restart', 'reload']) {
    bind('ftp-act-' + act, async () => {
      if (!await confirmOperation(`${act[0].toUpperCase() + act.slice(1)} FTP Service?`, `Execute '${act}' on pure-ftpd.service and sync Nginx reverse proxy.`, act[0].toUpperCase() + act.slice(1))) return;
      await post('/api/ftp/service', {action: act, confirm: true});
      notify(`FTP service '${act}' completed.`);
      await ftpServiceView(generation);
    });
  }
}
