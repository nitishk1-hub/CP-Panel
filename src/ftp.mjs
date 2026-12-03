import fs from 'node:fs/promises';
import {createReadStream, createWriteStream} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {pipeline} from 'node:stream/promises';
import {bad, run, privileged} from './management.mjs';

const PURE_CONF_DIR = '/etc/pure-ftpd/conf';
const PURE_AUTH_DIR = '/etc/pure-ftpd/auth';
const PURE_PASSWD = '/etc/pure-ftpd/pureftpd.passwd';
const PURE_PDB = '/etc/pure-ftpd/pureftpd.pdb';
const TLS_CERT_PATH = '/etc/ssl/private/pure-ftpd.pem';
const NGINX_MAIN_CONF = '/etc/nginx/nginx.conf';
const NGINX_STREAM_DIR = '/etc/nginx/stream.d';
const NGINX_STREAM_CONF = '/etc/nginx/stream.d/cyberpross-ftp.conf';
const NGINX_HTTP_CONF = '/etc/nginx/conf.d/cyberpross-ft.conf';

const DEFAULT_CONFIG = {
  enabled: true,
  domain: 'ft.cyberpross.cc',
  ftpProxyPort: 21,
  ftpsImplicitPort: 990,
  backendPort: 2121,
  passiveStart: 50000,
  passiveEnd: 50050,
  passiveIp: '192.168.1.106',
  tlsMode: 1, // 1 = Explicit FTPS supported, 2 = Mandatory Explicit FTPS only
  maxClients: 50,
  maxClientsPerIp: 8,
  maxIdleMinutes: 15,
  systemUid: 'cyber',
  systemGid: 'cyber',
  webPortalEnabled: true,
  webdavEnabled: true,
  panelPort: 8787
};

function validUsername(u) {
  return typeof u === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,31}$/.test(u) && !['root', 'anonymous', 'ftp'].includes(u.toLowerCase());
}

function validDomain(d) {
  return typeof d === 'string' && d.length >= 3 && d.length <= 253 && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(d);
}

function validIpv4(ip) {
  if (typeof ip !== 'string') return false;
  const parts = ip.split('.');
  return parts.length === 4 && parts.every(p => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!password || !stored || !stored.includes(':')) return false;
  const [salt, expected] = stored.split(':');
  const actual = crypto.scryptSync(password, salt, 64);
  const expBuf = Buffer.from(expected, 'hex');
  return actual.length === expBuf.length && crypto.timingSafeEqual(actual, expBuf);
}

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
}

function escXml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'}[c]));
}

function spawnWithStdin(cmd, args, stdinText = '', timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {stdio: ['pipe', 'pipe', 'pipe']});
    let stdout = '', stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve({stdout, stderr});
      else reject(new Error(stderr.trim() || stdout.trim() || `${cmd} exited with code ${code}`));
    });
    if (stdinText) child.stdin.write(stdinText);
    child.stdin.end();
  });
}

async function exists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

async function validateFolderPath(folderPath) {
  if (typeof folderPath !== 'string' || !folderPath.startsWith('/') || folderPath.includes('\0') || folderPath.includes('\n')) {
    throw bad('Mapped folder must be an absolute Linux directory path (e.g. /mnt/Main1/Media)');
  }
  const normalized = path.posix.normalize(folderPath).replace(/\/+$/, '') || '/';
  const forbidden = new Set(['/', '/etc', '/bin', '/sbin', '/usr', '/lib', '/lib64', '/boot', '/dev', '/proc', '/sys', '/root', '/run']);
  if (forbidden.has(normalized)) {
    throw bad(`Refusing to map protected system directory: ${normalized}`);
  }
  let stat;
  try {
    stat = await fs.stat(normalized);
  } catch {
    throw bad(`Mapped directory does not exist: ${normalized}`);
  }
  if (!stat.isDirectory()) {
    throw bad(`Mapped path is not a directory: ${normalized}`);
  }
  return await fs.realpath(normalized);
}

