import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {identityStore} from './identity.mjs';

async function resolveDataDir() {
  if (process.env.PANEL_DATA_DIR) return path.resolve(process.env.PANEL_DATA_DIR);
  try {
    await fs.access('/var/lib/server-panel/users.json');
    return '/var/lib/server-panel';
  } catch {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../var');
  }
}

function promptHidden(label) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', chunk => { buf += chunk; });
      process.stdin.on('end', () => resolve(buf.split(/\r?\n/)[0] || ''));
      process.stdin.on('error', reject);
      return;
    }
    const rl = readline.createInterface({input: process.stdin, output: process.stdout, terminal: true});
    const origWrite = rl._writeToOutput;
    rl._writeToOutput = function writeMasked(str) {
      if (str.startsWith(label)) rl.output.write(label);
      else if (str === '\r\n' || str === '\n' || str === '\r') rl.output.write('\n');
    };
    rl.question(label, answer => {
      rl._writeToOutput = origWrite;
      rl.close();
      resolve(answer);
    });
  });
}

const dir = await resolveDataDir();
const username = process.argv[2];
if (!username || username === '--help' || username === '-h') {
  console.log('Usage: sudo PANEL_DATA_DIR=/var/lib/server-panel /opt/server-panel/bin/node /opt/server-panel/app/src/recover.mjs <username>');
  process.exit(username ? 0 : 1);
}

const users = JSON.parse(await fs.readFile(path.join(dir, 'users.json'), 'utf8'));
if (!users.some(u => u.username === username && u.enabled && (u.authSource || 'local') === 'local')) {
  console.error(`Enabled local account not found: ${username}`);
  process.exit(1);
}

const newPassword = await promptHidden(`New password for ${username} (min 9 chars): `);
if (process.stdin.isTTY) {
  const confirm = await promptHidden('Confirm new password: ');
  if (newPassword !== confirm) {
    console.error('Passwords do not match. Aborted.');
    process.exit(1);
  }
}

const token = crypto.randomBytes(32).toString('base64url');
await fs.writeFile(
  path.join(dir, 'console-recovery.json'),
  JSON.stringify({username, hash: crypto.createHash('sha256').update(token).digest('hex'), expires: Date.now() + 60000}),
  {mode: 0o600}
);

const store = await identityStore(dir);
await store.resetPassword(username, token, newPassword, 'console-cli');
console.log(`Password updated for "${username}" (MFA preserved, recovery code rotated).`);
console.log('Restart the panel to reload credentials and revoke active sessions: sudo systemctl restart server-panel');
