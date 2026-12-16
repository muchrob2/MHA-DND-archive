// Page logic for campaign-overview.html. Extracted from the HTML so it can be linted,
// diffed and tested directly rather than regex-scraped out of markup.
// Loaded as a CLASSIC script, not a module: the page wires controls with
// inline onclick= handlers that resolve against globals, and top-level
// declarations here become globals exactly as they did inline. type="module"
// would scope them and silently break every handler.

// Runs after auth.js, so fbAuthReady/fsMergeSave are already defined.
const db = firebase.firestore();

/* ─── Utilities ──────────────────────────────────────── */
function escHtml(s) { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function initials(name) { return name.split(' ').slice(0,2).map(w=>w[0]).join('').toUpperCase(); }
function uid() { return Math.random().toString(36).slice(2); }

/* ─── Line icons ─────────────────────────────────────────
   The buttons on this page and the five section marks. Emoji until the
   dashboard rework replaced its own, and on the parchment surface they read
   as colour photographs dropped on paper — this page is otherwise all one
   ink. Same 24-unit grid and 1.5 stroke as the dashboard tiles.

   Only CHROME is converted. The markers inside the prose — "DM notes",
   "Session goal", the read-aloud cues — are part of the campaign's own
   typography and are checked by scripts/verify-campaign-prose.js, so they
   stay exactly as authored. */
const ICO_PATH = {
  book:     '<path d="M12 6.4C10.4 4.9 7.9 4.1 4 4.4v13c3.9-.3 6.4.5 8 2 1.6-1.5 4.1-2.3 8-2v-13c-3.9-.3-6.4.5-8 2z"/><path d="M12 6.4v13"/>',
  globe:    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.6 2.4 4 5.6 4 9s-1.4 6.6-4 9c-2.6-2.4-4-5.6-4-9s1.4-6.6 4-9z"/>',
  skull:    '<path d="M4.8 10.8a7.2 7.2 0 0 1 14.4 0v2.6L17.6 16v3.2a1 1 0 0 1-1 1H7.4a1 1 0 0 1-1-1V16L4.8 13.4z"/><circle cx="9.2" cy="11.2" r="1.7"/><circle cx="14.8" cy="11.2" r="1.7"/><path d="M12 14.4v2"/>',
  people:   '<circle cx="9" cy="8" r="3.2"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5.2a3.2 3.2 0 0 1 0 5.6M17.5 20a5.6 5.6 0 0 0-2-4.3"/>',
  speech:   '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v8a1.5 1.5 0 0 1-1.5 1.5H9l-5 4z"/><path d="M8 8h8M8 11.2h5"/>',
  bookmark: '<path d="M6.5 3h11v18L12 16.4 6.5 21z"/>',
  pencil:   '<path d="M4 20h4L19.4 8.6a2.05 2.05 0 0 0-2.9-2.9L5 17.2z"/><path d="M14.5 7.5l2.9 2.9"/>',
  eye:      '<path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.8"/>',
  trash:    '<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6 7l1 13.5h10L18 7"/><path d="M10.5 11v6M13.5 11v6"/>',
  copy:     '<rect x="9" y="9" width="11" height="12" rx="2"/><path d="M15 9V5.5A1.5 1.5 0 0 0 13.5 4H5.5A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15H9"/>',
  pin:      '<path d="M12 21V13"/><path d="M8.5 3h7l-1 6.5 3 3.5H6.5l3-3.5z"/>',
};
/* `cls` names the sizing rule, so one path serves a 15px drawer mark and a
   20px floating button without a second copy of the geometry. */
function ico(name, cls) {
  return `<svg class="${cls || 'btn-ico'}" viewBox="0 0 24 24" aria-hidden="true">${ICO_PATH[name] || ''}</svg>`;
}

/* ─── Section toggle ─────────────────────────────────── */
const SECTION_STATE_KEY = 'campaignSectionState';
function getSectionState() {
  try { return JSON.parse(localStorage.getItem(SECTION_STATE_KEY) || '{}'); } catch { return {}; }
}
function setSectionState(id, open) {
  const state = getSectionState();
  state[id] = open;
  try { localStorage.setItem(SECTION_STATE_KEY, JSON.stringify(state)); } catch {}
}
function restoreSectionState() {
  const state = getSectionState();
  for (const id of ['sec-arc','sec-world','sec-villains','sec-npcs','sec-scripts']) {
    if (state[id] === false) {
      const body = document.getElementById('body-'+id);
      const tog  = document.getElementById('tog-'+id);
      if (body) body.classList.remove('open');
      if (tog) tog.classList.remove('open');
    }
  }
}
function toggleSection(id) {
  const body = document.getElementById('body-'+id);
  const tog  = document.getElementById('tog-'+id);
  const open = body.classList.toggle('open');
  if (tog) tog.classList.toggle('open', open);
  setSectionState(id, open);
  if (open) {
    const el = document.getElementById(id);
    if (el) setTimeout(() => el.scrollIntoView({behavior:'smooth', block:'start'}), 50);
  }
}

function toggleList(id, btn) {
  const el = document.getElementById(id);
  const open = el.classList.toggle('open');
  const label = btn.textContent.replace(/^[▶▼] /,'');
  btn.textContent = (open?'▼ ':'▶ ')+label;
}
function toggleSub(id, btn) { toggleList(id, btn); }
function toggleCollapse(id, btn) {
  const el = document.getElementById(id);
  const open = el.classList.toggle('open');
  const label = btn.textContent.replace(/^[▶▼] /,'');
  btn.textContent = (open?'▼ ':'▶ ')+label;
}
function toggleWorld(id) {
  const body = document.getElementById(id);
  const chev = document.getElementById('chev-'+id);
  const open = body.classList.toggle('open');
  if (chev) { chev.textContent = open?'▼':'▶'; chev.classList.toggle('open',open); }
}

/* ─── Arc search ─────────────────────────────────────── */
let _arcSearchTimer = null;
function searchArcs(q) {
  const clearBtn = document.getElementById('arc-search-clear');
  const countEl  = document.getElementById('arc-search-count');
  const noRes    = document.getElementById('arc-no-results');
  clearBtn.style.display = q ? 'block' : 'none';

  clearTimeout(_arcSearchTimer);
  _arcSearchTimer = setTimeout(() => {
    const query = q.trim().toLowerCase();
    const tierBlocks = document.querySelectorAll('#body-sec-arc .tier-block');
    if (!query) {
      tierBlocks.forEach(t => {
        t.classList.remove('arc-hidden');
        t.querySelectorAll('.arc-card').forEach(c => c.classList.remove('arc-hidden'));
      });
      removeHighlights(document.getElementById('body-sec-arc'));
      countEl.textContent = '';
      noRes.style.display = 'none';
      return;
    }

    let matchCount = 0;
    tierBlocks.forEach(tier => {
      const arcCards = tier.querySelectorAll('.arc-card');
      let tierHasMatch = false;
      arcCards.forEach(card => {
        const text = card.textContent.toLowerCase();
        if (text.includes(query)) {
          card.classList.remove('arc-hidden');
          tierHasMatch = true;
          matchCount++;
        } else {
          card.classList.add('arc-hidden');
        }
      });
      tier.classList.toggle('arc-hidden', !tierHasMatch);
    });

    // highlight
    removeHighlights(document.getElementById('body-sec-arc'));
    if (query) highlightText(document.getElementById('body-sec-arc'), query);

    countEl.textContent = matchCount ? `${matchCount} arc${matchCount===1?'':'s'}` : '';
    noRes.style.display = matchCount ? 'none' : '';
    document.getElementById('arc-no-results-q').textContent = q;
  }, 150);
}
function clearArcSearch() {
  document.getElementById('arc-search').value = '';
  searchArcs('');
}
function highlightText(root, q) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'), 'gi');
  for (const node of nodes) {
    if (!node.textContent.toLowerCase().includes(q)) continue;
    if (node.parentElement.closest('input,button,script,style')) continue;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    re.lastIndex = 0;
    while ((m = re.exec(node.textContent)) !== null) {
      frag.appendChild(document.createTextNode(node.textContent.slice(last, m.index)));
      const mark = document.createElement('mark');
      mark.className = 'search-highlight';
      mark.textContent = m[0];
      frag.appendChild(mark);
      last = re.lastIndex;
    }
    frag.appendChild(document.createTextNode(node.textContent.slice(last)));
    node.parentElement.replaceChild(frag, node);
  }
}
function removeHighlights(root) {
  root.querySelectorAll('mark.search-highlight').forEach(m => {
    m.parentNode.replaceChild(document.createTextNode(m.textContent), m);
  });
  root.normalize();
}

/* ─── Character filter bars ──────────────────────────── */
function buildFilterBar(bodyEl, groups, placeholder) {
  const fId = 'fb' + uid();
  const countId = 'fc' + uid();
  const noResId = 'fn' + uid();

  let html = `<div class="filter-bar" id="${fId}">
    <div class="filter-row">
      <input class="filter-search" placeholder="${placeholder||'Search by name or power…'}" oninput="applyCharFilters('${fId}','${countId}','${noResId}')">
      <span class="filter-count" id="${countId}"></span>
    </div>`;

  for (const g of groups) {
    html += `<div class="filter-group"><span class="filter-group-label">${escHtml(g.label)}:</span>`;
    html += `<button class="filter-pill active" data-fbid="${fId}" data-group="${escHtml(g.key)}" data-value="" onclick="toggleCharFilter(this,'${fId}','${countId}','${noResId}')">All</button>`;
    for (const opt of g.options) {
      html += `<button class="filter-pill" data-fbid="${fId}" data-group="${escHtml(g.key)}" data-value="${escHtml(opt.value)}" onclick="toggleCharFilter(this,'${fId}','${countId}','${noResId}')">${escHtml(opt.label)}</button>`;
    }
    html += `</div>`;
  }
  html += `</div><div class="filter-no-results" id="${noResId}">No characters match the current filters.</div>`;
  bodyEl.insertAdjacentHTML('afterbegin', html);
  applyCharFilters(fId, countId, noResId);
}

function toggleCharFilter(btn, fId, countId, noResId) {
  const bar = document.getElementById(fId);
  bar.querySelectorAll(`[data-group="${btn.dataset.group}"][data-fbid="${fId}"]`).forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  applyCharFilters(fId, countId, noResId);
}

function applyCharFilters(fId, countId, noResId) {
  const bar = document.getElementById(fId);
  if (!bar) return;
  const activeFilters = {};
  bar.querySelectorAll('.filter-pill.active').forEach(b => {
    if (b.dataset.value) activeFilters[b.dataset.group] = b.dataset.value;
  });
  const q = bar.querySelector('.filter-search')?.value.toLowerCase().trim() || '';
  const cards = bar.parentElement.querySelectorAll('.person-card');
  let shown = 0;
  cards.forEach(card => {
    const tags = ' ' + (card.dataset.tags || '') + ' ';
    const matchFilters = Object.values(activeFilters).every(val => tags.includes(' ' + val + ' '));
    const matchSearch = !q || (card.dataset.search || '').toLowerCase().includes(q);
    const show = matchFilters && matchSearch;
    card.style.display = show ? '' : 'none';
    if (show) shown++;
  });
  const countEl = document.getElementById(countId);
  if (countEl) countEl.textContent = shown + ' shown';
  const noRes = document.getElementById(noResId);
  if (noRes) noRes.style.display = shown === 0 ? 'block' : 'none';
}

/* ─── Bookmarks ──────────────────────────────────────── */
const BM_KEY = 'mha-campaign-bookmarks';
const DEL_KEY = 'mha-deleted-chars';
const FS_CAMPAIGN_STATE = campaignDoc(db, 'campaign-state');
let _bmCache = null;
let _delCache = null;
let _campaignStateSaveTimer = null;

/* ─── DM Scripts state ───────────────────────────────── */
const FS_SCRIPTS_DOC = campaignDoc(db, 'dm-scripts');
let scriptsData = null;
let scriptsManageMode = false;

document.addEventListener('auth-state-changed', (e) => {
  const canWrite = e.detail.role === 'admin' || e.detail.role === 'editor';
  const btn = document.getElementById('scripts-edit-toggle-btn');
  if (btn) btn.style.display = canWrite ? '' : 'none';
});

async function loadCampaignState() {
  try {
    await fbAuthReady;
    const snap = await FS_CAMPAIGN_STATE.get();
    const data = snap.exists ? snap.data() : {};
    _bmCache = data.bookmarks || [];
    _delCache = data.deletedChars || [];
  } catch {
    try { _bmCache = JSON.parse(localStorage.getItem(BM_KEY)||'[]'); } catch { _bmCache = []; }
    try { _delCache = JSON.parse(localStorage.getItem(DEL_KEY)||'[]'); } catch { _delCache = []; }
  }
}

