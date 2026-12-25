import { MASK_STYLES, moveBounds, normalizeSpatial, paintSpatial, spatialBounds } from './spatial.js';

const ICONS = {
  back: 'M15 18l-6-6 6-6',
  select: 'M5 3l14 10-7 1-3 7L5 3z',
  draw: 'M4 20l5-.8L20 8l-4-4L4.8 15 4 20zM13 7l4 4',
  arrow: 'M5 19L19 5m-8 0h8v8',
  note: 'M5 4h14v11l-5 5H5zM14 20v-5h5M8 8h8m-8 4h5',
  mask: 'M9 4H5v4m10-4h4v4M5 16v4h4m10-4v4h-4M9 12a3 3 0 106 0 3 3 0 10-6 0z',
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3m12-6l3 3-3 3',
  erase: 'M8 19h12M6 16l-2-2 8-10 7 6-7.5 9H9zM8 10l7 6',
  hand: 'M8 12V6a1.5 1.5 0 013 0v5-7a1.5 1.5 0 013 0v7-5a1.5 1.5 0 013 0v6-3a1.5 1.5 0 013 0v6a6 6 0 01-6 6h-2a6 6 0 01-4.5-2l-4-5a1.6 1.6 0 012-2l2.5 2',
  undo: 'M9 6L4 11l5 5m-5-5h10a5 5 0 010 10',
  redo: 'M15 6l5 5-5 5m5-5H10a5 5 0 000 10',
  original: 'M12 4v16M9 6H5v12h4m6-12h4v12h-4',
  details: 'M12 8h.01M12 11v5m9-4a9 9 0 11-18 0 9 9 0 0118 0z',
  ask: 'M12 3l1.9 6.1L20 11l-6.1 1.9L12 19l-1.9-6.1L4 11l6.1-1.9L12 3zm7 13v5m-2.5-2.5h5',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  layers: 'M3 8l9-5 9 5-9 5-9-5zm0 4l9 5 9-5m-18 4l9 5 9-5',
  remove: 'M5 7h14m-12 0 1 13h8l1-13M9 7V4h6v3m-5 4v5m4-5v5',
  flipX: 'M12 3v18M9 7l-6 9h6V7zm6 0 6 9h-6V7z',
  flipY: 'M3 12h18M7 9l9-6v6H7zm0 6 9 6v-6H7z',
  reset: 'M4 11a8 8 0 118 9M4 6v5h5',
};

const TOOLS = [
  ['select', 'Select', 'V'],
  ['draw', 'Draw', 'B'],
  ['arrow', 'Arrow', 'A'],
  ['note', 'Note', 'N'],
  ['mask', 'Mask', 'M'],
  ['move', 'Move', 'T'],
  ['erase', 'Eraser', 'E'],
  ['hand', 'Hand', 'H'],
];
const COLORS = [
  ['#ff6b73', 'Red'], ['#ffdb70', 'Yellow'], ['#8ef0b9', 'Mint'],
  ['#78baff', 'Blue'], ['#ffffff', 'White'], ['#171b1b', 'Black'],
];
const INTENTS = [
  ['preserve', 'Preserve'], ['remove', 'Remove'], ['modify', 'Modify'], ['move', 'Move'],
];
const HINTS = {
  select: 'Drag a layer or the image to move it. Scroll to pan, pinch or Ctrl/Cmd + scroll to zoom.',
  draw: 'Draw freehand on the image.',
  arrow: 'Drag from the tail to the point.',
  note: 'Click the image to pin a note.',
  mask: 'Brush over an area to mark it.',
  move: 'Drag a Move mask or a cutout.',
  erase: 'Brush over annotations to erase them.',
  hand: 'Drag or scroll to pan. Pinch or Ctrl/Cmd + scroll to zoom.',
};
const TOGGLE = 'type="button" aria-pressed="false"';
const icon = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
const iconButton = (action, glyph, label) => `<button type="button" data-focus-action="${action}" class="hf-button hf-icon" title="${label}" aria-label="${label}">${icon(glyph)}</button>`;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const brushLayer = (type) => ['draw', 'arrow', 'mask', 'erase'].includes(type);
const rounded = (value) => Math.round(value * 10000) / 10000;
const layerName = (layer) => layer.type === 'mask'
  ? `${INTENTS.find(([key]) => key === layer.intent)?.[1] || 'Modify'} mask`
  : ({ draw: 'Drawing', arrow: 'Arrow', note: 'Note', move: 'Moved cutout', erase: 'Eraser stroke' })[layer.type] || 'Layer';

