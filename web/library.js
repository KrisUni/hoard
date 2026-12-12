// Assets, VFX, Textures and Materials tabs of the library browser (viewer.js runs the Animations tab, proposals.js
// the Proposals tab). Ctrl/Shift-click selects several items; Move and Delete queue actions (actions.py) shown in the
// Actions panel, where loose-file actions are applied and Unreal/Blender ones wait for Claude's executors. Items come from
// /api/lib (library.py indexes the Unreal project, the Fab packs, the Blender kit library, texture folders and zips);
// the page polls /api/lib/version and reloads when the libraries change. Left: sources and folders; middle: a grid of
// previews; right: the picked item, viewed as an image, a tiled texture, a flipbook played frame by frame, a mesh in 3D,
// or a texture set on a sphere, with its tags and paths. Picks go to library_picks.json. Shortlists in lists/*.json
// with "tab" set show at the top of that tab; ?tab=<tab>, ?list=<name>, ?q=<text>, ?src=<source>[/<folder>],
// ?item=<id> and ?view=<3D|Play|Image|Tiled|Sphere> open one.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { FBXLoader } from './FBXLoader.js';

const $ = (id) => document.getElementById(id);
const TABS = { assets: 'Assets', vfx: 'VFX', textures: 'Textures', materials: 'Materials' };
const PAGE = 240;                      // cards added per scroll step
const params = new URLSearchParams(location.search);

let items = [], sources = {}, version = -1, lists = [], picks = [];
let tab = 'anim';
let scope = { type: 'all' };           // all | picks | list (name) | src (source, prefix)
let shown = [], rendered = 0, current = null;
let selected = new Set();               // ids of a multi-selection (ctrl/shift-click); empty or one = just current
let queued = [];                        // the action queue (/api/actions)
let versions = {};
let lib_name = 'Library';
const byId = new Map();

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const thumbUrl = (it, s = 256) => `/thumb/${encodeURI(it.thumbId || it.id)}?s=${s}`;
const fileUrl = (it) => `/file/${encodeURI(it.id)}`;
const fmtSize = (n) => n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round((n || 0) / 1e3)) + ' KB';
const pickOf = (it) => picks.find((p) => p.id === it.id);

// ---------- theme toggle ----------
(function initTheme() {
  const btn = $('themeBtn');
  if (!btn) return;
  const apply = (light) => {
    document.body.classList.toggle('light', light);
    btn.textContent = light ? '☾' : '☀';
    btn.title = light ? 'Switch to dark theme' : 'Switch to light theme';
  };
  apply(localStorage.getItem('hoardTheme') === 'light');
  btn.onclick = () => {
    const next = !document.body.classList.contains('light');
    localStorage.setItem('hoardTheme', next ? 'light' : 'dark');
    apply(next);
  };
})();

// ---------- rich list state ----------
const richState = {
  listName: null,
  type: 'All',
  source: 'ALL',
  zone: 'ALL',
  essence: 'ALL',
  sort: 'source',
  view: 'grouped',
  collapsed: new Set(),
};
function activeList() {
  return scope.type === 'list' ? lists.find((x) => x.name === scope.name) || null : null;
}
function isRichList() {
  const l = activeList();
  return Boolean(l && Array.isArray(l.items) && l.items.some((e) => e && (e.source || e.zones)));
}
function resetRichFilters() {
  richState.type = 'All';
  richState.source = 'ALL';
  richState.zone = 'ALL';
  richState.essence = 'ALL';
  $('lbSearch').value = '';
}

// ---------- shared modal & toast ----------
function toast(msg, isErr = false) {
  const f = $('flash');
  f.textContent = msg;
  f.classList.toggle('err', !!isErr);
  f.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { f.hidden = true; }, isErr ? 6000 : 4000);
}
window.__hoardToast = toast;

function confirmAction(title, msg, okLabel = 'Delete') {
  return new Promise((resolve) => {
    const modal = $('confirmModal'), ok = $('confirmOk'), cancel = $('confirmCancel');
    $('confirmTitle').textContent = title;
    $('confirmMsg').textContent = msg;
    ok.textContent = okLabel;
    modal.hidden = false;
    ok.focus();
    const done = (v) => {
      modal.hidden = true;
      ok.onclick = cancel.onclick = modal.onclick = null;
      removeEventListener('keydown', onKey, true);
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(true); }
    };
    ok.onclick = () => done(true);
    cancel.onclick = () => done(false);
    modal.onclick = (e) => { if (e.target === modal) done(false); };
    addEventListener('keydown', onKey, true);
  });
}
window.__hoardConfirm = confirmAction;

// ---------- tabs ----------
function setTab(t) {
  tab = t;
  document.body.dataset.tab = t;
  for (const b of document.querySelectorAll('#tabbar button')) b.classList.toggle('on', b.dataset.tab === t);
  $('app').hidden = t !== 'anim';
  $('prop').hidden = t !== 'proposals';
  $('lib').hidden = !TABS[t];
  if (!TABS[t]) {
    stop3d();
    if (t === 'proposals' && window.__proposals) window.__proposals.show();
    const u = new URL(location.href);
    u.searchParams.set('tab', t);
    history.replaceState(null, '', u);
    return;
  }
  selected = new Set();
  if (scope.type === 'list' && !lists.some((l) => l.name === scope.name && l.tab === t)) scope = { type: 'all' };
  if (scope.type === 'src' && !items.some((i) => i.tab === t && i.source === scope.source)) scope = { type: 'all' };
  fillKinds();
  renderTree();
  refresh();
  const u = new URL(location.href);
  u.searchParams.set('tab', t);
  history.replaceState(null, '', u);
}
for (const b of document.querySelectorAll('#tabbar button')) b.onclick = () => setTab(b.dataset.tab);

function tabItems() { return items.filter((i) => i.tab === tab); }
function visibleBase() {
  const hide = $('lbHideDup').checked;
  return tabItems().filter((i) => !(hide && i.inProject));
}

// ---------- tree ----------
function node(label, count, cls, onClick, kids) {
  // kids(container) fills the children the first time the node opens (the project has thousands of folders)
  const el = document.createElement('div');
  el.className = 'lnode ' + (cls || '') + (kids ? '' : ' leaf');
  const lab = document.createElement('div');
  lab.className = 'label';
  lab.innerHTML = `<span class="txt">${esc(label)}</span><span class="n">${count ?? ''}</span>`;
  lab.title = label;
  let box = null;
  const open = (v) => {
    el.classList.toggle('open', v);
    if (v && !box) { box = document.createElement('div'); box.className = 'kids'; el.appendChild(box); kids(box); }
  };
  lab.onclick = (e) => {
    if (kids && e.offsetX < 24) { open(!el.classList.contains('open')); return; }   // the arrow only folds
    if (kids) open(true);
    onClick && onClick(lab);
  };
  el.appendChild(lab);
  return el;
}

function selectLabel(lab) {
  for (const x of document.querySelectorAll('#lbTree .label.sel')) x.classList.remove('sel');
  lab.classList.add('sel');
}

