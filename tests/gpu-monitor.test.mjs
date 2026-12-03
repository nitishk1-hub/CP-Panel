import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  parseNvidiaCsv,
  parseNvidiaProcessesCsv,
  parseRocmJson,
  parseLspciGpus,
  thermalStateFor,
  summarizeGpus,
  createGpuMonitor
} from '../src/gpu-monitor.mjs';
import {formatPrometheusMetrics} from '../src/grafana.mjs';
import {createBridge} from '../src/mcp-tools.mjs';

test('parseNvidiaCsv handles modern GPUs and legacy GPUs with [N/A] sensors accurately', () => {
  const csv = [
    '0, NVIDIA GeForce GT 740, GPU-1111, 00000000:07:00.0, 470.256.02, [N/A], [N/A], 519, 4035, 3516, 72, 68, [N/A], [N/A], [N/A], [N/A], P0',
    '1, NVIDIA RTX 4090, GPU-2222, 00000000:08:00.0, 550.90.07, 84, 62, 12288, 24576, 12288, 85, 75, 312.5, 450.0, 2520, 10501, P2'
  ].join('\n');

  const gpus = parseNvidiaCsv(csv);
  assert.equal(gpus.length, 2);

  assert.equal(gpus[0].name, 'NVIDIA GeForce GT 740');
  assert.equal(gpus[0].pciBusId, '0000:07:00.0');
  assert.equal(gpus[0].utilizationPercent, null);
  assert.equal(gpus[0].memoryUsedMiB, 519);
  assert.equal(gpus[0].memoryTotalMiB, 4035);
  assert.equal(gpus[0].memoryPercent, 12.9);
  assert.equal(gpus[0].temperatureC, 72);
  assert.equal(gpus[0].thermalState, 'warm');
  assert.equal(gpus[0].fanSpeedPercent, 68);
  assert.equal(gpus[0].powerDrawW, null);
  assert.equal(gpus[0].pstate, 'P0');

  assert.equal(gpus[1].name, 'NVIDIA RTX 4090');
  assert.equal(gpus[1].utilizationPercent, 84);
  assert.equal(gpus[1].memoryPercent, 50);
  assert.equal(gpus[1].temperatureC, 85);
  assert.equal(gpus[1].thermalState, 'hot');
  assert.equal(gpus[1].powerDrawW, 312.5);
  assert.equal(gpus[1].powerLimitW, 450);
  assert.equal(gpus[1].clockGraphicsMHz, 2520);

  const summary = summarizeGpus(gpus);
  assert.equal(summary.maxTemperatureC, 85);
  assert.equal(summary.thermalState, 'hot');
  assert.equal(summary.avgUtilizationPercent, 84);
  assert.equal(summary.totalPowerDrawW, 312.5);
  assert.equal(thermalStateFor(62), 'normal');
  assert.equal(thermalStateFor(null), 'unknown');
});

test('parseNvidiaProcessesCsv skips [N/A] entries and parses valid GPU processes', () => {
  const out = '[N/A], [N/A], [N/A], [N/A]\nGPU-2222, 4321, /usr/bin/python3, 4096';
  const procs = parseNvidiaProcessesCsv(out);
  assert.equal(procs.length, 1);
  assert.deepEqual(procs[0], {gpuUuid: 'GPU-2222', pid: 4321, name: '/usr/bin/python3', memoryMiB: 4096});
});

test('parseRocmJson and parseLspciGpus parse AMD and PCI fallback hardware', () => {
  const rocm = JSON.stringify({
    card0: {
      'Card series': 'AMD Radeon RX 7900 XTX',
      'PCI Bus': '0000:03:00.0',
      'Temperature (Sensor edge) (C)': '58.0',
      'GPU use (%)': '41',
      'VRAM Total Memory (B)': String(24576 * 1024 * 1024),
      'VRAM Total Used Memory (B)': String(6144 * 1024 * 1024),
      'Fan speed (%)': '38',
      'Average Graphics Package Power (W)': '182.4'
    }
  });
  const amd = parseRocmJson(rocm);
  assert.equal(amd.length, 1);
  assert.equal(amd[0].vendor, 'AMD');
  assert.equal(amd[0].temperatureC, 58);
  assert.equal(amd[0].thermalState, 'normal');
  assert.equal(amd[0].utilizationPercent, 41);
  assert.equal(amd[0].memoryUsedMiB, 6144);
  assert.equal(amd[0].memoryTotalMiB, 24576);
  assert.equal(amd[0].memoryPercent, 25);
  assert.equal(amd[0].powerDrawW, 182.4);

  const lspciOut = '0000:07:00.0 "VGA compatible controller" "NVIDIA Corporation" "GK107 [GeForce GT 740]" -ra1\n0000:00:02.0 "Display controller" "Intel Corporation" "UHD Graphics 770"';
  const pci = parseLspciGpus(lspciOut);
  assert.equal(pci.length, 2);
  assert.equal(pci[0].pciBusId, '0000:07:00.0');
  assert.equal(pci[0].name, 'NVIDIA GeForce GT 740');
  assert.equal(pci[1].vendor, 'Intel');
});

