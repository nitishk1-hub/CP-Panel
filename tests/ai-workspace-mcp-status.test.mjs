import test from 'node:test';
import assert from 'node:assert/strict';
import {handleAiWorkspaceRoutes} from '../src/routes/ai-workspace-routes.mjs';

function harness(servers) {
  const calls = [];
  const statusUpdates = [];
  const aiWorkspace = {
    getEnabledMcpServers: () => servers,
    setMcpServerStatus: (owner, id, patch) => statusUpdates.push({owner, id, ...patch})
  };
  const send = (code, data) => { calls.push({code, data}); };
  const url = new URL('http://localhost/api/ai-engine/workspace/mcp/status');
  return {
    calls,
    statusUpdates,
    run: () => handleAiWorkspaceRoutes({
      req: {method: 'GET'},
      res: {},
      url,
      user: {username: 'admin', role: 'admin'},
      admin: true,
      body: async () => ({}),
      send,
      audit: async () => {},
      aiWorkspace
    })
  };
}

test('mcp/status reports unreachable servers as failed without throwing', async () => {
  const h = harness([{id: 'mcp_x', name: 'Down MCP', url: 'http://127.0.0.1:1/mcp', transport: 'http'}]);
  const handled = await h.run();
  assert.equal(handled, true);
  assert.equal(h.calls[0].code, 200);
  const s = h.calls[0].data.servers[0];
  assert.equal(s.ok, false);
  assert.equal(s.toolCount, 0);
  assert.ok(s.error);
  assert.ok(h.statusUpdates[0].status.startsWith('error:'));
});

test('mcp/status with no enabled servers returns an empty list', async () => {
  const h = harness([]);
  const handled = await h.run();
  assert.equal(handled, true);
  assert.equal(h.calls[0].code, 200);
  assert.deepEqual(h.calls[0].data.servers, []);
  assert.ok(Number.isFinite(h.calls[0].data.checkedAt));
});
