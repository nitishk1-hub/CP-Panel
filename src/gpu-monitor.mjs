import fs from 'node:fs/promises';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {run} from './management.mjs';

const VENDOR_NAMES = Object.freeze({
  '0x10de': 'NVIDIA',
  '0x1002': 'AMD',
  '0x8086': 'Intel',
  '0x15ad': 'VMware',
  '0x1af4': 'VirtIO',
  '0x1234': 'QEMU'
});

const NVIDIA_QUERY_FIELDS = [
  'index',
  'name',
  'uuid',
  'pci.bus_id',
  'driver_version',
  'utilization.gpu',
  'utilization.memory',
  'memory.used',
  'memory.total',
  'memory.free',
  'temperature.gpu',
  'fan.speed',
  'power.draw',
  'power.limit',
  'clocks.current.graphics',
  'clocks.current.memory',
  'pstate'
];

export function parseNullableNumber(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw || /^\[?\s*(?:n\/a|not supported|unknown|none)\s*\]?$/i.test(raw)) return null;
  const cleaned = raw.replace(/\s*(?:%|°?c|w|mhz|mib|mb|gib|gb)\s*$/i, '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function normalizePciBusId(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return null;
  const m = raw.match(/(?:([0-9a-f]{4,8}):)?([0-9a-f]{2}):([0-9a-f]{2})\.([0-9a-f])/);
  if (!m) return raw;
  const domain = (m[1] || '0000').slice(-4).padStart(4, '0');
  return `${domain}:${m[2]}:${m[3]}.${m[4]}`;
}

export function thermalStateFor(temperatureC) {
  if (temperatureC === null || temperatureC === undefined || !Number.isFinite(temperatureC)) return 'unknown';
  if (temperatureC >= 83) return 'hot';
  if (temperatureC >= 70) return 'warm';
  return 'normal';
}

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function cleanString(value) {
  const raw = String(value ?? '').trim();
  if (!raw || /^\[?\s*(?:n\/a|not supported|unknown|none)\s*\]?$/i.test(raw)) return null;
  return raw;
}

export function parseNvidiaCsv(text) {
  if (!text || typeof text !== 'string') return [];
  const gpus = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cols = splitCsvLine(trimmed);
    if (cols.length < 11) continue;
    const index = parseNullableNumber(cols[0]) ?? gpus.length;
    const name = cleanString(cols[1]) || `NVIDIA GPU ${index}`;
    const uuid = cleanString(cols[2]);
    const pciBusId = normalizePciBusId(cols[3]);
    const driverVersion = cleanString(cols[4]);
    const utilizationPercent = parseNullableNumber(cols[5]);
    const memoryUtilizationPercent = parseNullableNumber(cols[6]);
    const memoryUsedMiB = parseNullableNumber(cols[7]);
    const memoryTotalMiB = parseNullableNumber(cols[8]);
    const memoryFreeMiB = parseNullableNumber(cols[9]) ?? (memoryTotalMiB !== null && memoryUsedMiB !== null ? Math.max(0, memoryTotalMiB - memoryUsedMiB) : null);
    const temperatureC = parseNullableNumber(cols[10]);
    const fanSpeedPercent = parseNullableNumber(cols[11]);
    const powerDrawW = parseNullableNumber(cols[12]);
    const powerLimitW = parseNullableNumber(cols[13]);
    const clockGraphicsMHz = parseNullableNumber(cols[14]);
    const clockMemoryMHz = parseNullableNumber(cols[15]);
    const pstate = cleanString(cols[16]);
    const memoryPercent = memoryTotalMiB && memoryTotalMiB > 0 && memoryUsedMiB !== null
      ? Number(Math.min(100, Math.max(0, (memoryUsedMiB / memoryTotalMiB) * 100)).toFixed(1))
      : null;
    gpus.push({
      id: `nvidia-${index}`,
      index,
      vendor: 'NVIDIA',
      name,
      uuid,
      pciBusId,
      driverVersion,
      source: 'nvidia-smi',
      utilizationPercent,
      memoryUtilizationPercent,
      memoryUsedMiB,
      memoryTotalMiB,
      memoryFreeMiB,
      memoryPercent,
      temperatureC,
      thermalState: thermalStateFor(temperatureC),
      fanSpeedPercent,
      powerDrawW,
      powerLimitW,
      clockGraphicsMHz,
      clockMemoryMHz,
      pstate,
      processes: []
    });
  }
  return gpus;
}

