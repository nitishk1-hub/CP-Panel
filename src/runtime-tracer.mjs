import fs from 'node:fs/promises';
import path from 'node:path';

const GO_FRAMEWORKS = [
  ['github.com/gin-gonic/gin', 'Gin'],
  ['github.com/gofiber/fiber', 'Fiber'],
  ['github.com/labstack/echo', 'Echo'],
  ['github.com/go-chi/chi', 'Chi'],
  ['github.com/gorilla/mux', 'Gorilla Mux'],
  ['google.golang.org/grpc', 'gRPC'],
  ['github.com/pocketbase/pocketbase', 'PocketBase'],
  ['code.gitea.io/gitea', 'Gitea'],
  ['github.com/caddyserver/caddy', 'Caddy']
];

const RUST_FRAMEWORKS = [
  ['axum', 'Axum'],
  ['actix-web', 'Actix Web'],
  ['rocket', 'Rocket'],
  ['warp', 'Warp'],
  ['tonic', 'Tonic (gRPC)'],
  ['poem', 'Poem'],
  ['salvo', 'Salvo'],
  ['tide', 'Tide'],
  ['hyper', 'Hyper'],
  ['tokio', 'Tokio']
];

const KNOWN_GO_BINARIES = new Map([
  ['gitea', {name: 'Gitea', framework: 'Go Web Server'}],
  ['forgejo', {name: 'Forgejo', framework: 'Go Web Server'}],
  ['registry', {name: 'Docker Registry', framework: 'OCI Distribution (Go)'}],
  ['caddy', {name: 'Caddy', framework: 'Go HTTP Server'}],
  ['traefik', {name: 'Traefik', framework: 'Go Edge Router'}],
  ['pocketbase', {name: 'PocketBase', framework: 'Go Backend'}],
  ['minio', {name: 'MinIO', framework: 'Go Object Storage'}],
  ['prometheus', {name: 'Prometheus', framework: 'Go Metrics Engine'}],
  ['grafana', {name: 'Grafana', framework: 'Go Observability'}],
  ['grafana-server', {name: 'Grafana', framework: 'Go Observability'}],
  ['cloudflared', {name: 'Cloudflare Tunnel', framework: 'Go Ingress Connector'}],
  ['dockerd', {name: 'Docker Daemon', framework: 'Go Engine'}],
  ['containerd', {name: 'containerd', framework: 'Go Runtime'}],
  ['syncthing', {name: 'Syncthing', framework: 'Go Sync Engine'}],
  ['ollama', {name: 'Ollama', framework: 'Go LLM Runtime'}],
  ['headscale', {name: 'Headscale', framework: 'Go Control Server'}],
  ['nats-server', {name: 'NATS', framework: 'Go Messaging'}]
]);

const KNOWN_RUST_BINARIES = new Map([
  ['vaultwarden', {name: 'Vaultwarden', framework: 'Rocket (Rust)'}],
  ['meilisearch', {name: 'Meilisearch', framework: 'Actix Web (Rust)'}],
  ['qdrant', {name: 'Qdrant', framework: 'Actix / Tonic (Rust)'}],
  ['surreal', {name: 'SurrealDB', framework: 'Tokio / Axum (Rust)'}],
  ['vector', {name: 'Vector', framework: 'Tokio (Rust)'}],
  ['deno', {name: 'Deno', framework: 'Rust / V8'}],
  ['ruff', {name: 'Ruff', framework: 'Rust'}],
  ['garage', {name: 'Garage', framework: 'Rust Object Storage'}]
]);

const IGNORED_PROCESS_NAMES = new Set([
  'language_server', 'antigravity', 'systemd', 'systemd-resolved', 'sshd',
  'cupsd', 'avahi-daemon', 'dnsmasq', 'chrome', 'code', 'docker-proxy',
  'containerd', 'dockerd', 'cloudflared', 'node', 'python3', 'python',
  'nginx', 'openresty', 'postgres', 'mysqld', 'mariadbd', 'redis-server'
]);

