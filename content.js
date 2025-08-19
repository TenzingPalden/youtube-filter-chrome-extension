
// ===== Utilities =====
const QS = (sel, root=document) => root.querySelector(sel);
const QSA = (sel, root=document) => Array.from(root.querySelectorAll(sel));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const debounce = (fn, ms=200) => { let t; return (...args)=>{ clearTimeout(t); t=setTimeout(()=>fn(...args), ms); }; };

const timeToSeconds = (txt) => {
  if (!txt) return 0;
  const parts = txt.trim().split(':').map(s=>s.trim());
  if (parts.some(p=>p==='')) return 0;
  let sec = 0;
  for (let i=0;i<parts.length;i++){ const v=parseInt(parts[parts.length-1-i],10); if (Number.isNaN(v)) return 0; sec += v*Math.pow(60,i); }
  return sec;
};
const parseViewCount = (txt) => {
  if (!txt) return 0;
  const t = txt.toLowerCase().replace(/[^0-9.kmb]/g,'');
  const num = parseFloat(t);
  if (Number.isNaN(num)) return 0;
  if (t.endsWith('k')) return Math.round(num*1_000);
  if (t.endsWith('m')) return Math.round(num*1_000_000);
  if (t.endsWith('b')) return Math.round(num*1_000_000_000);
  return Math.round(num);
};
const parseRelativeDate = (txt) => {
  if (!txt) return 0;
  const lower = txt.toLowerCase();
  const m = lower.match(/(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/);
  const now = Date.now(); if (!m) return now;
  const n = parseInt(m[1],10); const unit = m[2];
  const mult = { second:1e3, minute:6e4, hour:36e5, day:864e5, week:6048e5, month:2592e6, year:31536e6 }[unit];
  return now - n*mult;
};
const isChannelVideosPath = (url) => /\/(@|channel\/|c\/)[^/]+\/videos\b/.test(url);

// ===== State =====
let prefs = {};
let gridContents, observer;
let cards = []; let metaById = new Map();
let chipBtn, accordion, accordionInner, toolbar;
let openState = false; // persist open/closed between chip row re-renders

// ===== Storage =====
const loadPrefs = () => new Promise(resolve => {
  chrome.storage.sync.get(['ytfp_prefs','ytfp_open'], (res)=>{
    prefs = res.ytfp_prefs || {
      keywords:'', minDurationSec:0, maxDurationSec:0,
      minViews:0, maxViews:0, dateFrom:'', dateTo:'',
      sortBy:'date_desc' // Shorts/Long removed
    };
    openState = !!res.ytfp_open;
    resolve();
  });
});
const savePrefs = debounce(()=> chrome.storage.sync.set({ ytfp_prefs: prefs }), 120);
const saveOpen = debounce(()=> chrome.storage.sync.set({ ytfp_open: openState }), 100);

// ===== Grid helpers =====
function findGrid(){
  const browse = QSA('ytd-browse').find(el=>el.isConnected);
  const rgr = browse?.querySelector('ytd-rich-grid-renderer');
  const contents = rgr?.querySelector('#contents');
  return contents || null;
}
const cardSelector = () => "ytd-rich-item-renderer:has(a#thumbnail[href*='watch'])";

function parseCard(el){
  try{
    const a = el.querySelector("a#thumbnail[href*='watch']"); if (!a) return null;
    const id = new URL(a.href, location.href).searchParams.get('v'); if (!id) return null;
    const titleEl = el.querySelector('#video-title') || el.querySelector('a#video-title-link');
    const title = (titleEl?.textContent||'').trim();
    const durTxt = (el.querySelector('ytd-thumbnail-overlay-time-status-renderer span')?.textContent||'').trim();
    const durationSec = timeToSeconds(durTxt);
    const metaSpans = el.querySelectorAll('#metadata-line span, .inline-metadata-item');
    let viewsTxt='', dateTxt='';
    metaSpans.forEach(s=>{ const t=(s.textContent||'').trim(); if (/view/i.test(t)) viewsTxt=t; if (/ago|streamed|premiered/i.test(t)) dateTxt=t; });
    if (!viewsTxt && metaSpans[0]) viewsTxt = metaSpans[0].textContent.trim();
    if (!dateTxt && metaSpans[1]) dateTxt = metaSpans[1].textContent.trim();
    const views = parseViewCount(viewsTxt); const publishedTs = parseRelativeDate(dateTxt);
    return { id, title, durationSec, views, publishedTs, el };
  } catch { return null; }
}
function indexExistingCards(){
  const els = QSA(cardSelector(), gridContents); let added=0;
  for (const el of els){
    const a = el.querySelector("a#thumbnail[href*='watch']"); if (!a) continue;
    const id = new URL(a.href, location.href).searchParams.get('v'); if (!id || metaById.has(id)) continue;
    const meta = parseCard(el); if (meta){ metaById.set(meta.id, meta); added++; }
  }
  if (added) cards = Array.from(metaById.values());
  return added;
}

// ===== Filtering & Sorting =====
function passes(m){
  if (prefs.keywords){
    const kw=prefs.keywords.toLowerCase().split(/\s+/).filter(Boolean);
    const title=m.title.toLowerCase(); if (!kw.every(k=>title.includes(k))) return false;
  }
  if (prefs.minDurationSec && m.durationSec < prefs.minDurationSec) return false;
  if (prefs.maxDurationSec && m.durationSec > prefs.maxDurationSec) return false;
  if (prefs.minViews && m.views < prefs.minViews) return false;
  if (prefs.maxViews && prefs.maxViews>0 && m.views > prefs.maxViews) return false;
  if (prefs.dateFrom){ const fromTs = new Date(prefs.dateFrom+'T00:00:00').getTime(); if (m.publishedTs < fromTs) return false; }
  if (prefs.dateTo){ const toTs = new Date(prefs.dateTo+'T23:59:59').getTime(); if (m.publishedTs > toTs) return false; }
  return true;
}
function sortArr(arr){
  const by=prefs.sortBy||'date_desc'; const s=[...arr];
  switch(by){
    case 'date_desc': s.sort((a,b)=> b.publishedTs - a.publishedTs); break;
    case 'date_asc': s.sort((a,b)=> a.publishedTs - b.publishedTs); break;
    case 'views_desc': s.sort((a,b)=> b.views - a.views); break;
    case 'duration_desc': s.sort((a,b)=> b.durationSec - a.durationSec); break;
    case 'title_asc': s.sort((a,b)=> a.title.localeCompare(b.title)); break;
  }
  return s;
}

// Keep viewport stable around the accordion chip row
const applyFiltersAndSort = debounce(()=>{
  indexExistingCards();
  const anchorTop = chipBtn?.getBoundingClientRect().top || 0;
  const startScrollY = window.scrollY;

  for (const m of cards){
    if (!m.el?.isConnected) continue;
    if (passes(m)) m.el.classList.remove('ytfp-hidden');
    else m.el.classList.add('ytfp-hidden');
  }
  const visible = cards.filter(m => m.el?.isConnected && !m.el.classList.contains('ytfp-hidden'));
  const ordered = sortArr(visible);
  const frag = document.createDocumentFragment();
  for (const m of ordered) frag.appendChild(m.el);
  gridContents.appendChild(frag);

  const delta = (chipBtn?.getBoundingClientRect().top || 0) - anchorTop;
  window.scrollTo({ top: startScrollY + delta, behavior:'auto' });
  updateChipActive();
}, 100);

// ===== UI =====
function mmssPair(idPrefix, initialSec){
  const wrap = document.createElement('span');
  const mm = Math.floor((initialSec||0)/60); const ss = (initialSec||0)%60;
  wrap.innerHTML = `<input id="${idPrefix}Min" class="ytfp-compact" type="number" min="0" placeholder="mm">
                    <span>:</span>
                    <input id="${idPrefix}Sec" class="ytfp-compact-ss" type="number" min="0" max="59" placeholder="ss">`;
  queueMicrotask(()=>{
    wrap.querySelector(`#${idPrefix}Min`).value = mm || '';
    wrap.querySelector(`#${idPrefix}Sec`).value = ss || '';
  });
  return wrap;
}
function readMMSS(prefix){
  const m = parseInt(QS(`#${prefix}Min`, toolbar)?.value||'0',10)||0;
  const s = Math.min(59, parseInt(QS(`#${prefix}Sec`, toolbar)?.value||'0',10)||0);
  return (m*60)+s;
}

function buildToolbar(){
  const el = document.createElement('div');
  el.id = 'ytfp-toolbar';
  el.innerHTML = `
    <div class="ytfp-field">🔎 <input id="ytfp-keywords" type="text" placeholder="Keywords"></div>
    <div class="ytfp-field">⏱ Min <span id="ytfp-minPair"></span> – Max <span id="ytfp-maxPair"></span></div>
    <div class="ytfp-field">👁 <input id="ytfp-minViews" class="ytfp-compact" type="number" min="0" placeholder="Min views"> <span>–</span> <input id="ytfp-maxViews" class="ytfp-compact" type="number" min="0" placeholder="Max views"></div>
    <div class="ytfp-field">📅 <input id="ytfp-dateFrom" type="date"> <span>→</span> <input id="ytfp-dateTo" type="date"></div>
    <div class="ytfp-field">
      <select id="ytfp-sortBy">
        <option value="date_desc">Date ↓</option>
        <option value="date_asc">Date ↑</option>
        <option value="views_desc">Views ↓</option>
        <option value="duration_desc">Duration ↓</option>
        <option value="title_asc">Title A→Z</option>
      </select>
    </div>
    <div class="ytfp-field" style="background:transparent;">
      <button id="ytfp-reset" class="ytfp-btn reset">Reset</button>
      <button id="ytfp-close" class="ytfp-btn close">Close</button>
    </div>
  `;
  el.querySelector('#ytfp-minPair').appendChild(mmssPair('ytfpMin', prefs.minDurationSec||0));
  el.querySelector('#ytfp-maxPair').appendChild(mmssPair('ytfpMax', prefs.maxDurationSec||0));

  // populate
  el.querySelector('#ytfp-keywords').value = prefs.keywords || '';
  el.querySelector('#ytfp-minViews').value = prefs.minViews || '';
  el.querySelector('#ytfp-maxViews').value = prefs.maxViews || '';
  el.querySelector('#ytfp-dateFrom').value = prefs.dateFrom || '';
  el.querySelector('#ytfp-dateTo').value = prefs.dateTo || '';
  el.querySelector('#ytfp-sortBy').value = prefs.sortBy || 'date_desc';

  // bindings (auto-apply)
  const bind = (sel, key, xform=v=>v)=>{
    el.querySelector(sel).addEventListener('input', debounce((e)=>{
      prefs[key] = xform(e.target.value); savePrefs(); applyFiltersAndSort();
    }, 120));
  };
  bind('#ytfp-keywords', 'keywords');
  bind('#ytfp-minViews', 'minViews', v=>parseInt(v||'0',10)||0);
  bind('#ytfp-maxViews', 'maxViews', v=>parseInt(v||'0',10)||0);
  bind('#ytfp-dateFrom', 'dateFrom');
  bind('#ytfp-dateTo', 'dateTo');
  el.querySelector('#ytfp-sortBy').addEventListener('change', e=>{ prefs.sortBy = e.target.value; savePrefs(); applyFiltersAndSort(); });

  const mmssUpdate = debounce(()=>{
    prefs.minDurationSec = readMMSS('ytfpMin');
    prefs.maxDurationSec = readMMSS('ytfpMax');
    savePrefs(); applyFiltersAndSort();
  }, 120);
  el.querySelector('#ytfp-minPair').addEventListener('input', mmssUpdate);
  el.querySelector('#ytfp-maxPair').addEventListener('input', mmssUpdate);

  // Reset flash
  el.querySelector('#ytfp-reset').addEventListener('click', ()=>{
    prefs = { keywords:'', minDurationSec:0, maxDurationSec:0, minViews:0, maxViews:0, dateFrom:'', dateTo:'', sortBy:'date_desc' };
    chrome.storage.sync.set({ ytfp_prefs: prefs }, ()=>{
      el.querySelectorAll('input, select').forEach(inp=>{ if (inp.type!=='checkbox') inp.value=''; });
      el.querySelector('#ytfp-sortBy').value = 'date_desc';
      const btn = el.querySelector('#ytfp-reset');
      btn.classList.add('flash'); setTimeout(()=>btn.classList.remove('flash'), 400);
      applyFiltersAndSort(); updateChipActive();
    });
  });
  el.querySelector('#ytfp-close').addEventListener('click', ()=> toggleAccordion(false));

  return el;
}

function buildAccordion(){
  accordion = document.createElement('div');
  accordion.id = 'ytfp-accordion';
  accordionInner = document.createElement('div');
  accordionInner.id = 'ytfp-accordion-inner';
  toolbar = buildToolbar();
  accordionInner.appendChild(toolbar);
  accordion.appendChild(accordionInner);
}

function findChipRow(){
  // Robust anchors around chip cloud region
  return QS('#chips') || QS('yt-chip-cloud-renderer #container') || QS('ytd-feed-filter-chip-bar-renderer');
}

function mountChipAndAccordion(){
  const row = findChipRow();
  if (!row || chipBtn) return;
  // Insert button
  chipBtn = document.createElement('button');
  chipBtn.className = 'ytfp-chip-btn';
  chipBtn.id = 'ytfp-morefilters';
  chipBtn.innerHTML = `<span>More Filters</span><span class="dot"></span>`;
  chipBtn.addEventListener('click', ()=> toggleAccordion());

  // Put the chip at the end of row with a small left margin
  row.appendChild(chipBtn);

  // Accordion mount: directly above the grid to push content down
  if (!QS('#ytfp-accordion-mount')){
    const mount = document.createElement('div');
    mount.id = 'ytfp-accordion-mount';
    gridContents.parentElement.insertBefore(mount, gridContents);
    mount.appendChild(accordion);
  }

  // Respect persisted open state
  if (openState) openAccordion();
  updateChipActive();
}

function openAccordion(){
  accordion.classList.add('open');
  // set max-height to content height for smooth transition
  accordion.style.maxHeight = accordionInner.scrollHeight + 'px';
  chipBtn.classList.add('active');
  openState = true; saveOpen();
}
function closeAccordion(){
  accordion.style.maxHeight = '0px';
  accordion.classList.remove('open');
  chipBtn.classList.remove('active');
  openState = false; saveOpen();
}
function toggleAccordion(force){
  const willOpen = typeof force === 'boolean' ? force : !accordion.classList.contains('open');
  if (willOpen) openAccordion(); else closeAccordion();
}

function updateChipActive(){
  const def = { keywords:'', minDurationSec:0, maxDurationSec:0, minViews:0, maxViews:0, dateFrom:'', dateTo:'', sortBy:'date_desc' };
  const active = Object.keys(def).some(k => String(prefs[k] ?? def[k]) !== String(def[k]));
  chipBtn?.classList.toggle('has-active', active);
}

// ===== Observer =====
function attachObserver(){
  if (observer) observer.disconnect();
  observer = new MutationObserver((mutations)=>{
    let added=false, chipsChanged=false;
    for (const m of mutations){
      for (const n of m.addedNodes){
        if (!(n instanceof HTMLElement)) continue;
        if (n.matches && n.matches(cardSelector())){
          const meta = parseCard(n);
          if (meta && !metaById.has(meta.id)){ metaById.set(meta.id, meta); added=true; }
        }
        if (n.querySelector && (n.querySelector(cardSelector()) || n.querySelector('yt-chip-cloud-renderer') || n.id === 'chips')){
          chipsChanged = true;
        }
      }
    }
    if (chipsChanged){
      // If user clicked Latest/Popular/Oldest, the chip row re-renders; remount our chip and preserve open state
      setTimeout(()=> mountChipAndAccordion(), 50);
    }
    if (added){ cards = Array.from(metaById.values()); applyFiltersAndSort(); }
  });
  observer.observe(document.documentElement, { childList:true, subtree:true });
}

// ===== Inject & SPA nav =====
async function inject(){
  await loadPrefs();
  gridContents = findGrid();
  if (!gridContents) return;
  if (!accordion) buildAccordion();
  mountChipAndAccordion();
  indexExistingCards();
  attachObserver();
  applyFiltersAndSort();
  updateChipActive();
}

function onNavigate(){ if (isChannelVideosPath(location.pathname + location.search)) waitAndInject(); }
async function waitAndInject(){ for (let i=0;i<80;i++){ const c=findGrid(); if (c){ inject(); return; } await sleep(75); } }
document.addEventListener('yt-navigate-finish', onNavigate);
document.addEventListener('yt-page-data-updated', onNavigate);
let lastUrl = location.href;
setInterval(()=>{ if (location.href !== lastUrl){ lastUrl = location.href; onNavigate(); } }, 400);
if (isChannelVideosPath(location.pathname + location.search)) waitAndInject();