function folderTree(parent, list, source, prefix) {
  // children of `prefix` inside `source`: one node per next path segment, files in deeper folders counted
  const sub = new Map();
  for (const it of list) {
    const rest = prefix ? it.group.slice(prefix.length + 1) : it.group;
    if (prefix && !(it.group === prefix || it.group.startsWith(prefix + '/'))) continue;
    if (!rest || it.group === prefix) continue;
    const seg = rest.split('/')[0];
    sub.set(seg, (sub.get(seg) || 0) + 1);
  }
  for (const [seg, n] of [...sub].sort((a, b) => a[0].localeCompare(b[0]))) {
    const path = prefix ? prefix + '/' + seg : seg;
    const deeper = list.some((it) => it.group.startsWith(path + '/'));
    parent.appendChild(node(seg, n, '', (lab) => { selectLabel(lab); setScope({ type: 'src', source, prefix: path }); },
      deeper ? (k) => folderTree(k, list, source, path) : null));
  }
}

function renderTree() {
  const tree = $('lbTree');
  tree.innerHTML = '';
  const base = visibleBase();
  const all = node('All', base.length, 'special', (lab) => { selectLabel(lab); setScope({ type: 'all' }); });
  tree.appendChild(all);
  const mine = picks.filter((p) => p.tab === tab);
  tree.appendChild(node('★ Picks', mine.length, 'special', (lab) => { selectLabel(lab); setScope({ type: 'picks' }); }));
  for (const l of lists.filter((x) => x.tab === tab)) {
    const n = node('● ' + l.title, l.items.length, 'special', (lab) => { selectLabel(lab); setScope({ type: 'list', name: l.name }); });
    n.dataset.list = l.name;
    tree.appendChild(n);
  }
  const bySrc = new Map();
  for (const it of base) { if (!bySrc.has(it.source)) bySrc.set(it.source, []); bySrc.get(it.source).push(it); }
  const order = Object.keys(sources).filter((s) => bySrc.has(s));
  for (const sid of order) {
    const list = bySrc.get(sid);
    const n = node(sources[sid], list.length, 'src', (lab) => { selectLabel(lab); setScope({ type: 'src', source: sid, prefix: '' }); },
      (k) => folderTree(k, list, sid, ''));
    tree.appendChild(n);
  }
  // re-mark the current scope
  const labs = [...tree.querySelectorAll(':scope > .lnode > .label')];
  if (scope.type === 'all') labs[0].classList.add('sel');
  else if (scope.type === 'picks') labs[1].classList.add('sel');
  else if (scope.type === 'list') { const el = tree.querySelector(`[data-list="${CSS.escape(scope.name)}"] > .label`); el && el.classList.add('sel'); }
  $('lbCount').textContent = `${base.length.toLocaleString()} · ${order.length} sources`;
  tabCounts();
}

function tabCounts() {
  for (const b of document.querySelectorAll('#tabbar button .n')) {
    const t = b.parentElement.dataset.tab;
    b.textContent = items.filter((i) => i.tab === t && !($('lbHideDup').checked && i.inProject)).length || '';
  }
}

function setScope(s) { scope = s; refresh(); }

function fillKinds() {
  const sel = $('lbKind'), keep = sel.value;
  const kinds = [...new Set(tabItems().map((i) => i.kind))].sort();
  sel.innerHTML = '<option value="">All kinds</option>' + kinds.map((k) => `<option>${esc(k)}</option>`).join('');
  sel.value = kinds.includes(keep) ? keep : '';
}

// ---------- grid ----------
function scopedItems() {
  if (scope.type === 'picks') return picks.filter((p) => p.tab === tab).map((p) => byId.get(p.id) || { ...p, missing: true });
  if (scope.type === 'list') {
    const l = lists.find((x) => x.name === scope.name);
    return l ? l.items.map((e) => {
      const it = byId.get(e.path);
      if (!it) return { id: e.path, name: e.name || e.path.split('/').pop(), kind: e.kind || 'missing', missing: true, listNote: e.note, listMeta: e };
      const useFallback = !it.thumb && e.thumbId && byId.has(e.thumbId);
      return {
        ...it,
        thumb: it.thumb || useFallback,
        thumbId: useFallback ? e.thumbId : undefined,
        listNote: e.note || '',
        listMeta: e,
      };
    }) : [];
  }
  let base = visibleBase();
  if (scope.type === 'src') base = base.filter((i) => i.source === scope.source && (!scope.prefix || i.group === scope.prefix || i.group.startsWith(scope.prefix + '/')));
  return base;
}

