#!/usr/bin/env node
/* Turn the Byakko and Underground encounter presets into characters on the
 * Characters tab.
 *
 * Why this exists: PR #126 added 30 presets to CAMPAIGN/enemies.json, but
 * characters.js never fetches that file — it reads roster.json, class1b.json,
 * teachers.json, villains.json and npcs.json. So the whole Byakko gang and the
 * three Underground societies exist as stat blocks the encounter builder can
 * use and as prose in the campaign, and as nothing at all on the Characters
 * tab. This copies them across into villains.json, whose `factions` array is
 * already the shape this cast has.
 *
 * The two files describe the same people for different purposes, so the
 * mapping is not field-for-field:
 *   - showDetail() in characters.js renders quirk_mechanics, not stat_block,
 *     so each preset's attacks and traits become quirk_mechanics.abilities
 *     (the shape npcs.json already uses). stat_block is still written, for
 *     the data's own sake.
 *   - a trait beginning "WEAKNESS" becomes quirk_mechanics.weakness and
 *     dm_notes.weakness_to_exploit rather than another ability row.
 *   - `tactics` becomes dm_notes.combat_role.
 *   - the preset `description` is a character sketch, so it becomes
 *     `personality`.
 * Nothing is invented: every string written here comes from enemies.json or,
 * for the four faction blurbs, from the campaign text itself.
 *
 * Names are split into name/alias/role by hand in CAST below rather than by a
 * parser — the 30 source names have at least six different shapes ("Kuze
 * Asagi, the Azure Corner", "Kegare, Grade One — \"the Roll Call\"",
 * "Hōshō Kaito & PAPER PLANES (Envoy-bearer)"), and a parser that got one
 * wrong would put a mangled name on the live site.
 *
 * Usage:
 *   node scripts/import-underground-cast.js            # dry run
 *   node scripts/import-underground-cast.js --write    # rewrite villains.json
 */

const fs = require('fs');
const path = require('path');

const doWrite = process.argv.includes('--write');
const CAMPAIGN = path.join(__dirname, '..', 'CAMPAIGN');

