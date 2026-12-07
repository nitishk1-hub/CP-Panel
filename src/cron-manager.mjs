import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {bad} from './management.mjs';

const exec = promisify(execFile);

const FIELD_LIMITS = [
  [0, 59], // minute
  [0, 23], // hour
  [1, 31], // day of month
  [1, 12], // month
  [0, 7]   // day of week (0 or 7 = Sunday)
];

export function validateCronSchedule(schedule) {
  if (!schedule || typeof schedule !== 'string') return false;
  const norm = schedule.trim().toLowerCase();
  if (['@hourly', '@daily', '@midnight', '@weekly', '@monthly'].includes(norm)) return true;
  const parts = norm.split(/\s+/);
  if (parts.length !== 5) return false;
  for (let i = 0; i < 5; i++) {
    const [minBound, maxBound] = FIELD_LIMITS[i];
    for (const seg of parts[i].split(',')) {
      if (!seg) return false;
      if (seg === '*') continue;
      if (/^\*\/(\d+)$/.test(seg)) {
        const step = parseInt(seg.split('/')[1], 10);
        if (step <= 0 || step > maxBound) return false;
        continue;
      }
      const mRange = seg.match(/^(\d+)-(\d+)(?:\/(\d+))?$/);
      if (mRange) {
        const a = parseInt(mRange[1], 10);
        const b = parseInt(mRange[2], 10);
        const step = mRange[3] ? parseInt(mRange[3], 10) : 1;
        if (a < minBound || b > maxBound || a > b || step <= 0) return false;
        continue;
      }
      if (/^\d+$/.test(seg)) {
        const n = parseInt(seg, 10);
        if (n < minBound || n > maxBound) return false;
        continue;
      }
      return false;
    }
  }
  return true;
}

export function matchCronField(pattern, value) {
  if (pattern === '*') return true;
  for (const part of pattern.split(',')) {
    if (part.includes('/')) {
      const [range, stepStr] = part.split('/');
      const step = parseInt(stepStr, 10);
      if (isNaN(step) || step <= 0) continue;
      if (range.includes('-')) {
        const [minStr, maxStr] = range.split('-');
        const min = parseInt(minStr, 10);
        const max = parseInt(maxStr, 10);
        if (value >= min && value <= max && (value - min) % step === 0) return true;
      } else {
        const start = range === '*' ? 0 : parseInt(range, 10);
        if ((value - start) >= 0 && (value - start) % step === 0) return true;
      }
    } else if (part.includes('-')) {
      const [minStr, maxStr] = part.split('-');
      const min = parseInt(minStr, 10);
      const max = parseInt(maxStr, 10);
      if (value >= min && value <= max) return true;
    } else {
      if (parseInt(part, 10) === value) return true;
    }
  }
  return false;
}

function getDatePartsInTz(date, timezone = '') {
  if (!timezone) {
    return {
      minute: date.getMinutes(),
      hour: date.getHours(),
      dom: date.getDate(),
      month: date.getMonth() + 1,
      dow: date.getDay()
    };
  }
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short'
  });
  const map = Object.fromEntries(fmt.formatToParts(date).map(p => [p.type, p.value]));
  const dowMap = {Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6};
  return {
    minute: parseInt(map.minute, 10),
    hour: parseInt(map.hour, 10) % 24,
    dom: parseInt(map.day, 10),
    month: parseInt(map.month, 10),
    dow: dowMap[map.weekday] ?? date.getDay()
  };
}

export function isCronDue(schedule, date = new Date(), timezone = '') {
  const norm = String(schedule || '').trim().toLowerCase();
  const p = getDatePartsInTz(date, timezone);
  if (norm === '@hourly') return p.minute === 0;
  if (norm === '@daily' || norm === '@midnight') return p.minute === 0 && p.hour === 0;
  if (norm === '@weekly') return p.minute === 0 && p.hour === 0 && p.dow === 0;
  if (norm === '@monthly') return p.minute === 0 && p.hour === 0 && p.dom === 1;

  const parts = norm.split(/\s+/);
  if (parts.length !== 5) return false;

  const [min, hour, dom, mon, dow] = parts;
  const dowMatches = matchCronField(dow, p.dow) || (p.dow === 0 && matchCronField(dow, 7));
  return (
    matchCronField(min, p.minute) &&
    matchCronField(hour, p.hour) &&
    matchCronField(dom, p.dom) &&
    matchCronField(mon, p.month) &&
    dowMatches
  );
}