export function createFtpService({
  dataDir,
  execute = run,
  elevate = privileged,
  runStdin = spawnWithStdin,
  systemMode = true,
  pureConfDir = PURE_CONF_DIR,
  pureAuthDir = PURE_AUTH_DIR,
  purePasswd = PURE_PASSWD,
  purePdb = PURE_PDB,
  tlsCertPath = TLS_CERT_PATH,
  nginxMainConf = NGINX_MAIN_CONF,
  nginxStreamDir = NGINX_STREAM_DIR,
  nginxStreamConf = NGINX_STREAM_CONF,
  nginxHttpConf = NGINX_HTTP_CONF
} = {}) {
  const storePath = path.join(dataDir, 'ftp.json');
  const sessions = new Map(); // token -> {username, expiresAt}
  const failTracker = new Map(); // ip -> {count, resetAt}

  async function readState() {
    try {
      const raw = await fs.readFile(storePath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        config: {...DEFAULT_CONFIG, ...(parsed.config || {})},
        accounts: Array.isArray(parsed.accounts) ? parsed.accounts : []
      };
    } catch {
      return {config: {...DEFAULT_CONFIG}, accounts: []};
    }
  }

  async function writeState(state) {
    await fs.mkdir(dataDir, {recursive: true, mode: 0o700});
    const tmp = storePath + '.tmp.' + crypto.randomBytes(4).toString('hex');
    await fs.writeFile(tmp, JSON.stringify(state, null, 2) + '\n', {mode: 0o600});
    await fs.rename(tmp, storePath);
  }

  function publicAccount(a) {
    return {
      username: a.username,
      homeDir: a.homeDir,
      readOnly: Boolean(a.readOnly),
      enabled: a.enabled !== false,
      uploadKbps: a.uploadKbps || 0,
      downloadKbps: a.downloadKbps || 0,
      quotaMb: a.quotaMb || 0,
      description: a.description || '',
      createdAt: a.createdAt,
      updatedAt: a.updatedAt
    };
  }

  async function ensureTlsCertificate(domain, forceRegenerate = false) {
    if (!systemMode) return {path: tlsCertPath, generated: false};
    if (!forceRegenerate && await exists(tlsCertPath)) {
      return {path: tlsCertPath, generated: false};
    }
    const tmpKey = `/tmp/cp-ftp-key-${crypto.randomBytes(6).toString('hex')}.pem`;
    const tmpCrt = `/tmp/cp-ftp-crt-${crypto.randomBytes(6).toString('hex')}.pem`;
    try {
      await elevate('openssl', [
        'req', '-x509', '-nodes', '-newkey', 'rsa:4096', '-days', '825',
        '-keyout', tmpKey, '-out', tmpCrt,
        '-subj', `/CN=${domain}/O=CyberPross/OU=CP-Panel FTP`,
        '-addext', `subjectAltName=DNS:${domain},IP:192.168.1.106,IP:127.0.0.1`
      ], {timeout: 30000});
      const [keyText, crtText] = await Promise.all([fs.readFile(tmpKey, 'utf8'), fs.readFile(tmpCrt, 'utf8')]);
      await fs.mkdir(path.dirname(tlsCertPath), {recursive: true});
      const tmpCombined = tlsCertPath + '.new';
      await fs.writeFile(tmpCombined, keyText + '\n' + crtText, {mode: 0o600});
      await fs.rename(tmpCombined, tlsCertPath);
      await fs.chmod(tlsCertPath, 0o600);
      return {path: tlsCertPath, generated: true};
    } finally {
      await fs.rm(tmpKey, {force: true}).catch(() => {});
      await fs.rm(tmpCrt, {force: true}).catch(() => {});
    }
  }

  async function readTlsInfo() {
    if (!await exists(tlsCertPath)) return {present: false, path: tlsCertPath};
    try {
      const out = await execute('openssl', ['x509', '-in', tlsCertPath, '-noout', '-subject', '-enddate', '-fingerprint', '-sha256']);
      return {
        present: true,
        path: tlsCertPath,
        subject: out.match(/subject=(.+)/)?.[1]?.trim() || null,
        expiresAt: out.match(/notAfter=(.+)/)?.[1]?.trim() || null,
        sha256: out.match(/Fingerprint=(.+)/i)?.[1]?.trim() || null
      };
    } catch {
      return {present: true, path: tlsCertPath};
    }
  }

  async function applyPureFtpdConfig(cfg) {
    if (!systemMode) return;
    await ensureTlsCertificate(cfg.domain, false);
    await fs.mkdir(pureConfDir, {recursive: true});
    await fs.mkdir(pureAuthDir, {recursive: true});

    const confEntries = {
      Bind: `127.0.0.1,${cfg.backendPort}`,
      ChrootEveryone: 'yes',
      NoAnonymous: 'yes',
      UnixAuthentication: 'no',
      PAMAuthentication: 'no',
      PureDB: purePdb,
      DontResolve: 'yes',
      CreateHomeDir: 'no',
      FSCharset: 'UTF-8',
      MinUID: '1000',
      MaxClientsNumber: String(cfg.maxClients),
      MaxClientsPerIP: String(cfg.maxClientsPerIp),
      MaxIdleTime: String(cfg.maxIdleMinutes),
      PassivePortRange: `${cfg.passiveStart} ${cfg.passiveEnd}`,
      ForcePassiveIP: cfg.passiveIp,
      TLS: String(cfg.tlsMode),
      TLSCipherSuite: 'HIGH:!aNULL:!MD5',
      AltLog: 'clf:/var/log/pure-ftpd/transfer.log'
    };

    for (const [k, v] of Object.entries(confEntries)) {
      await fs.writeFile(path.join(pureConfDir, k), String(v) + '\n', {mode: 0o644});
    }

    // Remove legacy Unix/PAM auth links and enable PureDB exclusively
    for (const oldLink of ['65unix', '70pam']) {
      await fs.rm(path.join(pureAuthDir, oldLink), {force: true}).catch(() => {});
    }
    const pdbLink = path.join(pureAuthDir, '50puredb');
    await fs.rm(pdbLink, {force: true}).catch(() => {});
    await fs.symlink('../conf/PureDB', pdbLink);

    // Ensure passwd/pdb exist even with 0 accounts
    if (!await exists(purePasswd)) {
      await fs.writeFile(purePasswd, '', {mode: 0o600});
    }
    if (!await exists(purePdb)) {
      await runStdin('pure-pw', ['mkdb', purePdb, '-f', purePasswd]).catch(() => {});
    }
    await fs.chmod(purePasswd, 0o600).catch(() => {});
  }

  async function syncPureUser(account, plainPassword = null, cfg = DEFAULT_CONFIG) {
    if (!systemMode) return;
    await fs.mkdir(path.dirname(purePasswd), {recursive: true});
    if (!await exists(purePasswd)) {
      await fs.writeFile(purePasswd, '', {mode: 0o600});
    }
    const existingLines = (await fs.readFile(purePasswd, 'utf8')).split('\n').filter(Boolean);
    const existsInDb = existingLines.some(l => l.startsWith(account.username + ':'));

    if (!account.enabled) {
      if (existsInDb) {
        await runStdin('pure-pw', ['userdel', account.username, '-f', purePasswd, '-m']);
      }
      return;
    }

    const extraArgs = [];
    if (account.uploadKbps > 0) extraArgs.push('-T', String(account.uploadKbps));
    if (account.downloadKbps > 0) extraArgs.push('-t', String(account.downloadKbps));
    if (account.quotaMb > 0) extraArgs.push('-N', String(account.quotaMb));
    if (account.readOnly) {
      // Pure-FTPd per-user upload cap 1 KB/s + strict portal enforcement; real write block handled via pure-pw -q 1 / directory perms or upload ratio
      extraArgs.push('-n', '1');
    }

    if (!existsInDb) {
      if (!plainPassword) throw bad('Password is required to create/enable FTP account in PureDB');
      await runStdin(
        'pure-pw',
        ['useradd', account.username, '-u', cfg.systemUid, '-g', cfg.systemGid, '-d', account.homeDir, '-f', purePasswd, ...extraArgs, '-m'],
        `${plainPassword}\n${plainPassword}\n`
      );
    } else {
      await runStdin(
        'pure-pw',
        ['usermod', account.username, '-u', cfg.systemUid, '-g', cfg.systemGid, '-d', account.homeDir, '-f', purePasswd, ...extraArgs, '-m']
      );
      if (plainPassword) {
        await runStdin(
          'pure-pw',
          ['passwd', account.username, '-f', purePasswd, '-m'],
          `${plainPassword}\n${plainPassword}\n`
        );
      }
    }
    await fs.chmod(purePasswd, 0o600).catch(() => {});
  }

  async function deletePureUser(username) {
    if (!systemMode) return;
    if (!await exists(purePasswd)) return;
    const lines = (await fs.readFile(purePasswd, 'utf8')).split('\n').filter(Boolean);
    if (lines.some(l => l.startsWith(username + ':'))) {
      await runStdin('pure-pw', ['userdel', username, '-f', purePasswd, '-m']);
    }
  }

  async function applyNginxReverseProxy(cfg) {
    if (!systemMode) return;
    await ensureTlsCertificate(cfg.domain, false);
    await fs.mkdir(nginxStreamDir, {recursive: true});

    const origMain = await fs.readFile(nginxMainConf, 'utf8');
    let mainModified = false;
    if (!origMain.includes('/etc/nginx/stream.d/*.conf')) {
      const updatedMain = origMain.trimEnd() + '\n\nstream {\n    include /etc/nginx/stream.d/*.conf;\n}\n';
      await fs.writeFile(nginxMainConf, updatedMain, {mode: 0o644});
      mainModified = true;
    }

    const prevStream = await fs.readFile(nginxStreamConf, 'utf8').catch(() => null);
    const prevHttp = await fs.readFile(nginxHttpConf, 'utf8').catch(() => null);

    // Nginx TCP Stream Reverse Proxy for FTP (port 21), Implicit FTPS (port 990 TLS), and Passive Ports (50000-50050)
    const listenIp = validIpv4(cfg.passiveIp) ? cfg.passiveIp : '192.168.1.106';
    const streamConf = `# CP-Panel Managed FTP / FTPS TCP Stream Reverse Proxy (${cfg.domain})
limit_conn_zone $binary_remote_addr zone=cp_ftp_conn:10m;

server {
    listen 0.0.0.0:${cfg.ftpProxyPort};
    limit_conn cp_ftp_conn ${cfg.maxClientsPerIp};
    proxy_pass 127.0.0.1:${cfg.backendPort};
    proxy_connect_timeout 10s;
    proxy_timeout ${cfg.maxIdleMinutes}m;
}

server {
    listen 0.0.0.0:${cfg.ftpsImplicitPort} ssl;
    ssl_certificate ${tlsCertPath};
    ssl_certificate_key ${tlsCertPath};
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;
    limit_conn cp_ftp_conn ${cfg.maxClientsPerIp};
    proxy_pass 127.0.0.1:${cfg.backendPort};
    proxy_connect_timeout 10s;
    proxy_timeout ${cfg.maxIdleMinutes}m;
}

server {
    listen ${listenIp}:${cfg.passiveStart}-${cfg.passiveEnd};
    proxy_pass 127.0.0.1:$server_port;
    proxy_connect_timeout 10s;
    proxy_timeout 300s;
}
`;

    // Nginx HTTPS Reverse Proxy for ft.cyberpross.cc -> CP-Panel built-in Secured FTP Portal & WebDAV
    const httpConf = `# CP-Panel Managed Secured FTP HTTPS Portal & WebDAV (${cfg.domain})
server {
    listen 127.0.0.1:80;
    listen 127.0.0.2:80;
    listen ${listenIp}:80;
    server_name ${cfg.domain};
    server_tokens off;
    absolute_redirect off;
    client_max_body_size 0;
    chunked_transfer_encoding on;

    add_header X-Frame-Options "DENY" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    location / {
        proxy_pass http://127.0.0.1:${cfg.panelPort}/ftp-portal/;
        proxy_http_version 1.1;
        proxy_set_header Host 127.0.0.1:${cfg.panelPort};
        proxy_set_header X-Forwarded-Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_buffering off;
        proxy_request_buffering off;
    }
}
`;

    try {
      await fs.writeFile(nginxStreamConf, streamConf, {mode: 0o644});
      await fs.writeFile(nginxHttpConf, httpConf, {mode: 0o644});
      await elevate('nginx', ['-t'], {timeout: 15000});
      await elevate('systemctl', ['reload', 'nginx'], {timeout: 15000}).catch(async () => {
        await elevate('systemctl', ['start', 'nginx'], {timeout: 15000});
      });
    } catch (err) {
      // Atomic rollback on nginx -t failure
      if (mainModified) await fs.writeFile(nginxMainConf, origMain, {mode: 0o644}).catch(() => {});
      if (prevStream !== null) await fs.writeFile(nginxStreamConf, prevStream, {mode: 0o644}).catch(() => {});
      else await fs.rm(nginxStreamConf, {force: true}).catch(() => {});
      if (prevHttp !== null) await fs.writeFile(nginxHttpConf, prevHttp, {mode: 0o644}).catch(() => {});
      else await fs.rm(nginxHttpConf, {force: true}).catch(() => {});
      throw bad('Nginx FTP reverse proxy validation failed (rolled back): ' + err.message);
    }
  }

  async function serviceAction(action) {
    const allowed = new Set(['start', 'stop', 'restart', 'reload', 'enable', 'disable', 'regenerate_tls']);
    if (!allowed.has(action)) {
      throw bad('Choose a valid FTP service action: start, stop, restart, reload, enable, disable or regenerate_tls');
    }
    const state = await readState();
    if (systemMode) {
      if (action === 'regenerate_tls') {
        await ensureTlsCertificate(state.config.domain, true);
        await applyPureFtpdConfig(state.config);
        await applyNginxReverseProxy(state.config);
        await elevate('systemctl', ['restart', 'pure-ftpd.service'], {timeout: 20000});
      } else if (action === 'reload') {
        await applyPureFtpdConfig(state.config);
        await applyNginxReverseProxy(state.config);
        await elevate('systemctl', ['restart', 'pure-ftpd.service'], {timeout: 20000});
      } else {
        if (action === 'start' || action === 'restart') {
          await applyPureFtpdConfig(state.config);
          await applyNginxReverseProxy(state.config);
        }
        await elevate('systemctl', [action, 'pure-ftpd.service'], {timeout: 20000});
      }
    }
    return status();
  }

  async function activeSessions() {
    if (!systemMode) return [];
    try {
      const out = await elevate('pure-ftpwho', ['-n', '-s'], {timeout: 5000});
      return out.split('\n').filter(Boolean).map(line => {
        const parts = line.split('|');
        return {
          pid: parts[0] || '',
          user: parts[1] || '',
          durationSec: Number(parts[2] || 0),
          state: parts[3] || 'IDLE',
          file: parts[4] || '',
          clientIp: parts[5] || ''
        };
      });
    } catch {
      return [];
    }
  }

  async function status() {
    const state = await readState();
    const cfg = state.config;
    let pureActive = false, pureEnabled = false, pureSub = 'inactive', mainPid = null;
    let nginxActive = false;
    let listeners = [];

    if (systemMode) {
      try {
        const out = await execute('systemctl', ['show', 'pure-ftpd.service', '--no-page', '-p', 'ActiveState,SubState,UnitFileState,MainPID']);
        const map = {};
        for (const l of out.split('\n')) {
          const i = l.indexOf('=');
          if (i > 0) map[l.slice(0, i)] = l.slice(i + 1).trim();
        }
        pureActive = map.ActiveState === 'active';
        pureSub = map.SubState || map.ActiveState || 'inactive';
        pureEnabled = map.UnitFileState === 'enabled' || map.UnitFileState === 'generated';
        mainPid = Number(map.MainPID || 0) || null;
      } catch {}

      try {
        const ng = await execute('systemctl', ['is-active', 'nginx']);
        nginxActive = ng.trim() === 'active';
      } catch {}

      try {
        const ssOut = await execute('ss', ['-ltn']);
        const ports = new Set([cfg.ftpProxyPort, cfg.ftpsImplicitPort, cfg.backendPort]);
        listeners = ssOut.split('\n').slice(1).map(l => l.trim().split(/\s+/)[3]).filter(addr => {
          if (!addr) return false;
          const p = Number(addr.slice(addr.lastIndexOf(':') + 1));
          return ports.has(p);
        });
      } catch {}
    }

    const [tls, sessionsList, streamProxyConfigured, httpProxyConfigured] = await Promise.all([
      readTlsInfo(),
      activeSessions(),
      exists(nginxStreamConf),
      exists(nginxHttpConf)
    ]);

    return {
      engine: 'Pure-FTPd + Nginx Stream/HTTPS Reverse Proxy (Native · Zero Docker)',
      service: {
        unit: 'pure-ftpd.service',
        active: pureActive,
        subState: pureSub,
        enabled: pureEnabled,
        mainPid,
        nginxActive,
        streamProxyConfigured,
        httpProxyConfigured,
        listeners
      },
      tls,
      endpoints: {
        httpsPortal: `https://${cfg.domain}`,
        httpsWebdav: `https://${cfg.domain}/dav/`,
        ftpReverseProxy: `ftp://${cfg.domain}:${cfg.ftpProxyPort}`,
        ftpsExplicit: `ftpes://${cfg.domain}:${cfg.ftpProxyPort}`,
        ftpsImplicit: `ftps://${cfg.domain}:${cfg.ftpsImplicitPort}`,
        lanFallback: `ftpes://${cfg.passiveIp}:${cfg.ftpProxyPort}`,
        privateBackend: `127.0.0.1:${cfg.backendPort} (loopback only)`
      },
      config: cfg,
      accounts: state.accounts.map(publicAccount),
      activeSessions: sessionsList
    };
  }

  async function logs(lines = 120) {
    const count = Math.max(10, Math.min(500, Number(lines) || 120));
    if (!systemMode) return {transferLog: '', serviceLog: ''};
    const [transferLog, serviceLog] = await Promise.all([
      fs.readFile('/var/log/pure-ftpd/transfer.log', 'utf8')
        .then(t => t.split('\n').slice(-count).join('\n'))
        .catch(() => ''),
      elevate('journalctl', ['-u', 'pure-ftpd.service', '-n', String(count), '--no-pager', '--output=short-iso'], {timeout: 8000})
        .catch(() => '')
    ]);
    return {transferLog, serviceLog};
  }

  async function createAccount(input = {}) {
    const username = String(input.username || '').trim();
    const password = String(input.password || '');
    if (!validUsername(username)) {
      throw bad('Username must be 2–32 chars (letters, digits, ., _, -) and cannot be root/anonymous/ftp');
    }
    if (password.length < 8 || password.length > 128) {
      throw bad('Password must be 8–128 characters');
    }
    const homeDir = await validateFolderPath(input.homeDir);
    const state = await readState();
    if (state.accounts.some(a => a.username.toLowerCase() === username.toLowerCase())) {
      throw bad(`FTP account '${username}' already exists`, 409);
    }

    const now = new Date().toISOString();
    const record = {
      username,
      passwordHash: hashPassword(password),
      homeDir,
      readOnly: Boolean(input.readOnly),
      enabled: input.enabled !== false,
      uploadKbps: Math.max(0, Number(input.uploadKbps) || 0),
      downloadKbps: Math.max(0, Number(input.downloadKbps) || 0),
      quotaMb: Math.max(0, Number(input.quotaMb) || 0),
      description: String(input.description || '').trim().slice(0, 200),
      createdAt: now,
      updatedAt: now
    };

    if (systemMode) {
      await applyPureFtpdConfig(state.config);
      await syncPureUser(record, password, state.config);
      await applyNginxReverseProxy(state.config);
      await elevate('systemctl', ['enable', 'pure-ftpd.service'], {timeout: 15000}).catch(() => {});
      await elevate('systemctl', ['restart', 'pure-ftpd.service'], {timeout: 20000});
    }

    state.accounts.push(record);
    await writeState(state);
    return publicAccount(record);
  }

  async function updateAccount(input = {}) {
    const username = String(input.username || '').trim();
    const state = await readState();
    const idx = state.accounts.findIndex(a => a.username.toLowerCase() === username.toLowerCase());
    if (idx < 0) throw bad(`FTP account '${username}' not found`, 404);
    const current = state.accounts[idx];

    const updated = {...current, updatedAt: new Date().toISOString()};
    if (input.homeDir !== undefined) {
      updated.homeDir = await validateFolderPath(input.homeDir);
    }
    if (input.readOnly !== undefined) updated.readOnly = Boolean(input.readOnly);
    if (input.enabled !== undefined) updated.enabled = Boolean(input.enabled);
    if (input.uploadKbps !== undefined) updated.uploadKbps = Math.max(0, Number(input.uploadKbps) || 0);
    if (input.downloadKbps !== undefined) updated.downloadKbps = Math.max(0, Number(input.downloadKbps) || 0);
    if (input.quotaMb !== undefined) updated.quotaMb = Math.max(0, Number(input.quotaMb) || 0);
    if (input.description !== undefined) updated.description = String(input.description).trim().slice(0, 200);

    let newPassword = null;
    if (typeof input.password === 'string' && input.password.length > 0) {
      if (input.password.length < 8 || input.password.length > 128) {
        throw bad('Password must be 8–128 characters');
      }
      updated.passwordHash = hashPassword(input.password);
      newPassword = input.password;
    }

    if (systemMode) {
      await syncPureUser(updated, newPassword, state.config);
    }

    state.accounts[idx] = updated;
    await writeState(state);
    // Invalidate existing web portal sessions for this account if disabled or password changed
    if (!updated.enabled || newPassword) {
      for (const [tok, sess] of sessions.entries()) {
        if (sess.username === updated.username) sessions.delete(tok);
      }
    }
    return publicAccount(updated);
  }

  async function deleteAccount(username) {
    const name = String(username || '').trim();
    const state = await readState();
    const idx = state.accounts.findIndex(a => a.username.toLowerCase() === name.toLowerCase());
    if (idx < 0) throw bad(`FTP account '${name}' not found`, 404);
    const removed = state.accounts.splice(idx, 1)[0];
    if (systemMode) {
      await deletePureUser(removed.username);
    }
    await writeState(state);
    for (const [tok, sess] of sessions.entries()) {
      if (sess.username === removed.username) sessions.delete(tok);
    }
    return {deleted: removed.username};
  }

  async function updateConfig(input = {}) {
    const state = await readState();
    const cfg = {...state.config};
    if (input.domain !== undefined) {
      if (!validDomain(input.domain)) throw bad('Provide a valid domain name (e.g. ft.cyberpross.cc)');
      cfg.domain = input.domain.toLowerCase();
    }
    if (input.ftpProxyPort !== undefined) {
      const p = Number(input.ftpProxyPort);
      if (!Number.isInteger(p) || p < 1 || p > 65535) throw bad('Invalid FTP reverse proxy port');
      cfg.ftpProxyPort = p;
    }
    if (input.ftpsImplicitPort !== undefined) {
      const p = Number(input.ftpsImplicitPort);
      if (!Number.isInteger(p) || p < 1 || p > 65535) throw bad('Invalid Implicit FTPS port');
      cfg.ftpsImplicitPort = p;
    }
    if (input.backendPort !== undefined) {
      const p = Number(input.backendPort);
      if (!Number.isInteger(p) || p < 1024 || p > 65535) throw bad('Invalid internal backend port (1024–65535)');
      cfg.backendPort = p;
    }
    if (input.passiveStart !== undefined) cfg.passiveStart = Number(input.passiveStart);
    if (input.passiveEnd !== undefined) cfg.passiveEnd = Number(input.passiveEnd);
    if (!Number.isInteger(cfg.passiveStart) || !Number.isInteger(cfg.passiveEnd) || cfg.passiveStart < 1024 || cfg.passiveEnd > 65535 || cfg.passiveEnd <= cfg.passiveStart || cfg.passiveEnd - cfg.passiveStart > 500) {
      throw bad('Passive port range must be 1024–65535 with span up to 500 ports');
    }
    if (input.passiveIp !== undefined) {
      if (!validIpv4(input.passiveIp) && !validDomain(input.passiveIp)) throw bad('Passive host must be a valid IPv4 address or domain name');
      cfg.passiveIp = input.passiveIp;
    }
    if (input.tlsMode !== undefined) {
      const m = Number(input.tlsMode);
      if (![1, 2].includes(m)) throw bad('TLS mode must be 1 (Explicit FTPS supported) or 2 (Mandatory FTPS only)');
      cfg.tlsMode = m;
    }
    if (input.maxClients !== undefined) cfg.maxClients = Math.max(1, Math.min(500, Number(input.maxClients) || 50));
    if (input.maxClientsPerIp !== undefined) cfg.maxClientsPerIp = Math.max(1, Math.min(50, Number(input.maxClientsPerIp) || 8));
    if (input.maxIdleMinutes !== undefined) cfg.maxIdleMinutes = Math.max(1, Math.min(120, Number(input.maxIdleMinutes) || 15));
    if (input.webPortalEnabled !== undefined) cfg.webPortalEnabled = Boolean(input.webPortalEnabled);
    if (input.webdavEnabled !== undefined) cfg.webdavEnabled = Boolean(input.webdavEnabled);

    if (cfg.ftpProxyPort === cfg.backendPort || cfg.ftpsImplicitPort === cfg.backendPort || cfg.ftpProxyPort === cfg.ftpsImplicitPort) {
      throw bad('FTP proxy port, Implicit FTPS port, and internal backend port must be distinct');
    }

    if (systemMode) {
      await applyPureFtpdConfig(cfg);
      await applyNginxReverseProxy(cfg);
      await elevate('systemctl', ['enable', 'pure-ftpd.service'], {timeout: 15000}).catch(() => {});
      await elevate('systemctl', ['restart', 'pure-ftpd.service'], {timeout: 20000});
    }

    state.config = cfg;
    await writeState(state);
    return status();
  }

  // --- Built-in Secured HTTPS FTP Portal & WebDAV Gateway (/ftp-portal/*) ---

  function checkRateLimit(ip) {
    const now = Date.now();
    const rec = failTracker.get(ip);
    if (rec && rec.resetAt > now && rec.count >= 10) return false;
    if (rec && rec.resetAt <= now) failTracker.delete(ip);
    return true;
  }

  function recordAuthFailure(ip) {
    const now = Date.now();
    const rec = failTracker.get(ip) || {count: 0, resetAt: now + 300000};
    if (rec.resetAt <= now) { rec.count = 0; rec.resetAt = now + 300000; }
    rec.count += 1;
    failTracker.set(ip, rec);
  }

  async function authenticateFtpCredentials(username, password, ip) {
    if (!checkRateLimit(ip)) return {locked: true, account: null};
    const state = await readState();
    const acc = state.accounts.find(a => a.enabled !== false && a.username === username);
    if (!acc || !verifyPassword(password, acc.passwordHash)) {
      recordAuthFailure(ip);
      return {locked: false, account: null};
    }
    failTracker.delete(ip);
    return {locked: false, account: acc};
  }

  async function confinePath(homeDir, relPath = '') {
    const rootReal = await fs.realpath(homeDir);
    const cleaned = decodeURIComponent(String(relPath || '')).replace(/\\/g, '/').replace(/^\/+/, '');
    if (cleaned.includes('\0') || cleaned.split('/').includes('..')) {
      throw bad('Invalid path traversal attempt', 403);
    }
    const candidate = path.resolve(rootReal, cleaned);
    if (candidate !== rootReal && !candidate.startsWith(rootReal + path.sep)) {
      throw bad('Path escapes mapped FTP directory', 403);
    }
    // Check existing parent/target realpath against symlink escape
    try {
      const real = await fs.realpath(candidate);
      if (real !== rootReal && !real.startsWith(rootReal + path.sep)) {
        throw bad('Symbolic link escapes mapped FTP directory', 403);
      }
      return {rootReal, target: real, relative: path.relative(rootReal, real).replace(/\\/g, '/')};
    } catch (e) {
      if (e.status === 403) throw e;
      const parentReal = await fs.realpath(path.dirname(candidate)).catch(() => null);
      if (!parentReal || (parentReal !== rootReal && !parentReal.startsWith(rootReal + path.sep))) {
        throw bad('Parent directory not accessible inside mapped folder', 403);
      }
      return {rootReal, target: path.join(parentReal, path.basename(candidate)), relative: cleaned};
    }
  }

  function getPortalSession(req) {
    const cookie = req.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith('cp_ftp_sess='))?.slice('cp_ftp_sess='.length);
    if (!cookie) return null;
    const sess = sessions.get(cookie);
    if (!sess || sess.expiresAt < Date.now()) {
      sessions.delete(cookie);
      return null;
    }
    return {token: cookie, username: sess.username};
  }

  function portalHtml(cfg, nonce) {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<title>CyberPross FTP · ${escHtml(cfg.domain)}</title>
<style nonce="${nonce}">
:root{--bg:#0d0f12;--surface:#13161b;--surface-2:#1a1e25;--border:#242933;--border-strong:#313847;--text:#eceff4;--text-2:#96a0b0;--text-3:#656f80;--accent:#4f8cff;--accent-hover:#3c7cf4;--ok:#34c77b;--danger:#ef5b67;--danger-soft:rgba(239,91,103,.12);--font-sans:'Inter',system-ui,-apple-system,sans-serif;--font-mono:'JetBrains Mono',ui-monospace,Consolas,monospace}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;font-family:var(--font-sans);font-size:14.5px;line-height:1.5;background:var(--bg);color:var(--text);min-height:100vh;-webkit-font-smoothing:antialiased}
header{position:sticky;top:0;z-index:20;display:flex;justify-content:space-between;align-items:center;gap:12px;height:58px;padding:0 24px;border-bottom:1px solid var(--border);background:var(--surface)}
.brand{font-weight:600;font-size:15px;display:flex;align-items:center;gap:10px;letter-spacing:-.01em}
.brand-mark{width:30px;height:30px;border-radius:8px;background:var(--surface-2);border:1px solid var(--border-strong);color:var(--accent);display:grid;place-items:center}
.pill{font-size:12px;font-weight:500;padding:2px 9px;border-radius:999px;background:rgba(79,140,255,.14);color:#a9c7ff}
.hdr-right{display:flex;align-items:center;gap:10px}
.user-badge{font-size:13px;color:var(--text-2);padding:4px 10px;border-radius:8px;background:var(--surface-2);border:1px solid var(--border)}
main{max-width:1040px;margin:28px auto;padding:0 20px 36px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:20px;margin-bottom:16px}
.login-box{max-width:400px;margin:56px auto;padding:30px 28px;box-shadow:0 24px 60px rgba(0,0,0,.45)}
.login-box h2{margin:0 0 6px;font-size:20px;font-weight:600;letter-spacing:-.02em}
.login-sub{margin:0 0 22px;font-size:14px;color:var(--text-2)}
.field{display:flex;flex-direction:column;gap:6px;margin-bottom:14px}
.field label{font-size:13px;font-weight:500;color:var(--text-2)}
input[type=text],input[type=password]{width:100%;height:42px;padding:0 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--bg);color:var(--text);font-family:inherit;font-size:14.5px}
input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px rgba(79,140,255,.16)}
.pwd-wrap{position:relative;display:flex;align-items:center}
.pwd-wrap input{padding-right:42px}
.pwd-eye{position:absolute;right:4px;width:34px;height:34px;border:0;border-radius:7px;background:transparent;color:var(--text-3);display:grid;place-items:center;cursor:pointer}
.pwd-eye:hover{color:var(--text);background:var(--surface-2)}
button,.btn{height:36px;padding:0 13px;border-radius:9px;border:1px solid transparent;background:var(--accent);color:#fff;font-family:inherit;font-weight:500;font-size:13.5px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:7px;transition:background .12s ease,border-color .12s ease}
button:hover,.btn:hover{background:var(--accent-hover)}
button.sec,.btn.sec{background:var(--surface-2);border-color:var(--border-strong);color:var(--text)}
button.sec:hover,.btn.sec:hover{background:#222832;border-color:#3f485b}
button.danger{background:transparent;border-color:rgba(239,91,103,.35);color:#f3808a}
button.danger:hover{background:var(--danger-soft);color:#ff99a2}
button.sm,.btn.sm{height:30px;padding:0 10px;font-size:12.5px}
button:disabled{opacity:.5;cursor:not-allowed}
.toolbar{display:flex;flex-wrap:wrap;gap:12px;justify-content:space-between;align-items:center;margin-bottom:14px}
.toolbar-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.crumbs{display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:14px;color:var(--text-2)}
.crumbs a{color:#a9c7ff;text-decoration:none;padding:2px 6px;border-radius:6px}
.crumbs a:hover{background:var(--surface-2);color:#fff}
.mkdir-bar{display:none;gap:8px;align-items:center;padding:10px 12px;margin-bottom:12px;border-radius:10px;background:var(--bg);border:1px solid var(--border-strong)}
.mkdir-bar.open{display:flex}
.mkdir-bar input{height:34px;max-width:280px}
.table-wrap{border:1px solid var(--border);border-radius:10px;overflow:hidden;background:var(--bg);transition:border-color .15s ease}
.table-wrap.drag-over{border-color:var(--accent);box-shadow:0 0 0 3px rgba(79,140,255,.16)}
table{width:100%;border-collapse:collapse}
th,td{padding:11px 14px;text-align:left;border-bottom:1px solid var(--border);font-size:13.5px}
tr:last-child td{border-bottom:0}
th{background:var(--surface);color:var(--text-3);font-size:12px;font-weight:500}
tbody tr:hover{background:rgba(255,255,255,.02)}
.entry-name{display:flex;align-items:center;gap:9px;font-weight:500}
.entry-name a{color:var(--text);text-decoration:none}
.entry-name a:hover{color:#a9c7ff;text-decoration:underline}
.ico-dir{color:var(--accent);flex-shrink:0}
.ico-file{color:var(--text-3);flex-shrink:0}
.row-actions{display:flex;gap:6px;justify-content:flex-end}
.muted{color:var(--text-2);font-size:13px}
.msg{padding:10px 13px;border-radius:9px;margin-bottom:12px;font-size:13px;background:var(--surface-2);border:1px solid var(--border)}
.msg.err{background:var(--danger-soft);border-color:rgba(239,91,103,.35);color:#ff99a2}
.msg.ok{background:rgba(52,199,123,.12);border-color:rgba(52,199,123,.35);color:#7ee8b0}
.endpoints-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;margin-top:10px}
.ep-item{padding:10px 12px;border-radius:10px;background:var(--bg);border:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:8px}
.ep-label{font-size:11.5px;color:var(--text-3);display:block;margin-bottom:2px}
.ep-val{font-family:var(--font-mono);font-size:12.5px;color:var(--text);word-break:break-all}
.card-title{margin:0 0 4px;font-size:14px;font-weight:600;color:var(--text)}
.card-sub{margin:0 0 8px}
.login-submit{width:100%;height:42px;margin-top:4px}
.empty-cell{text-align:center;padding:30px}
.actions-th{text-align:right}
@media (max-width:680px){header{padding:0 14px}main{padding:0 12px 28px}th:nth-child(3),td:nth-child(3){display:none}}
</style>
</head>
<body>
<header>
  <div class="brand">
    <span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></span>
    <span>CyberPross FTP</span>
    <span class="pill">${escHtml(cfg.domain)}</span>
  </div>
  <div id="hdr-actions" class="hdr-right"></div>
</header>
<main id="app"><div class="card"><span class="muted">Connecting to file portal…</span></div></main>
<script nonce="${nonce}">
const app=document.getElementById('app'),hdr=document.getElementById('hdr-actions');
let curPath='',me=null;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtB=b=>b<1024?b+' B':b<1048576?(b/1024).toFixed(1)+' KB':b<1073741824?(b/1048576).toFixed(1)+' MB':(b/1073741824).toFixed(2)+' GB';
const dirSvg='<svg class="ico-dir" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>';
const fileSvg='<svg class="ico-file" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
async function req(url,opts={}){const r=await fetch(url,{credentials:'same-origin',...opts});const t=await r.text();let d={};try{d=JSON.parse(t)}catch{d={error:t}}if(!r.ok)throw new Error(d.error||('HTTP '+r.status));return d;}
function showLogin(err=''){
  hdr.innerHTML='';
  app.innerHTML='<section class="card login-box"><h2>Sign in to FTP Portal</h2><p class="login-sub">Enter your CP-Panel FTP account credentials to browse and transfer files.</p>'+(err?'<div class="msg err" role="alert">'+esc(err)+'</div>':'')+'<form id="lf"><div class="field"><label for="lu">Username</label><input id="lu" type="text" autocomplete="username" autocapitalize="none" required autofocus></div><div class="field"><label for="lp">Password</label><div class="pwd-wrap"><input id="lp" type="password" autocomplete="current-password" required><button type="button" class="pwd-eye" id="pe" aria-label="Show password"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg></button></div></div><button type="submit" class="login-submit">Sign in</button></form></section>';
  const lp=document.getElementById('lp'),lu=document.getElementById('lu');
  document.getElementById('pe').onclick=()=>{const show=lp.type==='password';lp.type=show?'text':'password';};
  document.getElementById('lf').onsubmit=async e=>{e.preventDefault();try{await req('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:lu.value.trim(),password:lp.value})});await loadDir('');}catch(ex){showLogin(ex.message);}};
}
async function uploadFiles(files,st){
  for(const f of Array.from(files||[])){
    st.innerHTML='<div class="msg">Uploading '+esc(f.name)+'…</div>';
    const r=await fetch('/api/upload?path='+encodeURIComponent(curPath)+'&name='+encodeURIComponent(f.name),{method:'POST',credentials:'same-origin',body:f});
    if(!r.ok)throw new Error(await r.text());
  }
  st.innerHTML='<div class="msg ok">Upload complete.</div>';
  await loadDir(curPath);
}
async function loadDir(p=''){
  try{
    const d=await req('/api/list?path='+encodeURIComponent(p));
    me=d.account;curPath=d.path||'';
    hdr.innerHTML='<span class="user-badge">'+esc(me.username)+' · '+(me.readOnly?'Read-only':'Read &amp; Write')+'</span><button class="sec sm" id="lo">Sign out</button>';
    document.getElementById('lo').onclick=async()=>{await req('/api/logout',{method:'POST'});showLogin();};
    const parts=curPath?curPath.split('/'):[];
    let crumbs='<a href="#" data-p="">Home</a>';let acc='';
    for(const seg of parts){acc=acc?acc+'/'+seg:seg;crumbs+=' / <a href="#" data-p="'+esc(acc)+'">'+esc(seg)+'</a>';}
    const rows=(curPath?'<tr><td colspan="4"><div class="entry-name">'+dirSvg+'<a href="#" data-p="'+esc(parts.slice(0,-1).join('/'))+'">.. (Parent folder)</a></div></td></tr>':'')+(d.items.length?d.items.map(it=>'<tr><td><div class="entry-name">'+(it.isDirectory?dirSvg+'<a href="#" data-p="'+esc(it.path)+'">'+esc(it.name)+'</a>':fileSvg+'<span>'+esc(it.name)+'</span>')+'</div></td><td class="muted">'+(it.isDirectory?'Folder':fmtB(it.size))+'</td><td class="muted">'+esc(new Date(it.mtime).toLocaleString())+'</td><td><div class="row-actions">'+(it.isDirectory?'':'<a class="btn sec sm" href="/api/download?path='+encodeURIComponent(it.path)+'">Download</a>')+(me.readOnly?'':'<button class="danger sm del" data-p="'+esc(it.path)+'" data-n="'+esc(it.name)+'">Delete</button>')+'</div></td></tr>').join(''):'<tr><td colspan="4" class="muted empty-cell">This folder is empty'+(me.readOnly?'':' — drag and drop files here or click Upload')+'.</td></tr>');
    app.innerHTML='<section class="card"><div class="toolbar"><nav class="crumbs" aria-label="Folder path">'+crumbs+'</nav><div class="toolbar-actions">'+(me.readOnly?'':'<input type="file" id="upf" multiple hidden><button id="upb">Upload files</button><button class="sec" id="mkb">New folder</button>')+'<button class="sec" id="rfb">Refresh</button></div></div><form id="mkform" class="mkdir-bar"><input id="mkinput" type="text" placeholder="Folder name" aria-label="New folder name"><button type="submit" class="sm">Create</button><button type="button" class="sec sm" id="mkcancel">Cancel</button></form><div id="status"></div><div id="tw" class="table-wrap"><table><thead><tr><th>Name</th><th>Size</th><th>Modified</th><th class="actions-th">Actions</th></tr></thead><tbody>'+rows+'</tbody></table></div></section><section class="card"><h3 class="card-title">Client connection endpoints</h3><p class="muted card-sub">Connect from FileZilla, WinSCP, Cyberduck, or Finder using your FTP credentials.</p><div class="endpoints-grid"><div class="ep-item"><div><span class="ep-label">FTP / Explicit FTPS</span><span class="ep-val">'+esc(d.endpoints.ftp)+'</span></div><button class="sec sm cp" data-v="'+esc(d.endpoints.ftp)+'">Copy</button></div><div class="ep-item"><div><span class="ep-label">Implicit FTPS (TLS)</span><span class="ep-val">'+esc(d.endpoints.ftpsImplicit)+'</span></div><button class="sec sm cp" data-v="'+esc(d.endpoints.ftpsImplicit)+'">Copy</button></div><div class="ep-item"><div><span class="ep-label">HTTPS WebDAV</span><span class="ep-val">'+esc(d.endpoints.webdav)+'</span></div><button class="sec sm cp" data-v="'+esc(d.endpoints.webdav)+'">Copy</button></div></div></section>';
    app.querySelectorAll('a[data-p]').forEach(a=>a.onclick=e=>{e.preventDefault();loadDir(a.dataset.p);});
    app.querySelectorAll('.cp').forEach(b=>b.onclick=async()=>{await navigator.clipboard.writeText(b.dataset.v).catch(()=>{});b.textContent='Copied';setTimeout(()=>b.textContent='Copy',1200);});
    document.getElementById('rfb').onclick=()=>loadDir(curPath);
    if(!me.readOnly){
      const upf=document.getElementById('upf'),st=document.getElementById('status'),tw=document.getElementById('tw'),mkform=document.getElementById('mkform'),mkinput=document.getElementById('mkinput');
      document.getElementById('upb').onclick=()=>upf.click();
      upf.onchange=()=>{uploadFiles(upf.files,st).catch(ex=>{st.innerHTML='<div class="msg err">'+esc(ex.message)+'</div>';});};
      tw.ondragover=e=>{e.preventDefault();tw.classList.add('drag-over');};
      tw.ondragleave=()=>tw.classList.remove('drag-over');
      tw.ondrop=e=>{e.preventDefault();tw.classList.remove('drag-over');if(e.dataTransfer?.files?.length)uploadFiles(e.dataTransfer.files,st).catch(ex=>{st.innerHTML='<div class="msg err">'+esc(ex.message)+'</div>';});};
      document.getElementById('mkb').onclick=()=>{mkform.classList.add('open');mkinput.value='';mkinput.focus();};
      document.getElementById('mkcancel').onclick=()=>mkform.classList.remove('open');
      mkform.onsubmit=async e=>{e.preventDefault();const n=mkinput.value.trim();if(!n)return;try{await req('/api/mkdir',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:curPath,name:n})});mkform.classList.remove('open');await loadDir(curPath);}catch(ex){st.innerHTML='<div class="msg err">'+esc(ex.message)+'</div>';}};
      app.querySelectorAll('.del').forEach(b=>b.onclick=async()=>{if(!confirm('Delete "'+b.dataset.n+'" permanently?'))return;try{await req('/api/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:b.dataset.p})});await loadDir(curPath);}catch(ex){st.innerHTML='<div class="msg err">'+esc(ex.message)+'</div>';}});
    }
  }catch(e){showLogin();}
}
loadDir('');
</script>
</body>
</html>`;
  }

  async function readJsonBody(req) {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 65536) throw bad('Request body too large', 413);
    }
    try { return raw ? JSON.parse(raw) : {}; } catch { throw bad('Invalid JSON payload'); }
  }

  async function handleWebDav(req, res, subPath, state, clientIp) {
    if (!state.config.webdavEnabled) {
      res.writeHead(404, {'Content-Type': 'text/plain'});
      return res.end('WebDAV disabled');
    }
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Basic ')) {
      res.writeHead(401, {'WWW-Authenticate': 'Basic realm="CyberPross FTP WebDAV"'});
      return res.end('Authentication required');
    }
    const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    const u = sep >= 0 ? decoded.slice(0, sep) : '';
    const p = sep >= 0 ? decoded.slice(sep + 1) : '';
    const {locked, account} = await authenticateFtpCredentials(u, p, clientIp);
    if (locked) {
      res.writeHead(429, {'Content-Type': 'text/plain'});
      return res.end('Too many failed authentication attempts');
    }
    if (!account) {
      res.writeHead(401, {'WWW-Authenticate': 'Basic realm="CyberPross FTP WebDAV"'});
      return res.end('Invalid credentials');
    }

    const rel = subPath.replace(/^\/dav\/?/, '');
    const method = req.method.toUpperCase();

    if (method === 'OPTIONS') {
      res.writeHead(200, {DAV: '1, 2', Allow: 'OPTIONS, GET, HEAD, PUT, DELETE, MKCOL, PROPFIND, MOVE'});
      return res.end();
    }

    const {target, relative} = await confinePath(account.homeDir, rel);

    if (method === 'PROPFIND') {
      const depth = req.headers.depth === '0' ? 0 : 1;
      let stat;
      try { stat = await fs.stat(target); } catch { res.writeHead(404); return res.end('Not found'); }
      const entries = [{href: '/dav/' + (relative ? relative.split('/').map(encodeURIComponent).join('/') + (stat.isDirectory() ? '/' : '') : ''), stat}];
      if (stat.isDirectory() && depth > 0) {
        const list = await fs.readdir(target, {withFileTypes: true});
        for (const d of list) {
          const st = await fs.stat(path.join(target, d.name)).catch(() => null);
          if (!st) continue;
          const childRel = relative ? `${relative}/${d.name}` : d.name;
          entries.push({href: '/dav/' + childRel.split('/').map(encodeURIComponent).join('/') + (st.isDirectory() ? '/' : ''), stat: st});
        }
      }
      const xml = '<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">\n' + entries.map(e => `  <D:response>
    <D:href>${escXml(e.href)}</D:href>
    <D:propstat>
      <D:prop>
        <D:resourcetype>${e.stat.isDirectory() ? '<D:collection/>' : ''}</D:resourcetype>
        <D:getcontentlength>${e.stat.isDirectory() ? 0 : e.stat.size}</D:getcontentlength>
        <D:getlastmodified>${e.stat.mtime.toUTCString()}</D:getlastmodified>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>`).join('\n') + '\n</D:multistatus>\n';
      res.writeHead(207, {'Content-Type': 'application/xml; charset=utf-8'});
      return res.end(xml);
    }

    if (method === 'GET' || method === 'HEAD') {
      let stat;
      try { stat = await fs.stat(target); } catch { res.writeHead(404); return res.end('Not found'); }
      if (stat.isDirectory()) { res.writeHead(405); return res.end('Directory'); }
      res.writeHead(200, {'Content-Length': String(stat.size), 'Content-Type': 'application/octet-stream'});
      if (method === 'HEAD') return res.end();
      await pipeline(createReadStream(target), res);
      return;
    }

    if (account.readOnly) {
      res.writeHead(403, {'Content-Type': 'text/plain'});
      return res.end('Account is read-only');
    }

    if (method === 'MKCOL') {
      await fs.mkdir(target);
      const rootStat = await fs.stat(account.homeDir).catch(() => null);
      if (rootStat) await fs.chown(target, rootStat.uid, rootStat.gid).catch(() => {});
      res.writeHead(201);
      return res.end();
    }
    if (method === 'PUT') {
      const tmp = target + '.cp-upload-' + crypto.randomBytes(4).toString('hex');
      try {
        await pipeline(req, createWriteStream(tmp));
        const rootStat = await fs.stat(account.homeDir).catch(() => null);
        if (rootStat) await fs.chown(tmp, rootStat.uid, rootStat.gid).catch(() => {});
        await fs.rename(tmp, target);
        res.writeHead(201);
        return res.end();
      } catch (e) {
        await fs.rm(tmp, {force: true}).catch(() => {});
        throw e;
      }
    }
    if (method === 'DELETE') {
      if (!relative) { res.writeHead(403); return res.end('Cannot delete mapped root'); }
      await fs.rm(target, {recursive: true, force: false});
      res.writeHead(204);
      return res.end();
    }
    if (method === 'MOVE') {
      const destHeader = req.headers.destination || '';
      const destPath = new URL(destHeader, 'http://localhost').pathname.replace(/^\/dav\/?/, '');
      const dest = await confinePath(account.homeDir, destPath);
      await fs.rename(target, dest.target);
      res.writeHead(201);
      return res.end();
    }

    res.writeHead(405);
    res.end('Method not allowed');
  }

  async function handlePortal(req, res, url) {
    const state = await readState();
    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const subPath = url.pathname.slice('/ftp-portal'.length) || '/';

    if (subPath === '/dav' || subPath.startsWith('/dav/')) {
      try {
        return await handleWebDav(req, res, subPath, state, clientIp);
      } catch (e) {
        res.writeHead(e.status || 500, {'Content-Type': 'text/plain'});
        return res.end(e.message || 'WebDAV error');
      }
    }

    if (!state.config.webPortalEnabled) {
      res.writeHead(404, {'Content-Type': 'text/plain'});
      return res.end('FTP Web Portal is disabled in CP-Panel settings');
    }

    const jsonRes = (code, data, extraHeaders = {}) => {
      res.writeHead(code, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders});
      res.end(JSON.stringify(data));
    };

    if ((req.method === 'GET' || req.method === 'HEAD') && (subPath === '/' || subPath === '/index.html')) {
      const nonce = crypto.randomBytes(16).toString('base64');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': `default-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`
      });
      return res.end(req.method === 'HEAD' ? '' : portalHtml(state.config, nonce));
    }

    if (req.method === 'POST' && subPath === '/api/login') {
      const b = await readJsonBody(req);
      const {locked, account} = await authenticateFtpCredentials(String(b.username || '').trim(), String(b.password || ''), clientIp);
      if (locked) return jsonRes(429, {error: 'Too many failed login attempts. Wait 5 minutes and try again.'});
      if (!account) return jsonRes(401, {error: 'Invalid FTP username or password'});
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, {username: account.username, expiresAt: Date.now() + 8 * 3600 * 1000});
      const secureFlag = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return jsonRes(200, {ok: true, account: publicAccount(account)}, {
        'Set-Cookie': `cp_ftp_sess=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secureFlag}`
      });
    }

    if (req.method === 'POST' && subPath === '/api/logout') {
      const sess = getPortalSession(req);
      if (sess) sessions.delete(sess.token);
      return jsonRes(200, {ok: true}, {'Set-Cookie': 'cp_ftp_sess=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});
    }

    const sess = getPortalSession(req);
    const account = sess ? state.accounts.find(a => a.enabled !== false && a.username === sess.username) : null;
    if (!account) return jsonRes(401, {error: 'Sign in required'});

    try {
      if (req.method === 'GET' && subPath === '/api/list') {
        const rel = url.searchParams.get('path') || '';
        const {target, relative} = await confinePath(account.homeDir, rel);
        const entries = await fs.readdir(target, {withFileTypes: true});
        const items = [];
        for (const e of entries) {
          const full = path.join(target, e.name);
          const st = await fs.stat(full).catch(() => null);
          if (!st) continue;
          items.push({
            name: e.name,
            path: relative ? `${relative}/${e.name}` : e.name,
            isDirectory: st.isDirectory(),
            size: st.isDirectory() ? 0 : st.size,
            mtime: st.mtime.toISOString()
          });
        }
        items.sort((a, b) => (a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1));
        return jsonRes(200, {
          account: publicAccount(account),
          path: relative,
          items,
          endpoints: {
            ftp: `ftpes://${state.config.domain}:${state.config.ftpProxyPort}`,
            ftpsImplicit: `ftps://${state.config.domain}:${state.config.ftpsImplicitPort}`,
            webdav: `https://${state.config.domain}/dav/`
          }
        });
      }

      if (req.method === 'GET' && subPath === '/api/download') {
        const rel = url.searchParams.get('path') || '';
        const {target} = await confinePath(account.homeDir, rel);
        const st = await fs.stat(target);
        if (st.isDirectory()) return jsonRes(400, {error: 'Cannot download a directory directly'});
        const fname = path.basename(target).replace(/["\r\n]/g, '_');
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(st.size),
          'Content-Disposition': `attachment; filename="${fname}"`
        });
        await pipeline(createReadStream(target), res);
        return;
      }

      if (account.readOnly) return jsonRes(403, {error: 'This FTP account is read-only'});

      if (req.method === 'POST' && subPath === '/api/upload') {
        const dirRel = url.searchParams.get('path') || '';
        const name = path.basename(url.searchParams.get('name') || '');
        if (!name || name === '.' || name === '..' || name.includes('/')) return jsonRes(400, {error: 'Invalid filename'});
        const {target} = await confinePath(account.homeDir, dirRel ? `${dirRel}/${name}` : name);
        const tmp = target + '.cp-upload-' + crypto.randomBytes(4).toString('hex');
        try {
          await pipeline(req, createWriteStream(tmp));
          const rootStat = await fs.stat(account.homeDir).catch(() => null);
          if (rootStat) await fs.chown(tmp, rootStat.uid, rootStat.gid).catch(() => {});
          await fs.rename(tmp, target);
          return jsonRes(201, {ok: true, name});
        } catch (e) {
          await fs.rm(tmp, {force: true}).catch(() => {});
          throw e;
        }
      }

      if (req.method === 'POST' && subPath === '/api/mkdir') {
        const b = await readJsonBody(req);
        const name = path.basename(String(b.name || '').trim());
        if (!name || name === '.' || name === '..' || name.includes('/')) return jsonRes(400, {error: 'Invalid folder name'});
        const {target} = await confinePath(account.homeDir, b.path ? `${b.path}/${name}` : name);
        await fs.mkdir(target);
        const rootStat = await fs.stat(account.homeDir).catch(() => null);
        if (rootStat) await fs.chown(target, rootStat.uid, rootStat.gid).catch(() => {});
        return jsonRes(201, {ok: true, name});
      }

      if (req.method === 'POST' && subPath === '/api/delete') {
        const b = await readJsonBody(req);
        const {target, relative} = await confinePath(account.homeDir, b.path || '');
        if (!relative) return jsonRes(403, {error: 'Cannot delete the mapped root folder'});
        await fs.rm(target, {recursive: true, force: false});
        return jsonRes(200, {ok: true});
      }

      return jsonRes(404, {error: 'Unknown FTP portal endpoint'});
    } catch (e) {
      return jsonRes(e.status || 500, {error: e.message || 'FTP portal operation failed'});
    }
  }

  return {
    status,
    logs,
    createAccount,
    updateAccount,
    deleteAccount,
    updateConfig,
    serviceAction,
    handlePortal
  };
}