// Faction blurbs are quoted from the-shortlist-after-hours in campaigns.json.
const FACTIONS = [
  {
    id: 'byakko',
    name: 'Byakko',
    description: 'A street gang that runs the backstreets of west Tokyo and ranks its members by who beat whom. The more the class tangle with them, the stronger the people who come next.',
    structure: 'Ranked by who beat whom: Stray (unranked), Claw (one stripe), Fang (two stripes), Stripe (three stripes). Above them the Four Corners hold the compass points, and above all of them the White Tiger.',
    public_awareness: 'Known locally as a street gang. The Heat track measures how much attention the class have drawn to themselves.',
    tier_introduced: 1,
    colour: '#E8E8E8',
    members: ['byakko_stray', 'byakko_claw', 'byakko_fang', 'byakko_stripe',
      'byakko_hazama', 'byakko_okita', 'byakko_domeki', 'byakko_saeki', 'byakko_ibuki', 'byakko_tsuru',
      'byakko_kuze', 'byakko_hojo', 'byakko_genda', 'byakko_koga', 'byakko_hakuro',
      // the middle ranks, from "Byakko — the middle ranks, and who holds what"
      'byakko_nagira_pylon', 'byakko_tobe_tally', 'byakko_okawachi_dropkick',
      'byakko_murase_nettle', 'byakko_yanagi_halfstep', 'byakko_imai_sandbag',
      'byakko_kono_hinge', 'byakko_fukami_ladder', 'byakko_sawaguchi_quiet', 'byakko_amano_footnote'],
  },
  {
    id: 'scarlet-legion',
    name: 'Scarlet Legion',
    description: 'Vampires, in the Hellsing tradition: old, aristocratic, military, and appalling. They came to Japan with the foreign legations in 1868, and they run a members’ club in Ginza, a private clinic in Minato and the night shipping at Kurogane Wharf. They feed on people nobody misses, which lately has meant Byakko.',
    structure: 'Thralls and legionaries under Centurions, with the Legate above them all.',
    public_awareness: 'None. On paper they are old-money foreigners with no quirks.',
    tier_introduced: 3,
    colour: '#B3202C',
    members: ['legion_thrall', 'legion_legionary', 'legion_mina', 'legion_grau', 'legion_akabane',
      // the rest of the order
      'legion_oda', 'legion_tokumaru', 'legion_makise', 'legion_hisakawa', 'legion_takeda_isami'],
  },
  {
    id: 'astral-court',
    name: 'Astral Court',
    description: 'A court of sun-priests older than the shogunate, who practise Sunbreath: a breathing art that carries sunlight through the blood. Its masters wake a second self called an Envoy, a figure that stands beside them and does one impossible thing. They are the Legion’s oldest enemy.',
    structure: 'Initiates beneath Envoy-bearers, with Elders above them.',
    public_awareness: 'None. They are registered Quirkless and proud of it, and one of them teaches English at U.A.',
    tier_introduced: 3,
    colour: '#E8A020',
    members: ['court_initiate', 'court_kaito', 'court_hinata', 'court_saotome',
      // one at every rung
      'court_shiba', 'court_tomioka', 'court_fuse', 'court_kanzaki', 'court_arimura', 'court_umezawa'],
  },
  {
    id: 'kuroshiki',
    name: 'Kuroshiki',
    description: 'The black rite. Old families who pass down inherited techniques fuelled by Sumi, the ink of dread turned against itself, and use them to exorcise Kegare — things born out of human fear, invisible to everybody else. A city that has spent a year afraid of Case 9 is full of Kegare, and the Kuroshiki are badly overstretched.',
    structure: 'Sorcerers ranked by grade, trained at the Kurama Rite School above Hachiōji. Filed here alongside the Kegare they exist to exorcise.',
    public_awareness: 'None. They hide their work behind Veils that cameras cannot see through, and on the registry sorcerers are Quirkless or claim small, dull quirks.',
    tier_introduced: 3,
    colour: '#2E2A33',
    members: ['kuro_tsubaki', 'kuro_ichiro', 'kuro_shirasagi', 'kegare_grade4', 'kegare_grade2', 'kegare_rollcall',
      // the three houses, name by name
      'kuro_otomo', 'kuro_hiba', 'kuro_akitsu', 'kuro_fuyuki', 'kuro_nunome', 'kuro_mibu_kanae', 'kuro_tachibana'],
  },
  {
    id: 'the-ledger',
    name: 'The Ledger',
    description: 'A department. It has collected the dead of this city since the Heian court first wrote a date next to a name, and it does the work the way any department does: in rounds, on a schedule, with forms, in black uniforms, politely. Its establishment was set at four hundred wardens in 1869 and has never been revised, so the city is in arrears — and a thing left uncollected goes wrong.',
    structure: 'Runner, Clerk, Hand, Desk — one of the Thirteen — and the First Desk, who holds the book everybody is in. Filed here alongside the Arrears they exist to collect.',
    public_awareness: 'None, and no concealment either. Everybody has seen them: they wear black, they are courteous, and they turn up at accidents. Cameras record a warden as a smudge, and anybody who can see one clearly is assumed to have a perception quirk and is written down as having one.',
    tier_introduced: 3,
    colour: '#1F2430',
    members: ['ledger_hibino_asa', 'ledger_omae', 'ledger_nasu', 'ledger_kajiura', 'ledger_muto',
      'ledger_kuribayashi', 'ledger_shirouzu_genbei', 'ledger_tono_first_desk',
      'ledger_arrear_month', 'ledger_arrear_year', 'ledger_arrear_mihara',
      'ledger_arrear_barrier', 'ledger_arrear_century'],
  },
  {
    id: 'tsukebarai',
    name: 'Tsukebarai',
    description: 'A teahouse four streets behind the Yanaka cemetery that will sell you anything and will not take money for it. A customer asks for something in their own words, the House names a price once, and the price is always something the customer already has. A tab has no date on it, which is the whole quarrel with the Ledger.',
    structure: 'Guest, Debtor, Part-time, Keeper, and the Proprietress, of whom there has only ever been one. Nobody here fights the class.',
    public_awareness: 'Total, and it has never mattered. It is a registered business with a food hygiene certificate in a frame by the till, a listing in the ward tourism leaflet and three reviews online, all four stars, all about the warabimochi.',
    tier_introduced: 3,
    colour: '#7A5C3E',
    members: ['tsuke_kisaragi_towa', 'tsuke_endo_kunie', 'tsuke_utsugi_nao', 'tsuke_munakata_haru',
      'tsuke_shiga_momoka', 'tsuke_sekine_fumi', 'tsuke_oba_kensuke', 'tsuke_ito_nanako',
      'tsuke_kurihara_tatsu', 'tsuke_tachikawa_sumire', 'tsuke_the_cat'],
  },
];

