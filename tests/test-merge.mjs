// Canvas 1.21: selective merging and dependency validation (web/merge.js), with the 1.21 and 1.19/1.20 audit cases.
import assert from 'node:assert/strict';
import { createAlternative, duplicateCards, promoteBranch, laneOf, MAIN, laneCards, objectOf } from '../web/alternatives.js';
import { replacePlan, resolvePlan, planKey, applyReplace, sameObjectInMain, mergeImpact, mergeBlockers, removalBlockers, removalAffectsOthers, holdsSomething, impactWords, NEW, SKIP } from '../web/merge.js';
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
const replaceAll = (frame, ids, opts = {}, choices = {}) => { const plan = replacePlan(frame, ids); return applyReplace(frame, plan, resolvePlan(frame, plan, choices), opts); };

// A layout alternative of the whole phase, then replace one object.
{
  const frame = phase();
  const { branch, copies } = createAlternative(frame, ['bridge', 'pillar', 'gate'], { name: 'Stone', stamp: 't0', makeId });
  const pillarB = copies.find((c) => c.alternativeOf === 'pillar');
  const noteB = copies.find((c) => c.kind === 'note');
  assert.equal(pillarB.object, 'pillar', 'an alternative records the object it is');
  assert.deepEqual(sameObjectInMain(frame, pillarB).map((c) => c.id), ['pillar']);
  const approvals = JSON.stringify(frame.approvals);
  const before = { main: { x: 320, y: 0 }, alt: { x: pillarB.x, y: pillarB.y } };
  const plan = replacePlan(frame, [pillarB.id]);
  assert.equal(plan.lane, branch.id);
  assert.deepEqual(plan.pairs.map((p) => [p.incoming.id, p.outgoing.id, p.status]), [[pillarB.id, 'pillar', 'replace']]);
  const { record, pickMoved } = applyReplace(frame, plan, resolvePlan(frame, plan), { prefer: false, stamp: 't1', id: 'm1' });
  assert.equal(pickMoved, false);
  assert.equal(laneOf(frame, pillarB), MAIN, 'the alternative card is now in Main');
  const old = frame.cards.find((c) => c.id === 'pillar');
  assert.equal(laneOf(frame, old), branch.id, 'the replaced card moved aside, not deleted');
  assert.deepEqual([pillarB.x, pillarB.y], [before.main.x, before.main.y]);
  assert.deepEqual([old.x, old.y], [before.alt.x, before.alt.y]);
  assert.equal(noteB.branch, undefined, 'pinned notes travel with the incoming card');
  assert.equal(frame.cards.find((c) => c.id === 'moss').branch, branch.id, 'and with the replaced card');
  assert.equal(JSON.stringify(frame.approvals), approvals, 'approvals never change');
  assert.equal(frame.pick, 'pillar', 'the pick stays without explicit consent');
  const mainGroup = frame.groups.find((g) => g.id === 'group-1');
  assert.deepEqual(mainGroup.cardIds.sort(), ['bridge', pillarB.id].sort(), 'Main keeps its frame around the swapped card');
  assert.equal(frame.links.find((l) => l.id === 'link-1').to, pillarB.id, "Main's arrows point at the card now in Main");
  assert.deepEqual(record.cards, [{ in: pillarB.id, inRevision: pillarB.revisionId, out: 'pillar', outRevision: 'pillar-1' }]);
  assert.equal(mergesOf(frame, pillarB.id)[0].role, 'in');
  assert.equal(mergesOf(frame, 'pillar')[0].role, 'out');
  // Swapping back is the same operation from the other side.
  const back = replacePlan(frame, ['pillar']);
  assert.equal(back.pairs[0].outgoing.id, pillarB.id);
  replaceAll(frame, ['pillar'], { prefer: true, stamp: 't2', id: 'm2' });
  assert.equal(laneOf(frame, old), MAIN);
  assert.equal(frame.merges.length, 2);
  // The timeline names merges with their versions and offers Use in Main from a Main card.
  old.caption = 'Renamed pillar';
  const tl = cardTimeline(frame, old);
  assert.equal(tl.inMain, true);
  assert.equal(tl.merges.length, 2);
  const html = timelineMarkup(tl, { esc: (s) => String(s), button: (a, l, i, o = {}) => `<button data-a="${a}" value="${o.value}">${l}</button>`, thisCard: old });
  assert.ok(html.includes('v1 brought into Main from') && html.includes('v1 moved aside to'));
  assert.ok(html.includes(`data-a="replace-main" value="${pillarB.id}"`), 'Use in Main from Also in');
  assert.ok(html.includes('data-sb-tl-scope'), '20-E: card versions and asset revisions are told apart');
}