function scheduleCampaignStateSave() {
  clearTimeout(_campaignStateSaveTimer);
  _campaignStateSaveTimer = setTimeout(async () => {
    try { await fbAuthReady; await FS_CAMPAIGN_STATE.set({ bookmarks: _bmCache, deletedChars: _delCache }, { merge: true }); } catch {}
  }, 600);
}

function loadBookmarks()   { return _bmCache || []; }
function saveBookmarks(bms) { _bmCache = bms; scheduleCampaignStateSave(); }

function toggleBmDrawer() {
  const d = document.getElementById('bm-drawer');
  d.classList.toggle('open');
  if (d.classList.contains('open')) renderBmList();
}
function toggleBookmark(id, label, href) {
  let bms = loadBookmarks();
  const idx = bms.findIndex(b => b.id === id);
  if (idx > -1) {
    bms.splice(idx, 1);
    document.getElementById('bm-'+id)?.classList.remove('bookmarked');
  } else {
    bms.unshift({ id, label, href, ts: Date.now() });
    document.getElementById('bm-'+id)?.classList.add('bookmarked');
  }
  saveBookmarks(bms);
  updateBmToggleBtn();
  if (document.getElementById('bm-drawer').classList.contains('open')) renderBmList();
}
function jumpToBookmark(href, sectionId) {
  const el = document.getElementById(sectionId);
  if (el) {
    const body = document.getElementById('body-'+sectionId);
    const tog  = document.getElementById('tog-'+sectionId);
    if (body && !body.classList.contains('open')) {
      body.classList.add('open');
      if (tog) tog.classList.add('open');
    }
    el.scrollIntoView({ behavior:'smooth', block:'start' });
  }
  document.getElementById('bm-drawer').classList.remove('open');
}
function removeBookmark(id, e) {
  e.stopPropagation();
  let bms = loadBookmarks().filter(b => b.id !== id);
  saveBookmarks(bms);
  document.getElementById('bm-'+id)?.classList.remove('bookmarked');
  updateBmToggleBtn();
  renderBmList();
}
function clearAllBookmarks() {
  saveBookmarks([]);
  document.querySelectorAll('.bm-btn.bookmarked,.arc-bm-btn.bookmarked').forEach(b => b.classList.remove('bookmarked'));
  updateBmToggleBtn();
  renderBmList();
}
function updateBmToggleBtn() {
  const btn = document.getElementById('bm-toggle-btn');
  btn.classList.toggle('has-marks', loadBookmarks().length > 0);
}
function renderBmList() {
  const list  = document.getElementById('bm-list');
  const empty = document.getElementById('bm-empty');
  const bms   = loadBookmarks();
  if (!bms.length) { empty.style.display = ''; list.innerHTML = ''; list.appendChild(empty); return; }
  empty.style.display = 'none';
  const icons = { 'sec-arc':'book','sec-world':'globe','sec-villains':'skull','sec-npcs':'people','sec-scripts':'speech' };
  list.innerHTML = bms.map(b => `
    <div class="bm-item" onclick="jumpToBookmark('${escHtml(b.href)}','${escHtml(b.id)}')">
      <span class="bm-item-icon">${ico(icons[b.id] || 'pin', 'bm-ico')}</span>
      <span class="bm-item-label">${escHtml(b.label)}</span>
      <button class="bm-item-remove" onclick="removeBookmark('${escHtml(b.id)}',event)" title="Remove" aria-label="Remove bookmark">×</button>
    </div>`).join('');
}
function restoreBmState() {
  const bms = loadBookmarks();
  bms.forEach(b => document.getElementById('bm-'+b.id)?.classList.add('bookmarked'));
  updateBmToggleBtn();
}

/* ─── Scroll spy ─────────────────────────────────────── */
function initScrollSpy() {
  const sections = ['arc','world','villains','npcs','scripts'];
  const anchors  = document.querySelectorAll('.anchor-btn');
  // Derived from the same token that sets the sticky nav's height and every
  // scroll-margin-top on the page. This was a hardcoded 60 while the CSS used
  // 56px and --nav-h was 44px or 48px depending on the page — four numbers
  // for one measurement, so the active-section highlight drifted out of sync.
  const navH = parseInt(
    getComputedStyle(document.documentElement).getPropertyValue('--nav-h'), 10
  ) || 52;
  const threshold = navH + 8;
  function update() {
    let active = null;
    for (const s of sections) {
      const el = document.getElementById('sec-'+s);
      if (el && el.getBoundingClientRect().top <= threshold) active = s;
    }
    anchors.forEach(a => a.classList.toggle('active', a.getAttribute('href')==='#sec-'+(active||'arc')));
  }
  document.addEventListener('scroll', update, {passive:true});
  update();
}

/* ─── ARC renderer ───────────────────────────────────── */
const TIER_COLORS = ['#1D3461','#1D9E75','#B8860B','#CC2936'];

function renderVillainSeeds(seeds) {
  if (!seeds) return '';
  const CLS = {the_chain:'seed-chain',null_signal:'seed-chain',fracture:'seed-fracture',all_factions:'seed-all'};
  const LBL = {the_chain:'Ruin',null_signal:'Ruin',fracture:'Fracture',all_factions:'Ruin & Fracture'};
  let h = '<div class="arc-sub-header">Faction seeds</div>';
  for (const [k,v] of Object.entries(seeds)) {
    const cls = CLS[k]||'seed-all', lbl = LBL[k]||k.replace(/_/g,' ');
    h += `<div class="villain-seed ${cls}"><div class="villain-seed-label">${escHtml(lbl)}</div>${escHtml(v)}</div>`;
  }
  return h;
}
function renderMatchList(matches, label, isFinal) {
  if (!matches?.length) return '';
  let h = `<div style="margin-top:10px;"><div class="bracket-event-title">${escHtml(label)}</div>`;
  for (const m of (Array.isArray(matches)?matches:[matches])) {
    const upset = (m.how_it_goes||'').toUpperCase().includes('UPSET');
    h += `<div class="match-card${isFinal?' final-match':''}">
      <div class="match-header">
        ${m.match?`<span class="match-id">${escHtml(m.match)}</span>`:''}
        <span class="match-vs">${escHtml(m.fighter_a||'')} <span style="font-weight:400;color:var(--text-dim)">vs</span> ${escHtml(m.fighter_b||'')}</span>
        ${m.winner?`<span class="match-winner">🏆 ${escHtml(m.winner)}</span>`:''}
      </div>
      ${m.favored?`<div class="match-favored">Favored: ${escHtml(m.favored)}${upset?' <strong style="color:var(--hero-red)">— UPSET</strong>':''}</div>`:''}
      <div class="match-body">${escHtml(m.how_it_goes||'')}</div>
      ${m.dm_note?`<div class="match-dm"><strong>DM:</strong> ${escHtml(m.dm_note)}</div>`:''}
    </div>`;
  }
  return h + '</div>';
}
function renderTournamentBracket(bracket) {
  if (!bracket) return '';
  const bId = uid();
  let h = `<div class="arc-sub-header">Sports Festival bracket</div>
    <span class="sub-toggle" onclick="toggleSub('${bId}',this)">▶ Show full bracket</span>
    <div class="sub-body" id="${bId}">`;
  const e1 = bracket.event_1_obstacle_race;
  if (e1) {
    const eId = uid();
    h += `<div class="bracket-event-title">Event 1 — Obstacle Race</div>
      <div class="arc-desc" style="margin-bottom:6px;">${escHtml(e1.summary||'')}</div>`;
    if (e1.key_moments?.length) h += `<span class="toggle-btn" onclick="toggleList('${eId}',this)">▶ Key moments (${e1.key_moments.length})</span>
      <ul class="toggle-list" id="${eId}">${e1.key_moments.map(m=>`<li>${escHtml(m)}</li>`).join('')}</ul>`;
  }
  const e2 = bracket.event_2_cavalry_battle;
  if (e2) {
    const eId = uid();
    h += `<div class="bracket-event-title">Event 2 — Cavalry Battle</div>
      <div class="arc-desc" style="margin-bottom:6px;">${escHtml(e2.summary||'')}</div>`;
    if (e2.key_moments?.length) h += `<span class="toggle-btn" onclick="toggleList('${eId}',this)">▶ Key moments (${e2.key_moments.length})</span>
      <ul class="toggle-list" id="${eId}">${e2.key_moments.map(m=>`<li>${escHtml(m)}</li>`).join('')}</ul>`;
  }
  const t3 = bracket.event_3_individual_tournament;
  if (t3) {
    h += `<div class="bracket-event-title">Event 3 — Individual Tournament</div>
      <div class="arc-desc" style="margin-bottom:8px;">${escHtml(t3.format||'')}</div>`;
    if (t3.seeds?.length) {
      const sId = uid();
      h += `<span class="toggle-btn" onclick="toggleList('${sId}',this)">▶ Top seeds (${t3.seeds.length})</span>
        <ul class="toggle-list" id="${sId}">${t3.seeds.map(s=>`<li><strong>#${s.seed} ${escHtml(s.name)} (${escHtml(s.class)}):</strong> ${escHtml(s.note)}</li>`).join('')}</ul>`;
    }
    h += renderMatchList(t3.round_1,'Round 1');
    h += renderMatchList(t3.quarterfinals,'Quarterfinals');
    h += renderMatchList(t3.semifinals,'Semifinals');
    if (t3.third_place) {
      const tp = t3.third_place;
      h += `<div style="margin-top:10px;"><div class="bracket-event-title">Third Place</div>
        <div class="match-card">
          <div class="match-header">
            <span class="match-vs">${escHtml(tp.fighter_a||'')} <span style="font-weight:400;color:var(--text-dim)">vs</span> ${escHtml(tp.fighter_b||'')}</span>
            ${tp.winner?`<span class="match-winner">🏆 ${escHtml(tp.winner)}</span>`:''}
          </div>
          <div class="match-body">${escHtml(tp.how_it_goes||'')}</div>
        </div></div>`;
    }
    if (t3.final) h += renderMatchList([t3.final],'Final',true);
    if (t3.post_tournament_moments?.length) {
      const ptId = uid();
      h += `<span class="toggle-btn" style="margin-top:8px;display:inline-block;" onclick="toggleList('${ptId}',this)">▶ Post-tournament moments (${t3.post_tournament_moments.length})</span>
        <ul class="toggle-list" id="${ptId}">${t3.post_tournament_moments.map(m=>`<li>${escHtml(m)}</li>`).join('')}</ul>`;
    }
  }
  return h + '</div>';
}
function renderSeasonHooks(hooks) {
  if (!hooks) return '';
  const hId = uid();
  let h = `<div class="arc-sub-header">Season 2 hooks</div>
    <span class="sub-toggle" onclick="toggleSub('${hId}',this)">▶ Show cliffhangers (${Object.keys(hooks).length})</span>
    <div class="sub-body" id="${hId}">`;
  for (const [k,v] of Object.entries(hooks)) {
    h += `<div class="sub-item"><div class="sub-item-label">${escHtml(k.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase()))}</div><div class="sub-item-body">${escHtml(v)}</div></div>`;
  }
  return h + '</div>';
}

/* ─── Cross-reference helpers (characters &amp; villains woven into arcs) ─── */
const TIER1_ARC_MAP = {
  'The Entrance Exam': ['The Entrance Exam'],
  'Dorm Life & Combat Training': ['Dorm Life Begins', 'Capture the Flag'],
  'The Agency Visit': ['The Agency Visit'],
};

function charAnchorId(name) {
  return 'char-'+String(name||'').replace(/[^a-zA-Z0-9]+/g,'-').toLowerCase().replace(/^-+|-+$/g,'');
}

function revealAndScrollTo(anchorId) {
  const target = document.getElementById(anchorId);
  if (!target) return;
  let node = target;
  while (node) {
    if (node.classList?.contains('sub-body') && !node.classList.contains('open')) {
      node.classList.add('open');
      const btn = node.previousElementSibling;
      if (btn?.classList.contains('sub-toggle')) btn.textContent = btn.textContent.replace(/^▶/, '▼');
    }
    node = node.parentElement;
  }
  target.scrollIntoView({behavior:'smooth', block:'center'});
}

function buildNameLookup(teachersData, class1bData) {
  const map = {};
  for (const t of (teachersData?.teachers||[])) map[t.name] = { type:'teacher', data:t };
  for (const s of (class1bData?.students||[])) map[s.name] = { type:'class1b', data:s };
  return map;
}

function buildVillainAnchorMap(villainsData) {
  const map = {};
  for (const f of (villainsData?.factions||[])) {
    for (const v of (f.villains||[])) map[v.name] = 'villain-'+(v.name||'').replace(/\s+/g,'-').toLowerCase();
  }
  for (const v of (villainsData?.solo||[])) map[v.name] = 'villain-solo-'+(v.name||'').replace(/\s+/g,'-').toLowerCase();
  return map;
}

