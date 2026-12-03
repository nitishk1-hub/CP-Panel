import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  parseGoMod,
  parseCargoToml,
  detectBinaryLanguageFromBuffer,
  detectStackFromDirectory,
  parseProcNetTcp,
  traceListeningApplications
} from '../src/runtime-tracer.mjs';
import {createWebsites, websiteRuntimes} from '../src/websites.mjs';

test('parseGoMod and parseCargoToml extract module/crate metadata and web frameworks', () => {
  const goMeta = parseGoMod('module github.com/cyberpross/api\n\ngo 1.24.1\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.10.0\n)\n');
  assert.equal(goMeta.module, 'github.com/cyberpross/api');
  assert.equal(goMeta.goVersion, '1.24.1');
  assert.equal(goMeta.framework, 'Gin');

  const rustMeta = parseCargoToml('[package]\nname = "cp-lgb"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\naxum = "0.8"\ntokio = { version = "1", features = ["full"] }\n');
  assert.equal(rustMeta.crate, 'cp-lgb');
  assert.equal(rustMeta.edition, '2021');
  assert.equal(rustMeta.framework, 'Axum');
  assert(rustMeta.frameworks.includes('Tokio'));
});

test('detectBinaryLanguageFromBuffer identifies Go/Rust ELF markers and ignores plain C++ ELF binaries', () => {
  const goElf = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.from('... \xff Go buildinf: go1.24.0 ...', 'latin1')]);
  const goRes = detectBinaryLanguageFromBuffer(goElf, 'myservice');
  assert.equal(goRes.language, 'go');
  assert.equal(goRes.goVersion, '1.24.0');

  const rustElf = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.from('... /rustc/1.86.0/library/core rust_begin_unwind ...', 'latin1')]);
  const rustRes = detectBinaryLanguageFromBuffer(rustElf, 'cp-lgb');
  assert.equal(rustRes.language, 'rust');
  assert.equal(rustRes.rustVersion, '1.86.0');

  const cppElf = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.from('... libstdc++.so.6 llama-server ...', 'latin1')]);
  assert.equal(detectBinaryLanguageFromBuffer(cppElf, 'llama-server'), null);

  assert.equal(detectBinaryLanguageFromBuffer(null, 'gitea').language, 'go');
  assert.equal(detectBinaryLanguageFromBuffer(null, 'vaultwarden').language, 'rust');
});

test('detectStackFromDirectory detects Go, Rust, and Hybrid + Frontend projects', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'go-rust-stack-'));
  try {
    const goDir = path.join(dir, 'go-svc');
    await fs.mkdir(goDir);
    await fs.writeFile(path.join(goDir, 'go.mod'), 'module example.com/orders\n\ngo 1.24\nrequire github.com/labstack/echo/v4 v4.12.0\n');
    const goStack = await detectStackFromDirectory(goDir);
    assert.equal(goStack.language, 'go');
    assert.equal(goStack.type, 'Go Application');
    assert.equal(goStack.framework, 'Echo');

    const rustDir = path.join(dir, 'rust-web');
    await fs.mkdir(path.join(rustDir, 'frontend'), {recursive: true});
    await fs.writeFile(path.join(rustDir, 'Cargo.toml'), '[package]\nname = "portal"\nedition = "2021"\n[dependencies]\nactix-web = "4"\n');
    await fs.writeFile(path.join(rustDir, 'frontend', 'package.json'), '{"name":"ui"}');
    const rustStack = await detectStackFromDirectory(rustDir);
    assert.equal(rustStack.language, 'rust');
    assert.equal(rustStack.type, 'Hybrid (Rust + Frontend)');
    assert.equal(rustStack.framework, 'Actix Web');
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});

