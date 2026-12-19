// Canvas 1.21: selective merging and dependency validation (web/merge.js).
import assert from 'node:assert/strict';
import { createAlternative, laneOf, MAIN, laneCards } from '../web/alternatives.js';
import { replacePlan, applyReplace, counterpartInMain, mergeImpact, mergeBlockers, holdsSomething, impactWords } from '../web/merge.js';
import { cardTimeline, mergesOf, timelineMarkup } from '../web/timeline.js';

let n = 0;
const makeId = () => `id-${++n}`;
const rev = (id) => ({ id, title: id, url: `/drafts/${id}.png`, kind: 'Concept art', sha256: id });
const card = (id, x, extra = {}) => ({ id, kind: 'draft', x, y: 0, w: 275, h: 155, caption: id, revisionId: `${id}-1`, revisions: [rev(`${id}-1`)], ...extra });
function phase() {
  return { cards: [card('bridge', 0), card('pillar', 320), card('gate', 640),
    { id: 'moss', kind: 'note', x: 320, y: 260, caption: 'Moss', text: 'mossy', pin: { cardId: 'pillar', revisionId: 'pillar-1' } }],
  pick: 'pillar', evidence: {}, approvals: [{ id: 'ok', cardId: 'pillar', revisionId: 'pillar-1', dependencies: [], snapshot: { caption: 'pillar', revision: rev('pillar-1') } }],
  approvalId: 'ok', groups: [{ id: 'group-1', cardIds: ['bridge', 'pillar'] }], links: [{ id: 'link-1', from: 'bridge', to: 'pillar' }] };
}

// A layout alternative of the whole phase, then replace one object.
{
  const frame = phase();
  const { branch, copies } = createAlternative(frame, ['bridge', 'pillar', 'gate'], { name: 'Stone', stamp: 't0', makeId });
  const pillarB = copies.find((c) => c.alternativeOf === 'pillar');
  const noteB = copies.find((c) => c.kind === 'note');
  assert.equal(counterpartInMain(frame, pillarB).id, 'pillar');
  const approvals = JSON.stringify(frame.approvals);
  const before = { main: { x: 320, y: 0 }, alt: { x: pillarB.x, y: pillarB.y } };
  const plan = replacePlan(frame, [pillarB.id]);
  assert.equal(plan.lane, branch.id);
  assert.deepEqual(plan.pairs.map((p) => [p.incoming.id, p.outgoing.id]), [[pillarB.id, 'pillar']]);
  const { record, pickMoved } = applyReplace(frame, plan, { prefer: false, stamp: 't1', id: 'm1' });
  assert.equal(pickMoved, false);
  assert.equal(laneOf(frame, pillarB), MAIN, 'the alternative card is now in Main');
  assert.equal(laneOf(frame, frame.cards.find((c) => c.id === 'pillar')), branch.id, 'the replaced card moved aside, not deleted');
  assert.deepEqual([pillarB.x, pillarB.y], [before.main.x, before.main.y], 'the incoming card takes the replaced card\'s place');
  const old = frame.cards.find((c) => c.id === 'pillar');
  assert.deepEqual([old.x, old.y], [before.alt.x, before.alt.y]);
  assert.equal(noteB.branch, undefined, 'pinned notes travel with the incoming card');
  assert.equal(frame.cards.find((c) => c.id === 'moss').branch, branch.id, 'and with the replaced card');
  assert.equal(JSON.stringify(frame.approvals), approvals, 'approvals never change');
  assert.equal(frame.pick, 'pillar', 'the pick stays without explicit consent');
  assert.ok(frame.groups[0].cardIds.includes(pillarB.id) && frame.groups[0].cardIds.includes('bridge'), 'Main keeps its frame around the swapped card');
  assert.equal(frame.links[0].to, pillarB.id, 'Main\'s arrows point at the card now in Main');
  assert.deepEqual(record.cards, [{ in: pillarB.id, inRevision: pillarB.revisionId, out: 'pillar', outRevision: 'pillar-1' }]);
  assert.equal(mergesOf(frame, pillarB.id)[0].role, 'in');
  assert.equal(mergesOf(frame, 'pillar')[0].role, 'out');
  // Swapping back is the same operation from the other side.
  const back = replacePlan(frame, ['pillar']);
  assert.equal(back.pairs[0].outgoing.id, pillarB.id);
  applyReplace(frame, back, { prefer: true, stamp: 't2', id: 'm2' });
  assert.equal(laneOf(frame, old), MAIN);
  assert.equal(frame.merges.length, 2);
  // The timeline names merges and offers Use in Main from a Main card.
  const tl = cardTimeline(frame, old);
  assert.equal(tl.inMain, true);
  assert.equal(tl.merges.length, 2);
  const html = timelineMarkup(tl, { esc: (s) => String(s), button: (a, l, i, o = {}) => `<button data-a="${a}" value="${o.value}">${l}</button>`, thisCard: old });
  assert.ok(html.includes('Brought into Main from') && html.includes('Moved aside to'));
  assert.ok(html.includes(`data-a="replace-main" value="${pillarB.id}"`), 'Use in Main from Also in');
}

