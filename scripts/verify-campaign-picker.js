#!/usr/bin/env node
// Regression check for the campaign layer: campaign.js, the picker on the
// dashboard (index.html + index.js), and the registry's rules.
//
// What it guards:
//   1. The first campaign exists with no document at all, so a registry
//      that cannot be read leaves the site exactly as it was.
//   2. Who sees what: a player only ever sees Active campaigns; drafts and
//      archived ones are the DM's.
//   3. Whatever is in a registry document is held to its allowed values
//      before it reaches the page — and a name is text, never markup.
//   4. Role, then campaign, then dashboard — and a restored tab goes
//      straight back to the campaign it had, unless it may no longer open it.
//   5. A campaign that is not the first gets no tool that would touch the
//      first campaign's data, and no glance strip read from it.
//   6. Every switch-off-able tile carries a key campaign.js knows.
//   7. The registry is world-readable and only the DM writes it.

const fs = require('fs');
const path = require('path');

const repoRoot = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(repoRoot, p), 'utf8');
const C = require(path.join(repoRoot, 'campaign.js'));

let failures = 0;
function check(label, cond, detail) {
  if (cond) { console.log('PASS — ' + label); return; }
  failures++;
  console.error('FAIL — ' + label + (detail ? '\n        ' + detail : ''));
}

/* ── 1. the first campaign needs no document ── */
{
  const reg = C.buildCampaignRegistry([]);
  check('an empty registry still holds the first campaign',
    reg.length === 1 && reg[0].id === C.LEGACY_CAMPAIGN_ID && reg[0].legacy);
  check('and it is active, with every tool on',
    reg[0].status === 'active' && C.CAMPAIGN_TOOLS.every(t => C.campaignToolOn(reg[0], t.key)));
  check('with the names the site always had',
    reg[0].name === 'My Hero Academia' && reg[0].setting === 'U.A. High School' && reg[0].party === 'Class 1-A');
  const renamed = C.buildCampaignRegistry([{ id: 'class-1a', data: { name: 'Season One', tools: { heat: false } } }]);
  check('a document for it overrides only the fields it sets',
    renamed.length === 1 && renamed[0].name === 'Season One' && renamed[0].party === 'Class 1-A'
      && !C.campaignToolOn(renamed[0], 'heat') && C.campaignToolOn(renamed[0], 'shop'));
}

/* ── 2. who sees what ── */
{
  const reg = C.buildCampaignRegistry([
    { id: 'live-one', data: { name: 'Live', status: 'active' } },
    { id: 'secret-one', data: { name: 'Secret', status: 'draft' } },
    { id: 'old-one', data: { name: 'Old', status: 'archived' } },
  ]);
  const seen = (role) => reg.filter(c => C.campaignVisibleTo(c, role)).map(c => c.id).sort();
  check('a player sees only what is running',
    JSON.stringify(seen('player')) === JSON.stringify(['class-1a', 'live-one']), seen('player').join(','));
  check('the DM sees everything', seen('dm').length === 4);
  check('a new campaign with no status is a draft, not live',
    C.normalizeCampaign('x-1', { name: 'X' }).status === 'draft');
}

/* ── 3. documents are cleaned before they reach the page ── */
{
  const c = C.normalizeCampaign('weird', {
    name: '   ', icon: '<script>', accent: 'chartreuse', status: 'published',
    order: 'soon', tools: { heat: false, notATool: false, shop: 'no' },
  });
  check('a blank name falls back rather than rendering empty', c.name === 'Untitled campaign');
  check('an unknown icon, colour or status falls back',
    C.CAMPAIGN_ICONS[c.icon] && C.CAMPAIGN_ACCENTS.includes(c.accent) && c.status === 'draft');
  check('only real tools, and only an explicit false, switch anything off',
    JSON.stringify(c.tools) === '{"heat":false}', JSON.stringify(c.tools));
  check('a nonsense order sorts last rather than first', c.order === 100);
  const reg = C.buildCampaignRegistry([{ id: 'Bad Id/../x', data: {} }, { id: 'fine-1', data: { order: -1 } }]);
  check('an id that is unsafe in a URL or an onclick is dropped',
    reg.map(r => r.id).join(',') === 'fine-1,class-1a', reg.map(r => r.id).join(','));
  check('a new id is safe by construction',
    /^[a-z0-9-]+$/.test(C.campaignSlug('Ōkami: Night & Day!')) && C.campaignSlug('').startsWith('campaign-'));
}

