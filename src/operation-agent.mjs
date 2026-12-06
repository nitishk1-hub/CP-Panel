import http from 'node:http';
import fs from 'node:fs/promises';
import {bad} from './management.mjs';

/**
 * Foundation for H1 boundary split.
 * Typed local RPC over Unix socket (or loopback) between web process and privileged op agent.
 * This module is intentionally not wired into server.mjs yet; it enables staged extraction.
 */

export function createOperationAgentServer({socketPath, handlers = {}, audit = async () => {}} = {}) {
  if (!socketPath) throw bad('operation agent socket path is required');
  const server = http.createServer(async (req, res) => {
    const send = (status, payload) => {
      const body = JSON.stringify(payload);
      res.writeHead(status, {'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body)});
      res.end(body);
    };
    try {
      if (req.method !== 'POST' || req.url !== '/rpc') return send(404, {error: 'not_found'});
      const chunks = [];
      for await (const c of req) { chunks.push(c); if (Buffer.concat(chunks).length > 1024 * 1024) throw bad('RPC payload too large', 413); }
      const msg = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const name = String(msg.name || '');
      const fn = handlers[name];
      if (typeof fn !== 'function') return send(404, {error: 'unknown_command', name});
      const actor = String(msg.actor || 'system');
      await audit('op_agent.rpc.' + name, {actor});
      const result = await fn(msg.payload || {}, {actor, requestId: msg.requestId || null});
      return send(200, {ok: true, result});
    } catch (e) {
      return send(e.status || 500, {ok: false, error: e.message || 'rpc_error'});
    }
  });

  return {
    async start() {
      await fs.rm(socketPath, {force: true});
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socketPath, resolve); });
      await fs.chmod(socketPath, 0o660).catch(() => {});
      return {socketPath};
    },
    async close() {
      await new Promise((resolve) => server.close(() => resolve()));
      await fs.rm(socketPath, {force: true}).catch(() => {});
    },
    server,
  };
}

export async function callOperationAgent({socketPath, name, payload = {}, actor = 'system', timeoutMs = 15000, requestId = null}) {
  if (!socketPath) throw bad('operation agent socket path is required');
  const body = JSON.stringify({name, payload, actor, requestId});
  return await new Promise((resolve, reject) => {
    const req = http.request({socketPath, path: '/rpc', method: 'POST', headers: {'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body)}}, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try {
          const data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          if (res.statusCode >= 400 || data.ok === false) return reject(bad(data.error || `RPC ${res.statusCode}`, res.statusCode || 500));
          resolve(data.result);
        } catch (e) { reject(e); }
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error('RPC timeout'), {status: 504})));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

export function createReadOnlyCommandRegistry({metrics, dockerSnapshot, grafanaStatus}) {
  const reg = {};
  if (typeof metrics === 'function') reg['metrics.read'] = async () => metrics();
  if (typeof dockerSnapshot === 'function') reg['docker.snapshot.read'] = async (p) => dockerSnapshot(p || {});
  if (typeof grafanaStatus === 'function') reg['grafana.status.read'] = async () => grafanaStatus();
  return reg;
}
