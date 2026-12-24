// Puts the board on the page: where each phase goes, drawing it, and following a drag without a full redraw.
// One instance per mounted editor. It owns the layout of the phases. board-markup.js makes the HTML, board-camera.js moves it.
import { headroom, visibleCards } from './alternatives.js';
import { position } from './board-elements.js';
import { activeApproval } from './revisions.js';
import { shapesMarkup } from './shapes.js';

const EMPTY_FIELD = 370;

// The editor passes:
//   host                       the element the board is drawn in
//   camera, markup             from createBoardCamera and createBoardMarkup
//   getBoard(), getArea()      as for the camera
//   getSection(stage)          the element of a phase, the active one by default
//   getState(), lanes(frame)   as for the markup
//   onDrawn()                  after the HTML was replaced, before the camera is applied
export function createBoardView({ host, camera, markup, getBoard, getArea, getSection, getState, lanes, onDrawn }) {
  // By stage: top and bottom, y where its cards start, whether it is folded, and the least height a person can give it.
  let layout = new Map();

  const frame = () => getBoard().frames[getBoard().stage];

  function layoutPhases(stages) {
    let top = 0;
    return new Map(stages.map(stage => {
      const source = getBoard().frames[stage];
      const folded = !!(source.collapsed && activeApproval(source));
      const minY = Math.min(0, ...source.cards.map(card => card.y - headroom(source)));
      const y = top + 154 - minY;
      const maxY = Math.max(0, ...source.cards.map(card => card.y + (card.h || 145) + (card.kind === 'note' ? 0 : 55)));
      // A person can make a field taller. It never gets shorter than its cards, or than the empty state's buttons.
      const least = source.cards.length ? y + maxY + 32 - top : EMPTY_FIELD;
      const height = source.height ? Math.max(least, source.height) : source.cards.length ? least : 430;
      const bottom = top + (folded ? 72 : height);
      const phase = { top, y, bottom, folded, least };
      top = bottom;
      return [stage, phase];
    }));
  }

  // `reveal` scrolls to the active phase, or says not to. Left out, that happens when another phase became active.
  function render(stages, { reveal, animateFold }) {
    const {overview} = getState();
    const old = getArea();
    const same = old?.dataset.board === getBoard().id;
    const previous = old?.querySelector('.sb-work.is-active')?.dataset.sbSection;
    const prevLayout = layout;
    const animate = animateFold && same && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const foldingContent = animate && new Map([...old.querySelectorAll('.sb-phase-content')].map(node => [node.parentElement.dataset.sbSection, node]));
    layout = layoutPhases(stages);
    host.innerHTML = markup.menuBar() + (overview ? markup.overviewMarkup() : markup.canvasMarkup(stages));
    onDrawn();
    if (overview) return;
    markActive();
    const usedLegacy = camera.restore();
    const active = getBoard().stage;
    if (same && previous === active && !reveal) {
      const shift = (prevLayout.get(previous)?.y || 0) - (layout.get(previous)?.y || 0);
      if (shift) camera.shift(shift);
    }
    camera.apply();
    if (!usedLegacy && (reveal ?? (same && previous && previous !== active))) camera.reveal(active);
    if (animate) moveFold(prevLayout, foldingContent);
  }

  function moveFold(prevLayout, foldingContent) {
    for (const [stage, item] of layout) {
      const before = prevLayout.get(stage);
      if (before && before.top !== item.top) getSection(stage)?.animate?.([
        {translate: `0 ${before.top - item.top}px`}, {translate: '0 0'},
      ], {duration: 210, easing: 'ease-out'});
      if (before?.folded && !item.folded) getSection(stage)?.querySelector('.sb-phase-content')?.animate?.([
        {opacity: .15, transform:'rotateX(85deg)'}, {opacity: 1, transform:'rotateX(0deg)'},
      ], {duration: 180, easing: 'ease-out'});
      const content = foldingContent.get(stage);
      if (item.folded && content?.animate) {
        content.style.top = `${before.y - before.top}px`;
        content.inert = true;
        content.setAttribute('aria-hidden', 'true');
        getSection(stage).append(content);
        const animation = content.animate([{opacity:1, transform:'rotateX(0deg)'}, {opacity:0, transform:'rotateX(-85deg)'}],
          {duration: 140, easing: 'ease-out', fill: 'forwards'});
        animation.onfinish = () => content.remove();
      }
    }
    getArea().querySelector('.sb-board-links')?.animate?.([{opacity: 0}, {opacity: 1}], {duration: 220});
  }

  function markActive() {
    for (const node of host.querySelectorAll('[data-sb-section]')) {
      node.classList.toggle('is-active', node.dataset.sbSection === getBoard().stage);
    }
  }

  // The phase at this height on screen. For a folded one, the nearest open phase, below it first.
  function stageAt(clientY) {
    if (!getArea() || !camera.view) return getBoard().stage;
    const y = camera.worldY(clientY);
    const phases = [...layout.entries()];
    const phase = phases.find(([, item]) => y < item.bottom) || phases.at(-1);
    if (!phase?.[1].folded) return phase?.[0];
    const index = phases.indexOf(phase);
    return phases.slice(index + 1).find(([, item]) => !item.folded)?.[0] ||
      phases.slice(0, index).reverse().find(([, item]) => !item.folded)?.[0];
  }

  // The frames, arrows and lanes of the active phase, around cards that are being dragged.
  function paintShapes(cards) {
    const {stage} = getBoard(), {selectedLink} = getState();
    const layer = getSection()?.querySelector('.sb-shapes');
    const laneLayer = getSection()?.querySelector('.sb-lanes');
    if (laneLayer) laneLayer.outerHTML = lanes({...frame(), cards});
    if (layer && (frame().groups?.length || frame().links?.length)) {
      layer.outerHTML = shapesMarkup({...frame(), cards: visibleCards({...frame(), cards})}, stage,
        {selectedLink: selectedLink?.stage === stage ? selectedLink.id : undefined});
    }
    if (getBoard().gates || getBoard().links?.length) {
      const links = getArea()?.querySelector('.sb-board-links');
      if (links) links.outerHTML = markup.boardLinks(cards);
    }
  }

  function paintResized(card, changed) {
    const node = getSection().querySelector(`[data-sb-card="${CSS.escape(card.id)}"]`);
    node.style.cssText = position(changed);
    const visual = node.querySelector('.sb-preview') || node;
    visual.style.height = changed.h + 'px';
    paintShapes(frame().cards.map(item => item === card ? changed : item));
  }

  // Follow a resize without redrawing the cards.
  function placeFields() {
    layout = layoutPhases([...layout.keys()]);
    for (const [stage, {top}] of layout) getSection(stage).style.top = `${top}px`;
    host.querySelector('.sb-field-end').style.top = `${[...layout.values()].at(-1).bottom}px`;
    const links = getArea().querySelector('.sb-board-links');
    if (links) links.outerHTML = markup.boardLinks();
  }

  return { render, markActive, stageAt, paintShapes, paintResized, placeFields, get layout() { return layout; } };
}
