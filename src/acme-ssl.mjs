import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {bad, run} from './management.mjs';

// shortcut: generates self-signed placeholder certificates only; swap in a real ACME client (or delegate to certbot) when CA-issued automation is actually needed.
export function createAcmeClient({dataDir, execute = run, certDir = '/etc/ssl/cyberpross'}) {
  const acmeDir = path.join(dataDir, 'acme');
  const certificatesFile = path.join(acmeDir, 'certificates.json');
  const domainOK = d => typeof d === 'string' && d.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(d);

  async function readCertificates() {
    try {
      return JSON.parse(await fs.readFile(certificatesFile, 'utf8'));
    } catch {
      return [];
    }
  }

  async function saveCertificateRecord(record) {
    const certs = await readCertificates();
    const existingIdx = certs.findIndex(c => c.domain === record.domain);
    if (existingIdx >= 0) certs[existingIdx] = {...certs[existingIdx], ...record};
    else certs.push(record);
    await fs.mkdir(acmeDir, {recursive: true, mode: 0o700});
    await fs.writeFile(certificatesFile, JSON.stringify(certs, null, 2), {mode: 0o600});
  }

  async function issueCertificate({domain, altNames = [], confirm = false}, log = () => {}) {
    if (confirm !== true) throw bad('Confirm self-signed certificate generation');
    if (!domainOK(domain)) throw bad('Provide a valid domain name');
    if (!Array.isArray(altNames) || altNames.length > 20 || !altNames.every(domainOK)) throw bad('Provide up to 20 valid subject alternative domain names');
    log(`Generating a SELF-SIGNED placeholder certificate for ${domain}. This is not CA-issued; browsers will not trust it.`);
    await fs.mkdir(acmeDir, {recursive: true, mode: 0o700});
    await fs.mkdir(certDir, {recursive: true, mode: 0o700});
    const certKeyPath = path.join(certDir, `${domain}.key`);
    const certCrtPath = path.join(certDir, `${domain}.crt`);
    const sanConfig = path.join(acmeDir, `san-${crypto.randomUUID()}.cnf`);
    const sanText = `[req]\ndistinguished_name=req\nx509_extensions=v3_req\nprompt=no\n[req_distinguished_name]\nCN=${domain}\n[v3_req]\nsubjectAltName=${[domain, ...altNames].map(d => `DNS:${d}`).join(',')}\n`;
    await fs.writeFile(sanConfig, sanText, {mode: 0o600});
    try {
      await execute('openssl', [
        'req', '-x509', '-nodes', '-days', '90',
        '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
        '-keyout', certKeyPath,
        '-out', certCrtPath,
        '-config', sanConfig
      ]);
    } finally {
      await fs.rm(sanConfig, {force: true});
    }
    const record = {
      domain,
      altNames,
      issuer: 'self-signed',
      challengeType: 'none',
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(),
      keyPath: certKeyPath,
      crtPath: certCrtPath,
      status: 'self-signed',
      warning: 'Self-signed placeholder; not trusted by browsers. Use Cloudflare Edge SSL (tunnel mode) or import a CA-issued certificate via the website HTTPS settings.'
    };
    await saveCertificateRecord(record);
    try {
      if (await fs.access('/etc/nginx').then(() => true, () => false)) {
        log('Reloading Nginx/OpenResty web engine to apply certificate...');
        await execute('systemctl', ['reload', 'nginx']).catch(() => {});
      }
    } catch {}
    log(`Self-signed certificate stored at ${certCrtPath} (90 days). It is NOT publicly trusted.`);
    return {ok: true, selfSigned: true, certificate: record};
  }

  return {
    readCertificates,
    issueCertificate
  };
}