/* ── 4 & 5. the flow, in a sandbox ── */
function boot({ role = null, campaign = null, url = '', registry = [] } = {}) {
  const els = new Map();
  const mk = () => ({
    style: {}, dataset: {}, innerHTML: '', textContent: '', title: '', hidden: false,
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      toggle(c, on) { if (on === undefined ? this._s.has(c) : !on) this._s.delete(c); else this._s.add(c); },
      contains(c) { return this._s.has(c); },
    },
    addEventListener() {},
  });
  for (const m of read('index.html').matchAll(/id="([^"${]+)"/g)) els.set(m[1], mk());
  for (const m of read('index.html').matchAll(/id="([^"]+)" class="([^"]+)"/g)) {
    for (const cls of m[2].split(/\s+/)) els.get(m[1]).classList.add(cls);
  }
  const session = new Map();
  if (role) session.set('mha-role', role);
  if (campaign) session.set('mha-campaign', campaign);
  const fetched = [];
  const nav = { href: null };
  const sandbox = {
    document: {
      getElementById: (id) => { if (!els.has(id)) els.set(id, mk()); return els.get(id); },
      querySelectorAll: () => [],
      addEventListener() {},
      title: '',
    },
    sessionStorage: {
      getItem: (k) => (session.has(k) ? session.get(k) : null),
      setItem: (k, v) => session.set(k, String(v)),
      removeItem: (k) => session.delete(k),
    },
    localStorage: {
      getItem: (k) => (k === 'mha-campaign-registry' ? JSON.stringify(registry) : null),
      setItem() {},
    },
    location: { search: url, set href(v) { nav.href = v; }, get href() { return nav.href; }, reload() {} },
    history: { replaceState() {} },
    URLSearchParams,
    fetch: (u) => { fetched.push(u); return Promise.reject(new Error('offline')); },
    setTimeout: (fn) => fn,
    console,
  };
  const api = new Function('sandbox', `
    const { document, sessionStorage, localStorage, location, history, URLSearchParams, fetch, setTimeout, console } = sandbox;
    ${read('campaign.js')}
    ${read('index.js')}
    return { chooseRole, pickCampaign, switchCampaign, switchRole, get current() { return currentCampaign; } };
  `)(sandbox);
  return Object.assign(api, { els, session, fetched, nav, el: (id) => els.get(id) });
}

const visible = (env, id) => env.el(id).classList.contains('visible');

{
  const env = boot();
  check('a first visit shows neither the picker nor the dashboard',
    !visible(env, 'campaign-screen') && !visible(env, 'app'));
  env.chooseRole('player');
  check('choosing a role goes to the campaign picker, not the dashboard',
    visible(env, 'campaign-screen') && !visible(env, 'app'));
  check('and the picker lists the first campaign',
    /pickCampaign\('class-1a'\)/.test(env.el('campaign-grid').innerHTML));
  env.pickCampaign('class-1a');
  check('picking one remembers it and loads the dashboard on it',
    env.session.get('mha-campaign') === 'class-1a' && env.nav.href === 'index.html?c=class-1a', env.nav.href);
}

{
  const env = boot({ role: 'player', campaign: 'class-1a' });
  check('a restored tab with a role and a campaign goes straight to the dashboard',
    visible(env, 'app') && !visible(env, 'campaign-screen'));
  check('with the header the site always had',
    env.el('header-label').textContent === 'U.A. High School — Class 1-A'
      && env.el('campaign-name').textContent === 'My Hero Academia',
    env.el('header-label').textContent);
  check('and no setup note on the first campaign',
    env.el('campaign-setup-note').classList.contains('hidden'));
  check('the first campaign still gets its glance strip',
    env.fetched.some(u => /mha-dnd\/encounter-state/.test(u)), env.fetched.join(' '));
}

