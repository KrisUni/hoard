// Selective merging (Canvas 1.21): bring single cards of an alternative into the main direction.
// Each incoming card swaps places with the same object in Main. The replaced card moves into the alternative's lane:
// it is moved aside, never deleted. Cards keep their ids, revisions and approvals, so every approval and every pin on
// them stays valid. Only an explicit choice moves the pick.
// An object is identified by objectOf() (alternatives.js), which survives the removal of the card it started from.
// Where the target is not unique, or ancestry is missing, the person chooses; a card is never silently treated as new.
// mergeImpact() lists what depends on a set of cards; merging, card removal and lane discard share it.

import { MAIN, branchById, laneOf, laneCards, lanePlacement, pruneBranches, objectOf, mainName } from './alternatives.js';
import { versionOf } from './timeline.js';

const activeApproval = (frame) => (frame?.approvals || []).find((a) => a.id === frame.approvalId) || null;
const drafts = (cards) => cards.filter((card) => card.kind !== 'note');
const caption = (card) => card?.caption || 'Untitled';
const pinnedNotes = (frame, id) => (frame.cards || []).filter((card) => card.kind === 'note' && card.pin?.cardId === id);
const byId = (frame, id) => (frame.cards || []).find((card) => card.id === id) || null;
export const NEW = '@new';
export const SKIP = '@skip';

// Cards in lane `target` (Main by default) that are the same object as `card`.
export function sameObjectIn(frame, card, target = MAIN) {
  const object = objectOf(frame, card);
  return drafts(laneCards(frame, target)).filter((item) => objectOf(frame, item) === object);
}
export const sameObjectInMain = (frame, card) => sameObjectIn(frame, card, MAIN);
// A lane's name for dialogs and the merge record.
export const laneName = (frame, lane) => lane === MAIN ? mainName(frame) : (() => { const b = branchById(frame, lane); return b ? `${b.letter} · ${b.name}` : ''; })();

// What each chosen alternative card would do. Status per pair:
//   replace  exactly one Main card is the same object, and no other chosen card claims it
//   new      the card was made in the alternative (no ancestry) and Main has no card for its object
//   choose   ancestry is missing or ambiguous, or several chosen cards claim one Main card: the person decides
// Throws with a reason when the selection cannot merge at all.
// `target` is the lane the cards go into: Main, or any other lane of the phase (1.21).
export function replacePlan(frame, ids, target = MAIN) {
  const chosen = drafts((frame?.cards || []).filter((card) => ids.includes(card.id)));
  if (!chosen.length) throw new Error('Select a draft to bring in.');
  const lanes = new Set(chosen.map((card) => laneOf(frame, card)));
  if (lanes.size > 1) throw new Error('Choose cards from one lane at a time.');
  const lane = [...lanes][0];
  if (target !== MAIN && !branchById(frame, target)) throw new Error('That lane is no longer on this phase.');
  if (lane === target) throw new Error(`These cards are already in ${laneName(frame, target)}.`);
  const main = drafts(laneCards(frame, target));
  const pairs = chosen.map((incoming) => {
    const matches = sameObjectIn(frame, incoming, target);
    const tracked = !!(incoming.alternativeOf || incoming.object);
    if (matches.length === 1) return { incoming, outgoing: matches[0], status: 'replace', candidates: matches, reason: '' };
    if (!matches.length && !tracked) return { incoming, outgoing: null, status: 'new', candidates: main, reason: '' };
    return { incoming, outgoing: null, status: 'choose', candidates: matches.length ? matches : main,
      reason: matches.length ? `${laneName(frame, target)} has ${matches.length} cards for this object` : 'The card it came from is no longer on this phase' };
  });
  // Two chosen cards for one Main card: neither is assumed.
  const claims = new Map();
  for (const pair of pairs) if (pair.outgoing) claims.set(pair.outgoing.id, (claims.get(pair.outgoing.id) || 0) + 1);
  for (const pair of pairs) {
    if (pair.outgoing && claims.get(pair.outgoing.id) > 1) {
      Object.assign(pair, { status: 'choose', candidates: [pair.outgoing], reason: `Another chosen card also replaces ${caption(pair.outgoing)}`, outgoing: null });
    }
  }
  return { lane, target, branch: branchById(frame, lane), pairs };
}

