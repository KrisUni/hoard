// Object and phase alternatives inside one phase.
import assert from 'node:assert/strict';
import { createAlternative, duplicateCards, promoteBranch, renameLane, setCollapsed, pruneBranches, visibleCards,
  laneCards, mainCards, laneLabel, nextLetter, lanesMarkup, headroom, MAIN, laneOf, laneNotes, lanePlacement } from '../web/alternatives.js';

let n = 0;
const makeId = () => `id${++n}`;
const stamp = '2026-12-19T00:00:00.000Z';
const card = (id, x, y, extra = {}) => ({ id, kind: 'draft', x, y, w: 280, h: 158, caption: id, revisionId: `${id}-v2`,
  revisions: [{ id: `${id}-v1`, title: id }, { id: `${id}-v2`, parent: `${id}-v1`, title: id, url: `/drafts/${id}.glb`, jobId: 'job' }], ...extra });
const frame = () => ({
  pick: 'deck', approvalId: 'ok', approvals: [{ id: 'ok', cardId: 'deck', revisionId: 'deck-v2' }],
  cards: [card('deck', 0, 0), card('pillar', 320, 0), { id: 'note', kind: 'note', x: 0, y: 260, w: 200, h: 120, text: 'Keep it low', pin: { cardId: 'pillar', revisionId: 'pillar-v2' } }],
  groups: [{ id: 'group-1', title: 'Bridge', cardIds: ['deck', 'pillar'] }],
  links: [{ id: 'link-1', from: 'deck', to: 'pillar' }, { id: 'link-2', from: '@frame/group-1', to: 'note' }],
});

// Object alternative: one card, to the right of everything, same starting revision as a child of it.
const f = frame();
const before = structuredClone(f);
const { branch, copies } = createAlternative(f, ['pillar'], { stamp, makeId });
assert.equal(branch.letter, 'A');
assert.equal(branch.name, 'Alternative A');
assert.equal(branch.kind, 'object');
assert.deepEqual(branch.from, ['pillar']);
assert.equal(copies.length, 2, 'the note pinned to the pillar comes along');
const [pillar, note] = copies;
assert.equal(pillar.alternativeOf, 'pillar');
assert.equal(pillar.branch, branch.id);
assert.equal(pillar.revisions.length, 1);
assert.equal(pillar.revisions[0].parent, 'pillar-v2');
assert.deepEqual(pillar.revisions[0].branchedFrom, { cardId: 'pillar', revisionId: 'pillar-v2' });
assert.equal(pillar.revisions[0].jobId, undefined, 'the copy is not the agent job’s output');
assert.equal(pillar.revisions[0].url, '/drafts/pillar.glb');
assert.equal(pillar.revisionId, pillar.revisions[0].id);
assert.ok(pillar.x >= 600 + 120, `placed to the right: ${pillar.x}`);
assert.equal(pillar.y, 0);
assert.deepEqual(note.pin, { cardId: pillar.id, revisionId: pillar.revisionId });
assert.equal(note.alternativeOf, undefined);
// Sources, pick and approvals are untouched.
assert.deepEqual(f.cards.slice(0, 3), before.cards);
assert.equal(f.pick, 'deck');
assert.deepEqual(f.approvals, before.approvals);
assert.equal(f.groups.length, 1, 'a frame is copied only when all of its cards are');
assert.equal(f.links.length, 2);
assert.equal(laneLabel(f, f.cards[0]), 'Main');
assert.equal(laneLabel(f, pillar), 'A · Alternative A');

// Phase alternative: a frame with its cards, arrows and notes, named.
const second = createAlternative(f, ['deck', 'pillar'], { name: 'Root crossing', stamp, makeId });
assert.equal(second.branch.letter, 'B');
assert.equal(second.branch.kind, 'phase');
assert.equal(second.branch.name, 'Root crossing');
assert.equal(second.copies.length, 3);
const group = f.groups.at(-1);
assert.equal(group.id, 'group-2');
assert.equal(group.title, 'Bridge');
assert.deepEqual(group.cardIds, second.copies.slice(0, 2).map((c) => c.id));
const ids = new Set(second.copies.map((c) => c.id));
const copiedLinks = f.links.slice(2);
assert.equal(copiedLinks.length, 2);
assert.ok(ids.has(copiedLinks[0].from) && ids.has(copiedLinks[0].to));
assert.equal(copiedLinks[1].from, '@frame/group-2');
assert.ok(second.copies[0].x > pillar.x, 'each new lane goes further right');
assert.equal(nextLetter(f), 'C');
assert.equal(headroom(f), 102);

