// ==========================================================================
// Sidebar navigation tree + minimized-rail flyouts + dynamic item visibility.
// Loaded before app.js; exposes globals used by the app boot sequence.
// ==========================================================================
// Collapsible navigation tree: main menus + submenus, grouped sections.
// State persists in localStorage; navigating into a section always expands it.
// ==========================================================================
const NAV_TREE_KEY='panel-nav-tree';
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
    link.setAttribute('aria-controls',sub.id);
    link.setAttribute('aria-haspopup','true');
    if(link.querySelector('.nav-tree-chevron'))return;
    const chev=document.createElement('span');
    chev.className='nav-tree-chevron nav-tree-toggle';
    chev.dataset.for=link.dataset.view;
    chev.innerHTML=NAV_CHEV;
    link.appendChild(chev);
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

