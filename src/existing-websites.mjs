import {maskSecrets} from './applications.mjs';
import {detectStackFromDirectory,inspectBinaryLanguage} from './runtime-tracer.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {bad,confined,readText} from './management.mjs';
import {createFileManager} from './file-manager.mjs';
export {detectStackFromDirectory};
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
const valid=id=>typeof id==='string'&&/^[a-f0-9]{16}$/.test(id);
const engineKey=e=>digest([e.kind,e.binary,e.confDirectory,e.wwwDirectory,e.wwwDestination].join('|'));
const hidden=text=>text.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,'[Private key hidden]').replace(/^(.*(?:ssl_certificate_key\s+data:|BEGIN [A-Z ]*PRIVATE KEY).*)$/gim,'# [Sensitive configuration line hidden]').replace(/^(.*(?:authorization|password|secret|api[_-]?key|access[_-]?token|bearer).*)$/gim,'# [Sensitive configuration line hidden]');

async function detectStackFromExec(execStart, workingDirectory) {
  if (workingDirectory) {
    const dirStack = await detectStackFromDirectory(workingDirectory);
    if (dirStack) return dirStack;
  }
  if (!execStart) return null;
  const tokens = execStart.trim().split(/\s+/);
  const firstBin = tokens[0]?.replace(/^[-+@!]+/, '') || '';
  const binaryInfo = await inspectBinaryLanguage(firstBin, firstBin);
  if (binaryInfo) {
    return {
      type: binaryInfo.language === 'go' ? 'Go Application' : 'Rust Application',
      language: binaryInfo.language,
      category: binaryInfo.language === 'go' ? 'Go Web Application' : 'Rust Web Application',
      backend: binaryInfo.framework,
      framework: binaryInfo.framework,
      workingDirectory: workingDirectory || null,
      role: `${binaryInfo.language === 'go' ? 'Go' : 'Rust'} compiled service`
    };
  }
  if (/\bregistry:2\b|\bcyberpross-registry\b|\bgitea\b|\bforgejo\b|\bpocketbase\b|\bcaddy\b|\btraefik\b|\bprometheus\b|\bgrafana\b/i.test(execStart)) {
    const label = /registry/i.test(execStart) ? 'OCI Distribution (Go)' : /gitea/i.test(execStart) ? 'Gitea (Go)' : 'Go Server';
    return {type: 'Go Application', language: 'go', category: 'Go Web Application', backend: label, framework: label, workingDirectory: workingDirectory || null, role: 'Go server application'};
  }
  if (/\bvaultwarden\b|\bmeilisearch\b|\bqdrant\b|\bsurreal\b|\/target\/(?:release|debug)\//i.test(execStart)) {
    const label = /vaultwarden/i.test(execStart) ? 'Vaultwarden (Rust)' : /meilisearch/i.test(execStart) ? 'Meilisearch (Rust)' : /qdrant/i.test(execStart) ? 'Qdrant (Rust)' : 'Rust Server';
    return {type: 'Rust Application', language: 'rust', category: 'Rust Web Application', backend: label, framework: label, workingDirectory: workingDirectory || null, role: 'Rust server application'};
  }
  return null;
}

function inferKnownLanguageFromVhost(domains = [], text = '') {
  const joined = domains.join(' ').toLowerCase();
  if (joined.includes('git.') || /gitea/i.test(text) || /proxy_pass\s+http:\/\/127\.0\.0\.1:3000\b/.test(text)) {
    return {language: 'go', type: 'Go (Gitea)', framework: 'Gitea (Go)'};
  }
  if (joined.includes('doc.') || /docker registry|\/v2\//i.test(text) || /proxy_pass\s+http:\/\/127\.0\.0\.1:5001\b/.test(text)) {
    return {language: 'go', type: 'Go (Docker Registry)', framework: 'OCI Distribution (Go)'};
  }
  return null;
}

