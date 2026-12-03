import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
}

export function createAiChatStore({dataDir}) {
  const dbPath = path.join(dataDir, 'ai-chat.db');
  let db = null;

  function openDb() {
    if (db) return db;
    fs.mkdirSync(dataDir, {recursive: true, mode: 0o700});
    db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        title TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT 'cp-lgb-coder',
        revision INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_threads_owner_updated ON threads(owner, updated_at DESC);
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        meta_json TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY(thread_id) REFERENCES threads(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_messages_thread_seq ON messages(thread_id, seq ASC);
    `);
    try { db.exec(`ALTER TABLE threads ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;`); } catch {}
    return db;
  }

  function safeOwner(owner) {
    const o = String(owner || '').trim();
    if (!o) throw new Error('Authenticated user required');
    return o;
  }

  function listThreads(owner, query = '', {limit = 100, offset = 0} = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const q = String(query || '').trim().toLowerCase();
    const lim = Math.min(200, Math.max(1, Number(limit) || 100));
    const off = Math.max(0, Number(offset) || 0);
    const rows = q
      ? d.prepare(`
          SELECT t.id, t.title, t.model, t.revision, t.created_at AS createdAt, t.updated_at AS updatedAt,
                 (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS messageCount
          FROM threads t
          WHERE t.owner = ? AND lower(t.title) LIKE ?
          ORDER BY t.updated_at DESC
          LIMIT ? OFFSET ?
        `).all(o, `%${q}%`, lim, off)
      : d.prepare(`
          SELECT t.id, t.title, t.model, t.revision, t.created_at AS createdAt, t.updated_at AS updatedAt,
                 (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS messageCount
          FROM threads t
          WHERE t.owner = ?
          ORDER BY t.updated_at DESC
          LIMIT ? OFFSET ?
        `).all(o, lim, off);
    return rows;
  }

  function getThread(owner, id) {
    const d = openDb();
    const o = safeOwner(owner);
    const t = d.prepare(`
      SELECT id, title, model, revision, created_at AS createdAt, updated_at AS updatedAt
      FROM threads WHERE id = ? AND owner = ?
    `).get(String(id || ''), o);
    if (!t) return null;
    const msgs = d.prepare(`
      SELECT id, seq, role, content, meta_json, created_at AS createdAt
      FROM messages WHERE thread_id = ? ORDER BY seq ASC
    `).all(t.id).map(m => {
      let meta = {};
      if (m.meta_json) {
        try { meta = JSON.parse(m.meta_json); } catch {}
      }
      return {
        id: m.id,
        role: m.role,
        content: m.content,
        createdAt: m.createdAt,
        ...meta
      };
    });
    return {...t, messages: msgs};
  }

  function createThread(owner, {id = '', title = 'New conversation', model = 'cp-lgb-coder'} = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const now = Date.now();
    const tid = id && /^[A-Za-z0-9_-]{4,64}$/.test(id) ? id : uid('t');
    const cleanTitle = String(title || 'New conversation').trim().slice(0, 120) || 'New conversation';
    const cleanModel = String(model || 'cp-lgb-coder').trim().slice(0, 64) || 'cp-lgb-coder';
    d.prepare(`
      INSERT INTO threads (id, owner, title, model, revision, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(tid, o, cleanTitle, cleanModel, now, now);
    return {id: tid, title: cleanTitle, model: cleanModel, revision: 1, createdAt: now, updatedAt: now, messages: []};
  }

  function updateThread(owner, id, {title, model} = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const existing = d.prepare(`SELECT id, title, model, revision FROM threads WHERE id = ? AND owner = ?`).get(String(id || ''), o);
    if (!existing) return null;
    const nextTitle = title !== undefined ? (String(title).trim().slice(0, 120) || existing.title) : existing.title;
    const nextModel = model !== undefined ? (String(model).trim().slice(0, 64) || existing.model) : existing.model;
    const now = Date.now();
    d.prepare(`UPDATE threads SET title = ?, model = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND owner = ?`)
      .run(nextTitle, nextModel, now, existing.id, o);
    return getThread(o, existing.id);
  }

  function saveThreadMessages(owner, id, {title, model, messages = [], expectedRevision = null} = {}) {
    const d = openDb();
    const o = safeOwner(owner);
    const now = Date.now();
    const cleanTitle = String(title || 'New conversation').trim().slice(0, 120) || 'New conversation';
    const cleanModel = String(model || 'cp-lgb-coder').trim().slice(0, 64) || 'cp-lgb-coder';
    const tid = id && /^[A-Za-z0-9_-]{4,64}$/.test(id) ? id : uid('t');
    const existing = d.prepare(`SELECT id, owner, revision FROM threads WHERE id = ?`).get(tid);
    if (existing && existing.owner !== o) throw new Error('Thread belongs to another user');
    if (existing && expectedRevision !== null && expectedRevision !== undefined && Number(expectedRevision) !== existing.revision) {
      const err = new Error(`Thread was modified in another tab or session (expected revision ${expectedRevision}, current ${existing.revision})`);
      err.status = 409;
      err.code = 'THREAD_REVISION_CONFLICT';
      err.currentRevision = existing.revision;
      throw err;
    }

    d.exec('BEGIN');
    try {
      if (!existing) {
        d.prepare(`
          INSERT INTO threads (id, owner, title, model, revision, created_at, updated_at)
          VALUES (?, ?, ?, ?, 1, ?, ?)
        `).run(tid, o, cleanTitle, cleanModel, now, now);
      } else {
        d.prepare(`UPDATE threads SET title = ?, model = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND owner = ?`)
          .run(cleanTitle, cleanModel, now, tid, o);
      }
      d.prepare(`DELETE FROM messages WHERE thread_id = ?`).run(tid);
      const ins = d.prepare(`
        INSERT INTO messages (id, thread_id, seq, role, content, meta_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      const list = Array.isArray(messages) ? messages.slice(-200) : [];
      list.forEach((m, seq) => {
        if (!m || !['user', 'assistant'].includes(m.role)) return;
        const meta = {};
        for (const k of ['model', 'backend', 'ragSources', 'toolMeta', 'agentSteps', 'stopped', 'elapsedMs', 'tps', 'error', 'attachments', 'usedTelemetry']) {
          if (m[k] !== undefined) meta[k] = m[k];
        }
        ins.run(
          m.id && /^[A-Za-z0-9_-]{4,64}$/.test(String(m.id)) ? String(m.id) : uid('m'),
          tid,
          seq,
          m.role,
          String(m.content || ''),
          Object.keys(meta).length ? JSON.stringify(meta) : null,
          Number(m.createdAt) || now
        );
      });
      d.exec('COMMIT');
    } catch (err) {
      d.exec('ROLLBACK');
      throw err;
    }
    return getThread(o, tid);
  }

  function deleteThread(owner, id) {
    const d = openDb();
    const o = safeOwner(owner);
    const r = d.prepare(`DELETE FROM threads WHERE id = ? AND owner = ?`).run(String(id || ''), o);
    return {deleted: r.changes > 0};
  }

  function importThreads(owner, threads = []) {
    const o = safeOwner(owner);
    if (!Array.isArray(threads)) return {imported: 0};
    let imported = 0;
    for (const t of threads.slice(0, 60)) {
      if (!t || !Array.isArray(t.messages) || !t.messages.length) continue;
      const existing = t.id ? getThread(o, t.id) : null;
      if (existing) continue;
      saveThreadMessages(o, t.id || '', {
        title: t.title || 'Imported conversation',
        model: t.model || 'cp-lgb-coder',
        messages: t.messages
      });
      imported++;
    }
    return {imported};
  }

  function close() {
    if (db) {
      try { db.close(); } catch {}
      db = null;
    }
  }

  return {
    listThreads,
    getThread,
    createThread,
    updateThread,
    saveThreadMessages,
    deleteThread,
    importThreads,
    close
  };
}
