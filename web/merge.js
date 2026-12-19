// Selective merging (Canvas 1.21): bring single cards of an alternative into the main direction.
// Each incoming card swaps places with its counterpart in Main (the same object, found through alternativeOf).
// The replaced card moves into the alternative's lane: it is moved aside, never deleted. Cards keep their ids,
// revisions and approvals, so every approval and every pin on them stays valid. Only an explicit choice moves the pick.
// mergeImpact() lists what depends on a set of cards; merging, card removal and lane discard share it.

import { MAIN, branchById, laneOf, mainCards, lanePlacement, pruneBranches } from './alternatives.js';
import { rootOf } from './timeline.js';

const activeApproval = (frame) => (frame?.approvals || []).find((a) => a.id === frame.approvalId) || null;
const drafts = (cards) => cards.filter((card) => card.kind !== 'note');
const caption = (card) => card?.caption || 'Untitled';
const pinnedNotes = (frame, id) => (frame.cards || []).filter((card) => card.kind === 'note' && card.pin?.cardId === id);

// The card in Main that `card` would replace: the nearest Main card on its alternativeOf chain, else any Main card
// for the same object. Null when the object is new in the alternative.
export function counterpartInMain(frame, card, taken = new Set()) {
  const main = drafts(mainCards(frame)).filter((item) => !taken.has(item.id));
  const seen = new Set();
  for (let id = card.alternativeOf; id && !seen.has(id); id = (frame.cards || []).find((c) => c.id === id)?.alternativeOf) {
    seen.add(id);
    const hit = main.find((item) => item.id === id);
    if (hit) return hit;
  }
  const root = rootOf(frame, card);
  return main.find((item) => rootOf(frame, item) === root) || null;
}

// Which Main cards the chosen alternative cards replace. Throws with a reason when the choice cannot merge.
export function replacePlan(frame, ids) {
  const chosen = drafts((frame?.cards || []).filter((card) => ids.includes(card.id)));
  if (!chosen.length) throw new Error('Select a draft in an alternative.');
  const lanes = new Set(chosen.map((card) => laneOf(frame, card)));
  if (lanes.has(MAIN)) throw new Error('These cards are already in the main direction.');
  if (lanes.size > 1) throw new Error('Choose cards from one alternative at a time.');
  const lane = [...lanes][0];
  const taken = new Set();
  const pairs = chosen.map((incoming) => {
    const outgoing = counterpartInMain(frame, incoming, taken);
    if (outgoing) taken.add(outgoing.id);
    return { incoming, outgoing };
  });
  return { lane, branch: branchById(frame, lane), pairs };
}

function move(frame, card, x, y, branch) {
  const dx = x - (Number(card.x) || 0), dy = y - (Number(card.y) || 0);
  for (const item of [card, ...pinnedNotes(frame, card.id)]) {
    item.x = (Number(item.x) || 0) + dx;
    item.y = (Number(item.y) || 0) + dy;
    if (branch) item.branch = branch; else delete item.branch;
  }
}

// Swap two card ids in frames (groups) and arrows, so each lane keeps its layout around the swapped cards.
function swapRefs(frame, a, b) {
  const swap = (id) => id === a ? b : id === b ? a : id;
  for (const group of frame.groups || []) group.cardIds = (group.cardIds || []).map(swap);
  for (const link of frame.links || []) { link.from = swap(link.from); link.to = swap(link.to); }
}

// Apply a plan in place. `prefer` moves the pick to an incoming card when the card it replaces holds the pick;
// approvals are never touched. Records the merge on the phase (frame.merges) for the timeline.
export function applyReplace(frame, plan, { prefer = false, stamp = new Date().toISOString(), id = `merge-${Date.now().toString(36)}` } = {}) {
  const { lane, branch, pairs } = plan;
  const record = { id, created: stamp, lane, laneName: branch ? `${branch.letter} · ${branch.name}` : '', cards: [] };
  let pickMoved = false;
  for (const { incoming, outgoing } of pairs) {
    if (outgoing) {
      const at = { x: Number(incoming.x) || 0, y: Number(incoming.y) || 0 };
      move(frame, incoming, Number(outgoing.x) || 0, Number(outgoing.y) || 0, null);
      move(frame, outgoing, at.x, at.y, lane);
      swapRefs(frame, incoming.id, outgoing.id);
      if (prefer && frame.pick === outgoing.id) { frame.pick = incoming.id; pickMoved = true; }
    } else {
      const spot = lanePlacement(frame, MAIN) || { x: Number(incoming.x) || 0, y: Number(incoming.y) || 0 };
      move(frame, incoming, spot.x, spot.y, null);
    }
    record.cards.push({ in: incoming.id, inRevision: incoming.revisionId || '', out: outgoing?.id || null, outRevision: outgoing?.revisionId || '' });
  }
  frame.merges = [...(frame.merges || []), record];
  pruneBranches(frame);
  return { record, pickMoved };
}