{
  const registry = [
    { id: 'night-shift', data: { name: 'Night Shift', setting: 'Neo Osaka', party: 'The Crew', status: 'active' } },
    { id: 'next-season', data: { name: '<b>Next</b>', status: 'draft' } },
  ];
  const player = boot({ role: 'player', registry });
  player.chooseRole('player');
  const grid = player.el('campaign-grid').innerHTML;
  check('a player is offered what is active', grid.includes("pickCampaign('night-shift')"));
  check('and not a draft', !grid.includes('next-season'));
  check('and gets no pointer to the admin page',
    player.el('campaign-manage').classList.contains('hidden'));

  const dm = boot({ role: 'dm', registry });
  dm.chooseRole('dm');
  const dmGrid = dm.el('campaign-grid').innerHTML;
  check('the DM is offered the draft too, marked as one',
    dmGrid.includes("pickCampaign('next-season')") && /Draft/.test(dmGrid));
  check('and a name is text, not markup', dmGrid.includes('&lt;b&gt;Next') && !dmGrid.includes('<b>Next'));

  const sneaky = boot({ role: 'player', url: '?c=next-season', registry });
  check('a player holding a link to a draft lands on the picker, not in it',
    visible(sneaky, 'campaign-screen') && !visible(sneaky, 'app'));

  const env = boot({ role: 'player', url: '?c=night-shift', registry });
  check('a link to a campaign opens that campaign', visible(env, 'app') && env.current.id === 'night-shift');
  check('with its own setting and party in the header',
    env.el('header-label').textContent === 'Neo Osaka — The Crew'
      && env.el('campaign-name').textContent === 'Night Shift'
      && env.el('party-label').textContent === 'The Crew',
    env.el('header-label').textContent);
  check('a player is not shown the DM\'s where-to-start note',
    env.el('campaign-setup-note').classList.contains('hidden'));
  const dmEnv = boot({ role: 'dm', url: '?c=night-shift', registry });
  check('the DM of a new campaign is shown where to start',
    !dmEnv.el('campaign-setup-note').classList.contains('hidden'));
  const dmFirst = boot({ role: 'dm', campaign: 'class-1a' });
  check('and the DM of the first campaign is not',
    dmFirst.el('campaign-setup-note').classList.contains('hidden'));
  check('and it reads nothing of the first campaign — no glance, no recap',
    !env.fetched.some(u => /mha-dnd\//.test(u)), env.fetched.join(' '));

  env.switchCampaign();
  check('switching campaign forgets this one and goes back to the picker',
    !env.session.has('mha-campaign') && env.nav.href === 'index.html');

  const back = boot({ role: 'dm', campaign: 'night-shift', registry });
  back.switchRole();
  check('switching role forgets the campaign too',
    !back.session.has('mha-campaign') && !back.session.has('mha-role'));
}

/* ── which tiles a campaign gets ── */
{
  const [first, other] = C.buildCampaignRegistry([
    { id: 'night-shift', data: { name: 'Night Shift', status: 'active', tools: { shop: false } } },
  ]).sort((a, b) => (a.legacy ? -1 : 1));
  const firstOnly = C.CAMPAIGN_TOOLS.filter(t => t.firstOnly).map(t => t.key);
  check('the first campaign\'s own content is marked as such',
    ['heat', 'loot', 'overview'].every(k => firstOnly.includes(k)) && firstOnly.length === 3, firstOnly.join(', '));
  check('the first campaign gets every tool',
    C.CAMPAIGN_TOOLS.every(t => C.campaignToolAvailable(first, t.key)));
  check('another campaign never gets the first one\'s content',
    firstOnly.every(k => !C.campaignToolAvailable(other, k)));
  check('it gets every other tool unless its DM switched it off',
    C.CAMPAIGN_TOOLS.filter(t => !t.firstOnly).every(t => C.campaignToolAvailable(other, t.key) === (t.key !== 'shop')));
  check('and the dashboard decides with that, not a list of its own',
    /campaignToolAvailable\(c, t\.dataset\.tool\)/.test(read('index.js')));
}

/* ── 6. every tile a campaign can switch off ── */
{
  const page = read('index.html');
  const keys = new Set(C.CAMPAIGN_TOOLS.map(t => t.key));
  const tiles = [...page.matchAll(/<a class="tile[^"]*"[^>]*>/g)].map(m => m[0]);
  const tagged = tiles.map(t => (t.match(/data-tool="([^"]+)"/) || [])[1]);
  const untagged = tiles.filter((t, i) => !tagged[i]).map(t => (t.match(/href="([^"]+)"/) || [])[1]);
  check('every tile but the changelog can be switched off',
    JSON.stringify(untagged) === '["updates.html"]', untagged.join(', '));
  const unknown = tagged.filter(k => k && !keys.has(k));
  check('and every key it carries is a tool campaign.js knows', unknown.length === 0, unknown.join(', '));
  const unused = [...keys].filter(k => !tagged.includes(k));
  check('and every tool campaign.js lists has a tile', unused.length === 0, unused.join(', '));
  check('the campaign text is called Story on the dashboard',
    /href="campaigns\.html"[\s\S]*?tile-name">Story</.test(page));
  check('the picker sits between the role screen and the app',
    page.indexOf('id="role-screen"') < page.indexOf('id="campaign-screen"')
      && page.indexOf('id="campaign-screen"') < page.indexOf('id="app"'));
  check('campaign.js loads before index.js',
    page.indexOf('src="campaign.js"') !== -1 && page.indexOf('src="campaign.js"') < page.indexOf('src="index.js"'));
  check('the role screen no longer names one campaign',
    !/role-badge">U\.A\. High School/.test(page));
}

/* ── 7. the registry's rules ── */
{
  const rules = read('firestore.rules');
  // The registry document's own two lines — the subcollections under it are
  // checked in verify-campaign-scope.js.
  const block = (rules.match(/match \/games\/\{g\} \{\s*allow read: if true;\s*allow write: if isAdmin\(\);/) || [''])[0];
  check('firestore.rules has a block for the registry', !!block);
  check('anyone may read it — the picker is drawn before sign-in', /allow read: if true;/.test(block));
  check('only the DM may write it', /allow write: if isAdmin\(\);/.test(block));
}

console.log(failures ? `\n>>> campaign picker FAILED (${failures})` : '\n>>> campaign picker OK');
process.exit(failures ? 1 : 0);