function renderRichHeader(l, allItems, filteredItems) {
  const hdr = $('lbRichHeader');
  if (!hdr) return;
  hdr.hidden = false;

  const kindsOrder = ['All', 'Static Mesh', 'Material', 'Decal Material', 'VFX', 'Texture'];
  const presentKinds = new Set(allItems.map((it) => it.listMeta?.kind || it.kind));
  const tabs = kindsOrder.filter((k) => k === 'All' || presentKinds.has(k));
  const sourcesList = [...new Set(allItems.map((it) => it.listMeta?.source || sources[it.source] || it.source))].sort();
  const zonesList = [...new Set(allItems.flatMap((it) => it.listMeta?.zones || []))].sort();

  const meshCount = allItems.filter((it) => (it.listMeta?.kind || '') === 'Static Mesh').length;
  const matCount = allItems.filter((it) => ['Material', 'Decal Material'].includes(it.listMeta?.kind || '')).length;
  const vfxTexCount = allItems.filter((it) => ['VFX', 'Texture'].includes(it.listMeta?.kind || '')).length;
  const totalPlaced = allItems.reduce((s, it) => s + (it.listMeta?.count || 0), 0);
  const dirty = richState.type !== 'All' || richState.source !== 'ALL' || richState.zone !== 'ALL' || richState.essence !== 'ALL' || $('lbSearch').value.trim() !== '';

  hdr.innerHTML = `
    <div class="rich-head">
      <div>
        <div class="rich-title-row">
          <h1 class="rich-title">${esc(l.title)}</h1>
          <span class="rich-pill">/Game/Mount/Lvl_Mount</span>
        </div>
        ${l.note ? `<div class="rich-sub">${esc(l.note)}</div>` : ''}
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <button class="rich-btn" id="richCopyPaths">Copy Visible Paths</button>
      </div>
    </div>
    <div class="rich-kpis">
      <button class="rich-kpi ${richState.type === 'All' ? 'on' : ''}" data-kpi="All">
        <div class="kl">Visual Assets</div>
        <div class="kv">${allItems.length}</div>
        <div class="ks">${sourcesList.length} source packs</div>
      </button>
      <button class="rich-kpi accent-num ${richState.type === 'Static Mesh' ? 'on' : ''}" data-kpi="Static Mesh">
        <div class="kl">Static Meshes</div>
        <div class="kv">${meshCount}</div>
        <div class="ks">${totalPlaced.toLocaleString()} placed instances</div>
      </button>
      <button class="rich-kpi ${richState.type === 'Material' ? 'on' : ''}" data-kpi="Material">
        <div class="kl">Materials &amp; Decals</div>
        <div class="kv">${matCount}</div>
        <div class="ks">${allItems.filter((it) => it.listMeta?.kind === 'Decal Material').length} decals</div>
      </button>
      <button class="rich-kpi ${richState.type === 'VFX' ? 'on' : ''}" data-kpi="VFX">
        <div class="kl">VFX &amp; Textures</div>
        <div class="kv">${vfxTexCount}</div>
        <div class="ks">Niagara &amp; sky clouds</div>
      </button>
    </div>
    <div class="rich-tabs">
      ${tabs.map((t) => {
        const c = t === 'All' ? allItems.length : allItems.filter((it) => (it.listMeta?.kind || it.kind) === t).length;
        return `<button class="rich-tab ${richState.type === t ? 'on' : ''}" data-rtab="${esc(t)}">${esc(t)}<span class="tn">${c}</span></button>`;
      }).join('')}
    </div>
    <div class="rich-panel">
      <div class="rich-filters">
        <label class="rich-field">Source Pack
          <select id="richSource">
            <option value="ALL">All source packs</option>
            ${sourcesList.map((s) => {
              const n = allItems.filter((it) => (it.listMeta?.source || sources[it.source] || it.source) === s).length;
              return `<option value="${esc(s)}" ${richState.source === s ? 'selected' : ''}>${esc(s)} (${n})</option>`;
            }).join('')}
          </select>
        </label>
        <label class="rich-field">Mount Zone
          <select id="richZone">
            <option value="ALL">All zones</option>
            ${zonesList.map((z) => `<option value="${esc(z)}" ${richState.zone === z ? 'selected' : ''}>${esc(z)}</option>`).join('')}
          </select>
        </label>
        <label class="rich-field">Essence Breakdown
          <select id="richEssence">
            <option value="ALL" ${richState.essence === 'ALL' ? 'selected' : ''}>All assets</option>
            <option value="RECIPE" ${richState.essence === 'RECIPE' ? 'selected' : ''}>Has Essence recipe</option>
            <option value="LOCKIN" ${richState.essence === 'LOCKIN' ? 'selected' : ''}>Has Lock-in pieces</option>
            <option value="CUT" ${richState.essence === 'CUT' ? 'selected' : ''}>Has Cut pieces</option>
            <option value="NONDRAW" ${richState.essence === 'NONDRAW' ? 'selected' : ''}>Non-drawable / Other</option>
          </select>
        </label>
        <label class="rich-field">Sort Order
          <select id="richSort">
            <option value="source" ${richState.sort === 'source' ? 'selected' : ''}>Source pack, then name</option>
            <option value="count" ${richState.sort === 'count' ? 'selected' : ''}>Most placed first</option>
            <option value="name" ${richState.sort === 'name' ? 'selected' : ''}>Asset name (A–Z)</option>
            <option value="kind" ${richState.sort === 'kind' ? 'selected' : ''}>Asset type, then name</option>
          </select>
        </label>
      </div>
      <div class="rich-bar-foot">
        <div style="display:flex;align-items:center;gap:12px">
          <span class="num">Showing <b>${filteredItems.length}</b> of ${allItems.length} assets</span>
          ${dirty ? '<button class="rich-link" id="richReset">Reset filters</button>' : ''}
        </div>
        <div class="rich-seg">
          <button id="richViewGrouped" class="${richState.view === 'grouped' ? 'on' : ''}">Grouped</button>
          <button id="richViewFlat" class="${richState.view === 'flat' ? 'on' : ''}">Flat Grid</button>
        </div>
      </div>
    </div>
  `;

  for (const b of hdr.querySelectorAll('[data-kpi]')) {
    b.onclick = () => { richState.type = b.dataset.kpi; refresh(); };
  }
  for (const b of hdr.querySelectorAll('[data-rtab]')) {
    b.onclick = () => { richState.type = b.dataset.rtab; refresh(); };
  }
  $('richSource').onchange = (e) => { richState.source = e.target.value; refresh(); };
  $('richZone').onchange = (e) => { richState.zone = e.target.value; refresh(); };
  $('richEssence').onchange = (e) => { richState.essence = e.target.value; refresh(); };
  $('richSort').onchange = (e) => { richState.sort = e.target.value; refresh(); };
  $('richViewGrouped').onclick = () => { richState.view = 'grouped'; refresh(); };
  $('richViewFlat').onclick = () => { richState.view = 'flat'; refresh(); };
  if ($('richReset')) $('richReset').onclick = () => { resetRichFilters(); refresh(); };
  $('richCopyPaths').onclick = () => {
    const txt = filteredItems.map((it) => it.listMeta?.ue || it.ue || it.id).join('\n');
    navigator.clipboard.writeText(txt).then(() => toast(`Copied ${filteredItems.length} asset paths`));
  };
}

function refresh() {
  const q = $('lbSearch').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const kind = $('lbKind').value;
  const rich = isRichList();
  const l = activeList();
  const grid = $('lbGrid');
  const hdr = $('lbRichHeader');

  if (rich && l) {
    if (richState.listName !== l.name) {
      richState.listName = l.name;
      richState.type = 'All';
      richState.source = 'ALL';
      richState.zone = 'ALL';
      richState.essence = 'ALL';
      richState.collapsed = new Set();
    }
    const allItems = scopedItems();
    shown = allItems.filter((it) => {
      const m = it.listMeta || {};
      const mk = m.kind || it.kind;
      const ms = m.source || sources[it.source] || it.source;
      const mz = m.zones || [];
      if (richState.type !== 'All' && mk !== richState.type) return false;
      if (richState.source !== 'ALL' && ms !== richState.source) return false;
      if (richState.zone !== 'ALL' && !mz.includes(richState.zone)) return false;
      if (richState.essence === 'RECIPE' && !m.recipe) return false;
      if (richState.essence === 'LOCKIN' && !m.lockin) return false;
      if (richState.essence === 'CUT' && !m.cut) return false;
      if (richState.essence === 'NONDRAW' && m.recipe) return false;
      if (kind && it.kind !== kind) return false;
      if (!q.length) return true;
      const hay = `${it.name} ${it.group || ''} ${mk} ${it.ue || ''} ${ms} ${m.note || ''} ${mz.join(' ')}`.toLowerCase();
      return q.every((w) => hay.includes(w));
    });
    const kindRank = { 'Static Mesh': 0, 'VFX': 1, 'Decal Material': 2, 'Material': 3, 'Texture': 4 };
    shown.sort((a, b) => {
      const ma = a.listMeta || {}, mb = b.listMeta || {};
      const ka = kindRank[ma.kind || a.kind] ?? 9, kb = kindRank[mb.kind || b.kind] ?? 9;
      if (richState.sort === 'count') return ((mb.count || 0) - (ma.count || 0)) || (ka - kb) || a.name.localeCompare(b.name);
      if (richState.sort === 'name') return a.name.localeCompare(b.name);
      if (richState.sort === 'kind') return (ka - kb) || a.name.localeCompare(b.name);
      return (ma.source || '').localeCompare(mb.source || '') || (ka - kb) || a.name.localeCompare(b.name);
    });
    $('lbScopeBar').hidden = true;
    $('lbKind').hidden = true;
    $('lbHideDup').parentElement.hidden = true;
    $('lbShown').textContent = `${shown.length.toLocaleString()} / ${allItems.length}`;
    renderRichHeader(l, allItems, shown);
    grid.innerHTML = '';
    grid.classList.toggle('grouped-mode', richState.view === 'grouped');
    if (!shown.length) {
      grid.innerHTML = '<div style="padding:36px;text-align:center;color:var(--dim);font-size:13px;background:var(--card);border:1px solid var(--line);border-radius:var(--r)">No assets match your current filters.</div>';
      rendered = 0;
      return;
    }
    if (richState.view === 'grouped') {
      const groups = new Map();
      for (const it of shown) {
        const src = it.listMeta?.source || sources[it.source] || it.source;
        if (!groups.has(src)) groups.set(src, []);
        groups.get(src).push(it);
      }
      const frag = document.createDocumentFragment();
      for (const [src, grp] of groups.entries()) {
        const collapsed = richState.collapsed.has(src);
        const meshN = grp.filter((x) => (x.listMeta?.kind || '') === 'Static Mesh').length;
        const placedN = grp.reduce((s, x) => s + (x.listMeta?.count || 0), 0);
        const sec = document.createElement('section');
        sec.className = 'rich-group';
        const head = document.createElement('button');
        head.className = 'rich-group-head';
        head.innerHTML = `
          <div class="rich-group-left">
            <span class="rich-group-arrow">${collapsed ? '▶' : '▼'}</span>
            <span class="rich-group-title">${esc(src)}</span>
            <span class="rich-pill">${grp.length} assets</span>
          </div>
          <div class="rich-group-right">
            ${meshN ? `<span>${meshN} meshes</span>` : ''}
            ${placedN ? `<span>${placedN.toLocaleString()} placed</span>` : ''}
          </div>
        `;
        head.onclick = () => {
          if (richState.collapsed.has(src)) richState.collapsed.delete(src);
          else richState.collapsed.add(src);
          refresh();
        };
        sec.appendChild(head);
        if (!collapsed) {
          const gg = document.createElement('div');
          gg.className = 'rich-group-grid';
          for (const it of grp) gg.appendChild(card(it));
          sec.appendChild(gg);
        }
        frag.appendChild(sec);
      }
      grid.appendChild(frag);
      rendered = shown.length;
    } else {
      rendered = 0;
      more();
    }
    return;
  }

  if (hdr) hdr.hidden = true;
  $('lbScopeBar').hidden = false;
  $('lbKind').hidden = false;
  $('lbHideDup').parentElement.hidden = false;
  grid.classList.remove('grouped-mode');

  shown = scopedItems().filter((it) => {
    if (kind && it.kind !== kind) return false;
    if (!q.length) return true;
    const hay = `${it.name} ${it.group || ''} ${it.kind} ${it.ue || ''} ${sources[it.source] || ''}`.toLowerCase();
    return q.every((w) => hay.includes(w));
  });
  const scopeText = scope.type === 'all' ? 'All' : scope.type === 'picks' ? '★ Picks'
    : scope.type === 'list' ? (lists.find((l) => l.name === scope.name) || {}).title || scope.name
    : `${sources[scope.source] || scope.source}${scope.prefix ? ' / ' + scope.prefix : ''}`;
  $('lbScope').textContent = scopeText;
  const delBtn = $('lbDelFolder');
  const canDelFolder = scope.type === 'src' && (Boolean(scope.prefix) || scope.source.startsWith('fab-'));
  delBtn.hidden = !canDelFolder;
  if (canDelFolder) delBtn.textContent = !scope.prefix && scope.source.startsWith('fab-') ? '🗑 Delete pack' : '🗑 Delete folder';
  $('lbShown').textContent = shown.length.toLocaleString();
  grid.innerHTML = '';
  rendered = 0;
  more();
  $('lbGridWrap').scrollTop = 0;
}

