import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
export const panelBuildAssets=['tasks.js','databases.js','index.html','app.js','docker-workspace.js','system-tools.js','style.css','host-overview.js','websites.js','network-system.js','tools-bundle.js','xterm.css','ai-engine.js','ftp.js','ai-login.html','ai-login.css','ai-login.js','ai-chat.html','ai-chat.css','ai-chat.js'];
export async function panelBuild(root){const files=await Promise.all(panelBuildAssets.map(name=>fs.readFile(path.join(root,'public',name))));return crypto.createHash('sha256').update(files.map(b=>b.toString()).join('')).digest('hex').slice(0,12);}