export function translateFocusLayer(layer, dx, dy) {
  if (layer.type === 'move') {
    return { ...layer, dx: rounded(clamp(layer.dx + dx, -2, 2)), dy: rounded(clamp(layer.dy + dy, -2, 2)) };
  }
  if (layer.type === 'note') {
    return { ...layer, x: rounded(clamp(layer.x + dx, 0, 1)), y: rounded(clamp(layer.y + dy, 0, 1)) };
  }
  if (!layer.points?.length) return layer;
  let minX = 1, minY = 1, maxX = 0, maxY = 0;
  for (const [x, y] of layer.points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  dx = clamp(dx, -minX, 1 - maxX);
  dy = clamp(dy, -minY, 1 - maxY);
  return { ...layer, points: layer.points.map(([x, y]) => [rounded(x + dx), rounded(y + dy)]) };
}

export function removeFocusLayer(layers, id) {
  return layers.filter((layer) => layer.id !== id && layer.sourceId !== id);
}

function nearSegment(point, a, b, radius, width, height) {
  const x = (point[0] - a[0]) * width;
  const y = (point[1] - a[1]) * height;
  const dx = (b[0] - a[0]) * width;
  const dy = (b[1] - a[1]) * height;
  const length = dx * dx + dy * dy;
  const amount = length ? clamp((x * dx + y * dy) / length, 0, 1) : 0;
  return Math.hypot(x - dx * amount, y - dy * amount) <= radius;
}

export function hitFocusLayer(layers, point, width, height, tolerance = 0, predicate = () => true) {
  for (let index = layers.length - 1; index >= 0; index--) {
    const layer = layers[index];
    if (!predicate(layer)) continue;
    if (layer.type === 'move') {
      const bounds = moveBounds(layers.find(({ id }) => id === layer.sourceId), layer, width, height);
      if (bounds && point[0] >= bounds.minX && point[0] <= bounds.maxX &&
        point[1] >= bounds.minY && point[1] <= bounds.maxY) return layer;
      continue;
    }
    if (layer.type === 'note') {
      const bounds = spatialBounds(layer, width, height);
      if (nearSegment(point, [layer.x, layer.y], [layer.x, layer.y], tolerance, width, height) ||
        bounds && point[0] >= bounds.minX - tolerance / width && point[0] <= bounds.maxX + tolerance / width &&
        point[1] >= bounds.minY - tolerance / height && point[1] <= bounds.maxY + tolerance / height) return layer;
      continue;
    }
    if (!layer.points?.length) continue;
    const radius = tolerance + layer.width * Math.min(width, height) / 2;
    if (layer.points.some((start, i, points) => nearSegment(point, start, points[i + 1] || start, radius, width, height))) return layer;
  }
  return null;
}

function swatches() {
  return `<div class="hf-swatches" role="group" aria-label="Color">${COLORS.map(([color, label]) =>
    `<button ${TOGGLE} data-focus-color="${color}" style="--swatch:${color}" title="${label}" aria-label="${label}"></button>`
  ).join('')}</div>`;
}

function intents() {
  return `<div class="hf-intents" role="group" aria-label="Mask intent">${INTENTS.map(([intent, label]) =>
    `<button ${TOGGLE} class="hf-button" data-focus-intent="${intent}"><i style="--dot:${MASK_STYLES[intent].color}"></i>${label}</button>`
  ).join('')}</div>`;
}

function slider(label, name, min, max, step) {
  return `<label class="hf-range"><span>${label}</span><output></output><input type="range" data-focus-input="${name}" min="${min}" max="${max}" step="${step}"></label>`;
}

// The space Focus leaves around an image that fits the stage.
export const stageInset = ({ width, height }) => Math.min(42, width * .08, height * .08);

export function openFocus({ root, url, title, strokes, initialTool = 'select', onSave, onDetails, onAsk, onClose, onStep }) {
  const existing = root.querySelector('.hoard-focus[open]');
  if (existing) return existing;
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const dialog = doc.createElement('dialog');
  dialog.className = 'hoard-focus';
  dialog.setAttribute('aria-label', 'Focus editor');
  dialog.innerHTML = `
    <header class="hf-header">
      <div class="hf-identity">
        ${iconButton('close', 'back', 'Close Focus (Esc)')}
        <div><h2>Focus</h2><p class="hf-title"></p></div>
      </div>
      <div class="hf-history" role="group" aria-label="Edit history">
        ${iconButton('undo', 'undo', 'Undo (Ctrl or Cmd + Z)')}
        ${iconButton('redo', 'redo', 'Redo (Ctrl or Cmd + Shift + Z)')}
      </div>
      <div class="hf-header-actions">
        <button type="button" class="hf-button hf-original" data-focus-action="original" aria-label="Hold to view the original" title="Hold to view the original (O)" aria-pressed="false">${icon('original')}<span>Original</span></button>
        ${onDetails ? `<button type="button" class="hf-button" data-focus-action="details" aria-label="Details" title="Details">${icon('details')}<span>Details</span></button>` : ''}
        ${onAsk ? `<button type="button" class="hf-button hf-ask" data-focus-action="ask" aria-label="Ask Agent" title="Ask Agent">${icon('ask')}<span>Ask Agent</span></button>` : ''}
        <button type="button" class="hf-button hf-save" data-focus-action="save">Save revision</button>
      </div>
    </header>
    <div class="hf-workspace">
      <nav class="hf-toolbar" aria-label="Focus tools">
        ${TOOLS.map(([tool, label, key]) => `<button ${TOGGLE} class="hf-tool" data-focus-tool="${tool}" title="${label} (${key})" aria-label="${label}" aria-keyshortcuts="${key}">${icon(tool, 19)}<span>${label}</span></button>`).join('')}
      </nav>
      <div class="hf-stage" data-tool="select">
        <div class="hf-sheet" hidden>
          <canvas role="img"></canvas>
          <div class="hf-selection" aria-hidden="true" hidden></div>
        </div>
        <p class="hf-stage-message" role="status">Loading image…</p>
        <div class="hf-original-badge" hidden>Original</div>
      </div>
      <aside class="hf-side" aria-label="Properties and layers" id="hf-side">
        <section class="hf-properties">
          <h3 class="hf-properties-title"></h3>
          <p class="hf-hint"></p>
          <div class="hf-color" hidden><label>Color</label>${swatches()}</div>
          <div class="hf-mask-intent" hidden><label>Mask intent</label>${intents()}</div>
          <div class="hf-width" hidden>${slider('Size', 'width', 1, 200, 1)}</div>
          <label class="hf-note" hidden>Note<textarea data-focus-input="text" rows="3" maxlength="400" placeholder="Write a note…"></textarea></label>
          <div class="hf-move" hidden>
            ${slider('Scale', 'scale', 25, 300, 1)}
            ${slider('Rotation', 'rotation', -180, 180, 1)}
            <div class="hf-flips" role="group" aria-label="Cutout transform">
              <button ${TOGGLE} data-focus-action="flipX" class="hf-button hf-icon" aria-label="Flip horizontally" title="Flip horizontally">${icon('flipX')}</button>
              <button ${TOGGLE} data-focus-action="flipY" class="hf-button hf-icon" aria-label="Flip vertically" title="Flip vertically">${icon('flipY')}</button>
              ${iconButton('resetTransform', 'reset', 'Reset cutout transform')}
            </div>
          </div>
          <div class="hf-layer-actions" hidden>
            <button type="button" class="hf-button" data-focus-action="cutout">${icon('move', 16)}Move selection</button>
            ${iconButton('delete', 'remove', 'Delete layer')}
          </div>
          <button type="button" class="hf-button" data-focus-action="moveMask" hidden>${icon('mask', 16)}Paint Move mask</button>
        </section>
        <section class="hf-layers">
          <div class="hf-layer-header">${icon('layers', 16)}<h3>Layers</h3><span></span></div>
          <p class="hf-layer-empty">Draw, pin a note, or add a mask to get started.</p>
          <div class="hf-list" role="group" aria-label="Layers"></div>
        </section>
      </aside>
    </div>
    <footer class="hf-footer">
      <div class="hf-footer-info"><span class="hf-size"></span><span class="hf-save-status" role="status"></span></div>
      <div class="hf-zoom" role="group" aria-label="Zoom">
        <button ${TOGGLE} class="hf-button hf-icon hf-side-toggle" data-focus-action="side" aria-label="Show properties and layers" title="Show properties and layers" aria-controls="hf-side">${icon('layers')}</button>
        ${iconButton('zoomOut', 'minus', 'Zoom out (−)')}
        <output class="hf-zoom-label">100%</output>
        ${iconButton('zoomIn', 'plus', 'Zoom in (+)')}
        ${iconButton('fit', 'fit', 'Fit to view (0)')}
      </div>
    </footer>`;

  const query = (selector) => dialog.querySelector(selector);
  const all = (selector) => [...dialog.querySelectorAll(selector)];
  const actions = Object.fromEntries(all('[data-focus-action]').map((node) => [node.dataset.focusAction, node]));
  const inputs = Object.fromEntries(all('[data-focus-input]').map((node) => [node.dataset.focusInput, node]));
  const tools = all('[data-focus-tool]');
  const swatchButtons = all('[data-focus-color]');
  const intentButtons = all('[data-focus-intent]');
  const workspace = query('.hf-workspace');
  const stage = query('.hf-stage');
  const sheet = query('.hf-sheet');
  const stageMessage = query('.hf-stage-message');
  const compareBadge = query('.hf-original-badge');
  const saveStatus = query('.hf-save-status');
  const selection = query('.hf-selection');
  const list = query('.hf-list');
  const canvas = query('canvas');
  const image = doc.createElement('img');
  const parts = Object.fromEntries(['properties-title', 'hint', 'color', 'mask-intent', 'width', 'note', 'move', 'layer-actions', 'size', 'zoom-label', 'layer-empty', 'layer-header'].map((name) => [name, query(`.hf-${name}`)]));
  const history = [];
  const future = [];
  const settings = { color: COLORS[0][0], noteColor: COLORS[1][0], width: .008, maskWidth: .065, eraseWidth: .035, intent: 'modify' };
  const initial = normalizeSpatial(strokes).layers;
  let layers = initial;
  let selectedId = null;
  let tool = TOOLS.some(([key]) => key === initialTool) ? initialTool : 'select';
  let active = null;
  let editing = null;
  let comparing = false;
  let space = false;
  let sideOpen = false;
  let busy = false;
  let width = 0;
  let height = 0;
  let context = null;
  let frame = null;
  let serial = 0;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let assessedLayers = initial;
  let pendingMarkup;

  query('.hf-title').textContent = title || 'Image';
  canvas.setAttribute('aria-label', title || 'Image');
  stage.tabIndex = 0;

  const shortSide = () => Math.min(width, height);
  const useId = () => globalThis.crypto?.randomUUID?.() || `focus-${Date.now()}-${++serial}`;
  const selected = () => layers.find(({ id }) => id === selectedId);
  const sourceFor = (id) => layers.find((layer) => layer.id === id);
  const displayLayers = () => active?.preview || layers;
  const replace = (current, updated) => current.map((layer) => layer.id === updated.id ? updated : layer);
  const previewMarkup = (current) => ({ version: 2, width, height, layers: current });
  function committedMarkup() {
    if (assessedLayers === layers) return pendingMarkup;
    assessedLayers = layers;
    const markup = normalizeSpatial(previewMarkup(layers));
    pendingMarkup = JSON.stringify(markup.layers) === JSON.stringify(initial) ? undefined : markup;
    return pendingMarkup;
  }
  const brushSize = (kind) => kind === 'mask' ? 'maskWidth' : kind === 'erase' ? 'eraseWidth' : 'width';
  const buttonPressed = (button, pressed) => button?.setAttribute('aria-pressed', String(pressed));

  function buttons() {
    actions.save.disabled = !width || busy || !!active || !committedMarkup();
    if (actions.ask) actions.ask.disabled = !width || busy || !!active;
    actions.undo.disabled = !width || busy || !!active || (!history.length && !editing);
    actions.redo.disabled = !width || busy || !!active || !future.length;
    stage.dataset.tool = space ? 'hand' : tool;
    stage.classList.toggle('is-dragging', active?.kind === 'pan');
    buttonPressed(actions.original, comparing);
    actions.original.disabled = !width;
    actions.close.disabled = busy;
    if (actions.details) actions.details.disabled = busy;
  }

  function boundsFor(layer, current) {
    if (!layer) return null;
    if (layer.type === 'move') {
      return moveBounds(current.find(({ id }) => id === layer.sourceId), layer, width, height);
    }
    return spatialBounds(layer, width, height);
  }

  function selectionBox(current) {
    const bounds = boundsFor(current.find(({ id }) => id === selectedId), current);
    selection.hidden = comparing || !bounds || (active?.kind === 'draw');
    if (selection.hidden) return;
    selection.style.left = `${bounds.minX * 100}%`;
    selection.style.top = `${bounds.minY * 100}%`;
    selection.style.width = `${(bounds.maxX - bounds.minX) * 100}%`;
    selection.style.height = `${(bounds.maxY - bounds.minY) * 100}%`;
  }

  function paint() {
    frame = null;
    if (!context || !width) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    const current = displayLayers();
    if (comparing) context.drawImage(image, 0, 0, canvas.width, canvas.height);
    else paintSpatial(context, image, previewMarkup(current), { width: canvas.width, height: canvas.height });
    selectionBox(current);
  }

  function schedulePaint() {
    if (frame !== null) return;
    frame = win.requestAnimationFrame(paint);
  }

  function renderLayers() {
    parts['layer-header'].querySelector('span').textContent = String(layers.length);
    parts['layer-empty'].hidden = !!layers.length;
    const selectedButton = doc.activeElement?.dataset.focusLayer;
    list.replaceChildren(...layers.slice().reverse().map((layer) => {
      const row = doc.createElement('button');
      row.type = 'button';
      row.className = 'hf-layer';
      row.dataset.focusLayer = layer.id;
      row.setAttribute('aria-pressed', String(layer.id === selectedId));
      row.innerHTML = `${icon(ICONS[layer.type] ? layer.type : 'layers', 16)}<span></span>`;
      row.querySelector('span').textContent = layer.type === 'note' && layer.text.trim() ? layer.text.trim() : layerName(layer);
      row.title = layerName(layer);
      const color = layer.type === 'mask' ? MASK_STYLES[layer.intent]?.color : layer.color;
      if (color) row.style.setProperty('--layer-color', color);
      return row;
    }));
    if (selectedButton) [...list.children].find((row) => row.dataset.focusLayer === selectedButton)?.focus();
  }

  function showValue(input, value, text) {
    if (input !== doc.activeElement) input.value = value;
    input.parentElement.querySelector('output').textContent = text;
  }

  function properties() {
    const layer = selected();
    const kind = layer?.type || tool;
    const color = layer?.color || (kind === 'note' ? settings.noteColor : settings.color);
    const intent = layer?.intent || settings.intent;
    parts['properties-title'].textContent = layer ? layerName(layer) : TOOLS.find(([key]) => key === tool)[1];
    parts.hint.hidden = !!layer;
    if (!layer) parts.hint.textContent = HINTS[tool];
    parts.color.hidden = !['draw', 'arrow', 'note'].includes(kind);
    parts['mask-intent'].hidden = kind !== 'mask';
    parts.width.hidden = !brushLayer(kind);
    parts.note.hidden = layer?.type !== 'note';
    parts.move.hidden = layer?.type !== 'move';
    parts['layer-actions'].hidden = !layer;
    actions.cutout.hidden = layer?.type !== 'mask' || layer.intent !== 'move';
    actions.moveMask.hidden = !!layer || kind !== 'move' || !width;
    for (const button of swatchButtons) buttonPressed(button, button.dataset.focusColor === color);
    for (const button of intentButtons) buttonPressed(button, button.dataset.focusIntent === intent);
    if (!parts.width.hidden) {
      const size = Math.max(1, Math.round((layer?.width || settings[brushSize(kind)]) * shortSide()));
      inputs.width.max = Math.max(1, Math.round(shortSide() * .5));
      showValue(inputs.width, size, `${size} px`);
    }
    if (layer?.type === 'note' && doc.activeElement !== inputs.text) inputs.text.value = layer.text;
    if (layer?.type === 'move') {
      showValue(inputs.scale, Math.round(layer.scale * 100), `${Math.round(layer.scale * 100)}%`);
      const degrees = Math.round(layer.rotation * 180 / Math.PI);
      showValue(inputs.rotation, degrees, `${degrees}°`);
      buttonPressed(actions.flipX, !!layer.flipX);
      buttonPressed(actions.flipY, !!layer.flipY);
    }
    for (const button of tools) buttonPressed(button, button.dataset.focusTool === tool);
    buttons();
  }

  function render() {
    if (!selected()) selectedId = null;
    properties();
    renderLayers();
    schedulePaint();
  }

  function commit(next) {
    if (next === layers) return;
    history.push(layers);
    future.length = 0;
    layers = next;
    render();
  }

  function endEdit() {
    if (!editing) return;
    if (editing.before !== layers) {
      const before = editing.before.find((layer) => layer.id === editing.after?.id);
      if (before && before[editing.key] === editing.after[editing.key]) {
        layers = editing.before;
      } else {
        history.push(editing.before);
        future.length = 0;
      }
    }
    editing = null;
    render();
  }

  function editLayer(change) {
    endEdit();
    const layer = selected();
    if (layer && Object.entries(change).some(([key, value]) => layer[key] !== value)) {
      commit(replace(layers, { ...layer, ...change }));
    }
  }

  function changeTool(next) {
    if (active) return;
    endEdit();
    tool = next;
    selectedId = null;
    render();
  }

  function reverse(from, to) {
    if (active || busy) return;
    endEdit();
    if (!from.length) return;
    to.push(layers);
    layers = from.pop();
    render();
  }

  function setView() {
    if (!width || !height) return;
    const rect = stage.getBoundingClientRect();
    const inset = stageInset(rect);
    const fit = Math.max(.001, Math.min((rect.width - 2 * inset) / width, (rect.height - 2 * inset) / height));
    const displayWidth = width * fit * zoom;
    const displayHeight = height * fit * zoom;
    panX = clamp(panX, -(rect.width + displayWidth) / 2 + 24, (rect.width + displayWidth) / 2 - 24);
    panY = clamp(panY, -(rect.height + displayHeight) / 2 + 24, (rect.height + displayHeight) / 2 - 24);
    sheet.style.width = `${displayWidth}px`;
    sheet.style.height = `${displayHeight}px`;
    sheet.style.left = `${rect.width / 2 + panX}px`;
    sheet.style.top = `${rect.height / 2 + panY}px`;
    parts['zoom-label'].textContent = `${Math.round(zoom * 100)}%`;
    actions.zoomIn.disabled = zoom >= 12;
    actions.zoomOut.disabled = zoom <= .25;
  }

  function changeZoom(factor, event) {
    if (!width || active) return;
    const next = clamp(zoom * factor, .25, 12);
    if (event) {
      const rect = stage.getBoundingClientRect();
      const x = event.clientX - rect.left - rect.width / 2;
      const y = event.clientY - rect.top - rect.height / 2;
      panX = x - (x - panX) * next / zoom;
      panY = y - (y - panY) * next / zoom;
    }
    zoom = next;
    setView();
  }

  function imagePoint(event, constrain = false) {
    if (!width) return null;
    const rect = sheet.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    return constrain ? [rounded(clamp(x, 0, 1)), rounded(clamp(y, 0, 1))] : [x, y];
  }

  function inside(point) {
    return point && point.every((x) => x >= 0 && x <= 1);
  }

  function hit(current, point, predicate) {
    const displayWidth = sheet.getBoundingClientRect().width;
    return point && hitFocusLayer(current, point, width, height, 7 * width / displayWidth, predicate);
  }

  function moveLayer(source) {
    return layers.find((layer) => layer.sourceId === source.id) ||
      { id: useId(), type: 'move', sourceId: source.id, dx: 0, dy: 0, scale: 1, rotation: 0, flipX: false, flipY: false };
  }

  function addMove(source) {
    endEdit();
    const move = moveLayer(source);
    selectedId = move.id;
    tool = 'move';
    if (!sourceFor(move.id)) commit([...layers, move]);
    else render();
  }

  function beginPointer(event) {
    if (!width || active || busy || comparing || (event.button !== 0 && event.button !== 1)) return;
    endEdit();
    stage.focus({ preventScroll: true });
    const pointingTool = space || event.button === 1 ? 'hand' : tool;
    const point = imagePoint(event);
    const empty = pointingTool === 'select' && !hit(layers, point);
    if (empty) {
      selectedId = null;
      render();
    }
    if (pointingTool === 'hand' || empty) {
      active = { kind: 'pan', pointerId: event.pointerId, x: event.clientX - panX, y: event.clientY - panY };
    } else if (pointingTool === 'select' || pointingTool === 'move') {
      const isMove = pointingTool === 'move';
      let layer = hit(layers, point, isMove ? (candidate) => candidate.type === 'move' || candidate.type === 'mask' && candidate.intent === 'move' : undefined);
      if (!layer) {
        selectedId = null;
        render();
        return;
      }
      if (isMove && layer.type === 'mask') layer = moveLayer(layer);
      selectedId = layer.id;
      const exists = !!sourceFor(layer.id);
      active = { kind: 'translate', pointerId: event.pointerId, point, layer, exists, preview: exists ? layers : [...layers, layer] };
      if (exists) render();
    } else {
      if (!inside(point)) return;
      if (pointingTool === 'note') {
        const note = { id: useId(), type: 'note', x: rounded(point[0]), y: rounded(point[1]), text: '', color: settings.noteColor };
        selectedId = note.id;
        commit([...layers, note]);
        if (win.matchMedia?.('(max-width: 760px)').matches) {
          sideOpen = true;
          updateSidebar();
        }
        inputs.text.focus();
        event.preventDefault();
        return;
      }
      const first = point.map(rounded);
      const layer = {
        id: useId(), type: pointingTool, width: settings[brushSize(pointingTool)],
        points: pointingTool === 'arrow' ? [first, first] : [first],
      };
      if (pointingTool === 'mask') layer.intent = settings.intent;
      if (pointingTool === 'draw' || pointingTool === 'arrow') layer.color = settings.color;
      selectedId = null;
      active = { kind: 'draw', pointerId: event.pointerId, layer, preview: [...layers, layer] };
    }
    event.preventDefault();
    stage.setPointerCapture?.(event.pointerId);
    buttons();
    schedulePaint();
  }

  function hoverPointer(event) {
    if (!width || active) return;
    stage.classList.toggle('is-over-layer', tool === 'select' && !!hit(layers, imagePoint(event)));
  }

  function extendPointer(event) {
    if (!active || active.pointerId !== event.pointerId) return;
    if (active.kind === 'pan') {
      panX = event.clientX - active.x;
      panY = event.clientY - active.y;
      setView();
      return;
    }
    if (active.kind === 'translate') {
      const point = imagePoint(event);
      if (!point) return;
      const dx = point[0] - active.point[0], dy = point[1] - active.point[1];
      if (!active.moved && Math.abs(dx) + Math.abs(dy) < .001) return;
      active.moved = true;
      const projected = translateFocusLayer(active.layer, dx, dy);
      active.preview = active.exists ? replace(layers, projected) : [...layers, projected];
    } else {
      const samples = event.getCoalescedEvents?.();
      for (const sample of samples?.length ? samples : [event]) {
        const point = imagePoint(sample, true);
        if (!point) continue;
        const { points, type } = active.layer;
        if (type === 'arrow') points[1] = point;
        else if (points.length < 4000 && (point[0] !== points.at(-1)[0] || point[1] !== points.at(-1)[1])) points.push(point);
      }
    }
    schedulePaint();
  }

  function finishPointer(event, cancel = false) {
    if (!active || active.pointerId !== event.pointerId) return;
    if (!cancel) extendPointer(event);
    const gesture = active;
    active = null;
    if (!cancel && gesture.preview && gesture.preview !== layers) commit(gesture.preview);
    else render();
  }

  function compare(value) {
    if (!width || (value && (active || busy)) || comparing === value) return;
    comparing = value;
    compareBadge.hidden = !value;
    buttons();
    schedulePaint();
  }

  function updateSidebar() {
    workspace.classList.toggle('is-side-open', sideOpen);
    buttonPressed(actions.side, sideOpen);
    actions.side.setAttribute('aria-label', `${sideOpen ? 'Hide' : 'Show'} properties and layers`);
  }

  function leave() {
    dialog.close();
    onClose?.(dialog);
  }

  function closeFocus(afterClose) {
    if (busy) return;
    endEdit();
    if (committedMarkup() && !win.confirm('Discard unsaved Focus edits?')) return;
    leave();
    afterClose?.();
  }

  async function submit(action) {
    if (busy || (action === 'save' ? actions.save.disabled : actions.ask?.disabled)) return;
    endEdit();
    const markup = committedMarkup();
    if (action === 'save' && !markup) return;
    compare(false);
    busy = true;
    saveStatus.textContent = action === 'save' ? 'Saving…' : 'Opening Agent…';
    buttons();
    try {
      if (action === 'save') await onSave(markup);
      else await onAsk(markup);
      leave();
    } catch (error) {
      saveStatus.textContent = error?.message || 'Could not save this revision.';
    } finally {
      busy = false;
      buttons();
    }
  }

  dialog.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || button.disabled || busy || active) return;
    const { focusAction: action, focusColor: color, focusIntent: intent, focusTool: nextTool, focusLayer: id } = button.dataset;
    if (nextTool) return changeTool(nextTool);
    if (id) {
      endEdit();
      selectedId = id;
      tool = 'select';
      render();
    }
    if (color) {
      if (selected()) editLayer({ color });
      else {
        settings[tool === 'note' ? 'noteColor' : 'color'] = color;
        properties();
      }
    }
    if (intent) {
      const layer = selected();
      if (layer) {
        if (layer.intent === intent) return;
        endEdit();
        const updated = replace(layers, { ...layer, intent });
        commit(intent === 'move' ? updated : updated.filter(({ sourceId }) => sourceId !== layer.id));
      } else {
        settings.intent = intent;
        properties();
      }
    }
    if (action === 'close') closeFocus();
    if (action === 'details') closeFocus(onDetails);
    if (action === 'save' || action === 'ask') void submit(action);
    if (action === 'undo') reverse(history, future);
    if (action === 'redo') reverse(future, history);
    if (action === 'fit') { zoom = 1; panX = 0; panY = 0; setView(); }
    if (action === 'side') { sideOpen = !sideOpen; updateSidebar(); }
    if (action === 'zoomIn') changeZoom(1.25);
    if (action === 'zoomOut') changeZoom(.8);
    if (action === 'moveMask') {
      settings.intent = 'move';
      changeTool('mask');
    }
    if (action === 'delete' && selected()) {
      endEdit();
      commit(removeFocusLayer(layers, selectedId));
    }
    if (action === 'cutout' && selected()?.intent === 'move') addMove(selected());
    if ((action === 'flipX' || action === 'flipY') && selected()?.type === 'move') editLayer({ [action]: !selected()[action] });
    if (action === 'resetTransform' && selected()?.type === 'move') editLayer({ dx: 0, dy: 0, scale: 1, rotation: 0, flipX: false, flipY: false });
  });

  dialog.addEventListener('input', (event) => {
    const key = event.target.dataset.focusInput;
    if (!key || !width || busy) return;
    const raw = event.target.value;
    const value = { width: Number(raw) / shortSide(), scale: Number(raw) / 100, rotation: Number(raw) * Math.PI / 180, text: raw }[key];
    const layer = selected();
    if (!layer) {
      if (key !== 'width') return;
      settings[brushSize(tool)] = value;
      properties();
      return;
    }
    if (layer[key] === value) return;
    if (!editing) editing = { before: layers, key };
    editing.after = { ...layer, [key]: value };
    layers = replace(layers, editing.after);
    properties();
    schedulePaint();
  });
  dialog.addEventListener('change', endEdit);
  dialog.addEventListener('focusout', (event) => {
    if (event.target.dataset.focusInput) endEdit();
    if (event.target === actions.original) compare(false);
  });

  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    const key = event.key.toLowerCase();
    if (event.target === actions.original && (key === ' ' || key === 'enter')) {
      event.preventDefault();
      compare(true);
      return;
    }
    if (event.target.closest('textarea, input, [contenteditable=true]')) return;
    if (event.ctrlKey || event.metaKey) {
      if (key === 'z' || key === 'y') {
        event.preventDefault();
        if (key === 'y' || event.shiftKey) reverse(future, history);
        else reverse(history, future);
      } else if (key === 's') {
        event.preventDefault();
        void submit('save');
      }
      return;
    }
    if (event.altKey) return;
    const next = !active && onStep?.(event.key);
    if (next) {
      event.preventDefault();
      closeFocus(next);
    } else if (key === ' ' && event.target.tagName !== 'BUTTON') {
      event.preventDefault();
      space = true;
      buttons();
    } else if (key === 'o') compare(true);
    else if (key === 'delete' || key === 'backspace') {
      if (selectedId && !active && !busy) {
        event.preventDefault();
        actions.delete.click();
      }
    } else if (key === '0') actions.fit.click();
    else if (key === '+' || key === '=') changeZoom(1.25);
    else if (key === '-') changeZoom(.8);
    else if (!event.repeat) {
      const target = TOOLS.find(([, , shortcut]) => shortcut.toLowerCase() === key);
      if (target) changeTool(target[0]);
    }
  });
  dialog.addEventListener('keyup', (event) => {
    event.stopPropagation();
    if (event.key === ' ') {
      space = false;
      buttons();
    }
    if (event.key.toLowerCase() === 'o' || event.target === actions.original && [' ', 'Enter'].includes(event.key)) compare(false);
  });
  const blur = () => { space = false; compare(false); buttons(); };
  win.addEventListener('blur', blur);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (active) finishPointer({ pointerId: active.pointerId }, true);
    else closeFocus();
  });
  actions.original.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    actions.original.setPointerCapture?.(event.pointerId);
    compare(true);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    actions.original.addEventListener(type, () => compare(false));
  }
  stage.addEventListener('pointerdown', beginPointer);
  stage.addEventListener('pointermove', hoverPointer);
  stage.addEventListener('pointermove', extendPointer);
  stage.addEventListener('pointerup', finishPointer);
  stage.addEventListener('pointercancel', (event) => finishPointer(event, true));
  stage.addEventListener('lostpointercapture', (event) => finishPointer(event, true));
  stage.addEventListener('wheel', (event) => {
    if (!width) return;
    event.preventDefault();
    if (active) return;
    const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.getBoundingClientRect().height : 1;
    if (event.ctrlKey || event.metaKey) {
      changeZoom(Math.exp(clamp(-event.deltaY * factor * .002, -.35, .35)), event);
      return;
    }
    panX -= (event.deltaX || (event.shiftKey ? event.deltaY : 0)) * factor;
    if (!event.shiftKey) panY -= event.deltaY * factor;
    setView();
  }, { passive: false });

  const resizeObserver = win.ResizeObserver ? new win.ResizeObserver(setView) : null;
  dialog.addEventListener('close', () => {
    win.removeEventListener('blur', blur);
    resizeObserver?.disconnect();
    if (frame !== null) win.cancelAnimationFrame(frame);
    dialog.remove();
  }, { once: true });
  image.addEventListener('load', () => {
    if (!dialog.open) return;
    width = image.naturalWidth;
    height = image.naturalHeight;
    if (!width || !height) {
      stageMessage.textContent = 'Could not load this image.';
      return;
    }
    const scale = Math.min(1, 2048 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    context = canvas.getContext('2d');
    if (!context) {
      width = 0;
      stageMessage.textContent = 'The image canvas is unavailable.';
      return;
    }
    parts.size.textContent = `${width} × ${height}`;
    stageMessage.hidden = true;
    sheet.hidden = false;
    setView();
    render();
  });
  image.addEventListener('error', () => { stageMessage.textContent = 'Could not load this image.'; });
  dialog.ready = new Promise((resolve) => { for (const type of ['load', 'error']) image.addEventListener(type, resolve, { once: true }); });

  root.append(dialog);
  dialog.showModal();
  stage.focus({ preventScroll: true });
  resizeObserver?.observe(stage);
  properties();
  renderLayers();
  image.src = url;
  return dialog;
}
