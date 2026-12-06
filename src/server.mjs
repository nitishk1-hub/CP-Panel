import {validateDeployment} from './deployment-validation.mjs';
import {operationClientFromEnvironment} from './operation-client.mjs';
import {ensureStateSchema} from './state-schema.mjs';
import {createAudit} from './audit.mjs';
import {createWebEngine} from './web-engine.mjs';
import Negotiator from 'negotiator';
import {panelBuild} from './panel-build.mjs';
import {createMCPOAuth} from './mcp-oauth.mjs';
import {createMCPHTTP} from './mcp-http.mjs';
import {createPanelAccess,panelUpstream} from './panel-access.mjs';
import {createAIAccess,authorizeAI} from './ai-access.mjs';
import {runAICommand} from './ai-command.mjs';
import {createSecurityCenter} from './security-center/index.mjs';
import {securityTile} from './security-center/tiles.mjs';
import {csvCell} from './security-center/events.mjs';
import {createTasks} from './tasks.mjs';
import {createDatabases} from './databases.mjs';
import {createThreatSecurity} from './threat-security.mjs';
import {createDockerRegistries} from './docker-registries.mjs';
import {createWireGuard} from './wireguard.mjs';
import {productionReadiness} from './readiness.mjs';
import {createReadinessAutomation} from './readiness-automation.mjs';
import {createWebsites} from './websites.mjs';
import {createHostService} from './host-service.mjs';
import {attachTerminal} from './interactive-terminal.mjs';
import {firewallManager} from './firewall.mjs';
import {createFileManager} from './file-manager.mjs';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { detect, deploymentPlan } from './detect.mjs';
import {metrics,gpuMetrics,dockerSnapshot,invalidateDockerSnapshotCache,confined,readText,saveText,dockerPackages,composeFile,containerAction,privileged,bad} from './management.mjs';
import {identityStore} from './identity.mjs';
import {createDockerMaintenance,cleanupCommand} from './docker-maintenance.mjs';
import {createCloudflare} from './cloudflare.mjs';
import {createCloudflareDns} from './cloudflare-dns.mjs';
import {createDockerWorkspace} from './docker-workspace.mjs';
import {createGrafana,formatPrometheusMetrics} from './grafana.mjs';
import {createGraphifyBridge} from './graphify-bridge.mjs';
import {createAppsCatalog} from './apps-catalog.mjs';
import {createCloudBackup} from './cloud-backup.mjs';
import {createAcmeClient} from './acme-ssl.mjs';
import {createCronManager} from './cron-manager.mjs';
import {createNotifications} from './notifications.mjs';
import {handleApt,handleGit,handleDockerBuild,handleSecurityInspect,handleNetworkInspect,handleTestRunner,handleProjectRead,handleProjectEdit,handleSecrets,handleDeploy,handleDockerSecurityInspect,handleLogsCorrelate,handleSecurityScan,handleBackup,handleWafVerify,handleAppInventory} from './ai-operations.mjs';
import {scanApplications,getApplicationConfig,getApplicationLogs,restartApplication} from './applications.mjs';
import {traceListeningApplications} from './runtime-tracer.mjs';
import {createAiEngine} from './ai-engine.mjs';
import {createKnowledgeBase} from './knowledge.mjs';
import {createAiChatStore} from './ai-chat-store.mjs';
import {createFindingsStore} from './findings-store.mjs';
import {createSandbox} from './sandbox.mjs';
import {handleAiEngineRoutes} from './routes/ai-engine-routes.mjs';
import {handleAiWorkspaceRoutes} from './routes/ai-workspace-routes.mjs';
import {createAiWorkspace} from './ai-workspace.mjs';
import {handleFtpRoutes} from './routes/ftp-routes.mjs';
import {handleFindingsRoutes,readLatestDailyBackupManifest} from './routes/findings-routes.mjs';
import {createFtpService} from './ftp.mjs';
import {createUptimeMonitor} from './uptime-monitor.mjs';
import {createCapacityForecast} from './capacity-forecast.mjs';
import {createTimeline} from './timeline.mjs';
import {aiStackStatus,controlAiStack,readMeminfo,dropCaches} from './system-resources.mjs';
import {createGitDeploy} from './git-deploy.mjs';
import {readSmartHealth,runLocalBackupRestoreDrill} from './smart-health.mjs';
import {auditContainerIsolation} from './container-audit.mjs';
import {tools,toolScope} from './mcp-tools.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const assets=new Map([['/manifest.webmanifest',['manifest.webmanifest','application/manifest+json']],['/panel-icon.svg',['panel-icon.svg','image/svg+xml']],['/fonts/fira-sans-latin-400-normal.woff2',['fonts/fira-sans-latin-400-normal.woff2','font/woff2']],['/fonts/fira-sans-latin-500-normal.woff2',['fonts/fira-sans-latin-500-normal.woff2','font/woff2']],['/fonts/fira-sans-latin-600-normal.woff2',['fonts/fira-sans-latin-600-normal.woff2','font/woff2']],['/fonts/fira-sans-latin-700-normal.woff2',['fonts/fira-sans-latin-700-normal.woff2','font/woff2']],['/fonts/fira-code-latin-400-normal.woff2',['fonts/fira-code-latin-400-normal.woff2','font/woff2']],['/fonts/fira-code-latin-500-normal.woff2',['fonts/fira-code-latin-500-normal.woff2','font/woff2']],['/fonts/fira-code-latin-600-normal.woff2',['fonts/fira-code-latin-600-normal.woff2','font/woff2']],['/ai-login.css',['ai-login.css','text/css']],['/ai-login.js',['ai-login.js','text/javascript']],['/ftp.js',['ftp.js','text/javascript']],['/ai-engine.js',['ai-engine.js','text/javascript']],['/tasks.js',['tasks.js','text/javascript']],['/databases.js',['databases.js','text/javascript']],['/',['index.html','text/html']],['/app.js',['app.js','text/javascript']],['/third-party-notices.txt',['third-party-notices.txt','text/plain']],['/network-system.js',['network-system.js','text/javascript']],['/websites.js',['websites.js','text/javascript']],['/system-tools.js',['system-tools.js','text/javascript']],['/tools-bundle.js',['tools-bundle.js','text/javascript']],['/xterm.css',['xterm.css','text/css']],['/host-overview.js',['host-overview.js','text/javascript']],['/docker-workspace.js',['docker-workspace.js','text/javascript']],['/style.css',['style.css','text/css']]]);
const protectedChatAssets=new Map([['/ai-chat',['ai-chat.html','text/html']],['/ai-chat/',['ai-chat.html','text/html']],['/ai-chat.css',['ai-chat.css','text/css']],['/ai-chat.js',['ai-chat.js','text/javascript']]]);
const loopbackAddresses=new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
// Resolve the real client identity when a trusted loopback proxy terminates the connection.
// CF-Connecting-IP is set authoritatively by cloudflared; otherwise the last X-Forwarded-For hop
// is the closest trusted proxy. Untrusted peers are always identified by their socket address.
export function resolveClientKey(peer,headers={}){
  if(!loopbackAddresses.has(peer))return peer;
  const cf=headers['cf-connecting-ip'];
  if(typeof cf==='string'){const t=cf.trim();if(t&&t.length<=45&&/^[0-9a-fA-F:.]+$/.test(t))return t;}
  const xff=headers['x-forwarded-for'];
  if(typeof xff==='string'){const parts=xff.split(',').map(s=>s.trim()).filter(Boolean);const last=parts[parts.length-1];if(last&&last.length<=45&&/^[0-9a-fA-F:.]+$/.test(last))return last;}
  return peer;
}
export async function createPanel({dataDir=process.env.PANEL_DATA_DIR||path.join(root,'var'),port=8787,fileRoot=process.env.PANEL_FILE_ROOT||'/',dockerMaintenance=createDockerMaintenance(),dockerWorkspace,cloudflareService,grafanaService,hostService,websiteService,wireguardService,automaticVerification=true,readinessService,registryService,wafService,networkGuardService,networkIDSService,threatSecurityService,databaseService,taskService,securityCenterService,panelAccessRequest,webEngineService,aiEngineService,ftpService,knowledgeService,sandboxService}={}) {
  await fs.mkdir(dataDir,{recursive:true,mode:0o700});
  if(process.env.PANEL_REQUIRE_SETUP==='1'){let seeded;try{seeded=JSON.parse(await fs.readFile(path.join(dataDir,'users.json'),'utf8'));}catch{}if(!Array.isArray(seeded)||!seeded.some(u=>u.enabled&&u.role==='admin'&&(u.authSource||'local')==='local'&&!u.mustChangePassword))throw new Error('Complete the installer before starting the production service.');}
  await ensureStateSchema(dataDir);
  const identity=await identityStore(dataDir),jobs=taskService||await createTasks({dataDir}),databasePlans=new Map();
  const aiAccess=await createAIAccess({dataDir,identity});
  const cloudflare=cloudflareService||createCloudflare({dataDir});
  const aiEngine=aiEngineService||createAiEngine({root,dataDir});
  const knowledge=knowledgeService||createKnowledgeBase({dataDir});
  const aiChatStore=createAiChatStore({dataDir});
  const aiWorkspace=createAiWorkspace({dataDir});
  const findingsStore=createFindingsStore({dataDir});
  const sandbox=sandboxService||createSandbox();
  const knowledgeSyncTimer=automaticVerification?setInterval(()=>{knowledge.sync().then(()=>knowledge.syncEmbeddings({maxDocs:300})).catch(()=>{});},15*60*1000):null;
  if(knowledgeSyncTimer)knowledgeSyncTimer.unref();
  const capacityForecast=createCapacityForecast({dataDir,sample:async()=>{const m=await metrics().catch(()=>null);const d=m?.disk;return d&&Number.isFinite(d.total)&&Number.isFinite(d.used)?{total:d.total,used:d.used}:null;}});
  const capacityTimer=setInterval(()=>{capacityForecast.observe().catch(()=>{});},30*60*1000);
  if(capacityTimer)capacityTimer.unref();
  const capacityInitialTimer=setTimeout(()=>capacityForecast.observe().catch(()=>{}),60_000);if(capacityInitialTimer)capacityInitialTimer.unref();
  const notifications=createNotifications({dataDir});
  const uptimeMonitor=createUptimeMonitor({dataDir,notifications});
  const gitDeploy=createGitDeploy({dataDir,notifications});
  if(automaticVerification)uptimeMonitor.start();
  const grafana=grafanaService||createGrafana({
    dataDir,
    panelPort:()=>server.address()?.port||port,
    localAi:payload=>aiEngine.gatewayFetch('/api/v1/playground',{method:'POST',body:payload,timeoutMs:45000}),
    localAiStream:(payload,opts)=>aiEngine.gatewayStream('/api/v1/playground',{method:'POST',body:payload,timeoutMs:90000,...opts}),
    diagTools:{
      uptime:async()=>{
        const u=await uptimeMonitor.list();
        const items=u.items||[];
        const down=items.filter(x=>x.lastStatus==='down');
        return {
          summary:`${u.summary.up}/${u.summary.total} up${down.length?', '+down.length+' down':''}`,
          snippet:items.map(x=>`${x.name} (${x.target}): ${x.lastStatus.toUpperCase()} ${x.lastLatencyMs}ms, 24h=${x.uptime24h??'n/a'}%${x.lastTlsDays!==null?', TLS '+x.lastTlsDays+'d':''}${x.lastError?', err='+x.lastError:''}`).join('\n')
        };
      },
      smart:async()=>{
        const sm=await readSmartHealth();
        return {
          summary:`${sm.summary.healthy}/${sm.summary.total} disks healthy`,
          snippet:(sm.disks||[]).map(d=>`${d.device} (${d.model}, ${d.size}): ${d.status} temp=${d.temperatureC??'n/a'}C poh=${d.powerOnHours??'n/a'}h realloc=${d.reallocatedSectors??'n/a'} wear=${d.wearPercent??'n/a'}% — ${d.note}`).join('\n')
        };
      },
      findings:async()=>{
        const inv=findingsStore.summary();
        return {
          summary:`${inv.total||0} open findings (${inv.critical||0} critical, ${inv.high||0} high)`,
          snippet:JSON.stringify(inv).slice(0,800)
        };
      },
      logs:async(promptText)=>{
        const lc=await handleLogsCorrelate({limit:30,query:/error|fail|500|502|crash/i.test(promptText)?'error':''}).catch(()=>null);
        if(!lc)return {summary:'Log correlator unavailable',snippet:'No correlated logs available'};
        const lines=(lc.logs||[]).slice(0,20).map(l=>`[${l.source}/${l.service||'sys'}] (${l.level||'info'}) ${l.message||''}`);
        return {summary:`${lines.length} correlated log lines (${lc.totalFound||0} total)`,snippet:lines.join('\n').slice(0,900)};
      }
    },
    knowledgeSearch:(q,opts)=>knowledge.search(q,opts)
  });
  const firewall=firewallManager(),fileManager=createFileManager({fileRoot,dataDir});
  const wireguard=wireguardService||createWireGuard({dataDir});
  const websites=websiteService||createWebsites({dataDir,validatePublished:async(site,engine,roots)=>{
    const config=path.join(dataDir,'security-center/coraza/Caddyfile'),coraza=await fs.access(config).then(()=>({config}),()=>null);
    return validateDeployment({coraza,files:site.type==='static'?[{path:path.join(roots.app,'public'),...(engine.kind==='native'&&engine.workerUser?{reader:engine.workerUser}:{})}]:[],upstreams:site.type==='proxy'?[site.upstream]:[],http:[{url:'http://127.0.0.1:'+site.listenPort+'/',host:site.domains[0],statuses:[200,201,204,301,302,307,308]}]});
  }});
  const webEngine=webEngineService||createWebEngine({dataDir});
  const databases=databaseService||createDatabases();
  const registries=registryService||createDockerRegistries({dataDir});
  const threat=threatSecurityService||createThreatSecurity({dataDir,notify:(p)=>notifications.dispatchAlert(p)});
  const securityCenter=securityCenterService||createSecurityCenter({dataDir,threat});
  const securityLimits=new Map();
  const workspace=dockerWorkspace||createDockerWorkspace({dataDir});
  const appsCatalog=createAppsCatalog({workspace,websites,jobs});
  const cloudBackup=createCloudBackup({dataDir});
  const acmeClient=createAcmeClient({dataDir});
  const cloudflareDns=createCloudflareDns({dataDir,acmeClient});
  const cronManager=createCronManager({dataDir,cloudBackup,dockerMaintenance,acmeClient,notifications});
  const ftp=ftpService||createFtpService({dataDir});
  cronManager.startScheduler();
  async function getGiteaAuthHeaders(extra={}){
    let token=(process.env.GITEA_API_TOKEN||'').trim();
    if(!token){
      try{token=(await fs.readFile(path.join(dataDir,'gitea.token'),'utf8')).trim();}catch{}
    }
    return token?{...extra,Authorization:`token ${token}`}:{...extra};
  }
  const graphify=createGraphifyBridge({
    roots:[path.join(root,'graphify-out'),path.join(dataDir,'graphify-out'),process.env.GRAPHIFY_OUT_DIR].filter(Boolean),
    getDigestContext:async()=>{
      const [m,d,w,g,s,gitStatus,regStatus,aiOv,kbSt,ftpSt]=await Promise.all([
        metrics().catch(()=>null),
        dockerSnapshot({includeStats:false}).catch(()=>null),
        websites.inventory().catch(()=>null),
        grafana.status().catch(()=>null),
        securityCenter.overview().catch(()=>null),
        getGiteaAuthHeaders().then(headers=>fetch('http://127.0.0.1:3000/api/v1/user/repos',{headers,signal:AbortSignal.timeout(2000)})).then(r=>r.ok?r.json():[]).catch(()=>[]),
        fetch('http://127.0.0.1:5001/v2/_catalog',{signal:AbortSignal.timeout(2000)}).then(r=>r.ok?r.json():{}).catch(()=>({})),
        aiEngine.overview().catch(()=>null),
        knowledge.status().catch(()=>null),
        ftp.status().catch(()=>null)
      ]);
      const mirrors=Array.isArray(gitStatus)?gitStatus.filter(r=>r.mirror):[];
      return {
        host:m?{hostname:m.hostname,cpuPercent:Number(m.cpu.toFixed(1)),memoryUsedGiB:Number((m.memory.used/1024**3).toFixed(2)),memoryTotalGiB:Number((m.memory.total/1024**3).toFixed(2)),diskFreeGiB:Number((m.disk.available/1024**3).toFixed(2)),uptimeHours:Math.round(m.uptime/3600),gpus:m.gpus?.count?{count:m.gpus.count,maxTempC:m.gpus.summary?.maxTemperatureC??null,memoryPercent:m.gpus.summary?.memoryPercent??null,devices:m.gpus.gpus.map(x=>({name:x.name,vendor:x.vendor,tempC:x.temperatureC,utilPct:x.utilizationPercent,vramUsedMiB:x.memoryUsedMiB,vramTotalMiB:x.memoryTotalMiB,vramPct:x.memoryPercent,fanPct:x.fanSpeedPercent,powerW:x.powerDrawW,pstate:x.pstate}))}:null}:null,
        grafana:g?{active:g.active,healthy:g.healthy,localURL:g.localURL,pollMode:g.pollMode,intervalMs:g.effectiveIntervalMs}:null,
        aiEngine:aiOv?{online:!aiOv.offline,activeModel:aiOv.active_model||null,workers:(aiOv.workers||[]).map(x=>({name:x.name,state:x.state,model:x.loaded_model}))}:null,
        knowledgeBase:kbSt?{documents:kbSt.totalDocuments,chunks:kbSt.totalChunks,dir:kbSt.knowledgeDir}:null,
        ftp:ftpSt?{active:Boolean(ftpSt.service?.active),domain:ftpSt.config?.domain,accounts:(ftpSt.accounts||[]).length}:null,
        containers:d?.containers?d.containers.map(c=>({name:c.Names,state:c.State,status:c.Status})):[],
        websites:w?[...(w.sites||[]).map(x=>({domains:x.domains,type:x.type,state:x.state})),...(w.external||[]).map(x=>({domains:x.domains,type:x.type,enabled:x.enabled}))]:[],
        git:{active:Array.isArray(gitStatus),reposTotal:Array.isArray(gitStatus)?gitStatus.length:0,mirrors:mirrors.map(x=>({name:x.name,upstream:x.original_url,interval:x.mirror_interval}))},
        dockerRegistry:{endpoint:'doc.cyberpross.cc',repositories:Array.isArray(regStatus.repositories)?regStatus.repositories:[]},
        security:{mode:'direct-ingress',direct:true}
      };
    }
  });
  let publicURL=process.env.PANEL_PUBLIC_URL?new URL(process.env.PANEL_PUBLIC_URL):null;
  const panelAccess=await createPanelAccess({dataDir,initialOrigin:publicURL?.origin,localPort:()=>server.address()?.port||port,request:panelAccessRequest,onChange:url=>{publicURL=url;interactiveTerminal.closeAll();}});
  publicURL=panelAccess.get();
  if(publicURL&&(publicURL.protocol!=='https:'||publicURL.username||publicURL.password||publicURL.pathname!=='/'||publicURL.search||publicURL.hash))throw new Error('PANEL_PUBLIC_URL must be a clean HTTPS origin');
  const body=async(req)=>{const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>3*1024*1024)throw bad('Request too large',413);chunks.push(chunk);}try{const parsed=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');if(!parsed||Array.isArray(parsed)||typeof parsed!=='object')throw Error('object required');return parsed;}catch{throw bad('Provide a valid JSON object');}};
  const build=await panelBuild(root);
  const staticAssetCache=new Map();
  const staticGzipCache=new Map();
  const compressibleMime=t=>/^(text\/|application\/javascript|application\/json|image\/svg\+xml)/i.test(t);
  async function loadCachedStatic(file,type){
    let entry=staticAssetCache.get(file);
    if(entry)return entry;
    const raw=await fs.readFile(path.join(root,'public',file));
    const canCompress=compressibleMime(type)&&raw.length>=1024;
    const [br,gz]=canCompress?await Promise.all([
      new Promise((resolve,reject)=>zlib.brotliCompress(raw,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:4}},(e,buf)=>e?reject(e):resolve(buf))),
      new Promise((resolve,reject)=>zlib.gzip(raw,{level:6},(e,buf)=>e?reject(e):resolve(buf)))
    ]):[null,null];
    entry={raw,br,gz};
    staticAssetCache.set(file,entry);
    return entry;
  }
  async function serveStaticFile(req,res,url,file,type,styleNonce){
    if(file.endsWith('.html')){
      const entry=await loadCachedStatic(file,type);
      const html=entry.raw.toString('utf8').replace(/(src|href)="(\/[^"]+\.(?:js|css))"/g,`$1="$2?v=${build}"`).replace('</head>',`<meta name="style-nonce" content="${styleNonce}"></head>`);
      const headers={'Content-Type':type,'Cache-Control':'no-store'};
      const encoding=new Negotiator(req).encoding(['gzip','identity']);
      if(encoding==='gzip'&&html.length>1024){
        // Gzip off the event loop (nonce is per-request, so results are not cacheable).
        const gz=await new Promise((resolve,reject)=>zlib.gzip(Buffer.from(html),{level:5},(e,buf)=>e?reject(e):resolve(buf)));
        headers['Content-Encoding']='gzip';headers['Vary']='Accept-Encoding';
        res.writeHead(200,headers);return res.end(gz);
      }
      res.writeHead(200,headers);return res.end(html);
    }
    const entry=await loadCachedStatic(file,type);
    const encoding=new Negotiator(req).encoding(entry.br?['br','gzip','identity']:['identity'],{preferred:['br','gzip','identity']});
    const headers={'Content-Type':type,'Vary':'Accept-Encoding'};
    if(!protectedChatAssets.has(url.pathname)&&url.searchParams.get('v')===build){
      headers['Cache-Control']='public, max-age=31536000, immutable';
    }else{
      headers['Cache-Control']='no-store';
    }
    if(entry.br&&encoding==='br'){
      headers['Content-Encoding']='br';
      res.writeHead(200,headers);return res.end(entry.br);
    }
    if(entry.gz&&encoding==='gzip'){
      headers['Content-Encoding']='gzip';
      res.writeHead(200,headers);return res.end(entry.gz);
    }
    res.writeHead(200,headers);return res.end(entry.raw);
  }
  const verification=readinessService||createReadinessAutomation({root,dataDir,expectedBuild:build,publicOrigin:()=>publicURL?.origin,onProgress:info=>jobs.observe(info)});
  let administrativeSetup=false;
  let latest, refreshed=0;
  const inventory=async()=>{if(!latest || Date.now()-refreshed>10000){latest=await detect();refreshed=Date.now();}return latest;};
  async function synchronizePanelWebsite(id,result,log=()=>{}){const existing=/^[a-f0-9]{16}$/.test(String(id));const site=await (existing?websites.existing:websites).details(id);const upstream=existing?site.upstreams?.[0]:site.upstream;if(!panelUpstream(upstream,server.address()?.port||port))return result;const domain=site.domains?.find(d=>!d.includes('*'));if(!domain)return result;try{const access=await panelAccess.apply('https://'+domain);log('Panel HTTPS address verified and applied to authentication, APIs and terminal.');return {...result,panelAccess:access};}catch(e){log('Website routing saved; panel address verification needs attention: '+e.message);return {...result,panelAccess:{warning:e.message}};}}
  const mcpInternalTokens=new Map();
  const auditStore=createAudit({dataDir});
  const writeAudit=(action,actor,details)=>auditStore.write(action,actor,details);
  const server=http.createServer({maxHeaderSize:64*1024},async(req,res)=>{
    const styleNonce=crypto.randomBytes(18).toString('base64');
    const requestId=crypto.randomUUID();let auditActor='anonymous',requestedPath='unknown';res.setHeader('X-Request-Id',requestId);
    res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self'; style-src 'self' 'nonce-${styleNonce}'; connect-src 'self' data: blob:; img-src 'self' data: blob:; worker-src 'self' blob:; child-src 'self' blob:; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`);
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');
    const send=(status,data)=>{
      const json=JSON.stringify(status>=400&&data&&typeof data==='object'&&!Array.isArray(data)?{...data,requestId}:data);
      const encoding=new Negotiator(req).encoding(['gzip','identity']);
      if(encoding==='gzip'&&Buffer.byteLength(json)>2048){
        // Compress off the event loop; the response completes on the next tick.
        zlib.gzip(Buffer.from(json),{level:5},(err,gz)=>{
          if(err||res.headersSent||res.writableEnded)return;
          res.writeHead(status,{'Content-Type':'application/json','Content-Encoding':'gzip','Vary':'Accept-Encoding'});
          res.end(gz);
        });
        return;
      }
      res.writeHead(status,{'Content-Type':'application/json'});
      res.end(json);
    };
    try {
      const proof=panelAccess.probe(req);if(proof)return send(200,proof);
      const allowed=new Set([`127.0.0.1:${server.address()?.port}`,`localhost:${server.address()?.port}`]);
      let chatPublicOrigin=null;
      if(publicURL){
        allowed.add(publicURL.host);
        const parts=publicURL.hostname.split('.');
        if(parts.length>=2){
          const baseDomain=parts.slice(-2).join('.');
          chatPublicOrigin=`https://ii.${baseDomain}`;
          allowed.add(`ii.${baseDomain}`);
        }
      }
      if(process.env.PANEL_CHAT_ORIGIN){
        try{const u=new URL(process.env.PANEL_CHAT_ORIGIN);chatPublicOrigin=u.origin;allowed.add(u.host);}catch{}
      }
      if(!allowed.has(req.headers.host))return send(403,{error:'Invalid host'});
      const url=new URL(req.url,'http://localhost');requestedPath=url.pathname;
      if(req.method!=='GET'&&await fs.access(path.join(dataDir,'maintenance.json')).then(()=>true,()=>false))return send(503,{error:'Panel maintenance is in progress. Wait for it to finish before changing the server.'});
      if(req.method==='GET'&&url.pathname==='/api/health')return send(200,{status:'ready',build});
      if(remoteMCP.matches(url.pathname))return await remoteMCP.handle(req,res,url);
      if(req.method==='GET' && (url.pathname==='/ai-login' || url.pathname==='/ai-login/' || url.pathname==='/login')) {
        const cookieTok=req.headers.cookie?.split(';').map(c=>c.trim()).find(c=>c.startsWith('panel_session='))?.slice('panel_session='.length)||'';
        const existingSess=cookieTok?identity.resolve(cookieTok):null;
        const isDedicatedChatHost=Boolean(chatPublicOrigin && req.headers.host===new URL(chatPublicOrigin).host);
        if(existingSess && ['admin','ai-user'].includes(existingSess.role)){
          res.writeHead(302,{Location:isDedicatedChatHost?'/':'/ai-chat/'});
          return res.end();
        }
        return await serveStaticFile(req,res,url,'ai-login.html','text/html; charset=utf-8',styleNonce);
      }
      if(req.method==='GET' && protectedChatAssets.has(url.pathname)) {
        const cookieTok=req.headers.authorization?.replace(/^Bearer /,'') || req.headers.cookie?.split(';').map(c=>c.trim()).find(c=>c.startsWith('panel_session='))?.slice('panel_session='.length)||'';
        const chatSess=cookieTok?identity.resolve(cookieTok):null;
        const isDedicatedChatHost=Boolean(chatPublicOrigin && req.headers.host===new URL(chatPublicOrigin).host);
        const [file,type]=protectedChatAssets.get(url.pathname);
        if(!chatSess || !['admin','ai-user'].includes(chatSess.role)){
          if(file==='ai-chat.html'){
            res.writeHead(302,{Location:isDedicatedChatHost?'/login':'/ai-login'});
            return res.end();
          }
          return send(401,{error:'Authentication required'});
        }
        return await serveStaticFile(req,res,url,file,type,styleNonce);
      }
      if(req.method==='GET' && assets.has(url.pathname)) {const [file,type]=assets.get(url.pathname);return await serveStaticFile(req,res,url,file,type,styleNonce);}
      if(url.pathname==='/ftp-portal'||url.pathname.startsWith('/ftp-portal/')){
        req.setTimeout(0);res.setTimeout(0);
        await ftp.handlePortal(req,res,url);
        return;
      }
      if(req.method==='POST'&&url.pathname.startsWith('/api/git/deploy/webhook/')){
        const pipelineId=decodeURIComponent(url.pathname.slice('/api/git/deploy/webhook/'.length)).trim();
        if(!pipelineId||pipelineId.includes('/'))return send(400,{error:'Invalid pipeline webhook path'});
        const chunks=[];let bytes=0;
        for await(const chunk of req){bytes+=chunk.length;if(bytes>262144)return send(413,{error:'Webhook payload too large'});chunks.push(chunk);}
        const rawBody=Buffer.concat(chunks);
        let payload={};
        try{payload=JSON.parse(rawBody.toString('utf8')||'{}');}catch{return send(400,{error:'Invalid JSON webhook body'});}
        const sig=String(req.headers['x-gitea-signature']||req.headers['x-hub-signature-256']||'');
        const result=await gitDeploy.handleWebhook({pipelineId,rawBody,signatureHeader:sig,payload},(title,fn)=>jobs.start(title,fn));
        await writeAudit('git.deploy.webhook','gitea-webhook',{requestId,target:pipelineId,outcome:result.accepted?'accepted':'ignored'});
        return send(result.accepted?202:200,result);
      }
      if(req.method==='POST'&&url.pathname==='/api/ai-engine/knowledge/query'){
        const auth=req.headers.authorization||'';
        if(!auth.startsWith('Bearer '))return send(401,{error:'Provide Authorization: Bearer cp_lgb_... key'});
        const verify=await fetch('http://127.0.0.1:17400/v1/models',{headers:{Authorization:auth},signal:AbortSignal.timeout(3000)}).catch(()=>null);
        if(!verify||!verify.ok)return send(401,{error:'Invalid or revoked CP-LGB API key'});
        const b=await body(req);
        return send(200,await knowledge.searchHybrid(b.query||b.chatInput||'',{limit:b.limit||4,category:b.category||'',maxChars:b.maxChars||2800}));
      }
      if(url.pathname.startsWith('/api/ai-engine/v1/')){
        const subPath='/v1/'+url.pathname.slice('/api/ai-engine/v1/'.length);
        if(!['models','chat/completions','embeddings'].includes(url.pathname.slice('/api/ai-engine/v1/'.length)))return send(404,{error:{message:'Unknown OpenAI endpoint',type:'not_found_error'}});
        req.setTimeout(0);res.setTimeout(0);
        await aiEngine.proxyStream(req,res,subPath,{useMgmtToken:false,forwardAuth:true});
        return;
      }
      if(url.pathname.startsWith('/api/grafana/prom/')){
        if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))return send(403,{error:'Prometheus datasource is loopback-only'});
        const token=await grafana.getPromToken();
        if(req.headers.authorization!=='Bearer '+token)return send(401,{error:'Invalid Prometheus datasource token'});
        const promData=await grafana.handlePromApi(url,async()=>{
          const [m,d,s]=await Promise.all([metrics().catch(()=>null),dockerSnapshot({includeStats:false}).catch(()=>({containers:[]})),securityCenter.overview().catch(()=>({counts:[]}))]);
          return {metrics:m,docker:d,security:s};
        });
        return send(200,promData);
      }
      const supplied=req.headers.authorization?.replace(/^Bearer /,'') || req.headers.cookie?.split(';').map(c=>c.trim()).find(c=>c.startsWith('panel_session='))?.slice('panel_session='.length) || '';
      const browserCookie=name=>req.headers.cookie?.split(';').map(c=>c.trim()).find(c=>c.startsWith(name+'='))?.slice(name.length+1)||'';
      const setCookie=(name,value,maxAge)=>{const old=res.getHeader('Set-Cookie');res.setHeader('Set-Cookie',[...(old?(Array.isArray(old)?old:[old]):[]),`${name}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${publicURL?'; Secure':''}`]);};
      const cookie=(value,maxAge)=>setCookie('panel_session',value,maxAge);
      if(req.headers.origin && !new Set([`http://127.0.0.1:${server.address()?.port}`,`http://localhost:${server.address()?.port}`,...(publicURL?[publicURL.origin]:[]),...(chatPublicOrigin?[chatPublicOrigin]:[])]).has(req.headers.origin))return send(403,{error:'Invalid origin'});
      const rateKey=resolveClientKey(req.socket.remoteAddress,req.headers);
      if(administrativeSetup&&req.method!=='GET'&&url.pathname!=='/api/logout')throw bad('Administrative installation is in progress; wait for the panel to restart.',409);
      if(req.method==='GET'&&url.pathname==='/api/version')return send(200,{build});
      if(req.method==='GET'&&url.pathname==='/api/auth/options')return send(200,{methods:['local'],mfa:true});
      if(req.method==='POST' && url.pathname==='/api/login'){const b=await body(req);if(b.source&&b.source!=='local')throw bad('This sign-in method is no longer available',400);const result=await identity.login(b.username,b.password,rateKey,browserCookie('panel_mfa_browser'),{ip:rateKey,userAgent:req.headers['user-agent']||''});if(result.mfaRequired)return send(200,result);await writeAudit('account.login',result.user.username);cookie(result.token,8*3600);return send(200,result);}
      if(req.method==='POST'&&url.pathname==='/api/login/mfa'){const b=await body(req),result=await identity.completeMfa(b.challenge,b.code,rateKey,{ip:rateKey,userAgent:req.headers['user-agent']||''});await writeAudit('account.login.mfa',result.user.username);cookie(result.token,8*3600);setCookie('panel_mfa_browser',result.rememberedBrowser,24*3600);const {rememberedBrowser,...signedIn}=result;return send(200,signedIn);}
      if(req.method==='POST'&&url.pathname==='/api/account/reset'){await writeAudit('account.password.reset_blocked',rateKey);return send(403,{error:'Web password reset is disabled. Reset passwords from the server command line only.'});}
      const internal=mcpInternalTokens.get(supplied);
      const aiConnection=internal&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)?internal:supplied.startsWith('cpai_')?await aiAccess.resolve(supplied):null;
      const user=aiConnection?.user||identity.resolve(supplied);
      if(!aiConnection&&user)identity.touchSession(supplied,{ip:rateKey,userAgent:req.headers['user-agent']||''});
      if(aiConnection)authorizeAI(aiConnection,req.method,url.pathname);
      if(!user)return send(401,{error:'Sign in to manage this server'});
      auditActor=user.username+(aiConnection?' [AI:'+aiConnection.credential+']':'');
      const audit=action=>writeAudit(action,auditActor,{requestId,target:url.pathname,outcome:'recorded'});
      if(aiConnection){const key='ai:'+aiConnection.credential,now=Date.now(),limit=securityLimits.get(key)||{at:now,count:0};if(now-limit.at>60000){limit.at=now;limit.count=0;}securityLimits.set(key,limit);if(++limit.count>120)throw bad('AI request limit reached',429);await audit('ai.api.'+req.method+'.'+url.pathname);}
      const admin=()=>{if(user.role!=='admin')throw bad('Administrator permission required',403);};
      if(process.env.PANEL_REQUIRE_ADMIN_MFA==='1'&&user.role==='admin'&&!user.mfaEnabled&&!['/api/me','/api/logout','/api/account/password','/api/account/recovery','/api/account/mfa/start','/api/account/mfa/confirm'].includes(url.pathname))throw bad('Administrator MFA is required. Open My account and complete authenticator setup before managing the server.',403);
      if(user.mustChangePassword&&!['/api/me','/api/logout','/api/account/password'].includes(url.pathname))throw bad('Change your initial password before managing the server',403);
      if(url.pathname==='/api/grafana/proxy'||url.pathname.startsWith('/api/grafana/proxy/')){
        admin();
        if(url.pathname==='/api/grafana/proxy'){res.writeHead(302,{Location:'/api/grafana/proxy/?orgId=1'});return res.end();}
        return await grafana.proxyHttp(req,res);
      }
      if(req.method!=='GET'&&url.pathname!=='/api/plan/save'){
        if(req.headers['x-panel-intent']!=='manage')throw bad('Explicit operation intent required',403);
        if(user.role==='viewer'&&!['/api/logout','/api/account/password','/api/account/recovery','/api/account/mfa/start','/api/account/mfa/confirm','/api/account/mfa/disable','/api/account/reauth','/api/account/sessions/revoke'].includes(url.pathname))throw bad('Read-only account',403);
      }
      const sensitiveChange=req.method==='POST'&&['/api/ai/connections','/api/users','/api/users/disable','/api/panel-access','/api/protection/mode','/api/operations/health-policy'].includes(url.pathname);
      if(process.env.PANEL_REQUIRE_RECENT_AUTH==='1'&&!aiConnection&&user.role==='admin'&&sensitiveChange&&!identity.recentlyAuthenticated(supplied))return send(428,{error:'Verify your identity before continuing this sensitive change.',reauthRequired:true,mfaEnabled:user.mfaEnabled});
      if(req.method==='POST'&&url.pathname==='/api/account/reauth'){const b=await body(req);const result=await identity.reauthenticate(supplied,b.currentPassword,b.code);await audit('account.reauthenticated');return send(200,result);}
      if(url.pathname==='/api/web-engine'||url.pathname.startsWith('/api/web-engine/')){admin();const endpoint=url.pathname.slice('/api/web-engine'.length);if(req.method==='GET'&&!endpoint)return send(200,await webEngine.status());if(req.method==='POST'){const b=await body(req);if(b.confirm!==true)throw bad('Review and confirm the web-engine operation');if(endpoint==='/prepare')return send(200,await webEngine.prepare());if(endpoint==='/settings'){await audit('web-engine.settings.updated');return send(200,await webEngine.saveOptions(b));}if(endpoint==='/install'){await audit('web-engine.install.requested');return send(202,jobs.start('Install native web engine',async log=>{const result=await webEngine.install(log);if(b.restorePanel&&publicURL&&!(await webEngine.registeredRoutes()).some(r=>r.domain===publicURL.hostname))await webEngine.recover([{domain:publicURL.hostname,type:'proxy',upstream:`http://127.0.0.1:${server.address().port}`}],log);return result;}));}if(endpoint==='/recover'){await audit('web-engine.routes.recovery.requested');return send(202,jobs.start('Recover website routes',log=>webEngine.recover(b.routes,log)));}if(endpoint==='/action'){await audit('web-engine.service.'+b.action);return send(202,jobs.start('Web engine '+b.action,log=>webEngine.operate(b,log)));}}}
      if(req.method==='GET'&&url.pathname==='/api/panel-access'){admin();return send(200,panelAccess.status());}
      if(req.method==='POST'&&url.pathname==='/api/panel-access'){admin();const b=await body(req);if(b.confirm!==true)throw bad('Confirm the panel address change');const result=await panelAccess.apply(b.origin);await audit('panel.address.updated');return send(200,result);}
      if(req.method==='GET'&&url.pathname==='/api/ai/oauth/request'){admin();return send(200,oauth.requestInfo(url.searchParams.get('id')));}
      if(req.method==='POST'&&url.pathname==='/api/ai/oauth/consent'){admin();const result=await oauth.decide(user,await body(req));return send(200,result);}
      if(url.pathname==='/api/ai/connections'){admin();if(req.method==='GET')return send(200,{connections:[...(await oauth.list()),...(await aiAccess.list()).map(c=>({...c,kind:'legacy'}))],origin:publicURL?.origin||`http://127.0.0.1:${server.address()?.port}`,mcpURL:(publicURL?.origin||`http://127.0.0.1:${server.address()?.port}`)+'/mcp',oauth:!!publicURL,bridge:'/opt/server-panel/app/scripts/mcp-server.mjs',node:'/opt/server-panel/bin/node'});if(req.method==='POST'){const b=await body(req);if(b.confirm!==true)throw bad('Confirm the AI permissions');const r=await aiAccess.create(user,b);await audit('ai.connection.created');return send(201,r);}}
      if(req.method==='POST'&&url.pathname==='/api/ai/connections/revoke'){admin();const b=await body(req);if(b.confirm!==true)throw bad('Confirm connection revocation');const r=await (b.kind==='oauth'?oauth:aiAccess).revoke(b.id);await audit('ai.connection.revoked');return send(200,r);}
      if(req.method==='GET'&&url.pathname==='/api/ai/catalog'){admin();const source=await fs.readFile(fileURLToPath(import.meta.url),'utf8');const paths=[...new Set([...[...source.matchAll(/(?:url\.pathname===|\[)'(\/api\/[^'?]+)'/g)].map(m=>m[1]),'/api/git/status','/api/git/mirror','/api/git/interval','/api/git/sync','/api/git/domain','/api/docker/self-registry','/api/docker/self-registry/delete-tag','/api/docker/self-registry/gc','/api/metrics','/api/gpus','/api/docker','/api/ai/graph','/api/grafana/status','/api/grafana/logs','/api/grafana/prometheus','/api/grafana/settings','/api/grafana/ai','/api/operations/static-preview','/api/operations/static-deploy','/api/operations/file-upload','/api/operations/health-policy','/api/operations/transactions','/api/operations/file','/api/operations/file-edit','/api/operations/file-restore','/api/operations/health','/api/operations/component','/api/operations/command','/api/websites/quick-proxy','/api/websites/import','/api/websites/traced','/api/apps/catalog','/api/apps/deploy','/api/backup/local','/api/backup/local/run','/api/backup/local/verify','/api/uptime','/api/uptime/probe','/api/uptime/history','/api/git/deploy','/api/git/deploy/trigger','/api/git/deploy/rollback','/api/operations/smart-health','/api/docker/isolation-audit','/api/grafana/ai/stream','/api/backup/cloud/config','/api/backup/cloud/run','/api/backup/cloud/list','/api/backup/cloud/verify','/api/ssl/acme/status','/api/ssl/acme/issue','/api/cron/tasks','/api/cron/tasks/verify-backup','/api/notifications/config','/api/notifications/history','/api/notifications/test','/api/findings/inventory','/api/operations/apt','/api/operations/git','/api/operations/docker-build','/api/operations/security-inspect','/api/operations/network-inspect','/api/operations/test-runner','/api/operations/project-read','/api/operations/project-edit','/api/operations/deploy','/api/operations/secrets','/api/operations/backup','/api/operations/docker-security-inspect','/api/operations/logs-correlate','/api/operations/security-scan','/api/operations/app-inventory','/api/ftp/status','/api/ftp/logs','/api/ftp/accounts/create','/api/ftp/accounts/update','/api/ftp/accounts/delete','/api/ftp/config','/api/ftp/service','/api/ai-engine/overview','/api/ai-engine/service','/api/ai-engine/hardware','/api/ai-engine/models','/api/ai-engine/workers','/api/ai-engine/keys','/api/ai-engine/aliases','/api/ai-engine/benchmarks','/api/ai-engine/monitoring','/api/ai-engine/logs','/api/ai-engine/config','/api/ai-engine/updates','/api/ai-engine/knowledge','/api/ai-engine/knowledge/sync','/api/ai-engine/knowledge/search','/api/ai-engine/knowledge/add','/api/ai-engine/sandbox/status','/api/ai-engine/sandbox/audit','/api/jobs/cancel','/api/audit/export','/api/timeline','/api/capacity/history'])].filter(p=>!/^\/api\/(login|logout|auth|account|sso|vault)/.test(p)&&!p.startsWith('/api/ai/connections')&&p!=='/api/host/setup'&&p!=='/api/terminal/session'&&p!=='/api/grafana/install'&&p!=='/api/grafana/service');const allowedScopes=aiConnection?.scopes||['read','manage','command'];return send(200,{paths,mcpTools:tools.filter(t=>allowedScopes.includes(toolScope(t.name))).map(t=>({name:t.name,scope:toolScope(t.name),description:t.description,mutating:t.mutating,requiresConfirmation:t.requiresConfirmation})),permissions:allowedScopes,usage:'Prefer panel_graph (action: digest | query | explain | path) first to reduce token usage by 35x–77x. GET reads, POST changes. Supply X-Panel-Intent: manage for POST. Existing operations may require confirm:true, preview IDs or revision hashes. Poll /api/jobs?id=ID for background progress. Websocket terminal and account credentials require browser sign-in. API routes are documented in docs/AI-CONNECTIONS.md. Command permission grants full host access.'});}
      if(req.method==='GET'&&url.pathname==='/api/ai/graph'){
        admin();const act=url.searchParams.get('action')||'status',budget=Number(url.searchParams.get('budget')||1200);
        if(act==='status')return send(200,await graphify.status());
        if(act==='digest')return send(200,await graphify.digest());
        if(act==='query')return send(200,await graphify.query({query:url.searchParams.get('query')||'',mode:url.searchParams.get('mode')||'bfs',budget}));
        if(act==='explain')return send(200,await graphify.explain({node:url.searchParams.get('node')||url.searchParams.get('query')||'',budget}));
        if(act==='path')return send(200,await graphify.shortestPath({from:url.searchParams.get('from')||'',to:url.searchParams.get('to')||''}));
        if(act==='report')return send(200,await graphify.report({budget}));
        throw bad('Choose status, digest, query, explain, path or report');
      }
      if(url.pathname==='/api/grafana'||url.pathname.startsWith('/api/grafana/')){
        const endpoint=url.pathname.slice('/api/grafana'.length);
        if(req.method==='GET'&&endpoint==='/status')return send(200,await grafana.status(url.searchParams.get('fresh')==='1'));
        admin();
        if(req.method==='GET'&&endpoint==='/logs')return send(200,await grafana.logs());
        if(req.method==='GET'&&endpoint==='/prometheus'){
          const st=await grafana.status();if(!st.scrapeEnabled)throw bad('Prometheus scraping is disabled in Grafana & Load settings',403);
          const [m,d,s,lgbProm,sbProm]=await Promise.all([
            metrics(),
            dockerSnapshot({includeStats:false}).catch(()=>({containers:[]})),
            securityCenter.overview().catch(()=>({counts:[]})),
            fetch('http://127.0.0.1:17400/metrics',{signal:AbortSignal.timeout(2500)}).then(r=>r.ok?r.text():'').catch(()=>''),
            fetch('http://127.0.0.1:17420/metrics',{signal:AbortSignal.timeout(2500)}).then(r=>r.ok?r.text():'').catch(()=>'')
          ]);
          let h=null;if(process.env.PANEL_AGENT_SOCKET){try{const agent=await operationClientFromEnvironment({actor:auditActor});h=await agent('GET','/health');}catch{}}
          const text=[formatPrometheusMetrics({metrics:m,docker:d,health:h,security:s}).trimEnd(),lgbProm.trimEnd(),sbProm.trimEnd()].filter(Boolean).join('\n\n')+'\n';
          res.writeHead(200,{'Content-Type':'text/plain; version=0.0.4; charset=utf-8','Cache-Control':'no-store'});return res.end(text);
        }
        if(req.method==='POST'){
          const b=await body(req);if(b.confirm!==true)throw bad('Review and confirm the Grafana & observability operation');
          if(endpoint==='/settings'){const result=await grafana.saveSettings(b);await audit('grafana.settings.updated');return send(200,result);}
          if(endpoint==='/ai-settings'){const result=await grafana.saveAiSettings(b);await audit('grafana.ai.settings.updated');return send(200,result);}
          if(endpoint==='/ai'){
            const result=await grafana.askAi(b,async()=>{
              const [m,d,s]=await Promise.all([metrics().catch(()=>null),dockerSnapshot({includeStats:false}).catch(()=>({containers:[]})),securityCenter.overview().catch(()=>({counts:[]}))]);
              return {metrics:m,docker:d,security:s};
            });
            await audit('grafana.ai.query');
            return send(200,result);
          }
          if(endpoint==='/ai/stream'){
            req.setTimeout(0);res.setTimeout(0);
            await audit('grafana.ai.stream');
            await grafana.streamAi(b,async()=>{
              const [m,d,s]=await Promise.all([metrics().catch(()=>null),dockerSnapshot({includeStats:false}).catch(()=>({containers:[]})),securityCenter.overview().catch(()=>({counts:[]}))]);
              return {metrics:m,docker:d,security:s};
            },res);
            return;
          }
          if(endpoint==='/install'){await audit('grafana.install.requested');return send(202,jobs.start('Install & provision Grafana',log=>grafana.install(b,log)));}
          if(endpoint==='/service'){await audit('grafana.service.'+String(b.action||'').slice(0,20));return send(202,jobs.start('Grafana: '+String(b.action||'service'),log=>grafana.control(b,log)));}
        }
        throw bad('Unknown Grafana endpoint',404);
      }
      if(url.pathname==='/api/operations'||url.pathname.startsWith('/api/operations/')){admin();const endpoint=url.pathname.slice('/api/operations'.length);const agent=await operationClientFromEnvironment({actor:auditActor,permission:endpoint==='/command'?'command':['/component','/file-edit','/file-restore','/file-upload','/health-policy','/static-deploy'].includes(endpoint)?(aiConnection?.scopes.includes('manage')||!aiConnection?'manage':'read'):'read'});
        if(req.method==='GET'&&endpoint==='/static-preview')return send(200,await agent('GET','/static-preview?directory='+encodeURIComponent(url.searchParams.get('directory')||'')));
        if(req.method==='POST'&&endpoint==='/static-deploy'){const b=await body(req);await audit('operation.static-deploy.requested');const transaction=await agent('POST','/static-deploy',b);await writeAudit('operation.static-deploy.'+transaction.state,auditActor,{requestId,target:transaction.id,outcome:transaction.state});return send(200,transaction);}
        if(req.method==='POST'&&endpoint==='/file-upload'){const b=await body(req);await audit('operation.file-upload.requested');return send(201,await agent('POST','/file-upload',b));}
        if(req.method==='GET'&&endpoint==='/health-policy')return send(200,await agent('GET','/health-policy'));
        if(req.method==='POST'&&endpoint==='/health-policy'){const b=await body(req);await audit('operation.remediation-policy.requested');return send(200,await agent('POST','/health-policy',b));}
        if(req.method==='GET'&&endpoint==='/transactions')return send(200,await agent('GET','/transactions'));
        if(req.method==='GET'&&endpoint==='/file')return send(200,await agent('GET','/file?path='+encodeURIComponent(url.searchParams.get('path')||'')));
        if(req.method==='POST'&&endpoint==='/file-edit'){const b=await body(req);await audit('operation.file-edit.requested');const transaction=await agent('POST','/file-edit',b);await writeAudit('operation.file-edit.'+transaction.state,auditActor,{requestId,target:transaction.id,outcome:transaction.state});return send(200,transaction);}
        if(req.method==='POST'&&endpoint==='/file-restore'){const b=await body(req);await audit('operation.file-restore.requested');const transaction=await agent('POST','/file-restore',b);await writeAudit('operation.file-restore.'+transaction.state,auditActor,{requestId,target:transaction.id,outcome:transaction.state});return send(200,transaction);}
        if(req.method==='GET'&&endpoint==='/health')return send(200,await agent('GET','/health'+(url.searchParams.get('scan')==='1'?'?scan=1':'')));
        if(req.method==='GET'&&endpoint==='')return send(200,await agent('GET','/jobs'));
        if(req.method==='GET'&&endpoint==='/job')return send(200,await agent('GET','/job?id='+encodeURIComponent(url.searchParams.get('id')||'')));
        if(req.method==='GET'&&endpoint==='/logs')return send(200,await agent('GET','/logs?id='+encodeURIComponent(url.searchParams.get('id')||'')+'&offset='+encodeURIComponent(url.searchParams.get('offset')||'0')));
        if(req.method==='POST'&&endpoint==='/component'){const b=await body(req);await audit('operation.component.requested');return send(202,await agent('POST','/component',b));}
        if(req.method==='POST'&&endpoint==='/command'){const b=await body(req);if(b.confirm!==true)throw bad('Review and confirm the privileged command');await audit('operation.command.requested');return send(202,await agent('POST','/command',b));}
        if(endpoint==='/apt'){admin();const b=req.method==='POST'?await body(req):Object.fromEntries(url.searchParams);return send(200,await handleApt(b));}
        if(endpoint==='/git'){admin();const b=req.method==='POST'?await body(req):Object.fromEntries(url.searchParams);return send(200,await handleGit(b));}
        if(endpoint==='/docker-build'){admin();const b=await body(req);return send(200,await handleDockerBuild(b));}
        if(endpoint==='/security-inspect'){admin();return send(200,await handleSecurityInspect(Object.fromEntries(url.searchParams)));}
        if(endpoint==='/network-inspect'){admin();return send(200,await handleNetworkInspect(Object.fromEntries(url.searchParams)));}
        if(endpoint==='/test-runner'){admin();const b=await body(req);return send(200,await handleTestRunner(b));}
        if(endpoint==='/project-read'){admin();const b=req.method==='POST'?await body(req):Object.fromEntries(url.searchParams);return send(200,await handleProjectRead(b));}
        if(endpoint==='/project-edit'){admin();const b=await body(req);return send(200,await handleProjectEdit(b));}
        if(endpoint==='/deploy'){admin();const b=await body(req);return send(200,await handleDeploy({...b,dataDir,websitesService:websites}));}
        if(endpoint==='/secrets'){admin();const b=req.method==='POST'?await body(req):Object.fromEntries(url.searchParams);return send(200,await handleSecrets({...b,dataDir}));}
        if(endpoint==='/backup'){admin();const b=req.method==='POST'?await body(req):Object.fromEntries(url.searchParams);return send(200,await handleBackup({...b,dataDir}));}
        if(endpoint==='/docker-security-inspect'){admin();const b=req.method==='POST'?await body(req):Object.fromEntries(url.searchParams);return send(200,await handleDockerSecurityInspect(b));}
        if(endpoint==='/logs-correlate'){admin();const b=req.method==='POST'?await body(req):Object.fromEntries(url.searchParams);return send(200,await handleLogsCorrelate(b));}
        if(endpoint==='/smart-health'){admin();return send(200,await readSmartHealth());}
        if(endpoint==='/security-scan'){admin();const b=req.method==='POST'?await body(req):Object.fromEntries(url.searchParams);const report=await handleSecurityScan(b);let assetType='repository',assetId=report.directory;if(b.image){assetType='image';assetId=b.image;}else if(b.url){assetType='website';try{assetId=new URL(b.url).hostname;}catch{assetId=b.url;}}try{findingsStore.ingestSecurityScan(report,{assetType,assetId});}catch{}if(report.summary?.critical>0){await notifications.dispatchAlert({event:'security_critical',title:`Security Scan found ${report.summary.critical} CRITICAL issue(s)`,message:`Target: ${b.url||b.image||report.directory} · Critical: ${report.summary.critical}, High: ${report.summary.high}, Secrets: ${report.summary.totalSecrets}`,severity:'critical',details:{directory:report.directory,url:b.url||null,summary:report.summary}}).catch(()=>{});}return send(200,report);}
        if(endpoint==='/waf-verify'){admin();const b=req.method==='POST'?await body(req):Object.fromEntries(url.searchParams);return send(200,await handleWafVerify(b));}
        if(endpoint==='/app-inventory'){admin();return send(200,await handleAppInventory());}
        throw bad('Unknown operation endpoint',404);
      }
      if(url.pathname.startsWith('/api/applications')){
        admin();
        if(req.method==='GET'&&url.pathname==='/api/applications')return send(200,await scanApplications());
        if(req.method==='GET'&&url.pathname==='/api/applications/config'){
          const id=url.searchParams.get('id'),file=url.searchParams.get('file'),unmask=url.searchParams.get('unmask')==='true';
          if(!id||!file)throw bad('id and file parameters are required');
          return send(200,await getApplicationConfig(id,file,unmask));
        }
        if(req.method==='GET'&&url.pathname==='/api/applications/logs'){
          const id=url.searchParams.get('id'),lines=url.searchParams.get('lines')||100;
          if(!id)throw bad('id parameter is required');
          return send(200,await getApplicationLogs(id,lines));
        }
        if(req.method==='POST'&&url.pathname==='/api/applications/restart'){
          const b=await body(req);
          if(b.confirm!==true)throw bad('Confirm application restart');
          if(!b.id)throw bad('id is required');
          await audit('application.restart.'+b.id);
          return send(200,await restartApplication(b.id));
        }
        throw bad('Unknown applications endpoint',404);
      }
      if(url.pathname==='/api/git'||url.pathname.startsWith('/api/git/')){
        admin();
        const endpoint=url.pathname.slice('/api/git'.length);
        if(req.method==='GET'&&(!endpoint||endpoint==='/status')){
          let repos=[];
          let active=false;
          try{
            const resp=await fetch('http://127.0.0.1:3000/api/v1/user/repos',{
              headers:await getGiteaAuthHeaders(),
              signal:AbortSignal.timeout(4000)
            });
            if(resp.ok){
              repos=await resp.json();
              active=true;
            }
          }catch{}
          let customDomain='git.cyberpross.cc';
          try{
            const domainFile=path.join(dataDir,'git-domain.json');
            const data=JSON.parse(await fs.readFile(domainFile,'utf8'));
            if(data.domain&&typeof data.domain==='string')customDomain=data.domain.trim();
          }catch{}
          return send(200,{
            active,
            giteaUrl:`https://${customDomain}`,
            domain:customDomain,
            sshUrl:`ssh://git@${customDomain}:2222`,
            storageDir:'/opt/gitea/data',
            username:'cyber',
            repos:Array.isArray(repos)?repos.map(r=>({
              id:r.id,
              name:r.name,
              fullName:r.full_name,
              description:r.description,
              mirror:r.mirror,
              private:r.private,
              size:r.size,
              htmlUrl:r.html_url?.replace('http://127.0.0.1:3000',`https://${customDomain}`)||`https://${customDomain}/${r.full_name}`,
              cloneUrl:r.clone_url?.replace('http://127.0.0.1:3000',`https://${customDomain}`)||`https://${customDomain}/${r.full_name}.git`,
              sshUrl:r.ssh_url,
              originalUrl:r.original_url,
              defaultBranch:r.default_branch,
              updatedAt:r.updated_at,
              mirrorInterval:r.mirror_interval,
              mirrorLastSync:r.mirror_last_sync_at
            })):[]
          });
        }
        if(req.method==='POST'&&endpoint==='/domain'){
          const b=await body(req);
          if(!b.domain||typeof b.domain!=='string')throw bad('Valid domain hostname is required');
          const cleanDomain=b.domain.trim().toLowerCase().replace(/^https?:\/\//,'').replace(/\/.*$/,'');
          if(!cleanDomain||/[\s;]/.test(cleanDomain))throw bad('Invalid domain format');
          const domainFile=path.join(dataDir,'git-domain.json');
          await fs.mkdir(dataDir,{recursive:true});
          await fs.writeFile(domainFile,JSON.stringify({domain:cleanDomain,updatedAt:new Date().toISOString()}),'utf8');
          await audit('git.domain.updated');
          return send(200,{ok:true,domain:cleanDomain});
        }
        if(req.method==='POST'&&endpoint==='/mirror'){
          const b=await body(req);
          if(!b.url)throw bad('GitHub repository URL or owner/name is required');
          let target=b.url.trim();
          let cloneUrl=target, repoName=target;
          if(target.includes('/')&&!target.startsWith('http://')&&!target.startsWith('https://')&&!target.startsWith('git@')){
            cloneUrl=`https://github.com/${target}.git`;
            repoName=target.split('/').pop().replace(/\.git$/,'');
          }else{
            repoName=target.replace(/\/+$/,'').split('/').pop().replace(/\.git$/,'');
          }
          const interval=b.interval||'24h0m0s';
          const resp=await fetch('http://127.0.0.1:3000/api/v1/repos/migrate',{
            method:'POST',
            headers:await getGiteaAuthHeaders({'Content-Type':'application/json'}),
            body:JSON.stringify({
              clone_addr:cloneUrl,
              repo_name:repoName,
              mirror:b.mirror!==false,
              mirror_interval:interval,
              private:b.private!==false,
              description:b.description||`Automated backup mirror of ${cloneUrl}`
            })
          });
          const data=await resp.json().catch(()=>({}));
          if(resp.status===201){
            await audit('git.repo.mirrored');
            return send(201,{ok:true,repo:data});
          }
          if(data.message?.includes('already exists')){
            await fetch(`http://127.0.0.1:3000/api/v1/repos/cyber/${repoName}`,{
              method:'PATCH',
              headers:await getGiteaAuthHeaders({'Content-Type':'application/json'}),
              body:JSON.stringify({mirror_interval:interval})
            });
            await fetch(`http://127.0.0.1:3000/api/v1/repos/cyber/${repoName}/mirror-sync`,{
              method:'POST',
              headers:await getGiteaAuthHeaders()
            });
            return send(200,{ok:true,message:'Repository exists; sync triggered and schedule updated',repo:data});
          }
          throw bad(data.message||'Failed to mirror repository',resp.status);
        }
        if(req.method==='POST'&&endpoint==='/interval'){
          const b=await body(req);
          if(!b.repo)throw bad('Repository name is required');
          if(!b.interval)throw bad('Sync interval is required (e.g. 24h0m0s)');
          const resp=await fetch(`http://127.0.0.1:3000/api/v1/repos/cyber/${encodeURIComponent(b.repo)}`,{
            method:'PATCH',
            headers:await getGiteaAuthHeaders({'Content-Type':'application/json'}),
            body:JSON.stringify({
              mirror_interval:b.interval
            })
          });
          const data=await resp.json().catch(()=>({}));
          if(resp.ok){
            await audit('git.repo.interval');
            return send(200,{ok:true,interval:b.interval});
          }
          throw bad(data.message||'Failed to update sync schedule',resp.status);
        }
        if(req.method==='POST'&&endpoint==='/sync'){
          const b=await body(req);
          if(!b.repo)throw bad('Repository name is required');
          const resp=await fetch(`http://127.0.0.1:3000/api/v1/repos/cyber/${encodeURIComponent(b.repo)}/mirror-sync`,{
            method:'POST',
            headers:await getGiteaAuthHeaders()
          });
          await audit('git.repo.synced');
          return send(200,{ok:resp.ok});
        }
        if(req.method==='POST'&&endpoint==='/delete'){
          const b=await body(req);
          if(!b.repo)throw bad('Repository name is required');
          if(b.confirm!==true)throw bad('Confirm repository deletion with confirm:true');
          const resp=await fetch(`http://127.0.0.1:3000/api/v1/repos/cyber/${encodeURIComponent(b.repo)}`,{
            method:'DELETE',
            headers:await getGiteaAuthHeaders()
          });
          if(resp.ok||resp.status===204){
            await audit('git.repo.deleted');
            return send(200,{ok:true,deleted:b.repo});
          }
          throw bad('Failed to delete repository from Gitea',resp.status);
        }
        if(req.method==='GET'&&endpoint==='/deploy'){
          return send(200,{pipelines:await gitDeploy.list(),webhookBase:(publicURL?.origin||`http://127.0.0.1:${server.address()?.port}`)+'/api/git/deploy/webhook/'});
        }
        if(req.method==='POST'&&endpoint==='/deploy'){
          const b=await body(req);
          if(b.id){const r=await gitDeploy.update(b.id,b);await audit('git.deploy.pipeline.updated');return send(200,r);}
          const r=await gitDeploy.create(b);await audit('git.deploy.pipeline.created');return send(201,{...r,webhookUrl:(publicURL?.origin||`http://127.0.0.1:${server.address()?.port}`)+'/api/git/deploy/webhook/'+encodeURIComponent(r.id)});
        }
        if(req.method==='POST'&&endpoint==='/deploy/delete'){
          const b=await body(req);if(b.confirm!==true)throw bad('Confirm deleting deploy pipeline');
          const r=await gitDeploy.remove(b.id);await audit('git.deploy.pipeline.deleted');return send(200,r);
        }
        if(req.method==='POST'&&endpoint==='/deploy/trigger'){
          const b=await body(req);if(b.confirm!==true)throw bad('Confirm triggering deployment pipeline');
          await audit('git.deploy.triggered');
          return send(202,jobs.start('Git Auto-Deploy',log=>gitDeploy.trigger(b.id,log)));
        }
        if(req.method==='POST'&&endpoint==='/deploy/rollback'){
          const b=await body(req);if(b.confirm!==true)throw bad('Confirm rolling back deployment pipeline');
          await audit('git.deploy.rollback');
          return send(202,jobs.start('Git Deploy Rollback',log=>gitDeploy.rollback(b.id,log)));
        }
        throw bad('Unknown git endpoint',404);
      }
      if(url.pathname==='/api/docker/self-registry'||url.pathname.startsWith('/api/docker/self-registry/')){
        admin();
        const endpoint=url.pathname.slice('/api/docker/self-registry'.length);
        if(req.method==='GET'&&(!endpoint||endpoint==='/status')){
          let active=false, repositories=[];
          try{
            const catResp=await fetch('http://127.0.0.1:5001/v2/_catalog',{signal:AbortSignal.timeout(3000)});
            if(catResp.ok){
              const catData=await catResp.json();
              active=true;
              const repoNames=Array.isArray(catData.repositories)?catData.repositories:[];
              for(const name of repoNames){
                try{
                  const tagsResp=await fetch(`http://127.0.0.1:5001/v2/${name}/tags/list`,{signal:AbortSignal.timeout(3000)});
                  const tagsData=tagsResp.ok?await tagsResp.json():{};
                  const tagList=Array.isArray(tagsData.tags)?tagsData.tags:[];
                  const tagsDetails=[];
                  for(const tag of tagList){
                    try{
                      const mResp=await fetch(`http://127.0.0.1:5001/v2/${name}/manifests/${tag}`,{
                        headers:{'Accept':'application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json'},
                        signal:AbortSignal.timeout(3000)
                      });
                      const digest=mResp.headers.get('Docker-Content-Digest')||'';
                      let size=0, created=null;
                      if(mResp.ok){
                        const mData=await mResp.json();
                        size=Array.isArray(mData.layers)?mData.layers.reduce((sum,l)=>sum+(l.size||0),0):0;
                        created=mData.annotations?.['org.opencontainers.image.created']||null;
                      }
                      tagsDetails.push({tag,digest,size,created});
                    }catch{
                      tagsDetails.push({tag,digest:'',size:0,created:null});
                    }
                  }
                  repositories.push({
                    name,
                    tags:tagList,
                    tagsDetails,
                    pushUrl:`doc.cyberpross.cc/${name}`,
                    pullCommand:`docker pull doc.cyberpross.cc/${name}:${tagList[0]||'latest'}`
                  });
                }catch{
                  repositories.push({name,tags:[],tagsDetails:[],pushUrl:`doc.cyberpross.cc/${name}`,pullCommand:`docker pull doc.cyberpross.cc/${name}`});
                }
              }
            }
          }catch{}
          return send(200,{
            active,
            registryHost:'doc.cyberpross.cc',
            endpoint:'http://127.0.0.1:5001',
            publicUrl:'https://doc.cyberpross.cc',
            storageDir:'/opt/docker-registry/data',
            repositories
          });
        }
        if(req.method==='POST'&&endpoint==='/delete-tag'){
          const b=await body(req);
          if(!b.repo||!b.tag)throw bad('Repository and tag are required');
          const mResp=await fetch(`http://127.0.0.1:5001/v2/${b.repo}/manifests/${b.tag}`,{
            headers:{'Accept':'application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json'},
            signal:AbortSignal.timeout(4000)
          });
          const digest=mResp.headers.get('Docker-Content-Digest');
          if(!digest)throw bad('Could not resolve manifest digest for tag');
          const delResp=await fetch(`http://127.0.0.1:5001/v2/${b.repo}/manifests/${digest}`,{
            method:'DELETE',
            signal:AbortSignal.timeout(4000)
          });
          if(delResp.ok||delResp.status===202||delResp.status===404){
            await audit('docker.registry.tag.deleted');
            return send(200,{ok:true,message:'Tag deleted from registry'});
          }
          throw bad('Failed to delete tag from registry',delResp.status);
        }
        if(req.method==='POST'&&endpoint==='/gc'){
          const b=await body(req);
          if(b.confirm!==true)throw bad('Confirmation required to trigger garbage collection');
          const {execFile}=await import('node:child_process');
          const {promisify}=await import('node:util');
          const execFileAsync=promisify(execFile);
          try{
            const {stdout}=await execFileAsync('docker',['exec','cyberpross-registry','bin/registry','garbage-collect','--delete-untagged','/etc/docker/registry/config.yml']);
            await audit('docker.registry.gc');
            return send(200,{ok:true,output:stdout});
          }catch(err){
            throw bad(err.message||'Garbage collection failed');
          }
        }
        throw bad('Unknown self-registry endpoint',404);
      }
      if(req.method==='POST'&&url.pathname==='/api/ai/command'){admin();const b=await body(req);if(b.confirm!==true||typeof b.command!=='string'||!b.command.trim()||b.command.length>16384||b.command.includes('\0'))throw bad('Review and confirm a valid shell command');await audit('ai.command.requested');return send(202,jobs.start('AI host command',log=>runAICommand(b,log)));}
      if(url.pathname==='/api/databases'||url.pathname.startsWith('/api/databases/')){admin();const endpoint=url.pathname.slice('/api/databases'.length);
        if(['/create','/details','/browse','/backup','/credentials'].includes(endpoint))return send(410,{error:'Instance management endpoints are retired. Use native software management.'});
        if(req.method==='GET'&&endpoint==='')return send(200,await databases.inventory());
        if(req.method==='GET'&&endpoint==='/logs')return send(200,await databases.logs(url.searchParams.get('engine')));
        if(req.method==='GET'&&endpoint==='/plan'){const plan=databasePlans.get(url.searchParams.get('job'));if(!plan)throw bad('This software plan is unavailable. Review the operation again.',404);return send(200,plan);}
        if(req.method==='POST'){const b=await body(req);if(b.confirm!==true)throw bad('Review and confirm the native software operation');
          if(endpoint==='/prepare'){if(!['mysql','postgresql','redis','mariadb'].includes(b.engine)||!['install','update','uninstall'].includes(b.operation))throw bad('Unsupported native software operation');await audit('database.software.plan.'+b.operation);let job;job=jobs.start('Review '+b.engine+' '+b.operation,async log=>{log('Reading native packages and reviewing signed repository candidates.');const plan=await databases.prepare(b);if(databasePlans.size>25){const oldest=databasePlans.keys().next().value;if(oldest!==undefined)databasePlans.delete(oldest);}databasePlans.set(job.id,plan);log('Package plan ready for review. No server packages have been installed or removed.');},{action:'native-database-plan'});return send(202,job);}
          if(endpoint==='/apply'){await audit('database.software.apply');return send(202,jobs.start('Apply native database software plan',log=>databases.apply(b.id,b.typedName,log)));}
          if(endpoint==='/operate'){if(!['mysql','postgresql','redis','mariadb'].includes(b.engine)||!['start','stop','restart','enable','disable'].includes(b.operation))throw bad('Unsupported native service operation');await audit('database.service.'+b.engine+'.'+b.operation);return send(202,jobs.start(b.engine+': '+b.operation,log=>databases.control(b.engine,b.operation,log)));}
        }throw bad('Unknown database software endpoint',404);
      }

      if(url.pathname==='/api/sso'||url.pathname.startsWith('/api/sso/')||url.pathname==='/api/vault'||url.pathname.startsWith('/api/vault/')){admin();return send(410,{error:'This module has been removed. Local accounts and MFA remain available.'});}
      if(req.method==='GET'&&url.pathname==='/api/me')return send(200,{...user,fileRoot,build,hostAdministrator:process.getuid?.()===0});
      if(req.method==='GET'&&url.pathname==='/api/host/status'){admin();return send(200,await administrativeHost.status());}
      if(req.method==='POST'&&url.pathname==='/api/host/setup'){admin();const b=await body(req);if(b.confirm!==true)throw bad('Review and confirm administrative service installation');if(administrativeSetup)throw bad('Administrative setup is already running',409);identity.limitDirectory(rateKey);administrativeSetup=true;try{await audit('host.administrative.setup.requested');const result=await administrativeHost.install(b.password);send(200,{...result,restarting:true});setTimeout(()=>{interactiveTerminal.closeAll();server.closeAllConnections();server.close();},1500).unref();return;}catch(e){administrativeSetup=false;throw e;}}
      if(req.method==='POST'&&url.pathname==='/api/logout'){firewall.lock(supplied);identity.logout(supplied);cookie('',0);return send(200,{ok:true});}
      if(req.method==='GET'&&url.pathname==='/api/account/sessions'){return send(200,{sessions:identity.listSessions(user.id,supplied)});}
      if(req.method==='POST'&&url.pathname==='/api/account/sessions/revoke'){const b=await body(req);const result=b.others?identity.revokeOtherSessions(user.id,supplied):identity.revokeSession(user.id,b.sessionId);await audit('account.session.revoked');return send(200,result);}
      if(req.method==='POST'&&url.pathname==='/api/account/password'){const b=await body(req);const result=await identity.changePassword(user.id,b.currentPassword,b.newPassword);await audit('account.password.changed');cookie('',0);return send(200,result);}
      if(req.method==='POST'&&url.pathname==='/api/account/recovery'){const b=await body(req);const result=await identity.rotateRecovery(user.id,b.currentPassword);await audit('account.recovery.rotated');return send(200,result);}
      if(req.method==='POST'&&url.pathname==='/api/account/mfa/start'){const b=await body(req);return send(200,await identity.beginMfa(user.id,b.currentPassword));}
      if(req.method==='POST'&&url.pathname==='/api/account/mfa/confirm'){const b=await body(req),result=await identity.confirmMfa(user.id,b.code);await audit('account.mfa.enabled');cookie('',0);return send(200,result);}
      if(req.method==='POST'&&url.pathname==='/api/account/mfa/disable'){const b=await body(req),result=await identity.disableMfa(user.id,b.currentPassword,b.code);await audit('account.mfa.disabled');cookie('',0);return send(200,result);}
      if(url.pathname.startsWith('/api/network-security/')||url.pathname.startsWith('/api/waf/')){admin();return send(410,{error:'Legacy security controls were retired. Use WAF & IDS.'});}
      if(url.pathname.startsWith('/api/security-center/')){
       admin();const ep=url.pathname.slice('/api/security-center/'.length),now=Date.now(),key=user.id,limit=securityLimits.get(key)||{at:now,count:0};if(now-limit.at>60000){limit.at=now;limit.count=0;}if(++limit.count>180)throw bad('Security request limit reached; retry shortly',429);for(const [k,v]of securityLimits.entries())if(now-v.at>60000)securityLimits.delete(k);if(securityLimits.size>100){const oldest=[...securityLimits.keys()].sort((x,y)=>securityLimits.get(x).at-securityLimits.get(y).at)[0];if(oldest!==undefined)securityLimits.delete(oldest);}securityLimits.set(key,limit);
       if(req.method==='GET'){
        if(ep==='status')return send(200,await securityCenter.overview({force:url.searchParams.get('refresh')==='1'||url.searchParams.get('force')==='1'}));
        if(ep==='traffic')return send(200,await securityCenter.traffic());
        if(ep==='rules')return send(200,await securityCenter.ruleCatalog.list(Object.fromEntries(url.searchParams)));
        if(ep==='events')return send(200,{events:await securityCenter.events(Object.fromEntries(url.searchParams))});
        if(ep==='incident')return send(200,await securityCenter.incident(url.searchParams.get('id')));
        if(ep==='export'){const events=await securityCenter.events({...Object.fromEntries(url.searchParams),limit:1000});await audit('security.events.exported');res.setHeader('Content-Disposition','attachment; filename="security-events.'+(url.searchParams.get('format')==='csv'?'csv':'json')+'"');if(url.searchParams.get('format')!=='csv')return send(200,{events,limit:1000});const keys=['id','occurred_at','engine','source','destination','protocol','rule_id','rule_name','severity','verdict','domain'];res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8'});res.end([keys.map(csvCell).join(','),...events.map(e=>keys.map(k=>csvCell(e[k])).join(','))].join('\r\n'));return;}
        const tile=ep.match(/^tiles\/(\d{1,2})\/(\d{1,4})\/(\d{1,4})\.pbf$/);if(tile){try{const bytes=await securityTile(...tile.slice(1).map(Number));res.writeHead(200,{'Content-Type':'application/x-protobuf','Cache-Control':'private, max-age=86400'});res.end(bytes);return;}catch{res.writeHead(404,{'Content-Type':'application/x-protobuf'});res.end(Buffer.alloc(0));return;}}
        if(ep==='stream'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'});res.write('event: ready\ndata: {}\n\n');const unsubscribe=securityCenter.subscribe(event=>{if(res.writableLength>65536)return res.end();res.write('event: security\ndata: '+JSON.stringify(event)+'\n\n');});const heartbeat=setInterval(()=>{if(identity.resolve(supplied)?.role!=='admin')return res.end();res.write(': heartbeat\n\n');},15000);heartbeat.unref();res.on('close',()=>{clearInterval(heartbeat);unsubscribe();});return;}
       }
       if(req.method==='POST'){const b=await body(req);if(b.confirm!==true)throw bad('Confirm this security change');
        if(ep==='incident'){await audit('security.investigation.updated');return send(200,await securityCenter.annotate(b.id,b,user.username));}
        if(ep==='settings'){await audit('security.retention.updated');return send(200,await securityCenter.updateSettings(b));}
        if(ep==='geoip/update'){await audit('security.geoip.updated');return send(202,jobs.start('Update local GeoIP databases',log=>securityCenter.geoip.update(log)));}
        if(ep==='ids/local-rules'){await audit('security.ids.local_rules');return send(202,jobs.start('Validate custom network signatures',log=>threat.ids.localRules(b.rules,log)));}
        if(ep==='ids/telemetry'){await audit('security.ids.telemetry');return send(202,jobs.start('Update bounded network metadata',log=>threat.ids.setTelemetry(b.enabled,log)));}
        if(ep==='coraza/test'){await audit('security.coraza.verified');return send(202,jobs.start('Verify Coraza signatures',log=>securityCenter.coraza.test(log)));}
        if(ep==='coraza/policy'){await audit('security.coraza.policy');return send(202,jobs.start('Validate and apply Coraza policy',log=>securityCenter.coraza.policy(b,log)));}
        if(ep==='coraza/exclude-rule'){await audit('security.coraza.exclude_rule');return send(202,jobs.start('Exempt Coraza rule '+b.ruleId+' for '+b.domain,log=>securityCenter.coraza.excludeRule(b,log)));}
        if(ep==='crowdsec/decision'){await audit('security.crowdsec.decision.'+String(b.action).slice(0,20));return send(200,await securityCenter.crowdsec.decision(b));}
       }throw bad('Unknown Security Center operation',404);
      }
      if(url.pathname.startsWith('/api/protection/')){
       admin();const endpoint=url.pathname.slice('/api/protection/'.length);
       if(req.method==='GET'&&endpoint==='status')return send(200,await threat.status());
       if(req.method==='GET'&&endpoint==='logs')return send(200,await threat.web.logs());
       if(req.method==='POST'){
        const b=await body(req);if(b.confirm!==true)throw bad('Review and explicitly confirm this security operation');
        if(endpoint==='credentials')return send(410,{error:'The retired vendor console is no longer used. Manage native protection inside the panel.'});
        if(endpoint==='mode'){if(!['off','monitor','block'].includes(b.mode))throw bad('Choose off, monitor or block');await audit('protection.mode.'+b.mode);return send(202,jobs.start('Protection: '+b.mode,log=>threat.mode(b.mode,b.revision,log)));}
        if(endpoint==='allowlist'){const r=await threat.response.setAllowlist(b.ip,b.action);const updatedList=(await threat.response.status()).allowlist||[];await securityCenter.coraza.syncAllowlist(updatedList).catch(()=>{});await audit('protection.allowlist.changed');return send(200,r);}
        if(endpoint==='unban'){await audit('protection.ip.released');return send(200,await threat.response.unban(b.ip));}
        if(endpoint==='ids-update'){await audit('protection.signatures.updated');return send(202,jobs.start('Update detection signatures',log=>threat.ids.update(log)));}
        if(endpoint==='test'){await audit('protection.test');return send(202,jobs.start('Verify security detection',async log=>{const w=await threat.web.test();log(JSON.stringify(w));if((await threat.ids.status()).active)await threat.ids.test(log);else log('Packet capture is stopped; IDS verification skipped.');}));}
       }
      }
      if(req.method==='GET'&&url.pathname==='/api/metrics')return send(200,await metrics());
      if(req.method==='GET'&&url.pathname==='/api/capacity'){admin();await capacityForecast.observe().catch(()=>{});return send(200,await capacityForecast.forecast());}
      if(req.method==='GET'&&url.pathname==='/api/capacity/history'){admin();const samples=await capacityForecast.readSamples();return send(200,{samples:samples.slice(-Number(url.searchParams.get('limit')||200))});}
      if(req.method==='GET'&&url.pathname==='/api/gpus')return send(200,await gpuMetrics());
      if(req.method==='GET'&&url.pathname==='/api/cloudflare/summary'){const s=await cloudflare.status();return send(200,{installed:s.installed,health:s.health,connections:s.metrics.reduce((n,m)=>n+m.connections,0),verified:s.metrics.length>0});}
      if(url.pathname.startsWith('/api/cloudflare/')){
        admin();const endpoint=url.pathname.slice('/api/cloudflare/'.length);
        if(endpoint.startsWith('dns/')){
          const dnsSub=endpoint.slice('dns/'.length);
          if(req.method==='GET'&&dnsSub==='status'){
            const cfg=await cloudflareDns.readConfig();
            const currentIp=await cloudflareDns.detectPublicIp();
            return send(200,{configured:Boolean(cfg.apiToken),defaultProxied:cfg.defaultProxied??true,serverIpv4:currentIp});
          }
          if(req.method==='POST'&&dnsSub==='token'){
            const b=await body(req);
            const token=b.token?.trim();
            if(!token)throw bad('Provide a Cloudflare API token');
            await cloudflareDns.verifyToken(token);
            await cloudflareDns.saveConfig({apiToken:token,defaultProxied:b.defaultProxied??true});
            await audit('cloudflare.dns.token.configured');
            return send(200,{ok:true,verified:true});
          }
          if(req.method==='GET'&&dnsSub==='zones')return send(200,await cloudflareDns.listZones());
          if(req.method==='GET'&&dnsSub==='records'){
            const domain=url.searchParams.get('domain');
            if(!domain)throw bad('Query parameter "domain" required');
            return send(200,await cloudflareDns.listRecords(domain));
          }
          if(req.method==='POST'&&dnsSub==='sync-web'){
            const b=await body(req);
            await audit('cloudflare.dns.web.synced');
            return send(200,await cloudflareDns.syncWebDns(b));
          }
          if(req.method==='POST'&&dnsSub==='setup-email'){
            const b=await body(req);
            await audit('cloudflare.dns.email.setup');
            return send(200,await cloudflareDns.setupEmailDns(b));
          }
          if(req.method==='POST'&&dnsSub==='issue-cert'){
            const b=await body(req);
            await audit('cloudflare.dns.cert.issued');
            return send(200,await cloudflareDns.issueTlsWithDns(b));
          }
        }
        if(req.method==='GET'&&endpoint==='status')return send(200,await cloudflare.status(true));
        if(req.method==='GET'&&endpoint==='config')return send(200,await cloudflare.config(url.searchParams.get('path')));
        if(req.method==='GET'&&endpoint==='logs')return send(200,await cloudflare.logs(url.searchParams.get('id')));
        if(req.method==='GET'&&endpoint==='remote')return send(200,await cloudflare.remote());
        if(req.method==='POST'){const b=await body(req);if(b.confirm!==true)throw bad('Review and confirm the Cloudflare operation');
          if(endpoint==='config'){const result=await cloudflare.saveConfig(b);await audit('cloudflare.config.saved');return send(200,result);}
          if(endpoint==='api'){await audit('cloudflare.api.configured');return send(200,await cloudflare.apiSettings(b));}
          if(endpoint==='remote'){const result=await cloudflare.remote(b.text,b.revision);await audit('cloudflare.remote.saved');return send(200,result);}
          if(['install','connect','service'].includes(endpoint)){await audit('cloudflare.'+endpoint);return send(202,jobs.start('Cloudflare Tunnel '+endpoint,log=>endpoint==='install'?cloudflare.install(log):endpoint==='connect'?cloudflare.connect(b,log):cloudflare.service(b,log)));}
        }
      }
      if(req.method==='GET'&&url.pathname==='/api/docker')return send(200,await dockerSnapshot({includeStats:url.searchParams.get('fast')!=='1',fresh:url.searchParams.get('fresh')==='1'}));
      if(req.method==='GET'&&url.pathname==='/api/docker/isolation-audit'){admin();return send(200,await auditContainerIsolation());}
      if(req.method==='GET'&&url.pathname==='/api/docker/listeners'){admin();return send(200,await workspace.listeners());}
      if(req.method==='GET'&&url.pathname==='/api/docker/networks')return send(200,await workspace.networks());
      if(req.method==='GET'&&url.pathname==='/api/docker/container/details'){admin();return send(200,await workspace.details(url.searchParams.get('id')));}
      if(req.method==='GET'&&url.pathname==='/api/docker/container/logs'){admin();return send(200,await workspace.logs(url.searchParams.get('id'),url.searchParams.get('tail')||200));}
      if(url.pathname.startsWith('/api/docker/registries')){admin();const endpoint=url.pathname.slice('/api/docker/registries'.length);if(req.method==='GET'&&!endpoint)return send(200,await registries.list());if(req.method==='POST'){const b=await body(req);if(endpoint==='/preview')return send(200,await registries.preview(b));if(endpoint==='/pull'){if(b.confirm!==true)throw bad('Review and confirm the exact image pull list');await audit('docker.images.pull.requested');return send(202,jobs.start('Pull image batch',log=>registries.pull(b,log)));}const operations={'/save':'save','/remove':'remove','/default':'setDefault','/login':'authenticate','/logout':'logout'},operation=operations[endpoint];if(operation){if(b.confirm!==true)throw bad('Confirm the registry change');if(operation==='authenticate')identity.limitDirectory('registry:'+user.id);const result=await registries[operation](b);await audit('docker.registry.'+operation);return send(200,result);}}}
      if(req.method==='GET'&&url.pathname==='/api/docker/images'){admin();return send(200,await workspace.images());}
      if(req.method==='GET'&&url.pathname==='/api/docker/volumes'){admin();return send(200,await workspace.volumes());}
      if(req.method==='GET'&&url.pathname==='/api/docker/volume/details'){admin();return send(200,await workspace.volumeDetails(url.searchParams.get('name')));}
      if(req.method==='GET'&&url.pathname==='/api/docker/compose/drafts'){admin();return send(200,await workspace.drafts());}
      if(req.method==='GET'&&url.pathname==='/api/docker/compose/draft'){admin();return send(200,await workspace.draftPreview(url.searchParams.get('id')));}
      if(req.method==='POST'&&url.pathname==='/api/docker/compose/prepare'){admin();return send(201,await workspace.prepareCompose(await body(req)));}
      if(req.method==='POST'&&url.pathname==='/api/docker/compose/discard'){admin();const b=await body(req);if(b.confirm!==true)throw bad('Confirm draft removal');const result=await workspace.discardDraft(b.draft);await audit('compose.draft.discarded');return send(200,result);}
      const workspaceJobs={
        '/api/docker/network':['Network operation',(b,log)=>workspace.networkAction(b,log)],
        '/api/docker/image':['Image operation',(b,log)=>workspace.imageAction(b,log)],
        '/api/docker/volume':['Volume operation',(b,log)=>workspace.volumeAction(b,log)],
        '/api/docker/container/configure':['Update container settings',(b,log)=>workspace.configureContainer(b,log)],
        '/api/docker/container/remove':['Remove stopped container',(b,log)=>workspace.removeContainer(b.id,log)],
        '/api/docker/container/exec':['Container command',(b,log)=>workspace.execute(b,log)],
        '/api/docker/container/create':['Create container',(b,log)=>workspace.createContainer(b,log)],
        '/api/docker/project/action':['Compose project operation',(b,log)=>workspace.projectAction(b,log)],
        '/api/docker/compose/deploy':['Deploy Compose project',(b,log)=>workspace.deployCompose(b,log)]
      };
      if(req.method==='POST'&&workspaceJobs[url.pathname]){admin();const b=await body(req);if(b.confirm!==true)throw bad('Review and confirm this Docker operation');const [title,task]=workspaceJobs[url.pathname];await audit('docker.'+url.pathname.split('/').slice(3).join('.'));return send(202,jobs.start(title,async log=>{try{return await task(b,log);}finally{invalidateDockerSnapshotCache();}}));}
      if(req.method==='POST'&&url.pathname==='/api/docker/packages'){admin();const b=await body(req);if(!['install','update'].includes(b.action))throw bad('Invalid package operation');await audit('docker.packages.'+b.action);return send(202,jobs.start('Docker '+b.action,async log=>{try{return await dockerPackages(b.action,log);}finally{invalidateDockerSnapshotCache();}}));}
      if(req.method==='POST'&&url.pathname==='/api/docker/action'){const b=await body(req);await audit('container.'+b.action);return send(200,{output:await containerAction(b.id,b.action)});}
      if(req.method==='GET'&&url.pathname==='/api/docker/disk-usage'){admin();return send(200,await dockerMaintenance.diskUsage());}
      if(req.method==='POST'&&url.pathname==='/api/docker/cleanup'){admin();const b=await body(req);cleanupCommand(b.kind,b.olderThan);if(b.confirm!==true)throw bad('Confirm the cleanup scope before starting');await audit('docker.cleanup.'+b.kind);return send(202,jobs.start('Docker cleanup: '+b.kind,async log=>{try{return await dockerMaintenance.cleanup(b,log);}finally{invalidateDockerSnapshotCache();}}));}
      if(req.method==='POST'&&url.pathname==='/api/compose/update/preview'){admin();const b=await body(req);return send(200,await dockerMaintenance.preview(b.project));}
      if(req.method==='POST'&&url.pathname==='/api/compose/update'){admin();const b=await body(req);if(!['pull','build',undefined].includes(b.mode)||typeof b.project!=='string'||!/^[a-z0-9][a-z0-9_-]{0,100}$/.test(b.project)||b.confirm!==true||typeof b.revision!=='string'||!/^[a-f0-9]{64}$/.test(b.revision))throw bad('Review and confirm the Compose update first');await audit('compose.project.update.requested');return send(202,jobs.start('Update Compose project: '+String(b.project).slice(0,100),async log=>{try{return await dockerMaintenance.update(b.project,b.revision,log,b.mode||'pull');}finally{invalidateDockerSnapshotCache();}}));}
      if(req.method==='GET'&&url.pathname==='/api/jobs'){admin();const id=url.searchParams.get('id');if(!process.env.PANEL_AGENT_SOCKET)return send(200,id?jobs.get(id):jobs.list());
        if(id){try{return send(200,jobs.get(id));}catch(e){if(e.status!==404)throw e;}const agent=await operationClientFromEnvironment({actor:auditActor});const job=await agent('GET','/job?id='+encodeURIComponent(id));const tail=Math.max(0,job.logBytes-48000),chunk=await agent('GET','/logs?id='+encodeURIComponent(id)+'&offset='+tail);return send(200,{...job,title:job.title||'Privileged operation',source:'agent',output:Buffer.from(chunk.data,'base64').toString('utf8')});}
        const local=jobs.list();try{const agent=await operationClientFromEnvironment({actor:auditActor}),remote=await agent('GET','/jobs');const combined=[...local.jobs,...remote.jobs.map(j=>({...j,title:j.title||'Privileged operation',source:'agent',outputAvailable:j.logBytes>0}))].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));return send(200,{...local,agentConfigured:true,jobs:combined,active:combined.filter(j=>['queued','running'].includes(j.state)).length});}catch(e){return send(200,{...local,agentConfigured:true,agentError:e.message});}
      }
      if(req.method==='POST'&&url.pathname==='/api/jobs/cancel'){admin();const b=await body(req);const id=String(b.id||'');if(!id)throw bad('Task id is required');await audit('task.cancel.requested');return send(200,jobs.cancel(id));}
      if(url.pathname==='/api/compose'){admin();const file=await composeFile(url.searchParams.get('file'));if(req.method==='GET')return send(200,{file,...await readText(file)});if(req.method==='POST'){const b=await body(req);const result=await saveText(file,b.text,b.revision);await audit('compose.file.saved');return send(200,result);}}
      if(req.method==='POST'&&url.pathname==='/api/terminal/session'){admin();return send(201,interactiveTerminal.ticket(supplied));}
      if(url.pathname.startsWith('/api/websites')){
        admin();const endpoint=url.pathname.slice('/api/websites'.length),id=url.searchParams.get('id');const isExisting=v=>typeof v==='string'&&/^[a-f0-9]{16}$/.test(v);const siteService=isExisting(id)?websites.existing:websites;
        if(req.method==='GET'&&endpoint==='')return send(200,await websites.inventory(true));
        if(req.method==='GET'&&endpoint==='/traced'){
          const [inv,dock]=await Promise.all([websites.inventory().catch(()=>({external:[],sites:[]})),dockerSnapshot({includeStats:false}).catch(()=>({containers:[]}))]);
          const nginxRoutes=[];
          for(const s of inv.external||[]){
            const m=String(s.configuration||'').endsWith('.conf')?await fs.readFile(s.configuration,'utf8').catch(()=>''):'';
            const up=m.match(/proxy_pass\s+([^;]+);/)?.[1]?.trim()||null;
            if(s.domains?.[0])nginxRoutes.push({domain:s.domains[0],upstream:up,file:path.basename(s.configuration||'')});
          }
          for(const s of inv.sites||[]){
            if(!s.archived&&s.domains?.[0]){
              const up=s.type==='proxy'?s.upstream:(s.backendPort?`http://127.0.0.1:${s.backendPort}`:null);
              nginxRoutes.push({domain:s.domains[0],upstream:up,file:`server-panel-${s.id}.conf`});
            }
          }
          const langParam=url.searchParams.get('language');
          const languages=langParam&&['go','rust'].includes(langParam)?[langParam]:['go','rust'];
          const items=await traceListeningApplications({languages,nginxRoutes,dockerContainers:dock.containers||[],fresh:url.searchParams.get('fresh')==='1'});
          return send(200,{available:true,scannedAt:new Date().toISOString(),summary:{total:items.length,go:items.filter(x=>x.language==='go').length,rust:items.filter(x=>x.language==='rust').length,routed:items.filter(x=>x.routed).length,unrouted:items.filter(x=>!x.routed).length},items});
        }
        if(req.method==='GET'&&endpoint==='/details')return send(200,await siteService.details(id));
        if(req.method==='GET'&&endpoint==='/logs')return send(200,await siteService.logs(id,url.searchParams.get('kind')||'runtime'));
        if(req.method==='GET'&&endpoint==='/trash')return send(200,await (await siteService.files(id)).trash());
        if(req.method==='GET'&&endpoint==='/files')return send(200,await (await siteService.files(id)).listing(url.searchParams.get('path')||'.'));
        if(req.method==='GET'&&endpoint==='/backups')return send(200,isExisting(id)?await websites.existing.history(id,'file',url.searchParams.get('path')):await websites.backups(id,url.searchParams.get('path')));
        if(req.method==='GET'&&endpoint==='/existing/history')return send(200,await websites.existing.history(id,'config'));
        if(req.method==='GET'&&endpoint==='/existing/config-file'){const unmask=url.searchParams.get('unmask')==='true';if(unmask)await audit('website.config.unmasked.'+id+'.'+(url.searchParams.get('file')||''));return send(200,await websites.existing.readConfigFile(id,url.searchParams.get('file'),unmask));}
        if(req.method==='GET'&&endpoint==='/existing/service-logs')return send(200,await websites.existing.serviceLogs(id,url.searchParams.get('lines')));
        if(req.method==='GET'&&endpoint==='/file')return send(200,await siteService.readFile(id,url.searchParams.get('path')));
        if(req.method==='GET'&&endpoint==='/download'){await (await siteService.files(id)).download(url.searchParams.get('path')||'.',res);return;}
        if(req.method==='POST'&&endpoint==='/upload'){req.setTimeout(0);res.setTimeout(0);const fm=await siteService.files(id);const name=url.searchParams.get('name'),relative=url.searchParams.get('path')||'.';const result=await fm.upload(req,relative,name);await audit('website.file.uploaded');return send(201,result);}
        if(req.method==='POST'){const b=await body(req);
          if(endpoint==='/file'){const result=await (isExisting(b.id)?websites.existing:websites).saveFile(b.id,b);await audit('website.file.saved');return send(200,result);}
          if(endpoint==='/files'){const result=await (await (isExisting(b.id)?websites.existing:websites).files(b.id)).mutate(b.action==='restore'?{...b,id:b.idToRestore}:b);await audit('website.file.'+b.action);return send(200,result);}
          if(b.confirm!==true)throw bad('Review and confirm the website operation');
          if(endpoint==='/existing/settings'){let result=await websites.existing.settings(b.id,b);if(panelUpstream(b.upstream,server.address()?.port||port))result=await synchronizePanelWebsite(b.id,result);await audit('website.existing.settings.saved');return send(200,result);}
          if(endpoint==='/existing/files/prepare'){const result=await websites.existing.prepareFiles(b.id,b);await audit('website.existing.files.prepared');return send(200,result);}
          if(endpoint==='/existing/files/activate'){const result=await websites.existing.activateFiles(b.id,b);await audit('website.existing.files.activated');return send(200,result);}
          if(endpoint==='/existing/certificate'){const result=await websites.existing.certificate(b.id,b);await audit('website.existing.certificate.saved');return send(200,result);}
          if(endpoint==='/existing/config'){const result=await websites.existing.changeConfig(b.id,b);await audit('website.existing.configuration.saved');return send(200,result);}
          if(endpoint==='/existing/action'){const result=await websites.existing.lifecycle(b.id,b);await audit('website.existing.'+b.action);return send(200,result);}
          if(endpoint==='/existing/restore'){const result=await websites.existing.restore(b.id,b.backup,b.revision);await audit('website.existing.configuration.restored');return send(200,result);}
          if(endpoint==='/existing/service-restart'){if(b.confirm!==true)throw bad('Confirm service restart');await audit('website.service.restart.'+b.id);return send(200,await websites.existing.serviceRestart(b.id));}
          if(endpoint==='/create'){const result=await websites.create(b);await audit('website.created');return send(201,result);}
          if(endpoint==='/settings'){const result=await websites.settings(b.id,b);await audit('website.settings.saved');return send(200,result);}
          if(endpoint==='/certificate'){const result=await websites.certificate(b.id,b);await audit('website.certificate.saved');return send(200,result);}
          if(endpoint==='/backup/restore'){const result=await (isExisting(b.id)?websites.existing.restore(b.id,b.backup):websites.restoreBackup(b.id,b.backup));await audit('website.backup.restored');return send(200,result);}
          if(endpoint==='/restore'){const result=await websites.restore(b.id);await audit('website.restored');return send(200,result);}
          if(endpoint==='/quick-proxy'){let result=await websites.quickProxy(b);if(panelUpstream(result.upstream,server.address()?.port||port))result=await synchronizePanelWebsite(result.id,result);await audit('website.quick-proxy');return send(200,result);}
          if(endpoint==='/import'){let result=await websites.importSite(b);if(panelUpstream(result.upstream,server.address()?.port||port))result=await synchronizePanelWebsite(result.id,result);await audit('website.import');return send(200,result);}
          const operations={restart:log=>websites.restart(b.id,log),cleanup:log=>websites.cleanupDependencies(b.id,log),runtime:log=>websites.installRuntime(b.runtime,log),publish:async log=>{const result=await websites.publish(b.id,log);return synchronizePanelWebsite(b.id,result,log);},stop:log=>websites.stop(b.id,log),archive:log=>websites.stop(b.id,log,true),dependencies:log=>websites.dependencies(b.id,log)};
          const key=endpoint.slice(1);if(operations[key]){await audit('website.'+key);return send(202,jobs.start('Website '+key,operations[key]));}
        }
      }
      if(url.pathname==='/api/apps/catalog'||url.pathname.startsWith('/api/apps/')){admin();
        if(url.pathname==='/api/apps/catalog'){const id=url.searchParams.get('id');if(id)return send(200,await appsCatalog.get(id));return send(200,await appsCatalog.list());}
        if(req.method==='POST'&&url.pathname==='/api/apps/deploy'){const b=await body(req);if(b.confirm!==true)throw bad('Confirm application deployment');await audit('apps.deploy.'+String(b.appId||'app').slice(0,20));return send(202,jobs.start('Deploy App: '+(b.name||b.appId),log=>appsCatalog.deploy(b,log)));}
      }
      if(req.method==='GET'&&url.pathname==='/api/backup/local'){admin();
        const backupRoot=process.env.PANEL_DAILY_BACKUP_DIR||'/mnt/Main1/Backups/daily';
        const manifest=await readLatestDailyBackupManifest(backupRoot);
        let archives=[],dates=[];
        try{
          dates=(await fs.readdir(backupRoot)).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse().slice(0,14);
          if(manifest.latestDate){
            const dirPath=path.join(backupRoot,manifest.latestDate);
            const entries=await fs.readdir(dirPath,{withFileTypes:true});
            for(const ent of entries){
              if(!ent.isFile()||ent.name==='manifest.txt')continue;
              const st=await fs.stat(path.join(dirPath,ent.name)).catch(()=>null);
              if(st)archives.push({name:ent.name,sizeBytes:st.size,mtime:st.mtime.toISOString()});
            }
            archives.sort((a,b)=>b.sizeBytes-a.sizeBytes);
          }
        }catch{}
        return send(200,{root:backupRoot,...manifest,dates,archives});
      }
      if(req.method==='POST'&&url.pathname==='/api/backup/local/run'){admin();
        const b=await body(req);if(b.confirm!==true)throw bad('Confirm running a local nightly snapshot now');
        await audit('backup.local.run');
        return send(202,jobs.start('Local Nightly Backup Snapshot',async log=>{
          const scriptPath=process.env.PANEL_NIGHTLY_BACKUP_SCRIPT||'/usr/local/sbin/cyberpross-nightly-backup.sh';
          await fs.access(scriptPath).catch(()=>{throw bad(`Backup script not found at ${scriptPath}`,404);});
          log(`Running ${scriptPath}…`);
          const out=await privileged('bash',[scriptPath],{timeout:600000});
          if(out)log(out.slice(-8000));
          log('Local backup snapshot complete.');
          return {ok:true,script:scriptPath};
        }));
      }
      if(req.method==='POST'&&url.pathname==='/api/backup/local/verify'){admin();
        const b=await body(req);if(b.confirm!==true)throw bad('Confirm running a disposable restore verification drill');
        await audit('backup.local.verify');
        const backupRoot=process.env.PANEL_DAILY_BACKUP_DIR||'/mnt/Main1/Backups/daily';
        const result=await runLocalBackupRestoreDrill({backupRoot});
        return send(200,result);
      }
      if(url.pathname==='/api/uptime'||url.pathname.startsWith('/api/uptime/')){admin();const endpoint=url.pathname.slice('/api/uptime'.length);
        if(req.method==='GET'&&!endpoint)return send(200,await uptimeMonitor.list());
        if(req.method==='GET'&&endpoint==='/history')return send(200,{items:await uptimeMonitor.history(url.searchParams.get('id'),url.searchParams.get('limit')||100)});
        if(req.method==='POST'){const b=await body(req);
          if(!endpoint){const r=await uptimeMonitor.create(b);await audit('uptime.monitor.created');return send(201,r);}
          if(endpoint==='/update'){const r=await uptimeMonitor.update(b.id,b);await audit('uptime.monitor.updated');return send(200,r);}
          if(endpoint==='/delete'){if(b.confirm!==true)throw bad('Confirm deleting uptime monitor');const r=await uptimeMonitor.remove(b.id);await audit('uptime.monitor.deleted');return send(200,r);}
          if(endpoint==='/probe'){const r=b.id?await uptimeMonitor.probeOne(b.id):await uptimeMonitor.probeAll();return send(200,r);}
        }
        throw bad('Unknown uptime endpoint',404);
      }
      if(url.pathname.startsWith('/api/backup/cloud')){admin();const endpoint=url.pathname.slice('/api/backup/cloud'.length);
        if(req.method==='GET'&&endpoint==='/config'){const cfg=await cloudBackup.readConfig();return send(200,{...cfg,secretAccessKey:cfg.secretAccessKey?'********':'',encryptionPassword:cfg.encryptionPassword?'********':''});}
        if(req.method==='POST'&&endpoint==='/config'){const b=await body(req);await audit('backup.cloud.config.saved');return send(200,await cloudBackup.saveConfig(b));}
        if(req.method==='GET'&&endpoint==='/list')return send(200,await cloudBackup.listBackups());
        if(req.method==='GET'&&endpoint==='/verify')return send(200,await cloudBackup.verifyBackups({targets:(url.searchParams.get('targets')||'').split(',').filter(Boolean),maxAgeHours:Number(url.searchParams.get('maxAgeHours')||48)}));
        if(req.method==='POST'&&endpoint==='/verify'){const b=await body(req);if(b.confirm!==true)throw bad('Confirm backup verification check');await audit('backup.cloud.verify');return send(200,await cloudBackup.verifyBackups(b||{}));}
        if(req.method==='POST'&&endpoint==='/run'){const b=await body(req);if(b.confirm!==true)throw bad('Confirm S3 cloud backup execution');await audit('backup.cloud.run');return send(202,jobs.start('Cloud Backup to S3',async log=>{
          try{
            const res=await cloudBackup.runBackup(b,log);
            if(res&&res.ok===false){
              await notifications.dispatchAlert({event:'backup_failed',title:'S3 Cloud Backup Failed',message:`Cloud backup finished with status "${res.status}" (${res.failedCount||0} failed target(s)).`,severity:'critical',details:{status:res.status,results:res.results}}).catch(()=>{});
            }
            return res;
          }catch(err){
            await notifications.dispatchAlert({event:'backup_failed',title:'S3 Cloud Backup Error',message:err.message||'Cloud backup failed',severity:'critical'}).catch(()=>{});
            throw err;
          }
        }));}
      }
      if(url.pathname.startsWith('/api/ssl/acme')){admin();const endpoint=url.pathname.slice('/api/ssl/acme'.length);
        if(req.method==='GET'&&endpoint==='/status')return send(200,await acmeClient.readCertificates());
        if(req.method==='POST'&&endpoint==='/issue'){const b=await body(req);if(b.confirm!==true)throw bad('Confirm ACME SSL certificate issuance');await audit('ssl.acme.issue.'+String(b.domain||'').slice(0,30));return send(202,jobs.start('Issue ACME SSL for '+b.domain,log=>acmeClient.issueCertificate(b,log)));}
      }
      if(url.pathname.startsWith('/api/cron/')){admin();const endpoint=url.pathname.slice('/api/cron/'.length);
        if(req.method==='GET'&&endpoint==='tasks')return send(200,await cronManager.list());
        if(req.method==='POST'){const b=await body(req);
          if(endpoint==='tasks'){if(b.id){const r=await cronManager.update(b.id,b);await audit('cron.task.updated');return send(200,r);}const r=await cronManager.create(b);await audit('cron.task.created');return send(201,r);}
          if(endpoint==='tasks/run'){if(b.confirm!==true)throw bad('Confirm running task');const r=await cronManager.runNow(b.id);await audit('cron.task.run');return send(200,r);}
          if(endpoint==='tasks/verify-backup'){if(b.confirm!==true)throw bad('Confirm backup verification task creation');const r=await cronManager.create({name:b.name||'Scheduled backup verification',schedule:b.schedule||'30 3 * * *',timezone:b.timezone,type:'backup_verify',command:JSON.stringify({targets:b.targets||['panel','databases','websites'],maxAgeHours:b.maxAgeHours||48}),enabled:b.enabled!==false});await audit('cron.task.backup_verify.created');return send(201,r);}
          if(endpoint==='tasks/delete'){if(b.confirm!==true)throw bad('Confirm deleting task');const r=await cronManager.delete(b.id);await audit('cron.task.deleted');return send(200,r);}
        }
      }
      if(url.pathname.startsWith('/api/notifications/')){admin();const endpoint=url.pathname.slice('/api/notifications/'.length);
        if(req.method==='GET'&&endpoint==='config'){const cfg=await notifications.readConfig();return send(200,{...cfg,telegram:{...cfg.telegram,botToken:cfg.telegram?.botToken?'********':''},discord:{...cfg.discord,webhookUrl:cfg.discord?.webhookUrl?'********':''},slack:{...cfg.slack,webhookUrl:cfg.slack?.webhookUrl?'********':''},smtp:{...cfg.smtp,pass:cfg.smtp?.pass?'********':''}});}
        if(req.method==='GET'&&endpoint==='history')return send(200,{items:await notifications.getHistory(url.searchParams.get('limit')||50)});
        if(req.method==='POST'&&endpoint==='config'){const b=await body(req);await audit('notifications.config.saved');return send(200,await notifications.saveConfig(b));}
        if(req.method==='POST'&&endpoint==='test'){const b=await body(req);await audit('notifications.test.'+String(b.channel||'').slice(0,20));return send(200,await notifications.testNotification(b.channel));}
      }
      if(req.method==='GET'&&url.pathname==='/api/readiness'){admin();return send(200,await productionReadiness({root,dataDir,identity,publicURL,execute:privileged,automation:await verification.status()}));}
      if(req.method==='POST'&&url.pathname==='/api/readiness/run'){admin();const b=await body(req);if(b.confirm!==true)throw bad('Start verification explicitly');await audit('readiness.automatic.started');return send(202,jobs.start('Automatic production verification',log=>verification.run(log)));}
      if(url.pathname.startsWith('/api/wireguard/')){admin();const endpoint=url.pathname.slice('/api/wireguard/'.length),name=url.searchParams.get('interface');
        if(req.method==='GET'&&endpoint==='status')return send(200,await wireguard.inventory());
        if(req.method==='GET'&&endpoint==='config')return send(200,await wireguard.config(name));
        if(req.method==='POST'){const b=await body(req);if(b.confirm!==true)throw bad('Review and confirm the WireGuard operation');
          if(endpoint==='draft'){if(b.discard){const result=await wireguard.discardDraft(b.interface);await audit('wireguard.draft.discarded');return send(200,result);}const result=await wireguard.save(b.interface,b);await audit('wireguard.draft.saved');return send(200,result);}
          if(endpoint==='action'){await audit('wireguard.action.requested');return send(200,await wireguard.transaction(b.interface,b));}
          if(endpoint==='confirm'){const result=await wireguard.confirm(b.id);await audit('wireguard.change.confirmed');return send(200,result);}
          if(endpoint==='rollback'){const result=await wireguard.rollback(b.id);await audit('wireguard.change.rolled-back');return send(200,result);}
          if(endpoint==='peer'){const result=await wireguard.addPeer(b.interface,b);await audit('wireguard.peer.prepared');return send(200,result);}
          if(endpoint==='download'){const bytes=await wireguard.exportClient(b.id);await audit('wireguard.client.downloaded');res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="wireguard-client.conf"'});return res.end(bytes);}
          if(endpoint==='install'){await audit('wireguard.install.requested');return send(202,jobs.start('Install WireGuard tools',log=>wireguard.install(log)));}
        }
      }
      if(req.method==='GET'&&url.pathname==='/api/firewall'){admin();return send(200,await firewall.status(supplied));}
      if(req.method==='POST'&&url.pathname==='/api/firewall/unlock'){admin();const b=await body(req);identity.limitDirectory(rateKey);const result=await firewall.unlock(supplied,b.password);await audit('firewall.unlocked');return send(200,result);}
      if(req.method==='POST'&&url.pathname==='/api/firewall/lock'){admin();firewall.lock(supplied);return send(200,{locked:true});}
      if(req.method==='POST'&&url.pathname==='/api/firewall'){admin();const b=await body(req);const result=await firewall.change(supplied,b);await audit('firewall.rule.'+b.action);return send(200,result);}
      if(req.method==='GET'&&url.pathname==='/api/files/list'){admin();return send(200,await fileManager.listing(url.searchParams.get('path')||'.'));}
      if(req.method==='GET'&&url.pathname==='/api/files/trash'){admin();return send(200,await fileManager.trash());}
      if(req.method==='POST'&&url.pathname==='/api/files/manage'){admin();const b=await body(req);const result=await fileManager.mutate(b);await audit('file.'+b.action);return send(200,result);}
      if(req.method==='POST'&&url.pathname==='/api/files/upload'){admin();req.setTimeout(0);res.setTimeout(0);const result=await fileManager.upload(req,url.searchParams.get('path')||'.',url.searchParams.get('name'));await audit('file.uploaded');return send(201,result);}
      if(req.method==='GET'&&url.pathname==='/api/files/download'){admin();await fileManager.download(url.searchParams.get('path')||'.',res,url.searchParams.get('inline')==='1');return;}
      if(url.pathname==='/api/files'){admin();const file=await confined(fileRoot,url.searchParams.get('path')||'.');if(req.method==='GET'){const stat=await fs.stat(file);if(stat.isDirectory())return send(200,await fileManager.listing(url.searchParams.get('path')||'.'));return send(200,{directory:false,...await readText(file)});}if(req.method==='POST'){const b=await body(req);const result=await saveText(file,b.text,b.revision);await audit('file.saved');return send(200,result);}}

      if(await handleFtpRoutes({req,url,ftp,body,send,admin,audit}))return;
      if(await handleAiWorkspaceRoutes({req,res,url,user,admin,body,send,audit,aiWorkspace}))return;
      if(await handleAiEngineRoutes({req,res,url,user,admin,body,send,audit,jobs,publicURL,metrics,gpuMetrics,dockerSnapshot,aiEngine,knowledge,aiChatStore,sandbox,aiWorkspace}))return;
      if(await handleFindingsRoutes({req,url,user,admin,body,send,audit,findingsStore,websites,dockerSnapshot,aiEngine,getGiteaAuthHeaders}))return;
      if(req.method==='GET'&&url.pathname==='/api/users'){admin();return send(200,identity.list());}
      if(req.method==='POST'&&url.pathname==='/api/users'){admin();const b=await body(req);const u=await identity.create(b);await audit('user.created');return send(201,u);}
      if(req.method==='POST'&&url.pathname==='/api/users/disable'){admin();const b=await body(req);await identity.disable(b.id);await audit('user.disabled');return send(200,{ok:true});}
      if(req.method==='GET' && url.pathname==='/api/system/ai-stack/status'){admin();return send(200,await aiStackStatus());}
      if(req.method==='POST' && url.pathname==='/api/system/ai-stack/control'){
        admin();
        const b=await body(req);
        if(b.confirm!==true)throw bad('Confirm the AI stack action');
        const action=String(b.action||'');
        if(!['stop','start','restart'].includes(action))throw bad('Invalid AI stack action');
        const result=await controlAiStack(action);
        await audit(action==='stop'?'ai_stack.stopped':action==='start'?'ai_stack.started':'ai_stack.restarted',{results:result.results.map(r=>({unit:r.unit,ok:r.ok,before:r.before,after:r.after,skipped:r.skipped}))});
        return send(200,result);
      }
      if(req.method==='GET' && url.pathname==='/api/system/memory'){admin();return send(200,await readMeminfo());}
      if(req.method==='POST' && url.pathname==='/api/system/memory/drop-caches'){
        admin();
        const b=await body(req);
        if(b.confirm!==true)throw bad('Confirm disk cache clear');
        const result=await dropCaches();
        await audit('system.memory.drop_caches',{freedCacheBytes:result.freed.cacheBytes,availableBefore:result.before.available,availableAfter:result.after.available});
        return send(200,result);
      }
      if(req.method==='GET' && url.pathname==='/api/system')return send(200,await inventory());
      if(req.method==='GET' && url.pathname==='/api/plan')return send(200,deploymentPlan(await inventory()));
      if(req.method==='GET' && url.pathname==='/api/audit') {admin();return send(200,await auditStore.tail(Number(url.searchParams.get('limit'))||100));}
      if(req.method==='GET' && url.pathname==='/api/audit/verify') {admin();return send(200,await auditStore.verify());}
      if(req.method==='GET' && url.pathname==='/api/audit/export') {admin();const rows=await auditStore.tail(Number(url.searchParams.get('limit'))||500);await audit('audit.exported');const format=['csv','ndjson','json'].includes(url.searchParams.get('format'))?url.searchParams.get('format'):'json';res.setHeader('Content-Disposition','attachment; filename="panel-audit.'+(format==='ndjson'?'ndjson':format)+'"');if(format==='json')return send(200,{events:rows,exportedAt:new Date().toISOString()});if(format==='ndjson'){res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'});res.end(rows.map(r=>JSON.stringify(r)).join('\n')+(rows.length?'\n':''));return;}const keys=['time','actor','action','target','outcome','requestId','ip','prev','hash'];res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8'});res.end([keys.map(csvCell).join(','),...rows.map(e=>keys.map(k=>csvCell(e[k])).join(','))].join('\r\n'));return;}
      if(req.method==='GET' && url.pathname==='/api/timeline') {admin();const timeline=createTimeline({auditStore,jobs,dataDir});return send(200,await timeline.list({limit:Number(url.searchParams.get('limit'))||80}));}
      if(req.method==='POST' && url.pathname==='/api/plan/save') {
        admin();
        if(req.headers['x-panel-intent']!=='save-plan')return send(403,{error:'Explicit operation intent required'});
        const plan=deploymentPlan(await inventory());
        await fs.writeFile(path.join(dataDir,'deployment-plan.json'),JSON.stringify(plan,null,2),{mode:0o600});await audit('deployment.plan.saved');return send(200,{saved:true,plan});
      }
      return send(404,{error:'Unknown operation'});
    }catch(e) {if(e.status!==429)await writeAudit('request.failed',auditActor,{requestId,target:requestedPath,outcome:String(e.status||500)}).catch(()=>{});if(!e.status||e.status>=500)console.error('[panel] request failed',requestId,req.method,requestedPath,e);if(res.headersSent){res.destroy();return;}if(['EACCES','EPERM'].includes(e.code))return send(403,{error:'Host permissions deny access to this file or operation. The panel has not elevated its privileges.'});send(e.status||500,{error:e.status?e.message:'Request failed; inspect local service configuration',...(e.transaction?.id?{transactionId:e.transaction.id}:{})});}
  });
  const oauth=await createMCPOAuth({dataDir,identity,origin:()=>publicURL?.origin||`http://127.0.0.1:${server.address()?.port}`,audit:writeAudit});
  const remoteMCP=createMCPHTTP({oauth,origin:()=>publicURL?.origin||`http://127.0.0.1:${server.address()?.port}`,readBody:body,audit:writeAudit,dispatch:async(connection,endpoint,options)=>{const internal=crypto.randomBytes(32).toString('base64url');mcpInternalTokens.set(internal,connection);try{return await fetch(`http://127.0.0.1:${server.address().port}`+endpoint,{...options,redirect:'error',headers:{...options.headers,Authorization:'Bearer '+internal}});}finally{mcpInternalTokens.delete(internal);}}});
  const administrativeHost=hostService||createHostService({root,dataDir,port:port||8787,publicURL});
  const interactiveTerminal=attachTerminal({server,identity,fileRoot,publicURL:()=>publicURL,audit:writeAudit});
  if(automaticVerification&&process.getuid?.()===0&&root.startsWith('/opt/server-panel/'))server.once('listening',()=>{void (async()=>{if(await fs.access(path.join(dataDir,'maintenance.json')).then(()=>true,()=>false))return;const options=await webEngine.readOptions();if(!options.autoInstall)return;const inventory=await websites.inventory(true);if(inventory.engine)return;jobs.start('Automatic web-engine installation',async log=>{const result=await webEngine.install(log);if(publicURL&&!(await webEngine.registeredRoutes()).some(r=>r.domain===publicURL.hostname))await webEngine.recover([{domain:publicURL.hostname,type:'proxy',upstream:`http://127.0.0.1:${server.address().port}`}],log);return result;});})().catch(()=>{});});
  if(automaticVerification)threat.watch?.();
  if(automaticVerification&&process.env.PANEL_ENABLE_SECURITY_CENTER==='1'&&process.getuid?.()===0&&root.startsWith('/opt/server-panel/'))server.once('listening',()=>securityCenter.start());
  server.on('close',()=>{firewall.close();verification.close();threat.close?.();});
  if(automaticVerification&&process.getuid?.()===0&&process.env.PANEL_REQUIRE_SETUP==='1'&&root.startsWith('/opt/server-panel/'))server.once('listening',()=>verification.start());
  server.on('clientError',(error,socket)=>{if(!socket.writable||socket.writableEnded)return;const overflow=error.code==='HPE_HEADER_OVERFLOW',status=overflow?431:400,message=overflow?'Browser cookies or request headers exceed the panel limit. Clear site data for this panel domain and sign in again.':'Malformed HTTP request';const bytes=Buffer.from(JSON.stringify({error:message}));socket.end('HTTP/1.1 '+status+' '+(overflow?'Request Header Fields Too Large':'Bad Request')+'\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: '+bytes.length+'\r\n\r\n'+bytes);});
  server.requestTimeout=120000;server.headersTimeout=10000;server.maxHeadersCount=100;
  server.on('close',()=>{jobs.close().catch(()=>{});});
  const closeServer=server.close.bind(server);server.close=callback=>closeServer(()=>{if(knowledgeSyncTimer)clearInterval(knowledgeSyncTimer);if(capacityTimer)clearInterval(capacityTimer);if(typeof capacityInitialTimer!=='undefined')clearTimeout(capacityInitialTimer);cronManager.stopScheduler();uptimeMonitor.stop();knowledge.close();aiChatStore.close();findingsStore.close();Promise.allSettled([jobs.close(),securityCenter.close(),auditStore.close()]).then(()=>callback?.());});
  return {server,initialCredentials:identity.initialCredentials,port,async shutdown(){interactiveTerminal.closeAll();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}
if(process.argv[1] && await fs.realpath(process.argv[1]).catch(()=>path.resolve(process.argv[1]))===await fs.realpath(fileURLToPath(import.meta.url)).catch(()=>fileURLToPath(import.meta.url))) {
 const panel=await createPanel({port:Number(process.env.PANEL_PORT || 8787)});
 let stopping=false;for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{if(stopping)return;stopping=true;const deadline=setTimeout(()=>process.exit(1),12000);deadline.unref();panel.shutdown().then(()=>{clearTimeout(deadline);process.exitCode=0;},()=>{clearTimeout(deadline);process.exitCode=1;});});
 panel.server.listen(panel.port,'127.0.0.1',async ()=>{
  console.log(`CP-Panel (by CyberPross): http://127.0.0.1:${panel.server.address().port}/`);
  if(panel.initialCredentials){
    const c=panel.initialCredentials;
    const targetDir=process.env.PANEL_DATA_DIR||'/var/lib/server-panel';
    const credFile=path.join(targetDir,'initial-credentials.txt');
    try{
      await fs.mkdir(targetDir,{recursive:true,mode:0o700});
      await fs.writeFile(credFile,`Administrator: ${c.username}\nTemporary password: ${c.password}\nRecovery code: ${c.recoveryCode}\n`,{mode:0o600,flag:'w'});
      console.log(`FIRST RUN — initial administrator "${c.username}" generated. Credentials saved securely to ${credFile}. Remove after first sign-in.`);
    }catch{
      console.log(`FIRST RUN — initial administrator "${c.username}" generated. Access the panel or run: npm run recover -- admin`);
    }
  }else console.log('Sign in with an existing account. For console recovery: npm run recover -- admin');
 });
}
