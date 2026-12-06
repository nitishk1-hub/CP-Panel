import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {bad} from './management.mjs';

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
}

function now() { return Date.now(); }

function safeOwner(owner) {
  const o = String(owner || '').trim();
  if (!o) throw bad('Authenticated user required', 401);
  return o;
}

function slugify(name) {
  const s = String(name || '').toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return s || `skill-${Date.now().toString(36)}`;
}

function normalizeSkill(input = {}) {
  const name = String(input.name || '').trim().slice(0, 80);
  const description = String(input.description || '').trim().slice(0, 500);
  const content = String(input.content || '').trim().slice(0, 24000);
  if (!name) throw bad('Skill name is required');
  if (!content) throw bad('Skill content is required');
  const instructions = String(input.instructions || '').trim().slice(0, 24000);
  const tags = Array.isArray(input.tags) ? input.tags.map(t => String(t).trim().slice(0, 32)).filter(Boolean).slice(0, 12) : [];
  const trigger = String(input.trigger || '').trim().slice(0, 200);
  return {name, description: description || name, content, instructions: instructions || content, tags, trigger};
}

function normalizeMcpServer(input = {}, {partial = false} = {}) {
  const name = String(input.name || '').trim().slice(0, 80);
  const url = String(input.url || '').trim().slice(0, 500);
  const transport = String(input.transport || 'http').trim().toLowerCase();
  if (!partial || input.name !== undefined) { if (!name) throw bad('MCP server name is required'); }
  if (!partial || input.url !== undefined) {
    if (!url) throw bad('MCP server URL is required');
    let u;
    try { u = new URL(url); } catch { throw bad('MCP server URL must be a valid URL'); }
    if (!['http:', 'https:'].includes(u.protocol)) throw bad('MCP server URL must use http or https');
  }
  if (!['http', 'sse'].includes(transport)) throw bad('Transport must be http or sse');
  const enabled = input.enabled !== false;
  const scope = String(input.scope || 'workspace').trim().toLowerCase() === 'personal' ? 'personal' : 'workspace';
  const headers = (input.headers && typeof input.headers === 'object' && !Array.isArray(input.headers))
    ? Object.fromEntries(Object.entries(input.headers).slice(0, 20).map(([k, v]) => [String(k).slice(0, 100), String(v).slice(0, 2000)]).filter(([k]) => k))
    : undefined;
  const authToken = input.authToken !== undefined ? String(input.authToken || '').trim().slice(0, 4000) : undefined;
  const description = String(input.description || '').trim().slice(0, 300);
  const toolAllow = Array.isArray(input.toolAllow) ? input.toolAllow.map(t => String(t).trim().slice(0, 120)).filter(Boolean).slice(0, 200) : undefined;
  return {name, url, transport, enabled, scope, headers, authToken, description, toolAllow};
}

