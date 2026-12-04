import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import {run,bad} from './management.mjs';
import {dockerStream} from './docker-maintenance.mjs';

export const pollModes={standard:2000,balanced:5000,'low-load':15000,offloaded:60000};
const reservedPorts=new Set([22,53,80,443,5000,5432,5678,8096,8787,19180]);

function securitySummaryMetrics(s={}){
 const counts=Array.isArray(s?.counts)?s.counts:[];
 const sumWhere=fn=>counts.filter(fn).reduce((n,r)=>n+Number(r.count||0),0);
 const modeStr=s?.engines?.protection?.mode||'off';
 return {
  cyberpross_security_protection_mode:modeStr==='block'?2:modeStr==='monitor'?1:0,
  cyberpross_security_events_24h:sumWhere(()=>true),
  cyberpross_security_waf_blocks_24h:sumWhere(r=>['coraza','bunkerweb'].includes(r.engine)&&r.verdict==='blocked'),
  cyberpross_security_waf_monitored_24h:sumWhere(r=>['coraza','bunkerweb'].includes(r.engine)&&r.verdict!=='blocked'),
  cyberpross_security_ids_alerts_24h:sumWhere(r=>r.engine==='suricata'&&r.kind==='alert'),
  cyberpross_security_ips_blocks_24h:sumWhere(r=>r.engine==='suricata'&&r.verdict==='blocked'),
  cyberpross_security_crowdsec_decisions:Array.isArray(s?.engines?.crowdsec?.decisions)?s.engines.crowdsec.decisions.length:0,
  cyberpross_security_db_megabytes:Number(((s?.databaseBytes||0)/1048576).toFixed(2))
 };
}

