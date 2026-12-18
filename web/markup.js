const COLORS = [
  ['#ff6b73', 'Red'],
  ['#ffdb70', 'Yellow'],
  ['#8ef0b9', 'Mint'],
  ['#78baff', 'Blue'],
  ['#ffffff', 'White'],
  ['#171b1b', 'Black'],
];
const SVG_NS = 'http://www.w3.org/2000/svg';
const validCoordinate = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
const validDimension = (value) => Number.isSafeInteger(value) && value > 0;
const penWidth = (width, height) => Math.min(width, height) * 0.008;
const pointText = ([x, y], width, height) => `${x * width} ${y * height}`;

function cleanPaths(strokes) {
  if (!Array.isArray(strokes?.paths)) return [];
  return strokes.paths.flatMap((path) => {
    if (!COLORS.some(([color]) => color === path?.color) || !Array.isArray(path.points)) return [];
    const points = path.points.filter((point) => Array.isArray(point) && point.length === 2 && validCoordinate(point[0]) && validCoordinate(point[1]));
    return points.length ? [{ color: path.color, points }] : [];
  });
}

function pathData(points, width, height) {
  const first = pointText(points[0], width, height);
  const rest = points.slice(1).map((point) => pointText(point, width, height));
  return `M${first} L${rest.join(' L') || first}`;
}

export function markupLayer(strokes, { fit = 'cover' } = {}) {
  if (!validDimension(strokes?.width) || !validDimension(strokes?.height)) return '';
  const { width, height } = strokes;
  const paths = cleanPaths(strokes);
  if (!paths.length) return '';
  const preserve = fit === 'contain' ? 'meet' : 'slice';
  return `<svg class="sb-markup-layer" aria-hidden="true" focusable="false" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid ${preserve}" fill="none" stroke-width="${penWidth(width, height)}" stroke-linecap="round" stroke-linejoin="round">${paths.map(({ color, points }) => `<path stroke="${color}" d="${pathData(points, width, height)}"/>`).join('')}</svg>`;
}

