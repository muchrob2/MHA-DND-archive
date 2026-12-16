#!/usr/bin/env node
// Regression check for campaign-scoped data: every page reaches Firestore
// through campaign.js, and each campaign's data stays its own.
//
// What it guards:
//   1. No page script names a campaign path itself. One raw
//      collection('mha-dnd') is one page that always reads, and writes, the
//      first campaign whichever campaign the tab is in.
//   2. Every page that talks to Firestore loads campaign.js, before auth.js.
//   3. The helpers route: the first campaign to the paths it always had,
//      any other to games/{id}/..., over the SDK and over REST alike.
//   4. Who edits what is read per campaign, and an editor is nobody in a
//      campaign they have not been let into.
//   5. The rules mirror that: same three subcollections, same DM-only
//      documents, membership required, and a signup cannot grant itself
//      anything.
//   6. A dashboard for any other campaign links its tiles with ?c=, so a
//      tile opened in a new tab does not fall back to the first campaign.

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

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const pageScripts = [
  ...fs.readdirSync(repoRoot).filter(f => f.endsWith('.js')),
  ...fs.readdirSync(path.join(repoRoot, 'CLASS-1A')).filter(f => f.endsWith('.js')).map(f => 'CLASS-1A/' + f),
].filter(f => f !== 'campaign.js');

