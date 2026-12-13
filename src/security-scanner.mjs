import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {bad} from './management.mjs';

const exec = promisify(execFile);

async function runCmd(cmd, args = [], options = {}) {
  try {
    const res = await exec(cmd, args, {timeout: options.timeout || 30000, maxBuffer: 8 * 1024 * 1024, cwd: options.cwd});
    return {ok: true, stdout: res.stdout.trim(), stderr: res.stderr.trim(), code: 0};
  } catch (err) {
    return {ok: false, stdout: (err.stdout || '').trim(), stderr: (err.stderr || err.message).trim(), code: err.code || 1};
  }
}

// Built-in secret detection patterns (Gitleaks equivalent regexes)
const SECRET_PATTERNS = [
  {name: 'AWS Access Key ID', pattern: /\b(AKIA[0-9A-Z]{16})\b/g, severity: 'CRITICAL'},
  {name: 'GitHub Personal Access Token', pattern: /\b(ghp_[0-9a-zA-Z]{36}|github_pat_[0-9a-zA-Z_]{82})\b/g, severity: 'CRITICAL'},
  {name: 'Generic Private Key', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, severity: 'CRITICAL'},
  {name: 'Slack Bot/User Token', pattern: /\b(xox[baprs]-[0-9a-zA-Z]{10,48})\b/g, severity: 'HIGH'},
  {name: 'Generic API Key / Secret Assignment', pattern: /(?:api[_-]?key|secret|password|auth[_-]?token)\s*[:=]\s*['"]([A-Za-z0-9_\-./+=]{16,128})['"]/gi, severity: 'HIGH'}
];

function isSyntheticCredential(val) {
  if (!val || typeof val !== 'string') return true;
  const upper = val.toUpperCase();
  if (upper.includes('EXAMPLE') || upper.includes('TEST') || upper.includes('PLACEHOLDER') || upper.includes('DUMMY') || upper.includes('MOCK') || upper.includes('AIADMINT') || upper.includes('USER:PASS')) {
    return true;
  }
  if (/^(.)\1+$/.test(val)) return true;
  return false;
}

async function scanSecretsInDirectory(dir, maxFiles = 1000) {
  const findings = [];
  const ignoredDirs = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'vendor', '.panel-snapshots', 'tests', 'test', 'fixtures', '__tests__', 'mock', 'spec', 'test_fixtures']);
  let scannedCount = 0;
  let skippedFiles = 0;
  let readErrors = 0;
  let truncated = false;

  async function walk(currDir, relDir = '') {
    if (scannedCount >= maxFiles) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = await fs.readdir(currDir, {withFileTypes: true});
    } catch {
      readErrors++;
      return;
    }
    for (const e of entries) {
      if (scannedCount >= maxFiles) {
        truncated = true;
        break;
      }
      if (ignoredDirs.has(e.name)) continue;
      const full = path.join(currDir, e.name);
      const rel = path.join(relDir, e.name);
      if (e.isDirectory()) {
        await walk(full, rel);
      } else if (e.isFile()) {
        scannedCount++;
        // Skip .env.example, sample files, lock files, binary files
        if (rel.endsWith('.example') || rel.endsWith('.lock') || rel.endsWith('.min.js')) {
          skippedFiles++;
          continue;
        }
        try {
          const st = await fs.stat(full);
          if (st.size > 2 * 1024 * 1024) {
            skippedFiles++;
            continue;
          }
          const content = await fs.readFile(full, 'utf8');
          if (content.slice(0, 512).includes('\0')) {
            skippedFiles++;
            continue;
          }

          for (const rule of SECRET_PATTERNS) {
            const matches = [...content.matchAll(rule.pattern)];
            for (const m of matches) {
              const matchedStr = m[1] || m[0];
              if (isSyntheticCredential(matchedStr)) continue;
              const preview = matchedStr.length > 8
                ? matchedStr.slice(0, 4) + '...' + matchedStr.slice(-4)
                : '********';
              findings.push({
                file: rel,
                type: rule.name,
                severity: rule.severity,
                preview,
                line: content.slice(0, m.index).split('\n').length
              });
            }
          }
        } catch {
          readErrors++;
        }
      }
    }
  }

  await walk(dir);
  return {
    scannedFiles: scannedCount,
    skippedFiles,
    readErrors,
    maxFiles,
    truncated,
    status: truncated || readErrors > 0 ? 'partial' : 'completed',
    findings
  };
}

