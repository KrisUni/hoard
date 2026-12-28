import {setPick} from './picks.js';
// Version paths: which card was made from which, across the gates of one board.
// Agent drafts pin their inputs and approvals pin theirs, so a path is read from the board, not stored on it.
// The lit path is the picked card of each gate. Each card keeps its own approval, so every path keeps its own too.
import {cardBox} from './alternatives.js';

const drafts = frame => (frame?.cards || []).filter(card => card.kind !== 'note');
const find = (board, {stage, cardId}) => drafts(board.frames[stage]).find(card => card.id === cardId);

// The approval that speaks for one card, whichever path is lit. The same rule as _Boards.approval in registry.py.
export function decisionOn(frame, cardId) {
  if (!drafts(frame).some(card => card.id === cardId)) return undefined;
  const decisions = (frame.approvals || []).filter(entry => entry.cardId === cardId);
  return decisions.find(entry => entry.id === frame.approvalId) || decisions.at(-1);
}

// The cards in earlier gates that this one was made from. The first source that names any wins:
// the draft's own pins, the path that was lit when a file was added, its approval, then arrows drawn by a person.
// A path has one card per gate, so the last input from a gate wins: a run saves the references it was given last.
function inputs(board, stage, card, version = card.revisionId) {
  const order = board.gates.map(gate => gate.id);
  const active = card.revisions?.find(revision => revision.id === version);
  const arrows = (board.links || []).filter(link => link.to.stage === stage && link.to.cardId === card.id).map(link => link.from);
  for (const pins of [active?.dependencies, card.madeFrom, decisionOn(board.frames[stage], card.id)?.dependencies, arrows]) {
    const known = (pins || []).filter(pin => (!pin.boardId || pin.boardId === board.id) &&
      order.indexOf(pin.stage) < order.indexOf(stage) && find(board, pin));
    if (known.length) return [...new Map(known.map(pin => [pin.stage, pin])).values()];
  }
  return [];
}

// Every card behind this one, as gate -> card id. The nearest input wins.
function ancestors(board, stage, card, version) {
  const found = new Map(), queue = inputs(board, stage, card, version);
  for (const pin of queue) {
    if (found.has(pin.stage)) continue;
    found.set(pin.stage, pin.cardId);
    queue.push(...inputs(board, pin.stage, find(board, pin), pin.revisionId));
  }
  return found;
}

const agrees = (behind, path) => [...behind].every(([stage, cardId]) => !path.has(stage) || path.get(stage) === cardId);

export function litPath(board) {
  return new Map(board.gates.flatMap(({id}) => board.frames[id].pick ? [[id, board.frames[id].pick]] : []));
}
export const fitsPath = (board, stage, card) => agrees(ancestors(board, stage, card), litPath(board));
export function offPath(board, stage, card) {
  const {pick} = board.frames[stage];
  return card.kind !== 'note' && pick !== card.id && (!!pick || !fitsPath(board, stage, card));
}

// Light the path through one card: what it was made from, then for every other gate the card that belongs with those.
export function followPath(board, stage, cardId) {
  const path = ancestors(board, stage, find(board, {stage, cardId})).set(stage, cardId);
  for (const {id} of board.gates) {
    const frame = board.frames[id];
    if (!path.has(id)) {
      const known = drafts(frame).filter(card => {
        const behind = ancestors(board, id, card);
        return behind.size && agrees(behind, path);
      });
      const picked = drafts(frame).find(card => card.id === frame.pick);
      const next = known.find(card => card === picked) || known.findLast(card => decisionOn(frame, card.id)) || known.at(-1) ||
        (picked && !ancestors(board, id, picked).size ? picked : null);
      path.set(id, next?.id ?? null);
    }
    if (board.gates.find(g => g.id === id).locked) continue;
    if (frame.pick !== path.get(id)) setPick(frame, drafts(frame).find(c => c.id === path.get(id)), 'path');
    frame.approvalId = decisionOn(frame, frame.pick)?.id || null;
    if (frame.passed?.cardId !== frame.pick) delete frame.passed;
  }
}

// One string per direct input. An input behind another input is already on the way, so it gets no string of its own.
// `stages` is gate -> {cards, y} for what is on screen; a string skips over folded gates and collapsed lanes.
export function strings(board, stages) {
  const box = ({stage, cardId}) => {
    const card = stages.get(stage)?.cards.find(entry => entry.id === cardId);
    return card && cardBox({...card, y: card.y + stages.get(stage).y});
  };
  const direct = (stage, card, version) => {
    const pins = inputs(board, stage, card, version);
    const behind = pins.map(pin => ancestors(board, pin.stage, find(board, pin), pin.revisionId));
    return pins.filter(pin => !behind.some(found => found.get(pin.stage) === pin.cardId))
      .flatMap(pin => box(pin) ? [pin] : direct(pin.stage, find(board, pin), pin.revisionId));
  };
  const path = litPath(board);
  return [...stages].flatMap(([stage, {cards}]) => cards.filter(card => card.kind !== 'note').flatMap(card => {
    const ends = new Map(direct(stage, card).map(pin => [`${pin.stage}/${pin.cardId}`, pin]));
    return [...ends.values()].map(pin => ({from: {stage: pin.stage, cardId: pin.cardId, ...(pin.revisionId && {revisionId:pin.revisionId})}, to: {stage, cardId: card.id},
      a: box(pin), b: box({stage, cardId: card.id}),
      lit: path.get(stage) === card.id && path.get(pin.stage) === pin.cardId}));
  }));
}

// The card one step down (1) or up (-1) a card's string. At a fork the lit path wins, then the nearest gate.
export function nextOnPath(board, stages, {stage, cardId}, step) {
  const order = board.gates.map(gate => gate.id);
  const [near, far] = step > 0 ? ['from', 'to'] : ['to', 'from'];
  const distance = string => Math.abs(order.indexOf(string[far].stage) - order.indexOf(stage));
  return strings(board, stages).filter(string => string[near].stage === stage && string[near].cardId === cardId)
    .sort((one, two) => two.lit - one.lit || distance(one) - distance(two))[0]?.[far];
}

export function stringsMarkup(board, stages) {
  const list = strings(board, stages).sort((one, two) => one.lit - two.lit);
  if (!list.length) return '';
  return `<svg class="sb-strings" width="1" height="1" aria-hidden="true">${list.map(({a, b, lit}) => {
    const x1 = a.x + a.w / 2, y1 = a.y + a.h, x2 = b.x + b.w / 2, y2 = b.y;
    const bend = Math.max(60, Math.abs(y2 - y1) / 2);
    const d = `M${x1} ${y1} C${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}`;
    return lit ? `<g class="is-lit"><path class="sb-string-glow" d="${d}"/><path d="${d}"/><path class="sb-string-flow" d="${d}"/><circle cx="${x1}" cy="${y1}" r="6"/><circle cx="${x2}" cy="${y2}" r="6"/></g>`
      : `<path d="${d}"/>`;
  }).join('')}</svg>`;
}
