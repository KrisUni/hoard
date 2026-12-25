// What the pointer does on the canvas: drag, resize and select cards, pan, draw arrows, move gates and resize fields.
// One instance per mounted editor. It owns the gesture in progress and where the pointer last was on the canvas.
// The selection and the tools stay in the editor. board-camera.js moves the canvas and board-view.js draws what a drag changes.
import { visibleCards, laneCards } from './alternatives.js';
import { arrowObject, endpoint, startArrow } from './arrows.js';
import { dragVertically, nearestLine } from './fields.js';
import * as gates from './gates.js';
import { groupIds } from './shapes.js';

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

// The editor passes:
//   camera, boardView                   from createBoardCamera and createBoardView
//   getBoard(), getArea()               as for the camera
//   getSection(stage)                   the element of a phase, the active one by default
//   getTools()                          {hand, space, connecting}: the tools that change what a press does
//   accepts()                           false while a list or a dialog covers the canvas
//   getSelection(), setSelection(set)   the ids of the selected cards. Setting them does not draw
//   edit(change), render(), announce(message)
//   focusSection(node), focusAt(clientY)  make a phase the active one
//   selectCard(id, multi, focus), selectLink(link), unselectLink()
//   writeNote(card), openCard(card)     a click on a note, a double click on a card. One of several selected cards keeps them selected
//   connectObjects(from, to), armArrow(from), moveGate(stage, to)
//   onPan()                             after a drag moved the canvas
//   onEnd()                             after a gesture was finished or cancelled
export function createBoardGestures({ root, camera, boardView, getBoard, getArea, getSection, getTools, accepts,
  getSelection, setSelection, edit, render, announce, focusSection, focusAt, selectCard, selectLink, unselectLink,
  writeNote, openCard, connectObjects, armArrow, moveGate, onPan, onEnd }) {
  let gesture = null;
  let pointer = null;
  let lastTap = null;

  const frame = () => getBoard().frames[getBoard().stage];
  const named = (id) => frame().cards.find(card => card.id === id);

  function resizeCard(event, dx, dy) {
    const {source, resize} = gesture;
    const west = resize.includes('w'), north = resize.includes('n');
    const z = camera.view?.z || 1;
    const width = clamp(Math.round(source.w + (west ? -dx : dx)/z), 134, 6000);
    const minH = source.kind === 'note' ? 100 : 60;
    const height = clamp(Math.round(event.shiftKey ? source.h * width / source.w :
      source.h + (north ? -dy : dy)/z), minH, 6000);
    gesture.newSize = {w:width, h:height,
      x:source.x + (west ? source.w-width : 0), y:source.y + (north ? source.h-height : 0)};
    boardView.paintResized(source, {...source, ...gesture.newSize});
  }

  // Move a gate by its name. The dotted line where it would land lights up.
  function startGateDrag(area, stage, event) {
    const from = getBoard().gates.findIndex(gate => gate.id === stage), start = camera.worldY(event.clientY);
    const layouts = [...boardView.layout.values()];
    const lines = layouts.map(layout => layout.top).concat(layouts.at(-1).bottom);
    const node = getSection(stage), grip = node.querySelector('[data-gate-grip]');
    let to = from;
    const drag = dragVertically(area, {worldY: camera.worldY, pan: camera.panBy, paint(y) {
      const line = nearestLine(lines, y, gates.startsWithConcept(getBoard()) ? 1 : 0);
      to = line > from ? line - 1 : line;
      node.classList.add('is-moving-gate');
      grip.style.translate = `0 ${(y - start) * camera.view.z}px`;
      area.querySelectorAll('.sb-phase-chrome').forEach((chrome, index) => chrome.classList.toggle('is-drop-line', to !== from && index === line));
    }});
    return {begin: () => gates.assertNoFlow(getBoard()), move: drag.move, finish(commit) {
      drag.stop();
      node.classList.remove('is-moving-gate');
      grip.style.translate = '';
      area.querySelector('.is-drop-line')?.classList.remove('is-drop-line');
      if (!commit || to === from) return;
      const held = camera.view;
      moveGate(stage, to);
      // render() follows the active gate. After a drag the board stays put, so the gate is where it was dropped.
      camera.moveTo(held);
      camera.remember();
    }};
  }

  function startFieldResize(area, stage, event) {
    const source = getBoard().frames[stage], before = source.height;
    const {top, bottom, least} = boardView.layout.get(stage);
    const grab = bottom - camera.worldY(event.clientY);
    const resize = (height) => { if (height) source.height = height; else delete source.height; };
    const drag = dragVertically(area, {worldY: camera.worldY, pan: camera.panBy, paint(y) {
      // Back at its cards, the field follows them again.
      const height = Math.max(least, Math.round(y + grab - top));
      resize(source.cards.length && height === least ? 0 : height);
      boardView.placeFields();
    }});
    return {move: drag.move, finish(commit) {
      drag.stop();
      const height = source.height;
      resize(before);
      if (commit) edit(() => resize(height));
      else boardView.placeFields();
    }};
  }

  function update(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const dx = event.clientX - gesture.clientX;
    const dy = event.clientY - gesture.clientY;
    if (!gesture.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    if (gesture.vertical) {
      if (!gesture.moved) {
        try { gesture.vertical.begin?.(); }
        catch (error) { gesture = null; announce(error.message); return; }
        getArea().setPointerCapture(event.pointerId);
      }
      gesture.moved = true;
      gesture.vertical.move(event);
      return;
    }
    gesture.moved = true;
    if (gesture.wire) { gesture.wire.move(event); return; }
    if (gesture.resize) { resizeCard(event, dx, dy); return; }
    if (gesture.box) {
      const p = camera.worldPoint(event.clientX,event.clientY);
      const start = gesture.box;
      const left = Math.min(start.x,p.x), top = Math.min(start.y,p.y);
      const right = Math.max(start.x,p.x), bottom = Math.max(start.y,p.y);
      gesture.marquee.style.cssText = `left:${left}px;top:${top}px;width:${right-left}px;height:${bottom-top}px`;
      gesture.selection = new Set(getSelection());
      for (const card of visibleCards(frame())) {
        if (card.x < right && card.y < bottom && card.x+card.w > left && card.y+card.h+(card.kind === 'note'?0:55) > top) {
          gesture.selection.add(card.id);
        }
      }
      return;
    }
    if (gesture.pan) {
      getArea()?.classList.add('is-grabbing');
      camera.moveTo({ x: gesture.view.x + dx, y: gesture.view.y + dy, z: gesture.view.z });
      return;
    }
    const scale = camera.view?.z || 1;
    const slides = gesture.dragging;
    for (const card of slides) {
      const node = getSection().querySelector(`[data-sb-card="${CSS.escape(card.id)}"]`);
      if (node) node.style.translate = `${dx / scale}px ${dy / scale}px`;
    }
    boardView.paintShapes(frame().cards.map(item => slides.includes(item) ? {...item, x:item.x+dx/scale, y:item.y+dy/scale} : item));
    if (gesture.source?.kind === 'note' && slides.length === 1 && document.elementsFromPoint) {
      const stack = document.elementsFromPoint(event.clientX, event.clientY);
      const target = stack.map((el) => el.closest('[data-sb-card]')).find((el) =>
        el && getSection().contains(el) && el.dataset.sbCard !== gesture.source.id && named(el.dataset.sbCard)?.kind !== 'note');
      gesture.pin = target?.dataset.sbCard;
      root.querySelector('.sb-card.is-pin-target')?.classList.remove('is-pin-target');
      target?.classList.add('is-pin-target');
    }
  }

  function finish(event, cancel = false) {
    const done = gesture;
    if (!done || done.pointerId !== event.pointerId) return;
    gesture = null;
    onEnd();
    getArea()?.classList.remove('is-grabbing');
    if (done.vertical) {
      if (done.moved) done.vertical.finish(!cancel);
      return;
    }
    if (done.wire) {
      const to=done.wire.finish(cancel ? null : event);
      if (!cancel && !done.moved) armArrow(done.from);
      else if (to) connectObjects(done.from,to);
      return;
    }
    if (cancel) {
      if (done.pan) camera.moveTo(done.view);
      render();
      return;
    }
    if (done.box || (done.group && !done.moved)) {
      setSelection(done.selection);
      render();
      return;
    }
    if (done.resize) {
      if (done.newSize) edit(() => Object.assign(done.source, done.newSize));
      return;
    }
    if (!done.moved) {
      if (done.source) {
        if (!done.multi && done.source.kind === 'note' && !done.header) {
          lastTap = null;
          writeNote(done.source);
        } else if (done.source.kind !== 'note' && ((event.detail > 1 && !done.multi) || (lastTap?.card === done.source && performance.now() - lastTap.time < 340))) {
          // The first click changed the selection. The double click is about the cards selected before it.
          const before = lastTap?.card === done.source ? lastTap.selection : getSelection();
          lastTap = null;
          const { id } = done.source;
          setSelection(new Set(done.multi || before.has(id) ? [...before, id] : [id]));
          openCard(done.source);
        } else {
          lastTap = { card: done.source, time: performance.now(), selection: new Set(getSelection()) };
          selectCard(done.source.id, done.multi, true);
        }
      } else if (getSelection().size) {
        setSelection(new Set());
        render();
      }
      return;
    }
    if (done.pan) {
      onPan();
      camera.remember();
      return;
    }
    const scale = camera.view?.z || 1;
    const dx = Math.round((event.clientX - done.clientX) / scale);
    const dy = Math.round((event.clientY - done.clientY) / scale);
    edit(() => {
      for (const card of done.dragging) { card.x += dx; card.y += dy; }
      const pin = named(done.pin);
      if (pin) done.source.pin = { cardId: pin.id, revisionId: pin.revisionId };
      setSelection(done.selection);
    });
    if (!dx && !dy && !done.pin) render();
  }

  root.addEventListener('pointerdown', (event) => {
    const {hand, space, connecting} = getTools();
    const area = event.target.closest('.sb-viewport');
    const handle=event.target.closest('[data-arrow-handle]');
    const grip = !connecting && !hand && !space && event.button === 0 && event.target.closest('[data-gate-grip], [data-field-line]');
    if (!area || (!handle && !grip && event.target.closest('button, input, video, .sb-nav, .sb-empty, .sb-prompt-text')) || (event.button !== 0 && event.button !== 1)) return;
    if (gesture || !accepts()) return;
    camera.stop();
    if (grip) {
      const {gateGrip, fieldLine: line} = grip.dataset;
      gesture = {pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, moved: false,
        vertical: line ? startFieldResize(area, line, event) : startGateDrag(area, gateGrip, event)};
      return;
    }
    const phase = event.target.closest('[data-sb-section]');
    if (phase) focusSection(phase);
    if (!connecting && !hand && !space && !event.altKey && !event.ctrlKey && !event.metaKey &&
        event.target.matches('.sb-note-body') && event.target === document.activeElement) return;
    const source = named(event.target.closest('[data-sb-card]')?.dataset.sbCard);
    const frameId = event.target.closest('[data-group-id]')?.dataset.groupId;
    const laneId = !frameId && event.target.closest('[data-branch-id]')?.dataset.branchId;
    const group = frameId || laneId || undefined;
    const link = event.target.closest('[data-link-id]');
    const resize = event.target.closest('[data-resize]')?.dataset.resize;
    const object=arrowObject(event.target);
    if (object && !space && event.button===0 && (connecting || handle || event.altKey)) {
      event.preventDefault();
      lastTap=null;
      if (connecting) return connectObjects(connecting,endpoint(object));
      const from=endpoint(object);
      gesture={pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,
        from,wire:startArrow(area,object,camera.panBy),moved:false};
      area.setPointerCapture(event.pointerId);
      return;
    }
    if (link && !hand && !space && event.button === 0) {
      event.preventDefault();
      selectLink(link);
      return;
    }
    unselectLink();
    const multi = event.shiftKey || event.ctrlKey || event.metaKey;
    const box = multi && !source && !group && !hand && !space && event.button === 0;
    if (box && !phase) focusAt(event.clientY);
    const pan = !resize && (hand || space || event.button === 1 || (!source && !group && !box));
    const selection = getSelection();
    const nextSelection = frameId ? new Set(groupIds(frame(),frameId)) : laneId ? new Set(laneCards(frame(),laneId).map(card => card.id)) :
      !source || selection.has(source.id) ? new Set(selection) : multi ? new Set([...selection, source.id]) : new Set([source.id]);
    const dragging = pan ? [] : frame().cards.filter(card => nextSelection.has(card.id) || nextSelection.has(card.pin?.cardId));
    gesture = { pointerId: event.pointerId, source: pan ? null : source, header: !!event.target.closest('.sb-note-kicker'), pan, dragging, group, resize, selection: nextSelection, multi,
      view: camera.view, clientX: event.clientX, clientY: event.clientY, moved: false };
    if (box) {
      gesture.box = camera.worldPoint(event.clientX,event.clientY);
      gesture.marquee = document.createElement('div');
      gesture.marquee.className = 'sb-marquee';
      getSection()?.querySelector('.sb-phase-content')?.append(gesture.marquee);
    }
    area.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  root.addEventListener('pointermove', (event) => {
    const area = event.target.closest('.sb-viewport');
    if (area && area === getArea()) pointer = { x: event.clientX, y: event.clientY };
    update(event);
  });
  root.addEventListener('pointerup', (event) => finish(event));
  root.addEventListener('pointercancel', (event) => finish(event, true));
  root.addEventListener('lostpointercapture', event => {
    if (gesture?.wire && event.target===getArea()) finish(event,true);
  });
  window.addEventListener('blur',cancelArrow);
  // On a Mac, Ctrl + click asks for the browser's menu, which would swallow the click that selects a card.
  root.addEventListener('contextmenu', (event) => { if (event.ctrlKey && event.target.closest('[data-sb-card]')) event.preventDefault(); });
  root.addEventListener('wheel', (event) => {
    if ((event.target.closest('.sb-prompt-text') || (event.target === document.activeElement && event.target.matches('.sb-note-body'))) && !event.ctrlKey && !event.metaKey) return;
    if (!camera.view || (gesture && !gesture.wire) || !event.target.closest('.sb-viewport') || !accepts()) return;
    event.preventDefault();
    const mode = event.deltaMode || 0;
    const multiplier = mode === 1 ? 18 : mode === 2 ? getArea().clientHeight : 1;
    const dx = (event.deltaX || 0) * multiplier;
    const dy = (event.deltaY || 0) * multiplier;
    if (gesture?.wire) {
      camera.panBy(dx,dy);
      gesture.wire.refresh();
      return;
    }
    camera.wheel(event, dx, dy);
  }, { passive: false });

  function cancelArrow() {
    if (!gesture?.wire) return;
    const current=gesture;
    gesture=null;
    current.wire.finish(null);
    const area=getArea();
    if (area?.hasPointerCapture?.(current.pointerId)) area.releasePointerCapture(current.pointerId);
  }

  // Esc drops an arrow, a gate or a field line. True when there was one. Other drags go on.
  function escape() {
    if (gesture?.wire) cancelArrow();
    else if (gesture?.vertical) finish({pointerId: gesture.pointerId}, true);
    else return false;
    return true;
  }

  // The canvas moved under the pointer or another phase is active, so its last place means nothing now.
  function forgetPointer() { pointer = null; }

  return { cancelArrow, escape, forgetPointer, get active() { return !!gesture; }, get pointer() { return pointer; } };
}
