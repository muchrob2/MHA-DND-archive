// Which campaign this browser is in, and what the registry says about it.
// Loaded as a CLASSIC script, like every other page script here: the
// declarations below are globals on purpose, so index.js and admin.js can
// use them without a module loader. Node can require() it too (see the
// bottom), which is how scripts/build-hub.js checks its tool keys.
//
// ── The shape ──────────────────────────────────────────────────────────
// The site used to be one campaign. It is now a list of them, kept in the
// `games` collection (one document per campaign). The name `campaigns` was
// taken: mha-dnd/campaigns is the story text — The Shortlist, After Hours —
// which the dashboard now calls Story.
//
// The campaign that was here first is LEGACY_CAMPAIGN. It needs no document
// to exist: with an empty registry, or rules not yet deployed, or the
// network down, the site is exactly the one-campaign site it always was. If
// games/class-1a does exist, its fields override the defaults below, which
// is how the DM renames it or turns its tools off.
//
// Its data also stays where it always was (mha-dnd/*, characters,
// inventories). Only campaigns created after it are namespaced, so adding
// this layer moves none of the live game.

const LEGACY_CAMPAIGN_ID = 'class-1a';

const LEGACY_CAMPAIGN = Object.freeze({
  id: LEGACY_CAMPAIGN_ID,
  name: 'My Hero Academia',
  setting: 'U.A. High School',
  party: 'Class 1-A',
  icon: 'bolt',
  accent: 'gold',
  status: 'active',
  order: 0,
  tools: {},
});

/* Every tile on the dashboard that a campaign can switch off. The key is
   what build-hub.js stamps on the tile as data-tool, and what a campaign's
   `tools` map is keyed by: `tools.heat === false` hides the Heat tile. A
   missing key means on, so a tool added later appears in every existing
   campaign without anybody editing it. What's New is not here — it is the
   site's changelog, not a campaign's.

   `firstOnly`: the tool is the first campaign's written content rather
   than a tool — its loot table, its world and villains, the Byakko Heat
   track — all of it in repo files no other campaign has. Those tiles do
   not appear on any other campaign's dashboard whatever its switches say. */
const CAMPAIGN_TOOLS = [
  { key: 'table',      name: 'At the Table',  dm: false },
  { key: 'board',      name: 'Battle Board',  dm: false },
  { key: 'maps',       name: 'Maps',          dm: false },
  { key: 'lab',        name: 'The Lab',       dm: false },
  { key: 'roster',     name: 'Class roster',  dm: false },
  { key: 'heropad',    name: 'Heropad',       dm: false },
  { key: 'sheet',      name: 'Sheet',         dm: false },
  { key: 'shop',       name: 'Shop',          dm: false },
  { key: 'freetime',   name: 'Free Time',     dm: false },
  { key: 'heat',       name: 'Heat',          dm: false, firstOnly: true },
  { key: 'tonight',    name: 'Run Sheet',     dm: true },
  { key: 'encounter',  name: 'Encounter',     dm: true },
  { key: 'party',      name: 'Party',         dm: true },
  { key: 'loot',       name: 'Loot',          dm: true,  firstOnly: true },
  { key: 'story',      name: 'Story',         dm: true },
  { key: 'overview',   name: 'Overview',      dm: true,  firstOnly: true },
  { key: 'characters', name: 'Characters',    dm: true },
  { key: 'sessionlog', name: 'Session Log',   dm: true },
  { key: 'rules',      name: 'Rules',         dm: false },
  { key: 'handbook',   name: 'MHA5e PDFs',    dm: false },
];

/* A campaign's card icon. A fixed set rather than a typed emoji: the
   dashboard holds itself to one line-icon style (verify-dashboard.js
   refuses emoji outright), and a DM-typed glyph would be the one thing on
   the page at a different weight. Same 24px box and stroke as the tiles. */