// preset id -> how the name splits, and what the character is.
const CAST = {
  byakko_stray:    { name: 'Byakko Stray',          role: 'Byakko — unranked' },
  byakko_claw:     { name: 'Byakko Claw',           role: 'Byakko — one stripe' },
  byakko_fang:     { name: 'Byakko Fang',           role: 'Byakko — two stripes' },
  byakko_stripe:   { name: 'Byakko Stripe',         role: 'Byakko — three stripes' },
  byakko_hazama:   { name: 'Hazama Ritsu',          alias: 'Ricochet',             role: 'Byakko — Claw (one stripe)' },
  byakko_okita:    { name: 'Kei & Rei Okita',       alias: 'the Echo Twins',       role: 'Byakko — Claws (one stripe)' },
  byakko_domeki:   { name: 'Dōmeki Daigo',     alias: 'Brick',                role: 'Byakko — Fang (two stripes)' },
  byakko_saeki:    { name: 'Saeki Momo',            alias: 'Hairpin',              role: 'Byakko — Fang (two stripes)' },
  byakko_ibuki:    { name: 'Ibuki Kōsuke',     alias: 'Three-Stripe Kō', role: 'Byakko — Stripe (three stripes)' },
  byakko_tsuru:    { name: 'Tsuruoka Fusae',        alias: 'Madame Tsuru',         role: 'Byakko — Stripe (three stripes)' },
  byakko_kuze:     { name: 'Kuze Asagi',            alias: 'the Azure Corner',     role: 'Byakko — one of the Four Corners' },
  byakko_hojo:     { name: 'Hōjō Akane',  alias: 'the Vermilion Corner', role: 'Byakko — one of the Four Corners' },
  byakko_genda:    { name: 'Genda Tetsuo',          alias: 'the Black Corner',     role: 'Byakko — one of the Four Corners' },
  byakko_koga:     { name: 'Kōga Rin',         alias: 'the Yellow Corner',    role: 'Byakko — one of the Four Corners' },
  byakko_hakuro:   { name: 'Hakuro Mitsuki',        alias: 'the White Tiger',      role: 'Byakko — the gang’s apex' },

  legion_thrall:    { name: 'Legion Thrall',                role: 'Scarlet Legion — thrall' },
  legion_legionary: { name: 'Legionary',                    role: 'Scarlet Legion — rank and file' },
  legion_mina:      { name: 'Mina Toda',                    role: 'Scarlet Legion — Centurion' },
  legion_grau:      { name: 'Captain Grau',                 role: 'Scarlet Legion — Centurion' },
  legion_akabane:   { name: 'Lady Akabane Seraphine',       role: 'Scarlet Legion — Legate' },

  court_initiate:  { name: 'Daybreak Initiate',             role: 'Astral Court — initiate' },
  court_kaito:     { name: 'Hōshō Kaito & PAPER PLANES', role: 'Astral Court — Envoy-bearer' },
  court_hinata:    { name: 'Grandmother Hinata Sae',        role: 'Astral Court — Elder' },
  court_saotome:   { name: 'Saotome Shin & BAD MOON',       alias: 'the Arrowhead Thief', role: 'Astral Court' },

  kuro_tsubaki:    { name: 'Mibu Tsubaki',    role: 'Kuroshiki sorcerer — Grade Two' },
  kuro_ichiro:     { name: 'Kagura Ichirō', role: 'Kuroshiki sorcerer — Grade Two' },
  kuro_shirasagi:  { name: 'Shirasagi Rei',   role: 'Kuroshiki sorcerer — unranked' },
  kegare_grade4:   { name: 'Kegare, Grade Four', role: 'Kegare — a thing born out of human fear' },
  kegare_grade2:   { name: 'Kegare, Grade Two',  role: 'Kegare — a thing born out of human fear' },
  kegare_rollcall: { name: 'Kegare, Grade One',  alias: 'the Roll Call', role: 'Kegare — a thing born out of human fear' },

  // ── Byakko's middle ranks ────────────────────────────────────────────────
  byakko_nagira_pylon:      { name: 'Nagira Sou',       alias: 'Pylon',     role: 'Byakko — Claw (one stripe)' },
  byakko_tobe_tally:        { name: 'Tobe Miyu',        alias: 'Tally',     role: 'Byakko — Claw (one stripe), and keeps the books' },
  byakko_okawachi_dropkick: { name: 'Ōkawachi Jin',     alias: 'Dropkick',  role: 'Byakko — Claw (one stripe)' },
  byakko_murase_nettle:     { name: 'Murase Kotoha',    alias: 'Nettle',    role: 'Byakko — Fang (two stripes)' },
  byakko_yanagi_halfstep:   { name: 'Yanagi Daichi',    alias: 'Half-Step', role: 'Byakko — Fang (two stripes), and teaches the Claws' },
  byakko_imai_sandbag:      { name: 'Imai Tatsuhiko',   alias: 'Sandbag',   role: 'Byakko — Fang (two stripes), and runs the betting book' },
  byakko_kono_hinge:        { name: 'Kōno Sae',         alias: 'Hinge',     role: 'Byakko — Stripe (three stripes), and holds the chop shop' },
  byakko_fukami_ladder:     { name: 'Fukami Ryōta',     alias: 'Ladder',    role: 'Byakko — Stripe (three stripes), and recruits' },
  byakko_sawaguchi_quiet:   { name: 'Sawaguchi Hidemi', alias: 'Quiet',     role: 'Byakko — Stripe (three stripes), and patches everybody up' },
  byakko_amano_footnote:    { name: 'Amano Keita',      alias: 'Footnote',  role: 'Byakko — four stripes, which is not a rank' },

  // ── the rest of the Scarlet Legion ──────────────────────────────────────
  legion_oda:          { name: 'Marguerite Oda', role: 'Scarlet Legion — Tribune' },
  legion_tokumaru:     { name: 'Tokumaru Shō',   role: 'Scarlet Legion — Legionary, feeding without leave' },
  legion_makise:       { name: 'Makise Tōru',    alias: 'Two-Stripe Makise', role: 'Scarlet Legion — Legionary, recruited out of Byakko' },
  legion_hisakawa:     { name: 'Hisakawa Tae',   role: 'Scarlet Legion — solicitor, and alive' },
  legion_takeda_isami: { name: 'Takeda Isami',   role: 'Scarlet Legion — a Thrall with a name' },

  // ── the rest of the Astral Court ────────────────────────────────────────
  court_shiba:    { name: 'Shiba Tomoya',  role: 'Astral Court — Daybreak initiate' },
  court_tomioka:  { name: 'Tomioka Aoi',   role: 'Astral Court — Morning Courtier' },
  court_fuse:     { name: 'Fuse Shizuka',  role: 'Astral Court — Morning, and Keeper of the Six' },
  court_kanzaki:  { name: 'Kanzaki Ruri & NIGHT NURSE', role: 'Astral Court — Noon, Envoy-bearer' },
  court_arimura:  { name: 'Arimura Ken & LAST TRAIN',   role: 'Astral Court — Noon, Envoy-bearer' },
  court_umezawa:  { name: 'Umezawa Gin',   role: 'Astral Court — Zenith' },

  // ── the three Kuroshiki houses ──────────────────────────────────────────
  kuro_otomo:      { name: 'Ōtomo Setsu',    role: 'Kuroshiki sorcerer — Grade Three, the one who sees' },
  kuro_hiba:       { name: 'Hiba Masayuki',  role: 'Kuroshiki sorcerer — Grade Three, the one who cuts' },
  kuro_akitsu:     { name: 'Akitsu Nami',    role: 'Kuroshiki sorcerer — Grade Three, Reverse Ink' },
  kuro_fuyuki:     { name: 'Fuyuki Ran',     role: 'Kuroshiki sorcerer — Grade Two, eleven years into a Pact' },
  kuro_nunome:     { name: 'Nunome Hoshi',   role: 'Kuroshiki student — Grade Four' },
  kuro_mibu_kanae: { name: 'Mibu Kanae',     role: 'Kuroshiki — head of the Mibu house, Grade One' },
  kuro_tachibana:  { name: 'Tachibana Gen',  role: 'Kuroshiki — headmaster of the Kurama Rite School, Grade One' },

  // ── the Ledger ──────────────────────────────────────────────────────────
  ledger_hibino_asa:      { name: 'Hibino Asa',        role: 'The Ledger — Runner of the Ninth Round' },
  ledger_omae:            { name: 'Ōmae Toshi',        role: 'The Ledger — Clerk of the Third Round' },
  ledger_nasu:            { name: 'Nasu Koharu',       role: 'The Ledger — Clerk, six weeks in post' },
  ledger_kajiura:         { name: 'Kajiura',           role: 'The Ledger — Hand of the Fourth Desk' },
  ledger_muto:            { name: 'Mutō Rika',         role: 'The Ledger — Hand of the Eleventh Desk' },
  ledger_kuribayashi:     { name: 'Kuribayashi Ayame', role: 'The Ledger — the Ninth Desk' },
  ledger_shirouzu_genbei: { name: 'Shirouzu Genbei',   role: 'The Ledger — struck off in 1954' },
  ledger_tono_first_desk: { name: 'Tōno Shigemori',    role: 'The Ledger — the First Desk' },
  ledger_arrear_month:    { name: 'Arrear, One Month Overdue',    role: 'An Arrear — a soul that was not collected on time' },
  ledger_arrear_year:     { name: 'Arrear, One Year Overdue',     role: 'An Arrear — a soul that was not collected on time' },
  ledger_arrear_mihara:   { name: 'Mihara Sachiko',    role: 'An Arrear — nine years overdue, and a name' },
  ledger_arrear_barrier:  { name: 'Arrear, Nine Months Overdue',  alias: 'the one under the barrier', role: 'An Arrear — and a Kegare, which is why nobody has dealt with it' },
  ledger_arrear_century:  { name: 'Arrear, A Century Overdue',    role: 'An Arrear — a soul that was not collected on time' },

  // ── Tsukebarai ──────────────────────────────────────────────────────────
  tsuke_kisaragi_towa:    { name: 'Kisaragi Towa',  role: 'Tsukebarai — the Proprietress' },
  tsuke_endo_kunie:       { name: 'Endō Kunie',     role: 'Tsukebarai — Keeper, appraisals' },
  tsuke_utsugi_nao:       { name: 'Utsugi Nao',     role: 'Tsukebarai — Keeper, collections' },
  tsuke_munakata_haru:    { name: 'Munakata Haru',  role: 'Tsukebarai — part-time, Thursdays and Sundays' },
  tsuke_shiga_momoka:     { name: 'Shiga Momoka',   role: 'Tsukebarai — part-time, Tuesdays' },
  tsuke_sekine_fumi:      { name: 'Sekine Fumi',    role: 'Tsukebarai — a regular, and owes nothing' },
  tsuke_oba_kensuke:      { name: 'Ōba Kensuke',    role: 'Tsukebarai — a debtor who will not pay' },
  tsuke_ito_nanako:       { name: 'Itō Nanako',     role: 'Tsukebarai — a Guest, aged eleven' },
  tsuke_kurihara_tatsu:   { name: 'Kurihara Tatsu', role: 'Tsukebarai — deliveries, and has never been inside' },
  tsuke_tachikawa_sumire: { name: 'Tachikawa Sumire', role: 'Tsukebarai — a ranked Pro Hero with a tab' },
  tsuke_the_cat:          { name: 'The cat that is not a cat', role: 'Tsukebarai — it counts the customers' },
};