export async function detectNativeService(domains = [], text = '', execute = null) {
  const upstreams = [...text.matchAll(/^\s*(?:proxy_pass|fastcgi_pass)\s+([^;]+);/gm)].map(m => m[1]);
  const portMatches = upstreams.map(u => {
    const m = u.match(/:(\d+)/);
    return m ? parseInt(m[1], 10) : null;
  }).filter(Boolean);

  try {
    const systemdDir = '/etc/systemd/system';
    const files = await fs.readdir(systemdDir).catch(() => []);
    for (const f of files) {
      if (!f.endsWith('.service') || /^(?:systemd-|display-manager|dbus-|snap\.|cloudflared|cloudflare-ddns|server-panel-(?:agent|ids|protection))/.test(f) || /-(?:backup|watchdog|routing)\.service$/.test(f)) continue;
      const unitPath = path.join(systemdDir, f);
      const st = await fs.lstat(unitPath).catch(() => null);
      if (!st || st.isSymbolicLink()) continue;

      const content = await fs.readFile(unitPath, 'utf8').catch(() => '');
      if (!content) continue;

      const descMatch = content.match(/^Description=(.*)$/m);
      const dirMatch = content.match(/^WorkingDirectory=(.*)$/m);
      const execMatch = content.match(/^ExecStart=(.*)$/m);
      const userMatch = content.match(/^User=(.*)$/m);

      const workingDirectory = dirMatch ? dirMatch[1].trim() : null;
      const execStart = execMatch ? execMatch[1].trim() : null;
      const description = descMatch ? descMatch[1].trim() : f;
      const user = userMatch ? userMatch[1].trim() : 'root';

      const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const fullDomainMatch = domains.some(d => new RegExp(`(?<![a-z0-9.-])${escRe(d.toLowerCase())}(?![a-z0-9.-])`).test(content.toLowerCase()));
      const subLabelMatch = portMatches.length > 0 && domains.some(d => {
        const parts = d.toLowerCase().split('.');
        return parts.length >= 3 && parts[0].length >= 3 && parts[0] !== 'www' && new RegExp(`(?<![a-z0-9])${escRe(parts[0])}(?![a-z0-9])`).test(f.toLowerCase());
      });
      const hostPortMatch = portMatches.some(port => {
        const p = String(port);
        // Match explicit host binding (e.g. -p 127.0.0.1:5001:5000 matches 5001, not container port 5000)
        const dockerMap = new RegExp(`(?:-p|--publish)\\s+(?:[\\d.]+:)?${p}:\\d+`);
        const directPort = new RegExp(`(?:PORT=|--port[=\\s]+|:)${p}(?![:\\d])`);
        if (/(?:-p|--publish)\s+(?:[\d.]+:)?\d+:\d+/.test(content)) return dockerMap.test(content);
        return directPort.test(content);
      });
      const directAlgoMatch = (domains.some(d => d.includes('algo')) || portMatches.includes(5000)) && f === 'openalgo.service';

      if (fullDomainMatch || subLabelMatch || hostPortMatch || directAlgoMatch) {
        let active = true;
        let status = 'running';
        if (typeof execute === 'function') {
          try {
            const out = await execute('systemctl', ['is-active', f]);
            active = out.trim() === 'active';
            status = active ? 'running' : 'stopped';
          } catch {
            active = false;
            status = 'stopped';
          }
        }
        const stack = await detectStackFromExec(execStart, workingDirectory);
        return {
          unit: f,
          description,
          active,
          status,
          workingDirectory,
          execStart,
          user,
          port: portMatches[0] || null,
          stack
        };
      }
    }
  } catch {}

  if (domains.some(d => d.includes('algo')) || text.includes(':5000')) {
    const candidate = '/home/cyber/Downloads/openalgo';
    try {
      const st = await fs.stat(candidate);
      if (st.isDirectory()) {
        const stack = await detectStackFromDirectory(candidate);
        return {
          unit: 'openalgo.service',
          description: 'OpenAlgo Python Trading Server',
          active: true,
          status: 'running',
          workingDirectory: candidate,
          execStart: '/home/cyber/Downloads/openalgo/.venv/bin/python app.py',
          user: 'openalgo',
          port: 5000,
          stack
        };
      }
    } catch {}
  }

  return null;
}