export async function handleSecurityScan({directory = '', target = 'all', image = '', url = '', maxFiles = 1000}) {
  if (target === 'container' && (!image || !String(image).trim())) {
    throw bad('An image name is required when target is "container"', 400);
  }
  if (target === 'web' && (!url || !/^https?:\/\/[a-zA-Z0-9._:-]+/i.test(String(url).trim()))) {
    throw bad('A valid http(s) URL is required when target is "web"', 400);
  }
  const dir = directory ? path.resolve(directory) : process.cwd();
  const report = {
    scannedAt: new Date().toISOString(),
    directory: dir,
    status: 'completed',
    scanners: {},
    summary: {critical: 0, high: 0, medium: 0, low: 0, totalSecrets: 0, totalVulnerabilities: 0},
    secrets: [],
    dependencies: [],
    containerVulnerabilities: [],
    webFindings: [],
    codeFindings: [],
    findings: [],
    recommendations: []
  };

  // 1. Secret Scanning
  if (target === 'all' || target === 'secrets') {
    const dirExists = await fs.access(dir).then(() => true, () => false);
    if (!dirExists) {
      report.scanners.secrets = {status: 'failed', error: `Target directory not found: ${dir}`};
    } else {
      const secResult = await scanSecretsInDirectory(dir, maxFiles);
      report.scanners.secrets = {
        status: secResult.status,
        scannedFiles: secResult.scannedFiles,
        skippedFiles: secResult.skippedFiles,
        readErrors: secResult.readErrors,
        maxFiles: secResult.maxFiles,
        truncated: secResult.truncated
      };
      report.secrets = secResult.findings;
      report.summary.totalSecrets = secResult.findings.length;
      for (const f of secResult.findings) {
        if (f.severity === 'CRITICAL') report.summary.critical++;
        else if (f.severity === 'HIGH') report.summary.high++;
      }
      if (secResult.findings.length > 0) {
        report.recommendations.push('Remove hardcoded secrets from project files. Store credentials in OpenBao (Vault) and inject them via environment variables or secret references.');
      }
      if (secResult.truncated) {
        report.recommendations.push(`Secret scan stopped at ${secResult.maxFiles} files (partial coverage). Increase maxFiles or scan specific subdirectories.`);
      }
    }
  }

  // 2. Dependency Vulnerability Scanning
  if (target === 'all' || target === 'dependencies') {
    const hasPackageJson = await fs.access(path.join(dir, 'package.json')).then(() => true, () => false);
    if (hasPackageJson) {
      const auditRes = await runCmd('npm', ['audit', '--json'], {cwd: dir});
      try {
        if (!auditRes.stdout) throw new Error(auditRes.stderr || 'npm audit produced no JSON output');
        const auditData = JSON.parse(auditRes.stdout);
        if (auditData.error) {
          report.scanners.npmAudit = {status: 'failed', error: auditData.error.summary || auditData.error.code || 'npm audit error'};
        } else {
          const vulns = auditData.vulnerabilities || {};
          for (const [pkg, info] of Object.entries(vulns)) {
            const sev = (info.severity || 'low').toLowerCase();
            if (sev === 'critical') report.summary.critical++;
            else if (sev === 'high') report.summary.high++;
            else if (sev === 'moderate') report.summary.medium++;
            else report.summary.low++;
            report.summary.totalVulnerabilities++;
            report.dependencies.push({
              package: pkg,
              severity: sev.toUpperCase(),
              title: info.via?.[0]?.title || 'Known vulnerability',
              range: info.range || '',
              fixAvailable: Boolean(info.fixAvailable)
            });
          }
          report.scanners.npmAudit = {status: 'completed', findings: Object.keys(vulns).length};
        }
      } catch (err) {
        report.scanners.npmAudit = {status: 'failed', error: err.message || auditRes.stderr || 'Failed parsing npm audit output'};
      }
    }

    const hasComposer = await fs.access(path.join(dir, 'composer.json')).then(() => true, () => false);
    if (hasComposer) {
      const compInstalled = await runCmd('which', ['composer']).then(r => r.ok);
      if (!compInstalled) {
        report.scanners.composerAudit = {status: 'unavailable', error: 'composer binary not installed'};
      } else {
        const compRes = await runCmd('composer', ['audit', '--format=json'], {cwd: dir});
        try {
          const cData = JSON.parse(compRes.stdout);
          const advisories = cData.advisories || {};
          let count = 0;
          for (const [pkg, advList] of Object.entries(advisories)) {
            for (const adv of advList) {
              count++;
              report.summary.totalVulnerabilities++;
              report.dependencies.push({
                package: pkg,
                severity: 'HIGH',
                title: adv.title || 'Composer security advisory',
                cve: adv.cve || '',
                link: adv.link || ''
              });
            }
          }
          report.scanners.composerAudit = {status: 'completed', findings: count};
        } catch (err) {
          report.scanners.composerAudit = {status: 'failed', error: err.message || compRes.stderr || 'Failed parsing composer audit output'};
        }
      }
    }
  }

  // 3. Container Scan (if image specified or target is container)
  if ((target === 'all' || target === 'container') && image) {
    const trivyInstalled = await runCmd('which', ['trivy']).then(r => r.ok);
    if (trivyInstalled) {
      const tRes = await runCmd('trivy', ['image', '--format', 'json', '--quiet', image]);
      try {
        if (!tRes.stdout) throw new Error(tRes.stderr || 'trivy returned empty output');
        const tData = JSON.parse(tRes.stdout);
        let truncatedCount = 0;
        for (const res of tData.Results || []) {
          const allVulns = res.Vulnerabilities || [];
          if (allVulns.length > 50) truncatedCount += allVulns.length - 50;
          for (const v of allVulns.slice(0, 50)) {
            const sev = v.Severity || 'LOW';
            if (sev === 'CRITICAL') report.summary.critical++;
            else if (sev === 'HIGH') report.summary.high++;
            else if (sev === 'MEDIUM') report.summary.medium++;
            else report.summary.low++;
            report.containerVulnerabilities.push({
              vulnerabilityId: v.VulnerabilityID,
              package: v.PkgName,
              installedVersion: v.InstalledVersion,
              fixedVersion: v.FixedVersion || '',
              severity: sev,
              title: v.Title || ''
            });
          }
        }
        report.scanners.trivy = {status: truncatedCount > 0 ? 'partial' : 'completed', truncatedCount, findingsCount: report.containerVulnerabilities.length};
      } catch (err) {
        report.scanners.trivy = {status: 'failed', error: err.message || tRes.stderr || 'Failed parsing trivy output'};
      }
    } else {
      report.scanners.trivy = {status: 'unavailable', error: 'Trivy binary not installed on host'};
      report.containerVulnerabilities.push({
        status: 'notice',
        message: 'Trivy scanner is not installed on host. Standard Docker container inspection is available via panel_docker_security_inspect.'
      });
    }
  }

  // 4. Web DAST Scan via Wapiti (when target === 'web' or url provided)
  if (target === 'web' && url) {
    const cleanUrl = String(url).trim();
    const wapitiInstalled = await runCmd('which', ['wapiti']).then(r => r.ok);
    if (!wapitiInstalled) {
      report.scanners.wapiti = {status: 'unavailable', error: 'Wapiti binary not installed on host'};
    } else {
      const tmpOut = path.join('/tmp', `cp-wapiti-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
      try {
        const wRes = await runCmd('wapiti', [
          '-u', cleanUrl,
          '--scope', 'page',
          '--max-scan-time', '25',
          '--max-attack-time', '15',
          '--flush-session',
          '-m', 'xss,sql,exec,http_headers,cookieflags,csp,cors',
          '-f', 'json',
          '-o', tmpOut
        ], {timeout: 45000});
        const raw = await fs.readFile(tmpOut, 'utf8').catch(() => '');
        if (!raw) throw new Error(wRes.stderr || 'Wapiti did not produce a JSON report');
        const parsed = JSON.parse(raw);
        const vulns = parsed.vulnerabilities || {};
        let count = 0;
        for (const [category, items] of Object.entries(vulns)) {
          if (!Array.isArray(items) || !items.length) continue;
          for (const item of items.slice(0, 25)) {
            count++;
            const level = Number(item.level || 1);
            const sev = level >= 3 ? 'CRITICAL' : level === 2 ? 'HIGH' : 'MEDIUM';
            if (sev === 'CRITICAL') report.summary.critical++;
            else if (sev === 'HIGH') report.summary.high++;
            else report.summary.medium++;
            report.summary.totalVulnerabilities++;
            const rec = {
              scanner: 'wapiti',
              severity: sev,
              title: `${category}: ${item.info || 'Web vulnerability'}`,
              location: item.path || cleanUrl,
              method: item.method || 'GET'
            };
            report.webFindings.push(rec);
            report.findings.push(rec);
          }
        }
        report.scanners.wapiti = {status: 'completed', findingsCount: count, url: cleanUrl};
      } catch (err) {
        report.scanners.wapiti = {status: 'failed', error: err.message || 'Wapiti scan failed'};
      } finally {
        await fs.rm(tmpOut, {force: true}).catch(() => {});
      }
    }
  }

  // 5. Python SAST via Bandit (when scanning a directory containing .py files)
  if ((target === 'all' || target === 'code') && directory) {
    const banditInstalled = await runCmd('which', ['bandit']).then(r => r.ok);
    const pyCheck = await runCmd('find', [dir, '-maxdepth', '3', '-name', '*.py', '-not', '-path', '*/.venv/*'], {timeout: 5000});
    if (pyCheck.ok && pyCheck.stdout.trim()) {
      if (!banditInstalled) {
        report.scanners.bandit = {status: 'unavailable', error: 'Bandit binary not installed on host'};
      } else {
        const bRes = await runCmd('bandit', ['-r', dir, '-f', 'json', '-q', '--exclude', '.venv,node_modules,.git,tests'], {timeout: 30000});
        try {
          const parsed = JSON.parse(bRes.stdout || '{}');
          const results = Array.isArray(parsed.results) ? parsed.results : [];
          for (const item of results.slice(0, 50)) {
            const sev = String(item.issue_severity || 'LOW').toUpperCase();
            if (sev === 'HIGH') report.summary.high++;
            else if (sev === 'MEDIUM') report.summary.medium++;
            else report.summary.low++;
            report.summary.totalVulnerabilities++;
            const rec = {
              scanner: 'bandit',
              severity: sev,
              title: `${item.test_id || 'B000'}: ${item.issue_text || 'Python security issue'}`,
              location: `${path.relative(dir, item.filename || dir)}:${item.line_number || 1}`
            };
            report.codeFindings.push(rec);
            report.findings.push(rec);
          }
          report.scanners.bandit = {status: 'completed', findingsCount: results.length};
        } catch (err) {
          report.scanners.bandit = {status: 'failed', error: err.message || 'Failed parsing bandit output'};
        }
      }
    }
  }

  // Populate unified findings array for UI consumers
  for (const s of report.secrets) report.findings.push({scanner: 'secrets', severity: s.severity, title: s.type, location: `${s.file}:${s.line}`});
  for (const d of report.dependencies) report.findings.push({scanner: 'npmAudit', severity: d.severity, title: `${d.package}: ${d.title}`, location: d.range || 'package.json'});
  for (const c of report.containerVulnerabilities) if (c.vulnerabilityId) report.findings.push({scanner: 'trivy', severity: c.severity, title: `${c.vulnerabilityId} (${c.package})`, location: `${c.installedVersion}${c.fixedVersion ? ' -> ' + c.fixedVersion : ''}`});

  const statuses = Object.values(report.scanners).map(s => s.status);
  if (statuses.length === 0) {
    report.ok = true;
    report.status = 'skipped';
    report.reason = `No applicable scanner matched target "${target}" in ${dir}`;
    return report;
  }
  const anyFailed = statuses.includes('failed');
  const anyPartial = statuses.includes('partial') || statuses.includes('unavailable');
  report.ok = !anyFailed;
  report.status = anyFailed ? 'failed' : (anyPartial ? 'partial' : 'completed');
  return report;
}
