import assert from 'node:assert/strict';
import { groupCards, groupIds, linkCards, linkPhases, phaseLinksMarkup, prunePhaseLinks, pruneShapes, shapesMarkup, ungroup, unlink } from '../web/shapes.js';

const cards = [
  { id: 'a', x: -180, y: -70, w: 100, h: 100, kind: 'note', caption: 'Start <here>' },
  { id: 'b', x: 20, y: -70, w: 100, h: 100, kind: 'note', caption: 'End "here"' },
  { id: 'c', x: 240, y: 120, w: 100, h: 100, kind: 'note', caption: 'Extra' },
];
const frame = { cards: structuredClone(cards) };

assert.equal(groupCards(frame, ['a', 'a', 'missing'], 'One'), null);
assert.equal(linkCards(frame, 'a', 'a'), null);
assert.equal(linkCards(frame, 'a', 'missing'), null);
pruneShapes(frame);
assert.deepEqual(frame, { cards });

const first = groupCards(frame, new Set(['a', 'b', 'missing']), '  Section <one>  ');
assert.equal(first.title, 'Section <one>');
assert.deepEqual(groupIds(frame, first.id), ['a', 'b']);
const link = linkCards(frame, 'a', 'b');
assert.equal(linkCards(frame, 'a', 'b'), null);

const sizes = new Map([['a', { w: 100, h: 100 }], ['b', { w: 100, h: 100 }]]);
const initial = shapesMarkup(frame, 'stage"', { selectedLink: link.id, cardSizes: sizes });
assert.match(initial, /data-shapes-stage="stage&quot;"/);
assert.match(initial, /data-group-id="group-1"/);
assert.match(initial, /Section &lt;one&gt;/);
assert.match(initial, /data-sb-action="ungroup" data-sb-value="group-1"/);
assert.match(initial, /class="sb-link is-selected"/);
assert.match(initial, /M -80 -20 L 20 -20/);
assert.match(initial, /Remove arrow from Start &lt;here&gt; to End &quot;here&quot;/);
assert.match(initial, /data-sb-action="unlink" data-sb-value="link-1"/);
assert.match(initial, /<polygon class="sb-link-arrow"/);

const moved = { ...frame, cards: frame.cards.map(card => card.id === 'b' ? { ...card, x: 150 } : card) };
assert.match(shapesMarkup(moved, 'stage', { cardSizes: sizes }), /M -80 -20 L 150 -20/);
assert.match(shapesMarkup(frame, 'stage', { cardSizes: sizes }), /M -80 -20 L 20 -20/);

const back = linkCards(frame, 'b', 'a');
const reciprocal = shapesMarkup(frame, 'stage');
assert.match(reciprocal, /M -130 -70 C -130 -124 70 -124 70 -70/);
assert.match(reciprocal, /M 70 30 C 70 84 -130 84 -130 30/);
assert.equal(unlink(frame, back.id), true);
assert.equal(unlink(frame, back.id), false);

const overlapping = { ...frame, cards: cards.map(card => card.id === 'b' ? { ...card, x: -180 } : card) };
assert.match(shapesMarkup(overlapping, 'stage'), / C /);
assert.doesNotMatch(shapesMarkup(overlapping, 'stage'), /NaN|Infinity/);

const second = groupCards(frame, ['b', 'c'], ' ');
assert.equal(second.title, 'Frame');
assert.deepEqual(groupIds(frame, first.id), ['a']);
assert.deepEqual(groupIds(frame, second.id), ['b', 'c']);
frame.cards = frame.cards.filter(card => card.id !== 'a');
pruneShapes(frame);
assert.deepEqual(groupIds(frame, first.id), []);
assert.deepEqual(frame.links, []);
assert.equal(ungroup(frame, first.id), false);
assert.equal(ungroup(frame, second.id), true);
assert.deepEqual(frame.cards.map(card => card.id), ['b', 'c']);

const board = {frames: {concept: frame, whitebox: {cards}}};
const from = {stage: 'concept', cardId: 'b'};
const to = {stage: 'whitebox', cardId: 'b'};
const arrow = linkPhases(board, from, to);
assert.ok(arrow);
assert.equal(linkPhases(board, from, to), null);
assert.equal(linkPhases(board, from, {...to, cardId: 'missing'}), null);
assert.equal(linkPhases(board, from, {...from, cardId: 'c'}), null);
const concepts = {cards: frame.cards, y: 120};
const whiteboxes = {cards, y: 730};
const visible = new Map([['concept', concepts], ['whitebox', whiteboxes]]);
assert.match(phaseLinksMarkup(board.links, visible, arrow.id), /is-selected" data-link-id="link-1" data-cross-phase/);
assert.match(phaseLinksMarkup(board.links, visible), /M 70 150 L 70 660/);
assert.match(phaseLinksMarkup(board.links, visible), /data-sb-action="unlink-phase"/);
assert.doesNotMatch(phaseLinksMarkup(board.links, new Map([['whitebox', whiteboxes]])), /data-cross-phase/);
prunePhaseLinks(board, 'concept', new Set(['c']));
assert.deepEqual(board.links, [arrow]);
prunePhaseLinks(board, 'whitebox', new Set(['b']));
assert.deepEqual(board.links, []);

console.log('PASS storyboard frame membership, arrow geometry, cross-phase arrows, live movement, safe markup and deletion');

const other={cards:structuredClone(cards)};
const container=groupCards(other,['b','c'],'Geometry');
const sample={frames:{concept:other,whitebox:{cards}}};
const key='@frame/'+container.id;
assert.ok(linkCards(other,'a',key));
assert.ok(linkPhases(sample,{stage:'concept',cardId:key},{stage:'whitebox',cardId:'a'}));
assert.match(shapesMarkup(other,'concept'),/Remove arrow from Start &lt;here&gt; to Geometry/);
assert.match(phaseLinksMarkup(sample.links,new Map([
  ['concept',{...other,y:150}],['whitebox',{cards,y:920}],
])),/Remove arrow from Geometry to Start &lt;here&gt;/);
ungroup(other,container.id);
pruneShapes(other);
prunePhaseLinks(sample,'concept');
assert.equal(sample.links.length,0);
assert.equal(other.links.length,0);
console.log('PASS frame endpoints, group bounds and link cleanup');