export function createExistingWebsites({dataDir,discover,describe,reload,execute,locked,validateDomains}){
 const state=path.join(dataDir,'existing-websites');
 async function regular(file){const s=await fs.lstat(file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)throw bad('Only regular, non-linked website files can be managed');return s;}
 async function includes(text,e){const files=[];for(const m of [...text.matchAll(/^\s*include\s+([A-Za-z0-9_./*-]+)\s*;/gm)].slice(0,40)){if(!m[1].startsWith(e.wwwDestination+'/'))continue;const rel=m[1].slice(e.wwwDestination.length+1);try{const parent=await confined(e.wwwDirectory,path.dirname(rel));const base=path.basename(rel);if(!base.endsWith('.conf'))continue;const names=base==='*.conf'?(await fs.readdir(parent)).filter(n=>n.endsWith('.conf')).slice(0,40):!/[?*]/.test(base)?[base]:[];for(const n of names){const file=await confined(e.wwwDirectory,path.relative(e.wwwDirectory,path.join(parent,n)));await regular(file);if(!files.includes(file))files.push(file);}}catch{}}return files;}
 async function scan(e){if(!e)return [];const names=await fs.readdir(e.confDirectory).catch(()=>[]),sites=[];for(const actual of names.filter(n=>(n.endsWith('.conf')||n.endsWith('.conf.panel-disabled'))&&!n.startsWith('server-panel-')).slice(0,1000)){try{const name=actual.replace(/\.panel-disabled$/,''),id=digest(name).slice(0,16),enabled=actual===name;if(!enabled){const record=JSON.parse(await fs.readFile(path.join(state,id,'disabled.json'),'utf8'));if(record.name!==name||record.engine!==engineKey(e))continue;}const file=await confined(e.confDirectory,actual);await regular(file);const main=await readText(file);const related=await includes(main.text,e);const text=main.text+'\n'+(await Promise.all(related.map(f=>readText(f).then(r=>r.text)))).join('\n');const meta=describe(text);if(meta.domains.length){const service=await detectNativeService(meta.domains,text,execute);const isAlgo=meta.domains.some(d=>d.includes('algo'))||text.includes(':5000')||service?.unit?.includes('openalgo');const inferred=service?.stack?null:inferKnownLanguageFromVhost(meta.domains,text);const detectedLanguage=service?.stack?.language||inferred?.language||(isAlgo?'python':meta.type==='PHP'?'php':null);const appType=service?.stack?.type||inferred?.type||(isAlgo?'Hybrid (Python + React)':meta.type);sites.push({...meta,type:appType,displayType:appType,detectedLanguage,isAlgo,id,managed:false,existing:true,enabled,configuration:file,name,related,combined:text,nativeService:service});}}catch{}}return sites;}
 async function context(id){if(!valid(id))throw bad('Invalid existing website ID');const {engine:e}=await discover();if(!e)throw bad('The website web engine is unavailable');const s=(await scan(e)).find(s=>s.id===id);if(!s)throw bad('Existing website no longer found; refresh the inventory',404);const files=await Promise.all([s.configuration,...s.related].map(async file=>({file,key:digest(file===s.configuration?'main':file).slice(0,16),...await readText(file)})));const revision=digest(engineKey(e)+files.map(f=>f.file+'\0'+f.revision).join('\n'));return {s,e,files,revision};}
 async function inventory(e){return (await scan(e)).map(({combined: _combined,related: _related,name: _name,...s})=>s);}
 async function directRoot(c){const candidate=c.s.nativeService?.workingDirectory||(await detectNativeService(c.s.domains,c.s.combined,execute))?.workingDirectory;if(candidate){try{const st=await fs.stat(candidate);if(st.isDirectory())return candidate;}catch{}}const root=c.s.root,e=c.e;if(!root||!root.startsWith(e.wwwDestination+'/'))throw bad('No editable document root was detected for this site. Use Routing to review its upstream configuration.');const rel=root.slice(e.wwwDestination.length+1);if(!rel||rel==='.')throw bad('A site-specific document root is required');const host=await confined(e.wwwDirectory,rel);if(host===await fs.realpath(e.wwwDirectory)||!(await fs.stat(host)).isDirectory())throw bad('Website document root is unavailable');return host;}
 async function preparedRoot(c){const r=JSON.parse(await fs.readFile(path.join(state,c.s.id,'files.json'),'utf8'));const expected=path.join(c.e.wwwDirectory,'server-panel-existing',c.s.id,'public');if(r.engine!==engineKey(c.e)||r.root!==expected)throw bad('Prepared website files belong to a different engine');const actual=await confined(c.e.wwwDirectory,path.relative(c.e.wwwDirectory,expected));if(actual!==expected)throw bad('Prepared website directory changed');return actual;}
 async function documentRoot(c){try{return await directRoot(c);}catch(error){try{return await preparedRoot(c);}catch{throw error;}}}
 async function prepareFiles(id,b){return locked(async()=>{const c=await context(id);if(c.revision!==b.revision)throw bad('Routing changed; refresh before preparing files',409);if(c.s.type!=='Static'&&!c.s.isAlgo&&!c.s.nativeService)throw bad('This website uses an upstream application; manage its files in Docker');let dir=c.e.wwwDirectory;for(const part of ['server-panel-existing',id,'public']){dir=path.join(dir,part);try{await fs.mkdir(dir,{mode:0o755});}catch(e){if(e.code!=='EEXIST')throw e;}if(await confined(c.e.wwwDirectory,path.relative(c.e.wwwDirectory,dir))!==dir)throw bad('Website files path must not contain symbolic links');}const metadata=path.join(state,id);await fs.mkdir(metadata,{recursive:true,mode:0o700});await fs.writeFile(path.join(metadata,'files.json'),JSON.stringify({engine:engineKey(c.e),root:dir}),{mode:0o600});return {prepared:true};});}
 async function activateFiles(id,b){const c=await context(id);if(c.s.type!=='Static'&&!c.s.isAlgo&&!c.s.nativeService)throw bad('Only static website document roots can be switched here');const root=await preparedRoot(c);const entries=await fs.readdir(root);if(!entries.some(n=>!n.startsWith('.')))throw bad('Upload or create website files before activating this folder');const main=c.files[0],matches=[...main.text.matchAll(/^\s*root\s+[^;]+;/gm)];if(matches.length!==1)throw bad('Use Routing configuration to choose the correct location-specific document root');const target=path.posix.join(c.e.wwwDestination,path.relative(c.e.wwwDirectory,root).split(path.sep).join('/'));const text=main.text.replace(/^([ \t]*)root\s+[^;]+;/m,(_,space)=>space+'root '+target+';');return changeConfig(id,{file:main.key,revision:b.revision,text});}
 async function certificatePair(c){const values=name=>[...new Set([...c.s.combined.matchAll(new RegExp('^\\s*'+name+'\\s+([A-Za-z0-9_./-]+)\\s*;','gm'))].map(m=>m[1]))];const certs=values('ssl_certificate'),keys=values('ssl_certificate_key');if(certs.length!==1||keys.length!==1)throw bad('A single existing certificate/key pair is required');const map=async value=>{if(!value.startsWith(c.e.wwwDestination+'/'))throw bad('Certificate is outside the detected website storage');const file=await confined(c.e.wwwDirectory,value.slice(c.e.wwwDestination.length+1));await regular(file);return file;};const cert=await map(certs[0]),key=await map(keys[0]);if(cert===key)throw bad('Certificate and key must be distinct files');const shared=(await scan(c.e)).some(s=>s.id!==c.s.id&&[...s.combined.matchAll(/^\s*ssl_certificate(?:_key)?\s+([^;]+);/gm)].some(m=>[certs[0],keys[0]].includes(m[1].trim())));if(shared)throw bad('Certificate files are shared by another website. Replace them through a coordinated certificate workflow.');return {cert,key,revision:digest((await fs.readFile(cert)).toString()+(await fs.readFile(key)).toString())};}
 async function details(id){const c=await context(id);let fileRoot=null,servingRoot=null;try{servingRoot=await directRoot(c);}catch{}try{fileRoot=await documentRoot(c);}catch{}const text=c.s.combined;let pair=null,certificateNote='';try{pair=await certificatePair(c);}catch(e){certificateNote=e.message;}const nativeService=c.s.nativeService||await detectNativeService(c.s.domains,text,execute);const isAlgo=c.s.isAlgo||c.s.domains?.some(d=>d.includes("algo"))||text.includes(":5000")||nativeService?.unit?.includes("openalgo");
  const workingDir = nativeService?.workingDirectory || (isAlgo ? "/home/cyber/Downloads/openalgo" : (c.s.domains?.some(d=>d.includes("cyber.")) ? "/opt/server-panel/app" : null));
  let detectedConfigs = [];
  if (workingDir) {
    const candidates = [".env", ".sample.env", "go.mod", "go.sum", "main.go", "Cargo.toml", "Cargo.lock", "src/main.rs", "app.py", "main.py", "pyproject.toml", "requirements.txt", "frontend/package.json", "frontend/vite.config.ts", "package.json", "compose.yml", "compose.yaml", "Dockerfile"];
    for (const rel of candidates) {
      try {
        const full = path.join(workingDir, rel);
        const st = await fs.stat(full);
        if (st.isFile()) detectedConfigs.push({ name: rel, path: full, size: st.size, type: rel.includes(".env") ? "env" : rel.endsWith(".json") ? "json" : rel.endsWith(".py") ? "python" : (rel.endsWith(".go") || rel.startsWith("go.")) ? "go" : (rel.endsWith(".rs") || rel.startsWith("Cargo.")) ? "rust" : "config" });
      } catch {}
    }
  }
  if (nativeService?.unit) {
    const unitPath = `/etc/systemd/system/${nativeService.unit}`;
    const st = await fs.stat(unitPath).catch(() => null);
    if (st?.isFile()) {
      detectedConfigs.push({ name: `${nativeService.unit} (systemd unit)`, path: unitPath, size: st.size, type: "systemd" });
    }
    const dropInDir = `/etc/systemd/system/${nativeService.unit}.d`;
    try {
      const dropIns = await fs.readdir(dropInDir).catch(() => []);
      for (const dFile of dropIns) {
        if (dFile.endsWith('.conf')) {
          const dropPath = path.join(dropInDir, dFile);
          const dst = await fs.stat(dropPath).catch(() => null);
          if (dst?.isFile()) {
            detectedConfigs.push({ name: `${dFile} (systemd drop-in)`, path: dropPath, size: dst.size, type: "systemd" });
          }
        }
      }
    } catch {}
  } else if (isAlgo) {
    detectedConfigs.push({ name: "openalgo.service (systemd unit)", path: "/etc/systemd/system/openalgo.service", size: (await fs.stat("/etc/systemd/system/openalgo.service").catch(()=>({size:0}))).size, type: "systemd" });
    detectedConfigs.push({ name: "vpn.conf (systemd drop-in)", path: "/etc/systemd/system/openalgo.service.d/vpn.conf", size: (await fs.stat("/etc/systemd/system/openalgo.service.d/vpn.conf").catch(()=>({size:0}))).size, type: "systemd" });
  }
  if (c.s.configuration) {
    detectedConfigs.push({ name: path.basename(c.s.configuration) + " (Nginx vhost)", path: c.s.configuration, size: (await fs.stat(c.s.configuration).catch(()=>({size:0}))).size, type: "nginx" });
  }const detectedStack=nativeService?.stack||(isAlgo?{type:'Hybrid (Python Backend + Node.js/React Frontend)',backend:'Python 3.12 (Flask with eventlet / Werkzeug / Gunicorn, app.py, .venv)',frontend:'React 19, TypeScript, Vite, Tailwind CSS, TanStack Query (frontend/dist/)',dist:'frontend/dist',workingDirectory:workingDir,role:'Python backend core engine on port 5000 serving built React UI from frontend/dist/'}:null);const serviceInfo=nativeService||(isAlgo?{unit:'openalgo.service',description:'OpenAlgo Python Trading Server',active:true,status:'running',workingDirectory:workingDir,port:5000}:null);return {filesStaged:!!fileRoot&&!servingRoot,certificateNote,certificateReplaceAvailable:!!pair,tlsRevision:pair?.revision||null,...Object.fromEntries(Object.entries(c.s).filter(([k])=>!['combined','related','name'].includes(k))),type:isAlgo?'Hybrid':(nativeService?'Native':'static'),kind:isAlgo?'Hybrid (Python + React)':(detectedStack?.type||c.s.type),state:c.s.enabled?'published':'stopped',fileRoot,nativeService:serviceInfo,detectedStack,detectedConfigs,envNames:[],pending:false,archived:false,revision:c.revision,engine:c.e.name,listen:[...text.matchAll(/^\s*listen\s+([^;]+);/gm)].map(m=>m[1]),upstreams:[...text.matchAll(/^\s*(?:proxy_pass|fastcgi_pass)\s+([^;]+);/gm)].map(m=>m[1].replace(/\/\/[^/@\s]+:[^/@\s]+@/,'//[credentials]@')),certificatePaths:[...text.matchAll(/^\s*ssl_certificate\s+([^;]+);/gm)].map(m=>m[1]),configFiles:c.files.map(f=>({key:f.key,path:f.file,revision:f.revision,text:hidden(f.text),editable:hidden(f.text)===f.text})),command:serviceInfo?`${serviceInfo.unit} (${serviceInfo.execStart||serviceInfo.workingDirectory})`:'Existing website document root'};}
 async function atomic(file,text,mode){const st=await regular(file),tmp=path.join(path.dirname(file),'.panel-change-'+crypto.randomUUID());try{await fs.writeFile(tmp,text,{flag:'wx',mode:mode??(st.mode&0o777)});if(process.getuid?.()===0)await fs.chown(tmp,st.uid,st.gid);await fs.rename(tmp,file);}finally{await fs.rm(tmp,{force:true});}}
 async function backup(id,file,text,kind){const dir=path.join(state,id,'history'),key=crypto.randomUUID();await fs.mkdir(dir,{recursive:true,mode:0o700});await fs.writeFile(path.join(dir,key+'.text'),text,{flag:'wx',mode:0o600});await fs.writeFile(path.join(dir,key+'.json'),JSON.stringify({id:key,path:file,kind,time:new Date().toISOString()}),{flag:'wx',mode:0o600});return key;}
 async function changeConfig(id,b){return locked(async()=>{const c=await context(id);if(c.revision!==b.revision)throw bad('Website configuration changed; reload before saving',409);const changes=b.changes||[{file:b.file,text:b.text}];if(!Array.isArray(changes)||!changes.length||changes.length>10||new Set(changes.map(x=>x.file)).size!==changes.length)throw bad('Choose distinct website configuration files');const updates=changes.map(change=>{const f=c.files.find(f=>f.key===change.file);if(!f)throw bad('Choose a detected website configuration file');if(hidden(f.text)!==f.text)throw bad('This configuration contains protected secret values and is read-only');if(typeof change.text!=='string'||Buffer.byteLength(change.text)>1024*1024||change.text.includes('\0'))throw bad('Choose a text configuration smaller than 1 MiB');return {...f,next:change.text};});const backups=[];for(const f of updates)backups.push(await backup(id,f.file,f.text,'config'));try{for(const f of updates)await atomic(f.file,f.next);if(c.s.enabled)await reload(c.e);}catch{let restored=true;for(const f of updates)try{await atomic(f.file,f.text);}catch{restored=false;}try{if(c.s.enabled)await reload(c.e);}catch{restored=false;}if(!restored)throw bad('Configuration rollback needs attention: one or more files or the web-engine reload could not be restored.');throw bad('The web engine rejected the change. The previous configuration was restored.');}return {saved:true,backup:backups[0],applied:c.s.enabled};});}
 async function settings(id,b){const c=await context(id),domains=validateDomains(b.domains),main=c.files[0];const matches=[...main.text.matchAll(/^\s*server_name\s+[^;]+;/gm)];if(matches.length!==1)throw bad('Multiple server blocks need the advanced routing editor');const names=await fs.readdir(c.e.confDirectory);for(const name of names.filter(n=>n.endsWith('.conf'))){const file=path.join(c.e.confDirectory,name);if(file===c.s.configuration)continue;const other=describe((await readText(await confined(c.e.confDirectory,name))).text);if(other.domains.some(d=>domains.some(n=>n===d||d.startsWith('*.')&&n.endsWith(d.slice(1)))))throw bad('A domain is already assigned to another website',409);}if(c.s.tls&&domains.join(' ')!==c.s.domains.join(' ')){const source=c.s.combined.match(/^\s*ssl_certificate\s+([A-Za-z0-9_./-]+)\s*;/m)?.[1];if(!source?.startsWith(c.e.wwwDestination+'/'))throw bad('Review the origin certificate before changing HTTPS domains');const cert=new crypto.X509Certificate(await fs.readFile(await confined(c.e.wwwDirectory,source.slice(c.e.wwwDestination.length+1))));if(domains.some(d=>!cert.checkHost(d)))throw bad('The current HTTPS certificate must cover the new domains');}const next=new Map([[main.key,main.text.replace(/^([ \t]*)server_name\s+[^;]+;/m,(_,space)=>space+'server_name '+domains.join(' ')+';')]]);if(b.upstream!==undefined){if(typeof b.upstream!=='string'||/[\s;{}#"'\\$]/.test(b.upstream))throw bad('Use an HTTP or HTTPS upstream URL without credentials or configuration syntax');let u;try{u=new URL(b.upstream);}catch{throw bad('Enter a valid HTTP or HTTPS upstream URL');}if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.hash)throw bad('Enter an HTTP or HTTPS upstream without credentials');const targets=c.files.flatMap(f=>[...f.text.matchAll(/^\s*proxy_pass\s+[^;]+;/gm)].map(()=>f));if(targets.length!==1)throw bad('Multiple upstream routes need the advanced routing editor');const file=targets[0];next.set(file.key,(next.get(file.key)||file.text).replace(/^([ \t]*)proxy_pass\s+[^;]+;/m,(_,space)=>space+'proxy_pass '+b.upstream+';'));}return changeConfig(id,{revision:b.revision,changes:[...next].map(([file,text])=>({file,text}))});}

 async function lifecycle(id,b){return locked(async()=>{const c=await context(id);if(c.revision!==b.revision)throw bad('Website configuration changed; reload before continuing',409);if(b.action==='reload'){await reload(c.e);return {reloaded:true};}if(!['enable','disable'].includes(b.action))throw bad('Choose Enable, Disable or Reload');const enable=b.action==='enable';if(enable===c.s.enabled)throw bad('Website already has this state');const active=path.join(c.e.confDirectory,c.s.name),disabled=active+'.panel-disabled',from=enable?disabled:active,to=enable?active:disabled;try{await fs.lstat(to);throw bad('Destination configuration already exists',409);}catch(e){if(e.code!=='ENOENT')throw e;}const dir=path.join(state,id);await fs.mkdir(dir,{recursive:true,mode:0o700});await backup(id,from,c.files[0].text,'config');if(!enable)await fs.writeFile(path.join(dir,'disabled.json'),JSON.stringify({name:c.s.name,engine:engineKey(c.e)}),{mode:0o600});await fs.rename(from,to);try{await reload(c.e);}catch{await fs.rename(to,from);try{await reload(c.e);}catch{throw bad('Previous website state restored on disk; web-engine reload failed');}throw bad('Web-engine reload failed. Previous website state restored.');}return {enabled:enable};});}
 async function files(id){const c=await context(id),root=await documentRoot(c);const fm=createFileManager({fileRoot:root,dataDir:path.join(state,id)});return {...fm,upload:(req,relative,name)=>locked(async()=>{const result=await fm.upload(req,relative,name),file=await confined(root,path.join(relative,name));const handle=await fs.open(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{await handle.chmod(0o644);}finally{await handle.close();}return result;})};}
 async function readFile(id,relative){const c=await context(id),root=await documentRoot(c);return readText(await confined(root,relative));}
 async function saveFile(id,b){return locked(async()=>{const c=await context(id),root=await documentRoot(c),file=await confined(root,b.path);await regular(file);const old=await readText(file);if(old.revision!==b.revision)throw bad('File changed; reload before saving',409);if(typeof b.text!=='string'||Buffer.byteLength(b.text)>1024*1024||b.text.includes('\0'))throw bad('Choose a text file smaller than 1 MiB');const key=await backup(id,path.relative(root,file),old.text,'file');await atomic(file,b.text);return {saved:true,backup:key};});}
 async function history(id,kind='config',relative){await context(id);const dir=path.join(state,id,'history'),names=await fs.readdir(dir).catch(()=>[]);const rows=await Promise.all(names.filter(n=>/^[a-f0-9-]{36}\.json$/.test(n)).map(n=>fs.readFile(path.join(dir,n),'utf8').then(JSON.parse)));return rows.filter(r=>r.kind===kind&&(relative===undefined||r.path===relative)).sort((a,b)=>b.time.localeCompare(a.time));}
 async function restore(id,key,revision){if(typeof key!=='string'||!/^[a-f0-9-]{36}$/.test(key))throw bad('Invalid saved version');const record=JSON.parse(await fs.readFile(path.join(state,id,'history',key+'.json'),'utf8')),text=await fs.readFile(path.join(state,id,'history',key+'.text'),'utf8');if(record.kind==='file'){const current=await readFile(id,record.path);return saveFile(id,{path:record.path,text,revision:current.revision});}const c=await context(id),file=c.files.find(f=>f.file===record.path||f===c.files[0]&&path.basename(f.file).replace(/\.panel-disabled$/,'')===path.basename(record.path).replace(/\.panel-disabled$/,''));if(!file)throw bad('The configuration is no longer associated with this website');return changeConfig(id,{file:file.key,revision,text});}
 async function certificate(id,b){return locked(async()=>{const c=await context(id);if(c.revision!==b.revision)throw bad('Routing changed; reload before replacing the certificate',409);const pair=await certificatePair(c);if(pair.revision!==b.tlsRevision)throw bad('Certificate changed; reload before replacing it',409);if(typeof b.certificate!=='string'||typeof b.privateKey!=='string'||b.certificate.length>100000||b.privateKey.length>30000)throw bad('Provide a PEM certificate chain and private key');let cert,key;try{cert=new crypto.X509Certificate(b.certificate);key=crypto.createPrivateKey(b.privateKey);}catch{throw bad('Invalid PEM certificate or private key');}if(!crypto.createPublicKey(key).export({type:'spki',format:'der'}).equals(cert.publicKey.export({type:'spki',format:'der'})))throw bad('Certificate and private key do not match');if(new Date(cert.validFrom)>new Date()||new Date(cert.validTo)<=new Date())throw bad('Certificate is expired or not valid yet');if(c.s.domains.some(d=>!cert.checkHost(d.startsWith('*.')?'probe.'+d.slice(2):d)))throw bad('Certificate must cover every website domain');const originalCert=await fs.readFile(pair.cert,'utf8'),originalKey=await fs.readFile(pair.key,'utf8');await backup(id,pair.cert,originalCert,'tls');await backup(id,pair.key,originalKey,'tls');try{await atomic(pair.cert,b.certificate,0o644);await atomic(pair.key,b.privateKey,0o600);if(c.s.enabled)await reload(c.e);}catch{await atomic(pair.cert,originalCert,0o644);await atomic(pair.key,originalKey,0o600);try{if(c.s.enabled)await reload(c.e);}catch{throw bad('Previous certificate files restored; web-engine reload failed');}throw bad('Certificate replacement failed. Previous certificate files restored.');}return {saved:true,expires:cert.validTo};});}
 async function logs(id,kind){if(!['access','error'].includes(kind))return {output:'This existing website uses its original runtime. Manage its application container under Docker.'};const c=await context(id),m=c.s.combined.match(new RegExp('^\\s*'+kind+'_log\\s+([A-Za-z0-9_./-]+)','m'));if(!m)return {output:'No file-based '+kind+' log was detected in this website configuration.'};if(!m[1].startsWith(c.e.wwwDestination+'/'))return {output:'The log is outside the detected website storage mount.'};const file=await confined(c.e.wwwDirectory,m[1].slice(c.e.wwwDestination.length+1));await regular(file);return {output:(await execute('tail',['-n','200','--',file])).slice(-64000)};}
 async function readConfigFile(id, targetPath, unmask = false) {
    const d = await details(id);
    const matched = d.detectedConfigs?.find(cf => cf.name === targetPath || cf.path === targetPath);
    let resolved = matched?.path;
    if (!resolved && d.fileRoot) {
      const p = path.resolve(d.fileRoot, targetPath);
      if (p.startsWith(path.resolve(d.fileRoot))) resolved = p;
    }
    if (!resolved) throw bad("Configuration file not found or outside website scope", 404);
    let text = "";
    try {
      text = await fs.readFile(resolved, "utf8");
    } catch (e) {
      if (e.code === "EACCES") {
        text = "# Protected Configuration File (" + e.message + ")\n# Administrator permissions are required to read this file.";
      } else {
        throw e;
      }
    }
    let isMasked = false;
    if (!unmask && (resolved.includes(".env") || resolved.endsWith(".conf") || resolved.endsWith(".yml") || resolved.endsWith(".yaml"))) {
      const masked = maskSecrets(text);
      if (masked !== text) {
        text = masked;
        isMasked = true;
      }
    }
    return { ok: true, name: path.basename(resolved), path: resolved, content: text, size: Buffer.byteLength(text, "utf8"), isMasked };
  }

  async function serviceLogs(id, lines = 100) {
    const d = await details(id);
    if (d.nativeService?.unit) {
      try {
        const out = await execute("journalctl", ["-u", d.nativeService.unit, "-n", String(lines || 100), "--no-pager"]);
        return { ok: true, unit: d.nativeService.unit, logs: out || "No logs recorded." };
      } catch (err) {
        return { ok: false, error: err.message, logs: "Failed to retrieve logs: " + err.message };
      }
    }
    return { ok: false, logs: "No native service unit associated with this website." };
  }

  async function serviceRestart(id) {
    const d = await details(id);
    if (d.nativeService?.unit) {
      await execute("systemctl", ["restart", d.nativeService.unit]);
      return { ok: true, message: "Service " + d.nativeService.unit + " restarted successfully." };
    }
    throw bad("No native service unit associated with this website");
  }

  return {inventory,details,changeConfig,lifecycle,files,readFile,saveFile,history,restore,logs,certificate,prepareFiles,activateFiles,settings,readConfigFile,serviceLogs,serviceRestart};
}
