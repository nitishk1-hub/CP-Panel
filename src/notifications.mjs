import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import {bad} from './management.mjs';

function sanitizeHeaderValue(val) {
  return String(val || '').replace(/[\r\n]+/g, ' ').trim();
}

function sendSmtpMail({host, port = 587, secure = false, user = '', pass = '', from, to, subject, text, timeoutMs = 10000}) {
  return new Promise((resolve, reject) => {
    if (!host || !from || !to) {
      return reject(new Error('SMTP host, from, and to addresses are required'));
    }
    const cleanFrom = sanitizeHeaderValue(from);
    const cleanTo = sanitizeHeaderValue(to);
    const cleanSubj = sanitizeHeaderValue(subject);
    let sock = null;
    let settled = false;
    let buffer = '';
    let waitingResolve = null;
    let waitingReject = null;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock?.destroy(); } catch {}
      if (err) reject(err);
      else resolve(val);
    };

    const timer = setTimeout(() => finish(new Error(`SMTP timed out after ${timeoutMs}ms`)), timeoutMs);

    const attachSocket = s => {
      sock = s;
      s.on('error', err => finish(err));
      s.on('close', () => {
        if (!settled && waitingReject) {
          const r = waitingReject;
          waitingResolve = null;
          waitingReject = null;
          r(new Error('SMTP connection closed unexpectedly'));
        }
      });
      s.on('data', chunk => {
        buffer += chunk.toString('utf8');
        const lines = buffer.split('\r\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (/^\d{3} /.test(line)) {
            const code = parseInt(line.slice(0, 3), 10);
            if (waitingResolve) {
              const res = waitingResolve;
              waitingResolve = null;
              waitingReject = null;
              res({code, line});
            }
          }
        }
      });
    };

    const nextReply = () => new Promise((res, rej) => {
      waitingResolve = res;
      waitingReject = rej;
    });

    const cmd = async (line, expectedPrefix) => {
      const p = nextReply();
      sock.write(`${line}\r\n`);
      const reply = await p;
      if (expectedPrefix && !String(reply.code).startsWith(String(expectedPrefix))) {
        throw new Error(`SMTP error (${reply.code}): ${reply.line}`);
      }
      return reply;
    };

    const runSession = async () => {
      const greeting = await nextReply();
      if (!String(greeting.code).startsWith('2')) throw new Error(`SMTP greeting failed: ${greeting.line}`);
      await cmd('EHLO cyberpross.local', 2);

      let tlsActive = Boolean(secure);
      if (!secure) {
        const starttls = await cmd('STARTTLS');
        if (String(starttls.code).startsWith('2')) {
          const upgraded = await new Promise((res, rej) => {
            const tlsSock = tls.connect({socket: sock, servername: host, rejectUnauthorized: true}, () => res(tlsSock));
            tlsSock.on('error', rej);
          });
          buffer = '';
          attachSocket(upgraded);
          await cmd('EHLO cyberpross.local', 2);
          tlsActive = true;
        } else if (user || pass) {
          throw new Error(`SMTP STARTTLS was rejected (${starttls.code}): refusing to send credentials over unencrypted connection`);
        }
      }

      if (user || pass) {
        if (!tlsActive) {
          throw new Error('SMTP TLS is required before authenticating');
        }
        const auth = await cmd('AUTH LOGIN', 3);
        if (auth.code === 334) {
          await cmd(Buffer.from(user, 'utf8').toString('base64'), 3);
          await cmd(Buffer.from(pass, 'utf8').toString('base64'), 2);
        }
      }

      await cmd(`MAIL FROM:<${cleanFrom}>`, 2);
      for (const rcpt of cleanTo.split(',').map(x => x.trim()).filter(Boolean)) {
        await cmd(`RCPT TO:<${rcpt}>`, 2);
      }
      await cmd('DATA', 3);
      const bodySafe = String(text || '').replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
      const payload = [
        `From: ${cleanFrom}`,
        `To: ${cleanTo}`,
        `Subject: ${cleanSubj}`,
        `Date: ${new Date().toUTCString()}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
        '',
        bodySafe,
        '.'
      ].join('\r\n');
      await cmd(payload, 2);
      await cmd('QUIT').catch(() => {});
      finish(null, {ok: true});
    };

    const initial = secure
      ? tls.connect({host, port: Number(port) || 465, servername: host})
      : net.connect({host, port: Number(port) || 587});
    attachSocket(initial);
    initial.once(secure ? 'secureConnect' : 'connect', () => {
      runSession().catch(err => finish(err));
    });
  });
}

export function createNotifications({dataDir, dedupWindowMs = 60000}) {
  const file = path.join(dataDir, 'notifications-config.json');
  const historyFile = path.join(dataDir, 'notifications-history.json');
  const recentKeys = new Map();

  // Webhook targets are fetched by a root service: allow http(s) but never cloud-metadata or link-local hosts.
  function assertWebhookUrl(label, value) {
    if (value === undefined || value === '') return;
    let u;
    try { u = new URL(String(value)); } catch { throw bad(`${label} must be a valid http(s) URL`); }
    const h = u.hostname.toLowerCase();
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || h === '169.254.169.254' || h === 'metadata.google.internal' || h.startsWith('169.254.') || h.endsWith('.internal')) {
      throw bad(`${label} must be a plain http(s) URL outside cloud-metadata and link-local ranges`);
    }
  }

  async function readConfig() {
    try {
      const text = await fs.readFile(file, 'utf8');
      return JSON.parse(text);
    } catch {
      return {
        telegram: {enabled: false, botToken: '', chatId: ''},
        discord: {enabled: false, webhookUrl: ''},
        slack: {enabled: false, webhookUrl: ''},
        webhook: {enabled: false, url: '', secretHeader: ''},
        smtp: {enabled: false, host: '', port: 587, secure: false, user: '', pass: '', from: '', to: ''},
        events: {
          container_down: true,
          storage_alert: true,
          waf_surge: true,
          backup_failed: true,
          ssl_expiry: true,
          security_critical: true,
          task_failed: true,
          auth_alert: true
        }
      };
    }
  }

  async function saveConfig(newConfig) {
    assertWebhookUrl('Discord webhook URL', newConfig.discord?.webhookUrl);
    assertWebhookUrl('Slack webhook URL', newConfig.slack?.webhookUrl);
    assertWebhookUrl('Custom webhook URL', newConfig.webhook?.url);
    const current = await readConfig();
    const merged = {
      ...current,
      ...newConfig,
      telegram: {...current.telegram, ...(newConfig.telegram || {})},
      discord: {...current.discord, ...(newConfig.discord || {})},
      slack: {...current.slack, ...(newConfig.slack || {})},
      webhook: {...current.webhook, ...(newConfig.webhook || {})},
      smtp: {...current.smtp, ...(newConfig.smtp || {})},
      events: {...current.events, ...(newConfig.events || {})}
    };
    await fs.writeFile(file, JSON.stringify(merged, null, 2), {mode: 0o600});
    return {ok: true};
  }

  async function appendHistory(entry) {
    try {
      let rows = [];
      try {
        rows = JSON.parse(await fs.readFile(historyFile, 'utf8'));
      } catch {}
      if (!Array.isArray(rows)) rows = [];
      rows.unshift(entry);
      await fs.writeFile(historyFile, JSON.stringify(rows.slice(0, 100), null, 2), {mode: 0o600});
    } catch {}
  }

  async function getHistory(limit = 50) {
    try {
      const rows = JSON.parse(await fs.readFile(historyFile, 'utf8'));
      return Array.isArray(rows) ? rows.slice(0, Math.min(100, Math.max(1, Number(limit) || 50))) : [];
    } catch {
      return [];
    }
  }

  async function dispatchAlert({
    event,
    title,
    message,
    severity = 'warning',
    details = {},
    onlyChannel = '',
    bypassDedup = false,
    timeoutMs = 10000
  }) {
    const config = await readConfig();
    if (!onlyChannel && config.events && config.events[event] === false) {
      return {ok: true, skipped: true, reason: 'event_disabled', dispatches: []};
    }

    const dedupKey = `${event}:${severity}:${title}`;
    const now = Date.now();
    if (recentKeys.size > 400 && dedupWindowMs > 0) {
      for (const [k, ts] of recentKeys) {
        if ((now - ts) >= dedupWindowMs) recentKeys.delete(k);
      }
    }
    const isChannelDeduped = ch => {
      if (bypassDedup || dedupWindowMs <= 0) return false;
      const prev = recentKeys.get(`${ch}:${dedupKey}`);
      return Boolean(prev && (now - prev) < dedupWindowMs);
    };

    const selected = String(onlyChannel || '').toLowerCase();
    const want = ch => (!selected || selected === 'all' || selected === ch);
    const textPayload = `[CP-Panel · CyberPross]\n${title}\nSeverity: ${severity.toUpperCase()}\nEvent: ${event}\n\n${message}\nTime: ${new Date().toISOString()}`;
    const results = [];
    const skippedChannels = [];
    const recordResult = r => {
      results.push(r);
      if (r.ok && !bypassDedup && dedupWindowMs > 0) {
        recentKeys.set(`${r.channel}:${dedupKey}`, Date.now());
      }
    };

    // 1. Telegram
    if (want('telegram') && ((selected === 'telegram') || config.telegram?.enabled)) {
      if (isChannelDeduped('telegram')) {
        skippedChannels.push('telegram');
      } else if (!config.telegram?.botToken || !config.telegram?.chatId) {
        if (selected === 'telegram') recordResult({channel: 'telegram', ok: false, error: 'Telegram botToken and chatId are required'});
      } else {
        try {
          const url = `https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`;
          const res = await fetch(url, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({chat_id: config.telegram.chatId, text: textPayload}),
            signal: AbortSignal.timeout(timeoutMs)
          });
          recordResult({channel: 'telegram', ok: res.ok, status: res.status});
        } catch (err) {
          recordResult({channel: 'telegram', ok: false, error: err.message});
        }
      }
    }

    // 2. Discord
    if (want('discord') && ((selected === 'discord') || config.discord?.enabled)) {
      if (isChannelDeduped('discord')) {
        skippedChannels.push('discord');
      } else if (!config.discord?.webhookUrl) {
        if (selected === 'discord') recordResult({channel: 'discord', ok: false, error: 'Discord webhookUrl is required'});
      } else {
        try {
          const color = severity === 'critical' ? 0xff0033 : severity === 'warning' ? 0xffaa00 : 0x00ccff;
          const res = await fetch(config.discord.webhookUrl, {
            method: 'POST',
            redirect: 'error',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
              content: `**CP-Panel Alert (by CyberPross)**: ${title}`,
              embeds: [{
                title,
                description: message,
                color,
                fields: [
                  {name: 'Severity', value: severity.toUpperCase(), inline: true},
                  {name: 'Event', value: event, inline: true}
                ],
                timestamp: new Date().toISOString()
              }]
            }),
            signal: AbortSignal.timeout(timeoutMs)
          });
          recordResult({channel: 'discord', ok: res.ok, status: res.status});
        } catch (err) {
          recordResult({channel: 'discord', ok: false, error: err.message});
        }
      }
    }

    // 3. Slack
    if (want('slack') && ((selected === 'slack') || config.slack?.enabled)) {
      if (isChannelDeduped('slack')) {
        skippedChannels.push('slack');
      } else if (!config.slack?.webhookUrl) {
        if (selected === 'slack') recordResult({channel: 'slack', ok: false, error: 'Slack webhookUrl is required'});
      } else {
        try {
          const res = await fetch(config.slack.webhookUrl, {
            method: 'POST',
            redirect: 'error',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({text: textPayload}),
            signal: AbortSignal.timeout(timeoutMs)
          });
          recordResult({channel: 'slack', ok: res.ok, status: res.status});
        } catch (err) {
          recordResult({channel: 'slack', ok: false, error: err.message});
        }
      }
    }

    // 4. Custom Webhook
    if (want('webhook') && ((selected === 'webhook') || config.webhook?.enabled)) {
      if (isChannelDeduped('webhook')) {
        skippedChannels.push('webhook');
      } else if (!config.webhook?.url) {
        if (selected === 'webhook') recordResult({channel: 'webhook', ok: false, error: 'Webhook URL is required'});
      } else {
        try {
          const headers = {'Content-Type': 'application/json'};
          if (config.webhook.secretHeader) headers['X-Panel-Secret'] = config.webhook.secretHeader;
          const res = await fetch(config.webhook.url, {
            method: 'POST',
            redirect: 'error',
            headers,
            body: JSON.stringify({event, title, message, severity, details, timestamp: new Date().toISOString()}),
            signal: AbortSignal.timeout(timeoutMs)
          });
          recordResult({channel: 'webhook', ok: res.ok, status: res.status});
        } catch (err) {
          recordResult({channel: 'webhook', ok: false, error: err.message});
        }
      }
    }

    // 5. Native SMTP Email
    if (want('smtp') && ((selected === 'smtp') || config.smtp?.enabled)) {
      if (isChannelDeduped('smtp')) {
        skippedChannels.push('smtp');
      } else if (!config.smtp?.host || !config.smtp?.from || !config.smtp?.to) {
        if (selected === 'smtp') recordResult({channel: 'smtp', ok: false, error: 'SMTP host, from, and to are required'});
      } else {
        try {
          await sendSmtpMail({
            host: config.smtp.host,
            port: config.smtp.port || 587,
            secure: Boolean(config.smtp.secure),
            user: config.smtp.user || '',
            pass: config.smtp.pass || '',
            from: config.smtp.from,
            to: config.smtp.to,
            subject: `[CP-Panel ${severity.toUpperCase()}] ${title}`,
            text: textPayload,
            timeoutMs
          });
          recordResult({channel: 'smtp', ok: true});
        } catch (err) {
          recordResult({channel: 'smtp', ok: false, error: err.message});
        }
      }
    }

    if (results.length === 0 && skippedChannels.length > 0) {
      return {ok: true, skipped: true, reason: 'deduplicated', skippedChannels, dispatches: []};
    }

    const ok = results.length === 0 ? (!selected) : results.every(r => r.ok);
    const entry = {at: new Date().toISOString(), event, severity, title, channel: selected || 'all', ok, skippedChannels, dispatches: results};
    await appendHistory(entry);
    return {ok, skippedChannels, dispatches: results};
  }

  async function testNotification(channel = 'all') {
    const allowed = ['all', 'telegram', 'discord', 'slack', 'webhook', 'smtp'];
    const target = String(channel || 'all').toLowerCase();
    if (!allowed.includes(target)) {
      throw bad(`Unsupported notification channel "${channel}"`, 400);
    }
    return await dispatchAlert({
      event: 'test_notification',
      title: 'Notification Channel Test',
      message: `Test alert dispatched to verify channel "${target}". Integration is active!`,
      severity: 'info',
      details: {testedChannel: target},
      onlyChannel: target,
      bypassDedup: true
    });
  }

  return {
    readConfig,
    saveConfig,
    dispatchAlert,
    testNotification,
    getHistory
  };
}