// Apply the person's choices (incoming id → Main card id, NEW or SKIP) to a plan. Every replaced Main card must be
// unique. Returns the final pairs [{ incoming, outgoing|null }].
export function resolvePlan(frame, plan, choices = {}) {
  const out = [];
  for (const pair of plan.pairs) {
    if (pair.status !== 'choose') { out.push({ incoming: pair.incoming, outgoing: pair.outgoing }); continue; }
    const choice = choices[pair.incoming.id];
    if (!choice) throw new Error(`Choose what ${caption(pair.incoming)} replaces.`);
    if (choice === SKIP) continue;
    if (choice === NEW) { out.push({ incoming: pair.incoming, outgoing: null }); continue; }
    const chosenCard = drafts(laneCards(frame, plan.target || MAIN)).find((card) => card.id === choice);
    if (!chosenCard) throw new Error(`${caption(pair.incoming)}: the chosen card is no longer there.`);
    out.push({ incoming: pair.incoming, outgoing: chosenCard });
  }
  const seen = new Map();
  for (const { incoming, outgoing } of out) {
    if (!outgoing) continue;
    if (seen.has(outgoing.id)) throw new Error(`${caption(seen.get(outgoing.id))} and ${caption(incoming)} both replace ${caption(outgoing)}. Choose one.`);
    seen.set(outgoing.id, incoming);
  }
  if (!out.length) throw new Error('Nothing to replace.');
  return out;
}

// The exact state a confirmation depends on: board, phase, lanes, cards, their shown revisions, pick and approval.
export function planKey(boardId, stage, frame, pairs) {
  return JSON.stringify([boardId, stage, frame.pick || null, frame.approvalId || null, pairs.map(({ incoming, outgoing }) => [
    incoming.id, incoming.revisionId || '', laneOf(frame, incoming), outgoing?.id || null, outgoing?.revisionId || '', outgoing ? laneOf(frame, outgoing) : null])]);
}

function move(frame, card, x, y, branch) {
  const dx = x - (Number(card.x) || 0), dy = y - (Number(card.y) || 0);
  const notes = pinnedNotes(frame, card.id);
  for (const item of [card, ...notes]) {
    item.x = (Number(item.x) || 0) + dx;
    item.y = (Number(item.y) || 0) + dy;
    if (branch) item.branch = branch; else delete item.branch;
  }
  return notes.map((note) => note.id);
}

// Frames and arrows after a swap: card ids swap so each lane keeps its layout; notes that travelled with their card
// leave frames of the other lane and join their card's frame; an arrow left crossing lanes points at the swapped card
// it meant (21-G).
function reconcileLayout(frame, swapped, movedNotes) {
  const lane = (key) => {
    if (String(key).startsWith('@frame/')) {
      const group = (frame.groups || []).find((g) => `@frame/${g.id}` === key);
      const member = group && (group.cardIds || []).map((id) => byId(frame, id)).find((card) => card && !movedNotes.has(card.id));
      return member ? laneOf(frame, member) : null;
    }
    const card = byId(frame, key);
    return card ? laneOf(frame, card) : null;
  };
  for (const group of frame.groups || []) {
    group.cardIds = (group.cardIds || []).map((id) => swapped.get(id) || id);
  }
  for (const group of frame.groups || []) {
    const home = (group.cardIds || []).map((id) => byId(frame, id)).find((card) => card && !movedNotes.has(card.id));
    if (!home) continue;
    const homeLane = laneOf(frame, home);
    const leaving = group.cardIds.filter((id) => movedNotes.has(id) && laneOf(frame, byId(frame, id)) !== homeLane);
    group.cardIds = group.cardIds.filter((id) => !leaving.includes(id));
    for (const id of leaving) {
      const note = byId(frame, id);
      const target = (frame.groups || []).find((g) => g !== group && g.cardIds?.includes(note.pin?.cardId));
      if (target && !target.cardIds.includes(id)) target.cardIds.push(id);
    }
  }
  for (const link of frame.links || []) {
    link.from = swapped.get(link.from) || link.from;
    link.to = swapped.get(link.to) || link.to;
    for (const [end, other] of [['from', 'to'], ['to', 'from']]) {
      const back = [...swapped].find(([, to]) => to === link[end])?.[0];
      if (back && lane(link[end]) !== lane(link[other]) && lane(back) === lane(link[other])) link[end] = back;
    }
  }
  frame.groups = (frame.groups || []).filter((g) => (g.cardIds || []).length);
}

