import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createCapacityForecast} from '../src/capacity-forecast.mjs';

const GB = 1024 ** 3;

test('insufficient history reports not-ok with a required count', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cap-empty-')); t.after(() => fs.rm(dir, {recursive: true, force: true}));
  const cap = createCapacityForecast({dataDir: dir});
  const result = await cap.forecast();
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'insufficient history');
});

test('stable usage forecasts no horizon and reports stable-or-shrinking', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cap-stable-')); t.after(() => fs.rm(dir, {recursive: true, force: true}));
  let t0 = 1_700_000_000_000;
  const clock = () => t0;
  const cap = createCapacityForecast({dataDir: dir, clock, minIntervalMs: 0, sample: () => ({total: 100 * GB, used: 20 * GB})});
  for (let i = 0; i < 10; i++) {
    await cap.observe();
    t0 += 3600_000;
  }
  // All samples identical → zero slope. Seed via writeSamples by observing with varying times.
  const result = await cap.forecast();
  assert.equal(result.ok, true);
  assert.equal(result.trend, 'stable-or-shrinking');
  assert.equal(result.daysToFull, null);
});

test('growing usage extrapolates days-until-full and days-until-90%', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cap-grow-')); t.after(() => fs.rm(dir, {recursive: true, force: true}));
  let t0 = 1_700_000_000_000;
  const clock = () => t0;
  const total = 100 * GB;
  let used = 20 * GB;
  const cap = createCapacityForecast({dataDir: dir, clock, minIntervalMs: 0, sample: () => ({total, used})});
  // 1 GB per hour growth
  for (let i = 0; i < 12; i++) {
    await cap.observe();
    t0 += 3600_000;
    used += 1 * GB;
  }
  const result = await cap.forecast();
  assert.equal(result.ok, true);
  assert.equal(result.trend, 'growing');
  assert.ok(result.daysToFull > 0 && result.daysToFull < 100, 'daysToFull should be a plausible positive number, got ' + result.daysToFull);
  assert.ok(result.daysTo90 < result.daysToFull, '90% threshold arrives before 100%');
  assert.ok(Math.abs(result.growthPerDay - 24 * GB) / (24 * GB) < 0.05, 'growth rate ~24GB/day, got ' + result.growthPerDay);
});

test('sample throttling records at most one point per interval', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cap-throttle-')); t.after(() => fs.rm(dir, {recursive: true, force: true}));
  let t0 = 1_700_000_000_000;
  const clock = () => t0;
  const cap = createCapacityForecast({dataDir: dir, clock, minIntervalMs: 3600_000, sample: () => ({total: 10 * GB, used: 1 * GB})});
  const first = await cap.observe();
  assert.equal(first.recorded, true);
  const second = await cap.observe();
  assert.equal(second.recorded, false);
  t0 += 3600_001;
  const third = await cap.observe();
  assert.equal(third.recorded, true);
  const samples = await cap.readSamples();
  assert.equal(samples.length, 2);
});

test('history is bounded to the retention window', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cap-bounds-')); t.after(() => fs.rm(dir, {recursive: true, force: true}));
  let t0 = 1_700_000_000_000;
  const clock = () => t0;
  const cap = createCapacityForecast({dataDir: dir, clock, minIntervalMs: 0, windowMs: 10 * 3600_000, maxPoints: 5, sample: () => ({total: 10 * GB, used: 1 * GB})});
  for (let i = 0; i < 20; i++) { await cap.observe(); t0 += 3600_000; }
  const samples = await cap.readSamples();
  assert.ok(samples.length <= 5, 'bounded by maxPoints');
  assert.ok(samples.every(s => t0 - s.at <= 10 * 3600_000 + 3600_000), 'bounded by windowMs');
});
