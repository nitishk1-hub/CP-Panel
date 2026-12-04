import fs from 'node:fs/promises';
import path from 'node:path';
// Predictive capacity: records periodic disk-usage samples and extrapolates the
// growth trend into a "days until full" forecast. Self-contained state file,
// bounded retention, least-squares slope over the usable window.
export function createCapacityForecast({dataDir, sample = null, clock = () => Date.now(), minIntervalMs = 30 * 60 * 1000, maxPoints = 672, windowMs = 7 * 24 * 3600 * 1000} = {}) {
  const file = path.join(dataDir, 'capacity-history.json');
  let busy = false;
  async function readSamples() {
    try {
      const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!Array.isArray(parsed?.samples)) return [];
      return parsed.samples.filter(s => s && Number.isFinite(s.at) && Number.isFinite(s.used) && Number.isFinite(s.total));
    } catch { return []; }
  }
  async function writeSamples(samples) {
    const tmp = file + '.' + Math.random().toString(36).slice(2);
    await fs.writeFile(tmp, JSON.stringify({schema: 1, samples}) + '\n', {mode: 0o600, flag: 'wx'});
    await fs.rename(tmp, file);
  }
  // Record one sample if enough time has passed since the previous one.
  async function observe() {
    if (busy) return {recorded: false};
    busy = true;
    try {
      const snap = typeof sample === 'function' ? await sample() : null;
      const total = Number(snap?.total), used = Number(snap?.used);
      if (!Number.isFinite(total) || !Number.isFinite(used) || total <= 0) return {recorded: false};
      const now = clock();
      const samples = await readSamples();
      const last = samples.at(-1);
      if (last && now - last.at < minIntervalMs) return {recorded: false, nextInMs: minIntervalMs - (now - last.at)};
      samples.push({at: now, used, total});
      while (samples.length > maxPoints || (samples.length && now - samples[0].at > windowMs)) samples.shift();
      await writeSamples(samples);
      return {recorded: true, samples: samples.length};
    } finally { busy = false; }
  }
  // Least-squares slope over the recent window → days until the filesystem is
  // full / 90% full. Returns null forecasts when there is no meaningful growth.
  async function forecast() {
    const all = await readSamples();
    const now = clock();
    const recent = all.filter(s => now - s.at <= windowMs);
    if (recent.length < 8) return {ok: false, reason: 'insufficient history', samples: recent.length, required: 8, horizonDays: null};
    const last = recent.at(-1);
    const t0 = recent[0].at;
    const n = recent.length;
    const meanT = recent.reduce((a, s) => a + (s.at - t0), 0) / n;
    const meanU = recent.reduce((a, s) => a + s.used, 0) / n;
    let cov = 0, varT = 0;
    for (const s of recent) { cov += ((s.at - t0) - meanT) * (s.used - meanU); varT += ((s.at - t0) - meanT) ** 2; }
    if (varT <= 0) return {ok: false, reason: 'degenerate window', samples: n, horizonDays: null};
    const slopePerMs = cov / varT; // bytes of disk used per millisecond
    const growthPerDay = slopePerMs * 86400000;
    const total = last.total, used = last.used;
    const available = Math.max(0, total - used);
    const percentUsed = used / total * 100;
    if (slopePerMs <= 0) return {ok: true, trend: 'stable-or-shrinking', growthPerDay, percentUsed, samples: n, daysToFull: null, daysTo90: null, total, used, available};
    const msToFull = available / slopePerMs;
    const msTo90 = Math.max(0, total * 0.9 - used) / slopePerMs;
    return {
      ok: true,
      trend: 'growing',
      growthPerDay,
      percentUsed,
      samples: n,
      total, used, available,
      daysToFull: Number.isFinite(msToFull) ? msToFull / 86400000 : null,
      daysTo90: Number.isFinite(msTo90) ? msTo90 / 86400000 : null
    };
  }
  return {observe, forecast, readSamples};
}
