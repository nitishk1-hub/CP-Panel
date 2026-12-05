import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {bad} from './management.mjs';

const execFileAsync = promisify(execFile);

const TEXT_EXTS = new Set([
  '.md', '.txt', '.rst', '.sh', '.bash', '.conf', '.cfg',
  '.json', '.yaml', '.yml', '.toml', '.py', '.go', '.rs', '.c', '.h', '.man'
]);
const SKIP_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'dist', 'build']);
const STOP_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'a', 'an', 'and', 'or', 'but',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as', 'into', 'about', 'like',
  'how', 'what', 'when', 'where', 'why', 'which', 'who', 'can', 'could', 'would', 'should',
  'do', 'does', 'did', 'have', 'has', 'had', 'make', 'use', 'using', 'used', 'give', 'show',
  'tell', 'me', 'my', 'your', 'i', 'you', 'we', 'it', 'this', 'that', 'these', 'those',
  'please', 'help', 'need', 'want', 'all', 'any', 'some', 'example', 'examples', 'command',
  'commands', 'check', 'checking', 'list', 'listing', 'find', 'finding', 'get', 'run', 'running',
  'open', 'close', 'ubuntu', 'linux', 'kali', 'tool', 'tools', 'server', 'system',
  'hi', 'hello', 'hey', 'yo', 'hola', 'thanks', 'thank', 'ok', 'okay', 'bye', 'goodbye',
  'good', 'morning', 'afternoon', 'evening', 'night', 'yes', 'no', 'sure', 'cool', 'nice', 'great'
]);