function promEscapeLabel(v){return String(v??'').replace(/\\/g,'\\\\').replace(/"/g,'\\"').replace(/\n/g,'\\n');}

export function formatPrometheusMetrics({metrics:m,docker:d,health:h,security:s}={}){
 const sec=securitySummaryMetrics(s);
 const gpuList=Array.isArray(m?.gpus?.gpus)?m.gpus.gpus:[];
 const lines=[
  '# HELP cyberpross_cpu_usage_percent Host CPU utilization percentage',
  '# TYPE cyberpross_cpu_usage_percent gauge',
  `cyberpross_cpu_usage_percent ${Number(m?.cpu||0).toFixed(2)}`,
  '# HELP cyberpross_cpu_cores Host logical CPU cores',
  '# TYPE cyberpross_cpu_cores gauge',
  `cyberpross_cpu_cores ${Number(m?.cores||1)}`,
  '# HELP cyberpross_memory_total_bytes Total physical memory in bytes',
  '# TYPE cyberpross_memory_total_bytes gauge',
  `cyberpross_memory_total_bytes ${Number(m?.memory?.total||0)}`,
  '# HELP cyberpross_memory_used_bytes Used physical memory in bytes',
  '# TYPE cyberpross_memory_used_bytes gauge',
  `cyberpross_memory_used_bytes ${Number(m?.memory?.used||0)}`,
  '# HELP cyberpross_memory_available_bytes Available physical memory in bytes',
  '# TYPE cyberpross_memory_available_bytes gauge',
  `cyberpross_memory_available_bytes ${Number(m?.memory?.available||0)}`,
  '# HELP cyberpross_disk_total_bytes Root filesystem total bytes',
  '# TYPE cyberpross_disk_total_bytes gauge',
  `cyberpross_disk_total_bytes ${Number(m?.disk?.total||0)}`,
  '# HELP cyberpross_disk_used_bytes Root filesystem used bytes',
  '# TYPE cyberpross_disk_used_bytes gauge',
  `cyberpross_disk_used_bytes ${Number(m?.disk?.used||0)}`,
  '# HELP cyberpross_disk_available_bytes Root filesystem available bytes',
  '# TYPE cyberpross_disk_available_bytes gauge',
  `cyberpross_disk_available_bytes ${Number(m?.disk?.available||0)}`,
  '# HELP cyberpross_network_receive_bytes_per_second Aggregate host network receive rate',
  '# TYPE cyberpross_network_receive_bytes_per_second gauge',
  `cyberpross_network_receive_bytes_per_second ${Number(m?.network?.receiveRate||0)}`,
  '# HELP cyberpross_network_send_bytes_per_second Aggregate host network send rate',
  '# TYPE cyberpross_network_send_bytes_per_second gauge',
  `cyberpross_network_send_bytes_per_second ${Number(m?.network?.sendRate||0)}`,
  '# HELP cyberpross_uptime_seconds Host uptime in seconds',
  '# TYPE cyberpross_uptime_seconds counter',
  `cyberpross_uptime_seconds ${Math.floor(Number(m?.uptime||0))}`,
  '# HELP cyberpross_gpu_count Number of detected host GPUs',
  '# TYPE cyberpross_gpu_count gauge',
  `cyberpross_gpu_count ${gpuList.length}`,
  '# HELP cyberpross_containers_total Total Docker containers',
  '# TYPE cyberpross_containers_total gauge',
  `cyberpross_containers_total ${Array.isArray(d?.containers)?d.containers.length:0}`,
  '# HELP cyberpross_containers_running Running Docker containers',
  '# TYPE cyberpross_containers_running gauge',
  `cyberpross_containers_running ${Array.isArray(d?.containers)?d.containers.filter(c=>c.State==='running').length:0}`,
  '# HELP cyberpross_health_ok Overall server health monitor status (1 = healthy, 0 = degraded)',
  '# TYPE cyberpross_health_ok gauge',
  `cyberpross_health_ok ${h?.ok===true?1:0}`,
  '# HELP cyberpross_security_protection_mode Active security protection mode (2=block, 1=monitor, 0=off)',
  '# TYPE cyberpross_security_protection_mode gauge',
  `cyberpross_security_protection_mode ${sec.cyberpross_security_protection_mode}`,
  '# HELP cyberpross_security_events_24h Retained security events in last 24h',
  '# TYPE cyberpross_security_events_24h gauge',
  `cyberpross_security_events_24h ${sec.cyberpross_security_events_24h}`,
  '# HELP cyberpross_security_waf_blocks_24h Coraza WAF blocked requests in last 24h',
  '# TYPE cyberpross_security_waf_blocks_24h gauge',
  `cyberpross_security_waf_blocks_24h ${sec.cyberpross_security_waf_blocks_24h}`,
  '# HELP cyberpross_security_waf_monitored_24h Coraza WAF monitored detections in last 24h',
  '# TYPE cyberpross_security_waf_monitored_24h gauge',
  `cyberpross_security_waf_monitored_24h ${sec.cyberpross_security_waf_monitored_24h}`,
  '# HELP cyberpross_security_ids_alerts_24h Suricata IDS alerts in last 24h',
  '# TYPE cyberpross_security_ids_alerts_24h gauge',
  `cyberpross_security_ids_alerts_24h ${sec.cyberpross_security_ids_alerts_24h}`,
  '# HELP cyberpross_security_ips_blocks_24h Suricata IPS blocks in last 24h',
  '# TYPE cyberpross_security_ips_blocks_24h gauge',
  `cyberpross_security_ips_blocks_24h ${sec.cyberpross_security_ips_blocks_24h}`,
  '# HELP cyberpross_security_crowdsec_decisions Active CrowdSec ban decisions',
  '# TYPE cyberpross_security_crowdsec_decisions gauge',
  `cyberpross_security_crowdsec_decisions ${sec.cyberpross_security_crowdsec_decisions}`,
  '# HELP cyberpross_security_db_megabytes Security event database size in MiB',
  '# TYPE cyberpross_security_db_megabytes gauge',
  `cyberpross_security_db_megabytes ${sec.cyberpross_security_db_megabytes}`
 ];
 if(gpuList.length){
  const gpuTemps=gpuList.filter(g=>g.temperatureC!==null&&g.temperatureC!==undefined);
  const gpuUtils=gpuList.filter(g=>g.utilizationPercent!==null&&g.utilizationPercent!==undefined);
  const gpuMemUsed=gpuList.filter(g=>g.memoryUsedMiB!==null&&g.memoryUsedMiB!==undefined);
  const gpuMemTotal=gpuList.filter(g=>g.memoryTotalMiB!==null&&g.memoryTotalMiB!==undefined);
  const gpuMemPct=gpuList.filter(g=>g.memoryPercent!==null&&g.memoryPercent!==undefined);
  const gpuFans=gpuList.filter(g=>g.fanSpeedPercent!==null&&g.fanSpeedPercent!==undefined);
  const gpuPower=gpuList.filter(g=>g.powerDrawW!==null&&g.powerDrawW!==undefined);
  const lbl=g=>`{gpu="${promEscapeLabel(g.index)}",name="${promEscapeLabel(g.name)}",vendor="${promEscapeLabel(g.vendor)}"}`;
  if(gpuTemps.length){
   lines.push('# HELP cyberpross_gpu_temperature_celsius GPU temperature in degrees Celsius','# TYPE cyberpross_gpu_temperature_celsius gauge');
   gpuTemps.forEach(g=>lines.push(`cyberpross_gpu_temperature_celsius${lbl(g)} ${Number(g.temperatureC).toFixed(1)}`));
  }
  if(gpuUtils.length){
   lines.push('# HELP cyberpross_gpu_utilization_percent GPU compute utilization percentage','# TYPE cyberpross_gpu_utilization_percent gauge');
   gpuUtils.forEach(g=>lines.push(`cyberpross_gpu_utilization_percent${lbl(g)} ${Number(g.utilizationPercent).toFixed(1)}`));
  }
  if(gpuMemUsed.length){
   lines.push('# HELP cyberpross_gpu_memory_used_bytes GPU VRAM used in bytes','# TYPE cyberpross_gpu_memory_used_bytes gauge');
   gpuMemUsed.forEach(g=>lines.push(`cyberpross_gpu_memory_used_bytes${lbl(g)} ${Math.round(Number(g.memoryUsedMiB)*1048576)}`));
  }
  if(gpuMemTotal.length){
   lines.push('# HELP cyberpross_gpu_memory_total_bytes GPU VRAM total in bytes','# TYPE cyberpross_gpu_memory_total_bytes gauge');
   gpuMemTotal.forEach(g=>lines.push(`cyberpross_gpu_memory_total_bytes${lbl(g)} ${Math.round(Number(g.memoryTotalMiB)*1048576)}`));
  }
  if(gpuMemPct.length){
   lines.push('# HELP cyberpross_gpu_memory_percent GPU VRAM utilization percentage','# TYPE cyberpross_gpu_memory_percent gauge');
   gpuMemPct.forEach(g=>lines.push(`cyberpross_gpu_memory_percent${lbl(g)} ${Number(g.memoryPercent).toFixed(1)}`));
  }
  if(gpuFans.length){
   lines.push('# HELP cyberpross_gpu_fan_speed_percent GPU fan speed percentage','# TYPE cyberpross_gpu_fan_speed_percent gauge');
   gpuFans.forEach(g=>lines.push(`cyberpross_gpu_fan_speed_percent${lbl(g)} ${Number(g.fanSpeedPercent).toFixed(1)}`));
  }
  if(gpuPower.length){
   lines.push('# HELP cyberpross_gpu_power_draw_watts GPU power draw in watts','# TYPE cyberpross_gpu_power_draw_watts gauge');
   gpuPower.forEach(g=>lines.push(`cyberpross_gpu_power_draw_watts${lbl(g)} ${Number(g.powerDrawW).toFixed(1)}`));
  }
 }
 return lines.join('\n')+'\n';
}

export function grafanaDashboard(){
 const ds={type:'prometheus',uid:'cyberpross-prometheus'};
 return {
  uid:'cyberpross-server-overview',
  title:'CyberPross Server Overview',
  tags:['cyberpross','ubuntu','server-panel'],
  timezone:'browser',
  schemaVersion:39,
  refresh:'15s',
  time:{from:'now-15m',to:'now'},
  panels:[
   {id:1,type:'stat',title:'CPU Usage (%)',datasource:ds,gridPos:{h:5,w:4,x:0,y:0},fieldConfig:{defaults:{unit:'percent',min:0,max:100}},targets:[{datasource:ds,expr:'cyberpross_cpu_usage_percent',refId:'A'}]},
   {id:2,type:'stat',title:'Memory Used',datasource:ds,gridPos:{h:5,w:4,x:4,y:0},fieldConfig:{defaults:{unit:'bytes'}},targets:[{datasource:ds,expr:'cyberpross_memory_used_bytes',refId:'A'}]},
   {id:3,type:'stat',title:'Running Containers',datasource:ds,gridPos:{h:5,w:4,x:8,y:0},targets:[{datasource:ds,expr:'cyberpross_containers_running',refId:'A'}]},
   {id:4,type:'stat',title:'Health Monitor (1=OK)',datasource:ds,gridPos:{h:5,w:4,x:12,y:0},targets:[{datasource:ds,expr:'cyberpross_health_ok',refId:'A'}]},
   {id:8,type:'stat',title:'WAF Blocks (24h)',datasource:ds,gridPos:{h:5,w:4,x:16,y:0},targets:[{datasource:ds,expr:'cyberpross_security_waf_blocks_24h',refId:'A'}]},
   {id:9,type:'stat',title:'CrowdSec Active Bans',datasource:ds,gridPos:{h:5,w:4,x:20,y:0},targets:[{datasource:ds,expr:'cyberpross_security_crowdsec_decisions',refId:'A'}]},
   {id:5,type:'timeseries',title:'CPU & Memory Activity',datasource:ds,gridPos:{h:8,w:12,x:0,y:5},targets:[{datasource:ds,expr:'cyberpross_cpu_usage_percent',legendFormat:'CPU %',refId:'A'}]},
   {id:6,type:'timeseries',title:'Network Traffic (Bytes/sec)',datasource:ds,gridPos:{h:8,w:12,x:12,y:5},fieldConfig:{defaults:{unit:'Bps'}},targets:[{datasource:ds,expr:'cyberpross_network_receive_bytes_per_second',legendFormat:'Receive',refId:'A'},{datasource:ds,expr:'cyberpross_network_send_bytes_per_second',legendFormat:'Send',refId:'B'}]},
   {id:7,type:'timeseries',title:'Root Disk Available',datasource:ds,gridPos:{h:7,w:12,x:0,y:13},fieldConfig:{defaults:{unit:'bytes'}},targets:[{datasource:ds,expr:'cyberpross_disk_available_bytes',legendFormat:'Free Disk Space',refId:'A'}]},
   {id:10,type:'timeseries',title:'Security Detections & WAF Blocks (24h)',datasource:ds,gridPos:{h:7,w:12,x:12,y:13},targets:[{datasource:ds,expr:'cyberpross_security_events_24h',legendFormat:'Events (24h)',refId:'A'},{datasource:ds,expr:'cyberpross_security_waf_blocks_24h',legendFormat:'WAF Blocks (24h)',refId:'B'},{datasource:ds,expr:'cyberpross_security_ids_alerts_24h',legendFormat:'IDS Alerts (24h)',refId:'C'}]},
   {id:11,type:'timeseries',title:'GPU Temperature (°C)',datasource:ds,gridPos:{h:7,w:12,x:0,y:20},fieldConfig:{defaults:{unit:'celsius'}},targets:[{datasource:ds,expr:'cyberpross_gpu_max_temperature_celsius',legendFormat:'Max GPU Temp (°C)',refId:'A'}]},
   {id:12,type:'timeseries',title:'GPU VRAM & Compute Utilization (%)',datasource:ds,gridPos:{h:7,w:12,x:12,y:20},fieldConfig:{defaults:{unit:'percent',min:0,max:100}},targets:[{datasource:ds,expr:'cyberpross_gpu_memory_percent',legendFormat:'VRAM %',refId:'A'},{datasource:ds,expr:'cyberpross_gpu_utilization_percent',legendFormat:'GPU Compute %',refId:'B'}]}
  ]
 };
}

export function grafanaSecurityDashboard(){
 const ds={type:'prometheus',uid:'cyberpross-prometheus'};
 return {
  uid:'cyberpross-security-center',
  title:'CyberPross Security Center & WAF/IDS',
  tags:['cyberpross','security','waf','coraza','suricata','crowdsec'],
  timezone:'browser',
  schemaVersion:39,
  refresh:'15s',
  time:{from:'now-6h',to:'now'},
  panels:[
   {id:1,type:'stat',title:'Protection Mode (2=Block, 1=Monitor, 0=Off)',datasource:ds,gridPos:{h:5,w:4,x:0,y:0},targets:[{datasource:ds,expr:'cyberpross_security_protection_mode',refId:'A'}]},
   {id:2,type:'stat',title:'Total Events (24h)',datasource:ds,gridPos:{h:5,w:4,x:4,y:0},targets:[{datasource:ds,expr:'cyberpross_security_events_24h',refId:'A'}]},
   {id:3,type:'stat',title:'Coraza WAF Blocks (24h)',datasource:ds,gridPos:{h:5,w:4,x:8,y:0},targets:[{datasource:ds,expr:'cyberpross_security_waf_blocks_24h',refId:'A'}]},
   {id:4,type:'stat',title:'Suricata IDS Alerts (24h)',datasource:ds,gridPos:{h:5,w:4,x:12,y:0},targets:[{datasource:ds,expr:'cyberpross_security_ids_alerts_24h',refId:'A'}]},
   {id:5,type:'stat',title:'CrowdSec Active Bans',datasource:ds,gridPos:{h:5,w:4,x:16,y:0},targets:[{datasource:ds,expr:'cyberpross_security_crowdsec_decisions',refId:'A'}]},
   {id:6,type:'stat',title:'Security DB Size (MiB)',datasource:ds,gridPos:{h:5,w:4,x:20,y:0},targets:[{datasource:ds,expr:'cyberpross_security_db_megabytes',refId:'A'}]},
   {id:7,type:'timeseries',title:'Hourly Security Events & Confirmed WAF Blocks (24h)',datasource:ds,gridPos:{h:9,w:12,x:0,y:5},targets:[{datasource:ds,expr:'cyberpross_security_events_hourly',legendFormat:'Hourly Events',refId:'A'},{datasource:ds,expr:'cyberpross_security_blocked_hourly',legendFormat:'Hourly Blocked',refId:'B'}]},
   {id:8,type:'timeseries',title:'Live Engine Activity (Coraza WAF vs Suricata IDS vs CrowdSec)',datasource:ds,gridPos:{h:9,w:12,x:12,y:5},targets:[{datasource:ds,expr:'cyberpross_security_waf_blocks_24h',legendFormat:'Coraza WAF Blocked',refId:'A'},{datasource:ds,expr:'cyberpross_security_waf_monitored_24h',legendFormat:'Coraza WAF Monitored',refId:'B'},{datasource:ds,expr:'cyberpross_security_ids_alerts_24h',legendFormat:'Suricata IDS Alerts',refId:'C'},{datasource:ds,expr:'cyberpross_security_crowdsec_decisions',legendFormat:'CrowdSec Active Bans',refId:'D'}]}
  ]
 };
}

export function createGrafana({dataDir,panelPort=8787,execute=run,stream=dockerStream,request=fetch,isAdministrator=()=>process.getuid?.()===0,healthRetries=25,healthRetryDelayMs=800,localAi=null,localAiStream=null,diagTools=null,knowledgeSearch=null}={}){
 const dir=path.join(dataDir,'grafana'),settingsFile=path.join(dir,'settings.json'),envFile=path.join(dir,'grafana.env'),promTokenFile=path.join(dir,'prom.token'),aiFile=path.join(dir,'ai.json');
 const dashboardFile=path.join(dir,'dashboards','cyberpross-overview.json');
 const securityDashboardFile=path.join(dir,'dashboards','cyberpross-security.json');
 let cache=null,stamp=0,promTokenCache=null;
 const seriesHistory=[];

 async function readAiConfig(){
  try{
   const raw=JSON.parse(await fs.readFile(aiFile,'utf8'));
   return {
    provider:['auto','cp-lgb','openrouter','openai','gemini','anthropic','local'].includes(raw.provider)?raw.provider:'auto',
    model:typeof raw.model==='string'&&raw.model.trim()?raw.model.trim().slice(0,80):'anthropic/claude-3.5-sonnet',
    apiKey:typeof raw.apiKey==='string'?raw.apiKey.trim():'',
    baseUrl:typeof raw.baseUrl==='string'&&raw.baseUrl.startsWith('https://')?raw.baseUrl.trim():''
   };
  }catch{
   return {provider:'auto',model:'anthropic/claude-3.5-sonnet',apiKey:'',baseUrl:''};
  }
 }

 async function saveAiSettings(b={}){
  const current=await readAiConfig();
  const provider=b.provider&&['auto','cp-lgb','local','openrouter','openai','gemini','anthropic'].includes(b.provider)?b.provider:current.provider;
  const model=typeof b.model==='string'&&b.model.trim()?b.model.trim().slice(0,80):current.model;
  const apiKey=b.clearKey===true?'':(typeof b.apiKey==='string'&&b.apiKey.trim()?b.apiKey.trim():current.apiKey);
  if(apiKey&&(apiKey.length<10||apiKey.length>300||/[\r\n\0]/.test(apiKey)))throw bad('Provide a valid AI API key');
  const baseUrl=typeof b.baseUrl==='string'&&b.baseUrl.trim()?b.baseUrl.trim():current.baseUrl;
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  const next={provider,model,apiKey,baseUrl,updatedAt:new Date().toISOString()};
  await fs.writeFile(aiFile,JSON.stringify(next,null,2),{mode:0o600});
  await fs.chmod(aiFile,0o600);
  await provision().catch(()=>{});
  stamp=0;
  return status(true);
 }

 function recordSnapshot({metrics:m,docker:d,health:h,security:s}={}){
  const t=Math.floor(Date.now()/1000);
  const sec=securitySummaryMetrics(s);
  const values={
   cyberpross_cpu_usage_percent:Number(m?.cpu||0),
   cyberpross_cpu_cores:Number(m?.cores||1),
   cyberpross_memory_total_bytes:Number(m?.memory?.total||0),
   cyberpross_memory_used_bytes:Number(m?.memory?.used||0),
   cyberpross_memory_available_bytes:Number(m?.memory?.available||0),
   cyberpross_disk_total_bytes:Number(m?.disk?.total||0),
   cyberpross_disk_used_bytes:Number(m?.disk?.used||0),
   cyberpross_disk_available_bytes:Number(m?.disk?.available||0),
   cyberpross_network_receive_bytes_per_second:Number(m?.network?.receiveRate||0),
   cyberpross_network_send_bytes_per_second:Number(m?.network?.sendRate||0),
   cyberpross_uptime_seconds:Math.floor(Number(m?.uptime||0)),
   cyberpross_gpu_count:Number(m?.gpus?.count||0),
   cyberpross_gpu_max_temperature_celsius:Number(m?.gpus?.summary?.maxTemperatureC||0),
   cyberpross_gpu_memory_percent:Number(m?.gpus?.summary?.memoryPercent||0),
   cyberpross_gpu_utilization_percent:Number(m?.gpus?.summary?.avgUtilizationPercent||0),
   cyberpross_containers_total:Array.isArray(d?.containers)?d.containers.length:0,
   cyberpross_containers_running:Array.isArray(d?.containers)?d.containers.filter(c=>c.State==='running').length:0,
   cyberpross_health_ok:h?.ok===false?0:1,
   ...sec,
   cyberpross_security_events_hourly:sec.cyberpross_security_events_24h,
   cyberpross_security_blocked_hourly:sec.cyberpross_security_waf_blocks_24h
  };
  if(!seriesHistory.length||t-seriesHistory.at(-1).t>=2){
   seriesHistory.push({t,values});
   if(seriesHistory.length>360)seriesHistory.shift();
  }else{
   seriesHistory[seriesHistory.length-1]={t,values};
  }
  return values;
 }

 async function getPromToken(){
  if(promTokenCache)return promTokenCache;
  try{
   promTokenCache=(await fs.readFile(promTokenFile,'utf8')).trim();
   if(promTokenCache.length>=32)return promTokenCache;
  }catch{}
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  promTokenCache=crypto.randomBytes(24).toString('base64url');
  await fs.writeFile(promTokenFile,promTokenCache,{mode:0o600});
  return promTokenCache;
 }

 async function readSettings(){
  try{
   const raw=JSON.parse(await fs.readFile(settingsFile,'utf8'));
   return {
    pollMode:Object.hasOwn(pollModes,raw.pollMode)?raw.pollMode:'standard',
    grafanaPort:Number.isInteger(raw.grafanaPort)&&raw.grafanaPort>=1024&&raw.grafanaPort<=65535&&!reservedPorts.has(raw.grafanaPort)?raw.grafanaPort:3030,
    scrapeEnabled:raw.scrapeEnabled!==false,
    adminUser:typeof raw.adminUser==='string'&&/^[a-zA-Z0-9._-]{3,64}$/.test(raw.adminUser)?raw.adminUser:'admin',
    authProxyEnabled:raw.authProxyEnabled!==false,
    passwordConfigured:Boolean(raw.passwordConfigured)
   };
  }catch{
   return {pollMode:'standard',grafanaPort:3030,scrapeEnabled:true,adminUser:'admin',authProxyEnabled:true,passwordConfigured:false};
  }
 }

 async function writeSettings(next){
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  const tmp=settingsFile+'.'+crypto.randomUUID();
  await fs.writeFile(tmp,JSON.stringify(next,null,2),{mode:0o600,flag:'wx'});
  await fs.rename(tmp,settingsFile);
  stamp=0;
  return next;
 }

 async function writeContainerEnv({port,adminUser,adminPassword,authProxyEnabled}){
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  let existingPassword=crypto.randomBytes(16).toString('hex');
  try{
   const oldEnv=await fs.readFile(envFile,'utf8');
   const m=/^GF_SECURITY_ADMIN_PASSWORD=(.+)$/m.exec(oldEnv);
   if(m)existingPassword=m[1];
  }catch{}
  const pass=adminPassword||existingPassword;
  const lines=[
   'GF_SERVER_HTTP_ADDR=127.0.0.1',
   `GF_SERVER_HTTP_PORT=${port}`,
   'GF_SERVER_ROOT_URL=%(protocol)s://%(domain)s:%(http_port)s/api/grafana/proxy/',
   'GF_SERVER_SERVE_FROM_SUB_PATH=true',
   'GF_SECURITY_ALLOW_EMBEDDING=true',
   'GF_SECURITY_COOKIE_SAMESITE=lax',
   `GF_SECURITY_ADMIN_USER=${adminUser}`,
   `GF_SECURITY_ADMIN_PASSWORD=${pass}`,
   `GF_AUTH_PROXY_ENABLED=${authProxyEnabled?'true':'false'}`,
   'GF_AUTH_PROXY_HEADER_NAME=X-WEBAUTH-USER',
   'GF_AUTH_PROXY_HEADER_PROPERTY=username',
   'GF_AUTH_PROXY_AUTO_SIGN_UP=true',
   'GF_USERS_AUTO_ASSIGN_ORG_ROLE=Admin',
   'GF_USERS_ALLOW_SIGN_UP=false',
   'GF_ANALYTICS_REPORTING_ENABLED=false',
   'GF_ANALYTICS_CHECK_FOR_UPDATES=false',
   'GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH=/var/lib/grafana/cyberpross-dashboards/cyberpross-overview.json'
  ];
  await fs.writeFile(envFile,lines.join('\n')+'\n',{mode:0o600});
  await fs.chmod(envFile,0o600);
 }

 async function saveSettings(b={}){
  const current=await readSettings();
  const pollMode=b.pollMode??current.pollMode;
  if(!Object.hasOwn(pollModes,pollMode))throw bad('Choose standard (2s), balanced (5s), low-load (15s) or offloaded (60s)');
  const grafanaPort=b.grafanaPort===undefined?current.grafanaPort:Number(b.grafanaPort);
  if(!Number.isInteger(grafanaPort)||grafanaPort<1024||grafanaPort>65535||reservedPorts.has(grafanaPort))throw bad('Choose an unreserved local Grafana port between 1024 and 65535');
  const scrapeEnabled=b.scrapeEnabled===undefined?current.scrapeEnabled:Boolean(b.scrapeEnabled);
  const adminUser=b.adminUser===undefined?current.adminUser:String(b.adminUser).trim();
  if(!/^[a-zA-Z0-9._-]{3,64}$/.test(adminUser))throw bad('Grafana admin username must be 3–64 letters, numbers, dots, underscores or hyphens');
  const authProxyEnabled=b.authProxyEnabled===undefined?current.authProxyEnabled:Boolean(b.authProxyEnabled);
  let passwordConfigured=current.passwordConfigured;
  if(b.adminPassword!==undefined&&b.adminPassword!==''){
   const pw=String(b.adminPassword);
   if(pw.length<8||pw.length>128||/[\r\n\0]/.test(pw))throw bad('Grafana admin password must be 8–128 characters');
   passwordConfigured=true;
   await writeContainerEnv({port:grafanaPort,adminUser,adminPassword:pw,authProxyEnabled});
   const st=await status(true);
   if(st.installed&&st.active&&st.mode==='docker'){
    await execute('docker',['exec',st.target||'cyberpross-grafana','grafana','cli','admin','reset-admin-password',pw]).catch(()=>{});
   }
  }else{
   await writeContainerEnv({port:grafanaPort,adminUser,authProxyEnabled});
  }
  const stAfter=await status(true);
  if(stAfter.installed&&stAfter.active&&stAfter.mode==='docker'){
   if(adminUser!==current.adminUser){
    await request(`http://127.0.0.1:${grafanaPort}/api/grafana/proxy/api/users/1`,{
     method:'PUT',
     headers:{'Content-Type':'application/json','X-WEBAUTH-USER':current.adminUser||'admin'},
     body:JSON.stringify({login:adminUser,name:adminUser,email:`${adminUser}@localhost`}),
     signal:AbortSignal.timeout(3000)
    }).catch(()=>{});
   }
   if(authProxyEnabled!==current.authProxyEnabled||grafanaPort!==current.grafanaPort){
    await recreateContainer({port:grafanaPort,adminUser,authProxyEnabled}).catch(()=>{});
   }
  }
  await writeSettings({pollMode,grafanaPort,scrapeEnabled,adminUser,authProxyEnabled,passwordConfigured,updatedAt:new Date().toISOString()});
  return status(true);
 }

 async function provision(){
  const provRoot=path.join(dir,'provisioning');
  const provDatasources=path.join(provRoot,'datasources');
  const provDashboards=path.join(provRoot,'dashboards');
  const provPlugins=path.join(provRoot,'plugins');
  const dashboardsDir=path.join(dir,'dashboards');
  const dataStorage=path.join(dir,'data');
  for(const d of [dir,provRoot,provDatasources,provDashboards,provPlugins,dashboardsDir,dataStorage]){
   await fs.mkdir(d,{recursive:true,mode:0o755});
   await fs.chmod(d,d===dir?0o700:0o755);
  }
  const token=await getPromToken();
  const aiCfg=await readAiConfig();
  const portNum=(typeof panelPort==='function'?panelPort():panelPort)||8787;
  const datasourceFile=path.join(provDatasources,'cyberpross.yaml');
  const providerFile=path.join(provDashboards,'provider.yaml');
  const llmPluginFile=path.join(provPlugins,'llm.yaml');
  const datasourceYaml=`apiVersion: 1\ndeleteDatasources:\n  - name: Prometheus\n    orgId: 1\ndatasources:\n  - name: CyberPross Prometheus\n    uid: cyberpross-prometheus\n    orgId: 1\n    type: prometheus\n    access: proxy\n    url: http://127.0.0.1:${portNum}/api/grafana/prom\n    isDefault: true\n    editable: true\n    jsonData:\n      httpMethod: GET\n      httpHeaderName1: Authorization\n    secureJsonData:\n      httpHeaderValue1: Bearer ${token}\n`;
  const providerYaml=`apiVersion: 1\nproviders:\n  - name: CyberPross\n    orgId: 1\n    folder: CyberPross\n    type: file\n    disableDeletion: false\n    editable: true\n    options:\n      path: /var/lib/grafana/cyberpross-dashboards\n`;
  await fs.writeFile(datasourceFile,datasourceYaml,{mode:0o644});
  await fs.writeFile(providerFile,providerYaml,{mode:0o644});
  await fs.writeFile(dashboardFile,JSON.stringify(grafanaDashboard(),null,2),{mode:0o644});
  await fs.rm(securityDashboardFile,{force:true}).catch(()=>{});
  if(aiCfg.apiKey){
   const isOR=aiCfg.provider==='openrouter'||aiCfg.apiKey.startsWith('sk-or-v1-')||aiCfg.apiKey.startsWith('sk-or-');
   const llmUrl=isOR?'https://openrouter.ai/api/v1':(aiCfg.baseUrl||'https://api.openai.com');
   const llmYaml=`apiVersion: 1\napps:\n  - type: grafana-llm-app\n    org_id: 1\n    disabled: false\n    jsonData:\n      openAI:\n        provider: openai\n        url: ${llmUrl}\n    secureJsonData:\n      openAIKey: ${aiCfg.apiKey}\n`;
   await fs.writeFile(llmPluginFile,llmYaml,{mode:0o640});
  }
  for(const f of [datasourceFile,providerFile,dashboardFile])await fs.chmod(f,0o644);
  if(process.getuid?.()===0){
   for(const p of [provRoot,provDatasources,provDashboards,provPlugins,dashboardsDir,dataStorage,datasourceFile,providerFile,dashboardFile]){
    await fs.chown(p,472,472).catch(()=>{});
   }
  }
  stamp=0;
  return {provisioned:true,dashboardFile};
 }

 // Recreate the container so env-file changes (auth proxy, port) take effect.
 // Mirrors the control('reconfigure') sequence: force-remove, start, health-wait.
 async function recreateContainer({port,adminUser,authProxyEnabled},log=()=>{}){
  await execute('docker',['rm','--force','cyberpross-grafana']).catch(()=>{});
  await startContainer(port,{adminUser,authProxyEnabled},log);
  for(let i=0;i<healthRetries;i++){
   if((await probeHealth(port)).ok)return {ok:true};
   await new Promise(r=>setTimeout(r,healthRetryDelayMs));
  }
  return {ok:false};
 }
 async function probeHealth(port){
  for(const p of [`/api/grafana/proxy/api/health`,`/api/health`]){
   try{
    const r=await request(`http://127.0.0.1:${port}${p}`,{signal:AbortSignal.timeout(2000),redirect:'error'});
    if(!r.ok)continue;
    const data=await r.json().catch(()=>({}));
    return {ok:true,version:data.version||null,database:data.database||'ok'};
   }catch{}
  }
  return {ok:false};
 }

 async function status(fresh=false){
  if(!fresh&&cache&&Date.now()-stamp<8000)return cache;
  const [settings,aiCfg]=await Promise.all([readSettings(),readAiConfig()]);
  let mode=null,state='not_installed',containerId=null,unit=null,version=null;
  const unitOut=await execute('systemctl',['show','grafana-server.service','--no-pager','-p','LoadState','-p','ActiveState','-p','SubState']).catch(()=>'');
  const unitProps=Object.fromEntries(unitOut.split('\n').filter(l=>l.includes('=')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1)];}));
  if(unitProps.LoadState==='loaded'){
   mode='native';
   unit='grafana-server.service';
   state=unitProps.ActiveState==='active'?'running':unitProps.ActiveState||'stopped';
  }
  const dockerOut=await execute('docker',['ps','-a','--format','{{json .}}']).catch(()=>'');
  for(const line of dockerOut.split('\n').filter(Boolean)){
   try{
    const c=JSON.parse(line);
    if(c.Names==='cyberpross-grafana'||/(?:^|\/)grafana(?:-oss|-enterprise)?(?::|@|$)/i.test(c.Image)){
     mode='docker';
     containerId=c.Names||c.ID;
     state=c.State==='running'?'running':c.State||'stopped';
     break;
    }
   }catch{}
  }
  const health=state==='running'?await probeHealth(settings.grafanaPort):{ok:false};
  if(health.version)version=health.version;
  const dashboardProvisioned=await fs.access(dashboardFile).then(()=>true,()=>false);
  cache={
   installed:Boolean(mode),
   active:state==='running',
   healthy:health.ok,
   mode,
   state,
   target:containerId||unit||null,
   version,
   port:settings.grafanaPort,
   localURL:`http://127.0.0.1:${settings.grafanaPort}`,
   embedURL:'/api/grafana/proxy/d/cyberpross-server-overview/cyberpross-server-overview?orgId=1&kiosk=tv',
   dashboardURL:'/api/grafana/proxy/d/cyberpross-server-overview/cyberpross-server-overview?orgId=1',
   securityDashboardURL:'/api/grafana/proxy/d/cyberpross-security-center/cyberpross-security-center?orgId=1',
   consoleURL:'/api/grafana/proxy/?orgId=1',
   embeddedURL:'/api/grafana/proxy/?orgId=1',
   adminUser:settings.adminUser,
   authProxyEnabled:settings.authProxyEnabled,
   passwordConfigured:settings.passwordConfigured,
   pollMode:settings.pollMode,
   effectiveIntervalMs:pollModes[settings.pollMode]||2000,
   scrapeEnabled:settings.scrapeEnabled,
   prometheusEndpoint:'/api/grafana/prometheus',
   dashboardProvisioned,
   ai:{
    configured:Boolean(aiCfg.apiKey),
    provider:aiCfg.provider,
    model:aiCfg.model,
    keyHint:aiCfg.apiKey?'••••'+aiCfg.apiKey.slice(-4):null,
    baseUrl:aiCfg.baseUrl||''
   },
   canManage:isAdministrator()
  };
  stamp=Date.now();
  return cache;
 }

 async function startContainer(port,settings,log){
  const args=[
   'run','--detach','--name','cyberpross-grafana',
   '--restart','unless-stopped',
   '--network','host',
   '--user','472:472',
   '--cap-drop','ALL',
   '--security-opt','no-new-privileges:true',
   '--memory','512m','--cpus','1',
   '--env-file',envFile,
   '--mount',`type=bind,src=${path.join(dir,'data')},dst=/var/lib/grafana`,
   '--mount',`type=bind,src=${path.join(dir,'provisioning')},dst=/etc/grafana/provisioning,readonly`,
   '--mount',`type=bind,src=${path.join(dir,'dashboards')},dst=/var/lib/grafana/cyberpross-dashboards,readonly`,
   'grafana/grafana-oss:latest'
  ];
  log(`Starting isolated Grafana instance on 127.0.0.1:${port} with embedded panel proxy…`);
  await stream(args,log);
 }

 async function install(b={},log=()=>{}){
  if(!isAdministrator())throw bad('Administrator service is required to install Grafana',403);
  const settings=await readSettings();
  const port=b.grafanaPort?Number(b.grafanaPort):settings.grafanaPort;
  if(!Number.isInteger(port)||port<1024||port>65535||reservedPorts.has(port))throw bad('Choose a valid unreserved local port for Grafana');
  const adminUser=b.adminUser?String(b.adminUser).trim():settings.adminUser;
  if(!/^[a-zA-Z0-9._-]{3,64}$/.test(adminUser))throw bad('Invalid Grafana admin username');
  const authProxyEnabled=b.authProxyEnabled===undefined?settings.authProxyEnabled:Boolean(b.authProxyEnabled);
  let passwordConfigured=settings.passwordConfigured;
  if(b.adminPassword){
   const pw=String(b.adminPassword);
   if(pw.length<8||pw.length>128||/[\r\n\0]/.test(pw))throw bad('Grafana admin password must be 8–128 characters');
   passwordConfigured=true;
  }
  log('Provisioning CyberPross Grafana dashboards, Prometheus data bridge, and embedded configuration…');
  await provision();
  await writeContainerEnv({port,adminUser,adminPassword:b.adminPassword,authProxyEnabled});
  await execute('docker',['rm','--force','cyberpross-grafana']).catch(()=>{});
  log('Pulling official grafana/grafana-oss image…');
  await stream(['pull','grafana/grafana-oss:latest'],log);
  await startContainer(port,{adminUser,authProxyEnabled},log);
  let ready=false;
  for(let i=0;i<healthRetries;i++){
   const h=await probeHealth(port);
   if(h.ok){ready=true;break;}
   await new Promise(r=>setTimeout(r,healthRetryDelayMs));
  }
  if(!ready){
   await execute('docker',['rm','--force','cyberpross-grafana']).catch(()=>{});
   throw bad('Grafana did not pass local HTTP health verification; container was rolled back.');
  }
  if(b.adminPassword){
   await execute('docker',['exec','cyberpross-grafana','grafana','cli','admin','reset-admin-password',String(b.adminPassword)]).catch(()=>{});
  }
  await writeSettings({pollMode:b.pollMode&&Object.hasOwn(pollModes,b.pollMode)?b.pollMode:'low-load',grafanaPort:port,scrapeEnabled:true,adminUser,authProxyEnabled,passwordConfigured,updatedAt:new Date().toISOString()});
  log('Grafana is active, embedded inside the Monitoring view, and panel polling is in low-load mode (15s).');
  return status(true);
 }

 async function control(b={},log=()=>{}){
  if(!isAdministrator())throw bad('Administrator permission required',403);
  const {action}=b;
  if(action==='provision'||action==='reconfigure'){
   const settings=await saveSettings(b);
   await provision();
   const current=await status(true);
   if(current.mode==='docker'){
    await execute('docker',['rm','--force','cyberpross-grafana']).catch(()=>{});
    await startContainer(settings.port,settings,log);
    for(let i=0;i<healthRetries;i++){
     if((await probeHealth(settings.port)).ok)break;
     await new Promise(r=>setTimeout(r,healthRetryDelayMs));
    }
    if(b.adminPassword){
     await execute('docker',['exec','cyberpross-grafana','grafana','cli','admin','reset-admin-password',String(b.adminPassword)]).catch(()=>{});
    }
   }
   stamp=0;
   log('Provisioned CyberPross Server Overview dashboard and applied Grafana credentials/proxy settings.');
   return status(true);
  }
  if(!['start','stop','restart'].includes(action))throw bad('Choose start, stop, restart, provision or reconfigure');
  const current=await status(true);
  if(!current.installed)throw bad('Grafana is not installed yet');
  if(current.mode==='native'){
   await execute('systemctl',[action,'grafana-server.service'],{timeout:60000});
  }else{
   await stream([action,current.target||'cyberpross-grafana'],log);
  }
  stamp=0;
  const after=await status(true);
  log(`Grafana ${action} completed (${after.state}).`);
  return after;
 }

 async function logs(){
  const current=await status(true);
  if(!current.installed)return {output:'Grafana is not installed.'};
  const out=current.mode==='native'
   ?await execute('journalctl',['-u','grafana-server.service','-n','150','--no-pager','-o','short-iso']).catch(e=>e.message)
   :await execute('docker',['logs','--tail','150',current.target||'cyberpross-grafana']).catch(e=>e.message);
  return {output:String(out).replace(/(password|secret|token)\s*[:=]\s*\S+/gi,'$1=[redacted]').slice(-64000)};
 }

 async function handlePromApi(url,collectNow){
  const latest=await collectNow();
  const values=recordSnapshot(latest);
  const trends=Array.isArray(latest?.security?.trends)?latest.security.trends:[];
  const nowSec=Math.floor(Date.now()/1000);
  const sub=url.pathname.slice('/api/grafana/prom'.length);
  const metricNames=Object.keys(values);
  if(sub==='/api/v1/labels')return {status:'success',data:['__name__','instance','job']};
  if(sub.startsWith('/api/v1/label/')&&sub.endsWith('/values')){
   const label=sub.slice('/api/v1/label/'.length,-'/values'.length);
   return {status:'success',data:label==='__name__'?metricNames:label==='job'?['cyberpross']:['localhost']};
  }
  if(sub==='/api/v1/metadata')return {status:'success',data:Object.fromEntries(metricNames.map(k=>[k,[{type:'gauge',help:k,unit:''}]]))};
  if(sub==='/api/v1/series')return {status:'success',data:metricNames.map(k=>({__name__:k,job:'cyberpross',instance:'localhost'}))};
  const expr=String(url.searchParams.get('query')||'').trim();
  const matched=metricNames.filter(k=>expr.includes(k));
  const targets=matched.length?matched:(metricNames.includes(expr)?[expr]:[]);
  if(sub==='/api/v1/query'){
   const t=Number(url.searchParams.get('time'))||nowSec;
   return {
    status:'success',
    data:{
     resultType:'vector',
     result:targets.map(name=>({
      metric:{__name__:name,job:'cyberpross',instance:'localhost'},
      value:[t,String(values[name]??0)]
     }))
    }
   };
  }
  if(sub==='/api/v1/query_range'){
   const start=Number(url.searchParams.get('start'))||(nowSec-900);
   const end=Number(url.searchParams.get('end'))||nowSec;
   const points=seriesHistory.filter(p=>p.t>=start&&p.t<=end);
   return {
    status:'success',
    data:{
     resultType:'matrix',
     result:targets.map(name=>{
      if((name==='cyberpross_security_events_hourly'||name==='cyberpross_security_blocked_hourly')&&trends.length){
       const trendVals=trends.map(row=>[Math.floor(Date.parse(row.hour)/1000),String(name==='cyberpross_security_blocked_hourly'?Number(row.blocked||0):Number(row.count||0))]).filter(([ts])=>Number.isFinite(ts));
       if(trendVals.length)return {metric:{__name__:name,job:'cyberpross',instance:'localhost'},values:trendVals};
      }
      const vals=points.length>=2?points.map(p=>[p.t,String(p.values[name]??0)]):[[start,String(values[name]??0)],[Math.floor((start+end)/2),String(values[name]??0)],[end,String(values[name]??0)]];
      return {metric:{__name__:name,job:'cyberpross',instance:'localhost'},values:vals};
     })
    }
   };
  }
  return {status:'success',data:{resultType:'vector',result:[]}};
 }

 async function askAi(b={},collectContext=async()=>({})){
  const prompt=String(b.prompt||'').trim();
  if(!prompt||prompt.length>2000)throw bad('Enter an AI question or control instruction (up to 2,000 characters)');
  const [ctx,aiCfg,st]=await Promise.all([collectContext(),readAiConfig(),status()]);
  const sec=securitySummaryMetrics(ctx.security);
  const actions=[];
  const q=prompt.toLowerCase();
  if(/block\s+attack|turn\s+on\s+security|enable\s+(?:waf|security|protection)|mode\s+block/i.test(q)){
   actions.push({id:'protection-block',label:'Turn On Security (Block Attacks)',kind:'protection',mode:'block'});
  }else if(/monitor\s+mode|monitor\s+only/i.test(q)){
   actions.push({id:'protection-monitor',label:'Set Security to Monitor Mode',kind:'protection',mode:'monitor'});
  }else if(/turn\s+off\s+security|disable\s+(?:waf|security|protection)|mode\s+off/i.test(q)){
   actions.push({id:'protection-off',label:'Turn Off Security Protection',kind:'protection',mode:'off'});
  }
  if(/low[-\s]?load|offload|reduce\s+load|polling/i.test(q)){
   actions.push({id:'poll-low-load',label:'Switch Panel to Low-Load (15s)',kind:'poll',pollMode:'low-load'});
   actions.push({id:'poll-offloaded',label:'Switch Panel to Offloaded (60s)',kind:'poll',pollMode:'offloaded'});
  }
  if(/health|scan|doctor|check\s+server/i.test(q)){
   actions.push({id:'health-scan',label:'Run Deep Server Health Scan',kind:'health'});
  }
  if(/provision|refresh\s+dashboard|rebuild\s+dashboard/i.test(q)&&st.active){
   actions.push({id:'grafana-provision',label:'Re-provision Grafana Dashboards',kind:'provision'});
  }
  if(/overview|dashboard|telemetry|metrics|monitor(?:ing)?/i.test(q)){
   actions.push(st.active
    ?{id:'open-overview-dash',label:'View Server Overview in Grafana',kind:'dashboard',target:st.dashboardURL}
    :{id:'open-monitoring-console',label:'Open Monitoring Console',kind:'dashboard',target:'#/monitoring/console'});
  }
  const compactContext={
   host:ctx.metrics?{hostname:ctx.metrics.hostname,cpuPercent:Number((ctx.metrics.cpu||0).toFixed(1)),ramUsedGiB:Number(((ctx.metrics.memory?.used||0)/1024**3).toFixed(2)),ramTotalGiB:Number(((ctx.metrics.memory?.total||0)/1024**3).toFixed(2)),diskFreeGiB:Number(((ctx.metrics.disk?.available||0)/1024**3).toFixed(2)),gpus:ctx.metrics.gpus?.count?ctx.metrics.gpus.gpus.map(g=>({name:g.name,vendor:g.vendor,tempC:g.temperatureC,thermalState:g.thermalState,utilPct:g.utilizationPercent,vramUsedMiB:g.memoryUsedMiB,vramTotalMiB:g.memoryTotalMiB,vramPct:g.memoryPercent,fanPct:g.fanSpeedPercent,powerW:g.powerDrawW,pstate:g.pstate})):[]}:null,
   containers:Array.isArray(ctx.docker?.containers)?ctx.docker.containers.map(c=>({name:c.Names,state:c.State})):[],
   security:{
    mode:ctx.security?.engines?.protection?.mode||'unknown',
    corazaHealthy:Boolean(ctx.security?.engines?.protection?.healthy),
    events24h:sec.cyberpross_security_events_24h,
    wafBlocks24h:sec.cyberpross_security_waf_blocks_24h,
    idsAlerts24h:sec.cyberpross_security_ids_alerts_24h,
    crowdsecActiveBans:sec.cyberpross_security_crowdsec_decisions
   },
   telemetry:{engine:st.active?'grafana':'cp-panel-inbuilt',pollMode:st.pollMode,intervalMs:st.effectiveIntervalMs},
   ...(st.active?{grafana:{active:st.active,healthy:st.healthy,pollMode:st.pollMode,intervalMs:st.effectiveIntervalMs}}:{})
  };
  // Parse optional in-chat model switcher (/fast, /gpu, /coder, /parallel) or explicit b.model
  let cleanPrompt=prompt;
  let localAlias=typeof b.model==='string'&&b.model.trim()?b.model.trim():'cp-lgb';
  const slashMatch=prompt.match(/^\/(fast|1\.5b|hybrid|gpu|0\.5b|coder|3b|deep|7b|uncensored-fast|dolphin-fast|uncensored|dolphin|parallel|auto)(?:\s+([\s\S]*))?$/i);
  if(slashMatch){
   const cmd=slashMatch[1].toLowerCase();
   cleanPrompt=(slashMatch[2]||'').trim()||'Confirm active local model and server status.';
   if(['fast','1.5b','hybrid'].includes(cmd))localAlias='cp-lgb-fast';
   else if(['gpu','0.5b'].includes(cmd))localAlias='cp-lgb-gpu';
   else if(['coder','3b'].includes(cmd))localAlias='cp-lgb-coder';
   else if(['deep','7b'].includes(cmd))localAlias='cp-lgb-deep';
   else if(['uncensored-fast','dolphin-fast'].includes(cmd))localAlias='cp-lgb-uncensored-fast';
   else if(['uncensored','dolphin'].includes(cmd))localAlias='cp-lgb-uncensored';
   else if(cmd==='parallel')localAlias='cp-lgb-parallel';
   else localAlias='cp-lgb';
  }

  const isCasualChat=/^(?:hi+|hello+|hey+|yo+|hola|sup|good\s+(?:morning|afternoon|evening|night)|how\s+are\s+you(?:\s+doing)?|what(?:'s|\s+is)\s+up|thanks?(?:\s+you)?|ok(?:ay)?|cool|nice|great|bye|goodbye|who\s+are\s+you|what\s+can\s+you\s+do|help)[!?.~,\s]*$/i.test(cleanPrompt);
  const shouldSearchRag=!isCasualChat&&cleanPrompt.length>=4;

  let ragResult={hits:[],context:'',elapsedMs:0};
  if(shouldSearchRag&&typeof knowledgeSearch==='function'){
   try{ragResult=knowledgeSearch(cleanPrompt,{limit:3,maxChars:1600})||{hits:[],context:'',elapsedMs:0};}catch{}
  }

  const systemInstruction=isCasualChat
   ?'You are the CyberPross Operations Copilot inside CP-Panel, running privately on local CP-LGB hardware ($0 external cost). Respond naturally, warmly, and concisely in 1–2 sentences of plain English. Do NOT output bash or code blocks for greetings or casual chat. Briefly mention you can help with live server telemetry, Docker containers, Linux commands, logs, and deployments.'
   :'You are the CyberPross Operations Copilot inside CP-Panel, running privately on local CP-LGB hardware ($0 external cost).\nRULES:\n- Answer naturally and concisely in plain English. Do NOT wrap ordinary replies or greetings in bash code blocks.\n- When the user asks about live server status, CPU/RAM/GPU/disk, or containers, answer directly from the Live Host Telemetry provided.\n- When the user asks for Linux/Ubuntu/Docker/network commands, scripts, or troubleshooting steps, provide exact, verified, copy-pasteable commands in fenced bash blocks with brief explanations.\n- Use the Verified Local Knowledge Excerpts below only when directly relevant to the request, and never invent flags or commands.'+(ragResult.context?'\n\nVerified Local Knowledge Excerpts:\n'+ragResult.context:'');
   const userMessage=isCasualChat
    ?`Host: ${compactContext.host?.hostname||'server'}.\nUser message: ${cleanPrompt}`
    :`Live Host Telemetry:\n${JSON.stringify(compactContext)}${b._diagContext?'\n\nLive Diagnostic Tool Results:\n'+b._diagContext:''}\n\nAdmin request: ${cleanPrompt}`;
  const chatHistory=Array.isArray(b.history)
   ?b.history
     .filter(m=>m&&(m.role==='user'||m.role==='assistant')&&typeof m.content==='string'&&m.content.trim())
     .slice(-8)
     .map(m=>({role:m.role,content:m.content.trim().slice(0,1200)}))
   :[];
  const fullMessages=[
   {role:'system',content:systemInstruction},
   ...chatHistory,
   {role:'user',content:userMessage}
  ];
  let answer=null,providerUsed='graphify-local',modelUsed='graphify-heuristic-v1',backendUsed=null,tokensPerSec=null,latencyMs=null;

  // Prefer zero-cost local CP-LGB whenever provider is auto, local, or cp-lgb (or explicit /slash or cp-lgb* model)
  const explicitCloud=['openrouter','openai','gemini','anthropic'].includes(aiCfg.provider)&&Boolean(aiCfg.apiKey)&&!slashMatch&&!localAlias.startsWith('cp-lgb-');
  if(!explicitCloud&&typeof localAi==='function'){
   const t0=Date.now();
   try{
    const localResp=await localAi({
     model:localAlias,
     stream:false,
     temperature:isCasualChat?0.4:0.15,
     max_tokens:isCasualChat?160:700,
     messages:fullMessages
    });
    const text=localResp?.choices?.[0]?.message?.content;
    if(text&&text.trim()){
     answer=text.trim();
     providerUsed='cp-lgb';
     modelUsed=localAlias;
     backendUsed=localAlias==='cp-lgb-gpu'?'gpu':localAlias==='cp-lgb-fast'?'hybrid':'cpu';
     latencyMs=Date.now()-t0;
     if(localResp?.timings?.predicted_per_second)tokensPerSec=Number(localResp.timings.predicted_per_second.toFixed(1));
    }
   }catch{}
  }

  const useProvider=!answer&&aiCfg.apiKey&&(aiCfg.provider==='auto'?(aiCfg.apiKey.startsWith('sk-or-v1-')||aiCfg.apiKey.startsWith('sk-or-')?'openrouter':/^AIza/.test(aiCfg.apiKey)?'gemini':/^sk-ant/.test(aiCfg.apiKey)?'anthropic':'openai'):aiCfg.provider);
  if(useProvider&&useProvider!=='local'&&useProvider!=='cp-lgb'&&aiCfg.apiKey){
   try{
    if(useProvider==='openrouter'){
     const model=aiCfg.model&&aiCfg.model.includes('/')?aiCfg.model:'anthropic/claude-3.5-sonnet';
     const r=await request((aiCfg.baseUrl||'https://openrouter.ai/api/v1')+'/chat/completions',{
      method:'POST',
      headers:{
       'Content-Type':'application/json',
       Authorization:'Bearer '+aiCfg.apiKey,
       'HTTP-Referer':(process.env.PANEL_PUBLIC_URL||'https://'+os.hostname()),
       'X-Title':'Server Panel'
      },
      body:JSON.stringify({
       model,
       messages:fullMessages,
       max_tokens:600,
       temperature:0.2
      }),
      signal:AbortSignal.timeout(15000)
     });
     const data=await r.json();
     if(r.ok&&data.choices?.[0]?.message?.content){
      answer=data.choices[0].message.content.trim();
      providerUsed='openrouter';
      modelUsed=model;
     }
    }else if(useProvider==='openai'){
     const model=aiCfg.model||'gpt-4o-mini';
     const r=await request((aiCfg.baseUrl||'https://api.openai.com')+'/v1/chat/completions',{
      method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+aiCfg.apiKey},
      body:JSON.stringify({model,messages:fullMessages,max_tokens:450,temperature:0.2}),
      signal:AbortSignal.timeout(15000)
     });
     const data=await r.json();
     if(r.ok&&data.choices?.[0]?.message?.content){answer=data.choices[0].message.content.trim();providerUsed='openai';modelUsed=model;}
    }else if(useProvider==='gemini'){
     const model=aiCfg.model&&aiCfg.model.startsWith('gemini')?aiCfg.model:'gemini-2.5-flash';
     const r=await request(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(aiCfg.apiKey)}`,{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({contents:[{parts:[{text:`${systemInstruction}\n\n${userMessage}`}]}]}),
      signal:AbortSignal.timeout(15000)
     });
     const data=await r.json();
     const text=data.candidates?.[0]?.content?.parts?.[0]?.text;
     if(r.ok&&text){answer=text.trim();providerUsed='gemini';modelUsed=model;}
    }else if(useProvider==='anthropic'){
     const model=aiCfg.model&&aiCfg.model.startsWith('claude')?aiCfg.model:'claude-3-5-sonnet-latest';
     const r=await request('https://api.anthropic.com/v1/messages',{
      method:'POST',
      headers:{'Content-Type':'application/json','x-api-key':aiCfg.apiKey,'anthropic-version':'2023-06-01'},
      body:JSON.stringify({model,max_tokens:450,system:systemInstruction,messages:[...chatHistory,{role:'user',content:userMessage}]}),
      signal:AbortSignal.timeout(15000)
     });
     const data=await r.json();
     const text=data.content?.[0]?.text;
     if(r.ok&&text){answer=text.trim();providerUsed='anthropic';modelUsed=model;}
    }
   }catch{}
  }
  if(!answer){
   if(isCasualChat){
    answer=`Hello! I'm your CyberPross Operations Copilot for ${compactContext.host?.hostname||'this server'}. Ask me about live CPU/RAM/GPU metrics, Docker containers, Linux troubleshooting commands, backups, or deployments.`;
   }else{
    const h=compactContext.host;
    const runningCount=compactContext.containers.filter(c=>c.state==='running').length;
    const gpuSummary=Array.isArray(h?.gpus)&&h.gpus.length
     ?'GPUs: '+h.gpus.map(g=>`${g.name} (${g.tempC!==null&&g.tempC!==undefined?g.tempC+'°C':'temp N/A'}${g.vramUsedMiB!==null&&g.vramTotalMiB?`, VRAM ${g.vramUsedMiB}/${g.vramTotalMiB} MiB (${g.vramPct}%)`:''}${g.utilPct!==null&&g.utilPct!==undefined?`, Load ${g.utilPct}%`:''}${g.fanPct!==null&&g.fanPct!==undefined?`, Fan ${g.fanPct}%`:''})`).join('; ')+'.'
     :'No host GPUs detected.';
    answer=[
     `[Graphify + Telemetry Summary] Host ${h?.hostname||'server'} is at ${h?.cpuPercent??0}% CPU, ${h?.ramUsedGiB??0}/${h?.ramTotalGiB??0} GiB RAM, and ${h?.diskFreeGiB??0} GiB free disk with ${runningCount}/${compactContext.containers.length} containers running.`,
     gpuSummary,
     st.active
      ?`Grafana is running embedded with panel load set to "${st.pollMode}" (${Math.round(st.effectiveIntervalMs/1000)}s interval).`
      :`Inbuilt CP-Panel telemetry is active with load mode "${st.pollMode}" (${Math.round(st.effectiveIntervalMs/1000)}s interval).`,
     actions.length?'Click any suggested action button below to execute the change immediately.':'Ask a specific server question or configure a cloud API key in Monitoring → Setup & AI if local CP-LGB is offline.'
    ].join(' ');
   }
  }
  return {
   answer,
   actions,
   provider:providerUsed,
   providerUsed,
   model:modelUsed,
   modelUsed,
   backend:backendUsed,
   latencyMs,
   tokensPerSec,
   localZeroCost:providerUsed==='cp-lgb',
   ragHits:(ragResult.hits||[]).map(h=>`${h.category}/${h.title}`),
   context:compactContext,
   tokenReduction:'35.4x–77.8x via Graphify digest'
  };
 }

 async function proxyHttp(req,res){
  const settings=await readSettings();
  const headers={...req.headers,host:req.headers.host||`127.0.0.1:${settings.grafanaPort}`};
  delete headers['x-webauth-user'];
  if(settings.authProxyEnabled)headers['x-webauth-user']=settings.adminUser||'admin';
  const upstream=http.request({
   hostname:'127.0.0.1',
   port:settings.grafanaPort,
   path:req.url,
   method:req.method,
   headers,
   timeout:30000
  },upRes=>{
   const outHeaders={...upRes.headers};
   delete outHeaders['x-frame-options'];
   outHeaders['content-security-policy']="frame-ancestors 'self'";
   res.writeHead(upRes.statusCode||502,outHeaders);
   upRes.pipe(res);
  });
  upstream.on('error',()=>{
   if(!res.headersSent){
    res.writeHead(502,{'Content-Type':'text/html; charset=utf-8'});
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Grafana Monitoring — Starting</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#0d0f12;color:#eceff4;font:15px/1.6 Inter,system-ui,-apple-system,sans-serif}.card{max-width:440px;width:100%;padding:28px;border-radius:14px;background:#13161b;border:1px solid #242933}h1{margin:0 0 8px;font-size:19px;font-weight:600}p{margin:0 0 18px;color:#96a0b0;font-size:14px}code{padding:2px 6px;border-radius:5px;background:#1a1e25;color:#a9c7ff;font-size:12.5px}a{display:inline-flex;align-items:center;height:38px;padding:0 16px;border-radius:9px;background:#4f8cff;color:#fff;text-decoration:none;font-weight:500;font-size:13.5px}a:hover{background:#3c7cf4}</style></head><body><div class="card"><h1>Grafana is starting or offline</h1><p>No active Grafana listener was reached on <code>127.0.0.1:${settings.grafanaPort}</code>. Open <strong>Monitoring &rarr; Setup &amp; AI</strong> in CP-Panel to start or provision it.</p><a href="">Retry connection</a></div></body></html>`);
   }else res.destroy();
  });
  req.pipe(upstream);
 }

 async function streamAi(b={},collectContext=async()=>({}),res){
  const prompt=String(b.prompt||'').trim();
  if(!prompt||prompt.length>2000)throw bad('Enter an AI question or control instruction (up to 2,000 characters)');
  res.writeHead(200,{
   'Content-Type':'text/event-stream; charset=utf-8',
   'Cache-Control':'no-store',
   'Connection':'keep-alive',
   'X-Accel-Buffering':'no'
  });
  const emit=obj=>{
   if(!res.writableEnded&&!res.destroyed){
    res.write('data: '+JSON.stringify(obj)+'\n\n');
   }
  };
  const ac=new AbortController();
  res.on('close',()=>{try{ac.abort();}catch{}});

  try{
   const [ctx,aiCfg,st]=await Promise.all([collectContext(),readAiConfig(),status()]);
   const sec=securitySummaryMetrics(ctx.security);
   const q=prompt.toLowerCase();
   const actions=[];
   if(/low[-\s]?load|offload|reduce\s+load|polling/i.test(q)){
    actions.push({id:'poll-low-load',label:'Switch Panel to Low-Load (15s)',kind:'poll',pollMode:'low-load'});
    actions.push({id:'poll-offloaded',label:'Switch Panel to Offloaded (60s)',kind:'poll',pollMode:'offloaded'});
   }
   if(/health|scan|doctor|check\s+server/i.test(q)){
    actions.push({id:'health-scan',label:'Run Deep Server Health Scan',kind:'health'});
   }
   if(/overview|dashboard|telemetry|metrics|monitor(?:ing)?/i.test(q)){
    actions.push(st.active
     ?{id:'open-overview-dash',label:'View Server Overview in Grafana',kind:'dashboard',target:st.dashboardURL}
     :{id:'open-monitoring-console',label:'Open Monitoring Console',kind:'dashboard',target:'#/monitoring/console'});
   }

   let cleanPrompt=prompt;
   let localAlias=typeof b.model==='string'&&b.model.trim()?b.model.trim():'cp-lgb';
   const slashMatch=prompt.match(/^\/(fast|1\.5b|hybrid|gpu|0\.5b|coder|3b|deep|7b|uncensored-fast|dolphin-fast|uncensored|dolphin|parallel|auto)(?:\s+([\s\S]*))?$/i);
   if(slashMatch){
    const cmd=slashMatch[1].toLowerCase();
    cleanPrompt=(slashMatch[2]||'').trim()||'Confirm active local model and server status.';
    if(['fast','1.5b','hybrid'].includes(cmd))localAlias='cp-lgb-fast';
    else if(['gpu','0.5b'].includes(cmd))localAlias='cp-lgb-gpu';
    else if(['coder','3b'].includes(cmd))localAlias='cp-lgb-coder';
    else if(['deep','7b'].includes(cmd))localAlias='cp-lgb-deep';
    else if(['uncensored-fast','dolphin-fast'].includes(cmd))localAlias='cp-lgb-uncensored-fast';
    else if(['uncensored','dolphin'].includes(cmd))localAlias='cp-lgb-uncensored';
    else if(cmd==='parallel')localAlias='cp-lgb-parallel';
    else localAlias='cp-lgb';
   }

   const isCasualChat=/^(?:hi+|hello+|hey+|yo+|hola|sup|good\s+(?:morning|afternoon|evening|night)|how\s+are\s+you(?:\s+doing)?|what(?:'s|\s+is)\s+up|thanks?(?:\s+you)?|ok(?:ay)?|cool|nice|great|bye|goodbye|who\s+are\s+you|what\s+can\s+you\s+do|help)[!?.~,\s]*$/i.test(cleanPrompt);
   const shouldSearchRag=!isCasualChat&&cleanPrompt.length>=4;
   let ragResult={hits:[],context:'',elapsedMs:0};
   if(shouldSearchRag&&typeof knowledgeSearch==='function'){
    try{ragResult=knowledgeSearch(cleanPrompt,{limit:3,maxChars:1600})||{hits:[],context:'',elapsedMs:0};}catch{}
   }

   // Run read-only diagnostic tools when prompt asks about uptime, SMART disks, security findings, or logs
   const toolsUsed=[];
   const diagParts=[];
   if(!isCasualChat&&diagTools&&typeof diagTools==='object'){
    const wanted=[];
    if(/\b(uptime|probe|down|ssl|tls|cert|endpoint|latency|website)\b/i.test(cleanPrompt)&&typeof diagTools.uptime==='function')wanted.push({name:'uptime',label:'Uptime & SSL Probes',fn:diagTools.uptime});
    if(/\b(disk|smart|nvme|ssd|hdd|drive|storage|sector|wear)\b/i.test(cleanPrompt)&&typeof diagTools.smart==='function')wanted.push({name:'smart',label:'SMART Disk Health',fn:diagTools.smart});
    if(/\b(security|scan|cve|vuln|finding|trivy|wapiti|bandit|gitleaks|secret)\b/i.test(cleanPrompt)&&typeof diagTools.findings==='function')wanted.push({name:'findings',label:'Security Findings',fn:diagTools.findings});
    if(/\b(log|logs|error|errors|crash|journal|fail|failed|500|502|503|traceback)\b/i.test(cleanPrompt)&&typeof diagTools.logs==='function')wanted.push({name:'logs',label:'Correlated Service Logs',fn:diagTools.logs});

    for(const t of wanted.slice(0,3)){
     emit({tool:{name:t.name,label:t.label,status:'running'}});
     try{
      const out=await t.fn(cleanPrompt);
      const summary=typeof out?.summary==='string'?out.summary:`Checked ${t.label}`;
      const snippet=typeof out?.snippet==='string'?out.snippet:JSON.stringify(out).slice(0,900);
      diagParts.push(`[${t.label}]\n${snippet}`);
      toolsUsed.push({name:t.name,label:t.label,summary});
      emit({tool:{name:t.name,label:t.label,status:'done',summary}});
     }catch(err){
      emit({tool:{name:t.name,label:t.label,status:'error',summary:err.message||'unavailable'}});
     }
    }
   }

   const diagContext=diagParts.join('\n\n').slice(0,2200);
   const compactContext={
    host:ctx.metrics?{hostname:ctx.metrics.hostname,cpuPercent:Number((ctx.metrics.cpu||0).toFixed(1)),ramUsedGiB:Number(((ctx.metrics.memory?.used||0)/1024**3).toFixed(2)),ramTotalGiB:Number(((ctx.metrics.memory?.total||0)/1024**3).toFixed(2)),diskFreeGiB:Number(((ctx.metrics.disk?.available||0)/1024**3).toFixed(2)),gpus:ctx.metrics.gpus?.count?ctx.metrics.gpus.gpus.map(g=>({name:g.name,vendor:g.vendor,tempC:g.temperatureC,utilPct:g.utilizationPercent,vramUsedMiB:g.memoryUsedMiB,vramTotalMiB:g.memoryTotalMiB,vramPct:g.memoryPercent})):[]}:null,
    containers:Array.isArray(ctx.docker?.containers)?ctx.docker.containers.map(c=>({name:c.Names,state:c.State})):[],
    telemetry:{engine:st.active?'grafana':'cp-panel-inbuilt',pollMode:st.pollMode,intervalMs:st.effectiveIntervalMs}
   };
   const systemInstruction=isCasualChat
    ?'You are the CyberPross Operations Copilot inside CP-Panel, running privately on local CP-LGB hardware ($0 external cost). Respond naturally, warmly, and concisely in 1–2 sentences of plain English. Do NOT output bash or code blocks for greetings or casual chat. Briefly mention you can help with live server telemetry, Docker containers, Linux commands, logs, and deployments.'
    :'You are the CyberPross Operations Copilot inside CP-Panel, running privately on local CP-LGB hardware ($0 external cost).\nRULES:\n- Answer naturally and concisely in plain English. Do NOT wrap ordinary replies or greetings in bash code blocks.\n- When the user asks about live server status, CPU/RAM/GPU/disk, uptime, SMART disks, security scans, or logs, answer directly from the Live Host Telemetry and Live Diagnostic Tool Results provided.\n- When the user asks for Linux/Ubuntu/Docker/network commands, scripts, or troubleshooting steps, provide exact, verified, copy-pasteable commands in fenced bash blocks with brief explanations.\n- Use Verified Local Knowledge Excerpts only when directly relevant, and never invent flags or commands.'+(ragResult.context?'\n\nVerified Local Knowledge Excerpts:\n'+ragResult.context:'');
   const userMessage=isCasualChat
    ?`Host: ${compactContext.host?.hostname||'server'}.\nUser message: ${cleanPrompt}`
    :`Live Host Telemetry:\n${JSON.stringify(compactContext)}${diagContext?'\n\nLive Diagnostic Tool Results:\n'+diagContext:''}\n\nAdmin request: ${cleanPrompt}`;
   const chatHistory=Array.isArray(b.history)
    ?b.history.filter(m=>m&&(m.role==='user'||m.role==='assistant')&&typeof m.content==='string'&&m.content.trim()).slice(-8).map(m=>({role:m.role,content:m.content.trim().slice(0,1200)}))
    :[];
   const fullMessages=[{role:'system',content:systemInstruction},...chatHistory,{role:'user',content:userMessage}];

   const ragHits=(ragResult.hits||[]).map(h=>`${h.category}/${h.title}`);
   const explicitCloud=['openrouter','openai','gemini','anthropic'].includes(aiCfg.provider)&&Boolean(aiCfg.apiKey)&&!slashMatch&&!localAlias.startsWith('cp-lgb-');
   emit({meta:{model:localAlias,ragHits,toolsUsed,actions}});

   let streamedText='',tokensPerSec=null,latencyMs=null,providerUsed=null,modelUsed=localAlias,backendUsed=null;
   if(!explicitCloud&&typeof localAiStream==='function'){
    const t0=Date.now();
    let chunkCount=0;
    try{
     const upResp=await localAiStream({
      model:localAlias,
      stream:true,
      temperature:isCasualChat?0.4:0.15,
      max_tokens:isCasualChat?160:700,
      messages:fullMessages
     },{signal:ac.signal});
     if(upResp&&upResp.ok&&upResp.body){
      const reader=upResp.body.getReader();
      const decoder=new TextDecoder();
      let buf='';
      while(true){
       const {done,value}=await reader.read();
       if(done)break;
       buf+=decoder.decode(value,{stream:true});
       const lines=buf.split('\n');
       buf=lines.pop()||'';
       for(const rawLine of lines){
        const line=rawLine.trim();
        if(!line.startsWith('data:'))continue;
        const payload=line.slice(5).trim();
        if(!payload||payload==='[DONE]')continue;
        try{
         const j=JSON.parse(payload);
         const delta=j.choices?.[0]?.delta?.content??j.choices?.[0]?.text??'';
         if(delta){
          streamedText+=delta;
          chunkCount++;
          emit({delta});
         }
         if(j.timings?.predicted_per_second)tokensPerSec=Number(j.timings.predicted_per_second.toFixed(1));
        }catch{}
       }
      }
      if(streamedText.trim()){
       providerUsed='cp-lgb';
       backendUsed=localAlias==='cp-lgb-gpu'?'gpu':localAlias==='cp-lgb-fast'?'hybrid':'cpu';
       latencyMs=Date.now()-t0;
       if(!tokensPerSec&&chunkCount>2&&latencyMs>200)tokensPerSec=Number((chunkCount/(latencyMs/1000)).toFixed(1));
      }
     }
    }catch{}
   }

   if(!streamedText.trim()){
    const fallback=await askAi({...b,_diagContext:diagContext},async()=>ctx);
    streamedText=fallback.answer;
    providerUsed=fallback.providerUsed;
    modelUsed=fallback.modelUsed;
    backendUsed=fallback.backend;
    latencyMs=fallback.latencyMs;
    tokensPerSec=fallback.tokensPerSec;
    emit({delta:streamedText});
   }

   emit({
    done:true,
    answer:streamedText.trim(),
    actions,
    provider:providerUsed||'graphify-local',
    providerUsed:providerUsed||'graphify-local',
    model:modelUsed,
    modelUsed,
    backend:backendUsed,
    latencyMs,
    tokensPerSec,
    localZeroCost:providerUsed==='cp-lgb',
    ragHits,
    toolsUsed
   });
  }catch(err){
   emit({error:err.message||'Copilot stream failed'});
  }finally{
   if(!res.writableEnded)res.end();
  }
 }

 return {status,readSettings,saveSettings,saveAiSettings,askAi,streamAi,provision,install,control,logs,getPromToken,recordSnapshot,handlePromApi,proxyHttp};
}