// Apply resolved pairs in place. `prefer` moves the pick to an incoming card when the card it replaces holds the pick;
// approvals are never touched. Records the merge on the phase (frame.merges) with exact revision ids for the timeline.
export function applyReplace(frame, plan, pairs, { prefer = false, stamp = new Date().toISOString(), id = `merge-${Date.now().toString(36)}` } = {}) {
  const { lane } = plan;
  const target = plan.target || MAIN;
  const into = target === MAIN ? null : target, back = lane === MAIN ? null : lane;
  const record = { id, created: stamp, lane, laneName: laneName(frame, lane), ...(target !== MAIN && { target, targetName: laneName(frame, target) }), cards: [] };
  let pickMoved = false;
  const swapped = new Map(), movedNotes = new Set();
  for (const { incoming, outgoing } of pairs) {
    if (outgoing) {
      const at = { x: Number(incoming.x) || 0, y: Number(incoming.y) || 0 };
      move(frame, incoming, Number(outgoing.x) || 0, Number(outgoing.y) || 0, into).forEach((n) => movedNotes.add(n));
      move(frame, outgoing, at.x, at.y, back).forEach((n) => movedNotes.add(n));
      swapped.set(incoming.id, outgoing.id).set(outgoing.id, incoming.id);
      if (prefer && frame.pick === outgoing.id) { frame.pick = incoming.id; pickMoved = true; }
    } else {
      const spot = lanePlacement(frame, target) || { x: Number(incoming.x) || 0, y: Number(incoming.y) || 0 };
      move(frame, incoming, spot.x, spot.y, into).forEach((n) => movedNotes.add(n));
    }
    record.cards.push({ in: incoming.id, inRevision: incoming.revisionId || '', out: outgoing?.id || null, outRevision: outgoing?.revisionId || '' });
  }
  reconcileLayout(frame, swapped, movedNotes);
  frame.merges = [...(frame.merges || []), record];
  pruneBranches(frame);
  return { record, pickMoved };
}

// What depends on each card. Pure: the storyboard passes everything in.
// ctx: { board, boards, stage, stages (ordered keys), labels (stage → label), jobs, jobsUnknown, locked(cardId), inputsChanged(card) }
export function mergeImpact(ctx, cards) {
  const { board, boards = [], stage, stages = [], labels = {}, jobs = [], locked = () => false, inputsChanged = () => false } = ctx;
  const frame = board.frames[stage];
  const active = activeApproval(frame);
  const later = stages.slice(stages.indexOf(stage) + 1);
  const v = (card, id) => versionOf(card, id);
  return drafts(cards).map((card) => {
    const pins = later.flatMap((key) => {
      const approval = activeApproval(board.frames[key]);
      return (approval?.dependencies || []).filter((pin) => pin.boardId === board.id && pin.stage === stage && pin.cardId === card.id)
        .map((pin) => ({ label: labels[key] || key, revisionId: pin.revisionId, version: v(card, pin.revisionId) }));
    });
    const children = boards.filter((item) => item.parent?.boardId === board.id && item.parent.stage === stage && item.parent.cardId === card.id)
      .map((item) => item.title || 'Untitled storyboard');
    const earlier = (frame.approvals || []).filter((a) => a.cardId === card.id && a !== active);
    return {
      card, caption: caption(card), shown: v(card, card.revisionId),
      pick: frame.pick === card.id, approved: active?.cardId === card.id,
      approvedVersion: active?.cardId === card.id ? v(card, active.revisionId) : 0,
      earlierApprovals: earlier.length, earlierVersions: [...new Set(earlier.map((a) => v(card, a.revisionId)))].filter(Boolean),
      downstream: [...new Set(pins.map((pin) => pin.label))], pins, children,
      descendants: drafts(frame.cards || []).filter((item) => item.alternativeOf === card.id).map(caption),
      jobs: jobs.filter((job) => ['queued', 'working'].includes(job.status) && job.board === board.id && job.route?.card === card.id).length,
      jobsUnknown: !!ctx.jobsUnknown, locked: !!locked(card.id), inputsChanged: !!inputsChanged(card),
    };
  });
}

