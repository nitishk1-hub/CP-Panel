import {automaticResult, runVmOperations} from '../vm-operations.mjs';
import {isKaliInventoryQuestion, kaliInventory} from '../kali-inventory.mjs';
import {bad} from '../management.mjs';
import {runAgentStream} from '../ai-agent.mjs';
import {ownerKeyForUser} from '../sandbox.mjs';

function sendExecutionOutput(res, content) {
  res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store'});
  res.end('data: ' + JSON.stringify({choices: [{delta: {content}}]}) + '\n\ndata: [DONE]\n\n');
}

export async function handleAiEngineRoutes({
  req,
  res,
  url,
  user,
  admin,
  body,
  send,
  audit,
  jobs,
  publicURL,
  metrics,
  gpuMetrics,
  dockerSnapshot,
  aiEngine,
  hfRepos,
  knowledge,
  aiChatStore,
  sandbox,
  aiWorkspace,
  agentRunner = runAgentStream
}) {
  if (!url.pathname.startsWith('/api/ai-engine')) return false;

  const ep = url.pathname.slice('/api/ai-engine'.length);
  const requireAiUser = () => {
    if (!['admin', 'ai-user'].includes(user.role)) {
      throw bad('AI Workbench permission required (admin or ai-user)', 403);
    }
  };

  // --- Shared AI Workbench endpoints (accessible to both admin and dedicated ai-user role) ---
  if (req.method === 'GET' && ep === '/overview') {
    requireAiUser();
    send(200, await aiEngine.overview());
    return true;
  }
  if (req.method === 'GET' && ep === '/knowledge') {
    requireAiUser();
    send(200, await knowledge.status());
    return true;
  }
  if (req.method === 'POST' && ep === '/knowledge/search') {
    requireAiUser();
    const b = await body(req);
    send(200, await knowledge.searchHybrid(b.query || '', {limit: b.limit || 5, category: b.category || '', maxChars: b.maxChars || 3200}));
    return true;
  }
  if (req.method === 'GET' && ep === '/sandbox/status') {
    requireAiUser();
    send(200, await sandbox.status());
    return true;
  }
  const ownerKey = ownerKeyForUser(user);
  const resolveAllowPrivate = reqAllowPrivate => (
    user.role === 'admin' &&
    process.env.PANEL_ALLOW_PRIVATE_SANDBOX_URLS === '1' &&
    reqAllowPrivate === true
  );

  if (req.method === 'POST' && ep === '/sandbox/vm/exec') {
    requireAiUser();
    const b = await body(req);
    send(200, await sandbox.vmExec({command: b.command, timeoutSecs: b.timeoutSecs, cwd: b.cwd, actor: user.username, ownerKey}));
    return true;
  }
  if (req.method === 'POST' && ep === '/sandbox/browse') {
    requireAiUser();
    const b = await body(req);
    send(200, await sandbox.browse({
      url: b.url,
      screenshot: b.screenshot,
      timeoutSecs: b.timeoutSecs,
      maxChars: b.maxChars,
      allowPrivate: resolveAllowPrivate(b.allowPrivate),
      actor: user.username,
      ownerKey
    }));
    return true;
  }
  if (req.method === 'POST' && ep === '/sandbox/interact') {
    requireAiUser();
    const b = await body(req);
    send(200, await sandbox.interact({
      url: b.url,
      actions: b.actions,
      screenshot: b.screenshot,
      timeoutSecs: b.timeoutSecs,
      maxChars: b.maxChars,
      allowPrivate: resolveAllowPrivate(b.allowPrivate),
      actor: user.username,
      ownerKey
    }));
    return true;
  }
  if (req.method === 'POST' && ep === '/sandbox/fetch') {
    requireAiUser();
    const b = await body(req);
    send(200, await sandbox.fetchPage({
      url: b.url,
      maxChars: b.maxChars,
      allowPrivate: resolveAllowPrivate(b.allowPrivate),
      actor: user.username,
      ownerKey
    }));
    return true;
  }
  if (req.method === 'POST' && ep === '/sandbox/exec') {
    requireAiUser();
    const b = await body(req);
    send(200, await sandbox.sandboxExec({tool: b.tool, args: b.args, stdin: b.stdin, timeoutSecs: b.timeoutSecs, actor: user.username, ownerKey}));
    return true;
  }
  if (req.method === 'GET' && ep.startsWith('/sandbox/screenshots/')) {
    requireAiUser();
    const name = decodeURIComponent(ep.slice('/sandbox/screenshots/'.length));
    const png = await sandbox.getScreenshot(name, {ownerKey, isAdmin: user.role === 'admin'});
    res.writeHead(200, {'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=300'});
    res.end(png);
    return true;
  }
  if (req.method === 'GET' && ep === '/chat/threads') {
    requireAiUser();
    send(200, {
      threads: aiChatStore.listThreads(user.username, url.searchParams.get('q') || '', {
        limit: url.searchParams.get('limit') || 100,
        offset: url.searchParams.get('offset') || 0
      })
    });
    return true;
  }
  if (req.method === 'POST' && ep === '/chat/threads/import') {
    requireAiUser();
    const b = await body(req);
    send(200, aiChatStore.importThreads(user.username, b.threads || []));
    return true;
  }
  if (ep.startsWith('/chat/threads/')) {
    requireAiUser();
    const tid = decodeURIComponent(ep.slice('/chat/threads/'.length));
    if (!tid || tid.includes('/')) throw bad('Invalid thread ID');
    if (req.method === 'GET') {
      const t = aiChatStore.getThread(user.username, tid);
      t ? send(200, t) : send(404, {error: 'Thread not found'});
      return true;
    }
    if (req.method === 'PUT') {
      const b = await body(req);
      send(200, aiChatStore.saveThreadMessages(user.username, tid, b));
      return true;
    }
    if (req.method === 'PATCH') {
      const b = await body(req);
      const t = aiChatStore.updateThread(user.username, tid, b);
      t ? send(200, t) : send(404, {error: 'Thread not found'});
      return true;
    }
    if (req.method === 'DELETE') {
      send(200, aiChatStore.deleteThread(user.username, tid));
      return true;
    }
  }
  const workbenchRequest = req.method === 'POST' && ['/agent', '/chat'].includes(ep);
  let chatBody;
  let autoInventory = false;
  let vmDiagnostic;
  if (workbenchRequest) {
    requireAiUser();
    chatBody = await body(req);
    const last = Array.isArray(chatBody.messages) && chatBody.messages.at(-1);
    if (ep === '/chat' && last?.role === 'user' && typeof last.content === 'string') {
      const question = last.content.trim().replace(/[?.!]$/, '');
      if (/^(?:check|show|get) (?:the )?(?:kvm )?vm kernel(?: version)?$/i.test(question)) vmDiagnostic = 'uname -r';
      if (/^is nmap installed (?:in|on) (?:the |my )?(?:kvm |ubuntu )?vm$/i.test(question)) vmDiagnostic = "if command -v nmap >/dev/null; then nmap --version | head -n 1; else echo 'Nmap is absent from this VM'; fi";
    }
    const prompt = typeof last?.content === 'string' ? last.content.trim() : '';
    // The VM describes where an action runs. It does not make the VM the inspection target.
    const requestsScan = /^(?:\/agent\s+)?(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:run|perform|start|execute|do|conduct|launch)\b[^.!?\n]{0,100}\b(?:nmap|port scan|version scan)\b|^(?:\/agent\s+)?(?:please\s+)?(?:nmap|scan)\s+\S/i.test(prompt);
    if (ep === '/chat' && last?.role === 'user' && requestsScan && !chatBody.attachments?.length) {
      sendExecutionOutput(res, 'Network scanning is unavailable in this automatic workflow. No scan ran and no target service findings are available.');
      return true;
    }
    if (ep === '/chat' && chatBody.autoExecute === true && chatBody.useSandbox !== false && prompt && !prompt.startsWith('/') && last.role === 'user' && !vmDiagnostic && !isKaliInventoryQuestion(prompt)) {
      const privileged = user.role === 'admin';
      const output = await automaticResult({question: prompt, model: chatBody.model, sandbox, actor: user.username, ownerKey,
        attachments: Array.isArray(chatBody.attachments) ? chatBody.attachments : [],
        host: privileged && metrics, docker: privileged && (async () => {
          const snapshot = await dockerSnapshot({includeStats:false});
          if (!snapshot.available) throw Error(snapshot.error || 'Docker unavailable');
          return snapshot.containers.map(c => ({name:c.Names, state:c.State, status:c.Status}));
        }), kali: privileged && kaliInventory, knowledge: chatBody.useRag !== false && (async q => (await knowledge.searchHybrid(q,{limit:3,maxChars:3000})).context || 'No matching documents'),
        signal: AbortSignal.timeout(90000)});
      if (output !== null) {
        sendExecutionOutput(res, output);
        return true;
      }
    }
    if (ep === '/chat' && chatBody.autoExecute !== true && !vmDiagnostic && last?.role === 'user' && chatBody.useSandbox !== false &&
        !chatBody.attachments?.length && !prompt.startsWith('/') &&
        /\b(vm|guest|sandbox|disk|memory|ram|uptime|cpu|kernel|failed services)\b/i.test(prompt) && !/\b(kali|host|docker|panel)\b/i.test(prompt)) {
      const output = await runVmOperations({question: prompt, model: chatBody.model, sandbox,
        actor: user.username, ownerKey, signal: AbortSignal.timeout(90000)});
      if (output !== null) {
        sendExecutionOutput(res, output);
        return true;
      }
    }
    autoInventory = last?.role === 'user' && isKaliInventoryQuestion(last.content);
  }
  if (workbenchRequest && ep === '/agent' && !autoInventory) {
    const b = chatBody;
    if (b.useSandbox === false) throw bad('Enable Sandbox to run agent tasks in the isolated VM');
    const ws = aiWorkspace?.getSettings ? aiWorkspace.getSettings(user.username) : null;
    const enabledSkillIds = Array.isArray(b.skillIds) ? b.skillIds : (Array.isArray(ws?.enabledSkillIds) ? ws.enabledSkillIds : []);
    const skills = (aiWorkspace?.getEnabledSkills ? aiWorkspace.getEnabledSkills(user.username, enabledSkillIds) : []).slice(0, 8);
    const mcpServers = (aiWorkspace?.getEnabledMcpServers ? aiWorkspace.getEnabledMcpServers(user.username) : [])
      .filter(s => !Array.isArray(b.mcpServerIds) || b.mcpServerIds.length === 0 || b.mcpServerIds.includes(s.id));
    const workspacePrompt = [ws?.systemPrompt || '', ...skills.map(s => `Skill: ${s.name}\n${s.instructions || s.content}`)].filter(Boolean).join('\n\n').slice(0, 12000);
    let telemetryBlock = '';
    if (b.includeTelemetry === true && user.role === 'admin') {
      try {
        const [m, d] = await Promise.all([metrics().catch(() => null), dockerSnapshot().catch(() => ({containers: []}))]);
        telemetryBlock = `\nLive Server Telemetry:\n${JSON.stringify({
          host: m ? {hostname: m.hostname, cpuPct: Number(m.cpu.toFixed(1)), ramGiB: `${(m.memory.used / 1024 ** 3).toFixed(1)}/${(m.memory.total / 1024 ** 3).toFixed(1)}`, diskFreeGiB: Number((m.disk.available / 1024 ** 3).toFixed(1))} : null,
          containers: (d?.containers || []).slice(0, 12).map(c => `${c.Names}:${c.State}`)
        })}`;
      } catch {}
    }
    req.setTimeout(0);
    res.setTimeout(0);
    if (typeof audit === 'function') await audit('ai_engine.agent.requested');
    await agentRunner({req, res, body: {...b, systemPromptExtra: workspacePrompt, mcpServers, maxSteps: b.maxSteps || ws?.maxSteps, maxTokens: b.maxTokens || ws?.maxTokens}, sandbox, knowledge, telemetryBlock, actor: user.username, ownerKey});
    return true;
  }
  if (workbenchRequest) {
    const b = chatBody;
    if (vmDiagnostic) {
      if (b.useSandbox === false) throw bad('Enable Sandbox to check the VM');
      const result = await sandbox.vmExec({command: vmDiagnostic, timeoutSecs: 20, actor: user.username, ownerKey});
      const message = result.ok ? result.stdout.trim() : 'VM check failed: ' + (result.stderr?.trim() || result.exit_code);
      sendExecutionOutput(res, message);
      return true;
    }
    const rawMsgs = Array.isArray(b.messages) ? b.messages.filter(m => m && typeof m.content === 'string' && ['user', 'assistant'].includes(m.role)).slice(-16) : [];
    if (!rawMsgs.length) throw bad('Provide at least one chat message');
    let model = String(b.model || 'cp-lgb').trim() || 'cp-lgb';
    const lastMsg = rawMsgs[rawMsgs.length - 1];
    let queryText = lastMsg.role === 'user' ? lastMsg.content.trim() : '';
    const kali = autoInventory || /^\/kali(?:\s+|$)/i.test(queryText);
    if (kali) {
      queryText = queryText.replace(/^\/kali\s*/i, '').trim();
      if (!queryText) throw bad('Add a Kali documentation question after /kali');
      rawMsgs[rawMsgs.length - 1] = {role: 'user', content: queryText};
    }
    const runtimeInventory = autoInventory || (kali && /^inventory$/i.test(queryText));
    if (runtimeInventory) {
      admin();
      if (b.useSandbox === false) throw bad('Enable Sandbox to inspect the local Kali image');
      const snapshot = await kaliInventory();
      const nmap = snapshot.packages.find(line => /^nmap(?::[^ ]+)? /.test(line));
      sendExecutionOutput(res, /\bnmap\b/i.test(queryText)
        ? (nmap || 'Nmap is absent from this Kali image.')
        : [snapshot.os, snapshot.checkedAt, ...snapshot.packages].join('\n'));
      return true;
    }
    const slashMatch = !kali && queryText.match(/^\/(fast|1\.5b|hybrid|gpu|0\.5b|coder|3b|deep|7b|uncensored-fast|dolphin-fast|uncensored|dolphin|parallel|auto)(?:\s+([\s\S]*))?$/i);
    if (slashMatch) {
      const cmd = slashMatch[1].toLowerCase();
      const rest = (slashMatch[2] || '').trim() || 'Confirm which model and worker lane you are running on.';
      if (cmd === 'fast' || cmd === '1.5b' || cmd === 'hybrid') model = 'cp-lgb-fast';
      else if (cmd === 'gpu' || cmd === '0.5b') model = 'cp-lgb-gpu';
      else if (cmd === 'coder' || cmd === '3b') model = 'cp-lgb-coder';
      else if (cmd === 'deep' || cmd === '7b') model = 'cp-lgb-deep';
      else if (cmd === 'uncensored-fast' || cmd === 'dolphin-fast') model = 'cp-lgb-uncensored-fast';
      else if (cmd === 'uncensored' || cmd === 'dolphin') model = 'cp-lgb-uncensored';
      else if (cmd === 'parallel') model = 'cp-lgb-parallel';
      else model = 'cp-lgb';
      rawMsgs[rawMsgs.length - 1] = {role: 'user', content: rest};
      queryText = rest;
    }

    let toolMeta = null;
    let toolBlock = '';
    const useSandbox = b.useSandbox !== false;
    if (!kali && useSandbox && queryText) {
      const vmCmd = queryText.match(/^\/vm\s+([\s\S]+)$/i);
      const browseCmd = queryText.match(/^\/browse\s+(https?:\/\/\S+)(?:\s+([\s\S]*))?$/i);
      const fetchCmd = queryText.match(/^\/fetch\s+(https?:\/\/\S+)(?:\s+([\s\S]*))?$/i);
      const autoUrl = (!vmCmd && !browseCmd && !fetchCmd && /\b(browse|open|visit|screenshot|check|read|summarize|inspect|scrape|fetch)\b/i.test(queryText))
        ? queryText.match(/(https?:\/\/[^\s<>")']+)/i)
        : null;
      if (vmCmd) {
        const cmd = vmCmd[1].trim();
        try {
          const r = await sandbox.vmExec({command: cmd, timeoutSecs: 45, actor: user.username, ownerKey});
          const combined = [r.stdout, r.stderr ? `[stderr]\n${r.stderr}` : ''].filter(Boolean).join('\n').trim();
          toolMeta = {kind: 'vm', label: `KVM VM: ${cmd.slice(0, 80)}`, ok: r.ok, exitCode: r.exit_code, elapsedMs: r.elapsed_ms, output: combined.slice(0, 4000)};
          toolBlock = `\nLive Isolated KVM VM Execution Result (command: ${cmd}, exit ${r.exit_code}):\n${combined.slice(0, 4500) || '(no output)'}`;
          rawMsgs[rawMsgs.length - 1] = {role: 'user', content: `Summarize and analyze this live KVM VM command output for: ${cmd}`};
        } catch (err) {
          toolMeta = {kind: 'vm', label: `KVM VM: ${cmd.slice(0, 80)}`, ok: false, error: err.message};
          toolBlock = `\nKVM VM execution failed: ${err.message}`;
        }
      } else if (browseCmd || autoUrl) {
        const targetUrl = (browseCmd ? browseCmd[1] : autoUrl[1]).trim();
        const question = (browseCmd ? (browseCmd[2] || '').trim() : queryText) || `Summarize the live page at ${targetUrl}`;
        try {
          const r = await sandbox.browse({url: targetUrl, screenshot: true, maxChars: 6000, actor: user.username, ownerKey});
          toolMeta = {kind: 'browse', label: `Virtual Browser: ${targetUrl}`, ok: r.ok, title: r.title || '', url: r.url || targetUrl, elapsedMs: r.elapsed_ms, screenshot: r.screenshot ? `/api/ai-engine/sandbox/screenshots/${encodeURIComponent(r.screenshot)}` : null, output: (r.text || '').slice(0, 2500)};
          toolBlock = `\nLive Sandboxed Virtual Browser Result (${r.url || targetUrl}, title: "${r.title || ''}"):\n${(r.text || '').slice(0, 4500)}`;
          if (browseCmd) rawMsgs[rawMsgs.length - 1] = {role: 'user', content: question};
        } catch (err) {
          toolMeta = {kind: 'browse', label: `Virtual Browser: ${targetUrl}`, ok: false, error: err.message};
          toolBlock = `\nVirtual browser failed for ${targetUrl}: ${err.message}`;
        }
      } else if (fetchCmd) {
        const targetUrl = fetchCmd[1].trim();
        const question = (fetchCmd[2] || '').trim() || `Summarize the content fetched from ${targetUrl}`;
        try {
          const r = await sandbox.fetchPage({url: targetUrl, maxChars: 6000, actor: user.username, ownerKey});
          toolMeta = {kind: 'fetch', label: `Rust HTTP Fetch: ${targetUrl}`, ok: r.ok, title: r.title || '', url: r.url || targetUrl, elapsedMs: r.elapsed_ms, output: (r.text || '').slice(0, 2500)};
          toolBlock = `\nLive Rust HTTP Fetch Result (${r.url || targetUrl}, HTTP ${r.status}, title: "${r.title || ''}"):\n${(r.text || '').slice(0, 4500)}`;
          rawMsgs[rawMsgs.length - 1] = {role: 'user', content: question};
        } catch (err) {
          toolMeta = {kind: 'fetch', label: `Rust HTTP Fetch: ${targetUrl}`, ok: false, error: err.message};
          toolBlock = `\nHTTP fetch failed for ${targetUrl}: ${err.message}`;
        }
      }
    }

    const rawAttachments = Array.isArray(b.attachments) ? b.attachments.slice(0, 3) : [];
    if (rawAttachments.length && rawMsgs[rawMsgs.length - 1].role === 'user') {
      let budget = 24576;
      const blocks = [];
      for (const att of rawAttachments) {
        if (!att || typeof att.content !== 'string' || !att.content.trim()) continue;
        const safeName = String(att.name || 'attachment.txt').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
        const slice = att.content.slice(0, Math.min(budget, 10000));
        budget -= slice.length;
        if (slice) blocks.push(`--- Attached file: ${safeName} ---\n${slice}\n--- End ${safeName} ---`);
        if (budget <= 256) break;
      }
      if (blocks.length) {
        rawMsgs[rawMsgs.length - 1] = {role: 'user', content: `${rawMsgs[rawMsgs.length - 1].content}\n\n${blocks.join('\n\n')}`};
      }
    }

    let ragContext = '';
    let ragMeta = {enabled: b.useRag !== false, hybrid: false, elapsedMs: 0, sources: []};
    if (!runtimeInventory && (kali || b.useRag !== false) && queryText) {
      try {
        const hit = await knowledge.searchHybrid(queryText, {limit: 3, maxChars: 2200, ...(kali ? {category: 'kali-tools'} : {})});
        ragContext = hit.context || '';
        ragMeta = {enabled: true, hybrid: Boolean(hit.hybrid), elapsedMs: hit.elapsedMs || 0, sources: (hit.hits || []).map(h => ({source: h.category, title: h.title, matchType: h.matchType || 'bm25'}))};
      } catch {}
    }

    let telemetryBlock = '';
    if (b.includeTelemetry === true && user.role === 'admin') {
      try {
        const [m, d] = await Promise.all([metrics().catch(() => null), dockerSnapshot().catch(() => ({containers: []}))]);
        const compact = {
          host: m ? {hostname: m.hostname, cpuPct: Number(m.cpu.toFixed(1)), ramGiB: `${(m.memory.used / 1024 ** 3).toFixed(1)}/${(m.memory.total / 1024 ** 3).toFixed(1)}`, diskFreeGiB: Number((m.disk.available / 1024 ** 3).toFixed(1)), gpus: (m.gpus?.gpus || []).map(g => `${g.name} ${g.temperatureC ?? 'N/A'}C ${g.memoryUsedMiB ?? '?'}/${g.memoryTotalMiB ?? '?'}MiB`)} : null,
          containers: (d?.containers || []).slice(0, 15).map(c => `${c.Names}:${c.State}(${c.Status})`)
        };
        telemetryBlock = `\nLive Server Telemetry:\n${JSON.stringify(compact)}`;
      } catch {}
    }

    if (kali && !runtimeInventory && !ragContext) throw bad('No matching indexed Kali documentation was available', 404);
    const conciseMode = b.concise !== false;
    const styleRules = conciseMode
      ? `STRICT OUTPUT RULES:\n- Output exact, verified, copy-pasteable commands inside fenced bash code blocks.\n- Keep text minimal: 1 short header or inline comment per step. NO intro paragraphs, NO "To achieve this...", NO "Replace <x> with..." filler, NO closing summaries.\n- Use exact real syntax and flags from the Verified Local Knowledge Base Reference below whenever present. NEVER invent flags, commands, or Metasploit modules (e.g., use db_import / db_nmap, never load auxiliary/...).`
      : `Give clear, accurate explanations alongside exact verified commands in fenced code blocks. Follow the Verified Local Knowledge Base Reference when provided and never invent flags or modules.`;
    const sysContent = `You are CyberPross Local AI, a precision Ubuntu Linux, Kali Linux, and systems engineering command assistant.\n${toolBlock ? 'Report the observed tool result or error directly.' : styleRules + ' No execution result is available for this turn. Never present a tool plan as execution or print internal tool-call JSON.'}${telemetryBlock}${toolBlock}\n${ragContext ? '\nVerified Local Knowledge Base Reference:\n' + ragContext : ''}`;
    const payload = {
      model,
      stream: b.stream !== false,
      temperature: Number.isFinite(Number(b.temperature)) ? Math.max(0, Math.min(1.5, Number(b.temperature))) : 0.1,
      max_tokens: Number.isFinite(Number(b.maxTokens)) ? Math.max(64, Math.min(4096, Math.round(Number(b.maxTokens)))) : 1024,
      messages: [{role: 'system', content: sysContent}, ...rawMsgs]
    };
    req.setTimeout(0);
    res.setTimeout(0);
    const extraHeaders = {
      'X-CP-LGB-Model': model,
      'X-CP-LGB-RAG': Buffer.from(JSON.stringify(ragMeta)).toString('base64')
    };
    if (toolMeta) extraHeaders['X-CP-LGB-Tool'] = Buffer.from(JSON.stringify(toolMeta)).toString('base64');
    await aiEngine.proxyStream(req, res, '/api/v1/playground', {
      useMgmtToken: true,
      forwardAuth: false,
      rawBody: JSON.stringify(payload),
      extraHeaders
    });
    return true;
  }

  // --- Administrator-only AI Engine, Sandbox Control & Host Telemetry routes ---
  admin();
  // Hugging Face repositories: mirror/sync whole repos locally (offline-usable).
  // Reads degrade to the local mirror when the Hub is unreachable.
  const requireHfRepos = () => { if (!hfRepos) throw bad('Hugging Face repositories service is unavailable', 503); };
  if (req.method === 'GET' && ep === '/hf-repos/status') { requireHfRepos(); send(200, await hfRepos.status()); return true; }
  if (req.method === 'GET' && ep === '/hf-repos/drives') { requireHfRepos(); send(200, {drives: await hfRepos.drives(), mirrorDir: hfRepos.mirrorDir}); return true; }
  if (req.method === 'POST' && ep === '/hf-repos/token') { requireHfRepos(); const b = await body(req); if (b.confirm !== true) throw bad('Confirm saving the Hugging Face token'); const r = await hfRepos.setToken(b.token); await audit('ai_engine.hf_repo.token_saved'); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/hf-repos/token/clear') { requireHfRepos(); const b = await body(req); if (b.confirm !== true) throw bad('Confirm clearing the saved Hugging Face token'); const r = await hfRepos.clearToken(); await audit('ai_engine.hf_repo.token_cleared'); send(200, r); return true; }
  if (req.method === 'GET' && ep === '/hf-repos/catalog') { requireHfRepos(); send(200, await hfRepos.catalog()); return true; }
  if (req.method === 'GET' && ep === '/hf-repos/search') { requireHfRepos(); send(200, await hfRepos.search(url.searchParams.get('q') || '', {limit: url.searchParams.get('limit') || 20})); return true; }
  if (req.method === 'GET' && ep === '/hf-repos/repo') { requireHfRepos(); send(200, await hfRepos.repoInfo(url.searchParams.get('repo') || '', {revision: url.searchParams.get('revision') || undefined})); return true; }
  if (req.method === 'GET' && ep === '/hf-repos/check') { requireHfRepos(); send(200, await hfRepos.checkSync(url.searchParams.get('repo') || null)); return true; }
  if (req.method === 'POST' && ep === '/hf-repos/sync') { requireHfRepos(); const b = await body(req); if (b.confirm !== true) throw bad('Confirm repository mirror/sync'); if (!b.repoId) throw bad('Repository id required (owner/name)'); send(202, jobs.start('Mirror Hugging Face repo ' + b.repoId, log => hfRepos.syncRepo(b.repoId, {revision: b.revision, filenames: Array.isArray(b.filenames) ? b.filenames : null, storageBase: b.storageBase || null, log}))); return true; }
  if (req.method === 'POST' && ep === '/hf-repos/sync-many') { requireHfRepos(); const b = await body(req); if (b.confirm !== true) throw bad('Confirm repository mirror/sync'); if (!Array.isArray(b.repoIds) || !b.repoIds.length) throw bad('Select at least one repository'); send(202, jobs.start('Mirror ' + b.repoIds.length + ' Hugging Face repos', log => hfRepos.syncMany(b.repoIds, {storageBase: b.storageBase || null, concurrency: b.concurrency, log}))); return true; }
  if (req.method === 'POST' && ep === '/hf-repos/import-cache') { requireHfRepos(); const b = await body(req); if (b.confirm !== true) throw bad('Confirm importing repositories from the local HF cache'); send(202, jobs.start('Import Hugging Face repos from local cache', log => hfRepos.importFromCache({repoId: b.repoId || null, storageBase: b.storageBase || null, log}))); return true; }
  if (req.method === 'POST' && ep === '/hf-repos/delete') { requireHfRepos(); const b = await body(req); if (b.confirm !== true) throw bad('Confirm repository mirror deletion'); if (!b.repoId) throw bad('Repository id required (owner/name)'); const r = await hfRepos.deleteRepo(b.repoId); await audit('ai_engine.hf_repo.deleted'); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/hf-repos/expose') { requireHfRepos(); const b = await body(req); if (b.confirm !== true) throw bad('Confirm exposing model file to the AI Engine'); if (!b.repoId || !b.filename) throw bad('Repository id and filename required'); const r = await hfRepos.exposeModel(b.repoId, b.filename); await audit('ai_engine.hf_repo.model_exposed'); send(200, r); return true; }
  if (req.method === 'GET' && ep === '/service') { send(200, await aiEngine.serviceStatus()); return true; }
  if (req.method === 'POST' && ep === '/service') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm the CP-LGB service operation'); const r = await aiEngine.serviceAction(b.action); await audit('ai_engine.service.' + b.action); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/install') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm CP-LGB service installation'); await audit('ai_engine.install'); send(202, jobs.start('Install CP-LGB AI Engine Service', log => aiEngine.installService(log))); return true; }
  if (req.method === 'GET' && ep === '/hardware') {
    try { send(200, await aiEngine.gatewayFetch('/api/v1/hardware')); return true; }
    catch (e) { if (e.offline) { const g = await gpuMetrics().catch(() => null); send(200, {offline: true, hostGpu: g, profiles: [], workers: []}); return true; } throw e; }
  }
  if (req.method === 'POST' && ep === '/hardware/profile') { const b = await body(req); const r = await aiEngine.gatewayFetch('/api/v1/hardware/profile', {method: 'POST', body: b}); await audit('ai_engine.hardware.profile_saved'); send(200, r); return true; }
  if (req.method === 'GET' && ep === '/models') { send(200, await aiEngine.gatewayFetch('/api/v1/models')); return true; }
  if (req.method === 'POST' && ep === '/models/activate') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm model activation'); const r = await aiEngine.gatewayFetch('/api/v1/models/activate', {method: 'POST', body: {filename: b.filename}, timeoutMs: 180000}); await audit('ai_engine.model.activated'); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/models/unload') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm unloading models'); const r = await aiEngine.gatewayFetch('/api/v1/models/unload', {method: 'POST', body: {}}); await audit('ai_engine.model.unloaded'); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/models/download') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm model download'); const r = await aiEngine.gatewayFetch('/api/v1/models/download', {method: 'POST', body: b}); await audit('ai_engine.model.download'); send(200, r); return true; }
  if (req.method === 'GET' && ep === '/models/downloads') { send(200, await aiEngine.gatewayFetch('/api/v1/models/downloads')); return true; }
  if (req.method === 'POST' && ep === '/models/delete') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm model deletion'); const r = await aiEngine.gatewayFetch('/api/v1/models/delete', {method: 'POST', body: {filename: b.filename}}); await audit('ai_engine.model.deleted'); send(200, r); return true; }
  if (req.method === 'GET' && ep === '/workers') { send(200, await aiEngine.gatewayFetch('/api/v1/workers')); return true; }
  if (req.method === 'POST' && ep === '/workers/action') {
    const b = await body(req);
    if (!b.name || !/^[A-Za-z0-9_-]{1,32}$/.test(b.name) || !['start', 'stop', 'restart'].includes(b.action)) throw bad('Invalid worker operation');
    if (b.confirm !== true) throw bad('Confirm worker operation');
    const r = await aiEngine.gatewayFetch(`/api/v1/workers/${encodeURIComponent(b.name)}/${b.action}`, {method: 'POST', body: {}, timeoutMs: 150000});
    await audit(`ai_engine.worker.${b.action}`);
    send(200, r);
    return true;
  }
  if (req.method === 'GET' && ep === '/keys') { send(200, await aiEngine.gatewayFetch('/api/v1/keys')); return true; }
  if (req.method === 'POST' && ep === '/keys') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm API key creation'); const r = await aiEngine.gatewayFetch('/api/v1/keys', {method: 'POST', body: b}); await audit('ai_engine.key.created'); send(201, r); return true; }
  if (req.method === 'POST' && ep === '/keys/rotate') { const b = await body(req); if (!b.id || !/^[A-Za-z0-9_-]+$/.test(b.id)) throw bad('Invalid key ID'); if (b.confirm !== true) throw bad('Confirm key rotation'); const r = await aiEngine.gatewayFetch(`/api/v1/keys/${encodeURIComponent(b.id)}/rotate`, {method: 'POST', body: {}}); await audit('ai_engine.key.rotated'); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/keys/revoke') { const b = await body(req); if (!b.id || !/^[A-Za-z0-9_-]+$/.test(b.id)) throw bad('Invalid key ID'); if (b.confirm !== true) throw bad('Confirm key revocation'); const r = await aiEngine.gatewayFetch(`/api/v1/keys/${encodeURIComponent(b.id)}/revoke`, {method: 'POST', body: {}}); await audit('ai_engine.key.revoked'); send(200, r); return true; }
  if (req.method === 'GET' && ep === '/aliases') {
    const [aliasesData, hints] = await Promise.all([aiEngine.gatewayFetch('/api/v1/aliases'), aiEngine.dockerNetworkHints(publicURL?.origin)]);
    send(200, {...aliasesData, networkHints: hints});
    return true;
  }
  if (req.method === 'POST' && ep === '/aliases') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm alias change'); const r = await aiEngine.gatewayFetch('/api/v1/aliases', {method: 'POST', body: b}); await audit('ai_engine.alias.saved'); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/aliases/delete') { const b = await body(req); if (!b.alias) throw bad('Alias required'); if (b.confirm !== true) throw bad('Confirm alias deletion'); const r = await aiEngine.gatewayFetch(`/api/v1/aliases/${encodeURIComponent(b.alias)}`, {method: 'DELETE'}); await audit('ai_engine.alias.deleted'); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/aliases/test') { const b = await body(req); const r = await aiEngine.gatewayFetch('/api/v1/aliases/test', {method: 'POST', body: {alias: b.alias}, timeoutMs: 45000}); send(200, r); return true; }
  if (req.method === 'GET' && ep === '/benchmarks') { send(200, await aiEngine.gatewayFetch('/api/v1/benchmarks')); return true; }
  if (req.method === 'POST' && ep === '/benchmarks') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm benchmark execution'); const r = await aiEngine.gatewayFetch('/api/v1/benchmarks', {method: 'POST', body: b, timeoutMs: 300000}); await audit('ai_engine.benchmark.run'); send(200, r); return true; }
  if (req.method === 'GET' && ep === '/monitoring') { send(200, await aiEngine.gatewayFetch('/api/v1/metrics/history?limit=' + encodeURIComponent(url.searchParams.get('limit') || '180'))); return true; }
  if (req.method === 'GET' && ep === '/prometheus') {
    const [lgbText, sbText] = await Promise.all([
      fetch('http://127.0.0.1:17400/metrics', {signal: AbortSignal.timeout(4000)}).then(r => r.text()).catch(() => '# CP-LGB gateway offline\n'),
      fetch('http://127.0.0.1:17420/metrics', {signal: AbortSignal.timeout(4000)}).then(r => r.text()).catch(() => '# CP-Sandbox daemon offline\n')
    ]);
    res.writeHead(200, {'Content-Type': 'text/plain; version=0.0.4; charset=utf-8'});
    res.end(`${lgbText.trimEnd()}\n\n${sbText.trimEnd()}\n`);
    return true;
  }
  if (req.method === 'GET' && ep === '/logs') {
    const src = url.searchParams.get('source') || 'systemd', lines = url.searchParams.get('limit') || '200';
    if (src === 'systemd') { send(200, await aiEngine.serviceLogs(lines)); return true; }
    if (src === 'audit') { send(200, await aiEngine.gatewayFetch('/api/v1/audit?limit=' + encodeURIComponent(lines))); return true; }
    send(200, await aiEngine.gatewayFetch('/api/v1/logs?source=' + encodeURIComponent(src) + '&limit=' + encodeURIComponent(lines)));
    return true;
  }
  if (req.method === 'GET' && ep === '/config') {
    try { send(200, await aiEngine.gatewayFetch('/api/v1/config')); return true; }
    catch (e) { if (e.offline) { send(200, await aiEngine.readConfigFallback()); return true; } throw e; }
  }
  if (req.method === 'POST' && ep === '/config') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm configuration update'); const r = await aiEngine.gatewayFetch('/api/v1/config', {method: 'PUT', body: b}); await audit('ai_engine.config.updated'); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/config/rollback') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm configuration rollback'); const r = await aiEngine.gatewayFetch('/api/v1/config/rollback', {method: 'POST', body: {}}); await audit('ai_engine.config.rolled_back'); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/playground') {
    const b = await body(req);
    req.setTimeout(0);
    res.setTimeout(0);
    await aiEngine.proxyStream(req, res, '/api/v1/playground', {useMgmtToken: true, forwardAuth: false, rawBody: JSON.stringify(b)});
    return true;
  }
  if (req.method === 'POST' && ep === '/sandbox/vm/control') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm VM control action'); const r = await sandbox.vmControl(b.action); await audit('ai_sandbox.vm.' + b.action); send(200, r); return true; }
  if (req.method === 'GET' && ep === '/sandbox/audit') {
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50));
    send(200, await sandbox.auditTail(limit));
    return true;
  }
  if (req.method === 'GET' && ep === '/telemetry') {
    const [m, d] = await Promise.all([metrics().catch(() => null), dockerSnapshot().catch(() => ({containers: []}))]);
    const hostSummary = m ? {
      hostname: m.hostname,
      cpuPercent: Number(m.cpu.toFixed(1)),
      ramUsedGiB: Number((m.memory.used / 1024 ** 3).toFixed(2)),
      ramTotalGiB: Number((m.memory.total / 1024 ** 3).toFixed(2)),
      diskFreeGiB: Number((m.disk.available / 1024 ** 3).toFixed(2)),
      uptimeHours: Math.round(m.uptime / 3600),
      gpus: (m.gpus?.gpus || []).map(g => ({name: g.name, tempC: g.temperatureC, vramUsedMiB: g.memoryUsedMiB, vramTotalMiB: g.memoryTotalMiB}))
    } : null;
    const containers = (d?.containers || []).slice(0, 25).map(c => ({name: c.Names, state: c.State, status: c.Status}));
    send(200, {host: hostSummary, containers, timestamp: new Date().toISOString()});
    return true;
  }
  if (req.method === 'GET' && ep === '/updates') { send(200, await aiEngine.versionInfo()); return true; }
  if (req.method === 'POST' && ep === '/updates/upgrade') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm staged CP-LGB upgrade'); await audit('ai_engine.upgrade'); send(202, jobs.start('Upgrade CP-LGB Rust Engine', log => aiEngine.upgradeEngine(log))); return true; }
  if (req.method === 'POST' && ep === '/updates/rollback') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm CP-LGB binary rollback'); await audit('ai_engine.rollback'); send(202, jobs.start('Rollback CP-LGB Rust Engine', log => aiEngine.rollbackEngine(Boolean(b.restoreConfig), log))); return true; }
  if (req.method === 'POST' && ep === '/knowledge/sync') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm knowledge sync'); const r = await knowledge.sync({force: Boolean(b.force)}); await audit('ai_engine.knowledge.synced'); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/knowledge/embed') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm knowledge embed'); const r = await knowledge.syncEmbeddings({maxDocs: Math.min(3000, Number(b.maxDocs) || 1500)}); send(200, r); return true; }
  if (req.method === 'POST' && ep === '/knowledge/add') { const b = await body(req); if (b.confirm !== true) throw bad('Confirm knowledge add'); const r = await knowledge.addDocument(b); await audit('ai_engine.knowledge.added'); send(201, r); return true; }

  return false;
}
