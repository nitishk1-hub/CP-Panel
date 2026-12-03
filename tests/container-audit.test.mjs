import test from 'node:test';
import assert from 'node:assert/strict';
import {auditContainerIsolation, parseSsEstablished} from '../src/container-audit.mjs';

test('parseSsEstablished extracts only external outbound peers and ignores loopback/docker bridges', () => {
  const sample = [
    'Netid State Recv-Q Send-Q Local Address:Port Peer Address:Port Process',
    'tcp ESTAB 0 0 127.0.0.1:45120 127.0.0.1:8096 users:(("jellyfin",pid=100,fd=12))',
    'tcp ESTAB 0 0 172.18.0.2:41234 172.18.0.1:5432 users:(("app",pid=101,fd=14))',
    'udp ESTAB 0 0 [::ffff:172.18.0.2]:51898 [::ffff:149.50.213.101]:5001 users:(("proxy",pid=102,fd=9))',
    'tcp ESTAB 0 0 172.18.0.2:55000 142.132.246.51:443 users:(("proxy",pid=102,fd=11))'
  ].join('\n');
  const parsed = parseSsEstablished(sample);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].proto, 'udp');
  assert.match(parsed[0].peer, /149\.50\.213\.101:5001/);
  assert.equal(parsed[1].peer, '142.132.246.51:443');
});

test('auditContainerIsolation classifies air-gapped, elevated, and active-outbound containers', async () => {
  const res = await auditContainerIsolation({
    runExec: async (cmd, args) => {
      if (cmd === 'docker' && args[0] === 'ps') return {stdout: 'aaa111\nbbb222\n'};
      if (cmd === 'docker' && args[0] === 'inspect') {
        return {
          stdout: JSON.stringify([
            {
              Id: 'aaa111000000',
              Name: '/jellyfin',
              Config: {Image: 'jellyfin/jellyfin:latest', User: '1000:1000'},
              HostConfig: {Privileged: false, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges:true'], NetworkMode: 'jf_net'},
              Mounts: [{Type: 'bind', Source: '/mnt/Main1/Media/Movies', Destination: '/media/movies', RW: false}],
              NetworkSettings: {Networks: {jf_net: {IPAddress: '172.23.0.10'}}},
              State: {Pid: 5001}
            },
            {
              Id: 'bbb222000000',
              Name: '/runner',
              Config: {Image: 'gitea/act_runner:latest', User: ''},
              HostConfig: {Privileged: false, CapDrop: null, SecurityOpt: null, NetworkMode: 'bridge'},
              Mounts: [{Type: 'bind', Source: '/var/run/docker.sock', Destination: '/var/run/docker.sock', RW: true}],
              NetworkSettings: {Networks: {bridge: {IPAddress: '172.17.0.5'}}},
              State: {Pid: 5002}
            }
          ])
        };
      }
      if (cmd === 'docker' && args[0] === 'network') {
        return {
          stdout: JSON.stringify([
            {Name: 'jf_net', Internal: true, Driver: 'bridge'},
            {Name: 'bridge', Internal: false, Driver: 'bridge'}
          ])
        };
      }
      if (cmd === 'nsenter' && args.includes('5001')) return {stdout: 'Netid State Recv-Q Send-Q Local Peer\n'};
      if (cmd === 'nsenter' && args.includes('5002')) return {stdout: 'tcp ESTAB 0 0 172.17.0.5:50000 1.1.1.1:443 users:(("act",pid=5002,fd=5))\n'};
      throw new Error('unexpected cmd');
    }
  });
  assert.equal(res.available, true);
  assert.equal(res.summary.total, 2);
  assert.equal(res.summary.airgapped, 1);
  assert.equal(res.summary.elevated, 1);
  assert.equal(res.summary.withOutbound, 1);
  const jf = res.containers.find(c => c.name === 'jellyfin');
  assert.equal(jf.risk, 'airgapped');
  assert.equal(jf.airgapped, true);
  assert.equal(jf.outbound.length, 0);
  const runner = res.containers.find(c => c.name === 'runner');
  assert.equal(runner.risk, 'elevated');
  assert.equal(runner.dockerSocketMounted, true);
});