// Collapsing hides a lane's cards; the stack stands in for them.
setCollapsed(f, second.branch.id, true);
assert.equal(visibleCards(f).some((c) => c.branch === second.branch.id), false);
let markup = lanesMarkup(f, { thumb: (c) => `/thumb/${c.id}.png`, icon: () => '' });
assert.match(markup, /class="sb-stack"[^>]*data-sb-value="branch-2"/);
assert.match(markup, /Root crossing<\/span><small>3 cards/);
assert.match(markup, new RegExp(`/thumb/${second.copies[0].id}\\.png`));
assert.match(markup, /data-sb-lane="@main"/);
assert.match(markup, /Object alternative · from pillar/);
setCollapsed(f, second.branch.id, false);

// Plain duplicate: new identities, no tracking, stays in its lane.
const dup = duplicateCards(f, [pillar.id], { stamp, makeId });
assert.equal(dup[0].alternativeOf, undefined);
assert.equal(dup[0].copiedFrom, pillar.id);
assert.equal(dup[0].revisions[0].parent, undefined);
assert.equal(dup[0].branch, branch.id);
assert.equal(dup[0].x, pillar.x + 36);

// Make main: the alternative becomes main, the former main becomes an alternative. Nothing else moves.
const positions = f.cards.map((c) => [c.id, c.x, c.y, c.revisionId]);
const demoted = promoteBranch(f, second.branch.id, { stamp });
assert.equal(f.mainName, 'Root crossing');
assert.equal(demoted.name, 'Previous main');
assert.equal(demoted.letter, 'B');
assert.deepEqual(mainCards(f).map((c) => c.id), second.copies.map((c) => c.id));
assert.deepEqual(laneCards(f, demoted.id).map((c) => c.id), ['deck', 'pillar', 'note']);
assert.equal(f.branches.find((b) => b.id === branch.id).parent, demoted.id, 'alternative A now comes from the demoted lane');
assert.deepEqual(f.cards.map((c) => [c.id, c.x, c.y, c.revisionId]), positions);
assert.equal(f.pick, 'deck');
assert.deepEqual(f.approvals, before.approvals);
assert.equal(laneLabel(f, f.cards[0]), 'B · Previous main');
renameLane(f, MAIN, 'Root crossing v2');
assert.equal(f.mainName, 'Root crossing v2');
renameLane(f, demoted.id, 'Stone arch');
assert.equal(demoted.name, 'Stone arch');
assert.throws(() => renameLane(f, demoted.id, '  '), /Enter a name/);

// Removing every card of a lane drops the lane.
f.cards = f.cards.filter((c) => c.branch !== branch.id);
pruneBranches(f);
assert.deepEqual(f.branches.map((b) => b.id), [demoted.id]);
f.cards = f.cards.filter((c) => c.branch !== demoted.id);
pruneBranches(f);
assert.equal(f.branches, undefined);
assert.equal(lanesMarkup(f), '');

