import {pickRecord} from './picks.js';
import {appTitle} from './version.js';
import {modesLabel} from './gates.js';
import {leftEdge, stopAtWall} from './camera.js';
const COVER = { width: 1080, height: 116 };
const ROW = COVER.height + 60;
const NOTE = { width: 238, height: 184 };
const SWIPE = 170;  // how far a swiped storyboard stays open to show Delete
const MIN_ZOOM = 0.12;
const MAX_ZOOM = 2.5;
const TOP_MARGIN = 57;  // where Fit to view puts the first storyboard on a tall map, clear of the count above it
const ICONS = {
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  note: '<path d="M5 3h14a2 2 0 0 1 2 2v10l-6 6H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM15 21v-6h6M7 8h10M7 12h5"/>',
  link: '<path d="m10 13 4-4m-6 6-2 2a3.5 3.5 0 0 1-5-5l5-5a3.5 3.5 0 0 1 5 0m2 2 2-2a3.5 3.5 0 0 1 5 5l-5 5a3.5 3.5 0 0 1-5 0" transform="translate(1 0)"/>',
  fit: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/>',
};

const icon = (name, size = 17) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
const finitePoint = (value) => Number.isFinite(value?.x) && Number.isFinite(value?.y);
const limitZoom = (value) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
const uid = () => globalThis.crypto?.randomUUID?.() || `note-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const positionStyle = ({x, y}) => `left:${x}px;top:${y}px`;
const editing = (target) => target?.matches('input, textarea, select, [contenteditable=true]');
const sameLink = (link, from, to) => (link.from === from && link.to === to) || (link.from === to && link.to === from);

function coverPreview(board, keys, preview) {
  for (const key of new Set(['concept', board.stage, ...keys, ...Object.keys(board.frames || {})])) {
    const frame = board.frames?.[key];
    const cards = (frame?.cards || []).filter(card => card.kind !== 'note');
    const preferred = cards.find(card => card.id === frame?.pick);
    for (const card of [preferred, ...cards.filter(card => card !== preferred)].filter(Boolean)) {
      const revisions = card.revisions || [];
      const revision = revisions.find(item => item.id === card.revisionId) || revisions.at(-1);
      const artwork = preview(revision, {label: card.caption});
      if (/<(?:img|video)\b/i.test(artwork)) return artwork;
    }
  }
  return `<span class="hm-cover-empty">${icon('map', 86)}</span>`;
}

export function mountMap(host, {boards, project, stages, recipes, layout = {}, preview, esc, openBoard, newBoard, renameBoard, deleteBoard, addDemo, onChange, status = 'Saved', stale = () => false}) {
  const boardById = new Map(boards.map(board => [board.id, board]));
  // Convert older free-form maps to reading order without reordering board data.
  const prior = layout.positions || {};
  const positioned = boards.filter(board => Object.hasOwn(prior,board.id) && finitePoint(prior[board.id]));
  positioned.sort((a,b) => prior[a.id].y - prior[b.id].y || prior[a.id].x - prior[b.id].x);
  const known = new Set(positioned.map(board => board.id));
  const colors = new Map(boards.map((board,index) => [board.id, index % 3]));
  const order = [...positioned, ...boards.filter(board => !known.has(board.id))].map(board => board.id);
  const positions = Object.fromEntries(order.map((id,i) => [id, {x:0,y:i*ROW}]));
  const notes = (Array.isArray(layout.notes) ? layout.notes : []).filter(note => typeof note?.id === 'string' && finitePoint(note))
    .map(note => ({id: note.id, x: note.x, y: note.y, text: String(note.text || '')}));
  const links = [];
  for (const link of Array.isArray(layout.links) ? layout.links : []) {
    if (boardById.has(link?.from) && boardById.has(link?.to) && link.from !== link.to &&
      !links.some(item => sameLink(item, link.from, link.to))) links.push({from: link.from, to: link.to});
  }
  let camera = layout.arrangement === 'stack' && finitePoint(layout.camera) && Number.isFinite(layout.camera.z)
    ? {x: layout.camera.x, y: layout.camera.y, z: limitZoom(layout.camera.z)}
    : null;
  let automaticCamera = !camera || known.size < boards.length;
  let pointer, dragged, persistTimer, connectFrom;
  let swiped = null;  // the storyboard slid aside to show Delete
  let mode = 'select';
  let space = false;
  const recipe = (board) => recipes[board.recipe] || recipes.location;
  const gateLabel = (board,key) => board.gates?.find(g=>g.id===key)?.label || stages[key]?.label;
  const stage = (board) => gateLabel(board,board.stage) || 'Storyboard';
  const label = (board) => board.title || 'Untitled storyboard';
  const button = (action, text, glyph, {compact = false, primary = false, pressed, disabled = false} = {}) =>
    `<button type="button" class="hm-btn${compact ? ' hm-btn-icon' : ''}${primary ? ' hm-primary' : ''}" data-map-action="${action}" title="${esc(text)}" aria-label="${esc(text)}"${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}${disabled ? ' disabled' : ''}>${icon(glyph)}${compact ? '' : `<span>${esc(text)}</span>`}</button>`;

  function coverMarkup(board, index) {
    const type = recipe(board);
    const keys = board.gates?.map(g=>g.id) || type?.stages || [];
    const progress = keys.map(key => {
      const frame = board.frames?.[key];
      const approval = pickRecord(frame);
      const state = approval ? stale(approval) ? 'stale' : 'approved' : 'pending';
      const current = key === board.stage;
      const status = state === 'stale' ? 'newer input available' : state === 'approved' ? 'picked' : 'pending';
      const title = esc(`${gateLabel(board,key) || key}, ${current ? 'current phase, ' : ''}${status}`);
      return {title, markup: `<i class="hm-pip hm-pip-${state}${current ? ' is-current' : ''}" title="${title}"></i>`};
    });
    const accessibleProgress = progress.length ? `. ${progress.map(item => item.title).join('. ')}` : '';
    const sheet = String(index + 1).padStart(2, '0');
    return `<button type="button" class="hm-cover hm-ink-${colors.get(board.id)}" data-map-board="${esc(board.id)}" style="${positionStyle(positions[board.id])}" aria-label="Open ${esc(label(board))} storyboard${accessibleProgress}">
      <span class="hm-cover-art">
        <svg class="hm-contours" viewBox="0 0 1080 116" fill="none" stroke="currentColor" aria-hidden="true">
          ${Array.from({length:32}, (_, i) => `<path transform="translate(${i*15} 0)" d="M470 -10 C503 39 378 9 455 68 S556 118 480 139"/>`).join('')}
        </svg>
        <span class="hm-sheet">${sheet}</span>
        <span class="hm-plate">${coverPreview(board, keys, preview)}</span>
        <span class="hm-name"><strong title="Rename storyboard">${esc(label(board))}</strong><small>${board.walkthrough ? 'Full demo' : esc(modesLabel(board) || type?.label || 'Storyboard')}</small></span>
        <span class="hm-stage">${esc(stage(board))}</span>
        <span class="hm-progress" aria-hidden="true">${progress.map(item => item.markup).join('')}</span>
        <span class="hm-open" aria-hidden="true">${icon('arrow', 23)}</span>
        <span class="hm-folds" aria-hidden="true"><i></i><i></i><i></i></span>
      </span>
    </button>`;
  }

  host.innerHTML = `<section class="hm" aria-label="Storyboard map">
    <header class="hm-header">
      <div class="hm-heading"><div class="hm-project-line"><span class="hm-project">${icon('map', 15)}<span>${esc(project)}</span></span><span class="hm-version">${esc(appTitle())}</span></div><h1>Storyboard map</h1></div>
      <div class="hm-header-actions">
        <span class="sb-status hm-status" role="status">${esc(status)}</span>
        ${button('search', 'Find storyboard', 'search', {compact: true, pressed: false, disabled: !boards.length})}
        ${addDemo ? button('demo', 'Add full demo', 'map') : ''}
        ${button('new', 'New storyboard', 'plus', {primary: true})}
      </div>
      <div class="hm-search" hidden>
        <label class="hm-search-box">${icon('search')}<input type="search" placeholder="Find a storyboard…" aria-label="Find a storyboard" aria-controls="hm-results"><kbd>Esc</kbd></label>
        <div class="hm-search-results" id="hm-results" aria-label="Matching storyboards"></div>
      </div>
    </header>
    <div class="hm-canvas">
      <div class="hm-viewport" tabindex="0" role="region" aria-label="Storyboard canvas" aria-describedby="hm-instructions" data-mode="select">
        <div class="hm-world">
          <svg class="hm-links" width="1" height="1" aria-hidden="true"></svg>
          <div class="hm-link-controls"></div>
          <div class="hm-boards"><button type="button" class="hm-delete" data-map-action="delete">${icon('trash', 26)}<span>Delete</span></button>${order.map((id,i) => coverMarkup(boardById.get(id),i)).join('')}</div>
          <div class="hm-notes"></div>
        </div>
      </div>
      <div class="hm-count">${boards.length} storyboard${boards.length === 1 ? '' : 's'}</div>
      ${boards.length ? '' : `<div class="hm-empty"><h2>Create a storyboard</h2>${button('new', 'New storyboard', 'plus', {primary: true})}</div>`}
      <div class="hm-bottom">
        <div class="hm-tools" role="group" aria-label="Map tools">
          ${button('note', 'Add note', 'note')}
          ${button('link', 'Connect storyboards', 'link', {compact: true, pressed: false, disabled: boards.length < 2})}
        </div>
        <div class="hm-instructions" id="hm-instructions" role="status">Drag to reorder · Swipe left to delete · Scroll to pan · Ctrl + scroll to zoom</div>
        <div class="hm-tools hm-zoom" role="group" aria-label="Map zoom">
          ${button('out', 'Zoom out', 'minus', {compact: true})}
          <output aria-label="Zoom level"></output>
          ${button('in', 'Zoom in', 'plus', {compact: true})}
          <span class="hm-tool-rule" aria-hidden="true"></span>
          ${button('fit', 'Fit to view', 'fit', {compact: true})}
        </div>
      </div>
    </div>
  </section>`;
  const root = host.querySelector('.hm');
  const viewport = root.querySelector('.hm-viewport');
  const world = root.querySelector('.hm-world');
  const noteLayer = root.querySelector('.hm-notes');
  const linkLayer = root.querySelector('.hm-links');
  const linkControls = root.querySelector('.hm-link-controls');
  const instructions = root.querySelector('.hm-instructions');
  const search = root.querySelector('.hm-search');
  const searchInput = search.querySelector('input');
  const results = search.querySelector('.hm-search-results');
  const covers = new Map([...root.querySelectorAll('[data-map-board]')].map(node => [node.dataset.mapBoard, node]));
  const action = (name) => root.querySelector(`[data-map-action="${name}"]`);
  const size = () => ({width: viewport.clientWidth, height: viewport.clientHeight});
  const center = () => { const {width, height} = size(); return {x: width / 2, y: height / 2}; };
  const zoomLevel = root.querySelector('output');
  const deleteButton = action('delete');

  function persist() {
    clearTimeout(persistTimer);
    persistTimer = null;
    onChange(structuredClone({...layout, arrangement:'stack', positions, notes, links, camera}));
  }

  function schedulePersist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persist, 160);
  }

  const everything = () => [...Object.values(positions).map(point => ({...point, ...COVER})), ...notes.map(note => ({...note, ...NOTE}))];
  const edges = (bounds) => ({minX: Math.min(...bounds.map(item => item.x)), maxX: Math.max(...bounds.map(item => item.x + item.width)),
    minY: Math.min(...bounds.map(item => item.y)), maxY: Math.max(...bounds.map(item => item.y + item.height))});

  // Moves the map, with an invisible wall on the left, as on a board, and one at the top: no empty space above the first
  // storyboard, except to center a map that is shorter than the screen. Right and bottom have no wall.
  function moveCamera({x, y, z}, from = camera) {
    const bounds = everything();
    if (bounds.length) {
      const {width, height} = size();
      const {minX, maxX, minY, maxY} = edges(bounds);
      x = stopAtWall({at: x, z}, {at: from.x, z: from.z}, zoom => leftEdge(width - (maxX - minX) * zoom) - minX * zoom - width / 2);
      // The same wall upside down: y has a highest value.
      y = -stopAtWall({at: -y, z}, {at: -from.y, z: from.z},
        zoom => height / 2 + minY * zoom - Math.max(TOP_MARGIN, (height - (maxY - minY) * zoom) / 2));
    }
    camera = {x, y, z};
    paintCamera();
  }

  function fitBounds(bounds, ceiling = 1) {
    const {width, height} = size();
    if (!bounds.length) {
      camera = {x: 0, y: 0, z: 1};
      return;
    }
    const {minX, maxX, minY, maxY} = edges(bounds);
    const heightMargin = Math.min(150, height * .28);
    const z = limitZoom(Math.min(ceiling, (width - Math.min(140, width * .16)) / (maxX - minX),
      (height - heightMargin) / (maxY - minY)));
    camera = {x: -(minX + maxX) / 2 * z, y: -(minY + maxY) / 2 * z - Math.min(18, heightMargin / 4), z};
  }

  function fit() {
    fitBounds(everything());
  }

  function inView(point, dimensions) {
    const {x, y} = center();
    const left = point.x * camera.z + camera.x + x;
    const top = point.y * camera.z + camera.y + y;
    return left >= 0 && top >= 0 && left + dimensions.width * camera.z <= x * 2 && top + dimensions.height * camera.z <= y * 2;
  }

  function paintCamera() {
    const origin = center();
    world.style.transform = `translate(${origin.x + camera.x}px, ${origin.y + camera.y}px) scale(${camera.z})`;
    const step = Math.max(12, 24 * camera.z);
    viewport.style.setProperty('--hm-grid-size', `${step}px`);
    viewport.style.setProperty('--hm-grid-origin', `${(origin.x + camera.x) % step}px ${(origin.y + camera.y) % step}px`);
    zoomLevel.textContent = `${Math.round(camera.z * 100)}%`;
    action('out').disabled = camera.z <= MIN_ZOOM;
    action('in').disabled = camera.z >= MAX_ZOOM;
  }

  function zoomTo(z, anchor = center()) {
    const origin = center();
    const scale = limitZoom(z);
    const ratio = scale / camera.z;
    const x = anchor.x - origin.x;
    const y = anchor.y - origin.y;
    automaticCamera = false;
    moveCamera({x: x - (x - camera.x) * ratio, y: y - (y - camera.y) * ratio, z: scale});
    schedulePersist();
  }

  function paintLinks() {
    const paths = [];
    const controls = [];
    for (const link of links) {
      const from = positions[link.from];
      const to = positions[link.to];
      const left = from.x < to.x;
      const vertical = Math.abs(to.x - from.x) < COVER.width * 0.7;
      const below = from.y < to.y;
      const x1 = from.x + (vertical ? COVER.width / 2 : left ? COVER.width : 0);
      const y1 = from.y + (vertical ? below ? COVER.height : 0 : COVER.height / 2);
      const x2 = to.x + (vertical ? COVER.width / 2 : left ? 0 : COVER.width);
      const y2 = to.y + (vertical ? below ? 0 : COVER.height : COVER.height / 2);
      const side = Math.abs(to.y - from.y) > ROW * 1.5;
      const midX = side ? COVER.width + 36 : (x1 + x2) / 2;
      const midY = (y1 + y2) / 2;
      const curve = vertical ? `${x1} ${midY} ${x2} ${midY}` : `${midX} ${y1} ${midX} ${y2}`;
      if (side) paths.push(`<path d="M ${COVER.width} ${from.y+COVER.height/2} H ${midX} V ${to.y+COVER.height/2} H ${COVER.width}"/>`);
      else paths.push(`<path d="M ${x1} ${y1} C ${curve} ${x2} ${y2}"/><circle cx="${x1}" cy="${y1}" r="3"/><circle cx="${x2}" cy="${y2}" r="3"/>`);
      const title = esc(`Remove connection between ${label(boardById.get(link.from))} and ${label(boardById.get(link.to))}`);
      controls.push(`<button type="button" class="hm-unlink" data-from="${esc(link.from)}" data-to="${esc(link.to)}" title="${title}" aria-label="${title}" style="${positionStyle({x: midX, y: midY})}">${icon('close', 12)}</button>`);
    }
    linkLayer.innerHTML = paths.join('');
    linkControls.innerHTML = controls.join('');
  }

  function noteMarkup(note) {
    return `<article class="hm-note" data-map-note="${esc(note.id)}" style="${positionStyle(note)}">
      <div class="hm-note-head">
        <button type="button" data-map-note-grip aria-label="Move note" title="Drag or use arrow keys to move note">${icon('note', 15)}<span>Note</span></button>
        <button type="button" data-map-delete-note aria-label="Delete note" title="Delete note">${icon('close', 15)}</button>
      </div>
      <textarea data-map-note-text maxlength="2000" aria-label="Note text" placeholder="Write a note…"></textarea>
    </article>`;
  }
  noteLayer.innerHTML = notes.map(noteMarkup).join('');
  [...noteLayer.querySelectorAll('textarea')].forEach((field, index) => {
    field.value = notes[index].text;
  });

  function addNote() {
    const offset = (notes.length % 5) * 23;
    const note = {id: uid(), text: '', x: (-camera.x - NOTE.width * camera.z / 2) / camera.z + offset,
      y: (-camera.y - NOTE.height * camera.z / 2) / camera.z + offset};
    if (!notes.length && order.length <= 4 && order.length) {
      note.x = COVER.width + 26;
      note.y = 0;
    }
    notes.push(note);
    if (!inView(note, NOTE)) { fit(); paintCamera(); }
    automaticCamera = false;
    noteLayer.insertAdjacentHTML('beforeend', noteMarkup(note));
    noteLayer.lastElementChild.querySelector('textarea').focus({preventScroll: true});
    persist();
  }

  function setMode(next, from = null) {
    mode = next;
    connectFrom = from;
    viewport.dataset.mode = mode;
    action('link').setAttribute('aria-pressed', String(mode === 'link'));
    for (const [id, cover] of covers) cover.classList.toggle('is-link-source', id === from);
    instructions.textContent = mode === 'link' ? (from ? 'Choose a second storyboard · Esc to cancel' : 'Choose a storyboard to connect · Esc to cancel')
      : 'Drag to reorder · Swipe left to delete · Scroll to pan · Ctrl + scroll to zoom';
  }

  // Swipe left, as on a phone: a short swipe shows Delete, a swipe past the middle deletes.
  function slide(id, offset) {
    if (swiped && swiped !== id) closeSwipe();
    swiped = id;
    covers.get(id).style.left = `${-offset}px`;
    deleteButton.style.top = `${positions[id].y}px`;
    deleteButton.style.width = `${offset}px`;
    deleteButton.classList.add('is-open');
    deleteButton.classList.toggle('is-full', offset > COVER.width / 2);
    deleteButton.setAttribute('aria-label', `Delete ${label(boardById.get(id))}`);
  }

  function closeSwipe() {
    if (!swiped) return;
    covers.get(swiped).style.left = '0px';
    deleteButton.classList.remove('is-open', 'is-full');
    swiped = null;
  }

  function removeBoard(id) {
    closeSwipe();
    deleteBoard(id);
  }

  function activateBoard(id) {
    const cover = covers.get(id);
    if (mode === 'link') {
      if (!connectFrom || id === connectFrom) {
        setMode('link', connectFrom ? null : id);
        return;
      }
      if (!links.some(link => sameLink(link, connectFrom, id))) {
        links.push({from: connectFrom, to: id});
        paintLinks();
        persist();
      }
      setMode('select');
      return;
    }
    if (persistTimer) persist();
    openBoard(id, cover.getBoundingClientRect());
  }

  function paintSearch() {
    const query = searchInput.value.trim().toLocaleLowerCase();
    const matches = boards.filter(board => [label(board), stage(board), recipe(board)?.label, board.brief]
      .some(value => String(value || '').toLocaleLowerCase().includes(query)));
    results.innerHTML = matches.map(board => `<button type="button" data-map-result="${esc(board.id)}"><span><strong>${esc(label(board))}</strong><small>${esc(stage(board))}</small></span>${icon('arrow', 15)}</button>`).join('')
      || '<p>No matching storyboards.</p>';
  }

  function toggleSearch(open, returnFocus = true) {
    search.hidden = !open;
    action('search').setAttribute('aria-pressed', String(open));
    if (open) {
      searchInput.value = '';
      paintSearch();
      searchInput.focus({preventScroll: true});
    } else if (returnFocus) action('search').focus({preventScroll: true});
  }

  function locate(id) {
    automaticCamera = false;
    fitBounds([{...positions[id], ...COVER}], camera.z);
    paintCamera();
    toggleSearch(false, false);
    covers.get(id).focus({preventScroll: true});
    persist();
  }

  function click(event) {
    const target = event.target;
    if (swiped && !(dragged && event.detail)) {
      if (target.closest('[data-map-action=delete]')) return removeBoard(swiped);
      const open = covers.get(swiped).contains(target);
      closeSwipe();
      if (open) return;  // a tap on the open storyboard only closes it
    }
    const result = target.closest('[data-map-result]');
    if (result) return locate(result.dataset.mapResult);
    const cover = target.closest('[data-map-board]');
    if (cover) {
      if ((dragged || space) && event.detail) return;
      if (mode === 'select' && target.closest('.hm-name strong')) return renameBoard(cover.dataset.mapBoard);
      return activateBoard(cover.dataset.mapBoard);
    }
    const unlink = target.closest('.hm-unlink');
    if (unlink) {
      const index = links.findIndex(link => sameLink(link, unlink.dataset.from, unlink.dataset.to));
      if (index >= 0) links.splice(index, 1);
      paintLinks();
      viewport.focus({preventScroll: true});
      persist();
      return;
    }
    const remove = target.closest('[data-map-delete-note]');
    if (remove) {
      const node = remove.closest('[data-map-note]');
      notes.splice(notes.findIndex(note => note.id === node.dataset.mapNote), 1);
      node.remove();
      action('note').focus({preventScroll: true});
      persist();
      return;
    }
    const command = target.closest('[data-map-action]')?.dataset.mapAction;
    if (command === 'search') toggleSearch(search.hidden);
    else if (command === 'demo' && addDemo) {
      if (persistTimer) persist();
      addDemo();
    }
    else if (command === 'new') {
      if (persistTimer) persist();
      newBoard();
    }
    else if (command === 'note') addNote();
    else if (command === 'link') setMode(mode === 'link' ? 'select' : 'link');
    else if (command === 'in' || command === 'out') zoomTo(camera.z * (command === 'in' ? 1.24 : 1 / 1.24));
    else if (command === 'fit') {
      automaticCamera = false;
      fit();
      paintCamera();
      persist();
    } else if (!target.closest('.hm-search') && !search.hidden) toggleSearch(false, false);
  }

  function input(event) {
    if (event.target === searchInput) {
      paintSearch();
      return;
    }
    if (!event.target.matches('[data-map-note-text]')) return;
    const id = event.target.closest('[data-map-note]').dataset.mapNote;
    const note = notes.find(entry => entry.id === id);
    note.text = event.target.value;
    schedulePersist();
  }

  function movable(target) {
    const cover = target.closest('[data-map-board]');
    if (cover) return {node: cover, point: positions[cover.dataset.mapBoard], cover: true};
    const node = target.closest('[data-map-note-grip]')?.closest('[data-map-note]');
    if (node) return {node, point: notes.find(note => note.id === node.dataset.mapNote), cover: false};
    return null;
  }

  function place(item, x, y) {
    if (item.cover) x = 0;
    Object.assign(item.point, {x, y});
    Object.assign(item.node.style, {left: `${x}px`, top: `${y}px`});
    if (item.cover) paintLinks();
  }

  function reorder(item, target) {
    const id = item.node.dataset.mapBoard;
    order.splice(order.indexOf(id),1);
    order.splice(Math.max(0, Math.min(order.length, target)),0,id);
    order.forEach((key,i) => {
      const row = covers.get(key);
      positions[key].y = i * ROW;
      row.style.top = positions[key].y + 'px';
      row.querySelector('.hm-sheet').textContent = String(i+1).padStart(2,'0');
    });
    const parent = item.node.parentNode;
    parent.insertBefore(item.node,covers.get(order[order.indexOf(id)+1]) || null);
    paintLinks();
  }

  function down(event) {
    if (pointer || (event.button !== 0 && event.button !== 1)) return;
    dragged = false;
    if (event.target.closest('textarea, [data-map-delete-note], .hm-unlink, .hm-delete')) return;
    const picked = movable(event.target);
    if (mode === 'link' && picked?.cover && event.button === 0 && !space) return;
    const item = (space || event.button === 1) ? null : picked;
    pointer = {id: event.pointerId, item, startX: event.clientX, startY: event.clientY,
      base: {...(item ? item.point : camera)}, capture: viewport};
    if (event.button === 1) event.preventDefault();
  }

  function move(event) {
    if (!pointer || event.pointerId !== pointer.id) return;
    const dx = event.clientX - pointer.startX;
    const dy = event.clientY - pointer.startY;
    if (!dragged && Math.hypot(dx, dy) < 5) return;
    if (!dragged) {
      pointer.capture.setPointerCapture?.(event.pointerId);
      dragged = true;
      viewport.classList.add('is-dragging');
      pointer.item?.node.classList.add('is-moving');
      const id = pointer.item?.node.dataset.mapBoard;
      if (id && Math.abs(dx) > Math.abs(dy) && (dx < 0 || swiped === id)) pointer.swipe = {id, from: swiped === id ? SWIPE : 0};
      else closeSwipe();
    }
    if (pointer.swipe) {
      pointer.swipe.offset = Math.min(COVER.width, Math.max(0, pointer.swipe.from - dx / camera.z));
      slide(pointer.swipe.id, pointer.swipe.offset);
    } else if (pointer.item) place(pointer.item, pointer.base.x + dx / camera.z, pointer.base.y + dy / camera.z);
    else moveCamera({...camera, x: pointer.base.x + dx, y: pointer.base.y + dy});
  }

  function end(event) {
    if (!pointer || event.pointerId !== pointer.id) return;
    const swipe = pointer.swipe;
    if (dragged && !swipe) {
      if (event.type === 'pointerup') {
        if (pointer.item?.cover) reorder(pointer.item, Math.round(pointer.item.point.y / ROW));
        automaticCamera = false;
        persist();
      } else if (pointer.item) place(pointer.item, pointer.base.x, pointer.base.y);
      else {
        camera = {...pointer.base};
        paintCamera();
      }
    }
    viewport.classList.remove('is-dragging');
    pointer.item?.node.classList.remove('is-moving');
    pointer = null;
    if (!swipe) return;
    if (event.type !== 'pointerup' || swipe.offset < SWIPE / 2) closeSwipe();
    else if (swipe.offset > COVER.width / 2) removeBoard(swipe.id);
    else slide(swipe.id, SWIPE);
  }

  function wheel(event) {
    if (editing(event.target) && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size().height : 1;
    if (!event.ctrlKey && !event.metaKey) {
      automaticCamera = false;
      moveCamera({...camera, x: camera.x - (event.deltaX || (event.shiftKey ? event.deltaY : 0)) * factor,
        y: camera.y - (event.shiftKey ? 0 : event.deltaY || 0) * factor});
      schedulePersist();
      return;
    }
    const rect = viewport.getBoundingClientRect();
    zoomTo(camera.z * Math.exp(-event.deltaY * factor * .002), {x: event.clientX - rect.left, y: event.clientY - rect.top});
  }

  function keydown(event) {
    if (event.key === 'Escape' && swiped) {
      event.preventDefault();
      event.stopPropagation();
      covers.get(swiped).focus({preventScroll: true});
      closeSwipe();
      return;
    }
    if (event.key === 'Escape' && (!search.hidden || mode === 'link')) {
      event.preventDefault();
      event.stopPropagation();
      if (!search.hidden) toggleSearch(false);
      else setMode('select');
      return;
    }
    if (search.contains(event.target) && (event.key === 'ArrowDown' || event.key === 'ArrowUp' || (event.key === 'Enter' && event.target === searchInput))) {
      const choices = [...results.querySelectorAll('[data-map-result]')];
      const index = choices.indexOf(event.target);
      if (!choices.length) return;
      event.preventDefault();
      if (event.key === 'Enter') locate(choices[0].dataset.mapResult);
      else if (event.key === 'ArrowDown') choices[Math.min(choices.length - 1, index + 1)].focus();
      else if (index > 0) choices[index - 1].focus();
      else searchInput.focus();
      return;
    }
    if (editing(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '/' && boards.length) {
      event.preventDefault();
      toggleSearch(true);
    } else if (event.code === 'Space' && event.target === viewport) {
      event.preventDefault();
      space = true;
      viewport.classList.add('is-holding-space');
    } else if (event.key === '+' || event.key === '=' || event.key === '-') {
      event.preventDefault();
      zoomTo(camera.z * (event.key === '-' ? 1 / 1.24 : 1.24));
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && event.target.closest('[data-map-board]')) {
      event.preventDefault();
      slide(event.target.closest('[data-map-board]').dataset.mapBoard, SWIPE);
      deleteButton.focus({preventScroll: true});
    } else if (event.key.startsWith('Arrow')) {
      closeSwipe();
      const item = movable(event.target);
      if (!item && event.target !== viewport) return;
      event.preventDefault();
      const direction = {ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowLeft: [-1, 0]}[event.key];
      const step = event.shiftKey ? 38 : 10;
      const [x, y] = direction.map(unit => unit * step);
      automaticCamera = false;
      if (item?.cover) {
        reorder(item, order.indexOf(item.node.dataset.mapBoard) + Math.sign(y));
        item.node.focus({preventScroll:true});
      } else if (item) place(item, item.point.x + x, item.point.y + y);
      else moveCamera({...camera, x: camera.x - x, y: camera.y - y});
      schedulePersist();
    }
  }

  function releaseSpace(event) {
    if (event.type === 'keyup' && event.code !== 'Space') return;
    space = false;
    viewport.classList.remove('is-holding-space');
  }

  function mediaError(event) {
    const media = event.target;
    if (!media.matches?.('.hm-cover img, .hm-cover video')) return;
    media.hidden = true;
    const placeholder = media.parentElement.querySelector('.sb-preview-placeholder');
    if (placeholder) placeholder.hidden = false;
  }

  const listener = new AbortController();
  const options = {signal: listener.signal};
  root.addEventListener('click', click, options);
  root.addEventListener('input', input, options);
  root.addEventListener('keydown', keydown, options);
  root.addEventListener('error', mediaError, {...options, capture: true});
  viewport.addEventListener('pointerdown', down, options);
  viewport.addEventListener('wheel', wheel, {...options, passive: false});
  for (const name of ['pointermove', 'pointerup', 'pointercancel']) viewport.addEventListener(name, name === 'pointermove' ? move : end, options);
  window.addEventListener('keyup', releaseSpace, options);
  window.addEventListener('blur', releaseSpace, options);
  const resize = () => {
    if (automaticCamera) {
      if (order.length <= 4) fit();
      else fitBounds(order.slice(0,4).map(id => ({...positions[id], ...COVER})));
      paintCamera();
    // The view is kept from the middle of the screen, so another window size can put it past a wall. Bring it back inside.
    } else moveCamera(camera, {x: Infinity, y: -Infinity, z: camera.z});
  };
  const observer = globalThis.ResizeObserver ? new ResizeObserver(resize) : null;
  observer?.observe(viewport);
  paintLinks();
  resize();

  return () => {
    listener.abort();
    observer?.disconnect();
    if (persistTimer) persist();
  };
}
