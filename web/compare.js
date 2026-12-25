// The live views of the Compare window: every picture zooms and pans together, and so does every model.
import { wheelZoomFactor } from './camera.js';

const MAX_ZOOM = 8;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

export const compareMarkup = (tiles, zooms) => `<div class="sb-compare-grid" style="--columns:${Math.ceil(Math.sqrt(tiles.length))}">${tiles.join('')}</div>${
  zooms ? `<label class="sb-compare-zoom">Preview zoom<input name="zoom" type="range" min="1" max="${MAX_ZOOM}" value="1" step=".05"></label>` : ''}`;

// Pictures and videos. x and y are in tiles from the middle, so tiles of any size show the same part.
export function linkPictures(dialog) {
  const grid = dialog.querySelector('.sb-compare-grid');
  const slider = dialog.querySelector('[name="zoom"]');
  let x = 0, y = 0, zoom = 1, drag = null;
  const tileOf = (event) => {
    const tile = event.target.closest('.sb-preview');
    return tile?.querySelector('img, video') && !tile.querySelector('canvas') ? tile : null;
  };
  function show(nextX, nextY, nextZoom) {
    zoom = clamp(nextZoom, 1, MAX_ZOOM);
    const edge = (zoom - 1) / 2;
    x = clamp(nextX, -edge, edge);
    y = clamp(nextY, -edge, edge);
    slider.value = String(zoom);
    for (const media of grid.querySelectorAll('img, video, .sb-markup-layer')) media.style.transform = `translate(${x * 100}%, ${y * 100}%) scale(${zoom})`;
  }
  slider.addEventListener('input', () => { const next = Number(slider.value); show(x * next / zoom, y * next / zoom, next); });
  grid.addEventListener('wheel', (event) => {
    const tile = tileOf(event);
    if (!tile) return;
    event.preventDefault();
    const rect = tile.getBoundingClientRect();
    const next = clamp(zoom * wheelZoomFactor(event.deltaY, event.deltaMode), 1, MAX_ZOOM);
    const [atX, atY] = [(event.clientX - rect.left) / rect.width - .5, (event.clientY - rect.top) / rect.height - .5];
    show(atX - (atX - x) * next / zoom, atY - (atY - y) * next / zoom, next);  // the point under the pointer stays
  }, { passive: false });
  grid.addEventListener('pointerdown', (event) => {
    const tile = tileOf(event);
    if (!tile || event.button !== 0 || event.target.closest('video')) return;
    event.preventDefault();
    const rect = tile.getBoundingClientRect();
    drag = { pointerId: event.pointerId, left: event.clientX - x * rect.width, top: event.clientY - y * rect.height, rect };
    grid.setPointerCapture(event.pointerId);
  });
  grid.addEventListener('pointermove', (event) => {
    if (drag?.pointerId === event.pointerId) show((event.clientX - drag.left) / drag.rect.width, (event.clientY - drag.top) / drag.rect.height, zoom);
  });
  for (const type of ['pointerup', 'pointercancel']) grid.addEventListener(type, () => { drag = null; });
}