export function createCronManager({dataDir, cloudBackup, dockerMaintenance, acmeClient, notifications = null}) {
  const file = path.join(dataDir, 'cron-tasks.json');
  const runningTasks = new Set();
  let timer = null;
  let lastSchedulerError = null;

  async function readTasks() {
    try {
      const text = await fs.readFile(file, 'utf8');
      return JSON.parse(text);
    } catch {
      return [
        {
          id: 'default-docker-cleanup',
          name: 'Weekly Docker Prune & Cache Cleanup',
          schedule: '0 3 * * 0',
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          type: 'docker_cleanup',
          command: '',
          enabled: true,
          lastRun: null,
          lastExitCode: null,
          lastDurationMs: null,
          history: []
        },
        {
          id: 'default-backup',
          name: 'Daily Server & Database S3 Backup',
          schedule: '0 2 * * *',
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          type: 'backup',
          command: '',
          enabled: false,
          lastRun: null,
          lastExitCode: null,
          lastDurationMs: null,
          history: []
        }
      ];
    }
  }

  let writeChain = Promise.resolve();

  function withWriteLock(fn) {
    const next = writeChain.then(fn, fn);
    writeChain = next.catch(() => {});
    return next;
  }

  async function saveTasks(tasks) {
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(tasks, null, 2), {mode: 0o600});
    await fs.rename(tmp, file);
  }

  async function executeTask(task) {
    if (runningTasks.has(task.id)) {
      return {skipped: true, reason: 'already_running', exitCode: 0, durationMs: 0, output: 'Skipped overlapping execution: previous run still in progress'};
    }
    runningTasks.add(task.id);
    const start = Date.now();
    let exitCode = 0;
    let output = '';

    try {
      if (task.type === 'shell') {
        if (!task.command) throw bad('Shell command cannot be empty');
        const res = await exec('/bin/bash', ['-c', task.command], {timeout: 600000});
        output = (res.stdout + '\n' + res.stderr).trim().slice(-2000);
      } else if (task.type === 'backup' && cloudBackup) {
        const res = await cloudBackup.runBackup({targets: ['panel', 'databases', 'websites']});
        output = JSON.stringify(res);
        if (res && res.ok === false) {
          exitCode = 1;
        }
      } else if (task.type === 'docker_cleanup' && dockerMaintenance) {
        const res = await exec('docker', ['system', 'prune', '-f'], {timeout: 300000});
        output = (res.stdout || res.stderr).slice(-1000);
      } else if (task.type === 'backup_verify' && cloudBackup) {
        const opts = task.command ? JSON.parse(task.command) : {};
        const res = await cloudBackup.verifyBackups(opts);
        output = JSON.stringify(res);
        if (res && res.ok === false) exitCode = 1;
      } else if (task.type === 'ssl_renew' && acmeClient) {
        if (typeof acmeClient.renewDue === 'function') {
          const res = await acmeClient.renewDue();
          output = `ACME certificate check completed: ${JSON.stringify(res)}`;
        } else {
          output = 'Self-signed certificates are not auto-renewed; regenerate them from System → Cloudflare before expiry.';
        }
      }
    } catch (err) {
      exitCode = typeof err.code === 'number' ? err.code : 1;
      output = (err.stderr || err.message || 'Execution failed').slice(-1000);
    } finally {
      runningTasks.delete(task.id);
    }

    const durationMs = Date.now() - start;
    await withWriteLock(async () => {
      const tasks = await readTasks();
      const idx = tasks.findIndex(t => t.id === task.id);
      if (idx >= 0) {
        const record = {
          at: new Date().toISOString(),
          exitCode,
          durationMs,
          status: exitCode === 0 ? 'succeeded' : 'failed',
          output: output.slice(-500)
        };
        tasks[idx].lastRun = record.at;
        tasks[idx].lastExitCode = exitCode;
        tasks[idx].lastDurationMs = durationMs;
        tasks[idx].history = [record, ...(tasks[idx].history || []).slice(0, 19)];
        await saveTasks(tasks);
      }
    });

    if (exitCode !== 0 && notifications?.dispatchAlert) {
      const event = task.type === 'backup' ? 'backup_failed' : 'task_failed';
      await notifications.dispatchAlert({
        event,
        title: `Scheduled task failed: ${task.name}`,
        message: `Task "${task.name}" (${task.type}) exited with code ${exitCode}.\n${output.slice(-300)}`,
        severity: task.type === 'backup' ? 'critical' : 'warning',
        details: {taskId: task.id, exitCode, durationMs}
      }).catch(() => {});
    }

    return {exitCode, durationMs, output};
  }

  function startScheduler() {
    if (timer) clearInterval(timer);
    timer = setInterval(async () => {
      try {
        const now = new Date();
        const tasks = await readTasks();
        for (const t of tasks) {
          if (t.enabled && !runningTasks.has(t.id) && isCronDue(t.schedule, now, t.timezone || '')) {
            void executeTask(t);
          }
        }
      } catch (err) {
        lastSchedulerError = {at: new Date().toISOString(), message: err.message || String(err)};
      }
    }, 60000);
    timer.unref();
  }

  function stopScheduler() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    startScheduler,
    stopScheduler,
    getSchedulerStatus() {
      return {runningTaskIds: [...runningTasks], lastSchedulerError};
    },
    async list() {
      const tasks = await readTasks();
      return tasks.map(t => ({...t, running: runningTasks.has(t.id)}));
    },
    async create(data) {
      if (!data.name || !data.schedule || !data.type) throw bad('Provide name, schedule, and type');
      if (!['shell','backup','docker_cleanup','ssl_renew','backup_verify'].includes(data.type)) throw bad(`Unsupported task type: ${data.type}`, 400);
      if (!validateCronSchedule(data.schedule)) throw bad(`Invalid cron schedule: "${data.schedule}"`, 400);
      if (data.timezone) {
        try { new Intl.DateTimeFormat('en-US', {timeZone: data.timezone}); } catch { throw bad(`Invalid timezone: "${data.timezone}"`, 400); }
      }
      return await withWriteLock(async () => {
        const tasks = await readTasks();
        const newTask = {
          id: crypto.randomUUID(),
          name: data.name,
          schedule: data.schedule,
          timezone: data.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          type: data.type,
          command: data.command || '',
          enabled: data.enabled !== false,
          lastRun: null,
          lastExitCode: null,
          lastDurationMs: null,
          history: []
        };
        tasks.push(newTask);
        await saveTasks(tasks);
        return newTask;
      });
    },
    async update(id, data) {
      if (data.schedule !== undefined && !validateCronSchedule(data.schedule)) {
        throw bad(`Invalid cron schedule: "${data.schedule}"`, 400);
      }
      if (data.timezone) {
        try { new Intl.DateTimeFormat('en-US', {timeZone: data.timezone}); } catch { throw bad(`Invalid timezone: "${data.timezone}"`, 400); }
      }
      return await withWriteLock(async () => {
        const tasks = await readTasks();
        const idx = tasks.findIndex(t => t.id === id);
        if (idx < 0) throw bad('Cron task not found', 404);
        tasks[idx] = {
          ...tasks[idx],
          ...data,
          id
        };
        await saveTasks(tasks);
        return tasks[idx];
      });
    },
    async delete(id) {
      return await withWriteLock(async () => {
        let tasks = await readTasks();
        tasks = tasks.filter(t => t.id !== id);
        await saveTasks(tasks);
        return {ok: true};
      });
    },
    async runNow(id) {
      const tasks = await readTasks();
      const task = tasks.find(t => t.id === id);
      if (!task) throw bad('Task not found', 404);
      return await executeTask(task);
    }
  };
}