// Prefer moves the pick only when the replaced card holds it; the approval stays.
{
  const frame = phase();
  const { copies } = createAlternative(frame, ['pillar'], { stamp: 't0', makeId });
  const { pickMoved } = replaceAll(frame, [copies.find((c) => c.kind !== 'note').id], { prefer: true });
  assert.equal(pickMoved, true);
  assert.equal(frame.approvalId, 'ok');
}

// A card made in the alternative is new; an emptied lane is pruned.
{
  const frame = phase();
  const { branch, copies } = createAlternative(frame, ['gate'], { stamp: 't0', makeId });
  const extra = card('tower', copies[0].x, { y: 300, branch: branch.id });
  frame.cards.push(extra);
  const plan = replacePlan(frame, [extra.id]);
  assert.equal(plan.pairs[0].status, 'new');
  applyReplace(frame, plan, resolvePlan(frame, plan));
  assert.equal(laneOf(frame, extra), MAIN);
  assert.ok(extra.y > 155, "placed under Main's cards");
  assert.ok(laneCards(frame, branch.id).length);
}

// 21-A: a second swap after the original was discarded never adds a duplicate to Main.
{
  const frame = phase();
  const a = createAlternative(frame, ['gate'], { name: 'A', stamp: 't0', makeId }).copies[0];
  const b = createAlternative(frame, ['gate'], { name: 'B', stamp: 't0', makeId }).copies[0];
  replaceAll(frame, [a.id]);
  assert.equal(replacePlan(frame, [b.id]).pairs[0].outgoing.id, a.id, 'B would replace A');
  // Remove the lane now holding the original gate.
  frame.cards = frame.cards.filter((c) => c.id !== 'gate');
  assert.equal(objectOf(frame, b), 'gate', 'the object survives the removal of its original');
  const plan = replacePlan(frame, [b.id]);
  assert.deepEqual([plan.pairs[0].status, plan.pairs[0].outgoing.id], ['replace', a.id]);
  replaceAll(frame, [b.id]);
  assert.equal(laneCards(frame, MAIN).filter((c) => objectOf(frame, c) === 'gate').length, 1, 'one gate in Main');
  // Older boards without `object`: a dangling alternativeOf still names the removed original.
  delete a.object; delete b.object;
  assert.equal(objectOf(frame, b), 'gate');
}

// 21-A: missing ancestry asks; two choices for one target ask; a duplicate stays independent.
{
  const frame = phase();
  const a = createAlternative(frame, ['gate'], { name: 'A', stamp: 't0', makeId }).copies[0];
  const a2 = duplicateCards(frame, [a.id], { stamp: 't0', makeId })[0];
  assert.equal(a2.object, undefined, 'a duplicate is not the same object');
  assert.equal(replacePlan(frame, [a2.id]).pairs[0].status, 'new');
  const b = createAlternative(frame, ['gate'], { name: 'B', stamp: 't0', makeId }).copies[0];
  const c = card('c', b.x, { y: 400, branch: b.branch, alternativeOf: b.id, object: 'gate' });
  frame.cards.push(c);
  const both = replacePlan(frame, [b.id, c.id]);
  assert.deepEqual(both.pairs.map((p) => p.status), ['choose', 'choose'], 'two cards claiming one Main card are not assumed');
  assert.throws(() => resolvePlan(frame, both, {}), /Choose what/);
  assert.throws(() => resolvePlan(frame, both, { [b.id]: 'gate', [c.id]: 'gate' }), /both replace gate/);
  const pairs = resolvePlan(frame, both, { [b.id]: 'gate', [c.id]: SKIP });
  assert.deepEqual(pairs.map((p) => [p.incoming.id, p.outgoing?.id]), [[b.id, 'gate']]);
  // A tracked card whose object has no card in Main (legacy chain broken in the middle) asks instead of adding a copy.
  const lost = card('lost', b.x, { y: 600, branch: b.branch, alternativeOf: 'vanished' });
  frame.cards.push(lost);
  const missing = replacePlan(frame, [lost.id]);
  assert.equal(missing.pairs[0].status, 'choose');
  assert.match(missing.pairs[0].reason, /no longer on this phase/);
  assert.equal(resolvePlan(frame, missing, { [lost.id]: NEW })[0].outgoing, null, 'adding as new needs an explicit choice');
}

// 21-B: the confirmation key changes when a shown revision, a lane, the pick or the approval changes.
{
  const frame = phase();
  const a = createAlternative(frame, ['pillar'], { stamp: 't0', makeId }).copies.find((c) => c.kind !== 'note');
  const pairs = resolvePlan(frame, replacePlan(frame, [a.id]));
  const key = planKey('board', 'concept', frame, pairs);
  a.revisions.push(rev('a-2')); a.revisionId = 'a-2';
  assert.notEqual(planKey('board', 'concept', frame, pairs), key);
}

