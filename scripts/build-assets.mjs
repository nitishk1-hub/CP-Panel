import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import os from 'node:os';

const execute = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const tmp = path.join(os.tmpdir(), 'panel-assets-tmp');

async function minify(file) {
  const ext = path.extname(file);
  const inFile = path.join(tmp, `in-${path.basename(file)}${ext}`);
  const outFile = path.join(tmp, `out-${path.basename(file)}${ext}`);
  await fs.mkdir(tmp, {recursive: true});
  await fs.cp(file, inFile);
  if (ext === '.js') {
    await execute('npx', ['esbuild', inFile, '--bundle', '--minify', '--format=esm', `--outfile=${outFile}`], {cwd: root});
  } else if (ext === '.css') {
    // CSS: minify only (no bundle) so font-url references aren't resolved as modules.
    await execute('npx', ['esbuild', inFile, '--minify', `--outfile=${outFile}`], {cwd: root});
  }
  const minified = await fs.readFile(outFile, 'utf8');
  await fs.writeFile(file, minified);
  console.log('minified', path.relative(root, file));
}

async function main() {
  await fs.mkdir(tmp, {recursive: true});
  const files = (await fs.readdir(publicDir)).flatMap(f =>
    f.endsWith('.js') || f.endsWith('.css') ? [path.join(publicDir, f)] : []
  );
  const targets = files.filter(f => !f.endsWith('tools-bundle.js') && !f.endsWith('/app.js'));
  for (const file of targets) {
    await minify(file);
  }
  await fs.rm(tmp, {recursive: true, force: true});
}

main().catch(err => { console.error(err); process.exit(1); });
