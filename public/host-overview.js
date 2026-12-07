window.openSecurityScanModal=function({target:n="web",url:i="",image:c="",path:e="",label:p=""}={}){let r=p||i||c||e||n;openModal(`Security Scan \xB7 ${r}`,`
  <div class="modal-body asset-modal-stack">
   <p class="field-help">Runs installed local security scanners (Trivy, Semgrep, Wapiti, Bandit, Nikto) for target <code>${esc(n)}</code>. If no applicable scanner is installed, an honest <code>skipped</code> status is returned.</p>
   <div id="sec-scan-status" class="notice">Click <strong>Run Scan Now</strong> to execute on-demand scanning for <code>${esc(r)}</code>.</div>
   <div id="sec-scan-results" class="scan-results-box"></div>
  </div>
  <div class="form-actions">
   <button type="button" class="button secondary" data-modal-close>Close</button>
   <button type="button" id="sec-scan-start" class="button primary">${icon("shield")} Run Scan Now</button>
  </div>
 `,"editor"),bind("sec-scan-start",async()=>{let l=$("#sec-scan-start"),d=$("#sec-scan-status"),o=$("#sec-scan-results");l.disabled=!0,d.textContent="Running security scanners\u2026 this may take 10\u201345 seconds.",o.innerHTML="";try{let a={target:n,confirm:!0};i&&(a.url=i),c&&(a.image=c),e&&(a.path=e);let s=await post("/api/operations/security-scan",a),u=Array.isArray(s.scanners)?s.scanners:Object.entries(s.scanners||{}).map(([t,v])=>({name:t,...v||{}})),b=Array.isArray(s.findings)?s.findings:[],m=s.status||(u.some(t=>t.status==="completed")?"completed":u.length?"skipped":"unknown"),g=m==="completed"?"green":m==="skipped"?"amber":"red";d.innerHTML=`<div><strong>Scan status:</strong> ${pill(m,g)} ${s.summary?pill(`${s.summary.critical||0} crit \xB7 ${s.summary.high||0} high \xB7 ${s.summary.totalSecrets||0} secrets`,s.summary.critical?"red":s.summary.high?"amber":"green"):""} ${s.reason?`<span class="muted">\xB7 ${esc(s.reason)}</span>`:""}</div>`,o.innerHTML=`
    ${u.map(t=>`
     <div class="scan-scanner-row">
      <div><strong>${esc(t.scanner||t.name||"scanner")}</strong>${t.reason?` <span class="muted">\xB7 ${esc(t.reason)}</span>`:""}</div>
      <div>${pill(t.status||"unknown",t.status==="completed"?"green":t.status==="skipped"?"amber":"red")} ${t.findingsCount!=null?pill(`${t.findingsCount} findings`,t.findingsCount?"amber":"green"):""}</div>
     </div>
    `).join("")}
    ${b.length?`<div class="table-wrap u-mt-8"><table class="management-table"><thead><tr><th>SEVERITY</th><th>TITLE</th><th>LOCATION</th></tr></thead><tbody>${b.slice(0,25).map(t=>`<tr><td>${pill(t.severity||"INFO",t.severity==="CRITICAL"?"red":t.severity==="HIGH"?"amber":"blue")}</td><td>${esc(t.title||t.message||"Finding")}</td><td><code>${esc(t.location||t.path||"\u2014")}</code></td></tr>`).join("")}</tbody></table></div>`:'<p class="muted u-text-sm">No findings reported in this scan.</p>'}
   `}catch(a){d.innerHTML=`<span class="u-text-red">Scan failed: ${esc(a.message)}</span>`}finally{l.disabled=!1}})};window.openAssetInspectorModal=async function(n,i,c=""){let e=await api(`/api/findings/asset/${encodeURIComponent(n)}/${encodeURIComponent(i)}`),p=e.verdict.exposed===!0?pill("Public","amber"):e.verdict.exposed===!1?pill("Internal","blue"):pill("Unknown","amber"),r=e.verdict.recoverable===!0?pill("Verified","green"):pill("Unknown","amber"),l=e.verdict.healthy?pill("Healthy","green"):pill("Attention needed","red"),d=n==="website"&&e.asset?.name,o=n==="container"&&e.asset?.image,a=`
  <div class="modal-body asset-modal-stack">
   <div class="asset-kpi-grid">
    <div class="asset-kpi-card"><span class="asset-kpi-label">Health Verdict</span><span class="asset-kpi-val">${l}</span></div>
    <div class="asset-kpi-card"><span class="asset-kpi-label">Network Exposure</span><span class="asset-kpi-val">${p}</span></div>
    <div class="asset-kpi-card"><span class="asset-kpi-label">Recoverability</span><span class="asset-kpi-val">${r}</span></div>
    <div class="asset-kpi-card"><span class="asset-kpi-label">Open Findings</span><span class="asset-kpi-val">${e.security.openCount} (${e.security.openCritical} crit \xB7 ${e.security.openHigh} high)</span></div>
   </div>
   <dl class="detail-grid">
    <dt>Exposure evidence</dt><dd>${esc(e.exposure?.reason||"Unknown")}</dd>
    <dt>Backup coverage</dt><dd>${esc(e.recovery?.coverageReason||"No manifest entry matched")}</dd>
    <dt>Last restore check</dt><dd>${esc(e.recovery?.lastRestoreCheck?new Date(e.recovery.lastRestoreCheck).toLocaleString():"Not verified")}</dd>
    <dt>Related containers</dt><dd>${e.related.containers.length?e.related.containers.map(s=>`<code>${esc(s.name)}</code> (${esc(s.status)})`).join(", "):"None matched"}</dd>
    <dt>Related repos</dt><dd>${e.related.repositories.length?e.related.repositories.map(s=>`<code>${esc(s.fullName)}</code>`).join(", "):"None matched"}</dd>
   </dl>
   ${e.security.openFindings.length?`<h3>Open findings</h3><div class="table-wrap"><table class="management-table"><thead><tr><th>SEVERITY</th><th>TITLE</th><th>LOCATION</th></tr></thead><tbody>${e.security.openFindings.slice(0,15).map(s=>`<tr><td>${pill(s.severity,s.severity==="CRITICAL"?"red":"amber")}</td><td>${esc(s.title)}</td><td><code>${esc(s.location||"\u2014")}</code></td></tr>`).join("")}</tbody></table></div>`:'<p class="muted u-text-sm">No open security findings recorded for this asset.</p>'}
  </div>
  <div class="form-actions">
   ${d?`<button type="button" id="asset-run-scan" class="button secondary">${icon("shield")} Scan Website</button>`:""}
   ${o?`<button type="button" id="asset-run-scan" class="button secondary">${icon("shield")} Scan Image</button>`:""}
   <button type="button" class="button primary" data-modal-close>Close</button>
  </div>
 `;openModal(`Asset Inspector \xB7 ${e.asset?.name||c||i}`,a,"editor"),d&&bind("asset-run-scan",()=>window.openSecurityScanModal({target:"web",url:`https://${e.asset.name}`,label:e.asset.name})),o&&bind("asset-run-scan",()=>window.openSecurityScanModal({target:"container",image:e.asset.image,label:e.asset.name}))};