function card(it) {
  const m = it.listMeta || null;
  const el = document.createElement('div');
  el.className = 'card' + (current && current.id === it.id ? ' sel' : '') + (pickOf(it) && pickOf(it).note ? ' note' : '') +
    (selected.size > 1 && selected.has(it.id) ? ' multi' : '') + (pendingFor(it.id) ? ' queued' : '');
  el.dataset.id = it.id;
  const im = document.createElement('div');
  im.className = 'im';
  if (it.thumb && !it.missing) {
    const img = new Image();
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = thumbUrl(it);
    img.alt = '';
    img.onerror = () => { im.textContent = m?.kind || it.kind; };
    im.appendChild(img);
  } else if (it.view3d && !it.missing && it.size < 30e6) meshThumb(it, im);
  else im.textContent = it.missing ? 'missing' : (m?.kind || it.kind);
  el.appendChild(im);

  const foot = document.createElement('div');
  foot.className = 'meta-foot';
  let fhtml = `<div class="nm" title="${esc(it.name)}">${esc(it.name)}</div>`;
  if (m) {
    if (richState.view === 'flat' && m.source) fhtml += `<div class="subpath">${esc(m.source)}</div>`;
    const badges = [];
    if (m.recipe) badges.push('<span class="mbadge recipe">Recipe</span>');
    if (m.lockin) badges.push('<span class="mbadge lockin">Lock-in</span>');
    if (m.cut) badges.push('<span class="mbadge cut">Cut</span>');
    if (m.zones && m.zones.length) {
      for (const z of m.zones.slice(0, 2)) badges.push(`<span class="mbadge zone" data-zone="${esc(z)}" title="Filter by ${esc(z)}">${esc(z)}</span>`);
      if (m.zones.length > 2) badges.push(`<span class="mbadge" title="${esc(m.zones.join(', '))}">+${m.zones.length - 2}</span>`);
    }
    if (badges.length) fhtml += `<div class="badges-row">${badges.join('')}</div>`;
  }
  foot.innerHTML = fhtml;
  el.appendChild(foot);

  if (pickOf(it)) el.insertAdjacentHTML('beforeend', '<span class="star">★</span>');
  if (m) {
    if (m.count > 0) el.insertAdjacentHTML('beforeend', `<span class="badge">×${m.count.toLocaleString()}</span>`);
    else if (m.kind && m.kind !== 'Static Mesh') el.insertAdjacentHTML('beforeend', `<span class="badge">${esc(m.kind)}</span>`);
  } else if (it.inProject) el.insertAdjacentHTML('beforeend', '<span class="badge">in project</span>');
  else if (it.flipbook) el.insertAdjacentHTML('beforeend', `<span class="badge">${it.flipbook.join('×')}</span>`);

  if (!it.missing) {
    const qd = document.createElement('button');
    qd.className = 'qdel';
    qd.title = 'Delete from PC';
    qd.textContent = '🗑';
    qd.onclick = (e) => { e.stopPropagation(); deleteDirect([it]); };
    el.appendChild(qd);
  }
  for (const zb of foot.querySelectorAll('[data-zone]')) {
    zb.onclick = (e) => {
      e.stopPropagation();
      richState.zone = zb.dataset.zone;
      refresh();
    };
  }
  el.onclick = (e) => clickCard(it, e);
  const q = pendingFor(it.id);
  if (q) el.insertAdjacentHTML('beforeend', `<span class="qbadge">${q.op}</span>`);
  return el;
}

function pendingFor(id) { return queued.find((a) => a.id === id && a.status === 'pending'); }

function clickCard(it, e) {
  if (it.missing) return;
  if (e.ctrlKey || e.metaKey) {
    if (selected.size === 0 && current) selected.add(current.id);
    if (selected.has(it.id) && selected.size > 1) selected.delete(it.id); else selected.add(it.id);
  } else if (e.shiftKey && current) {
    const a = shown.findIndex((x) => x.id === current.id), b = shown.findIndex((x) => x.id === it.id);
    if (selected.size === 0) selected.add(current.id);
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (!shown[i].missing) selected.add(shown[i].id);
  } else selected = new Set();
  markMulti();
  select(it, false, true);
}

function markMulti() {
  for (const c of document.querySelectorAll('#lbGrid .card')) c.classList.toggle('multi', selected.size > 1 && selected.has(c.dataset.id));
}