export function parseNvidiaProcessesCsv(text) {
  if (!text || typeof text !== 'string') return [];
  const procs = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cols = splitCsvLine(trimmed);
    if (cols.length < 4) continue;
    const gpuUuid = cleanString(cols[0]);
    const pid = parseNullableNumber(cols[1]);
    const name = cleanString(cols[2]);
    const memoryMiB = parseNullableNumber(cols[3]);
    if (pid === null || !name) continue;
    procs.push({gpuUuid, pid, name, memoryMiB});
  }
  return procs;
}

export function parseRocmJson(text) {
  if (!text || typeof text !== 'string') return [];
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const gpus = [];
  for (const [key, entry] of Object.entries(parsed)) {
    if (!entry || typeof entry !== 'object' || !/^card\d+$/i.test(key)) continue;
    const idxMatch = key.match(/\d+/);
    const index = idxMatch ? Number(idxMatch[0]) : gpus.length;
    const findKey = pattern => {
      const k = Object.keys(entry).find(name => pattern.test(name));
      return k ? entry[k] : null;
    };
    const name = cleanString(findKey(/card series|card model|product name|marketing name/i)) || `AMD GPU ${index}`;
    const pciBusId = normalizePciBusId(findKey(/pci bus/i));
    const temperatureC = parseNullableNumber(
      findKey(/temperature.*edge|temperature.*junction|temperature.*sensor/i) ?? findKey(/temp/i)
    );
    const utilizationPercent = parseNullableNumber(findKey(/gpu use/i));
    const vramUsedBytes = parseNullableNumber(findKey(/vram total used memory/i));
    const vramTotalBytes = parseNullableNumber(findKey(/vram total memory/i));
    const memoryUsedMiB = vramUsedBytes !== null ? Math.round(vramUsedBytes / (1024 * 1024)) : null;
    const memoryTotalMiB = vramTotalBytes !== null ? Math.round(vramTotalBytes / (1024 * 1024)) : null;
    const memoryFreeMiB = memoryTotalMiB !== null && memoryUsedMiB !== null ? Math.max(0, memoryTotalMiB - memoryUsedMiB) : null;
    const memoryPercent = memoryTotalMiB && memoryTotalMiB > 0 && memoryUsedMiB !== null
      ? Number(Math.min(100, Math.max(0, (memoryUsedMiB / memoryTotalMiB) * 100)).toFixed(1))
      : parseNullableNumber(findKey(/gpu memory use/i));
    const fanSpeedPercent = parseNullableNumber(findKey(/fan speed \(%\)/i));
    const powerDrawW = parseNullableNumber(findKey(/average graphics package power|current socket graphics package power|power/i));
    const driverVersion = cleanString(findKey(/driver version/i));
    gpus.push({
      id: `amd-${index}`,
      index,
      vendor: 'AMD',
      name,
      uuid: cleanString(findKey(/unique id/i)),
      pciBusId,
      driverVersion,
      source: 'rocm-smi',
      utilizationPercent,
      memoryUtilizationPercent: null,
      memoryUsedMiB,
      memoryTotalMiB,
      memoryFreeMiB,
      memoryPercent,
      temperatureC,
      thermalState: thermalStateFor(temperatureC),
      fanSpeedPercent,
      powerDrawW,
      powerLimitW: null,
      clockGraphicsMHz: null,
      clockMemoryMHz: null,
      pstate: null,
      processes: []
    });
  }
  return gpus;
}

