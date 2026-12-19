// Hoard assets: browse the permanent assets behind storyboard cards (see registry.py).
// Library mounts this as one view beside its collections of source files.

const STATE_LABELS = { approved: 'Approved', changes_pending: 'Draft changes', needs_review: 'Needs review',
  draft: 'Draft', unplaced: 'Not on a board' };
const STATE_ORDER = ['needs_review', 'changes_pending', 'draft', 'approved', 'unplaced'];
const ROLE_LABELS = { concept_art: 'Concept art', image: 'Image', blender_source: 'Blender source',
  blender_object: 'Blender object', source_mesh: 'Source mesh', preview_3d: '3D preview', unreal: 'Unreal',
  material: 'Material', texture: 'Texture', animation: 'Animation', vfx: 'VFX', capture: 'Capture', archive: 'Archive',
  other: 'Other' };
const DEPENDENCY_LABELS = { approval_input: 'approval input', draft_input: 'draft input', parent_board: 'parent board',
  uses: 'uses', material: 'material', other: 'other' };

const safe = (url) => typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') && !url.includes('\\') ? url : '';
const version = (n) => n ? `V${n}` : '';
const when = (time) => { const d = time ? new Date(time) : null; return d && !Number.isNaN(+d) ? d.toLocaleDateString(undefined, { dateStyle: 'medium' }) : ''; };

function describeRef(entry) {
  const ref = entry.ref || {};
  if (ref.file && ref.object) return `${ref.file} · ${ref.object}`;
  return entry.label || ref.path || ref.locator || ref.file || ref.url || Object.values(ref).join(' · ');
}