// 21-G: a frame around a card and its pinned note, with an arrow from the note, stays inside its lane after the swap.
{
  const frame = phase();
  frame.groups = [{ id: 'group-1', cardIds: ['pillar', 'moss'] }];
  frame.links = [{ id: 'link-1', from: 'moss', to: 'pillar' }];
  const { copies, branch } = createAlternative(frame, ['pillar'], { stamp: 't0', makeId });
  const inc = copies.find((c) => c.kind !== 'note'), note = copies.find((c) => c.kind === 'note');
  const altGroup = frame.groups.find((g) => g.id !== 'group-1');
  const altLink = frame.links.find((l) => l.id !== 'link-1');
  assert.deepEqual(altGroup.cardIds.sort(), [inc.id, note.id].sort());
  replaceAll(frame, [inc.id]);
  const laneSet = (g) => new Set(g.cardIds.map((id) => laneOf(frame, frame.cards.find((c) => c.id === id))));
  for (const g of frame.groups) assert.equal(laneSet(g).size, 1, `frame ${g.id} stays in one lane`);
  assert.deepEqual(frame.groups.find((g) => g.id === 'group-1').cardIds.sort(), [inc.id, note.id].sort(), "Main's frame holds the incoming card and its note");
  assert.deepEqual(altGroup.cardIds.sort(), ['moss', 'pillar'], "the alternative's frame holds the replaced card and its note");
  assert.deepEqual([frame.links.find((l) => l.id === 'link-1').from, frame.links.find((l) => l.id === 'link-1').to], ['moss', 'pillar'], 'each arrow still points at the card its note is about');
  assert.deepEqual([altLink.from, altLink.to], [note.id, inc.id]);
  assert.equal(laneOf(frame, frame.cards.find((c) => c.id === 'pillar')), branch.id);
}

// 19-B: nested ancestry survives discarding the middle lane.
{
  const frame = phase();
  const a = createAlternative(frame, ['bridge'], { stamp: 't0', makeId }).copies[0];
  const b = createAlternative(frame, [a.id], { stamp: 't0', makeId }).copies[0];
  assert.equal(b.revisions[0].lineage.length, 2);
  frame.cards = frame.cards.filter((c) => c.id !== a.id);
  const tl = cardTimeline(frame, b);
  assert.ok(tl.rows.some((r) => r.ancestor && r.cardId === 'bridge'), 'B still reaches Main through its lineage');
  assert.deepEqual(tl.related.map((r) => r.cardId), ['bridge'], 'Also in still lists Main');
}

// 19-A: lane ids are never reused after discard or Make main.
{
  const frame = phase();
  const a = createAlternative(frame, ['bridge'], { stamp: 't0', makeId });
  frame.cards = frame.cards.filter((c) => c.branch !== a.branch.id);
  frame.branches = [];
  const b = createAlternative(frame, ['bridge'], { stamp: 't0', makeId });
  assert.notEqual(b.branch.id, a.branch.id);
  const demoted = promoteBranch(frame, b.branch.id);
  assert.ok(![a.branch.id, b.branch.id].includes(demoted.id));
}

