import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {bad} from './management.mjs';

export const kaliImage = 'kalilinux/kali-rolling:latest';
let pending;
let cached;
let expires = 0;

// Match inventory requests only. A package name or command in prose is never executed.
export function isKaliInventoryQuestion(input) {
  if (typeof input !== 'string') return false;
  const question = input.trim().replace(/[?.!]+$/, '').replace(/\s+/g, ' ');
  return /^(?:(?:show|list|check) (?:me )?(?:the )?)?kali(?: linux)? (?:package |tool )?inventory$/i.test(question)
    || /^(?:what|which|list)(?: are)? (?:the )?(?:packages|tools)(?: are)? installed (?:in|on) (?:my |the )?kali(?: linux)?(?: image| container)?$/i.test(question)
    || /^is nmap installed (?:in|on) (?:my |the )?kali(?: linux)?(?: image| container)?$/i.test(question);
}

export async function kaliInventory(run = promisify(execFile)) {
  if (cached && Date.now() < expires) return cached;
  if (pending) return pending;
  pending = (async () => {
    try {
      const {stdout} = await run('docker', [
        'run', '--rm', '--pull=never', '--network=none', '--read-only',
        '--cap-drop=ALL', '--security-opt=no-new-privileges', '--user=65534:65534',
        '--pids-limit=16', '--memory=96m', '--cpus=0.5', '--entrypoint=/bin/sh',
        kaliImage, '-ec', '. /etc/os-release; printf "%s\\n" "$PRETTY_NAME"; dpkg-query -W -f=\'\u0024{binary:Package} \u0024{Version}\\n\''
      ], {timeout: 20000, maxBuffer: 256 * 1024});
      const [os, ...packages] = stdout.trim().split('\n');
      if (!os || !packages.length) throw Error('Empty package inventory');
      cached = {os, packages, checkedAt: new Date().toISOString()};
      expires = Date.now() + 60000;
      return cached;
    } catch (error) {
      const missing = /No such image|Unable to find image/i.test(error.stderr || '');
      throw bad(missing ? 'Kali image is missing locally. Pull kalilinux/kali-rolling:latest on the panel host.' : 'Kali inventory unavailable. Check Docker access and the local image on the panel host.', 503);
    } finally {
      pending = undefined;
    }
  })();
  return pending;
}