/* ── 1. no page names a campaign path itself ── */
{
  const raw = /collection\(\s*['"`](mha-dnd|characters|inventories)['"`]\s*\)|documents\/mha-dnd\//;
  const offenders = pageScripts.filter(f => raw.test(stripComments(read(f))));
  check('no page script reaches mha-dnd, characters or inventories directly',
    offenders.length === 0, offenders.join(', ') + ' — use campaignDoc / campaignCollection / campaignRestDocUrl');
  const other = pageScripts.filter(f => {
    const names = [...stripComments(read(f)).matchAll(/collection\(\s*['"`]([^'"`]+)['"`]\s*\)/g)].map(m => m[1]);
    return names.some(n => !['users', 'games'].includes(n));
  });
  check('and the only collections named outright are the site-wide ones (users, games)',
    other.length === 0, other.join(', '));
}

/* ── 2. every Firestore page loads campaign.js first ── */
{
  const pages = [
    ...fs.readdirSync(repoRoot).filter(f => f.endsWith('.html')),
    ...fs.readdirSync(path.join(repoRoot, 'CLASS-1A')).filter(f => f.endsWith('.html')).map(f => 'CLASS-1A/' + f),
  ];
  const bad = [];
  for (const p of pages) {
    const html = read(p);
    const auth = html.search(/src="(\.\.\/)?auth\.js"/);
    if (auth === -1) continue;
    const camp = html.search(/src="(\.\.\/)?campaign\.js"/);
    if (camp === -1 || camp > auth) bad.push(p);
  }
  check('every page that loads auth.js loads campaign.js before it', bad.length === 0, bad.join(', '));
}

/* ── 3. the helpers route ── */
function scoped(search, session = {}) {
  // campaign.js in a sandbox with a given URL and tab memory, plus a db stub
  // that records the path it was asked for.
  const store = new Map(Object.entries(session));
  const sandbox = {
    location: { search },
    URLSearchParams,
    sessionStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
  };
  const api = new Function('sandbox', `
    const { location, URLSearchParams, sessionStorage } = sandbox;
    ${read('campaign.js')}
    return { currentCampaignId, campaignDoc, campaignCollection, campaignRestDocUrl, campaignAssignments };
  `)(sandbox);
  const ref = (p) => ({ path: p, doc: (n) => ref(p + '/' + n), collection: (n) => ref(p + '/' + n) });
  const db = { collection: (n) => ref(n) };
  return Object.assign(api, { db, store });
}

{
  const first = scoped('');
  check('with nothing picked, it is the first campaign', first.currentCampaignId() === 'class-1a');
  check('whose documents are where they always were',
    first.campaignDoc(first.db, 'ledger').path === 'mha-dnd/ledger');
  check('and its collections too',
    first.campaignCollection(first.db, 'characters').path === 'characters'
      && first.campaignCollection(first.db, 'inventories').path === 'inventories');
  check('and over REST', /\/documents\/mha-dnd\/heat$/.test(first.campaignRestDocUrl('heat')));

  const other = scoped('?c=night-shift');
  check('another campaign keeps its documents under its own registry entry',
    other.campaignDoc(other.db, 'ledger').path === 'games/night-shift/state/ledger',
    other.campaignDoc(other.db, 'ledger').path);
  check('and its own characters and inventories',
    other.campaignCollection(other.db, 'characters').path === 'games/night-shift/characters'
      && other.campaignCollection(other.db, 'inventories').path === 'games/night-shift/inventories');
  check('and over REST', /\/documents\/games\/night-shift\/state\/heat$/.test(other.campaignRestDocUrl('heat')));
  check('a ?c= is remembered for the rest of the tab, so an in-page link stays in the campaign',
    other.store.get('mha-campaign') === 'night-shift');

  const remembered = scoped('', { 'mha-campaign': 'night-shift' });
  check('a page opened with no ?c= uses the tab\'s campaign',
    remembered.campaignDoc(remembered.db, 'heat').path === 'games/night-shift/state/heat');

  const junk = scoped('?c=../../users');
  check('a ?c= that is not a campaign id is ignored, not followed into another path',
    junk.campaignDoc(junk.db, 'x').path === 'mha-dnd/x');

  let threw = false;
  try { other.campaignCollection(other.db, 'users'); } catch { threw = true; }
  check('only campaign collections can be asked for', threw);
}

/* ── 4. who edits what, per campaign ── */
{
  const user = {
    role: 'editor',
    editableCharacterIds: ['Student (1-A)::Kibi Kankei'], editableCharacterFiles: ['kibi_kankei.json'],
    campaigns: { 'night-shift': { editableCharacterIds: ['Custom::Rook'], editableCharacterFiles: [] } },
  };
  const a = C.campaignAssignments(user, 'class-1a');
  check('the first campaign uses the top-level assignments everyone already has',
    a.member && a.editableCharacterIds[0] === 'Student (1-A)::Kibi Kankei' && a.editableCharacterFiles[0] === 'kibi_kankei.json');
  const b = C.campaignAssignments(user, 'night-shift');
  check('another campaign uses its own, and none of the first\'s',
    b.member && b.editableCharacterIds.join() === 'Custom::Rook' && b.editableCharacterFiles.length === 0);
  const c = C.campaignAssignments(user, 'other-game');
  check('a campaign they were never let into gives them nothing',
    !c.member && c.editableCharacterIds.length === 0 && c.editableCharacterFiles.length === 0);
  check('auth.js asks campaign.js rather than reading the top-level fields itself',
    /campaignAssignments\(snap\.data\(\)\)/.test(read('auth.js'))
      && !/snap\.data\(\)\.editableCharacterIds/.test(read('auth.js')));
  const admin = read('admin.js');
  check('the admin page writes a later campaign\'s assignments under campaigns.{id}',
    /\['campaigns\.' \+ ADMIN_CAMPAIGN_ID\]/.test(admin)
      && /FieldValue\.delete\(\)/.test(admin));
}

/* ── 5. the rules ── */
{
  const rules = read('firestore.rules');
  const games = rules.slice(rules.indexOf('match /games/{g}'));
  const sub = (name) => (games.match(new RegExp(`match \\/${name}\\/\\{[^}]+\\} \\{[\\s\\S]*?\\n      \\}`)) || [''])[0];
  const state = sub('state'), chars = sub('characters'), inv = sub('inventories');
  check('each campaign has the three subcollections the first campaign has',
    !!state && !!chars && !!inv);
  const mha = (rules.match(/match \/mha-dnd\/\{doc\} \{[\s\S]*?\n    \}/) || [''])[0];
  const dmOnly = (block) => ['encounter-state', 'masaranking', 'heat'].filter(d => block.includes(`doc != '${d}'`));
  check('the same documents are DM-only in a campaign\'s state as in mha-dnd',
    dmOnly(state).join() === dmOnly(mha).join() && dmOnly(state).length === 3, dmOnly(state).join());
  check('a player must be one of this campaign\'s to write any of it',
    [state, chars, inv].every(b => /playsIn\(g\)/.test(b) && !/isEditor\(\)/.test(b)));
  check('and being one means having its key under campaigns',
    /function playsIn\(g\) \{\s*return isEditor\(\) && campaignSeat\(g\) != null;/.test(rules)
      && /userDoc\(\)\.get\('campaigns', \{\}\)\.get\(g, null\)/.test(rules));
  check('a campaign\'s purses keep the downward-only rule for everybody else',
    /purseValue\(request\.resource\.data\) <= purseValue\(resource\.data\)/.test(inv)
      && /allow create: if isAdmin\(\);/.test(inv) && /allow delete: if isAdmin\(\);/.test(inv));
  const users = (rules.match(/match \/users\/\{uid\} \{[\s\S]*?\n    \}/) || [''])[0];
  check('a signup cannot write itself characters or campaigns',
    /keys\(\)\.hasOnly\(\['email', 'role', 'editableCharacterIds', 'createdAt'\]\)/.test(users)
      && /get\('editableCharacterIds', \[\]\)\.size\(\) == 0/.test(users));
  check('and auth.js signs people up with nothing more than that',
    /set\(\{\s*email,\s*role: 'pending',\s*editableCharacterIds: \[\],\s*createdAt:/.test(read('auth.js')));
}

/* ── 6. a later campaign's tiles carry it in the link ── */
{
  const tiles = [
    { href: 'shop.html', tool: 'shop' },
    { href: 'campaigns.html#/campaign/x', tool: 'story' },
    { href: 'rules.html', tool: 'rules' },
    { href: 'RULEBOOKS/book.pdf', tool: 'handbook' },
    { href: 'updates.html' },
  ].map(t => {
    const attrs = { href: t.href };
    return { dataset: t.tool ? { tool: t.tool } : {}, hidden: false,
      getAttribute: k => attrs[k], setAttribute: (k, v) => { attrs[k] = v; }, attrs };
  });
  const els = new Map();
  const mk = () => ({ style: {}, dataset: {}, innerHTML: '', textContent: '', hidden: false,
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      toggle(c, on) { if (on === undefined ? this._s.has(c) : !on) this._s.delete(c); else this._s.add(c); },
      contains(c) { return this._s.has(c); } }, addEventListener() {} });
  const session = new Map([['mha-role', 'player']]);
  const registry = [{ id: 'night-shift', data: { name: 'Night Shift', status: 'active' } }];
  new Function('sandbox', `
    const { document, sessionStorage, localStorage, location, history, URLSearchParams, fetch, setTimeout, console } = sandbox;
    ${read('campaign.js')}
    ${read('index.js')}
  `)({
    document: {
      getElementById: id => { if (!els.has(id)) els.set(id, mk()); return els.get(id); },
      querySelectorAll: sel => (/tile/.test(sel) && !/hub/.test(sel) ? tiles : []),
      addEventListener() {},
    },
    sessionStorage: { getItem: k => (session.has(k) ? session.get(k) : null), setItem: (k, v) => session.set(k, v), removeItem: k => session.delete(k) },
    localStorage: { getItem: k => (k === 'mha-campaign-registry' ? JSON.stringify(registry) : null), setItem() {} },
    location: { search: '?c=night-shift' }, history: { replaceState() {} }, URLSearchParams,
    fetch: () => Promise.reject(new Error('offline')), setTimeout: fn => fn, console,
  });
  check('a page tile gets ?c= for its campaign', tiles[0].attrs.href === 'shop.html?c=night-shift', tiles[0].attrs.href);
  check('in front of any #fragment', tiles[1].attrs.href === 'campaigns.html?c=night-shift#/campaign/x', tiles[1].attrs.href);
  check('a PDF is left alone', tiles[3].attrs.href === 'RULEBOOKS/book.pdf');
}

/* ── 7. the repo's files are fetched per campaign ──
   The first campaign's party, cast, story and enemies are repo files. A page
   that fetches one with plain fetch() hands every campaign Class 1-A. */
{
  // The four that legitimately fetch with plain fetch(): the site's own
  // changelog and version (dashboard, What's New), the board's map
  // catalogue, which is rules not content, and the Loot page, which is the
  // first campaign's alone and never shown on any other's dashboard.
  const PLAIN_OK = ['index.js', 'updates.js', 'CLASS-1A/board-shared.js', 'loot.js'];
  const plain = pageScripts.filter(f => !PLAIN_OK.includes(f))
    .filter(f => /(^|[^\w.])fetch\(/.test(stripComments(read(f))));
  check('every other page fetches repo files through campaignFetch', plain.length === 0, plain.join(', '));
  check('and Loot, which does not, is the first campaign\'s alone',
    C.CAMPAIGN_TOOLS.find(t => t.key === 'loot').firstOnly === true);
}

function fetching(search, bundle) {
  // campaign.js with a recording fetch and an fbDb stub holding `bundle`.
  const fetched = [];
  const sandbox = {
    location: { search }, URLSearchParams,
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    localStorage: { getItem: () => JSON.stringify([{ id: 'night-shift', data: { name: 'Night Shift', party: 'The Crew' } }]) },
    fetch: (u) => { fetched.push(u); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ from: 'repo', u }) }); },
    fbDb: bundle === undefined ? undefined : {
      collection: (a) => ({ doc: (b) => ({ collection: (c) => ({ doc: (d) => ({
        path: [a, b, c, d].join('/'),
        get: () => Promise.resolve({ exists: bundle !== null, data: () => bundle }),
      }) }) }) }),
    },
  };
  const api = new Function('sandbox', `
    const { location, URLSearchParams, sessionStorage, localStorage, fetch, fbDb } = sandbox;
    ${read('campaign.js')}
    return { campaignFetch, campaignPartyLabel };
  `)(sandbox);
  return Object.assign(api, { fetched });
}

(async () => {
  {
    const first = fetching('');
    const r = await first.campaignFetch('CLASS-1A/roster.json');
    check('the first campaign fetches the repo file exactly as before',
      first.fetched.join() === 'CLASS-1A/roster.json' && (await r.json()).from === 'repo');
    check('and its party is Class 1-A', first.campaignPartyLabel() === 'Class 1-A');
  }
  {
    const bundle = { version: 1, characters: {
      'custom-b.json': { name: 'Rook', _roster_id: 1001, is_pc: true, quirk: 'Smoke', _group: 'Players' },
      'custom-a.json': { name: 'Vale', _roster_id: 1000 },
      'custom-x.json': { name: '', _roster_id: 1002 },
      'custom-y.json': { name: 'No number' },
    } };
    const other = fetching('?c=night-shift', bundle);
    const roster = await (await other.campaignFetch('CLASS-1A/roster.json')).json();
    check('another campaign\'s roster is its own people, read from its bundle',
      roster.students.map(s => s.name).join() === 'Vale,Rook' && other.fetched.length === 0,
      JSON.stringify(roster.students.map(s => s.name)));
    check('in the shape roster.json has, keyed by bundle entry',
      roster.students[1].file === 'custom-b.json' && roster.students[1].id === 1001
        && roster.students[1].is_pc === true && roster.students[0].is_pc === false);
    check('under its own party name', roster.class === 'The Crew' && other.campaignPartyLabel() === 'The Crew');
    const rel = await other.campaignFetch('roster.json');
    check('the same from the CLASS-1A pages, which ask for it relatively', rel.ok);

    for (const f of ['CAMPAIGN/campaigns.json', 'CAMPAIGN/villains.json', 'CAMPAIGN/enemies.json',
      '../CAMPAIGN/enemies.json', 'CLASS-1A/kibi_kankei.json', 'relationships.json', 'CAMPAIGN/loot.json']) {
      const res = await other.campaignFetch(f);
      let threw = false;
      try { await res.json(); } catch { threw = true; }
      check(`${f} is not part of another campaign`, !res.ok && res.status === 404 && threw);
    }
    check('and none of them was fetched from the repo at all', other.fetched.length === 0, other.fetched.join(', '));

    for (const f of C.CAMPAIGN_SHARED_FILES) {
      const res = await other.campaignFetch('CAMPAIGN/' + f);
      check(`${f} is rules every campaign shares, so it goes through`, res.ok);
    }
  }
  {
    const empty = fetching('?c=night-shift', null);
    const roster = await (await empty.campaignFetch('CLASS-1A/roster.json')).json();
    check('a campaign with no bundle yet has an empty roster, not an error', roster.students.length === 0);
    const nodb = fetching('?c=night-shift');
    check('and a page with no database says so rather than inventing one',
      (await nodb.campaignFetch('CLASS-1A/roster.json')).status === 503);
  }

  /* ── 8. a campaign with nobody in it yet still opens ── */
  for (const f of ['CLASS-1A/relationships.js', 'CLASS-1A/encounter.js']) {
    check(`${f} treats a missing bundle as an empty party in any campaign but the first`,
      /if \(!snap\.exists\) return isLegacyCampaignId\(\) \? null : campaignEmptyBundle\(\);/.test(read(f)));
  }
  check('the toolkit files new people under the campaign\'s party',
    /const CLASS_GROUP\s*= campaignPartyLabel\(\);/.test(read('CLASS-1A/relationships.js')));
  check('the Story page shows an empty library, not an error, in a campaign with no story',
    /let d = \{ campaigns: \[\] \};[\s\S]{0,300}if \(isLegacyCampaignId\(\)\) throw e;/.test(read('campaigns.js')));
  check('a grant in a new campaign makes the purse it needs, and only there',
    /if \(!invSnap\.exists && ADMIN_LEGACY\) \{ missing\.push\(file\); return; \}/.test(read('admin.js')));

  /* ── 9. the words on the page are the campaign's ── */
  {
    const other = fetching('?c=night-shift');
    const info = new Function('sandbox', `
      const { location, URLSearchParams, sessionStorage, localStorage } = sandbox;
      ${read('campaign.js')}
      return campaignInfo();
    `)({ location: { search: '?c=night-shift' }, URLSearchParams,
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      localStorage: { getItem: () => JSON.stringify([{ id: 'night-shift', data: { name: 'Night Shift', setting: 'Neo Osaka', party: 'The Crew' } }]) } });
    check('a page can name the campaign it is in, from the dashboard\'s copy of the registry',
      info.name === 'Night Shift' && info.setting === 'Neo Osaka' && info.party === 'The Crew' && other.campaignPartyLabel() === 'The Crew');
    const sheet = read('sheet.js');
    check('the printed sheet keeps the first campaign\'s line and uses any other\'s own',
      /if \(isLegacyCampaignId\(\)\) return 'U\.A\. High — Class 1-A';/.test(sheet) && /\$\{escHtml\(sheetCampaignLine\(\)\)\}/.test(sheet));
    const tk = read('CLASS-1A/relationships.js');
    check('the toolkit leaves the first campaign\'s wording alone and relabels any other',
      /function applyCampaignLabels\(\) \{\s*if \(isLegacyCampaignId\(\)\) return;/.test(tk) && /applyCampaignLabels\(\);/.test(tk));
    const pad = read('heropad.js');
    check('the Heropad reads a new campaign\'s quirks from its bundle, not repo files',
      /if \(!isLegacyCampaignId\(\)\) \{\s*const snap = await campaignDoc\(db, 'relationships-bundle'\)\.get\(\);/.test(pad));
    const visible = ['sheet.js', 'heropad.js', 'shop.js', 'characters.js', 'quirk-data.js']
      .filter(f => /['"`>][^'"`<\n]*Class 1-A[^'"`<\n]*['"`<]/.test(stripComments(read(f).replace(/'U\.A\. High — Class 1-A'/, ''))));
    check('no other page prints "Class 1-A" as fixed text', visible.length === 0, visible.join(', '));
  }

  console.log(failures ? `\n>>> campaign scope FAILED (${failures})` : '\n>>> campaign scope OK');
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error('FAIL — the campaign scope checks threw rather than reporting\n        ' + (e && e.stack || e));
  console.log('\n>>> campaign scope FAILED (threw)');
  process.exit(1);
});