const TAG = 'After Hours';

// "POUNCE — if she moves 20 ft straight…" -> { name, description }
function splitTrait(t) {
  const i = t.indexOf(' — ');
  if (i === -1) return { name: t.replace(/\.$/, ''), description: '' };
  return { name: t.slice(0, i).trim(), description: t.slice(i + 3).trim() };
}

function toCharacter(preset, spec) {
  const traits = preset.traits || [];
  // Both "WEAKNESS —" and "WEAKNESSES —" appear in the presets.
  const weaknessTrait = traits.find(t => /^WEAKNESS(ES)?\b/i.test(t));
  const weakness = weaknessTrait ? splitTrait(weaknessTrait).description : '';

  const abilities = [
    ...(preset.attacks || []).map(a => ({
      name: a.name,
      type: 'Action',
      ...(a.to_hit ? { attackBonus: a.to_hit } : {}),
      ...(a.damage ? { damage: a.damage } : {}),
      ...(a.range ? { range: a.range } : {}),
      description: a.notes || '',
    })),
    ...traits.filter(t => t !== weaknessTrait).map(t => {
      const { name, description } = splitTrait(t);
      return { name, type: 'Trait', description };
    }),
  ];

  const out = {
    name: spec.name,
    ...(spec.alias ? { alias: spec.alias } : {}),
    role: spec.role,
    quirk_mechanics: {
      source: `Encounter preset — ${preset.id}`,
      ...(weakness ? { weakness } : {}),
      abilities,
    },
    stat_block: {
      CR: preset.cr,
      tier: preset.tier,
      HP: preset.hp,
      AC: preset.ac,
      speed: preset.speed,
      ...(preset.ability_scores || {}),
      quirk_save_DC: preset.quirk_save_dc,
    },
    campaign_appearances: ['The Shortlist: After Hours'],
    tags: [TAG],
  };
  if (preset.description) out.personality = preset.description;

  const dm = {};
  if (preset.tactics) dm.combat_role = preset.tactics;
  if (weakness) dm.weakness_to_exploit = weakness;
  if (Object.keys(dm).length) out.dm_notes = dm;

  return out;
}