function selectionItems() {
  return selected.size > 1 ? [...selected].map((id) => byId.get(id)).filter(Boolean) : current ? [current] : [];
}

function more() {
  const grid = $('lbGrid');
  const end = Math.min(shown.length, rendered + PAGE);
  const frag = document.createDocumentFragment();
  for (let i = rendered; i < end; i++) frag.appendChild(card(shown[i]));
  grid.appendChild(frag);
  rendered = end;
}
new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting) && rendered < shown.length) more(); },
  { root: $('lbGridWrap'), rootMargin: '600px' }).observe($('lbMore'));

$('lbSearch').oninput = refresh;
$('lbKind').onchange = refresh;
$('lbHideDup').onchange = () => { renderTree(); refresh(); };
$('lbSize').onchange = () => document.documentElement.style.setProperty('--card-w', $('lbSize').value + 'px');

// ---------- detail ----------
const MAPS = [
  ['map', /(base_?colou?r|albedo|diffuse|diff|_col(or)?|_d)$/i],
  ['normalMap', /(normal|nor_gl|nor_dx|nrm|norm|_n)$/i],
  ['roughnessMap', /(roughness|rough|_r)$/i],
  ['metalnessMap', /(metallic|metalness|metal|_m)$/i],
  ['aoMap', /(ambient_?occlusion|occlusion|_ao)$/i],
];
const SET_SUFFIX = /[_\-. ]?(base_?colou?r|albedo|diffuse|diff|colou?r|col|normal|nor_gl|nor_dx|nrm|norm|roughness|rough|gloss|glossiness|metallic|metalness|metal|ao|ambient_?occlusion|occlusion|height|displacement|disp|bump|cavity|specular|spec|emissive|emission|opacity|mask|orm|arm|[dnrme])$/i;
const setStem = (name) => name.replace(SET_SUFFIX, '');

function textureSet(it) {
  if (it.tab !== 'textures' || !it.thumb) return [];
  const stem = setStem(it.name);
  if (!stem || stem === it.name && !SET_SUFFIX.test(it.name)) return [];
  return items.filter((o) => o.tab === 'textures' && o.source === it.source && o.group === it.group && o.thumb && setStem(o.name) === stem && o.ext !== 'exr');
}

function mapRole(name) { const m = MAPS.find(([, re]) => re.test(name)); return m ? m[0] : null; }

let mode = null;        // preview mode for the current item
function select(it, keepMode, keepSelection) {
  if (!it || it.missing) return;
  if (!keepSelection && selected.size) { selected = new Set(); markMulti(); }
  current = it;
  for (const c of document.querySelectorAll('#lbGrid .card.sel')) c.classList.remove('sel');
  const c = document.querySelector(`#lbGrid .card[data-id="${CSS.escape(it.id)}"]`);
  if (c) { c.classList.add('sel'); c.scrollIntoView({ block: 'nearest' }); }
  const modes = previewModes(it);
  if (!keepMode || !modes.includes(mode)) mode = modes[0];
  renderPreviewBar(modes);
  showPreview();
  renderInfo();
  const u = new URL(location.href);
  u.searchParams.set('item', it.id);
  history.replaceState(null, '', u);
}

function previewModes(it) {
  const m = [];
  if (it.view3d) m.push('3D');
  if (it.flipbook) m.push('Play');
  if (it.thumb) m.push('Image');
  if (it.tab === 'textures' && it.thumb) m.push('Tiled');
  if (textureSet(it).length > 1) m.push('Sphere');
  return m.length ? m : ['None'];
}

function renderPreviewBar(modes) {
  const bar = $('lbPrevBar');
  bar.innerHTML = '';
  if (modes[0] === 'None') return;
  for (const m of modes) {
    const b = document.createElement('button');
    b.textContent = m;
    b.className = m === mode ? 'on' : '';
    b.onclick = () => { mode = m; renderPreviewBar(modes); showPreview(); };
    bar.appendChild(b);
  }
  if (mode === 'Play') {
    bar.insertAdjacentHTML('beforeend', '<label class="tg">fps <select id="fbFps"><option>12</option><option selected>24</option><option>30</option><option>60</option></select></label>');
  }
}

function showPreview() {
  const box = $('lbPrev'), it = current;
  stop3d();
  stopFlip();
  box.innerHTML = '';
  if (mode === 'Image') {
    const img = new Image();
    img.src = it.file && it.ext && ['png', 'jpg', 'jpeg', 'webp'].includes(it.ext) && it.size < 3e6 ? fileUrl(it) : thumbUrl(it, 1024);
    box.appendChild(img);
  } else if (mode === 'Tiled') {
    const d = document.createElement('div');
    d.className = 'tiled';
    d.style.backgroundImage = `url("${thumbUrl(it, 512)}")`;
    box.appendChild(d);
  } else if (mode === 'Play') playFlip(box, it);
  else if (mode === '3D') view3d(box, it);
  else if (mode === 'Sphere') viewSphere(box, it);
  else {
    box.innerHTML = '<div class="empty">No preview</div>';
  }
}

function clearDetail() {
  current = null;
  stop3d();
  stopFlip();
  $('lbPrev').innerHTML = '<div class="empty">Select an item</div>';
  $('lbPrevBar').innerHTML = '';
  $('lbInfo').innerHTML = '';
}

function row(k, v) { return v === undefined || v === '' ? '' : `<tr><td>${esc(k)}</td><td>${v}</td></tr>`; }