// True when an impact entry has anything worth confirming before a card leaves Main or the board.
export const holdsSomething = (entry) => !!(entry.pick || entry.approved || entry.earlierApprovals || entry.downstream.length ||
  entry.children.length || entry.descendants?.length || entry.jobs || entry.locked);

// Reasons that block a merge. Approvals do not block: they stay with their card (decided for 1.21).
export function mergeBlockers(pairs, impact, into = 'Main') {
  const by = new Map(impact.map((entry) => [entry.card.id, entry]));
  const out = [];
  if (impact.some((entry) => entry.jobsUnknown)) out.push('Hoard could not check running agent jobs. Try again.');
  for (const { incoming, outgoing } of pairs) {
    for (const card of [incoming, outgoing].filter(Boolean)) {
      const entry = by.get(card.id);
      if (!entry) continue;
      if (entry.locked) out.push(`${entry.caption} is locked. Unlock it in Library → Hoard assets first.`);
      if (entry.jobs) out.push(`An agent job is still working on ${entry.caption}. Wait for it or cancel it.`);
    }
    const entry = by.get(incoming.id);
    if (entry?.inputsChanged) out.push(`The inputs of ${entry.caption} changed since it was made. Review it before bringing it into ${into}.`);
  }
  return [...new Set(out)];
}

// Reasons that block removing cards: the pick and the active approval must be resolved first (19-B).
export function removalBlockers(impact) {
  return impact.flatMap((entry) => [
    entry.approved ? `${entry.caption} holds the approval of this phase. Approve another draft first, or keep it.` : '',
    entry.pick && !entry.approved ? `${entry.caption} is the preferred draft. Choose another draft first.` : '',
    entry.locked ? `${entry.caption} is locked. Unlock it in Library → Hoard assets first.` : '',
  ].filter(Boolean));
}

// Words for one impact entry, for the confirmation dialogs. Revisions are named so the approved one is never confused
// with the one shown (21-D).
export function impactWords(entry) {
  const pinned = entry.pins?.length ? entry.pins.map((pin) => `${pin.label} is approved on ${pin.version ? `v${pin.version}` : 'an earlier revision'}`).join(', ') : '';
  return [
    entry.approved ? `holds the approval of this phase on v${entry.approvedVersion || '?'}${entry.approvedVersion !== entry.shown ? ` (v${entry.shown} is shown)` : ''}` : '',
    entry.pick && !entry.approved ? 'is the preferred draft' : '',
    entry.earlierApprovals ? `was approved earlier${entry.earlierVersions?.length ? ` on ${entry.earlierVersions.map((n) => `v${n}`).join(', ')}` : ''}` : '',
    pinned,
    entry.children.length ? `storyboard ${entry.children.join(', ')} references it` : '',
    entry.descendants?.length ? `${entry.descendants.join(', ')} ${entry.descendants.length === 1 ? 'was' : 'were'} branched from it` : '',
    entry.jobs ? 'an agent job is working on it' : '',
    entry.locked ? 'locked' : '',
    entry.inputsChanged ? 'its inputs changed' : '',
  ].filter(Boolean);
}