(async () => {
  const enemiesPath = path.join(CAMPAIGN, 'enemies.json');
  const villainsPath = path.join(CAMPAIGN, 'villains.json');
  const enemies = JSON.parse(fs.readFileSync(enemiesPath, 'utf8')).enemies || [];
  const villains = JSON.parse(fs.readFileSync(villainsPath, 'utf8'));

  const byId = new Map(enemies.map(e => [e.id, e]));

  // Every id named above must still exist, and every Byakko/Underground preset
  // must be accounted for — a preset added later would otherwise be missed in
  // silence.
  const claimed = new Set(FACTIONS.flatMap(f => f.members));
  for (const id of claimed) {
    if (!byId.has(id)) throw new Error(`no preset with id "${id}" in enemies.json`);
    if (!CAST[id]) throw new Error(`id "${id}" is in a faction but missing from CAST`);
  }
  const inScope = enemies.filter(e => e.category === 'Byakko' || e.category === 'Underground');
  for (const e of inScope) {
    if (!claimed.has(e.id)) throw new Error(`preset "${e.id}" (${e.category}) is not assigned to any faction`);
  }
  if (claimed.size !== inScope.length) throw new Error(`faction membership covers ${claimed.size} presets but ${inScope.length} are in scope`);

  /* RECONCILE, rather than append. This script ran once, for PR #126, and was
     written to add four factions that did not exist yet: it refused outright if
     a faction or a name was already there. Three content drops later that made
     it unrunnable, and the Characters tab was 52 presets behind — Byakko's ten
     middle ranks, the Ledger and Tsukebarai entire, and thirty new faces across
     the five societies — because the only tool for the job would not start.

     So it now reconciles: every in-scope preset should appear exactly once in
     villains.json, and anything missing gets added to its faction. What is
     already there is never rewritten, reordered or removed, because those
     entries may have been edited by hand since — this only ever appends, and it
     says exactly what it is about to append. Running it twice is a no-op. */

  // characters.js dedupes villains by name, so a collision would silently drop
  // whichever entry came second.
  const nameOwner = new Map();
  for (const f of villains.factions || []) {
    for (const v of f.villains || []) {
      if (nameOwner.has(v.name)) throw new Error(`villains.json already holds "${v.name}" twice — fix that first`);
      nameOwner.set(v.name, f.name);
    }
  }
  const seen = new Set();
  for (const id of claimed) {
    const n = CAST[id].name;
    if (seen.has(n)) throw new Error(`refusing to write: "${n}" is used twice in CAST`);
    seen.add(n);
  }
  // A name already in the file is only safe to skip if it is sitting in the
  // faction this script would have put it in. Anywhere else means two people
  // share a name, or somebody has been moved, and that is not ours to resolve.
  for (const f of FACTIONS) {
    for (const id of f.members) {
      const owner = nameOwner.get(CAST[id].name);
      if (owner !== undefined && owner !== f.name) {
        throw new Error(`"${CAST[id].name}" is already in villains.json under "${owner}", not "${f.name}"`);
      }
    }
  }

  const plan = [];
  for (const f of FACTIONS) {
    const existing = (villains.factions || []).find(x => x.name === f.name);
    const missing = f.members.filter(id => !nameOwner.has(CAST[id].name));
    if (!existing || missing.length) plan.push({ spec: f, existing, missing });
  }

  console.log(`presets in scope : ${inScope.length} (Byakko + Underground)`);
  console.log(`factions in file : ${(villains.factions || []).map(f => f.name).join(', ')}`);
  console.log('');

  if (!plan.length) {
    console.log('Nothing to do — every in-scope preset is already on the Characters tab.');
    return;
  }

  for (const { spec, existing, missing } of plan) {
    const have = existing ? (existing.villains || []).length : 0;
    console.log(`${spec.name} — ${existing ? `${have} on the tab, adding ${missing.length}` : `NEW faction, adding all ${missing.length}`}`);
    for (const id of missing) {
      const c = toCharacter(byId.get(id), CAST[id]);
      console.log(`  ${c.name}${c.alias ? ` “${c.alias}”` : ''}`.padEnd(42)
        + `${c.role}`.padEnd(54)
        + `abilities=${c.quirk_mechanics.abilities.length}${c.quirk_mechanics.weakness ? ' weakness' : ''}`);
    }
    console.log('');
  }

  if (!doWrite) {
    console.log('DRY RUN — villains.json untouched. Re-run with --write to commit.');
    return;
  }

  villains.factions = villains.factions || [];
  for (const { spec, existing, missing } of plan) {
    const records = missing.map(id => toCharacter(byId.get(id), CAST[id]));
    if (existing) {
      existing.villains = [...(existing.villains || []), ...records];
    } else {
      villains.factions.push({
        id: spec.id,
        name: spec.name,
        description: spec.description,
        structure: spec.structure,
        public_awareness: spec.public_awareness,
        tier_introduced: spec.tier_introduced,
        colour: spec.colour,
        villains: records,
      });
    }
  }
  fs.writeFileSync(villainsPath, JSON.stringify(villains, null, 2) + '\n');

  const check = JSON.parse(fs.readFileSync(villainsPath, 'utf8'));
  const total = check.factions.reduce((n, f) => n + f.villains.length, 0);
  console.log(`WRITTEN. villains.json now has ${check.factions.length} factions and ${total} entries.`);
})().catch(e => { console.error('\nERROR:', e.message); process.exit(1); });