test('parseProcNetTcp and traceListeningApplications match Go/Rust Docker apps with Nginx routes', async () => {
  const tcpSample = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 0100007F:43F8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 98765 1 0000',
    '   1: 0100007F:1F90 00000000:0000 01 00000000:00000000 00:00000000 00000000  1000        0 11111 1 0000'
  ].join('\n');
  const parsed = parseProcNetTcp(tcpSample, false);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].host, '127.0.0.1');
  assert.equal(parsed[0].port, 17400);
  assert.equal(parsed[0].inode, '98765');

  const traced = await traceListeningApplications({
    procRoot: '/tmp/nonexistent-proc-dir',
    dockerContainers: [
      {ID: 'abc1', Names: 'gitea', Image: 'gitea/gitea:latest', State: 'running', Ports: '0.0.0.0:2222->22/tcp, 127.0.0.1:3000->3000/tcp'},
      {ID: 'abc2', Names: 'vaultwarden', Image: 'vaultwarden/server:latest', State: 'running', Ports: '127.0.0.1:8222->80/tcp'}
    ],
    nginxRoutes: [
      {domain: 'git.cyberpross.cc', upstream: 'http://127.0.0.1:3000', file: 'gitea.conf'}
    ]
  });

  assert.equal(traced.length, 2);
  const gitea = traced.find(x => x.language === 'go');
  const vw = traced.find(x => x.language === 'rust');
  assert.equal(gitea.primaryPort, 3000);
  assert.equal(gitea.routed, true);
  assert.equal(gitea.domain, 'git.cyberpross.cc');
  assert.equal(vw.primaryPort, 8222);
  assert.equal(vw.routed, false);
});

test('Go and Rust managed websites scaffold, install dependencies, and publish in isolated sandboxes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'go-rust-sites-'));
  const conf = path.join(dir, 'conf');
  const www = path.join(dir, 'www');
  await fs.mkdir(conf);
  await fs.mkdir(www);
  const engine = {kind: 'native', name: 'CyberPross native Nginx', binary: '/usr/sbin/nginx', network: 'host', confDirectory: conf, wwwDirectory: www, wwwDestination: www};
  const calls = [];
  const containers = new Map();
  const discovery = {
    engine,
    docker: true,
    host: {go: 'go version go1.24.0 linux/amd64', rustc: 'rustc 1.93.1'},
    runtimes: Object.fromEntries(Object.entries(websiteRuntimes).map(([id, r]) => [id, {...r, installed: true, id: 'sha256:' + id}]))
  };

  const service = createWebsites({
    dataDir: path.join(dir, 'data'),
    discover: async () => structuredClone(discovery),
    execute: async (file, args) => {
      calls.push([file, args]);
      if (args[0] === 'inspect') {
        const c = containers.get(args.at(-1));
        if (!c) throw new Error('missing container');
        return JSON.stringify(c);
      }
      return '';
    },
    stream: async (args, log) => {
      calls.push(['docker-stream', args]);
      if (args[0] === 'run' && args.includes('--detach')) {
        const name = args[args.indexOf('--name') + 1];
        const id = args[args.indexOf('--label') + 1].split('=')[1];
        const port = args[args.indexOf('--publish') + 1].split('::')[1];
        containers.set(name, {State: {Status: 'running'}, Labels: {'server-panel.website': id}, Ports: {[port]: [{HostIp: '127.0.0.1', HostPort: '33445'}]}});
      }
      log('ok');
    },
    readDocker: async () => ({stdout: 'ok', stderr: ''}),
    waitReady: async () => {},
    verifyPublished: async () => {}
  });

  try {
    for (const type of ['go', 'rust']) {
      const site = await service.create({type, domains: `${type}.example.test`});
      assert.equal(site.state, 'draft');
      const entry = type === 'go' ? 'main.go' : 'src/main.rs';
      const manifest = type === 'go' ? 'go.mod' : 'Cargo.toml';
      assert((await service.readFile(site.id, entry)).text.includes('healthz'));
      assert((await service.readFile(site.id, manifest)).text.includes('website'));

      await service.publish(site.id, () => {});
      const runCall = calls.findLast(([f, a]) => f === 'docker-stream' && a[0] === 'run')[1];
      assert(runCall.includes('--read-only'));
      assert(runCall.includes('1000:1000'));
      assert(runCall.some(a => a.includes('size=512m')));
      assert(runCall.some(a => a.startsWith('127.0.0.1::8080/tcp')));

      await service.dependencies(site.id, () => {});
      const depCall = calls.findLast(([f, a]) => f === 'docker-stream' && a[0] === 'run')[1];
      if (type === 'go') assert(depCall.includes('go') && depCall.includes('download'));
      else assert(depCall.includes('cargo') && depCall.includes('fetch'));
    }
  } finally {
    await fs.rm(dir, {recursive: true, force: true});
  }
});