function renderVillainChips(seedKeys, villainsData, villainAnchorMap) {
  if (!villainsData) return '';
  const FACTION_ID_ALIASES = {the_chain:'ruin', null_signal:'ruin', fracture:'fracture'};
  let names = [];
  if (seedKeys.includes('all_factions')) {
    for (const f of (villainsData.factions||[])) names.push(...(f.villains||[]).map(v=>v.name));
    names.push(...(villainsData.solo||[]).map(v=>v.name));
  } else {
    for (const key of seedKeys) {
      const factionId = FACTION_ID_ALIASES[key] || key;
      const f = (villainsData.factions||[]).find(fc => fc.id === factionId);
      if (f) names.push(...(f.villains||[]).map(v=>v.name));
    }
  }
  names = [...new Set(names)];
  if (!names.length) return '';
  return `<div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;">${names.map(name => {
    const anchorId = villainAnchorMap[name];
    if (!anchorId) return '';
    return `<a href="#${escHtml(anchorId)}" class="filter-pill" style="text-decoration:none;" onclick="event.preventDefault();revealAndScrollTo('${escHtml(anchorId)}');">💀 ${escHtml(name)}</a>`;
  }).join('')}</div>`;
}

function renderNamedCharacterRef(rawName, nameLookup, renderedChars) {
  const cleanName = String(rawName||'').replace(/\s*\([^)]*\)\s*$/, '').trim();
  const entry = nameLookup[cleanName];
  if (!entry) return null;
  const anchorId = charAnchorId(cleanName);
  if (renderedChars.has(cleanName)) {
    const icon = entry.type === 'teacher' ? '🍎' : '🎓';
    return `<a href="#${escHtml(anchorId)}" class="filter-pill" style="text-decoration:none;display:inline-block;margin-bottom:6px;" onclick="event.preventDefault();revealAndScrollTo('${escHtml(anchorId)}');">${icon} ${escHtml(cleanName)} — see full profile above</a>`;
  }
  renderedChars.add(cleanName);
  const cardHtml = entry.type === 'teacher' ? buildTeacherCard(entry.data) : buildClass1BCard(entry.data);
  return `<div id="${escHtml(anchorId)}" style="scroll-margin-top:var(--nav-h);">${cardHtml}</div>`;
}

/* ─── Story Arcs (unified: arcs + session detail + cast) ─── */
function renderArcsUnified(sources, el) {
  const { arc: data, tier1, teachers, class1b, class1aRoster, class1aCharMap, villains } = sources;

  document.getElementById('camp-title').textContent = data.campaign_title||'Class 1-A';
  document.getElementById('camp-tone').textContent  = data.tone||'';
  const meta = document.getElementById('camp-meta');
  if (data.level_range) meta.innerHTML += `<span class="tag tag-primary">Levels ${escHtml(data.level_range)}</span>`;
  if (data.season)      meta.innerHTML += `<span class="tag tag-gold">Season ${data.season}</span>`;
  if (data.system)      meta.innerHTML += `<span class="tag tag-red">${escHtml(data.system)}</span>`;
  document.getElementById('campaign-header').style.display = '';

  document.getElementById('arc-meta').textContent =
    (data.tiers?.length||0)+' tiers · '+(data.tiers?.reduce((a,t)=>a+(t.arcs?.length||0),0)||0)+' arcs';

  const tier1ByName = {};
  for (const t1arc of (tier1?.arcs||[])) tier1ByName[t1arc.name] = t1arc;
  const nameLookup = buildNameLookup(teachers, class1b);
  const villainAnchorMap = buildVillainAnchorMap(villains);
  const renderedChars = new Set();

  // Render tiers into a temp div, then append to section body after the search bar
  const wrapper = document.createElement('div');
  wrapper.id = 'arc-tiers-wrapper';

  if (tier1?.dm_overview) {
    const overviewDiv = document.createElement('div');
    overviewDiv.innerHTML = `<div class="dm-note" style="margin-bottom:16px;"><strong>💡 Tier 1 DM overview:</strong> ${escHtml(tier1.dm_overview)}</div>`;
    wrapper.appendChild(overviewDiv);
  }

  if ((data.tiers||[]).length > 1) {
    const navDiv = document.createElement('div');
    navDiv.className = 'tier-nav';
    navDiv.innerHTML = (data.tiers||[]).map(t => {
      const col = TIER_COLORS[(t.tier-1)%4];
      return `<a href="#tier-${t.tier}" class="tier-nav-pill" style="--pill-color:${col};" onclick="event.preventDefault();document.getElementById('tier-${t.tier}')?.scrollIntoView({behavior:'smooth',block:'start'});">Tier ${t.tier} · ${escHtml(t.title)}</a>`;
    }).join('');
    wrapper.appendChild(navDiv);
  }

  for (const t of (data.tiers||[])) {
    const col = TIER_COLORS[(t.tier-1)%4];
    const tierDiv = document.createElement('div');
    tierDiv.className = 'tier-block';
    tierDiv.id = 'tier-'+t.tier;
    tierDiv.style.setProperty('--tier-color', col);
    let tierHtml = `<div class="tier-header">
        <span class="tier-badge" style="background:${col}22;color:${col};">Tier ${t.tier}</span>
        <span class="tier-title">${escHtml(t.title)}</span>
        <span class="tier-levels">Levels ${escHtml(t.levels||'')}${t.session_estimate?' · '+escHtml(t.session_estimate):''}</span>
      </div>
      <div class="tier-tone">${escHtml(t.overall_tone||'')}</div>
      ${t.dm_at_a_glance?`<div class="dm-prep dm-prep-tier"><div class="dm-prep-label">🧭 DM — At a glance</div><div class="dm-prep-row">${escHtml(t.dm_at_a_glance)}</div></div>`:''}`;

    for (const arc of (t.arcs||[])) {
      const id = uid();
      const arcBmId = 'arc-'+arc.name.replace(/\s+/g,'-').toLowerCase().slice(0,20);
      tierHtml += `<div class="arc-card" id="${arcBmId}">
        <div class="arc-header">
          <div class="arc-header-left">
            <div class="arc-name">${escHtml(arc.name)}</div>
            <div class="arc-type">${escHtml(arc.type||'')}</div>
          </div>
          <div class="arc-header-right">
            ${arc.sessions?`<span class="tag tag-primary" style="white-space:nowrap;">${escHtml(arc.sessions)} session${arc.sessions==='1'?'':arc.sessions?'s':''}</span>`:''}
            <button class="arc-bm-btn" id="bm-${arcBmId}" onclick="event.stopPropagation();toggleBookmark('${arcBmId}','${escHtml(arc.name)}','#${arcBmId}')" title="Bookmark this arc">${ico('bookmark', 'bm-ico')}</button>
          </div>
        </div>
        ${arc.dm_goal?`<div class="dm-prep" style="margin-top:8px;"><div class="dm-prep-label">🎯 Session goal</div><div class="dm-prep-row">${escHtml(arc.dm_goal)}</div></div>`:''}
        <div class="arc-desc">${escHtml(arc.description||'')}</div>`;

      if (arc.beats?.length) {
        const bId = 'b'+id;
        tierHtml += `<span class="toggle-btn" onclick="toggleList('${bId}',this)">▶ Story beats (${arc.beats.length})</span>
          <ul class="toggle-list" id="${bId}">${arc.beats.map(b=>`<li>${escHtml(b)}</li>`).join('')}</ul>`;
      }
      if (arc.tournament_bracket) tierHtml += renderTournamentBracket(arc.tournament_bracket);
      if (arc.villain_seeds) {
        tierHtml += renderVillainSeeds(arc.villain_seeds);
        tierHtml += renderVillainChips(Object.keys(arc.villain_seeds), villains, villainAnchorMap);
      }
      if (arc.season_1_hooks)     tierHtml += renderSeasonHooks(arc.season_1_hooks);

      if (arc.student_groupings?.length) {
        const sgId = 'sg'+id;
        tierHtml += `<div class="arc-sub-header">Student groupings</div>
          <span class="sub-toggle" onclick="toggleSub('${sgId}',this)">▶ Show all groups (${arc.student_groupings.length})</span>
          <div class="sub-body" id="${sgId}">`;
        for (const g of arc.student_groupings) {
          tierHtml += `<div class="sub-item"><div class="sub-item-label">${escHtml(g.students||g.label||'')}</div>
            ${g.agency?`<div style="font-size:11px;color:var(--text-dim);margin-bottom:3px;">${escHtml(g.agency)}</div>`:''}
            <div class="sub-item-body">${escHtml(g.event||'')}</div></div>`;
        }
        tierHtml += '</div>';
      }
      if (arc.convergence) tierHtml += `<div class="arc-sub-header">Convergence</div><div class="sub-item"><div class="sub-item-body">${escHtml(arc.convergence)}</div></div>`;
      if (arc.groups?.length) {
        const grId = 'gr'+id;
        tierHtml += `<div class="arc-sub-header">Operational groups</div>
          <span class="sub-toggle" onclick="toggleSub('${grId}',this)">▶ Show groups (${arc.groups.length})</span>
          <div class="sub-body" id="${grId}">`;
        for (const g of arc.groups) tierHtml += `<div class="sub-item"><div class="sub-item-label">${escHtml(g.label||'')}</div><div class="sub-item-body">${escHtml(g.objective||'')}</div></div>`;
        tierHtml += '</div>';
      }
      if (arc.coordination) tierHtml += `<div class="arc-sub-header">Coordination</div><div class="sub-item"><div class="sub-item-body">${escHtml(arc.coordination)}</div></div>`;

      // ── Cast rosters, anchored to the arc where they're introduced ──
      if (arc.name === 'The Entrance Exam') {
        const castId = 'cast'+id;
        const castCount = (teachers?.teachers?.length||0) + (class1aRoster?.students?.length||0);
        tierHtml += `<div class="arc-sub-header">Class 1-A &amp; Teachers — introduced here</div>
          <span class="sub-toggle" onclick="toggleSub('${castId}',this)">▶ Show cast (${castCount})</span>
          <div class="sub-body" id="${castId}">`;
        if (class1aRoster?.homeroom_teacher) {
          tierHtml += `<div class="arc-desc" style="margin-bottom:8px;">${escHtml(class1aRoster.class||'Class 1-A')} · Homeroom: ${escHtml(class1aRoster.homeroom_teacher||'')}</div>`;
        }
        for (const teacher of (teachers?.teachers||[])) {
          const anchorId = charAnchorId(teacher.name);
          renderedChars.add(teacher.name);
          tierHtml += `<div id="${escHtml(anchorId)}" style="scroll-margin-top:var(--nav-h);">${buildTeacherCard(teacher)}</div>`;
        }
        const students = class1aRoster?.students || [];
        const pcs = students.filter(s => s.is_pc);
        const npcStudents = students.filter(s => !s.is_pc);
        for (const s of [...pcs, ...npcStudents]) {
          const anchorId = charAnchorId(s.name);
          renderedChars.add(s.name);
          tierHtml += `<div id="${escHtml(anchorId)}" style="scroll-margin-top:var(--nav-h);">${buildClass1ACard(s, class1aCharMap)}</div>`;
        }
        tierHtml += '</div>';
      }
      if (arc.name === 'Dorm Life & Combat Training') {
        const castId = 'cast'+id;
        tierHtml += `<div class="arc-sub-header">Class 1-B — introduced here</div>`;
        if (class1b?.dm_overview) tierHtml += `<div class="arc-desc" style="margin-bottom:8px;">${escHtml(class1b.dm_overview)}</div>`;
        if (class1b?.tier1_introduction_guide) {
          const tId = uid();
          tierHtml += `<span class="sub-toggle" onclick="toggleSub('${tId}',this)">▶ Tier 1 introduction guide (per arc)</span><div class="sub-body" id="${tId}">`;
          for (const [k,v] of Object.entries(class1b.tier1_introduction_guide)) {
            tierHtml += `<div class="sub-item"><div class="sub-item-label">${escHtml(k.replace(/_/g,' '))}</div><div class="sub-item-body">${escHtml(v)}</div></div>`;
          }
          tierHtml += '</div>';
        }
        tierHtml += `<span class="sub-toggle" onclick="toggleSub('${castId}',this)">▶ Show cast (${class1b?.students?.length||0})</span><div class="sub-body" id="${castId}">`;
        for (const s of (class1b?.students||[])) {
          const anchorId = charAnchorId(s.name);
          renderedChars.add(s.name);
          tierHtml += `<div id="${escHtml(anchorId)}" style="scroll-margin-top:var(--nav-h);">${buildClass1BCard(s)}</div>`;
        }
        tierHtml += '</div>';
      }

      // ── Tier-1 session detail merge (major beats, NPC interactions, encounters) ──
      const tier1Names = TIER1_ARC_MAP[arc.name];
      if (tier1Names) {
        for (const t1name of tier1Names) {
          const t1arc = tier1ByName[t1name];
          if (!t1arc) continue;
          tierHtml += `<div class="arc-sub-header">Session detail — ${escHtml(t1name)}</div>`;
          if (t1arc.dm_setup) tierHtml += `<div class="dm-prep"><div class="dm-prep-label">🧭 DM setup</div><div class="dm-prep-row">${escHtml(t1arc.dm_setup)}</div></div>`;
          if (t1arc.major_beats?.length) {
            tierHtml += `<div class="sub-label">Major beats</div>`;
            for (const beat of t1arc.major_beats) {
              const phId = uid();
              tierHtml += `<div class="arc-card arc-card-nested">
                <div class="arc-name">${escHtml(beat.name)}</div>
                <div class="arc-desc">${escHtml(beat.description||'')}</div>
                ${beat.dm_notes?`<div class="dm-note" style="margin-top:6px;"><strong>DM:</strong> ${escHtml(beat.dm_notes)}</div>`:''}
                ${beat.player_hooks&&Object.keys(beat.player_hooks).length
                  ?`<span class="toggle-btn" onclick="toggleList('${phId}',this)">▶ Player hooks (${Object.keys(beat.player_hooks).length})</span>
                    <ul class="toggle-list" id="${phId}">${Object.entries(beat.player_hooks).map(([k,v])=>`<li><strong>${escHtml(k)}:</strong> ${escHtml(v)}</li>`).join('')}</ul>`:''}
              </div>`;
            }
          }
          if (t1arc.minor_beats?.length) {
            const mId = uid();
            tierHtml += `<div class="sub-label">Minor beats</div>
              <span class="toggle-btn" onclick="toggleList('${mId}',this)">▶ Show all (${t1arc.minor_beats.length})</span>
              <ul class="toggle-list" id="${mId}">${t1arc.minor_beats.map(b=>`<li>${escHtml(b)}</li>`).join('')}</ul>`;
          }
          if (t1arc.npc_interactions?.length) {
            tierHtml += `<div class="sub-label">Who shows up</div>`;
            for (const npc of t1arc.npc_interactions) {
              const rawName = npc.npc || '';
              const rendered = renderNamedCharacterRef(rawName, nameLookup, renderedChars);
              if (rendered) {
                tierHtml += rendered;
                tierHtml += `<div class="sub-item">
                  ${npc.context?`<div class="sub-item-label">${escHtml(npc.context)}</div>`:''}
                  ${npc.key_moment?`<div class="sub-item-body">${escHtml(npc.key_moment)}</div>`:''}
                  ${npc.dm_dialogue?`<div class="dm-note" style="margin-top:4px;"><strong>Dialogue:</strong> ${escHtml(npc.dm_dialogue)}</div>`:''}
                  ${npc.trigger?`<div style="font-size:11px;color:var(--text-dim);margin-top:3px;">${escHtml(npc.trigger)}</div>`:''}
                </div>`;
              } else {
                tierHtml += `<div class="arc-card arc-card-nested">
                  <div class="arc-name">${escHtml(rawName)}</div>
                  <div class="arc-type">${escHtml(npc.context||'')}</div>
                  ${npc.key_moment?`<div class="arc-desc" style="margin-top:5px;">${escHtml(npc.key_moment)}</div>`:''}
                  ${npc.dm_dialogue?`<div class="dm-note" style="margin-top:6px;"><strong>Dialogue:</strong> ${escHtml(npc.dm_dialogue)}${npc.trigger?`<br><span style="font-size:11px;color:var(--text-dim);">${escHtml(npc.trigger)}</span>`:''}</div>`:''}
                </div>`;
              }
            }
          }
          if (t1arc.encounters?.length) {
            tierHtml += `<div class="sub-label">Encounters</div>`;
            for (const enc of t1arc.encounters) {
              const eId = uid();
              tierHtml += `<div class="arc-card arc-card-nested" style="--tier-color:var(--hero-red);">
                <div class="arc-name">⚔ ${escHtml(enc.name)}</div>
                <span class="tag tag-red">${escHtml(enc.enemies||'')}</span>
                ${enc.terrain?`<div class="arc-desc" style="margin-top:5px;"><strong>Terrain:</strong> ${escHtml(enc.terrain)}</div>`:''}
                <span class="toggle-btn" onclick="toggleList('${eId}',this)">▶ Setup &amp; tactics</span>
                <ul class="toggle-list" id="${eId}">
                  ${enc.setup?`<li><strong>Setup:</strong> ${escHtml(enc.setup)}</li>`:''}
                  ${enc.tactics?`<li><strong>Tactics:</strong> ${escHtml(enc.tactics)}</li>`:''}
                  ${enc.dm_notes?`<li><strong>DM notes:</strong> ${escHtml(enc.dm_notes)}</li>`:''}
                  ${enc.rewards?`<li><strong>Rewards:</strong> ${escHtml(enc.rewards)}</li>`:''}
                </ul>
              </div>`;
            }
          }
          if (t1arc.foreshadowing?.length) {
            const fsId = uid();
            tierHtml += `<div class="sub-label">Foreshadowing</div>
              <span class="toggle-btn" onclick="toggleList('${fsId}',this)">▶ Seeds (${t1arc.foreshadowing.length})</span>
              <ul class="toggle-list" id="${fsId}">${t1arc.foreshadowing.map(f=>`<li>${escHtml(f)}</li>`).join('')}</ul>`;
          }
          if (t1arc.class1b_seeds?.length) {
            const cbId = uid();
            tierHtml += `<div class="sub-label">Class 1-B seeds</div>
              <span class="toggle-btn" onclick="toggleList('${cbId}',this)">▶ Foreshadowing (${t1arc.class1b_seeds.length})</span>
              <ul class="toggle-list" id="${cbId}">${t1arc.class1b_seeds.map(s=>`<li>${escHtml(s)}</li>`).join('')}</ul>`;
          }
        }
      }

      tierHtml += '</div>';
    }

    const presence = t.villain_presence||t.chain_presence;
    if (presence) tierHtml += `<div class="villain-presence"><strong>🕸️ Villain presence — Tier ${t.tier}</strong>${escHtml(presence)}</div>`;
    tierDiv.innerHTML = tierHtml;
    wrapper.appendChild(tierDiv);
  }

  if (data.recurring_elements) {
    const recDiv = document.createElement('div');
    recDiv.innerHTML = `<div class="sub-label" style="margin-top:20px;">Recurring elements</div><div class="card">${Object.entries(data.recurring_elements).map(([k,v])=>`<div class="kv-row"><div class="kv-key">${escHtml(k.replace(/_/g,' '))}</div><div class="kv-val" style="font-size:13px;">${escHtml(String(v))}</div></div>`).join('')}</div>`;
    wrapper.appendChild(recDiv);
  }
  el.appendChild(wrapper);
  applyHiddenOnLoad(el);
}