function deriveTitle(relPath, content) {
  const h1 = content.match(/^#\s+(.+)$/m)?.[1]?.trim();
  if (h1 && h1.length <= 120) return h1;
  const base = path.basename(relPath, path.extname(relPath));
  if (base.toLowerCase() === 'index' || base.toLowerCase() === 'readme') {
    const parent = path.basename(path.dirname(relPath));
    if (parent && parent !== '.') return parent;
  }
  return base;
}

function deriveCategory(relPath) {
  const first = relPath.split('/')[0] || 'custom';
  return first.toLowerCase();
}

function chunkText(text, title, chunkSize = 1350, overlap = 140) {
  const cleaned = String(text || '').replace(/\r\n/g, '\n').replace(/\0/g, '').trim();
  if (!cleaned) return [];
  if (cleaned.length <= chunkSize) return [cleaned];

  const chunks = [];
  const paragraphs = cleaned.split(/\n{2,}/);
  let buf = '';
  for (const para of paragraphs) {
    const p = para.trim();
    if (!p) continue;
    if (buf.length + p.length + 2 <= chunkSize) {
      buf = buf ? `${buf}\n\n${p}` : p;
    } else {
      if (buf) chunks.push(buf);
      if (p.length <= chunkSize) {
        buf = (buf.length > overlap ? buf.slice(-overlap).trim() + '\n' : '') + p;
      } else {
        // Hard-split oversized block
        for (let i = 0; i < p.length; i += chunkSize - overlap) {
          chunks.push(p.slice(i, i + chunkSize));
          if (chunks.length >= 24) break;
        }
        buf = '';
      }
    }
    if (chunks.length >= 24) break;
  }
  if (buf && chunks.length < 24) chunks.push(buf);
  return chunks.map((c, idx) => (idx === 0 || c.startsWith('#') ? c : `[${title}]\n${c}`));
}

const SYNONYMS = {
  cert: ['ssl','tls','certificate','letsencrypt','acme'],
  ssl: ['tls','cert','certificate'],
  tls: ['ssl','cert'],
  mfa: ['2fa','totp','authenticator'],
  '2fa': ['mfa','totp'],
  vpn: ['wireguard','wg'],
  wg: ['wireguard','vpn'],
  wireguard: ['wg','vpn'],
  container: ['docker'],
  containers: ['docker','container'],
  docker: ['container'],
  login: ['auth','signin','session'],
  auth: ['login','authentication','session'],
  firewall: ['ufw','iptables','nftables'],
  ufw: ['firewall'],
  backup: ['restore','snapshot'],
  restore: ['backup','rollback'],
  deploy: ['release','rollout'],
  log: ['logs','journal'],
  logs: ['log','journal'],
  k8s: ['kubernetes'],
  kubernetes: ['k8s'],
};

function expandTokens(tokens) {
  const out = [];
  const seen = new Set();
  const add = (t) => { const v=String(t||'').toLowerCase().trim(); if(!v||v.length>48||seen.has(v)) return; seen.add(v); out.push(v); };
  for (const t of tokens) {
    add(t);
    for (const part of t.split(/[-_:.]+/)) if (part && part !== t) add(part);
    const syns = SYNONYMS[t];
    if (syns) for (const s of syns.slice(0,2)) add(s);
  }
  return out.slice(0, 16);
}

function tokenizeQuery(rawQuery) {
  const raw = String(rawQuery || '').slice(0, 500);
  const matches = raw.match(/[a-zA-Z0-9][a-zA-Z0-9._/-]{0,40}|--?[a-zA-Z0-9][a-zA-Z0-9-]{0,24}/g) || [];
  const seen = new Set();
  const tokens = [];
  for (const m of matches) {
    const lower = m.toLowerCase();
    if (lower.length < 2 && !/^\d$/.test(lower)) continue;
    if (STOP_WORDS.has(lower)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    tokens.push(lower);
    if (tokens.length >= 12) break;
  }
  return tokens;
}

function toFtsExpr(tokens, joiner = 'OR') {
  return tokens
    .map(t => `"${t.replace(/"/g, '')}"`)
    .join(` ${joiner} `);
}

export function createKnowledgeBase({
  dataDir,
  knowledgeDir = '/mnt/Main1/AI-Knowledge',
  maxFileBytes = 2 * 1024 * 1024
} = {}) {
  const dbPath = path.join(dataDir, 'knowledge.db');
  let db = null;
  let syncing = false;
  let lastSync = null;

  function openDb() {
    if (db) return db;
    db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA temp_store = MEMORY;
      CREATE TABLE IF NOT EXISTS documents (
        path TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        mtime_ms INTEGER NOT NULL,
        size_bytes INTEGER NOT NULL,
        chunk_count INTEGER NOT NULL,
        indexed_at TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
        title,
        category,
        body,
        doc_path UNINDEXED,
        chunk_index UNINDEXED,
        tokenize="porter unicode61 tokenchars '-_./'"
      );
      CREATE TABLE IF NOT EXISTS chunk_embeddings (
        doc_path TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        dim INTEGER NOT NULL,
        vec BLOB NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (doc_path, chunk_index)
      );
      CREATE INDEX IF NOT EXISTS idx_chunk_embeddings_cat ON chunk_embeddings(category);
    `);
    return db;
  }

  let mgmtTokenCache = null;
  async function readMgmtToken() {
    if (mgmtTokenCache) return mgmtTokenCache;
    try {
      mgmtTokenCache = (await fs.readFile('/var/lib/cp-lgb/mgmt.token', 'utf8')).trim();
    } catch {
      mgmtTokenCache = '';
    }
    return mgmtTokenCache;
  }

  function normalizeVec(arr) {
    const out = new Float32Array(arr.length);
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = Number(arr[i]) || 0;
      out[i] = v;
      sum += v * v;
    }
    const norm = Math.sqrt(sum) || 1;
    for (let i = 0; i < out.length; i++) out[i] /= norm;
    return out;
  }

  function dotProduct(a, b) {
    const len = Math.min(a.length, b.length);
    let s = 0;
    for (let i = 0; i < len; i++) s += a[i] * b[i];
    return s;
  }

  async function embedTexts(inputs, {timeoutMs = 5000} = {}) {
    const tok = await readMgmtToken();
    if (!tok || !inputs.length) return null;
    try {
      const resp = await fetch('http://127.0.0.1:17400/v1/embeddings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CP-LGB-Mgmt-Token': tok
        },
        body: JSON.stringify({model: 'bge-small-en-v1.5', input: inputs}),
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!resp.ok) return null;
      const data = await resp.json();
      if (!Array.isArray(data?.data)) return null;
      return data.data
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
        .map(item => (Array.isArray(item.embedding) ? normalizeVec(item.embedding) : null));
    } catch {
      return null;
    }
  }

  let vecCache = null;
  let vecCacheCount = -1;
  function loadVectorCache(database) {
    const count = database.prepare('SELECT COUNT(*) AS c FROM chunk_embeddings').get().c;
    if (vecCache && vecCacheCount === count) return vecCache;
    if (count === 0) {
      vecCache = [];
      vecCacheCount = 0;
      return vecCache;
    }
    const rows = database.prepare('SELECT doc_path, chunk_index, category, title, dim, vec FROM chunk_embeddings').all();
    vecCache = rows.map(r => {
      const buf = Buffer.from(r.vec.buffer, r.vec.byteOffset, r.vec.byteLength);
      const arr = new Float32Array(r.dim);
      for (let i = 0; i < r.dim; i++) arr[i] = buf.readFloatLE(i * 4);
      return {doc_path: r.doc_path, chunk_index: r.chunk_index, category: r.category, title: r.title, vec: arr};
    });
    vecCacheCount = count;
    return vecCache;
  }

  let embeddingSyncing = false;
  async function syncEmbeddings({maxDocs = 1500, batchSize = 16} = {}) {
    if (embeddingSyncing) return {busy: true};
    embeddingSyncing = true;
    const t0 = Date.now();
    try {
      const database = openDb();
      // Prioritize high-value security/playbooks/system docs first, then tldr-linux chunk 0
      const pending = database.prepare(`
        SELECT c.doc_path, c.chunk_index, c.category, c.title, c.body
        FROM chunks_fts c
        LEFT JOIN chunk_embeddings e
          ON e.doc_path = c.doc_path AND e.chunk_index = c.chunk_index
        WHERE e.doc_path IS NULL AND c.chunk_index = 0
        ORDER BY CASE c.category
          WHEN 'custom' THEN 0
          WHEN 'kali-tools' THEN 1
          WHEN 'owasp' THEN 2
          WHEN 'ubuntu-system' THEN 3
          ELSE 4
        END, c.doc_path
        LIMIT ?
      `).all(maxDocs);

      if (!pending.length) {
        const total = database.prepare('SELECT COUNT(*) AS c FROM chunk_embeddings').get().c;
        return {embedded: 0, totalEmbeddings: total, elapsedMs: Date.now() - t0};
      }

      const upsert = database.prepare(`
        INSERT OR REPLACE INTO chunk_embeddings (doc_path, chunk_index, category, title, dim, vec, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      let embedded = 0;
      const nowIso = new Date().toISOString();
      for (let i = 0; i < pending.length; i += batchSize) {
        const batch = pending.slice(i, i + batchSize);
        const texts = batch.map(r => `${r.category} ${r.title}: ${String(r.body || '').slice(0, 600)}`);
        const vecs = await embedTexts(texts, {timeoutMs: 15000});
        if (!vecs) break;
        database.exec('BEGIN');
        try {
          for (let j = 0; j < batch.length; j++) {
            const v = vecs[j];
            if (!v || !v.length) continue;
            const buf = Buffer.allocUnsafe(v.length * 4);
            for (let k = 0; k < v.length; k++) buf.writeFloatLE(v[k], k * 4);
            upsert.run(batch[j].doc_path, batch[j].chunk_index, batch[j].category, batch[j].title, v.length, buf, nowIso);
            embedded++;
          }
          database.exec('COMMIT');
        } catch (err) {
          database.exec('ROLLBACK');
          throw err;
        }
      }
      vecCache = null;
      const total = database.prepare('SELECT COUNT(*) AS c FROM chunk_embeddings').get().c;
      return {embedded, totalEmbeddings: total, elapsedMs: Date.now() - t0};
    } finally {
      embeddingSyncing = false;
    }
  }

  async function extractFileText(fullPath, ext) {
    if (ext === '.pdf') {
      try {
        const {stdout} = await execFileAsync('pdftotext', ['-layout', fullPath, '-'], {
          maxBuffer: maxFileBytes * 2,
          timeout: 15000
        });
        return stdout.slice(0, maxFileBytes);
      } catch {
        return '';
      }
    }
    const stat = await fs.stat(fullPath);
    if (stat.size > maxFileBytes) {
      const fh = await fs.open(fullPath, 'r');
      try {
        const buf = Buffer.alloc(maxFileBytes);
        const {bytesRead} = await fh.read(buf, 0, maxFileBytes, 0);
        return buf.subarray(0, bytesRead).toString('utf8');
      } finally {
        await fh.close();
      }
    }
    return fs.readFile(fullPath, 'utf8');
  }

  async function walkFiles(rootReal) {
    const found = [];
    async function walk(dir) {
      let entries;
      try {
        entries = await fs.readdir(dir, {withFileTypes: true});
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.name.startsWith('.') && e.name !== '.well-known') continue;
        if (SKIP_DIRS.has(e.name)) continue;
        const full = path.join(dir, e.name);
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) {
          await walk(full);
        } else if (e.isFile()) {
          const ext = path.extname(e.name).toLowerCase();
          if (TEXT_EXTS.has(ext) || ext === '.pdf') {
            const st = await fs.stat(full).catch(() => null);
            if (st && st.size > 0 && st.size <= maxFileBytes * 4) {
              found.push({
                full,
                rel: path.relative(rootReal, full).replace(/\\/g, '/'),
                ext,
                mtimeMs: Math.trunc(st.mtimeMs),
                size: st.size
              });
            }
          }
        }
      }
    }
    await walk(rootReal);
    return found;
  }

  async function sync({force = false} = {}) {
    if (syncing) return {busy: true, ...(await status())};
    syncing = true;
    const startedAt = Date.now();
    try {
      await fs.mkdir(knowledgeDir, {recursive: true});
      const rootReal = await fs.realpath(knowledgeDir);
      const database = openDb();

      const files = await walkFiles(rootReal);
      const existingRows = database.prepare('SELECT path, mtime_ms, size_bytes FROM documents').all();
      const existing = new Map(existingRows.map(r => [r.path, r]));
      const seenPaths = new Set();

      const delDoc = database.prepare('DELETE FROM documents WHERE path = ?');
      const delChunks = database.prepare('DELETE FROM chunks_fts WHERE doc_path = ?');
      const upsertDoc = database.prepare(`
        INSERT OR REPLACE INTO documents (path, category, title, mtime_ms, size_bytes, chunk_count, indexed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      const insChunk = database.prepare(`
        INSERT INTO chunks_fts (title, category, body, doc_path, chunk_index)
        VALUES (?, ?, ?, ?, ?)
      `);

      let addedOrUpdated = 0;
      let skipped = 0;
      let removed = 0;
      const nowIso = new Date().toISOString();

      // Prepare parsed batches first (async I/O outside transaction)
      const toIndex = [];
      for (const f of files) {
        seenPaths.add(f.rel);
        const prev = existing.get(f.rel);
        if (!force && prev && prev.mtime_ms === f.mtimeMs && prev.size_bytes === f.size) {
          skipped++;
          continue;
        }
        const text = await extractFileText(f.full, f.ext);
        if (!text || !text.trim()) continue;
        const title = deriveTitle(f.rel, text);
        const category = deriveCategory(f.rel);
        const chunks = chunkText(text, title);
        if (chunks.length) {
          toIndex.push({rel: f.rel, category, title, mtimeMs: f.mtimeMs, size: f.size, chunks});
        }
      }

      const toDelete = [];
      for (const p of existing.keys()) {
        if (!seenPaths.has(p)) toDelete.push(p);
      }

      database.exec('BEGIN');
      try {
        for (const p of toDelete) {
          delChunks.run(p);
          delDoc.run(p);
          removed++;
        }
        for (const item of toIndex) {
          delChunks.run(item.rel);
          for (let i = 0; i < item.chunks.length; i++) {
            insChunk.run(item.title, item.category, item.chunks[i], item.rel, i);
          }
          upsertDoc.run(item.rel, item.category, item.title, item.mtimeMs, item.size, item.chunks.length, nowIso);
          addedOrUpdated++;
        }
        database.exec('COMMIT');
      } catch (err) {
        database.exec('ROLLBACK');
        throw err;
      }

      lastSync = {
        at: nowIso,
        durationMs: Date.now() - startedAt,
        addedOrUpdated,
        skipped,
        removed
      };
      return {...(await status()), syncResult: lastSync};
    } finally {
      syncing = false;
    }
  }

  function search(query, {limit = 4, category = '', maxChars = 2800} = {}) {
    const t0 = Date.now();
    const database = openDb();
    const lim = Math.max(1, Math.min(12, Number(limit) || 4));
    const maxLen = Math.max(400, Math.min(8000, Number(maxChars) || 2800));
    const tokens = tokenizeQuery(query);
    if (!tokens.length) {
      return {query: String(query || ''), elapsedMs: Date.now() - t0, hits: [], context: ''};
    }

    const runMatch = (expr, take) => {
      try {
        if (category) {
          return database.prepare(`
            SELECT title, category, body, doc_path, chunk_index,
                   bm25(chunks_fts, 12.0, 2.0, 1.0) AS rank
            FROM chunks_fts
            WHERE chunks_fts MATCH ? AND category = ?
            ORDER BY rank
            LIMIT ?
          `).all(expr, category.toLowerCase(), take);
        }
        return database.prepare(`
          SELECT title, category, body, doc_path, chunk_index,
                 bm25(chunks_fts, 12.0, 2.0, 1.0) AS rank
          FROM chunks_fts
          WHERE chunks_fts MATCH ?
          ORDER BY rank
          LIMIT ?
        `).all(expr, take);
      } catch {
        return [];
      }
    };

    // Prefer exact command/title match first, then AND match, then OR fallback
    let rows = [];
    const seen = new Set();
    const addRows = list => {
      for (const r of list) {
        const key = `${r.doc_path}#${r.chunk_index}`;
        if (!seen.has(key)) {
          seen.add(key);
          rows.push(r);
        }
      }
    };

    // 0. For multi-token workflow queries, prioritize curated custom playbooks that match >=2 tokens
    if (tokens.length >= 2 && (!category || category.toLowerCase() === 'custom')) {
      try {
        const customCandidates = database.prepare(`
          SELECT title, category, body, doc_path, chunk_index,
                 bm25(chunks_fts, 12.0, 2.0, 1.0) AS rank
          FROM chunks_fts
          WHERE chunks_fts MATCH ? AND category = 'custom'
          ORDER BY rank
          LIMIT 6
        `).all(toFtsExpr(tokens.slice(0, 8), 'OR'));
        const scored = customCandidates
          .map(r => {
            const hay = `${r.title} ${r.body}`.toLowerCase();
            const hitsCount = tokens.filter(t => t.length >= 2 && hay.includes(t)).length;
            return {r, hitsCount};
          })
          .filter(x => x.hitsCount >= 2)
          .sort((a, b) => b.hitsCount - a.hitsCount || a.r.rank - b.r.rank);
        addRows(scored.slice(0, Math.min(2, lim)).map(x => x.r));
      } catch {}
    }

    // 1. Exact tool/command title match across ALL tokens (catches short tools like ss, ip, df, du, wg, ufw, nmap, ffuf)
    const perToolLimit = tokens.length >= 2 ? 1 : 2;
    const exactTitleStmt = category
      ? database.prepare(`
          SELECT title, category, body, doc_path, chunk_index, -100.0 AS rank
          FROM chunks_fts
          WHERE category = ? AND chunk_index = 0
            AND (lower(title) = ? OR lower(title) = 'ubuntu man page: ' || ?)
          LIMIT ?
        `)
      : database.prepare(`
          SELECT title, category, body, doc_path, chunk_index, -100.0 AS rank
          FROM chunks_fts
          WHERE chunk_index = 0
            AND (lower(title) = ? OR lower(title) = 'ubuntu man page: ' || ?)
          LIMIT ?
        `);
    for (const tok of tokens) {
      if (tok.length >= 2 && !tok.startsWith('-')) {
        try {
          const exact = category ? exactTitleStmt.all(category.toLowerCase(), tok, tok, perToolLimit) : exactTitleStmt.all(tok, tok, perToolLimit);
          addRows(exact);
        } catch {}
      }
    }
    // 2. FTS title match across tokens
    if (rows.length < lim) {
      for (const tok of tokens) {
        if (tok.length >= 2 && !tok.startsWith('-')) {
          addRows(runMatch(`title : "${tok.replace(/"/g, '')}"`, 2));
          if (rows.length >= lim) break;
        }
      }
    }
    // 3. Strict AND across top tokens
    if (tokens.length > 1 && rows.length < lim) {
      addRows(runMatch(toFtsExpr(tokens.slice(0, 5), 'AND'), lim));
    }
    // 4. Broad OR fallback across all tokens
    if (rows.length < lim) {
      addRows(runMatch(toFtsExpr(tokens, 'OR'), lim * 2));
    }

    rows = rows.slice(0, lim);

    let context = '';
    const hits = [];
    for (const r of rows) {
      const header = `### [${r.category}] ${r.title} (${r.doc_path})`;
      const remaining = maxLen - context.length - header.length - 6;
      if (remaining < 120) break;
      const snippet = r.body.length > remaining ? r.body.slice(0, remaining) + '…' : r.body;
      context += (context ? '\n\n' : '') + `${header}\n${snippet}`;
      hits.push({
        title: r.title,
        category: r.category,
        path: r.doc_path,
        chunk: r.chunk_index,
        score: Number((-r.rank).toFixed(3)),
        snippet
      });
    }

    return {
      query: String(query || ''),
      tokens,
      elapsedMs: Date.now() - t0,
      hits,
      context
    };
  }

  function lexicalOverlapScore(queryText, hitText) {
    const q = new Set(tokenizeQuery(queryText).filter(t=>t.length>=2));
    if (!q.size) return 0;
    const hay = String(hitText||'').toLowerCase();
    let n=0; for (const t of q) if (hay.includes(t)) n++;
    return n / q.size;
  }

  async function searchHybrid(query, {limit = 4, category = '', maxChars = 2800} = {}) {
    const t0 = Date.now();
    const baseTokens = tokenizeQuery(query);
    const expanded = expandTokens(baseTokens);
    const expandedQuery = expanded.length > baseTokens.length ? expanded.join(' ') : String(query || '');
    const bm25 = search(expandedQuery, {limit: Math.max(limit, 6), category, maxChars});
    const database = openDb();
    const cached = loadVectorCache(database);
    if (!cached.length) {
      // Lightweight lexical rerank when no embeddings are available.
      const reranked = [...bm25.hits].map((h,i)=>({ ...h, _rr: (1/(10+i)) + (0.35*lexicalOverlapScore(query, `${h.title} ${h.snippet||''}`)) }))
        .sort((a,b)=>b._rr-a._rr).slice(0, Math.max(1, Math.min(12, Number(limit)||4)))
        .map(({_rr,...h})=>({ ...h, score: Number(_rr.toFixed(4)), matchType: h.matchType || 'bm25+lexical' }));
      return {...bm25, hits: reranked, hybrid: false, reranked: true};
    }

    const qVecs = await embedTexts([String(query || '').slice(0, 600)], {timeoutMs: 2000});
    const qVec = qVecs?.[0];
    if (!qVec) return {...bm25, hybrid: false};

    const lim = Math.max(1, Math.min(12, Number(limit) || 4));
    const maxLen = Math.max(400, Math.min(8000, Number(maxChars) || 2800));
    const catLower = String(category || '').toLowerCase();

    // Score semantic top-K via cosine similarity
    const semTop = [];
    for (const item of cached) {
      if (catLower && item.category !== catLower) continue;
      const sim = dotProduct(qVec, item.vec);
      if (sim < 0.42) continue;
      if (semTop.length < 8) {
        semTop.push({...item, sim});
        semTop.sort((a, b) => b.sim - a.sim);
      } else if (sim > semTop[semTop.length - 1].sim) {
        semTop[semTop.length - 1] = {...item, sim};
        semTop.sort((a, b) => b.sim - a.sim);
      }
    }
    if (!semTop.length) return {...bm25, hybrid: false};

    // Reciprocal Rank Fusion (BM25 + Semantic), keeping exact top BM25 custom/tool matches strong
    const fused = new Map();
    bm25.hits.forEach((h, idx) => {
      const key = `${h.path}#${h.chunk}`;
      const boost = h.category === 'custom' && idx === 0 ? 0.08 : 0;
      fused.set(key, {
        doc_path: h.path,
        chunk_index: h.chunk,
        category: h.category,
        title: h.title,
        score: (1 / (20 + idx)) + boost,
        source: 'bm25'
      });
    });
    semTop.forEach((s, idx) => {
      const key = `${s.doc_path}#${s.chunk_index}`;
      const prev = fused.get(key);
      const semWeight = (1 / (22 + idx)) + (s.sim > 0.65 ? 0.025 : 0);
      if (prev) {
        prev.score += semWeight;
        prev.source = 'hybrid';
      } else {
        fused.set(key, {
          doc_path: s.doc_path,
          chunk_index: s.chunk_index,
          category: s.category,
          title: s.title,
          score: semWeight,
          source: 'semantic'
        });
      }
    });

    // Rerank fused candidates by lexical overlap with the query (cheap, local, no model).
    const getBody = database.prepare('SELECT body FROM chunks_fts WHERE doc_path = ? AND chunk_index = ? LIMIT 1');
    const ranked = [...fused.values()].map(r => {
      const row = getBody.get(r.doc_path, r.chunk_index);
      const body = row?.body || '';
      const overlap = lexicalOverlapScore(query, `${r.title} ${body.slice(0, 500)}`);
      const rerank = (r.score * 0.75) + (overlap * 0.35);
      return {...r, body, rerank, overlap};
    }).sort((a, b) => b.rerank - a.rerank).slice(0, lim);

    let context = '';
    const hits = [];
    for (const r of ranked) {
      if (!r.body) continue;
      const header = `### [${r.category}] ${r.title} (${r.doc_path})`;
      const remaining = maxLen - context.length - header.length - 6;
      if (remaining < 120) break;
      const snippet = r.body.length > remaining ? r.body.slice(0, remaining) + '…' : r.body;
      context += (context ? '\n\n' : '') + `${header}\n${snippet}`;
      hits.push({
        title: r.title,
        category: r.category,
        path: r.doc_path,
        chunk: r.chunk_index,
        score: Number(r.rerank.toFixed(4)),
        matchType: r.source === 'bm25' ? 'bm25+lexical' : (r.source === 'hybrid' ? 'hybrid+lexical' : r.source),
        snippet
      });
    }

    return {
      query: String(query || ''),
      tokens: bm25.tokens,
      expandedTokens: expandTokens(tokenizeQuery(query)),
      elapsedMs: Date.now() - t0,
      hybrid: true,
      hits,
      context
    };
  }

  async function addDocument({title, content, filename, category = 'custom'} = {}) {
    const cleanCat = String(category || 'custom').toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'custom';
    const rawName = String(filename || title || 'note').trim();
    const safeBase = rawName.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || ('doc-' + crypto.randomBytes(3).toString('hex'));
    const finalName = path.extname(safeBase) ? safeBase : `${safeBase}.md`;
    const ext = path.extname(finalName).toLowerCase();
    if (!TEXT_EXTS.has(ext)) {
      throw bad('Unsupported file extension. Use .md, .txt, .sh, .conf, .json, .yaml, etc.');
    }
    const bodyText = String(content || '').trim();
    if (!bodyText) throw bad('Document content cannot be empty');
    if (Buffer.byteLength(bodyText, 'utf8') > maxFileBytes) throw bad('Document exceeds 2 MiB size limit');

    const destDir = path.join(knowledgeDir, cleanCat);
    await fs.mkdir(destDir, {recursive: true});
    const destPath = path.join(destDir, finalName);
    const wrapped = (title && ext === '.md' && !bodyText.startsWith('#'))
      ? `# ${String(title).trim()}\n\n${bodyText}\n`
      : bodyText + '\n';
    await fs.writeFile(destPath, wrapped, 'utf8');
    const st = await sync();
    return {
      savedPath: destPath,
      relativePath: `${cleanCat}/${finalName}`,
      status: st
    };
  }

  async function status() {
    const database = openDb();
    const totalDocs = database.prepare('SELECT COUNT(*) AS c FROM documents').get().c;
    const totalChunks = database.prepare('SELECT COUNT(*) AS c FROM chunks_fts').get().c;
    const byCategory = database.prepare(`
      SELECT category, COUNT(*) AS documents, SUM(chunk_count) AS chunks
      FROM documents
      GROUP BY category
      ORDER BY documents DESC
    `).all();
    const recent = database.prepare(`
      SELECT path, category, title, chunk_count, indexed_at
      FROM documents
      ORDER BY indexed_at DESC
      LIMIT 12
    `).all();
    const totalEmbeddings = database.prepare('SELECT COUNT(*) AS c FROM chunk_embeddings').get().c;
    const dbStat = await fs.stat(dbPath).catch(() => null);
    return {
      knowledgeDir,
      dbPath,
      dbSizeBytes: dbStat?.size || 0,
      syncing,
      embeddingSyncing,
      lastSync,
      totalDocuments: totalDocs,
      totalChunks,
      totalEmbeddings,
      categories: byCategory,
      recentDocuments: recent
    };
  }

  function close() {
    try { db?.close(); } catch {}
    db = null;
  }

  return {
    sync,
    syncEmbeddings,
    search,
    searchHybrid,
    addDocument,
    status,
    close
  };
}
