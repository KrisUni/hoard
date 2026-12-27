// Where the canvas looks: the view, its animations, and keeping it in this browser after a move.
// One instance per mounted editor. The editor, board-gestures.js and board-view.js read `view` and change it only
// through these functions. camera.js has the pure wheel, zoom and edge rules.
import { createWheelLock, leftEdge, stopAtWall, wheelZoomFactor } from './camera.js';

const DEFAULT_VIEW = { x: 0, y: 0, z: 1 };
const viewKey = (id) => `hoard-board-view:${id}`;
function savedView(id) {
  try { return JSON.parse(localStorage.getItem(viewKey(id))); } catch { return null; }
}
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// The editor passes:
//   getBoard()   the open board
//   getLayout()  the phases drawn now, by stage, with their top, bottom, card origin y and folded
//   getArea()    the canvas element, or null in the overview and on the map
//   keepStage(board, stage)   makes a phase the open one, if the board still shows it
//   onScroll()   after a wheel scroll moved the canvas
export function createBoardCamera({ getBoard, getLayout, getArea, keepStage, onScroll }) {
  let view = null;
  let boardId;
  let legacyView;
  let moved = false;
  let saveTimer;
  let animation = 0;
  let wheelTarget, zoomTarget;
  const wheelLock = createWheelLock();

  // Takes the camera of the open board. False when it already had it, so undo leaves the canvas where it is.
  function focus() {
    const board = getBoard();
    if (boardId === board.id) return false;
    stop();
    boardId = board.id;
    // Boards saved before the camera moved to the browser have one of their own, or one on each phase.
    const saved = savedView(boardId) || board.viewport;
    view = saved ? { x: saved.x, y: saved.y, z: saved.z } : null;
    if (saved?.stage) keepStage(board, saved.stage);
    legacyView = view ? null : board.frames[board.stage].viewport;
    moved = false;
    return true;
  }

  // The boards were loaded again: the next focus() reads the camera even if the same board is open.
  function forget() { boardId = null; }

  // The next render fits the phase.
  function refit() { view = null; }

  function save() {
    if (!view || !moved || boardId !== getBoard().id) return;
    moved = false;
    try { localStorage.setItem(viewKey(boardId), JSON.stringify({ ...view, stage: getBoard().stage })); } catch { /* The board opens at its older view. */ }
  }

  function remember() {
    moved = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 160);
  }

  // For render, which calls apply() after these two: a board without a view gets the older one kept on its phase, or a fit.
  // True when the older one was used. It already shows the phase, so nothing needs to be revealed.
  function restore() {
    if (view) return false;
    const stage = getBoard().stage, layout = getLayout().get(stage);
    if (legacyView && layout) {
      view = { ...legacyView, y: legacyView.y - layout.y * legacyView.z };
      legacyView = null;
      return true;
    }
    view = fittedView(stage, getArea()) || {...DEFAULT_VIEW};
    return false;
  }

  // Follows a phase that moved by this much on the board, so it stays put on screen.
  function shift(y) {
    view = {...view, y: view.y + y * view.z};
    remember();
  }

  function apply() {
    const area = getArea();
    const layer = area?.querySelector('.sb-world');
    if (!area || !layer || !view) return;
    view = {...view, y: Math.min(0, view.y)};
    const {x, y, z} = view;
    area.style.setProperty('--sb-inverse', String(clamp(1/z, .5, 5)));
    area.style.setProperty('--sb-chrome-scale', String(1/z));
    area.style.setProperty('--sb-chrome-left', `${-x/z}px`);
    area.style.setProperty('--sb-screen-width', `${area.clientWidth}px`);
    area.classList.toggle('is-distant', z < .62);
    area.classList.toggle('is-miniature', z < .25);
    area.style.setProperty('--sb-mini-scale', String(Math.min(1, z * 4)));
    area.classList.toggle('is-midzoom', z < .86);
    layer.dataset.camera = [x,y,z].join(',');
    layer.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
    const dots = Math.max(10, 22 * z);
    area.style.setProperty('--sb-dots', `${dots}px`);
    area.style.setProperty('--sb-dot-x', `${x % dots}px`);
    area.style.setProperty('--sb-dot-y', `${y % dots}px`);
    area.querySelector('.sb-zoom').textContent = `${Math.round(z * 100)}%`;
  }

  // An invisible wall on the left edge of the screen, so the cards cannot slide out of sight there. While they all fit
  // on the screen they stop at the edge. Wider cards stop once the rightmost is in view. The right edge has no wall.
  function stopAtLeftEdge(x, z) {
    const width = getArea()?.clientWidth;
    const cards = [...getLayout()].flatMap(([stage, layout]) => layout.folded ? [] : getBoard().frames[stage].cards);
    if (!width || !view || !cards.length) return x;
    const left = Math.min(...cards.map(card => card.x)), right = Math.max(...cards.map(card => card.x + card.w));
    return stopAtWall({at: x, z}, {at: view.x, z: view.z}, zoom => leftEdge(width - (right - left) * zoom) - left * zoom);
  }

  // Shows a view without saving it. A finished drag calls remember().
  function moveTo(next) {
    view = {...next, x: stopAtLeftEdge(next.x, next.z)};
    apply();
  }

  // Shows exactly this view, also past the wall: a fitted phase, or the view before a cancelled drag.
  function show(next) {
    view = next;
    apply();
  }

  function fittedView(stage, area) {
    const layout = getLayout().get(stage);
    if (!layout || !area?.clientWidth || !area?.clientHeight) return;
    const {cards, groups, branches} = getBoard().frames[stage];
    if (!cards.length) return { x: 45, y: 22 - layout.top, z: 1 };
    const inset = groups?.length || branches?.length ? 26 : 0;
    const left = Math.min(...cards.map(card => card.x)) - inset;
    const right = Math.max(...cards.map(card => card.x + card.w)) + inset;
    const bottom = Math.max(...cards.map(card => layout.y + card.y + (card.h || 145) + (card.kind === 'note' ? 0 : 55)));
    const pad = Math.min(42, area.clientWidth * .06);
    const z = clamp(Math.min((area.clientWidth - pad * 2) / Math.max(1, right - left),
      (area.clientHeight - 64) / Math.max(1, bottom - layout.top), 1.12), .12, 2.8);
    return { x: (area.clientWidth - (right - left) * z) / 2 - left * z,
      y: 22 - layout.top * z, z };
  }

  function fitAll() {
    const area = getArea();
    const cards = [...getLayout()].flatMap(([stage, layout]) => layout.folded ? [] : getBoard().frames[stage].cards);
    const left = cards.length ? Math.min(...cards.map(card => card.x)) - 24 : 0;
    const right = cards.length ? Math.max(...cards.map(card => card.x + card.w)) + 24 : 800;
    const height = [...getLayout().values()].at(-1).bottom;
    const z = clamp(Math.min((area.clientWidth - 32)/(right-left), (area.clientHeight - 60)/height), .01, 1);
    stop();
    moveTo({x:(area.clientWidth - (left + right) * z)/2, y:0, z});
    remember();
  }

  // Fits the active phase. A fit nobody asked for, as when the canvas first gets a size, is not saved.
  function fit(keep = true) {
    const fitted = fittedView(getBoard().stage, getArea());
    if (!fitted) return;
    stop();
    show(fitted);
    if (keep) remember();
  }

  function stop() {
    animation++;
    wheelTarget = null;
    zoomTarget = null;
  }

  function reveal(stage) {
    const phase = getLayout().get(stage);
    if (!view || !phase) return;
    if (view.z < .25) {
      const fitted = fittedView(stage, getArea());
      if (fitted) view = {...fitted, y:view.y};
    }
    const destination = Math.min(0, 22 - phase.top * view.z);
    const start = view.y;
    const area = getArea();
    stop();
    const current = animation;
    if (reducedMotion() || Math.abs(destination - start) < 3) {
      moveTo({...view, y: destination});
      remember();
      return;
    }
    const started = performance.now();
    function step(time) {
      // A redraw of this board, as when a run starts, must not stop the move.
      if (current !== animation || area?.dataset.board !== getArea()?.dataset.board) return;
      const progress = clamp((time - started) / 240, 0, 1);
      moveTo({...view, y: start + (destination - start) * (1 - (1 - progress) ** 3)});
      remember();
      if (progress < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function zoomAt(factor, clientX, clientY, animate = false) {
    const rect = getArea()?.getBoundingClientRect();
    if (!rect || !view) return;
    const x = clientX === undefined ? rect.width / 2 : clientX - rect.left;
    const y = clientY === undefined ? rect.height / 2 : clientY - rect.top;
    // Repeated button or key presses build on the zoom still animating, not on the frame shown.
    const from = zoomTarget && zoomTarget.x === x && zoomTarget.y === y ? zoomTarget.z : view.z;
    const zoom = clamp(from * factor, Math.min(view.z, .12), 5);
    stop();
    const start = view;
    const at = (z) => ({ x: x - (x - start.x) * (z / start.z), y: y - (y - start.y) * (z / start.z), z });
    if (!animate || reducedMotion() || Math.abs(zoom / start.z - 1) < .01) {
      moveTo(at(zoom));
      remember();
      return;
    }
    zoomTarget = { x, y, z: zoom };
    const current = animation;
    const area = getArea();
    const started = performance.now();
    function step(time) {
      if (current !== animation || area !== getArea()) return;
      const progress = 1 - (1 - clamp((time - started) / 140, 0, 1)) ** 3;
      moveTo(at(start.z * (zoom / start.z) ** progress));
      remember();
      if (progress < 1) requestAnimationFrame(step);
      else zoomTarget = null;
    }
    requestAnimationFrame(step);
  }

  // dx and dy are the event's deltas in pixels.
  function wheel(event, dx, dy) {
    const mode = event.deltaMode || 0;
    if (event.ctrlKey || event.metaKey) {
      zoomAt(wheelZoomFactor(event.deltaY || 0, mode), event.clientX, event.clientY);
    } else {
      const sideways = event.shiftKey && !dx;
      const locked = wheelLock(sideways ? dy : dx, sideways ? 0 : dy, event.timeStamp || performance.now());
      if (locked.dx || locked.dy) scroll(locked.dx, locked.dy, mode > 0);
    }
  }

  function scroll(dx, dy, smooth) {
    const area = getArea();
    if (!smooth || reducedMotion()) {
      stop();
      moveTo({...view, x: view.x - dx, y: view.y - dy});
      onScroll();
      remember();
      return;
    }
    const target = wheelTarget || view;
    wheelTarget = {...view, x: stopAtLeftEdge(target.x - dx, view.z), y: Math.min(0, target.y - dy)};
    const current = ++animation;
    const start = view;
    const started = performance.now();
    function step(time) {
      if (current !== animation || area !== getArea()) return;
      const progress = 1 - (1 - clamp((time - started) / 135, 0, 1)) ** 3;
      moveTo({...start, x: start.x + (wheelTarget.x - start.x) * progress,
        y: start.y + (wheelTarget.y - start.y) * progress});
      onScroll();
      remember();
      if (progress < 1) requestAnimationFrame(step);
      else wheelTarget = null;
    }
    requestAnimationFrame(step);
  }

  // For drags that scroll at an edge. False when the board cannot move that way any more.
  function panBy(dx, dy) {
    const x = stopAtLeftEdge(view.x - dx, view.z), y = Math.min(0, view.y - dy);
    if (x === view.x && y === view.y) return false;
    moveTo({...view, x, y});
    remember();
    return true;
  }

  // Moves just enough to bring a card of the active phase into sight.
  function showCard(card) {
    const area = getArea();
    const layout = getLayout().get(getBoard().stage);
    if (!area || !view || !layout) return;
    const {x, y, z} = view;
    const width = area.clientWidth, height = area.clientHeight;
    const left = card.x * z + x, top = (card.y + layout.y) * z + y;
    const right = left + card.w * z, bottom = top + (card.h + (card.kind === 'note' ? 0 : 55)) * z;
    const dx = Math.max(26 - left, Math.min(0, width - 26 - right));
    const dy = Math.max(26 - top, Math.min(0, height - 50 - bottom));
    if (!dx && !dy) return;
    stop();
    moveTo({...view, x: x + dx, y: y + dy});
    remember();
  }

  // A pointer position on the board, and as card coordinates in a phase.
  const worldY = (clientY) => (clientY - getArea().getBoundingClientRect().top - view.y) / view.z;
  function worldPoint(clientX, clientY, stage = getBoard().stage) {
    const rect = getArea()?.getBoundingClientRect();
    const active = view || DEFAULT_VIEW;
    if (!rect) return { x: 0, y: 0 };
    return { x: Math.round((clientX - rect.left - active.x) / active.z),
      y: Math.round((clientY - rect.top - active.y) / active.z - (getLayout().get(stage)?.y || 0)) };
  }

  return { focus, forget, refit, save, remember, restore, shift, apply, moveTo, show, fit, fitAll, stop, reveal, zoomAt, wheel, panBy, showCard,
    worldY, worldPoint, get boardId() { return boardId; }, get view() { return view; } };
}
