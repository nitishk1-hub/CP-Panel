import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createUptimeMonitor, runProbe} from '../src/uptime-monitor.mjs';

test('Uptime Monitor creates monitors, probes live HTTP endpoint, records sparkline, and alerts on down/recovery', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-uptime-test-'));
  let healthy = true;
  const server = http.createServer((req, res) => {
    res.writeHead(healthy ? 200 : 503, {'Content-Type': 'text/plain'});
    res.end(healthy ? 'ok' : 'down');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  const alerts = [];
  const mon = createUptimeMonitor({
    dataDir: dir,
    notifications: {
      async dispatchAlert(a) { alerts.push(a); }
    }
  });

  try {
    const created = await mon.create({
      name: 'Local Test API',
      kind: 'http',
      target: `http://127.0.0.1:${port}/health`,
      intervalSec: 30,
      expectedStatus: 200
    });
    assert.equal(created.lastStatus, 'up');
    assert.equal(created.uptime24h, 100);
    assert.equal(created.sparkline.length, 1);

    // Flip endpoint down -> alert dispatched
    healthy = false;
    const downRes = await mon.probeOne(created.id);
    assert.equal(downRes.monitor.lastStatus, 'down');
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].title, /Endpoint Down/);

    // Flip back up -> recovery alert dispatched
    healthy = true;
    const upRes = await mon.probeOne(created.id);
    assert.equal(upRes.monitor.lastStatus, 'up');
    assert.equal(alerts.length, 2);
    assert.match(alerts[1].title, /Endpoint Recovered/);

    const hist = await mon.history(created.id, 10);
    assert.equal(hist.length, 3);

    // TCP probe sanity
    const tcp = await runProbe({kind: 'tcp', target: `127.0.0.1:${port}`, timeoutMs: 2000});
    assert.equal(tcp.ok, true);

    await mon.remove(created.id);
  } finally {
    mon.stop();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(dir, {recursive: true, force: true});
  }
});