// Prefer moves the pick only when the replaced card holds it.
{
  const frame = phase();
  const { copies } = createAlternative(frame, ['pillar'], { stamp: 't0', makeId });
  const { pickMoved } = applyReplace(frame, replacePlan(frame, [copies.find((c) => c.kind !== 'note').id]), { prefer: true });
  assert.equal(pickMoved, true);
  assert.equal(frame.approvals.length, 1);
  assert.equal(frame.approvalId, 'ok', 'the approval stays on the old card');
}

// A card new in the alternative is added to Main; an emptied lane is pruned.
{
  const frame = phase();
  const { branch, copies } = createAlternative(frame, ['gate'], { stamp: 't0', makeId });
  const extra = card('tower', copies[0].x, { y: 300, branch: branch.id });
  frame.cards.push(extra);
  const plan = replacePlan(frame, [extra.id]);
  assert.equal(plan.pairs[0].outgoing, null);
  applyReplace(frame, plan);
  assert.equal(laneOf(frame, extra), MAIN);
  assert.ok(extra.y > 155, 'placed under Main\'s cards');
  assert.ok(laneCards(frame, branch.id).length, 'the lane still holds the gate alternative');
}

// Choices that cannot merge.
{
  const frame = phase();
  assert.throws(() => replacePlan(frame, ['bridge']), /already in the main direction/);
  assert.throws(() => replacePlan(frame, ['moss']), /Select a draft/);
  const a = createAlternative(frame, ['bridge'], { stamp: 't0', makeId }).copies[0];
  const b = createAlternative(frame, ['gate'], { stamp: 't0', makeId }).copies[0];
  assert.throws(() => replacePlan(frame, [a.id, b.id]), /one alternative at a time/);
}

// Impact: approvals in later phases, child boards, jobs, locks and changed inputs.
{
  const concept = phase();
  const build = { cards: [], approvals: [{ id: 'b1', cardId: 'x', revisionId: 'x-1', dependencies: [{ boardId: 'board', stage: 'concept', cardId: 'pillar', revisionId: 'pillar-1' }] }], approvalId: 'b1' };
  const board = { id: 'board', frames: { concept, build } };
  const child = { id: 'child', title: 'Pillar detail', parent: { boardId: 'board', stage: 'concept', cardId: 'pillar', revisionId: 'pillar-1' } };
  const { copies } = createAlternative(concept, ['pillar'], { stamp: 't0', makeId });
  const incoming = copies.find((c) => c.kind !== 'note');
  const ctx = { board, boards: [board, child], stage: 'concept', stages: ['concept', 'build'], labels: { build: 'Build' },
    jobs: [{ status: 'working', board: 'board', route: { card: 'pillar' } }, { status: 'ready', board: 'board', route: { card: incoming.id } }],
    locked: () => false, inputsChanged: () => false };
  const impact = mergeImpact(ctx, [incoming, concept.cards.find((c) => c.id === 'pillar')]);
  const pillar = impact.find((e) => e.card.id === 'pillar');
  assert.deepEqual([pillar.pick, pillar.approved, pillar.downstream, pillar.children, pillar.jobs], [true, true, ['Build'], ['Pillar detail'], 1]);
  assert.equal(holdsSomething(impact.find((e) => e.card === incoming)), false, 'a finished job does not count');
  assert.ok(impactWords(pillar).includes('Build is approved on it'));
  const plan = replacePlan(concept, [incoming.id]);
  assert.deepEqual(mergeBlockers(plan, impact), ['An agent job is still working on pillar. Wait for it or cancel it.']);
  const quiet = mergeImpact({ ...ctx, jobs: [] }, [incoming, concept.cards.find((c) => c.id === 'pillar')]);
  assert.deepEqual(mergeBlockers(plan, quiet), [], 'approvals and downstream pins never block: they stay with their card');
  const locked = mergeImpact({ ...ctx, jobs: [], locked: (id) => id === 'pillar' }, [incoming, concept.cards.find((c) => c.id === 'pillar')]);
  assert.match(mergeBlockers(plan, locked)[0], /pillar is locked/);
  const changed = mergeImpact({ ...ctx, jobs: [], inputsChanged: (c) => c === incoming }, [incoming]);
  assert.match(mergeBlockers(plan, changed)[0], /inputs of .* changed/);
}

console.log('merge ok');
