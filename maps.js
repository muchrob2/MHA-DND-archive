/* ============================================================
   maps.js — the Maps tab: a grid of the campaign's maps that every
   player can open, and the DM's tools for adding them.

   Storage, per campaign (campaignDoc picks mha-dnd/* or games/{id}/state/*):
     maps          { maps: [{ id, title, caption, added }] }   what players see
     maps-hidden   { maps: [...] }                             DM-only; a player
                                                               session never reads it
     map-<id>      { src: 'data:image/...' }                   one image per document,
                                                               so each map has its own 1 MiB

   firestore.rules makes all three admin-only to write. The hidden list is
   kept in a separate document rather than flagged inside "maps" so that a
   hidden map's title never lands in a player's browser — the spoiler line
   is about the fetch, not about what is drawn.
   ============================================================ */

const db = firebase.firestore();

const IS_DM_SESSION = (() => {
  try { return sessionStorage.getItem('mha-role') === 'dm'; } catch { return false; }
})();

let visibleMaps = [];
let hiddenMaps = [];
let isAdmin = false;
let editingId = null;          // null = adding a new map
const imageCache = new Map();  // id -> data URL

const MAX_DATA_URL = 900000;   // characters; a Firestore document tops out at 1 MiB

const escHtml = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const canEdit = () => IS_DM_SESSION && isAdmin;

/* ─── Loading ─────────────────────────────────────────────── */

async function loadMaps() {
  const status = document.getElementById('maps-status');
  try {
    const snap = await campaignDoc(db, 'maps').get();
    visibleMaps = (snap.exists && Array.isArray(snap.data().maps)) ? snap.data().maps : [];
    if (IS_DM_SESSION) {
      const hid = await campaignDoc(db, 'maps-hidden').get();
      hiddenMaps = (hid.exists && Array.isArray(hid.data().maps)) ? hid.data().maps : [];
    }
    status.textContent = '';
  } catch (e) {
    console.error('[maps] could not load:', e);
    status.textContent = 'Couldn’t load the maps. Check your connection and refresh.';
    return;
  }
  renderGrid();
}

async function loadImage(id) {
  if (imageCache.has(id)) return imageCache.get(id);
  const snap = await campaignDoc(db, 'map-' + id).get();
  const src = snap.exists ? snap.data().src : '';
  imageCache.set(id, src);
  return src;
}

/* ─── Grid ────────────────────────────────────────────────── */

function cardHtml(m, hidden) {
  const dm = canEdit() ? `
    <div class="map-card-actions">
      <button type="button" class="maps-btn maps-btn--small" onclick="openMapForm('${m.id}')">Edit</button>
      <button type="button" class="maps-btn maps-btn--small" onclick="toggleMapHidden('${m.id}')">${hidden ? 'Show to players' : 'Hide from players'}</button>
      <button type="button" class="maps-btn maps-btn--small maps-btn--danger" onclick="deleteMap('${m.id}')">Delete</button>
    </div>` : '';
  return `
    <article class="map-card${hidden ? ' is-hidden' : ''}" data-map-id="${m.id}">
      <button type="button" class="map-card-open" onclick="openMapViewer('${m.id}')" aria-label="Open map: ${escHtml(m.title)}">
        <span class="map-thumb"><img class="map-thumb-img" alt="" data-thumb="${m.id}"></span>
      </button>
      <div class="map-card-body">
        <h3 class="map-card-title">${escHtml(m.title)}${hidden ? ' <span class="map-hidden-badge">Hidden</span>' : ''}</h3>
        ${m.caption ? `<p class="map-card-caption">${escHtml(m.caption)}</p>` : ''}
      </div>
      ${dm}
    </article>`;
}

function renderGrid() {
  document.getElementById('maps-dm-bar').hidden = !canEdit();
  const grid = document.getElementById('maps-grid');
  const all = [...visibleMaps.map(m => [m, false]), ...(canEdit() ? hiddenMaps.map(m => [m, true]) : [])];
  if (!all.length) {
    grid.innerHTML = `<div class="maps-empty">
      <svg class="maps-empty-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3 3 5.5v15L9 18l6 3 6-2.5v-15L15 6z"/><path d="M9 3v15M15 6v15"/></svg>
      No maps yet.${canEdit() ? ' Use “Add map” to put the first one up.' : ' Your DM hasn’t shared any.'}</div>`;
    return;
  }
  grid.innerHTML = all.map(([m, hidden]) => cardHtml(m, hidden)).join('');
  for (const [m] of all) {
    loadImage(m.id).then(src => {
      const img = grid.querySelector(`img[data-thumb="${m.id}"]`);
      if (img && src) img.src = src;
    }).catch(e => console.error('[maps] image ' + m.id + ':', e));
  }
}

/* ─── Viewer ──────────────────────────────────────────────── */

let viewerReturnFocus = null;

async function openMapViewer(id) {
  const m = visibleMaps.find(x => x.id === id) || hiddenMaps.find(x => x.id === id);
  if (!m) return;
  viewerReturnFocus = document.activeElement;
  const viewer = document.getElementById('map-viewer');
  document.getElementById('map-viewer-title').textContent = m.title;
  document.getElementById('map-viewer-caption').textContent = m.caption || '';
  const img = document.getElementById('map-viewer-img');
  img.alt = 'Map: ' + m.title;
  img.src = await loadImage(id);
  setZoom(false);
  viewer.hidden = false;
  document.getElementById('map-zoom-btn').focus();
}

function closeMapViewer() {
  document.getElementById('map-viewer').hidden = true;
  if (viewerReturnFocus) viewerReturnFocus.focus();
}

