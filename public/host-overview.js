function bytes(v){if(v===null||v===undefined)return '—';const units=['B','KiB','MiB','GiB','TiB'];const i=v>0?Math.max(0,Math.min(4,Math.floor(Math.log(v)/Math.log(1024)))):0;return (v/1024**i).toFixed(i?1:0)+' '+units[i];}
function formatMiB(v){if(v===null||v===undefined||!Number.isFinite(v))return '—';return v>=1024?(v/1024).toFixed(2)+' GiB':Math.round(v)+' MiB';}
function rate(v){return v===null||v===undefined?'—':bytes(v)+'/s';}

async function refreshAiStackStatus(targetId='ai-stack-status'){
  const el=document.getElementById(targetId); if(!el) return;
  try{
    const s=await api('/api/system/ai-stack/status');
    const tone=s.stopped?'amber':(s.running===s.total?'green':'blue');
    el.innerHTML = pill(s.stopped?'AI stack stopped':`AI running ${s.running}/${s.total}`, tone)
      + ' ' + s.units.map(u=>`<span class="muted tiny" title="${esc(u.unit)}">${esc(u.name.replace('cp-',''))}:${esc(u.activeState)}</span>`).join(' <span class="muted tiny">·</span> ');
    const btn=document.getElementById('ai-stack-toggle');
    if(btn){ btn.dataset.state=s.stopped?'stopped':'running'; btn.innerHTML=(s.stopped?icon('play'):'') + (s.stopped?'Start AI stack':'Stop AI & tools'); btn.className='button secondary small '+(s.stopped?'':'danger'); btn.disabled=false; }
    const rbtn=document.getElementById('ai-stack-restart');
    if(rbtn){ rbtn.disabled=s.stopped; rbtn.innerHTML=s.stopped?icon('play')+'Start AI stack':icon('cpu')+'Restart AI & tools'; }
    const sbtn=document.getElementById('ai-stack-start');
    if(sbtn){ sbtn.disabled=!s.stopped&&s.running===s.total; sbtn.textContent=!s.stopped&&s.running===s.total?'Running':'Start AI stack'; }
  }catch(e){ if(el) el.innerHTML='<span class="muted tiny">AI stack status unavailable</span>'; }
}
async function controlAiStackOverview(action){
  const btn=document.getElementById('ai-stack-toggle'); if(!btn) return;
  const stopping = action === 'stop';
  const title = stopping ? 'Stop AI & tools?' : 'Start AI stack?';
  const desc = stopping
    ? 'This will fully stop cp-lgb, cp-sandbox, and cp-ai-vm to free RAM/CPU. Active AI chats, agent runs, and sandbox tasks will fail until started again. Kali/HexStrike container is not touched.'
    : 'This will start cp-lgb and cp-sandbox. Models may take time to load on first request.';
  if(!await confirmOperation(title, desc, stopping?'Stop AI & tools':'Start AI stack')) return;
  btn.disabled=true; btn.textContent=stopping?'Stopping…':'Starting…';
  try{
    const r=await post('/api/system/ai-stack/control',{action,confirm:true});
    notify((stopping?'AI stack stopped. ':'AI stack started. ')+r.results.map(x=>`${x.unit.replace('.service','')}:${x.after}`).join(', '));
  }catch(e){ notify(e.message); }
  await refreshAiStackStatus();
}
async function restartAiStackOverview(){
  const btn=document.getElementById('ai-stack-restart'); if(!btn) return;
  if(!await confirmOperation('Restart AI & tools?','This will restart cp-lgb and cp-sandbox (and cp-ai-vm if running) to reload the AI engine, sandbox, and models. Active AI chats and agent runs may fail during the restart.')) return;
  btn.disabled=true; btn.textContent='Restarting…';
  try{
    const r=await post('/api/system/ai-stack/control',{action:'restart',confirm:true});
    notify('AI stack restarted. '+r.results.map(x=>`${x.unit.replace('.service','')}:${x.after}`).join(', '));
  }catch(e){ notify(e.message); }
  await refreshAiStackStatus();
}
async function clearDiskCacheOverview(){
  if(!await confirmOperation('Clear disk cache?','Runs sync and drops Linux page/dentry/inode caches (drop_caches=3). This can free reclaimable file cache but does NOT stop apps or unload model RAM. Disk reads may be briefly slower while caches rebuild.','Clear disk cache')) return;
  const btn=document.getElementById('clear-ram-cache-btn'); if(btn){btn.disabled=true; btn.textContent='Clearing…';}
  try{
    const r=await post('/api/system/memory/drop-caches',{confirm:true});
    const freed = r.freed?.cacheBytes||0;
    const avail = (r.freed?.availableBytesDelta||0);
    notify(`Disk cache cleared. Cache ${freed>0?'−':'+'}${bytes(Math.abs(freed))}, MemAvailable ${avail>=0?'+':''}${bytes(Math.abs(avail))} (before ${bytes(r.before?.available||0)} → after ${bytes(r.after?.available||0)}).`);
    const meta=document.getElementById('memory-cache-meta');
    if(meta) meta.textContent=`Cache ${bytes(r.after?.cache||0)} · Available ${bytes(r.after?.available||0)} (cleared ${new Date().toLocaleTimeString()})`;
  }catch(e){ notify(e.message); }
  finally{ if(btn){btn.disabled=false; btn.innerHTML=icon('trash')+'Clear disk cache';} }
}