/* ─── WORLD renderer ─────────────────────────────────── */
function renderWorld(data, el) {
  function renderObj(obj, depth) {
    let out = '';
    for (const [k,v] of Object.entries(obj)) {
      const label = k.replace(/_/g,' ');
      if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
        if (depth === 0) {
          const sid = 'ws-'+k;
          out += `<div class="world-section">
            <div class="world-section-header" onclick="toggleWorld('${sid}')" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleWorld('${sid}')}">
              <span class="world-section-title">${escHtml(label.charAt(0).toUpperCase()+label.slice(1))}</span>
              <span class="world-chevron" id="chev-${sid}">▶</span>
            </div>
            <div class="world-section-body" id="${sid}">${renderObj(v,1)}</div></div>`;
        } else {
          out += `<div class="sub-label" style="margin-top:12px;">${escHtml(label)}</div>${renderObj(v,depth+1)}`;
        }
      } else if (Array.isArray(v)) {
        out += `<div class="kv-row"><div class="kv-key">${escHtml(label)}</div><div class="kv-val">${escHtml(v.join(', '))}</div></div>`;
      } else {
        out += `<div class="kv-row"><div class="kv-key">${escHtml(label)}</div><div class="kv-val">${escHtml(String(v||''))}</div></div>`;
      }
    }
    return out;
  }
  el.innerHTML = renderObj(data,0);
}

/* ─── TEACHERS card builder ──────────────────────────── */
function buildTeacherCard(t) {
  const dmn = t.dm_notes||{};
  const dId = 'td'+uid();
  const qt = (t.quirk_type||'').toLowerCase();
  const tags = [qt, 'teacher'].filter(Boolean).join(' ');
  const searchText = [t.name, t.hero_name, t.quirk, t.role, t.personality].filter(Boolean).join(' ').toLowerCase();
  const tId2 = 'teacher-'+t.name.replace(/\s+/g,'-').toLowerCase();
  return `<div class="person-card" data-tags="${escHtml(tags)}" data-search="${escHtml(searchText)}" data-char-id="${escHtml(tId2)}" data-char-name="${escHtml(t.name)}">
    ${makeDeleteBtn(tId2, t.name, 'body-sec-arc')}
    <div class="person-avatar av-teacher">${initials(t.name)}</div>
    <div>
      <div class="person-name">${escHtml(t.name)}</div>
      <div class="person-alias">${escHtml(t.hero_name||'')}${t.hero_name?' · ':''}${escHtml(t.role||'')}</div>
      <div class="person-tags">
        <span class="tag tag-gold">${escHtml(t.quirk||'')}</span>
        <span class="tag tag-primary">${escHtml(t.quirk_type||'')}</span>
      </div>
      ${t.quirk_summary?`<div class="person-section"><div class="person-section-label">Power</div><div class="person-section-body">${escHtml(t.quirk_summary)}</div></div>`:''}
      <div class="person-section"><div class="person-section-label">Appearance</div><div class="person-section-body">${escHtml(t.appearance||'')}</div></div>
      <div class="person-section"><div class="person-section-label">Personality</div><div class="person-section-body">${escHtml(t.personality||'')}</div></div>
      <span class="collapse-btn" onclick="toggleCollapse('${dId}',this)">▶ DM notes &amp; teaching style</span>
      <div class="collapsible" id="${dId}">
        ${t.teaching_style?`<div class="person-section"><div class="person-section-label">Teaching style</div><div class="person-section-body">${escHtml(t.teaching_style)}</div></div>`:''}
        ${Object.keys(dmn).length?`<div class="dm-note"><strong>💡 DM notes</strong><br>${Object.entries(dmn).map(([k,v])=>`<strong>${escHtml(k.replace(/_/g,' '))}:</strong> ${escHtml(String(v))}`).join('<br>')}</div>`:''}
      </div>
    </div>
  </div>`;
}

