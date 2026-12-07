(function(){let g=typeof window<"u"?window:globalThis;function c(a){let t=Number(a||0);if(!Number.isFinite(t)||t<=0)return"0 B";let s=["B","KB","MB","GB","TB"],i=0,e=t;for(;e>=1024&&i<s.length-1;)e/=1024,i++;return`${i===0?e.toFixed(0):e.toFixed(1)} ${s[i]}`}function u(a){return a==="active"?"green":a==="failed"?"red":"amber"}function o(a){return String(a||"").replace(/[&<>"']/g,t=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[t])}g.SystemResourcesUI={fmtBytes:c,aiStackTone:u,escapeHtml:o,renderAiStackStatus(a,t){let s=document.getElementById(a);if(!s)return;let i=(t.units||[]).map(e=>{let r=u(e.activeState);return`<tr><td><strong>${o(e.name)}</strong><small class="muted mono">${o(e.unit)}</small></td><td><span class="pill ${r}">${o(e.activeState||"unknown")}</span></td><td>${o(e.subState||"\u2014")}</td><td class="mono">${e.mainPid||"\u2014"}</td></tr>`}).join("");s.innerHTML=`
      <div class="system-status-strip">
        <div><span>AI stack</span><strong><span class="pill ${t.stopped?"amber":"green"}">${t.stopped?"Stopped":"Running"}</span></strong></div>
        <div><span>Services active</span><strong>${t.running}/${t.total}</strong></div>
      </div>
      <div class="card management-card">
        <div class="toolbar">
          <div>
            <h2>AI stack &amp; sandbox control</h2>
            <p class="field-help">Full stop/start for CP-LGB (AI engine/models), cp-sandbox, and cp-ai-vm. Does <strong>not</strong> stop the kali-agent Docker container or HexStrike.</p>
          </div>
          <div class="row-actions">
            <button id="res-ai-stop" class="button danger small" type="button">${t.stopped?"Stopped":"Stop AI & tools"}</button>
            <button id="res-ai-restart" class="button secondary small" type="button">${t.stopped?"Start AI stack":"Restart AI & tools"}</button>
            <button id="res-ai-start" class="button secondary small" type="button">${!t.stopped&&t.running===t.total?"Running":"Start AI stack"}</button>
            <button id="res-ai-refresh" class="button secondary small" type="button">Refresh</button>
          </div>
        </div>
        <div class="table-wrap"><table class="management-table"><thead><tr><th>SERVICE</th><th>STATE</th><th>DETAIL</th><th>PID</th></tr></thead><tbody id="res-ai-units">${i||'<tr><td colspan="4">No AI services found.</td></tr>'}</tbody></table></div>
        <div class="card-pad field-help">Stopping frees model RAM/CPU used by loaded llama.cpp workers. Active AI chats/agent runs may fail until started again. Kali/HexStrike MCP remains managed manually.</div>
      </div>`},renderMemoryStats(a,t){let s=document.getElementById(a);s&&(s.innerHTML=`
      <div class="card management-card">
        <div class="toolbar">
          <div>
            <h2>Memory (RAM)</h2>
            <p class="field-help">Manual disk-cache clear only. It does <strong>not</strong> unload model memory or stop apps.</p>
          </div>
          <div class="row-actions">
            <button id="res-clear-cache" class="button secondary small" type="button"><i class="icon trash"></i>Clear disk cache</button>
          </div>
        </div>
        <div class="card-pad">
          <div class="system-status-strip" style="margin:0">
            <div><span>Total RAM</span><strong>${c(t.total)}</strong></div>
            <div><span>Used</span><strong>${c(t.used)}</strong></div>
            <div><span>Available</span><strong>${c(t.available)}</strong></div>
            <div><span>Cache + buffers</span><strong>${c(t.cache)}</strong></div>
          </div>
          <p id="res-mem-note" class="field-help u-mt-10">\u201CClear disk cache\u201D runs <code>sync</code> then <code>drop_caches=3</code> (page cache, dentries, inodes). Use it to reclaim filesystem cache; it can briefly slow disk reads while caches rebuild.</p>
        </div>
      </div>`)},renderActionHistory(a,t){let s=document.getElementById(a);if(!s)return;let i=(t||[]).map(e=>{let r=e.results.every(d=>d.ok);return`<tr><td>${o(new Date(e.time).toLocaleString())}</td><td><strong>${o(e.action)}</strong></td><td><span class="pill ${r?"green":"amber"}">${r?"Completed":"Some failed"}</span></td><td class="mono">${o(e.actor||"\u2014")}</td><td>${e.results.map(d=>`${o(d.unit.replace(".service",""))}:${o(d.after)}`).join(", ")}</td></tr>`}).join("");s.innerHTML=`
      <div class="card management-card">
        <div class="toolbar"><h2>Action History</h2></div>
        <div class="table-wrap"><table class="management-table"><thead><tr><th>TIME</th><th>ACTION</th><th>RESULT</th><th>ACTOR</th><th>DETAILS</th></tr></thead><tbody>${i||'<tr><td colspan="5">No actions recorded.</td></tr>'}</tbody></table></div>
      </div>`},bindAiStackActions({onStop:a,onStart:t,onRestart:s,onClearCache:i,onRefresh:e}){let r=document.getElementById("res-ai-stop"),d=document.getElementById("res-ai-restart"),p=document.getElementById("res-ai-start"),h=document.getElementById("res-ai-refresh"),m=document.getElementById("res-clear-cache"),l=(n,b,y)=>{n&&(n.disabled=b,n.textContent=y)};r&&(r.onclick=async()=>{if(await confirmOperation("Stop AI & tools?","Fully stop cp-lgb, cp-sandbox, and cp-ai-vm to free RAM/CPU. Active AI chats, agent runs, and sandbox tasks will fail until started. Kali/HexStrike container is not touched.","Stop AI & tools")){l(r,!0,"Stopping\u2026");try{await a()}catch(n){notify(n.message),l(r,!1,"Stop AI & tools")}}}),d&&(d.onclick=async()=>{if(await confirmOperation("Restart AI & tools?","This will restart cp-lgb and cp-sandbox (and cp-ai-vm if running) to reload the AI engine, sandbox, and models. Active AI chats and agent runs may fail during the restart.","Restart AI & tools")){l(d,!0,"Restarting\u2026");try{await s()}catch(n){notify(n.message),l(d,!1,"Restart AI & tools")}}}),p&&(p.onclick=async()=>{if(await confirmOperation("Start AI stack?","Start cp-lgb and cp-sandbox. The 3B model loads lazily on first request and may take a moment.","Start AI stack")){l(p,!0,"Starting\u2026");try{await t()}catch(n){notify(n.message),l(p,!1,"Start AI stack")}}}),h&&(h.onclick=async()=>{await e()}),m&&(m.onclick=async()=>{if(await confirmOperation("Clear disk cache?","Runs sync and drops Linux page/dentry/inode caches (drop_caches=3). This frees reclaimable filesystem cache but does NOT stop apps or unload model RAM. Disk reads may be briefly slower while caches rebuild.","Clear disk cache")){l(m,!0,"Clearing\u2026");try{await i()}catch(n){notify(n.message),l(m,!1,"Clear disk cache")}}})}}})();