export function openMarkup({ root, url, title, strokes, onSave }) {
  const existing = root.querySelector('.sb-markup-dialog[open]');
  if (existing) return existing;
  const dialog = document.createElement('dialog');
  dialog.className = 'sb-markup-dialog';
  dialog.setAttribute('aria-label', 'Draw on image');
  dialog.innerHTML = `
    <header class="sb-markup-header">
      <h2>Draw on image</h2>
      <p class="sb-markup-title"></p>
    </header>
    <div class="sb-markup-tools">
      <div class="sb-markup-colors" role="group" aria-label="Pen color">${COLORS.map(([color, label], index) =>
        `<button type="button" class="sb-markup-color" data-color="${color}" style="--pen-color:${color}" aria-label="${label}" aria-pressed="${index === 0}" title="${label}"></button>`
      ).join('')}</div>
      <div class="sb-markup-actions" role="group" aria-label="Edit drawing">
        <button type="button" class="sb-btn" data-action="undo" disabled>Undo</button>
        <button type="button" class="sb-btn" data-action="redo" disabled>Redo</button>
        <button type="button" class="sb-btn" data-action="clear" disabled>Clear</button>
      </div>
    </div>
    <div class="sb-markup-stage">
      <img alt="" draggable="false">
      <svg class="sb-markup-surface" aria-hidden="true" preserveAspectRatio="xMidYMid meet" fill="none" stroke-linecap="round" stroke-linejoin="round"></svg>
      <p class="sb-markup-status" role="status">Loading image…</p>
    </div>
    <footer class="sb-markup-footer">
      <button type="button" class="sb-btn" data-action="cancel" autofocus>Cancel</button>
      <button type="button" class="sb-btn sb-primary" data-action="save" disabled>Save markup</button>
    </footer>`;

  dialog.querySelector('.sb-markup-title').textContent = title || '';
  const image = dialog.querySelector('img');
  const surface = dialog.querySelector('.sb-markup-surface');
  const status = dialog.querySelector('.sb-markup-status');
  const buttons = Object.fromEntries([...dialog.querySelectorAll('[data-action]')].map((button) => [button.dataset.action, button]));
  const initialPaths = cleanPaths(strokes);
  const undo = [];
  const redo = [];
  let paths = initialPaths;
  let active;
  let color = COLORS[0][0];
  let width = 0;
  let height = 0;

  function updateButtons() {
    buttons.undo.disabled = !width || !!active || !undo.length;
    buttons.redo.disabled = !width || !!active || !redo.length;
    buttons.clear.disabled = !width || !!active || !paths.length;
    const unchanged = paths.length === initialPaths.length && paths.every((path, index) => path === initialPaths[index]);
    buttons.save.disabled = !width || !!active || unchanged;
  }

  function elementFor(path) {
    const element = document.createElementNS(SVG_NS, 'path');
    element.setAttribute('stroke', path.color);
    element.setAttribute('d', pathData(path.points, width, height));
    return element;
  }

  function render() {
    surface.replaceChildren(...paths.map(elementFor));
    updateButtons();
  }

  function commit(next) {
    undo.push(paths);
    redo.length = 0;
    paths = next;
    updateButtons();
  }

  function reverse(from, to) {
    if (!width || active || !from.length) return;
    to.push(paths);
    paths = from.pop();
    render();
  }

  function canvasPoint(event, constrain = false) {
    const rect = surface.getBoundingClientRect();
    const scale = Math.min(rect.width / width, rect.height / height);
    if (!scale) return null;
    const scaledWidth = width * scale;
    const scaledHeight = height * scale;
    const x = (event.clientX - rect.left - (rect.width - scaledWidth) / 2) / scaledWidth;
    const y = (event.clientY - rect.top - (rect.height - scaledHeight) / 2) / scaledHeight;
    if (!constrain && (!validCoordinate(x) || !validCoordinate(y))) return null;
    return [x, y].map((n) => Math.round(Math.max(0, Math.min(1, n)) * 10000) / 10000);
  }

  function extendStroke(event) {
    const point = canvasPoint(event, true);
    const points = active.path.points;
    if (!point || point.every((coordinate, index) => coordinate === points.at(-1)[index])) return;
    points.push(point);
    active.data += ` L${pointText(point, width, height)}`;
    active.element.setAttribute('d', active.data);
  }

  surface.addEventListener('pointerdown', (event) => {
    if (!width || active || event.button !== 0) return;
    const point = canvasPoint(event);
    if (!point) return;
    event.preventDefault();
    const path = { color, points: [point] };
    const element = elementFor(path);
    surface.append(element);
    active = { pointerId: event.pointerId, path, element, data: `M${pointText(point, width, height)}` };
    surface.setPointerCapture(event.pointerId);
    updateButtons();
  });

  surface.addEventListener('pointermove', (event) => {
    if (active?.pointerId !== event.pointerId) return;
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) extendStroke(sample);
  });

  surface.addEventListener('pointerup', (event) => {
    if (active?.pointerId !== event.pointerId) return;
    extendStroke(event);
    const { path } = active;
    active = null;
    commit([...paths, path]);
  });

  function cancelStroke(event) {
    if (active?.pointerId !== event.pointerId) return;
    active.element.remove();
    active = null;
    updateButtons();
  }
  surface.addEventListener('pointercancel', cancelStroke);
  surface.addEventListener('lostpointercapture', cancelStroke);

  dialog.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.color) {
      color = button.dataset.color;
      for (const swatch of dialog.querySelectorAll('[data-color]')) {
        swatch.setAttribute('aria-pressed', String(swatch === button));
      }
    } else if (button === buttons.undo) reverse(undo, redo);
    else if (button === buttons.redo) reverse(redo, undo);
    else if (button === buttons.clear) { commit([]); render(); }
    else if (button === buttons.cancel) dialog.close();
    else if (button === buttons.save) {
      dialog.close();
      onSave({ width, height, paths });
    }
  });

  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (!(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) reverse(redo, undo);
    else reverse(undo, redo);
  });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });

  image.addEventListener('load', () => {
    width = image.naturalWidth;
    height = image.naturalHeight;
    if (!width || !height) {
      status.textContent = 'Could not load this image.';
      return;
    }
    surface.setAttribute('viewBox', `0 0 ${width} ${height}`);
    surface.setAttribute('stroke-width', penWidth(width, height));
    dialog.classList.add('is-ready');
    status.hidden = true;
    render();
  });
  image.addEventListener('error', () => { status.textContent = 'Could not load this image.'; });
  image.alt = title || 'Image for markup';
  root.append(dialog);
  dialog.showModal();
  image.src = url;
  return dialog;
}
