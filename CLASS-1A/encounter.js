// Page logic for encounter.html. Extracted from the HTML so it can be linted,
// diffed and tested directly rather than regex-scraped out of markup.
// Loaded as a CLASSIC script, not a module: the page wires controls with
// inline onclick= handlers that resolve against globals, and top-level
// declarations here become globals exactly as they did inline. type="module"
// would scope them and silently break every handler.

// Runs after auth.js, so fbAuthReady/fsMergeSave are already defined.
const db = firebase.firestore();

const CONDITIONS = ['Blinded','Charmed','Deafened','Exhausted','Frightened','Grappled',
  'Incapacitated','Invisible','Paralyzed','Poisoned','Prone','Restrained','Stunned','Unconscious'];

let CHARACTERS = [];
let ENEMIES = [];
let ENEMY_GROUPS = [];

const SECTION_ORDER = ['class-1a'];

function escHtml(s) { return String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

/* ── Firestore storage (read-only: character sheets live on the Class 1-A toolkit) ── */
const FS_DOC        = 'relationships-bundle';
const FS_REL_DOC = campaignDoc(db, FS_DOC);

async function loadFromFirestore() {
  await fbAuthReady;
  const snap = await FS_REL_DOC.get();
  // The first campaign falls back to its repo files; any other has none,
  // so a missing bundle is simply an empty party (see campaign.js).
  if (!snap.exists) return isLegacyCampaignId() ? null : campaignEmptyBundle();
  const parsed = snap.data();
  return (parsed.version === 1 && parsed.characters) ? parsed : null;
}

/* ── Roster select (populates the "Roster:" dropdown in the add-combatant bar) ── */
function populateRosterSelect() {
  const sel = document.getElementById('enc-roster-select');
  sel.innerHTML = '<option value="">— choose —</option>';
  for (const c of CHARACTERS) {
    const opt = document.createElement('option');
    opt.value = c._roster_id;
    opt.textContent = c.name + (c._alias ? ' / '+c._alias : '') + ' (' + c.quirk + ')';
    sel.appendChild(opt);
  }
}

// TEAM_COLORS is defined in board-shared.js (loaded above) — used here for
// the team-dot picker, and by the board engine for token colors.

let encounter = boardEnsureLayers({ round: 1, currentIndex: 0, combatants: [], attackLog: [] });
// Combatant ids have to be unique across page loads and across clients, not
// just within one session. fsMergeSave keys the combatants array by id, so a
// counter that restarts at 1 on every load hands the next combatant added an
// id the server is already using: the merge reads the two as one item, folds
// the addition onto the combatant already sitting at that id, and the roster
// comes back from the next snapshot no longer than it was — the DM adds
// someone and watches a row disappear a moment later. (Worse on a reload after
// a session of adding, where the ids handed out again are exactly the ones the
// recently added combatants hold.)
//
// Ids are only ever compared for equality, and get interpolated into inline
// onclick= handlers, so they must stay plain numbers — a random 15-digit
// integer serves: well clear of the small sequential ids older encounters
// still hold, comfortably inside Number.MAX_SAFE_INTEGER, and colliding about
// once in 1e11 adds even between two tabs saving at the same instant.
function encId() { return Math.floor(Math.random() * 1e15) + 1; }

const FS_ENCOUNTER_DOC = campaignDoc(db, 'encounter-state');
let encSaveTimer = null;
// The last encounter state this client knows was on the server (from either
// its own last successful save or the last applied remote snapshot). Diffing
// against this lets fsMergeSave tell "what I changed" apart from "what
// someone else changed" so concurrent edits to different combatants don't
// clobber each other.
let _lastSyncedEncounter = null;
// Tracks whether a local change is still on its way to the server, and dates
// incoming snapshots against the writes that land while they wait. The
// drag/drawing/editing guards below only cover the gesture itself
// (mousedown..mouseup, focus..blur) — without this, a remote snapshot
// arriving during the 600ms debounce window, or during the write that follows
// it, would wholesale-replace `encounter` with server data that predates the
// change, reverting it before it's ever saved. See boardMakeSaveGate in
// board-shared.js for why this is a counter and not a boolean.
const encSaveGate = boardMakeSaveGate();

function encSave() {
  localStorage.setItem('mha_encounter_v1', JSON.stringify(encounter));
  // Taken before the debounce, not inside it: a change made while an earlier
  // save is mid-write has to count as pending from this moment, or the
  // earlier write settling clears the way for a snapshot that reverts it.
  const seq = boardGateDirty(encSaveGate);
  clearTimeout(encSaveTimer);
  encSaveTimer = setTimeout(async () => {
    try {
      // Every board layer (BOARD_LAYERS in board-shared.js — drawings,
      // terrain, scenery, labels, elevation, area shapes) is merged per item
      // like combatants rather than overwritten whole, so a player nudging a
      // token on their board tab can't clobber something the DM placed a
      // moment earlier with their own possibly-stale copy of that field.
      const merged = await fsMergeSave(FS_ENCOUNTER_DOC, encounter, _lastSyncedEncounter, [
        { path: 'combatants', idKey: 'id' },
        ...boardLayerMergePaths(),
      ]);
      _lastSyncedEncounter = merged;
      boardGateWrote(encSaveGate, seq);
    } catch (e) {
      // This was a bare `catch {}`, and that silence is why a token moving
      // back or a team dot flipping back is so hard to account for: writes to
      // encounter-state are admin-only (firestore.rules), so a failed one is
      // invisible — the edit stays on screen until the next snapshot arrives
      // and quietly replaces it with the server's copy. Say so instead.
      console.error('[encounter] save failed — this edit will revert on the next sync:', e);
      boardGateSettled(encSaveGate, seq); // nothing landed, but nothing is in flight either
    }
  }, 600);
}
async function encLoad() {
  try {
    await fbAuthReady;
    const snap = await FS_ENCOUNTER_DOC.get();
    if (snap.exists) {
      encounter = snap.data();
      encounter.attackLog = encounter.attackLog || [];
      boardEnsureLayers(encounter);
      _lastSyncedEncounter = fsCloneDoc(encounter); // cloned: a baseline must never alias live state (see auth.js cloneDoc)
      // After the baseline clone, never before: the baseline is what the
      // server holds, which is still the duplicated version until a save lands.
      if (encRepairDuplicateIds(encounter)) encSave();
      return;
    }
  } catch {}
  try {
    const raw = localStorage.getItem('mha_encounter_v1');
    if (raw) encounter = JSON.parse(raw);
  } catch {}
  encounter.attackLog = encounter.attackLog || [];
  boardEnsureLayers(encounter);
  if (encRepairDuplicateIds(encounter)) encSave(); // the local cache can hold duplicates too
}

// Live feed: push board/encounter updates to every open tab in real time.
// A snapshot that arrives at a bad moment is held here with the stamp it
// arrived on, and drained by the interval below once the moment passes.
let _pendingRemoteEncounter = null; // { data, stamp } | null
function isBoardOpen() { return document.getElementById('board-overlay')?.classList.contains('open'); }
function isTurnModalOpen() { return document.getElementById('turn-modal-overlay')?.classList.contains('open'); }
function isEncEditing() {
  const tag = document.activeElement?.tagName;
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') return false;
  return !!document.activeElement.closest('#enc-list, #board-overlay, #turn-modal-overlay');
}
// True mid-stroke, mid-terrain-drag or mid-prop-drag. Without this, a remote
// snapshot that lands between mousedown and mouseup would wholesale-replace
// `encounter` (and therefore the in-progress, not-yet-saved
// board-layer edit) with server data from before the gesture started.
function isBoardDrawing() { return !!(boardState.drawingStroke || _boardPainting || boardState.draggingProp); }
// One predicate, read by both the listener and the drain below. The two used
// to spell the same six conditions out separately, in two long lines that had
// to be kept identical by hand — a guard added to one of them and not the
// other is a reverted edit nobody can reproduce on demand.
function isEncBusy() {
  return !!(boardState.dragging || boardPan || isEncEditing() || isTurnModalOpen()
            || isBoardDrawing() || boardGateSavePending(encSaveGate));
}
function applyRemoteEncounter(data) {
  // Our own write coming back around. The baseline is the merge result that
  // write returned, so a snapshot matching it holds nothing this page doesn't
  // already have, and replacing `encounter` with it would re-render the list
  // (losing scroll position and open rows) to arrive exactly where it is.
  if (boardSameDoc(data, _lastSyncedEncounter)) return;
  encounter = data;
  encounter.attackLog = encounter.attackLog || [];
  boardEnsureLayers(encounter);
  _lastSyncedEncounter = fsCloneDoc(data); // cloned: a baseline must never alias live state (see auth.js cloneDoc)
  if (encRepairDuplicateIds(encounter)) encSave(); // after the clone — see encLoad
  boardBumpArtVersion(); // invalidate the cached terrain/drawing layer — `encounter` was just replaced wholesale
  renderEncounter();
  renderAttackLog();
  if (isBoardOpen()) renderBoard();
  if (isTurnModalOpen()) updateTurnModal();
}
async function startEncLiveSync() {
  await fbAuthReady;
  FS_ENCOUNTER_DOC.onSnapshot(snap => {
    if (!snap.exists) return;
    // A cached snapshot is this tab's own stale copy, not news from the server.
    // When Firestore's streaming channel is blocked (Safari tracking
    // protection, content blockers, proxies) the write transport keeps working
    // while the listener replays cache — so a save commits and is then visibly
    // "undone" by data older than the write. See relationships.html.
    if (snap.metadata?.fromCache) return;
    const data = snap.data();
    const stamp = boardGateStampSnapshot(encSaveGate);
    // Defer while a local drag/edit/turn-modal-view is in progress — or a
    // change made moments ago is still debouncing/saving — so the remote
    // update doesn't yank the token, input, or displayed combatant mid-gesture
    // or revert an edit before it's had a chance to persist.
    if (isEncBusy()) { _pendingRemoteEncounter = { data, stamp }; return; }
    applyRemoteEncounter(data);
  }, err => console.error('[encounter] live sync stopped:', err));
}
setInterval(() => {
  if (!_pendingRemoteEncounter || isEncBusy()) return;
  const { data, stamp } = _pendingRemoteEncounter;
  _pendingRemoteEncounter = null;
  // What held this snapshot back was, usually, a save of our own — and that
  // save's transaction already merged the server's side of the story into
  // the baseline. Applying the older copy now would just undo the write.
  if (boardGateSnapshotIsStale(encSaveGate, stamp)) return;
  applyRemoteEncounter(data);
}, 800);

function encAddFromRoster() {
  const sel = document.getElementById('enc-roster-select');
  const id = parseInt(sel.value);
  if (!id) return;
  const c = CHARACTERS.find(x => x._roster_id === id);
  if (!c) return;
  const dexMod = (c.modifiers || {}).DEX ?? 0;
  encounter.combatants.push({
    id: encId(), name: c.name, initiative: 0, hp: c.HP || 10, maxHp: c.HP || 10,
    ac: c.AC || 10, conditions: [], notes: '', rosterId: id, isPC: !!c.is_pc,
    quirk: c.quirk, condOpen: false, editingHp: false, dexMod, team: null, tempHp: 0
  });
  sel.value = '';
  encSave(); renderEncounter();
}

function encAddCustom() {
  const name = document.getElementById('enc-custom-name').value.trim();
  const hp = parseInt(document.getElementById('enc-custom-hp').value) || 10;
  const ac = parseInt(document.getElementById('enc-custom-ac').value) || 10;
  if (!name) { document.getElementById('enc-custom-name').focus(); return; }
  encounter.combatants.push({
    id: encId(), name, initiative: 0, hp, maxHp: hp, ac, conditions: [],
    notes: '', rosterId: null, isPC: false, quirk: '', condOpen: false, editingHp: false, dexMod: 0, team: null, tempHp: 0
  });
  document.getElementById('enc-custom-name').value = '';
  document.getElementById('enc-custom-hp').value = '';
  document.getElementById('enc-custom-ac').value = '';
  encSave(); renderEncounter();
}

function encRemove(id) {
  encounter.combatants = encounter.combatants.filter(c => c.id !== id);
  if (encounter.currentIndex >= encounter.combatants.length) encounter.currentIndex = 0;
  encSave(); renderEncounter();
}

function encSetInit(id, val) {
  const c = encounter.combatants.find(x => x.id === id);
  if (c) { c.initiative = parseInt(val) || 0; encSave(); }
}

function encSortByInit() {
  encounter.combatants.sort((a, b) => b.initiative - a.initiative);
  encounter.currentIndex = 0;
  encSave(); renderEncounter();
}

// Initiative is d20 + DEX, through the shared engine.
//
// It used to be clamped to a maximum of 20, which is not the rule and had a
// visible cost at the table: a +4 DEX character rolling an 18 should go on 22
// and went on 20 instead, so the fastest people in the room were squashed
// into a tie with anyone who rolled high. The floor of 1 is kept — an
// initiative of 0 or less sorts oddly against the default of 0 a combatant
// starts with.
function encRollAllInit() {
  for (const c of encounter.combatants) {
    const roll = diceRoll(diceParse('1d20'));
    c.initiative = Math.max(1, roll.total + (c.dexMod || 0));
  }
  encSortByInit();
}

function encNextTurn() {
  if (!encounter.combatants.length) return;
  const prevId = encounter.combatants[encounter.currentIndex]?.id;
  if (prevId != null) encTickConditions(prevId);
  encounter.currentIndex = (encounter.currentIndex + 1) % encounter.combatants.length;
  if (encounter.currentIndex === 0) encounter.round++;
  document.getElementById('enc-round-num').textContent = encounter.round;
  encSave(); renderEncounter();
}

function encPrevTurn() {
  if (!encounter.combatants.length) return;
  if (encounter.currentIndex === 0) {
    if (encounter.round > 1) { encounter.round--; encounter.currentIndex = encounter.combatants.length - 1; }
  } else {
    encounter.currentIndex--;
  }
  document.getElementById('enc-round-num').textContent = encounter.round;
  encSave(); renderEncounter();
}

function encReset() {
  if (!confirm('Reset encounter? This will clear all combatants and round count.')) return;
  // The map survives a reset — terrain, drawings and scenery are the scene,
  // not the fight that happened in it.
  const kept = {};
  for (const k of BOARD_LAYERS) kept[k] = encounter[k] || [];
  for (const k of BOARD_SETTINGS) kept[k] = encounter[k];
  encounter = Object.assign({ round: 1, currentIndex: 0, combatants: [], attackLog: [] }, kept);
  encSave(); document.getElementById('enc-round-num').textContent = 1; renderEncounter(); renderAttackLog();
}

function encAdjustHp(id, delta) {
  const c = encounter.combatants.find(x => x.id === id);
  if (!c) return;
  c.hp = Math.max(0, Math.min(c.maxHp, c.hp + delta));
  encSyncUnconscious(c);
  encSave(); renderEncHpRow(id);
}

function encApplyDmg(id) {
  const inp = document.getElementById('enc-dmg-inp-'+id);
  const val = parseInt(inp?.value);
  if (!isNaN(val) && val > 0) { encAdjustHp(id, -val); if (inp) inp.value = ''; }
}
function encApplyHeal(id) {
  const inp = document.getElementById('enc-heal-inp-'+id);
  const val = parseInt(inp?.value);
  if (!isNaN(val) && val > 0) { encAdjustHp(id, val); if (inp) inp.value = ''; }
}

/* Keeps the Unconscious condition in step with a combatant's hit points.
 *
 * Dropping to 0 makes a creature Unconscious — that is the rule — and now
 * that conditions actually drive the attack roll it is a mechanical fact
 * rather than a note: a downed combatant should be giving its attackers
 * advantage and should not be attacking at all. Nothing applied it before, so
 * every HP change ran through here instead of being remembered.
 *
 * `autoUnconscious` records that THIS rule applied it, so a creature put to
 * sleep at full health keeps its condition when it takes a scratch. Only the
 * one this function added is ever taken away again.
 */
function encSyncUnconscious(c) {
  if (!c) return;
  c.conditions = c.conditions || [];
  const has = c.conditions.includes('Unconscious');
  if (c.hp === 0 && !has) {
    c.conditions.push('Unconscious');
    c.autoUnconscious = true;
  } else if (c.hp > 0 && has && c.autoUnconscious) {
    c.conditions = c.conditions.filter(n => n !== 'Unconscious');
    c.autoUnconscious = false;
  } else if (c.hp > 0) {
    // Healed, but the condition was somebody's deliberate choice — leave it,
    // and stop claiming ownership of it either way.
    c.autoUnconscious = false;
  }
}

function encSetHpDirect(id, val) {
  const c = encounter.combatants.find(x => x.id === id);
  if (!c) return;
  const num = parseInt(val);
  if (!isNaN(num)) c.hp = Math.max(0, Math.min(c.maxHp, num));
  encSyncUnconscious(c);
  c.editingHp = false;
  encSave(); renderEncHpRow(id);
}

function encSetTempHp(id, val) {
  const c = encounter.combatants.find(x => x.id === id);
  if (!c) return;
  const num = parseInt(val);
  c.tempHp = isNaN(num) ? 0 : Math.max(0, num);
  encSave();
  const inp = document.getElementById('enc-thp-' + id);
  if (inp) inp.value = c.tempHp;
  const badge = document.getElementById('tm-thp-badge');
  if (badge && encounter.combatants[encounter.currentIndex]?.id === id) {
    badge.textContent = c.tempHp;
    badge.closest('.tm-stat').style.display = c.tempHp > 0 ? '' : 'none';
  }
}

function encToggleCond(id) {
  const c = encounter.combatants.find(x => x.id === id);
  if (!c) return;
  c.condOpen = !c.condOpen;
  const el = document.getElementById('enc-conds-'+id);
  if (el) el.classList.toggle('open', c.condOpen);
}

function encToggleCondition(id, cond) {
  const c = encounter.combatants.find(x => x.id === id);
  if (!c) return;
  if (!Array.isArray(c.conditions)) c.conditions = [];
  const idx = c.conditions.indexOf(cond);
  if (idx >= 0) c.conditions.splice(idx, 1);
  else c.conditions.push(cond);
  encSave();
  // Re-render just the conditions area
  const pillsEl = document.getElementById('enc-pill-'+id);
  if (pillsEl) pillsEl.innerHTML = renderCondPills(c);
  const condEl = document.getElementById('enc-conds-'+id);
  if (condEl) condEl.innerHTML = renderCondOptions(c);
}

function renderCondPills(c) {
  if (!c.conditions.length) return `<span style="font-size:10px;color:var(--text-dim);">no conditions</span>`;
  const durations = c.condDurations || {};
  return c.conditions.map(cond => {
    const dur = durations[cond];
    const durBadge = dur != null ? `<span style="font-size:9px;opacity:0.75;margin-left:1px;">(${dur})</span>` : '';
    return `<span class="cond-pill" title="${escHtml(encConditionTooltip(cond))}" onclick="encToggleCondition(${c.id},'${cond}')">${cond}${durBadge} ×</span>`;
  }).join('');
}

function renderCondOptions(c) {
  const durations = c.condDurations || {};
  return CONDITIONS.map(cond => {
    const active = c.conditions.includes(cond);
    const dur = durations[cond];
    const durPart = active && dur != null
      ? `<span style="font-size:9px;margin-left:3px;opacity:0.7;">${dur}r</span>`
      : '';
    const durBtn = active
      ? `<span class="cond-dur-btn" onclick="event.stopPropagation();encSetCondDuration(${c.id},'${cond}')" title="Set round duration">⏱</span>`
      : '';
    return `<span class="cond-option${active?' active':''}" title="${escHtml(encConditionTooltip(cond))}" onclick="encToggleCondition(${c.id},'${cond}')">${cond}${durPart}${durBtn}</span>`;
  }).join('');
}

function encSetCondDuration(id, cond) {
  const c = encounter.combatants.find(x => x.id === id);
  if (!c) return;
  const raw = prompt(`Rounds for ${cond} (blank = permanent):`, (c.condDurations||{})[cond] ?? '');
  if (raw === null) return;
  if (!c.condDurations) c.condDurations = {};
  const n = parseInt(raw);
  if (raw.trim() === '' || isNaN(n) || n <= 0) {
    delete c.condDurations[cond];
  } else {
    c.condDurations[cond] = n;
  }
  encSave();
  const pillsEl = document.getElementById('enc-pill-'+id);
  if (pillsEl) pillsEl.innerHTML = renderCondPills(c);
  const condEl = document.getElementById('enc-conds-'+id);
  if (condEl) condEl.innerHTML = renderCondOptions(c);
}

function encToggleNotes(id) {
  const c = encounter.combatants.find(x => x.id === id);
  if (!c) return;
  c.notesOpen = !c.notesOpen;
  const row = document.getElementById('enc-notes-'+id);
  if (!row) return;
  row.style.display = c.notesOpen || c.notes ? '' : 'none';
  if (c.notesOpen) row.querySelector('input')?.focus();
}
function encSetNotes(id, val) {
  const c = encounter.combatants.find(x => x.id === id);
  if (c) c.notes = val;
}
function encSaveNoteBlur(id) {
  encSave();
}

function encTickConditions(id) {
  const c = encounter.combatants.find(x => x.id === id);
  if (!c || !c.condDurations) return;
  const expired = [];
  for (const cond of Object.keys(c.condDurations)) {
    c.condDurations[cond]--;
    if (c.condDurations[cond] <= 0) { expired.push(cond); delete c.condDurations[cond]; }
  }
  for (const cond of expired) {
    const idx = c.conditions.indexOf(cond);
    if (idx >= 0) c.conditions.splice(idx, 1);
  }
}

function renderEncHpRow(id) {
  const c = encounter.combatants.find(x => x.id === id);
  if (!c) return;
  const el = document.getElementById('enc-hp-'+id);
  if (!el) return;
  const pct = c.maxHp > 0 ? (c.hp / c.maxHp) * 100 : 0;
  const barColor = pct > 50 ? 'var(--green)' : pct > 25 ? 'var(--amber)' : 'var(--red)';
  el.innerHTML = `
    <div class="hp-bar-wrap"><div class="hp-bar" style="width:${pct}%;background:${barColor}"></div></div>
    <div class="hp-controls">
      <input id="enc-dmg-inp-${c.id}" class="enc-dmg-inp" type="number" min="1" placeholder="dmg" title="Damage or healing amount"
        onkeydown="if(event.key==='Enter')encApplyDmg(${c.id})">
      <button class="hp-adj-btn dmg" onclick="encApplyDmg(${c.id})" title="Apply damage" aria-label="Apply damage">−</button>
      <span class="hp-display" onclick="this.style.display='none';document.getElementById('enc-hp-edit-${c.id}').style.display='flex'">
        ${c.hp}/${c.maxHp}
      </span>
      <span id="enc-hp-edit-${c.id}" style="display:none;align-items:center;gap:3px;">
        <input class="hp-current-input" type="number" value="${c.hp}" min="0" max="${c.maxHp}"
          onblur="encSetHpDirect(${c.id},this.value)" onkeydown="if(event.key==='Enter')encSetHpDirect(${c.id},this.value)">
      </span>
      <button class="hp-adj-btn heal" onclick="encApplyHeal(${c.id})" title="Apply healing" aria-label="Apply healing">+</button>
      <input id="enc-heal-inp-${c.id}" class="enc-dmg-inp" type="number" min="1" placeholder="heal" title="Healing amount"
        onkeydown="if(event.key==='Enter')encApplyHeal(${c.id})">
    </div>
    <div class="temp-hp-row">
      <span class="temp-hp-label">Temp HP</span>
      <input class="temp-hp-input" id="enc-thp-${c.id}" type="number" min="0" value="${c.tempHp || 0}"
        onchange="encSetTempHp(${c.id},this.value)" onkeydown="if(event.key==='Enter')encSetTempHp(${c.id},this.value)">
    </div>`;
}

function teamDotHtml(c) {
  if (c.team === null || c.team === undefined) {
    return `<span class="team-dot" onclick="encCycleTeam(${c.id})" title="No team — click to assign" role="button" tabindex="0" aria-label="No team — click to assign"></span>`;
  }
  const t = TEAM_COLORS[c.team];
  return `<span class="team-dot assigned" onclick="encCycleTeam(${c.id})" title="${t.name} team — click to change" style="background:${t.bg}" role="button" tabindex="0" aria-label="${t.name} team — click to change"></span>`;
}

function renderEncounter() {
  document.getElementById('enc-round-num').textContent = encounter.round;
  const list = document.getElementById('enc-list');
  if (!encounter.combatants.length) {
    list.innerHTML = '<div class="enc-empty">No combatants. Add characters from the roster or add custom enemies above.</div>';
    return;
  }
  list.innerHTML = encounter.combatants.map((c, idx) => {
    const isCurrent = idx === encounter.currentIndex;
    const isDead = c.hp === 0;
    const pct = c.maxHp > 0 ? (c.hp / c.maxHp) * 100 : 0;
    const barColor = pct > 50 ? 'var(--green)' : pct > 25 ? 'var(--amber)' : 'var(--red)';
    const typeLabel = c.isPC ? 'PC' : c.quirk || 'NPC';
    const team = (c.team !== null && c.team !== undefined) ? TEAM_COLORS[c.team] : null;
    const borderColor = team ? team.bg : isCurrent ? 'var(--accent)' : 'transparent';
    const rowBg = isCurrent ? (team ? team.light : 'var(--accent-light)') : (team ? team.light : '');
    // Only per-row colour belongs inline. The grid itself lives in CSS —
    // duplicating `display:grid; grid-template-columns:...` here pinned the
    // desktop layout at inline specificity and overrode the mobile
    // breakpoint, so rows never reflowed on narrow screens.
    return `<div class="enc-row${isDead?' is-dead':''}" id="enc-row-${c.id}" style="border-left-color:${borderColor};${rowBg?'background:'+rowBg+';':''}">
      <div class="enc-init">
        <label>Init</label>
        <input type="number" value="${c.initiative}" onchange="encSetInit(${c.id},this.value)">
      </div>
      <div class="enc-name-col">
        <div class="enc-name" style="display:flex;align-items:center;gap:6px;">${teamDotHtml(c)}${escHtml(c.name)}${isCurrent?' ◀':''}</div>
        <div class="enc-name-sub">${escHtml(typeLabel)}${team ? ` · <span style="color:${team.bg};font-weight:600;">${team.name}</span>` : ''}</div>
        <div class="enc-conditions" id="enc-pill-${c.id}">${renderCondPills(c)}</div>
        <div class="cond-selector${c.condOpen?' open':''}" id="enc-conds-${c.id}">${renderCondOptions(c)}</div>
        ${c.notesOpen || c.notes ? `<div class="enc-notes-row" id="enc-notes-${c.id}"><input class="enc-notes-inp" type="text" value="${escHtml(c.notes||'')}" placeholder="Combat note…" oninput="encSetNotes(${c.id},this.value)" onblur="encSaveNoteBlur(${c.id})"></div>` : `<div class="enc-notes-row" id="enc-notes-${c.id}" style="display:none;"><input class="enc-notes-inp" type="text" value="" placeholder="Combat note…" oninput="encSetNotes(${c.id},this.value)"></div>`}
      </div>
      <div class="enc-hp-col" id="enc-hp-${c.id}">
        <div class="hp-bar-wrap"><div class="hp-bar" style="width:${pct}%;background:${barColor}"></div></div>
        <div class="hp-controls">
          <input id="enc-dmg-inp-${c.id}" class="enc-dmg-inp" type="number" min="1" placeholder="dmg" title="Damage or healing amount"
            onkeydown="if(event.key==='Enter')encApplyDmg(${c.id})">
          <button class="hp-adj-btn dmg" onclick="encApplyDmg(${c.id})" title="Apply damage" aria-label="Apply damage">−</button>
          <span class="hp-display" onclick="this.style.display='none';document.getElementById('enc-hp-edit-${c.id}').style.display='flex'">
            ${c.hp}/${c.maxHp}
          </span>
          <span id="enc-hp-edit-${c.id}" style="display:none;align-items:center;gap:3px;">
            <input class="hp-current-input" type="number" value="${c.hp}" min="0" max="${c.maxHp}"
              onblur="encSetHpDirect(${c.id},this.value)" onkeydown="if(event.key==='Enter')encSetHpDirect(${c.id},this.value)">
          </span>
          <button class="hp-adj-btn heal" onclick="encApplyHeal(${c.id})" title="Apply healing" aria-label="Apply healing">+</button>
          <input id="enc-heal-inp-${c.id}" class="enc-dmg-inp" type="number" min="1" placeholder="heal" title="Healing amount"
            onkeydown="if(event.key==='Enter')encApplyHeal(${c.id})">
        </div>
        <div class="temp-hp-row">
          <span class="temp-hp-label">Temp HP</span>
          <input class="temp-hp-input" id="enc-thp-${c.id}" type="number" min="0" value="${c.tempHp || 0}"
            onchange="encSetTempHp(${c.id},this.value)" onkeydown="if(event.key==='Enter')encSetTempHp(${c.id},this.value)">
        </div>
      </div>
      <div class="enc-actions">
        <div style="font-size:11px;font-weight:600;color:var(--text-dim);">AC ${c.ac}</div>
        <button class="icon-btn" onclick="encRandomAttack(${c.id})" title="Random attack against an enemy"><svg class="btn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3 3 5l8.5 8.5M19 3l2 2-8.5 8.5"/><path d="M3 19l4-4M21 19l-4-4M14 14l5 5-2 2-5-5"/><path d="M10 14l-5 5 2 2 5-5"/></svg></button>
        <button class="icon-btn" onclick="encToggleCond(${c.id})" title="Conditions"><svg class="btn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h6l-1 8 9-12h-6z"/></svg></button>
        <button class="icon-btn${c.notes?'  note-active':''}" onclick="encToggleNotes(${c.id})" title="Combat note"><svg class="btn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5A1.5 1.5 0 0 1 6.5 3h8L19 7.5v12a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5z"/><path d="M14 3v5h5"/><path d="M8.5 12h7M8.5 15.5h4"/></svg></button>
        <button class="icon-btn remove" onclick="encRemove(${c.id})" title="Remove" aria-label="Remove">✕</button>
      </div>
    </div>`;
  }).join('');
}

/* ── Teams ────────────────────────────────────────────────── */
function encCycleTeam(id) {
  const c = encounter.combatants.find(x => x.id === id);
  if (!c) return;
  if (c.team === null || c.team === undefined) {
    c.team = 0;
  } else if (c.team >= TEAM_COLORS.length - 1) {
    c.team = null;
  } else {
    c.team++;
  }
  encSave(); renderEncounter();
}

/* ── Random Attack ────────────────────────────────────────── */
function encRandomAttack(attackerId) {
  const attacker = encounter.combatants.find(x => x.id === attackerId);
  if (!attacker) return;

  const targets = encounter.combatants.filter(t => {
    if (t.id === attackerId) return false;
    if (t.hp === 0) return false;
    if (attacker.team !== null && attacker.team !== undefined &&
        t.team !== null && t.team !== undefined &&
        t.team === attacker.team) return false;
    return true;
  });

  if (!targets.length) {
    addAttackLog({ attacker: attacker.name, target: null, roll: null, ac: null });
    return;
  }

  const target = targets[Math.floor(Math.random() * targets.length)];
  addAttackLog(Object.assign(
    { attacker: attacker.name, target: target.name },
    encRollAttack(attacker, target)));
}

/* Rolls one attack, with advantage or disadvantage worked out from the
 * conditions on both sides.
 *
 * Before this, both attack paths rolled a bare d20 and compared it to AC,
 * ignoring the conditions the tracker was already displaying on the very same
 * row — so a DM who had carefully marked a target Restrained got a flat roll
 * and had to remember the advantage themselves. rulesAttackMode in
 * rules-data.js is the same table the reference page prints, so what the
 * tracker does and what the rules page says can't come apart.
 *
 * Attacks here are still a plain d20 against AC with no attack bonus: no
 * combatant record carries one, and inventing a number would be worse than
 * the DM adding theirs. The advantage, though, is derivable, so it is derived.
 */
function encRollAttack(attacker, target) {
  const mode = rulesAttackMode(attacker.conditions || [], target.conditions || []);
  if (mode.mode === 'cannot') {
    return { roll: null, ac: target.ac, cannot: mode.reasons[0], asks: mode.asks };
  }
  const expr = mode.mode === 'adv' ? '1d20 adv' : mode.mode === 'dis' ? '1d20 dis' : '1d20';
  const result = diceRoll(diceParse(expr));
  const part = result.parts[0];
  return {
    roll: result.total,
    ac: target.ac,
    advMode: mode.mode === 'none' ? null : mode.mode,
    dropped: part.dropped.length ? part.dropped[0] : null,
    reasons: mode.reasons,
    asks: mode.asks,
    cancelled: !!mode.cancelled,
  };
}

function addAttackLog(entry) {
  encounter.attackLog = encounter.attackLog || [];
  encounter.attackLog.unshift(entry);
  if (encounter.attackLog.length > 8) encounter.attackLog.pop();
  encSave();
  renderAttackLog();
}

// Why the roll was what it was, and what the tracker could not decide for
// itself. Printed small, after the result: the number is what the DM came for,
// the reason is what stops them wondering whether the tracker got it wrong.
function encWhyHtml(e) {
  const bits = [];
  if (e.reasons && e.reasons.length) {
    bits.push(e.cancelled
      ? `${e.reasons.join(' and ')} — they cancel`
      : e.reasons.join(' and '));
  }
  if (e.asks && e.asks.length) bits.push(...e.asks);
  if (!bits.length) return '';
  return `<span class="log-why">${escHtml(bits.join(' · '))}</span>`;
}

function renderAttackLog() {
  const el = document.getElementById('enc-log');
  const attackLog = encounter.attackLog || [];
  if (!attackLog.length) {
    el.innerHTML = '<div class="log-none">No attacks yet this encounter.</div>';
    return;
  }
  el.innerHTML = attackLog.map(e => {
    if (!e.target) {
      return `<div class="log-entry"><span class="log-name">${escHtml(e.attacker)}</span> — no valid targets</div>`;
    }
    // An attacker who cannot act at all. Logged rather than silently skipped:
    // the DM pressed the button, and "nothing happened" is not an answer.
    if (e.cannot) {
      return `<div class="log-entry">
        <span class="log-name">${escHtml(e.attacker)}</span>
        <span style="color:var(--text-dim)">→</span>
        <span class="log-name">${escHtml(e.target)}</span>
        <span class="log-roll log-miss">no attack</span>
        <span style="color:var(--text-dim)">${escHtml(e.cannot)}</span>
      </div>`;
    }
    const hit = e.roll >= e.ac;
    const crit = e.roll === 20;
    const fumble = e.roll === 1;
    const rollClass = crit ? 'log-roll log-crit' : fumble ? 'log-roll log-miss' : hit ? 'log-roll log-hit' : 'log-roll log-miss';
    const label = crit ? '★ CRIT' : fumble ? '☠ FUMBLE' : hit ? 'HIT' : 'MISS';
    const outcome = crit ? 'Critical hit!' : fumble ? 'Fumble!' : hit ? `hits (AC ${e.ac})` : `misses (AC ${e.ac})`;
    const die = e.advMode
      ? `${e.advMode === 'adv' ? 'adv' : 'dis'} ${e.roll}${e.dropped == null ? '' : ' / ' + e.dropped}`
      : `d20: ${e.roll}`;
    return `<div class="log-entry">
      <span class="log-name">${escHtml(e.attacker)}</span>
      <span style="color:var(--text-dim)">→</span>
      <span class="log-name">${escHtml(e.target)}</span>
      <span class="${rollClass}">${escHtml(die)} — ${label}</span>
      <span style="color:var(--text-dim)">${outcome}</span>
      ${encWhyHtml(e)}
    </div>`;
  }).join('');
}

/* ── Enemy preset ─────────────────────────────────────────── */
function buildEnemySelect() {
  const sel = document.getElementById('enc-enemy-select');
  if (!sel || !ENEMIES.length) return;
  const cats = [...new Set(ENEMIES.map(e => e.category))];
  sel.innerHTML = '<option value="">— choose —</option>';
  for (const cat of cats) {
    const grp = document.createElement('optgroup');
    grp.label = cat;
    for (const e of ENEMIES.filter(x => x.category === cat)) {
      const opt = document.createElement('option');
      opt.value = e.id;
      opt.textContent = `${e.name} (CR ${e.cr}, HP ${e.hp}, AC ${e.ac})`;
      grp.appendChild(opt);
    }
    sel.appendChild(grp);
  }
}

function encEnemyCombatant(e, suffix) {
  return {
    id: encId(), name: e.name + suffix, initiative: 0,
    hp: e.hp, maxHp: e.hp, ac: e.ac, conditions: [],
    notes: '', rosterId: null, isPC: false,
    quirk: `CR ${e.cr} · ${e.category}`,
    condOpen: false, editingHp: false, dexMod: e.dex_mod || 0, team: null, tempHp: 0,
    // Squares across on the board. Only the entries whose own stat block says
    // they are bigger than a person carry one; everything else is one square
    // and the DM can change it from the board.
    size: e.grid_size || 1
  };
}

function encAddEnemy() {
  const sel = document.getElementById('enc-enemy-select');
  const qty = Math.max(1, Math.min(10, parseInt(document.getElementById('enc-enemy-qty').value) || 1));
  const id = sel.value;
  if (!id) return;
  const e = ENEMIES.find(x => x.id === id);
  if (!e) return;
  for (let i = 0; i < qty; i++) {
    encounter.combatants.push(encEnemyCombatant(e, qty > 1 ? ` #${i + 1}` : ''));
  }
  sel.value = '';
  encSave(); renderEncounter();
}

/* ── What a condition actually does ────────────────────────
   The list above is names only, which is fine for the DM who wrote them down
   and no help to the player asking "so what can I do?". These are the
   mechanics in one line each, in my own words, and they are used twice: as
   the tooltip on every condition chip and option, and in the reference panel
   the Rules button opens.

   Conditions only. Anything campaign-specific — quirk saves, the three-tier
   difficulty dials, how Byakko Heat works — lives in the handbook and in the
   campaign's own appendices, and paraphrasing it here would be a second copy
   to disagree with the first. */
// The conditions and cover lines live in rules-data.js now, loaded as a
// script tag above this one, and are shared with rules.html (the reference
// page every player can open) and the Heropad's Rules app. They used to be
// two literals right here, and a second copy of the same fourteen lines is
// exactly the kind of thing that drifts: scripts/verify-rules.js now holds
// this page, that page and the board's pip map to one list.
const CONDITION_RULES = rulesConditionMap();
const COVER_RULES = rulesCoverRows();

function encConditionTooltip(name) {
  return CONDITION_RULES[name] ? `${name} — ${CONDITION_RULES[name]}` : name;
}

let _rulesOpen = false;
function encToggleRules() {
  _rulesOpen = !_rulesOpen;
  const panel = document.getElementById('enc-rules-panel');
  if (!panel) return;
  panel.style.display = _rulesOpen ? '' : 'none';
  if (_rulesOpen && !panel.innerHTML) encRenderRules();
  const btn = document.getElementById('enc-rules-btn');
  if (btn) btn.classList.toggle('active', _rulesOpen);
}

function encRenderRules() {
  const panel = document.getElementById('enc-rules-panel');
  if (!panel) return;
  panel.innerHTML = `
    <div class="rules-head">
      <span class="rules-title">Conditions</span>
      <input id="enc-rules-filter" type="search" placeholder="Filter…" aria-label="Filter conditions" oninput="encFilterRules()">
      <button class="enc-btn" onclick="encToggleRules()">Close</button>
    </div>
    <div class="rules-grid" id="enc-rules-grid">
      ${CONDITIONS.map(name => `<div class="rules-row" data-cond="${escHtml(name.toLowerCase())}">
        <div class="rules-row-name">${escHtml(name)}</div>
        <div class="rules-row-text">${escHtml(CONDITION_RULES[name] || '')}</div>
      </div>`).join('')}
    </div>
    <div class="rules-head"><span class="rules-title">Cover</span></div>
    <div class="rules-grid">
      ${COVER_RULES.map(([name, text]) => `<div class="rules-row" data-cond="${escHtml(name.toLowerCase())}">
        <div class="rules-row-name">${escHtml(name)}</div>
        <div class="rules-row-text">${escHtml(text)}</div>
      </div>`).join('')}
    </div>
    <div class="rules-foot">Ten more sections — your turn, moving, areas, death saves — are on the
      <a href="../rules.html" target="_blank" rel="noopener">full rules reference</a>, which the players can open too.
      Everything past that is in the two rulebooks on the dashboard.</div>`;
}

function encFilterRules() {
  const input = document.getElementById('enc-rules-filter');
  const q = (input ? input.value : '').trim().toLowerCase();
  for (const row of document.querySelectorAll('#enc-rules-panel .rules-row')) {
    const hay = (row.dataset.cond || '') + ' ' + row.textContent.toLowerCase();
    row.style.display = !q || hay.includes(q) ? '' : 'none';
  }
}

/* ── Encounter groups ─────────────────────────────────────
   A named line-up out of CAMPAIGN/enemies.json: every member added in one
   click, and the preset map the group was written for pre-selected in Board
   Mode's picker. Pre-selected, not loaded — the DM may already have a board
   they care about, and Load is the button that warns before replacing it.

   Each group names its map by key. verify-board-props.js checks every one of
   those keys against BOARD_MAPS, because a group pointing at a map that was
   since renamed would fail silently: the picker would simply stay on whatever
   was selected before. */
function buildGroupSelect() {
  const sel = document.getElementById('enc-group-select');
  if (!sel || !ENEMY_GROUPS.length) return;
  sel.innerHTML = '<option value="">— choose —</option>';
  for (const cat of [...new Set(ENEMY_GROUPS.map(g => g.category))]) {
    const grp = document.createElement('optgroup');
    grp.label = cat;
    // Groups on a running order come first and in order, because a DM working
    // down an arc reads it as a ladder; everything else keeps file order.
    const inCat = ENEMY_GROUPS.filter(x => x.category === cat).sort((a, b) =>
      (a.arc ? 0 : 1) - (b.arc ? 0 : 1) || (a.step || 0) - (b.step || 0));
    for (const g of inCat) {
      const units = g.members.reduce((n, m) => n + (m.count || 1), 0);
      const mp = typeof BOARD_MAPS_BY_KEY !== 'undefined' ? BOARD_MAPS_BY_KEY[g.map] : null;
      const opt = document.createElement('option');
      opt.value = g.id;
      const step = g.arc && g.step ? `${g.step}. ` : '';
      opt.textContent = `${step}${g.name} (${units} units${mp ? ' · ' + mp.label : ''})`;
      opt.title = g.note || '';
      grp.appendChild(opt);
    }
    sel.appendChild(grp);
  }
}

function encAddGroup() {
  const sel = document.getElementById('enc-group-select');
  if (!sel || !sel.value) return;
  const g = ENEMY_GROUPS.find(x => x.id === sel.value);
  if (!g) return;
  for (const m of g.members) {
    const e = ENEMIES.find(x => x.id === m.id);
    if (!e) continue;   // a member whose stat block was retired out from under it
    const count = Math.max(1, Math.min(20, m.count || 1));
    for (let i = 0; i < count; i++) {
      encounter.combatants.push(encEnemyCombatant(e, count > 1 ? ` #${i + 1}` : ''));
    }
  }
  const mapSel = document.getElementById('board-map-select');
  const mp = typeof BOARD_MAPS_BY_KEY !== 'undefined' ? BOARD_MAPS_BY_KEY[g.map] : null;
  if (mapSel && mp) {
    mapSel.value = g.map;
    const note = document.getElementById('board-map-note');
    if (note) note.textContent = `${g.name} — press Load for ${mp.label}.`;
  }
  sel.value = '';
  encSave(); renderEncounter();
}
/* ── Running an arc ───────────────────────────────────────
   A group that sits on a named running order is a step in something, and
   until now the only sign of that was a number in front of its name in the
   picker. This is the strip that makes it a thing you move through: which
   arc, which step, what the step is, and the one button that does the whole
   job — add the line-up and load its map.

   Where the table has got to is remembered in this browser rather than in
   the encounter document. It is a DM's bookmark, not shared state: the
   players' board has no opinion about which step of a gang's ladder the
   campaign is on, and two DMs are not a thing this toolkit has. */
const ENC_ARC_STEP_KEY = 'mha-enc-arc-step';

function arcGroups(arc) {
  return ENEMY_GROUPS.filter(g => g.arc === arc).sort((a, b) => (a.step || 0) - (b.step || 0));
}

function arcOfGroup(id) {
  const g = ENEMY_GROUPS.find(x => x.id === id);
  return g && g.arc ? g.arc : null;
}

function encReadArcStep(arc) {
  try { return JSON.parse(localStorage.getItem(ENC_ARC_STEP_KEY) || '{}')[arc] || null; } catch { return null; }
}

function encWriteArcStep(arc, groupId) {
  try {
    const all = JSON.parse(localStorage.getItem(ENC_ARC_STEP_KEY) || '{}');
    all[arc] = groupId;
    localStorage.setItem(ENC_ARC_STEP_KEY, JSON.stringify(all));
  } catch { /* a browser with storage blocked just forgets between sessions */ }
}

// The group the strip is showing: whatever is picked, or where this browser
// got to last time, or the first step.
function encCurrentArcGroup() {
  const sel = document.getElementById('enc-group-select');
  const picked = sel && sel.value ? ENEMY_GROUPS.find(g => g.id === sel.value) : null;
  if (picked && picked.arc) return picked;
  const arcs = [...new Set(ENEMY_GROUPS.filter(g => g.arc).map(g => g.arc))];
  if (!arcs.length) return null;
  const arc = (picked && picked.arc) || arcs[0];
  const steps = arcGroups(arc);
  const remembered = steps.find(g => g.id === encReadArcStep(arc));
  return remembered || steps[0] || null;
}

function renderArcStrip() {
  const wrap = document.getElementById('enc-arc-strip');
  if (!wrap) return;
  const g = encCurrentArcGroup();
  if (!g) { wrap.style.display = 'none'; return; }
  const steps = arcGroups(g.arc);
  const i = steps.findIndex(x => x.id === g.id);
  const mp = typeof BOARD_MAPS_BY_KEY !== 'undefined' ? BOARD_MAPS_BY_KEY[g.map] : null;
  const units = g.members.reduce((n, m) => n + (m.count || 1), 0);
  wrap.style.display = '';
  wrap.innerHTML = `
    <span class="enc-add-label">Arc</span>
    <span class="arc-name">${escHtml(g.arc.replace(/-/g, ' '))}</span>
    <div class="arc-dots">${steps.map((s, n) => `<button class="arc-dot${n === i ? ' sel' : ''}"
        title="${escHtml(s.name)}" onclick="encGoToArcStep('${escHtml(s.id)}')">${escHtml(s.step)}</button>`).join('')}</div>
    <b class="arc-step-name">${escHtml(g.name)}</b>
    <span class="arc-step-meta">${units} units${mp ? ' · ' + escHtml(mp.label) : ''}</span>
    <button class="enc-btn" onclick="encRunArcStep()" title="Add this step's units and load its map in one go">▶ Run this step</button>
    <button class="enc-btn" onclick="encStepArc(-1)"${i <= 0 ? ' disabled' : ''} title="Previous step">←</button>
    <button class="enc-btn" onclick="encStepArc(1)"${i >= steps.length - 1 ? ' disabled' : ''} title="Next step">→</button>`;
}

function encGoToArcStep(groupId) {
  const g = ENEMY_GROUPS.find(x => x.id === groupId);
  if (!g) return;
  encWriteArcStep(g.arc, g.id);
  const sel = document.getElementById('enc-group-select');
  if (sel) sel.value = g.id;
  renderArcStrip();
}

function encStepArc(delta) {
  const g = encCurrentArcGroup();
  if (!g) return;
  const steps = arcGroups(g.arc);
  const next = steps[steps.findIndex(x => x.id === g.id) + delta];
  if (next) encGoToArcStep(next.id);
}

/* The one button. Adds the line-up and loads the map it was written for —
   which is two trips through two different bars otherwise, with the map
   picker living inside Board Mode. Loading replaces the board, so it asks
   first if there is anything on it, which is boardLoadPresetMap's own
   confirm rather than a second one written here. */
function encRunArcStep() {
  const g = encCurrentArcGroup();
  if (!g) return;
  const sel = document.getElementById('enc-group-select');
  if (sel) sel.value = g.id;
  encAddGroup();
  encWriteArcStep(g.arc, g.id);
  const mapSel = document.getElementById('board-map-select');
  if (mapSel && typeof BOARD_MAPS_BY_KEY !== 'undefined' && BOARD_MAPS_BY_KEY[g.map]) {
    mapSel.value = g.map;
    if (typeof boardLoadPresetMap === 'function') boardLoadPresetMap();
  }
  renderArcStrip();
}


/* ── Init ──────────────────────────────────────────────── */
(async () => {
  const [rosterRes, enemiesRes] = await Promise.all([
    campaignFetch('roster.json'),
    campaignFetch('../CAMPAIGN/enemies.json'),
  ]);
  const roster = await rosterRes.json();
  try {
    const ed = await enemiesRes.json();
    ENEMIES = ed.enemies || [];
    ENEMY_GROUPS = ed.groups || [];
  } catch {}

  // Try Firestore first (current character sheets, kept live by the Class 1-A
  // toolkit), fall back to bundled JSON files.
  let fsBundle = null;
  try { fsBundle = await loadFromFirestore(); } catch {}

  if (fsBundle) {
    CHARACTERS = (roster.students || []).filter(s => s.file).map(s => {
      const c = Object.assign({}, fsBundle.characters?.[s.file] || {});
      c._file = s.file; c._roster_id = s.id; c._section = 'class-1a';
      c.name = c.name || s.name; c.quirk = c.quirk || s.quirk;
      return c;
    }).filter(c => c.name);
  } else {
    const charResults = await Promise.all(
      (roster.students || []).filter(s => s.file).map(s =>
        campaignFetch(s.file).then(r => r.json()).then(c => { c._file = s.file; c._roster_id = s.id; c._section = 'class-1a'; return c; }).catch(() => null)
      )
    );
    CHARACTERS = charResults.filter(Boolean);
  }

  CHARACTERS.sort((a, b) => {
    const si = SECTION_ORDER.indexOf(a._section) - SECTION_ORDER.indexOf(b._section);
    if (si !== 0) return si;
    if (a._section === 'class-1a') { if (a.is_pc !== b.is_pc) return a.is_pc ? -1 : 1; }
    return a._roster_id - b._roster_id;
  });

  await encLoad();
  renderAttackLog();
  startEncLiveSync();
  populateRosterSelect();
  buildEnemySelect();
  buildGroupSelect();
  renderArcStrip();
  const groupSel = document.getElementById('enc-group-select');
  if (groupSel) groupSel.addEventListener('change', renderArcStrip);
  renderEncounter();
})();

/* ── Turn Modal ───────────────────────────────────────── */
let modalAttackResult = null;
let tmSelectedDie = null;

let turnModalLastFocusedEl = null;
function openTurnModal() {
  if (!encounter.combatants.length) return;
  modalAttackResult = null;
  tmSelectedDie = null;
  turnModalLastFocusedEl = document.activeElement;
  document.getElementById('turn-modal-overlay').classList.add('open');
  updateTurnModal();
  document.getElementById('turn-modal').focus({ preventScroll: true });
}

function closeTurnModal() {
  document.getElementById('turn-modal-overlay').classList.remove('open');
  modalAttackResult = null;
  if (turnModalLastFocusedEl && typeof turnModalLastFocusedEl.focus === 'function') turnModalLastFocusedEl.focus();
  turnModalLastFocusedEl = null;
}

function modalNextTurn() {
  encNextTurn();
  modalAttackResult = null;
  tmSelectedDie = null;
  tmDiceQty = 1;
  tmQuickAdv = null;
  document.querySelectorAll('.tm-die').forEach(b => b.classList.remove('selected'));
  document.getElementById('tm-qr-btn').disabled = true;
  document.getElementById('tm-quick-result').textContent = '—';
  document.getElementById('tm-quick-result').className = '';
  document.getElementById('tm-qr-qty').textContent = '1';
  document.getElementById('tm-hp-inp').value = '';
  document.getElementById('tm-hp-feedback').textContent = '';
  tmResetActions();
  // Skip dead combatants if checkbox is on
  if (document.getElementById('tm-skip-dead-chk').checked) {
    let safety = encounter.combatants.length;
    while (safety-- > 0 && encounter.combatants.length) {
      const c = encounter.combatants[encounter.currentIndex];
      if (c && c.hp > 0) break;
      encNextTurn();
    }
  }
  updateTurnModal();
}

function updateTurnModal() {
  const combatants = encounter.combatants;
  if (!combatants.length) { closeTurnModal(); return; }

  const c = combatants[encounter.currentIndex];
  const total = combatants.length;
  const turnNum = encounter.currentIndex + 1;
  const isDead = c.hp === 0;
  const team = (c.team !== null && c.team !== undefined) ? TEAM_COLORS[c.team] : null;
  const pct = c.maxHp > 0 ? (c.hp / c.maxHp) * 100 : 0;
  const barColor = pct > 50 ? 'var(--green)' : pct > 25 ? 'var(--amber)' : 'var(--red)';

  // Header
  document.getElementById('turn-modal-round').textContent =
    `Round ${encounter.round} · Turn ${turnNum} of ${total}`;

  // Avatar
  const avatarEl = document.getElementById('tm-avatar');
  const avatarColor = team ? team.bg : 'var(--accent)';
  const avatarBg = team ? team.light : 'var(--accent-light)';
  avatarEl.style.cssText = `background:${avatarBg};color:${avatarColor};`;
  avatarEl.textContent = c.name.split(' ').slice(0,2).map(w=>w[0]).join('').toUpperCase();

  // Name + sub
  document.getElementById('tm-name').textContent = c.name;
  const typeLabel = c.isPC ? 'PC' : c.quirk || 'NPC';
  const teamLabel = team ? ` · ${team.name} team` : '';
  document.getElementById('tm-sub').innerHTML =
    `${escHtml(typeLabel)}${teamLabel ? `<span style="color:${team.bg};font-weight:600;">${escHtml(teamLabel)}</span>` : ''}`;

  // HP bar
  document.getElementById('tm-hp-bar').style.cssText = `width:${pct}%;background:${barColor};`;

  // Stats chips
  document.getElementById('tm-stats').innerHTML = `
    <div class="tm-stat">
      <div class="tm-stat-label">HP</div>
      <div class="tm-stat-val" style="color:${barColor}">${c.hp}<span style="font-size:11px;font-weight:400;color:var(--text-dim)">/${c.maxHp}</span></div>
    </div>
    <div class="tm-stat">
      <div class="tm-stat-label">AC</div>
      <div class="tm-stat-val">${c.ac}</div>
    </div>
    <div class="tm-stat">
      <div class="tm-stat-label">Init</div>
      <div class="tm-stat-val">${c.initiative}</div>
    </div>
    ${c.dexMod !== undefined ? `<div class="tm-stat">
      <div class="tm-stat-label">Dex Mod</div>
      <div class="tm-stat-val">${c.dexMod >= 0 ? '+' : ''}${c.dexMod}</div>
    </div>` : ''}
    <div class="tm-stat" style="${(c.tempHp || 0) === 0 ? 'display:none' : ''}">
      <div class="tm-stat-label" style="color:var(--teal-text)">Temp HP</div>
      <div class="tm-stat-val" id="tm-thp-badge" style="color:var(--teal)">${c.tempHp || 0}</div>
    </div>
  `;

  // Conditions
  const condEl = document.getElementById('tm-conditions');
  condEl.innerHTML = (c.conditions && c.conditions.length)
    ? c.conditions.map(cond => `<span class="cond-pill" style="cursor:default">${escHtml(cond)}</span>`).join('')
    : `<span style="font-size:11px;color:var(--text-dim);">No conditions</span>`;

  // Dead badge
  document.getElementById('tm-dead-badge').style.display = isDead ? 'inline-block' : 'none';

  // Attack zone
  document.getElementById('tm-roll-btn').disabled = isDead;
  document.getElementById('tm-roll-btn').style.opacity = isDead ? '0.4' : '1';

  // Target selector — show for PCs so they can pick manually
  const targetRow = document.getElementById('tm-target-select-row');
  const targetSel = document.getElementById('tm-target-select');
  if (c.isPC) {
    const validTargets = combatants.filter(t => {
      if (t.id === c.id) return false;
      if (t.hp === 0) return false;
      if (c.team !== null && c.team !== undefined &&
          t.team !== null && t.team !== undefined &&
          t.team === c.team) return false;
      return true;
    });
    targetSel.innerHTML = '<option value="">— random target —</option>' +
      validTargets.map(t => `<option value="${t.id}">${escHtml(t.name)} (HP ${t.hp}/${t.maxHp} · AC ${t.ac})</option>`).join('');
    targetRow.style.display = validTargets.length ? 'block' : 'none';
  } else {
    targetRow.style.display = 'none';
    targetSel.value = '';
  }

  renderModalAttackResult();
  renderTmActionChips();
  renderDeathSaves(c);

  // Next button label: last combatant wraps to next round
  const isLast = encounter.currentIndex === combatants.length - 1;
  document.getElementById('tm-next-btn').textContent = isLast ? 'End Turn · Next Round →' : 'End Turn →';
}

function modalRollAttack() {
  const c = encounter.combatants[encounter.currentIndex];
  if (!c || c.hp === 0) return;

  const targets = encounter.combatants.filter(t => {
    if (t.id === c.id) return false;
    if (t.hp === 0) return false;
    if (c.team !== null && c.team !== undefined &&
        t.team !== null && t.team !== undefined &&
        t.team === c.team) return false;
    return true;
  });

  if (!targets.length) {
    modalAttackResult = { attacker: c.name, target: null, roll: null, ac: null };
  } else {
    const selectedId = c.isPC ? document.getElementById('tm-target-select').value : '';
    const target = selectedId
      ? targets.find(t => t.id === selectedId) || targets[Math.floor(Math.random() * targets.length)]
      : targets[Math.floor(Math.random() * targets.length)];
    modalAttackResult = Object.assign(
      { attacker: c.name, target: target.name, targetId: target.id },
      encRollAttack(c, target));
    addAttackLog(modalAttackResult);
  }
  renderModalAttackResult();
}

function renderModalAttackResult() {
  const el = document.getElementById('tm-roll-result');
  if (!modalAttackResult) { el.innerHTML = ''; return; }
  const e = modalAttackResult;
  if (!e.target) {
    el.innerHTML = `<div class="tm-result-row" style="color:var(--text-dim);font-size:12px;">No valid targets</div>`;
    return;
  }
  // Same "cannot act" case the log handles — the attacker is stunned, or
  // paralyzed, or unconscious, and there is no roll to show.
  if (e.cannot) {
    el.innerHTML = `<div class="tm-result-row" style="margin-top:4px;">
      <span class="tm-result-arrow">→</span>
      <span class="tm-result-target">${escHtml(e.target)}</span>
      <span class="log-roll log-miss">no attack</span>
      <span style="font-size:11px;color:var(--text-dim);">${escHtml(e.cannot)}</span>
    </div>`;
    return;
  }
  const hit = e.roll >= e.ac;
  const crit = e.roll === 20;
  const fumble = e.roll === 1;
  const rollClass = crit ? 'log-roll log-crit' : fumble ? 'log-roll log-miss' : hit ? 'log-roll log-hit' : 'log-roll log-miss';
  const label = crit ? '★ CRIT' : fumble ? '☠ FUMBLE' : hit ? 'HIT' : 'MISS';
  const die = e.advMode
    ? `${e.advMode === 'adv' ? 'adv' : 'dis'} ${e.roll}${e.dropped == null ? '' : ' / ' + e.dropped}`
    : `d20: ${e.roll}`;
  el.innerHTML = `<div class="tm-result-row" style="margin-top:4px;">
    <span class="tm-result-arrow">→</span>
    <span class="tm-result-target">${escHtml(e.target)}</span>
    <span class="${rollClass}">${escHtml(die)} — ${label}</span>
    <span style="font-size:11px;color:var(--text-dim);">${crit?'Critical hit!':fumble?'Fumble!':hit?`hits (AC ${e.ac})`:`misses (AC ${e.ac})`}</span>
    ${encWhyHtml(e)}
  </div>
  <div class="tm-target-hp-row" style="margin-top:6px;display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
    <span style="font-size:10px;font-weight:700;color:var(--text-dim);letter-spacing:0.07em;text-transform:uppercase;">Apply to ${escHtml(e.target)}:</span>
    <input class="tm-hp-inp" id="tm-target-hp-inp" type="number" min="1" placeholder="amt" title="Amount" style="width:54px;">
    <button class="tm-dmg-btn dmg" onclick="tmApplyHpToTarget('dmg')" title="Deal damage to target">− Dmg</button>
    <button class="tm-dmg-btn heal" onclick="tmApplyHpToTarget('heal')" title="Heal target">+ Heal</button>
    <span id="tm-target-hp-feedback" style="font-size:11px;color:var(--text-dim);margin-left:2px;"></span>
  </div>`;
}

/* ── Quick Roll ───────────────────────────────────────── */
let tmDiceQty = 1;

function tmAdjQty(delta) {
  tmDiceQty = Math.max(1, Math.min(20, tmDiceQty + delta));
  if (tmDiceQty !== 1 && tmQuickAdv) tmSetQuickAdv(tmQuickAdv); // clears it
  document.getElementById('tm-qr-qty').textContent = tmDiceQty;
}

function tmSelectDie(sides, btn) {
  tmSelectedDie = sides;
  if (sides !== 20 && tmQuickAdv) tmSetQuickAdv(tmQuickAdv); // clears it
  document.querySelectorAll('.tm-die').forEach(b => b.classList.remove('selected'));
  btn.classList.add('selected');
  document.getElementById('tm-qr-btn').disabled = false;
}

// Advantage on the quick roller, for the d20 rolls where it means something.
// Cleared when the die or the count changes, same as the Heropad's app.
let tmQuickAdv = null; // null | 'adv' | 'dis'
function tmSetQuickAdv(mode) {
  tmQuickAdv = tmQuickAdv === mode ? null : mode;
  for (const b of document.querySelectorAll('.tm-adv')) {
    b.classList.toggle('selected', b.dataset.mode === tmQuickAdv);
  }
}

function tmQuickRoll() {
  if (!tmSelectedDie) return;
  const qty = tmDiceQty;
  const mod = parseInt(document.getElementById('tm-qr-mod').value) || 0;
  // Through the shared engine, which is where crit detection and the
  // advantage rule live — this used to be a fourth hand-written roller, and
  // it had no notion of advantage at all.
  const adv = tmQuickAdv && tmSelectedDie === 20 && qty === 1 ? ' ' + tmQuickAdv : '';
  const parsed = diceParse(`${qty}d${tmSelectedDie}${mod ? (mod > 0 ? '+' : '') + mod : ''}${adv}`);
  if (!parsed) return;
  const result = diceRoll(parsed);
  const el = document.getElementById('tm-quick-result');
  el.className = result.crit ? 'tm-quick-crit' : result.fumble ? 'tm-quick-fumble' : '';
  const label = result.crit ? ' ★ CRIT' : result.fumble ? ' ☠ FUMBLE' : '';
  el.textContent = `${result.total} (${result.breakdown})${label}`;
}

/* ── HP Editor (modal) ────────────────────────────────── */
function tmApplyHp(mode) {
  const c = encounter.combatants[encounter.currentIndex];
  if (!c) return;
  const val = parseInt(document.getElementById('tm-hp-inp').value);
  if (!val || val <= 0) { document.getElementById('tm-hp-feedback').textContent = 'Enter an amount'; return; }

  const before = c.hp;
  if (mode === 'dmg') {
    c.hp = Math.max(0, c.hp - val);
    encSyncUnconscious(c);
  } else {
    c.hp = Math.min(c.maxHp, c.hp + val);
    encSyncUnconscious(c);
  }
  const delta = c.hp - before;
  encSave();
  renderEncHpRow(c.id);

  // Update modal HP bar + stat chip live
  const pct = c.maxHp > 0 ? (c.hp / c.maxHp) * 100 : 0;
  const barColor = pct > 50 ? 'var(--green)' : pct > 25 ? 'var(--amber)' : 'var(--red)';
  document.getElementById('tm-hp-bar').style.cssText = `width:${pct}%;background:${barColor};`;
  document.getElementById('tm-stats').querySelector('.tm-stat-val').innerHTML =
    `<span style="color:${barColor}">${c.hp}</span><span style="font-size:11px;font-weight:400;color:var(--text-dim)">/${c.maxHp}</span>`;

  // Feedback
  const fb = document.getElementById('tm-hp-feedback');
  fb.style.color = delta < 0 ? 'var(--red-text)' : 'var(--green-text)';
  fb.textContent = delta < 0 ? `−${Math.abs(delta)} → ${c.hp} HP` : delta > 0 ? `+${delta} → ${c.hp} HP` : 'No change';
  document.getElementById('tm-hp-inp').value = '';

  if (c.hp === 0) document.getElementById('tm-dead-badge').style.display = 'inline-block';
}

function tmApplyHpToTarget(mode) {
  if (!modalAttackResult?.targetId) return;
  const t = encounter.combatants.find(x => x.id === modalAttackResult.targetId);
  if (!t) return;
  const inp = document.getElementById('tm-target-hp-inp');
  const val = parseInt(inp?.value);
  const fb = document.getElementById('tm-target-hp-feedback');
  if (!val || val <= 0) { if (fb) fb.textContent = 'Enter an amount'; return; }

  const before = t.hp;
  if (mode === 'dmg') {
    t.hp = Math.max(0, t.hp - val);
    encSyncUnconscious(t);
  } else {
    t.hp = Math.min(t.maxHp, t.hp + val);
    encSyncUnconscious(t);
  }
  const delta = t.hp - before;
  encSave();
  renderEncHpRow(t.id);

  if (fb) {
    fb.style.color = delta < 0 ? 'var(--red-text)' : 'var(--green-text)';
    fb.textContent = delta < 0 ? `−${Math.abs(delta)} → ${t.hp} HP` : delta > 0 ? `+${delta} → ${t.hp} HP` : 'No change';
  }
  if (inp) inp.value = '';
}

/* ── Action Economy (C1) ──────────────────────────────── */
const TM_ACTIONS = [
  { key: 'action',   label: 'Action',       color: 'var(--accent)' },
  { key: 'bonus',    label: 'Bonus Action', color: 'var(--teal)'   },
  { key: 'reaction', label: 'Reaction',     color: 'var(--amber)'  },
  { key: 'movement', label: 'Movement',     color: 'var(--green)'  },
];
let tmActionState = { action: false, bonus: false, reaction: false, movement: false };

function tmResetActions() {
  tmActionState = { action: false, bonus: false, reaction: false, movement: false };
  renderTmActionChips();
}

function tmToggleAction(key) {
  tmActionState[key] = !tmActionState[key];
  renderTmActionChips();
}

function renderTmActionChips() {
  const el = document.getElementById('tm-action-chips');
  if (!el) return;
  el.innerHTML = TM_ACTIONS.map(a => {
    const used = tmActionState[a.key];
    return `<button class="tm-action-chip${used?' used':''}" style="--chip-color:${a.color}" onclick="tmToggleAction('${a.key}')" title="${used?'Used — click to undo':'Click to mark used'}">${used?'<s>'+a.label+'</s>':a.label}</button>`;
  }).join('');
}

/* ── Death Saves (C2) ─────────────────────────────────── */
function renderDeathSaves(c) {
  const zone = document.getElementById('tm-death-zone');
  if (!zone) return;
  const isDead = c.hp === 0;
  zone.style.display = isDead ? '' : 'none';
  if (!isDead) return;
  if (!c.deathSuccesses) c.deathSuccesses = 0;
  if (!c.deathFails) c.deathFails = 0;
  const bubble = (filled, color) => `<span style="width:18px;height:18px;border-radius:50%;display:inline-block;border:2px solid ${color};background:${filled?color:'transparent'};"></span>`;
  document.getElementById('tm-ds-success').innerHTML = [0,1,2].map(i => bubble(i < c.deathSuccesses, 'var(--green)')).join('');
  document.getElementById('tm-ds-fail').innerHTML    = [0,1,2].map(i => bubble(i < c.deathFails,    'var(--red)')).join('');
}

function tmRollDeathSave() {
  const c = encounter.combatants[encounter.currentIndex];
  if (!c || c.hp > 0) return;
  if (!c.deathSuccesses) c.deathSuccesses = 0;
  if (!c.deathFails) c.deathFails = 0;
  // A plain d20: no modifiers, no proficiency. Through the engine so there is
  // one place a die is rolled, not five.
  const roll = diceRoll(diceParse('1d20')).total;
  const res = document.getElementById('tm-ds-result');
  if (roll === 20) {
    c.hp = 1; c.deathSuccesses = 0; c.deathFails = 0;
    encSyncUnconscious(c);
    encSave(); renderEncHpRow(c.id); updateTurnModal();
    if (res) res.innerHTML = `<span style="color:var(--green-text)">★ Natural 20 — ${c.name} stabilises at 1 HP!</span>`;
    return;
  } else if (roll === 1) {
    c.deathFails = Math.min(3, c.deathFails + 2);
    if (res) res.innerHTML = `<span style="color:var(--red-text)">☠ Natural 1 — two failures!</span>`;
  } else if (roll >= 10) {
    c.deathSuccesses = Math.min(3, c.deathSuccesses + 1);
    if (res) res.innerHTML = `<span style="color:var(--green-text)">✓ ${roll} — success (${c.deathSuccesses}/3)</span>`;
  } else {
    c.deathFails = Math.min(3, c.deathFails + 1);
    if (res) res.innerHTML = `<span style="color:var(--red-text)">✗ ${roll} — failure (${c.deathFails}/3)</span>`;
  }
  if (c.deathSuccesses >= 3) {
    c.deathSuccesses = 0; c.deathFails = 0;
    if (res) res.innerHTML = `<span style="color:var(--green-text)">✓✓✓ ${c.name} is stable!</span>`;
  } else if (c.deathFails >= 3) {
    c.deathFails = 0; c.deathSuccesses = 0;
    if (res) res.innerHTML = `<span style="color:var(--red-text)">☠☠☠ ${c.name} is dead.</span>`;
  }
  encSave();
  renderDeathSaves(c);
}

/* ── Board Mode ───────────────────────────────────────── */
// The grid/tokens/drag/draw/touch engine (constants, rendering, event
// wiring) lives in board-shared.js, loaded above — shared with the player
// Battle Board (CLASS-1A/board.html) instead of hand-kept-in-sync copies.
// Only these two functions are specific to this page's modal chrome.

let boardModalLastFocusedEl = null;
function openBoardMode() {
  boardModalLastFocusedEl = document.activeElement;
  document.getElementById('board-overlay').classList.add('open');
  requestAnimationFrame(() => { boardFitZoom(); renderBoard(); });
  document.getElementById('board-modal').focus({ preventScroll: true });
}
function closeBoardMode() {
  document.getElementById('board-overlay').classList.remove('open');
  boardState = { pendingId: null, selectedIds: [], rangeFt: 0, dragging: null, _wasDragging: false,
    tool: 'move', penColor: boardState.penColor, drawingStroke: null,
    pendingProp: null, selectedPropId: null, draggingProp: null, propPreview: null };
  boardHoverInfo = null;
  document.querySelectorAll('.board-tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === 'move'));
  const inp = document.getElementById('board-range-input');
  if (inp) inp.value = '';
  if (boardModalLastFocusedEl && typeof boardModalLastFocusedEl.focus === 'function') boardModalLastFocusedEl.focus();
  boardModalLastFocusedEl = null;
}

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][tabindex]')) {
      e.preventDefault();
      e.target.click();
    }
    return;
  }
  if (document.getElementById('board-overlay').classList.contains('open')) {
    // Escape first disarms a prefab / deselects a prop, and only closes the
    // board once there's nothing left to put down — otherwise cancelling a
    // mis-picked prefab means losing the whole board view.
    if (!boardCancelPropMode()) closeBoardMode();
  } else if (document.getElementById('turn-modal-overlay').classList.contains('open')) closeTurnModal();
});