function renderInfo() {
  const it = current;
  if (!it) { clearDetail(); return; }
  const p = pickOf(it);
  const set = textureSet(it);
  const sel = selectionItems();
  const many = sel.length > 1;
  const absPath = it.file ? `${sources[it.source]} / ${it.id.split('/').slice(1).join('/')}` : '';
  const chips = [it.kind, sources[it.source] || it.source, fmtSize(it.size)];
  if (it.tags?.Dimensions) chips.push(it.tags.Dimensions);
  if (it.tags?.Triangles) chips.push(Number(it.tags.Triangles).toLocaleString() + ' tris');
  if (it.flipbook) chips.push(it.flipbook.join('×'));
  if (it.inProject) chips.push('in project');

  let html = `<h2>${esc(it.name)}</h2><div class="chips">${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>`;
  if (it.listMeta) {
    const m = it.listMeta;
    let mhtml = '<div class="detail-box">';
    mhtml += `<div class="row"><span class="dlabel">${esc(m.source || 'Mount Level')}</span><span class="grow"></span>${m.count > 0 ? `<span class="rich-pill">×${m.count.toLocaleString()} placed</span>` : ''}</div>`;
    if (m.recipe || m.lockin || m.cut) {
      mhtml += '<div class="badges-row">' +
        (m.recipe ? '<span class="mbadge recipe">Essence Recipe</span>' : '') +
        (m.lockin ? '<span class="mbadge lockin">Lock-in Pieces</span>' : '') +
        (m.cut ? '<span class="mbadge cut">Cut Pieces</span>' : '') +
        '</div>';
    }
    if (m.zones && m.zones.length) {
      mhtml += `<div class="dlabel">Zones (${m.zones.length})</div><div class="badges-row">` +
        m.zones.map((z) => `<span class="mbadge zone" data-detail-zone="${esc(z)}">${esc(z)}</span>`).join('') +
        '</div>';
    }
    mhtml += '</div>';
    html += mhtml;
  }
  if (it.listNote) html += `<div class="listnote">${esc(it.listNote)}</div>`;
  html += '<div class="row">';
  html += `<button id="lbPickBtn" class="${p ? 'on' : ''}" title="Pick (P)">${p ? '★' : '☆'}</button>`;
  if (it.ue) html += `<button data-copy="${esc(it.ue)}">Copy path</button>`;
  else html += `<button data-copy="${esc(it.id)}">Copy id</button>`;
  if (it.file) html += `<a href="${fileUrl(it)}" target="_blank"><button>Open</button></a>`;
  html += '<span class="grow"></span>';
  html += `<button id="orgDelete" class="danger" title="Delete from PC (Del)">🗑 Delete${many ? ' ' + sel.length : ''}</button>`;
  html += '</div>';
  html += organizeHtml(sel);
  if (p) html += `<input type="text" id="lbNote" placeholder="Note…" value="${esc(p.note || '')}">`;
  if (set.length > 1) {
    html += '<div class="set">' + set.map((o) =>
      `<div class="${o.id === it.id ? 'cur' : ''}" data-id="${esc(o.id)}"><img loading="lazy" src="${thumbUrl(o, 128)}">${esc(mapRole(o.name)?.replace('Map', '') || o.name.slice(setStem(o.name).length).replace(/^[_\-. ]/, '') || 'map')}</div>`).join('') + '</div>';
  }
  let rows = row('Folder', esc(it.group || '/'));
  if (it.ue) rows += row('Unreal', esc(it.ue));
  if (it.blend) rows += row('Kit', esc(it.blend));
  if (it.file) rows += row('File', esc(absPath));
  for (const [k, v] of Object.entries(it.tags || {})) rows += row(k, esc(v));
  html += `<details class="meta"><summary>Details</summary><table>${rows}</table></details>`;

  $('lbInfo').innerHTML = html;
  $('lbPickBtn').onclick = togglePick;
  wireOrganize(sel);
  const note = $('lbNote');
  if (note) note.onchange = () => { pickOf(it).note = note.value; savePicks(); };
  for (const b of $('lbInfo').querySelectorAll('[data-copy]')) b.onclick = () => {
    navigator.clipboard.writeText(b.dataset.copy).then(() => toast('Copied'));
  };
  for (const zb of $('lbInfo').querySelectorAll('[data-detail-zone]')) zb.onclick = () => {
    richState.zone = zb.dataset.detailZone;
    refresh();
  };
  for (const d of $('lbInfo').querySelectorAll('.set div')) d.onclick = () => select(byId.get(d.dataset.id), true);
}

// ---------- move & direct PC delete ----------
function destHint(it) { return it.exec === 'unreal' ? '/Game/' : ''; }

function organizeHtml(sel) {
  const movable = sel.filter((i) => i.exec && i.exec !== 'blender');
  if (!movable.length) return '';
  const it = movable.find((i) => current && i.id === current.id) || movable[0];
  const folders = [...new Set(items.filter((o) => o.source === it.source).map((o) => destHint(it) + o.group))].sort();
  return `<div class="org">` +
    `<input type="text" id="orgDest" list="orgFolders" placeholder="Move to…" value="${esc(destHint(it) + it.group)}">` +
    `<datalist id="orgFolders">${folders.slice(0, 400).map((f) => `<option value="${esc(f)}">`).join('')}</datalist>` +
    `<button id="orgMove">Move${movable.length > 1 ? ' ' + movable.length : ''}</button></div>`;
}

function wireOrganize(sel) {
  const movable = sel.filter((i) => i.exec && i.exec !== 'blender');
  if ($('orgMove')) $('orgMove').onclick = async () => {
    const dest = ($('orgDest').value || '').trim();
    if (!dest) return;
    const r = await fetch('/api/actions', { method: 'POST', body: JSON.stringify({ queue: movable.map((i) => ({ op: 'move', id: i.id, dest })) }) }).then((x) => x.json());
    const refused = r.added.filter((a) => a.status === 'refused');
    await loadActions();
    openActions(true);
    if (refused.length) toast(`${refused.length} refused: ${refused[0].result}`, true);
    renderInfo();
    for (const it of movable) { const c = document.querySelector(`#lbGrid .card[data-id="${CSS.escape(it.id)}"]`); if (c) c.replaceWith(card(it)); }
  };
  if ($('orgDelete')) $('orgDelete').onclick = () => deleteDirect(sel);
}

async function deleteDirect(list) {
  const targets = list.filter((it) => it && !it.missing);
  if (!targets.length) return;
  const single = targets.length === 1 ? targets[0] : null;
  const title = single ? `Delete "${single.name}"?` : `Delete ${targets.length} items?`;
  const hasBlend = targets.some((it) => it.blend);
  const msg = single
    ? `${sources[single.source] || single.source}${single.group ? ' / ' + single.group : ''}` +
      (single.blend ? ` · removes from ${single.blend}` : ' · moves to Trash')
    : `Moves ${targets.length} items to Trash from your PC.` + (hasBlend ? ' Includes Blender kit assets.' : '');
  if (!await confirmAction(title, msg)) return;
  if (hasBlend) toast('Removing from Blender kit…');
  try {
    const res = await fetch('/api/delete', { method: 'POST', body: JSON.stringify({ ids: targets.map((i) => i.id) }) }).then((r) => r.json());
    const delIds = new Set((res.deleted || []).map((d) => d.id));
    if (delIds.size) {
      const idxBefore = current ? shown.findIndex((x) => x.id === current.id) : -1;
      const prevLen = picks.length;
      picks = picks.filter((p) => !delIds.has(p.id));
      if (picks.length !== prevLen) savePicks();
      selected = new Set();
      await load();
      fillKinds();
      renderTree();
      refresh();
      if (current && delIds.has(current.id)) {
        const next = shown[Math.min(Math.max(0, idxBefore), shown.length - 1)];
        if (next) select(next, true); else clearDetail();
      } else if (current && byId.has(current.id)) {
        current = byId.get(current.id);
        renderInfo();
      }
      const freed = res.freed_bytes ? ` · freed ${fmtSize(res.freed_bytes)}` : '';
      toast(`Deleted ${delIds.size} item${delIds.size === 1 ? '' : 's'}${freed}`);
    }
    if (res.failed?.length) toast(`Failed: ${res.failed[0].error}`, true);
  } catch (e) {
    toast('Delete failed: ' + e.message, true);
  }
}

$('lbDelFolder').onclick = async () => {
  if (scope.type !== 'src') return;
  const isPack = !scope.prefix && scope.source.startsWith('fab-');
  const label = `${sources[scope.source] || scope.source}${scope.prefix ? ' / ' + scope.prefix : ''}`;
  const count = items.filter((i) => i.source === scope.source && (!scope.prefix || i.group === scope.prefix || i.group.startsWith(scope.prefix + '/'))).length;
  const title = isPack ? `Delete pack "${sources[scope.source] || scope.source}"?` : 'Delete folder from PC?';
  const msg = `Moves "${label}" (${count.toLocaleString()} indexed items) to Trash.`;
  if (!await confirmAction(title, msg)) return;
  toast('Deleting…');
  try {
    const res = await fetch('/api/delete', { method: 'POST', body: JSON.stringify({ folder: { source: scope.source, prefix: scope.prefix } }) }).then((r) => r.json());
    if (res.error) { toast(res.error, true); return; }
    if (scope.prefix) {
      const parent = scope.prefix.includes('/') ? scope.prefix.slice(0, scope.prefix.lastIndexOf('/')) : '';
      scope = { type: 'src', source: scope.source, prefix: parent };
    } else {
      scope = { type: 'all' };
    }
    selected = new Set();
    clearDetail();
    await load();
    fillKinds();
    renderTree();
    refresh();
    toast(`Deleted · freed ${fmtSize(res.freed_bytes || 0)}`);
  } catch (e) {
    toast('Delete failed: ' + e.message, true);
  }
};

