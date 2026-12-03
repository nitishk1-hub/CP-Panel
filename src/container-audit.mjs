import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const exec = promisify(execFile);

const SENSITIVE_MOUNT_RE = /^(\/$|\/etc(\/|$)|\/root(\/|$)|\/home(\/|$)|\/var\/lib\/server-panel(\/|$)|\/var\/run\/docker\.sock$)/;

function isLoopbackOrDockerPeer(peer) {
  const clean = String(peer || '').replace(/^\[::ffff:/, '').replace(/^\[/, '').replace(/\]:\d+$/, '').replace(/:\d+$/, '');
  if (!clean || clean === '*' || clean === '0.0.0.0' || clean === '::') return true;
  if (clean.startsWith('127.') || clean === '::1') return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(clean)) return true;
  return false;
}

export function parseSsEstablished(stdout = '') {
  const out = [];
  for (const raw of String(stdout || '').split('\n')) {
    const line = raw.trim();
    if (!line || /^(Netid|State)\b/i.test(line)) continue;
    const cols = line.split(/\s+/);
    if (cols.length < 5) continue;
    const proto = cols[0];
    // Handle both "Netid State Recv-Q Send-Q Local Peer" and "Netid Recv-Q Send-Q Local Peer"
    const hasState = !/^\d+$/.test(cols[1]);
    const local = hasState ? cols[4] : cols[3];
    const peer = hasState ? cols[5] : cols[4];
    if (!local || !peer) continue;
    const procMatch = line.match(/users:\(\("([^"]+)"/);
    if (isLoopbackOrDockerPeer(peer)) continue;
    const displayPeer = peer.replace(/^\[::ffff:([0-9.]+)\]:(\d+)$/, '$1:$2');
    out.push({
      proto,
      local,
      peer: displayPeer,
      process: procMatch ? procMatch[1] : ''
    });
  }
  return out;
}

export async function auditContainerIsolation({runExec = exec} = {}) {
  const checkedAt = new Date().toISOString();
  let ids = [];
  try {
    const ps = await runExec('docker', ['ps', '-q'], {timeout: 5000});
    ids = ps.stdout.split('\n').map(s => s.trim()).filter(Boolean);
  } catch (err) {
    return {
      available: false,
      checkedAt,
      error: err.message || 'Docker unavailable',
      containers: [],
      summary: {total: 0, airgapped: 0, hardened: 0, elevated: 0, withOutbound: 0, totalExternalSockets: 0}
    };
  }

  if (!ids.length) {
    return {
      available: true,
      checkedAt,
      containers: [],
      summary: {total: 0, airgapped: 0, hardened: 0, elevated: 0, withOutbound: 0, totalExternalSockets: 0}
    };
  }

  const insp = await runExec('docker', ['inspect', ...ids], {timeout: 8000, maxBuffer: 16 * 1024 * 1024});
  const inspected = JSON.parse(insp.stdout || '[]');

  // Inspect referenced networks to determine internal (air-gapped) status
  const netNames = new Set();
  for (const c of inspected) {
    for (const n of Object.keys(c.NetworkSettings?.Networks || {})) netNames.add(n);
  }
  const networkMap = new Map();
  if (netNames.size) {
    try {
      const ni = await runExec('docker', ['network', 'inspect', ...netNames], {timeout: 6000, maxBuffer: 8 * 1024 * 1024});
      for (const n of JSON.parse(ni.stdout || '[]')) {
        networkMap.set(n.Name, {internal: Boolean(n.Internal), driver: n.Driver || ''});
      }
    } catch {}
  }

  const containers = [];
  for (const c of inspected) {
    const name = String(c.Name || '').replace(/^\//, '');
    const image = c.Config?.Image || '';
    const user = String(c.Config?.User || '').trim();
    const isRoot = !user || user === '0' || user === 'root' || user.startsWith('0:');
    const privileged = Boolean(c.HostConfig?.Privileged);
    const capDropAll = Array.isArray(c.HostConfig?.CapDrop) && c.HostConfig.CapDrop.some(x => String(x).toUpperCase() === 'ALL');
    const noNewPrivileges = Array.isArray(c.HostConfig?.SecurityOpt) && c.HostConfig.SecurityOpt.some(x => String(x).includes('no-new-privileges'));
    const netMode = c.HostConfig?.NetworkMode || '';
    const hostNetwork = netMode === 'host';

    const mounts = (c.Mounts || []).map(m => {
      const source = String(m.Source || '');
      const destination = String(m.Destination || '');
      const rw = Boolean(m.RW);
      const isDockerSock = source.includes('docker.sock') || destination.includes('docker.sock');
      const sensitive = isDockerSock || (m.Type === 'bind' && SENSITIVE_MOUNT_RE.test(source));
      return {type: m.Type || 'bind', source, destination, rw, isDockerSock, sensitive};
    });
    const dockerSocketMounted = mounts.some(m => m.isDockerSock);

    const networks = Object.entries(c.NetworkSettings?.Networks || {}).map(([netName, cfg]) => ({
      name: netName,
      ip: cfg?.IPAddress || '',
      internal: Boolean(networkMap.get(netName)?.internal)
    }));
    const airgapped = !hostNetwork && networks.length > 0 && networks.every(n => n.internal);

    let outbound = [];
    const pid = Number(c.State?.Pid || 0);
    if (pid > 0 && !hostNetwork) {
      try {
        const ss = await runExec('nsenter', ['-t', String(pid), '-n', 'ss', '-tunap', 'state', 'established'], {timeout: 3000});
        outbound = parseSsEstablished(ss.stdout);
      } catch {}
    }

    const notes = [];
    if (airgapped) notes.push('Air-gapped internal network (0 internet egress)');
    if (privileged) notes.push('Privileged container');
    if (dockerSocketMounted) notes.push('Docker socket mounted');
    if (hostNetwork) notes.push('Shared host network namespace');
    if (capDropAll && noNewPrivileges && !isRoot) notes.push('Hardened (non-root, CapDrop=ALL, no-new-privileges)');
    if (outbound.length) notes.push(`${outbound.length} active external socket(s)`);

    let risk = 'standard';
    if (privileged || dockerSocketMounted) risk = 'elevated';
    else if (airgapped && !isRoot) risk = 'airgapped';
    else if (capDropAll && noNewPrivileges && !isRoot && !hostNetwork) risk = 'hardened';
    else if (outbound.length > 0 || hostNetwork) risk = 'review';

    containers.push({
      id: String(c.Id || '').slice(0, 12),
      name,
      image,
      pid,
      user: user || 'root (default)',
      isRoot,
      privileged,
      capDropAll,
      noNewPrivileges,
      dockerSocketMounted,
      hostNetwork,
      airgapped,
      networks,
      mounts: mounts.filter(m => m.type === 'bind'),
      volumeCount: mounts.filter(m => m.type === 'volume').length,
      outbound,
      risk,
      notes
    });
  }

  containers.sort((a, b) => {
    const order = {elevated: 0, review: 1, standard: 2, hardened: 3, airgapped: 4};
    return (order[a.risk] ?? 2) - (order[b.risk] ?? 2) || a.name.localeCompare(b.name);
  });

  return {
    available: true,
    checkedAt,
    containers,
    summary: {
      total: containers.length,
      airgapped: containers.filter(c => c.airgapped).length,
      hardened: containers.filter(c => c.risk === 'hardened' || c.risk === 'airgapped').length,
      elevated: containers.filter(c => c.risk === 'elevated').length,
      withOutbound: containers.filter(c => c.outbound.length > 0).length,
      totalExternalSockets: containers.reduce((n, c) => n + c.outbound.length, 0)
    }
  };
}