// Impact: revisions named, approvals in later phases, child boards, jobs, locks, changed inputs; removal blockers.
{
  const concept = phase();
  concept.cards[1].revisions.push(rev('pillar-2')); concept.cards[1].revisionId = 'pillar-2';
  concept.pickInfo={revisionId:'pillar-1',by:'person'};
  const build = { pick:'x',cards:[{id:'x',revisionId:'x-1',revisions:[{id:'x-1',dependencies:[{boardId:'board',stage:'concept',cardId:'pillar',revisionId:'pillar-1'}]}]}], approvals: [{ id: 'b1', cardId: 'x', revisionId: 'x-1', dependencies: [{ boardId: 'board', stage: 'concept', cardId: 'pillar', revisionId: 'pillar-1' }] }], approvalId: 'b1' };
  const board = { id: 'board', frames: { concept, build } };
  const child = { id: 'child', title: 'Pillar detail', parent: { boardId: 'board', stage: 'concept', cardId: 'pillar', revisionId: 'pillar-1' } };
  const { copies } = createAlternative(concept, ['pillar'], { stamp: 't0', makeId });
  const incoming = copies.find((c) => c.kind !== 'note');
  const pillarCard = concept.cards.find((c) => c.id === 'pillar');
  const ctx = { board, boards: [board, child], stage: 'concept', stages: ['concept', 'build'], labels: { build: 'Build' },
    jobs: [{ status: 'working', board: 'board', route: { card: 'pillar' } }, { status: 'ready', board: 'board', route: { card: incoming.id } }] };
  const impact = mergeImpact(ctx, [incoming, pillarCard]);
  const pillar = impact.find((e) => e.card.id === 'pillar');
  assert.deepEqual([pillar.pick, pillar.approved, pillar.downstream, pillar.children, pillar.jobs, pillar.shown, pillar.approvedVersion], [true, true, ['Build'], ['Pillar detail'], 1, 2, 1]);
  assert.ok(impactWords(pillar).includes('is picked for this phase on v1 (v2 is shown)'), '21-D: the approved revision is named');
  assert.ok(impactWords(pillar).includes('Build is picked on v1'));
  assert.equal(holdsSomething(impact.find((e) => e.card === incoming)), false, 'a finished job does not count');
  const pairs = resolvePlan(concept, replacePlan(concept, [incoming.id]));
  assert.deepEqual(mergeBlockers(pairs, impact), ['An agent job is still working on pillar. Wait for it or cancel it.']);
  assert.deepEqual(mergeBlockers(pairs, mergeImpact({ ...ctx, jobs: [] }, [incoming, pillarCard])), [], 'approvals and pins never block a merge');
  assert.match(mergeBlockers(pairs, mergeImpact({ ...ctx, jobs: [], jobsUnknown: true }, [incoming]))[0], /could not check running agent jobs/, '21-B: unknown job status blocks');
  assert.match(mergeBlockers(pairs, mergeImpact({ ...ctx, jobs: [], locked: (id) => id === 'pillar' }, [incoming, pillarCard]))[0], /pillar is locked/);
  assert.match(mergeBlockers(pairs, mergeImpact({ ...ctx, jobs: [], inputsChanged: (c) => c === incoming }, [incoming]))[0], /inputs of .* changed/);
  // 21-D: earlier approvals alone are worth a warning.
  concept.approvals.push({ id: 'old', cardId: 'gate', revisionId: 'gate-1', dependencies: [] });
  const gate = mergeImpact(ctx, [concept.cards.find((c) => c.id === 'gate')])[0];
  assert.ok(holdsSomething(gate));
  assert.ok(impactWords(gate).includes('was approved earlier on v1'));
  assert.deepEqual(removalBlockers([pillar, gate]), []);
  assert.ok(removalAffectsOthers(pillar));
  assert.equal(removalAffectsOthers(gate), false);
  assert.match(removalBlockers([{...pillar, locked:true}])[0], /pillar is locked/);
}

// 1.21: merge into a lane other than Main, and from Main into an alternative.
{
  const frame = phase();
  const a = createAlternative(frame, ['gate'], { name: 'A', stamp: 't0', makeId });
  const b = createAlternative(frame, ['gate'], { name: 'B', stamp: 't0', makeId });
  const gateA = a.copies[0], gateB = b.copies[0];
  assert.throws(() => replacePlan(frame, [gateA.id], a.branch.id), /already in A · A/);
  const plan = replacePlan(frame, [gateB.id], a.branch.id);
  assert.deepEqual([plan.lane, plan.target, plan.pairs[0].outgoing.id], [b.branch.id, a.branch.id, gateA.id]);
  const { record } = applyReplace(frame, plan, resolvePlan(frame, plan), { id: 'm-ab' });
  assert.deepEqual([laneOf(frame, gateB), laneOf(frame, gateA)], [a.branch.id, b.branch.id], 'the cards swap between A and B');
  assert.equal(laneOf(frame, frame.cards.find((c) => c.id === 'gate')), MAIN, 'Main is untouched');
  assert.deepEqual([record.target, record.targetName, record.laneName], [a.branch.id, 'A · A', 'B · B']);
  const html = timelineMarkup(cardTimeline(frame, gateB), { esc: String, button: () => '', thisCard: gateB });
  assert.match(html, /brought into A · A from B · B, replacing gate v1/);
  // From Main into an alternative: the Main card goes in, the alternative's card comes to Main.
  const back = replacePlan(frame, ['gate'], b.branch.id);
  assert.equal(back.pairs[0].outgoing.id, gateA.id);
  applyReplace(frame, back, resolvePlan(frame, back));
  assert.deepEqual([laneOf(frame, frame.cards.find((c) => c.id === 'gate')), laneOf(frame, gateA)], [b.branch.id, MAIN]);
  assert.throws(() => replacePlan(frame, [gateB.id], 'branch-gone'), /no longer on this phase/);
}

console.log('merge ok');