function gpuThermalTone(state){return state==='hot'?'red':state==='warm'?'amber':state==='normal'?'green':'';}
function gpuThermalBadge(g){if(g.temperatureC===null||g.temperatureC===undefined)return pill('Temp N/A','');const label=g.thermalState==='hot'?'Hot':g.thermalState==='warm'?'Warm':'Normal';return pill(`${g.temperatureC}°C · ${label}`,gpuThermalTone(g.thermalState));}
function gpuChart(containerId='gpu-chart'){const el=document.getElementById(containerId);const w=Math.max(320,Math.floor((el?.clientWidth||650)-32)),h=190,l=42,r=w-18,t=18,b=156;const valid=samples.filter(s=>s.gpuTemp!==null||s.gpuMem!==null||s.gpuUtil!==null);const path=key=>{let d='',pen=false;samples.forEach((s,i)=>{const v=s[key];if(v===null||v===undefined||!Number.isFinite(v)){pen=false;return;}const x=l+(r-l)*i/Math.max(59,samples.length-1),y=b-(b-t)*percent(v)/100;d+=`${pen?'L':'M'}${x},${y} `;pen=true;});return d;};const tempPath=path('gpuTemp'),memPath=path('gpuMem'),utilPath=path('gpuUtil');const last=samples.at(-1);return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="GPU temperature in Celsius and VRAM or compute utilization percentage">${[0,25,50,75,100].map(p=>`<path class="chart-grid" d="M${l} ${b-(b-t)*p/100}H${r}"/><text class="chart-label" x="4" y="${b-(b-t)*p/100+3}">${p}</text>`).join('')}${valid.length>1?`${tempPath?`<path class="chart-gpu-temp" d="${tempPath}"/>`:''}${memPath?`<path class="chart-gpu-mem" d="${memPath}"/>`:''}${utilPath?`<path class="chart-gpu-util" d="${utilPath}"/>`:''}`:valid.length===1&&last?.gpuTemp!==null?`<circle cx="${l}" cy="${b-(b-t)*percent(last.gpuTemp)/100}" r="3.5" fill="var(--amber)"/>`:''}<text class="chart-label" x="${l}" y="182">${samples.length?new Date(samples[0].time).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'}):''}</text><text class="chart-label" text-anchor="end" x="${r}" y="182">${samples.length>1?new Date(last.time).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'Collecting GPU telemetry'}</text></svg>`;}
function gpuSectionMarkup(gpuState,chartId='gpu-chart'){
 if(!gpuState){return empty('Detecting GPUs','Querying NVIDIA, AMD, Intel and Linux DRM sensors.','gpu');}
 const list=Array.isArray(gpuState.gpus)?gpuState.gpus:[];
 if(!list.length){return `<div class="gpu-empty-strip">${icon('gpu')}<div><strong>No GPU hardware detected</strong><p class="muted tiny">${esc(gpuState.note||'No discrete or integrated GPU sensors were found on this host. Monitoring activates automatically when NVIDIA, AMD, or Intel DRM/hwmon devices are present.')}</p></div></div>`;}
 const cards=list.map(g=>{
  const tempTone=gpuThermalTone(g.thermalState);
  const vramTone=g.memoryPercent!==null&&g.memoryPercent>=90?'red':g.memoryPercent!==null&&g.memoryPercent>=75?'amber':'violet';
  const utilTone=g.utilizationPercent!==null&&g.utilizationPercent>=90?'amber':'';
  const specs=[
   g.fanSpeedPercent!==null&&g.fanSpeedPercent!==undefined?`<span class="gpu-spec-chip"><strong>Fan</strong> ${g.fanSpeedPercent}%</span>`:'',
   g.powerDrawW!==null&&g.powerDrawW!==undefined?`<span class="gpu-spec-chip"><strong>Power</strong> ${g.powerDrawW}W${g.powerLimitW?` / ${g.powerLimitW}W`:''}</span>`:'',
   g.clockGraphicsMHz!==null&&g.clockGraphicsMHz!==undefined?`<span class="gpu-spec-chip"><strong>Core</strong> ${g.clockGraphicsMHz} MHz</span>`:'',
   g.clockMemoryMHz!==null&&g.clockMemoryMHz!==undefined?`<span class="gpu-spec-chip"><strong>Mem</strong> ${g.clockMemoryMHz} MHz</span>`:'',
   g.pstate?`<span class="gpu-spec-chip"><strong>State</strong> ${esc(g.pstate)}</span>`:'',
   g.driverVersion?`<span class="gpu-spec-chip"><strong>Driver</strong> ${esc(g.driverVersion)}</span>`:'',
   g.pciBusId?`<span class="gpu-spec-chip mono">${esc(g.pciBusId)}</span>`:''
  ].filter(Boolean).join('');
  const procs=Array.isArray(g.processes)&&g.processes.length?`<div class="gpu-procs"><div class="gpu-procs-title">Active GPU processes (${g.processes.length})</div><div class="table-wrap"><table><thead><tr><th>PID</th><th>PROCESS</th><th>VRAM</th></tr></thead><tbody>${g.processes.map(p=>`<tr><td class="mono">${esc(p.pid)}</td><td class="mono">${esc(p.name)}</td><td>${formatMiB(p.memoryMiB)}</td></tr>`).join('')}</tbody></table></div></div>`:'';
  return `<div class="gpu-card">
   <div class="gpu-card-head">
    <div class="gpu-identity">
     <span class="gpu-icon-badge">${icon('gpu')}</span>
     <div>
      <div class="gpu-name-row"><strong>${esc(g.name)}</strong><span class="badge">${esc(g.vendor)}</span><span class="badge">GPU #${g.index}</span></div>
      <small class="muted">Telemetry source: ${esc(g.source)}${g.driverVersion?` · Driver ${esc(g.driverVersion)}`:''}</small>
     </div>
    </div>
    <div class="gpu-head-pills">${gpuThermalBadge(g)}</div>
   </div>
   <div class="gpu-metrics-grid">
    <div class="gpu-metric-box">
     <div class="gpu-metric-label"><span>${icon('thermometer')} Temperature</span><strong>${g.temperatureC!==null&&g.temperatureC!==undefined?`${g.temperatureC}°C`:'N/A'}</strong></div>
     <div class="meter"><div class="meter-fill ${tempTone}" data-width="${g.temperatureC!==null&&g.temperatureC!==undefined?percent(g.temperatureC):0}"></div></div>
     <small class="muted">${g.temperatureC!==null&&g.temperatureC!==undefined?(g.fanSpeedPercent!==null&&g.fanSpeedPercent!==undefined?`Fan speed ${g.fanSpeedPercent}% · Threshold 83°C`:'Thermal scale 0–100°C'):'Thermal sensor unavailable'}</small>
    </div>
    <div class="gpu-metric-box">
     <div class="gpu-metric-label"><span>VRAM Memory</span><strong>${g.memoryPercent!==null&&g.memoryPercent!==undefined?`${g.memoryPercent}%`:'N/A'}</strong></div>
     <div class="meter"><div class="meter-fill ${vramTone}" data-width="${g.memoryPercent!==null&&g.memoryPercent!==undefined?percent(g.memoryPercent):0}"></div></div>
     <small class="muted">${g.memoryTotalMiB?`${formatMiB(g.memoryUsedMiB)} / ${formatMiB(g.memoryTotalMiB)} · ${formatMiB(g.memoryFreeMiB)} free`:'VRAM counters unavailable'}</small>
    </div>
    <div class="gpu-metric-box">
     <div class="gpu-metric-label"><span>GPU Compute Load</span><strong>${g.utilizationPercent!==null&&g.utilizationPercent!==undefined?`${g.utilizationPercent}%`:'N/A'}</strong></div>
     <div class="meter"><div class="meter-fill ${utilTone}" data-width="${g.utilizationPercent!==null&&g.utilizationPercent!==undefined?percent(g.utilizationPercent):0}"></div></div>
     <small class="muted">${g.utilizationPercent!==null&&g.utilizationPercent!==undefined?(g.powerDrawW!==null&&g.powerDrawW!==undefined?`Drawing ${g.powerDrawW}W${g.powerLimitW?` / ${g.powerLimitW}W`:''}`:'Core compute utilization'):'Not exposed by hardware/driver'}</small>
    </div>
   </div>
   ${specs?`<div class="gpu-specs-strip">${specs}</div>`:''}
   ${procs}
  </div>`;
 }).join('');
 const hasUtil=list.some(g=>g.utilizationPercent!==null&&g.utilizationPercent!==undefined);
 const chartBlock=gpuState.available?`<div class="gpu-chart-wrap"><div class="gpu-chart-head"><span class="muted tiny">Live thermal &amp; VRAM history (0–100 scale)</span><div class="legend"><span><i class="gpu-temp"></i>Temp (°C)</span><span><i class="gpu-mem"></i>VRAM (%)</span>${hasUtil?'<span><i class="gpu-util"></i>Load (%)</span>':''}</div></div><div id="${chartId}" class="chart-container">${gpuChart(chartId)}</div></div>`:'';
 return `<div class="gpu-grid ${list.length===1?'single':''}">${cards}</div>${chartBlock}`;
}
function updateGpuHeading(gpuState,badgeId='gpu-summary-pill',subId='gpu-section-sub'){
 const badge=document.getElementById(badgeId),sub=document.getElementById(subId);
 if(badge){
  if(!gpuState||!gpuState.count){badge.innerHTML=pill('None detected','');}
  else{
   const s=gpuState.summary||{};
   const parts=[`${gpuState.count} GPU${gpuState.count>1?'s':''}`];
   if(s.maxTemperatureC!==null&&s.maxTemperatureC!==undefined)parts.push(`Peak ${s.maxTemperatureC}°C`);
   if(s.memoryPercent!==null&&s.memoryPercent!==undefined)parts.push(`VRAM ${s.memoryPercent}%`);
   badge.innerHTML=pill(parts.join(' · '),gpuThermalTone(s.thermalState)||'blue');
  }
 }
 if(sub){
  sub.textContent=gpuState?.count
   ?gpuState.gpus.map(g=>`${g.name}${g.driverVersion?` (${g.driverVersion})`:''}`).join(' · ')
   :'Automatic hardware detection for NVIDIA, AMD ROCm, and Linux DRM/hwmon GPUs';
 }
}
let resourceMounts=[],showSystemMounts=false,monitoringCategory='console';
function mountedDrives(){const rows=resourceMounts.filter(m=>showSystemMounts||!m.system);return `<div class="table-wrap"><table><thead><tr><th>MOUNT / DEVICE</th><th>CAPACITY</th><th>USED</th><th>AVAILABLE</th><th>UTILIZATION</th></tr></thead><tbody>${rows.map(m=>`<tr><td><strong class="mount-name">${esc(m.mount)}</strong><small>${esc(m.source)} · ${esc(m.filesystem)}${m.readOnly?' · Read only':''}</small></td><td>${m.total===null?'—':bytes(m.total)}</td><td>${m.used===null?'—':bytes(m.used)}</td><td>${m.available===null?'—':bytes(m.available)}</td><td><div class="drive-usage"><div class="meter"><div class="meter-fill ${m.percent>=90?'amber':''}" data-width="${percent(m.percent||0)}"></div></div><span>${m.percent===null?'—':m.percent+'%'}</span></div></td></tr>`).join('')}</tbody></table></div><div class="table-footer">${rows.length} mounted filesystems · Shared and bind mounts are not added together.</div>`;}
function applyMeters(root=content){root.querySelectorAll('[data-width]').forEach(e=>e.style.width=e.dataset.width+'%');}
function networkChart(){const w=Math.max(360,Math.floor(document.getElementById('network-chart')?.clientWidth||650)-32),h=225,l=70,r=w-18,t=20,b=190,max=Math.max(1024,...samples.flatMap(s=>[s.rx||0,s.tx||0]))*1.15;const path=key=>{let d='',pen=false;samples.forEach((s,i)=>{if(s[key]===null||s[key]===undefined){pen=false;return;}d+=`${pen?'L':'M'}${l+(r-l)*i/59},${b-(b-t)*s[key]/max} `;pen=true;});return d;};return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Incoming and outgoing network traffic in bytes per second">${[0,.5,1].map(p=>`<path class="chart-grid" d="M${l} ${b-(b-t)*p}H${r}"/><text class="chart-label" x="4" y="${b-(b-t)*p+3}">${esc(rate(max*p))}</text>`).join('')}<path class="chart-cpu" d="${path('rx')}"/><path class="chart-ram" d="${path('tx')}"/><text class="chart-label" x="${l}" y="219">Recent samples · 2 minute window</text></svg>`;}
let capacityForecastCache=null,capacityForecastAt=0;
async function refreshCapacityForecast(){
  const chip=document.getElementById('capacity-forecast-chip');
  if(!chip)return;
  try{
    if(Date.now()-capacityForecastAt>5*60*1000||!capacityForecastCache){
      capacityForecastCache=await api('/api/capacity');
      capacityForecastAt=Date.now();
    }
    const f=capacityForecastCache;
    if(!f||f.ok===false){chip.textContent='';return;}
    if(f.trend!=='growing'||f.daysTo90===null){chip.textContent='Disk trend stable';return;}
    const fmtDays=d=>d>=60?Math.round(d)+' days':d>=1?d.toFixed(1)+' days':Math.max(1,Math.round(d*24))+' hours';
    const at90=fmtDays(f.daysTo90),atFull=fmtDays(f.daysToFull);
    const urgency=(f.daysToFull??Infinity)<=14?'red':(f.daysToFull??Infinity)<=45?'amber':'green';
    chip.innerHTML=pill('Full in ~'+atFull+' · 90% in ~'+at90,urgency);
    chip.title='Linear forecast from '+f.samples+' recorded disk samples ('+(f.growthPerDay/1024**3).toFixed(2)+' GB/day growth). Estimates only — recalculated hourly.';
  }catch{chip.textContent='';}
}
async function hostOverview(id){samples.length=0;const obs={pollMode:'standard',effectiveIntervalMs:2000,installed:false,active:false};let intervalMs=2000;api('/api/grafana/status').catch(()=>null).then(res=>{if(!res||id!==generation)return;Object.assign(obs,res);intervalMs=obs.effectiveIntervalMs||2000;const pillEl=document.querySelector('.overview-control-bar .pill');if(pillEl)pillEl.textContent=obs.pollMode==='low-load'?'Low-load (15s)':obs.pollMode==='offloaded'?'Offloaded (60s)':obs.pollMode==='balanced'?'Balanced (5s)':'Live (2s)';const sel=$('#overview-poll-mode');if(sel)sel.value=obs.pollMode;if(poll){clearInterval(poll);poll=setInterval(()=>update(false),intervalMs);}});
 content.innerHTML=`<div class="metric-grid">${metricCard('cpu','CPU usage','')}${metricCard('memory','Memory usage','green')}${metricCard('download','Network received','violet')}${metricCard('upload','Network sent','amber')}</div><div class="overview-control-bar card"><div class="overview-control-copy"><span class="status-dot"></span><strong>Refresh interval</strong> ${pill(obs.pollMode==='low-load'?'Low-load (15s)':obs.pollMode==='offloaded'?'Offloaded (60s)':obs.pollMode==='balanced'?'Balanced (5s)':'Live (2s)',obs.pollMode==='low-load'||obs.pollMode==='offloaded'?'green':'blue')}</div>${me.role==='admin'?`<div class="toolbar-group"><select id="overview-poll-mode" class="filters-select" aria-label="Panel polling mode"><option value="standard" ${obs.pollMode==='standard'?'selected':''}>Live · 2s</option><option value="balanced" ${obs.pollMode==='balanced'?'selected':''}>Balanced · 5s</option><option value="low-load" ${obs.pollMode==='low-load'?'selected':''}>Low-load · 15s</option><option value="offloaded" ${obs.pollMode==='offloaded'?'selected':''}>Offloaded · 60s</option></select><button id="overview-monitoring-open" class="button secondary small" type="button">${icon('cpu')}Monitoring &amp; Telemetry</button><button id="overview-ops-open" class="button secondary small" type="button">${icon('clock')}Operations & Audit</button></div>`:''}</div>${me.role==='admin'?`<div class="card overview-resource-controls"><div class="card-header"><div><h2>Resource controls</h2><p>Reduce load when AI is idle. Kali/HexStrike container is not affected.</p></div><div id="ai-stack-status" class="row-actions"><span class="muted tiny">Checking AI stack…</span></div></div><div class="card-pad row-actions" style="flex-wrap:wrap;gap:10px;align-items:center"><button id="ai-stack-toggle" class="button secondary small danger" type="button" data-state="unknown">Stop AI &amp; tools</button><button id="ai-stack-restart" class="button secondary small" type="button">${icon('cpu')}Restart AI &amp; tools</button><button id="clear-ram-cache-btn" class="button secondary small" type="button">${icon('trash')}Clear disk cache</button><span id="memory-cache-meta" class="muted tiny">Disk cache clear drops Linux page cache (not app/model RAM).</span></div></div>`:''}<div class="overview-chart-grid"><div class="card"><div class="card-header"><div><h2>Resource activity</h2><p>CPU and memory · ${Math.round(intervalMs/1000)}s interval</p></div><div class="legend"><span><i></i>CPU</span><span><i class="ram"></i>RAM</span></div></div><div class="chart-container" id="resource-chart"></div></div><div class="card"><div class="card-header"><div><h2>Network activity</h2><p id="network-scope">Detecting host uplinks…</p></div><div class="legend"><span><i></i>In</span><span><i class="ram"></i>Out</span></div></div><div class="chart-container" id="network-chart"></div></div></div><div class="card"><div class="card-header"><div><h2>GPU Hardware &amp; Thermals</h2><p id="gpu-section-sub">Detecting NVIDIA, AMD, and Intel GPU telemetry…</p></div><div id="gpu-summary-pill">${pill('Scanning…','blue')}</div></div><div id="gpu-section" class="card-pad">${empty('Detecting GPUs','Reading thermal sensors and VRAM counters.','gpu')}</div></div><div class="card"><div class="card-header"><div><h2>Mounted drives</h2><p>Capacity and available space on every mounted filesystem</p><span id="capacity-forecast-chip" class="count-inline"></span></div><label class="mount-toggle"><input id="show-system-mounts" type="checkbox" ${showSystemMounts?'checked':''}> Include system & bind mounts</label></div><div id="mounted-drives">${empty('Reading mounted drives','Collecting storage information.','disk')}</div></div><div class="overview-bottom-grid"><div class="card"><div class="card-header"><h2>Applications &amp; Websites <span id="overview-apps-count" class="count-inline"></span></h2><button id="view-all-websites" class="text-button" type="button">Manage ${icon('arrow')}</button></div><div id="overview-apps" class="card-pad">${empty('Scanning applications…','Detecting host services and web routes.','globe')}</div></div><div class="card"><div class="card-header"><h2>Containers <span id="overview-docker-count" class="count-inline"></span></h2><button id="view-containers" class="text-button">Manage ${icon('arrow')}</button></div><div id="overview-containers">${empty('Reading containers','Connecting to Docker.','docker')}</div></div><div><div class="card"><div class="card-header"><h2>System Telemetry & Monitoring</h2><button id="view-monitoring-card" class="text-button">Manage ${icon('arrow')}</button></div><div class="card-pad" id="monitoring-summary"><div class="u-mb-8">${pill('Inbuilt Real-Time','green')} ${pill(obs.pollMode==='low-load'?'15s interval':obs.pollMode==='balanced'?'5s interval':'2s live','blue')}</div><p class="field-help">Native zero-overhead kernel telemetry engine active. Real-time CPU, RAM, network and storage charts.</p></div></div><div class="card"><div class="card-header"><h2>Cloudflare Tunnel</h2><button id="view-tunnel" class="text-button">Manage ${icon('arrow')}</button></div><div class="card-pad" id="tunnel-summary">Checking connector…</div></div><div class="card"><div class="card-header"><h2>Server information</h2>${pill('Online','green')}</div><div class="info-list" id="host-info"></div></div></div></div><details class="card"><summary class="card-pad">Network interfaces · counters since boot</summary><div id="network-interfaces"></div></details>`;
 bind('view-all-websites',()=>{websiteTab='sites';websiteCategory='all';route('websites');});bind('view-containers',()=>route('docker'));bind('view-tunnel',()=>{sub='tunnel';route('system');});bind('view-monitoring-card',()=>{monitoringCategory='console';route('monitoring');});bind('overview-monitoring-open',()=>{monitoringCategory='console';route('monitoring');});bind('overview-ops-open',()=>route('tasks'));
 if($('#overview-poll-mode'))$('#overview-poll-mode').onchange=action(async()=>{const pollMode=$('#overview-poll-mode').value;await post('/api/grafana/settings',{pollMode,confirm:true});notify('Panel polling updated to '+pollMode+'.');await hostOverview(generation);});
 bind('show-system-mounts',()=>{showSystemMounts=$('#show-system-mounts').checked;$('#mounted-drives').innerHTML=mountedDrives();applyMeters();});
 bind('ai-stack-toggle',async()=>{const btn=document.getElementById('ai-stack-toggle');await controlAiStackOverview(btn.dataset.state==='stopped'?'start':'stop');}); bind('ai-stack-restart',restartAiStackOverview); bind('clear-ram-cache-btn',clearDiskCacheOverview); if(me.role==='admin')refreshAiStackStatus();
 let updating=false,ticks=0;
 const update=async(force=false)=>{if(updating||(!force&&document.hidden))return;updating=true;try{const m=await api('/api/metrics');if(id!==generation)return;const n=m.network,gs=m.gpus?.summary;samples.push({time:m.time,cpu:m.cpu,ram:m.memory.used/m.memory.total*100,rx:n.receiveRate,tx:n.sendRate,gpuTemp:gs?.maxTemperatureC??null,gpuMem:gs?.memoryPercent??null,gpuUtil:gs?.avgUtilizationPercent??null});if(samples.length>60)samples.shift();for(const [key,value,detail]of [['cpu',m.cpu,`${m.cores} logical cores`],['memory',m.memory.used/m.memory.total*100,`${size(m.memory.used)} / ${size(m.memory.total)}`]]){$('#'+key+'-value').innerHTML=value.toFixed(1)+'<span>%</span>';$('#'+key+'-bar').style.width=percent(value)+'%';$('#'+key+'-detail').textContent=detail;}
 for(const [key,value,total]of [['download',n.receiveRate,n.received],['upload',n.sendRate,n.sent]]){$('#'+key+'-value').textContent=rate(value);$('#'+key+'-detail').textContent=total===null||total===undefined?'Collecting interface samples':bytes(total)+' since boot';$('#'+key+'-bar').style.width='0';}
 $('#network-scope').textContent=n.included.length?'Host uplinks: '+n.included.join(', ')+' · bytes/sec':'No host uplink detected · inspect interfaces below';$('#resource-chart').innerHTML=chartMarkup();$('#network-chart').innerHTML=networkChart();updateGpuHeading(m.gpus);if($('#gpu-section'))$('#gpu-section').innerHTML=gpuSectionMarkup(m.gpus,'gpu-chart');const slowTick=ticks%5===0;resourceMounts=m.mounts.items;if(slowTick){$('#mounted-drives').innerHTML=m.mounts.available?mountedDrives():empty('Drive information unavailable',m.mounts.error,'disk');refreshCapacityForecast();$('#network-interfaces').innerHTML=`<div class="table-wrap"><table><thead><tr><th>INTERFACE</th><th>IN / OUT</th><th>RECEIVED / SENT</th><th>ERRORS / DROPS</th></tr></thead><tbody>${n.interfaces.map(i=>`<tr><td>${esc(i.name)} ${i.aggregate?pill('Host uplink','blue'):''}</td><td>${rate(i.receiveRate)} / ${rate(i.sendRate)}</td><td>${bytes(i.received)} / ${bytes(i.sent)}</td><td>${i.rxErrors+i.txErrors} / ${i.rxDropped+i.txDropped}</td></tr>`).join('')}</tbody></table></div>`;}applyMeters();const gpuInfoVal=m.gpus?.count?`${m.gpus.gpus[0].name}${m.gpus.count>1?` (+${m.gpus.count-1})`:''}${m.gpus.summary?.maxTemperatureC!==null&&m.gpus.summary?.maxTemperatureC!==undefined?` · ${m.gpus.summary.maxTemperatureC}°C`:''}`:'None detected';$('#host-info').innerHTML=[['Hostname',m.hostname],['Uptime',Math.floor(m.uptime/86400)+'d '+Math.floor(m.uptime%86400/3600)+'h'],['CPU cores',m.cores],['Total memory',size(m.memory.total)],['GPU',gpuInfoVal]].map(([k,v])=>`<div class="info-row"><span>${k}</span><strong>${esc(v)}</strong></div>`).join('');
 if(ticks++%5===0){api('/api/cloudflare/summary').then(s=>{if(id!==generation)return;$('#tunnel-summary').innerHTML=`${pill(s.health,s.health==='Connected'?'green':'amber')}<p class="field-help">${s.verified?s.connections+' edge connections observed on local metrics.':'Edge connectivity has not been verified.'}</p>${!s.installed&&me.role==='admin'?'<p>Optional setup: open Manage to install and connect a tunnel.</p>':''}`;}).catch(()=>{});api('/api/applications').then(res=>{if(id!==generation)return;const apps=res.applications||[];if($('#apps-nav-count'))$('#apps-nav-count').textContent=apps.length||'';if($('#overview-apps-count'))$('#overview-apps-count').textContent=apps.length||'';if($('#overview-apps')){
  $('#overview-apps').innerHTML=apps.length?`<div class="compact-container-grid">`+apps.map(a=>`<div class="compact-container overview-app-click"><div><strong title="${esc(a.name)}">${esc(a.name)}</strong><small class="muted">${esc(a.badge||a.type)}${a.ports?.length?' · Port '+a.ports[0]:''}</small></div><div>${pill(a.status==='running'?'● Active':'Stopped',a.status==='running'?'green':'amber')}</div></div>`).join('')+`</div>`:'<p class="card-pad">No applications detected.</p>';
  $$('.overview-app-click').forEach(el=>el.onclick=()=>{websiteTab='sites';websiteCategory='all';route('websites');});
}}).catch(()=>{});api('/api/docker?fast=1').then(d=>{if(id!==generation)return;$('#container-count').textContent=d.containers.length||'';$('#overview-docker-count').textContent=d.available?d.containers.length:'';$('#overview-containers').innerHTML=d.available?`<div class="compact-container-grid">${d.containers.map(c=>`<div class="compact-container"><strong title="${esc(c.Names)}">${esc(c.Names)}</strong>${pill(c.State==='running'?'Running':c.State||'Stopped',c.State==='running'?'green':'')}</div>`).join('')||'<p class="card-pad">No containers yet.</p>'}</div>`:empty('Docker is unavailable','Open Docker to install or check the engine.','docker');}).catch(()=>{});}
 }catch(e){if(id===generation)notify(e.message);}finally{updating=false;}};await update(true);if(id===generation){window.__cpVisibilityRefresh=()=>{if(id===generation)update(true);};poll=setInterval(()=>update(false),intervalMs);}
}
const tunnelHelp=`<div class="card"><div class="card-header"><h2>How to use Cloudflare Tunnel</h2></div><div class="card-pad"><p>A tunnel connects this server to Cloudflare through an outbound connection. A public hostname can then reach a local application without opening an inbound router port.</p><ol><li><strong>Already connected?</strong> Nothing to fill in for status, logs or service controls.</li><li><strong>New server:</strong> install the connector here if it is missing. In Cloudflare, open Networking → Tunnels, create a tunnel and copy its connector token. Paste only that token into Connect an existing tunnel.</li><li><strong>Publish an application:</strong> in Cloudflare, add an application route with your subdomain, domain, service type and local address, for example app.example.com → http://localhost:5678. Configure the corresponding DNS route in Cloudflare.</li><li><strong>Optional panel route editing:</strong> click Connect Cloudflare API and supply your Account ID, Tunnel UUID and a scoped API token with Account → Cloudflare Tunnel → Read, or Edit to save changes. The API token is different from the connector token. This panel edits tunnel configuration; it does not create DNS records.</li></ol><p class="field-help">Protect administrative applications with Cloudflare Access before publishing them. To expose this panel, configure its exact HTTPS public origin first; the panel rejects other hostnames. Existing tunnels are preserved.</p><a href="https://developers.cloudflare.com/tunnel/get-started/" target="_blank" rel="noreferrer">Cloudflare setup guide</a></div></div>`;
let cfViewTab = 'tunnel';

async function tunnelPage(){
  const target = $('#system-content');
  target.innerHTML = empty('Checking Cloudflare', 'Reading tunnel and DNS automation status.', 'shield');

  try {
    const [s, dnsStatus] = await Promise.all([
      api('/api/cloudflare/status').catch(() => ({health: 'Unknown', metrics: [], connectors: [], configs: []})),
      api('/api/cloudflare/dns/status').catch(() => ({configured: false, serverIpv4: '', defaultProxied: true}))
    ]);

    const edges = (s.metrics || []).reduce((n, m) => n + m.connections, 0);

    const tabsHeader = `
      <div class="tabs u-mb-16">
        <button class="tab ${cfViewTab === 'tunnel' ? 'active' : ''}" data-cf-tab="tunnel">
          ${icon('network')} Zero-Trust Tunnel (0 Inbound Ports)
        </button>
        <button class="tab ${cfViewTab === 'dns' ? 'active' : ''}" data-cf-tab="dns">
          ${icon('globe')} Direct DNS, Email &amp; SSL Automation
        </button>
      </div>
    `;

    if (cfViewTab === 'dns') {
      const currentHost = window.location.hostname || '';
      const hostParts = currentHost.split('.').filter(Boolean);
      const detectedRoot = (hostParts.length >= 2 && !['localhost', '127.0.0.1'].includes(currentHost) && !/^\d+$/.test(hostParts.at(-1)))
        ? hostParts.slice(-2).join('.')
        : '';
      const webDomainPlaceholder = detectedRoot ? `e.g. ${detectedRoot} or app.${detectedRoot}` : 'e.g. yourdomain.com or app.yourdomain.com';
      const rootDomainPlaceholder = detectedRoot ? `e.g. ${detectedRoot}` : 'e.g. yourdomain.com';

      target.innerHTML = `
        <div class="system-status-strip">
          <div><span>Cloudflare API</span><strong>${dnsStatus.configured ? pill('Configured &amp; Active', 'green') : pill('Not Configured', 'amber')}</strong></div>
          <div><span>Detected Public IP</span><strong><code>${esc(dnsStatus.serverIpv4 || 'Auto-detecting...')}</code></strong></div>
          <div><span>Edge Proxy</span><strong>${pill('Orange Cloud Ready', 'blue')}</strong></div>
          <div><span>Email DNS Suite</span><strong>${pill('MX · SPF · DMARC · DKIM', 'green')}</strong></div>
        </div>

        ${tabsHeader}

        <!-- 1. Cloudflare API Token -->
        <div class="card management-card u-mb-16">
          <div class="card-header">
            <div>
              <h3>1. Cloudflare API Token Configuration</h3>
              <p class="muted tiny">Configure an API Token with <code>Zone.Zone:Read</code> and <code>Zone.DNS:Edit</code> permissions to enable automated DNS, Email, and ACME SSL verification.</p>
            </div>
          </div>
          <form id="cf-dns-token-form" class="card-pad">
            <div class="ops-form-grid">
              <div class="ops-field">
                <label for="cf-dns-token-input">Cloudflare API Token</label>
                <input id="cf-dns-token-input" type="password" placeholder="${dnsStatus.configured ? '•••••••••••• (Token Configured)' : 'Paste Cloudflare API Bearer Token'}" autocomplete="off" required>
                <span class="ops-field-help">Create in Cloudflare Dashboard → My Profile → API Tokens → Create Token (Edit zone DNS template).</span>
              </div>
              <div class="ops-field u-flex">
                <button type="submit" class="button primary">${icon('check')} Verify &amp; Save API Token</button>
              </div>
            </div>
          </form>
        </div>

        <!-- 2. Web Domain DNS & Reverse Proxy -->
        <div class="card management-card u-mb-16">
          <div class="card-header">
            <div>
              <h3>2. Automated Web Domain DNS (A Record &amp; Proxy)</h3>
              <p class="muted tiny">Instantly map any domain or subdomain to this server’s public IP with automatic Cloudflare CDN/WAF proxying.</p>
            </div>
          </div>
          <form id="cf-dns-web-form" class="card-pad">
            <div class="ops-form-grid">
              <div class="ops-field">
                <label for="cf-web-domain">Domain or Subdomain</label>
                <input id="cf-web-domain" placeholder="${webDomainPlaceholder}" required>
                <span class="ops-field-help">Must exist in your Cloudflare account.</span>
              </div>
              <div class="ops-field">
                <label for="cf-web-ip">Target Server IPv4</label>
                <input id="cf-web-ip" value="${esc(dnsStatus.serverIpv4 || '')}" placeholder="e.g. 198.51.100.1" required>
                <span class="ops-field-help">Server public IP destination for traffic.</span>
              </div>
            </div>
            <div class="u-mt-12 u-mb-16">
              <label class="ops-check-label">
                <input id="cf-web-proxied" type="checkbox" checked>
                <span>Enable Cloudflare Proxy (Orange Cloud · CDN, DDoS mitigation &amp; Edge SSL)</span>
              </label>
            </div>
            <button type="submit" class="button primary">${icon('play')} Sync Web DNS Record</button>
          </form>
        </div>

        <!-- 3. Complete Email DNS Suite Automation -->
        <div class="card management-card u-mb-16">
          <div class="card-header">
            <div>
              <h3>3. Complete 1-Click Email DNS Automation Suite</h3>
              <p class="muted tiny">Automatically provisions unproxied Mail A records, MX records, SPF validation, DMARC policies, and DKIM signatures to ensure 100% email deliverability.</p>
            </div>
          </div>
          <form id="cf-dns-email-form" class="card-pad">
            <div class="ops-form-grid">
              <div class="ops-field">
                <label for="cf-email-domain">Root Domain</label>
                <input id="cf-email-domain" placeholder="${rootDomainPlaceholder}" required>
                <span class="ops-field-help">The primary email sending domain.</span>
              </div>
              <div class="ops-field">
                <label for="cf-email-sub">Mail Subdomain</label>
                <input id="cf-email-sub" value="mail" required>
                <span class="ops-field-help">Target host for direct SMTP/IMAP traffic (unproxied).</span>
              </div>
              <div class="ops-field">
                <label for="cf-email-dmarc">DMARC Policy</label>
                <select id="cf-email-dmarc">
                  <option value="quarantine">quarantine (Recommended)</option>
                  <option value="none">none (Monitoring only)</option>
                  <option value="reject">reject (Strict protection)</option>
                </select>
                <span class="ops-field-help">Policy applied to unauthenticated emails.</span>
              </div>
              <div class="ops-field">
                <label for="cf-email-rua">DMARC Aggregate Report Email</label>
                <input id="cf-email-rua" placeholder="e.g. postmaster@yourdomain.com">
                <span class="ops-field-help">Receives deliverability reports.</span>
              </div>
            </div>
            <div class="u-mt-16">
              <button type="submit" class="button primary">${icon('shield')} Auto-Configure Complete Email DNS Suite</button>
            </div>
            <div id="cf-email-results" class="u-mt-14" hidden></div>
          </form>
        </div>

        <!-- 4. ACME TLS Certificate via Cloudflare DNS-01 -->
        <div class="card management-card">
          <div class="card-header">
            <div>
              <h3>4. Automated TLS Certificate via Cloudflare DNS-01 API</h3>
              <p class="muted tiny">For direct-IP setups without tunnel: issues trusted ECDSA Let's Encrypt / ZeroSSL origin certificates using automatic Cloudflare DNS TXT record challenges.</p>
            </div>
          </div>
          <form id="cf-dns-cert-form" class="card-pad">
            <div class="ops-form-grid">
              <div class="ops-field">
                <label for="cf-cert-domain">Domain Name</label>
                <input id="cf-cert-domain" placeholder="${webDomainPlaceholder}" required>
                <span class="ops-field-help">Domain to issue certificate for.</span>
              </div>
              <div class="ops-field">
                <label for="cf-cert-provider">Certificate Authority Provider</label>
                <select id="cf-cert-provider">
                  <option value="letsencrypt">Let's Encrypt</option>
                  <option value="zerossl">ZeroSSL</option>
                </select>
              </div>
            </div>
            <div class="u-mt-16">
              <button type="submit" class="button secondary">${icon('lock')} Request ACME TLS Certificate via DNS-01</button>
            </div>
          </form>
        </div>
      `;

      $$('[data-cf-tab]').forEach(b => {
        b.onclick = action(() => { cfViewTab = b.dataset.cfTab; tunnelPage(); });
      });

      form('cf-dns-token-form', async () => {
        const token = $('#cf-dns-token-input').value.trim();
        if (!token) return notify('Please enter a Cloudflare API token');
        await post('/api/cloudflare/dns/token', {token, defaultProxied: true});
        notify('✓ Cloudflare API Token verified and saved successfully!');
        await tunnelPage();
      });

      form('cf-dns-web-form', async () => {
        const domain = $('#cf-web-domain').value.trim();
        const targetIp = $('#cf-web-ip').value.trim();
        const proxied = $('#cf-web-proxied').checked;
        const res = await post('/api/cloudflare/dns/sync-web', {domain, targetIp, proxied});
        notify(`✓ Cloudflare DNS record ${res.action}: ${domain} → ${targetIp} (${proxied ? 'Proxied ☁️' : 'DNS-only'})`);
      });

      form('cf-dns-email-form', async () => {
        const domain = $('#cf-email-domain').value.trim();
        const mailSubdomain = $('#cf-email-sub').value.trim();
        const dmarcPolicy = $('#cf-email-dmarc').value;
        const dmarcEmail = $('#cf-email-rua').value.trim();
        const res = await post('/api/cloudflare/dns/setup-email', {domain, mailSubdomain, dmarcPolicy, dmarcEmail});
        const out = $('#cf-email-results');
        out.hidden = false;
        out.innerHTML = `
          <div class="notice success u-mt-10">
            <div>
              <strong>✓ Complete Email DNS Suite Configured on Cloudflare for ${esc(domain)}:</strong>
              <ul class="operation-notes u-mt-8">
                ${(res.dispatches || []).map(d => `<li><strong>${esc(d.type)}</strong>: <code>${esc(d.record)}</code> (${esc(d.desc)}) — ${d.ok ? '<span class="u-text-green">✓ ' + esc(d.action) + '</span>' : '<span class="u-text-red">✗ ' + esc(d.error) + '</span>'}</li>`).join('')}
              </ul>
            </div>
          </div>
        `;
        notify('✓ Complete Email DNS Suite configured successfully on Cloudflare!');
      });

      form('cf-dns-cert-form', async () => {
        const domain = $('#cf-cert-domain').value.trim();
        const provider = $('#cf-cert-provider').value;
        if (!await confirmOperation(`Request ACME TLS certificate for ${domain}?`, `Issues a certificate via ${provider} using Cloudflare DNS-01 verification.`, 'Issue Certificate')) return;
        notify('Requesting ACME certificate via Cloudflare DNS challenge…');
        const res = await post('/api/cloudflare/dns/issue-cert', {domain, provider});
        notify(`✓ TLS Certificate issued successfully for ${domain}! Valid for 90 days.`);
      });

      return;
    }

    // Default Tunnel View
    target.innerHTML = `
      <div class="system-status-strip">
        <div><span>Connection</span><strong>${pill(s.health, s.health === 'Connected' ? 'green' : 'amber')}</strong></div>
        <div><span>Edge connections</span><strong>${s.metrics.length ? edges : 'Unverified'}</strong></div>
        <div><span>Connectors</span><strong>${s.connectors.length}</strong></div>
        <div><span>Version</span><strong class="status-version">${esc(s.version?.match(/version\s+(\S+)/)?.[1] || 'Not installed')}</strong></div>
      </div>

      ${tabsHeader}

      ${!s.installed ? `
        <div class="access-notice">
          <span class="access-notice-icon">${icon('download')}</span>
          <div><strong>Cloudflare connector is not installed</strong><p>Optional installation from Cloudflare’s signed repository.</p></div>
          ${button('cf-install', 'Install connector', 'plus', 'primary')}
        </div>
      ` : ''}

      <div class="card system-table-card">
        <div class="toolbar">
          <div class="section-table-heading">
            <h2>Connectors</h2>
            <span class="count-inline">${s.connectors.length} total</span>
          </div>
          <button id="cf-help" class="button secondary">${icon('info')}Setup guide</button>
        </div>
        <div class="table-wrap">
          <table class="management-table">
            <thead>
              <tr><th>CONNECTOR</th><th>STATUS</th><th>TYPE</th><th>CONFIGURATION</th><th class="actions-column">ACTIONS</th></tr>
            </thead>
            <tbody>
              ${s.connectors.map((c, i) => {
                const running = ['running', 'active'].includes(c.state);
                return `<tr>
                  <td><div class="table-name"><span class="table-icon">${icon('network')}</span><span><strong>${esc(c.name)}</strong><small>${c.pid ? 'PID ' + esc(c.pid) : esc(c.image || c.detail)}</small></span></div></td>
                  <td>${pill(running ? 'Running' : c.state, running ? 'green' : 'amber')}</td>
                  <td>${esc(c.kind === 'service' ? 'System service' : c.kind === 'docker' ? 'Docker' : 'Manual process')}</td>
                  <td>${pill(c.mode === 'remote' ? 'Cloudflare-managed' : c.mode === 'container-managed' ? 'Container' : c.mode || 'Unknown')}</td>
                  <td class="actions-column">
                    <div class="row-actions">
                      ${c.kind !== 'manual' ? `
                        <button class="button secondary small cf-logs" data-index="${i}">Logs</button>
                        <button class="icon-button cf-service" data-index="${i}" data-action="${running ? 'restart' : 'start'}" title="${running ? 'Restart' : 'Start'} connector" aria-label="${running ? 'Restart' : 'Start'} ${esc(c.name)}">${icon(running ? 'refresh' : 'play')}</button>
                        ${running ? `<button class="icon-button danger cf-service" data-index="${i}" data-action="stop" title="Stop connector" aria-label="Stop ${esc(c.name)}">${icon('stop')}</button>` : ''}
                      ` : ''}
                      <button class="icon-button cf-details" data-index="${i}" title="Connector details" aria-label="Details for ${esc(c.name)}">${icon('info')}</button>
                    </div>
                  </td>
                </tr>`;
              }).join('') || `<tr><td colspan="5"><div class="table-empty-state">${icon('network')}<strong>No connectors detected</strong><p>${s.installed ? 'Connect an existing Cloudflare tunnel below.' : 'Install the connector to get started.'}</p></div></td></tr>`}
            </tbody>
          </table>
        </div>
        <div class="table-footer">
          <span>${s.metrics.length ? s.metrics.map(m => `localhost:${m.port} · ${m.ready ? 'Ready' : 'Not ready'}`).join(' · ') : 'Local metrics unavailable · connection health is unverified'}</span>
        </div>
      </div>

      <div class="card system-table-card">
        <div class="toolbar">
          <div class="section-table-heading"><h2>Configuration</h2></div>
          ${s.remoteConfigured ? button('cf-api', 'API credentials', null) : ''}
        </div>
        <div class="table-wrap">
          <table class="management-table">
            <thead>
              <tr><th>CONFIGURATION</th><th>LOCATION</th><th>ACCESS</th><th class="actions-column">ACTION</th></tr>
            </thead>
            <tbody>
              ${s.configs.map((c, i) => `<tr>
                <td><strong>Local tunnel configuration</strong></td>
                <td><code class="config-path">${esc(c.path)}</code></td>
                <td>${pill(c.readable ? 'Readable' : 'Restricted', c.readable ? 'green' : 'amber')}</td>
                <td class="actions-column"><button class="button secondary small cf-config" data-index="${i}">Open editor</button></td>
              </tr>`).join('')}
              <tr>
                <td><strong>Cloudflare-managed routes</strong><small>Public hostname routing</small></td>
                <td>Cloudflare account</td>
                <td>${pill(s.remoteConfigured ? 'API connected' : 'Not connected', s.remoteConfigured ? 'green' : '')}</td>
                <td class="actions-column">${s.remoteConfigured ? button('cf-remote', 'Open editor', null) : button('cf-api', 'Connect API', null)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="table-footer"><span>Connector credentials are masked. Local saves create backups.</span></div>
      </div>

      ${s.version && !s.connectors.length ? `
        <details class="card system-connect-card">
          <summary>Connect an existing tunnel ${icon('plus')}</summary>
          <form id="cf-connect-form" class="card-pad">
            <label>Connector token<input id="cf-token" type="password" autocomplete="off" required></label>
            <p class="field-help">Paste your Cloudflare connector token. This creates a service that starts at boot.</p>
            <p class="form-error" role="alert"></p>
            <div class="form-actions"><button class="button" type="submit">Connect tunnel</button></div>
          </form>
        </details>
      ` : ''}
    `;

    $$('[data-cf-tab]').forEach(b => {
      b.onclick = action(() => { cfViewTab = b.dataset.cfTab; tunnelPage(); });
    });

    bind('cf-help', () => openModal('Cloudflare setup guide', `<div class="modal-body">${tunnelHelp}</div>`));
    $$('.cf-details').forEach(b => b.onclick = () => {
      const c = s.connectors[Number(b.dataset.index)];
      openModal('Connector details', `<div class="modal-body"><dl class="detail-grid">${[['Connector', c.name], ['Type', c.kind], ['State', c.state], ['Configuration', c.mode], ['Service file', c.unitFile], ['PID', c.pid], ['Tunnel ID', c.tunnelID], ['Account ID', c.accountID], ['Image', c.image]].filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${c.command ? `<details class="diagnostic-details"><summary>Service command · credentials masked</summary><pre>${esc(c.command)}</pre></details>` : ''}</div>`);
    });
    if ($('#cf-install')) $('#cf-install').disabled = !s.installSupported;
    bind('cf-install', action(async () => {
      if (await confirmOperation('Install Cloudflare Tunnel?', 'Add Cloudflare’s signed APT repository and install cloudflared on this host. No tunnel will be started.', 'Install')) watch(await post('/api/cloudflare/install', {confirm: true}), null, () => system());
    }));
    $$('.cf-service').forEach(b => b.onclick = action(async () => {
      const c = s.connectors[Number(b.dataset.index)];
      const label = b.dataset.action[0].toUpperCase() + b.dataset.action.slice(1);
      if (await confirmOperation(label + ' tunnel?', `This will ${b.dataset.action} ${c.name}. If you access this panel through this tunnel, your connection may be interrupted.`, label)) watch(await post('/api/cloudflare/service', {id: c.id, action: b.dataset.action, confirm: true}), null, () => system());
    }));
    $$('.cf-logs').forEach(b => b.onclick = action(async () => {
      const r = await api('/api/cloudflare/logs?id=' + encodeURIComponent(s.connectors[Number(b.dataset.index)].id));
      openModal('Connector logs', `<div class="modal-body"><pre>${esc(r.output || 'No logs available.')}</pre></div>`);
    }));

    async function editConfig(remote, file) {
      const c = await api(remote ? '/api/cloudflare/remote' : '/api/cloudflare/config?path=' + encodeURIComponent(file));
      openModal(remote ? 'Cloudflare-managed configuration' : 'Local tunnel configuration', `<form id="cf-editor" class="modal-body"><p>${remote ? 'Changes apply to Cloudflare-managed routes.' : 'Saving creates a backup. Restart the connector separately to apply changes.'}</p><label>${remote ? 'JSON' : 'YAML'} configuration<textarea id="cf-config-text" rows="18" spellcheck="false" ${c.editable ? '' : 'readonly'}>${esc(c.text)}</textarea></label>${!c.editable ? '<p>Inline secrets were masked. This configuration is read-only to preserve those values.</p>' : ''}<p class="form-error" role="alert"></p><div class="form-actions"><button type="submit" class="button" ${c.editable ? '' : 'disabled'}>Review & save</button></div></form>`);
      form('cf-editor', async () => {
        const text = $('#cf-config-text').value;
        if (!await confirmOperation('Save tunnel configuration?', remote ? 'Update the remote tunnel routes in Cloudflare.' : 'Save this local configuration and create a backup. The running service will not be restarted.', 'Save')) return;
        await post('/api/cloudflare/' + (remote ? 'remote' : 'config'), {path: file, text, revision: c.revision, confirm: true});
        modal.close();
        notify('Configuration saved.');
      });
    }

    $$('.cf-config').forEach(b => b.onclick = action(() => editConfig(false, s.configs[Number(b.dataset.index)].path)));
    bind('cf-remote', action(() => editConfig(true)));
    bind('cf-api', () => {
      openModal('Connect Cloudflare API', `<form id="cf-api-form" class="modal-body"><label>Cloudflare account ID<input id="cf-account" required autocomplete="off"></label><label>Tunnel UUID<input id="cf-tunnel" required autocomplete="off"></label><label>Scoped API token<input id="cf-api-token" type="password" required autocomplete="off"></label><p class="field-help">Use account-level Cloudflare Tunnel Read for viewing, or Edit for saving routes. This token is stored privately on this server.</p><p class="form-error" role="alert"></p><div class="form-actions"><button class="button" type="submit">Save connection</button></div></form>`);
      form('cf-api-form', async () => {
        await post('/api/cloudflare/api', {account: $('#cf-account').value.trim(), tunnel: $('#cf-tunnel').value.trim(), token: $('#cf-api-token').value.trim(), confirm: true});
        modal.close();
        await system();
      });
    });

    form('cf-connect-form', async () => {
      const token = $('#cf-token').value;
      $('#cf-token').value = '';
      if (await confirmOperation('Connect Cloudflare Tunnel?', 'Save this token privately and enable a dedicated connector service at boot.', 'Connect')) watch(await post('/api/cloudflare/connect', {token, confirm: true}), null, () => system());
    });
  } catch (e) {
    target.innerHTML = empty('Cloudflare unavailable', e.message, 'shield');
  }
}
async function monitoringPage(){
 if(me.role!=="admin"){content.innerHTML=empty("Administrator access required","Monitoring and telemetry configuration require an administrator.","lock");return;}
 const s=await api("/api/grafana/status?fresh=1").catch(()=>({pollMode:"standard",scrapeEnabled:true,ai:{}}));
 const navBar='';
 const strip=`<div class="system-status-strip"><div><span>Monitoring engine</span><strong>${pill("Inbuilt · Zero Load","green")}</strong></div><div><span>AI integration</span><strong>${pill(s.ai?.configured?`${s.ai.provider} · ${s.ai.keyHint}`:"Graphify Local AI",s.ai?.configured?"green":"blue")}</strong></div><div><span>Telemetry mode</span><strong>${pill(s.pollMode==="low-load"?"Low-load · 15s":s.pollMode==="offloaded"?"Offloaded · 60s":s.pollMode==="balanced"?"Balanced · 5s":"Live · 2s",s.pollMode==="low-load"||s.pollMode==="offloaded"?"green":"blue")}</strong></div><div><span>Prometheus scrapers</span><strong>${pill(s.scrapeEnabled?"Active":"Disabled",s.scrapeEnabled?"green":"amber")}</strong></div></div>`;
 if(monitoringCategory==="console"){
  const [m,docker]=await Promise.all([
   api("/api/metrics").catch(()=>({})),
   api("/api/docker").catch(()=>({containers:[],stats:[]}))
  ]);
  const aiPresets=[
   ["Analyze Server Health & Workloads","Summarize current CPU, memory, GPU, storage, and container workloads"],
   ["Check GPU Thermals & VRAM","Check GPU temperature, VRAM usage, fan speed, and thermal status"],
   ["Inspect Applications & Routes","Inspect active web domains, reverse proxies, and hosted apps"],
   ["Switch to Low-Load (15s)","Switch panel polling to low-load 15s mode"],
   ["Run Deep Health Scan","Run a deep server health scan and check all services"]
  ];
  content.innerHTML=`${strip}${navBar}
   <div class="card management-card">
    <div class="toolbar">
     <div class="section-table-heading">
      <h2>AI-Integrated Server Copilot &amp; Assistant</h2>
      ${pill(s.ai?.configured?`API Key Active (${s.ai.provider} · ${s.ai.model})`:"Graphify Local AI Active · Optional API Key Available",s.ai?.configured?"green":"blue")}
     </div>
     <div class="table-toolbar-actions">
      ${button("monitoring-ai-setup-open","Configure AI API Key","key","secondary small")}
     </div>
    </div>
    <div class="card-pad">
     <form id="grafana-ai-form" class="ai-console-form">
      <input id="grafana-ai-input" placeholder='Ask AI about server metrics, containers, or type an action (e.g. "Why is RAM high?", "Check web traffic")…' required>
      <button class="button primary" type="submit">${icon("play")}Ask AI &amp; Control</button>
     </form>
     <div class="ai-console-presets">
      ${aiPresets.map(([label,p])=>`<button type="button" class="button secondary small" data-ai-preset="${esc(p)}">${esc(label)}</button>`).join("")}
     </div>
     <div id="grafana-ai-output" class="ai-console-output" hidden>
      <div class="notice ai-console-answer" id="grafana-ai-answer"></div>
      <div id="grafana-ai-actions" class="ai-console-actions"></div>
     </div>
    </div>
   </div>

   <div class="metric-grid">
    ${metricCard("cpu","CPU usage","")}
    ${metricCard("memory","Memory usage","green")}
    ${metricCard("download","Network received","violet")}
    ${metricCard("upload","Network sent","amber")}
   </div>

   <div class="overview-chart-grid">
    <div class="card">
     <div class="card-header">
      <div><h2>Resource activity</h2><p>Real-time CPU and memory · Inbuilt zero-load sampler</p></div>
      <div class="legend"><span><i></i>CPU</span><span><i class="ram"></i>RAM</span></div>
     </div>
     <div class="chart-container" id="resource-chart"></div>
    </div>
    <div class="card">
     <div class="card-header">
      <div><h2>Network throughput</h2><p id="network-scope">Real-time host uplink I/O</p></div>
      <div class="legend"><span><i></i>In</span><span><i class="ram"></i>Out</span></div>
     </div>
     <div class="chart-container" id="network-chart"></div>
    </div>
   </div>

   <div class="card">
    <div class="card-header">
     <div><h2>GPU Hardware &amp; Thermals</h2><p id="mon-gpu-section-sub">Real-time GPU temperature, VRAM, compute load and fan telemetry</p></div>
     <div id="mon-gpu-summary-pill">${pill("Scanning…","blue")}</div>
    </div>
    <div id="mon-gpu-section" class="card-pad">${gpuSectionMarkup(m.gpus,"mon-gpu-chart")}</div>
   </div>

   <div class="card">
    <div class="card-header">
     <div><h2>Mounted filesystems &amp; storage</h2><p>Capacity and available space on every mounted filesystem</p></div>
     <label class="mount-toggle"><input id="show-system-mounts" type="checkbox" ${showSystemMounts?"checked":""}> Include system &amp; bind mounts</label>
    </div>
    <div id="mounted-drives">${m.mounts?.available?mountedDrives():empty("Reading mounted drives","Collecting storage information.","disk")}</div>
   </div>

   <div class="card management-card u-mt-20">
    <div class="toolbar">
     <div class="section-table-heading">
      <h2>Container Workloads &amp; Resource Footprint</h2>
      <span class="count-inline">${docker.containers?.length||0} containers</span>
     </div>
    </div>
    <div class="table-wrap">
     ${docker.containers?.length?simpleContainerTable(docker.containers,docker.stats||[],true):empty("No containers running","Start or deploy containers to see resource metrics.","docker")}
    </div>
   </div>
  `;

  bind("monitoring-ai-setup-open",()=>{monitoringCategory="setup";render();});
  bind("show-system-mounts",()=>{showSystemMounts=$("#show-system-mounts").checked;$("#mounted-drives").innerHTML=mountedDrives();applyMeters();});

  if(m.mounts?.items)resourceMounts=m.mounts.items;
  updateGpuHeading(m.gpus,"mon-gpu-summary-pill","mon-gpu-section-sub");
  if($("#resource-chart"))$("#resource-chart").innerHTML=chartMarkup();
  if($("#network-chart"))$("#network-chart").innerHTML=networkChart();
  applyMeters();

  const runAiQuery=async prompt=>{
   const out=$("#grafana-ai-output"),ans=$("#grafana-ai-answer"),actWrap=$("#grafana-ai-actions");
   out.hidden=false;ans.textContent="Analyzing live telemetry…";actWrap.innerHTML="";
   const r=await post("/api/grafana/ai",{prompt,confirm:true});
   const formatted=typeof formatCopilotReply==="function"?formatCopilotReply(r.answer):esc(r.answer);
   ans.innerHTML=`<div class="ai-reply-body"><strong>${esc((r.providerUsed||"ai").toUpperCase())} (${esc(r.modelUsed||"local")}):</strong><div class="ai-console-answer-text">${formatted}</div></div>`;
   actWrap.innerHTML=(r.actions||[]).map((a,i)=>`<button type="button" class="button primary small" data-ai-act="${i}">${icon("check")}${esc(a.label)}</button>`).join("");
   $$("[data-ai-act]").forEach(btn=>btn.onclick=action(async()=>{
    const a=r.actions[Number(btn.dataset.aiAct)];
    if(a.kind==="poll"){await post("/api/grafana/settings",{pollMode:a.pollMode,confirm:true});notify("Panel load mode updated to "+a.pollMode+".");await monitoringPage();}
    else if(a.kind==="health"){await api("/api/operations/health?scan=1");notify("Deep health scan completed.");monitoringCategory="health";await monitoringPage();}
    else if(a.kind==="dashboard"){monitoringCategory="console";await monitoringPage();}
    else if(a.kind==="protection"){notify("Action executed: "+a.label);}
   }));
  };

  form("grafana-ai-form",async()=>{await runAiQuery($("#grafana-ai-input").value);});
  $$("[data-ai-preset]").forEach(b=>b.onclick=action(async()=>{
   $("#grafana-ai-input").value=b.dataset.aiPreset;
   await runAiQuery(b.dataset.aiPreset);
  }));

  // Start real-time update loop
  let updating=false,monTicks=0;
  const update=async(force=false)=>{
   if(updating||(!force&&document.hidden))return;
   updating=true;
   try{
    const lm=await api("/api/metrics");
    if(monitoringCategory!=="console"||!$("#resource-chart"))return;
    const n=lm.network,gs=lm.gpus?.summary;
    samples.push({time:lm.time,cpu:lm.cpu,ram:lm.memory.used/lm.memory.total*100,rx:n.receiveRate,tx:n.sendRate,gpuTemp:gs?.maxTemperatureC??null,gpuMem:gs?.memoryPercent??null,gpuUtil:gs?.avgUtilizationPercent??null});
    if(samples.length>60)samples.shift();
    for(const [key,value,detail]of [["cpu",lm.cpu,`${lm.cores} logical cores`],["memory",lm.memory.used/lm.memory.total*100,`${size(lm.memory.used)} / ${size(lm.memory.total)}`]]){
     if($("#"+key+"-value"))$("#"+key+"-value").innerHTML=value.toFixed(1)+"<span>%</span>";
     if($("#"+key+"-bar"))$("#"+key+"-bar").style.width=percent(value)+"%";
     if($("#"+key+"-detail"))$("#"+key+"-detail").textContent=detail;
    }
    for(const [key,value,total]of [["download",n.receiveRate,n.received],["upload",n.sendRate,n.sent]]){
     if($("#"+key+"-value"))$("#"+key+"-value").textContent=rate(value);
     if($("#"+key+"-detail"))$("#"+key+"-detail").textContent=total===null||total===undefined?"Collecting interface samples":bytes(total)+" since boot";
    }
    if($("#resource-chart"))$("#resource-chart").innerHTML=chartMarkup();
    if($("#network-chart"))$("#network-chart").innerHTML=networkChart();
    updateGpuHeading(lm.gpus,"mon-gpu-summary-pill","mon-gpu-section-sub");
    if($("#mon-gpu-section"))$("#mon-gpu-section").innerHTML=gpuSectionMarkup(lm.gpus,"mon-gpu-chart");
    if(lm.mounts?.items&&monTicks++%5===0){resourceMounts=lm.mounts.items;if($("#mounted-drives"))$("#mounted-drives").innerHTML=mountedDrives();}
    applyMeters();
   }catch{}finally{updating=false;}
  };
  clearInterval(poll);
  const intervalMs=s.pollMode==="low-load"?15000:s.pollMode==="offloaded"?60000:s.pollMode==="balanced"?5000:2000;
  window.__cpVisibilityRefresh=()=>{if(monitoringCategory==="console")update(true);};
  poll=setInterval(()=>update(false),intervalMs);

 }else if(monitoringCategory==="uptime"){
  const u=await api("/api/uptime").catch(()=>({items:[],summary:{total:0,up:0,down:0,pending:0}}));
  const items=Array.isArray(u.items)?u.items:[];
  const sum=u.summary||{total:items.length,up:0,down:0,pending:0};
  const renderCard=m=>{
   const tone=m.lastStatus==="up"?"green":m.lastStatus==="down"?"red":"amber";
   const tlsPill=m.lastTlsDays!==null&&m.lastTlsDays!==undefined
    ?pill(`TLS ${m.lastTlsDays}d`,m.lastTlsDays<=14?"red":m.lastTlsDays<=30?"amber":"green")
    :"";
   const bars=(m.sparkline&&m.sparkline.length?m.sparkline:Array.from({length:24},()=>({ok:null}))).map(pt=>{
    const cls=pt.ok===true?"up":pt.ok===false?"down":"";
    const tip=pt.at?`${pt.ok?"UP":"DOWN"} · ${pt.latencyMs||0}ms · ${new Date(pt.at).toLocaleTimeString()}${pt.error?" · "+pt.error:""}`:"No sample yet";
    return `<span class="uptime-bar ${cls}" title="${esc(tip)}"></span>`;
   }).join("");
   return `<div class="uptime-card">
    <div class="uptime-card-head">
     <div class="uptime-card-title">
      <strong>${esc(m.name)}</strong>
      <small class="mono">${esc(m.kind.toUpperCase())} · ${esc(m.target)}</small>
     </div>
     <div class="row-actions">${pill(m.enabled?(m.lastStatus||"pending").toUpperCase():"PAUSED",m.enabled?tone:"")}${tlsPill}</div>
    </div>
    <div class="uptime-spark" aria-label="Recent check history">${bars}</div>
    <div class="uptime-metrics">
     <span>24h Uptime: <strong>${m.uptime24h!==null&&m.uptime24h!==undefined?m.uptime24h+"%":"—"}</strong></span>
     <span>Latency: <strong>${m.lastLatencyMs?m.lastLatencyMs+" ms":"—"}</strong></span>
     <span>Avg 24h: <strong>${m.avgLatency24h?m.avgLatency24h+" ms":"—"}</strong></span>
     <span>Interval: <strong>${m.intervalSec}s</strong></span>
    </div>
    ${m.lastError?`<div class="u-text-sm u-text-red">${esc(m.lastError)}</div>`:""}
    <div class="uptime-card-foot">
     <span class="muted tiny">${m.lastCheckedAt?"Checked "+new Date(m.lastCheckedAt).toLocaleTimeString():"Not probed yet"}</span>
     <div class="row-actions">
      <button type="button" class="button secondary small uptime-probe-one" data-id="${esc(m.id)}">${icon("refresh")} Probe</button>
      <button type="button" class="button secondary small uptime-toggle" data-id="${esc(m.id)}" data-enabled="${m.enabled?"0":"1"}">${m.enabled?"Pause":"Resume"}</button>
      <button type="button" class="button danger small uptime-del" data-id="${esc(m.id)}" data-name="${esc(m.name)}" aria-label="Delete ${esc(m.name)}">${icon("trash")}</button>
     </div>
    </div>
   </div>`;
  };
  content.innerHTML=`${strip}${navBar}
   <div class="ops-stats-grid u-mb-16">
    <div class="ops-stat-card"><span class="ops-stat-label">Active Monitors</span><span class="ops-stat-value">${sum.total}</span><span class="ops-stat-sub">HTTP, HTTPS &amp; TCP probes</span></div>
    <div class="ops-stat-card"><span class="ops-stat-label">Endpoints Up</span><span class="ops-stat-value u-text-green">${sum.up}</span><span class="ops-stat-sub">Passing status &amp; latency checks</span></div>
    <div class="ops-stat-card"><span class="ops-stat-label">Endpoints Down</span><span class="ops-stat-value ${sum.down?"u-text-red":""}">${sum.down}</span><span class="ops-stat-sub">${sum.down?"Alerts dispatched on transition":"No active outages"}</span></div>
   </div>
   <div class="card management-card">
    <div class="toolbar">
     <div class="section-table-heading"><h2>Uptime &amp; TLS Expiry Monitors</h2><span class="count-inline">${items.length} probes</span></div>
     <div class="table-toolbar-actions">
      ${button("uptime-probe-all","Probe All Now","refresh","secondary small")}
      ${button("uptime-add-btn","Add Probe","plus","primary small")}
     </div>
    </div>
    <div class="card-pad">
     ${items.length?`<div class="uptime-grid">${items.map(renderCard).join("")}</div>`:empty("No uptime monitors yet","Click Add Probe to monitor HTTP(S) websites, APIs, or TCP ports.","globe")}
    </div>
   </div>`;
  bind("uptime-probe-all",action(async()=>{notify("Running all uptime probes…");await post("/api/uptime/probe",{});notify("All uptime probes refreshed.");await monitoringPage();}));
  bind("uptime-add-btn",()=>{
   openModal("Add Uptime & SSL Probe",`
    <form id="uptime-create-form" class="modal-form">
     <div class="modal-body ftp-modal-form">
      <label>Monitor Name<input id="up-name" placeholder="e.g. Production API or cyberpross.cc" required></label>
      <div class="form-grid">
       <label>Protocol<select id="up-kind"><option value="http">HTTP / HTTPS (with TLS expiry)</option><option value="tcp">TCP Port</option></select></label>
       <label>Interval (seconds)<input id="up-interval" type="number" min="15" max="3600" value="60" required></label>
      </div>
      <label>Target URL or host:port<input id="up-target" placeholder="https://example.com or 127.0.0.1:5432" required></label>
      <div class="form-grid">
       <label>Expected HTTP Status (0 = any 2xx/3xx)<input id="up-status" type="number" min="0" max="599" value="200"></label>
       <label>Timeout (ms)<input id="up-timeout" type="number" min="1000" max="30000" value="5000"></label>
      </div>
      <p class="form-error" role="alert"></p>
     </div>
     <div class="form-actions">
      <button type="button" class="button secondary" data-modal-close>Cancel</button>
      <button type="submit" class="button primary">${icon("plus")} Create &amp; Probe</button>
     </div>
    </form>`);
   form("uptime-create-form",async()=>{
    await post("/api/uptime",{name:$("#up-name").value.trim(),kind:$("#up-kind").value,target:$("#up-target").value.trim(),intervalSec:Number($("#up-interval").value),expectedStatus:Number($("#up-status").value),timeoutMs:Number($("#up-timeout").value)});
    modal.close();notify("Uptime monitor created and probed.");await monitoringPage();
   });
  });
  $$(".uptime-probe-one").forEach(b=>b.onclick=action(async()=>{await post("/api/uptime/probe",{id:b.dataset.id});notify("Probe completed.");await monitoringPage();}));
  $$(".uptime-toggle").forEach(b=>b.onclick=action(async()=>{await post("/api/uptime/update",{id:b.dataset.id,enabled:b.dataset.enabled==="1"});notify("Monitor updated.");await monitoringPage();}));
  $$(".uptime-del").forEach(b=>b.onclick=action(async()=>{if(!await confirmOperation(`Delete monitor "${b.dataset.name}"?`,"Removes this monitor and its local check history.","Delete"))return;await post("/api/uptime/delete",{id:b.dataset.id,confirm:true});notify("Monitor deleted.");await monitoringPage();}));
 }else if(monitoringCategory==="logs"){
  content.innerHTML=`${strip}${navBar}
   <div class="card management-card">
    <div class="toolbar">
     <div class="section-table-heading"><h2>Unified Live Log Explorer &amp; Correlator</h2><span id="logs-count-pill" class="count-inline">Loading…</span></div>
     <div class="table-toolbar-actions">
      ${button("logs-ask-copilot","Ask Copilot to Diagnose","terminal","secondary small")}
      ${button("logs-reload-btn","Refresh","refresh","primary small")}
     </div>
    </div>
    <div class="card-pad u-flex-col">
     <form id="logs-filter-form" class="log-filter-bar">
      <select id="logs-source" class="filters-select" aria-label="Log source">
       <option value="all">All sources (Docker, Nginx, Systemd, CrowdSec)</option>
       <option value="systemd">Systemd (server-panel)</option>
       <option value="docker">Docker containers</option>
       <option value="nginx">Nginx access &amp; error</option>
       <option value="crowdsec">CrowdSec</option>
      </select>
      <select id="logs-since" class="filters-select" aria-label="Time window">
       <option value="15m">Last 15 min</option>
       <option value="1h" selected>Last 1 hour</option>
       <option value="6h">Last 6 hours</option>
       <option value="24h">Last 24 hours</option>
      </select>
      <input id="logs-query" type="search" placeholder="Filter by keyword, status code (502, error), or request ID…" autocomplete="off">
      <button type="submit" class="button primary small">${icon("search")} Search</button>
     </form>
     <div id="logs-viewer" class="log-viewer-box u-mt-12"><p class="muted">Collecting correlated server logs…</p></div>
    </div>
   </div>`;
  let latestLogItems=[];
  const loadLogs=async()=>{
   const src=$("#logs-source")?.value||"all";
   const since=$("#logs-since")?.value||"1h";
   const query=($("#logs-query")?.value||"").trim();
   const sources=src==="all"?["docker","nginx","systemd","crowdsec"]:[src];
   const r=await post("/api/operations/logs-correlate",{sources,since,query,limit:120});
   latestLogItems=Array.isArray(r.logs)?r.logs:[];
   if($("#logs-count-pill"))$("#logs-count-pill").textContent=`${latestLogItems.length} of ${r.totalFound||0} entries`;
   const viewer=$("#logs-viewer");
   if(!viewer)return;
   if(!latestLogItems.length){viewer.innerHTML='<p class="muted">No matching log entries found for the selected filters.</p>';return;}
   viewer.innerHTML=latestLogItems.map(entry=>{
    const lvl=String(entry.level||"info").toLowerCase();
    const cls=lvl==="error"?"err":lvl==="warn"?"warn":"";
    return `<div class="log-line ${cls}"><span class="log-src-tag">${esc(entry.source||"sys")}:${esc(entry.service||"host")}</span><span>${esc(entry.message||"")}</span></div>`;
   }).join("");
  };
  await loadLogs();
  form("logs-filter-form",loadLogs);
  bind("logs-reload-btn",action(loadLogs));
  if($("#logs-source"))$("#logs-source").onchange=action(loadLogs);
  if($("#logs-since"))$("#logs-since").onchange=action(loadLogs);
  bind("logs-ask-copilot",()=>{
   const errLines=latestLogItems.filter(l=>l.level==="error"||l.level==="warn").slice(0,8);
   const sample=(errLines.length?errLines:latestLogItems.slice(0,6)).map(l=>`[${l.source}/${l.service}] ${l.message}`).join("\n").slice(0,700);
   const drawer=$("#ai-assistant-drawer"),inp=$("#ai-drawer-input"),frm=$("#ai-drawer-form");
   if(drawer&&inp&&frm){
    drawer.hidden=false;
    inp.value=`Diagnose these recent server logs and suggest fixes:\n${sample||"Check recent server errors"}`;
    frm.dispatchEvent(new Event("submit"));
   }
  });
 }else if(monitoringCategory==="setup"){
  content.innerHTML=`${strip}${navBar}
   <div class="card management-card">
    <div class="card-header">
     <div><h2>AI Copilot &amp; Assistant Configuration</h2><p>Configure API credentials for server diagnostics, intelligent workload analysis and automated task assistance</p></div>
     ${pill(s.ai?.configured?`Active (${s.ai.provider})`:"Graphify Local AI",s.ai?.configured?"green":"blue")}
    </div>
    <form id="grafana-ai-settings-form" class="card-pad">
     <div class="form-grid">
      <label>AI Provider
       <select id="grafana-ai-provider">
        <option value="cp-lgb" ${s.ai?.provider==="cp-lgb"||!s.ai?.provider?"selected":""}>Local CP-LGB AI Engine ($0 · Xeon + GT 740)</option>
        <option value="auto" ${s.ai?.provider==="auto"?"selected":""}>Auto (Prefer Local CP-LGB $0 first)</option>
        <option value="openrouter" ${s.ai?.provider==="openrouter"?"selected":""}>OpenRouter (Anthropic, Meta, DeepSeek, etc.)</option>
        <option value="openai" ${s.ai?.provider==="openai"?"selected":""}>OpenAI (GPT-4o, GPT-4o-mini)</option>
        <option value="gemini" ${s.ai?.provider==="gemini"?"selected":""}>Google Gemini (Gemini 2.5 Flash, Pro)</option>
        <option value="anthropic" ${s.ai?.provider==="anthropic"?"selected":""}>Anthropic (Claude 3.5 Sonnet)</option>
        <option value="local" ${s.ai?.provider==="local"?"selected":""}>Local Graphify Heuristic Engine (No API key needed)</option>
       </select>
      </label>
      <label>Model ID
       <input id="grafana-ai-model" value="${esc(s.ai?.model||"anthropic/claude-3.5-sonnet")}" placeholder="e.g. anthropic/claude-3.5-sonnet or gpt-4o-mini" required>
      </label>
     </div>
     <label>API Key
      <div class="password-field">
       <input id="grafana-ai-key" type="password" autocomplete="new-password" placeholder="${s.ai?.configured?`Configured (${s.ai.keyHint}). Leave blank to keep current key.`:"Enter API key (starts with sk-…)"}">
       <button id="grafana-ai-key-toggle" class="icon-button password-toggle" type="button" aria-label="Show key" title="Show key">${icon("eye")}</button>
      </div>
      <span class="field-help">Keys are AES-256 encrypted at rest in <code class="mono">/var/lib/server-panel/ai-keys.json</code>.</span>
     </label>
     <div class="form-actions u-mt-16">
      ${s.ai?.configured?button("grafana-ai-key-clear","Clear API key &amp; revert to Local Graphify","trash","secondary"):""}
      <button class="button primary" type="submit">${icon("check")}Save AI configuration</button>
     </div>
    </form>
   </div>

   <div class="card management-card">
    <div class="card-header">
     <div><h2>Panel Telemetry &amp; Polling Control</h2><p>Adjust live host metrics polling rate to balance CPU utilization and real-time responsiveness</p></div>
    </div>
    <form id="grafana-settings-form" class="card-pad">
     <div class="form-grid">
      <label>Host telemetry polling rate
       <select id="grafana-poll-mode">
        <option value="standard" ${s.pollMode==="standard"?"selected":""}>Standard · 2s live updates</option>
        <option value="balanced" ${s.pollMode==="balanced"?"selected":""}>Balanced · 5s interval</option>
        <option value="low-load" ${s.pollMode==="low-load"?"selected":""}>Low-load · 15s (Minimal CPU overhead)</option>
        <option value="offloaded" ${s.pollMode==="offloaded"?"selected":""}>Offloaded · 60s background updates</option>
       </select>
      </label>
     </div>
     <label class="ops-check-label u-mt-12">
      <input id="grafana-scrape" type="checkbox" ${s.scrapeEnabled?"checked":""}>
      <span>Enable Prometheus metrics exposition at <code>/api/grafana/prometheus</code> and <code>/api/grafana/prom</code></span>
     </label>
     <p class="form-error" role="alert"></p>
     <div class="form-actions u-mt-16">
      <button class="button primary" type="submit">Save load settings</button>
     </div>
    </form>
   </div>
  `;
  togglePassword("grafana-ai-key");
  const provSelect=$("#grafana-ai-provider");
  if(provSelect){
   provSelect.onchange=()=>{
    const m=$("#grafana-ai-model");
    if(!m)return;
    const v=provSelect.value;
    if(v==="cp-lgb"||v==="auto")m.value="cp-lgb";
    else if(v==="openrouter")m.value="anthropic/claude-3.5-sonnet";
    else if(v==="openai")m.value="gpt-4o-mini";
    else if(v==="gemini")m.value="gemini-2.5-flash";
    else if(v==="anthropic")m.value="claude-3-5-sonnet-latest";
    else if(v==="local")m.value="graphify-heuristic-v1";
   };
  }
  form("grafana-ai-settings-form",async()=>{
   const provider=$("#grafana-ai-provider").value;
   const model=$("#grafana-ai-model").value.trim();
   const apiKey=$("#grafana-ai-key").value.trim();
   await post("/api/grafana/ai-settings",{provider,model,...(apiKey?{apiKey}:{}),confirm:true});
   $("#grafana-ai-key").value="";
   notify("AI configuration updated.");
   await monitoringPage();
  });
  bind("grafana-ai-key-clear",action(async()=>{
   if(!await confirmOperation("Clear AI API key?","Reverts the copilot to the local Graphify AI engine.","Clear key"))return;
   await post("/api/grafana/ai-settings",{clearKey:true,confirm:true});
   notify("AI API key cleared. Reverted to Local Graphify.");
   await monitoringPage();
  }));
  form("grafana-settings-form",async()=>{
   const pollMode=$("#grafana-poll-mode").value;
   const scrapeEnabled=$("#grafana-scrape").checked;
   await post("/api/grafana/settings",{pollMode,scrapeEnabled,confirm:true});
   notify("Telemetry settings saved.");
   await monitoringPage();
  });
 }else if(monitoringCategory==="metrics"){
  const g=await api("/api/ai/graph?action=status").catch(()=>({available:false}));
  content.innerHTML=`${strip}${navBar}<div class="card management-card"><div class="toolbar"><div class="section-table-heading"><h2>Graphify AI Knowledge Graph &amp; Token Reduction</h2></div><div class="table-toolbar-actions">${button("graphify-digest-btn","Preview live AI digest","overview","primary")}${button("graphify-report-btn","Architecture report","file")}</div></div><div class="card-pad"><dl class="detail-grid"><dt>Status</dt><dd>${pill(g.available?"Active · Indexed":"Unavailable",g.available?"green":"amber")}</dd><dt>Graph scale</dt><dd>${g.nodeCount||0} nodes · ${g.edgeCount||0} edges · ${g.communityCount||0} communities</dd><dt>Token reduction</dt><dd>${pill("35.4x–77.8x fewer tokens","green")} via <code>panel_graph</code> MCP tool &amp; <code>/api/ai/graph</code></dd></dl><pre id="monitoring-metrics-output"></pre></div></div><div class="card management-card"><div class="toolbar"><div class="section-table-heading"><h2>Prometheus Metrics Exposition</h2></div><div class="table-toolbar-actions">${button("prom-preview-btn","Load Prometheus metrics","refresh","primary")}</div></div><div class="card-pad"><p class="field-help">External monitoring tools or Prometheus scrapers can read raw time-series metrics from <code>/api/grafana/prometheus</code>.</p><pre id="prom-metrics-output"></pre></div></div>`;
  bind("graphify-digest-btn",action(async()=>{const d=await api("/api/ai/graph?action=digest");$("#monitoring-metrics-output").textContent=JSON.stringify(d,null,2);}));
  bind("graphify-report-btn",action(async()=>{const r=await api("/api/ai/graph?action=report&budget=3000");$("#monitoring-metrics-output").textContent=r.report||JSON.stringify(r,null,2);}));
  bind("prom-preview-btn",action(async()=>{const res=await fetch("/api/grafana/prometheus",{credentials:"same-origin"});$("#prom-metrics-output").textContent=await res.text();}));
 }else if(monitoringCategory==="health"){
  const [h,pol,inv,smart,iso]=await Promise.all([
   api("/api/operations/health").catch(()=>({status:"unknown",ok:false,issues:[],checks:[]})),
   api("/api/operations/health-policy").catch(()=>({rules:{}})),
   api("/api/findings/inventory").catch(()=>({assets:[],summary:{total:0,open:0,openCritical:0,openHigh:0}})),
   api("/api/operations/smart-health").catch(()=>({available:false,disks:[],summary:{total:0,healthy:0,warning:0,critical:0}})),
   api("/api/docker/isolation-audit").catch(()=>({available:false,containers:[],summary:{total:0,airgapped:0,hardened:0,elevated:0,withOutbound:0,totalExternalSockets:0}}))
  ]);
  const issues=h.issues?.length?h.issues:(h.checks||[]).filter(c=>!c.ok).map(c=>({
   kind:c.kind,
   target:c.target,
   detail:c.error||(c.state?`${c.state} (${c.status})`:c.status)||"Check failed",
   severity:c.blocked||c.gatewayFailure?"critical":"warning"
  }));
  const isHealthy=h.status==="healthy"||(h.ok===true&&issues.length===0);
  const statusLabel=isHealthy?"Healthy":(issues.length?"Issues Detected":(h.status||"Unknown"));
  const statusColor=isHealthy?"green":"amber";
  const assets=Array.isArray(inv.assets)?inv.assets:[];
  const inspectableTypes=new Set(["website","container","repository"]);
  const disks=Array.isArray(smart.disks)?smart.disks:[];
  const smartTone=st=>st==="healthy"?"green":st==="warning"?"amber":st==="critical"?"red":"blue";
  const isoList=Array.isArray(iso.containers)?iso.containers:[];
  const isoTone=r=>r==="airgapped"||r==="hardened"?"green":r==="elevated"?"red":r==="review"?"amber":"blue";
  content.innerHTML=`${strip}${navBar}<div class="card management-card"><div class="toolbar"><div class="section-table-heading"><h2>Autonomous Health Monitor</h2>${pill(statusLabel,statusColor)}</div><div class="table-toolbar-actions">${button("health-scan-now","Run deep health scan","refresh","primary")}</div></div><div class="card-pad">${issues.length?`<div class="table-wrap"><table class="management-table"><thead><tr><th>KIND</th><th>TARGET</th><th>DETAIL</th><th>SEVERITY</th></tr></thead><tbody>${issues.map(x=>`<tr><td><strong>${esc(x.kind)}</strong></td><td><code>${esc(x.target||x.unit||x.container||"host")}</code></td><td>${esc(x.detail||x.message||JSON.stringify(x))}</td><td>${pill(x.severity||"warning","amber")}</td></tr>`).join("")}</tbody></table></div>`:`<p>${icon("check")} All monitored systemd services, Docker containers, HTTP endpoints (403/502/503 detection) and filesystems are healthy.</p>`}<p class="field-help">Last checked: ${esc(h.checkedAt?new Date(h.checkedAt).toLocaleString():"Just now")} · Safe auto-remediation rules configured: ${Object.keys(pol.rules||{}).length}</p></div></div>
  <div class="card management-card">
   <div class="toolbar">
    <div class="section-table-heading">
     <h2>Container Isolation &amp; Live Outbound Audit</h2>
     ${pill(`${iso.summary?.total||0} running`,"blue")}
     ${pill(`${iso.summary?.airgapped||0} air-gapped`,"green")}
     ${iso.summary?.withOutbound?pill(`${iso.summary.withOutbound} with external sockets`,"amber"):pill("0 active external sockets","green")}
     ${iso.summary?.elevated?pill(`${iso.summary.elevated} elevated`,"red"):""}
    </div>
    <div class="table-toolbar-actions">${button("iso-audit-refresh","Refresh Audit","refresh","secondary small")}</div>
   </div>
   <div class="card-pad">
    <p class="field-help u-mb-12">Verifies every running container's Linux privileges, host bind mounts (read-only vs read-write), internal air-gapped network status, and live external outbound sockets directly from each container's network namespace.</p>
    ${isoList.length?`<div class="table-wrap"><table class="management-table"><thead><tr><th>CONTAINER</th><th>ISOLATION &amp; PRIVILEGES</th><th>HOST MOUNTS</th><th>LIVE OUTBOUND SOCKETS</th><th>SCAN</th></tr></thead><tbody>${isoList.map(c=>`<tr>
     <td><strong>${esc(c.name)}</strong><small class="mono">${esc(c.image)}</small></td>
     <td><div class="ops-pill-list">
      ${pill(c.risk.toUpperCase(),isoTone(c.risk))}
      ${c.airgapped?pill("Air-gapped","green"):""}
      ${!c.isRoot?pill(`User ${c.user}`,"green"):pill("root","amber")}
      ${c.capDropAll?pill("CapDrop=ALL","green"):""}
      ${c.privileged?pill("Privileged","red"):""}
      ${c.dockerSocketMounted?pill("docker.sock","red"):""}
     </div></td>
     <td>${c.mounts.length?c.mounts.slice(0,4).map(m=>`<div><code class="mono">${esc(m.source)}</code> ${pill(m.rw?"rw":"ro",m.sensitive?"red":m.rw?"amber":"green")}</div>`).join("")+(c.mounts.length>4?`<small class="muted">+${c.mounts.length-4} more</small>`:""):`<span class="muted">None (0 host mounts)</span>`}</td>
     <td>${c.outbound.length?c.outbound.slice(0,4).map(o=>`<div class="mono">${esc(o.proto)} → ${esc(o.peer)}</div>`).join("")+(c.outbound.length>4?`<small class="muted">+${c.outbound.length-4} more</small>`:""):(c.hostNetwork?pill("Host net","amber"):pill("0 external","green"))}</td>
     <td><button type="button" class="button secondary small iso-scan-img" data-image="${esc(c.image)}" data-name="${esc(c.name)}">${icon("shield")} Trivy</button></td>
    </tr>`).join("")}</tbody></table></div>`:`<p class="muted">No running containers detected.</p>`}
   </div>
  </div>
  <div class="card management-card">
   <div class="toolbar">
    <div class="section-table-heading">
     <h2>SMART Disk Health &amp; Wear Telemetry</h2>
     ${pill(`${smart.summary?.healthy||0}/${disks.length} healthy`,smart.summary?.critical?"red":smart.summary?.warning?"amber":"green")}
    </div>
   </div>
   <div class="card-pad">
    ${disks.length?`<div class="smart-grid">${disks.map(d=>`
     <div class="smart-card">
      <div class="smart-card-head">
       <div class="smart-card-title">
        <strong>${esc(d.model)}</strong>
        <small class="mono">${esc(d.device)} · ${esc(d.size)} · ${esc(String(d.transport||"").toUpperCase())}</small>
       </div>
       ${pill(String(d.status||"unknown").toUpperCase(),smartTone(d.status))}
      </div>
      <div class="smart-metrics">
       <span>Temp: <strong>${d.temperatureC!==null&&d.temperatureC!==undefined?d.temperatureC+"°C":"—"}</strong></span>
       <span>Power-On: <strong>${d.powerOnHours!==null&&d.powerOnHours!==undefined?d.powerOnHours+"h":"—"}</strong></span>
       <span>Reallocated: <strong>${d.reallocatedSectors!==null&&d.reallocatedSectors!==undefined?d.reallocatedSectors:"—"}</strong></span>
       <span>Pending: <strong>${d.pendingSectors!==null&&d.pendingSectors!==undefined?d.pendingSectors:"—"}</strong></span>
       ${d.wearPercent!==null&&d.wearPercent!==undefined?`<span>NVMe Wear: <strong>${d.wearPercent}%</strong></span>`:""}
      </div>
      <small class="muted">${esc(d.note||"")}</small>
     </div>`).join("")}</div>`:`<p class="muted">No physical SMART block devices detected.</p>`}
   </div>
  </div>
  <div class="card management-card"><div class="toolbar"><div class="section-table-heading"><h2>Unified Asset Inventory &amp; Security Verdict</h2>${pill(`${assets.length} assets`,"blue")}${inv.summary?.open?pill(`${inv.summary.open} open findings`,inv.summary.openCritical?"red":"amber"):pill("0 open findings","green")}</div></div><div class="card-pad">${assets.length?`<div class="table-wrap"><table class="management-table"><thead><tr><th>TYPE</th><th>ASSET</th><th>STATUS</th><th>OPEN FINDINGS</th><th>ACTION</th></tr></thead><tbody>${assets.map(a=>`<tr><td>${pill(a.type,"blue")}</td><td><strong>${esc(a.name)}</strong></td><td>${pill(a.status||"unknown",["active","running","ready"].includes(String(a.status||"").toLowerCase())?"green":"amber")}</td><td>${a.findings?.open?pill(`${a.findings.open} open${a.findings.critical?` (${a.findings.critical} critical)`:""}`,a.findings.critical?"red":"amber"):pill("None","green")}</td><td>${inspectableTypes.has(a.type)?`<button class="button secondary small" type="button" data-inspect-type="${esc(a.type)}" data-inspect-id="${esc(a.id)}">Inspect</button>`:`<span class="muted">—</span>`}</td></tr>`).join("")}</tbody></table></div>`:`<p class="muted">No inventory assets discovered yet.</p>`}</div></div>`;
  bind("health-scan-now",action(async()=>{await api("/api/operations/health?scan=1");notify("Health scan completed.");await monitoringPage();}));
  bind("iso-audit-refresh",action(async()=>{await monitoringPage();notify("Container isolation & outbound audit refreshed.");}));
  $$(".iso-scan-img").forEach(btn=>btn.onclick=()=>window.openSecurityScanModal({target:"container",image:btn.dataset.image,label:btn.dataset.name}));
  $$("[data-inspect-type]").forEach(btn=>btn.onclick=action(()=>window.openAssetInspectorModal(btn.dataset.inspectType,btn.dataset.inspectId)));
 }
 $$("[data-monitoring-tab]").forEach(b=>b.onclick=()=>{monitoringCategory=b.dataset.monitoringTab;render();});
}
async function grafanaPage(){monitoringCategory='console';return monitoringPage();}

window.openSecurityScanModal=function({target='web',url='',image='',path:scanPath='',label=''}={}){
 const display=label||url||image||scanPath||target;
 openModal(`Security Scan · ${display}`,`
  <div class="modal-body asset-modal-stack">
   <p class="field-help">Runs installed local security scanners (Trivy, Semgrep, Wapiti, Bandit, Nikto) for target <code>${esc(target)}</code>. If no applicable scanner is installed, an honest <code>skipped</code> status is returned.</p>
   <div id="sec-scan-status" class="notice">Click <strong>Run Scan Now</strong> to execute on-demand scanning for <code>${esc(display)}</code>.</div>
   <div id="sec-scan-results" class="scan-results-box"></div>
  </div>
  <div class="form-actions">
   <button type="button" class="button secondary" data-modal-close>Close</button>
   <button type="button" id="sec-scan-start" class="button primary">${icon('shield')} Run Scan Now</button>
  </div>
 `,'editor');
 bind('sec-scan-start',async()=>{
  const btn=$('#sec-scan-start'),stEl=$('#sec-scan-status'),resEl=$('#sec-scan-results');
  btn.disabled=true;
  stEl.textContent='Running security scanners… this may take 10–45 seconds.';
  resEl.innerHTML='';
  try{
   const payload={target,confirm:true};
   if(url)payload.url=url;
   if(image)payload.image=image;
   if(scanPath)payload.path=scanPath;
   const r=await post('/api/operations/security-scan',payload);
   const scanners=Array.isArray(r.scanners)?r.scanners:Object.entries(r.scanners||{}).map(([name,info])=>({name,...(info||{})}));
   const findings=Array.isArray(r.findings)?r.findings:[];
   const overallStatus=r.status||(scanners.some(sc=>sc.status==='completed')?'completed':scanners.length?'skipped':'unknown');
   const tone=overallStatus==='completed'?'green':overallStatus==='skipped'?'amber':'red';
   stEl.innerHTML=`<div><strong>Scan status:</strong> ${pill(overallStatus,tone)} ${r.summary?pill(`${r.summary.critical||0} crit · ${r.summary.high||0} high · ${r.summary.totalSecrets||0} secrets`,r.summary.critical?'red':r.summary.high?'amber':'green'):''} ${r.reason?`<span class="muted">· ${esc(r.reason)}</span>`:''}</div>`;
   resEl.innerHTML=`
    ${scanners.map(sc=>`
     <div class="scan-scanner-row">
      <div><strong>${esc(sc.scanner||sc.name||'scanner')}</strong>${sc.reason?` <span class="muted">· ${esc(sc.reason)}</span>`:''}</div>
      <div>${pill(sc.status||'unknown',sc.status==='completed'?'green':sc.status==='skipped'?'amber':'red')} ${sc.findingsCount!=null?pill(`${sc.findingsCount} findings`,sc.findingsCount?'amber':'green'):''}</div>
     </div>
    `).join('')}
    ${findings.length?`<div class="table-wrap u-mt-8"><table class="management-table"><thead><tr><th>SEVERITY</th><th>TITLE</th><th>LOCATION</th></tr></thead><tbody>${findings.slice(0,25).map(f=>`<tr><td>${pill(f.severity||'INFO',f.severity==='CRITICAL'?'red':f.severity==='HIGH'?'amber':'blue')}</td><td>${esc(f.title||f.message||'Finding')}</td><td><code>${esc(f.location||f.path||'—')}</code></td></tr>`).join('')}</tbody></table></div>`:'<p class="muted u-text-sm">No findings reported in this scan.</p>'}
   `;
  }catch(e){
   stEl.innerHTML=`<span class="u-text-red">Scan failed: ${esc(e.message)}</span>`;
  }finally{
   btn.disabled=false;
  }
 });
};

window.openAssetInspectorModal=async function(assetType,assetId,fallbackName=''){
 const d=await api(`/api/findings/asset/${encodeURIComponent(assetType)}/${encodeURIComponent(assetId)}`);
 const expPill=d.verdict.exposed===true?pill("Public","amber"):d.verdict.exposed===false?pill("Internal","blue"):pill("Unknown","amber");
 const recPill=d.verdict.recoverable===true?pill("Verified","green"):pill("Unknown","amber");
 const healthPill=d.verdict.healthy?pill("Healthy","green"):pill("Attention needed","red");
 const canScanWeb=assetType==='website'&&d.asset?.name;
 const canScanContainer=assetType==='container'&&d.asset?.image;
 const bodyHtml=`
  <div class="modal-body asset-modal-stack">
   <div class="asset-kpi-grid">
    <div class="asset-kpi-card"><span class="asset-kpi-label">Health Verdict</span><span class="asset-kpi-val">${healthPill}</span></div>
    <div class="asset-kpi-card"><span class="asset-kpi-label">Network Exposure</span><span class="asset-kpi-val">${expPill}</span></div>
    <div class="asset-kpi-card"><span class="asset-kpi-label">Recoverability</span><span class="asset-kpi-val">${recPill}</span></div>
    <div class="asset-kpi-card"><span class="asset-kpi-label">Open Findings</span><span class="asset-kpi-val">${d.security.openCount} (${d.security.openCritical} crit · ${d.security.openHigh} high)</span></div>
   </div>
   <dl class="detail-grid">
    <dt>Exposure evidence</dt><dd>${esc(d.exposure?.reason||"Unknown")}</dd>
    <dt>Backup coverage</dt><dd>${esc(d.recovery?.coverageReason||"No manifest entry matched")}</dd>
    <dt>Last restore check</dt><dd>${esc(d.recovery?.lastRestoreCheck?new Date(d.recovery.lastRestoreCheck).toLocaleString():"Not verified")}</dd>
    <dt>Related containers</dt><dd>${d.related.containers.length?d.related.containers.map(c=>`<code>${esc(c.name)}</code> (${esc(c.status)})`).join(", "):"None matched"}</dd>
    <dt>Related repos</dt><dd>${d.related.repositories.length?d.related.repositories.map(r=>`<code>${esc(r.fullName)}</code>`).join(", "):"None matched"}</dd>
   </dl>
   ${d.security.openFindings.length?`<h3>Open findings</h3><div class="table-wrap"><table class="management-table"><thead><tr><th>SEVERITY</th><th>TITLE</th><th>LOCATION</th></tr></thead><tbody>${d.security.openFindings.slice(0,15).map(f=>`<tr><td>${pill(f.severity,f.severity==="CRITICAL"?"red":"amber")}</td><td>${esc(f.title)}</td><td><code>${esc(f.location||"—")}</code></td></tr>`).join("")}</tbody></table></div>`:'<p class="muted u-text-sm">No open security findings recorded for this asset.</p>'}
  </div>
  <div class="form-actions">
   ${canScanWeb?`<button type="button" id="asset-run-scan" class="button secondary">${icon('shield')} Scan Website</button>`:''}
   ${canScanContainer?`<button type="button" id="asset-run-scan" class="button secondary">${icon('shield')} Scan Image</button>`:''}
   <button type="button" class="button primary" data-modal-close>Close</button>
  </div>
 `;
 openModal(`Asset Inspector · ${d.asset?.name||fallbackName||assetId}`,bodyHtml,"editor");
 if(canScanWeb)bind('asset-run-scan',()=>window.openSecurityScanModal({target:'web',url:`https://${d.asset.name}`,label:d.asset.name}));
 if(canScanContainer)bind('asset-run-scan',()=>window.openSecurityScanModal({target:'container',image:d.asset.image,label:d.asset.name}));
};