function setZoom(on) {
  document.getElementById('map-viewer-scroll').classList.toggle('is-zoomed', on);
  document.getElementById('map-zoom-btn').textContent = on ? 'Fit to screen' : 'Zoom in';
}
function toggleMapZoom() {
  setZoom(!document.getElementById('map-viewer-scroll').classList.contains('is-zoomed'));
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!document.getElementById('map-form').hidden) closeMapForm();
  else if (!document.getElementById('map-viewer').hidden) closeMapViewer();
});

/* ─── DM: add / edit / hide / delete ──────────────────────── */

function openMapForm(id) {
  if (!canEdit()) return;
  editingId = id || null;
  const m = id ? (visibleMaps.find(x => x.id === id) || hiddenMaps.find(x => x.id === id)) : null;
  document.getElementById('map-form-title').textContent = m ? 'Edit map' : 'Add map';
  document.getElementById('map-form-name').value = m ? m.title : '';
  document.getElementById('map-form-caption').value = m ? (m.caption || '') : '';
  document.getElementById('map-form-hidden').checked = !!(m && hiddenMaps.some(x => x.id === m.id));
  document.getElementById('map-form-file').value = '';
  document.getElementById('map-form-file-row').hidden = !!m;   // the image itself isn't replaced on edit
  document.getElementById('map-form-error').textContent = '';
  document.getElementById('map-form').hidden = false;
  document.getElementById('map-form-name').focus();
}

function closeMapForm() {
  document.getElementById('map-form').hidden = true;
  editingId = null;
}

function readAsDataUrl(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

// Raster images are redrawn onto a canvas and re-encoded until they fit in
// one document. SVG is kept as-is, since it's usually small and stays sharp.
async function imageToDataUrl(file) {
  if (file.type === 'image/svg+xml') {
    const url = await readAsDataUrl(file);
    if (url.length > MAX_DATA_URL) throw new Error('That SVG is too large (over about 650 KB).');
    return url;
  }
  const url = await readAsDataUrl(file);
  const img = await new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('That file could not be read as an image.'));
    i.src = url;
  });
  for (const maxSide of [2400, 2000, 1600, 1280, 1024]) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const q of [0.85, 0.75, 0.65]) {
      const out = canvas.toDataURL('image/jpeg', q);
      if (out.length <= MAX_DATA_URL) return out;
    }
  }
  throw new Error('That image is too large even after shrinking it.');
}

async function writeLists() {
  await campaignDoc(db, 'maps').set({ maps: visibleMaps });
  await campaignDoc(db, 'maps-hidden').set({ maps: hiddenMaps });
}

async function saveMapForm() {
  if (!canEdit()) return;
  const err = document.getElementById('map-form-error');
  const btn = document.getElementById('map-form-save');
  const title = document.getElementById('map-form-name').value.trim();
  const caption = document.getElementById('map-form-caption').value.trim();
  const hidden = document.getElementById('map-form-hidden').checked;
  if (!title) { err.textContent = 'Give the map a title.'; return; }
  btn.disabled = true;
  err.textContent = '';
  try {
    await fbAuthReady;
    if (editingId) {
      const id = editingId;
      const m = visibleMaps.find(x => x.id === id) || hiddenMaps.find(x => x.id === id);
      const entry = { ...m, title, caption };
      visibleMaps = visibleMaps.filter(x => x.id !== id);
      hiddenMaps = hiddenMaps.filter(x => x.id !== id);
      (hidden ? hiddenMaps : visibleMaps).push(entry);
    } else {
      const file = document.getElementById('map-form-file').files[0];
      if (!file) { err.textContent = 'Choose an image file.'; btn.disabled = false; return; }
      const src = await imageToDataUrl(file);
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      await campaignDoc(db, 'map-' + id).set({ src });
      imageCache.set(id, src);
      (hidden ? hiddenMaps : visibleMaps).push({ id, title, caption, added: Date.now() });
    }
    await writeLists();
    closeMapForm();
    renderGrid();
  } catch (e) {
    console.error('[maps] save failed:', e);
    err.textContent = e && e.message && !/permission/i.test(e.message)
      ? e.message
      : 'Couldn’t save. Make sure you’re signed in as the DM.';
  } finally {
    btn.disabled = false;
  }
}

async function toggleMapHidden(id) {
  if (!canEdit()) return;
  const inVisible = visibleMaps.find(x => x.id === id);
  if (inVisible) {
    visibleMaps = visibleMaps.filter(x => x.id !== id);
    hiddenMaps.push(inVisible);
  } else {
    const m = hiddenMaps.find(x => x.id === id);
    if (!m) return;
    hiddenMaps = hiddenMaps.filter(x => x.id !== id);
    visibleMaps.push(m);
  }
  try { await writeLists(); } catch (e) { console.error('[maps] hide/show failed:', e); alert('Couldn’t save that change.'); }
  renderGrid();
}

async function deleteMap(id) {
  if (!canEdit()) return;
  const m = visibleMaps.find(x => x.id === id) || hiddenMaps.find(x => x.id === id);
  if (!m || !confirm(`Delete the map “${m.title}”? This can’t be undone.`)) return;
  visibleMaps = visibleMaps.filter(x => x.id !== id);
  hiddenMaps = hiddenMaps.filter(x => x.id !== id);
  try {
    await writeLists();
    await campaignDoc(db, 'map-' + id).delete();
    imageCache.delete(id);
  } catch (e) { console.error('[maps] delete failed:', e); alert('Couldn’t delete that map.'); }
  renderGrid();
}

/* ─── Start ───────────────────────────────────────────────── */

document.addEventListener('auth-state-changed', (e) => {
  const was = canEdit();
  isAdmin = e.detail.role === 'admin';
  if (canEdit() !== was) renderGrid();
});

loadMaps();