/* ─── VILLAIN card ───────────────────────────────────── */
function renderVillainCard(v, accentColor, factionId) {
  const STATS = ['STR','DEX','CON','INT','WIS'];
  const sb  = v.stat_block||{};
  const ssb = v.scaled_stat_block||{};
  const dmn = v.dm_notes||{};
  const dId = 'vd'+uid();
  const avStyle = accentColor?`background:${accentColor}33;color:${accentColor};`:'';
  const qt = (v.quirk_type||'').toLowerCase();
  const rarity = (v.quirk_rarity||'').toLowerCase().replace(/\s+/g,'-');
  const tags = [qt, rarity, factionId||'', 'villain'].filter(Boolean).join(' ');
  const searchText = [v.name, v.alias, v.quirk, v.role, v.personality].filter(Boolean).join(' ').toLowerCase();
  const vCharId = 'villain-'+(v.name||'').replace(/\s+/g,'-').toLowerCase();
  return `<div class="person-card" id="${escHtml(vCharId)}" style="scroll-margin-top:var(--nav-h);border-left:4px solid ${accentColor||'var(--v-border)'};background:var(--v-surface);border-color:var(--v-border);" data-tags="${escHtml(tags)}" data-search="${escHtml(searchText)}" data-char-id="${escHtml(vCharId)}" data-char-name="${escHtml(v.name||'')}">
    ${makeDeleteBtn(vCharId, v.name||'', 'body-sec-villains')}
    <div class="person-avatar" style="${avStyle}">${initials(v.name)}</div>
    <div>
      <div class="person-name">${escHtml(v.name)}</div>
      <div class="person-alias">${v.alias?`"${escHtml(v.alias)}"`:''}</div>
      <div class="person-role" style="color:rgba(220,20,60,0.6);">${escHtml(v.role||'')}</div>
      ${v.season_1_role?`<div class="season-role" style="border-left-color:var(--v-border);">Season 1: ${escHtml(v.season_1_role)}</div>`:''}
      <div class="person-tags">
        <span class="tag tag-red">${escHtml(v.quirk||'')}</span>
        <span class="tag tag-amber">${escHtml(v.quirk_rarity||'')}</span>
      </div>
      ${v.quirk_summary?`<div class="person-section"><div class="person-section-label">Power</div><div class="person-section-body">${escHtml(v.quirk_summary)}</div></div>`:''}
      <div class="person-section"><div class="person-section-label">Appearance</div><div class="person-section-body">${escHtml(v.appearance||'')}</div></div>
      <div class="person-section"><div class="person-section-label">Personality</div><div class="person-section-body">${escHtml(v.personality||'')}</div></div>
      <span class="collapse-btn" onclick="toggleCollapse('${dId}',this)">▶ Combat, stat block &amp; DM notes</span>
      <div class="collapsible" id="${dId}">
        ${v.combat_style?`<div class="person-section"><div class="person-section-label">Combat style</div><div class="person-section-body">${escHtml(v.combat_style)}</div></div>`:''}
        ${Object.keys(sb).length?`<div class="person-section"><div class="person-section-label">Stat block (full)</div>
          <div class="stat-grid">
            ${sb.level!=null?`<div class="stat-chip"><span class="stat-chip-label">Level</span><span class="stat-chip-val">${sb.level}</span></div>`:''}
            ${sb.HP!=null?`<div class="stat-chip"><span class="stat-chip-label">HP</span><span class="stat-chip-val">${sb.HP}</span></div>`:''}
            ${sb.AC!=null?`<div class="stat-chip"><span class="stat-chip-label">AC</span><span class="stat-chip-val">${sb.AC}</span></div>`:''}
            ${STATS.map(k=>sb[k]!=null?`<div class="stat-chip"><span class="stat-chip-label">${k}</span><span class="stat-chip-val">${sb[k]}</span></div>`:'').join('')}
          </div>
          ${sb.special_abilities?.length?`<ul style="margin-top:8px;padding-left:16px;">${sb.special_abilities.map(a=>`<li style="font-size:12px;color:var(--text-muted);margin-bottom:4px;">${escHtml(a)}</li>`).join('')}</ul>`:''}
        </div>`:''}
        ${Object.keys(ssb).length?`<div class="person-section">
          <div class="person-section-label" style="color:var(--v-crimson);">Scaled block — Season 1</div>
          <div class="stat-grid">
            ${ssb.level!=null?`<div class="stat-chip"><span class="stat-chip-label">Level</span><span class="stat-chip-val">${ssb.level}</span></div>`:''}
            ${ssb.HP!=null?`<div class="stat-chip"><span class="stat-chip-label">HP</span><span class="stat-chip-val">${ssb.HP}</span></div>`:''}
            ${ssb.AC!=null?`<div class="stat-chip"><span class="stat-chip-label">AC</span><span class="stat-chip-val">${ssb.AC}</span></div>`:''}
            ${['STR_base','STR','DEX','CON_base','CON','INT','WIS'].map(k=>ssb[k]!=null?`<div class="stat-chip"><span class="stat-chip-label">${k.replace('_base','')}</span><span class="stat-chip-val">${ssb[k]}</span></div>`:'').join('')}
          </div>
          ${ssb.special_abilities?.length?`<ul style="margin-top:8px;padding-left:16px;">${ssb.special_abilities.map(a=>`<li style="font-size:12px;color:var(--text-muted);margin-bottom:4px;">${escHtml(a)}</li>`).join('')}</ul>`:''}
          ${ssb.dm_scaling_note||ssb.dm_note?`<div class="dm-note" style="margin-top:6px;"><strong>Scaling note:</strong> ${escHtml(ssb.dm_scaling_note||ssb.dm_note)}</div>`:''}
          ${ssb.growth_sizes?`<div style="margin-top:6px;">${Object.entries(ssb.growth_sizes).map(([k,v])=>`<div class="kv-row"><div class="kv-key">${escHtml(k)}</div><div class="kv-val" style="font-size:12px;">${escHtml(v)}</div></div>`).join('')}</div>`:''}
        </div>`:''}
        ${v.campaign_appearances?`<div class="person-section"><div class="person-section-label">Campaign appearances</div>${Object.entries(v.campaign_appearances).map(([k,txt])=>`<div class="kv-row"><div class="kv-key">${escHtml(k.replace('_',' '))}</div><div class="kv-val" style="font-size:12px;">${escHtml(txt)}</div></div>`).join('')}</div>`:''}
        ${v.dm_notes?`<div class="dm-note"><strong>💡 DM notes</strong><br>${typeof dmn==='string'?escHtml(dmn):Object.entries(dmn).map(([k,val])=>`<strong>${escHtml(k.replace(/_/g,' '))}:</strong> ${escHtml(String(val))}`).join('<br>')}</div>`:''}
        ${v.arc_role?`<div class="warning-note"><strong>⚠️ Arc role:</strong> ${escHtml(v.arc_role)}</div>`:''}
      </div>
    </div>
  </div>`;
}

function renderVillains(data, el) {
  let html = '';
  const renderFaction = f => {
    const col = f.colour||'#E24B4A';
    html += `<div style="margin-bottom:24px;">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid var(--v-border);">
        <span style="width:10px;height:10px;border-radius:50%;background:${col};flex-shrink:0;display:inline-block;"></span>
        <span style="font-size:17px;font-weight:700;color:${col};">${escHtml(f.name)}</span>
        ${f.tier_introduced?`<span class="tag tag-primary" style="margin-left:auto;background:rgba(123,47,190,0.2);color:#C4A0E8;">Introduced Tier ${f.tier_introduced}</span>`:''}
      </div>
      <div style="font-size:13px;color:var(--text-muted);line-height:1.6;margin-bottom:8px;">${escHtml(f.description||'')}</div>
      ${f.structure?`<div class="kv-row" style="border-color:var(--v-border);"><div class="kv-key">Structure</div><div class="kv-val" style="font-size:12px;">${escHtml(f.structure)}</div></div>`:''}
      ${f.public_awareness?`<div class="kv-row" style="border-color:var(--v-border);"><div class="kv-key">Awareness</div><div class="kv-val" style="font-size:12px;">${escHtml(f.public_awareness)}</div></div>`:''}
    </div>`;
    const factionId = f.id || f.name.toLowerCase().replace(/\s+/g,'-');
    html += `<div class="sub-label" style="color:${col};margin-bottom:8px;">${escHtml(f.name)} — Members</div>`;
    for (const v of (f.villains||[])) html += renderVillainCard(v, col, factionId);
  };

  // Solo villains — rendered first with distinct black styling
  if (data.solo?.length) {
    html += `<div style="margin-bottom:28px;padding:16px;background:var(--v-solo-bg);border:1px solid var(--v-solo-border-strong);border-radius:var(--radius-lg);">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--v-solo-border-strong);">
        <span style="width:10px;height:10px;border-radius:50%;background:var(--v-solo-chip);border:1px solid var(--v-solo-dim);flex-shrink:0;display:inline-block;"></span>
        <span style="font-size:17px;font-weight:700;color:var(--v-solo-muted);letter-spacing:0.04em;">UNAFFILIATED</span>
        <span style="margin-left:auto;font-size:10px;font-weight:600;color:var(--v-solo-faint);letter-spacing:0.1em;text-transform:uppercase;">No faction · No classification</span>
      </div>
      <div style="font-size:12px;color:var(--v-solo-faint);line-height:1.6;margin-bottom:12px;">These individuals operate outside known faction structures. Commission records are incomplete, contradictory, or classified above standard access.</div>
    </div>`;
    for (const v of data.solo) {
      const dId = 'vd'+uid();
      const STATS = ['STR','DEX','CON','INT','WIS','CHA','TECH'];
      const sb = v.stat_block||{};
      const dmn = v.dm_notes||{};
      const ca  = v.campaign_appearances||{};
      const vCharId = 'villain-solo-'+(v.name||'').replace(/\s+/g,'-').toLowerCase();
      const qt = (v.quirk_type||'').toLowerCase();
      const rarity = (v.quirk_rarity||'').toLowerCase().replace(/\s+/g,'-');
      const tags = [qt, rarity, 'solo', 'villain'].filter(Boolean).join(' ');
      const searchText = [v.name, v.alias, v.quirk, v.role].filter(Boolean).join(' ').toLowerCase();
      html += `<div class="person-card" id="${escHtml(vCharId)}" style="scroll-margin-top:var(--nav-h);background:var(--v-solo-surface);border-color:var(--v-solo-border);border-left:4px solid var(--v-solo-chip);" data-tags="${escHtml(tags)}" data-search="${escHtml(searchText)}" data-char-id="${escHtml(vCharId)}" data-char-name="${escHtml(v.name||'')}">
        ${makeDeleteBtn(vCharId, v.name||'', 'body-sec-villains')}
        <div class="person-avatar" style="background:var(--v-solo-chip);color:var(--v-solo-dim);font-size:16px;">?</div>
        <div>
          <div class="person-name" style="color:var(--v-solo-text);">${escHtml(v.name)}</div>
          <div class="person-alias" style="color:var(--v-solo-faint);">${escHtml(v.role||'')}</div>
          <div class="person-tags">
            <span class="tag" style="background:var(--v-solo-chip);color:var(--v-solo-dim);border:1px solid var(--v-solo-border-strong);">${escHtml(v.quirk||'')}</span>
            <span class="tag" style="background:var(--v-solo-chip);color:var(--v-solo-faint);border:1px solid var(--v-solo-border);">${escHtml(v.quirk_rarity||'')}</span>
          </div>
          <div class="person-section" style="border-top-color:var(--v-solo-border);"><div class="person-section-label" style="color:var(--v-solo-faint);">Power</div><div class="person-section-body" style="color:var(--v-solo-body);">${escHtml(v.quirk_summary||'')}</div></div>
          <div class="person-section" style="border-top-color:var(--v-solo-border);"><div class="person-section-label" style="color:var(--v-solo-faint);">Appearance</div><div class="person-section-body" style="color:var(--v-solo-body);">${escHtml(v.appearance||'')}</div></div>
          <div class="person-section" style="border-top-color:var(--v-solo-border);"><div class="person-section-label" style="color:var(--v-solo-faint);">Personality</div><div class="person-section-body" style="color:var(--v-solo-body);">${escHtml(v.personality||'')}</div></div>
          <div class="person-section" style="border-top-color:var(--v-solo-border);"><div class="person-section-label" style="color:var(--v-solo-faint);">Combat style</div><div class="person-section-body" style="color:var(--v-solo-body);">${escHtml(v.combat_style||'')}</div></div>
          <span class="collapse-btn" style="color:var(--v-solo-dim);" onclick="toggleCollapse('${dId}',this)">▶ Stat block, appearances &amp; DM notes</span>
          <div class="collapsible" id="${dId}">
            ${Object.keys(sb).length?`<div class="person-section" style="border-top-color:var(--v-solo-border);"><div class="person-section-label" style="color:var(--v-solo-faint);">Stat block — Lv ${sb.level??'?'} · HP ${sb.HP??'?'} · AC ${sb.AC??'?'}</div>
              <div class="stat-grid">${STATS.map(k=>sb[k]!=null?`<div class="stat-chip" style="background:var(--v-solo-chip);border-color:var(--v-solo-border-strong);"><span class="stat-chip-label" style="color:var(--v-solo-faint);">${k}</span><span class="stat-chip-val" style="color:var(--v-solo-muted);">${sb[k]}</span></div>`:'').join('')}</div>
              ${sb.special_abilities?.length?`<ul style="margin-top:10px;padding-left:16px;">${sb.special_abilities.map(a=>`<li style="font-size:12px;color:var(--v-solo-dim);margin-bottom:6px;line-height:1.5;">${escHtml(a)}</li>`).join('')}</ul>`:''}
            </div>`:''}
            ${Object.keys(ca).length?`<div class="person-section" style="border-top-color:var(--v-solo-border);"><div class="person-section-label" style="color:var(--v-solo-faint);">Campaign appearances</div>${Object.entries(ca).map(([k,v2])=>`<div style="margin-bottom:8px;"><div style="font-size:10px;font-weight:600;color:var(--v-solo-faint);text-transform:uppercase;letter-spacing:0.06em;margin-bottom:3px;">${escHtml(k.replace(/_/g,' '))}</div><div style="font-size:12px;color:var(--v-solo-dim);line-height:1.5;">${escHtml(v2)}</div></div>`).join('')}</div>`:''}
            ${Object.keys(dmn).length?`<div class="dm-note" style="background:var(--v-solo-bg);border-color:var(--v-solo-border);"><strong style="color:var(--v-solo-muted);">DM notes</strong><br>${Object.entries(dmn).map(([k,v2])=>`<strong style="color:var(--v-solo-dim);">${escHtml(k.replace(/_/g,' '))}:</strong> <span style="color:var(--v-solo-dim);">${escHtml(String(v2))}</span>`).join('<br>')}</div>`:''}
          </div>
        </div>
      </div>`;
    }
  }

  if (data.factions?.length) {
    for (const f of data.factions) renderFaction(f);
  } else {
    const org = data.organisation||{};
    renderFaction({ name:org.name||'Ruin', id:'ruin', description:org.description, structure:org.structure, public_awareness:org.public_awareness, colour:'#E24B4A', villains:data.villains||[] });
  }
  el.innerHTML = html;
  applyHiddenOnLoad(el);

  // Build faction options from data
  const factionOpts = (data.factions||[]).map(f => ({
    label: f.name,
    value: (f.id || f.name.toLowerCase().replace(/\s+/g,'-'))
  }));
  buildFilterBar(el, [
    { key:'faction', label:'Faction', options: [{label:'Solo',value:'solo'}, ...factionOpts] },
    { key:'qt',     label:'Power Type', options:[{label:'Emitter',value:'emitter'},{label:'Transformation',value:'transformation'}] },
    { key:'rarity', label:'Rarity',    options:[{label:'Uncommon',value:'uncommon'},{label:'Rare',value:'rare'},{label:'Very Rare',value:'very-rare'},{label:'Legendary',value:'legendary'},{label:'Unique',value:'unique'}] },
  ], 'Search villains…');
}