const CAMPAIGN_ICONS = {
  bolt:    '<path d="M13 2 4 14h6l-1 8 9-12h-6z"/>',
  swords:  '<path d="M5 3 3 5l8.5 8.5M19 3l2 2-8.5 8.5"/><path d="M3 19l4-4M21 19l-4-4M14 14l5 5-2 2-5-5"/><path d="M10 14l-5 5 2 2 5-5"/>',
  shield:  '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6z"/>',
  crown:   '<path d="M3.5 18h17M4 8l4 4 4-7 4 7 4-4-1.5 10h-13z"/>',
  skull:   '<path d="M12 3a7.5 7.5 0 0 0-4.5 13.5V20h9v-3.5A7.5 7.5 0 0 0 12 3z"/><circle cx="9.3" cy="11" r="1.6"/><circle cx="14.7" cy="11" r="1.6"/><path d="M10.5 20v-2.5M13.5 20v-2.5"/>',
  flame:   '<path d="M12 2.5s5.5 4.3 5.5 9.5a5.5 5.5 0 0 1-11 0C6.5 9 9 7 9 7s-.5 2.5 1 3.5c0-3.5 2-6.5 2-8z"/>',
  map:     '<path d="M9 3 3 5.5v15L9 18l6 3 6-2.5v-15L15 6z"/><path d="M9 3v15M15 6v15"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.2 8.8 13.4 13.4 8.8 15.2l1.8-4.6z"/>',
  book:    '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H10a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H5.5A1.5 1.5 0 0 1 4 15.5z"/><path d="M20 4.5A1.5 1.5 0 0 0 18.5 3H14a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h4.5A1.5 1.5 0 0 0 20 15.5z"/>',
  gem:     '<path d="M6 3h12l3 6-9 12L3 9z"/><path d="M3 9h18M9 3l3 18M15 3l-3 18"/>',
  moon:    '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
  tower:   '<path d="M6 21V9l-1.5-1.5V3h3v2h2V3h5v2h2V3h3v4.5L18 9v12z"/><path d="M10 21v-4a2 2 0 0 1 4 0v4"/>',
};

const CAMPAIGN_ACCENTS = ['gold', 'purple', 'teal', 'crimson', 'blue', 'green', 'amber'];

// draft: the DM can see it, players cannot yet. archived: finished; the DM
// can still open it from the folded list under the grid.
const CAMPAIGN_STATUSES = ['active', 'draft', 'archived'];

