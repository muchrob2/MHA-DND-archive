// Page logic for index.html. Extracted from the HTML so it can be linted,
// diffed and tested directly rather than regex-scraped out of markup.
// Loaded as a CLASSIC script, not a module: the page wires controls with
// inline onclick= handlers that resolve against globals, and top-level
// declarations here become globals exactly as they did inline. type="module"
// would scope them and silently break every handler.

  // Note: this is a UI convenience, not access control. It only decides which
  // nav links/labels render on this device so DM-only spoilers aren't visible
  // on a shared screen — it does not gate reads or writes. Actual permissions
  // are enforced server-side by Firestore rules (see firestore.rules:
  // isAdmin()/isEditorFor()), independent of this PIN.
  const DM_PIN = '6560';
  let pinEntry = '';

  /* The update notes are a changelog of the campaign, not just of the
     toolkit — release lines name unreleased chapters and factions by name.
     So the version badge, which is a link straight into them, is the DM's
     to see; the tile that used to sit in Reference has moved inside
     #dm-only (see scripts/build-hub.js). The badge markup stays in the page
     either way and this decides whether it is ever shown. */
  function isDmView() {
    try { return sessionStorage.getItem('mha-role') === 'dm'; } catch { return false; }
  }

  // The version arrives over the network and the role is picked by hand, in
  // whichever order. Both call this rather than either revealing the badge
  // itself, so a role chosen after the fetch still gets it right.
  let versionLoaded = false;
  function syncBadgeVisibility() {
    const el = document.getElementById('version-badge');
    if (!el) return;
    el.classList.toggle('hidden', !(versionLoaded && isDmView()));
  }

  /* The two reads that are the DM's alone: the changelog, and the recap of
     the last session with its "next time" line. Neither may touch a
     player's device, so neither can simply run on load — but the role is
     picked by hand, possibly after this script has finished, so neither can
     only run on load either. This runs once, the first moment both are
     true: the page is built, and the person at it is the DM.

     `booted` is what keeps it honest. Both functions below close over
     consts declared further down the file, so calling them from applyRole()
     during the early restore — which happens above those declarations —
     would hit the temporal dead zone. The bottom of the file sets the flag
     and makes the first call; applyRole() only ever retries. */
  let booted = false;
  let dmLoadsStarted = false;
  /* The live reads that belong to a campaign rather than to the DM. Same
     reason for the guard as below: the role and campaign can be restored
     before the consts these close over exist. Each read goes to the
     picked campaign's own documents (campaignRestDocUrl), so a fight in
     one campaign never shows on another's glance strip. */
  let campaignLoadsStarted = false;
  function startCampaignLoads() {
    if (!booted || campaignLoadsStarted || !currentCampaign) return;
    campaignLoadsStarted = true;
    loadGlance();
  }

  function startDmOnlyLoads() {
    if (!booted || dmLoadsStarted || !isDmView()) return;
    dmLoadsStarted = true;
    markUnreadUpdates();
    loadLastSession();
    // The "Updated 2h ago" line comes from GitHub's latest-commit API, and
    // that response carries the commit message — a patch note by another
    // name — so it is fetched on the DM's device only, like the changelog.
    refreshLastUpdated();
  }

  /* ── Campaigns ───────────────────────────────────────────────
     Role, then campaign, then dashboard. The registry and the rules for
     who sees what are in campaign.js; this is the screen.

     The registry arrives over REST (this page still loads no Firebase), so
     the last copy this browser saw is kept in localStorage and drawn first.
     Without one, the registry is just the first campaign — which is the
     whole site as it was, so a failed read costs nothing that worked. */
  const REGISTRY_CACHE_KEY = 'mha-campaign-registry';
  const GAMES_REST = 'https://firestore.googleapis.com/v1/projects/mha-dnd-archive/databases/(default)/documents/games?pageSize=300';

  let campaignRegistry = buildCampaignRegistry(readCachedRegistryDocs());
  let currentCampaign = null;

  function readCachedRegistryDocs() {
    try { return JSON.parse(localStorage.getItem(REGISTRY_CACHE_KEY) || '[]') || []; } catch { return []; }
  }

  // A function declaration, not the `esc` const further down: the picker
  // can be drawn during the early restore, before that const exists.
  function escText(t) {
    return String(t == null ? '' : t)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function currentRole() {
    try { return sessionStorage.getItem('mha-role'); } catch { return null; }
  }

  // The campaign this tab has picked, if it still exists and this role may
  // open it. Anything else sends the person back to the picker.
  function selectedCampaign(role) {
    const id = readSelectedCampaignId();
    const c = id && campaignRegistry.find(x => x.id === id);
    return c && campaignVisibleTo(c, role) ? c : null;
  }

  function campaignCard(c) {
    const flag = c.status === 'draft' ? '<span class="campaign-card-flag">Draft · players can&rsquo;t see it</span>'
      : c.status === 'archived' ? '<span class="campaign-card-flag">Archived</span>' : '';
    // c.id is held to [a-z0-9-] by buildCampaignRegistry, so it is safe
    // inside the attribute; the names are a person's typing and are not.
    return `<button type="button" class="campaign-card" data-accent="${c.accent}" onclick="pickCampaign('${c.id}')">
        ${campaignIconSvg(c.icon, 'campaign-card-icon')}
        <span class="campaign-card-name">${escText(c.name)}</span>
        <span class="campaign-card-setting">${escText(c.setting || c.party)}</span>
        ${flag}
      </button>`;
  }

  function renderCampaignPicker() {
    const role = currentRole();
    const isDm = role === 'dm';
    const open = campaignRegistry.filter(c => c.status !== 'archived' && campaignVisibleTo(c, role));
    const archived = isDm ? campaignRegistry.filter(c => c.status === 'archived') : [];
    document.getElementById('campaign-screen-role').textContent = isDm ? 'DM' : 'Player';
    document.getElementById('campaign-grid').innerHTML = open.length
      ? open.map(campaignCard).join('')
      : '<p class="campaign-empty">No campaign is running right now. Ask your DM.</p>';
    document.getElementById('campaign-archived-grid').innerHTML = archived.map(campaignCard).join('');
    document.getElementById('campaign-archived').classList.toggle('hidden', !archived.length);
    document.getElementById('campaign-manage').classList.toggle('hidden', !isDm);
  }

  function showCampaignPicker() {
    renderCampaignPicker();
    document.getElementById('role-screen').classList.add('hidden');
    document.getElementById('pin-screen').classList.remove('visible');
    document.getElementById('app').classList.remove('visible');
    document.getElementById('campaign-screen').classList.add('visible');
  }

  /* Picking a campaign reloads the page on it rather than repainting in
     place. Everything below that reads live data runs once per page — the
     glance, the recap — and a reload is the one way to be sure none of it
     is still showing the campaign before. The ?c= is what makes the
     dashboard a link you can bookmark or send. */
  function pickCampaign(id) {
    rememberCampaignId(id);
    location.href = 'index.html?c=' + encodeURIComponent(id);
  }

  function switchCampaign() {
    rememberCampaignId(null);
    location.href = 'index.html';
  }

  // The campaign's own name, icon, party and tools, on the dashboard.
  function applyCampaign(c) {
    currentCampaign = c;
    document.getElementById('campaign-name').textContent = c.name;
    document.getElementById('header-icon').innerHTML = CAMPAIGN_ICONS[c.icon] || CAMPAIGN_ICONS.book;
    document.getElementById('party-label').textContent = c.party;
    // The roster tile is named for the party too ("Class 1-A" in the first).
    document.querySelectorAll('.tile[data-tool="roster"] .tile-name').forEach(n => { n.textContent = c.party; });
    try { document.title = c.legacy ? 'MHA D&D' : c.name + ' · D&D'; } catch {}

    // The campaign's switches, and the first campaign's own content off
    // everywhere else (campaign.js, firstOnly).
    document.querySelectorAll('.tile[data-tool]').forEach(t => {
      t.hidden = !campaignToolAvailable(c, t.dataset.tool);
    });
    /* Every page works out its campaign from ?c= or this tab's memory,
       and a tile opened into a new tab has no memory — it would fall back
       to the first campaign and read, or write, the wrong game. So any
       other campaign's tiles carry it in the link. */
    if (!c.legacy) {
      document.querySelectorAll('a.tile').forEach(t => {
        const href = t.getAttribute('href') || '';
        if (!/\.html(#|$)/.test(href) || /[?]c=/.test(href)) return;
        const [page, hash] = href.split('#');
        t.setAttribute('href', page + '?c=' + encodeURIComponent(c.id) + (hash ? '#' + hash : ''));
      });
    }
    // A group with every tile switched off is a heading over nothing; so is
    // a section with every group gone.
    document.querySelectorAll('.hub-group').forEach(g => {
      g.hidden = ![...g.querySelectorAll('.tile')].some(t => !t.hidden);
    });
    document.querySelectorAll('.hub-section').forEach(s => {
      s.hidden = ![...s.querySelectorAll('.hub-group')].some(g => !g.hidden);
    });
    // Where to start, for the DM of any campaign but the first.
    document.getElementById('campaign-setup-note').classList.toggle('hidden', !!c.legacy || !isDmView());
  }

  /* The registry, fresh. Redraws whichever screen is up: the picker gets
     the new list, and a dashboard gets its campaign's new name or tools —
     or, if that campaign has been archived out from under a player, goes
     back to the picker. */
  async function refreshRegistry() {
    let docs;
    try {
      const res = await fetch(GAMES_REST, { cache: 'no-cache' });
      if (!res.ok) throw new Error('bad status');
      const body = await res.json();
      docs = (body.documents || []).map(d => ({
        id: String(d.name || '').split('/').pop(),
        data: fsValue({ mapValue: { fields: d.fields || {} } }),
      }));
    } catch { return; }
    try { localStorage.setItem(REGISTRY_CACHE_KEY, JSON.stringify(docs)); } catch {}
    campaignRegistry = buildCampaignRegistry(docs);

    const role = currentRole();
    if (!role) return;
    if (document.getElementById('campaign-screen').classList.contains('visible')) {
      // Arrived on a link to a campaign this browser had not heard of yet.
      if (selectedCampaign(role)) applyRole(role); else renderCampaignPicker();
    } else if (document.getElementById('app').classList.contains('visible')) {
      const c = selectedCampaign(role);
      if (!c) showCampaignPicker();
      else if (c.legacy === currentCampaign?.legacy) applyRole(role);
      else location.reload();
    }
  }

  function chooseRole(role) {
    sessionStorage.setItem('mha-role', role);
    rememberCampaignId(null);
    showCampaignPicker();
  }

  function applyRole(role) {
    const c = selectedCampaign(role);
    if (!c) { showCampaignPicker(); return; }
    document.getElementById('role-screen').classList.add('hidden');
    document.getElementById('pin-screen').classList.remove('visible');
    document.getElementById('campaign-screen').classList.remove('visible');
    document.getElementById('app').classList.add('visible');
    const where = c.setting || c.name;
    if (role === 'player') {
      document.getElementById('dm-only').style.display = 'none';
      // drawn for a DM earlier in this tab, so hide it again for a player
      document.getElementById('last-updated').classList.add('hidden');
      document.getElementById('header-label').textContent = c.setting ? `${c.setting} — ${c.party}` : c.party;
    } else {
      document.getElementById('dm-only').style.display = '';
      document.getElementById('header-label').textContent = `${where} — DM Command`;
    }
    applyCampaign(c);
    syncBadgeVisibility();
    startDmOnlyLoads();
    startCampaignLoads();
  }

  function switchRole() {
    sessionStorage.removeItem('mha-role');
    rememberCampaignId(null);
    try { history.replaceState(null, '', 'index.html'); } catch {}
    document.getElementById('campaign-screen').classList.remove('visible');
    pinEntry = '';
    updateDots();
    document.getElementById('pin-error').textContent = '';
    document.getElementById('role-screen').classList.remove('hidden');
    document.getElementById('pin-screen').classList.remove('visible');
    document.getElementById('app').classList.remove('visible');
  }

  function showPin() {
    pinEntry = '';
    updateDots();
    document.getElementById('pin-error').textContent = '';
    document.getElementById('role-screen').classList.add('hidden');
    document.getElementById('pin-screen').classList.add('visible');
  }

  function hidePin() {
    pinEntry = '';
    updateDots();
    document.getElementById('pin-error').textContent = '';
    document.getElementById('pin-screen').classList.remove('visible');
    document.getElementById('role-screen').classList.remove('hidden');
  }

  function pinPress(digit) {
    if (pinEntry.length >= 4) return;
    pinEntry += digit;
    updateDots();
    if (pinEntry.length === 4) {
      setTimeout(checkPin, 120);
    }
  }

  function pinDelete() {
    pinEntry = pinEntry.slice(0, -1);
    updateDots();
    document.getElementById('pin-error').textContent = '';
  }

  function updateDots() {
    for (let i = 0; i < 4; i++) {
      const dot = document.getElementById('dot-' + i);
      dot.classList.toggle('filled', i < pinEntry.length);
      dot.classList.remove('error');
    }
  }

  function checkPin() {
    if (pinEntry === DM_PIN) {
      chooseRole('dm');
    } else {
      for (let i = 0; i < 4; i++) {
        document.getElementById('dot-' + i).classList.add('error');
        document.getElementById('dot-' + i).classList.remove('filled');
      }
      document.getElementById('pin-error').textContent = 'Incorrect code — try again';
      setTimeout(() => {
        pinEntry = '';
        updateDots();
      }, 800);
    }
  }

  document.addEventListener('keydown', e => {
    if (!document.getElementById('pin-screen').classList.contains('visible')) return;
    if (e.key >= '0' && e.key <= '9') pinPress(e.key);
    if (e.key === 'Backspace') pinDelete();
  });

  // A role from earlier in this tab: straight to its campaign if one is
  // picked and still open to it, otherwise to the picker.
  const saved = sessionStorage.getItem('mha-role');
  if (saved) applyRole(saved);

  // ── "Last updated" indicator ──
  // Shows when the site content was last pushed, sourced from the latest
  // commit on main via the GitHub API. Cached in localStorage for 10 minutes
  // so repeat visits/reloads don't hammer the (unauthenticated, rate-limited)
  // API — a stale cache is shown immediately while a fresh check happens
  // behind it, so the indicator never blocks or blanks on reload.
  const LAST_UPDATED_CACHE_KEY = 'mha_last_updated_cache';
  const LAST_UPDATED_TTL_MS = 10 * 60 * 1000;
  const LAST_UPDATED_API = 'https://api.github.com/repos/muchrob2/MHA-DND-archive/commits/main';

  function formatTimeAgo(iso) {
    const then = new Date(iso).getTime();
    const diffSec = Math.max(0, Math.round((Date.now() - then) / 1000));
    if (diffSec < 60) return 'Updated just now';
    const diffMin = Math.round(diffSec / 60);
    if (diffMin < 60) return `Updated ${diffMin}m ago`;
    const diffHr = Math.round(diffMin / 60);
    if (diffHr < 24) return `Updated ${diffHr}h ago`;
    const diffDay = Math.round(diffHr / 24);
    if (diffDay < 14) return `Updated ${diffDay}d ago`;
    return 'Updated ' + new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function renderLastUpdated(iso, isStale) {
    const el = document.getElementById('last-updated');
    const textEl = document.getElementById('last-updated-text');
    textEl.textContent = formatTimeAgo(iso);
    el.title = 'Last commit: ' + new Date(iso).toLocaleString();
    el.classList.toggle('stale', !!isStale);
    el.classList.remove('hidden');
  }

  async function refreshLastUpdated() {
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(LAST_UPDATED_CACHE_KEY) || 'null'); } catch {}
    if (cached && cached.date) {
      renderLastUpdated(cached.date, false);
      if (Date.now() - cached.fetchedAt < LAST_UPDATED_TTL_MS) return; // still fresh enough, skip the fetch
    }
    try {
      const res = await fetch(LAST_UPDATED_API, { headers: { Accept: 'application/vnd.github+json' } });
      if (!res.ok) throw new Error('bad status');
      const data = await res.json();
      const iso = data.commit?.committer?.date || data.commit?.author?.date;
      if (!iso) throw new Error('no date in response');
      localStorage.setItem(LAST_UPDATED_CACHE_KEY, JSON.stringify({ date: iso, fetchedAt: Date.now() }));
      renderLastUpdated(iso, false);
    } catch {
      if (cached && cached.date) renderLastUpdated(cached.date, true); // show what we have, marked stale
      // else: leave the indicator hidden rather than show something wrong
    }
  }

  // ── Build version badge ──
  // version.json is rewritten by the Pages workflow on every deploy (see
  // .github/workflows/pages.yml), so this moves forward on its own without
  // anyone editing it. The copy committed to the repo is a fallback so the
  // badge still renders under `python3 server.py` locally.
  //
  // Deliberately NOT cached in localStorage, unlike the last-updated
  // indicator above: that one is rate-limited by the GitHub API, whereas
  // this is a small same-origin file, and caching it is exactly how you end
  // up showing a stale version right after shipping. `cache: 'no-cache'`
  // revalidates rather than trusting the browser's copy, which matters on
  // Pages where the CDN will happily serve an old one.
  async function refreshVersion() {
    const el = document.getElementById('version-badge');
    if (!el) return;
    try {
      const res = await fetch('version.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('bad status');
      const v = await res.json();
      if (!v || !v.version) throw new Error('no version field');
      el.textContent = 'v' + v.version;
      const built = v.built ? new Date(v.built) : null;
      // The badge is a link to the notes now, so say where it goes.
      el.title = [
        'Version ' + v.version,
        v.commit ? 'commit ' + v.commit : null,
        built && !isNaN(built) ? 'built ' + built.toLocaleString() : null,
        'Click for what changed',
      ].filter(Boolean).join(' · ');
      versionLoaded = true;
      syncBadgeVisibility();
    } catch {
      // leave the badge hidden rather than render a wrong or empty version
    }
  }
  refreshVersion();

  /* ── Something new to read ─────────────────────────────────
     The badge links to the notes; this says whether there is anything in
     them you have not seen. The last version this browser looked at is
     remembered, and the dot appears when the notes have moved past it —
     which means it is the notes being written that lights it up, not a
     deploy, because a deploy with nothing written up yet is not news.

     First visit sets the mark and shows nothing: arriving at a dashboard
     with "28 new" on it is noise. */
  const UPDATES_SEEN_KEY = 'mha-updates-seen';

  async function markUnreadUpdates() {
    const badge = document.getElementById('version-badge');
    if (!badge) return;
    // A dot on a badge a player cannot see is harmless; fetching the notes
    // onto their device to count it is not. Nothing to do on their screen.
    if (!isDmView()) return;
    let entries;
    try {
      const doc = await (await fetch('updates.json', { cache: 'no-cache' })).json();
      entries = doc.updates || [];
    } catch { return; }
    const newest = Number((entries[0] || {}).build) || 0;
    if (!newest) return;
    let seen = 0;
    try { seen = Number(localStorage.getItem(UPDATES_SEEN_KEY)) || 0; } catch { return; }
    if (!seen) {
      try { localStorage.setItem(UPDATES_SEEN_KEY, String(newest)); } catch {}
      return;
    }
    if (newest <= seen) return;
    const n = entries.filter(u => Number(u.build) > seen).length;
    badge.classList.add('has-unread');
    badge.dataset.unread = String(n);
    badge.title = `${n} update${n === 1 ? '' : 's'} you have not read · ` + badge.title;
  }
  /* ── Where we left off ─────────────────────────────────────
     The dashboard knew nothing about the campaign it is the front door to.
     This reads the most recent session out of the session log and puts it at
     the top of the DM's half of the page: the number, the date, the title,
     and the "next time" line the log now carries.

     Read over the Firestore REST API rather than with the SDK, because this
     page deliberately loads no Firebase: three SDK scripts and auth.js to
     render one sentence would be the slowest thing on the dashboard. The
     mha-dnd documents are world-readable by rule (firestore.rules), which is
     the same access the session log page itself has, so there is nothing to
     authenticate for. If the request fails the strip stays hidden — a
     dashboard that says "couldn't load" where a recap should be is worse
     than a dashboard that says nothing.

     It renders inside #dm-only, so a player's device never shows it: "next
     time" is the DM's note to themselves and frequently a spoiler. */
  // This campaign's log: mha-dnd/session-log for the first, its own
  // games/{id}/state/session-log for any other (see campaign.js).
  const FS_REST = () => campaignRestDocUrl('session-log');

  // Shared by both strips. It was declared inside renderLastSession, which
  // was fine while that was the only thing printing live data.
  const esc = (t) => String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // Firestore's REST shape wraps every value in its type. Only the four
  // fields this strip shows are unwrapped; the rest is left alone.
  function fsValue(v) {
    if (!v || typeof v !== 'object') return undefined;
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('booleanValue' in v) return v.booleanValue;
    if ('nullValue' in v) return null;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(fsValue);
    if ('mapValue' in v) {
      const out = {};
      for (const [k, inner] of Object.entries(v.mapValue.fields || {})) out[k] = fsValue(inner);
      return out;
    }
    return undefined;
  }

  function latestSession(sessions) {
    // Highest session number wins, and a log with no numbers falls back to
    // the latest date rather than to nothing.
    let best = null;
    for (const s of sessions) {
      if (!s) continue;
      if (!best) { best = s; continue; }
      const a = Number(s.number) || 0, b = Number(best.number) || 0;
      if (a > b || (a === b && String(s.date || '') > String(best.date || ''))) best = s;
    }
    return best;
  }

  function renderLastSession(s) {
    const wrap = document.getElementById('last-session');
    if (!wrap || !s) return;
    const date = s.date ? new Date(s.date + 'T00:00:00') : null;
    const when = date && !isNaN(date) ? date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    wrap.innerHTML = `<a class="last-session-inner" href="session-log.html">
        <div class="last-session-label">Where you left off${s.number ? ' · Session ' + esc(s.number) : ''}${when ? ' · ' + esc(when) : ''}</div>
        <div class="last-session-title">${esc(s.title || 'Untitled session')}</div>
        ${s.next ? `<div class="last-session-next"><span>Next time</span>${esc(s.next)}</div>` : ''}
      </a>`;
    wrap.classList.remove('hidden');
  }

  /* ── The glance strip ────────────────────────────────────────────
     What the dashboard could not say until now: whether a fight is
     running, and how much attention Byakko are paying. Both are live
     documents that every other page already reads, and a menu that
     knows neither is a menu rather than a dashboard.

     Read over REST like the session strip above, for the same reason —
     this page loads no Firebase SDK and is not going to start for two
     numbers. Every row hides itself when there is nothing to say, so a
     quiet strip means a quiet table rather than a failed load.

     It is NOT inside #dm-only. Whose turn it is and what the Heat is
     are the two things a player most wants to know before they open
     anything, and both documents are world-readable by design.
     ─────────────────────────────────────────────────────────────── */
  const FS_DOC = (name) => campaignRestDocUrl(name);

  // 0-1 quiet, 2-7 warming, 8-10 hot. The bands themselves live in
  // byakko-data.js, which this page does not load — this is only picking a
  // colour, and getting that wrong costs a shade rather than a fact.
  function heatMood(level) {
    return level >= 8 ? 'hot' : level >= 4 ? 'warm' : 'quiet';
  }

  async function readDoc(name) {
    const res = await fetch(FS_DOC(name), { cache: 'no-cache' });
    if (!res.ok) throw new Error('bad status');
    const doc = await res.json();
    return doc.fields || {};
  }

  function glanceRow(href, label, value, extra) {
    return `<a class="glance-item${extra ? ' mood-' + extra : ''}" href="${href}">
        <span class="glance-label">${esc(label)}</span>
        <span class="glance-value">${esc(value)}</span>
      </a>`;
  }

  async function loadGlance() {
    const wrap = document.getElementById('glance');
    if (!wrap) return;
    const rows = [];

    // A fight, if one is running. `currentIndex` points into the DM's own
    // ordering, so the name is read out of that array rather than sorted
    // here — see the note in table.js.
    try {
      const f = await readDoc('encounter-state');
      const combatants = fsValue(f.combatants) || [];
      if (Array.isArray(combatants) && combatants.length) {
        const n = combatants.length;
        const raw = Number(fsValue(f.currentIndex));
        const i = Number.isFinite(raw) ? ((raw % n) + n) % n : 0;
        const now = combatants[i] || {};
        const round = fsValue(f.round);
        rows.push(glanceRow('table.html',
          'In the fight' + (round ? ' · round ' + round : ''),
          (now.name || 'somebody') + '\u2019s turn', 'live'));
      }
    } catch {}

    // Heat is the Byakko track — a campaign with the tool off has none.
    if (campaignToolOn(currentCampaign, 'heat')) try {
      const f = await readDoc('heat');
      const level = Number(fsValue(f.heat));
      if (Number.isFinite(level)) {
        const beaten = fsValue(f.beaten) || {};
        const count = beaten && typeof beaten === 'object' ? Object.keys(beaten).length : 0;
        rows.push(glanceRow('heat.html', 'Byakko Heat',
          level + ' of 10' + (count ? ' · ' + count + ' beaten' : ''), heatMood(level)));
      }
    } catch {}

    if (!rows.length) return;      // nothing happening; the strip stays gone
    wrap.innerHTML = rows.join('');
    wrap.classList.remove('hidden');
  }

  async function loadLastSession() {
    if (!document.getElementById('last-session')) return;
    /* The strip renders inside #dm-only, which was taken to be enough. It is
       not: `display:none` hides the recap from a player's eyes while this
       function still pulls it onto their device and writes it into their
       DOM — including the "next time" line, which is the DM's note about
       what has not happened yet. Hidden is not absent, and devtools, a
       reader mode or one stray stylesheet is the difference.

       So the fetch itself is now the DM's, not just the element. */
    if (!isDmView()) return;
    if (!currentCampaign) return;
    try {
      const res = await fetch(FS_REST(), { cache: 'no-cache' });
      if (!res.ok) throw new Error('bad status');
      const doc = await res.json();
      const sessions = fsValue((doc.fields || {}).sessions) || [];
      if (!Array.isArray(sessions) || !sessions.length) return;
      renderLastSession(latestSession(sessions));
    } catch {
      // Stays hidden. The log itself is one click away either way.
    }
  }
  // The page is built. If the DM role was already restored at the top, this
  // is what actually starts their two reads; for a player it does nothing,
  // and for a role picked later applyRole() calls it again.
  booted = true;
  startDmOnlyLoads();
  startCampaignLoads();
  refreshRegistry();

