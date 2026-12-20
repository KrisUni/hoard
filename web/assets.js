// Hoard assets: browse the permanent assets behind storyboard cards (see registry.py).
// Library mounts this as one view beside its collections of source files.
import { usageLines } from './unreal.js';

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
// Asset revisions count every direction of the object; a card's own versions (v1, v2) count that card only (20-E).
const version = (n) => n ? `Asset V${n}` : '';
const when = (time) => { const d = time ? new Date(time) : null; return d && !Number.isNaN(+d) ? d.toLocaleDateString(undefined, { dateStyle: 'medium' }) : ''; };

function describeRef(entry) {
  const ref = entry.ref || {};
  if (ref.file && ref.object) return `${ref.file} · ${ref.object}`;
  const path = ref.path || ref.locator || ref.file || ref.url || Object.values(ref).join(' · ');
  return entry.label && entry.label !== path ? `${entry.label} · ${path}` : path;
}

function pathKey(role, ref = {}) {
  return ['path', 'file', 'locator', 'url'].find((key) => Object.hasOwn(ref, key)) ||
    (role === 'unreal' ? 'path' : 'file');
}

export function createAssetView({ request, esc, render, openOnBoard, notify }) {
  let editing = null;
  let assets = null, types = [], stages = {}, selected = null, detail = null, dialog = null;
  let unreal = null, unrealPaths = [];  // Canvas 1.24: where the selected asset is used in Unreal (read-only)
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
      const [result, usage] = await Promise.all([request(`/api/assets/${encodeURIComponent(id)}`),
        request(`/api/unreal-data/asset/${encodeURIComponent(id)}`).catch(() => null)]);
      if (ticket === loading && selected === id) { detail = result; unreal = usage; }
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
        <section><h3>Representations</h3>${list(full.representationList, 'No files recorded yet.', (r, i) =>
          `<li><span title="${esc(describeRef(r))}"><b>${esc(ROLE_LABELS[r.role] || r.role)}</b> ${esc(describeRef(r))}</span>
            ${r.origin !== 'manual' ? `<small>${version(r.revision)} · Read-only</small>` : full.locked ? '<small>Manual</small>' :
              `<div class="ha-edit"><button type="button" data-ha-act="edit-link" data-ha-index="${i}">Relink</button><button type="button" data-ha-act="remove-link" data-ha-index="${i}">Remove</button></div>`}</li>`)}
          ${full.locked ? '' : '<button type="button" class="ha-add" data-ha-act="add-link">+ Add link</button>'}</section>
        <section><h3>Depends on</h3>${list(full.dependencies, 'Nothing recorded.', (d, i) => relation(d, i, !full.locked))}
          ${full.locked ? '' : '<button type="button" class="ha-add" data-ha-act="add-dependency">+ Add dependency</button>'}
          <h3>Used by</h3>${list(full.dependents, 'Nothing recorded.', (d) => relation(d))}
          ${full.impact?.length ? `<p class="hc-muted">Direct and indirect dependents · ${full.impact.length}</p>` : ''}</section>
        ${unrealHTML()}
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

  function unrealHTML() {
    const view = unreal?.asset === selected ? unreal : null;
    if (!view || (!view.projects && !view.paths.length && !view.actors.length)) return '';
    const lines = usageLines(view);
    const paths = view.paths.length ? `<p class="hc-muted">${view.paths.map(esc).join(' · ')}</p>`
      : `<p class="hc-muted">Not linked to an Unreal asset. Use Add link, type Unreal, to link its /Game path.</p>`;
    return `<section class="ha-unreal"><h3>In Unreal</h3>${paths}
      ${view.paths.length ? list(lines, view.projects ? 'No matching references or actors reported.' : 'No level sent from Unreal yet.', (line) =>
        `<li><span title="${esc(line.text)}"><b>${esc(line.name)}</b> ${esc(line.text)}</span><small title="${esc(line.level)}">${esc(line.sent ? `Sent ${when(line.sent)}` : 'Project files')}</small></li>`) : ''}
      <p class="hc-muted">Editor sends cover loaded actors only. ${view.projects ? `Levels come from the project files${view.scanned ? ` (read ${esc(when(view.scanned))})` : ''} and from Send level in Unreal.`
        : 'Levels come from Send level in Unreal. Open the Unreal project folder with Hoard to also read its levels without the editor.'}</p>
      ${view.projects ? '<button type="button" class="ha-add" data-ha-act="unreal-rescan">Read the project again</button>' : ''}</section>`;
  }

  function relation(d, i, editable = false) {
    const manual = d.origin === 'manual';
    const origin = manual ? 'Manual' : d.role === 'approval_input' ? 'Pinned' : 'Derived';
    return `<li><button type="button" class="ha-link" data-ha-asset="${esc(d.asset)}">${esc(d.name || 'Asset')}</button>
      <small>${origin} · ${esc(DEPENDENCY_LABELS[d.role] || d.role)}</small>
      ${manual && editable ? `<button type="button" data-ha-act="remove-dependency" data-ha-index="${i}">Remove</button>` : ''}</li>`;
  }

  function dependencyOptions(query = '') {
    const blocked = new Set((detail.impact || []).map((d) => d.asset));
    const q = query.trim().toLowerCase();
    const candidates = assets.filter((a) => a.id !== selected &&
      [a.name, a.type, a.boardTitle, a.id].join(' ').toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
    return `<option value="">${candidates.length ? 'Select an asset' : 'No matches'}</option>` + candidates.map((a) => {
      const label = [a.name, a.boardTitle, a.type, a.id.slice(0, 8)].filter(Boolean).join(' · ');
      return `<option value="${esc(a.id)}" ${blocked.has(a.id) ? 'disabled' : ''}>${esc(label)}${blocked.has(a.id) ? ' (cycle)' : ''}</option>`;
    }).join('');
  }

  function impactPreview() {
    const names = (detail.impact || []).map((d) => esc(d.name)).join(', ');
    return `<p class="hc-muted">${names ? `Assets that depend on ${esc(detail.name)}, directly or indirectly — ${names}.` :
      'No downstream assets.'} This change leaves approvals and files untouched.</p>`;
  }

  function representationFields() {
    const role = editing?.role || 'blender_object', ref = editing?.ref || {};
    const object = role === 'blender_object';
    return `<label>Link type<select name="role" data-ha-role>${Object.entries(ROLE_LABELS).map(([id, label]) =>
      `<option value="${id}" ${role === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <label>File or Unreal path<input name="path" required maxlength="1024" list="ha-unreal-paths" placeholder="EastBridge.blend or /Game/Archtree/SM_Bridge" value="${esc(ref[pathKey(role, ref)] || '')}"></label>
      <datalist id="ha-unreal-paths">${unrealPaths.slice(0, 500).map((path) => `<option value="${esc(path)}"></option>`).join('')}</datalist>
      <label data-ha-object ${object ? '' : 'hidden'}>Blender object<input name="object" maxlength="1024" ${object ? 'required' : ''} value="${esc(ref.object || '')}"></label>
      <label>Label (optional)<input name="label" maxlength="200" value="${esc(editing?.label || '')}"></label>
      <small class="hc-muted">Hoard records this reference without opening or changing the source file.</small>`;
  }

  function dialogHTML() {
    if (!dialog) return '';
    const asset = detail || byId(selected);
    const title = { rename: 'Rename asset', type: 'Change type', lock: 'Lock asset', unlock: 'Unlock asset',
      'add-link': 'Add link', 'edit-link': 'Edit or relink', 'remove-link': 'Remove link',
      'add-dependency': 'Add dependency', 'remove-dependency': 'Remove dependency' }[dialog];
    let field = dialog === 'rename'
      ? `<input name="name" type="text" maxlength="200" required value="${esc(asset?.name || '')}"><div class="hc-muted">Changes the asset’s display name. Card captions and files stay as they are.</div>`
      : `<select name="type">${types.map((t) => `<option value="${esc(t)}" ${asset?.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    if (dialog === 'lock') field = `<p>Protect <b>${esc(asset.name)}</b> across all boards and alternatives. You can still view and reposition its cards. Approval stays unchanged.</p>`;
    if (dialog === 'unlock') field = `<label>Type <b>${esc(asset.name)}</b> to unlock this asset on every board.
      <input name="confirm" autocomplete="off" required></label>`;
    if (dialog === 'add-link' || dialog === 'edit-link') field = representationFields();
    if (dialog === 'remove-link') field = `<p>Remove the link to <b>${esc(describeRef(editing))}</b>? The source file stays in place.</p>`;
    if (dialog === 'add-dependency') field = `<label>Search by name, type, board or ID<input type="search" data-ha-search></label>
      <label>${esc(asset.name)} depends on<select name="asset" required>${dependencyOptions()}</select></label>
      <label>Relationship<select name="role"><option value="uses">Uses</option><option value="material">Material</option><option value="other">Other</option></select></label>${impactPreview()}`;
    if (dialog === 'remove-dependency') field = `<p>Remove the manual ${esc(DEPENDENCY_LABELS[editing.role] || editing.role)} link to
      <b>${esc(editing.name)}</b>? Pinned inputs stay in place.</p>${impactPreview()}`;
    return `<div class="hc-overlay"><form class="hc-dialog" data-ha-form role="dialog" aria-modal="true" aria-label="${title}">
      <strong>${title}</strong>${field}
      <p class="hc-muted" role="alert" hidden></p>
      <div class="hc-actions"><button type="submit" class="hc-primary">${dialog.startsWith('remove-') || ['lock', 'unlock'].includes(dialog) ? title : 'Save'}</button><button type="button" data-ha-act="cancel">Cancel</button></div></form></div>`;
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
      else if (['add-link', 'edit-link', 'remove-link'].includes(act)) {
        editing = act === 'add-link' ? null : detail.representationList[Number(action.dataset.haIndex)];
        if (detail.locked || (act !== 'add-link' && editing?.origin !== 'manual')) return true;
        dialog = act;
        // Suggest /Game paths seen in the project's levels or in levels sent from Unreal that are not linked yet.
        if (act !== 'remove-link') request('/api/unreal-data/paths').then((result) => {
          unrealPaths = result.paths || [];
          const datalist = document.getElementById('ha-unreal-paths');
          if (datalist) datalist.innerHTML = unrealPaths.slice(0, 500).map((path) => `<option value="${esc(path)}"></option>`).join('');
        }).catch(() => {});
      }
      else if (act === 'add-dependency' || act === 'remove-dependency') {
        editing = act === 'add-dependency' ? null : detail.dependencies[Number(action.dataset.haIndex)];
        if (detail.locked || (act === 'remove-dependency' && editing?.origin !== 'manual')) return true;
        dialog = act;
      }
      else if (act === 'unreal-rescan') {
        const id = selected;
        request(`/api/unreal-data/asset/${encodeURIComponent(id)}?rescan=1`).then((result) => {
          if (selected === id) { unreal = result; render(); notify('Project levels read again. Nothing was changed.'); }
        }).catch((error) => notify(error.message));
        return true;
      }
      else if (act === 'open') {
        const placement = detail?.placements?.[Number(action.dataset.haIndex) || 0];
        if (placement) Promise.resolve(openOnBoard?.(placement)).catch((error) => notify(error.message));
        return true;
      }
      render();
      return true;
    },

    input(target) {
      if (target.dataset?.haSearch === undefined || dialog !== 'add-dependency') return false;
      target.closest('form').querySelector('[name=asset]').innerHTML = dependencyOptions(target.value);
      return true;
    },

    change(target) {
      if (target.dataset?.haRole !== undefined) {
        const object = target.value === 'blender_object';
        target.closest('form').querySelector('[data-ha-object]').hidden = !object;
        target.closest('form').querySelector('[name=object]').required = object;
        return true;
      }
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
        } else if (dialog === 'add-dependency' || dialog === 'remove-dependency') {
          suffix = editing ? '/dependencies/remove' : '/dependencies';
          body = editing ? { asset: editing.asset, role: editing.role } : { asset: read('asset'), role: read('role') };
          if (!body.asset) throw new Error('Choose a dependency.');
          message = editing ? 'Manual dependency removed.' : 'Dependency added.';
        } else if (dialog === 'remove-link') {
          suffix = `/representations/${encodeURIComponent(editing.id)}/remove`;
          body = {};
          message = 'Link removed. Source files are unchanged.';
        } else if (dialog === 'add-link' || dialog === 'edit-link') {
          const role = read('role');
          const ref = editing?.role === role ? { ...editing.ref } : {};
          ref[pathKey(role, ref)] = read('path');
          if (role === 'blender_object') {
            if (!read('object')) throw new Error('Enter a Blender object name.');
            ref.object = read('object');
          }
          suffix = '/representations' + (editing ? '/' + encodeURIComponent(editing.id) : '');
          body = { role, ref, label: read('label') };
          message = 'Link saved. Source files are unchanged.';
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
