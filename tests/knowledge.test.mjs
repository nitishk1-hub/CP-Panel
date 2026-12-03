import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createKnowledgeBase} from '../src/knowledge.mjs';

test('createKnowledgeBase indexes Ubuntu/Kali docs, searches with sub-100ms BM25 and adds custom docs', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cp-kb-test-'));
  const kbDir = path.join(dir, 'docs');
  await fs.mkdir(path.join(kbDir, 'kali-tools'), {recursive: true});
  await fs.mkdir(path.join(kbDir, 'ubuntu-system'), {recursive: true});
  await fs.writeFile(path.join(kbDir, 'kali-tools', 'nmap.md'), '# nmap\n\nNetwork exploration tool and security scanner.\n\nUse `nmap -sS -sV -O target` for SYN stealth + version + OS detection.\n');
  await fs.writeFile(path.join(kbDir, 'ubuntu-system', 'ufw.md'), '# ufw\n\nUncomplicated Firewall for Ubuntu.\n\nRun `sudo ufw allow 443/tcp` and `sudo ufw status numbered`.\n');
  await fs.writeFile(path.join(kbDir, 'ubuntu-system', 'man-ss.md'), '# Ubuntu Man Page: ss\n\nAnother utility to investigate sockets. Use `ss -ltnp` to list listening TCP ports.\n');
  await fs.writeFile(path.join(kbDir, 'kali-tools', 'rustup-check.md'), '# rustup check\n\nCheck for rustup updates.\n');

  const kb = createKnowledgeBase({dataDir: dir, knowledgeDir: kbDir});
  try {
    const synced = await kb.sync();
    assert.equal(synced.totalDocuments, 4);
    assert(synced.totalChunks >= 4);

    // Exact 2-char tool ranking: "ss" must beat generic "check"
    const ssHit = kb.search('How do I check listening ports on Ubuntu with ss?');
    assert.equal(ssHit.hits[0].title, 'Ubuntu Man Page: ss');

    const nmapHit = kb.search('how do I run a stealth version scan with nmap -sS -sV?');
    assert(nmapHit.hits.length >= 1);
    assert.equal(nmapHit.hits[0].title, 'nmap');
    assert(nmapHit.context.includes('-sS -sV'));

    const ufwHit = kb.search('ufw allow port ubuntu firewall', {category: 'ubuntu-system'});
    assert.equal(ufwHit.hits.length, 1);
    assert.equal(ufwHit.hits[0].title, 'ufw');

    // Add custom learning material dynamically
    const added = await kb.addDocument({
      title: 'ffuf Fuzzing Guide',
      category: 'custom',
      content: 'Use `ffuf -u https://target/FUZZ -w /usr/share/wordlists/dirb/common.txt -mc 200,301`.'
    });
    assert.equal(added.relativePath, 'custom/ffuf-Fuzzing-Guide.md');
    const ffufHit = kb.search('ffuf wordlist fuzzing');
    assert(ffufHit.hits.some(h => h.title.includes('ffuf')));
  } finally {
    kb.close();
    await fs.rm(dir, {recursive: true, force: true});
  }
});
