(() => {
  const LEGACY_STORAGE_KEY = 'cyberpross_ai_chat_threads_v1';
  const PREFS_KEY = 'cyberpross_ai_chat_prefs_v3';

  const MODEL_META = {
    'cp-lgb-coder': {short: 'Coder 3B', label: 'Coder 3B · Speculative'},
    'cp-lgb-deep': {short: 'Deep 7B', label: 'Deep 7B · Speculative'},
    'cp-lgb-uncensored': {short: 'Dolphin 3B', label: 'Dolphin 3B · Uncensored'},
    'cp-lgb-uncensored-fast': {short: 'Dolphin 1B', label: 'Dolphin 1B · Instant Uncensored'},
    'cp-lgb-fast': {short: 'Fast 1.5B', label: 'Fast 1.5B · Hybrid'},
    'cp-lgb-gpu': {short: 'Instant 0.5B', label: 'Instant 0.5B · GT 740'},
    'cp-lgb-parallel': {short: 'Parallel', label: 'Parallel · Multi-lane'},
    'cp-lgb': {short: 'Coder 3B', label: 'Auto · Coder 3B'}
  };

  const STARTERS = [
    {title: 'Check resources', subtitle: 'Available memory and disk space', prompt: 'Show available memory and disk space in the VM.'},
    {title: 'Inspect the system', subtitle: 'Operating system and kernel version', prompt: 'Report the OS and kernel version in the VM.'},
    {title: 'Check service health', subtitle: 'Failed services and uptime', prompt: 'Show failed services and uptime in the VM.'},
    {title: 'Check the VM clock', subtitle: 'Current guest time and timezone', prompt: 'Show the current time in the VM.'}
  ];

  const el = {
    app: document.getElementById('app'),
    sidebar: document.getElementById('sidebar'),
    sidebarBackdrop: document.getElementById('sidebar-backdrop'),
    sidebarOpen: document.getElementById('sidebar-open'),
    sidebarClose: document.getElementById('sidebar-close'),
    userAvatar: document.getElementById('user-avatar'),
    brandUser: document.getElementById('brand-user'),
    brandRole: document.getElementById('brand-role'),
    logoutBtn: document.getElementById('logout-btn'),
    newChatBtn: document.getElementById('new-chat-btn'),
    threadSearch: document.getElementById('thread-search'),
    threadList: document.getElementById('thread-list'),
    threadTitle: document.getElementById('thread-title'),

    // Menus & Triggers
    modelMenuBtn: document.getElementById('model-menu-btn'),
    modelMenuLabel: document.getElementById('model-menu-label'),
    modelMenu: document.getElementById('model-menu'),
    modesMenuBtn: document.getElementById('modes-menu-btn'),
    modesMenu: document.getElementById('modes-menu'),
    modesBadge: document.getElementById('modes-badge'),
    envMenuBtn: document.getElementById('env-menu-btn'),
    envMenu: document.getElementById('env-menu'),
    threadMenuBtn: document.getElementById('thread-menu-btn'),
    threadMenu: document.getElementById('thread-menu'),
    cmdMenuBtn: document.getElementById('cmd-menu-btn'),
    cmdMenu: document.getElementById('cmd-menu'),

    // Capability Switches
    agentToggle: document.getElementById('agent-toggle'),
    planToggle: document.getElementById('plan-toggle'),
    conciseToggle: document.getElementById('concise-toggle'),
    ragToggle: document.getElementById('rag-toggle'),
    sandboxToggle: document.getElementById('sandbox-toggle'),
    telemetryToggle: document.getElementById('telemetry-toggle'),

    // Environment & VM
    statusDot: document.getElementById('status-dot'),
    statusShort: document.getElementById('status-short'),
    statusLabel: document.getElementById('status-label'),
    workerPills: document.getElementById('worker-pills'),
    kbStat: document.getElementById('kb-stat'),
    vmStatVal: document.getElementById('vm-stat-val'),
    vmControls: document.getElementById('vm-controls'),
    vmStartBtn: document.getElementById('vm-start-btn'),
    vmStopBtn: document.getElementById('vm-stop-btn'),
    vmResetBtn: document.getElementById('vm-reset-btn'),

    // Thread Actions
    exportMdBtn: document.getElementById('export-md-btn'),
    exportPdfBtn: document.getElementById('export-pdf-btn'),
    clearBtn: document.getElementById('clear-btn'),
    deleteThreadBtn: document.getElementById('delete-thread-btn'),

    // Workspace
    workspaceBtn: document.getElementById('workspace-btn'),
    workspaceModal: document.getElementById('workspace-modal'),
    workspaceClose: document.getElementById('workspace-close'),

    // Workspace & Composer
    dropZone: document.getElementById('drop-zone'),
    dropOverlay: document.getElementById('drop-overlay'),
    messagesScroll: document.getElementById('messages-scroll'),
    messages: document.getElementById('messages'),
    scrollBottomBtn: document.getElementById('scroll-bottom-btn'),
    streamBar: document.getElementById('stream-bar'),
    streamBarText: document.getElementById('stream-bar-text'),
    streamStopInline: document.getElementById('stream-stop-inline'),
    toastBar: document.getElementById('toast-bar'),
    composerForm: document.getElementById('composer-form'),
    attachmentsRow: document.getElementById('attachments-row'),
    attachBtn: document.getElementById('attach-btn'),
    fileInput: document.getElementById('file-input'),
    activeChips: document.getElementById('active-chips'),
    promptInput: document.getElementById('prompt-input'),
    sendBtn: document.getElementById('send-btn'),
    stopBtn: document.getElementById('stop-btn'),

    // Lightbox
    lightbox: document.getElementById('lightbox'),
    lightboxImg: document.getElementById('lightbox-img'),
    lightboxClose: document.getElementById('lightbox-close')
  };

  const MENUS = [
    {btn: el.modelMenuBtn, panel: el.modelMenu},
    {btn: el.modesMenuBtn, panel: el.modesMenu},
    {btn: el.envMenuBtn, panel: el.envMenu},
    {btn: el.threadMenuBtn, panel: el.threadMenu},
    {btn: el.cmdMenuBtn, panel: el.cmdMenu}
  ];

  let threads = [];
  let activeThread = null;
  let currentUser = null;
  let prefs = loadPrefs();
  let pendingAttachments = [];
  let activeAbort = null;
  let isStreaming = false;
  let searchFilter = '';
  let toastTimer = null;
  let dragDepth = 0;
  let userNearBottom = true;

  function updateScrollCue() {
    if (!el.messagesScroll) return;
    const gap = el.messagesScroll.scrollHeight - el.messagesScroll.scrollTop - el.messagesScroll.clientHeight;
    userNearBottom = gap < 120;
    if (el.scrollBottomBtn) {
      el.scrollBottomBtn.classList.toggle('hidden', userNearBottom || el.messagesScroll.scrollHeight <= el.messagesScroll.clientHeight + 80);
    }
  }

  function scrollToBottom(smooth = false) {
    if (!el.messagesScroll) return;
    userNearBottom = true;
    if (smooth && typeof el.messagesScroll.scrollTo === 'function') {
      el.messagesScroll.scrollTo({top: el.messagesScroll.scrollHeight, behavior: 'smooth'});
    } else {
      el.messagesScroll.scrollTop = el.messagesScroll.scrollHeight;
    }
    if (el.scrollBottomBtn) el.scrollBottomBtn.classList.add('hidden');
  }

  function loginPath() {
    return window.location.pathname.startsWith('/ai-chat') ? '/ai-login' : '/login';
  }

  function redirectToLogin() {
    window.location.replace(loginPath());
  }

  function uid() {
    return 't_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      return {
        model: MODEL_META[p.model] ? p.model : 'cp-lgb-coder',
        useRag: p.useRag !== false,
        useSandbox: p.useSandbox !== false,
        agentMode: p.agentMode === true,
        concise: p.concise !== false,
        includeTelemetry: p.includeTelemetry === true
      };
    } catch {
      return {model: 'cp-lgb-coder', useRag: true, useSandbox: true, agentMode: false, concise: true, includeTelemetry: false, planMode: false};
    }
  }

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
  }

  function showToast(msg) {
    el.toastBar.textContent = msg;
    el.toastBar.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toastBar.classList.add('hidden'), 3000);
  }

  function makeTitle(text) {
    const clean = String(text)
      .replace(/^\/(fast|1\.5b|hybrid|gpu|0\.5b|coder|3b|deep|7b|parallel|auto|vm|browse|fetch|agent)\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    return clean.length > 46 ? clean.slice(0, 45) + '…' : (clean || 'New chat');
  }

  // Popover Menu Management
  function closeAllMenus() {
    for (const m of MENUS) {
      m.panel.classList.add('hidden');
      m.btn.setAttribute('aria-expanded', 'false');
    }
  }

  for (const m of MENUS) {
    m.btn.addEventListener('click', ev => {
      ev.stopPropagation();
      const willOpen = m.panel.classList.contains('hidden');
      closeAllMenus();
      if (willOpen) {
        m.panel.classList.remove('hidden');
        m.btn.setAttribute('aria-expanded', 'true');
      }
    });
    m.panel.addEventListener('click', ev => ev.stopPropagation());
  }
  document.addEventListener('click', closeAllMenus);

  // Lightbox
  function openLightbox(src) {
    el.lightboxImg.src = src;
    el.lightbox.classList.remove('hidden');
  }
  function closeLightbox() {
    el.lightbox.classList.add('hidden');
    el.lightboxImg.removeAttribute('src');
  }
  el.lightboxClose.addEventListener('click', closeLightbox);
  el.lightbox.addEventListener('click', ev => { if (ev.target === el.lightbox) closeLightbox(); });

  // Sidebar collapse & mobile drawer
  function isMobile() { return window.innerWidth <= 860; }
  function syncSidebarForViewport() {
    if (isMobile()) {
      el.app.classList.remove('sidebar-collapsed');
      el.sidebar.classList.remove('mobile-open');
      el.sidebarBackdrop.classList.add('hidden');
    } else {
      el.sidebar.classList.remove('mobile-open');
      el.sidebarBackdrop.classList.add('hidden');
    }
  }
  function openSidebar() {
    if (isMobile()) {
      el.app.classList.remove('sidebar-collapsed');
      el.sidebar.classList.add('mobile-open');
      el.sidebarBackdrop.classList.remove('hidden');
    } else {
      el.sidebar.classList.remove('mobile-open');
      el.sidebarBackdrop.classList.add('hidden');
      el.app.classList.remove('sidebar-collapsed');
    }
  }
  function closeSidebar() {
    if (isMobile()) {
      el.sidebar.classList.remove('mobile-open');
      el.sidebarBackdrop.classList.add('hidden');
    } else {
      el.app.classList.add('sidebar-collapsed');
      el.sidebar.classList.remove('mobile-open');
      el.sidebarBackdrop.classList.add('hidden');
    }
  }
  el.sidebarOpen.addEventListener('click', openSidebar);
  el.sidebarClose.addEventListener('click', closeSidebar);
  el.sidebarBackdrop.addEventListener('click', closeSidebar);
  window.addEventListener('resize', () => {
    // Keep states exclusive when crossing breakpoint.
    if (isMobile()) {
      el.app.classList.remove('sidebar-collapsed');
    } else {
      el.sidebar.classList.remove('mobile-open');
      el.sidebarBackdrop.classList.add('hidden');
    }
  });

  // API Helper
  async function apiJson(url, opts = {}) {
    const method = opts.method || 'GET';
    const headers = {...(opts.headers || {})};
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET') headers['X-Panel-Intent'] = 'manage';
    const resp = await fetch(url, {
      method,
      headers,
      credentials: 'same-origin',
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    });
    if (resp.status === 401) {
      redirectToLogin();
      throw new Error('Authentication required');
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `Request failed (${resp.status})`);
    return data;
  }

  // Sync Controls, Model Radio & Active Chips
  function syncControls() {
    const meta = MODEL_META[prefs.model] || MODEL_META['cp-lgb-coder'];
    el.modelMenuLabel.textContent = meta.short;
    el.modelMenu.querySelectorAll('.model-option').forEach(btn => {
      const selected = btn.dataset.model === prefs.model;
      btn.classList.toggle('selected', selected);
      btn.setAttribute('aria-checked', String(selected));
    });

    const setSwitch = (node, on) => {
      node.classList.toggle('active', on);
      node.setAttribute('aria-checked', String(on));
    };
    setSwitch(el.agentToggle, prefs.agentMode);
    if (el.planToggle) setSwitch(el.planToggle, prefs.planMode === true);
    setSwitch(el.conciseToggle, prefs.concise);
    setSwitch(el.ragToggle, prefs.useRag);
    setSwitch(el.sandboxToggle, prefs.useSandbox);
    setSwitch(el.telemetryToggle, prefs.includeTelemetry);

    let armedCount = 0;
    if (prefs.agentMode) armedCount++;
    if (prefs.includeTelemetry) armedCount++;
    el.modesBadge.textContent = String(armedCount);
    el.modesBadge.classList.toggle('hidden', armedCount === 0);

    // Compact active chips in composer footer (only for non-default armed modes)
    el.activeChips.innerHTML = '';
    const chips = [];
    if (prefs.agentMode) {
      chips.push({label: 'Agent', onRemove: () => { prefs.agentMode = false; savePrefs(); syncControls(); }});
    }
    if (prefs.includeTelemetry && currentUser?.role === 'admin') {
      chips.push({label: 'Live host', onRemove: () => { prefs.includeTelemetry = false; savePrefs(); syncControls(); }});
    }
    if (!prefs.concise) {
      chips.push({label: 'Detailed', onRemove: () => { prefs.concise = true; savePrefs(); syncControls(); }});
    }
    for (const c of chips) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mode-chip';
      btn.innerHTML = `<span>${escapeHtml(c.label)}</span><span aria-hidden="true">&times;</span>`;
      btn.title = `Turn off ${c.label}`;
      btn.addEventListener('click', c.onRemove);
      el.activeChips.appendChild(btn);
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Safe Markdown Renderer
  function renderInline(text) {
    let out = escapeHtml(text);
    out = out.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return out;
  }

  function renderMarkdown(md) {
    const src = String(md || '').replace(/\r\n/g, '\n');
    const blocks = [];
    // Match both closed ```lang ... ``` blocks and an unclosed trailing ```lang ... block while streaming
    const fenceRe = /```([a-zA-Z0-9_+-]*)[ \t]*\n([\s\S]*?)(?:```|$)/g;
    let last = 0;
    let m;
    while ((m = fenceRe.exec(src)) !== null) {
      if (m.index > last) blocks.push({type: 'text', value: src.slice(last, m.index)});
      blocks.push({type: 'code', lang: m[1] || 'text', value: m[2].replace(/\n$/, '')});
      last = m.index + m[0].length;
    }
    if (last < src.length) blocks.push({type: 'text', value: src.slice(last)});

    const nextNonBlankIdx = (lines, start) => {
      let k = start;
      while (k < lines.length && !lines[k].trim()) k++;
      return k;
    };

    const htmlParts = [];
    for (const blk of blocks) {
      if (blk.type === 'code') {
        const lang = escapeHtml(blk.lang || 'text');
        const code = escapeHtml(blk.value);
        htmlParts.push(
          `<div class="code-block"><div class="code-head"><span>${lang}</span><button class="copy-code-btn" type="button">Copy</button></div><pre><code>${code}</code></pre></div>`
        );
        continue;
      }
      const lines = blk.value.split('\n');
      let i = 0;
      while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) { i++; continue; }
        if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
          htmlParts.push('<hr>');
          i++;
          continue;
        }
        const hm = line.match(/^(#{1,4})\s+(.+)$/);
        if (hm) {
          const lvl = hm[1].length;
          htmlParts.push(`<h${lvl}>${renderInline(hm[2])}</h${lvl}>`);
          i++;
          continue;
        }
        if (/^\s*>\s?/.test(line)) {
          const quoteLines = [];
          while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
            quoteLines.push(renderInline(lines[i].replace(/^\s*>\s?/, '')));
            i++;
          }
          htmlParts.push(`<blockquote>${quoteLines.join('<br>')}</blockquote>`);
          continue;
        }
        // Markdown table
        if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
          const parseRow = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
          const headers = parseRow(line);
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
            rows.push(parseRow(lines[i]));
            i++;
          }
          const ths = headers.map(h => `<th>${renderInline(h)}</th>`).join('');
          const trs = rows.map(r => `<tr>${r.map(c => `<td>${renderInline(c)}</td>`).join('')}</tr>`).join('');
          htmlParts.push(`<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
          continue;
        }
        // Unordered list (supports loose lists with blank lines between bullets)
        if (/^\s*[-*+]\s+/.test(line)) {
          const items = [];
          while (i < lines.length) {
            if (/^\s*[-*+]\s+/.test(lines[i])) {
              items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*+]\s+/, ''))}</li>`);
              i++;
              continue;
            }
            if (!lines[i].trim()) {
              const next = nextNonBlankIdx(lines, i);
              if (next < lines.length && /^\s*[-*+]\s+/.test(lines[next])) {
                i = next;
                continue;
              }
            }
            break;
          }
          htmlParts.push(`<ul>${items.join('')}</ul>`);
          continue;
        }
        // Ordered list (supports loose lists with blank lines & preserves start="N")
        const olMatch = line.match(/^\s*(\d+)[.)]\s+/);
        if (olMatch) {
          const startNum = Number(olMatch[1]) || 1;
          const items = [];
          while (i < lines.length) {
            if (/^\s*\d+[.)]\s+/.test(lines[i])) {
              items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+[.)]\s+/, ''))}</li>`);
              i++;
              continue;
            }
            if (!lines[i].trim()) {
              const next = nextNonBlankIdx(lines, i);
              if (next < lines.length && /^\s*\d+[.)]\s+/.test(lines[next])) {
                i = next;
                continue;
              }
            }
            break;
          }
          const startAttr = startNum > 1 ? ` start="${startNum}"` : '';
          htmlParts.push(`<ol${startAttr}>${items.join('')}</ol>`);
          continue;
        }
        const para = [];
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^(#{1,4}\s|\s*[-*+]\s|\s*\d+[.)]\s|\s*>\s?|\s*(?:---+|___+|\*\*\*+)\s*$)/.test(lines[i])
        ) {
          para.push(renderInline(lines[i]));
          i++;
        }
        htmlParts.push(`<p>${para.join('<br>')}</p>`);
      }
    }
    return htmlParts.join('');
  }

  function wireCodeCopyButtons(container) {
    container.querySelectorAll('.copy-code-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const code = btn.closest('.code-block')?.querySelector('code')?.textContent || '';
        try {
          await navigator.clipboard.writeText(code);
          btn.textContent = 'Copied';
          setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
        } catch {
          showToast('Copy failed.');
        }
      });
    });
  }

  // Threads Storage
  async function migrateLocalThreadsOnce() {
    try {
      const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return;
      const legacy = JSON.parse(raw);
      if (Array.isArray(legacy) && legacy.length) {
        const res = await apiJson('/api/ai-engine/chat/threads/import', {method: 'POST', body: {threads: legacy}});
        if (res.imported > 0) showToast(`Migrated ${res.imported} local chat(s).`);
      }
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {}
  }

  async function loadServerThreads(preserveActive = true) {
    const res = await apiJson('/api/ai-engine/chat/threads' + (searchFilter ? `?q=${encodeURIComponent(searchFilter)}` : ''));
    threads = Array.isArray(res.threads) ? res.threads : [];
    renderThreads();
    if (preserveActive && activeThread && threads.some(t => t.id === activeThread.id)) return;
    if (!activeThread && threads.length) {
      await openThread(threads[0].id);
    } else if (!threads.length && !activeThread) {
      renderMessages();
    }
  }

  async function openThread(id) {
    if (isStreaming) stopGeneration();
    const data = await apiJson(`/api/ai-engine/chat/threads/${encodeURIComponent(id)}`);
    activeThread = data;
    if (data.model && MODEL_META[data.model]) {
      prefs.model = data.model;
      savePrefs();
      syncControls();
    }
    renderThreads();
    renderMessages();
    if (isMobile()) closeSidebar();
  }

  async function persistThread(thread) {
    if (!thread) return;
    try {
      const saved = await apiJson(`/api/ai-engine/chat/threads/${encodeURIComponent(thread.id)}`, {
        method: 'PUT',
        body: {
          title: thread.title,
          model: thread.model || prefs.model,
          expectedRevision: thread.revision ?? null,
          messages: thread.messages.map(m => ({
            role: m.role,
            content: m.content,
            model: m.model,
            backend: m.backend,
            ragSources: m.ragSources,
            toolMeta: m.toolMeta,
            agentSteps: m.agentSteps,
            stopped: m.stopped,
            elapsedMs: m.elapsedMs,
            tps: m.tps,
            error: m.error,
            attachments: m.attachments,
            usedTelemetry: m.usedTelemetry
          }))
        }
      });
      if (saved && typeof saved.revision === 'number') thread.revision = saved.revision;
      await loadServerThreads(true);
    } catch (err) {
      if (err && /modified in another tab|revision/i.test(String(err.message || ''))) {
        showToast('Updated in another tab — reloaded latest version.');
        await openThread(thread.id).catch(() => {});
      }
    }
  }

  async function deleteThreadById(id) {
    if (isStreaming && activeThread?.id === id) stopGeneration();
    await apiJson(`/api/ai-engine/chat/threads/${encodeURIComponent(id)}`, {method: 'DELETE'});
    if (activeThread?.id === id) activeThread = null;
    await loadServerThreads(false);
    renderMessages();
    showToast('Conversation deleted.');
  }

  function renderThreads() {
    el.threadList.innerHTML = '';
    if (!threads.length) {
      const empty = document.createElement('div');
      empty.className = 'thread-empty';
      empty.textContent = searchFilter ? 'No matching chats.' : 'No saved chats yet.';
      el.threadList.appendChild(empty);
      return;
    }
    for (const t of threads) {
      const item = document.createElement('div');
      item.className = 'thread-item' + (activeThread?.id === t.id ? ' active' : '');
      item.setAttribute('role', 'button');
      item.tabIndex = 0;

      const title = document.createElement('span');
      title.className = 'thread-item-title';
      title.textContent = t.title || 'Untitled';
      item.appendChild(title);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'thread-del';
      del.title = 'Delete conversation';
      del.setAttribute('aria-label', `Delete ${t.title || 'conversation'}`);
      del.innerHTML = '&times;';
      del.addEventListener('click', ev => {
        ev.stopPropagation();
        deleteThreadById(t.id).catch(() => {});
      });
      item.appendChild(del);

      item.addEventListener('click', () => openThread(t.id).catch(() => {}));
      item.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openThread(t.id).catch(() => {}); }
      });
      el.threadList.appendChild(item);
    }
  }

  function buildToolDrawer({label, ok, statusText, output, screenshot}) {
    const det = document.createElement('details');
    det.className = 'tool-card';
    const sum = document.createElement('summary');
    const lbl = document.createElement('span');
    lbl.textContent = label || 'Tool execution';
    const st = document.createElement('span');
    st.className = 'tool-status ' + (ok === false ? 'err' : ok === true ? 'ok' : '');
    st.textContent = statusText || (ok === false ? 'failed' : ok === true ? 'done' : 'running');
    sum.appendChild(lbl);
    sum.appendChild(st);
    det.appendChild(sum);

    const body = document.createElement('div');
    body.className = 'tool-body';
    if (output) {
      const pre = document.createElement('pre');
      pre.textContent = output;
      body.appendChild(pre);
    }
    if (screenshot) {
      const img = document.createElement('img');
      img.className = 'tool-shot';
      img.src = screenshot;
      img.alt = 'Virtual browser capture';
      img.addEventListener('click', () => openLightbox(screenshot));
      body.appendChild(img);
    }
    det.appendChild(body);
    return det;
  }

  function renderMessages(forceScroll = false) {
    el.threadTitle.textContent = activeThread?.title || 'New chat';
    el.messages.innerHTML = '';

    if (!activeThread || !activeThread.messages.length) {
      const wrap = document.createElement('div');
      wrap.className = 'empty-state';
      const head = document.createElement('div');
      head.className = 'empty-heading';
      head.innerHTML = '<h2>AI workbench</h2><p>Write a request, attach a file, or start with a VM check.</p>';
      wrap.appendChild(head);

      const grid = document.createElement('div');
      grid.className = 'starter-grid';
      for (const s of STARTERS) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'starter-card';
        card.innerHTML = `<span class="starter-title">${escapeHtml(s.title)}</span><span class="starter-sub">${escapeHtml(s.subtitle)}</span>`;
        card.addEventListener('click', () => {
          if (!prefs.useSandbox) {
            showToast('Enable Sandbox in Modes to run a VM check.');
            return;
          }
          el.promptInput.value = s.prompt;
          autoResize();
          el.promptInput.focus();
        });
        grid.appendChild(card);
      }
      wrap.appendChild(grid);
      el.messages.appendChild(wrap);
      return;
    }

    for (const m of activeThread.messages) {
      const row = document.createElement('article');
      row.className = `msg msg-${m.role}`;

      if (m.role === 'user') {
        if (Array.isArray(m.attachments) && m.attachments.length) {
          const attRow = document.createElement('div');
          attRow.className = 'msg-attachments';
          for (const a of m.attachments) {
            const chip = document.createElement('span');
            chip.className = 'att-chip';
            chip.textContent = a.name || 'file';
            attRow.appendChild(chip);
          }
          row.appendChild(attRow);
        }
        const bubble = document.createElement('div');
        bubble.className = 'msg-bubble';
        bubble.textContent = m.content || '';
        row.appendChild(bubble);
      } else {
        const activity = document.createElement('details');
        activity.className = 'execution-details';
        const summary = document.createElement('summary');
        summary.textContent = 'Execution details';
        activity.appendChild(summary);
        if (Array.isArray(m.agentSteps) && m.agentSteps.length) {
          for (const st of m.agentSteps) {
            if (st.tool === 'planner' && st.status === 'thinking') continue;
            activity.appendChild(buildToolDrawer({
              label: `Step ${st.step}: ${st.label || st.tool}`,
              ok: st.status === 'done' ? st.ok !== false : (st.status === 'error' ? false : null),
              statusText: st.elapsedMs ? `${(st.elapsedMs / 1000).toFixed(1)}s` : st.status,
              output: st.output || '',
              screenshot: st.screenshot || null
            }));
          }
        }
        if (m.plan && (Array.isArray(m.plan.calls) || m.plan.approvalRequired)) {
          const planCard = document.createElement('div');
          planCard.className = 'agent-plan-card';
          const heading = document.createElement('div');
          heading.className = 'agent-plan-heading';
          const title = m.plan.approvalRequired ? 'Approval required' : 'Plan preview';
          const note = m.plan.steps ? `${m.plan.steps} step(s) — nothing was executed` : (m.plan.note || 'Review before execution');
          heading.innerHTML = `<strong>${escapeHtml(title)}</strong><span>${escapeHtml(note)}</span>`;
          planCard.appendChild(heading);
          const calls = Array.isArray(m.plan.calls) ? m.plan.calls : [];
          if (calls.length) {
            const listEl = document.createElement('ol');
            listEl.className = 'agent-plan-list';
            for (const call of calls) {
              const li = document.createElement('li');
              const code = document.createElement('code');
              code.textContent = call.tool === 'vm_exec' ? String(call.command || '') : String(call.url || call.query || call.tool);
              li.appendChild(code);
              listEl.appendChild(li);
            }
            planCard.appendChild(listEl);
          }
          const runBtn = document.createElement('button');
          runBtn.type = 'button';
          runBtn.className = 'button small agent-plan-run';
          runBtn.textContent = m.plan.approvalRequired ? 'Approve & run' : 'Run for real';
          runBtn.onclick = () => {
            const userMsgs = (thread.messages || []).filter(x => x.role === 'user');
            const promptText = userMsgs.at(-1)?.content || '';
            if (!promptText) return;
            prefs.planMode = false;
            savePrefs();
            thread.pendingApproval = !!m.plan.approvalRequired;
            el.promptInput.value = promptText;
            sendMessage();
          };
          planCard.appendChild(runBtn);
          activity.appendChild(planCard);
        }
        if (m.toolMeta) {
          activity.appendChild(buildToolDrawer({
            label: m.toolMeta.label || 'Tool output',
            ok: m.toolMeta.ok,
            statusText: m.toolMeta.elapsedMs ? `${(m.toolMeta.elapsedMs / 1000).toFixed(1)}s` : (m.toolMeta.ok ? 'done' : 'failed'),
            output: m.toolMeta.output || m.toolMeta.error || '',
            screenshot: m.toolMeta.screenshot || null
          }));
        }
        if (Array.isArray(m.ragSources) && m.ragSources.length) {
          const srcRow = document.createElement('div');
          srcRow.className = 'rag-sources';
          for (const s of m.ragSources) {
            const pill = document.createElement('span');
            pill.className = 'rag-pill';
            pill.textContent = `${s.source}: ${s.title}`;
            srcRow.appendChild(pill);
          }
          row.appendChild(srcRow);
        }

        if (m.error) {
          const errDiv = document.createElement('div');
          errDiv.className = 'msg-error';
          errDiv.textContent = m.error;
          row.appendChild(errDiv);
        } else {
          const body = document.createElement('div');
          body.className = 'msg-body';
          body.innerHTML = renderMarkdown(m.content || (isStreaming && m === activeThread.messages[activeThread.messages.length - 1] ? '…' : ''));
          wireCodeCopyButtons(body);
          row.appendChild(body);
        }
        if (activity.children.length > 1) row.appendChild(activity);

        const footer = document.createElement('div');
        footer.className = 'msg-footer';

        const actions = document.createElement('div');
        actions.className = 'msg-actions';

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'msg-act-btn';
        copyBtn.textContent = 'Copy';
        copyBtn.addEventListener('click', async () => {
          await navigator.clipboard.writeText(m.content || '').catch(() => {});
          showToast('Response copied.');
        });
        actions.appendChild(copyBtn);

        if (m.content && !m.error) {
          const kbBtn = document.createElement('button');
          kbBtn.type = 'button';
          kbBtn.className = 'msg-act-btn';
          kbBtn.textContent = 'Save to KB';
          kbBtn.addEventListener('click', async () => {
            kbBtn.disabled = true;
            try {
              await apiJson('/api/ai-engine/knowledge/add', {
                method: 'POST',
                body: {
                  title: (activeThread?.title || 'Saved playbook').slice(0, 80),
                  category: 'custom',
                  content: m.content
                }
              });
              showToast('Saved to local Knowledge Base.');
            } catch (err) {
              showToast(err.message || 'Save failed.');
            } finally {
              kbBtn.disabled = false;
            }
          });
          actions.appendChild(kbBtn);
        }
        footer.appendChild(actions);

        const metaParts = [];
        if (m.model) metaParts.push(MODEL_META[m.model]?.short || m.model);
        if (m.elapsedMs) metaParts.push(`${(m.elapsedMs / 1000).toFixed(1)}s`);
        if (m.tps) metaParts.push(`${m.tps} tok/s`);
        if (m.stopped) metaParts.push('stopped');
        if (metaParts.length) {
          const meta = document.createElement('span');
          meta.className = 'msg-meta';
          meta.textContent = metaParts.join(' · ');
          footer.appendChild(meta);
        }
        row.appendChild(footer);
      }

      el.messages.appendChild(row);
    }
    if (forceScroll || userNearBottom) {
      el.messagesScroll.scrollTop = el.messagesScroll.scrollHeight;
    }
    updateScrollCue();
  }

  // Attachments
  async function addFiles(fileList) {
    for (const file of Array.from(fileList || [])) {
      if (pendingAttachments.length >= 3) {
        showToast('Maximum 3 attached files per message.');
        break;
      }
      if (file.size > 150 * 1024) {
        showToast(`Skipped ${file.name} (over 150 KB).`);
        continue;
      }
      const content = await file.text().catch(() => '');
      if (content) pendingAttachments.push({name: file.name, content});
    }
    renderAttachments();
  }

  function renderAttachments() {
    el.attachmentsRow.innerHTML = '';
    el.attachmentsRow.classList.toggle('hidden', pendingAttachments.length === 0);
    pendingAttachments.forEach((att, idx) => {
      const chip = document.createElement('span');
      chip.className = 'pending-att';
      chip.innerHTML = `<span>${escapeHtml(att.name)}</span>`;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.setAttribute('aria-label', `Remove ${att.name}`);
      rm.innerHTML = '&times;';
      rm.addEventListener('click', () => {
        pendingAttachments.splice(idx, 1);
        renderAttachments();
      });
      chip.appendChild(rm);
      el.attachmentsRow.appendChild(chip);
    });
  }

  function autoResize() {
    el.promptInput.style.height = 'auto';
    el.promptInput.style.height = Math.min(200, el.promptInput.scrollHeight) + 'px';
  }

  function setStreamingUi(streaming, label = 'Generating response…') {
    isStreaming = streaming;
    el.sendBtn.classList.toggle('hidden', streaming);
    el.stopBtn.classList.toggle('hidden', !streaming);
    el.streamBar.classList.toggle('hidden', !streaming);
    el.streamBarText.textContent = label;
  }

  function stopGeneration() {
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
  }

  function ensureActiveThread(firstPrompt = '') {
    if (!activeThread) {
      activeThread = {
        id: uid(),
        title: firstPrompt ? makeTitle(firstPrompt) : 'New chat',
        model: prefs.model,
        revision: null,
        messages: []
      };
    }
    return activeThread;
  }

  async function sendMessage() {
    const text = el.promptInput.value.trim();
    if (!text || isStreaming) return;

    const thread = ensureActiveThread(text);
    const attached = pendingAttachments.slice();
    pendingAttachments = [];
    renderAttachments();

    const userMsg = {
      role: 'user',
      content: text,
      attachments: attached.map(a => ({name: a.name}))
    };
    thread.messages.push(userMsg);
    if (thread.messages.length === 1) thread.title = makeTitle(text);

    const assistantMsg = {
      role: 'assistant',
      content: '',
      model: prefs.model,
      agentSteps: []
    };
    thread.messages.push(assistantMsg);

    el.promptInput.value = '';
    autoResize();
    renderMessages(true);

    // Deterministic MCP status: /mcp command, or capability/status questions
    // about MCP/HexStrike — answered from a live connection test, never an LLM.
    const mcpInfoQuestion = /\b(mcp|hexstrike)\b/i.test(text) && (
      (/\b(working|status|capable|capabilities|capability|tools?|available|exposed|connected|connection|list)\b/i.test(text)
        && /^(what|which|is|are|does|do|can|could|how|tell|list|show|check|test|verify)\b/i.test(text))
      || /\b(connection test|test the connection|tools (?:are )?exposed|capable of)\b/i.test(text)
    );
    if (/^\/mcp\b/i.test(text) || mcpInfoQuestion) {
      const statusMsg = {role: 'assistant', content: 'Checking MCP connections…', model: 'workspace', agentSteps: []};
      thread.messages.push(statusMsg);
      renderMessages();
      setStreamingUi(true, 'Testing MCP connections…');
      try {
        const status = await apiJson('/api/ai-engine/workspace/mcp/status');
        statusMsg.content = renderMcpStatusMarkdown(status);
        loadWorkspace().catch(() => {});
      } catch (err) {
        statusMsg.content = '';
        statusMsg.error = err.message || 'MCP status check failed.';
      } finally {
        setStreamingUi(false);
        renderMessages();
        await persistThread(thread);
      }
      return;
    }

    // Tool/MCP intents always run through the agent (with approval gates),
    // even when the agent toggle is off — plain chat has no tool access.
    const toolIntent = /\b(mcp|hexstrike)\b/i.test(text)
      || /\b(nmap|nuclei|sqlmap|ffuf|gobuster|hydra|nikto|metasploit|msfconsole|subfinder|httpx|katana|masscan|wfuzz|dirb|searchsploit|enum4linux|whatweb)\b/i.test(text)
      || (/\b(scan|recon|enumerat\w*|pentest|vulnerability assessment)\b/i.test(text) && /\b(perform|run|start|execute|do|launch|generate)\b/i.test(text));
    const useAgent = !/^\/kali(?:\s|$)/i.test(text) && (prefs.agentMode || /^\/agent\b/i.test(text) || toolIntent);
    // Agent runs need a capable lane: tiny/disabled local lanes are upgraded
    // to Dolphin 3B (the uncensored lane kept enabled on this host).
    const weakLanes = ['cp-lgb-uncensored-fast', 'cp-lgb-fast', 'cp-lgb-gpu', 'cp-lgb-coder', 'cp-lgb-deep', 'cp-lgb-parallel', 'cp-lgb'];
    const runModel = useAgent && weakLanes.includes(prefs.model) ? 'cp-lgb-uncensored' : prefs.model;
    assistantMsg.model = runModel;
    if (useAgent && toolIntent && !prefs.agentMode && !/^\/agent\b/i.test(text)) {
      showToast('Tool request detected — running in Agent mode. Impactful actions need your approval.');
    }
    const endpoint = useAgent ? '/api/ai-engine/agent' : '/api/ai-engine/chat';
    const approvalConfirm = useAgent && thread.pendingApproval === true;
    if (approvalConfirm) thread.pendingApproval = false;
    activeAbort = new AbortController();
    setStreamingUi(true, useAgent ? (approvalConfirm ? 'Running approved plan…' : `Agent planning… · ${MODEL_META[runModel]?.short || runModel}`) : `Generating on ${MODEL_META[prefs.model]?.short || prefs.model}…`);

    const t0 = performance.now();
    let tokenCount = 0;

    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Panel-Intent': 'manage'},
        credentials: 'same-origin',
        signal: activeAbort.signal,
        body: JSON.stringify({
          model: runModel,
          concise: prefs.concise,
          useRag: prefs.useRag,
          autoExecute: !useAgent,
          useSandbox: prefs.useSandbox,
          includeTelemetry: prefs.includeTelemetry && currentUser?.role === 'admin',
          dryRun: useAgent && prefs.planMode === true,
          confirm: approvalConfirm,
          attachments: attached,
          messages: thread.messages.slice(0, -1).map(m => ({role: m.role, content: m.content})),
          skillIds: (workspaceState.settings?.enabledSkillIds || []),
          mcpServerIds: (workspaceState.settings?.enabledMcpServerIds || [])
        })
      });

      if (resp.status === 401) {
        redirectToLogin();
        return;
      }
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `Request failed (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let renderScheduled = false;
      let pendingFullRender = false;
      const scheduleRender = (bodyOnly = false) => {
        if (!bodyOnly) pendingFullRender = true;
        if (renderScheduled) return;
        renderScheduled = true;
        requestAnimationFrame(() => {
          const doFull = pendingFullRender;
          renderScheduled = false;
          pendingFullRender = false;
          if (!doFull) {
            const lastBody = el.messages.querySelector('article.msg-assistant:last-of-type .msg-body');
            if (lastBody) {
              lastBody.innerHTML = renderMarkdown(assistantMsg.content || '…');
              wireCodeCopyButtons(lastBody);
              if (userNearBottom) el.messagesScroll.scrollTop = el.messagesScroll.scrollHeight;
              updateScrollCue();
              return;
            }
          }
          renderMessages();
        });
      };

      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        buf += decoder.decode(value, {stream: true});
        let nl;
        while ((nl = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          let ev;
          try { ev = JSON.parse(payload); } catch { continue; }

          if (ev.rag?.sources?.length) {
            assistantMsg.ragSources = ev.rag.sources;
            scheduleRender();
          }
          if (ev.tool) {
            assistantMsg.toolMeta = ev.tool;
            scheduleRender();
          }
          if (ev.agent_step) {
            const idx = assistantMsg.agentSteps.findIndex(s => s.step === ev.agent_step.step && s.tool === ev.agent_step.tool);
            if (idx >= 0) assistantMsg.agentSteps[idx] = ev.agent_step;
            else assistantMsg.agentSteps.push(ev.agent_step);
            el.streamBarText.textContent = ev.agent_step.label || 'Running agent step…';
            scheduleRender();
          }
          if (ev.agent_plan) {
            assistantMsg.plan = ev.agent_plan;
            el.streamBarText.textContent = `Plan ready: ${ev.agent_plan.steps} step(s) — review before running`;
            scheduleRender();
          }
          const delta = ev.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length) {
            assistantMsg.content += delta;
            tokenCount++;
            scheduleRender(true);
          }
          if (ev.error) {
            assistantMsg.error = typeof ev.error === 'string' ? ev.error : (ev.error.message || 'Generation error');
            scheduleRender();
          }
        }
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        assistantMsg.stopped = true;
      } else {
        assistantMsg.error = err.message || 'Failed to stream response.';
      }
    } finally {
      const elapsed = Math.round(performance.now() - t0);
      assistantMsg.elapsedMs = elapsed;
      if (tokenCount > 0 && elapsed > 0) {
        assistantMsg.tps = (tokenCount / (elapsed / 1000)).toFixed(1);
      }
      activeAbort = null;
      setStreamingUi(false);
      renderMessages();
      await persistThread(thread);
    }
  }

  // Engine, KB, and VM Status
  async function refreshEngineStatus() {
    try {
      const meRes = await fetch('/api/me', {credentials: 'same-origin'});
      if (meRes.status === 401 || !meRes.ok) {
        redirectToLogin();
        return false;
      }
      const user = await meRes.json().catch(() => null);
      if (!user || !['admin', 'ai-user'].includes(user.role)) {
        redirectToLogin();
        return false;
      }
      currentUser = user;
      const isAdmin = user.role === 'admin';
      el.brandUser.textContent = user.username || 'User';
      el.brandRole.textContent = isAdmin ? 'Administrator' : 'AI workspace user';
      el.userAvatar.textContent = (user.username || 'U').slice(0, 1).toUpperCase();
      el.telemetryToggle.classList.toggle('hidden', !isAdmin);
      if (!isAdmin && prefs.includeTelemetry) {
        prefs.includeTelemetry = false;
        savePrefs();
      }
      syncControls();

      const [ov, kb, sb] = await Promise.all([
        fetch('/api/ai-engine/overview', {credentials: 'same-origin'}).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/ai-engine/knowledge', {credentials: 'same-origin'}).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/ai-engine/sandbox/status', {credentials: 'same-origin'}).then(r => r.ok ? r.json() : null).catch(() => null)
      ]);

      if (ov && !ov.offline) {
        el.statusDot.className = 'status-dot dot-online';
        el.statusShort.textContent = 'Ready';
        el.statusLabel.textContent = `CP-LGB v${ov.version || '0.2'} online`;
        el.workerPills.innerHTML = '';
        for (const w of (ov.workers || [])) {
          const chip = document.createElement('span');
          chip.className = 'worker-chip' + (w.healthy ? ' ready' : '');
          chip.innerHTML = `<span class="mini-dot"></span><span>${escapeHtml(w.name)}</span>`;
          el.workerPills.appendChild(chip);
        }
      } else {
        el.statusDot.className = 'status-dot dot-offline';
        el.statusShort.textContent = 'Offline';
        el.statusLabel.textContent = 'CP-LGB engine offline';
      }

      if (kb && typeof kb.totalDocuments === 'number') {
        el.kbStat.textContent = `${kb.totalDocuments.toLocaleString()} docs`;
      }

      if (sb && !sb.offline) {
        const vmUp = sb.vm?.state === 'active';
        const rss = sb.vm?.rss_mib ? `${Math.round(sb.vm.rss_mib)} MiB` : '';
        el.vmStatVal.textContent = vmUp ? `Running${rss ? ' · ' + rss : ''}` : (sb.vm?.state || 'Stopped');
        if (isAdmin) {
          el.vmControls.classList.remove('hidden');
          el.vmStartBtn.disabled = vmUp;
          el.vmStopBtn.disabled = !vmUp;
        } else {
          el.vmControls.classList.add('hidden');
        }
      } else {
        el.vmStatVal.textContent = 'Sandbox offline';
        el.vmControls.classList.add('hidden');
      }
      return true;
    } catch {
      el.statusDot.className = 'status-dot dot-offline';
      el.statusShort.textContent = 'Offline';
      el.statusLabel.textContent = 'Status unavailable';
      return false;
    }
  }

  async function controlVm(action) {
    if (action === 'reset' && !window.confirm('Reset cp-ai-vm to the golden image? Temporary files in /home/aisandbox/work will be wiped.')) {
      return;
    }
    el.vmStartBtn.disabled = true;
    el.vmStopBtn.disabled = true;
    el.vmResetBtn.disabled = true;
    try {
      await apiJson('/api/ai-engine/sandbox/vm/control', {method: 'POST', body: {action, confirm: true}});
      showToast(`VM ${action} completed.`);
    } catch (err) {
      showToast(`VM ${action} failed: ${err.message}`);
    } finally {
      el.vmResetBtn.disabled = false;
      setTimeout(() => refreshEngineStatus(), 1500);
    }
  }

  // Event Wiring
  el.modelMenu.querySelectorAll('.model-option').forEach(btn => {
    btn.addEventListener('click', () => {
      prefs.model = btn.dataset.model;
      savePrefs();
      syncControls();
      closeAllMenus();
    });
  });

  el.cmdMenu?.querySelectorAll('.cmd-option').forEach(btn => {
    btn.addEventListener('click', () => {
      const cmd = (btn.dataset.cmd || '').trim();
      const wantsUrl = btn.dataset.urlArg === '1';
      const existingArg = el.promptInput.value
        .replace(/^\/(kali|vm|browse|fetch|deep|gpu|fast|coder|parallel|auto|agent|mcp)\b\s*/i, '')
        .trimStart();
      let nextValue;
      if (wantsUrl) {
        if (!existingArg) {
          nextValue = `${cmd} https://`;
        } else if (/^https?:\/\//i.test(existingArg)) {
          nextValue = `${cmd} ${existingArg}`;
        } else {
          nextValue = `${cmd} https://${existingArg}`;
        }
      } else {
        nextValue = existingArg ? `${cmd} ${existingArg}` : `${cmd} `;
      }
      el.promptInput.value = cmd === '/kali inventory' ? cmd : nextValue;
      autoResize();
      closeAllMenus();
      el.promptInput.focus();
      el.promptInput.setSelectionRange(el.promptInput.value.length, el.promptInput.value.length);
    });
  });

  el.agentToggle.addEventListener('click', () => {
    prefs.agentMode = !prefs.agentMode;
    savePrefs();
    syncControls();
  });
  el.planToggle?.addEventListener('click', () => {
    prefs.planMode = !prefs.planMode;
    savePrefs();
    syncControls();
  });
  el.conciseToggle.addEventListener('click', () => {
    prefs.concise = !prefs.concise;
    savePrefs();
    syncControls();
  });
  el.ragToggle.addEventListener('click', () => {
    prefs.useRag = !prefs.useRag;
    savePrefs();
    syncControls();
  });
  el.sandboxToggle.addEventListener('click', () => {
    prefs.useSandbox = !prefs.useSandbox;
    savePrefs();
    syncControls();
  });
  el.telemetryToggle.addEventListener('click', () => {
    prefs.includeTelemetry = !prefs.includeTelemetry;
    savePrefs();
    syncControls();
  });

  el.vmStartBtn.addEventListener('click', () => controlVm('start'));
  el.vmStopBtn.addEventListener('click', () => controlVm('stop'));
  el.vmResetBtn.addEventListener('click', () => controlVm('reset'));

  el.exportMdBtn.addEventListener('click', () => {
    closeAllMenus();
    if (!activeThread || !activeThread.messages.length) {
      showToast('Start a conversation first to export.');
      return;
    }
    const lines = [`# ${activeThread.title || 'CyberPross AI Report'}`, `Generated: ${new Date().toISOString()}`, ''];
    for (const m of activeThread.messages) {
      lines.push(`## ${m.role === 'user' ? 'User' : `Assistant (${MODEL_META[m.model]?.label || m.model || 'Local AI'})`}`);
      if (Array.isArray(m.agentSteps) && m.agentSteps.length) {
        lines.push('### Tool steps');
        for (const st of m.agentSteps) {
          lines.push(`- **Step ${st.step}** [${st.tool}] ${st.label || ''} (${st.status})`);
          if (st.output) lines.push('```text\n' + st.output + '\n```');
        }
      }
      if (m.toolMeta?.output) {
        lines.push(`### ${m.toolMeta.label || 'Tool output'}`);
        lines.push('```text\n' + m.toolMeta.output + '\n```');
      }
      lines.push(m.content || '', '');
    }
    const blob = new Blob([lines.join('\n')], {type: 'text/markdown;charset=utf-8'});
    const a = document.createElement('a');
    const safeName = (activeThread.title || 'cyberpross-report').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'report';
    a.href = URL.createObjectURL(blob);
    a.download = `${safeName}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    showToast(`Exported ${safeName}.md`);
  });

  el.exportPdfBtn.addEventListener('click', () => {
    closeAllMenus();
    if (!activeThread || !activeThread.messages.length) {
      showToast('Start a conversation first to print or save as PDF.');
      return;
    }
    document.querySelectorAll('.tool-card').forEach(d => { d.open = true; });
    window.print();
  });

  el.clearBtn.addEventListener('click', async () => {
    closeAllMenus();
    if (isStreaming) stopGeneration();
    if (!activeThread) return;
    activeThread.messages = [];
    activeThread.title = 'New chat';
    await persistThread(activeThread);
    renderMessages();
    showToast('Messages cleared.');
  });

  el.deleteThreadBtn.addEventListener('click', async () => {
    closeAllMenus();
    if (!activeThread) return;
    if (!window.confirm('Delete this conversation permanently?')) return;
    await deleteThreadById(activeThread.id);
  });

  el.newChatBtn.addEventListener('click', () => {
    if (isStreaming) stopGeneration();
    activeThread = null;
    pendingAttachments = [];
    renderAttachments();
    if (isMobile()) closeSidebar();
    renderThreads();
    renderMessages();
    el.promptInput.focus();
  });

  el.logoutBtn.addEventListener('click', async () => {
    if (isStreaming) stopGeneration();
    await fetch('/api/logout', {method: 'POST', headers: {'X-Panel-Intent': 'manage'}, credentials: 'same-origin'}).catch(() => {});
    redirectToLogin();
  });

  el.composerForm.addEventListener('submit', ev => {
    ev.preventDefault();
    sendMessage();
  });

  el.promptInput.addEventListener('input', autoResize);
  el.promptInput.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      sendMessage();
    }
  });

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') {
      if (!el.lightbox.classList.contains('hidden')) {
        closeLightbox();
      } else if (MENUS.some(m => !m.panel.classList.contains('hidden'))) {
        closeAllMenus();
      } else if (isStreaming) {
        ev.preventDefault();
        stopGeneration();
      }
    }
  });

  el.stopBtn.addEventListener('click', stopGeneration);
  el.streamStopInline.addEventListener('click', stopGeneration);

  if (el.messagesScroll) {
    el.messagesScroll.addEventListener('scroll', updateScrollCue, {passive: true});
  }
  if (el.scrollBottomBtn) {
    el.scrollBottomBtn.addEventListener('click', () => scrollToBottom(true));
  }

  el.attachBtn.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', async () => {
    await addFiles(el.fileInput.files);
    el.fileInput.value = '';
  });

  el.dropZone.addEventListener('dragenter', ev => {
    if (!ev.dataTransfer?.types?.includes('Files')) return;
    ev.preventDefault();
    dragDepth++;
    el.dropOverlay.classList.remove('hidden');
  });
  el.dropZone.addEventListener('dragover', ev => {
    if (!ev.dataTransfer?.types?.includes('Files')) return;
    ev.preventDefault();
  });
  el.dropZone.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el.dropOverlay.classList.add('hidden');
  });
  el.dropZone.addEventListener('drop', async ev => {
    ev.preventDefault();
    dragDepth = 0;
    el.dropOverlay.classList.add('hidden');
    if (ev.dataTransfer?.files?.length) await addFiles(ev.dataTransfer.files);
  });

  let searchTimer = null;
  el.threadSearch.addEventListener('input', () => {
    searchFilter = el.threadSearch.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadServerThreads(true).catch(() => {}), 180);
  });

  // Workspace (skills/MCP/settings)
  let workspaceState = {settings:null, skills:[], mcpServers:[]};
  function openWorkspace(tab='skills') {
    if (!el.workspaceModal) return;
    el.workspaceModal.classList.remove('hidden');
    switchWsTab(tab);
    loadWorkspace().catch(err => showToast(err.message || 'Failed to load workspace'));
  }
  function closeWorkspace() { el.workspaceModal?.classList.add('hidden'); }
  function switchWsTab(tab) {
    document.querySelectorAll('.modal-tab[data-ws-tab]').forEach(b => b.classList.toggle('active', b.dataset.wsTab === tab));
    ['skills','mcp','settings','resources'].forEach(t => { const n=document.getElementById('ws-tab-'+t); if(n) n.classList.toggle('hidden', t!==tab); });
    if (tab === 'resources') refreshWorkspaceResources().catch(err => showToast(err.message || 'Failed to load resource status'));
  }
  async function loadWorkspace() {
    const [settingsRes, skillsRes, mcpRes] = await Promise.all([
      apiJson('/api/ai-engine/workspace/settings'),
      apiJson('/api/ai-engine/workspace/skills'),
      apiJson('/api/ai-engine/workspace/mcp/servers')
    ]);
    workspaceState.settings = settingsRes || {};
    workspaceState.skills = skillsRes.skills || [];
    workspaceState.mcpServers = mcpRes.servers || [];
    const configuredMcp = workspaceState.mcpServers.filter(s => s.enabled !== false).length;
    if (el.workspaceBtn) el.workspaceBtn.title = `AI Workspace — skills, defaults & ${configuredMcp} MCP server(s)`;
    renderSkills(); renderMcp(); renderWorkspaceSettings();
  }
  function renderSkills() {
    const list = document.getElementById('skill-list'); if (!list) return;
    list.innerHTML = '';
    if (!workspaceState.skills.length) { list.innerHTML = '<div class="thread-empty">No skills yet.</div>'; return; }
    for (const s of workspaceState.skills) {
      const btn = document.createElement('button');
      btn.type='button'; btn.className='ws-item';
      btn.innerHTML = `<div class="ws-item-title">${escapeHtml(s.name)}</div><div class="ws-item-meta">${escapeHtml(s.description||'')}${s.shared?' · shared':''}</div>`;
      btn.addEventListener('click', () => fillSkillForm(s));
      list.appendChild(btn);
    }
  }
  const KALI_SKILL_TEMPLATES = [
    {
      name: 'Kali Recon & Enumeration',
      description: 'Authorized recon workflow using Kali/HexStrike tools with scope confirmation and evidence logging.',
      trigger: 'recon scan enumerate ports services subdomains nmap',
      tags: ['kali','pentest','recon'],
      content: `# Kali Recon & Enumeration

## When to use
- User asks for recon, scanning, enumeration, asset discovery, or service fingerprinting on an authorized target.

## Mandatory rules
- Confirm authorization and exact scope (IPs/domains/URLs) before any active command.
- Stay in scope. No pivots/exploitation/bruteforce without explicit approval.
- Prefer read-only scans first; log commands and key outputs.

## Procedure
1. Confirm target, ownership/permission, and allowed test window.
2. Start with passive/low-impact discovery (subdomains, DNS, HTTP tech) when applicable.
3. Run service discovery (nmap version scan on approved ports/hosts).
4. Enumerate only discovered in-scope services (web dirs, SMB/LDAP/etc.) with safe defaults.
5. Summarize findings with evidence, severity, and next safe actions.
6. Ask before any exploit, credential attack, or noisy/high-rate action.

## Output format
- Scope & authorization
- Commands run (exact)
- Findings/evidence
- Risks/priorities
- Recommended next steps (requiring approval when impactful)`
    },
    {
      name: 'Kali Web App Assessment',
      description: 'Authorized web app testing flow (httpx/katana/nuclei/ffuf/sqlmap) with approval gates.',
      trigger: 'web app pentest nuclei ffuf sqlmap xss sqli httpx',
      tags: ['kali','web','pentest'],
      content: `# Kali Web App Assessment

## When to use
- User asks to test an authorized web application/API.

## Mandatory rules
- Confirm authorization and exact in-scope URLs/domains/accounts.
- Do not perform destructive/exploitative actions without explicit approval.

## Procedure
1. Validate scope and test credentials/accounts (if provided).
2. Map surface: httpx tech detection + crawl (katana) for in-scope targets.
3. Run safe nuclei templates first (low/medium/high) and review results.
4. Enumerate endpoints/content with ffuf/gobuster using conservative rate limits.
5. For suspected injection points, use targeted validation; get approval before sqlmap exploitation/os-shell.
6. Report reproducible findings, impact, and remediation.

## Guardrails
- Never exfiltrate data outside approved workspace.
- Redact secrets/tokens from evidence.`
    },
    {
      name: 'Kali Tool Runner (HexStrike MCP)',
      description: 'Use connected HexStrike/Kali MCP tools for authorized security tasks.',
      trigger: 'hexstrike kali mcp nmap nuclei sqlmap tools',
      tags: ['kali','mcp','hexstrike'],
      content: `# Kali Tool Runner (HexStrike MCP)

## When to use
- A Kali/HexStrike MCP server is connected and the user asks to run security tools.

## Procedure
1. Confirm target authorization/scope.
2. Select the most specific MCP tool (nmap_scan, nuclei_scan, ffuf_scan, etc.) instead of generic shell when possible.
3. Start with non-destructive scans; capture tool output.
4. If a tool fails or is unavailable, report the exact error and fallback option.
5. Require explicit approval before exploitation/bruteforce/high-impact actions.
6. Provide a concise report with evidence and next approved step.`
    }
  ];

  function fillSkillForm(s={}) {
    document.getElementById('skill-id').value = s.id || '';
    document.getElementById('skill-name').value = s.name || '';
    document.getElementById('skill-description').value = s.description || '';
    document.getElementById('skill-trigger').value = s.trigger || '';
    document.getElementById('skill-content').value = s.content || s.instructions || '';
    document.getElementById('skill-shared').checked = !!s.shared;
  }
  async function saveSkill() {
    const id = document.getElementById('skill-id').value.trim();
    const payload = {
      name: document.getElementById('skill-name').value.trim(),
      description: document.getElementById('skill-description').value.trim(),
      trigger: document.getElementById('skill-trigger').value.trim(),
      content: document.getElementById('skill-content').value,
      shared: document.getElementById('skill-shared').checked
    };
    if (!payload.name || !payload.content.trim()) return showToast('Skill name and content are required.');
    if (id) await apiJson(`/api/ai-engine/workspace/skills/${encodeURIComponent(id)}`, {method:'PUT', body: JSON.stringify(payload)});
    else await apiJson('/api/ai-engine/workspace/skills', {method:'POST', body: JSON.stringify(payload)});
    showToast('Skill saved.'); await loadWorkspace();
  }
  async function deleteSkill() {
    const id = document.getElementById('skill-id').value.trim(); if (!id) return fillSkillForm({});
    if (!window.confirm('Delete this skill?')) return;
    await apiJson(`/api/ai-engine/workspace/skills/${encodeURIComponent(id)}`, {method:'DELETE'});
    fillSkillForm({}); showToast('Skill deleted.'); await loadWorkspace();
  }
  async function generateSkillFromChat() {
    const msgs = (activeThread?.messages || []).map(m => ({role:m.role, content:m.content, agentSteps:m.agentSteps||[]}));
    const res = await apiJson('/api/ai-engine/workspace/skills/generate', {method:'POST', body: JSON.stringify({messages: msgs, name: activeThread?.title || ''})});
    if (res?.draft) { fillSkillForm(res.draft); switchWsTab('skills'); showToast('Skill draft generated. Review and save.'); }
  }
  function renderMcpStatusMarkdown(status) {
    const servers = status?.servers || [];
    if (!servers.length) return '**No MCP servers are enabled for your workspace.**\n\nAdd one in Workspace → MCP servers (admins) — e.g. the HexStrike Kali MCP quick-connect.';
    const lines = ['## MCP connection status', ''];
    for (const s of servers) {
      lines.push(`### ${s.ok ? '🟢' : '🔴'} ${s.name}`);
      lines.push(`- URL: \`${s.url}\` (${s.transport})`);
      lines.push(`- Connection: ${s.ok ? `**OK** — ${s.toolCount} tools exposed` : `**FAILED** — ${s.error || 'unknown error'}`}`);
      if (s.ok && s.tools?.length) {
        const shown = s.tools.slice(0, 80).map(t => `\`${t}\``).join(', ');
        lines.push(`- Tools (${s.tools.length}): ${shown}${s.tools.length > 80 ? `, … +${s.tools.length - 80} more` : ''}`);
      }
      lines.push('');
    }
    lines.push('_Live test performed just now. Tool tasks run in Agent mode; impactful actions require your approval._');
    return lines.join('\n');
  }
  function renderMcp() {
    const list = document.getElementById('mcp-list'); if (!list) return;
    list.innerHTML = '';
    if (!workspaceState.mcpServers.length) { list.innerHTML = '<div class="thread-empty">No MCP servers configured.</div>'; return; }
    for (const s of workspaceState.mcpServers) {
      const btn = document.createElement('button');
      btn.type='button'; btn.className='ws-item';
      const status = s.lastStatus ? ` · ${s.lastStatus}` : '';
      btn.innerHTML = `<div class="ws-item-title">${escapeHtml(s.name)}</div><div class="ws-item-meta">${escapeHtml(s.url)} ${s.enabled?'':'· disabled'}${escapeHtml(status)}</div>`;
      btn.addEventListener('click', () => fillMcpForm(s));
      list.appendChild(btn);
    }
  }
  function fillMcpForm(s={}) {
    document.getElementById('mcp-id').value = s.id || '';
    document.getElementById('mcp-name').value = s.name || '';
    document.getElementById('mcp-url').value = s.url || '';
    document.getElementById('mcp-transport').value = s.transport || 'http';
    document.getElementById('mcp-description').value = s.description || '';
    document.getElementById('mcp-token').value = '';
    document.getElementById('mcp-headers').value = s.headers && Object.keys(s.headers).length ? JSON.stringify(s.headers, null, 2) : '';
    document.getElementById('mcp-enabled').checked = s.enabled !== false;
    document.getElementById('mcp-shared').checked = !!s.shared;
    document.getElementById('mcp-tools').textContent = Array.isArray(s.lastTools) && s.lastTools.length ? ('Tools:\n' + s.lastTools.map(t=>`- ${t.name}${t.description?': '+t.description:''}`).join('\n')) : 'No tools discovered yet. Save then Test.';
  }
  async function saveMcp() {
    const id = document.getElementById('mcp-id').value.trim();
    let headers = {};
    const raw = document.getElementById('mcp-headers').value.trim();
    if (raw) { try { headers = JSON.parse(raw); } catch { return showToast('Headers must be valid JSON.'); } }
    const payload = {
      name: document.getElementById('mcp-name').value.trim(),
      url: document.getElementById('mcp-url').value.trim(),
      transport: document.getElementById('mcp-transport').value,
      description: document.getElementById('mcp-description').value.trim(),
      headers,
      enabled: document.getElementById('mcp-enabled').checked,
      shared: document.getElementById('mcp-shared').checked
    };
    const token = document.getElementById('mcp-token').value.trim();
    if (token) payload.authToken = token;
    if (!payload.name || !payload.url) return showToast('MCP name and URL are required.');
    if (id) await apiJson(`/api/ai-engine/workspace/mcp/servers/${encodeURIComponent(id)}`, {method:'PUT', body: JSON.stringify(payload)});
    else await apiJson('/api/ai-engine/workspace/mcp/servers', {method:'POST', body: JSON.stringify(payload)});
    showToast('MCP server saved.'); await loadWorkspace();
  }
  async function deleteMcp() {
    const id = document.getElementById('mcp-id').value.trim(); if (!id) return fillMcpForm({});
    if (!window.confirm('Delete this MCP server?')) return;
    await apiJson(`/api/ai-engine/workspace/mcp/servers/${encodeURIComponent(id)}`, {method:'DELETE'});
    fillMcpForm({}); showToast('MCP server deleted.'); await loadWorkspace();
  }
  async function testMcp() {
    const id = document.getElementById('mcp-id').value.trim(); if (!id) return showToast('Save the MCP server first.');
    const res = await apiJson(`/api/ai-engine/workspace/mcp/servers/${encodeURIComponent(id)}/test`, {method:'POST', body:'{}'});
    showToast(`MCP connected: ${res.toolCount || 0} tools.`);
    await loadWorkspace();
    const s = workspaceState.mcpServers.find(x=>x.id===id); if (s) fillMcpForm(s);
  }
  function renderWorkspaceSettings() {
    const s = workspaceState.settings || {};
    const set = (id, v) => { const n=document.getElementById(id); if(n) n.value = v; };
    const chk = (id, v) => { const n=document.getElementById(id); if(n) n.checked = !!v; };
    set('ws-default-model', s.defaultModel || prefs.model || 'cp-lgb-coder');
    set('ws-max-steps', s.maxSteps || 6);
    set('ws-max-tokens', s.maxTokens || 768);
    chk('ws-agent-default', !!s.agentModeDefault);
    chk('ws-plan-default', !!s.planModeDefault);
    chk('ws-rag-default', s.ragDefault !== false);
    chk('ws-sandbox-default', s.sandboxDefault !== false);
    chk('ws-auto-skills', !!s.autoCreateSkills);
    set('ws-system-prompt', s.systemPrompt || '');
  }
  async function saveWorkspaceSettings() {
    const payload = {
      defaultModel: document.getElementById('ws-default-model').value.trim() || prefs.model,
      maxSteps: Number(document.getElementById('ws-max-steps').value || 6),
      maxTokens: Number(document.getElementById('ws-max-tokens').value || 768),
      agentModeDefault: document.getElementById('ws-agent-default').checked,
      planModeDefault: document.getElementById('ws-plan-default').checked,
      ragDefault: document.getElementById('ws-rag-default').checked,
      sandboxDefault: document.getElementById('ws-sandbox-default').checked,
      autoCreateSkills: document.getElementById('ws-auto-skills').checked,
      systemPrompt: document.getElementById('ws-system-prompt').value
    };
    workspaceState.settings = await apiJson('/api/ai-engine/workspace/settings', {method:'POST', body: JSON.stringify(payload)});
    showToast('Workspace settings saved.');
  }

  function fmtBytes(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    const units = ['B','KB','MB','GB','TB']; let i=0,v=n; while(v>=1024&&i<units.length-1){v/=1024;i++;}
    return `${v>=10||i===0?v.toFixed(0):v.toFixed(1)} ${units[i]}`;
  }
  async function refreshWorkspaceResources() {
    const statusEl = document.getElementById('ws-ai-stack-status');
    const memEl = document.getElementById('ws-mem-status');
    try {
      const [stack, mem] = await Promise.all([apiJson('/api/system/ai-stack/status'), apiJson('/api/system/memory')]);
      if (statusEl) {
        const rows = (stack.units||[]).map(u => `<div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px solid rgba(255,255,255,.06)"><span><strong>${escapeHtml(u.name)}</strong> <span class="muted">${escapeHtml(u.activeState)}</span></span><span class="muted">${u.mainPid ? 'pid '+u.mainPid : ''}</span></div>`).join('');
        statusEl.innerHTML = `<div style="margin-bottom:6px"><strong>${stack.stopped ? 'Stopped' : 'Running'}</strong> <span class="muted">(${stack.running}/${stack.total} active)</span></div>${rows || '<div class="muted">No units found.</div>'}`;
      }
      if (memEl) {
        memEl.innerHTML = `<div><strong>Available:</strong> ${fmtBytes(mem.available)} &nbsp; <strong>Used:</strong> ${fmtBytes(mem.used)} &nbsp; <strong>Cache+buffers:</strong> ${fmtBytes(mem.cache)} &nbsp; <strong>Total:</strong> ${fmtBytes(mem.total)}</div>`;
      }
      const stopBtn = document.getElementById('ws-ai-stop-btn');
      const startBtn = document.getElementById('ws-ai-start-btn');
      if (stopBtn) stopBtn.disabled = !!stack.stopped;
      if (startBtn) startBtn.disabled = !stack.stopped && stack.running === stack.total;
      return {stack, mem};
    } catch (err) {
      if (statusEl) statusEl.textContent = `Status unavailable: ${err.message}`;
      if (memEl) memEl.textContent = `Memory unavailable: ${err.message}`;
      throw err;
    }
  }
  async function controlAiStackFromWorkspace(action) {
    const stopping = action === 'stop';
    const ok = window.confirm(stopping
      ? 'Stop AI stack (cp-lgb, cp-sandbox, cp-ai-vm)? This frees RAM/CPU but active AI chats/agent runs may fail until started. Kali/HexStrike container is NOT stopped.'
      : 'Start AI stack (cp-lgb, cp-sandbox)? Models may take time to load on first request.');
    if (!ok) return;
    const btn = document.getElementById(stopping ? 'ws-ai-stop-btn' : 'ws-ai-start-btn');
    if (btn) { btn.disabled = true; btn.textContent = stopping ? 'Stopping…' : 'Starting…'; }
    try {
      const r = await apiJson('/api/system/ai-stack/control', {method:'POST', body: JSON.stringify({action, confirm:true})});
      showToast((stopping ? 'AI stack stopped. ' : 'AI stack started. ') + (r.results||[]).map(x=>`${String(x.unit).replace('.service','')}:${x.after}`).join(', '));
    } catch (err) { showToast(err.message || 'AI stack action failed'); }
    finally {
      if (btn) btn.textContent = stopping ? 'Stop AI & tools' : 'Start AI stack';
      await refreshWorkspaceResources().catch(()=>{});
    }
  }
  async function clearDiskCacheFromWorkspace() {
    const ok = window.confirm('Clear disk cache now? Runs sync + drop_caches=3. Frees reclaimable filesystem cache only; does NOT stop apps or unload model RAM. Disk reads may be briefly slower while caches rebuild.');
    if (!ok) return;
    const btn = document.getElementById('ws-clear-cache-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Clearing…'; }
    try {
      const r = await apiJson('/api/system/memory/drop-caches', {method:'POST', body: JSON.stringify({confirm:true})});
      const freed = r.freed?.cacheBytes || 0;
      const avail = r.freed?.availableBytesDelta || 0;
      showToast(`Disk cache cleared. Cache ${freed>0?'-':'+'}${fmtBytes(Math.abs(freed))}, MemAvailable ${avail>=0?'+':''}${fmtBytes(Math.abs(avail))}.`);
    } catch (err) { showToast(err.message || 'Cache clear failed'); }
    finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Clear disk cache'; }
      await refreshWorkspaceResources().catch(()=>{});
    }
  }

  // Workspace wiring
  el.workspaceBtn?.addEventListener('click', () => openWorkspace('skills'));
  el.workspaceClose?.addEventListener('click', closeWorkspace);
  el.workspaceModal?.addEventListener('click', (e) => { if (e.target === el.workspaceModal) closeWorkspace(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el.workspaceModal?.classList.contains('hidden')) closeWorkspace(); });
  document.querySelectorAll('.modal-tab[data-ws-tab]').forEach(btn => btn.addEventListener('click', () => switchWsTab(btn.dataset.wsTab)));
  document.getElementById('skill-new-btn')?.addEventListener('click', () => fillSkillForm({}));
  document.getElementById('skill-template-kali-recon')?.addEventListener('click', () => { fillSkillForm(KALI_SKILL_TEMPLATES[0]); showToast('Kali recon template loaded. Review and save.'); });
  document.getElementById('skill-template-kali-web')?.addEventListener('click', () => { fillSkillForm(KALI_SKILL_TEMPLATES[1]); showToast('Kali web-app template loaded. Review and save.'); });
  document.getElementById('skill-template-kali-mcp')?.addEventListener('click', () => { fillSkillForm(KALI_SKILL_TEMPLATES[2]); showToast('HexStrike MCP template loaded. Review and save.'); });
  document.getElementById('skill-save-btn')?.addEventListener('click', () => saveSkill().catch(err=>showToast(err.message)));
  document.getElementById('skill-delete-btn')?.addEventListener('click', () => deleteSkill().catch(err=>showToast(err.message)));
  document.getElementById('skill-generate-btn')?.addEventListener('click', () => generateSkillFromChat().catch(err=>showToast(err.message)));
  document.getElementById('mcp-new-btn')?.addEventListener('click', () => fillMcpForm({}));
  document.getElementById('mcp-template-hexstrike')?.addEventListener('click', () => {
    fillMcpForm({
      name: 'HexStrike Kali MCP',
      url: 'http://127.0.0.1:8844/mcp',
      transport: 'http',
      description: 'Local HexStrike MCP (kali-agent container) exposing Kali/security tools over streamable HTTP.',
      enabled: true,
      shared: true
    });
    showToast('HexStrike MCP template loaded. Save, then Test to verify/connect.');
  });
  document.getElementById('mcp-save-btn')?.addEventListener('click', () => saveMcp().catch(err=>showToast(err.message)));
  document.getElementById('mcp-delete-btn')?.addEventListener('click', () => deleteMcp().catch(err=>showToast(err.message)));
  document.getElementById('mcp-test-btn')?.addEventListener('click', () => testMcp().catch(err=>showToast(err.message)));
  document.getElementById('ws-save-settings-btn')?.addEventListener('click', () => saveWorkspaceSettings().catch(err=>showToast(err.message)));
  document.getElementById('ws-ai-refresh-btn')?.addEventListener('click', () => refreshWorkspaceResources().catch(err=>showToast(err.message)));
  document.getElementById('ws-ai-stop-btn')?.addEventListener('click', () => controlAiStackFromWorkspace('stop'));
  document.getElementById('ws-ai-start-btn')?.addEventListener('click', () => controlAiStackFromWorkspace('start'));
  document.getElementById('ws-clear-cache-btn')?.addEventListener('click', () => clearDiskCacheFromWorkspace());

  // Boot
  (async () => {
    syncControls();
    renderMessages();
    const ok = await refreshEngineStatus();
    if (!ok) return;
    await migrateLocalThreadsOnce();
    await loadServerThreads(false);
    loadWorkspace().catch(() => {}); // best-effort
    setInterval(() => { if (!document.hidden) refreshEngineStatus(); }, 25000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshEngineStatus(); });
  })();
})();