// What depends on each card, and what must stop an operation. Pure: the storyboard passes everything in.
// ctx: { board, boards, stage, stages (ordered keys), labels (stage → label), jobs, locked(cardId), inputsChanged(card) }
// Returns [{ card, pick, approved, earlierApprovals, downstream: [stage labels], children: [board titles], jobs, locked, inputsChanged }].
export function mergeImpact(ctx, cards) {
  const { board, boards = [], stage, stages = [], labels = {}, jobs = [], locked = () => false, inputsChanged = () => false } = ctx;
  const frame = board.frames[stage];
  const active = activeApproval(frame);
  const later = stages.slice(stages.indexOf(stage) + 1);
  return drafts(cards).map((card) => {
    const downstream = later.filter((key) => {
      const approval = activeApproval(board.frames[key]);
      return (approval?.dependencies || []).some((pin) => pin.boardId === board.id && pin.stage === stage && pin.cardId === card.id);
    }).map((key) => labels[key] || key);
    const children = boards.filter((item) => item.parent?.boardId === board.id && item.parent.stage === stage && item.parent.cardId === card.id)
      .map((item) => item.title || 'Untitled storyboard');
    return {
      card, caption: caption(card), pick: frame.pick === card.id, approved: active?.cardId === card.id,
      earlierApprovals: (frame.approvals || []).filter((a) => a.cardId === card.id && a !== active).length,
      downstream, children,
      jobs: jobs.filter((job) => ['queued', 'working'].includes(job.status) && job.board === board.id && job.route?.card === card.id).length,
      locked: !!locked(card.id), inputsChanged: !!inputsChanged(card),
    };
  });
}

// True when an impact entry has anything worth confirming before a card leaves Main or the board.
export const holdsSomething = (entry) => entry.pick || entry.approved || entry.downstream.length || entry.children.length || entry.jobs || entry.locked;

// Reasons that block a merge. Approvals do not block: they stay with their card (decided for 1.21).
export function mergeBlockers(plan, impact) {
  const by = new Map(impact.map((entry) => [entry.card.id, entry]));
  const out = [];
  for (const { incoming, outgoing } of plan.pairs) {
    for (const card of [incoming, outgoing].filter(Boolean)) {
      const entry = by.get(card.id);
      if (!entry) continue;
      if (entry.locked) out.push(`${entry.caption} is locked. Unlock it in Library → Hoard assets first.`);
      if (entry.jobs) out.push(`An agent job is still working on ${entry.caption}. Wait for it or cancel it.`);
    }
    const entry = by.get(incoming.id);
    if (entry?.inputsChanged) out.push(`The inputs of ${entry.caption} changed since it was made. Review it before bringing it into Main.`);
  }
  return [...new Set(out)];
}

// Words for one impact entry, for the confirmation dialogs.
export function impactWords(entry) {
  return [
    entry.approved ? 'holds the approval of this phase' : '',
    entry.pick && !entry.approved ? 'is the preferred draft' : '',
    entry.earlierApprovals ? `has ${entry.earlierApprovals} earlier ${entry.earlierApprovals === 1 ? 'approval' : 'approvals'}` : '',
    entry.downstream.length ? `${entry.downstream.join(', ')} ${entry.downstream.length === 1 ? 'is' : 'are'} approved on it` : '',
    entry.children.length ? `storyboard ${entry.children.join(', ')} references it` : '',
    entry.jobs ? 'an agent job is working on it' : '',
    entry.locked ? 'locked' : '',
    entry.inputsChanged ? 'its inputs changed' : '',
  ].filter(Boolean);
}

