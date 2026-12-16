// Page logic for admin.html. Extracted from the HTML so it can be linted,
// diffed and tested directly rather than regex-scraped out of markup.
// Loaded as a CLASSIC script, not a module: the page wires controls with
// inline onclick= handlers that resolve against globals, and top-level
// declarations here become globals exactly as they did inline. type="module"
// would scope them and silently break every handler.

// Runs after auth.js, so fbAuthReady/fsMergeSave are already defined.
const db = firebase.firestore();

let allCharacterOptions = [];

function escHtml(s) { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

/* Everything below the Campaigns section acts on ONE campaign: the one
   this tab is in (campaign.js). Its roster comes through campaignFetch —
   the repo file for the first campaign, the people added in the class
   toolkit for any other. */
const ADMIN_CAMPAIGN_ID = currentCampaignId();
const ADMIN_LEGACY = isLegacyCampaignId(ADMIN_CAMPAIGN_ID);

async function loadCharacterOptions() {
  const out = [];
  try {
    const roster = await campaignFetch('CLASS-1A/roster.json').then(r => r.json());
    for (const s of (roster.students || [])) {
      if (s.file) out.push({ id: fbCharacterKey('Student (1-A)', s.name), name: s.name, file: s.file });
    }
  } catch {}
  try {
    const snap = await campaignCollection(db, 'characters').get();
    snap.forEach(doc => {
      const data = doc.data();
      if (data._type === 'Custom') out.push({ id: doc.id, name: data.name || doc.id });
    });
  } catch {}
  return out;
}

/* editableCharacterFiles is newer than the user documents it belongs on.

   Inventory writes are scoped on the roster file, and every user assigned
   before that field existed has only the fbCharacterKey spelling. Without a
   backfill those players would open their sheet, find the money fields still
   disabled, and have no way to know why — so the ids are translated to files
   here, once, from the same roster the checkboxes are built from. Idempotent:
   a user who already has the field is left alone, and anybody with no
   assignments has nothing to translate. */
async function backfillEditableFiles(snap) {
  if (!ADMIN_LEGACY) return 0;   // a first-campaign repair; nothing to fill elsewhere
  const fileById = new Map(allCharacterOptions.filter(c => c.file).map(c => [c.id, c.file]));
  const writes = [];
  snap.forEach(doc => {
    const data = doc.data();
    if (Array.isArray(data.editableCharacterFiles)) return;
    const ids = data.editableCharacterIds || [];
    if (!ids.length) return;
    const files = ids.map(id => fileById.get(id)).filter(Boolean);
    writes.push(db.collection('users').doc(doc.id).update({ editableCharacterFiles: files }));
  });
  if (!writes.length) return 0;
  await Promise.all(writes);
  return writes.length;
}

async function loadUsers() {
  let snap = await db.collection('users').get();
  const filled = await backfillEditableFiles(snap).catch(() => 0);
  if (filled) snap = await db.collection('users').get();
  const tbody = document.getElementById('users-tbody');
  const tableWrap = document.getElementById('table-wrap');
  const emptyEl = document.getElementById('users-empty');
  tbody.innerHTML = '';
  tableWrap.style.display = snap.empty ? 'none' : '';
  emptyEl.style.display = snap.empty ? '' : 'none';
  snap.forEach(doc => {
    const uid = doc.id;
    const data = doc.data();
    const mine = campaignAssignments(data, ADMIN_CAMPAIGN_ID);
    const editable = new Set(mine.editableCharacterIds);
    // The first campaign has everyone; any other only those let into it.
    const member = ADMIN_LEGACY ? '' : `
          <label class="campaign-member"><input type="checkbox" id="member-${uid}"${mine.member ? ' checked' : ''}> Plays in this campaign</label>`;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escHtml(data.email || uid)}</td>
      <td>
        <select id="role-${uid}">
          <option value="pending" ${data.role === 'pending' ? 'selected' : ''}>pending</option>
          <option value="editor" ${data.role === 'editor' ? 'selected' : ''}>editor</option>
          <option value="admin" ${data.role === 'admin' ? 'selected' : ''}>admin</option>
        </select>
      </td>
      <td>
${member}
        <div class="char-picker" id="chars-${uid}">
          ${allCharacterOptions.map(c => `
            <label><input type="checkbox" value="${escHtml(c.id)}" data-file="${escHtml(c.file || '')}" ${editable.has(c.id) ? 'checked' : ''}> ${escHtml(c.name)}</label>
          `).join('')}
        </div>
        <button class="save-row-btn" onclick="saveUser('${uid}')">Save</button>
        <span class="row-saved" id="saved-${uid}">Saved ✓</span>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

async function saveUser(uid) {
  const role = document.getElementById('role-' + uid).value;
  const checks = document.querySelectorAll('#chars-' + uid + ' input[type=checkbox]:checked');
  const editableCharacterIds = [...checks].map(c => c.value);
  /* The same assignment, spelled the way the inventories collection is keyed.
     editableCharacterIds holds "Student (1-A)::Kibi Kankei"; an inventory
     document is named "kibi_kankei.json". firestore.rules needs the second
     spelling to scope a purse edit to its owner, so both are written here
     from one set of checkboxes and cannot drift. Custom characters have no
     roster file and so contribute nothing — they have no inventory either. */
  const editableCharacterFiles = [...checks].map(c => c.dataset.file).filter(Boolean);
  /* The role is site-wide; which characters are theirs is per campaign.
     The first campaign's stay the top-level fields the rules always read;
     any other's go under campaigns.{id}, and unticking "Plays in this
     campaign" removes the key, which is what takes their access away. */
  let update;
  if (ADMIN_LEGACY) {
    update = { role, editableCharacterIds, editableCharacterFiles };
  } else {
    const member = document.getElementById('member-' + uid);
    const plays = (member && member.checked) || editableCharacterIds.length > 0;
    update = {
      role,
      ['campaigns.' + ADMIN_CAMPAIGN_ID]: plays
        ? { editableCharacterIds, editableCharacterFiles }
        : firebase.firestore.FieldValue.delete(),
    };
  }
  try {
    await db.collection('users').doc(uid).update(update);
    const notice = document.getElementById('saved-' + uid);
    notice.classList.add('show');
    setTimeout(() => notice.classList.remove('show'), 1500);
  } catch (e) {
    alert('Could not save: ' + e.message);
  }
}

/* ── Granting currency / parts / points / items ─────────────
   The toolkit's Inventory tab reads out of the shared
   `mha-dnd/relationships-bundle` document (characters keyed by their
   roster filename), not the `characters` collection — so grants are
   written there.

   Writes go through a real transaction that reads and mutates inside
   the same transaction, rather than through fsMergeSave. fsMergeSave
   builds its write from a document the caller read *earlier*, and it
   resolves primitives local-wins; a grant issued while a player was
   editing HP on the same sheet would carry this page's stale copy of
   that field back over their edit. Reading inside the transaction
   closes that window entirely: the only fields this ever changes are
   the inventory ones it explicitly touches.
   ───────────────────────────────────────────────────────────── */
const FS_BUNDLE_DOC = campaignDoc(db, 'relationships-bundle');
// Inventories moved out of the bundle so the rules could protect them; the
// DM is the only role allowed to increase a purse.
const FS_INVENTORIES = campaignCollection(db, 'inventories');

// Kept deliberately in step with CLASS-1A/relationships.js — same keys, same
// labels, same handbook sources. A key that disagrees would write a counter
// the toolkit never renders.
const GRANT_CURRENCIES = [
  ['yen', '¥ Yen'], ['pp', 'Platinum (pp)'], ['gp', 'Gold (gp)'],
  ['ep', 'Electrum (ep)'], ['sp', 'Silver (sp)'], ['cp', 'Copper (cp)'],
];
const GRANT_PARTS = [
  ['basic', 'Basic Part (suit, ¥2,000)'], ['pro', 'Pro Part (suit, ¥5,000)'],
  ['advMod', 'Advanced Mod (suit, ¥10,000)'], ['basicTech', 'Basic Tech Part (¥2,000)'],
  ['advanced', 'Advanced Part (¥5,000)'], ['uniqueMod', 'Unique Mod (¥10,000)'],
];
const GRANT_POINTS = [
  ['plusUltra', 'Plus Ultra (cap 1)'], ['ftp', 'Free Time Points'],
  ['awakening', 'Awakening Points (cap 3)'], ['tacticalSurge', 'Tactical Surge uses'],
  ['impactFrame', 'Impact Frame uses'],
];
const MISSION_FTP = [['1','D-rank — 1 FTP'],['2','C-rank — 2 FTP'],['3','B-rank — 3 FTP'],
                     ['4','A-rank — 4 FTP'],['5','S-rank — 5 FTP']];

/* ── The ledger ─────────────────────────────────────────────────────
   Grants are the other half of a character's statement — the shop
   records what they spent, this records what you gave them. Both append
   to mha-dnd/ledger, which the Heropad's Bank app reads.

   The ENTRY SHAPE is documented in full at the top of shop.js and must
   stay identical in all three files; verify-ledger.js fails if they
   drift. CURRENCY_TO_YEN is likewise kept in step with shop.js — it is
   what lets a grant of gold show up as a yen figure on the statement.
   ─────────────────────────────────────────────────────────────────── */
const FS_LEDGER_DOC = campaignDoc(db, 'ledger');
const MAX_LEDGER_ENTRIES = 400;
const CURRENCY_TO_YEN = { yen: 1, cp: 10, sp: 100, ep: 500, gp: 1000, pp: 10000 };

let rosterStudents = [];

function genId(prefix) {
  return prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function ledgerEntry(file, kind, label, unit, amount, yenValue) {
  return { id: genId('led'), ts: Date.now(), file, kind, label, unit, amount, yen: yenValue };
}

function appendToLedger(snap, additions) {
  const data = (snap && snap.exists && snap.data()) || {};
  const existing = Array.isArray(data.entries) ? data.entries : [];
  const merged = existing.concat(additions);
  return Object.assign({}, data, {
    entries: merged.length > MAX_LEDGER_ENTRIES ? merged.slice(merged.length - MAX_LEDGER_ENTRIES) : merged,
  });
}

// The counter a grant is about to move, read before and after so the ledger
// records the actual delta rather than the number typed into the form. They
// differ whenever mode is "set" — and differ per character, since each starts
// from their own balance. Items have no counter to compare, so they return
// null and the entry records the quantity added instead.
function grantCounterValue(inv, spec) {
  if (spec.kind === 'item') return null;
  if (spec.kind === 'pool') {
    const target = String(spec.poolName || '').trim().toLowerCase();
    const pool = (inv.pools || []).find(p => String(p.name || '').trim().toLowerCase() === target);
    return pool ? (pool.value || 0) : 0;
  }
  const field = spec.kind === 'currency' ? 'currency' : spec.kind === 'parts' ? 'parts' : 'points';
  return (inv[field] || {})[spec.key] || 0;
}

async function loadRecipients() {
  try {
    const roster = await campaignFetch('CLASS-1A/roster.json').then(r => r.json());
    rosterStudents = (roster.students || []).filter(s => s.file);
  } catch { rosterStudents = []; }
  const box = document.getElementById('grant-recipients');
  box.innerHTML = rosterStudents.map(s => `
    <label>
      <input type="checkbox" value="${escHtml(s.file)}" data-pc="${s.is_pc ? '1' : '0'}">
      ${escHtml(s.name)}${s.is_pc ? ' <span class="grant-pc-tag">PC</span>' : ''}
    </label>`).join('') || (ADMIN_LEGACY ? '<em>Roster unavailable.</em>'
      : '<em>Nobody in this campaign yet — add the party in the class toolkit first.</em>');
}

function selectRecipients(which) {
  document.querySelectorAll('#grant-recipients input[type=checkbox]').forEach(cb => {
    cb.checked = which === 'all' ? true
               : which === 'pc'  ? cb.dataset.pc === '1'
               : false;
  });
}

function optionsHtml(pairs) {
  return pairs.map(([v, label]) => `<option value="${escHtml(v)}">${escHtml(label)}</option>`).join('');
}

// The "what" half of the form. Rebuilt on every type change because each
// grant kind needs genuinely different inputs — an item needs a name and
// notes, a currency needs a denomination and an amount.
function renderGrantTarget() {
  const kind = document.getElementById('grant-kind').value;
  const el = document.getElementById('grant-target');
  const modeField = document.getElementById('grant-mode-field');

  // Items always append; "set to exact value" is meaningless for them.
  modeField.style.display = kind === 'item' ? 'none' : '';

  if (kind === 'item') {
    el.innerHTML = `
      <div class="grant-field"><label for="grant-item-name">Item name</label>
        <input id="grant-item-name" type="text" placeholder="Standard Hero Medkit"></div>
      <div class="grant-field"><label for="grant-amount">Quantity</label>
        <input id="grant-amount" type="number" min="1" value="1"></div>
      <div class="grant-field"><label for="grant-item-notes">Notes</label>
        <textarea id="grant-item-notes" rows="2" placeholder="Effect, weight, where it came from"></textarea></div>`;
    return;
  }
  if (kind === 'pool') {
    el.innerHTML = `
      <div class="grant-field"><label for="grant-pool-name">Pool name</label>
        <input id="grant-pool-name" type="text" list="dl-grant-pool" placeholder="Fury Points">
        <datalist id="dl-grant-pool">
          ${['Fury Points','Speed Points','Protective Points','Hot Points','Cold Points','Quirk Charges','Charges','Smash %']
            .map(v => `<option value="${v}">`).join('')}
        </datalist></div>
      <div class="grant-field"><label for="grant-amount">Amount</label>
        <input id="grant-amount" type="number" value="1"></div>
      <div class="grant-field"><label for="grant-pool-max">Maximum (optional)</label>
        <input id="grant-pool-max" type="number" min="0" placeholder="leave blank for uncapped"></div>`;
    return;
  }

  const pairs = kind === 'currency' ? GRANT_CURRENCIES : kind === 'parts' ? GRANT_PARTS : GRANT_POINTS;
  const isPoints = kind === 'points';
  el.innerHTML = `
    <div class="grant-field"><label for="grant-key">${isPoints ? 'Point' : kind === 'parts' ? 'Part' : 'Denomination'}</label>
      <select id="grant-key" ${isPoints ? 'onchange="syncFtpHelper()"' : ''}>${optionsHtml(pairs)}</select></div>
    <div class="grant-field"><label for="grant-amount">Amount</label>
      <input id="grant-amount" type="number" value="${isPoints ? 1 : 100}"></div>
    ${isPoints ? `
    <div class="grant-field" id="grant-ftp-helper" style="display:none;">
      <label for="grant-ftp-rank">Mission rank</label>
      <select id="grant-ftp-rank" onchange="document.getElementById('grant-amount').value = this.value;">
        ${optionsHtml(MISSION_FTP)}
      </select>
    </div>` : ''}`;
  if (isPoints) syncFtpHelper();
}

// FTP is the one point type the handbook awards on a fixed per-mission
// scale, so offer that scale rather than making the DM remember it.
function syncFtpHelper() {
  const helper = document.getElementById('grant-ftp-helper');
  if (!helper) return;
  helper.style.display = document.getElementById('grant-key').value === 'ftp' ? '' : 'none';
}

function setGrantStatus(text, cls) {
  const el = document.getElementById('grant-status');
  el.textContent = text;
  el.className = cls || '';
}

function logGrant(text) {
  const wrap = document.getElementById('grant-log-wrap');
  const list = document.getElementById('grant-log');
  wrap.style.display = '';
  const li = document.createElement('li');
  li.textContent = `${new Date().toLocaleTimeString()} — ${text}`;
  list.prepend(li);
}

// Applies one grant to one character's inventory, in place. Split out from
// the transaction so the same rules apply to every recipient and so the
// clamping logic sits in one readable place.
function applyGrantToInventory(inv, spec) {
  const { kind, key, amount, mode, itemName, itemNotes, poolName, poolMax } = spec;

  if (kind === 'item') {
    inv.items = Array.isArray(inv.items) ? inv.items : [];
    inv.items.push({ id: genId('item'), name: itemName, qty: Math.max(1, amount), notes: itemNotes || '' });
    return;
  }

  if (kind === 'pool') {
    inv.pools = Array.isArray(inv.pools) ? inv.pools : [];
    const target = poolName.trim().toLowerCase();
    let pool = inv.pools.find(p => String(p.name || '').trim().toLowerCase() === target);
    if (!pool) {
      pool = { id: genId('pool'), name: poolName.trim(), value: 0, max: null };
      inv.pools.push(pool);
    }
    pool.value = Math.max(0, mode === 'set' ? amount : (pool.value || 0) + amount);
    if (poolMax !== null) pool.max = poolMax;
    return;
  }

  const field = kind === 'currency' ? 'currency' : kind === 'parts' ? 'parts' : 'points';
  inv[field] = inv[field] || {};
  const current = inv[field][key] || 0;
  // Floored at 0 so a negative amount reads as "spend/deduct" without ever
  // driving a counter below empty.
  inv[field][key] = Math.max(0, mode === 'set' ? amount : current + amount);
}

function readGrantForm() {
  const kind = document.getElementById('grant-kind').value;
  const amountEl = document.getElementById('grant-amount');
  const amount = parseInt(amountEl?.value, 10);
  if (isNaN(amount)) return { error: 'Enter an amount.' };

  const spec = {
    kind,
    mode: document.getElementById('grant-mode').value,
    amount,
    key: document.getElementById('grant-key')?.value,
  };

  if (kind === 'item') {
    spec.itemName = document.getElementById('grant-item-name').value.trim();
    spec.itemNotes = document.getElementById('grant-item-notes').value.trim();
    if (!spec.itemName) return { error: 'Give the item a name.' };
    if (amount < 1) return { error: 'Quantity must be at least 1.' };
  }
  if (kind === 'pool') {
    spec.poolName = document.getElementById('grant-pool-name').value.trim();
    if (!spec.poolName) return { error: 'Give the pool a name.' };
    const rawMax = document.getElementById('grant-pool-max').value;
    spec.poolMax = rawMax === '' ? null : Math.max(0, parseInt(rawMax, 10) || 0);
  }
  return { spec };
}

function grantSummary(spec) {
  if (spec.kind === 'item') return `${spec.amount}× ${spec.itemName}`;
  const verb = spec.mode === 'set' ? 'set to' : (spec.amount < 0 ? 'deducted' : 'granted');
  if (spec.kind === 'pool') return `${spec.poolName} ${verb} ${Math.abs(spec.amount)}`;
  const table = spec.kind === 'currency' ? GRANT_CURRENCIES : spec.kind === 'parts' ? GRANT_PARTS : GRANT_POINTS;
  const label = (table.find(([k]) => k === spec.key) || [null, spec.key])[1];
  return `${label} ${verb} ${Math.abs(spec.amount)}`;
}

async function applyGrant() {
  const files = [...document.querySelectorAll('#grant-recipients input[type=checkbox]:checked')].map(cb => cb.value);
  if (!files.length) { setGrantStatus('Pick at least one recipient.', 'err'); return; }

  const { spec, error } = readGrantForm();
  if (error) { setGrantStatus(error, 'err'); return; }

  const btn = document.getElementById('grant-apply-btn');
  btn.disabled = true;
  setGrantStatus('Granting…', '');
  try {
    // One transaction per recipient: they are separate documents now, and
    // a single failure should not take the rest of the grant with it.
    //
    // "No inventory document yet" and "the write blew up" are different
    // problems with different fixes — the first wants the migration button
    // below, the second wants the actual error read. Lumping a thrown
    // exception in with the missing ones reported a permission failure or a
    // dropped connection as "not yet in the bundle", which sends the DM to
    // re-run a migration that was never the problem.
    const missing = [];
    const failed = [];
    for (const file of files) {
      try {
        await db.runTransaction(async (tx) => {
          const invRef = FS_INVENTORIES.doc(file);
          const invSnap = await tx.get(invRef);
          const ledgerSnap = await tx.get(FS_LEDGER_DOC);
          /* The first campaign's inventories were all made by the migration
             below, so one missing there is worth reporting. In any other
             campaign the party is added in the toolkit, nobody has run
             anything, and the first grant is the natural moment for a purse
             to exist — so it is created here (only the DM may create one). */
          if (!invSnap.exists && ADMIN_LEGACY) { missing.push(file); return; }
          const inv = (invSnap.exists && invSnap.data()) || {};

          const before = grantCounterValue(inv, spec);
          applyGrantToInventory(inv, spec);
          const after = grantCounterValue(inv, spec);
          const delta = before === null ? Math.max(1, spec.amount) : after - before;

          const entry = ledgerEntry(file, spec.kind, grantSummary(spec),
            spec.kind === 'currency' ? spec.key : null, delta,
            spec.kind === 'currency' ? delta * (CURRENCY_TO_YEN[spec.key] || 0) : 0);

          tx.set(invRef, inv);
          tx.set(FS_LEDGER_DOC, appendToLedger(ledgerSnap, [entry]));
        });
      } catch (e) {
        console.error('[admin] grant to ' + file + ' failed:', e);
        failed.push({ file, message: e.code || e.message || String(e) });
      }
    }

    const nameOf = f => (rosterStudents.find(s => s.file === f) || {}).name || f;
    const granted = files.length - missing.length - failed.length;
    logGrant(`${grantSummary(spec)} → ${granted} character${granted === 1 ? '' : 's'}`);

    const notes = [];
    if (missing.length) notes.push(`no inventory yet (run the migration below): ${missing.map(nameOf).join(', ')}`);
    if (failed.length) notes.push(`failed: ${failed.map(f => `${nameOf(f.file)} — ${f.message}`).join('; ')}`);
    setGrantStatus(
      notes.length
        ? `Granted to ${granted}. ${notes.join('. ')}`
        : `Granted to ${granted} character${granted === 1 ? '' : 's'} ✓`,
      failed.length ? 'err' : missing.length ? 'warn' : 'ok'
    );
  } catch (e) {
    setGrantStatus('Could not grant: ' + e.message, 'err');
  } finally {
    btn.disabled = false;
  }
}

/* ── Campaigns ───────────────────────────────────────────────────────
   The registry the dashboard's picker draws (see campaign.js). One
   document per campaign in `games`. The first campaign is listed whether
   or not it has a document: saving it here is what creates one, and only
   then do its name and tools stop being the defaults.

   Nothing deletes a campaign from here. Archive folds it away; a delete
   would orphan everything filed under it, and that is not a button.
   ─────────────────────────────────────────────────────────────────── */
let campaignRows = [];          // normalized campaigns, saved or not
const unsavedCampaigns = new Set();

function setCampaignStatus(text, cls) {
  const el = document.getElementById('campaign-status');
  if (!el) return;
  el.textContent = text;
  el.className = cls || '';
}

async function loadCampaigns() {
  let docs = [];
  try {
    const snap = await db.collection('games').get();
    snap.forEach(d => docs.push({ id: d.id, data: d.data() }));
  } catch (e) {
    setCampaignStatus('Could not read the campaign list (' + (e.code || e.message)
      + '). If this says permission-denied, the rules for `games` have not been deployed yet.', 'err');
  }
  campaignRows = buildCampaignRegistry(docs);
  renderCampaigns();
}

// Says, above everything campaign-specific, which campaign that is.
function showAdminCampaign() {
  const el = document.getElementById('admin-campaign');
  if (!el) return;
  const c = campaignRows.find(r => r.id === ADMIN_CAMPAIGN_ID);
  el.innerHTML = `Users, grants and inventories below are for <strong>${escHtml(c ? c.name : ADMIN_CAMPAIGN_ID)}</strong>.`
    + ' To manage another campaign, pick it on the dashboard first.';
}

function campaignEditor(c) {
  const opt = (values, current, label) => values.map(v =>
    `<option value="${v}"${v === current ? ' selected' : ''}>${escHtml(label ? label(v) : v)}</option>`).join('');
  const tools = CAMPAIGN_TOOLS.map(t => `
        <label${t.firstOnly && !c.legacy ? ' class="campaign-tool-off" title="Written for the first campaign; no other campaign has its content"' : ''}><input type="checkbox" data-tool="${t.key}"${campaignToolOn(c, t.key) ? ' checked' : ''}${t.firstOnly && !c.legacy ? ' disabled' : ''}> ${escHtml(t.name)}${t.dm ? ' <span class="grant-pc-tag">DM</span>' : ''}${t.firstOnly && !c.legacy ? ' <span class="grant-pc-tag">first campaign only</span>' : ''}</label>`).join('');
  const tag = c.legacy ? ' · first campaign' : '';
  return `
    <details class="campaign-edit" data-id="${c.id}"${unsavedCampaigns.has(c.id) ? ' open' : ''}>
      <summary>${campaignIconSvg(c.icon, 'btn-ico')} <strong>${escHtml(c.name)}</strong>
        <span class="campaign-edit-meta">${escHtml(c.status)}${tag}${unsavedCampaigns.has(c.id) ? ' · not saved' : ''}</span></summary>
      <div class="campaign-edit-grid">
        <div class="grant-field"><label>Name</label><input data-f="name" maxlength="60" value="${escHtml(c.name)}"></div>
        <div class="grant-field"><label>Setting <span class="campaign-edit-hint">the header line, e.g. “U.A. High School”</span></label><input data-f="setting" maxlength="60" value="${escHtml(c.setting)}"></div>
        <div class="grant-field"><label>Party <span class="campaign-edit-hint">what the players are, e.g. “Class 1-A”</span></label><input data-f="party" maxlength="40" value="${escHtml(c.party)}"></div>
        <div class="grant-field"><label>Status</label><select data-f="status">${opt(CAMPAIGN_STATUSES, c.status, v =>
          ({ active: 'Active — players can open it', draft: 'Draft — only you', archived: 'Archived' })[v])}</select></div>
        <div class="grant-field"><label>Icon</label><select data-f="icon">${opt(Object.keys(CAMPAIGN_ICONS), c.icon)}</select></div>
        <div class="grant-field"><label>Colour</label><select data-f="accent">${opt(CAMPAIGN_ACCENTS, c.accent)}</select></div>
        <div class="grant-field"><label>Order <span class="campaign-edit-hint">lower comes first</span></label><input data-f="order" type="number" step="1" value="${escHtml(c.order)}"></div>
      </div>
      <div class="grant-label">Tools on this campaign's dashboard</div>
      <div class="char-picker campaign-tools">${tools}
      </div>
      <button type="button" class="save-row-btn" onclick="saveCampaign('${c.id}')">Save campaign</button>
      <a class="campaign-edit-open" href="index.html?c=${encodeURIComponent(c.id)}">Open its dashboard →</a>
    </details>`;
}

function renderCampaigns() {
  const list = document.getElementById('campaign-list');
  if (!list) return;
  list.innerHTML = campaignRows.map(campaignEditor).join('');
}

function addCampaign() {
  const id = campaignSlug('campaign');
  const order = Math.max(0, ...campaignRows.map(c => c.order)) + 10;
  campaignRows.push(normalizeCampaign(id, { name: 'New campaign', status: 'draft', order }));
  unsavedCampaigns.add(id);
  renderCampaigns();
  setCampaignStatus('Added a draft — fill it in and save it.', 'warn');
}

async function saveCampaign(id) {
  const box = document.querySelector(`.campaign-edit[data-id="${id}"]`);
  if (!box) return;
  const field = (f) => box.querySelector(`[data-f="${f}"]`).value;
  const tools = {};
  box.querySelectorAll('input[data-tool]').forEach(cb => { tools[cb.dataset.tool] = cb.checked; });
  const raw = {
    name: field('name'), setting: field('setting'), party: field('party'),
    status: field('status'), icon: field('icon'), accent: field('accent'),
    order: Number(field('order')), tools,
  };
  // Round-tripped through the same normalizer the picker uses, so what is
  // stored is exactly what will be shown.
  const c = normalizeCampaign(id, raw);
  const doc = {
    name: c.name, setting: c.setting, party: c.party, status: c.status,
    icon: c.icon, accent: c.accent, order: c.order, tools: raw.tools,
    updatedAt: new Date().toISOString(),
  };
  if (c.status !== 'active' && !campaignRows.some(r => r.id !== id && r.status === 'active')) {
    if (!confirm('Every other campaign is archived or a draft. Saving this leaves players with no campaign to pick. Save anyway?')) return;
  }
  try {
    await db.collection('games').doc(id).set(doc);
    unsavedCampaigns.delete(id);
    campaignRows = campaignRows.map(r => (r.id === id ? c : r))
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    renderCampaigns();
    setCampaignStatus(`Saved “${c.name}”.`, 'ok');
  } catch (e) {
    setCampaignStatus(`Could not save “${c.name}”: ${e.code || e.message}`, 'err');
  }
}

document.addEventListener('auth-state-changed', async (state) => {
  const { role } = state.detail;
  const gate = document.getElementById('gate-message');
  const body = document.getElementById('admin-body');
  if (role !== 'admin') {
    gate.style.display = '';
    body.style.display = 'none';
    gate.textContent = state.detail.user ? 'You do not have admin access.' : 'Sign in with an admin account to view this page.';
    return;
  }
  gate.style.display = 'none';
  body.style.display = '';
  loadCampaigns().then(showAdminCampaign);
  allCharacterOptions = await loadCharacterOptions();
  await loadUsers();
  await loadRecipients();
  renderGrantTarget();
});


/* ── One-time migration ─────────────────────────────────────────────
   Copies each character's inventory out of the shared bundle into its own
   document, where the rules can protect it. Creating an inventory is
   admin-only, so this belongs here.

   Safe to run more than once: it never overwrites an inventory that
   already exists, so a second run only picks up characters added since
   the first. The bundle's copies are left exactly where they are —
   nothing reads them once this has run, and leaving them means a bad day
   can be undone without anyone's money disappearing.
   ─────────────────────────────────────────────────────────────────── */
async function migrateInventories() {
  const btn = document.getElementById('migrate-btn');
  const out = document.getElementById('migrate-status');
  if (btn) btn.disabled = true;
  if (out) out.textContent = 'Migrating…';
  try {
    const snap = await FS_BUNDLE_DOC.get();
    const characters = (snap.exists && snap.data().characters) || {};
    const moved = [];
    const skipped = [];
    for (const [file, character] of Object.entries(characters)) {
      const ref = FS_INVENTORIES.doc(file);
      const existing = await ref.get();
      if (existing.exists) { skipped.push(file); continue; }
      await ref.set(character.inventory || {});
      moved.push(file);
    }
    if (out) {
      out.textContent = moved.length
        ? `Moved ${moved.length} inventor${moved.length === 1 ? 'y' : 'ies'}` +
          (skipped.length ? `, left ${skipped.length} already in place.` : '.')
        : `Nothing to move — all ${skipped.length} are already in place.`;
    }
  } catch (e) {
    if (out) out.textContent = 'Migration failed: ' + (e.code || e.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}
