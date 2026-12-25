// Grows a card into the full view it opens, and shrinks a closed view back into its card.
// Only transforms and opacity are animated: the browser can keep those moving while a model loads.
// Without support for that, or with reduced motion, the view opens and closes directly.
import { stageInset } from './focus.js';
import { SETTLE, RETURN_SPEED } from './folds.js';

const EASE = 'cubic-bezier(.3333, 0, .6667, 1)';  // the curve of ease() in folds.js
const FADE = 200;
let flying = null;  // the flight in progress, one at a time

// The empty view: the same bars and stage as Focus and 3D Focus, so the real one can take its place unseen.
const SHELL = `<header class="hf-header"><div class="hf-identity"><div><h2>&nbsp;</h2><p class="hf-title">&nbsp;</p></div></div></header>
  <div class="hf-workspace"><nav class="hf-toolbar"><button type="button" class="hf-tool"></button></nav><div class="hf-stage"></div><aside class="hf-side"></aside></div>
  <footer class="hf-footer"><button type="button" class="hf-button"></button></footer>`;

const canFly = () => !!(document.body.showPopover && document.body.animate) &&
  !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// The card's picture (or its placeholder) and where it is. Null when the card is gone, or out of sight while it has to be seen.
function pictureOf(card, seen = true) {
  const source = card?.querySelector('.sb-preview');
  if (!source) return null;
  const rect = source.getBoundingClientRect();
  const area = (source.closest('.sb-viewport') || document.documentElement).getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  if (seen && (rect.right <= area.left || rect.left >= area.right || rect.bottom <= area.top || rect.top >= area.bottom)) return null;
  const node = source.cloneNode(true);
  const canvases = source.querySelectorAll('canvas');  // a model playing on the card; a clone of a canvas is blank
  node.querySelectorAll('canvas').forEach((copy, index) => copy.getContext('2d').drawImage(canvases[index], 0, 0));
  const image = source.querySelector('img');
  const width = source.offsetWidth, height = source.offsetHeight;
  // The card crops its image. This is the size of the whole image at the card's scale.
  const crop = image?.naturalWidth ? Math.max(width / image.naturalWidth, height / image.naturalHeight) : 0;
  Object.assign(node.style, { width: `${width}px`, height: `${height}px` });
  return { node, rect, width, height, full: crop ? [image.naturalWidth * crop, image.naturalHeight * crop] : [width, height] };
}

const place = (x, y, scaleX, scaleY = scaleX) => `translate(${x}px, ${y}px) scale(${scaleX}, ${scaleY})`;

// Centred in the stage, at the size Focus shows the whole image.
function onStage({ width, height, full }, stage, origin) {
  const inset = 2 * stageInset(stage);
  const scale = Math.min((stage.width - inset) / full[0], (stage.height - inset) / full[1]);
  return place(stage.left - origin.left + (stage.width - width * scale) / 2, stage.top - origin.top + (stage.height - height * scale) / 2, scale);
}

function fly(root, view, picture, closing) {
  flying?.finish();
  const layer = document.createElement('div');
  layer.className = 'card-flight';
  layer.popover = 'manual';  // above everything on the page, but below a view opened later
  layer.inert = closing;     // the board can be used while the view shrinks
  layer.setAttribute('aria-hidden', 'true');
  layer.append(view);
  if (picture) layer.append(picture.node);
  root.append(layer);
  layer.showPopover();

  const timing = { duration: closing ? SETTLE / RETURN_SPEED : SETTLE, easing: EASE, direction: closing ? 'reverse' : 'normal', fill: closing ? 'both' : 'none' };
  const animations = [];
  if (picture) {
    const { node, rect, width } = picture;
    const full = layer.getBoundingClientRect();
    const landing = onStage(picture, view.querySelector('.hf-stage').getBoundingClientRect(), full);
    node.style.transform = landing;
    animations.push(
      view.animate([{ transform: place(rect.left, rect.top, rect.width / full.width, rect.height / full.height), opacity: 0 },
        { opacity: 1, offset: .25 }, { transform: place(0, 0, 1), opacity: 1 }], timing),
      node.animate([{ transform: place(rect.left, rect.top, rect.width / width) }, { transform: landing }], timing));
    if (closing) animations.push(node.animate([{ opacity: 0 }, { opacity: 1 }], FADE));
  } else animations.push(view.animate([{ opacity: 0 }, { opacity: 1 }], { ...timing, duration: FADE }));

  const flight = { landed: Promise.all(animations.map((animation) => animation.finished)), gone: false, finish, handOver, leave };
  let down = false;
  flight.landed.then(() => { down = true; if (closing) leave(); });
  flying = flight;
  function finish() { for (const animation of animations) animation.finish(); }

  // A click or a key finishes the movement. While a card grows, neither reaches the board under it.
  function onInput(event) {
    if (!closing || event.key === 'Escape') {
      event.stopPropagation();
      if (!event.metaKey && !event.ctrlKey) event.preventDefault();
    }
    if (event.repeat) return;
    if (down && event.key === 'Escape') leave();  // the view is still loading
    else finish();
  }
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, onInput, true);
  window.addEventListener('resize', finish);
  function release() {
    for (const type of ['pointerdown', 'keydown']) window.removeEventListener(type, onInput, true);
    window.removeEventListener('resize', finish);
    if (flying === flight) flying = null;
  }

  // The view did not open, or it is back on its card, whose labels then show through.
  function leave() {
    if (flight.gone) return;
    flight.gone = true;
    release();
    layer.inert = true;
    layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE, fill: 'forwards' }).finished.then(() => layer.remove());
  }

  // The view is open: its controls fade in, and the card's picture stays on its stage until the view can draw.
  function handOver(dialog, ready) {
    const stage = dialog.querySelector('.hf-stage').getBoundingClientRect();
    const cover = document.createElement('div');
    cover.className = 'card-flight-cover';
    picture.node.style.transform = onStage(picture, stage, stage);
    cover.append(picture.node);
    dialog.querySelector('.hf-stage-message').before(cover);
    dialog.classList.add('is-arriving');
    release();
    layer.remove();
    ready.then(() => cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE, fill: 'forwards' }).finished).then(() => cover.remove());
  }
  return flight;
}

// Null when the view should open directly. Otherwise open it once `landed` resolves, unless the flight is `gone`, then hand over.
// From another view (flip) nothing grows: the card's picture is on the stage at once.
export function growCard(root, card, viewClass = '', flip = false) {
  const picture = canFly() && pictureOf(card, !flip);
  if (!picture) return null;
  const view = document.createElement('div');
  view.className = `hoard-focus ${viewClass}`;
  view.innerHTML = SHELL;
  const flight = fly(root, view, picture, false);
  if (flip) flight.finish();
  return flight;
}

// Takes the contents of a view that just closed. Without a card to return to, the view fades out.
export function shrinkToCard(root, dialog, card) {
  if (!canFly()) return;
  const view = document.createElement('div');
  view.className = dialog.className;
  view.classList.remove('is-arriving');
  view.classList.add('is-leaving');
  view.append(...dialog.childNodes);
  fly(root, view, pictureOf(card), true);
}