// Errors.
assert.throws(() => createAlternative(frame(), ['note'], { makeId }), /at least one draft/);
assert.throws(() => createAlternative(frame(), [], { makeId }), /Select a card/);
assert.throws(() => promoteBranch(frame(), 'missing'), /no longer exists/);
// 1.19.1: notes reach the lane they belong to, plus notes marked global.
{
  const phase = { branches: [{ id: 'a', letter: 'A', name: 'Wide' }], cards: [
    { id: 'deck', kind: 'draft', x: 0, y: 0, w: 275, h: 155, revisionId: 'd1', revisions: [{ id: 'd1' }] },
    { id: 'deckA', kind: 'draft', branch: 'a', x: 500, y: 0, w: 275, h: 155, revisionId: 'a1', revisions: [{ id: 'a1' }] },
    { id: 'narrow', kind: 'note', text: 'Keep the deck narrow' },
    { id: 'widen', kind: 'note', text: 'Widen the deck', branch: 'a', x: 520, y: 260, w: 220, h: 120, pin: { cardId: 'deckA', revisionId: 'a1' } },
    { id: 'oldA', kind: 'note', text: 'For an earlier A revision', branch: 'a', x: 760, y: 260, w: 220, h: 120, pin: { cardId: 'deckA', revisionId: 'a0' } },
    { id: 'all', kind: 'note', text: 'Human scale', global: true },
    { id: 'gone', kind: 'note', text: 'Lane removed', branch: 'zz' },
  ] };
  const ids = (list) => list.map((card) => card.id);
  assert.equal(laneOf(phase, phase.cards[1]), 'a');
  assert.equal(laneOf(phase, phase.cards[6]), MAIN, 'a note of a removed lane falls back to Main');
  assert.deepEqual(ids(laneNotes(phase, 'a', 'a1')), ['widen', 'all']);
  assert.deepEqual(ids(laneNotes(phase, MAIN, 'd1')), ['narrow', 'all', 'gone']);
  assert.deepEqual(lanePlacement(phase, 'a'), { x: 500, y: 410 }, 'below the lane\'s cards and notes, covering nothing');
  assert.equal(lanePlacement(phase, 'missing'), null);
}
// 1.19.4: a note pinned to an earlier revision of the source. The copy carries only the active revision, so the note
// pins the copy's revision, remembers the version it was about and stays out of agent context there, as on the source.
{
  const phase = frame();
  phase.cards[2].pin = { cardId: 'pillar', revisionId: 'pillar-v1' };
  assert.deepEqual(laneNotes(phase, MAIN, 'pillar-v2').map((c) => c.id), [], 'on the source it is not context for v2');
  const { copies: [alt, note] } = createAlternative(phase, ['pillar'], { stamp, makeId });
  assert.ok(alt.revisions.some((r) => r.id === note.pin.revisionId), 'the copied note pins a revision the copy has');
  assert.deepEqual(note.pin, { cardId: alt.id, revisionId: alt.revisionId, from: { cardId: 'pillar', revisionId: 'pillar-v1', version: 1 } });
  assert.deepEqual(laneNotes(phase, alt.branch, alt.revisionId).map((c) => c.id), []);
  // A note on the active revision is still context on the copy.
  const fresh = frame();
  const { copies: [alt2, note2] } = createAlternative(fresh, ['pillar'], { stamp, makeId });
  assert.equal(note2.pin.from, undefined);
  assert.deepEqual(laneNotes(fresh, alt2.branch, alt2.revisionId).map((c) => c.id), [note2.id]);
}
// 19-C: branching a layout twice keeps one note for every direction; each lane's brief has it once.
{
  const frame = { cards: [{ id: 'b', kind: 'draft', x: 0, y: 0, caption: 'B', revisionId: 'b1', revisions: [{ id: 'b1' }] },
    { id: 'all', kind: 'note', x: 0, y: 300, caption: 'Scale', text: 'Human scale', global: true },
    { id: 'same', kind: 'note', x: 300, y: 300, caption: 'Scale', text: 'Human scale' }] };
  const one = createAlternative(frame, ['b', 'all', 'same'], { stamp: 't', makeId: (() => { let i = 0; return () => `x${++i}`; })() });
  const two = createAlternative(frame, ['b', 'all', 'same'], { stamp: 't', makeId: (() => { let i = 0; return () => `y${++i}`; })() });
  assert.equal(frame.cards.filter((c) => c.global).length, 1, 'one phase-wide note');
  for (const [lane, rev] of [['@main', 'b1'], [one.branch.id, one.copies[0].revisionId], [two.branch.id, two.copies[0].revisionId]]) {
    const notes = laneNotes(frame, lane, rev);
    assert.equal(notes.filter((c) => c.global).length, 1, `lane ${lane} sees the global note once`);
    assert.equal(notes.filter((c) => !c.global && c.text === 'Human scale').length, 1, 'a separate note with the same text stays separate');
  }
}
console.log('alternatives ok');