function campaignIconSvg(name, cls) {
  const body = CAMPAIGN_ICONS[name] || CAMPAIGN_ICONS.bolt;
  return `<svg class="${cls || 'campaign-icon'}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}

/* Turns whatever came out of the database into a campaign this code can
   trust. Every field is checked against its allowed set, because the
   picker renders these straight into the page and a document is only as
   tidy as the last hand that edited it. */
function normalizeCampaign(id, raw) {
  const base = id === LEGACY_CAMPAIGN_ID ? LEGACY_CAMPAIGN : {};
  const src = raw && typeof raw === 'object' ? raw : {};
  const str = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim() : fallback);
  const tools = {};
  const rawTools = src.tools && typeof src.tools === 'object' ? src.tools : {};
  for (const t of CAMPAIGN_TOOLS) if (rawTools[t.key] === false) tools[t.key] = false;
  return {
    id,
    legacy: id === LEGACY_CAMPAIGN_ID,
    name: str(src.name, base.name || 'Untitled campaign'),
    setting: str(src.setting, base.setting || ''),
    party: str(src.party, base.party || 'The Party'),
    icon: CAMPAIGN_ICONS[src.icon] ? src.icon : (base.icon || 'book'),
    accent: CAMPAIGN_ACCENTS.includes(src.accent) ? src.accent : (base.accent || 'blue'),
    status: CAMPAIGN_STATUSES.includes(src.status) ? src.status : (base.status || 'draft'),
    order: Number.isFinite(Number(src.order)) && src.order !== '' && src.order != null
      ? Number(src.order) : (base.order != null ? base.order : 100),
    tools,
  };
}

/* The registry is the documents plus the legacy campaign, whether or not it
   has a document of its own, in the DM's order. */
function buildCampaignRegistry(docs) {
  const byId = new Map();
  for (const d of docs || []) {
    if (d && typeof d.id === 'string' && /^[a-z0-9-]{1,64}$/.test(d.id)) {
      byId.set(d.id, normalizeCampaign(d.id, d.data));
    }
  }
  if (!byId.has(LEGACY_CAMPAIGN_ID)) byId.set(LEGACY_CAMPAIGN_ID, normalizeCampaign(LEGACY_CAMPAIGN_ID, null));
  return [...byId.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

// What a given role may open. A player sees what is running; the DM sees
// drafts too, and archived campaigns separately.
function campaignVisibleTo(c, role) {
  if (!c) return false;
  if (role === 'dm') return true;
  return c.status === 'active';
}

function campaignToolOn(c, key) {
  return !(c && c.tools && c.tools[key] === false);
}

// Whether a tile shows on this campaign's dashboard at all.
function campaignToolAvailable(c, key) {
  const t = CAMPAIGN_TOOLS.find(x => x.key === key);
  if (!t) return false;
  if (t.firstOnly && !(c && c.legacy)) return false;
  return campaignToolOn(c, key);
}

/* The selected campaign: the URL first, so a link or bookmark lands where
   it was made, then this tab's memory. sessionStorage, like the role, so a
   shared laptop does not open in last night's campaign for the next
   person. Storage is wrapped because a locked-down browser throws on it. */
const CAMPAIGN_KEY = 'mha-campaign';

function campaignIdFromUrl() {
  try {
    const id = new URLSearchParams(location.search).get('c');
    return id && /^[a-z0-9-]{1,64}$/.test(id) ? id : null;
  } catch { return null; }
}

function readSelectedCampaignId() {
  const fromUrl = campaignIdFromUrl();
  if (fromUrl) return fromUrl;
  try { return sessionStorage.getItem(CAMPAIGN_KEY) || null; } catch { return null; }
}

function rememberCampaignId(id) {
  try {
    if (id) sessionStorage.setItem(CAMPAIGN_KEY, id);
    else sessionStorage.removeItem(CAMPAIGN_KEY);
  } catch {}
}

/* A page opened with ?c= keeps it for the rest of the tab, so following an
   in-page link that does not carry it (Run Sheet → Story, the back arrow)
   stays in the same campaign. */
(function keepCampaignFromUrl() {
  const id = campaignIdFromUrl();
  if (id) rememberCampaignId(id);
})();

/* ── Where a campaign's data lives ───────────────────────────────────────
   Every page reads and writes through these four, never through a path of
   its own (scripts/verify-campaign-scope.js holds them to it).

     first campaign      mha-dnd/{name}      characters/{id}      inventories/{file}
     any other           games/{id}/state/{name}
                                             games/{id}/characters/{id}
                                             games/{id}/inventories/{file}

   With nothing selected — a bookmark from before campaigns, a page opened
   in a fresh tab — it is the first campaign, which is what every page did
   before this file existed. */
function currentCampaignId() {
  return readSelectedCampaignId() || LEGACY_CAMPAIGN_ID;
}

function isLegacyCampaignId(id) {
  return (id || currentCampaignId()) === LEGACY_CAMPAIGN_ID;
}

function campaignDoc(db, name) {
  const id = currentCampaignId();
  return id === LEGACY_CAMPAIGN_ID
    ? db.collection('mha-dnd').doc(name)
    : db.collection('games').doc(id).collection('state').doc(name);
}

const CAMPAIGN_COLLECTIONS = ['characters', 'inventories'];
function campaignCollection(db, name) {
  if (!CAMPAIGN_COLLECTIONS.includes(name)) throw new Error('not a campaign collection: ' + name);
  const id = currentCampaignId();
  return id === LEGACY_CAMPAIGN_ID
    ? db.collection(name)
    : db.collection('games').doc(id).collection(name);
}

// The same document over REST, for the pages that load no Firebase SDK.
const FIRESTORE_REST_ROOT = 'https://firestore.googleapis.com/v1/projects/mha-dnd-archive/databases/(default)/documents/';
function campaignRestDocUrl(name, id) {
  const c = id || currentCampaignId();
  return FIRESTORE_REST_ROOT + (c === LEGACY_CAMPAIGN_ID
    ? 'mha-dnd/' + name
    : 'games/' + encodeURIComponent(c) + '/state/' + name);
}

/* Who may edit what, in this campaign. The first campaign's assignments
   are the top-level fields every user document already has; a later
   campaign's sit under campaigns.{id}, and having that key at all is what
   makes somebody one of its players (firestore.rules reads the same). */
function campaignAssignments(userData, id) {
  const c = id || currentCampaignId();
  const d = userData || {};
  const src = c === LEGACY_CAMPAIGN_ID ? d : ((d.campaigns || {})[c] || null);
  return {
    member: c === LEGACY_CAMPAIGN_ID ? true : !!src,
    editableCharacterIds: (src && Array.isArray(src.editableCharacterIds)) ? src.editableCharacterIds : [],
    editableCharacterFiles: (src && Array.isArray(src.editableCharacterFiles)) ? src.editableCharacterFiles : [],
  };
}

/* ── The repo's files, per campaign ──────────────────────────────────────
   Pages used to fetch the first campaign's content straight out of the
   repo: CLASS-1A/roster.json for the party, a JSON file per student, and
   CAMPAIGN/* for the story, the cast, the loot and the enemies. Those are
   that campaign's, not the site's, and a new campaign reading them would
   be handed Class 1-A.

   campaignFetch() is fetch() for those files:

     first campaign   exactly fetch(), so nothing about it changes.
     any other        roster.json is answered from the campaign's own
                      character bundle (below); the rules files every
                      campaign shares go through; everything else is a 404,
                      which every caller already treats as "no such file".

   A page that fetches a repo file through anything else is caught by
   scripts/verify-campaign-scope.js. */
const CAMPAIGN_SHARED_FILES = ['shop-catalog.json', 'compendium.json', 'board-maps.json'];

function campaignResponse(body, status) {
  const ok = status === 200;
  return {
    ok, status,
    json: () => (ok ? Promise.resolve(JSON.parse(JSON.stringify(body)))
      : Promise.reject(new Error('not part of this campaign'))),
  };
}

function campaignFileName(url) {
  return String(url || '').split(/[?#]/)[0].split('/').pop();
}

/* A campaign after the first has no roster file. Its party is whoever has
   been added in the class toolkit, which writes them into the campaign's
   relationships-bundle with a number, a name and a group — so the roster
   every page asks for is read back out of that. Same shape as roster.json. */
function campaignRosterFromCharacters(characters, party) {
  const students = Object.entries(characters || {})
    .filter(([, c]) => c && c.name && Number.isFinite(Number(c._roster_id)))
    .map(([file, c]) => ({
      id: Number(c._roster_id), name: String(c.name), quirk: c.quirk || '',
      is_pc: !!c.is_pc, file, group: c._group || '',
    }))
    .sort((a, b) => a.id - b.id);
  return { class: party || campaignPartyLabel(), students };
}

async function campaignRoster() {
  const db = typeof fbDb !== 'undefined' ? fbDb : null;
  if (!db) throw new Error('no database on this page');
  const snap = await campaignDoc(db, 'relationships-bundle').get();
  const characters = (snap.exists && snap.data() && snap.data().characters) || {};
  return campaignRosterFromCharacters(characters);
}

async function campaignFetch(url, opts) {
  if (isLegacyCampaignId()) return fetch(url, opts);
  const name = campaignFileName(url);
  if (CAMPAIGN_SHARED_FILES.includes(name)) return fetch(url, opts);
  if (name === 'roster.json') {
    try { return campaignResponse(await campaignRoster(), 200); }
    catch { return campaignResponse(null, 503); }
  }
  return campaignResponse(null, 404);
}

/* The party's name in this campaign — "Class 1-A" for the first, and
   whatever the DM called it for any other. Read from the registry copy
   the dashboard keeps, since pages other than the dashboard never load
   the registry themselves. */
function campaignInfo() {
  const id = currentCampaignId();
  try {
    const docs = JSON.parse(localStorage.getItem('mha-campaign-registry') || '[]');
    const c = buildCampaignRegistry(docs).find(x => x.id === id);
    if (c) return c;
  } catch {}
  return normalizeCampaign(id, id === LEGACY_CAMPAIGN_ID ? null : { party: 'The Party', name: 'This campaign' });
}

/* For the first campaign this is always "Class 1-A", even if the DM has
   renamed its party on the dashboard: the toolkit stores it on every
   character as their category (CLASS_GROUP), so it is data, not a label.
   Use campaignInfo() for words on a page. */
function campaignPartyLabel() {
  if (isLegacyCampaignId()) return LEGACY_CAMPAIGN.party;
  return campaignInfo().party;
}

/* An empty character bundle, for a campaign that has none yet. The first
   campaign falls back to the repo's files when its bundle is missing; any
   other has no files to fall back to, so it starts from nothing and the
   first save creates the document. */
function campaignEmptyBundle() {
  return { version: 1, characters: {}, relationships: {} };
}

// A new campaign's id: readable, and safe in a Firestore path and a URL.
function campaignSlug(name) {
  const base = String(name || 'campaign').toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'campaign';
  return base + '-' + Math.random().toString(36).slice(2, 6);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    LEGACY_CAMPAIGN_ID, LEGACY_CAMPAIGN, CAMPAIGN_TOOLS, CAMPAIGN_ICONS,
    CAMPAIGN_ACCENTS, CAMPAIGN_STATUSES, normalizeCampaign, buildCampaignRegistry,
    campaignVisibleTo, campaignToolOn, campaignSlug, campaignIconSvg,
    currentCampaignId, isLegacyCampaignId, campaignDoc, campaignCollection,
    campaignRestDocUrl, campaignAssignments, CAMPAIGN_COLLECTIONS,
    campaignFetch, campaignRosterFromCharacters, campaignToolAvailable, campaignInfo, campaignEmptyBundle, campaignPartyLabel,
    CAMPAIGN_SHARED_FILES,
  };
}