async function loadActions() {
  try { queued = await fetch('/api/actions').then((r) => r.json()); } catch { queued = []; }
  renderActions();
}

function openActions(v) { $('actPanel').hidden = !v; }
$('actBtn').onclick = () => openActions($('actPanel').hidden);

function renderActions() {
  const pending = queued.filter((a) => a.status === 'pending');
  $('actBtn').hidden = !queued.length;
  $('actBtn').textContent = pending.length ? `Queue (${pending.length})` : 'Queue';
  $('actBtn').classList.toggle('on', pending.length > 0);
  const nFiles = pending.filter((a) => a.exec === 'files').length;
  let h = '<div class="acthead"><b>Queue</b><span class="grow"></span>';
  if (nFiles) h += `<button id="actApply">Apply (${nFiles})</button>`;
  h += '<button id="actClear">Clear</button><button id="actClose">✕</button></div>';
  h += '<div class="actlist">';
  for (const a of [...queued].reverse()) {
    h += `<div class="act ${a.status}"><span class="st">${{ pending: '●', done: '✓', refused: '⊘', failed: '✕' }[a.status]}</span>` +
      `<div class="body"><div>${a.op === 'delete' ? 'Delete' : 'Move'} <b>${esc(a.name)}</b>${a.op === 'move' ? ' → ' + esc(a.dest) : ''}</div>` +
      `<div class="muted small">${esc(a.status)}${a.result ? ' · ' + esc(a.result) : ''}</div></div>` +
      (a.status === 'pending' ? `<button data-cancel="${a.n}">✕</button>` : '') + '</div>';
  }
  $('actPanel').innerHTML = h + '</div>';
  $('actClose').onclick = () => openActions(false);
  $('actClear').onclick = () => post({ clear: true });
  if ($('actApply')) $('actApply').onclick = () => { $('actApply').textContent = '…'; post({ apply: 'files' }); };
  for (const b of $('actPanel').querySelectorAll('[data-cancel]')) b.onclick = () => post({ cancel: [+b.dataset.cancel] });
}

async function post(body) {
  queued = await fetch('/api/actions', { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
  renderActions();
  if (TABS[tab]) refresh();
}

// ---------- picks ----------
async function loadPicks() {
  try { picks = await fetch('/api/libpicks').then((r) => r.json()); } catch { picks = []; }
  if (!Array.isArray(picks)) picks = [];
}
function savePicks() {
  fetch('/api/libpicks', { method: 'POST', body: JSON.stringify(picks) });
}
function togglePick() {
  const it = current;
  if (!it) return;
  const p = pickOf(it);
  if (p) picks = picks.filter((x) => x !== p);
  else picks.push({ tab: it.tab, id: it.id, name: it.name, kind: it.kind, ue: it.ue || '', source: sources[it.source] || it.source, note: '' });
  savePicks();
  renderInfo();
  const c = document.querySelector(`#lbGrid .card[data-id="${CSS.escape(it.id)}"]`);
  if (c) c.replaceWith(card(it));
  const lab = $('lbTree').children[1]?.querySelector('.n');
  if (lab) lab.textContent = picks.filter((x) => x.tab === tab).length;
}

// ---------- flipbook ----------
let flipTimer = null;
function stopFlip() { if (flipTimer) cancelAnimationFrame(flipTimer); flipTimer = null; }
function playFlip(box, it) {
  const cv = document.createElement('canvas');
  box.appendChild(cv);
  const img = new Image();
  img.src = it.file && it.size < 8e6 ? fileUrl(it) : thumbUrl(it, 2048);
  const [cols, rows] = it.flipbook;
  let t0 = performance.now();
  img.onload = () => {
    const fw = img.width / cols, fh = img.height / rows;
    cv.width = Math.round(fw); cv.height = Math.round(fh);
    const ctx = cv.getContext('2d');
    const draw = (now) => {
      const fps = parseFloat(($('fbFps') || {}).value || 24);
      const f = Math.floor(((now - t0) / 1000) * fps) % (cols * rows);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, (f % cols) * fw, Math.floor(f / cols) * fh, fw, fh, 0, 0, cv.width, cv.height);
      flipTimer = requestAnimationFrame(draw);
    };
    flipTimer = requestAnimationFrame(draw);
  };
}

// ---------- 3D ----------
let three = null;
function stop3d() {
  if (!three) return;
  cancelAnimationFrame(three.raf);
  three.ro.disconnect();
  three.renderer.dispose();
  three.scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  three = null;
}

function makeStage(box) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  box.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x15171a);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1e6);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  scene.add(new THREE.HemisphereLight(0xdfe6ef, 0x2a2622, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const stage = { renderer, scene, camera, controls };
  const resize = () => {
    const w = box.clientWidth, h = box.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  };
  stage.ro = new ResizeObserver(resize);
  stage.ro.observe(box);
  resize();
  const loop = () => { stage.raf = requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); };
  loop();
  return stage;
}

function frame(stage, obj) {
  const box = aim(stage.camera, obj, stage.controls);
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  const grid = new THREE.GridHelper(size.length() * 2, 20, 0x4a4f57, 0x2c3036);
  grid.position.set(center.x, box.min.y, center.z);
  stage.scene.add(grid);
  return size;
}

async function loadMesh(it) {
  const buf = await fetch(fileUrl(it)).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); });
  let obj;
  if (it.ext === 'glb' || it.ext === 'gltf') obj = (await new GLTFLoader().parseAsync(buf, '')).scene;
  else if (it.ext === 'obj') obj = new OBJLoader().parse(new TextDecoder().decode(buf));
  else obj = new FBXLoader().parse(buf, '');
  let tris = 0;
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    if (it.ext === 'obj' || !o.material || (!Array.isArray(o.material) && !o.material.map)) {
      o.material = new THREE.MeshStandardMaterial({ color: it.tab === 'vfx' ? 0x9fc6ff : 0xb9b2a6, roughness: 0.7, side: THREE.DoubleSide });
    }
  });
  return { obj, tris };
}

// Loose mesh files have no stored preview: render one per card with a small shared renderer, one at a time.
const meshThumbs = new Map();
let thumbStage = null, thumbQueue = Promise.resolve();
function meshThumb(it, im) {
  if (meshThumbs.has(it.id)) { im.innerHTML = `<img src="${meshThumbs.get(it.id)}">`; return; }
  im.textContent = 'rendering…';
  thumbQueue = thumbQueue.then(async () => {
    if (!im.isConnected) return;
    if (!thumbStage) {
      const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
      renderer.setSize(256, 256, false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1e6);
      thumbStage = { renderer, camera };
    }
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xdfe6ef, 0x2a2622, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(3, 5, 4);
    scene.add(sun);
    const { obj } = await loadMesh(it);
    scene.add(obj);
    aim(thumbStage.camera, obj, null);
    thumbStage.renderer.render(scene, thumbStage.camera);
    const url = thumbStage.renderer.domElement.toDataURL('image/png');
    scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    meshThumbs.set(it.id, url);
    im.innerHTML = `<img src="${url}">`;
  }).catch(() => { im.textContent = it.kind; });
}

