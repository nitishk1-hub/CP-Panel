import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {SSEClientTransport} from '@modelcontextprotocol/sdk/client/sse.js';
import {bad} from './management.mjs';

function sanitizeUrl(raw) {
  const u = new URL(String(raw || '').trim());
  if (!['http:', 'https:'].includes(u.protocol)) throw bad('MCP URL must use http or https');
  // block obvious local metadata targets? allow localhost/private because panel may connect to local MCPs intentionally.
  return u;
}

function buildHeaders(server) {
  const headers = {};
  const raw = server.headers && typeof server.headers === 'object' ? server.headers : {};
  for (const [k, v] of Object.entries(raw)) {
    if (!k) continue;
    headers[String(k)] = String(v);
  }
  const token = String(server.authToken || server.auth_token || '').trim();
  if (token && !headers.Authorization && !headers.authorization) {
    headers.Authorization = token.startsWith('Bearer ') ? token : `Bearer ${token}`;
  }
  return headers;
}

async function withClient(server, fn, {timeoutMs = 20000} = {}) {
  const url = sanitizeUrl(server.url);
  const headers = buildHeaders(server);
  const transportType = String(server.transport || 'http').toLowerCase();
  const transport = transportType === 'sse'
    ? new SSEClientTransport(url, {requestInit: {headers}})
    : new StreamableHTTPClientTransport(url, {requestInit: {headers}});
  const client = new Client({name: 'cp-panel-ai-workspace', version: '1.0.0'}, {capabilities: {}});
  const timer = setTimeout(() => { try { client.close(); } catch {} }, timeoutMs);
  try {
    await client.connect(transport);
    return await fn(client);
  } finally {
    clearTimeout(timer);
    try { await client.close(); } catch {}
  }
}

export async function testMcpServer(server) {
  return withClient(server, async (client) => {
    const tools = await client.listTools({});
    const items = Array.isArray(tools?.tools) ? tools.tools : [];
    return {
      ok: true,
      name: server.name,
      url: server.url,
      transport: server.transport || 'http',
      toolCount: items.length,
      tools: items.slice(0, 300).map(t => ({
        name: t.name,
        description: t.description || '',
        inputSchema: t.inputSchema || {type: 'object'}
      }))
    };
  }, {timeoutMs: 20000});
}

export async function callMcpTool(server, toolName, args = {}, {timeoutMs = 60000} = {}) {
  return withClient(server, async (client) => {
    const result = await client.callTool({name: String(toolName), arguments: (args && typeof args === 'object') ? args : {}});
    return result;
  }, {timeoutMs});
}

export function mcpToolName(server, tool) {
  const sid = String(server.id || server.name || 'mcp').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'mcp';
  const tn = String(tool.name || 'tool').replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 60);
  return `mcp__${sid}__${tn}`;
}
