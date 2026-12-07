const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const content=$('#content'),message=$('#message'),modal=$('#modal');
let me=null,view='overview',sub='firewall',dockerTab='containers',generation=0,poll,toastTimer,overviewHost,dockerData,activeJob;
const samples=[];
const paths={git:'M2.6 10.6L10.6 2.6a2.4 2.4 0 0 1 3.4 0l7.4 7.4a2.4 2.4 0 0 1 0 3.4l-8 8a2.4 2.4 0 0 1-3.4 0l-7.4-7.4a2.4 2.4 0 0 1 0-3.4zm7.9-1.9a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2zm-2.4 4.8a1.6 1.6 0 1 0 2.3 2.2l3.4-3.4a1.6 1.6 0 0 0 .5-1.1V8.5a1.6 1.6 0 1 0-1.6 0v2.7l-3.2 3.2a1.6 1.6 0 0 0-1.4.1z',gpu:'M3 6h18v11H3z M7 17v3 M11 17v3 M15 17v3 M8 11.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0 M16 9.5h2 M16 13.5h2 M1 9h2 M1 14h2',thermometer:'M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z M11.5 11v6',layers:'M12 2L2 7l10 5 10-5-10-5z M2 17l10 5 10-5 M2 12l10 5 10-5',globe:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M3 12h18 M12 3c5 5 5 13 0 18 M12 3c-5 5-5 13 0 18',trash:'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',download:'M12 3v12 M5 8l7 7 7-7 M3 16v5h18v-5',upload:'M12 16V4 M5 11l7-7 7 7 M3 16v5h18v-5',overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',docker:'M4 8h4v4H4z M9 8h4v4H9z M9 3h4v4H9z M14 8h4v4h-4z M2 13h16c2 0 3-1 4-3 0 5-3 10-10 10H7c-3 0-5-3-5-7z',server:'M4 3h16v7H4z M4 14h16v7H4z M7 6h.01 M7 17h.01 M11 6h6 M11 17h6',users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75',user:'M20 21v-2a7 7 0 0 0-14 0v2 M13 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',cpu:'M7 7h10v10H7z M9 1v3 M15 1v3 M9 20v3 M15 20v3 M1 9h3 M1 15h3 M20 9h3 M20 15h3 M10 10h4v4h-4z',memory:'M3 5h18v14H3z M7 9v4 M11 9v4 M15 9v4 M19 9v4 M7 19v3 M12 19v3 M17 19v3',work:'M3 3v18h18V3H3z M7 7h4v4H7z M13 7h4v4h-4z M7 13h4v4H7z M13 13h4v4h-4z',infra:'M4 3h16v7H4z M4 14h16v7H4z M7 6h.01 M7 17h.01 M11 6h6 M11 17h6',ai:'M3 6h18v11H3z M7 17v3 M11 17v3 M15 17v3 M8 11.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0 M16 9.5h2 M16 13.5h2 M1 9h2 M1 14h2',admin:'M12 2l9 4v6c0 5-9 10-9 10S3 17 3 12V6l9-4z M8 12l3 3 5-6',disk:'M4 4h16l2 12v4H2v-4L4 4z M2 15h20 M16 18h.01 M19 18h.01',database:'M2 12c0-4 4-7 9-7s9 3 9 7-4 7-9 7-9-3-9-7z M9 12c0-2.5 2-4.5 4.5-4.5S18 9.5 18 12S16 14.5 13.5 14.5S9 14.5 9 12z M12 3v2c3 0 3 2 3 2s0 2-3 2-3-2-3-2V3z',clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l3 2',terminal:'M4 5l6 7-6 7 M13 19h7',folder:'M3 7V4h6l3 3h9v13H3V7z',file:'M14 2H4v20h16V8l-6-6z M14 2v6h6 M8 13h8 M8 17h6',shield:'M12 2l9 4v6c0 5-9 10-9 10S3 17 3 12V6l9-4z M8 12l3 3 5-6',key:'M15 3a6 6 0 1 0 0 12 6 6 0 0 0 0-12 M10 13l-8 8 M2 17l4 4 M5 14l3 3 M17 7h.01',refresh:'M20 7v5h-5 M4 17v-5h5 M6.1 6a8 8 0 0 1 13 1 M4.9 17a8 8 0 0 0 13 1',sun:'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10 M12 1v2 M12 21v2 M1 12h2 M21 12h2 M4 4l1 1 M19 19l1 1 M4 20l1-1 M19 5l1-1',logout:'M9 4H3v16h6 M14 8l4 4-4 4 M8 12h13',menu:'M3 6h18 M3 12h18 M3 18h18',search:'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M16 16l5 5',arrow:'M5 12h14 M14 7l5 5-5 5',plus:'M12 5v14 M5 12h14',close:'M6 6l12 12 M18 6L6 18',play:'M7 3l14 9-14 9V3z',stop:'M5 5h14v14H5z',edit:'M15 3l6 6 M3 21l5-1L21 7l-5-5L3 15v6z',info:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M12 11v6 M12 7h.01',check:'M5 12l4 4L19 6',lock:'M5 10h14v12H5z M8 10V6a4 4 0 0 1 8 0v4',chevron:'M9 5l7 7-7 7',up:'M12 19V5 M5 12l7-7 7 7',network:'M9 2h6v6H9z M2 16h6v6H2z M16 16h6v6h-6z M12 8v4 M5 16v-4h14v4',archive:'M4 4h16v4H4z M6 8v12h12V8 M10 12h4 M10 15h4',image:'M4 4h16v16H4z M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M4 17l6-6 4 4 2-2 4 4',copy:'M8 4h12v14H8z M4 8v12h12',external:'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6 M15 3h6v6 M10 14L21 3',palette:'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10c1.84 0 3.32-1.48 3.32-3.32 0-.85-.34-1.63-.89-2.2-.53-.54-.86-1.28-.86-2.09 0-1.66 1.34-3 3-3h1.72c2.6 0 4.71-2.11 4.71-4.71C22 6.14 17.52 2 12 2zm-5.5 9c-.83 0-1.5-.67-1.5-1.5S5.67 8 6.5 8s1.5.67 1.5 1.5S7.33 11 6.5 11zm3-4C8.67 7 8 6.33 8 5.5S8.67 4 9.5 4s1.5.67 1.5 1.5S10.33 7 9.5 7zm5 0c-.83 0-1.5-.67-1.5-1.5S13.67 4 14.5 4s1.5.67 1.5 1.5S15.33 7 14.5 7zm3 4c-.83 0-1.5-.67-1.5-1.5S16.67 8 17.5 8s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z',eye:'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',eyeOff:'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94 M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19 m-6.72-1.07a3 3 0 1 1-4.24-4.24 M1 1l22 22'};
const icon=name=>`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]||paths.server}"/></svg>`;
function icons(){ $$('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon)); }
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const size=n=>(n/1024**3).toFixed(1)+' GB';
const percent=n=>Math.max(0,Math.min(100,n));
const pill=(text,tone='')=>`<span class="pill ${tone}">${tone==='green'?'<i class="status-dot"></i>':''}${esc(text)}</span>`;
const empty=(title,description,name='server',action=null)=>`<div class="empty">${icon(name)}<h3>${esc(title)}</h3><p>${esc(description)}</p>${action&&action.id&&action.label?`<div class="empty-action">${button(action.id,action.label,action.icon||'plus','small')}</div>`:''}</div>`;
const notice=(text,tone='')=>`<div class="notice ${tone}">${icon('info')}<span>${esc(text)}</span></div>`;
const button=(id,label,name,kind='secondary')=>`<button id="${esc(id)}" class="button ${esc(kind)}" type="button">${name?icon(name):''}${esc(label)}</button>`;
function notify(text,tone=''){clearTimeout(toastTimer);message.textContent=text||'';message.className=String(tone||'');if(text)toastTimer=setTimeout(()=>{message.textContent='';message.className='';},9000);}
async function api(url,options={}){const {panelReauthenticated,...fetchOptions}=options;let r;try{r=await fetch(url,{credentials:'same-origin',...fetchOptions,headers:{'Content-Type':'application/json','X-Panel-Intent':'manage',...options.headers}});}catch{throw Error('Cannot reach the panel. Check your connection and panel address.');}let text;try{text=await r.text();}catch{throw Object.assign(Error('The panel response was interrupted. Please try again.'),{status:r.status});}let data;try{data=JSON.parse(text);}catch{const hint=r.status===431?'Browser cookies or request headers are too large. Clear site data for this panel domain and sign in again.':r.status===403?'The proxy or security service blocked this request.':r.status>=500?'The proxy could not complete the panel request. Check the panel service and routing.':text.trim()?'The server returned an unexpected response instead of panel data.':'The server or proxy returned an empty response.';throw Object.assign(Error(hint+' (HTTP '+r.status+')'),{status:r.status});}if(r.status===428&&data?.reauthRequired&&!panelReauthenticated){await recentAuthentication(Boolean(data.mfaEnabled));return api(url,{...options,panelReauthenticated:true});}if(!r.ok){throw Object.assign(Error(typeof data?.error==='string'?data.error:'Panel request failed (HTTP '+r.status+').'),{status:r.status});}return data;}

const post=(url,data={})=>api(url,{method:'POST',body:JSON.stringify(data)});
const action=fn=>async()=>{try{await fn();}catch(e){notify(e.message);}};
const bind=(id,fn)=>{const el=document.getElementById(id);if(el)el.onclick=action(fn);};
function form(id,handler){const el=document.getElementById(id);if(!el)return;const errorEl=el.querySelector('[role=alert]');if(errorEl&&!errorEl.id)errorEl.id=id+'-error';el.onsubmit=async e=>{e.preventDefault();if(!el.reportValidity())return;const b=el.querySelector('[type=submit]'),error=el.querySelector('[role=alert]');el.querySelectorAll('[aria-invalid]').forEach(i=>i.removeAttribute('aria-invalid'));if(error){error.textContent='';if(error.id)el.querySelectorAll('input,select,textarea').forEach(i=>{const d=i.getAttribute('aria-describedby');i.setAttribute('aria-describedby',d?d+' '+error.id:error.id);});}const original=b?.innerHTML;if(b){b.disabled=true;b.setAttribute('aria-busy','true');b.textContent='Working…';}try{await handler(el);}catch(e){el.querySelectorAll('input,select,textarea').forEach(i=>i.setAttribute('aria-invalid','true'));if(error){error.textContent=e.message;error.tabIndex=-1;error.focus();}else notify(e.message,'error');}finally{if(b){b.disabled=false;b.removeAttribute('aria-busy');b.innerHTML=original;}}};}
function setShell(mode){if(mode!=='ready')disposeSystemTools();const ready=mode==='ready';document.body.classList.toggle('auth-mode',!ready);['sidebar','panel-header','panel-footer','page-heading','ai-assistant-toggle'].forEach(id=>{const el=document.getElementById(id);if(el)el.hidden=!ready;});const drawer=document.getElementById('ai-assistant-drawer');if(drawer&&!ready)drawer.hidden=true;if(!ready){clearInterval(poll);generation++;}else{ $('#identity').textContent=me.username;$('#identity-role').textContent=me.role;$('#avatar').textContent=me.username.slice(0,1).toUpperCase();if($('.footer-version'))$('.footer-version').textContent='Build '+(me.build||'development').slice(0,8);$$('[data-admin]').forEach(e=>e.hidden=me.role!=='admin');}}
function route(next){if(!canLeaveWebsite())return;if(!me||me.mustChangePassword)return;view=next;document.body.classList.remove('nav-open');updateSidebarControl();render();}
function authLayout(title,description,body,step=''){
 setShell('auth');content.innerHTML=`<div class="auth-layout"><section class="auth-story"><div class="auth-brand"><span class="brand-symbol">${icon('server')}</span>CP-Panel <span class="u-brand-sub">by CyberPross</span></div><div class="auth-story-copy"><h1>Infrastructure<br>workspace</h1><p>Sign in to inspect host health, manage services and review operations.</p></div><div class="auth-illustration" aria-hidden="true">${['server','docker','disk'].map(i=>`<div class="rack">${icon(i)}<div class="rack-lines"><i></i><i></i></div><span class="rack-led"></span><span class="rack-led"></span></div>`).join('')}</div><div class="auth-bottom">${icon('lock')} CP-Panel · Developed by CyberPross</div></section><section class="auth-form-side"><div class="auth-form-wrap"><div class="auth-brand auth-mobile-brand"><span class="brand-symbol">${icon('server')}</span>CP-Panel <span class="u-brand-sub">by CyberPross</span></div>${step?`<div class="auth-step"><i>1</i>${step}</div>`:''}<h2>${title}</h2><p class="auth-description">${description}</p>${body}<div class="auth-caption">CP-Panel · Developed by CyberPross</div></div></section></div>`;
}
function togglePassword(id){bind(id+'-toggle',()=>{const field=document.getElementById(id),b=document.getElementById(id+'-toggle');if(!field||!b)return;field.type=field.type==='password'?'text':'password';const show=field.type==='password';b.innerHTML=icon(show?'eye':'eyeOff');b.setAttribute('aria-label',show?'Show password':'Hide password');b.setAttribute('title',show?'Show password':'Hide password');});}
function passwordField(id,label,autocomplete='new-password',minimum=false){return `<label>${label}<div class="password-field"><input id="${id}" type="password" autocomplete="${autocomplete}" ${minimum?'minlength="9" maxlength="256"':''} required><button id="${id}-toggle" class="icon-button password-toggle" type="button" aria-label="Show password" title="Show password">${icon('eye')}</button></div>${minimum?'<span class="field-help">At least 9 characters. Spaces are welcome.</span>':''}</label>`;}
async function login(){me=null;setShell('auth');authLayout('Welcome back','Sign in to manage your server.',`<form id="login-form"><label>Username<input id="username" autocomplete="username" placeholder="Enter your username" required></label>${passwordField('password','Password','current-password')}<p class="form-error" role="alert"></p><button class="button submit" type="submit">Sign in ${icon('arrow')}</button></form>`);togglePassword('password');form('login-form',async()=>{const result=await post('/api/login',{username:$('#username').value,password:$('#password').value});if(result.mfaRequired)return mfaLogin(result.challenge);view='overview';await render();});}
function mfaLogin(challenge){authLayout('Verify your sign-in','Enter your authenticator code or an unused MFA backup code. This browser will remember verification for 24 hours.',`<form id="mfa-login"><label>Authentication code<input id="mfa-code" autocomplete="one-time-code" autofocus required maxlength="128"></label><p class="form-error" role="alert"></p><button class="button submit" type="submit">Verify and sign in</button><button id="mfa-back" class="text-button" type="button">Back to sign in</button></form>`);bind('mfa-back',login);form('mfa-login',async()=>{await post('/api/login/mfa',{challenge,code:$('#mfa-code').value.trim()});view='overview';await render();});}
function mfaAccount(){const target=$('#mfa-settings');if(!target)return;target.innerHTML=`<div class="subheading"><h2>Two-factor authentication</h2>${pill(me.mfaEnabled?'Enabled':'Not configured',me.mfaEnabled?'green':'amber')}</div><p class="field-help">Use an authenticator app for a second sign-in step. Keep your MFA backup codes separately from your password. Password recovery keeps MFA enabled. After verification, this browser can sign in without another OTP for 24 hours. Other browsers still need their own verification.</p><form id="mfa-setup-form">${passwordField('mfa-password','Current password','current-password')}${me.mfaEnabled?'<label>Authenticator or unused MFA backup code<input id="mfa-disable-code" autocomplete="one-time-code" maxlength="128" required></label>':''}<p class="form-error" role="alert"></p><button type="submit" class="button secondary">${me.mfaEnabled?'Disable two-factor authentication':'Set up authenticator'}</button></form>`;togglePassword('mfa-password');form('mfa-setup-form',async()=>{const currentPassword=$('#mfa-password').value;if(me.mfaEnabled){await post('/api/account/mfa/disable',{currentPassword,code:$('#mfa-disable-code').value.trim()});await login();notify('MFA disabled. Sign in again.');return;}const r=await post('/api/account/mfa/start',{currentPassword});target.innerHTML=`<h2>Connect your authenticator</h2><p>Scan this QR code in your authenticator app. Then enter its current six-digit code.</p><img class="mfa-qr" src="${esc(r.qr)}" alt="Authenticator setup QR code" width="240" height="240"><details><summary>Enter the setup key manually</summary><pre class="auth-recovery-code">${esc(r.secret)}</pre><p>Account: ${esc(me.username)} · Issuer: CP-Panel (CyberPross) · TOTP · SHA1 · 6 digits · 30 seconds</p></details><form id="mfa-confirm-form"><label>Six-digit code<input id="mfa-confirm-code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><p class="form-error" role="alert"></p><button type="submit" class="button">Enable MFA</button><button type="button" class="text-button" id="mfa-cancel">Cancel setup</button></form>`;bind('mfa-cancel',mfaAccount);form('mfa-confirm-form',async()=>{const result=await post('/api/account/mfa/confirm',{code:$('#mfa-confirm-code').value});authLayout('Save your MFA backup codes','MFA is enabled. Each backup code can be used once in place of an authenticator code. Your previous sessions have ended.',`<pre class="auth-recovery-code">${result.recoveryCodes.map(esc).join('\n')}</pre><p>Store these codes somewhere private. They will not be shown again.</p>${button('mfa-done','I saved my codes · Sign in','arrow')}`);me=null;bind('mfa-done',login);});});}
function account(){disposeSystemTools();clearInterval(poll);generation++;const forced=me.mustChangePassword;

 const body=`<form id="password-form">${passwordField('current-password','Current password','current-password')}${passwordField('change-password','New password','new-password',true)}${passwordField('confirm-password','Confirm new password')}<p class="form-error" role="alert"></p><button class="button ${forced?'submit':''}" type="submit">${forced?'Save password & continue':'Update password'} ${icon('arrow')}</button><div class="auth-secondary"><button class="text-button" id="cancel-password" type="button">${forced?'Back to sign in':'Cancel'}</button></div></form>`;
 if(forced)authLayout('Make this account yours','Replace your temporary password to finish setting up your panel.',body,'FINISH ACCOUNT SETUP');else{setShell('ready');setHeading('My account','Manage your password, active sessions, and account recovery.');content.innerHTML=`<div class="settings-layout"><div class="card"><div class="card-header"><h2>Change password</h2></div><div class="card-pad">${body}</div></div><div class="card card-pad"><h2>Recovery code</h2><p class="field-help">Generate a new one-use recovery code. Your previous code will stop working.</p><form id="recovery-rotate-form">${passwordField('recovery-password','Current password','current-password')}<p class="form-error" role="alert"></p><button class="button secondary" type="submit">Generate recovery code</button></form><pre id="recovery-result"></pre></div><div id="mfa-settings" class="card card-pad"></div><div id="sessions-settings" class="card card-pad"><p class="muted">Loading active sessions…</p></div></div>`;mfaAccount();loadActiveSessions();togglePassword('recovery-password');form('recovery-rotate-form',async()=>{const r=await post('/api/account/recovery',{currentPassword:$('#recovery-password').value});$('#recovery-password').value='';$('#recovery-result').textContent=r.recoveryCode;notify('Save your recovery code securely. It is shown only here.');});}
 ['current-password','change-password','confirm-password'].forEach(togglePassword);form('password-form',async()=>{const currentPassword=$('#current-password').value,newPassword=$('#change-password').value;if(newPassword!==$('#confirm-password').value)throw Error('The new passwords do not match.');if(currentPassword===newPassword)throw Error('Choose a password different from your current password.');await post('/api/account/password',{currentPassword,newPassword});await login();notify('Password updated. Sign in with your new password.');});bind('cancel-password',async()=>{if(forced){await post('/api/logout');await login();}else render();});
}
function loadActiveSessions(){
 const target=$('#sessions-settings');
 if(!target)return;
 api('/api/account/sessions').then(r=>{
  const list=Array.isArray(r.sessions)?r.sessions:[];
  const others=list.filter(s=>!s.current).length;
  target.innerHTML=`<div class="subheading"><h2>Active sessions (${list.length})</h2>${others?`<button type="button" id="revoke-other-sessions" class="button secondary small">Sign out other devices (${others})</button>`:pill('Only this browser','green')}</div><p class="field-help">Every active browser sign-in for your account. Revoking a session signs that device out immediately.</p><div class="table-wrap u-mt-10"><table class="management-table"><thead><tr><th>SESSION</th><th>IP ADDRESS</th><th>LAST ACTIVE</th><th>ACTION</th></tr></thead><tbody>${list.map(s=>`<tr><td><strong>${esc(s.userAgent.slice(0,52))}</strong>${s.current?' '+pill('Current','green'):''}<small class="muted">Signed in ${esc(new Date(s.createdAt).toLocaleString())}</small></td><td class="mono">${esc(s.ip)}</td><td class="muted">${esc(new Date(s.lastSeenAt).toLocaleTimeString())}</td><td>${s.current?'<span class="muted">Active</span>':`<button type="button" class="button danger small revoke-session-btn" data-sid="${esc(s.id)}">Revoke</button>`}</td></tr>`).join('')||'<tr><td colspan="4" class="u-empty-cell">No active sessions found.</td></tr>'}</tbody></table></div>`;
  if($('#revoke-other-sessions'))bind('revoke-other-sessions',action(async()=>{await post('/api/account/sessions/revoke',{others:true});notify('Signed out all other sessions.');loadActiveSessions();}));
  $$('.revoke-session-btn').forEach(btn=>btn.onclick=action(async()=>{await post('/api/account/sessions/revoke',{sessionId:btn.dataset.sid});notify('Session revoked.');loadActiveSessions();}));
 }).catch(e=>{target.innerHTML=`<p class="muted">Unable to load active sessions: ${esc(e.message)}</p>`;});
}
function setHeading(title,subtitle='',crumb=''){
 $('#title').textContent=title;
 if($('#page-subtitle'))$('#page-subtitle').textContent=subtitle||'';
 if($('#header-crumb'))$('#header-crumb').textContent=crumb||title;
 document.title=title+' · CP-Panel by CyberPross';
}
function syncRouteState(){
 const detail=view==='system'?sub:view==='monitoring'?monitoringCategory:view==='ai-engine'?aiEngineTab:view==='ftp'?ftpTab:view==='docker'?dockerTab:view==='databases'?databaseCategory:view==='websites'?(websiteTab!=='sites'?websiteTab:websiteCategory):'';
 const hash='#/'+view+(detail?'/'+detail:'');
 if(location.hash!==hash)try{history.replaceState(null,'',hash);}catch{}
 try{sessionStorage.setItem('panel-route-state',JSON.stringify({view,sub,dockerTab,websiteCategory,websiteTab,databaseCategory,nativeDatabaseTab,monitoringCategory,aiEngineTab,ftpTab}));}catch{}
}
function restoreRouteState(){
 const validViews=['overview','docker','git','ftp','websites','databases','monitoring','ai-engine','system','users','tasks','appearance'];
 const h=location.hash.replace(/^#\/?/,'').split('/').filter(Boolean);
 if(h[0]==='security'||h[0]==='waf'){h[0]='overview';location.hash='#/overview';}
 if(h[0]==='applications')h[0]='websites';
 if(h[0]==='system'&&h[1]==='git'){view='git';location.hash='#/git';return;}
 if(h[0]&&validViews.includes(h[0])){
  view=h[0];
  const d=h[1];
  if(view==='system'&&['resources','firewall','terminal','files','backups','cron','notifications','tunnel','wireguard','readiness','ai','access'].includes(d))sub=d;
  if(view==='monitoring'&&['console','uptime','logs','setup','metrics','health'].includes(d))monitoringCategory=d;
  if(view==='ai-engine'&&['overview','models','knowledge','sandbox','hardware','workers','api','mapping','performance','monitoring','services','logs','settings','updates'].includes(d))aiEngineTab=d;
  if(view==='ftp'&&['accounts','settings','service'].includes(d))ftpTab=d;
  if(view==='docker'&&['containers','apps','compose','networks','images','registry','volumes','cleanup'].includes(d))dockerTab=d;
  if(view==='databases'&&['all','mysql','postgresql','redis','mariadb'].includes(d))databaseCategory=d;
  if(view==='websites'){
   if(['runtimes','engine'].includes(d)){websiteCategory='all';websiteTab=d;}
   else if(['all','node','php','static','proxy','python','go','rust'].includes(d)){websiteCategory=d;websiteTab='sites';}
  }
  return;
 }
 try{
  const saved=JSON.parse(sessionStorage.getItem('panel-route-state')||'null');
  if(saved){
   if(saved.view==='security'||saved.view==='waf')saved.view='overview';
   if(validViews.includes(saved.view)){
    view=saved.view;
    if(saved.sub)sub=saved.sub;
    if(saved.dockerTab)dockerTab=saved.dockerTab;
    if(saved.websiteCategory)websiteCategory=saved.websiteCategory;
    if(saved.websiteTab)websiteTab=saved.websiteTab;
    if(saved.databaseCategory)databaseCategory=saved.databaseCategory;
    if(saved.nativeDatabaseTab)nativeDatabaseTab=saved.nativeDatabaseTab;
    if(saved.monitoringCategory)monitoringCategory=saved.monitoringCategory;
    if(saved.aiEngineTab)aiEngineTab=saved.aiEngineTab;
    if(saved.ftpTab)ftpTab=saved.ftpTab;
   }
  }
 }catch{}
}
let modalReturnFocus;
modal.addEventListener('close',()=>{if(modalReturnFocus?.isConnected)modalReturnFocus.focus({preventScroll:true});});
function openModal(title,body,extraClass=''){if(!modal.open)modalReturnFocus=document.activeElement;modal.className='modal '+extraClass;modal.innerHTML=`<div class="modal-head"><h2 id="modal-title">${esc(title)}</h2><button id="modal-close" class="icon-button" aria-label="Close">${icon('close')}</button></div>${body}`;bind('modal-close',()=>modal.close());modal.querySelectorAll('[data-modal-close]').forEach(b=>b.onclick=()=>modal.close());if(!modal.open)modal.showModal();requestAnimationFrame(()=>{if(!modal.open)return;const first=modal.querySelector('input:not([type=hidden]):not([disabled]),textarea:not([disabled]),select:not([disabled]),#confirm-cancel');if(first)first.focus({preventScroll:true});});}
function confirmOperation(title,description,label='Continue'){return new Promise(resolve=>{openModal(title,`<div class="modal-body"><p>${esc(description)}</p></div><div class="form-actions">${button('confirm-cancel','Cancel',null)}${button('confirm-go',label,null,/delete|remove|stop|restart|reset|publish|deploy|apply|clean|restore/i.test(title)?'danger':'primary')}</div>`);const finish=v=>{modal.close();resolve(v);};bind('confirm-cancel',()=>finish(false));bind('modal-close',()=>finish(false));bind('confirm-go',()=>finish(true));modal.addEventListener('cancel',()=>resolve(false),{once:true});});}
function metricCard(name,title,tone){return `<div class="card metric"><div class="metric-top"><span>${title}</span><span class="metric-icon ${tone}">${icon(name)}</span></div><div class="metric-value" id="${name}-value">—</div><div class="meter"><div class="meter-fill ${tone}" id="${name}-bar"></div></div><div class="metric-foot" id="${name}-detail">Reading host data…</div></div>`;}
function chartMarkup(){const width=Math.max(300,Math.floor($('#resource-chart')?.clientWidth||720)),height=225,left=38,right=width-16,top=20,bottom=191;const line=key=>samples.map((m,i)=>`${i?'L':'M'}${left+(right-left)*i/Math.max(59,samples.length-1)},${bottom-(bottom-top)*percent(m[key])/100}`).join(' ');const cpu=line('cpu'),ram=line('ram');const last=samples.at(-1);return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="CPU and RAM usage from measurements collected while this page is open">${[0,25,50,75,100].map(p=>`<path class="chart-grid" d="M${left} ${bottom-(bottom-top)*p/100}H${right}"/><text class="chart-label" x="5" y="${bottom-(bottom-top)*p/100+3}">${p}%</text>`).join('')}${samples.length>1?`<path class="chart-area" d="${cpu} L${left+(right-left)*(samples.length-1)/Math.max(59,samples.length-1)},${bottom}H${left}Z"/><path class="chart-cpu" d="${cpu}"/><path class="chart-ram" d="${ram}"/>`:''}${samples.length===1?`<circle cx="${left}" cy="${bottom-(bottom-top)*last.cpu/100}" r="3" fill="#5278ed"/>`:''}<text class="chart-label" x="${left}" y="219">${samples.length?new Date(samples[0].time).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}):''}</text><text class="chart-label" text-anchor="end" x="${right}" y="219">${samples.length>1?new Date(last.time).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}):'Collecting live samples'}</text></svg>`;}
async function overview(id){return hostOverview(id);}
function simpleContainerTable(containers,stats,actions=false){return `<div class="table-wrap"><table class="container-table"><thead><tr><th>CONTAINER</th><th>STATUS</th><th>PUBLISHED PORTS</th><th>NETWORKS</th><th>CPU / RAM</th>${actions?'<th>ACTIONS</th>':''}</tr></thead><tbody>${containers.map(c=>{const s=stats.find(x=>x.Name===c.Names),running=c.State==='running';return `<tr><td data-label="Container"><div class="table-name"><span class="table-icon">${icon('docker')}</span><span>${me.role==='admin'?`<button class="container-details-link text-button" title="${esc(c.Names)}" data-id="${c.ID}">${esc(c.Names)}</button>`:`<strong>${esc(c.Names)}</strong>`}<small title="${esc(c.Image)}">${esc(c.Image)}</small>${c.Project?`<small>${esc(c.Project)} / ${esc(c.Service)}</small>`:''}</span></div></td><td data-label="Status">${pill(running?'Running':c.State||'Stopped',running?'green':'')}<small>${esc(c.Status)}</small></td><td data-label="Published ports">${portsMarkup(c)}</td><td data-label="Networks">${networksMarkup(c.Networks)}</td><td data-label="CPU / Memory">${s?esc(s.CPUPerc):'—'}<small>${s?esc(s.MemUsage.split(' / ')[0]):'—'}</small></td>${actions?`<td data-label="Actions"><div class="row-actions">${[[running?'stop':'start',running?'stop':'play',running?'Stop':'Start'],['restart','refresh','Restart']].map(([a,i,t])=>`<button class="icon-button container-action ${a==='stop'?'danger':''}" data-id="${esc(c.ID)}" data-action="${a}" data-name="${esc(c.Names)}" title="${t} container" aria-label="${t} ${esc(c.Names)}" ${me.role==='viewer'?'disabled':''}>${icon(i)}</button>`).join('')}${me.role==='admin'?`<button class="icon-button container-asset-inspect" data-name="${esc(c.Names)}" title="Inspect asset security &amp; backup verdict" aria-label="Inspect asset ${esc(c.Names)}">${icon('shield')}</button><button class="icon-button container-details-link" data-id="${c.ID}" title="Details, logs and settings" aria-label="Details for ${esc(c.Names)}">${icon('info')}</button>`:''}</div></td>`:''}</tr>`;}).join('')}</tbody></table></div>`;}
async function watch(job,target=null,onComplete=null){activeJob=job.id;const id=generation;const output=target||$('#job-output');if(!target){openModal(job.title,`<div class="modal-body"><div id="job-state">${pill('Running','blue')}</div><pre id="job-output"></pre></div><div class="form-actions">${button('job-close','Close',null)}</div>`);bind('job-close',()=>modal.close());}const tick=async()=>{if(id!==generation)return;try{const j=await api('/api/jobs?id='+encodeURIComponent(job.id));const el=target||$('#job-output');if(el)el.textContent=j.output||'Waiting for output…';if($('#job-state'))$('#job-state').innerHTML=pill(j.state,j.state==='succeeded'?'green':j.state==='failed'?'red':'blue');if(['queued','running'].includes(j.state))setTimeout(tick,1000);else{activeJob=null;if(onComplete)await onComplete(j);notify(j.state==='succeeded'?'Operation completed.':'Operation failed. Check the output for details.',j.state==='succeeded'?'success':'error');}}catch(e){notify(e.message);}};tick();}
function dockerNavTabs(){
 return '';
}

function bindDockerSubnav(){}

async function docker(id){content.innerHTML='<div class="loading-state">Reading containers and Compose projects…</div>';const d=await api('/api/docker');if(id!==generation)return;dockerData=d;$('#container-count').textContent=d.containers.length||'';
 $$('[data-docker-nav]').forEach(b=>{const active=b.dataset.dockerNav===dockerTab;b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
 content.innerHTML=`${dockerNavTabs()}${d.errors?.length?notice('Some Docker details could not be read: '+d.errors.join(' ').slice(0,1000),'warning'):''}${!d.available?notice(d.installed?'Docker is installed, but this process cannot reach the engine. Check Docker permissions and service status.':'Docker Engine is not installed. Install it with Compose to start managing containers.','warning'):''}<div class="system-status-strip"><div><span>Engine status</span><strong>${pill(d.available?'Online · '+(d.version||'Docker'):'Unavailable',d.available?'green':'amber')}</strong></div><div><span>Running containers</span><strong>${d.containers.filter(c=>c.State==='running').length} / ${d.containers.length}</strong></div><div><span>Compose stacks</span><strong>${d.projects.length}</strong></div><div><span>Engine maintenance</span><strong>${me.role==='admin'?button('packages',d.installed?'Update engine':'Install Docker',d.installed?'refresh':'plus','secondary small'):'Read-only'}</strong></div></div><div class="card management-card" id="docker-panel"></div>`;
 bindDockerSubnav();
 bind('packages',async()=>{if(!await confirmOperation(d.installed?'Update Docker Engine?':'Install Docker & Compose?',d.installed?'Package updates may restart Docker and interrupt running containers.':'This installs Docker and Compose from configured signed Ubuntu repositories. Existing administrator permissions are required.',d.installed?'Update Docker':'Install'))return;watch(await post('/api/docker/packages',{action:d.installed?'update':'install'}));});dockerPanel();
 const pollDocker=async(force=false)=>{if(!force&&document.hidden)return;try{const next=await api('/api/docker');if(id!==generation)return;dockerData=next;if(dockerTab==='containers')containerRows();}catch(e){if(id===generation)notify(e.message);}};
 window.__cpVisibilityRefresh=()=>{if(id===generation)pollDocker(true);};
 poll=setInterval(()=>pollDocker(false),5000);
}
function dockerPanel(){const d=dockerData;
 if(dockerTab==='apps'){appStorePanel();return;}if(dockerTab==='cleanup'){cleanupPanel();return;}if(dockerTab==='networks'){networksPanel();return;}if(dockerTab==='images'){imagesPanel();return;}if(dockerTab==='registry'){registryPanel();return;}if(dockerTab==='volumes'){volumesPanel();return;}
 if(dockerTab==='containers'){$('#docker-panel').innerHTML=`<div class="toolbar"><div class="search-box">${icon('search')}<input id="container-search" aria-label="Search containers" placeholder="Search containers…"></div><div class="toolbar-group"><select id="container-filter" class="filters-select" aria-label="Filter by state"><option value="all">All statuses</option><option value="running">Running</option><option value="stopped">Stopped</option></select><span class="live"><i class="status-dot"></i>Live</span>${me.role==='admin'?button('container-create','Create container','plus','primary'):''}</div></div><div id="container-rows"></div><div class="table-footer"><span id="container-result-count"></span><span>Updates every 5 seconds</span></div>`;$('#container-search').oninput=containerRows;$('#container-filter').onchange=containerRows;bind('container-create',()=>createContainerForm());containerRows();return;}
 $('#docker-panel').innerHTML=`<div class="card-header"><div><h2>Compose projects</h2><p>Published ports, connected networks and project controls.</p></div>${me.role==='admin'?button('compose-new','Deploy project','plus','primary'):''}</div>${d.projects.length?`<div class="table-wrap"><table><thead><tr><th>PROJECT</th><th>STATUS</th><th>PUBLISHED PORTS</th><th>NETWORKS</th><th>ACTIONS</th></tr></thead><tbody>${d.projects.map(p=>`<tr><td><strong>${esc(p.Name)}</strong><small>${p.Containers?.length||0} deployed container(s)</small></td><td>${pill(p.Status,p.Status.includes('running')?'green':'')}</td><td>${portsMarkup(p,true)}</td><td>${networksMarkup(p.Networks)}</td><td><div class="toolbar-group"><button class="button secondary small compose-manage" data-project="${esc(p.Name)}">Manage</button><button class="button secondary small compose-update" data-project="${esc(p.Name)}" ${me.role!=='admin'||!d.available?'disabled':''}>${icon('refresh')}Update</button></div></td></tr>`).join('')}</tbody></table></div>`:empty('No Compose projects found','Deploy a project to manage its services here.','file',{id:'compose-empty-new',label:'Deploy project',icon:'plus'})}<div class="table-footer"><span>Update pulls configured image tags, then redeploys changed services.</span><span>Host bindings do not prove public reachability.</span></div><div id="compose-drafts"></div>`;
 bind('compose-new',newComposeForm);bind('compose-empty-new',newComposeForm);$$('.compose-manage').forEach(b=>b.onclick=action(()=>composeProjectView(b.dataset.project)));$$('.compose-update').forEach(b=>b.onclick=action(async()=>{b.disabled=true;try{await composeUpdatePreview(b.dataset.project);}finally{b.disabled=false;}}));renderComposeDrafts();
}
async function composeUpdatePreview(project){
 const plan=await post('/api/compose/update/preview',{project});
 openModal('Update '+plan.project,`<form id="compose-update-form"><div class="modal-body">${notice('Pulls fresh images for the tags already in your Compose files. Version pins and digest pins stay pinned.')}<div class="table-wrap"><table><thead><tr><th>SERVICE</th><th>IMAGE / SOURCE</th><th>REPLICAS</th></tr></thead><tbody>${plan.services.map(s=>`<tr><td><strong>${esc(s.name)}</strong></td><td><code>${esc(s.image||'Local build')}</code>${s.localBuild?'<small>Local build · rebuild optional</small>':''}</td><td>${s.replicas}</td></tr>`).join('')}</tbody></table></div>${plan.services.some(s=>s.localBuild)?'<label class="checkbox-label detail-heading"><input id="compose-rebuild" type="checkbox">Also rebuild local-build services with fresh base images</label>':''}<details class="update-files"><summary>Deployment files & working directory</summary><p class="mono field-help">${esc(plan.workingDirectory)}</p>${[...plan.files,...plan.environmentFiles].map(f=>`<p class="mono field-help">${esc(f)}</p>`).join('')}</details><ul class="operation-notes">${plan.warnings.slice(1).map(w=>`<li>${esc(w)}</li>`).join('')}</ul><p class="form-error" role="alert"></p></div><div class="form-actions">${button('compose-update-cancel','Cancel',null)}<button class="button" type="submit">${icon('refresh')}Pull images & update</button></div></form>`,'editor');
 bind('compose-update-cancel',()=>modal.close());form('compose-update-form',async()=>{const job=await post('/api/compose/update',{project:plan.project,revision:plan.revision,mode:$('#compose-rebuild')?.checked?'build':'pull',confirm:true});watch(job,null,async()=>{dockerData=await api('/api/docker');if(dockerTab==='compose'&&$('#docker-panel'))dockerPanel();});});
}
async function cleanupPanel(){
 const id=generation;$('#docker-panel').innerHTML='<div class="loading-state">Reading Docker storage usage…</div>';
 try{const usage=await api('/api/docker/disk-usage');if(id!==generation||dockerTab!=='cleanup'||!$('#docker-panel'))return;
 $('#docker-panel').innerHTML=`<div class="card-header"><div><h2>Docker storage</h2><p>Engine-reported usage and reclaimable estimates.</p></div>${button('storage-refresh','Refresh usage','refresh')}</div><div class="table-wrap"><table><thead><tr><th>RESOURCE</th><th>TOTAL</th><th>ACTIVE</th><th>SIZE</th><th>RECLAIMABLE</th></tr></thead><tbody>${usage.map(r=>`<tr><td><strong>${esc(r.Type)}</strong></td><td>${esc(r.TotalCount)}</td><td>${esc(r.Active)}</td><td>${esc(r.Size)}</td><td>${esc(r.Reclaimable)}</td></tr>`).join('')}</tbody></table></div><div class="cleanup-body">${notice('Cleanup is engine-wide, across every project. Volumes, containers and networks are never pruned by these controls.')}<div class="cleanup-options">${[['dangling-images','Dangling images','Remove untagged images that are not used by a container.'],['unused-images','All unused images','Remove tagged and untagged images not referenced by any container, including stopped containers. Saved rollback images may be removed.'],['build-cache','Build cache','Remove unused cache for the default Docker builder. Future builds may take longer.']].map(([kind,title,description])=>`<div class="cleanup-option"><div><h3>${title}</h3><p>${description}</p></div><div class="cleanup-controls"><select class="filters-select cleanup-age" data-kind="${kind}" aria-label="Minimum age for ${title}"><option value="24h">Older than 24 hours</option><option value="168h">Older than 7 days</option><option value="720h">Older than 30 days</option><option value="all">Any age</option></select><button class="button secondary cleanup-start" data-kind="${kind}" data-title="${title}">Clean up</button></div></div>`).join('')}</div><p class="field-help">Reclaimable amounts are Docker estimates before age filtering. Cleanup cannot be undone; removed images can be pulled again and cache can be rebuilt.</p></div>`;
 bind('storage-refresh',cleanupPanel);$$('.cleanup-start').forEach(b=>b.onclick=action(async()=>{const olderThan=$$('.cleanup-age').find(s=>s.dataset.kind===b.dataset.kind).value;const ageText=olderThan==='all'?'of any age':olderThan==='24h'?'older than 24 hours':olderThan==='168h'?'older than 7 days':'older than 30 days';if(!await confirmOperation('Clean up '+b.dataset.title.toLowerCase()+'?',`This removes ${b.dataset.title.toLowerCase()} ${ageText} across the Docker engine. Volumes, containers and networks are preserved. Unused image cleanup may remove rollback images; cache cleanup makes future builds slower.`,'Clean up'))return;watch(await post('/api/docker/cleanup',{kind:b.dataset.kind,olderThan,confirm:true}),null,async()=>{if(dockerTab==='cleanup'&&$('#docker-panel'))await cleanupPanel();});}));
 }catch(e){if(id===generation&&dockerTab==='cleanup'&&$('#docker-panel'))$('#docker-panel').innerHTML=empty('Docker storage is unavailable',e.message,'disk');}
}
function containerRows(){if(!$('#container-rows'))return;const active=document.activeElement,focusKey=active?.closest('#container-rows')?{id:active.dataset.id,action:active.dataset.action,classes:active.className}:null;const previousScroll=$('#container-rows .table-wrap')?.scrollLeft||0;const q=$('#container-search').value.toLowerCase(),filter=$('#container-filter').value;const rows=dockerData.containers.filter(c=>(c.Names+' '+c.Image).toLowerCase().includes(q)&&(filter==='all'||(filter==='running'?c.State==='running':c.State!=='running')));$('#container-rows').innerHTML=rows.length?simpleContainerTable(rows,dockerData.stats,true):empty('No matching containers','Try a different search or status filter.','docker');bindContainerLinks();$('#container-result-count').textContent=`Showing ${rows.length} of ${dockerData.containers.length} containers`;$$('.container-action').forEach(b=>b.onclick=action(async()=>{if(!await confirmOperation(`${b.dataset.action[0].toUpperCase()+b.dataset.action.slice(1)} container?`,`${b.dataset.name} will be ${b.dataset.action==='stop'?'stopped':b.dataset.action==='start'?'started':'restarted'}.`,b.dataset.action))return;b.disabled=true;await post('/api/docker/action',{id:b.dataset.id,action:b.dataset.action});dockerData=await api('/api/docker');containerRows();notify('Container operation completed.');}));if(focusKey){const next=[...document.querySelectorAll('#container-rows button')].find(b=>b.dataset.id===focusKey.id&&b.dataset.action===focusKey.action&&b.className===focusKey.classes);next?.focus({preventScroll:true});}const wrap=$('#container-rows .table-wrap');if(wrap)wrap.scrollLeft=previousScroll;}
async function editFile(url,label){const data=await api(url);openModal('Edit configuration',`<form id="editor-form"><div class="modal-body"><p class="field-help mono">${esc(label)}</p><textarea id="file-text" aria-label="File contents" spellcheck="false">${esc(data.text)}</textarea><p class="field-help">A backup is created before saving. External changes are checked to prevent accidental overwrites.</p><p class="form-error" role="alert"></p></div><div class="form-actions">${button('editor-cancel','Cancel',null)}<button type="submit" class="button">${icon('check')}Save changes</button></div></form>`,'editor');bind('editor-cancel',()=>modal.close());form('editor-form',async()=>{const result=await post(url,{text:$('#file-text').value,revision:data.revision});modal.close();notify('File saved. Backup: '+result.backup);});}
function systemNavTabs(){
 return '';
}

function bindSystemSubnav(){}

async function system(){disposeSystemTools();if(me.role!=='admin'){content.innerHTML=empty('Administrator access required','Your account can view resources and containers. System tools require an administrator.','lock');return;}
 $$('[data-system-nav]').forEach(b=>{const active=b.dataset.systemNav===sub;b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
 const hostAccess=await api('/api/host/status');content.innerHTML=`${systemNavTabs()}${hostAccessCard(hostAccess)}<div id="system-content"></div>`;bind('host-admin-setup',()=>hostAdminSetup(hostAccess));bindSystemSubnav();
 if(sub==='wireguard')await wireguardPage();
 if(sub==='grafana')await grafanaPage();
 if(sub==='readiness')await readinessPage();
 if(sub==='ai')await aiConnectionsPage();
 if(sub==='resources')await resourcesPage();
 if(sub==='access')await panelAccessPage();
 if(sub==='tunnel'){await tunnelPage();}
 if(sub==='firewall')await firewallPage();
 if(sub==='terminal')await terminalPage();
 if(sub==='files')await fileManagerPage();
 if(sub==='git')await gitPage();
 if(sub==='backups')await backupsPage();
 if(sub==='cron')await cronPage();
 if(sub==='notifications')await notificationsPage();
}

async function users(){if(me.role!=='admin'){content.innerHTML=empty('Administrator access required','Only administrators can manage user access.','lock');return;}content.innerHTML='<div id="identity-content"></div>';await userList();}
async function userList(){const requestGeneration=generation;const list=await api('/api/users');if(requestGeneration!==generation||view!=='users')return;$('#identity-content').innerHTML=`<div class="card management-card"><div class="toolbar"><div class="section-table-heading"><h2>Administrator &amp; operator accounts</h2><span class="count-inline">${list.length} ${list.length===1?'account':'accounts'}</span></div>${button('add-user','Add user','plus','primary')}</div><div class="table-wrap"><table class="management-table"><thead><tr><th>USER</th><th>ROLE</th><th>SIGN-IN METHOD</th><th>STATUS</th><th class="actions-column">ACTIONS</th></tr></thead><tbody>${list.map(u=>`<tr><td><div class="table-name"><span class="role-icon">${esc(u.username.slice(0,2).toUpperCase())}</span><span><strong>${esc(u.username)}</strong>${u.username===me.username?'<small>Your account</small>':''}</span></div></td><td>${pill(u.role,u.role==='admin'?'blue':'')}</td><td>${u.authSource==='local'?'Panel account':'Retired sign-in method'}</td><td>${pill(u.enabled?(u.mustChangePassword?'Setup required':'Active'):'Disabled',u.enabled?(u.mustChangePassword?'amber':'green'):'')}</td><td class="actions-column">${u.enabled?`<button class="text-button disable-user" data-id="${esc(u.id)}" data-name="${esc(u.username)}" ${u.username===me.username?'disabled':''}>Disable</button>`:'—'}</td></tr>`).join('')}</tbody></table></div></div><div class="card"><div class="card-header"><h2>Role permissions</h2><span class="muted tiny">Assigned per account</span></div><div class="quick-grid">${[['Admin','All server controls, users and settings','shield'],['Operator','Container operations and resource monitoring','docker'],['Viewer','Read-only resources and Docker inventory','user']].map(([t,d,i])=>`<div class="quick-link">${icon(i)}<span><strong>${t}</strong><small>${d}</small></span></div>`).join('')}</div></div>`;bind('add-user',addUser);$$('.disable-user').forEach(b=>b.onclick=action(async()=>{if(!await confirmOperation('Disable user?',`${b.dataset.name} will be signed out and unable to access the panel.`,'Disable user'))return;await post('/api/users/disable',{id:b.dataset.id});await userList();notify('User disabled.');}));}
function addUser(){openModal('Add panel user',`<form id="add-user-form"><div class="modal-body"><label>Username<input id="new-user" autocomplete="off" pattern="[a-zA-Z0-9._-]{3,64}" placeholder="e.g. alex" required><span class="field-help">3–64 letters, numbers, dots, underscores or hyphens.</span></label><label>Panel role<select id="new-role"><option value="viewer">Viewer</option><option value="ai-user">AI Workbench User (ii.cyberpross.cc)</option><option value="operator">Operator</option><option value="admin">Admin</option></select></label>${passwordField('new-password','Temporary password','new-password',true)}<p class="field-help">The user will change this temporary password at first sign-in.</p><p class="form-error" role="alert"></p></div><div class="form-actions">${button('user-cancel','Cancel',null)}<button class="button" type="submit">${icon('plus')}Create user</button></div></form>`);togglePassword('new-password');bind('user-cancel',()=>modal.close());form('add-user-form',async()=>{await post('/api/users',{username:$('#new-user').value,password:$('#new-password').value,role:$('#new-role').value});modal.close();await userList();notify('User created.');});}
async function render(){if(!canLeaveWebsite())return;disposeWebsiteEditor();disposeSystemTools();clearInterval(poll);const id=++generation;try{me=await api('/api/me');if(id!==generation)return;if(me.mustChangePassword){account();return;}setShell('ready');await syncNavVisibility();if(await showOAuthConsent())return;syncRouteState();$$('[data-view]').forEach(b=>{const selected=b.dataset.view===view&&(b.dataset.dockerNav?dockerTab===b.dataset.dockerNav:!b.dataset.dockerNav)&&(b.dataset.websiteNav?(b.dataset.websiteTabNav?websiteTab===b.dataset.websiteTabNav&&websiteCategory===b.dataset.websiteNav:websiteCategory===b.dataset.websiteNav):!b.dataset.websiteNav)&&(b.dataset.databaseNav?databaseCategory===b.dataset.databaseNav:!b.dataset.databaseNav)&&(b.dataset.monitoringNav?monitoringCategory===b.dataset.monitoringNav:!b.dataset.monitoringNav)&&(b.dataset.aiEngineNav?aiEngineTab===b.dataset.aiEngineNav:!b.dataset.aiEngineNav)&&(b.dataset.systemNav?sub===b.dataset.systemNav:!b.dataset.systemNav);b.classList.toggle('active',selected);if(selected)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
 const dockerTitles={containers:['Containers','Live container state, published ports and resource consumption','Docker / Containers'],apps:['1-Click App Store','Curated open-source Docker application catalog with 1-click deployment','Docker / 1-Click App Store'],compose:['Compose projects','Multi-container stacks, environment files and image updates','Docker / Compose projects'],networks:['Container networks','Bridge, host and custom overlay networks','Docker / Networks'],images:['Container images','Cached images, tags and registry pulls','Docker / Images'],volumes:['Persistent volumes','Named volumes and mount points','Docker / Volumes'],cleanup:['Storage & cleanup','Reclaim unused images and build cache safely','Docker / Storage & cleanup']};
 const websiteTitles={all:['Websites','Virtual hosts, reverse proxies, Go/Rust tracing and isolated application runtimes','Websites / All websites'],proxy:['Reverse proxy sites','Upstream forwarding and TLS termination','Websites / Reverse proxy'],static:['Static websites','Atomic directory deployments with Nginx and Coraza validation','Websites / Static websites'],node:['Node.js applications','Isolated Node.js container runtimes','Websites / Node.js'],php:['PHP applications','Isolated PHP-FPM container runtimes','Websites / PHP'],python:['Python applications','Isolated Python container runtimes','Websites / Python'],go:['Go applications','Traced Go services, compiled binaries and isolated Go container runtimes','Websites / Go'],rust:['Rust applications','Traced Rust/Cargo services, compiled binaries and isolated Rust container runtimes','Websites / Rust'],runtimes:['Application runtimes','Official container images for Node.js, Python, PHP, Go and Rust','Websites / Runtimes'],engine:['Web engine','Native Nginx / OpenResty routing engine and recovery','Websites / Web engine']};
 const monitoringTitles={console:['Monitoring Console','Inbuilt real-time host telemetry, live resource charts & AI Copilot','Monitoring / Inbuilt Console'],uptime:['Uptime & SSL Monitor','Continuous HTTP/HTTPS/TCP endpoint availability, latency sparklines & TLS expiry alerts','Monitoring / Uptime & SSL'],logs:['Log Explorer','Unified correlated log viewer across Docker, Nginx, systemd and CrowdSec','Monitoring / Log Explorer'],setup:['AI & Settings','Configure AI API keys, local telemetry and panel load polling','Monitoring / AI & Settings'],metrics:['Metrics & Graphify','Prometheus exposition and Graphify 35x–77x token-optimized knowledge graph','Monitoring / Metrics & Graphify'],health:['Health & Repairs','Autonomous service, container, SMART disk and storage health monitor','Monitoring / Health & Repairs']};
 const aiEngineTitles={overview:['AI Engine · Overview','CyberPross Legacy GPU Bridge (CP-LGB) live health, workers, models and hardware telemetry','AI Engine / Overview'],models:['AI Engine · Models','Local GGUF registry, header validation, resumable downloads and worker allocation','AI Engine / Models'],knowledge:['AI Engine · Knowledge Base','Local Ubuntu, TLDR, Kali Linux, OWASP & custom RAG knowledge index (<5ms FTS5 retrieval)','AI Engine / Knowledge Base'],sandbox:['AI Engine · Sandbox & Micro-VM','Isolated Rust Virtual Browser, Firejail execution sandbox, KVM Micro-VM & audit trail','AI Engine / Sandbox & VM'],hardware:['AI Engine · Hardware','CPU AVX2/FMA, Vulkan physical vs software GPUs, FP16 compatibility and thermal profiles','AI Engine / Hardware'],workers:['AI Engine · Workers','Isolated CPU and Vulkan GPU llama-server worker process supervision','AI Engine / Workers'],api:['AI Engine · API Management','Hashed inference API keys, rate limiting and live OpenAI-compatible Playground','AI Engine / API Management'],mapping:['AI Engine · API Mapping','External model aliases, execution policies, fallbacks and Docker/n8n/Open WebUI configs','AI Engine / API Mapping'],performance:['AI Engine · Performance','Controlled llama-bench comparisons and measured scheduler recommendations','AI Engine / Performance'],monitoring:['AI Engine · Monitoring','5-second sampled telemetry, P50/P95/P99 latency, TTFT and Prometheus /metrics','AI Engine / Monitoring'],services:['AI Engine · Services','Scoped systemd lifecycle management for cp-lgb.service','AI Engine / Services'],logs:['AI Engine · Logs','Redacted systemd, gateway, worker logs and management audit trail','AI Engine / Logs'],settings:['AI Engine · Settings','Validated /etc/cp-lgb/config.toml editor with atomic writes and rollback','AI Engine / Settings'],updates:['AI Engine · Updates','Binary SHA-256 verification, staged Rust build/test upgrade and rollback','AI Engine / Updates']};
 const systemTitles={resources:['Resources & AI stack','Stop/start AI services and clear reclaimable disk cache to reduce load','System / Resources & AI'],firewall:['Firewall','UFW host packet filtering and port rules','System / Firewall'],terminal:['Terminal','Interactive root PTY shell, quick diagnostics and session logging','System / Terminal'],files:['File manager','Browse, edit, upload and atomically manage server files','System / File manager'],git:['Git Repositories','Local Git server, GitHub backup mirrors & offline disaster recovery','System / Git Repositories'],backups:['Cloud Backups & S3','Automated multi-target S3/R2 cloud backups with AES-256 encryption','System / Backups'],cron:['Crontab Tasks','Autonomous task scheduler, periodic maintenance and command execution','System / Crontab'],notifications:['Alert Notifications','Multi-channel dispatches (Telegram, Discord, Slack, SMTP)','System / Notifications'],tunnel:['Cloudflare Tunnel','Outbound edge connectors and public hostname routing','System / Cloudflare Tunnel'],wireguard:['WireGuard VPN','Private encrypted mesh interfaces and split-tunnel client profiles','System / WireGuard'],readiness:['Production readiness','Automated verification checks and release integrity','System / Readiness'],ai:['AI connections','Remote MCP server access, OAuth clients and Graphify tools','System / AI connections'],access:['Panel address','Trusted HTTPS origin for authentication, cookies and WebSockets','System / Panel address']};
 const dbNames={all:'All databases',mysql:'MySQL',postgresql:'PostgreSQL',redis:'Redis',mariadb:'MariaDB'};
 const ftpTitles={accounts:['FTP · Accounts & Folder Mapping','Create native Pure-FTPd accounts, map host directories and manage credentials','FTP / Accounts & Mapping'],settings:['FTP · Reverse Proxy & Security','Configure Nginx FTP/FTPS stream proxy, HTTPS endpoint, passive ports and TLS certificates','FTP / Proxy & Security'],service:['FTP · Service & Logs','Pure-FTPd lifecycle controls, active sessions and transfer audit logs','FTP / Service & Logs']};
 const headingMap={
  overview:['Overview','Real-time host telemetry, mounted storage and active workloads','Overview'],
  docker:dockerTitles[dockerTab]||dockerTitles.containers,
  git:['Git Server & Backups','Self-hosted Git repositories, automated GitHub mirrors & offline disaster recovery','Git Server'],
  ftp:ftpTitles[ftpTab]||ftpTitles.accounts,
  websites:websiteTab!=='sites'?websiteTitles[websiteTab]:(websiteTitles[websiteCategory]||websiteTitles.all),
  databases:[dbNames[databaseCategory]||'Databases','Native APT-managed database services and cluster controls','Databases / '+(dbNames[databaseCategory]||'All')],
  monitoring:monitoringTitles[monitoringCategory]||monitoringTitles.console,
  'ai-engine':aiEngineTitles[aiEngineTab]||aiEngineTitles.overview,
  system:systemTitles[sub]||systemTitles.firewall,
  users:['Users & Roles','Manage panel administrators, operators and role permissions','Users & Roles'],
  tasks:['Tasks & Audit','Durable privileged jobs, transactional rollbacks and security audit trail','Tasks & Audit'],
  appearance:['Appearance & Themes','Personalize panel accent colors, dark/light mode, and interface density','Appearance & Themes']
 };
 if(view==='waf'||view==='security'){view='overview';location.hash='#/overview';}
 setHeading(...(headingMap[view]||['Overview','','Overview']));
 document.body.dataset.view=view;content.innerHTML='<div class="loading-state">Loading your workspace…</div>';if(view==='overview')await overview(id);if(view==='applications'){view='websites';await websitesPage(id);}if(view==='docker')await docker(id);if(view==='git')await gitPage();if(view==='ftp')await ftpPage(id);if(view==='monitoring')await monitoringPage();if(view==='ai-engine')await aiEnginePage(id);if(view==='system')await system();if(view==='websites')await websitesPage(id);if(view==='databases')await databasesPage(id);if(view==='tasks')await tasksPage();if(view==='users')await users();if(view==='appearance')await appearancePage();}catch(e){if(id!==generation)return;if(e.status===401){await login();}else{content.innerHTML=`<div class="card">${empty('Unable to load this section',e.message,'info')}</div>`;notify(e.message);}}}
const ACCENT_PRESETS=[
 {id:'gold',name:'Imperial Gold',desc:'Luxury brushed metallic gold & warm amber. Mission-control elegance with maximum readability.',primary:'#f59e0b',gradient:'linear-gradient(135deg, #f59e0b, #d97706)'},
 {id:'emerald',name:'Cyber Emerald',desc:'High-tech terminal emerald green. Matrix & hacker aesthetic.',primary:'#10b981',gradient:'linear-gradient(135deg, #10b981, #059669)'},
 {id:'sapphire',name:'Electric Sapphire (Default)',desc:'Crisp corporate azure & royal blue. Clean developer aesthetic.',primary:'#3b82f6',gradient:'linear-gradient(135deg, #3b82f6, #1d4ed8)'},
 {id:'violet',name:'Amethyst Violet',desc:'Futuristic neon purple & electric violet. Cyberpunk vibe.',primary:'#a855f7',gradient:'linear-gradient(135deg, #a855f7, #7e22ce)'},
 {id:'crimson',name:'Crimson Ruby',desc:'High-urgency scarlet & vivid rose. High-contrast operations.',primary:'#f43f5e',gradient:'linear-gradient(135deg, #f43f5e, #be123c)'},
 {id:'slate',name:'Titanium Slate',desc:'Sleek minimalist monochrome titanium. Distraction-free focus.',primary:'#94a3b8',gradient:'linear-gradient(135deg, #94a3b8, #475569)'}
];
function getAppearanceSettings(){
 try{
  return {
   theme:localStorage.getItem('panel-theme')||'dark',
   accent:localStorage.getItem('panel-accent')||'sapphire',
   density:localStorage.getItem('panel-density')||'comfortable'
  };
 }catch{
  return {theme:'dark',accent:'sapphire',density:'comfortable'};
 }
}
function applyAppearanceSettings(opts={}){
 const current=Object.assign(getAppearanceSettings(),opts);
 try{
  if(opts.theme)localStorage.setItem('panel-theme',opts.theme);
  if(opts.accent)localStorage.setItem('panel-accent',opts.accent);
  if(opts.density)localStorage.setItem('panel-density',opts.density);
 }catch{}
 const root=document.documentElement;
 if(current.theme==='auto'){
  const prefersDark=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme=prefersDark?'dark':'light';
 }else{
  root.dataset.theme=current.theme;
 }
 root.dataset.accent=current.accent;
 root.dataset.density=current.density;
}
async function appearancePage(){
 const s=getAppearanceSettings();
 content.innerHTML=`
  <div class="card appearance-hero-card">
   <div class="card-header">
    <div>
     <h2>Workspace appearance</h2>
     <p>Select your primary accent color, dark or light mode, and interface density. All preferences take effect instantly and stay saved.</p>
    </div>
    <div class="row-actions">
     <button id="theme-reset" class="button secondary" type="button">${icon('refresh')} Restore defaults</button>
    </div>
   </div>
  </div>

  <div class="card">
   <div class="card-header">
    <h2>Accent color</h2>
    <span class="muted tiny">Select primary button and system highlight color</span>
   </div>
   <div class="appearance-accent-grid">
    ${ACCENT_PRESETS.map(p=>`
     <button type="button" class="appearance-accent-card ${s.accent===p.id?'active':''}" data-accent="${p.id}" aria-pressed="${s.accent===p.id}">
      <span aria-hidden="true" class="appearance-swatch swatch-${esc(p.id)}"></span>
      <strong>${esc(p.name)}</strong>
      ${s.accent===p.id?icon('check'):''}
     </button>
    `).join('')}
   </div>
  </div>

  <div class="appearance-options-grid">
   <div class="card">
    <div class="card-header">
     <h2>Color mode</h2>
     <span class="muted tiny">Dark, Light or System sync</span>
    </div>
    <div class="appearance-mode-options">
     <button class="appearance-mode-btn ${s.theme==='dark'?'active':''}" data-mode="dark" aria-pressed="${s.theme==='dark'}" type="button">
      <span class="mode-icon">${icon('shield')}</span>
      <strong>Dark Mode</strong>
      <small>Dark surfaces for low-light rooms.</small>
     </button>
     <button class="appearance-mode-btn ${s.theme==='light'?'active':''}" data-mode="light" aria-pressed="${s.theme==='light'}" type="button">
      <span class="mode-icon">${icon('sun')}</span>
      <strong>Light Mode</strong>
      <small>Light surfaces for bright rooms.</small>
     </button>
     <button class="appearance-mode-btn ${s.theme==='auto'?'active':''}" data-mode="auto" aria-pressed="${s.theme==='auto'}" type="button">
      <span class="mode-icon">${icon('cpu')}</span>
      <strong>Auto (System)</strong>
      <small>Matches operating system color scheme.</small>
     </button>
    </div>
   </div>

   <div class="card">
    <div class="card-header">
     <h2>Display density</h2>
     <span class="muted tiny">Padding and information density</span>
    </div>
    <div class="appearance-density-options">
     <button class="appearance-density-btn ${s.density==='comfortable'?'active':''}" data-density="comfortable" aria-pressed="${s.density==='comfortable'}" type="button">
      <span class="density-icon">${icon('overview')}</span>
      <strong>Comfortable</strong>
      <small>Generous touch targets and comfortable breathing room.</small>
     </button>
     <button class="appearance-density-btn ${s.density==='compact'?'active':''}" data-density="compact" aria-pressed="${s.density==='compact'}" type="button">
      <span class="density-icon">${icon('docker')}</span>
      <strong>Compact</strong>
      <small>Tighter padding and higher data density for NOC displays.</small>
     </button>
    </div>
   </div>
  </div>

  <div class="card appearance-preview-card">
   <div class="card-header">
    <h2>Interactive Live Preview</h2>
    <span class="muted tiny">How your buttons and controls render right now</span>
   </div>
   <div class="appearance-preview-content">
    <div class="preview-group">
     <span class="preview-label">Buttons</span>
     <div class="row-actions">
      <button class="button" type="button">${icon('check')} Primary Button</button>
      <button class="button secondary" type="button">${icon('refresh')} Secondary</button>
      <button class="button danger" type="button">${icon('trash')} Danger Action</button>
      <button class="button ghost" type="button">${icon('info')} Ghost Button</button>
     </div>
    </div>
    <div class="preview-group">
     <span class="preview-label">Status Pills &amp; Badges</span>
     <div class="row-actions">
      <span class="pill green"><i class="status-dot"></i>Service Active</span>
      <span class="pill primary">Primary Highlight</span>
      <span class="pill amber">Warning Alert</span>
      <span class="pill red">Denied</span>
      <span class="pill">Neutral / Muted</span>
     </div>
    </div>
    <div class="preview-group">
     <span class="preview-label">Sample Data Table Row</span>
     <div class="table-wrap">
      <table class="management-table">
       <thead>
        <tr><th>RESOURCE</th><th>TYPE</th><th>STATUS</th><th>ACTIONS</th></tr>
       </thead>
       <tbody>
        <tr>
         <td><strong class="table-primary">cyberpross-core</strong><small>nginx:alpine &middot; 0.0.0.0:443</small></td>
         <td><span class="pill primary">Production Container</span></td>
         <td><span class="pill green"><i class="status-dot"></i>Healthy</span></td>
         <td>
          <div class="row-actions">
           <button class="button small" type="button">${icon('play')} Start</button>
           <button class="button secondary small" type="button">Inspect</button>
          </div>
         </td>
        </tr>
       </tbody>
      </table>
     </div>
    </div>
   </div>
  </div>
 `;

 $$('.appearance-accent-card').forEach(c=>c.onclick=()=>{
  const accent=c.dataset.accent;
  applyAppearanceSettings({accent});
  appearancePage();
  content.querySelector('[data-accent="'+accent+'"]')?.focus();
  notify('Accent theme set to '+(ACCENT_PRESETS.find(p=>p.id===accent)?.name||accent));
 });

 $$('.appearance-mode-btn').forEach(b=>b.onclick=()=>{
  const theme=b.dataset.mode;
  applyAppearanceSettings({theme});
  appearancePage();
  content.querySelector('[data-mode="'+theme+'"]')?.focus();
  notify('Color mode set to '+theme);
 });

 $$('.appearance-density-btn').forEach(b=>b.onclick=()=>{
  const density=b.dataset.density;
  applyAppearanceSettings({density});
  appearancePage();
  content.querySelector('[data-density="'+density+'"]')?.focus();
  notify('Display density set to '+density);
 });

 bind('theme-reset',()=>{
  applyAppearanceSettings({accent:'sapphire',theme:'dark',density:'comfortable'});
  appearancePage();
  $('#theme-reset')?.focus();
  notify('Default appearance restored.');
 });
}

// ==========================================================================
// Collapsible navigation tree: main menus + submenus, grouped sections.
// State persists in localStorage; navigating into a section always expands it.
// ==========================================================================
const NAV_TREE_KEY='panel-nav-tree',NAV_SECTIONS_KEY='panel-nav-sections';
const NAV_CHEV='<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
function navJSON(key){try{const v=JSON.parse(localStorage.getItem(key));return v&&typeof v==='object'&&!Array.isArray(v)?v:{}}catch{return{}}}
function navSave(key,value){try{localStorage.setItem(key,JSON.stringify(value))}catch{}}
function subnavFor(view){return document.querySelector(`.${view}-subnav, .security-subnav[data-owner="${view}"]`)||[...document.querySelectorAll('#sidebar nav [class$="-subnav"]')].find(el=>el.classList.contains(`${view}-subnav`));}
function parentLinkFor(view){return document.querySelector(`#sidebar nav .nav-link[data-view="${view}"]:not(.nav-child)`);}

function initNavTree(){
  const nav=document.querySelector('#sidebar nav');
  if(!nav||nav.dataset.treeReady)return;
  nav.dataset.treeReady='1';

  // Add chevron toggles to parent links that own a subnav.
  [...nav.querySelectorAll('.nav-link[data-view]:not(.nav-child)')].forEach(link=>{
    const sub=subnavFor(link.dataset.view);
    if(!sub)return;
    if(!sub.id)sub.id='subnav-'+link.dataset.view;
    if(link.querySelector('.nav-tree-chevron'))return;
    const chev=document.createElement('span');
    chev.className='nav-tree-chevron nav-tree-toggle';
    chev.dataset.for=link.dataset.view;
    chev.innerHTML=NAV_CHEV;
    link.appendChild(chev);
    link.setAttribute('aria-controls',sub.id);
  });

  const collapsed=()=>navJSON(NAV_TREE_KEY);

  // Chevron click: toggle submenu open/closed state (persisted).
  nav.addEventListener('click',e=>{
    const chev=e.target.closest('.nav-tree-toggle');
    if(chev){e.preventDefault();e.stopPropagation();toggleSubnav(chev.dataset.for);return;}
  },true);

  // Keep submenus open for the currently active view.
  const col=collapsed();
  const subs=nav.querySelectorAll('[class$="-subnav"]');
  subs.forEach(sub=>{
    const view=sub.className.match(/([a-z-]+)-subnav/);
    if(!view)return;
    const v=view[1];
    const link=parentLinkFor(v);if(!link)return;
    const show=!col[v];
    sub.classList.toggle('nav-open',show);
    sub.classList.toggle('nav-closed',!show);
    link.setAttribute('aria-expanded',show?'true':'false');
  });
}


function toggleSubnav(view,force){
  const col=collapsed();
  const isCol=col[view]===true;
  const next=typeof force==='boolean'?force:!isCol;
  if(next)col[view]=true;else delete col[view];
  navSave(NAV_TREE_KEY,col);
  const sub=document.getElementById(`subnav-${view}`);
  const link=document.querySelector(`#sidebar nav .nav-link[data-view="${view}"]:not(.nav-child)`);
  if(sub){sub.classList.toggle('nav-open',next);sub.classList.toggle('nav-closed',!next);}
  if(link){link.setAttribute('aria-expanded',next?'true':'false');}
}

// Minimized rail: position icon-only submenu flyouts with fixed coordinates so
// they escape the sidebar's scroll container instead of being clipped by it.
function initRailFlyouts(){
  const nav=document.querySelector('#sidebar nav');
  if(!nav||nav.dataset.flyoutsReady)return;
  nav.dataset.flyoutsReady='1';
  const subOf=g=>g.querySelector('[class$="-subnav"]');
  const place=g=>{
    const sub=subOf(g);if(!sub)return;
    const r=g.getBoundingClientRect();
    const h=sub.offsetHeight||220;
    sub.style.position='fixed';
    sub.style.top=Math.max(8,Math.min(r.top-6,window.innerHeight-h-8))+'px';
    sub.style.left=(r.right+10)+'px';
  };
  let active=null;
  const clear=g=>{const sub=subOf(g);if(sub){sub.style.position='';sub.style.top='';sub.style.left='';}if(active===g)active=null;};
  const rail=()=>document.body.classList.contains('nav-compact')||document.body.classList.contains('sidebar-collapsed');
  nav.addEventListener('mouseover',e=>{if(!rail())return;const g=e.target.closest('.nav-item-group');if(g){active=g;place(g);}});
  nav.addEventListener('mouseout',e=>{const g=e.target.closest('.nav-item-group');if(g&&!g.contains(e.relatedTarget))clear(g);});
  nav.addEventListener('focusin',e=>{if(!rail())return;const g=e.target.closest('.nav-item-group');if(g){active=g;place(g);}});
  nav.addEventListener('focusout',e=>{const g=e.target.closest('.nav-item-group');if(g&&!g.contains(e.relatedTarget))clear(g);});
  const reposition=()=>{if(active&&rail())place(active);};
  window.addEventListener('resize',reposition);
  document.querySelector('#sidebar').addEventListener('scroll',reposition,{passive:true});
}

// Dynamic nav visibility: auto-hide items whose backend endpoints are unavailable
// (e.g. after Security Center removal). Fetches /api/ai/catalog path list and
// hides any nav item whose API prefix isn't advertised.
let navVisibilitySynced=false;
async function syncNavVisibility(){
  if(navVisibilitySynced)return;
  try{
    const cat=await api('/api/ai/catalog',{credentials:'same-origin',headers:{'X-Panel-Intent':'manage'}});
    const paths=new Set((cat.paths||[]).map(p=>String(p)));
    const has=p=>paths.has(p)||Array.from(paths).some(x=>x.startsWith(p));
    const always=['overview','appearance','users','tasks'];
    const viewPaths={
      docker:'/api/docker',websites:'/api/websites',databases:'/api/databases',
      ftp:'/api/ftp',git:'/api/git','ai-engine':'/api/ai-engine',monitoring:'/api/metrics',
      system:'/api/host/status',
    };
    $$('#sidebar nav .nav-link[data-view]:not(.nav-child)').forEach(b=>{
      const v=b.dataset.view;
      if(always.includes(v))return;
      const prefix=viewPaths[v];
      if(prefix&&!has(prefix)){const g=b.closest('.nav-item-group');if(g)g.style.display='none';else{b.style.display='none';const sub=subnavFor(v);if(sub)sub.style.display='none';}}
    });
    // Explicitly hide retired security/waf entries
    $$('#sidebar nav .nav-link[data-view="security"],#sidebar nav .nav-link[data-view="waf"]').forEach(b=>{b.style.display='none';});
    navVisibilitySynced=true;
  }catch{}
}

icons();startTaskMonitor();startAutomaticUpdates();initAiAssistant();initCommandPalette();applyAppearanceSettings();initNavTree();initRailFlyouts();
$$('[data-view]').forEach(b=>b.onclick=()=>{if(!canLeaveWebsite())return;if(b.dataset.view==='docker'){dockerTab=b.dataset.dockerNav||dockerTab||'containers';}if(b.dataset.view==='websites'){websiteCategory=b.dataset.websiteNav||'all';websiteTab=b.dataset.websiteTabNav||'sites';}if(b.dataset.view==='databases'){databaseCategory=b.dataset.databaseNav||'all';nativeDatabaseTab='service';}if(b.dataset.view==='monitoring'){monitoringCategory=b.dataset.monitoringNav||monitoringCategory||'console';}if(b.dataset.view==='ai-engine'){aiEngineTab=b.dataset.aiEngineNav||aiEngineTab||'overview';}if(b.dataset.view==='ftp'){ftpTab=b.dataset.ftpNav||ftpTab||'accounts';}if(b.dataset.view==='system'&&b.dataset.systemNav){sub=b.dataset.systemNav;}if(b.dataset.view==='waf'||b.dataset.view==='security'){route('overview');return;}route(b.dataset.view);});window.addEventListener('hashchange',()=>{const before=JSON.stringify([view,sub,dockerTab,websiteCategory,websiteTab,databaseCategory,monitoringCategory,aiEngineTab,ftpTab]);restoreRouteState();if(JSON.stringify([view,sub,dockerTab,websiteCategory,websiteTab,databaseCategory,monitoringCategory,aiEngineTab,ftpTab])!==before)render();});bind('refresh',render);bind('account',async()=>{me=await api('/api/me');account();});bind('logout',async()=>{await post('/api/logout');document.body.classList.remove('nav-open');await login();});bind('theme',()=>{const current=document.documentElement.dataset.theme==='dark'?'light':'dark';applyAppearanceSettings({theme:current});});bind('mobile-menu',toggleSidebar);bind('nav-dismiss',()=>{document.body.classList.remove('nav-open');updateSidebarControl();$('#mobile-menu').focus();});bind('nav-backdrop',()=>{document.body.classList.remove('nav-open');updateSidebarControl();});document.addEventListener('keydown',e=>{if(e.key==='Escape'){document.body.classList.remove('nav-open');updateSidebarControl();}});window.addEventListener('resize',()=>{if($('#resource-chart'))$('#resource-chart').innerHTML=chartMarkup();});document.addEventListener('visibilitychange',()=>{if(!document.hidden&&typeof window.__cpVisibilityRefresh==='function')window.__cpVisibilityRefresh();});initializeSidebar();restoreRouteState();render();

// Apply shared presentation semantics to every resource view, including live rows.
function enhanceWorkspace(){
 document.querySelectorAll('.table-wrap').forEach(w=>{if(!w.hasAttribute('tabindex'))w.tabIndex=0;if(!w.hasAttribute('aria-label')){const heading=w.closest('.card')?.querySelector('h2')?.textContent;w.setAttribute('role','region');w.setAttribute('aria-label',(heading||document.getElementById('title').textContent)+' table');}});
 document.querySelectorAll('table').forEach(t=>{t.setAttribute('role','table');const headings=[...t.querySelectorAll('thead th')];headings.forEach(h=>{h.scope='col';if(h.textContent===h.textContent.toUpperCase()){const label=h.textContent.toLowerCase().replace(/\b(cpu|ram|ip|ipv4|ipv6|udp|tcp|https|http|sso|id|tls)\b/g,w=>w.toUpperCase()).replace(/^[a-z]/,c=>c.toUpperCase());if(label!==h.textContent)h.textContent=label;}});t.querySelectorAll('tr').forEach(r=>r.setAttribute('role','row'));t.querySelectorAll('td').forEach(c=>{c.setAttribute('role','cell');if(!c.hasAttribute('data-label')&&headings[c.cellIndex])c.dataset.label=headings[c.cellIndex].textContent;});});
 document.querySelectorAll('.tabs').forEach(g=>{if(g.getAttribute('role')==='tablist')return;g.setAttribute('role','group');g.setAttribute('aria-label','Section navigation');g.querySelectorAll('.tab').forEach(b=>b.setAttribute('aria-pressed',String(b.classList.contains('active'))));});
 document.querySelectorAll('input[id],select[id],textarea[id]').forEach(e=>{if(!e.name)e.name=e.id;});
}
let workspaceDecorationPending=false;
const workspaceObserver=new MutationObserver(()=>{if(workspaceDecorationPending)return;workspaceDecorationPending=true;requestAnimationFrame(()=>{workspaceDecorationPending=false;enhanceWorkspace();});});
workspaceObserver.observe(content,{childList:true,subtree:true});workspaceObserver.observe(modal,{childList:true,subtree:true});enhanceWorkspace();

let recentAuthenticationRequest=null;
function recentAuthentication(mfaEnabled){
 if(recentAuthenticationRequest)return recentAuthenticationRequest;
 recentAuthenticationRequest=new Promise((resolve,reject)=>{
  const box=document.createElement('dialog'),previous=document.activeElement;let complete=false;
  box.className='modal';box.setAttribute('aria-labelledby','stepup-title');
  box.innerHTML=`<div class="modal-head"><h2 id="stepup-title">Verify your identity</h2><button class="icon-button" type="button" data-stepup-close aria-label="Cancel verification">${icon('close')}</button></div><form id="stepup-form"><div class="modal-body"><p>Verify your password${mfaEnabled?' and authenticator or unused backup code':''} to continue the change you selected.</p>${passwordField('stepup-password','Current password','current-password')}${mfaEnabled?'<label>Authenticator or unused backup code<input id="stepup-code" autocomplete="one-time-code" maxlength="128" required></label>':''}<p class="form-error" role="alert"></p></div><div class="form-actions"><button type="button" class="button secondary" data-stepup-cancel>Cancel</button><button type="submit" class="button">Verify and continue</button></div></form>`;
  const close=()=>box.close();box.querySelector('[data-stepup-close]').onclick=close;box.querySelector('[data-stepup-cancel]').onclick=close;
  box.addEventListener('close',()=>{box.remove();if(document.contains(previous))previous.focus();if(!complete)reject(Error('Verification cancelled. No change was performed.'));},{once:true});
  document.body.append(box);togglePassword('stepup-password');
  form('stepup-form',async()=>{await post('/api/account/reauth',{currentPassword:box.querySelector('#stepup-password').value,code:box.querySelector('#stepup-code')?.value.trim()});complete=true;box.close();resolve();});
  box.showModal();box.querySelector('#stepup-password').focus();
 }).finally(()=>{recentAuthenticationRequest=null;});
 return recentAuthenticationRequest;
}


/* --- Phase 1-5 Strategic Extensions: App Store, Cloud Backups, Crontab & AI Assistant --- */
async function appStorePanel(){
  $('#docker-panel').innerHTML='<div class="loading-state">Loading application catalog…</div>';
  try{
    const apps=await api('/api/apps/catalog');
    if(!apps||!apps.length){
      $('#docker-panel').innerHTML=empty('No applications available','Unable to read application catalog.','docker');
      return;
    }
    $('#docker-panel').innerHTML=`<div class="card-header">
      <div><h2>1-Click Application Store</h2><p>Deploy production-ready open-source stacks with automated reverse proxying and persistent volumes.</p></div>
      <div class="toolbar-group">
        <span class="count-inline">${apps.length} verified templates</span>
      </div>
    </div>
    <div class="app-catalog-grid">
      ${apps.map(a=>`
        <div class="app-card" data-app="${esc(a.id)}">
          <div class="app-card-head">
            <div class="app-icon">${a.icon||'📦'}</div>
            <div class="app-title-group">
              <h3>${esc(a.name)}</h3>
              <small class="muted">${esc(a.category)} · Port ${a.defaultPort}</small>
            </div>
          </div>
          <p class="app-desc">${esc(a.description)}</p>
          <div class="app-card-footer">
            ${a.installed?pill('Installed','green'):pill('Ready','blue')}
            <button type="button" class="button ${a.installed?'secondary':'primary'} small deploy-app-btn" data-id="${esc(a.id)}" data-name="${esc(a.name)}">
              ${a.installed?'Deploy Another':'1-Click Deploy'}
            </button>
          </div>
        </div>
      `).join('')}
    </div>`;

    $$('.deploy-app-btn').forEach(b=>{
      b.onclick=action(async()=>{
        const detail=await api('/api/apps/catalog?id='+encodeURIComponent(b.dataset.id));
        openDeployAppModal(detail);
      });
    });
  }catch(e){
    $('#docker-panel').innerHTML=empty('Catalog unavailable',e.message,'docker');
  }
}

function openDeployAppModal(app){
  openModal('Deploy '+app.name,`<form id="app-deploy-form">
    <div class="modal-body">
      <div class="form-grid">
        <label>Stack Name<input name="name" value="${esc(app.id)}" required pattern="[a-z0-9_-]{2,32}"></label>
        <label>Host Port<input name="port" type="number" min="1024" max="65535" value="${app.suggestedPort||app.defaultPort}" required></label>
        <label class="span-2">Custom Subdomain / Proxy (optional)<input name="domain" placeholder="e.g. ${esc(app.id)}.yourdomain.com"><span class="field-help">Automatically configures Nginx reverse proxy for this domain.</span></label>
      </div>
      ${(app.envSchema||[]).length?`<h4 class="u-mt-14 u-mb-8">Environment Configuration</h4>
        <div class="form-grid">
          ${app.envSchema.map(f=>`<label class="${f.secret?'span-2':''}">
            ${esc(f.label||f.key)}
            <input name="env_${esc(f.key)}" type="${f.secret?'password':'text'}" value="${esc(f.default||'')}" ${f.required?'required':''}>
          </label>`).join('')}
        </div>`:''}
      <p class="field-help">Creates an isolated Docker Compose project, provisions storage volumes, and starts the container stack.</p>
      <p class="form-error" role="alert"></p>
    </div>
    <div class="form-actions">
      <button type="button" class="button secondary" data-modal-close="true">Cancel</button>
      <button type="submit" class="button primary">${icon('plus')}Deploy Stack</button>
    </div>
  </form>`,'editor');

  form('app-deploy-form',async e=>{
    const f=new FormData(e);
    const name=f.get('name')?.trim();
    const port=Number(f.get('port'));
    const domain=f.get('domain')?.trim()||undefined;
    const env={};
    for(const [k,v] of f.entries()){
      if(k.startsWith('env_')) env[k.slice(4)]=v;
    }
    modal.close();
    const job=await post('/api/apps/deploy',{appId:app.id,name,port,env,domain,confirm:true});
    watch(job,null,async()=>{
      dockerTab='containers';
      route('docker');
      notify(`Application ${name} deployed successfully!`);
    });
  });
}

let gitFilterMode = 'all';
let gitSearchQuery = '';

async function gitPage(){
  const target = view==='git' ? content : ($('#system-content')||content);
  target.innerHTML='<div class="loading-state">Loading local Git server and repositories…</div>';
  try{
    const [git, deployData] = await Promise.all([
      api('/api/git/status').catch(e=>({active:false,repos:[],error:e.message})),
      api('/api/git/deploy').catch(()=>({pipelines:[],webhookBase:''}))
    ]);
    const pipelines = Array.isArray(deployData.pipelines) ? deployData.pipelines : [];
    const webhookBase = deployData.webhookBase || (location.origin + '/api/git/deploy/webhook/');
    const repos = Array.isArray(git.repos) ? git.repos : [];
    const mirrors = repos.filter(r => r.mirror);
    const hosted = repos.filter(r => !r.mirror);
    const totalKb = repos.reduce((sum, r) => sum + (Number(r.size) || 0), 0);
    const domain = git.domain || 'git.cyberpross.cc';
    const giteaUrl = git.giteaUrl || `https://${domain}`;

    function fmtSize(kb){
      const n = typeof kb === 'number' ? kb : parseInt(kb, 10);
      if(!n || isNaN(n)) return '0 KB';
      if(n < 1024) return n + ' KB';
      if(n < 1024 * 1024) return (n / 1024).toFixed(1) + ' MB';
      return (n / (1024 * 1024)).toFixed(2) + ' GB';
    }

    function fmtInterval(iv){
      if(!iv) return 'Disabled';
      if(iv==='24h0m0s'||iv==='24h') return 'Daily (24h)';
      if(iv==='12h0m0s'||iv==='12h') return 'Every 12h';
      if(iv==='8h0m0s'||iv==='8h') return 'Every 8h';
      if(iv==='4h0m0s'||iv==='4h') return 'Every 4h';
      if(iv==='1h0m0s'||iv==='1h') return 'Hourly';
      return iv;
    }

    function fmtUpdated(r){
      const raw = r.mirrorLastSync && !String(r.mirrorLastSync).startsWith('1970-') ? r.mirrorLastSync : r.updatedAt;
      if(!raw) return '—';
      const d = new Date(raw);
      if(isNaN(d.getTime())) return '—';
      return d.toLocaleDateString([],{month:'short',day:'numeric'}) + ' · ' + d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
    }

    function filteredRepos(){
      const q = gitSearchQuery.trim().toLowerCase();
      return repos.filter(r => {
        if(gitFilterMode === 'mirrors' && !r.mirror) return false;
        if(gitFilterMode === 'hosted' && r.mirror) return false;
        if(q){
          const hay = `${r.name||''} ${r.fullName||''} ${r.description||''} ${r.originalUrl||''}`.toLowerCase();
          if(!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function renderRepoRows(){
      const tbody = $('#git-repo-tbody');
      const countEl = $('#git-visible-count');
      if(!tbody) return;
      const list = filteredRepos();
      if(countEl) countEl.textContent = `${list.length} of ${repos.length}`;
      if(!list.length){
        tbody.innerHTML = `<tr><td colspan="6" class="git-empty-row">${repos.length ? 'No repositories match the current filter.' : 'No repositories found yet. Click “Mirror repo” above to add one.'}</td></tr>`;
        return;
      }
      tbody.innerHTML = list.map(r => `
        <tr>
          <td>
            <div class="git-repo-cell">
              <span class="table-icon">${icon('git')}</span>
              <div class="git-repo-info">
                <a class="git-repo-link" href="${esc(r.htmlUrl)}" target="_blank" rel="noopener noreferrer">${esc(r.fullName||r.name)}</a>
                ${r.originalUrl ? `<span class="git-repo-sub mono">${esc(r.originalUrl.replace(/^https?:\/\/github\.com\//,'github.com/'))}</span>` : ''}
                ${r.description ? `<span class="git-repo-sub">${esc(r.description)}</span>` : ''}
              </div>
            </div>
          </td>
          <td>
            <div class="git-type-pills">
              ${r.mirror ? pill('Mirror','blue') : pill('Hosted','green')}
              ${r.private ? pill('Private','') : pill('Public','amber')}
            </div>
          </td>
          <td class="mono">${fmtSize(r.size)}</td>
          <td>
            ${r.mirror ? `
              <select class="filters-select git-interval-select" data-repo="${esc(r.name)}" aria-label="Sync schedule for ${esc(r.name)}">
                <option value="24h0m0s" ${r.mirrorInterval==='24h0m0s'||r.mirrorInterval==='24h'?'selected':''}>Daily (24h)</option>
                <option value="12h0m0s" ${r.mirrorInterval==='12h0m0s'||r.mirrorInterval==='12h'?'selected':''}>Every 12h</option>
                <option value="8h0m0s" ${r.mirrorInterval==='8h0m0s'||r.mirrorInterval==='8h'?'selected':''}>Every 8h</option>
                <option value="4h0m0s" ${r.mirrorInterval==='4h0m0s'||r.mirrorInterval==='4h'?'selected':''}>Every 4h</option>
                <option value="1h0m0s" ${r.mirrorInterval==='1h0m0s'||r.mirrorInterval==='1h'?'selected':''}>Hourly</option>
              </select>
            ` : '<span class="muted">Primary repo</span>'}
          </td>
          <td class="muted">${esc(fmtUpdated(r))}</td>
          <td class="actions-column">
            <div class="git-row-actions">
              ${r.mirror ? `<button type="button" class="button small secondary git-sync-btn" data-sync-repo="${esc(r.name)}" title="Sync latest commits from upstream">${icon('refresh')} Sync</button>` : ''}
              <button type="button" class="button small secondary git-copy-url" data-clone-url="${esc(r.cloneUrl)}" title="Copy HTTPS clone URL">${icon('copy')} Clone URL</button>
              <a href="${esc(r.htmlUrl)}" target="_blank" rel="noopener noreferrer" class="button small secondary" title="Open repository in Gitea">${icon('globe')} Open</a>
              <button type="button" class="button small danger git-del-btn" data-del-repo="${esc(r.name)}" title="Delete repository from local Gitea" aria-label="Delete ${esc(r.name)}">${icon('trash')}</button>
            </div>
          </td>
        </tr>
      `).join('');

      $$('.git-interval-select').forEach(sel => {
        sel.onchange = action(async () => {
          const repo = sel.dataset.repo;
          const interval = sel.value;
          await post('/api/git/interval', { repo, interval });
          notify(`Updated sync schedule for ${repo} to ${fmtInterval(interval)}.`);
          await gitPage();
        });
      });

      $$('.git-sync-btn').forEach(btn => {
        btn.onclick = action(async () => {
          const repo = btn.dataset.syncRepo;
          btn.disabled = true;
          btn.innerHTML = icon('refresh') + ' Syncing…';
          try {
            await post('/api/git/sync', { repo });
            notify(`Sync started for ${repo}.`);
            setTimeout(gitPage, 2000);
          } catch (err) {
            notify(err.message || 'Sync failed');
            btn.disabled = false;
            btn.innerHTML = icon('refresh') + ' Sync';
          }
        });
      });

      $$('.git-copy-url').forEach(btn => {
        btn.onclick = () => {
          const url = btn.dataset.cloneUrl;
          if (navigator.clipboard) {
            navigator.clipboard.writeText(url).then(() => notify('Copied clone URL: ' + url)).catch(() => prompt('Copy Clone URL:', url));
          } else {
            prompt('Copy Clone URL:', url);
          }
        };
      });

      $$('.git-del-btn').forEach(btn => {
        btn.onclick = action(async () => {
          const repo = btn.dataset.delRepo;
          if (!await confirmOperation(`Delete "${repo}" from local Gitea?`, 'This permanently deletes the local Git repository and its mirror configuration on this server. Upstream GitHub repositories are not affected.', 'Delete repository')) return;
          await post('/api/git/delete', { repo, confirm: true });
          notify(`Deleted ${repo} from local Gitea.`);
          await gitPage();
        });
      });
    }

    target.innerHTML = `
      <div class="git-page">
        <div class="git-header-bar">
          <div class="git-header-meta">
            ${pill(git.active ? 'Gitea Online' : 'Gitea Offline', git.active ? 'green' : 'amber')}
            <span class="git-header-domain mono">${esc(git.username || 'cyber')}@${esc(domain)}</span>
          </div>
          <div class="git-header-actions">
            <button type="button" id="git-open-mirror-modal" class="button primary small">${icon('plus')} Mirror repo</button>
            <button type="button" id="git-open-domain-modal" class="button secondary small">${icon('edit')} Domain settings</button>
            <a href="${esc(giteaUrl)}" target="_blank" rel="noopener noreferrer" class="button secondary small">${icon('globe')} Open Gitea ↗</a>
            ${button('git-refresh-btn','Refresh','refresh','secondary small')}
          </div>
        </div>

        <div class="git-stats-grid">
          <div class="git-stat-card">
            <span class="git-stat-label">Repositories</span>
            <span class="git-stat-value">${repos.length}</span>
            <span class="git-stat-sub">${hosted.length} hosted · ${mirrors.length} GitHub mirror${mirrors.length===1?'':'s'}</span>
          </div>
          <div class="git-stat-card">
            <span class="git-stat-label">Active Domain</span>
            <span class="git-stat-value">${esc(domain)}</span>
            <span class="git-stat-sub mono">${esc(git.sshUrl || `ssh://git@${domain}:2222`)}</span>
          </div>
          <div class="git-stat-card">
            <span class="git-stat-label">Repository Storage</span>
            <span class="git-stat-value">${fmtSize(totalKb)}</span>
            <span class="git-stat-sub mono">${esc(git.storageDir || '/opt/gitea/data')}</span>
          </div>
        </div>

        <div class="card management-card">
          <div class="git-filter-bar">
            <div class="git-filter-pills" role="tablist" aria-label="Filter repositories">
              <button type="button" role="tab" aria-selected="${gitFilterMode==='all'?'true':'false'}" class="git-filter-btn ${gitFilterMode==='all'?'active':''}" data-git-filter="all">All (${repos.length})</button>
              <button type="button" role="tab" aria-selected="${gitFilterMode==='hosted'?'true':'false'}" class="git-filter-btn ${gitFilterMode==='hosted'?'active':''}" data-git-filter="hosted">Hosted (${hosted.length})</button>
              <button type="button" role="tab" aria-selected="${gitFilterMode==='mirrors'?'true':'false'}" class="git-filter-btn ${gitFilterMode==='mirrors'?'active':''}" data-git-filter="mirrors">Mirrors (${mirrors.length})</button>
              <span id="git-visible-count" class="git-filter-count" role="status"></span>
            </div>
            <input id="git-search-input" class="git-search-input" type="search" value="${esc(gitSearchQuery)}" placeholder="Search repositories…" aria-label="Search repositories" autocomplete="off">
          </div>
          <div class="table-wrap">
            <table class="management-table">
              <thead>
                <tr>
                  <th>REPOSITORY</th>
                  <th>TYPE</th>
                  <th>SIZE</th>
                  <th>SYNC SCHEDULE</th>
                  <th>UPDATED</th>
                  <th class="actions-column">ACTIONS</th>
                </tr>
              </thead>
              <tbody id="git-repo-tbody"></tbody>
            </table>
          </div>
        </div>

        <div class="card management-card u-mt-16">
          <div class="toolbar">
            <div class="section-table-heading">
              <h2>Auto-Deploy Pipelines (Gitea CI/CD)</h2>
              <span class="count-inline">${pipelines.length} pipeline${pipelines.length===1?'':'s'}</span>
            </div>
            <div class="table-toolbar-actions">
              <button type="button" id="git-new-pipeline-btn" class="button primary small">${icon('plus')} New Pipeline</button>
            </div>
          </div>
          <div class="card-pad">
            ${pipelines.length ? `<div class="deploy-grid">${pipelines.map(p => {
              const st = p.lastDeploy?.status || 'idle';
              const stTone = st==='succeeded'?'green':st==='failed'?'red':'blue';
              const hookUrl = webhookBase + encodeURIComponent(p.id);
              return `<div class="deploy-card">
                <div class="deploy-card-head">
                  <div class="deploy-card-title">
                    <strong>${esc(p.name)}</strong>
                    <small class="mono">${esc(p.repo)} · branch ${esc(p.branch)}</small>
                  </div>
                  <div class="row-actions">${pill(p.enabled?(st.toUpperCase()):'PAUSED',p.enabled?stTone:'')}${p.lastDeploy?.rolledBack?pill('Rolled back','amber'):''}</div>
                </div>
                <div class="deploy-meta-row">
                  <span>Dir: <code class="mono">${esc(p.workDir)}</code></span>
                  ${p.healthUrl?`<span>Health: <code class="mono">${esc(p.healthUrl)}</code></span>`:''}
                  ${p.lastDeploy?`<span>Last: <strong>${esc(p.lastDeploy.commit||'—')}</strong> (${Math.round((p.lastDeploy.durationMs||0)/1000)}s)</span>`:'<span>Not deployed yet</span>'}
                </div>
                <div class="deploy-card-foot">
                  <button type="button" class="button secondary small git-pipe-copy" data-hook="${esc(hookUrl)}" title="Copy Gitea webhook URL">${icon('copy')} Webhook URL</button>
                  <div class="row-actions">
                    <button type="button" class="button primary small git-pipe-run" data-id="${esc(p.id)}" data-name="${esc(p.name)}">${icon('play')} Deploy</button>
                    ${p.lastDeploy?`<button type="button" class="button secondary small git-pipe-logs" data-id="${esc(p.id)}">Logs</button>`:''}
                    <button type="button" class="button danger small git-pipe-del" data-id="${esc(p.id)}" data-name="${esc(p.name)}" aria-label="Delete ${esc(p.name)}">${icon('trash')}</button>
                  </div>
                </div>
              </div>`;
            }).join('')}</div>` : '<p class="muted u-text-sm">No auto-deploy pipelines configured yet. Click <strong>New Pipeline</strong> to connect a Gitea webhook for automated pull, test, build, health-check &amp; auto-rollback.</p>'}
          </div>
        </div>

        <details class="git-guide-box">
          <summary class="git-guide-summary">
            <span class="git-guide-title">${icon('shield')} Dual-push &amp; offline backup guide</span>
            <span class="muted">Expand</span>
          </summary>
          <div class="git-guide-body">
            <p>All repositories are stored locally as bare Git objects under <code class="mono">/opt/gitea/data/git/repositories</code>. Push to both GitHub and your local Gitea in one command:</p>
            <pre class="git-code-pre">git remote set-url --add --push origin https://${esc(domain)}/cyber/&lt;repo-name&gt;.git
git remote set-url --add --push origin git@github.com:&lt;username&gt;/&lt;repo-name&gt;.git
git push origin main</pre>
          </div>
        </details>
      </div>
    `;

    renderRepoRows();

    bind('git-refresh-btn', gitPage);

    bind('git-new-pipeline-btn', () => {
      openModal('New Auto-Deploy Pipeline (Gitea CI/CD)', `
        <form id="git-pipe-form" class="modal-form">
          <div class="modal-body git-modal-form">
            <div class="form-grid">
              <label>Pipeline Name<input id="gp-name" placeholder="e.g. Portfolio Production" required></label>
              <label>Gitea Repo (owner/name)<input id="gp-repo" placeholder="e.g. cyber/my-app" required></label>
            </div>
            <div class="form-grid">
              <label>Branch<input id="gp-branch" value="main" required></label>
              <label>Host Working Directory<input id="gp-dir" placeholder="/opt/apps/my-app" required></label>
            </div>
            <label>Test Command (optional)<input id="gp-test" placeholder="e.g. npm test"></label>
            <label>Build Command (optional)<input id="gp-build" placeholder="e.g. npm run build"></label>
            <label>Deploy / Restart Command (optional)<input id="gp-deploy" placeholder="e.g. docker compose up -d --build"></label>
            <label>Post-Deploy Health URL (triggers auto-rollback on failure)<input id="gp-health" placeholder="e.g. http://127.0.0.1:3005/health"></label>
            <p class="form-error" role="alert"></p>
          </div>
          <div class="form-actions">
            <button type="button" class="button secondary" data-modal-close>Cancel</button>
            <button type="submit" class="button primary">${icon('plus')} Create Pipeline</button>
          </div>
        </form>
      `);
      form('git-pipe-form', async () => {
        const res = await post('/api/git/deploy', {
          name: $('#gp-name').value.trim(),
          repo: $('#gp-repo').value.trim(),
          branch: $('#gp-branch').value.trim() || 'main',
          workDir: $('#gp-dir').value.trim(),
          testCmd: $('#gp-test').value.trim(),
          buildCmd: $('#gp-build').value.trim(),
          deployCmd: $('#gp-deploy').value.trim(),
          healthUrl: $('#gp-health').value.trim()
        });
        openModal('Pipeline Created · Save Gitea Webhook Secret', `
          <div class="modal-body git-modal-form">
            <p class="field-help">In Gitea → Repository Settings → Webhooks → Add Webhook (Gitea), paste the URL and HMAC secret below. The secret is shown only once.</p>
            <label>Target Webhook URL<input readonly value="${esc(res.webhookUrl || (webhookBase + encodeURIComponent(res.id)))}"></label>
            <label>HMAC-SHA256 Secret<input readonly value="${esc(res.webhookSecret || '')}"></label>
          </div>
          <div class="form-actions"><button type="button" class="button primary" data-modal-close>Done</button></div>
        `);
        notify('Auto-deploy pipeline created.');
        await gitPage();
      });
    });

    $$('.git-pipe-copy').forEach(btn => {
      btn.onclick = () => {
        const u = btn.dataset.hook;
        if (navigator.clipboard) navigator.clipboard.writeText(u).then(() => notify('Copied webhook URL.')).catch(() => prompt('Copy Webhook URL:', u));
        else prompt('Copy Webhook URL:', u);
      };
    });
    $$('.git-pipe-run').forEach(btn => {
      btn.onclick = action(async () => {
        if (!await confirmOperation(`Run pipeline "${btn.dataset.name}" now?`, 'Pulls latest branch commits, runs test/build/deploy steps, verifies health URL, and rolls back on failure.', 'Deploy now')) return;
        const job = await post('/api/git/deploy/trigger', { id: btn.dataset.id, confirm: true });
        watch(job, null, () => gitPage());
      });
    });
    $$('.git-pipe-logs').forEach(btn => {
      btn.onclick = () => {
        const p = pipelines.find(x => x.id === btn.dataset.id);
        if (!p?.lastDeploy) return;
        openModal(`Deploy Logs · ${p.name}`, `<div class="modal-body"><p class="field-help">Status: <strong>${esc(p.lastDeploy.status)}</strong> · Commit: <code>${esc(p.lastDeploy.commit||'—')}</code> · ${esc(new Date(p.lastDeploy.at).toLocaleString())}</p><pre>${esc(p.lastDeploy.output || p.lastDeploy.error || 'No log output.')}</pre></div><div class="form-actions"><button type="button" class="button primary" data-modal-close>Close</button></div>`, 'editor');
      };
    });
    $$('.git-pipe-del').forEach(btn => {
      btn.onclick = action(async () => {
        if (!await confirmOperation(`Delete pipeline "${btn.dataset.name}"?`, 'Removes this auto-deploy configuration and its history.', 'Delete pipeline')) return;
        await post('/api/git/deploy/delete', { id: btn.dataset.id, confirm: true });
        notify('Deploy pipeline deleted.');
        await gitPage();
      });
    });

    $$('[data-git-filter]').forEach(btn => {
      btn.onclick = () => {
        gitFilterMode = btn.dataset.gitFilter || 'all';
        $$('[data-git-filter]').forEach(b => {
          b.classList.toggle('active', b === btn);
          b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
        });
        renderRepoRows();
      };
    });

    const searchEl = $('#git-search-input');
    if (searchEl) {
      searchEl.oninput = () => {
        gitSearchQuery = searchEl.value;
        renderRepoRows();
      };
    }

    bind('git-open-mirror-modal', () => {
      openModal('Mirror a GitHub repository', `
        <form id="git-mirror-form" class="modal-form">
          <div class="modal-body git-modal-form">
            <div class="git-field">
              <label for="git-mirror-url">GitHub repository URL or owner/name</label>
              <input id="git-mirror-url" placeholder="e.g. openvinotoolkit/openvino or https://github.com/owner/repo" required autocomplete="off">
            </div>
            <div class="git-field">
              <label for="git-mirror-interval">Automatic sync schedule</label>
              <select id="git-mirror-interval" class="filters-select">
                <option value="24h0m0s" selected>Daily (every 24 hours)</option>
                <option value="12h0m0s">Every 12 hours</option>
                <option value="8h0m0s">Every 8 hours</option>
                <option value="4h0m0s">Every 4 hours</option>
                <option value="1h0m0s">Hourly</option>
              </select>
            </div>
            <div class="git-checkbox-row">
              <label class="git-checkbox-label"><input type="checkbox" id="git-mirror-sync" checked><span>Automatic continuous sync</span></label>
              <label class="git-checkbox-label"><input type="checkbox" id="git-mirror-private" checked><span>Keep private locally</span></label>
            </div>
            <p class="form-error" role="alert"></p>
          </div>
          <div class="form-actions">
            <button type="button" class="button secondary" data-modal-close>Cancel</button>
            <button type="submit" id="git-mirror-submit" class="button primary">${icon('plus')} Add mirror</button>
          </div>
        </form>
      `);
      form('git-mirror-form', async () => {
        const url = ($('#git-mirror-url')?.value || '').trim();
        const interval = $('#git-mirror-interval')?.value || '24h0m0s';
        const mirror = $('#git-mirror-sync') ? $('#git-mirror-sync').checked : true;
        const isPrivate = $('#git-mirror-private') ? $('#git-mirror-private').checked : true;
        if (!url) return;
        const res = await post('/api/git/mirror', { url, interval, mirror, private: isPrivate });
        modal.close();
        notify(res.message || 'Repository mirrored and scheduled for automatic sync.');
        await gitPage();
      });
    });

    bind('git-open-domain-modal', () => {
      openModal('Git server domain settings', `
        <form id="git-domain-form" class="modal-form">
          <div class="modal-body git-modal-form">
            <p class="field-help">Used when generating local HTTPS clone URLs, SSH addresses, and dual-push commands.</p>
            <div class="git-field">
              <label for="git-domain-input">Custom Git domain hostname</label>
              <input id="git-domain-input" value="${esc(domain)}" placeholder="git.cyberpross.cc" required autocomplete="off">
            </div>
            <p class="form-error" role="alert"></p>
          </div>
          <div class="form-actions">
            <button type="button" class="button secondary" data-modal-close>Cancel</button>
            <button type="submit" id="git-domain-submit" class="button primary">${icon('check')} Save domain</button>
          </div>
        </form>
      `);
      form('git-domain-form', async () => {
        const nextDomain = ($('#git-domain-input')?.value || '').trim();
        if (!nextDomain) return;
        const res = await post('/api/git/domain', { domain: nextDomain });
        modal.close();
        notify('Git domain updated to ' + (res.domain || nextDomain));
        await gitPage();
      });
    });

  }catch(e){
    const target = view==='git' ? content : ($('#system-content')||content);
    target.innerHTML=empty('Git server is unavailable',e.message,'file');
  }
}
async function registryPanel(){
  const id = generation;
  $('#docker-panel').innerHTML = '<div class="loading-state">Reading self-hosted container registry status…</div>';
  try{
    const reg = await api('/api/docker/self-registry');
    if(id !== generation || dockerTab !== 'registry' || !$('#docker-panel')) return;

    function fmtBytes(bytes){
      if(!bytes) return '0 B';
      const n = typeof bytes === 'number' ? bytes : parseInt(bytes, 10);
      if(isNaN(n) || n === 0) return '0 B';
      if(n < 1024) return n + ' B';
      if(n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      if(n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
      return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    }

    const repos = reg.repositories || [];
    const totalTags = repos.reduce((sum, r) => sum + (r.tags?.length || 0), 0);

    $('#docker-panel').innerHTML = `
      <div class="ops-page u-p-16">
        <div class="ops-header-bar">
          <div class="ops-header-meta">
            ${pill(reg.active ? 'Online · OCI/v2' : 'Offline', reg.active ? 'green' : 'amber')}
            <code class="mono u-text-sm">${esc(reg.registryHost)}</code>
          </div>
          <div class="ops-header-actions">
            ${button('registry-self-refresh','Refresh','refresh','secondary small')}
            ${button('registry-gc-btn','Run Garbage Collect','trash','secondary small')}
          </div>
        </div>

        <div class="ops-stats-grid">
          <div class="ops-stat-card">
            <span class="ops-stat-label">Hosted Images</span>
            <span class="ops-stat-value">${repos.length} repos · ${totalTags} tags</span>
            <span class="ops-stat-sub">Private OCI/v2 container registry</span>
          </div>
          <div class="ops-stat-card">
            <span class="ops-stat-label">Push Endpoint</span>
            <span class="ops-stat-value mono">${esc(reg.registryHost)}</span>
            <span class="ops-stat-sub">Cloudflare Tunnel &amp; Nginx authenticated proxy</span>
          </div>
          <div class="ops-stat-card">
            <span class="ops-stat-label">Storage Directory</span>
            <span class="ops-stat-value mono">${esc(reg.storageDir)}</span>
            <span class="ops-stat-sub">Run GC after deleting tags to reclaim blobs</span>
          </div>
        </div>

        <div class="table-wrap">
          <table class="management-table">
            <thead>
              <tr>
                <th>REPOSITORY</th>
                <th>TAGS &amp; DIGEST</th>
                <th>IMAGE SIZE</th>
                <th>PULL COMMAND</th>
                <th class="actions-column">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              ${repos.length ? repos.map(r => `
                <tr>
                  <td>
                    <div class="table-name">
                      <span class="table-icon">${icon('docker')}</span>
                      <div>
                        <strong>${esc(r.name)}</strong>
                        <small class="mono muted">${esc(r.pushUrl)}</small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div class="u-flex-col">
                      ${r.tagsDetails?.length ? r.tagsDetails.map(t => `
                        <div class="u-flex-wrap">
                          ${pill(t.tag, 'blue')}
                          ${t.digest ? `<small class="mono muted" title="${esc(t.digest)}">${esc(t.digest.slice(0, 19))}…</small>` : ''}
                          <button type="button" class="text-button u-text-red registry-delete-tag" data-repo="${esc(r.name)}" data-tag="${esc(t.tag)}" title="Delete tag">Delete</button>
                        </div>
                      `).join('') : '<span class="muted">No active tags</span>'}
                    </div>
                  </td>
                  <td>
                    <div class="u-flex-col">
                      ${r.tagsDetails?.length ? r.tagsDetails.map(t => `<span class="mono">${fmtBytes(t.size)}</span>`).join('') : '<span class="muted">—</span>'}
                    </div>
                  </td>
                  <td>
                    <div class="u-flex">
                      <code class="mono u-text-xs">${esc(r.pullCommand)}</code>
                      <button type="button" class="icon-button registry-copy-pull" data-cmd="${esc(r.pullCommand)}" title="Copy pull command" aria-label="Copy pull command">${icon('copy')}</button>
                    </div>
                  </td>
                  <td class="actions-column">
                    <div class="ops-row-actions">
                      <button type="button" class="button secondary small registry-pull-btn" data-image="${esc(r.pushUrl + ':' + (r.tags[0] || 'latest'))}">
                        ${icon('download')} Pull to Host
                      </button>
                    </div>
                  </td>
                </tr>
              `).join('') : `
                <tr><td colspan="5" class="u-empty-cell">No container images in self-hosted registry yet. Push your first image to <code class="mono">${esc(reg.registryHost)}/&lt;name&gt;:latest</code>.</td></tr>
              `}
            </tbody>
          </table>
        </div>

        <details class="git-guide-box">
          <summary class="git-guide-summary">
            <span class="git-guide-title">${icon('terminal')} Quick Push &amp; Pull Guide</span>
            <span class="muted">Expand</span>
          </summary>
          <div class="git-guide-body">
            <p><strong>Pushing images to your private registry:</strong></p>
            <pre class="git-code-pre">docker tag my-app:latest ${esc(reg.registryHost)}/my-project/my-app:latest
docker push ${esc(reg.registryHost)}/my-project/my-app:latest</pre>
            <p class="u-mt-10"><strong>Pulling images:</strong></p>
            <pre class="git-code-pre">docker pull ${esc(reg.registryHost)}/my-project/my-app:latest</pre>
          </div>
        </details>
      </div>
    `;

    bind('registry-self-refresh', registryPanel);

    bind('registry-gc-btn', async () => {
      if (!await confirmOperation('Run Registry Garbage Collection?', 'This will permanently prune unreferenced layer blobs from /opt/docker-registry/data and reclaim disk space. Active tagged images remain intact.', 'Run GC')) return;
      try {
        const res = await post('/api/docker/self-registry/gc', { confirm: true });
        notify('Garbage collection finished. Output:\n' + (res.output || 'Cleaned up'));
        await registryPanel();
      } catch (err) {
        notify(err.message || 'Garbage collection failed');
      }
    });

    $$('.registry-delete-tag').forEach(btn => {
      btn.onclick = action(async () => {
        const repo = btn.dataset.repo;
        const tag = btn.dataset.tag;
        if (!await confirmOperation(`Delete tag ${repo}:${tag}?`, `This unlinks the manifest for tag ${tag} from the repository. To fully reclaim storage space after deleting tags, run Garbage Collection.`, 'Delete Tag')) return;
        await post('/api/docker/self-registry/delete-tag', { repo, tag });
        notify(`Deleted tag ${tag} from ${repo}.`);
        await registryPanel();
      });
    });

    $$('.registry-copy-pull').forEach(btn => {
      btn.onclick = () => {
        const cmd = btn.dataset.cmd;
        if (navigator.clipboard) {
          navigator.clipboard.writeText(cmd).then(() => notify('Copied: ' + cmd)).catch(() => prompt('Copy command:', cmd));
        } else {
          prompt('Copy command:', cmd);
        }
      };
    });

    $$('.registry-pull-btn').forEach(btn => {
      btn.onclick = action(async () => {
        const image = btn.dataset.image;
        if (!await confirmOperation(`Pull ${image} to host Docker?`, `This pulls ${image} from your private registry directly into the local host Docker daemon.`, 'Pull Image')) return;
        watch(await post('/api/docker/image', { action: 'pull', image, reference: image, confirm: true }));
      });
    });

  } catch(e) {
    if(id === generation && dockerTab === 'registry' && $('#docker-panel')) {
      $('#docker-panel').innerHTML = empty('Self-hosted registry unavailable', e.message, 'docker');
    }
  }
}

let lastCloudBackupOutcome=null;

async function backupsPage(){
  $('#system-content').innerHTML='<div class="loading-state">Reading local &amp; S3 backup status…</div>';
  try{
    const [cfg,list,local]=await Promise.all([
      api('/api/backup/cloud/config').catch(()=>({})),
      api('/api/backup/cloud/list').catch(()=>({configured:false,items:[]})),
      api('/api/backup/local').catch(()=>({available:false,archives:[],coveredAssets:[],verifiedSqliteDbs:[],missingComponents:[]}))
    ]);

    const fmtMB=b=>b>=1073741824?(b/1073741824).toFixed(2)+' GB':(b/1048576).toFixed(2)+' MB';
    const localTotalBytes=(local.archives||[]).reduce((sum,a)=>sum+(Number(a.sizeBytes)||0),0);
    const outcomeTone=st=>st==='completed'?'green':st==='partial'||st==='skipped'?'amber':'red';

    $('#system-content').innerHTML=`<div class="ops-page">
      <div class="ops-header-bar">
        <div class="ops-header-meta">
          ${pill(local.available?`Nightly Local: ${local.latestDate}`:'No Local Nightly Manifest',local.available?'green':'amber')}
          ${pill(list.configured?`S3 Connected (${list.items?.length||0} snapshots)`:'S3 Not Configured',list.configured?'blue':'amber')}
          ${pill(cfg.encryptionPassword?'AES-256-GCM Ready':'No Encryption Password',cfg.encryptionPassword?'green':'amber')}
        </div>
        <div class="ops-header-actions">
          ${button('backup-local-run-btn','Run Local Snapshot','play','secondary small')}
          ${button('backup-local-drill-btn','Run Restore Drill','check','secondary small')}
          ${button('backup-run-modal-btn','Run Cloud Backup','disk','primary small')}
          ${button('backup-refresh-btn','Refresh','refresh','secondary small')}
        </div>
      </div>

      <div class="ops-stats-grid">
        <div class="ops-stat-card">
          <span class="ops-stat-label">Latest Nightly Local Backup</span>
          <span class="ops-stat-value">${esc(local.latestDate||'None')}</span>
          <span class="ops-stat-sub">${local.archives?.length||0} archive(s) · ${fmtMB(localTotalBytes)}</span>
        </div>
        <div class="ops-stat-card">
          <span class="ops-stat-label">Last Verified Restore Check</span>
          <span class="ops-stat-value">${local.lastRestoreCheck?pill('Verified','green'):pill('Not recorded','amber')}</span>
          <span class="ops-stat-sub mono">${esc(local.lastRestoreCheck||'Run nightly backup script to verify')}</span>
        </div>
        <div class="ops-stat-card">
          <span class="ops-stat-label">S3 Cloud Snapshots</span>
          <span class="ops-stat-value">${list.items?.length||0}</span>
          <span class="ops-stat-sub">${list.configured?`Bucket ${esc(cfg.bucket||'—')} · Keep ${cfg.retentionCount||7}`:'Configure S3 / R2 credentials below'}</span>
        </div>
      </div>

      ${lastCloudBackupOutcome?`
      <div class="card management-card">
        <div class="toolbar">
          <div class="section-table-heading">
            <h2>Last S3 Cloud Backup Run</h2>
            ${pill(lastCloudBackupOutcome.status||'completed',outcomeTone(lastCloudBackupOutcome.status))}
          </div>
          <button type="button" id="backup-dismiss-outcome" class="button secondary small">Dismiss</button>
        </div>
        <div class="card-pad">
          <div class="ops-outcome-list">
            ${(lastCloudBackupOutcome.results||[]).map(r=>`
              <div class="ops-outcome-row">
                <div><strong>${esc(r.target)}</strong>${r.key?` · <code class="mono">${esc(r.key)}</code>`:''}${r.reason?` <span class="muted">(${esc(r.reason)})</span>`:''}</div>
                <div class="ops-pill-list">
                  ${r.engines?Object.entries(r.engines).map(([eng,er])=>pill(`${eng}: ${er.status||er}`,outcomeTone(er.status||er))).join(''):''}
                  ${pill(r.status||'unknown',outcomeTone(r.status))}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>`:''}

      <div class="card management-card">
        <div class="toolbar">
          <div class="section-table-heading">
            <h2>Nightly Local Backup &amp; Manifest</h2>
            <span class="count-inline mono">${esc(local.root||'/mnt/Main1/Backups/daily')}</span>
          </div>
        </div>
        <div class="card-pad u-flex-col">
          <div id="backup-restore-drill-out" class="restore-drill-box" hidden></div>
          <div class="ops-section-box">
            <div>
              <strong class="u-text-sm">Covered Assets (${(local.coveredAssets||[]).length})</strong>
              <div class="ops-pill-list u-mt-6">
                ${(local.coveredAssets||[]).length?local.coveredAssets.map(a=>`<code class="ftp-path-code">${esc(a)}</code>`).join(''):'<span class="muted u-text-sm">No manifest entries recorded yet.</span>'}
              </div>
            </div>
            <div>
              <strong class="u-text-sm">Verified SQLite Integrity Snapshots (${(local.verifiedSqliteDbs||[]).length})</strong>
              <div class="ops-pill-list u-mt-6">
                ${(local.verifiedSqliteDbs||[]).length?local.verifiedSqliteDbs.map(db=>pill(db,'green')).join(''):'<span class="muted u-text-sm">None recorded</span>'}
              </div>
            </div>
            ${(local.missingComponents||[]).length?`<div><strong class="u-text-sm u-text-amber">Missing Components</strong><div class="ops-pill-list u-mt-6">${local.missingComponents.map(m=>pill(m,'amber')).join('')}</div></div>`:''}
          </div>
          <div class="table-wrap u-mt-8">
            <table class="management-table">
              <thead><tr><th>LOCAL ARCHIVE</th><th>SIZE</th><th>MODIFIED</th></tr></thead>
              <tbody>
                ${(local.archives||[]).length?local.archives.map(a=>`
                  <tr>
                    <td><strong class="mono">${esc(a.name)}</strong></td>
                    <td class="mono">${fmtMB(a.sizeBytes)}</td>
                    <td class="muted">${esc(new Date(a.mtime).toLocaleString())}</td>
                  </tr>
                `).join(''):'<tr><td colspan="3" class="u-empty-cell">No local nightly backup archives found yet.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card management-card">
        <div class="toolbar">
          <div class="section-table-heading">
            <h2>S3 Cloud Storage Settings &amp; Snapshots</h2>
            <span class="count-inline">${list.configured?`${list.items?.length||0} snapshot(s) in S3`:'Not configured'}</span>
          </div>
        </div>
        <form id="backup-config-form" class="card-pad">
          <div class="ops-form-grid">
            <div class="ops-field">
              <label for="bk-provider">Provider</label>
              <select id="bk-provider" name="provider">
                <option value="r2" ${cfg.provider==='r2'?'selected':''}>Cloudflare R2</option>
                <option value="s3" ${cfg.provider==='s3'?'selected':''}>Amazon Web Services (AWS S3)</option>
                <option value="minio" ${cfg.provider==='minio'?'selected':''}>MinIO (Self-hosted S3)</option>
                <option value="b2" ${cfg.provider==='b2'?'selected':''}>Backblaze B2</option>
                <option value="custom" ${cfg.provider==='custom'?'selected':''}>Custom S3-compatible</option>
              </select>
            </div>
            <div class="ops-field">
              <label for="bk-endpoint">S3 Endpoint URL</label>
              <input id="bk-endpoint" name="endpoint" placeholder="https://<account-id>.r2.cloudflarestorage.com" value="${esc(cfg.endpoint||'')}">
            </div>
            <div class="ops-field">
              <label for="bk-bucket">Bucket Name</label>
              <input id="bk-bucket" name="bucket" placeholder="cyberpross-backups" value="${esc(cfg.bucket||'')}">
            </div>
            <div class="ops-field">
              <label for="bk-region">Region</label>
              <input id="bk-region" name="region" placeholder="auto or us-east-1" value="${esc(cfg.region||'auto')}">
            </div>
            <div class="ops-field">
              <label for="bk-ak">Access Key ID</label>
              <input id="bk-ak" name="accessKeyId" value="${esc(cfg.accessKeyId||'')}">
            </div>
            <div class="ops-field">
              <label for="bk-sk">Secret Access Key</label>
              <input id="bk-sk" name="secretAccessKey" type="password" placeholder="${cfg.secretAccessKey?'•••••••• (Configured)':'Enter secret key'}" autocomplete="off">
            </div>
            <div class="ops-field">
              <label for="bk-enc">Client-side AES-256 Encryption Password</label>
              <input id="bk-enc" name="encryptionPassword" type="password" placeholder="${cfg.encryptionPassword?'•••••••• (Configured)':'Required for encrypted uploads'}" autocomplete="off">
            </div>
            <div class="ops-field">
              <label for="bk-ret">Retention Policy (Keep Last N Backups)</label>
              <input id="bk-ret" name="retentionCount" type="number" min="1" max="100" value="${cfg.retentionCount||7}">
            </div>
          </div>
          <p class="form-error" role="alert"></p>
          <div class="form-actions u-mt-16">
            <button type="submit" class="button primary small">${icon('check')} Save S3 Settings</button>
          </div>
        </form>

        <div class="table-wrap">
          <table class="management-table">
            <thead><tr><th>BACKUP SNAPSHOT</th><th>TARGET</th><th>SIZE</th><th>LAST MODIFIED</th><th>ENCRYPTION</th></tr></thead>
            <tbody>
              ${(list.items||[]).length?list.items.map(b=>`
                <tr>
                  <td><strong class="mono">${esc(b.key)}</strong></td>
                  <td>${pill(b.target,'blue')}</td>
                  <td class="mono">${fmtMB(b.sizeBytes)}</td>
                  <td class="muted">${esc(b.lastModified)}</td>
                  <td>${b.isEncrypted?pill('AES-256-GCM','green'):pill('Unencrypted','amber')}</td>
                </tr>
              `).join(''):`<tr><td colspan="5" class="u-empty-cell">No S3 cloud snapshots stored yet. Save S3 credentials above and click “Run Cloud Backup”.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    </div>`;

    bind('backup-refresh-btn',backupsPage);
    if($('#backup-dismiss-outcome'))bind('backup-dismiss-outcome',()=>{lastCloudBackupOutcome=null;backupsPage();});

    bind('backup-local-run-btn',action(async()=>{
      if(!await confirmOperation('Run local nightly snapshot now?','Executes /usr/local/sbin/cyberpross-nightly-backup.sh to create a fresh local snapshot under /mnt/Main1/Backups/daily.','Run Snapshot'))return;
      const job=await post('/api/backup/local/run',{confirm:true});
      watch(job,null,()=>backupsPage());
    }));

    bind('backup-local-drill-btn',action(async()=>{
      if(!await confirmOperation('Run disposable Restore Verification Drill?','Verifies every .tar.gz archive in the latest local backup and extracts embedded SQLite databases to a temporary folder to run PRAGMA integrity_check without touching production files.','Run Restore Drill'))return;
      const out=$('#backup-restore-drill-out');
      if(out){out.hidden=false;out.innerHTML='<p class="muted">Running archive &amp; SQLite PRAGMA integrity_check drill…</p>';}
      const res=await post('/api/backup/local/verify',{confirm:true});
      if(out){
        out.hidden=false;
        out.innerHTML=`
          <div class="subheading"><strong>Restore Drill Result (${esc(res.latestDate||'—')})</strong>${pill(res.ok?'VERIFIED OK':'FAILED',res.ok?'green':'red')}</div>
          <div class="ops-pill-list">
            ${(res.archiveChecks||[]).map(a=>pill(`${a.archive}: ${a.ok?`${a.entryCount} files`:'FAILED'}`,a.ok?'green':'red')).join('')}
          </div>
          ${(res.sqliteChecks||[]).length?`<div class="ops-pill-list">${res.sqliteChecks.map(d=>pill(`SQLite ${d.db}: ${d.verdict}`,d.ok?'green':'red')).join('')}</div>`:''}
          <small class="muted">Completed in ${res.durationMs||0} ms · Temporary extraction directory automatically cleaned up.</small>
        `;
      }
      notify(res.ok?'Restore drill passed: all archives and SQLite databases verified!':'Restore drill detected issues; inspect results.');
    }));

    form('backup-config-form',async e=>{
      const f=Object.fromEntries(new FormData(e));
      await post('/api/backup/cloud/config',f);
      notify('S3 Cloud Storage settings updated.');
      await backupsPage();
    });

    bind('backup-run-modal-btn',()=>{
      openModal('Run S3 Cloud Backup',`
        <form id="backup-run-form" class="modal-form">
          <div class="modal-body ftp-modal-form">
            <p class="field-help">Select the targets to archive and upload to S3. Each target and database engine (PostgreSQL / MariaDB) reports an independent status.</p>
            <div class="ops-check-row">
              <label class="ops-check-label"><input type="checkbox" name="t_panel" checked><span>CP-Panel State</span></label>
              <label class="ops-check-label"><input type="checkbox" name="t_databases" checked><span>Databases (PostgreSQL &amp; MariaDB)</span></label>
              <label class="ops-check-label"><input type="checkbox" name="t_websites" checked><span>Websites</span></label>
            </div>
            <label class="ops-check-label"><input type="checkbox" name="encrypt" ${cfg.encryptionPassword?'checked':''}><span>Encrypt archives with AES-256-GCM${cfg.encryptionPassword?'':' (requires encryption password saved first)'}</span></label>
            <p class="form-error" role="alert"></p>
          </div>
          <div class="form-actions">
            <button type="button" class="button secondary" data-modal-close>Cancel</button>
            <button type="submit" class="button primary">${icon('disk')} Start Backup</button>
          </div>
        </form>
      `);
      form('backup-run-form',async el=>{
        const fd=new FormData(el);
        const targets=['panel','databases','websites'].filter(t=>fd.get('t_'+t)!==null);
        if(!targets.length)throw Error('Select at least one backup target.');
        const encrypt=fd.get('encrypt')!==null;
        modal.close();
        const job=await post('/api/backup/cloud/run',{targets,encrypt,confirm:true});
        watch(job,null,async doneJob=>{
          if(doneJob?.result)lastCloudBackupOutcome=doneJob.result;
          const st=doneJob?.result?.status||'completed';
          notify(`Cloud backup finished with status: ${st}.`);
          await backupsPage();
        });
      });
    });
  }catch(e){
    $('#system-content').innerHTML=empty('Cloud backups unavailable',e.message,'disk');
  }
}

async function cronPage(){
  $('#system-content').innerHTML='<div class="loading-state">Reading crontab schedule…</div>';
  try{
    const tasks=await api('/api/cron/tasks');
    const activeCount=tasks.filter(t=>t.enabled).length;
    const failedCount=tasks.filter(t=>t.lastExitCode!==null&&t.lastExitCode!==0).length;

    function openCronModal(existing=null){
      const isEdit=Boolean(existing);
      const tzDefault=existing?.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
      openModal(isEdit?`Edit Scheduled Task · ${existing.name}`:'Add Scheduled Task',`<form id="cron-task-form" class="modal-form">
        <div class="modal-body ftp-modal-form">
          <div class="ops-form-grid">
            <div class="ops-field span-2">
              <label for="cron-name">Task Name</label>
              <input id="cron-name" name="name" value="${esc(existing?.name||'')}" placeholder="e.g. Nightly Log Compression" required>
            </div>
            <div class="ops-field">
              <label for="cron-sched">Cron Expression</label>
              <input id="cron-sched" name="schedule" value="${esc(existing?.schedule||'0 2 * * *')}" placeholder="0 2 * * * or @daily" required>
              <span class="ops-field-help">5-field cron (min hour dom mon dow) or @daily, @hourly.</span>
            </div>
            <div class="ops-field">
              <label for="cron-tz">Timezone (IANA)</label>
              <input id="cron-tz" name="timezone" value="${esc(tzDefault)}" placeholder="Asia/Kolkata or UTC" required>
            </div>
            <div class="ops-field span-2">
              <label for="cron-type-select">Task Type</label>
              <select name="type" id="cron-type-select">
                <option value="shell" ${(existing?.type||'shell')==='shell'?'selected':''}>Shell Command</option>
                <option value="backup" ${existing?.type==='backup'?'selected':''}>S3 Cloud Backup</option>
                <option value="docker_cleanup" ${existing?.type==='docker_cleanup'?'selected':''}>Docker Prune &amp; Cache Reclaim</option>
                <option value="ssl_renew" ${existing?.type==='ssl_renew'?'selected':''}>Check ACME SSL Expiry</option>
              </select>
            </div>
            <div class="ops-field span-2" id="cron-cmd-wrap" ${(existing?.type||'shell')==='shell'?'':'hidden'}>
              <label for="cron-cmd">Shell Command</label>
              <textarea id="cron-cmd" name="command" rows="3" placeholder="/usr/bin/find /var/log -type f -name '*.log' -mtime +7 -delete">${esc(existing?.command||'')}</textarea>
            </div>
          </div>
          <label class="ops-check-label"><input type="checkbox" name="enabled" ${existing?.enabled!==false?'checked':''}><span>Task enabled</span></label>
          <p class="form-error" role="alert"></p>
        </div>
        <div class="form-actions">
          <button type="button" class="button secondary" data-modal-close>Cancel</button>
          <button type="submit" class="button primary">${isEdit?'Save Changes':'Create Task'}</button>
        </div>
      </form>`);

      $('#cron-type-select').onchange=()=>{
        $('#cron-cmd-wrap').hidden=$('#cron-type-select').value!=='shell';
      };

      form('cron-task-form',async e=>{
        const fd=new FormData(e);
        const payload={
          ...(isEdit?{id:existing.id}:{}),
          name:String(fd.get('name')||'').trim(),
          schedule:String(fd.get('schedule')||'').trim(),
          timezone:String(fd.get('timezone')||'UTC').trim(),
          type:String(fd.get('type')||'shell'),
          command:String(fd.get('command')||''),
          enabled:fd.get('enabled')!==null
        };
        await post('/api/cron/tasks',payload);
        modal.close();
        notify(isEdit?'Scheduled task updated.':'Scheduled task created.');
        await cronPage();
      });
    }

    $('#system-content').innerHTML=`<div class="ops-page">
      <div class="ops-header-bar">
        <div class="ops-header-meta">
          ${pill(`${activeCount} Active`,'green')}
          ${pill(`${tasks.length-activeCount} Paused`,'amber')}
          ${failedCount?pill(`${failedCount} Last Run Failed`,'red'):''}
        </div>
        <div class="ops-header-actions">
          ${button('add-cron-btn','Add Scheduled Task','plus','primary small')}
          ${button('cron-refresh-btn','Refresh','refresh','secondary small')}
        </div>
      </div>

      <div class="card management-card">
        <div class="toolbar">
          <div class="section-table-heading">
            <h2>Crontab Scheduled Tasks</h2>
            <span class="count-inline">${tasks.length} scheduled task(s)</span>
          </div>
        </div>
        <div class="table-wrap">
          <table class="management-table">
            <thead><tr><th>TASK NAME</th><th>SCHEDULE &amp; TZ</th><th>TYPE</th><th>STATUS</th><th>LAST RUN</th><th class="actions-column">ACTIONS</th></tr></thead>
            <tbody>
              ${tasks.length?tasks.map(t=>`
                <tr>
                  <td><strong>${esc(t.name)}</strong>${t.command?`<small class="mono muted">${esc(t.command.slice(0,60))}</small>`:''}</td>
                  <td><code class="ftp-path-code">${esc(t.schedule)}</code><small class="muted">${esc(t.timezone||'UTC')}</small></td>
                  <td>${pill(t.type,'blue')}</td>
                  <td>
                    ${t.running?pill('Running…','blue'):pill(t.enabled?'Active':'Paused',t.enabled?'green':'amber')}
                    ${t.lastExitCode!==null&&t.lastExitCode!==undefined?`<small class="${t.lastExitCode===0?'u-text-green':'u-text-red'}">${t.lastExitCode===0?'✓ Exit 0':'✗ Exit '+t.lastExitCode}${t.lastDurationMs?` · ${t.lastDurationMs}ms`:''}</small>`:''}
                  </td>
                  <td class="muted">${t.lastRun?esc(new Date(t.lastRun).toLocaleString()):'Never'}</td>
                  <td class="actions-column">
                    <div class="ops-row-actions">
                      <button type="button" class="button secondary small cron-run-btn" data-id="${esc(t.id)}" ${t.running?'disabled':''}>Run</button>
                      <button type="button" class="button secondary small cron-history-btn" data-id="${esc(t.id)}">History (${(t.history||[]).length})</button>
                      <button type="button" class="button secondary small cron-edit-btn" data-id="${esc(t.id)}">Edit</button>
                      <button type="button" class="button secondary small cron-toggle-btn" data-id="${esc(t.id)}" data-enabled="${t.enabled?'1':'0'}">${t.enabled?'Pause':'Resume'}</button>
                      <button type="button" class="button danger small cron-delete-btn" data-id="${esc(t.id)}" title="Delete task" aria-label="Delete task ${esc(t.name)}">${icon('trash')}</button>
                    </div>
                  </td>
                </tr>
              `).join(''):`<tr><td colspan="6" class="u-empty-cell">No scheduled crontab tasks yet. Click “Add Scheduled Task” above to create one.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    </div>`;

    bind('add-cron-btn',()=>openCronModal(null));
    bind('cron-refresh-btn',cronPage);

    $$('.cron-edit-btn').forEach(b=>{
      b.onclick=()=>{
        const t=tasks.find(x=>x.id===b.dataset.id);
        if(t)openCronModal(t);
      };
    });

    $$('.cron-toggle-btn').forEach(b=>{
      b.onclick=action(async()=>{
        const enable=b.dataset.enabled!=='1';
        await post('/api/cron/tasks',{id:b.dataset.id,enabled:enable});
        notify(enable?'Task resumed.':'Task paused.');
        await cronPage();
      });
    });

    $$('.cron-history-btn').forEach(b=>{
      b.onclick=()=>{
        const t=tasks.find(x=>x.id===b.dataset.id);
        if(!t)return;
        const hist=[...(t.history||[])].reverse();
        openModal(`Execution History · ${t.name}`,`
          <div class="modal-body asset-modal-stack">
            ${hist.length?hist.map(h=>`
              <div class="ops-section-box">
                <div class="u-flex-between">
                  <strong>${esc(new Date(h.at||h.startedAt||Date.now()).toLocaleString())}</strong>
                  <div class="ops-pill-list">
                    ${pill(h.exitCode===0?'Exit 0':'Exit '+(h.exitCode??'?'),h.exitCode===0?'green':'red')}
                    ${h.durationMs!=null?pill(`${h.durationMs} ms`,''):''}
                  </div>
                </div>
                <pre class="ops-log-pre">${esc(h.output||h.error||'(no output)')}</pre>
              </div>
            `).join(''):'<p class="muted u-text-center">No execution history recorded for this task yet.</p>'}
          </div>
          <div class="form-actions"><button type="button" class="button secondary" data-modal-close>Close</button></div>
        `,'editor');
      };
    });

    $$('.cron-run-btn').forEach(b=>{
      b.onclick=action(async()=>{
        b.disabled=true;
        try{
          await post('/api/cron/tasks/run',{id:b.dataset.id,confirm:true});
          notify('Task executed.');
          await cronPage();
        }finally{b.disabled=false;}
      });
    });

    $$('.cron-delete-btn').forEach(b=>{
      b.onclick=action(async()=>{
        const t=tasks.find(x=>x.id===b.dataset.id);
        if(!await confirmOperation(`Delete scheduled task "${t?.name||b.dataset.id}"?`,'This removes the task from the CP-Panel scheduler and discards its run history.','Delete Task')) return;
        await post('/api/cron/tasks/delete',{id:b.dataset.id,confirm:true});
        notify('Task deleted.');
        await cronPage();
      });
    });
  }catch(e){
    $('#system-content').innerHTML=empty('Crontab unavailable',e.message,'clock');
  }
}

let notifActiveTab='channels';

async function notificationsPage(tab=notifActiveTab){
  notifActiveTab=tab;
  $('#system-content').innerHTML='<div class="loading-state">Reading notification configurations &amp; delivery history…</div>';
  try{
    const [cfg,histRes]=await Promise.all([
      api('/api/notifications/config').catch(()=>({})),
      api('/api/notifications/history?limit=60').catch(()=>({items:[]}))
    ]);

    const history=Array.isArray(histRes?.items)?histRes.items:[];
    const tgConfigured=Boolean(cfg.telegram?.botToken&&cfg.telegram?.chatId);
    const dcConfigured=Boolean(cfg.discord?.webhookUrl);
    const slConfigured=Boolean(cfg.slack?.webhookUrl);
    const whConfigured=Boolean(cfg.webhook?.url);
    const smConfigured=Boolean(cfg.smtp?.host&&cfg.smtp?.to);
    const activeCount=[
      cfg.telegram?.enabled&&tgConfigured,
      cfg.discord?.enabled&&dcConfigured,
      cfg.slack?.enabled&&slConfigured,
      cfg.webhook?.enabled&&whConfigured,
      cfg.smtp?.enabled&&smConfigured
    ].filter(Boolean).length;
    const configuredCount=[tgConfigured,dcConfigured,slConfigured,whConfigured,smConfigured].filter(Boolean).length;
    const ruleDefs=[
      ['container_down','Container Failure','CRITICAL','red','Fires when a Docker container crashes, exits unexpectedly, or fails health checks.'],
      ['storage_alert','Storage Exhaustion','CRITICAL','red','Fires when disk utilization exceeds threshold or available inodes drop critically low.'],
      ['backup_failed','Backup Failure','WARNING','amber','Fires when an S3 cloud backup or scheduled backup run fails or finishes partial.'],
      ['cron_failed','Scheduled Task Failure','WARNING','amber','Fires when a scheduled crontab task exits with a non-zero exit code.'],
      ['ssl_expiry','SSL/TLS Certificate Expiry','INFO','blue','Fires when a managed website TLS certificate approaches expiration.'],
      ['waf_surge','Security Event Surge','WARNING','amber','Fires when anomalous request bursts or high-severity security findings occur.']
    ];
    const activeEvents=ruleDefs.filter(([k])=>cfg.events?.[k]!==false).length;

    let tabBody='';

    if(notifActiveTab==='channels'){
      tabBody=`
        <form id="notif-channels-form" class="ops-page">
          <div class="ops-channel-card">
            <div class="ops-channel-head">
              <div class="ops-channel-title">
                <div><h3>Telegram Bot</h3><p>Instant push alerts to a personal chat or operations group</p></div>
              </div>
              <div class="ops-header-actions">
                ${pill(tgConfigured?(cfg.telegram?.enabled?'Active':'Disabled'):'Not Configured',tgConfigured?(cfg.telegram?.enabled?'green':'amber'):'')}
                ${button('test-tg-btn','Test Telegram','play','secondary small')}
              </div>
            </div>
            <label class="ops-check-label"><input type="checkbox" name="tg_enabled" ${cfg.telegram?.enabled?'checked':''}><span>Enable Telegram channel</span></label>
            <div class="ops-form-grid">
              <div class="ops-field">
                <label for="nt-tg-tok">Bot Token</label>
                <input id="nt-tg-tok" name="tg_botToken" type="password" placeholder="${cfg.telegram?.botToken?'•••••••••••• (Configured)':'e.g. 123456789:ABCdefGHIjklMNO'}" autocomplete="off">
                <span class="ops-field-help">Obtain from <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather</a></span>
              </div>
              <div class="ops-field">
                <label for="nt-tg-chat">Chat ID / Channel ID</label>
                <input id="nt-tg-chat" name="tg_chatId" value="${esc(cfg.telegram?.chatId||'')}" placeholder="e.g. 987654321 or -100123456789">
              </div>
            </div>
          </div>

          <div class="ops-channel-card">
            <div class="ops-channel-head">
              <div class="ops-channel-title">
                <div><h3>Discord Webhook</h3><p>Color-coded rich embed cards delivered to a Discord channel</p></div>
              </div>
              <div class="ops-header-actions">
                ${pill(dcConfigured?(cfg.discord?.enabled?'Active':'Disabled'):'Not Configured',dcConfigured?(cfg.discord?.enabled?'green':'amber'):'')}
                ${button('test-dc-btn','Test Discord','play','secondary small')}
              </div>
            </div>
            <label class="ops-check-label"><input type="checkbox" name="dc_enabled" ${cfg.discord?.enabled?'checked':''}><span>Enable Discord channel</span></label>
            <div class="ops-field">
              <label for="nt-dc-url">Discord Webhook URL</label>
              <input id="nt-dc-url" name="dc_webhookUrl" type="password" placeholder="${cfg.discord?.webhookUrl?'•••••••••••• (Configured)':'https://discord.com/api/webhooks/...'}" autocomplete="off">
            </div>
          </div>

          <div class="ops-channel-card">
            <div class="ops-channel-head">
              <div class="ops-channel-title">
                <div><h3>Slack Incoming Webhook</h3><p>Real-time alerts posted into your Slack workspace</p></div>
              </div>
              <div class="ops-header-actions">
                ${pill(slConfigured?(cfg.slack?.enabled?'Active':'Disabled'):'Not Configured',slConfigured?(cfg.slack?.enabled?'green':'amber'):'')}
                ${button('test-sl-btn','Test Slack','play','secondary small')}
              </div>
            </div>
            <label class="ops-check-label"><input type="checkbox" name="sl_enabled" ${cfg.slack?.enabled?'checked':''}><span>Enable Slack channel</span></label>
            <div class="ops-field">
              <label for="nt-sl-url">Incoming Webhook URL</label>
              <input id="nt-sl-url" name="sl_webhookUrl" type="password" placeholder="${cfg.slack?.webhookUrl?'•••••••••••• (Configured)':'https://hooks.slack.com/services/...'}" autocomplete="off">
            </div>
          </div>

          <div class="ops-channel-card">
            <div class="ops-channel-head">
              <div class="ops-channel-title">
                <div><h3>SMTP Email (Native Verified TLS)</h3><p>Direct email alerts via STARTTLS or SMTPS (refuses credentials without verified TLS)</p></div>
              </div>
              <div class="ops-header-actions">
                ${pill(smConfigured?(cfg.smtp?.enabled?'Active':'Disabled'):'Not Configured',smConfigured?(cfg.smtp?.enabled?'green':'amber'):'')}
                ${button('test-smtp-btn','Test SMTP','play','secondary small')}
              </div>
            </div>
            <label class="ops-check-label"><input type="checkbox" name="sm_enabled" ${cfg.smtp?.enabled?'checked':''}><span>Enable SMTP Email channel</span></label>
            <div class="ops-form-grid">
              <div class="ops-field">
                <label for="nt-sm-host">SMTP Host</label>
                <input id="nt-sm-host" name="sm_host" value="${esc(cfg.smtp?.host||'')}" placeholder="smtp.gmail.com or smtp.resend.com">
              </div>
              <div class="ops-field">
                <label for="nt-sm-port">Port</label>
                <input id="nt-sm-port" name="sm_port" type="number" min="1" max="65535" value="${esc(cfg.smtp?.port||587)}">
              </div>
              <div class="ops-field">
                <label for="nt-sm-user">SMTP Username</label>
                <input id="nt-sm-user" name="sm_user" value="${esc(cfg.smtp?.user||'')}" placeholder="alerts@cyberpross.cc" autocomplete="off">
              </div>
              <div class="ops-field">
                <label for="nt-sm-pass">SMTP Password / App Password</label>
                <input id="nt-sm-pass" name="sm_pass" type="password" placeholder="${cfg.smtp?.pass?'•••••••••••• (Configured)':'App password'}" autocomplete="off">
              </div>
              <div class="ops-field">
                <label for="nt-sm-from">From Address</label>
                <input id="nt-sm-from" name="sm_from" value="${esc(cfg.smtp?.from||'')}" placeholder="cp-panel@cyberpross.cc">
              </div>
              <div class="ops-field">
                <label for="nt-sm-to">Recipient (To)</label>
                <input id="nt-sm-to" name="sm_to" value="${esc(cfg.smtp?.to||'')}" placeholder="admin@cyberpross.cc">
              </div>
            </div>
            <label class="ops-check-label"><input type="checkbox" name="sm_secure" ${cfg.smtp?.secure?'checked':''}><span>Use implicit TLS (port 465 SMTPS) instead of STARTTLS (port 587)</span></label>
          </div>

          <div class="ops-channel-card">
            <div class="ops-channel-head">
              <div class="ops-channel-title">
                <div><h3>Custom HTTP Webhook</h3><p>Standard JSON payloads for n8n, PagerDuty, or custom SIEM</p></div>
              </div>
              <div class="ops-header-actions">
                ${pill(whConfigured?(cfg.webhook?.enabled?'Active':'Disabled'):'Not Configured',whConfigured?(cfg.webhook?.enabled?'green':'amber'):'')}
                ${button('test-wh-btn','Test Webhook','play','secondary small')}
              </div>
            </div>
            <label class="ops-check-label"><input type="checkbox" name="wh_enabled" ${cfg.webhook?.enabled?'checked':''}><span>Enable Custom Webhook</span></label>
            <div class="ops-form-grid">
              <div class="ops-field">
                <label for="nt-wh-url">Target Webhook URL</label>
                <input id="nt-wh-url" name="wh_url" value="${esc(cfg.webhook?.url||'')}" placeholder="https://api.example.com/alerts">
              </div>
              <div class="ops-field">
                <label for="nt-wh-sec">Secret Header (X-Panel-Secret)</label>
                <input id="nt-wh-sec" name="wh_secret" type="password" placeholder="${cfg.webhook?.secretHeader?'•••••••••••• (Configured)':'Optional verification secret'}" autocomplete="off">
              </div>
            </div>
          </div>

          <p class="form-error" role="alert"></p>
          <div class="u-flex-wrap">
            <button type="submit" class="button primary">${icon('check')} Save Channel Settings</button>
            <span class="muted u-text-xs">Credentials are stored with 0600 root-only permissions.</span>
          </div>
        </form>
      `;
    }else if(notifActiveTab==='rules'){
      tabBody=`
        <form id="notif-rules-form" class="ops-page">
          <div class="card management-card">
            <div class="toolbar">
              <div class="section-table-heading">
                <h2>Autonomous Incident Trigger Rules</h2>
                <span class="count-inline">${activeEvents} of ${ruleDefs.length} triggers enabled</span>
              </div>
            </div>
            <div class="card-pad">
              <div class="ops-events-grid">
                ${ruleDefs.map(([key,title,sev,tone,desc])=>`
                  <label class="ops-event-card">
                    <input type="checkbox" name="ev_${esc(key)}" ${cfg.events?.[key]!==false?'checked':''}>
                    <span class="ops-event-copy">
                      <span class="u-flex-wrap"><strong>${esc(title)}</strong> ${pill(sev,tone)}</span>
                      <span>${esc(desc)}</span>
                      <code class="mono u-text-xs">event: ${esc(key)}</code>
                    </span>
                  </label>
                `).join('')}
              </div>
            </div>
          </div>
          <div class="u-flex-wrap">
            <button type="submit" class="button primary">${icon('check')} Save Rule Subscriptions</button>
            <span class="muted u-text-xs">Per-channel deduplication suppresses repeat deliveries only for channels that succeeded.</span>
          </div>
        </form>
      `;
    }else if(notifActiveTab==='logs'){
      tabBody=`
        <div class="card management-card">
          <div class="toolbar">
            <div class="section-table-heading">
              <h2>Per-Channel Delivery History</h2>
              <span class="count-inline">${history.length} recent dispatch(es)</span>
            </div>
            <div class="ops-header-actions">
              ${button('notif-log-test-btn','Send Test Alert','play','secondary small')}
              ${button('notif-log-refresh','Refresh','refresh','secondary small')}
            </div>
          </div>
          <div class="table-wrap">
            <table class="management-table">
              <thead>
                <tr>
                  <th>TIMESTAMP</th>
                  <th>EVENT &amp; TITLE</th>
                  <th>SEVERITY</th>
                  <th>CHANNEL OUTCOMES</th>
                </tr>
              </thead>
              <tbody>
                ${history.length?history.map(h=>`
                  <tr>
                    <td class="muted u-nowrap">${esc(new Date(h.at||h.timestamp||Date.now()).toLocaleString())}</td>
                    <td><strong>${esc(h.title||h.event||'Alert')}</strong><small class="mono muted">${esc(h.event||'')}</small></td>
                    <td>${pill((h.severity||'info').toUpperCase(),h.severity==='critical'?'red':h.severity==='warning'?'amber':'blue')}</td>
                    <td>
                      <div class="ops-pill-list">
                        ${(h.dispatches||[]).length?h.dispatches.map(d=>pill(`${d.channel}: ${d.ok?'sent':(d.skipped?'deduped':d.error||'failed')}`,d.ok?'green':d.skipped?'amber':'red')).join(''):pill(h.skipped?'deduplicated':'no active channels','amber')}
                      </div>
                    </td>
                  </tr>
                `).join(''):`<tr><td colspan="4" class="u-empty-cell">No alert deliveries recorded yet. Send a test alert above to verify channel delivery.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    $('#system-content').innerHTML=`<div class="ops-page">
      <div class="ops-header-bar">
        <div class="ops-header-meta">
          ${activeCount>0?pill(`${activeCount} of 5 Channels Active`,'green'):pill('0 Active Channels','amber')}
          ${pill(`${configuredCount} of 5 Configured`,'blue')}
          ${pill(`${activeEvents} of ${ruleDefs.length} Rules Subscribed`,'')}
        </div>
        <div class="ops-header-actions">
          ${button('notif-test-all','Broadcast Test Alert','play','primary small')}
          ${button('notif-help','Setup Guide','info','secondary small')}
        </div>
      </div>

      <div class="ops-tab-bar card">
        <div class="ops-tab-pills" role="tablist" aria-label="Notification sections">
          <button type="button" role="tab" aria-selected="${notifActiveTab==='channels'?'true':'false'}" class="ops-tab-btn ${notifActiveTab==='channels'?'active':''}" data-notif-tab="channels">Channels (${configuredCount}/5)</button>
          <button type="button" role="tab" aria-selected="${notifActiveTab==='rules'?'true':'false'}" class="ops-tab-btn ${notifActiveTab==='rules'?'active':''}" data-notif-tab="rules">Alert Rules (${activeEvents}/${ruleDefs.length})</button>
          <button type="button" role="tab" aria-selected="${notifActiveTab==='logs'?'true':'false'}" class="ops-tab-btn ${notifActiveTab==='logs'?'active':''}" data-notif-tab="logs">Delivery History (${history.length})</button>
        </div>
      </div>

      ${tabBody}
    </div>`;

    $$('[data-notif-tab]').forEach(b=>{
      b.onclick=action(()=>notificationsPage(b.dataset.notifTab));
    });

    if(notifActiveTab==='channels'){
      form('notif-channels-form',async e=>{
        const f=new FormData(e);
        const payload={
          telegram:{
            enabled:f.get('tg_enabled')!==null,
            botToken:f.get('tg_botToken')?.trim()||undefined,
            chatId:f.get('tg_chatId')?.trim()||undefined
          },
          discord:{
            enabled:f.get('dc_enabled')!==null,
            webhookUrl:f.get('dc_webhookUrl')?.trim()||undefined
          },
          slack:{
            enabled:f.get('sl_enabled')!==null,
            webhookUrl:f.get('sl_webhookUrl')?.trim()||undefined
          },
          smtp:{
            enabled:f.get('sm_enabled')!==null,
            host:f.get('sm_host')?.trim()||undefined,
            port:Number(f.get('sm_port')||587),
            secure:f.get('sm_secure')!==null,
            user:f.get('sm_user')?.trim()||undefined,
            pass:f.get('sm_pass')?.trim()||undefined,
            from:f.get('sm_from')?.trim()||undefined,
            to:f.get('sm_to')?.trim()||undefined
          },
          webhook:{
            enabled:f.get('wh_enabled')!==null,
            url:f.get('wh_url')?.trim()||undefined,
            secretHeader:f.get('wh_secret')?.trim()||undefined
          }
        };
        await post('/api/notifications/config',payload);
        notify('Delivery channel settings saved.');
        await notificationsPage('channels');
      });

      const wireTest=(btnId,channel,label)=>bind(btnId,async()=>{
        const r=await post('/api/notifications/test',{channel});
        const d=r.dispatches?.[0];
        notify(d?.ok?`✓ ${label} test delivered successfully!`:`✗ ${label} dispatch failed: ${d?.error||'check configuration'}`);
      });
      wireTest('test-tg-btn','telegram','Telegram');
      wireTest('test-dc-btn','discord','Discord');
      wireTest('test-sl-btn','slack','Slack');
      wireTest('test-smtp-btn','smtp','SMTP');
      wireTest('test-wh-btn','webhook','Webhook');
    }

    if(notifActiveTab==='rules'){
      form('notif-rules-form',async e=>{
        const f=new FormData(e);
        const events={};
        for(const [k] of ruleDefs)events[k]=f.get('ev_'+k)!==null;
        await post('/api/notifications/config',{events});
        notify('Alert rule subscriptions saved.');
        await notificationsPage('rules');
      });
    }

    const broadcastTest=async()=>{
      const r=await post('/api/notifications/test',{channel:'all'});
      const okCount=(r.dispatches||[]).filter(d=>d.ok).length;
      const total=(r.dispatches||[]).length;
      notify(total?`Test alert delivered to ${okCount} of ${total} active channel(s).`:'No active notification channels are enabled yet.');
      if(notifActiveTab==='logs')await notificationsPage('logs');
    };
    if(notifActiveTab==='logs'){
      bind('notif-log-test-btn',broadcastTest);
      bind('notif-log-refresh',()=>notificationsPage('logs'));
    }
    bind('notif-test-all',broadcastTest);

    bind('notif-help',()=>openModal('Alert Notifications Setup Guide',`
      <div class="modal-body asset-modal-stack">
        <div><strong>1. Telegram Bot</strong><p class="field-help">Create a bot via <strong>@BotFather</strong> (<code>/newbot</code>) and copy the token + numeric Chat ID.</p></div>
        <div><strong>2. Discord / Slack Webhooks</strong><p class="field-help">Generate an incoming webhook URL in your server/workspace settings and paste it directly.</p></div>
        <div><strong>3. SMTP Email (Native TLS)</strong><p class="field-help">Use port <code>587</code> (STARTTLS) or <code>465</code> (implicit SMTPS) with an app password. CP-Panel refuses sending SMTP credentials over unencrypted connections.</p></div>
        <div><strong>4. Custom HTTP Webhook</strong><p class="field-help">Receives JSON payloads with <code>event</code>, <code>title</code>, <code>message</code>, <code>severity</code>, and optional <code>X-Panel-Secret</code> header.</p></div>
      </div>
      <div class="form-actions">
        <button class="button secondary" type="button" data-modal-close>Close</button>
      </div>
    `));
  }catch(e){
    $('#system-content').innerHTML=empty('Notifications unavailable',e.message,'overview');
  }
}

function initAiAssistant(){
  const toggle=$('#ai-assistant-toggle');
  const drawer=$('#ai-assistant-drawer');
  const closeBtn=$('#ai-drawer-close');
  const formEl=$('#ai-drawer-form');
  const inputEl=$('#ai-drawer-input');
  const messagesEl=$('#ai-drawer-messages');
  if(!toggle||!drawer) return;
  let copilotHistory=[];

  const headerActions=drawer.querySelector('.ai-drawer-header .row-actions')||closeBtn?.parentElement;
  if(headerActions&&!$('#ai-drawer-clear')){
    const clearBtn=document.createElement('button');
    clearBtn.id='ai-drawer-clear';
    clearBtn.type='button';
    clearBtn.className='button secondary small ai-drawer-clear-btn';
    clearBtn.textContent='Clear';
    clearBtn.title='Clear Copilot chat history';
    clearBtn.onclick=()=>{
      copilotHistory=[];
      if(messagesEl){
        const welcome=messagesEl.firstElementChild?.outerHTML||'';
        messagesEl.innerHTML=welcome;
      }
      notify('Copilot conversation cleared.');
    };
    if(closeBtn&&closeBtn.parentElement===headerActions)headerActions.insertBefore(clearBtn,closeBtn);
    else headerActions.appendChild(clearBtn);
  }

  function toggleDrawer(){
    if(!me||!me.username||document.body.classList.contains('auth-mode')) return;
    drawer.hidden=!drawer.hidden;
    if(!drawer.hidden){
      inputEl.focus();
    }else{
      toggle.focus();
    }
  }

  toggle.onclick=toggleDrawer;
  function closeDrawer(){
    drawer.hidden=true;
    toggle.focus();
  }
  if(closeBtn) closeBtn.onclick=closeDrawer;
  drawer.addEventListener('keydown',event=>{
    if(event.key==='Escape'){
      event.preventDefault();
      closeDrawer();
    }
  });

  document.addEventListener('keydown',e=>{
    if(e.altKey&&e.code==='KeyA'){
      if(!me||!me.username||document.body.classList.contains('auth-mode')) return;
      e.preventDefault();
      toggleDrawer();
    }
  });

  $$('.ai-chip').forEach(c=>{
    c.onclick=()=>{
      if(!me||!me.username||document.body.classList.contains('auth-mode')) return;
      inputEl.value=c.dataset.aiPrompt;
      formEl.dispatchEvent(new Event('submit'));
    };
  });

  if(messagesEl){
    messagesEl.addEventListener('click',e=>{
      const btn=e.target.closest('[data-ai-action]');
      if(!btn) return;
      const act=btn.dataset.aiAction;
      if(act==='waf') route('overview');
      if(act==='docker-containers'){dockerTab='containers';route('docker');}
      if(act==='docker-apps'){dockerTab='apps';route('docker');}
      if(act==='docker-registry'){dockerTab='registry';route('docker');}
      if(act==='git-page') route('git');
      if(act==='system-backups'){sub='backups';route('system');}
    });
  }

  formEl.onsubmit=async e=>{
    e.preventDefault();
    if(!me||!me.username||document.body.classList.contains('auth-mode')) return;
    const prompt=inputEl.value.trim();
    if(!prompt) return;
    inputEl.value='';

    const userMsg=document.createElement('div');
    userMsg.className='ai-msg user';
    userMsg.innerHTML=`<div class="ai-msg-bubble">${esc(prompt)}</div>`;
    messagesEl.appendChild(userMsg);

    const botMsg=document.createElement('div');
    botMsg.className='ai-msg bot';
    botMsg.innerHTML=`<div class="ai-msg-bubble"><i class="status-dot"></i> Analyzing request &amp; server context…</div>`;
    messagesEl.appendChild(botMsg);
    messagesEl.scrollTop=messagesEl.scrollHeight;

    try{
      let replyText='';
      let plainAnswer='';
      const lowPrompt=prompt.toLowerCase();
      const forceLocalAi=/^\/(coder|fast|gpu|parallel|1\.5b|0\.5b|3b|hybrid|auto)\b/i.test(prompt);

      // Only exact preset quick-chips trigger instant telemetry shortcuts; all natural user queries go to CP-LGB with multi-turn memory.
      if(!forceLocalAi&&(lowPrompt==='check server health and load'||lowPrompt==='check gpu temperature and vram usage')){
        const m=await api('/api/metrics').catch(()=>null);
        if(m){
          const diskPct=m.disk?.total?((m.disk.used/m.disk.total)*100).toFixed(1):'0.0';
          const gpuLines=m.gpus?.gpus?.length
            ?m.gpus.gpus.map(g=>`• GPU #${g.index} (${esc(g.name)}): <strong>${g.temperatureC!==null&&g.temperatureC!==undefined?g.temperatureC+'°C':'Temp N/A'}</strong>${g.memoryTotalMiB?` · VRAM <strong>${g.memoryUsedMiB}/${g.memoryTotalMiB} MiB (${g.memoryPercent}%)</strong>`:''}${g.utilizationPercent!==null&&g.utilizationPercent!==undefined?` · Load <strong>${g.utilizationPercent}%</strong>`:''}${g.fanSpeedPercent!==null&&g.fanSpeedPercent!==undefined?` · Fan ${g.fanSpeedPercent}%`:''}${g.powerDrawW!==null&&g.powerDrawW!==undefined?` · ${g.powerDrawW}W`:''}`).join('<br>')
            :'• GPU: <strong>None detected</strong>';
          replyText=`<div class="ai-reply-title">Host Telemetry &amp; Resources</div>`+
            `• CPU Usage: <strong>${m.cpu?.toFixed(1)}%</strong> (${m.cores||1} cores)<br>`+
            `• Memory Used: <strong>${(m.memory?.used/(1024**3)).toFixed(2)} / ${(m.memory?.total/(1024**3)).toFixed(2)} GB</strong> (${((m.memory?.used/m.memory?.total)*100).toFixed(1)}%)<br>`+
            `• Disk Free: <strong>${(m.disk?.available/(1024**3)).toFixed(1)} GB</strong> (${diskPct}% used)<br>`+
            `${gpuLines}<br>`+
            `• Host Uptime: <strong>${Math.round((m.uptime||0)/3600)} hours</strong>`;
          plainAnswer=`Host CPU ${m.cpu?.toFixed(1)}%, RAM ${(m.memory?.used/(1024**3)).toFixed(2)}/${(m.memory?.total/(1024**3)).toFixed(2)} GB, Disk Free ${(m.disk?.available/(1024**3)).toFixed(1)} GB.`;
        } else {
          replyText='Unable to read metrics at this moment.';
          plainAnswer=replyText;
        }
      } else if(!forceLocalAi&&lowPrompt==='list running docker containers and status'){
        const d=await api('/api/docker').catch(()=>null);
        if(d?.containers){
          const running=d.containers.filter(c=>c.State==='running');
          replyText=`<div class="ai-reply-title">Docker Containers (${running.length} running / ${d.containers.length} total)</div>`+
            d.containers.slice(0,6).map(c=>`• <code>${esc(c.Names)}</code>: <span class="${c.State==='running'?'u-text-green':'u-text-muted'}">${esc(c.State)}</span> (${esc(c.Status)})`).join('<br>')+
            (d.containers.length>6?`<br><em>…and ${d.containers.length-6} more</em>`:'')+
            `<div class="u-mt-8"><button type="button" class="button secondary small" data-ai-action="docker-containers">Manage Containers</button></div>`;
          plainAnswer=`${running.length} of ${d.containers.length} Docker containers are running: ${running.slice(0,6).map(c=>c.Names).join(', ')}.`;
        } else {
          replyText='Docker Engine is not running or accessible.';
          plainAnswer=replyText;
        }
      } else {
        const selectedModel=$('#ai-drawer-model')?.value||'cp-lgb';
        const bubble=botMsg.querySelector('.ai-msg-bubble');
        let streamed='',meta={provider:'cp-lgb',model:selectedModel,ragHits:[],toolsUsed:[],actions:[]},doneInfo=null;
        const toolStates=new Map();
        const renderStreamBubble=()=>{
          const toolHtml=toolStates.size?`<div class="ai-tool-pills">${[...toolStates.values()].map(t=>`<span class="ai-tool-pill ${esc(t.status)}">${t.status==='running'?'⏳':t.status==='done'?'✓':'⚠'} ${esc(t.label)}${t.summary?' · '+esc(t.summary):''}</span>`).join('')}</div>`:'';
          const info=doneInfo||meta;
          const speedTag=info.tokensPerSec?`${info.tokensPerSec} tok/s`:(info.latencyMs?`${(info.latencyMs/1000).toFixed(1)}s`:'');
          const prov=info.provider||info.providerUsed||'cp-lgb';
          const mdl=info.model||info.modelUsed||selectedModel;
          const provLabel=prov==='cp-lgb'?`CP-LGB · ${mdl}${speedTag?' · '+speedTag:''}`:`${prov} · ${mdl}`;
          const ragTag=Array.isArray(info.ragHits)&&info.ragHits.length?pill('RAG: '+info.ragHits.slice(0,2).join(', '),'blue'):'';
          const bodyHtml=streamed?formatCopilotReply(streamed):'<i class="status-dot"></i> Streaming response…';
          const actList=Array.isArray(info.actions)?info.actions:[];
          const actHtml=doneInfo&&actList.length?`<div class="ai-quick-actions">${actList.map(act=>`<button type="button" class="button small secondary ai-action-btn" data-act-id="${esc(act.id)}" data-act-kind="${esc(act.kind||'')}" data-act-mode="${esc(act.mode||act.pollMode||'')}" data-act-target="${esc(act.target||'')}">${esc(act.label)}</button>`).join('')}</div>`:'';
          bubble.innerHTML=`<div class="ai-reply-header">${pill(provLabel,prov==='cp-lgb'?'green':'blue')}${info.localZeroCost!==false&&prov==='cp-lgb'?pill('$0 Local','green'):''}${ragTag}</div>${toolHtml}<div class="ai-reply-body">${bodyHtml}</div>${actHtml}`;
          messagesEl.scrollTop=messagesEl.scrollHeight;
        };

        let usedStream=false;
        try{
          const resp=await fetch('/api/grafana/ai/stream',{
            method:'POST',
            credentials:'same-origin',
            headers:{'Content-Type':'application/json','X-Panel-Intent':'manage'},
            body:JSON.stringify({prompt,model:selectedModel,history:copilotHistory.slice(-8),confirm:true})
          });
          if(resp.ok&&resp.body){
            usedStream=true;
            const reader=resp.body.getReader();
            const decoder=new TextDecoder();
            let buf='';
            while(true){
              const {done,value}=await reader.read();
              if(done)break;
              buf+=decoder.decode(value,{stream:true});
              const parts=buf.split('\n');
              buf=parts.pop()||'';
              for(const rawLine of parts){
                const line=rawLine.trim();
                if(!line.startsWith('data:'))continue;
                try{
                  const ev=JSON.parse(line.slice(5).trim());
                  if(ev.tool){toolStates.set(ev.tool.name,ev.tool);renderStreamBubble();}
                  else if(ev.meta){meta={...meta,...ev.meta};renderStreamBubble();}
                  else if(ev.delta){streamed+=ev.delta;renderStreamBubble();}
                  else if(ev.done){doneInfo=ev;if(!streamed&&ev.answer)streamed=ev.answer;renderStreamBubble();}
                  else if(ev.error){streamed=`⚠️ ${ev.error}`;doneInfo={provider:'error',model:selectedModel};renderStreamBubble();}
                }catch{}
              }
            }
          }
        }catch{}

        if(!usedStream||!streamed.trim()){
          const aiRes=await post('/api/grafana/ai',{prompt,model:selectedModel,history:copilotHistory.slice(-8),confirm:true}).catch(async()=>{
            const g=await api('/api/ai/graph?action=digest').catch(()=>null);
            return {answer:`Server telemetry digest: ${g?.containers?.length||0} containers, ${g?.websites?.length||0} websites. Inbuilt zero-load telemetry active.`,provider:'local',model:'graphify-digest'};
          });
          if(aiRes&&aiRes.answer){
            plainAnswer=aiRes.answer;
            doneInfo=aiRes;
            streamed=aiRes.answer;
            renderStreamBubble();
          } else {
            replyText='No response received from AI assistant.';
            plainAnswer=replyText;
            bubble.innerHTML=replyText;
          }
        } else {
          plainAnswer=streamed.trim();
        }
        replyText=null;
      }

      if(plainAnswer){
        copilotHistory.push({role:'user',content:prompt.slice(0,1200)});
        copilotHistory.push({role:'assistant',content:plainAnswer.slice(0,1200)});
        if(copilotHistory.length>16)copilotHistory=copilotHistory.slice(-16);
      }

      if(replyText!==null)botMsg.querySelector('.ai-msg-bubble').innerHTML=replyText;
      botMsg.querySelectorAll('.ai-action-btn').forEach(btn=>{
        btn.onclick=async()=>{
          const kind=btn.dataset.actKind;
          const mode=btn.dataset.actMode;
          const target=btn.dataset.actTarget;
          if(kind==='protection'){
            await post('/api/protection/mode',{mode,confirm:true});
            notify(`Security protection mode updated to ${mode.toUpperCase()}`);
          }else if(kind==='dashboard'&&target){
            monitoringCategory='console';
            route('monitoring');
          }else if(kind==='poll'){
            await post('/api/grafana/settings',{pollMode:mode,confirm:true});
            notify(`Observability polling set to ${mode}`);
          }else if(kind==='health'){
            monitoringCategory='health';
            route('monitoring');
          }
        };
      });
    }catch(err){
      botMsg.querySelector('.ai-msg-bubble').innerHTML=`⚠️ Error: ${esc(err.message)}`;
    }
    messagesEl.scrollTop=messagesEl.scrollHeight;
  };
}

function formatCopilotReply(raw){
  const blocks=[];
  const placeholderText=String(raw||'').replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g,(_,lang,code)=>{
    const idx=blocks.length;
    blocks.push(`<pre class="ai-code-block">${lang?`<span class="ai-code-lang">${esc(lang)}</span>`:''}<code>${esc(code.trim())}</code></pre>`);
    return `@@AI_CODE_BLOCK_${idx}@@`;
  });
  let html=esc(placeholderText)
    .replace(/`([^`\n]+)`/g,'<code class="ai-inline-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
    .replace(/\n\n+/g,'<br><br>')
    .replace(/\n/g,'<br>');
  blocks.forEach((b,i)=>{html=html.replace(`@@AI_CODE_BLOCK_${i}@@`,b);});
  return html;
}

function initCommandPalette(){
  const overlay=$('#cmdk-overlay');
  const input=$('#cmdk-input');
  const listEl=$('#cmdk-list');
  const trigger=$('#cmdk-trigger');
  if(!overlay||!input||!listEl)return;

  let items=[];
  let activeIdx=0;
  let liveCache=null;
  let liveStamp=0;

  let returnFocus=null;
  const staticCommands=()=>[
    ...Array.from(document.querySelectorAll('#sidebar nav button[data-view]'))
      .filter(button=>me.role==='admin'||!button.closest('[data-admin]'))
      .map(button=>{
        const section=button.closest('nav').querySelector('button[data-view="'+button.dataset.view+'"] .nav-text');
        const label=button.querySelector('.nav-text').textContent.trim();
        const title=button.classList.contains('nav-child') ? section.textContent+' · '+label : label;
        return {group:'Navigate',title,sub:button.title,run:()=>button.click()};
      }),
    {group:'Navigate',title:'My Account & Active Sessions',sub:'Password, MFA & signed-in browser sessions',run:async()=>{me=await api('/api/me');account();}},
    {group:'Quick Actions',title:'Toggle Operations Copilot (Alt+A)',sub:'Open local CP-LGB streaming assistant',run:()=>{const d=$('#ai-assistant-drawer');if(d){d.hidden=!d.hidden;if(!d.hidden)$('#ai-drawer-input')?.focus();}}},
    {group:'Quick Actions',title:'Toggle Light / Dark Theme',sub:'Switch interface color scheme',run:()=>{const cur=document.documentElement.dataset.theme==='dark'?'light':'dark';applyAppearanceSettings({theme:cur});}},
    ...(me.role==='admin'?[{group:'Quick Actions',title:'Probe All Uptime Monitors Now',sub:'Run immediate HTTP/TCP checks across all monitors',run:async()=>{await post('/api/uptime/probe',{});notify('All uptime probes refreshed.');monitoringCategory='uptime';route('monitoring');}}]:[])
  ];

  async function loadLiveEntities(){
    if(me.role!=='admin')return [];
    if(liveCache&&Date.now()-liveStamp<25000)return liveCache;
    const [dock,web,git,up]=await Promise.all([
      api('/api/docker?fast=1').catch(()=>({containers:[]})),
      api('/api/websites').catch(()=>({sites:[],external:[]})),
      api('/api/git/status').catch(()=>({repos:[]})),
      api('/api/uptime').catch(()=>({items:[]}))
    ]);
    const dyn=[];
    for(const c of (dock.containers||[]).slice(0,25)){
      dyn.push({group:'Containers',title:c.Names,sub:`${c.State} · ${c.Image}`,run:()=>{if(typeof window.openAssetInspectorModal==='function')window.openAssetInspectorModal('container',c.Names,c.Names);else{dockerTab='containers';route('docker');}}});
    }
    const allSites=[...(web.sites||[]),...(web.external||[])];
    for(const s of allSites.slice(0,25)){
      const dom=s.domains?.[0]||s.name;
      if(!dom)continue;
      dyn.push({group:'Websites',title:dom,sub:`${s.type||'site'} · Inspect exposure, backup & Wapiti scan`,run:()=>{if(typeof window.openAssetInspectorModal==='function')window.openAssetInspectorModal('website',dom,dom);else route('websites');}});
    }
    for(const r of (git.repos||[]).slice(0,25)){
      dyn.push({group:'Git Repositories',title:r.fullName||r.name,sub:r.mirror?'GitHub mirror':'Local Gitea repo',run:()=>route('git')});
    }
    for(const u of (up.items||[]).slice(0,15)){
      dyn.push({group:'Uptime Probes',title:u.name,sub:`${u.lastStatus.toUpperCase()} · ${u.target}`,run:()=>{monitoringCategory='uptime';route('monitoring');}});
    }
    liveCache=dyn;
    liveStamp=Date.now();
    return dyn;
  }

  function renderList(){
    const q=input.value.trim().toLowerCase();
    const all=[...staticCommands(),...(me.role==='admin' ? liveCache||[] : [])];
    const words=q.split(/\s+/);
    items=q ? all.filter(it=>{
      const searchable=[it.title,it.sub,it.group].join(' ').toLowerCase();
      return words.every(word=>searchable.includes(word));
    }).slice(0,24) : all.filter(it=>it.group==='Quick Actions'||!it.title.includes(' · ')).slice(0,18);
    if(activeIdx>=items.length)activeIdx=0;
    if(!items.length){listEl.innerHTML='<div class="cmdk-empty" role="status">No matching views, assets, or actions.</div>';input.removeAttribute('aria-activedescendant');return;}
    let lastGroup='',html='';
    items.forEach((it,idx)=>{
      if(it.group!==lastGroup){lastGroup=it.group;html+=`<div class="cmdk-group-label">${esc(it.group)}</div>`;}
      html+=`<button type="button" class="cmdk-item ${idx===activeIdx?'active':''}" tabindex="-1" data-cmdk-idx="${idx}" id="cmdk-opt-${idx}" role="option" aria-selected="${idx===activeIdx?'true':'false'}"><span class="cmdk-item-copy"><strong>${esc(it.title)}</strong><small>${esc(it.sub)}</small></span><span class="muted tiny">${esc(it.group)}</span></button>`;
    });
    listEl.innerHTML=html;
    listEl.querySelectorAll('[data-cmdk-idx]').forEach(btn=>{
      btn.onclick=()=>{const i=Number(btn.dataset.cmdkIdx);close();items[i]?.run();};
    });
    const active=listEl.querySelector('.cmdk-item.active');
    if(active){input.setAttribute('aria-activedescendant',active.id);active.scrollIntoView({block:'nearest'});}else input.removeAttribute('aria-activedescendant');
  }

  function open(){
    if(!me||!me.username||document.body.classList.contains('auth-mode'))return;
    returnFocus=document.activeElement;
    overlay.hidden=false;
    input.setAttribute('aria-expanded','true');
    input.value='';
    activeIdx=0;
    renderList();
    input.focus();
    loadLiveEntities().then(()=>{if(!overlay.hidden)renderList();}).catch(()=>{});
  }
  function close(){
    overlay.hidden=true;
    input.setAttribute('aria-expanded','false');
    input.removeAttribute('aria-activedescendant');
    (returnFocus?.isConnected ? returnFocus : trigger)?.focus();
  }

  if(trigger)trigger.onclick=open;
  const dismiss=$('#cmdk-dismiss');
  dismiss.onclick=close;
  overlay.addEventListener('keydown',event=>{
    if(event.key==='Tab'){
      event.preventDefault();
      (document.activeElement===input ? dismiss : input).focus();
    }
  });
  overlay.addEventListener('click',e=>{if(e.target===overlay)close();});
  input.addEventListener('input',()=>{activeIdx=0;renderList();});
  input.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'){e.preventDefault();if(items.length){activeIdx=(activeIdx+1)%items.length;renderList();}}
    else if(e.key==='ArrowUp'){e.preventDefault();if(items.length){activeIdx=(activeIdx-1+items.length)%items.length;renderList();}}
    else if(e.key==='Enter'){e.preventDefault();const picked=items[activeIdx];if(picked){close();picked.run();}}
    else if(e.key==='Escape'){e.preventDefault();close();}
  });
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
      if(document.activeElement?.closest('#term-ide,.xterm'))return;
      if(!me||!me.username||document.body.classList.contains('auth-mode'))return;
      e.preventDefault();
      if(overlay.hidden)open();else close();
    }else if(e.key==='Escape'&&!overlay.hidden){
      close();
    }
  });
}
