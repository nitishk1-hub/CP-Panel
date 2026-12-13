// Native CP-Panel FTP / FTPS & Reverse Proxy Manager (Zero Docker)
let ftpTab = 'accounts';
let ftpAccountFilter = 'all';
let ftpAccountSearch = '';
let ftpLogView = 'transfer';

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

function ftpCopyText(text, label = 'Value') {
  if (!text) return;
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text)
      .then(() => notify(`Copied ${label}.`))
      .catch(() => prompt(`Copy ${label}:`, text));
  } else {
    prompt(`Copy ${label}:`, text);
  }
}

async function ftpAccountsView(id) {
  const d = await api('/api/ftp/status');
  if (id !== generation) return;
  const s = d.service || {};
  const cfg = d.config || {};
  const ep = d.endpoints || {};
  const accounts = Array.isArray(d.accounts) ? d.accounts : [];
  const activeAccounts = accounts.filter(a => a.enabled);
  const readOnlyAccounts = accounts.filter(a => a.readOnly);
  const disabledAccounts = accounts.filter(a => !a.enabled);
  const streamReady = Boolean(s.nginxActive && s.streamProxyConfigured);

  function filteredAccounts() {
    const q = ftpAccountSearch.trim().toLowerCase();
    return accounts.filter(a => {
      if (ftpAccountFilter === 'active' && !a.enabled) return false;
      if (ftpAccountFilter === 'readonly' && !a.readOnly) return false;
      if (ftpAccountFilter === 'disabled' && a.enabled) return false;
      if (q) {
        const hay = `${a.username || ''} ${a.homeDir || ''} ${a.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderAccountRows() {
    const tbody = $('#ftp-accounts-tbody');
    const countEl = $('#ftp-visible-count');
    if (!tbody) return;
    const list = filteredAccounts();
    if (countEl) countEl.textContent = `${list.length} of ${accounts.length}`;
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="ftp-empty-row">${accounts.length ? 'No FTP accounts match the current filter.' : 'No FTP accounts yet. Click “New FTP Account” above to create one and map it to any host directory.'}</td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(a => {
      const limits = [];
      if (a.uploadKbps) limits.push(`↑ ${a.uploadKbps} KB/s`);
      if (a.downloadKbps) limits.push(`↓ ${a.downloadKbps} KB/s`);
      if (a.quotaMb) limits.push(`${a.quotaMb} MB`);
      return `
        <tr>
          <td>
            <strong>${esc(a.username)}</strong>
            ${a.description ? `<small>${esc(a.description)}</small>` : ''}
          </td>
          <td><code class="ftp-path-code">${esc(a.homeDir)}</code></td>
          <td>${a.readOnly ? pill('Read-Only', 'amber') : pill('Read / Write', 'green')}</td>
          <td class="mono">${limits.length ? esc(limits.join(' · ')) : '<span class="muted">Unlimited</span>'}</td>
          <td>${a.enabled ? pill('Active', 'green') : pill('Disabled', 'red')}</td>
          <td class="actions-column">
            <div class="ftp-row-actions">
              <button type="button" class="button secondary small ftp-edit" data-user="${esc(a.username)}">${icon('edit')} Edit / Map</button>
              <button type="button" class="button secondary small ftp-toggle" data-user="${esc(a.username)}" data-enabled="${a.enabled ? '1' : '0'}">${a.enabled ? 'Disable' : 'Enable'}</button>
              <button type="button" class="button danger small ftp-del" data-user="${esc(a.username)}" title="Delete FTP account" aria-label="Delete FTP account ${esc(a.username)}">${icon('trash')}</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    $$('.ftp-edit').forEach(b => b.onclick = () => {
      const acc = accounts.find(x => x.username === b.dataset.user);
      if (acc) ftpAccountModal(acc);
    });
    $$('.ftp-toggle').forEach(b => b.onclick = action(async () => {
      const user = b.dataset.user;
      const enable = b.dataset.enabled !== '1';
      if (!await confirmOperation(
        `${enable ? 'Enable' : 'Disable'} FTP account?`,
        `${enable ? 'Re-enable' : 'Suspend'} FTP, FTPS, WebDAV, and HTTPS portal access for ${user}.`,
        enable ? 'Enable' : 'Disable'
      )) return;
      if (enable) {
        const acc = accounts.find(x => x.username === user);
        return ftpAccountModal({ ...acc, enabled: true }, true);
      }
      await post('/api/ftp/accounts/update', { username: user, enabled: false, confirm: true });
      notify(`FTP account '${user}' disabled.`);
      await ftpAccountsView(generation);
    }));
    $$('.ftp-del').forEach(b => b.onclick = action(async () => {
      const user = b.dataset.user;
      if (!await confirmOperation(
        'Delete FTP account?',
        `Remove FTP account '${user}' from PureDB and CP-Panel? Files inside the mapped directory are NOT deleted.`,
        'Delete Account'
      )) return;
      await post('/api/ftp/accounts/delete', { username: user, confirm: true });
      notify(`FTP account '${user}' deleted.`);
      await ftpAccountsView(generation);
    }));
  }

  const endpointCards = [
    {
      label: 'HTTPS Web File Transfer Portal',
      badge: cfg.webPortalEnabled ? pill('Cloudflare Ready', 'green') : pill('Disabled', 'amber'),
      value: ep.httpsPortal || `https://${cfg.domain}`,
      hint: 'Browser upload/download portal routed over HTTPS (works through Cloudflare Tunnel).'
    },
    {
      label: 'HTTPS WebDAV Network Drive',
      badge: cfg.webdavEnabled ? pill('Enabled', 'green') : pill('Disabled', 'amber'),
      value: ep.httpsWebdav || `https://${cfg.domain}/dav/`,
      hint: 'Mount as a network drive in Windows Explorer, macOS Finder, or Linux Files.'
    },
    {
      label: 'Explicit FTPS (Nginx Stream Proxy)',
      badge: streamReady ? pill(`Port ${cfg.ftpProxyPort}`, 'green') : pill('Inactive', 'amber'),
      value: ep.ftpsExplicit || `ftps://${cfg.domain}:${cfg.ftpProxyPort}`,
      hint: `Plain FTP reverse proxy: ${ep.ftpReverseProxy || `ftp://${cfg.domain}:${cfg.ftpProxyPort}`}`
    },
    {
      label: 'Implicit FTPS (TLS Terminated)',
      badge: streamReady ? pill(`Port ${cfg.ftpsImplicitPort}`, 'blue') : pill('Inactive', 'amber'),
      value: ep.ftpsImplicit || `ftps://${cfg.domain}:${cfg.ftpsImplicitPort}`,
      hint: 'Dedicated TLS wrapper terminated by Nginx Stream before reaching Pure-FTPd.'
    },
    {
      label: 'Direct LAN / WireGuard Fallback',
      badge: pill('Direct TCP', ''),
      value: ep.lanFallback || `ftps://${cfg.passiveIp}:${cfg.ftpProxyPort}`,
      hint: `Use for native FTP clients when ${cfg.domain} is proxied through Cloudflare (which blocks TCP :21/:990).`
    },
    {
      label: 'Private Loopback Backend',
      badge: pill('Isolated', 'green'),
      value: ep.privateBackend || `127.0.0.1:${cfg.backendPort}`,
      hint: `Pure-FTPd stays bound to loopback · Passive range ${cfg.passiveStart}–${cfg.passiveEnd} proxied via Nginx.`
    }
  ];

  content.innerHTML = `
    <div class="ftp-page">
      <div class="ftp-workspace-heading"><div><span class="eyebrow">FILE TRANSFER</span><h2>Accounts &amp; folder access</h2><p>Manage who can connect, where files are stored, and how they transfer.</p></div></div>
      <div class="ftp-header-bar">
        <div class="ftp-header-meta">
          ${pill(s.active ? 'Pure-FTPd Running' : 'Pure-FTPd Stopped', s.active ? 'green' : 'amber')}
          ${pill(streamReady ? `Stream Proxy :${cfg.ftpProxyPort} / :${cfg.ftpsImplicitPort}` : 'Stream Proxy Inactive', streamReady ? 'blue' : 'amber')}
          ${pill(cfg.tlsMode === 2 ? 'Mandatory FTPS (TLS 2)' : 'Explicit & Implicit FTPS', 'green')}
        </div>
        <div class="ftp-header-actions">
          ${button('ftp-create-btn', 'New FTP Account', 'plus', 'primary small')}
          ${ep.httpsPortal ? `<a href="${esc(ep.httpsPortal)}" target="_blank" rel="noopener noreferrer" class="button secondary small">${icon('globe')} Open Web Portal ↗</a>` : ''}
          ${button('ftp-accounts-refresh', 'Refresh', 'refresh', 'secondary small')}
        </div>
      </div>

      <div class="ftp-stats-grid">
        <div class="ftp-stat-card">
          <span class="ftp-stat-label">FTP Accounts</span>
          <span class="ftp-stat-value">${accounts.length}</span>
          <span class="ftp-stat-sub">${activeAccounts.length} active · ${readOnlyAccounts.length} read-only · ${disabledAccounts.length} disabled</span>
        </div>
        <div class="ftp-stat-card">
          <span class="ftp-stat-label">HTTPS Portal &amp; WebDAV</span>
          <span class="ftp-stat-value"><a href="${esc(ep.httpsPortal || '#')}" target="_blank" rel="noopener noreferrer">${esc(cfg.domain || '—')}</a></span>
          <span class="ftp-stat-sub">Portal ${cfg.webPortalEnabled ? 'enabled' : 'disabled'} · WebDAV ${cfg.webdavEnabled ? 'enabled' : 'disabled'}</span>
        </div>
        <div class="ftp-stat-card">
          <span class="ftp-stat-label">Stream &amp; Passive Ports</span>
          <span class="ftp-stat-value">:${esc(cfg.ftpProxyPort)} / :${esc(cfg.ftpsImplicitPort)}</span>
          <span class="ftp-stat-sub mono">Passive ${esc(cfg.passiveStart)}–${esc(cfg.passiveEnd)} · LAN ${esc(cfg.passiveIp || '—')}</span>
        </div>
      </div>

      <div class="card management-card">
        <div class="ftp-account-heading"><div><h3>Transfer accounts</h3><p>Each account has its own folder, permissions and transfer limits.</p></div></div>
        <div class="ftp-filter-bar">
          <div class="ftp-filter-pills" role="tablist" aria-label="Filter FTP accounts">
            <button type="button" role="tab" aria-selected="${ftpAccountFilter === 'all' ? 'true' : 'false'}" class="ftp-filter-btn ${ftpAccountFilter === 'all' ? 'active' : ''}" data-ftp-filter="all">All (${accounts.length})</button>
            <button type="button" role="tab" aria-selected="${ftpAccountFilter === 'active' ? 'true' : 'false'}" class="ftp-filter-btn ${ftpAccountFilter === 'active' ? 'active' : ''}" data-ftp-filter="active">Active (${activeAccounts.length})</button>
            <button type="button" role="tab" aria-selected="${ftpAccountFilter === 'readonly' ? 'true' : 'false'}" class="ftp-filter-btn ${ftpAccountFilter === 'readonly' ? 'active' : ''}" data-ftp-filter="readonly">Read-Only (${readOnlyAccounts.length})</button>
            <button type="button" role="tab" aria-selected="${ftpAccountFilter === 'disabled' ? 'true' : 'false'}" class="ftp-filter-btn ${ftpAccountFilter === 'disabled' ? 'active' : ''}" data-ftp-filter="disabled">Disabled (${disabledAccounts.length})</button>
            <span id="ftp-visible-count" class="ftp-filter-count" role="status"></span>
          </div>
          <input id="ftp-search-input" class="ftp-search-input" type="search" value="${esc(ftpAccountSearch)}" placeholder="Search username or folder…" aria-label="Search FTP accounts" autocomplete="off">
        </div>
        <div class="table-wrap">
          <table class="management-table">
            <thead>
              <tr>
                <th>USERNAME</th>
                <th>MAPPED FOLDER</th>
                <th>ACCESS</th>
                <th>LIMITS &amp; QUOTA</th>
                <th>STATUS</th>
                <th class="actions-column">ACTIONS</th>
              </tr>
            </thead>
            <tbody id="ftp-accounts-tbody"></tbody>
          </table>
        </div>
      </div>

      <details class="card management-card ftp-connections">
        <summary><span><strong>Connection details</strong><small>Browser portal, network drive and FTPS addresses</small></span><span class="pill">6 endpoints</span></summary>
        <div class="ftp-endpoints-grid">
          ${endpointCards.map(item => `
            <div class="ftp-endpoint-card">
              <div class="ftp-endpoint-top">
                <span class="ftp-endpoint-label">${esc(item.label)}</span>
                ${item.badge}
              </div>
              <div class="ftp-endpoint-code-row">
                <code class="ftp-endpoint-code" title="${esc(item.value)}">${esc(item.value)}</code>
                <button type="button" class="button secondary small ftp-copy-btn" data-copy-val="${esc(item.value)}" data-copy-label="${esc(item.label)}" title="Copy endpoint">${icon('copy')} Copy</button>
              </div>
              <span class="ftp-endpoint-hint">${esc(item.hint)}</span>
            </div>
          `).join('')}
        </div>
      </details>
    </div>
  `;

  renderAccountRows();

  bind('ftp-create-btn', () => ftpAccountModal(null));
  bind('ftp-accounts-refresh', () => ftpAccountsView(generation));

  $$('[data-ftp-filter]').forEach(btn => {
    btn.onclick = () => {
      ftpAccountFilter = btn.dataset.ftpFilter || 'all';
      $$('[data-ftp-filter]').forEach(b => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
      });
      renderAccountRows();
    };
  });

  const searchEl = $('#ftp-search-input');
  if (searchEl) {
    searchEl.oninput = () => {
      ftpAccountSearch = searchEl.value;
      renderAccountRows();
    };
  }

  $$('.ftp-copy-btn').forEach(btn => {
    btn.onclick = () => ftpCopyText(btn.dataset.copyVal, btn.dataset.copyLabel || 'endpoint');
  });
}

function ftpAccountModal(existing, requirePasswordOnEnable = false) {
  const isEdit = Boolean(existing);
  openModal(isEdit ? `Edit FTP Account · ${existing.username}` : 'Create New FTP Account', `
    <form id="ftp-acc-form" class="modal-form">
      <div class="modal-body ftp-modal-form">
        <div class="ftp-form-grid">
          <div class="ftp-field">
            <label for="fa-user">Username</label>
            <input id="fa-user" value="${esc(existing?.username || '')}" ${isEdit ? 'readonly' : 'required'} placeholder="e.g. cyberpross" autocomplete="off">
          </div>
          <div class="ftp-field">
            <label for="fa-pass">${isEdit ? (requirePasswordOnEnable ? 'Password (required to re-enable)' : 'New Password (optional)') : 'Password'}</label>
            <div class="ftp-pass-row">
              <input id="fa-pass" type="text" autocomplete="new-password" ${!isEdit || requirePasswordOnEnable ? 'required minlength="8"' : ''} placeholder="${isEdit ? 'Leave blank to keep current' : 'Min 8 characters'}">
              <button type="button" id="fa-gen" class="button secondary small">Generate</button>
            </div>
          </div>
          <div class="ftp-field span-2">
            <label for="fa-dir">Mapped Host Directory</label>
            <input id="fa-dir" value="${esc(existing?.homeDir || '/mnt/Main1/Media')}" required placeholder="/mnt/Main1/Media" autocomplete="off">
          </div>
        </div>

        <div class="ftp-presets-wrap">
          <span class="ftp-presets-label">Quick folder presets</span>
          <div class="ftp-presets-row">
            <button type="button" class="button secondary small fa-preset" data-dir="/mnt/Main1/Media">/mnt/Main1/Media</button>
            <button type="button" class="button secondary small fa-preset" data-dir="/mnt/Main1/Media/Movies">/mnt/Main1/Media/Movies</button>
            <button type="button" class="button secondary small fa-preset" data-dir="/mnt/Main1/Media/TV">/mnt/Main1/Media/TV</button>
            <button type="button" class="button secondary small fa-preset" data-dir="/mnt/Main1/AI-Knowledge/custom">/mnt/Main1/AI-Knowledge/custom</button>
            <button type="button" class="button secondary small fa-preset" data-dir="/var/www">/var/www</button>
          </div>
        </div>

        <div class="ftp-form-grid">
          <div class="ftp-field span-2">
            <label for="fa-desc">Description</label>
            <input id="fa-desc" value="${esc(existing?.description || '')}" placeholder="e.g. Jellyfin Media Library">
          </div>
          <div class="ftp-field">
            <label for="fa-up">Upload Limit (KB/s)</label>
            <input id="fa-up" type="number" min="0" value="${existing?.uploadKbps || 0}">
            <span class="ftp-field-help">Set 0 for unlimited upload speed.</span>
          </div>
          <div class="ftp-field">
            <label for="fa-dn">Download Limit (KB/s)</label>
            <input id="fa-dn" type="number" min="0" value="${existing?.downloadKbps || 0}">
            <span class="ftp-field-help">Set 0 for unlimited download speed.</span>
          </div>
          <div class="ftp-field">
            <label for="fa-quota">Disk Quota (MB)</label>
            <input id="fa-quota" type="number" min="0" value="${existing?.quotaMb || 0}">
            <span class="ftp-field-help">Set 0 for unlimited storage quota.</span>
          </div>
        </div>

        <div class="ftp-checkbox-list">
          <label class="ftp-checkbox-label"><input id="fa-ro" type="checkbox" ${existing?.readOnly ? 'checked' : ''}><span>Read-Only access (blocks uploads, edits, and deletions)</span></label>
          <label class="ftp-checkbox-label"><input id="fa-en" type="checkbox" ${existing?.enabled !== false ? 'checked' : ''}><span>Account enabled</span></label>
        </div>
        <p class="form-error" role="alert"></p>
      </div>
      <div class="form-actions">
        <button type="button" class="button secondary" data-modal-close>Cancel</button>
        <button type="submit" class="button primary">${isEdit ? 'Save Changes' : 'Create FTP Account'}</button>
      </div>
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
  const s = d.service || {};

  content.innerHTML = `
    <div class="ftp-page">
      <div class="ftp-header-bar">
        <div class="ftp-header-meta">
          ${pill(s.active ? 'Pure-FTPd Active' : 'Pure-FTPd Stopped', s.active ? 'green' : 'amber')}
          ${pill(cfg.tlsMode === 2 ? 'TLS 2 · Mandatory FTPS' : 'TLS 1 · Explicit + Implicit FTPS', 'blue')}
          ${pill(tls.present ? 'TLS Cert Installed' : 'TLS Cert Missing', tls.present ? 'green' : 'amber')}
        </div>
        <div class="ftp-header-actions">
          ${button('ftp-settings-refresh', 'Refresh', 'refresh', 'secondary small')}
        </div>
      </div>

      <div class="card management-card">
        <div class="card-header">
          <div>
            <h2>Reverse Proxy &amp; FTP Security Configuration</h2>
            <p>Manages Nginx TCP Stream FTP/FTPS proxy, HTTPS portal routing, loopback backend isolation, and TLS policy</p>
          </div>
        </div>
        <form id="ftp-cfg-form" class="ftp-settings-form">
          <div class="ftp-section">
            <div class="ftp-section-head">
              <h3>Domain &amp; Proxy Ports</h3>
              <p>Public hostname and port bindings exposed through Nginx Stream and HTTPS reverse proxy.</p>
            </div>
            <div class="ftp-form-grid">
              <div class="ftp-field">
                <label for="fc-domain">Public Domain (HTTPS &amp; WebDAV)</label>
                <input id="fc-domain" value="${esc(cfg.domain || '')}" required placeholder="ft.cyberpross.cc">
              </div>
              <div class="ftp-field">
                <label for="fc-ip">Passive / LAN Proxy IP</label>
                <input id="fc-ip" value="${esc(cfg.passiveIp || '')}" required placeholder="192.168.1.10">
              </div>
              <div class="ftp-field">
                <label for="fc-port">FTP / Explicit FTPS Proxy Port</label>
                <input id="fc-port" type="number" min="1" max="65535" value="${esc(cfg.ftpProxyPort)}" required>
              </div>
              <div class="ftp-field">
                <label for="fc-ftps">Implicit FTPS (TLS) Proxy Port</label>
                <input id="fc-ftps" type="number" min="1" max="65535" value="${esc(cfg.ftpsImplicitPort)}" required>
              </div>
              <div class="ftp-field">
                <label for="fc-back">Private Backend Port (127.0.0.1)</label>
                <input id="fc-back" type="number" min="1024" max="65535" value="${esc(cfg.backendPort)}" required>
                <span class="ftp-field-help">Pure-FTPd listens privately on loopback only; Nginx forwards traffic here.</span>
              </div>
              <div class="ftp-field">
                <label for="fc-tls">FTPS TLS Policy</label>
                <select id="fc-tls">
                  <option value="1" ${cfg.tlsMode === 1 ? 'selected' : ''}>Explicit FTPS + Implicit FTPS (TLS 1)</option>
                  <option value="2" ${cfg.tlsMode === 2 ? 'selected' : ''}>Mandatory FTPS Only — Reject Cleartext (TLS 2)</option>
                </select>
              </div>
            </div>
          </div>

          <div class="ftp-section">
            <div class="ftp-section-head">
              <h3>Passive Data Range &amp; Connection Limits</h3>
              <p>Control passive data port allocation, concurrency caps, and idle session timeouts.</p>
            </div>
            <div class="ftp-form-grid">
              <div class="ftp-field">
                <label for="fc-pstart">Passive Port Start</label>
                <input id="fc-pstart" type="number" min="1024" max="65535" value="${esc(cfg.passiveStart)}" required>
              </div>
              <div class="ftp-field">
                <label for="fc-pend">Passive Port End</label>
                <input id="fc-pend" type="number" min="1024" max="65535" value="${esc(cfg.passiveEnd)}" required>
              </div>
              <div class="ftp-field">
                <label for="fc-max">Max Total Clients</label>
                <input id="fc-max" type="number" min="1" max="500" value="${esc(cfg.maxClients)}" required>
              </div>
              <div class="ftp-field">
                <label for="fc-perip">Max Clients Per IP</label>
                <input id="fc-perip" type="number" min="1" max="50" value="${esc(cfg.maxClientsPerIp)}" required>
              </div>
              <div class="ftp-field">
                <label for="fc-idle">Idle Timeout (minutes)</label>
                <input id="fc-idle" type="number" min="1" max="120" value="${esc(cfg.maxIdleMinutes)}" required>
              </div>
            </div>
          </div>

          <div class="ftp-section">
            <div class="ftp-section-head">
              <h3>HTTPS Portal &amp; WebDAV Endpoints</h3>
              <p>Enable Cloudflare-compatible HTTPS file transfers alongside native FTPS.</p>
            </div>
            <div class="ftp-toggle-grid">
              <label class="ftp-toggle-card">
                <input id="fc-web" type="checkbox" ${cfg.webPortalEnabled ? 'checked' : ''}>
                <span class="ftp-toggle-copy">
                  <strong>Secured HTTPS Web File Transfer Portal</strong>
                  <span>Serves the browser portal at <code class="mono">https://${esc(cfg.domain || '')}</code></span>
                </span>
              </label>
              <label class="ftp-toggle-card">
                <input id="fc-dav" type="checkbox" ${cfg.webdavEnabled ? 'checked' : ''}>
                <span class="ftp-toggle-copy">
                  <strong>HTTPS WebDAV Network Drive</strong>
                  <span>Exposes WebDAV mount endpoint at <code class="mono">https://${esc(cfg.domain || '')}/dav/</code></span>
                </span>
              </label>
            </div>
          </div>

          <p class="form-error" role="alert"></p>
          <div class="ftp-settings-footer">
            <button type="submit" class="button primary">${icon('check')} Save &amp; Reload Pure-FTPd + Nginx</button>
          </div>
        </form>
      </div>

      <div class="card management-card">
        <div class="toolbar">
          <div class="section-table-heading">
            <h2>FTPS TLS Certificate</h2>
            <span class="count-inline"><code>${esc(tls.path || '/etc/ssl/private/pure-ftpd.pem')}</code></span>
          </div>
          <div class="row-actions">
            ${button('ftp-regen-tls', 'Regenerate 4096-bit TLS Cert', 'lock', 'secondary small')}
          </div>
        </div>
        <div class="ftp-cert-grid">
          <div class="ftp-cert-item">
            <span class="ftp-cert-label">Certificate Status</span>
            <span class="ftp-cert-value">${tls.present ? pill('Installed (0600)', 'green') : pill('Not generated', 'amber')}</span>
          </div>
          <div class="ftp-cert-item">
            <span class="ftp-cert-label">Expires</span>
            <span class="ftp-cert-value">${esc(tls.expiresAt || 'N/A')}</span>
          </div>
          <div class="ftp-cert-item span-2">
            <span class="ftp-cert-label">Subject</span>
            <span class="ftp-cert-value mono">${esc(tls.subject || 'N/A')}</span>
          </div>
          <div class="ftp-cert-item span-2">
            <span class="ftp-cert-label">SHA-256 Fingerprint</span>
            <span class="ftp-cert-value">
              <code class="mono">${esc(tls.sha256 || 'N/A')}</code>
              ${tls.sha256 ? `<button type="button" id="ftp-copy-sha" class="button secondary small">${icon('copy')} Copy</button>` : ''}
            </span>
          </div>
        </div>
      </div>
    </div>
  `;

  bind('ftp-settings-refresh', () => ftpSettingsView(generation));
  if (tls.sha256) {
    bind('ftp-copy-sha', () => ftpCopyText(tls.sha256, 'SHA-256 fingerprint'));
  }

  form('ftp-cfg-form', async () => {
    if (!await confirmOperation(
      'Apply FTP & Reverse Proxy Config?',
      'Validates Nginx stream + HTTP reverse proxy configs (with automatic rollback on error) and reloads Pure-FTPd and Nginx.',
      'Apply & Reload'
    )) return;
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
    if (!await confirmOperation(
      'Regenerate FTPS TLS Certificate?',
      'Generates a fresh 4096-bit SAN certificate and restarts Pure-FTPd and Nginx.',
      'Regenerate'
    )) return;
    await post('/api/ftp/service', { action: 'regenerate_tls', confirm: true });
    notify('FTPS TLS certificate regenerated.');
    await ftpSettingsView(generation);
  });
}

async function ftpServiceView(id) {
  const [d, logData] = await Promise.all([api('/api/ftp/status'), api('/api/ftp/logs?lines=120')]);
  if (id !== generation) return;
  const s = d.service || {};
  const sessions = Array.isArray(d.activeSessions) ? d.activeSessions : [];
  const listeners = Array.isArray(s.listeners) ? s.listeners : [];
  const transferText = logData.transferLog || 'No transfers logged yet.';
  const serviceText = logData.serviceLog || 'No systemd journal entries yet.';

  function renderLogPane() {
    const pre = $('#ftp-log-output');
    if (pre) pre.textContent = ftpLogView === 'service' ? serviceText : transferText;
    $$('[data-ftp-log-tab]').forEach(btn => {
      const active = btn.dataset.ftpLogTab === ftpLogView;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  content.innerHTML = `
    <div class="ftp-page">
      <div class="ftp-header-bar">
        <div class="ftp-header-meta">
          ${pill(s.active ? `Pure-FTPd Active (${s.subState || 'running'})` : `Pure-FTPd ${s.subState || 'Stopped'}`, s.active ? 'green' : 'amber')}
          ${pill(s.nginxActive ? 'Nginx Proxy Active' : 'Nginx Proxy Stopped', s.nginxActive ? 'green' : 'red')}
          <span class="git-header-domain mono">PID ${esc(s.mainPid || 'N/A')}</span>
        </div>
        <div class="ftp-header-actions">
          ${!s.active ? button('ftp-act-start', 'Start', 'play', 'primary small') : ''}
          ${s.active ? button('ftp-act-restart', 'Restart', 'refresh', 'secondary small') : ''}
          ${s.active ? button('ftp-act-reload', 'Sync & Reload Proxy', 'check', 'secondary small') : ''}
          ${s.active ? button('ftp-act-stop', 'Stop', 'stop', 'danger small') : ''}
          ${button('ftp-svc-refresh', 'Refresh', 'refresh', 'secondary small')}
        </div>
      </div>

      <div class="ftp-stats-grid">
        <div class="ftp-stat-card">
          <span class="ftp-stat-label">FTP Engine</span>
          <span class="ftp-stat-value">${esc(d.engine || 'Pure-FTPd (Native)')}</span>
          <span class="ftp-stat-sub mono">pure-ftpd.service · PID ${esc(s.mainPid || 'N/A')}</span>
        </div>
        <div class="ftp-stat-card">
          <span class="ftp-stat-label">Active Sessions</span>
          <span class="ftp-stat-value">${sessions.length}</span>
          <span class="ftp-stat-sub">${sessions.length ? 'Live transfer connections active' : 'No active client transfers right now'}</span>
        </div>
        <div class="ftp-stat-card">
          <span class="ftp-stat-label">Active Listeners</span>
          <div class="ftp-listener-pills">
            ${listeners.length ? listeners.map(l => `<code class="ftp-path-code">${esc(l)}</code>`).join('') : '<span class="muted">No active listeners detected</span>'}
          </div>
        </div>
      </div>

      <div class="card management-card">
        <div class="toolbar">
          <div class="section-table-heading">
            <h2>Active FTP Sessions</h2>
            <span class="count-inline">${sessions.length} connected</span>
          </div>
        </div>
        <div class="table-wrap">
          <table class="management-table">
            <thead>
              <tr>
                <th>USER</th>
                <th>CLIENT IP</th>
                <th>STATE</th>
                <th>FILE</th>
                <th>DURATION</th>
              </tr>
            </thead>
            <tbody>
              ${sessions.length ? sessions.map(x => `
                <tr>
                  <td><strong>${esc(x.user)}</strong></td>
                  <td class="mono">${esc(x.clientIp)}</td>
                  <td>${pill(x.state, 'blue')}</td>
                  <td><code class="ftp-path-code">${esc(x.file || '—')}</code></td>
                  <td class="mono">${esc(x.durationSec)}s</td>
                </tr>
              `).join('') : '<tr><td colspan="5" class="ftp-empty-row">No active FTP transfer sessions right now.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card management-card">
        <div class="ftp-filter-bar">
          <div class="ftp-log-tabs" role="tablist" aria-label="FTP log viewer">
            <button type="button" role="tab" aria-selected="${ftpLogView === 'transfer' ? 'true' : 'false'}" class="ftp-filter-btn ${ftpLogView === 'transfer' ? 'active' : ''}" data-ftp-log-tab="transfer">Pure-FTPd Transfer Log</button>
            <button type="button" role="tab" aria-selected="${ftpLogView === 'service' ? 'true' : 'false'}" class="ftp-filter-btn ${ftpLogView === 'service' ? 'active' : ''}" data-ftp-log-tab="service">Systemd Service Journal</button>
          </div>
          <div class="ftp-header-actions">
            <button type="button" id="ftp-copy-log" class="button secondary small">${icon('copy')} Copy Log</button>
            ${button('ftp-log-refresh', 'Refresh Logs', 'refresh', 'secondary small')}
          </div>
        </div>
        <div class="ftp-log-body">
          <pre id="ftp-log-output" class="ftp-log-pre"></pre>
        </div>
      </div>
    </div>
  `;

  renderLogPane();

  bind('ftp-svc-refresh', () => ftpServiceView(generation));
  bind('ftp-log-refresh', () => ftpServiceView(generation));
  bind('ftp-copy-log', () => ftpCopyText(ftpLogView === 'service' ? serviceText : transferText, ftpLogView === 'service' ? 'service journal' : 'transfer log'));

  $$('[data-ftp-log-tab]').forEach(btn => {
    btn.onclick = () => {
      ftpLogView = btn.dataset.ftpLogTab || 'transfer';
      renderLogPane();
    };
  });

  for (const act of ['start', 'stop', 'restart', 'reload']) {
    bind('ftp-act-' + act, async () => {
      if (!await confirmOperation(
        `${act[0].toUpperCase() + act.slice(1)} FTP Service?`,
        `Execute '${act}' on pure-ftpd.service and sync Nginx reverse proxy.`,
        act[0].toUpperCase() + act.slice(1)
      )) return;
      await post('/api/ftp/service', { action: act, confirm: true });
      notify(`FTP service '${act}' completed.`);
      await ftpServiceView(generation);
    });
  }
}