export function parseLspciGpus(text) {
  if (!text || typeof text !== 'string') return [];
  const devices = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // lspci -Dmm format: 0000:07:00.0 "VGA compatible controller" "NVIDIA Corporation" "GK107 [GeForce GT 740]" -ra1 ...
    const mm = trimmed.match(/^([0-9a-fA-F:.]+)\s+"([^"]+)"\s+"([^"]+)"\s+"([^"]+)"/);
    if (mm) {
      const cls = mm[2];
      if (!/vga|3d|display/i.test(cls)) continue;
      const pciBusId = normalizePciBusId(mm[1]);
      const vendorRaw = mm[3];
      const modelRaw = mm[4];
      const vendor = /\bnvidia\b/i.test(vendorRaw) ? 'NVIDIA'
        : /\b(?:amd|ati)\b|advanced micro/i.test(vendorRaw) ? 'AMD'
        : /\bintel\b/i.test(vendorRaw) ? 'Intel'
        : vendorRaw;
      const bracketName = modelRaw.match(/\[([^\]]+)\]/)?.[1];
      const name = bracketName ? `${vendor} ${bracketName}` : `${vendor} ${modelRaw}`;
      devices.push({pciBusId, vendor, name, deviceClass: cls});
      continue;
    }
    // Plain lspci fallback: 07:00.0 VGA compatible controller: NVIDIA Corporation GK107 [GeForce GT 740] (rev a1)
    const plain = trimmed.match(/^([0-9a-fA-F:.]+)\s+([^:]+):\s+(.+)$/);
    if (plain && /vga|3d|display/i.test(plain[2])) {
      const pciBusId = normalizePciBusId(plain[1]);
      const desc = plain[3].replace(/\s*\(rev [^)]+\)\s*$/i, '').trim();
      const vendor = /\bnvidia\b/i.test(desc) ? 'NVIDIA' : /\b(?:amd|ati)\b|advanced micro/i.test(desc) ? 'AMD' : /\bintel\b/i.test(desc) ? 'Intel' : 'GPU';
      devices.push({pciBusId, vendor, name: desc, deviceClass: plain[2].trim()});
    }
  }
  return devices;
}

export function summarizeGpus(gpus = []) {
  const list = Array.isArray(gpus) ? gpus : [];
  const temps = list.map(g => g.temperatureC).filter(v => v !== null && v !== undefined && Number.isFinite(v));
  const utils = list.map(g => g.utilizationPercent).filter(v => v !== null && v !== undefined && Number.isFinite(v));
  const powers = list.map(g => g.powerDrawW).filter(v => v !== null && v !== undefined && Number.isFinite(v));
  const memUsed = list.map(g => g.memoryUsedMiB).filter(v => v !== null && v !== undefined && Number.isFinite(v));
  const memTotal = list.map(g => g.memoryTotalMiB).filter(v => v !== null && v !== undefined && Number.isFinite(v));
  const maxTemperatureC = temps.length ? Math.max(...temps) : null;
  const avgUtilizationPercent = utils.length ? Number((utils.reduce((a, b) => a + b, 0) / utils.length).toFixed(1)) : null;
  const totalMemoryUsedMiB = memUsed.length ? Math.round(memUsed.reduce((a, b) => a + b, 0)) : null;
  const totalMemoryTotalMiB = memTotal.length ? Math.round(memTotal.reduce((a, b) => a + b, 0)) : null;
  const memoryPercent = totalMemoryTotalMiB && totalMemoryTotalMiB > 0 && totalMemoryUsedMiB !== null
    ? Number(Math.min(100, Math.max(0, (totalMemoryUsedMiB / totalMemoryTotalMiB) * 100)).toFixed(1))
    : null;
  const totalPowerDrawW = powers.length ? Number(powers.reduce((a, b) => a + b, 0).toFixed(1)) : null;
  return {
    maxTemperatureC,
    avgUtilizationPercent,
    totalMemoryUsedMiB,
    totalMemoryTotalMiB,
    memoryPercent,
    totalPowerDrawW,
    thermalState: thermalStateFor(maxTemperatureC)
  };
}