// camera on a 3/4 view that fits the whole bounding sphere in both directions
function aim(camera, obj, controls) {
  const box = new THREE.Box3().setFromObject(obj);
  const center = box.getCenter(new THREE.Vector3());
  const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-3);
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const dist = (r / Math.sin(Math.min(vfov, hfov) / 2)) * 1.05;
  camera.position.copy(center).add(new THREE.Vector3(1, 0.6, 1.2).normalize().multiplyScalar(dist));
  camera.near = r / 100; camera.far = r * 100;
  camera.updateProjectionMatrix();
  camera.lookAt(center);
  if (controls) controls.target.copy(center);
  return box;
}

async function view3d(box, it) {
  if (it.size > 120e6) { box.innerHTML = `<div class="empty">${fmtSize(it.size)} is too big to view here</div>`; return; }
  const stage = three = makeStage(box);
  const msg = document.createElement('div');
  msg.className = 'empty';
  msg.textContent = 'Loading…';
  box.appendChild(msg);
  try {
    const { obj, tris } = await loadMesh(it);
    if (three !== stage) return;
    stage.scene.add(obj);
    const size = frame(stage, obj);
    msg.textContent = '';
    const info = document.createElement('div');
    info.className = 'muted';
    info.style.cssText = 'position:absolute;left:8px;bottom:6px;font-size:11px;pointer-events:none';
    info.textContent = `${Math.round(tris).toLocaleString()} tris · ${size.x.toFixed(2)} × ${size.y.toFixed(2)} × ${size.z.toFixed(2)} (file units)`;
    box.appendChild(info);
  } catch (e) {
    msg.textContent = 'Could not load: ' + e.message;
  }
}

function viewSphere(box, it) {
  const stage = three = makeStage(box);
  const set = textureSet(it);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  const loader = new THREE.TextureLoader();
  const dx = !!it.ue || set.some((o) => /nor_dx/i.test(o.name));    // Unreal normal maps are DirectX (green down)
  for (const o of set) {
    const role = mapRole(o.name);
    if (!role || mat[role]) continue;
    const tex = loader.load(thumbUrl(o, 1024));
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    if (role === 'map') tex.colorSpace = THREE.SRGBColorSpace;
    mat[role] = tex;
    if (role === 'roughnessMap') mat.roughness = 1;
    if (role === 'metalnessMap') mat.metalness = 1;
    if (role === 'normalMap' && dx) mat.normalScale.set(1, -1);
  }
  mat.needsUpdate = true;
  const geo = new THREE.SphereGeometry(1, 128, 64);
  geo.setAttribute('uv2', geo.attributes.uv);
  const mesh = new THREE.Mesh(geo, mat);
  stage.scene.add(mesh);
  stage.camera.position.set(0, 0.4, 3.4);
  stage.controls.target.set(0, 0, 0);
  stage.controls.autoRotate = true;
  stage.controls.autoRotateSpeed = 1.2;
  const used = set.filter((o) => mapRole(o.name)).map((o) => mapRole(o.name).replace('Map', '')).join(', ');
  box.insertAdjacentHTML('beforeend', `<div class="muted" style="position:absolute;left:8px;bottom:6px;font-size:11px">${esc(used || 'no recognised maps')}</div>`);
}

// ---------- keys ----------
addEventListener('keydown', (e) => {
  if (!TABS[tab]) return;
  if (!$('confirmModal').hidden || !$('lightbox').hidden) return;
  if (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox' || e.target.tagName === 'SELECT') return;
  const i = current ? shown.findIndex((x) => x.id === current.id) : -1;
  const cols = Math.max(1, getComputedStyle($('lbGrid')).gridTemplateColumns.split(' ').length);
  let j = null;
  if (e.key === 'ArrowRight') j = i + 1;
  else if (e.key === 'ArrowLeft') j = i - 1;
  else if (e.key === 'ArrowDown') j = i < 0 ? 0 : i + cols;
  else if (e.key === 'ArrowUp') j = i - cols;
  else if (e.key === 'Delete') { const sel = selectionItems(); if (sel.length) { e.preventDefault(); deleteDirect(sel); } return; }
  else if (e.key === 'p' || e.key === 'P') { togglePick(); return; }
  else if (e.key === '/') { $('lbSearch').focus(); e.preventDefault(); return; }
  else if (e.key === 'Escape') { openActions(false); if (selected.size) { selected = new Set(); markMulti(); renderInfo(); } return; }
  if (j === null) return;
  e.preventDefault();
  j = Math.max(0, Math.min(shown.length - 1, j));
  while (j >= rendered && rendered < shown.length) more();
  if (shown[j]) select(shown[j], true);
});

// ---------- loading ----------
async function load() {
  const [lib, ls] = await Promise.all([fetch('/api/lib').then((r) => r.json()), fetch('/api/lists').then((r) => r.json())]);
  items = lib.items;
  sources = lib.sources;
  version = lib.version;
  lib_name = lib.name || 'Library';
  lists = (Array.isArray(ls) ? ls : []).filter((l) => l.tab && l.tab !== 'anim');
  byId.clear();
  for (const it of items) byId.set(it.id, it);
  $('lbLive').textContent = `${items.length.toLocaleString()} items`;
  tabCounts();
}

async function poll() {
  try {
    const all = await fetch('/api/version').then((r) => r.json());
    if (all.actions !== versions.actions) await loadActions();
    if (all.proposals !== versions.proposals && window.__proposals) window.__proposals.reload();
    versions = all;
    const v = all.lib;
    if (v !== version) {
      const keep = current && current.id;
      await load();
      if (TABS[tab]) { fillKinds(); renderTree(); refresh(); }
      if (keep) {
        const hit = shown.find((x) => x.id === keep) || byId.get(keep);
        if (hit) { current = hit; renderInfo(); }
      }
    }
  } catch { /* server restarting */ }
}

async function init() {
  await Promise.all([load(), loadPicks(), loadActions()]);
  document.title = `${lib_name} · Hoard`;
  if (params.get('q')) $('lbSearch').value = params.get('q');
  const want = params.get('list');
  const l = want && lists.find((x) => x.name === want);
  const t = l ? l.tab : params.get('tab');
  if (l) scope = { type: 'list', name: l.name };
  const src = params.get('src');
  if (src) { const [source, ...rest] = src.split('/'); scope = { type: 'src', source, prefix: rest.join('/') }; }
  if (TABS[t] || t === 'proposals') setTab(t);
  const item = params.get('item');
  if (item && byId.has(item)) {
    select(byId.get(item));
    const v = params.get('view');
    if (v && previewModes(current).includes(v)) { mode = v; renderPreviewBar(previewModes(current)); showPreview(); }
  }
  else if (l && shown[0]) select(shown[0]);
  poll();
  setInterval(poll, 5000);
  window.__library = { select: (id) => { const it = byId.get(id); if (it && it.tab !== tab) setTab(it.tab); select(it); }, setTab, get items() { return items; } };
}
init();
