import fs from 'node:fs/promises';

export function parseToolCall(text) {
  const raw = String(text || '').trim();
  const markerIdx = raw.indexOf('TOOL_CALL:');
  if (markerIdx === -1) return null;
  let after = raw.slice(markerIdx + 'TOOL_CALL:'.length).trim();
  // Strip optional markdown code fences
  after = after.replace(/^```(?:json)?\s*/i, '').replace(/\s*```[\s\S]*$/, '').trim();
  // Extract balanced JSON object starting at first '{'
  const start = after.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  let end = -1;
  for (let i = start; i < after.length; i++) {
    const ch = after[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\' && inStr) { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) { end = i; break; }
    }
  }
  if (end === -1) return null;
  try {
    const obj = JSON.parse(after.slice(start, end + 1));
    if (!obj || typeof obj !== 'object' || typeof obj.tool !== 'string') return null;
    return obj;
  } catch {
    return null;
  }
}

export async function runAgentStream({
  req,
  res,
  body,
  sandbox,
  knowledge,
  gatewayUrl = process.env.CP_LGB_URL || 'http://127.0.0.1:17400',
  mgmtTokenPath = '/var/lib/cp-lgb/mgmt.token',
  telemetryBlock = '',
  actor = '',
  ownerKey = ''
}) {
  const rawMsgs = Array.isArray(body.messages)
    ? body.messages.filter(m => m && typeof m.content === 'string' && ['user', 'assistant'].includes(m.role)).slice(-12)
    : [];
  if (!rawMsgs.length) {
    res.writeHead(400, {'Content-Type': 'application/json'});
    return res.end(JSON.stringify({error: 'Provide at least one message'}));
  }

  let model = String(body.model || 'cp-lgb-coder').trim() || 'cp-lgb-coder';
  const lastMsg = rawMsgs[rawMsgs.length - 1];
  if (lastMsg.role === 'user') {
    const cleaned = lastMsg.content.replace(/^\/agent\s+/i, '').trim();
    if (cleaned) rawMsgs[rawMsgs.length - 1] = {role: 'user', content: cleaned};
  }
  const maxSteps = Math.max(1, Math.min(6, Number(body.maxSteps) || 5));
  const concise = body.concise !== false;

  const ac = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) ac.abort();
  };
  req.once('aborted', onClose);
  res.once('close', onClose);

  const mgmtToken = await fs.readFile(mgmtTokenPath, 'utf8').then(s => s.trim()).catch(() => '');

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'X-CP-LGB-Model': model,
    'X-CP-LGB-Backend': 'agent'
  });

  const emit = obj => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    }
  };

  const systemPrompt = `You are CyberPross Autonomous Local AI Agent running on private hardware with real sandboxed tools.
You may call ONE tool per turn by outputting ONLY a single line starting with TOOL_CALL: followed by valid JSON:

Available tools:
1. Isolated Ubuntu KVM VM (verify installed software at runtime):
   TOOL_CALL: {"tool":"vm_exec","command":"uname -r"}
2. On-demand Headless Chrome Virtual Browser (renders JS + PNG screenshot):
   TOOL_CALL: {"tool":"browse","url":"https://example.com","screenshot":true}
3. Interactive Virtual Browser via CDP (click, fill, press, scroll, wait, eval):
   TOOL_CALL: {"tool":"interact","url":"https://example.com","actions":[{"type":"click","selector":"a"}],"screenshot":true}
4. Fast Rust HTTP Fetch (for static pages/JSON/headers):
   TOOL_CALL: {"tool":"fetch","url":"https://example.com"}
5. Local 8,020-doc Ubuntu & Kali Knowledge Base:
   TOOL_CALL: {"tool":"kb_search","query":"Ubuntu package inventory"}

RULES:
- If you need live verification, scan results, or web data, emit ONLY the TOOL_CALL: {...} line (no extra prose around it).
- After observing tool results, either call the next needed tool OR write your final answer directly (without TOOL_CALL:).
- ${concise ? 'Report observed results or errors directly. Omit proposed tool calls.' : 'Provide a clear, structured final answer based strictly on observed tool outputs.'}
- Never fabricate tool outputs.${telemetryBlock}`;

  const scratchMessages = [
    {role: 'system', content: systemPrompt},
    ...rawMsgs
  ];

  async function callLlm(messages, {streamToClient = false, maxTokens = 768} = {}) {
    const resp = await fetch(`${gatewayUrl.replace(/\/+$/, '')}/api/v1/playground`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(mgmtToken ? {'X-CP-LGB-Mgmt-Token': mgmtToken} : {})
      },
      signal: ac.signal,
      body: JSON.stringify({
        model,
        stream: streamToClient,
        temperature: 0.1,
        max_tokens: maxTokens,
        messages
      })
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(txt || `CP-LGB error (${resp.status})`);
    }
    if (!streamToClient) {
      const json = await resp.json();
      return String(json?.choices?.[0]?.message?.content || '').trim();
    }
    const reader = resp.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let full = '';
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      buf += dec.decode(value, {stream: true});
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const p = line.slice(5).trim();
        if (!p || p === '[DONE]') continue;
        try {
          const parsed = JSON.parse(p);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length) {
            full += delta;
            emit({choices: [{delta: {content: delta}}]});
          }
        } catch {}
      }
    }
    return full;
  }

  async function runTool(call) {
    const tool = String(call.tool || '').trim().toLowerCase();
    const t0 = Date.now();
    if (tool === 'vm_exec') {
      const cmd = String(call.command || '').trim();
      const r = await sandbox.vmExec({command: cmd, timeoutSecs: Math.min(90, Number(call.timeoutSecs) || 45), actor, ownerKey});
      const out = [r.stdout, r.stderr ? `[stderr]\n${r.stderr}` : ''].filter(Boolean).join('\n').trim();
      return {
        tool: 'vm_exec',
        label: `KVM VM: ${cmd.slice(0, 76)}`,
        ok: Boolean(r.ok),
        elapsedMs: r.elapsed_ms || (Date.now() - t0),
        output: out.slice(0, 4000) || '(no output)',
        observation: `VM exit ${r.exit_code}:\n${out.slice(0, 3500) || '(no output)'}`
      };
    }
    if (tool === 'browse') {
      const url = String(call.url || '').trim();
      const r = await sandbox.browse({url, screenshot: call.screenshot !== false, maxChars: 6000, actor, ownerKey});
      return {
        tool: 'browse',
        label: `Virtual Browser: ${url.slice(0, 72)}`,
        ok: Boolean(r.ok),
        elapsedMs: r.elapsed_ms || (Date.now() - t0),
        screenshot: r.screenshot ? `/api/ai-engine/sandbox/screenshots/${encodeURIComponent(r.screenshot)}` : null,
        output: (r.text || '').slice(0, 2400),
        observation: `Page "${r.title || ''}" (${r.url || url}):\n${(r.text || '').slice(0, 3500)}\nLinks: ${(r.links || []).slice(0, 8).join(', ')}`
      };
    }
    if (tool === 'interact') {
      const url = String(call.url || '').trim();
      const actions = Array.isArray(call.actions) ? call.actions : [];
      const r = await sandbox.interact({url, actions, screenshot: call.screenshot !== false, maxChars: 6000, actor, ownerKey});
      const actSummary = (r.actions || []).map(a => `${a.step}. ${a.action}: ${a.ok ? 'ok' : 'fail'} (${a.detail})`).join('\n');
      return {
        tool: 'interact',
        label: `Interactive CDP (${actions.length} actions): ${url.slice(0, 60)}`,
        ok: Boolean(r.ok),
        elapsedMs: r.elapsed_ms || (Date.now() - t0),
        screenshot: r.screenshot ? `/api/ai-engine/sandbox/screenshots/${encodeURIComponent(r.screenshot)}` : null,
        output: [actSummary, (r.text || '').slice(0, 1800)].filter(Boolean).join('\n\n'),
        observation: `Interactive browser landed on "${r.title || ''}" (${r.url || url}).\nActions:\n${actSummary}\nPage text:\n${(r.text || '').slice(0, 3200)}`
      };
    }
    if (tool === 'fetch') {
      const url = String(call.url || '').trim();
      const r = await sandbox.fetchPage({url, maxChars: 6000, actor, ownerKey});
      return {
        tool: 'fetch',
        label: `Rust HTTP Fetch: ${url.slice(0, 72)}`,
        ok: Boolean(r.ok),
        elapsedMs: r.elapsed_ms || (Date.now() - t0),
        output: (r.text || '').slice(0, 2400),
        observation: `HTTP ${r.status} "${r.title || ''}" (${r.url || url}):\n${(r.text || '').slice(0, 3500)}`
      };
    }
    if (tool === 'kb_search') {
      const query = String(call.query || '').trim();
      const r = await knowledge.searchHybrid(query, {limit: 3, maxChars: 2000});
      const titles = (r.hits || []).map(h => `${h.category}/${h.title}`).join(', ');
      return {
        tool: 'kb_search',
        label: `Knowledge Base: ${query.slice(0, 70)}`,
        ok: true,
        elapsedMs: r.elapsedMs || (Date.now() - t0),
        output: titles || 'No matches',
        observation: r.context || 'No matching local knowledge base documents.'
      };
    }
    throw new Error(`Unknown agent tool: ${tool}`);
  }

  try {
    let lastObservation = '';
    let finalAlreadySent = false;
    const seenCalls = new Set();
    for (let step = 1; step <= maxSteps; step++) {
      if (ac.signal.aborted) break;
      emit({agent_step: {step, status: 'thinking', tool: 'planner', label: `Step ${step}: Planning next action…`}});
      const reply = await callLlm(scratchMessages, {streamToClient: false, maxTokens: 512});
      if (ac.signal.aborted) break;

      const toolCall = parseToolCall(reply);
      if (!toolCall) {
        if (/["']tool["']\s*:|TOOL_CALL:/i.test(reply)) {
          const content = lastObservation || 'No tool ran. The model returned a proposed action without an execution result.';
          emit({choices: [{delta: {content}}]});
          finalAlreadySent = true;
          break;
        }
        // Model decided no further tools are needed — emit its final answer cleanly
        emit({agent_step: {step, status: 'done', tool: 'planner', label: `Completed in ${step - 1} tool step(s)`, ok: true}});
        if (reply) emit({choices: [{delta: {content: reply}}]});
        finalAlreadySent = true;
        break;
      }

      const callSig = JSON.stringify(toolCall);
      if (seenCalls.has(callSig)) {
        emit({agent_step: {step, status: 'done', tool: 'planner', label: 'Duplicate tool call avoided — synthesizing final answer', ok: true}});
        scratchMessages.push({
          role: 'user',
          content: 'You already ran that exact tool call. Do NOT emit TOOL_CALL again; write your concise final answer now from the observations above.'
        });
        break;
      }
      seenCalls.add(callSig);

      const previewLabel = toolCall.command
        ? `${toolCall.tool}: ${String(toolCall.command).slice(0, 72)}`
        : toolCall.url
          ? `${toolCall.tool}: ${String(toolCall.url).slice(0, 72)}`
          : `${toolCall.tool}: ${String(toolCall.query || '').slice(0, 72)}`;
      emit({agent_step: {step, status: 'running', tool: toolCall.tool, label: previewLabel}});

      let obsText;
      try {
        const toolRes = await runTool(toolCall);
        emit({
          agent_step: {
            step,
            status: 'done',
            tool: toolRes.tool,
            label: toolRes.label,
            ok: toolRes.ok,
            elapsedMs: toolRes.elapsedMs,
            output: toolRes.output,
            screenshot: toolRes.screenshot || null
          }
        });
        obsText = toolRes.observation;
      } catch (err) {
        emit({
          agent_step: {
            step,
            status: 'error',
            tool: toolCall.tool,
            label: previewLabel,
            ok: false,
            output: err?.message || 'Tool failed'
          }
        });
        obsText = `Tool error: ${err?.message || 'execution failed'}`;
      }

      lastObservation = obsText;
      scratchMessages.push({role: 'assistant', content: `TOOL_CALL: ${JSON.stringify(toolCall)}`});
      scratchMessages.push({
        role: 'user',
        content: `OBSERVATION (Step ${step}/${maxSteps}):\n${obsText}\n\n${step === maxSteps ? 'You have reached the tool step limit. Now provide the concise final answer using the observed results above (do NOT output TOOL_CALL).' : 'If you have enough information, provide the concise final answer now. Otherwise emit the next TOOL_CALL: {...}.'}`
      });
    }

    if (!finalAlreadySent && !ac.signal.aborted) {
      await callLlm(scratchMessages, {streamToClient: true, maxTokens: 1024});
    }
    if (!res.destroyed && !res.writableEnded) {
      res.write('data: [DONE]\n\n');
      res.end();
    }
  } catch (err) {
    if (err?.name !== 'AbortError' && !res.destroyed && !res.writableEnded) {
      emit({choices: [{delta: {content: `\n\n[Agent error: ${err?.message || 'stopped'}]`}}]});
      res.write('data: [DONE]\n\n');
      res.end();
    }
  }
}