export function createAiWorkspace({dataDir}) {
  const dbPath = path.join(dataDir, 'ai-workspace.db');
  let db = null;

  function openDb() {
    if (db) return db;
    fs.mkdirSync(dataDir, {recursive: true, mode: 0o700});
    db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS workspace_settings (
        owner TEXT PRIMARY KEY,
        settings_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        slug TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        instructions TEXT NOT NULL DEFAULT '',
        trigger_text TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1,
        shared INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'manual',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_skills_owner_updated ON skills(owner, updated_at DESC);
      CREATE TABLE IF NOT EXISTS mcp_servers (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        transport TEXT NOT NULL DEFAULT 'http',
        description TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        shared INTEGER NOT NULL DEFAULT 0,
        headers_json TEXT,
        auth_token TEXT,
        tool_allow_json TEXT,
        last_status TEXT,
        last_tools_json TEXT,
        last_checked_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_mcp_owner_updated ON mcp_servers(owner, updated_at DESC);
    `);
    return db;
  }

  function defaultSettings() {
    return {
      defaultModel: 'cp-lgb-coder',
      systemPrompt: '',
      agentModeDefault: false,
      planModeDefault: false,
      ragDefault: true,
      sandboxDefault: true,
      conciseDefault: true,
      maxSteps: 6,
      maxTokens: 768,
      autoCreateSkills: false,
      enabledSkillIds: [],
      enabledMcpServerIds: []
    };
  }

  function getSettings(owner) {
    const d = openDb();
    const o = safeOwner(owner);
    const row = d.prepare('SELECT settings_json, updated_at AS updatedAt FROM workspace_settings WHERE owner = ?').get(o);
    if (!row) return {owner: o, ...defaultSettings(), updatedAt: null};
    try {
      return {owner: o, ...defaultSettings(), ...JSON.parse(row.settings_json), updatedAt: row.updatedAt};
    } catch {
      return {owner: o, ...defaultSettings(), updatedAt: row.updatedAt};
    }
  }

  function saveSettings(owner, patch = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const cur = getSettings(o);
    const next = {...defaultSettings(), ...cur, ...patch, owner: o};
    // sanitize
    next.defaultModel = String(next.defaultModel || 'cp-lgb-coder').slice(0, 64);
    next.systemPrompt = String(next.systemPrompt || '').slice(0, 8000);
    next.agentModeDefault = Boolean(next.agentModeDefault);
    next.planModeDefault = Boolean(next.planModeDefault);
    next.ragDefault = next.ragDefault !== false;
    next.sandboxDefault = next.sandboxDefault !== false;
    next.conciseDefault = next.conciseDefault !== false;
    next.maxSteps = Math.max(1, Math.min(16, Number(next.maxSteps) || 6));
    next.maxTokens = Math.max(256, Math.min(2048, Number(next.maxTokens) || 768));
    next.autoCreateSkills = Boolean(next.autoCreateSkills);
    next.enabledSkillIds = Array.isArray(next.enabledSkillIds) ? next.enabledSkillIds.map(String).slice(0, 100) : [];
    next.enabledMcpServerIds = Array.isArray(next.enabledMcpServerIds) ? next.enabledMcpServerIds.map(String).slice(0, 100) : [];
    const ts = now();
    d.prepare(`INSERT INTO workspace_settings (owner, settings_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(owner) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`)
      .run(o, JSON.stringify(next), ts);
    return getSettings(o);
  }

  function listSkills(owner, {includeShared = true} = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const rows = includeShared
      ? d.prepare(`SELECT * FROM skills WHERE owner = ? OR shared = 1 ORDER BY updated_at DESC`).all(o)
      : d.prepare(`SELECT * FROM skills WHERE owner = ? ORDER BY updated_at DESC`).all(o);
    return rows.map(r => ({
      id: r.id, owner: r.owner, name: r.name, slug: r.slug, description: r.description,
      content: r.content, instructions: r.instructions || r.content, trigger: r.trigger_text || '',
      tags: safeJson(r.tags_json, []), enabled: !!r.enabled, shared: !!r.shared, source: r.source,
      createdAt: r.created_at, updatedAt: r.updated_at, canEdit: r.owner === o
    }));
  }

  function getSkill(owner, id) {
    const d = openDb();
    const o = safeOwner(owner);
    const r = d.prepare(`SELECT * FROM skills WHERE id = ? AND (owner = ? OR shared = 1)`).get(String(id), o);
    if (!r) return null;
    return {
      id: r.id, owner: r.owner, name: r.name, slug: r.slug, description: r.description,
      content: r.content, instructions: r.instructions || r.content, trigger: r.trigger_text || '',
      tags: safeJson(r.tags_json, []), enabled: !!r.enabled, shared: !!r.shared, source: r.source,
      createdAt: r.created_at, updatedAt: r.updated_at, canEdit: r.owner === o
    };
  }

  function createSkill(owner, input = {}, {source = 'manual'} = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const n = normalizeSkill(input);
    const id = uid('skill');
    const ts = now();
    const shared = input.shared === true ? 1 : 0;
    d.prepare(`INSERT INTO skills (id, owner, name, slug, description, content, instructions, trigger_text, tags_json, enabled, shared, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`)
      .run(id, o, n.name, slugify(n.name), n.description, n.content, n.instructions, n.trigger, JSON.stringify(n.tags), shared, String(source).slice(0, 40), ts, ts);
    return getSkill(o, id);
  }

  function updateSkill(owner, id, patch = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const existing = d.prepare(`SELECT * FROM skills WHERE id = ? AND owner = ?`).get(String(id), o);
    if (!existing) throw bad('Skill not found', 404);
    const merged = {
      name: patch.name ?? existing.name,
      description: patch.description ?? existing.description,
      content: patch.content ?? existing.content,
      instructions: patch.instructions ?? existing.instructions,
      trigger: patch.trigger ?? existing.trigger_text,
      tags: patch.tags ?? safeJson(existing.tags_json, [])
    };
    const n = normalizeSkill(merged);
    const enabled = patch.enabled === undefined ? existing.enabled : (patch.enabled ? 1 : 0);
    const shared = patch.shared === undefined ? existing.shared : (patch.shared ? 1 : 0);
    const ts = now();
    d.prepare(`UPDATE skills SET name=?, slug=?, description=?, content=?, instructions=?, trigger_text=?, tags_json=?, enabled=?, shared=?, updated_at=? WHERE id=? AND owner=?`)
      .run(n.name, slugify(n.name), n.description, n.content, n.instructions, n.trigger, JSON.stringify(n.tags), enabled, shared, ts, String(id), o);
    return getSkill(o, id);
  }

  function deleteSkill(owner, id) {
    const d = openDb();
    const o = safeOwner(owner);
    const r = d.prepare(`DELETE FROM skills WHERE id = ? AND owner = ?`).run(String(id), o);
    if (!r.changes) throw bad('Skill not found', 404);
    return {deleted: true, id: String(id)};
  }

  function safeJson(s, fallback) {
    try { return JSON.parse(s); } catch { return fallback; }
  }

  function listMcpServers(owner, {includeShared = true, redact = true} = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const rows = includeShared
      ? d.prepare(`SELECT * FROM mcp_servers WHERE owner = ? OR shared = 1 ORDER BY updated_at DESC`).all(o)
      : d.prepare(`SELECT * FROM mcp_servers WHERE owner = ? ORDER BY updated_at DESC`).all(o);
    return rows.map(r => mapMcpRow(r, o, redact));
  }

  function mapMcpRow(r, owner, redact = true) {
    return {
      id: r.id, owner: r.owner, name: r.name, url: r.url, transport: r.transport,
      description: r.description || '', enabled: !!r.enabled, shared: !!r.shared,
      headers: safeJson(r.headers_json, {}),
      hasAuthToken: !!r.auth_token,
      authToken: redact ? undefined : (r.auth_token || ''),
      toolAllow: safeJson(r.tool_allow_json, []),
      lastStatus: r.last_status || null,
      lastTools: safeJson(r.last_tools_json, []),
      lastCheckedAt: r.last_checked_at || null,
      createdAt: r.created_at, updatedAt: r.updated_at,
      canEdit: r.owner === owner
    };
  }

  function getMcpServer(owner, id, {redact = true} = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const r = d.prepare(`SELECT * FROM mcp_servers WHERE id = ? AND (owner = ? OR shared = 1)`).get(String(id), o);
    if (!r) return null;
    return mapMcpRow(r, o, redact);
  }

  function createMcpServer(owner, input = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const n = normalizeMcpServer(input);
    const id = uid('mcp');
    const ts = now();
    d.prepare(`INSERT INTO mcp_servers (id, owner, name, url, transport, description, enabled, shared, headers_json, auth_token, tool_allow_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, o, n.name, n.url, n.transport, n.description, n.enabled ? 1 : 0, n.scope === 'workspace' && input.shared === true ? 1 : 0,
        JSON.stringify(n.headers || {}), n.authToken || '', JSON.stringify(n.toolAllow || []), ts, ts);
    return getMcpServer(o, id);
  }

  function updateMcpServer(owner, id, patch = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const r = d.prepare(`SELECT * FROM mcp_servers WHERE id = ? AND owner = ?`).get(String(id), o);
    if (!r) throw bad('MCP server not found', 404);
    const merged = {
      name: patch.name ?? r.name,
      url: patch.url ?? r.url,
      transport: patch.transport ?? r.transport,
      description: patch.description ?? r.description,
      enabled: patch.enabled ?? !!r.enabled,
      shared: patch.shared ?? !!r.shared,
      headers: patch.headers ?? safeJson(r.headers_json, {}),
      authToken: patch.authToken !== undefined ? patch.authToken : (r.auth_token || ''),
      toolAllow: patch.toolAllow ?? safeJson(r.tool_allow_json, [])
    };
    const n = normalizeMcpServer(merged);
    // allow keeping existing token when empty string passed intentionally? only update when provided
    const tokenToStore = patch.authToken !== undefined ? String(patch.authToken || '').trim().slice(0, 4000) : (r.auth_token || '');
    const ts = now();
    d.prepare(`UPDATE mcp_servers SET name=?, url=?, transport=?, description=?, enabled=?, shared=?, headers_json=?, auth_token=?, tool_allow_json=?, updated_at=? WHERE id=? AND owner=?`)
      .run(n.name, n.url, n.transport, n.description, n.enabled ? 1 : 0, merged.shared ? 1 : 0, JSON.stringify(merged.headers || {}), tokenToStore, JSON.stringify(n.toolAllow || merged.toolAllow || []), ts, String(id), o);
    return getMcpServer(o, id);
  }

  function deleteMcpServer(owner, id) {
    const d = openDb();
    const o = safeOwner(owner);
    const r = d.prepare(`DELETE FROM mcp_servers WHERE id = ? AND owner = ?`).run(String(id), o);
    if (!r.changes) throw bad('MCP server not found', 404);
    return {deleted: true, id: String(id)};
  }

  function setMcpServerStatus(owner, id, {status, tools}) {
    const d = openDb();
    const o = safeOwner(owner);
    const ts = now();
    const r = d.prepare(`UPDATE mcp_servers SET last_status=?, last_tools_json=?, last_checked_at=?, updated_at=? WHERE id=? AND (owner=? OR shared=1)`)
      .run(String(status || '').slice(0, 500), JSON.stringify(Array.isArray(tools) ? tools.slice(0, 300) : []), ts, ts, String(id), o);
    if (!r.changes) throw bad('MCP server not found', 404);
    return getMcpServer(o, id);
  }

  function getEnabledMcpServers(owner) {
    const d = openDb();
    const o = safeOwner(owner);
    const rows = d.prepare(`SELECT * FROM mcp_servers WHERE (owner = ? OR shared = 1) AND enabled = 1 ORDER BY updated_at DESC`).all(o);
    return rows.map(r => mapMcpRow(r, o, false)); // internal use includes token
  }

  function getEnabledSkills(owner, ids = null) {
    const d = openDb();
    const o = safeOwner(owner);
    let rows = d.prepare(`SELECT * FROM skills WHERE (owner = ? OR shared = 1) AND enabled = 1 ORDER BY updated_at DESC`).all(o);
    if (Array.isArray(ids) && ids.length) {
      const wanted = new Set(ids.map(String));
      rows = rows.filter(r => wanted.has(r.id));
    }
    return rows.map(r => ({
      id: r.id, name: r.name, description: r.description, content: r.content,
      instructions: r.instructions || r.content, trigger: r.trigger_text || ''
    }));
  }

  function close() {
    if (db) { try { db.close(); } catch {} db = null; }
  }

  return {
    getSettings,
    saveSettings,
    listSkills,
    getSkill,
    createSkill,
    updateSkill,
    deleteSkill,
    listMcpServers,
    getMcpServer,
    createMcpServer,
    updateMcpServer,
    deleteMcpServer,
    setMcpServerStatus,
    getEnabledMcpServers,
    getEnabledSkills,
    close
  };
}
