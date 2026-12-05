import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import http from 'node:http';
import https from 'node:https';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {bad} from './management.mjs';

const exec = promisify(execFile);
const MAGIC_ENC = Buffer.from('CYBER_ENC1');

// AWS Signature Version 4 implementation for S3 / Cloudflare R2 / MinIO
function hmac(key, string) {
  return crypto.createHmac('sha256', key).update(string).digest();
}

function hashSha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function aws4SignRequest({
  method = 'GET',
  url,
  headers = {},
  body = Buffer.alloc(0),
  accessKeyId,
  secretAccessKey,
  region = 'us-east-1',
  service = 's3'
}) {
  const reqUrl = new URL(url);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const payloadHash = hashSha256(body);
  const canonicalHeaders = {
    host: reqUrl.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...headers
  };

  const sortedHeaderKeys = Object.keys(canonicalHeaders).map(k => k.toLowerCase()).sort();
  const canonicalHeadersString = sortedHeaderKeys.map(k => `${k}:${canonicalHeaders[k].trim()}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const searchParams = new URLSearchParams(reqUrl.search);
  searchParams.sort();
  const canonicalQueryString = searchParams.toString();

  const canonicalRequest = [
    method.toUpperCase(),
    reqUrl.pathname,
    canonicalQueryString,
    canonicalHeadersString,
    signedHeaders,
    payloadHash
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    hashSha256(canonicalRequest)
  ].join('\n');

  const kDate = hmac('AWS4' + secretAccessKey, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    ...canonicalHeaders,
    Authorization: authorization
  };
}

export async function s3Request({
  endpoint,
  region = 'us-east-1',
  bucket,
  key = '',
  method = 'GET',
  headers = {},
  body = Buffer.alloc(0),
  accessKeyId,
  secretAccessKey
}) {
  let targetUrl = endpoint.replace(/\/+$/, '');
  if (bucket) {
    targetUrl += `/${bucket}`;
  }
  if (key) {
    targetUrl += `/${key.replace(/^\/+/, '')}`;
  }

  const signedHeaders = aws4SignRequest({
    method,
    url: targetUrl,
    headers,
    body,
    accessKeyId,
    secretAccessKey,
    region,
    service: 's3'
  });

  const parsed = new URL(targetUrl);
  const isHttps = parsed.protocol === 'https:';
  const transport = isHttps ? https : http;

  return new Promise((resolve, reject) => {
    const req = transport.request(parsed, {
      method,
      headers: signedHeaders,
      timeout: 120000
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const resBody = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: resBody,
          text: resBody.toString('utf8')
        });
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(Error('S3 request timeout'));
    });

    if (body.length > 0) {
      req.write(body);
    }
    req.end();
  });
}

// AES-256-GCM client-side encryption
export function encryptBackup(buffer, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(password, salt, 32);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();

  return Buffer.concat([MAGIC_ENC, salt, iv, tag, encrypted]);
}

export function decryptBackup(buffer, password) {
  if (buffer.subarray(0, 10).toString() !== MAGIC_ENC.toString()) {
    throw bad('Invalid encrypted backup payload or missing magic header');
  }

  const salt = buffer.subarray(10, 26);
  const iv = buffer.subarray(26, 38);
  const tag = buffer.subarray(38, 54);
  const ciphertext = buffer.subarray(54);

  const key = crypto.scryptSync(password, salt, 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);

  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function createCloudBackup({dataDir}) {
  const configFile = path.join(dataDir, 'cloud-backup-config.json');

  async function readConfig() {
    try {
      const data = await fs.readFile(configFile, 'utf8');
      return JSON.parse(data);
    } catch {
      return {
        enabled: false,
        provider: 'r2', // 'r2' | 's3' | 'minio' | 'custom'
        endpoint: '',
        region: 'auto',
        bucket: '',
        accessKeyId: '',
        secretAccessKey: '',
        encryptionPassword: '',
        retentionCount: 7,
        targets: ['panel', 'databases', 'websites']
      };
    }
  }

  async function saveConfig(newConfig) {
    const current = await readConfig();
    const updated = {
      ...current,
      ...newConfig,
      retentionCount: Number(newConfig.retentionCount) || 7
    };
    await fs.writeFile(configFile, JSON.stringify(updated, null, 2), {mode: 0o600});
    return {ok: true};
  }

  async function runBackup({targets = ['panel'], encrypt = true, password}, log = () => {}) {
    const config = await readConfig();
    const encPass = password || config.encryptionPassword;

    if (!config.endpoint || !config.bucket || !config.accessKeyId || !config.secretAccessKey) {
      throw bad('S3 cloud storage is not configured. Please enter endpoint, bucket and credentials in settings.');
    }
    if (encrypt && !encPass) {
      throw bad('Backup encryption was requested, but no encryption password is set. Configure an encryption password or explicitly disable encryption.', 400);
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const results = [];

    for (const target of targets) {
      log(`Starting backup for target "${target}"...`);
      let tarBuffer;

      if (target === 'panel') {
        const panelDirExists = await fs.access('/var/lib/server-panel').then(() => true, () => false);
        if (!panelDirExists) {
          log('Panel state directory /var/lib/server-panel does not exist; skipping.');
          results.push({target, status: 'skipped', recoverable: false, reason: 'Directory /var/lib/server-panel not present'});
          continue;
        }
        const tempTar = `/var/tmp/backup-panel-${timestamp}.tar.gz`;
        try {
          await exec('tar', ['-czf', tempTar, '--exclude=*.sock', '--exclude=*.lock', '--exclude=audit.jsonl', '-C', '/var/lib', 'server-panel']);
          tarBuffer = await fs.readFile(tempTar);
        } catch (err) {
          log(`Panel archive failed: ${err.message}`);
          results.push({target, status: 'error', recoverable: false, error: err.stderr || err.message || 'tar failed'});
          continue;
        } finally {
          await fs.rm(tempTar, {force: true});
        }
      } else if (target === 'databases') {
        const hasPg = await fs.access('/usr/bin/pg_dumpall').then(() => true, () => false);
        const hasMaria = await fs.access('/usr/bin/mariadb-dump').then(() => true, () => false);
        if (!hasPg && !hasMaria) {
          log('No native database engines installed; skipping databases target.');
          results.push({target, status: 'skipped', recoverable: false, engines: [], reason: 'No native PostgreSQL or MariaDB dump tools installed'});
          continue;
        }
        let dumpOutput = '';
        const dumpErrors = [];
        const engines = [];
        if (hasPg) {
          log('Dumping PostgreSQL databases...');
          try {
            const pg = await exec('su', ['-l', 'postgres', '-c', 'pg_dumpall']);
            if (pg?.stdout) {
              dumpOutput += pg.stdout;
              engines.push({engine: 'postgresql', status: 'dumped', bytes: Buffer.byteLength(pg.stdout, 'utf8')});
            } else {
              engines.push({engine: 'postgresql', status: 'empty'});
            }
          } catch (err) {
            const msg = (err.stderr || err.message || 'pg_dumpall failed').slice(0, 200);
            dumpErrors.push(`postgres: ${msg}`);
            engines.push({engine: 'postgresql', status: 'error', error: msg});
          }
        }
        if (hasMaria) {
          log('Dumping MariaDB/MySQL databases...');
          try {
            const my = await exec('mariadb-dump', ['--all-databases']);
            if (my?.stdout) {
              dumpOutput += my.stdout;
              engines.push({engine: 'mariadb', status: 'dumped', bytes: Buffer.byteLength(my.stdout, 'utf8')});
            } else {
              engines.push({engine: 'mariadb', status: 'empty'});
            }
          } catch (err) {
            const msg = (err.stderr || err.message || 'mariadb-dump failed').slice(0, 200);
            dumpErrors.push(`mariadb: ${msg}`);
            engines.push({engine: 'mariadb', status: 'error', error: msg});
          }
        }
        if (dumpErrors.length > 0 && !dumpOutput) {
          const msg = dumpErrors.join('; ').slice(0, 300);
          log(`Database dump failed: ${msg}`);
          results.push({target, status: 'error', recoverable: false, engines, error: msg});
          continue;
        }
        if (!dumpOutput) {
          log('No database content returned; skipping.');
          results.push({target, status: 'skipped', recoverable: false, engines, reason: 'No active databases produced output'});
          continue;
        }
        tarBuffer = zlib.gzipSync(Buffer.from(dumpOutput, 'utf8'));
        // Stash per-engine details for upload result recording
        tarBuffer._dbEngines = engines;
        tarBuffer._dbErrors = dumpErrors;
      } else if (target === 'websites') {
        const wwwExists = await fs.access('/var/www').then(() => true, () => false);
        if (!wwwExists) {
          log('No /var/www directory found; skipping websites target.');
          results.push({target, status: 'skipped', recoverable: false, reason: 'Directory /var/www not present'});
          continue;
        }
        const tempTar = `/var/tmp/backup-websites-${timestamp}.tar.gz`;
        try {
          await exec('tar', ['-czf', tempTar, '-C', '/var', 'www']);
          tarBuffer = await fs.readFile(tempTar);
        } catch (err) {
          log(`Websites archive failed: ${err.message}`);
          results.push({target, status: 'error', recoverable: false, error: err.stderr || err.message || 'tar failed'});
          continue;
        } finally {
          await fs.rm(tempTar, {force: true});
        }
      } else {
        results.push({target, status: 'skipped', recoverable: false, reason: `Unknown backup target "${target}"`});
        continue;
      }

      let uploadPayload = tarBuffer;
      let filename = `cyberpross-${target}-${timestamp}.tar.gz`;

      if (encrypt && encPass) {
        log(`Encrypting ${target} backup with AES-256-GCM...`);
        uploadPayload = encryptBackup(tarBuffer, encPass);
        filename += '.enc';
      }

      log(`Uploading ${filename} (${(uploadPayload.length / (1024 * 1024)).toFixed(2)} MB) to S3...`);
      const uploadRes = await s3Request({
        endpoint: config.endpoint,
        region: config.region || 'auto',
        bucket: config.bucket,
        key: filename,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(uploadPayload.length)
        },
        body: uploadPayload,
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey
      });

      if (uploadRes.status >= 200 && uploadRes.status < 300) {
        const hasEngineFailures = Array.isArray(tarBuffer._dbErrors) && tarBuffer._dbErrors.length > 0;
        log(`Successfully uploaded ${filename} to S3 bucket ${config.bucket}${hasEngineFailures ? ' (partial: one or more DB engine dumps failed)' : ''}`);
        results.push({
          target,
          filename,
          size: uploadPayload.length,
          status: hasEngineFailures ? 'partial' : 'uploaded',
          recoverable: !hasEngineFailures,
          encrypted: Boolean(encrypt && encPass),
          ...(tarBuffer._dbEngines ? {engines: tarBuffer._dbEngines} : {}),
          ...(hasEngineFailures ? {errors: tarBuffer._dbErrors} : {})
        });
      } else {
        log(`Failed uploading ${filename}: HTTP ${uploadRes.status} - ${uploadRes.text.slice(0, 300)}`);
        results.push({
          target,
          filename,
          status: 'error',
          recoverable: false,
          ...(tarBuffer._dbEngines ? {engines: tarBuffer._dbEngines} : {}),
          error: uploadRes.text.slice(0, 300)
        });
      }
    }

    const uploadedCount = results.filter(r => r.status === 'uploaded').length;
    const partialCount = results.filter(r => r.status === 'partial').length;
    const failedCount = results.filter(r => r.status === 'error').length;
    const skippedCount = results.filter(r => r.status === 'skipped').length;
    const recoverableTargets = results.filter(r => r.recoverable).map(r => r.target);

    // Prune old backups ONLY if retentionCount set and no uploads failed or degraded
    if (config.retentionCount > 0 && failedCount === 0 && partialCount === 0 && uploadedCount > 0) {
      log(`Checking retention policy (keep last ${config.retentionCount} backups)...`);
      try {
        const listRes = await s3Request({
          endpoint: config.endpoint,
          region: config.region || 'auto',
          bucket: config.bucket,
          method: 'GET',
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey
        });

        if (listRes.status === 200) {
          const keys = [...listRes.text.matchAll(/<Key>(cyberpross-[^<]+)<\/Key>/g)].map(m => m[1]);
          for (const target of recoverableTargets) {
            const targetKeys = keys.filter(k => k.startsWith(`cyberpross-${target}-`)).sort();
            if (targetKeys.length > config.retentionCount) {
              const toDelete = targetKeys.slice(0, targetKeys.length - config.retentionCount);
              for (const k of toDelete) {
                log(`Pruning expired backup: ${k}`);
                await s3Request({
                  endpoint: config.endpoint,
                  region: config.region || 'auto',
                  bucket: config.bucket,
                  key: k,
                  method: 'DELETE',
                  accessKeyId: config.accessKeyId,
                  secretAccessKey: config.secretAccessKey
                });
              }
            }
          }
        }
      } catch (err) {
        log(`Warning during pruning: ${err.message}`);
      }
    }

    let status;
    if (failedCount > 0 || partialCount > 0) {
      status = (uploadedCount > 0 || partialCount > 0) ? 'partial' : 'failed';
    } else if (uploadedCount === 0) {
      status = 'skipped';
    } else if (skippedCount > 0) {
      status = 'partial';
    } else {
      status = 'completed';
    }
    return {
      ok: failedCount === 0 && partialCount === 0 && uploadedCount > 0,
      status,
      uploadedCount,
      partialCount,
      skippedCount,
      failedCount,
      recoverableTargets,
      results
    };
  }

  async function listBackups() {
    const config = await readConfig();
    if (!config.endpoint || !config.bucket || !config.accessKeyId || !config.secretAccessKey) {
      return {configured: false, items: []};
    }

    const listRes = await s3Request({
      endpoint: config.endpoint,
      region: config.region || 'auto',
      bucket: config.bucket,
      method: 'GET',
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey
    });

    if (listRes.status !== 200) {
      throw bad(`Failed to list S3 backups: HTTP ${listRes.status}`);
    }

    const matches = [...listRes.text.matchAll(/<Contents><Key>([^<]+)<\/Key><LastModified>([^<]+)<\/LastModified><Size>([^<]+)<\/Size>/g)];
    const items = matches.map(m => ({
      key: m[1],
      lastModified: m[2],
      sizeBytes: Number(m[3]),
      isEncrypted: m[1].endsWith('.enc'),
      target: m[1].includes('-panel-') ? 'panel' : m[1].includes('-databases-') ? 'databases' : m[1].includes('-websites-') ? 'websites' : 'other'
    })).sort((a, b) => b.lastModified.localeCompare(a.lastModified));

    return {configured: true, bucket: config.bucket, items};
  }

  async function verifyBackups({targets=['panel','databases','websites'],maxAgeHours=48}={}) {
    const listed=await listBackups();
    if(!listed.configured) return {ok:false,configured:false,error:'S3 not configured',targets:[]};
    const now=Date.now();
    const maxAgeMs=Math.max(1,Number(maxAgeHours)||48)*3600*1000;
    const byTarget={};
    for(const it of listed.items||[]){
      const t=it.target||'other';
      (byTarget[t] ||= []).push(it);
    }
    const checks=(Array.isArray(targets)?targets:['panel','databases','websites']).map(target=>{
      const items=(byTarget[target]||[]).sort((a,b)=>String(b.lastModified).localeCompare(String(a.lastModified)));
      const latest=items[0]||null;
      const ageMs=latest? now - Date.parse(latest.lastModified):null;
      const fresh=ageMs!==null && ageMs<=maxAgeMs;
      return {
        target,
        ok:Boolean(latest)&&fresh,
        latest: latest ? {key:latest.key,lastModified:latest.lastModified,sizeBytes:latest.sizeBytes,isEncrypted:latest.isEncrypted} : null,
        ageHours: ageMs===null?null:Math.round(ageMs/360000)/10,
        count: items.length,
        reason: !latest ? 'no_backup_found' : (!fresh ? 'backup_too_old' : 'ok')
      };
    });
    return {ok:checks.every(c=>c.ok),configured:true,checkedAt:new Date().toISOString(),maxAgeHours,checks};
  }

  return {
    readConfig,
    saveConfig,
    runBackup,
    listBackups,
    verifyBackups
  };
}