/* ─── CLASS 1-A / CLASS 1-B card builders ────────────── */
const CLASS1A_STAT_KEYS = ['STR','DEX','CON','INT','WIS','CHA','TECH'];
function buildClass1ACard(s, charMap) {
  const ch  = (charMap && charMap[s.file]) || {};
  const ab  = ch.ability_scores || {};
  const qm  = ch.quirk_mechanics || {};
  const abi = qm.abilities || [];
  const app = ch.appearance || {};
  const per = ch.personality || {};
  const dmn = ch.dm_notes || {};
  const pln = ch.player_notes || {};
  const dId = 'c1a'+uid();
  const isPC = !!s.is_pc;
  const avBg = isPC ? 'background:var(--primary);color:#fff;' : 'background:var(--surface2);color:var(--text-muted);';
  const pcBadge = isPC ? `<span class="tag tag-primary" style="font-size:10px;">PC</span>` : '';
  const appText = [app.hair, app.build, app.other].filter(Boolean).join(' ');
  const perText = [per.summary, per.quirk_of_character].filter(Boolean).join(' ');
  const qt = (ch.quirk_type || '').toLowerCase().replace('mutation','mutant');
  const tags = [qt, (s.physiology||'').toLowerCase(), isPC?'pc':'npc', 'class-1a'].filter(Boolean).join(' ');
  const searchText = [s.name, s.quirk, s.personality_tag, per.summary, per.quirk_of_character].filter(Boolean).join(' ').toLowerCase();
  const c1aCharId = 'class1a-'+s.name.replace(/\s+/g,'-').toLowerCase();
  return `<div class="person-card" data-tags="${escHtml(tags)}" data-search="${escHtml(searchText)}" data-char-id="${escHtml(c1aCharId)}" data-char-name="${escHtml(s.name)}">
    ${makeDeleteBtn(c1aCharId, s.name, 'body-sec-arc')}
    <div class="person-avatar" style="${avBg}">${initials(s.name)}</div>
    <div>
      <div class="person-name">${escHtml(s.name)} ${pcBadge}</div>
      <div class="person-alias">${escHtml(s.quirk||'')} · ${escHtml(s.physiology||'')} · ${escHtml(s.height||'')}</div>
      <div class="person-tags">
        <span class="tag tag-primary">${escHtml(s.quirk||'')}</span>
        <span class="tag" style="background:var(--surface2);color:var(--text-muted);">${escHtml(s.role||'')}</span>
        ${ch.quirk_rarity?`<span class="tag tag-gold">${escHtml(ch.quirk_rarity)}</span>`:''}
      </div>
      ${s.personality_tag?`<div style="font-size:12px;color:var(--text-dim);margin:4px 0 0;font-style:italic;">"${escHtml(s.personality_tag)}"</div>`:''}
      ${qm.source||ch.quirk_summary?`<div class="person-section"><div class="person-section-label">Power</div><div class="person-section-body">${escHtml(ch.quirk_summary||qm.source||'')}</div></div>`:''}
      ${appText?`<div class="person-section"><div class="person-section-label">Appearance</div><div class="person-section-body">${escHtml(appText)}</div></div>`:''}
      ${perText?`<div class="person-section"><div class="person-section-label">Personality</div><div class="person-section-body">${escHtml(perText)}</div></div>`:''}
      <span class="collapse-btn" onclick="toggleCollapse('${dId}',this)">▶ Stats, moves &amp; DM notes</span>
      <div class="collapsible" id="${dId}">
        ${per.in_class||per.in_combat?`<div class="person-section"><div class="person-section-label">Behaviour</div><div class="person-section-body">${[per.in_class&&`<strong>In class:</strong> ${escHtml(per.in_class)}`,per.in_combat&&`<strong>In combat:</strong> ${escHtml(per.in_combat)}`].filter(Boolean).join('<br>')}</div></div>`:''}
        ${qm.weakness?`<div class="person-section"><div class="person-section-label">Power weakness</div><div class="person-section-body">${escHtml(qm.weakness)}</div></div>`:''}
        ${abi.length?`<div class="person-section"><div class="person-section-label">Power abilities</div><ul style="margin:4px 0 0;padding-left:16px;">${abi.map(a=>`<li style="font-size:12px;color:var(--text-muted);margin-bottom:4px;"><strong>${escHtml(a.name)}</strong> <em>(${escHtml(a.type||'')})</em><br>${escHtml(a.description||'')}</li>`).join('')}</ul></div>`:''}
        ${Object.keys(ab).length>1?`<div class="person-section"><div class="person-section-label">Stats — Lv ${ch.level||'?'} · HP ${ch.HP||'?'} · AC ${ch.AC||'?'}</div>
          <div class="stat-grid">${CLASS1A_STAT_KEYS.map(k=>ab[k]!=null?`<div class="stat-chip"><span class="stat-chip-label">${k}</span><span class="stat-chip-val">${ab[k]}</span></div>`:'').join('')}</div>
        </div>`:''}
        ${isPC&&pln.role_summary?`<div class="person-section"><div class="person-section-label">Player notes</div><div class="person-section-body">${escHtml(pln.role_summary)}${pln.growth_hook?`<br><strong>Growth hook:</strong> ${escHtml(pln.growth_hook)}`:''}</div></div>`:''}
        ${Object.keys(dmn).length?`<div class="dm-note"><strong>💡 DM notes</strong><br>${Object.entries(dmn).map(([k,v])=>`<strong>${escHtml(k.replace(/_/g,' '))}:</strong> ${escHtml(String(v))}`).join('<br>')}</div>`:''}
      </div>
    </div>
  </div>`;
}

const CLASS1B_STAT_KEYS = ['STR','DEX','CON','INT','WIS','CHA','TECH'];
function buildClass1BCard(s) {
  const sb = s.stat_block||{};
  const dId = uid();
  const tags = [(s.quirk_type||'').toLowerCase(), 'class-1b'].filter(Boolean).join(' ');
  const searchText = [s.name, s.quirk, s.personality, s.rival_in_1a].filter(Boolean).join(' ').toLowerCase();
  const b1bId = 'class1b-'+s.name.replace(/\s+/g,'-').toLowerCase();
  return `<div class="person-card" data-tags="${escHtml(tags)}" data-search="${escHtml(searchText)}" data-char-id="${escHtml(b1bId)}" data-char-name="${escHtml(s.name)}">
    ${makeDeleteBtn(b1bId, s.name, 'body-sec-arc')}
    <div class="person-avatar" style="background:var(--teal-light);color:var(--teal-text);">${initials(s.name)}</div>
    <div>
      <div class="person-name">${escHtml(s.name)}</div>
      <div class="person-alias">${escHtml(s.quirk||'')} · ${escHtml(s.quirk_type||'')}</div>
      <div class="person-tags">
        <span class="tag tag-teal">${escHtml(s.quirk||'')}</span>
        ${s.rival_in_1a?`<span class="tag tag-primary">Rivals: ${escHtml(s.rival_in_1a)}</span>`:''}
      </div>
      <div class="person-section"><div class="person-section-label">Power</div><div class="person-section-body">${escHtml(s.quirk_summary||'')}</div></div>
      <div class="person-section"><div class="person-section-label">Personality</div><div class="person-section-body">${escHtml(s.personality||'')}</div></div>
      <div class="person-section"><div class="person-section-label">Rivalry with ${escHtml(s.rival_in_1a||'')}</div><div class="person-section-body">${escHtml(s.rivalry_dynamic||'')}</div></div>
      <div class="person-section"><div class="person-section-label">Tier 1 appearance</div><div class="person-section-body">${escHtml(s.tier1_appearance||'')}</div></div>
      <span class="collapse-btn" onclick="toggleCollapse('${dId}',this)">▶ Sports festival, stat block &amp; moves</span>
      <div class="collapsible" id="${dId}">
        ${s.sports_festival_role?`<div class="person-section"><div class="person-section-label">Sports festival role</div><div class="person-section-body">${escHtml(s.sports_festival_role)}</div></div>`:''}
        ${s.dm_notes?`<div class="dm-note"><strong>DM notes:</strong> ${escHtml(s.dm_notes)}</div>`:''}
        ${Object.keys(sb).length?`<div class="person-section"><div class="person-section-label">Stat block</div>
          <div class="stat-grid">
            ${sb.level!=null?`<div class="stat-chip"><span class="stat-chip-label">Level</span><span class="stat-chip-val">${sb.level}</span></div>`:''}
            ${sb.HP!=null?`<div class="stat-chip"><span class="stat-chip-label">HP</span><span class="stat-chip-val">${sb.HP}</span></div>`:''}
            ${sb.AC!=null?`<div class="stat-chip"><span class="stat-chip-label">AC</span><span class="stat-chip-val">${sb.AC}</span></div>`:''}
            ${CLASS1B_STAT_KEYS.map(k=>sb[k]!=null?`<div class="stat-chip"><span class="stat-chip-label">${k}</span><span class="stat-chip-val">${sb[k]}</span></div>`:'').join('')}
          </div></div>`:''}
        ${s.signature_moves?.length?`<div class="person-section"><div class="person-section-label">Signature moves</div>
          <ul style="margin-top:4px;padding-left:16px;">${s.signature_moves.map(m=>`<li style="font-size:12px;color:var(--text-muted);margin-bottom:3px;">${escHtml(m)}</li>`).join('')}</ul>
        </div>`:''}
      </div>
    </div>
  </div>`;
}

/* ─── Delete / restore ───────────────────────────────── */
function getDeleted()      { return _delCache || []; }
function saveDeleted(ids)  { _delCache = ids; scheduleCampaignStateSave(); }

function deleteChar(id, cardEl, sectionBodyEl) {
  const ids = getDeleted();
  if (!ids.includes(id)) ids.push(id);
  saveDeleted(ids);
  cardEl.style.display = 'none';
  refreshDeletedBanner(sectionBodyEl);
  applyCharFiltersAll(sectionBodyEl);
}

function restoreChar(id, sectionBodyEl) {
  const ids = getDeleted().filter(x => x !== id);
  saveDeleted(ids);
  const card = sectionBodyEl.querySelector(`[data-char-id="${CSS.escape(id)}"]`);
  if (card) card.style.display = '';
  refreshDeletedBanner(sectionBodyEl);
  applyCharFiltersAll(sectionBodyEl);
}

function restoreAll(sectionBodyEl) {
  const cards = sectionBodyEl.querySelectorAll('.person-card[data-char-id]');
  const idsInSection = [...cards].map(c => c.dataset.charId);
  const remaining = getDeleted().filter(id => !idsInSection.includes(id));
  saveDeleted(remaining);
  cards.forEach(c => { c.style.display = ''; });
  refreshDeletedBanner(sectionBodyEl);
  applyCharFiltersAll(sectionBodyEl);
}

function refreshDeletedBanner(sectionBodyEl) {
  const bannerId = sectionBodyEl.id + '-del-banner';
  let banner = document.getElementById(bannerId);
  const deleted = getDeleted();
  const cards = sectionBodyEl.querySelectorAll('.person-card[data-char-id]');
  const hiddenInSection = [...cards].filter(c => deleted.includes(c.dataset.charId));
  if (hiddenInSection.length === 0) {
    if (banner) banner.remove();
    return;
  }
  const names = hiddenInSection.map(c => c.dataset.charName || c.dataset.charId).join(', ');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = bannerId;
    banner.className = 'deleted-banner';
    sectionBodyEl.insertAdjacentElement('afterbegin', banner);
  }
  const elId = escHtml(sectionBodyEl.id);
  banner.innerHTML = `<span>🗑 ${hiddenInSection.length} hidden: <em>${escHtml(names)}</em></span>
    <button onclick="restoreAll(document.getElementById('${elId}'))">Restore all</button>`;
}

