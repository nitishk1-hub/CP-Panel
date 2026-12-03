import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {bad} from './management.mjs';

export function ownerKeyForUser(user) {
  const id = String(user?.id || user?.username || '').trim();
  if (!id) return '';
  return crypto.createHash('sha256').update(`cp-owner:${id}`).digest('hex').slice(0, 16);
}

export function createSandbox({
  gatewayUrl = process.env.CP_SANDBOX_URL || 'http://127.0.0.1:17420',
  tokenPath = process.env.CP_SANDBOX_TOKEN_PATH || '/var/lib/cp-sandbox/sandbox.token'
} = {}) {
  const baseUrl = gatewayUrl.replace(/\/+$/, '');

  async function readToken() {
    try {
      return (await fs.readFile(tokenPath, 'utf8')).trim();
    } catch {
      return '';
    }
  }

  function sanitizeActor(actor) {
    return String(actor || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
  }

  function sanitizeOwnerKey(ownerKey) {
    const s = String(ownerKey || '').toLowerCase().trim();
    return /^[0-9a-f]{16}$/.test(s) ? s : '';
  }

  async function call(endpoint, {method = 'GET', body = null, timeoutMs = 45000, actor = '', ownerKey = ''} = {}) {
    const headers = {Accept: 'application/json'};
    if (endpoint !== '/health') {
      const tok = await readToken();
      if (tok) headers['X-CP-Sandbox-Token'] = tok;
    }
    const cleanActor = sanitizeActor(actor);
    if (cleanActor) headers['X-CP-Sandbox-Actor'] = cleanActor;
    const cleanOwner = sanitizeOwnerKey(ownerKey);
    if (cleanOwner) headers['X-CP-Sandbox-Owner'] = cleanOwner;
    const opts = {method, headers, signal: AbortSignal.timeout(timeoutMs)};
    if (body !== null) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let resp;
    try {
      resp = await fetch(`${baseUrl}${endpoint}`, opts);
    } catch {
      const err = bad('CP-Sandbox Rust daemon is offline or unreachable on 127.0.0.1:17420', 503);
      err.offline = true;
      throw err;
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw bad(data.error || `Sandbox request failed (${resp.status})`, resp.status);
    }
    return data;
  }

  async function status() {
    try {
      const h = await call('/health', {timeoutMs: 4000});
      return {offline: false, ...h};
    } catch {
      return {
        offline: true,
        status: 'offline',
        engine: 'CP-Sandbox Rust',
        vm: {name: 'cp-ai-vm', state: 'unknown', ssh_ready: false},
        browser: {available: false, mode: 'on-demand-ephemeral-headless'}
      };
    }
  }

  async function vmExec({command, timeoutSecs = 30, cwd = '/home/aisandbox/work', actor = '', ownerKey = ''} = {}) {
    if (!command || typeof command !== 'string' || !command.trim()) {
      throw bad('Provide a command to run inside the isolated KVM VM');
    }
    return call('/api/v1/vm/exec', {
      method: 'POST',
      body: {command: command.trim(), timeout_secs: timeoutSecs, cwd},
      timeoutMs: Math.min(130000, (Number(timeoutSecs) || 30) * 1000 + 8000),
      actor,
      ownerKey
    });
  }

  async function vmControl(action, {actor = '', ownerKey = ''} = {}) {
    if (!['start', 'stop', 'restart', 'reset'].includes(String(action || ''))) {
      throw bad('Action must be start, stop, restart, or reset');
    }
    return call('/api/v1/vm/control', {
      method: 'POST',
      body: {action},
      timeoutMs: 45000,
      actor,
      ownerKey
    });
  }

  async function browse({url, screenshot = true, timeoutSecs = 22, maxChars = 8000, allowPrivate = false, actor = '', ownerKey = ''} = {}) {
    if (!url || typeof url !== 'string') throw bad('Provide a valid http(s) URL');
    return call('/api/v1/browser/browse', {
      method: 'POST',
      body: {
        url: url.trim(),
        screenshot: Boolean(screenshot),
        timeout_secs: timeoutSecs,
        max_chars: maxChars,
        allow_private: Boolean(allowPrivate)
      },
      timeoutMs: Math.min(60000, (Number(timeoutSecs) || 22) * 1000 + 15000),
      actor,
      ownerKey
    });
  }

  async function fetchPage({url, maxChars = 6000, allowPrivate = false, actor = '', ownerKey = ''} = {}) {
    if (!url || typeof url !== 'string') throw bad('Provide a valid http(s) URL');
    return call('/api/v1/browser/fetch', {
      method: 'POST',
      body: {url: url.trim(), max_chars: maxChars, allow_private: Boolean(allowPrivate)},
      timeoutMs: 20000,
      actor,
      ownerKey
    });
  }

  async function interact({url, actions = [], screenshot = true, timeoutSecs = 30, maxChars = 8000, allowPrivate = false, actor = '', ownerKey = ''} = {}) {
    if (!url || typeof url !== 'string') throw bad('Provide a valid http(s) URL');
    return call('/api/v1/browser/interact', {
      method: 'POST',
      body: {
        url: url.trim(),
        actions: Array.isArray(actions) ? actions.slice(0, 12) : [],
        screenshot: Boolean(screenshot),
        timeout_secs: timeoutSecs,
        max_chars: maxChars,
        allow_private: Boolean(allowPrivate)
      },
      timeoutMs: Math.min(75000, (Number(timeoutSecs) || 30) * 1000 + 15000),
      actor,
      ownerKey
    });
  }

  async function sandboxExec({tool, args = [], stdin = null, timeoutSecs = 15, actor = '', ownerKey = ''} = {}) {
    if (!tool || typeof tool !== 'string') throw bad('Provide an allowed sandbox tool name');
    return call('/api/v1/sandbox/exec', {
      method: 'POST',
      body: {tool: tool.trim(), args: Array.isArray(args) ? args : [], stdin, timeout_secs: timeoutSecs},
      timeoutMs: Math.min(70000, (Number(timeoutSecs) || 15) * 1000 + 5000),
      actor,
      ownerKey
    });
  }

  async function getScreenshot(name, {ownerKey = '', isAdmin = true} = {}) {
    if (!/^[A-Za-z0-9_.-]{4,100}\.png$/.test(String(name || '')) || String(name).includes('..')) {
      throw bad('Invalid screenshot filename', 400);
    }
    if (!isAdmin) {
      const cleanOwner = sanitizeOwnerKey(ownerKey);
      if (!cleanOwner || !String(name).startsWith(`own_${cleanOwner}_shot_`)) {
        throw bad('Screenshot belongs to another user', 403);
      }
    }
    const tok = await readToken();
    const resp = await fetch(`${baseUrl}/api/v1/browser/screenshots/${encodeURIComponent(name)}`, {
      headers: tok ? {'X-CP-Sandbox-Token': tok} : {},
      signal: AbortSignal.timeout(5000)
    });
    if (!resp.ok) throw bad('Screenshot not found', resp.status);
    return Buffer.from(await resp.arrayBuffer());
  }

  async function auditTail(limit = 50) {
    return call(`/api/v1/audit?limit=${encodeURIComponent(limit)}`, {timeoutMs: 5000});
  }

  return {
    status,
    vmExec,
    vmControl,
    browse,
    interact,
    fetchPage,
    sandboxExec,
    getScreenshot,
    auditTail
  };
}