export function createAssetView({ request, esc, render, openOnBoard, notify }) {
  let assets = null, types = [], stages = {}, selected = null, detail = null, dialog = null;
  let filters = { type: '', phase: '', status: '' }, sort = 'updated', loading = 0;
  const byId = (id) => assets?.find((asset) => asset.id === id);

  async function load() {
    try {
      const result = await request('/api/assets');
      assets = result.assets || [];
      types = result.types || [];
      stages = result.stages || {};
      if (selected && !byId(selected)) { selected = null; detail = null; }
      if (selected) await loadDetail(selected, false);
    } catch { assets = null; }  // older servers and offline previews simply omit the view
  }

  async function loadDetail(id, draw = true) {
    const ticket = ++loading;
    try {
      const result = await request(`/api/assets/${encodeURIComponent(id)}`);
      if (ticket === loading && selected === id) detail = result;
    } catch (error) { if (ticket === loading) notify(error.message); }
    if (draw) render();
  }

  function rows(query) {
    let list = (assets || []).filter((asset) => (!filters.type || asset.type === filters.type)
      && (!filters.phase || asset.phase === filters.phase) && (!filters.status || asset.status === filters.status));
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((asset) => [asset.name, asset.type, asset.phaseLabel, asset.boardTitle,
      STATE_LABELS[asset.status], ...(asset.representations || []).map((role) => ROLE_LABELS[role] || role)]
      .join(' ').toLowerCase().includes(q));
    if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === 'status') list.sort((a, b) => STATE_ORDER.indexOf(a.status) - STATE_ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
    else list.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    return list;
  }

  function state(status) {
    return `<span class="ha-state" data-status="${esc(status)}">${esc(STATE_LABELS[status] || status)}</span>`;
  }

  function tile(asset) {
    const thumb = safe(asset.thumbnail);
    const meta = [asset.locked && 'Locked', asset.type, asset.phaseLabel, asset.activeBranch, version(asset.currentRevision)].filter(Boolean).join(' · ');
    return `<button type="button" class="hc-tile ha-tile ${selected === asset.id ? 'selected' : ''}" data-ha-asset="${esc(asset.id)}" aria-pressed="${selected === asset.id}">
      <div class="hc-art"><span class="hc-fallback">◇</span>${thumb ? `<img loading="lazy" src="${esc(thumb)}" alt="">` : ''}${state(asset.status)}</div>
      <div class="hc-tile-label"><strong>${esc(asset.name)}</strong><small>${esc(meta)}</small></div></button>`;
  }

  function options(name, label, values, current) {
    return `<select data-ha-filter="${name}" aria-label="${esc(label)}"><option value="">${esc(label)}</option>${values.map(([value, text]) =>
      `<option value="${esc(value)}" ${current === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>`;
  }

  function list(items, empty, line) {
    return items.length ? `<ul class="ha-list">${items.map(line).join('')}</ul>` : `<p class="hc-muted">${esc(empty)}</p>`;
  }

  function detailHTML() {
    const asset = byId(selected);
    if (!asset) return '';
    const full = detail?.id === asset.id ? detail : null;
    const facts = [(full || asset).locked && 'Locked', asset.type, asset.phaseLabel, asset.activeBranch && `Active branch: ${asset.activeBranch}`,
      asset.currentRevision && `${version(asset.currentRevision)} current`,
      asset.approvedRevision && `${version(asset.approvedRevision)} approved`,
      `${asset.revisions} revision${asset.revisions === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
    let body = '<p class="hc-muted">Loading details…</p>';
    if (full) {
      const model = full.preview;
      const size = model?.stats?.bounds?.dimensions;
      const views = model?.status === 'ready' ? Object.entries(model.views || {}).map(([name, url]) =>
        `<figure><img src="${esc(safe(url))}" alt="${esc(name)} view"><figcaption>${esc(name[0].toUpperCase() + name.slice(1))}</figcaption></figure>`).join('') : '';
      const stats = model?.status === 'ready' ? [model.stats?.triangles != null && `${model.stats.triangles.toLocaleString()} triangles`,
        size && `${size.map((v) => (+v).toFixed(2)).join(' × ')} m`].filter(Boolean).join(' · ') : '';
      body = `${views || stats ? `<div class="ha-model">${views ? `<div class="ha-views">${views}</div>` : ''}${stats ? `<p class="hc-muted">3D preview · ${esc(stats)}${safe(model.glb) ? ` · <a href="${esc(safe(model.glb))}" download>GLB</a>` : ''}</p>` : ''}</div>` : ''}
      <div class="ha-columns">
        <section><h3>On boards</h3>${list(full.placements, 'Not on a board. Its history is kept.', (p, i) =>
          `<li><span>${esc(p.boardTitle || 'Storyboard')} · ${esc(p.stageLabel || p.stage)}${p.branch ? ` · ${esc(p.branch)}` : ''}${p.currentRevision ? ` · ${version(p.currentRevision)}` : ''}</span>${state(p.status)}<button type="button" data-ha-act="open" data-ha-index="${i}">Open</button></li>`)}</section>
        <section><h3>Representations</h3>${list(full.representationList, 'No files recorded yet.', (r) =>
          `<li><span><b>${esc(ROLE_LABELS[r.role] || r.role)}</b> ${esc(describeRef(r))}</span>${r.revision ? `<small>${version(r.revision)}</small>` : ''}</li>`)}</section>
        <section><h3>Depends on</h3>${list(full.dependencies, 'Nothing recorded.', (d) =>
          `<li><button type="button" class="ha-link" data-ha-asset="${esc(d.asset)}">${esc(d.name || 'Asset')}</button><small>${esc(DEPENDENCY_LABELS[d.role] || d.role)}</small></li>`)}
          <h3>Used by</h3>${list(full.dependents, 'Nothing recorded.', (d) =>
          `<li><button type="button" class="ha-link" data-ha-asset="${esc(d.asset)}">${esc(d.name || 'Asset')}</button><small>${esc(DEPENDENCY_LABELS[d.role] || d.role)}</small></li>`)}</section>
        <section><h3>Revisions</h3>${list([...full.revisionHistory].reverse().slice(0, 8), 'No revisions.', (r) =>
          `<li><span><b>${version(r.number)}</b> ${esc(r.title || r.kind || 'Revision')}</span><small>${esc([r.author === 'agent' ? 'Agent' : 'Person', r.boardTitle, when(r.created)].filter(Boolean).join(' · '))}</small></li>`)}</section>
      </div>`;
    }
    return `<div class="hc-detail ha-detail"><div class="ha-head"><strong>${esc(asset.name)}</strong>${state(asset.status)}</div>
      <p class="hc-muted">${esc(facts)}</p>${body}
      <div class="hc-actions">${full?.placements?.length ? '<button type="button" class="hc-primary" data-ha-act="open" data-ha-index="0">Open on board</button>' : ''}
      ${(full || asset).locked ? '<button type="button" data-ha-act="unlock">Unlock asset</button>' :
        '<button type="button" data-ha-act="rename">Rename asset</button><button type="button" data-ha-act="type">Change type</button><button type="button" data-ha-act="lock">Lock asset</button>'}</div></div>`;
  }

  function dialogHTML() {
    if (!dialog) return '';
    const asset = detail || byId(selected);
    const title = { rename: 'Rename asset', type: 'Change type', lock: 'Lock asset', unlock: 'Unlock asset' }[dialog];
    let field = dialog === 'rename'
      ? `<input name="name" type="text" maxlength="200" required value="${esc(asset?.name || '')}"><div class="hc-muted">Changes the asset’s display name. Card captions and files stay as they are.</div>`
      : `<select name="type">${types.map((t) => `<option value="${esc(t)}" ${asset?.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    if (dialog === 'lock') field = `<p>Protect <b>${esc(asset.name)}</b> across all boards and alternatives. You can still view and reposition its cards. Approval stays unchanged.</p>`;
    if (dialog === 'unlock') field = `<label>Type <b>${esc(asset.name)}</b> to unlock this asset on every board.
      <input name="confirm" autocomplete="off" required></label>`;
    return `<div class="hc-overlay"><form class="hc-dialog" data-ha-form role="dialog" aria-modal="true" aria-label="${title}">
      <strong>${title}</strong>${field}
      <p class="hc-muted" role="alert" hidden></p>
      <div class="hc-actions"><button type="submit" class="hc-primary">${['lock', 'unlock'].includes(dialog) ? title : 'Save'}</button><button type="button" data-ha-act="cancel">Cancel</button></div></form></div>`;
  }

  return {
    load,
    get available() { return Array.isArray(assets); },
    get count() { return assets?.length || 0; },
    get dialogOpen() { return !!dialog; },
    reset() { selected = null; detail = null; dialog = null; },

    main(query) {
      const shown = rows(query);
      const present = (key) => [...new Set((assets || []).map((asset) => asset[key]).filter(Boolean))];
      return `<div class="hc-heading"><h2>Hoard assets</h2><span class="hc-muted">${shown.length.toLocaleString()} assets</span>
        ${options('type', 'All types', present('type').sort().map((t) => [t, t]), filters.type)}
        ${options('phase', 'All phases', present('phase').map((p) => [p, stages[p] || p]), filters.phase)}
        ${options('status', 'All states', STATE_ORDER.filter((s) => present('status').includes(s)).map((s) => [s, STATE_LABELS[s]]), filters.status)}
        <select data-ha-filter="sort" aria-label="Sort"><option value="updated" ${sort === 'updated' ? 'selected' : ''}>Recently changed</option><option value="name" ${sort === 'name' ? 'selected' : ''}>Name</option><option value="status" ${sort === 'status' ? 'selected' : ''}>Needs attention</option></select></div>
        <div class="hc-scroll"><div class="hc-grid" role="list" aria-label="Hoard assets">${shown.map(tile).join('')}</div>
        ${shown.length ? '' : `<div class="hc-empty">${assets?.length ? 'No assets match these filters.' : 'Assets appear here once cards are on a storyboard.'}</div>`}</div>
        ${detailHTML()}${dialogHTML()}`;
    },

    click(target) {
      const pick = target.closest('[data-ha-asset]');
      if (pick) {
        selected = pick.dataset.haAsset;
        detail = null;
        render();
        void loadDetail(selected);
        return true;
      }
      const action = target.closest('[data-ha-act]');
      if (!action) return false;
      const act = action.dataset.haAct;
      if (act === 'cancel') dialog = null;
      else if (['rename', 'type', 'lock', 'unlock'].includes(act)) dialog = act;
      else if (act === 'open') {
        const placement = detail?.placements?.[Number(action.dataset.haIndex) || 0];
        if (placement) Promise.resolve(openOnBoard?.(placement)).catch((error) => notify(error.message));
        return true;
      }
      render();
      return true;
    },

    change(target) {
      const key = target.dataset?.haFilter;
      if (!key) return false;
      if (key === 'sort') sort = target.value; else filters[key] = target.value;
      render();
      return true;
    },

    escape() {
      if (dialog) { dialog = null; render(); return true; }
      return false;
    },

    async submit(form) {
      if (!selected || !dialog || form.dataset.busy) return;
      const read = (name) => String(form.querySelector(`[name="${name}"]`)?.value || '').trim();
      const id = selected;
      let suffix = '', body, message;
      form.dataset.busy = '1';
      try {
        if (dialog === 'lock' || dialog === 'unlock') {
          suffix = '/lock';
          body = dialog === 'lock' ? { locked: true } : { locked: false, confirm: read('confirm') };
          message = body.locked ? 'Asset locked.' : 'Asset unlocked.';
        } else {
          body = dialog === 'rename' ? { name: read('name') } : { type: read('type') };
          message = body.name ? 'Asset renamed. Card captions and files are unchanged.' : 'Asset type updated.';
        }
        const result = await request(`/api/assets/${encodeURIComponent(id)}${suffix}`, body);
        if (selected === id) { detail = result; dialog = null; }
        await load();
        notify(message);
        render();
      } catch (error) {
        const alert = form.querySelector('[role=alert]');
        alert.hidden = false;
        alert.textContent = error.message;
      } finally { delete form.dataset.busy; }
    },
  };
}