function applyCharFiltersAll(sectionBodyEl) {
  const bar = sectionBodyEl.querySelector('.filter-bar');
  if (!bar) return;
  const fId = bar.id;
  const countEl = sectionBodyEl.querySelector('.filter-count');
  const noResEl = sectionBodyEl.querySelector('.filter-no-results');
  if (fId && countEl) applyCharFilters(fId, countEl.id, noResEl?.id || '');
}

function applyHiddenOnLoad(sectionBodyEl) {
  const deleted = getDeleted();
  if (!deleted.length) return;
  sectionBodyEl.querySelectorAll('.person-card[data-char-id]').forEach(c => {
    if (deleted.includes(c.dataset.charId)) c.style.display = 'none';
  });
  refreshDeletedBanner(sectionBodyEl);
}

function makeDeleteBtn(id, name, sectionBodyId) {
  return `<button class="card-delete-btn" title="Hide character" aria-label="Hide character" onclick="event.stopPropagation();deleteChar('${escHtml(id)}',this.closest('.person-card'),document.getElementById('${escHtml(sectionBodyId)}'))">✕</button>`;
}

/* ─── NPC / Supporting Characters renderer ───────────── */
function renderNPCs(data, el) {
  const STAT_KEYS = ['STR','DEX','CON','INT','WIS','CHA','TECH'];
  const CAT_COLORS = {
    'Pro Hero':          'var(--primary)',
    'Commission Official':'var(--amber)',
    'Student':           'var(--teal)',
    'Civilian':          'var(--green)',
  };
  const CAT_TAG = {
    'Pro Hero':          'tag-primary',
    'Commission Official':'tag-amber',
    'Student':           'tag-teal',
    'Civilian':          'tag-green',
  };

  let html = '';
  const categories = [...new Set((data.characters||[]).map(c => c.category))];

  for (const cat of categories) {
    const chars = (data.characters||[]).filter(c => c.category === cat);
    html += `<div class="sub-label">${escHtml(cat)} (${chars.length})</div>`;
    for (const c of chars) {
      const dId = 'npc' + uid();
      const sb  = c.stat_block || {};
      const dmn = c.dm_notes || {};
      const qt  = (c.quirk_type || '').toLowerCase();
      const rarity = (c.quirk_rarity || '').toLowerCase().replace(/\s+/g,'-');
      const catTag = cat.toLowerCase().replace(/\s+/g,'-').replace(/[^a-z0-9-]/g,'');
      const tags = [qt, rarity, catTag, 'npc'].filter(Boolean).join(' ');
      const searchText = [c.name, c.alias, c.quirk, c.role, c.category, c.campaign_hook].filter(Boolean).join(' ').toLowerCase();
      const accentColor = CAT_COLORS[cat] || 'var(--primary)';
      const tagClass = CAT_TAG[cat] || 'tag-primary';
      const avStyle = `background:${accentColor}22;color:${accentColor};`;

      html += `<div class="person-card" id="npc-${escHtml(c.id)}" style="scroll-margin-top:var(--nav-h);" data-tags="${escHtml(tags)}" data-search="${escHtml(searchText)}" data-char-id="${escHtml(c.id)}" data-char-name="${escHtml(c.name)}">
        ${makeDeleteBtn(c.id, c.name, 'body-sec-npcs')}
        <div class="person-avatar" style="${avStyle}">${initials(c.name)}</div>
        <div>
          <div class="person-name">${escHtml(c.name)}${c.alias ? ` <span style="font-weight:400;color:var(--text-dim);font-size:13px;">/ ${escHtml(c.alias)}</span>` : ''}</div>
          <div class="person-alias">${escHtml(c.role || '')}</div>
          <div class="person-tags">
            <span class="tag ${tagClass}">${escHtml(c.category)}</span>
            ${c.quirk ? `<span class="tag tag-gold">${escHtml(c.quirk)}</span>` : '<span class="tag" style="background:var(--surface2);color:var(--text-dim);">No power</span>'}
            ${c.quirk_type ? `<span class="tag" style="background:var(--surface2);color:var(--text-muted);">${escHtml(c.quirk_type)}</span>` : ''}
            ${c.quirk_rarity ? `<span class="tag" style="background:var(--surface2);color:var(--text-dim);font-size:10px;">${escHtml(c.quirk_rarity)}</span>` : ''}
          </div>
          ${c.quirk_summary ? `<div class="person-section"><div class="person-section-label">Power</div><div class="person-section-body">${escHtml(c.quirk_summary)}</div></div>` : ''}
          <div class="person-section"><div class="person-section-label">Appearance</div><div class="person-section-body">${escHtml(c.appearance || '')}</div></div>
          <div class="person-section"><div class="person-section-label">Personality</div><div class="person-section-body">${escHtml(c.personality || '')}</div></div>
          <div class="person-section"><div class="person-section-label">Campaign hook</div><div class="person-section-body" style="color:var(--primary-text);background:var(--primary-light);border-radius:var(--radius);padding:6px 8px;">${escHtml(c.campaign_hook || '')}</div></div>
          <span class="collapse-btn" onclick="toggleCollapse('${dId}',this)">▶ DM notes &amp; stats</span>
          <div class="collapsible" id="${dId}">
            ${Object.keys(dmn).length ? `<div class="dm-note"><strong>💡 DM notes</strong><br>${Object.entries(dmn).map(([k,v]) => `<strong>${escHtml(k.replace(/_/g,' '))}:</strong> ${escHtml(String(v))}`).join('<br>')}</div>` : ''}
            ${Object.keys(sb).length ? `<div class="person-section"><div class="person-section-label">Stat block — Lv ${sb.level ?? '?'} · HP ${sb.HP ?? '?'} · AC ${sb.AC ?? '?'}</div>
              <div class="stat-grid">${STAT_KEYS.map(k => sb[k] != null ? `<div class="stat-chip"><span class="stat-chip-label">${k}</span><span class="stat-chip-val">${sb[k]}</span></div>` : '').join('')}</div>
            </div>` : ''}
          </div>
        </div>
      </div>`;
    }
  }

  el.innerHTML = html;
  applyHiddenOnLoad(el);
  buildFilterBar(el, [
    { key:'cat',    label:'Type',       options:[{label:'Pro Hero',value:'pro-hero'},{label:'Civilian',value:'civilian'},{label:'Student',value:'student'},{label:'Commission',value:'commission-official'}] },
    { key:'qt',     label:'Power Type', options:[{label:'Emitter',value:'emitter'},{label:'Transformation',value:'transformation'},{label:'No Power',value:''}] },
    { key:'rarity', label:'Rarity',     options:[{label:'Common',value:'common'},{label:'Uncommon',value:'uncommon'},{label:'Rare',value:'rare'},{label:'Very Rare',value:'very-rare'}] },
  ], 'Search characters…');
}

/* ─── DM Scripts ─────────────────────────────────────── */
async function loadScripts() {
  try {
    await fbAuthReady;
    const snap = await FS_SCRIPTS_DOC.get();
    const d = snap.exists ? snap.data() : null;
    if (!d || !d.categories) throw new Error('empty');
    return d;
  } catch {
    const res = await campaignFetch('CAMPAIGN/scripts.json');
    return res.json();
  }
}

function renderScripts(data, el) {
  let html = '';
  if (data.categories?.length) {
    html += `<div class="filter-bar" style="border-bottom:none;padding-bottom:0;">
      <div class="filter-group"><span class="filter-group-label">Jump to:</span>
      ${data.categories.map(c => `<button type="button" class="filter-pill" onclick="document.getElementById('script-cat-${escHtml(c.id)}')?.scrollIntoView({behavior:'smooth',block:'start'})">${escHtml(c.icon||'')} ${escHtml(c.label)}</button>`).join('')}
      </div>
    </div>`;
  }

  html += `<div id="add-script-form">
    <div class="sub-label" style="margin-top:0;">New Script</div>
    <div class="edit-section" style="margin-top:0;">
      <div class="edit-label">Title</div>
      <input class="edit-input" id="new-script-title" type="text" placeholder="Script title" autocomplete="off">
    </div>
    <div class="edit-section">
      <div class="edit-label">When to use</div>
      <input class="edit-input" id="new-script-when" type="text" placeholder="e.g. Read at session start" autocomplete="off">
    </div>
    <div class="edit-section">
      <div class="edit-label">Category</div>
      <select class="edit-input" id="new-script-cat"></select>
    </div>
    <div class="edit-section">
      <div class="edit-label">Script text</div>
      <textarea class="edit-textarea" id="new-script-body" placeholder="Write your script here…"></textarea>
    </div>
    <div class="manage-bar">
      <button type="button" class="toggle-btn" onclick="submitAddScriptForm()">Add Script</button>
      <button type="button" class="toggle-btn" onclick="toggleAddScriptForm()">Cancel</button>
    </div>
  </div>`;

  for (const cat of (data.categories||[])) {
    html += `<div class="sub-label" id="script-cat-${escHtml(cat.id)}" style="scroll-margin-top:var(--nav-h);">${escHtml(cat.icon||'')} ${escHtml(cat.label)}</div>`;
    for (const sc of (cat.scripts||[])) html += buildScriptCard(sc);
  }
  el.innerHTML = html;

  const catSel = document.getElementById('new-script-cat');
  if (catSel) catSel.innerHTML = (data.categories||[]).map(c => `<option value="${escHtml(c.id)}">${escHtml(c.label)}</option>`).join('');
}

function buildScriptCard(sc) {
  return `<div class="script-card" id="script-${escHtml(sc.id)}">
    <div id="script-read-${escHtml(sc.id)}">
      <div class="script-card-header">
        <div class="script-card-title" id="script-title-disp-${escHtml(sc.id)}">${escHtml(sc.title)}</div>
        <div class="script-card-actions">
          <span class="toggle-btn" onclick="copyScriptText('${escHtml(sc.id)}')">${ico('copy')}Copy</span>
          <span class="toggle-btn script-manage-only" onclick="applyScriptEditMode('${escHtml(sc.id)}')">${ico('pencil')}Edit</span>
          <span class="toggle-btn script-manage-only" style="color:var(--hero-red);" onclick="deleteScriptEntry('${escHtml(sc.id)}')">${ico('trash')}Delete</span>
        </div>
      </div>
      <div class="script-when" id="script-when-disp-${escHtml(sc.id)}" style="${sc.when?'':'display:none;'}">${escHtml(sc.when||'')}</div>
      <div class="script-body" id="script-body-disp-${escHtml(sc.id)}">${escHtml(sc.body||'')}</div>
    </div>
    <div id="script-edit-${escHtml(sc.id)}" style="display:none;">
      <div class="edit-section" style="margin-top:0;">
        <div class="edit-label">Title</div>
        <input class="edit-input" id="ed-title-${escHtml(sc.id)}" type="text" value="${escHtml(sc.title)}" autocomplete="off">
      </div>
      <div class="edit-section">
        <div class="edit-label">When to use</div>
        <input class="edit-input" id="ed-when-${escHtml(sc.id)}" type="text" value="${escHtml(sc.when||'')}" autocomplete="off">
        <div class="edit-hint">Shown as a reminder cue above the script.</div>
      </div>
      <div class="edit-section">
        <div class="edit-label">Script text</div>
        <textarea class="edit-textarea" id="ed-body-${escHtml(sc.id)}">${escHtml(sc.body||'')}</textarea>
        <div class="edit-hint">Write naturally — line breaks are preserved.</div>
      </div>
      <div class="manage-bar">
        <span class="toggle-btn" onclick="applyScriptReadMode('${escHtml(sc.id)}')">${ico('eye')}Done editing</span>
        <span class="toggle-btn" style="color:var(--hero-red);" onclick="deleteScriptEntry('${escHtml(sc.id)}')">${ico('trash')}Delete this script</span>
      </div>
    </div>
  </div>`;
}

function findScriptById(id) {
  for (const cat of (scriptsData?.categories||[])) {
    const sc = (cat.scripts||[]).find(s => s.id === id);
    if (sc) return sc;
  }
  return null;
}