test('createGpuMonitor reads Linux DRM/hwmon sensors and deduplicates PCI devices', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gpu-drm-test-'));
  try {
    const devDir = path.join(dir, 'card1', 'device');
    const hmDir = path.join(devDir, 'hwmon', 'hwmon3');
    await fs.mkdir(hmDir, {recursive: true});
    await fs.writeFile(path.join(devDir, 'vendor'), '0x1002\n');
    await fs.writeFile(path.join(devDir, 'uevent'), 'DRIVER=amdgpu\nPCI_SLOT_NAME=0000:03:00.0\n');
    await fs.writeFile(path.join(devDir, 'gpu_busy_percent'), '33\n');
    await fs.writeFile(path.join(devDir, 'mem_info_vram_used'), String(2048 * 1024 * 1024));
    await fs.writeFile(path.join(devDir, 'mem_info_vram_total'), String(8192 * 1024 * 1024));
    await fs.writeFile(path.join(hmDir, 'temp1_input'), '64500\n');
    await fs.writeFile(path.join(hmDir, 'power1_average'), '95200000\n');
    await fs.writeFile(path.join(hmDir, 'pwm1'), '128\n');
    await fs.writeFile(path.join(hmDir, 'pwm1_max'), '255\n');

    const monitor = createGpuMonitor({
      drmRoot: dir,
      execute: async file => {
        if (file === 'lspci') return '0000:03:00.0 "VGA compatible controller" "Advanced Micro Devices, Inc. [AMD/ATI]" "Navi 31 [Radeon RX 7900]"';
        throw new Error('not installed');
      }
    });

    const snap = await monitor.collect();
    assert.equal(snap.available, true);
    assert.equal(snap.detected, true);
    assert.equal(snap.count, 1);
    assert.equal(snap.gpus[0].vendor, 'AMD');
    assert.equal(snap.gpus[0].name, 'AMD Radeon RX 7900');
    assert.equal(snap.gpus[0].source, 'linux-drm');
    assert.equal(snap.gpus[0].temperatureC, 64.5);
    assert.equal(snap.gpus[0].utilizationPercent, 33);
    assert.equal(snap.gpus[0].memoryPercent, 25);
    assert.equal(snap.gpus[0].powerDrawW, 95.2);
    assert.equal(snap.gpus[0].fanSpeedPercent, 50);
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('formatPrometheusMetrics exports GPU gauges and MCP panel_telemetry exposes GPU target', async () => {
  const gpuSnapshot = {
    available: true,
    detected: true,
    count: 1,
    summary: {maxTemperatureC: 71, avgUtilizationPercent: 45, totalMemoryUsedMiB: 1024, totalMemoryTotalMiB: 4096, memoryPercent: 25, totalPowerDrawW: 65, thermalState: 'warm'},
    gpus: [{
      index: 0,
      vendor: 'NVIDIA',
      name: 'NVIDIA GeForce GT 740',
      driverVersion: '470.256.02',
      temperatureC: 71,
      utilizationPercent: 45,
      memoryUsedMiB: 1024,
      memoryTotalMiB: 4096,
      memoryPercent: 25,
      fanSpeedPercent: 64,
      powerDrawW: 65,
      pstate: 'P0'
    }]
  };

  const prom = formatPrometheusMetrics({
    metrics: {cpu: 12, cores: 8, memory: {total: 1000, used: 400, available: 600}, disk: {total: 1000, used: 200, available: 800}, network: {receiveRate: 10, sendRate: 20}, uptime: 3600, gpus: gpuSnapshot},
    docker: {containers: []},
    health: {ok: true}
  });
  assert(prom.includes('cyberpross_gpu_count 1'));
  assert(prom.includes('cyberpross_gpu_temperature_celsius{gpu="0",name="NVIDIA GeForce GT 740",vendor="NVIDIA"} 71.0'));
  assert(prom.includes('cyberpross_gpu_memory_percent{gpu="0",name="NVIDIA GeForce GT 740",vendor="NVIDIA"} 25.0'));
  assert(prom.includes('cyberpross_gpu_fan_speed_percent{gpu="0",name="NVIDIA GeForce GT 740",vendor="NVIDIA"} 64.0'));

  const seenUrls = [];
  const bridge = createBridge({
    origin: 'http://127.0.0.1:8787',
    token: 'test-token',
    request: async url => {
      seenUrls.push(new URL(url).pathname);
      if (new URL(url).pathname === '/api/gpus') return {ok: true, status: 200, text: async () => JSON.stringify(gpuSnapshot)};
      if (new URL(url).pathname === '/api/metrics') return {ok: true, status: 200, text: async () => JSON.stringify({cpu: 12, cores: 8, memory: {used: 1024**3, total: 8*1024**3}, disk: {available: 20*1024**3}, uptime: 3600, gpus: gpuSnapshot})};
      return {ok: true, status: 200, text: async () => JSON.stringify({available: true, containers: []})};
    }
  });

  const gpuRes = await bridge({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'panel_telemetry', arguments: {target: 'gpus'}}});
  assert.deepEqual(seenUrls, ['/api/gpus']);
  assert.equal(JSON.parse(gpuRes.result.content[0].text).count, 1);

  const compactRes = await bridge({jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name: 'panel_telemetry', arguments: {}}});
  const compactData = JSON.parse(compactRes.result.content[0].text);
  assert.equal(compactData.metrics.gpus.maxTempC, 71);
  assert.equal(compactData.metrics.gpus.devices[0].name, 'NVIDIA GeForce GT 740');
});