export function createGpuMonitor({
  execute = run,
  readFile = fs.readFile,
  readdir = fs.readdir,
  drmRoot = '/sys/class/drm',
  now = () => performance.now(),
  cacheTtlMs = 1500
} = {}) {
  let cache = null;
  let cacheStamp = 0;
  let inflight = null;
  let pciCache = null;
  let pciStamp = 0;

  async function readTextSafe(filePath) {
    try {
      return (await readFile(filePath, 'utf8')).trim();
    } catch {
      return null;
    }
  }

  async function readPciGpus() {
    if (pciCache && now() - pciStamp < 60000) return pciCache;
    try {
      const out = await execute('lspci', ['-Dmm'], {timeout: 4000});
      pciCache = parseLspciGpus(out);
      pciStamp = now();
      return pciCache;
    } catch {
      return pciCache || [];
    }
  }

  async function collectNvidia() {
    try {
      const out = await execute('nvidia-smi', [
        `--query-gpu=${NVIDIA_QUERY_FIELDS.join(',')}`,
        '--format=csv,noheader,nounits'
      ], {timeout: 4000});
      const gpus = parseNvidiaCsv(out);
      if (!gpus.length) return [];
      try {
        const procOut = await execute('nvidia-smi', [
          '--query-compute-apps=gpu_uuid,pid,process_name,used_memory',
          '--format=csv,noheader,nounits'
        ], {timeout: 3000});
        const procs = parseNvidiaProcessesCsv(procOut);
        for (const proc of procs) {
          const target = gpus.find(g => g.uuid && proc.gpuUuid && g.uuid === proc.gpuUuid) || (gpus.length === 1 ? gpus[0] : null);
          if (target) target.processes.push({pid: proc.pid, name: proc.name, memoryMiB: proc.memoryMiB});
        }
      } catch {
        // Compute process querying is unsupported on some consumer/legacy GPUs.
      }
      return gpus;
    } catch {
      return [];
    }
  }

  async function collectRocm() {
    try {
      const out = await execute('rocm-smi', [
        '--showproductname',
        '--showtemp',
        '--showuse',
        '--showmeminfo', 'vram',
        '--showpower',
        '--showfan',
        '--showbus',
        '--json'
      ], {timeout: 4000});
      return parseRocmJson(out);
    } catch {
      return [];
    }
  }

  async function collectDrmSysfs(knownBusIds, pciDevices) {
    let entries;
    try {
      entries = await readdir(drmRoot);
    } catch {
      return [];
    }
    const cards = entries.filter(e => /^card\d+$/.test(e)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
    const found = [];
    for (const card of cards) {
      const devDir = path.join(drmRoot, card, 'device');
      const vendorHex = (await readTextSafe(path.join(devDir, 'vendor')))?.toLowerCase();
      if (!vendorHex || !/^0x[0-9a-f]+$/.test(vendorHex)) continue;
      const uevent = await readTextSafe(path.join(devDir, 'uevent')) || '';
      const pciBusId = normalizePciBusId(uevent.match(/^PCI_SLOT_NAME=(.+)$/m)?.[1]);
      if (pciBusId && knownBusIds.has(pciBusId)) continue;
      const driver = uevent.match(/^DRIVER=(.+)$/m)?.[1]?.trim() || null;
      const pciMatch = pciBusId ? pciDevices.find(p => p.pciBusId === pciBusId) : null;
      const vendor = VENDOR_NAMES[vendorHex] || pciMatch?.vendor || 'GPU';
      const index = Number(card.slice(4));
      const utilizationPercent = parseNullableNumber(await readTextSafe(path.join(devDir, 'gpu_busy_percent')));
      const vramUsedBytes = parseNullableNumber(await readTextSafe(path.join(devDir, 'mem_info_vram_used')));
      const vramTotalBytes = parseNullableNumber(await readTextSafe(path.join(devDir, 'mem_info_vram_total')));
      const memoryUsedMiB = vramUsedBytes !== null ? Math.round(vramUsedBytes / (1024 * 1024)) : null;
      const memoryTotalMiB = vramTotalBytes !== null ? Math.round(vramTotalBytes / (1024 * 1024)) : null;
      const memoryFreeMiB = memoryTotalMiB !== null && memoryUsedMiB !== null ? Math.max(0, memoryTotalMiB - memoryUsedMiB) : null;
      const memoryPercent = memoryTotalMiB && memoryTotalMiB > 0 && memoryUsedMiB !== null
        ? Number(Math.min(100, Math.max(0, (memoryUsedMiB / memoryTotalMiB) * 100)).toFixed(1))
        : null;

      let temperatureC = null;
      let powerDrawW = null;
      let powerLimitW = null;
      let fanSpeedPercent = null;
      const hwmonRoot = path.join(devDir, 'hwmon');
      let hwmons = [];
      try {
        hwmons = (await readdir(hwmonRoot)).filter(h => /^hwmon\d+$/.test(h));
      } catch {}
      for (const hm of hwmons) {
        const hmDir = path.join(hwmonRoot, hm);
        if (temperatureC === null) {
          const tempMilli = parseNullableNumber(await readTextSafe(path.join(hmDir, 'temp1_input')));
          if (tempMilli !== null) temperatureC = Number((tempMilli / 1000).toFixed(1));
        }
        if (powerDrawW === null) {
          const powerMicro = parseNullableNumber(
            (await readTextSafe(path.join(hmDir, 'power1_average'))) ??
            (await readTextSafe(path.join(hmDir, 'power1_input')))
          );
          if (powerMicro !== null) powerDrawW = Number((powerMicro / 1e6).toFixed(1));
        }
        if (powerLimitW === null) {
          const capMicro = parseNullableNumber(await readTextSafe(path.join(hmDir, 'power1_cap')));
          if (capMicro !== null) powerLimitW = Number((capMicro / 1e6).toFixed(1));
        }
        if (fanSpeedPercent === null) {
          const pwm = parseNullableNumber(await readTextSafe(path.join(hmDir, 'pwm1')));
          const pwmMax = parseNullableNumber(await readTextSafe(path.join(hmDir, 'pwm1_max'))) ?? 255;
          if (pwm !== null && pwmMax > 0) fanSpeedPercent = Math.round(Math.min(100, Math.max(0, (pwm / pwmMax) * 100)));
        }
      }

      if (pciBusId) knownBusIds.add(pciBusId);
      found.push({
        id: `drm-${card}`,
        index,
        vendor,
        name: pciMatch?.name || `${vendor} Graphics (${card})`,
        uuid: null,
        pciBusId,
        driverVersion: driver,
        source: 'linux-drm',
        utilizationPercent,
        memoryUtilizationPercent: null,
        memoryUsedMiB,
        memoryTotalMiB,
        memoryFreeMiB,
        memoryPercent,
        temperatureC,
        thermalState: thermalStateFor(temperatureC),
        fanSpeedPercent,
        powerDrawW,
        powerLimitW,
        clockGraphicsMHz: null,
        clockMemoryMHz: null,
        pstate: null,
        processes: []
      });
    }
    return found;
  }

  async function collect() {
    if (inflight) return inflight;
    if (cache && now() - cacheStamp < cacheTtlMs) return cache;
    inflight = (async () => {
      const [nvidiaGpus, rocmGpus, pciDevices] = await Promise.all([
        collectNvidia(),
        collectRocm(),
        readPciGpus()
      ]);

      const gpus = [];
      const knownBusIds = new Set();

      for (const g of nvidiaGpus) {
        if (g.pciBusId) knownBusIds.add(g.pciBusId);
        gpus.push(g);
      }
      for (const g of rocmGpus) {
        if (g.pciBusId && knownBusIds.has(g.pciBusId)) continue;
        if (g.pciBusId) knownBusIds.add(g.pciBusId);
        gpus.push(g);
      }

      const drmGpus = await collectDrmSysfs(knownBusIds, pciDevices);
      gpus.push(...drmGpus);

      // Include any PCI GPUs whose vendor driver/sysfs didn't expose sensors yet
      for (const pci of pciDevices) {
        if (pci.pciBusId && knownBusIds.has(pci.pciBusId)) continue;
        if (pci.pciBusId) knownBusIds.add(pci.pciBusId);
        gpus.push({
          id: `pci-${gpus.length}`,
          index: gpus.length,
          vendor: pci.vendor,
          name: pci.name,
          uuid: null,
          pciBusId: pci.pciBusId,
          driverVersion: null,
          source: 'lspci',
          utilizationPercent: null,
          memoryUtilizationPercent: null,
          memoryUsedMiB: null,
          memoryTotalMiB: null,
          memoryFreeMiB: null,
          memoryPercent: null,
          temperatureC: null,
          thermalState: 'unknown',
          fanSpeedPercent: null,
          powerDrawW: null,
          powerLimitW: null,
          clockGraphicsMHz: null,
          clockMemoryMHz: null,
          pstate: null,
          processes: []
        });
      }

      gpus.forEach((g, i) => {
        g.index = i;
      });

      const summary = summarizeGpus(gpus);
      const hasTelemetry = gpus.some(g =>
        g.temperatureC !== null ||
        g.utilizationPercent !== null ||
        g.memoryTotalMiB !== null ||
        g.fanSpeedPercent !== null ||
        g.powerDrawW !== null
      );

      cache = {
        available: hasTelemetry,
        detected: gpus.length > 0,
        count: gpus.length,
        collectedAt: new Date().toISOString(),
        summary,
        gpus,
        note: gpus.length === 0
          ? 'No discrete or integrated GPU detected on this host.'
          : !hasTelemetry
            ? 'GPU hardware detected via PCI, but thermal/resource telemetry drivers (nvidia-smi / rocm-smi / hwmon) are not exposing metrics.'
            : null
      };
      cacheStamp = now();
      return cache;
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  return {collect};
}