export function parseGoMod(text) {
  if (!text || typeof text !== 'string') return null;
  const modMatch = text.match(/^\s*module\s+(\S+)/m);
  const verMatch = text.match(/^\s*go\s+(\d+\.\d+(?:\.\d+)?)/m);
  const frameworks = GO_FRAMEWORKS.filter(([pkg]) => text.includes(pkg)).map(([, label]) => label);
  return {
    module: modMatch ? modMatch[1].trim() : null,
    goVersion: verMatch ? verMatch[1].trim() : null,
    frameworks,
    framework: frameworks[0] || 'net/http'
  };
}

export function parseCargoToml(text) {
  if (!text || typeof text !== 'string') return null;
  const pkgSection = text.match(/\[package\]([\s\S]*?)(?:\n\[|$)/)?.[1] || text;
  const nameMatch = pkgSection.match(/^\s*name\s*=\s*["']([^"']+)["']/m);
  const verMatch = pkgSection.match(/^\s*version\s*=\s*["']([^"']+)["']/m);
  const editionMatch = pkgSection.match(/^\s*edition\s*=\s*["']([^"']+)["']/m);
  const frameworks = RUST_FRAMEWORKS.filter(([crate]) =>
    new RegExp(`(?:^|\\s|["'])${crate.replace('-', '[-_]')}(?:["']|\\s*=|\\s*\\.)`, 'm').test(text)
  ).map(([, label]) => label);
  return {
    crate: nameMatch ? nameMatch[1].trim() : null,
    version: verMatch ? verMatch[1].trim() : null,
    edition: editionMatch ? editionMatch[1].trim() : null,
    frameworks,
    framework: frameworks[0] || 'Rust Native'
  };
}

export function detectBinaryLanguageFromBuffer(buf, binaryName = '') {
  const base = path.basename(String(binaryName || '')).toLowerCase();
  if (KNOWN_GO_BINARIES.has(base)) {
    const info = KNOWN_GO_BINARIES.get(base);
    return {language: 'go', confidence: 'known-binary', framework: info.framework, label: info.name};
  }
  if (KNOWN_RUST_BINARIES.has(base)) {
    const info = KNOWN_RUST_BINARIES.get(base);
    return {language: 'rust', confidence: 'known-binary', framework: info.framework, label: info.name};
  }
  if (!buf || !Buffer.isBuffer(buf) || buf.length < 4) return null;
  // ELF magic check (\x7fELF)
  if (buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) return null;
  const latin = buf.toString('latin1');
  if (latin.includes('\xff Go buildinf:') || latin.includes('.note.go.buildid') || latin.includes('go.buildid') || /go1\.\d{1,2}\.\d{1,2}/.test(latin)) {
    const ver = latin.match(/go(1\.\d{1,2}(?:\.\d{1,2})?)/)?.[1] || null;
    return {language: 'go', confidence: 'elf-marker', goVersion: ver, framework: ver ? `Go ${ver} Binary` : 'Go Compiled Binary'};
  }
  if (latin.includes('rust_begin_unwind') || latin.includes('rustc/') || latin.includes('/rustc/') || latin.includes('core::panicking') || latin.includes('.cargo/registry')) {
    const ver = latin.match(/rustc\/(\d+\.\d+\.\d+)/)?.[1] || null;
    return {language: 'rust', confidence: 'elf-marker', rustVersion: ver, framework: ver ? `Rust ${ver} Binary` : 'Rust Compiled Binary'};
  }
  return null;
}

export async function inspectBinaryLanguage(filePath, binaryName = '') {
  const base = path.basename(String(binaryName || filePath || '')).toLowerCase();
  if (KNOWN_GO_BINARIES.has(base)) {
    const info = KNOWN_GO_BINARIES.get(base);
    return {language: 'go', confidence: 'known-binary', framework: info.framework, label: info.name};
  }
  if (KNOWN_RUST_BINARIES.has(base)) {
    const info = KNOWN_RUST_BINARIES.get(base);
    return {language: 'rust', confidence: 'known-binary', framework: info.framework, label: info.name};
  }
  if (!filePath || typeof filePath !== 'string') return null;
  let fh;
  try {
    fh = await fs.open(filePath, 'r');
    const st = await fh.stat();
    if (!st.isFile() || st.size < 64) return null;
    const headLen = Math.min(st.size, 262144);
    const headBuf = Buffer.allocUnsafe(headLen);
    await fh.read(headBuf, 0, headLen, 0);
    const headHit = detectBinaryLanguageFromBuffer(headBuf, base);
    if (headHit) return headHit;
    if (st.size > headLen) {
      // Check tail section table & rodata strings where rustc/go symbols often reside
      const tailLen = Math.min(st.size - headLen, 524288);
      const tailBuf = Buffer.allocUnsafe(tailLen);
      await fh.read(tailBuf, 0, tailLen, st.size - tailLen);
      const combined = Buffer.concat([headBuf.subarray(0, 16), tailBuf]);
      const tailHit = detectBinaryLanguageFromBuffer(combined, base);
      if (tailHit) return tailHit;
    }
    return null;
  } catch {
    return null;
  } finally {
    await fh?.close().catch(() => {});
  }
}

export async function detectStackFromDirectory(dir) {
  if (!dir) return null;
  try {
    const entries = await fs.readdir(dir).catch(() => []);
    if (!entries.length) return null;

    const hasGo = entries.some(f => ['go.mod', 'go.sum', 'main.go'].includes(f));
    const hasRust = entries.some(f => ['Cargo.toml', 'Cargo.lock'].includes(f));
    const hasPython = entries.some(f => ['requirements.txt', 'pyproject.toml', 'Pipfile', 'setup.py', 'app.py', 'main.py', 'wsgi.py'].includes(f));
    const hasNode = entries.includes('package.json');
    let hasFrontend = false;
    let frontendInfo = '';

    if (entries.includes('frontend') || entries.includes('client') || entries.includes('web')) {
      const sub = entries.includes('frontend') ? 'frontend' : entries.includes('client') ? 'client' : 'web';
      const subEntries = await fs.readdir(path.join(dir, sub)).catch(() => []);
      if (subEntries.includes('package.json') || subEntries.includes('vite.config.ts') || subEntries.includes('vite.config.js') || subEntries.includes('vite.config.mjs')) {
        hasFrontend = true;
        frontendInfo = `Node.js / Vite Frontend (${sub}/)`;
      }
    }

    if (hasRust) {
      const cargoText = await fs.readFile(path.join(dir, 'Cargo.toml'), 'utf8').catch(() => '');
      const meta = parseCargoToml(cargoText) || {};
      const fw = meta.framework || 'Rust Native';
      if (hasFrontend) {
        return {
          type: 'Hybrid (Rust + Frontend)',
          language: 'rust',
          category: 'Hybrid (Rust Backend + Frontend)',
          backend: `Rust (${fw}${meta.edition ? `, edition ${meta.edition}` : ''})`,
          frontend: frontendInfo,
          crate: meta.crate || path.basename(dir),
          framework: fw,
          workingDirectory: dir,
          role: 'Rust backend service paired with web frontend'
        };
      }
      return {
        type: 'Rust Application',
        language: 'rust',
        category: 'Rust Web Application',
        backend: `Rust (${fw}${meta.edition ? `, edition ${meta.edition}` : ''})`,
        crate: meta.crate || path.basename(dir),
        framework: fw,
        workingDirectory: dir,
        role: 'Rust compiled application server'
      };
    }

    if (hasGo) {
      const modText = await fs.readFile(path.join(dir, 'go.mod'), 'utf8').catch(() => '');
      const meta = parseGoMod(modText) || {};
      const fw = meta.framework || 'net/http';
      if (hasFrontend) {
        return {
          type: 'Hybrid (Go + Frontend)',
          language: 'go',
          category: 'Hybrid (Go Backend + Frontend)',
          backend: `Go${meta.goVersion ? ' ' + meta.goVersion : ''} (${fw})`,
          frontend: frontendInfo,
          module: meta.module || path.basename(dir),
          framework: fw,
          workingDirectory: dir,
          role: 'Go backend service paired with web frontend'
        };
      }
      return {
        type: 'Go Application',
        language: 'go',
        category: 'Go Web Application',
        backend: `Go${meta.goVersion ? ' ' + meta.goVersion : ''} (${fw})`,
        module: meta.module || path.basename(dir),
        framework: fw,
        workingDirectory: dir,
        role: 'Go compiled application server'
      };
    }

    if (hasPython && (hasFrontend || hasNode)) {
      return {
        type: 'Hybrid (Python + React)',
        language: 'python',
        category: 'Hybrid (Python Backend + Frontend)',
        backend: 'Python (Flask / Gunicorn / eventlet, app.py, .venv)',
        frontend: frontendInfo || 'Node.js / React Frontend',
        dist: hasFrontend ? 'frontend/dist' : 'dist',
        workingDirectory: dir,
        role: 'Python backend core engine serving built React UI'
      };
    }
    if (hasPython) {
      return {
        type: 'Python (WSGI / ASGI)',
        language: 'python',
        category: 'Python Web Application',
        backend: 'Python (app.py / main.py)',
        workingDirectory: dir,
        role: 'Python backend engine'
      };
    }
    if (hasNode) {
      return {
        type: 'Node.js Application',
        language: 'node',
        category: 'Node.js Web Application',
        backend: 'Node.js runtime',
        workingDirectory: dir,
        role: 'Node.js application server'
      };
    }
    if (entries.includes('index.php') || entries.includes('composer.json')) {
      return {
        type: 'PHP Application',
        language: 'php',
        category: 'PHP Web Application',
        backend: 'PHP runtime',
        workingDirectory: dir,
        role: 'PHP application'
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function parseProcNetTcp(text, ipv6 = false) {
  if (!text || typeof text !== 'string') return [];
  const listeners = [];
  const lines = text.split('\n').slice(1);
  for (const line of lines) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 10) continue;
    // State 0A = TCP_LISTEN
    if (cols[3] !== '0A') continue;
    const [ipHex, portHex] = cols[1].split(':');
    const port = parseInt(portHex, 16);
    const inode = cols[9];
    if (!Number.isInteger(port) || port <= 0 || !inode || inode === '0') continue;
    let host = '0.0.0.0';
    if (!ipv6 && ipHex.length === 8) {
      const octets = [ipHex.slice(6, 8), ipHex.slice(4, 6), ipHex.slice(2, 4), ipHex.slice(0, 2)].map(h => parseInt(h, 16));
      host = octets.join('.');
    } else if (ipv6) {
      host = ipHex === '00000000000000000000000000000000' ? '::' : '::1';
    }
    listeners.push({host, port, inode});
  }
  return listeners;
}

function candidateProjectDirs(cwd, exePath) {
  const dirs = [];
  if (cwd && cwd !== '/' && !cwd.startsWith('/proc')) dirs.push(cwd);
  if (exePath && typeof exePath === 'string') {
    const norm = exePath.replace(/ \(deleted\)$/, '');
    const exeDir = path.dirname(norm);
    // Cargo binaries often live in <project>/target/release/<bin> or target/debug/<bin>
    const targetMatch = norm.match(/^(.+)\/target\/(?:release|debug|[^/]+\/(?:release|debug))\/[^/]+$/);
    if (targetMatch && !dirs.includes(targetMatch[1])) dirs.push(targetMatch[1]);
    // Go binaries often live in <project>/bin/<bin> or <project>/<bin>
    if (exeDir && !['/usr/bin', '/usr/local/bin', '/bin', '/sbin', '/usr/sbin', '/'].includes(exeDir)) {
      if (!dirs.includes(exeDir)) dirs.push(exeDir);
      const parent = path.dirname(exeDir);
      if (path.basename(exeDir) === 'bin' && parent !== '/' && !dirs.includes(parent)) dirs.push(parent);
    }
  }
  return dirs;
}

function choosePrimaryPort(ports) {
  if (!ports.length) return null;
  const nonSsh = ports.filter(p => p !== 22 && p !== 2222);
  return nonSsh[0] || ports[0];
}

function isExecutableRelatedToDir(cleanExe, dir, binaryInfo, language) {
  if (!dir) return false;
  if (cleanExe && (cleanExe.startsWith(dir + '/') || path.basename(cleanExe) === path.basename(dir))) return true;
  if (binaryInfo && binaryInfo.language === language) return true;
  return false;
}

let traceCache = null;
let traceStamp = 0;

export async function traceListeningApplications({
  procRoot = '/proc',
  languages = ['go', 'rust'],
  nginxRoutes = [],
  dockerContainers = [],
  fresh = false
} = {}) {
  const langSet = new Set(languages);
  const useDefaultCache = procRoot === '/proc' && languages.length === 2 && langSet.has('go') && langSet.has('rust') && !dockerContainers.length;
  if (useDefaultCache && !fresh && traceCache && Date.now() - traceStamp < 3000) {
    return attachRoutes(traceCache, nginxRoutes);
  }

  const [tcp4, tcp6] = await Promise.all([
    fs.readFile(path.join(procRoot, 'net/tcp'), 'utf8').catch(() => ''),
    fs.readFile(path.join(procRoot, 'net/tcp6'), 'utf8').catch(() => '')
  ]);
  const listeners = [...parseProcNetTcp(tcp4, false), ...parseProcNetTcp(tcp6, true)];

  const inodeMap = new Map();
  for (const l of listeners) {
    if (!inodeMap.has(l.inode)) inodeMap.set(l.inode, []);
    inodeMap.get(l.inode).push(l);
  }

  const entries = await fs.readdir(procRoot).catch(() => []);
  const pids = entries.filter(e => /^\d+$/.test(e));
  const pidListeners = new Map();

  if (inodeMap.size) {
    for (const pid of pids) {
      const fdDir = path.join(procRoot, pid, 'fd');
      const fds = await fs.readdir(fdDir).catch(() => null);
      if (!fds) continue;
      for (const fd of fds) {
        const link = await fs.readlink(path.join(fdDir, fd)).catch(() => '');
        const m = link.match(/^socket:\[(\d+)\]$/);
        if (m && inodeMap.has(m[1])) {
          if (!pidListeners.has(pid)) pidListeners.set(pid, []);
          for (const l of inodeMap.get(m[1])) {
            const list = pidListeners.get(pid);
            if (!list.some(x => x.port === l.port && x.host === l.host)) list.push(l);
          }
        }
      }
    }
  }

  const results = [];
  const seenKeys = new Set();

  for (const [pid, ports] of pidListeners.entries()) {
    const pidDir = path.join(procRoot, pid);
    const [rawCmd, exe, cwd, statusText] = await Promise.all([
      fs.readFile(path.join(pidDir, 'cmdline'), 'utf8').catch(() => ''),
      fs.readlink(path.join(pidDir, 'exe')).catch(() => null),
      fs.readlink(path.join(pidDir, 'cwd')).catch(() => null),
      fs.readFile(path.join(pidDir, 'status'), 'utf8').catch(() => '')
    ]);
    const cmdParts = rawCmd.split('\0').filter(Boolean);
    const cmdline = cmdParts.join(' ').trim();
    const cleanExe = exe ? exe.replace(/ \(deleted\)$/, '') : null;
    const binName = path.basename(cleanExe || cmdParts[0] || '');
    if (!binName || IGNORED_PROCESS_NAMES.has(binName.toLowerCase())) continue;

    const binaryInfo = await inspectBinaryLanguage(cleanExe, binName);
    let stack = null;
    let projectDir = null;
    for (const dir of candidateProjectDirs(cwd, cleanExe)) {
      const s = await detectStackFromDirectory(dir);
      if (s && langSet.has(s.language) && isExecutableRelatedToDir(cleanExe, dir, binaryInfo, s.language)) {
        stack = s;
        projectDir = dir;
        break;
      }
    }

    let resolvedBinary = binaryInfo;
    if (!stack && (!resolvedBinary || !langSet.has(resolvedBinary.language))) {
      if (/\b(?:gitea|forgejo|pocketbase|caddy|traefik)\b/i.test(cmdline) && langSet.has('go')) {
        const m = cmdline.match(/\b(gitea|forgejo|pocketbase|caddy|traefik)\b/i)[1].toLowerCase();
        const info = KNOWN_GO_BINARIES.get(m);
        resolvedBinary = {language: 'go', confidence: 'cmdline', framework: info?.framework || 'Go Server', label: info?.name || m};
      } else if (/\bregistry\s+serve\b/i.test(cmdline) && langSet.has('go')) {
        resolvedBinary = {language: 'go', confidence: 'cmdline', framework: 'OCI Distribution (Go)', label: 'Docker Registry'};
      } else if (/\b(?:vaultwarden|meilisearch|qdrant|surreal)\b/i.test(cmdline) && langSet.has('rust')) {
        const m = cmdline.match(/\b(vaultwarden|meilisearch|qdrant|surreal)\b/i)[1].toLowerCase();
        const info = KNOWN_RUST_BINARIES.get(m);
        resolvedBinary = {language: 'rust', confidence: 'cmdline', framework: info?.framework || 'Rust Server', label: info?.name || m};
      } else if (/\/target\/(?:release|debug)\//i.test(cmdline) && langSet.has('rust')) {
        resolvedBinary = {language: 'rust', confidence: 'cargo-target', framework: 'Cargo Binary (Rust)', label: binName};
      } else {
        continue;
      }
    }

    const language = stack?.language || resolvedBinary?.language;
    if (!langSet.has(language)) continue;

    const rssKb = Number(statusText.match(/^VmRSS:\s+(\d+)\s+kB/m)?.[1] || 0);
    const uniquePorts = [...new Set(ports.map(p => p.port))].sort((a, b) => a - b);
    const primaryPort = choosePrimaryPort(uniquePorts);
    const displayName = stack?.crate || stack?.module || resolvedBinary?.label || binName;
    const key = `${language}:${displayName}:${primaryPort}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    results.push({
      pid: Number(pid),
      runtimeKind: 'native',
      name: displayName,
      binary: binName,
      executable: cleanExe,
      cmdline: cmdline.slice(0, 300),
      language,
      languageLabel: language === 'go' ? 'Go' : 'Rust',
      framework: stack?.framework || resolvedBinary?.framework || (language === 'go' ? 'Go' : 'Rust'),
      detectionSource: stack ? (language === 'go' ? 'go.mod' : 'Cargo.toml') : (resolvedBinary?.confidence || 'elf'),
      workingDirectory: projectDir || cwd || null,
      ports: uniquePorts,
      primaryPort,
      listenAddresses: ports.map(p => `${p.host}:${p.port}`),
      memoryMiB: rssKb ? Number((rssKb / 1024).toFixed(1)) : null,
      stack: stack || {
        type: language === 'go' ? 'Go Application' : 'Rust Application',
        language,
        category: language === 'go' ? 'Go Web Application' : 'Rust Web Application',
        backend: resolvedBinary?.framework || (language === 'go' ? 'Go Compiled Binary' : 'Rust Compiled Binary'),
        framework: resolvedBinary?.framework || null,
        workingDirectory: projectDir || cwd || null
      }
    });
  }

  // Also trace running Docker containers built on known Go or Rust engines (whose sockets live in container netns)
  for (const c of dockerContainers || []) {
    if (c.State !== 'running') continue;
    const haystack = `${c.Names || ''} ${c.Image || ''} ${c.Command || ''}`.toLowerCase();
    let match = null;
    for (const [bin, info] of KNOWN_GO_BINARIES.entries()) {
      if (['dockerd', 'containerd', 'cloudflared'].includes(bin)) continue;
      if (new RegExp(`(?:^|[^a-z0-9])${bin}(?:[^a-z0-9]|$)`, 'i').test(haystack)) {
        match = {language: 'go', bin, ...info};
        break;
      }
    }
    if (!match) {
      for (const [bin, info] of KNOWN_RUST_BINARIES.entries()) {
        if (new RegExp(`(?:^|[^a-z0-9])${bin}(?:[^a-z0-9]|$)`, 'i').test(haystack)) {
          match = {language: 'rust', bin, ...info};
          break;
        }
      }
    }
    if (!match && /\bgolang\b/.test(haystack)) {
      match = {language: 'go', bin: c.Names || 'go-app', name: c.Names || 'Go Container', framework: 'Go Container Runtime'};
    }
    if (!match && /\brust\b/.test(haystack)) {
      match = {language: 'rust', bin: c.Names || 'rust-app', name: c.Names || 'Rust Container', framework: 'Rust Container Runtime'};
    }
    if (!match || !langSet.has(match.language)) continue;
    const hostPorts = [...String(c.Ports || '').matchAll(/(?:[\d.]+|::):(\d+)->\d+\/tcp/g)].map(m => Number(m[1])).filter(Boolean);
    const uniquePorts = [...new Set(hostPorts)].sort((a, b) => a - b);
    const primaryPort = choosePrimaryPort(uniquePorts);
    const key = `${match.language}:${c.Names || match.name}:${primaryPort || 'none'}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    results.push({
      pid: null,
      containerId: c.ID || null,
      containerName: c.Names || null,
      image: c.Image || null,
      runtimeKind: 'docker',
      name: match.name,
      binary: match.bin,
      executable: c.Image || null,
      cmdline: c.Command || '',
      language: match.language,
      languageLabel: match.language === 'go' ? 'Go' : 'Rust',
      framework: match.framework,
      detectionSource: 'docker-container',
      workingDirectory: null,
      ports: uniquePorts,
      primaryPort,
      listenAddresses: uniquePorts.map(p => `127.0.0.1:${p}`),
      memoryMiB: null,
      stack: {
        type: match.language === 'go' ? 'Go Application' : 'Rust Application',
        language: match.language,
        category: match.language === 'go' ? 'Go Web Application' : 'Rust Web Application',
        backend: match.framework,
        framework: match.framework,
        workingDirectory: null
      }
    });
  }

  results.sort((a, b) => a.language.localeCompare(b.language) || a.name.localeCompare(b.name));
  if (useDefaultCache) {
    traceCache = results;
    traceStamp = Date.now();
  }
  return attachRoutes(results, nginxRoutes);
}

function attachRoutes(items, nginxRoutes = []) {
  return items.map(item => {
    const matchedRoute = nginxRoutes.find(r => {
      if (!r.upstream) return false;
      const m = r.upstream.match(/:(\d+)/);
      return m ? item.ports.includes(Number(m[1])) : false;
    });
    return {
      ...item,
      routed: Boolean(matchedRoute),
      domain: matchedRoute?.domain || null,
      vhostFile: matchedRoute?.file || null
    };
  });
}