function applyScriptEditMode(id) {
  document.getElementById('script-read-'+id).style.display = 'none';
  document.getElementById('script-edit-'+id).style.display = '';
  // Move focus into the editor we just opened.
  //
  // Without this, focus stays on whatever held it before the click, because the
  // "Edit" control is a plain <span class="toggle-btn"> with no tabindex, and
  // Safari does not move focus when a non-focusable element is clicked. The
  // stale holder is typically the section header (tabindex="0", role="button")
  // or #scripts-edit-toggle-btn -- and both act on Space/Enter. So the next
  // keystroke activates that instead of typing into the field: the header runs
  // toggleSection('sec-scripts') and collapses the whole section, or the nav
  // button re-runs toggleScriptEditMode() and calls applyScriptReadMode() on
  // every open card. Either way the edit box vanishes as you start typing.
  //
  // Matches toggleAddScriptForm(), which already focuses its first field.
  document.getElementById('ed-title-'+id)?.focus();
}
function applyScriptReadMode(id) {
  flushScriptEdits(id);
  document.getElementById('script-read-'+id).style.display = '';
  document.getElementById('script-edit-'+id).style.display = 'none';
}

function flushScriptEdits(id) {
  const titleEl = document.getElementById('ed-title-'+id);
  const whenEl  = document.getElementById('ed-when-'+id);
  const bodyEl  = document.getElementById('ed-body-'+id);
  if (!titleEl) return;
  const title = titleEl.value, when = whenEl.value, body = bodyEl.value;
  const sc = findScriptById(id);
  if (sc) { sc.title = title; sc.when = when; sc.body = body; }
  const td = document.getElementById('script-title-disp-'+id);
  const wd = document.getElementById('script-when-disp-'+id);
  const bd = document.getElementById('script-body-disp-'+id);
  if (td) td.textContent = title;
  if (wd) { wd.textContent = when; wd.style.display = when ? '' : 'none'; }
  if (bd) bd.textContent = body;
}

function copyScriptText(id) {
  const sc = findScriptById(id);
  if (!sc) return;
  navigator.clipboard.writeText(sc.body||'').then(() => {
    const f = document.getElementById('scripts-copy-flash');
    f.classList.add('show');
    setTimeout(() => f.classList.remove('show'), 1800);
  });
}

function deleteScriptEntry(id) {
  if (!confirm('Delete this script? This cannot be undone.')) return;
  for (const cat of (scriptsData?.categories||[])) {
    const idx = (cat.scripts||[]).findIndex(s => s.id === id);
    if (idx > -1) { cat.scripts.splice(idx,1); break; }
  }
  renderScripts(scriptsData, document.getElementById('body-sec-scripts'));
  document.getElementById('body-sec-scripts').classList.toggle('scripts-edit-active', scriptsManageMode);
  saveAllScripts();
}

function toggleAddScriptForm() {
  const form = document.getElementById('add-script-form');
  const open = form.classList.toggle('open');
  if (open) {
    document.getElementById('new-script-title').value = '';
    document.getElementById('new-script-when').value = '';
    document.getElementById('new-script-body').value = '';
    form.scrollIntoView({behavior:'smooth', block:'start'});
    document.getElementById('new-script-title').focus();
  }
}

function submitAddScriptForm() {
  const title = document.getElementById('new-script-title').value.trim();
  const when  = document.getElementById('new-script-when').value.trim();
  const catId = document.getElementById('new-script-cat').value;
  const body  = document.getElementById('new-script-body').value.trim();
  if (!title || !body) { alert('Title and script text are required.'); return; }
  const sc = { id: uid(), title, when, body };
  const cat = (scriptsData.categories||[]).find(c => c.id === catId);
  if (cat) cat.scripts.push(sc);
  else if (scriptsData.categories?.length) scriptsData.categories[0].scripts.push(sc);
  toggleAddScriptForm();
  renderScripts(scriptsData, document.getElementById('body-sec-scripts'));
  document.getElementById('body-sec-scripts').classList.toggle('scripts-edit-active', scriptsManageMode);
  saveAllScripts();
  document.getElementById('script-'+sc.id)?.scrollIntoView({behavior:'smooth', block:'center'});
}

async function saveAllScripts() {
  document.querySelectorAll('#body-sec-scripts .script-card').forEach(card => {
    const id = card.id.replace('script-','');
    const editDiv = document.getElementById('script-edit-'+id);
    if (editDiv && editDiv.style.display !== 'none') flushScriptEdits(id);
  });
  const notice = document.getElementById('scripts-saved-notice');
  try {
    await fbAuthReady;
    const merged = await fsMergeSave(FS_SCRIPTS_DOC, scriptsData, _lastSyncedScripts, [{ path: 'categories', idKey: 'id' }]);
    _lastSyncedScripts = merged;
    notice.textContent = 'Saved ✓';
    notice.classList.add('show');
    setTimeout(() => notice.classList.remove('show'), 2000);
  } catch (e) {
    notice.textContent = 'Save failed — changes not persisted';
    notice.classList.add('show');
    setTimeout(() => notice.classList.remove('show'), 3000);
  }
}

// Live feed: reflect other people's script changes without a manual refresh.
// Deferred while manage mode is on so a remote update can't blow away
// in-progress, unsaved edits to a script's fields.
let _lastSyncedScripts = null;
let _pendingRemoteScripts = null;
function isScriptsEditing() { return scriptsManageMode; }
function applyRemoteScripts(remote) {
  scriptsData = remote;
  _lastSyncedScripts = fsCloneDoc(remote); // cloned: a baseline must never alias live state (see auth.js cloneDoc)
  const body = document.getElementById('body-sec-scripts');
  if (body) {
    renderScripts(scriptsData, body);
    const totalScripts = (scriptsData.categories||[]).reduce((a,c)=>a+(c.scripts?.length||0),0);
    const meta = document.getElementById('scripts-meta');
    if (meta) meta.textContent = (scriptsData.categories?.length||0)+' categories · '+totalScripts+' scripts';
  }
}
async function startScriptsLiveSync() {
  await fbAuthReady;
  FS_SCRIPTS_DOC.onSnapshot(snap => {
    if (!snap.exists) return;
    // A cached snapshot is this tab's own stale copy, not news from the server.
    // When Firestore's streaming channel is blocked (Safari tracking
    // protection, content blockers, proxies) the write transport keeps working
    // while the listener replays cache — so a save commits and is then visibly
    // "undone" by data older than the write. See relationships.html.
    if (snap.metadata?.fromCache) return;
    const remote = snap.data();
    if (!remote.categories) return;
    if (isScriptsEditing()) { _pendingRemoteScripts = remote; return; }
    applyRemoteScripts(remote);
  }, err => console.error('[campaign-overview] live sync stopped:', err));
}
setInterval(() => {
  if (_pendingRemoteScripts && !isScriptsEditing()) {
    const remote = _pendingRemoteScripts;
    _pendingRemoteScripts = null;
    applyRemoteScripts(remote);
  }
}, 800);

function toggleScriptEditMode() {
  scriptsManageMode = !scriptsManageMode;
  const btn     = document.getElementById('scripts-edit-toggle-btn');
  const saveBtn = document.getElementById('scripts-save-btn');
  const addBtn  = document.getElementById('scripts-add-script-btn');
  const body    = document.getElementById('body-sec-scripts');
  btn.innerHTML = scriptsManageMode ? ico('eye') + 'Done' : ico('pencil') + 'Edit';
  btn.classList.toggle('active', scriptsManageMode);
  saveBtn.style.display = scriptsManageMode ? '' : 'none';
  addBtn.style.display  = scriptsManageMode ? '' : 'none';
  body.classList.toggle('scripts-edit-active', scriptsManageMode);
  if (!scriptsManageMode) {
    document.querySelectorAll('#body-sec-scripts .script-card').forEach(card => {
      const id = card.id.replace('script-','');
      const editDiv = document.getElementById('script-edit-'+id);
      if (editDiv && editDiv.style.display !== 'none') applyScriptReadMode(id);
    });
    const form = document.getElementById('add-script-form');
    if (form && form.classList.contains('open')) toggleAddScriptForm();
  }
}

/* ─── Init ───────────────────────────────────────────── */
const FILES = [
  { key:'arc',      url:'CAMPAIGN/arc.json' },
  { key:'tier1',    url:'CAMPAIGN/tier1.json' },
  { key:'world',    url:'CAMPAIGN/world.json' },
  { key:'teachers', url:'CAMPAIGN/teachers.json' },
  { key:'villains', url:'CAMPAIGN/villains.json' },
  { key:'class1b',  url:'CAMPAIGN/class1b.json' },
  { key:'npcs',     url:'CAMPAIGN/npcs.json' },
];
// arc/tier1/teachers/class1b feed the unified Story Arcs renderer instead of their own section.
const ARC_INPUT_KEYS = ['arc','tier1','teachers','class1b'];
const RENDERERS = {
  world:    (d,el) => renderWorld(d,el),
  villains: (d,el) => renderVillains(d,el),
  npcs:     (d,el) => renderNPCs(d,el),
};

async function loadClass1A() {
  const roster = await campaignFetch('CLASS-1A/roster.json').then(r=>r.json());
  const charMap = {};
  await Promise.allSettled((roster.students||[]).filter(s=>s.file).map(s =>
    campaignFetch('CLASS-1A/'+s.file).then(r=>r.json()).then(d=>{ charMap[s.file]=d; }).catch(()=>{})
  ));
  return {roster, charMap};
}

async function init() {
  const [fileResults, class1aResult, scriptsResult] = await Promise.all([
    Promise.allSettled(FILES.map(f => campaignFetch(f.url).then(r=>r.json()).then(d=>({key:f.key,data:d})))),
    loadClass1A().catch(e=>({error:e})),
    loadScripts().catch(e=>({error:e})),
    loadCampaignState()
  ]);
  document.getElementById('loading').style.display = 'none';

  // Build a lookup of every fetched file's data, then feed arc/tier1/teachers/class1b
  // (plus the separately-loaded Class 1-A roster) into the unified Story Arcs renderer.
  const dataByKey = {};
  for (const r of fileResults) {
    if (r.status === 'rejected') continue;
    dataByKey[r.value.key] = r.value.data;
  }
  const arcSec  = document.getElementById('sec-arc');
  const arcBody = document.getElementById('body-sec-arc');
  if (arcSec && arcBody && dataByKey.arc) {
    try {
      renderArcsUnified({
        arc: dataByKey.arc,
        tier1: dataByKey.tier1,
        teachers: dataByKey.teachers,
        class1b: dataByKey.class1b,
        class1aRoster: !class1aResult?.error ? class1aResult.roster : null,
        class1aCharMap: !class1aResult?.error ? class1aResult.charMap : {},
        villains: dataByKey.villains,
      }, arcBody);
      arcSec.style.display = '';
    } catch(e) {
      console.error('Render error arc', e);
      arcBody.innerHTML = `<div style="color:var(--hero-red);font-size:12px;padding:8px;">Failed to render Story Arcs: ${e.message}</div>`;
      arcSec.style.display = '';
    }
  }

  // Render DM Scripts
  const scriptsSec  = document.getElementById('sec-scripts');
  const scriptsBody = document.getElementById('body-sec-scripts');
  if (scriptsSec && scriptsBody && scriptsResult && !scriptsResult.error) {
    try {
      scriptsData = scriptsResult;
      _lastSyncedScripts = fsCloneDoc(scriptsData); // cloned: a baseline must never alias live state (see auth.js cloneDoc)
      renderScripts(scriptsData, scriptsBody);
      const totalScripts = (scriptsData.categories||[]).reduce((a,c)=>a+(c.scripts?.length||0),0);
      document.getElementById('scripts-meta').textContent = (scriptsData.categories?.length||0)+' categories · '+totalScripts+' scripts';
      scriptsSec.style.display = '';
      startScriptsLiveSync();
    } catch(e) {
      console.error('Render error scripts', e);
      scriptsBody.innerHTML = `<div style="color:var(--hero-red);font-size:12px;padding:8px;">Failed to render DM Scripts: ${e.message}</div>`;
      scriptsSec.style.display = '';
    }
  }

  for (const r of fileResults) {
    if (r.status === 'rejected') continue;
    const {key,data} = r.value;
    if (ARC_INPUT_KEYS.includes(key)) continue; // handled above via renderArcsUnified
    const sec  = document.getElementById('sec-'+key);
    const body = document.getElementById('body-sec-'+key);
    if (!sec||!body) continue;
    try {
      RENDERERS[key]?.(data,body);
      sec.style.display = '';
    } catch(e) {
      console.error('Render error',key,e);
      body.innerHTML = `<div style="color:var(--hero-red);font-size:12px;padding:8px;">Failed to render ${key}: ${e.message}</div>`;
      sec.style.display = '';
    }
  }
  initScrollSpy();
  restoreBmState();
  restoreSectionState();
  if (location.hash) {
    setTimeout(() => {
      const sKey = location.hash.replace('#sec-','');
      const body = document.getElementById('body-sec-'+sKey);
      if (body && !body.classList.contains('open')) toggleSection('sec-'+sKey);
      document.querySelector(location.hash)?.scrollIntoView({behavior:'smooth'});
    }, 100);
  }
}
init();
