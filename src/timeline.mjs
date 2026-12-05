import fs from 'node:fs/promises';
import path from 'node:path';

export function createTimeline({auditStore, jobs, dataDir}) {
  async function readAudit(limit = 60) {
    try {
      const rows = await auditStore.tail(limit);
      return rows.map(r => ({
        kind: 'audit',
        time: r.time,
        title: r.action || 'audit event',
        detail: [r.actor, r.target, r.outcome].filter(Boolean).join(' · '),
        tone: r.outcome === '403' || r.outcome === '500' || r.outcome === 'rollback-failed' ? 'red' : 'neutral',
        ref: r.requestId || null,
      }));
    } catch { return []; }
  }

  function readJobs(limit = 40) {
    try {
      const list = jobs.list?.().jobs || [];
      return list.slice(0, limit).map(j => ({
        kind: 'job',
        time: j.finishedAt || j.startedAt || j.createdAt,
        title: j.title || 'Task',
        detail: [j.state, j.action].filter(Boolean).join(' · '),
        tone: j.state === 'failed' ? 'red' : j.state === 'succeeded' ? 'green' : j.state === 'running' ? 'blue' : 'amber',
        ref: j.id,
      }));
    } catch { return []; }
  }

  async function readTransactions(limit = 20) {
    try {
      const dir = path.join(dataDir, 'transactions');
      const names = (await fs.readdir(dir)).filter(n => n.endsWith('.json')).slice(-limit);
      const out = [];
      for (const n of names) {
        try {
          const t = JSON.parse(await fs.readFile(path.join(dir, n), 'utf8'));
          out.push({ kind: 'transaction', time: t.finishedAt || t.startedAt || t.time, title: `Transaction: ${t.kind || t.operation || 'operation'}`, detail: [t.target, t.state || t.status].filter(Boolean).join(' · '), tone: (t.state||'').includes('fail') ? 'red' : 'neutral', ref: t.id || n.replace(/\.json$/,'') });
        } catch {}
      }
      return out;
    } catch { return []; }
  }

  return {
    async list({limit = 80} = {}) {
      const lim = Math.max(1, Math.min(200, Number(limit) || 80));
      const [audit, tx] = await Promise.all([readAudit(lim), readTransactions(30)]);
      const items = [...audit, ...readJobs(lim), ...tx]
        .filter(i => i.time)
        .sort((a, b) => String(b.time).localeCompare(String(a.time)))
        .slice(0, lim);
      return {items, generatedAt: new Date().toISOString()};
    }
  };
}
