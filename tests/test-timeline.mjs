// Canvas 1.20: the revision timeline is read from the board document only.
import assert from 'node:assert/strict';
import { cardTimeline, changesOf, approvalState, relatedCards, restoredDraft, timelineMarkup, versionOf, parentOf } from '../web/timeline.js';
import { createAlternative, duplicateCards } from '../web/alternatives.js';

const stamp = '2026-12-19T00:00:00.000Z';
let n = 0;
const makeId = () => `id${++n}`;
const review = { version: 1, transforms: [{ node: 1 }] };
const bridge = () => ({ id: 'bridge', kind: 'draft', caption: 'Bridge', x: 0, y: 0, w: 280, h: 158, revisionId: 'b4', revisions: [
  { id: 'b1', title: 'First', url: '/drafts/a.glb', created: '2026-12-01T10:00:00Z' },
  { id: 'b2', title: 'Agent pass', url: '/drafts/b.glb', parent: 'b1', jobId: 'job-123456789', created: '2026-12-02T10:00:00Z' },
  { id: 'b3', title: 'Review', url: '/drafts/b.glb', parent: 'b2', spatial3d: review, notes: '3D review · 1 change', created: '2026-12-03T10:00:00Z' },
  { id: 'b4', title: 'Cleared', url: '/drafts/b.glb', parent: 'b3', notes: '3D review cleared', created: '2026-12-04T10:00:00Z' },
] });
const phase = () => ({ pick:'bridge',pickInfo:{by:'person',revisionId:'b3'}, approvalId: 'ok2', cards: [bridge()], approvals: [
  { id: 'gone', cardId: 'bridge', revisionId: 'b0', snapshot: { caption: 'Bridge', revision: { id: 'b0', title: 'Removed', url: '/drafts/z.glb' } } },
  { id: 'ok1', cardId: 'bridge', revisionId: 'b2', snapshot: { caption: 'Bridge', revision: { id: 'b2' } } },
  { id: 'ok2', cardId: 'bridge', revisionId: 'b3', snapshot: { caption: 'Bridge', revision: { id: 'b3' } } },
] });
const summarize = (s) => `${s.transforms.length} change`;

// Rows: newest first, authors, approval state, changes, and the revision kept only with an approval.
const f = phase();
const before = structuredClone(f);
const { rows, related } = cardTimeline(f, f.cards[0], { summarize });
assert.deepEqual(rows.map((r) => r.revisionId), ['b4', 'b3', 'b2', 'b1', 'b0']);
assert.deepEqual(rows.map((r) => r.version), [4, 3, 2, 1, 0]);
assert.deepEqual(rows.map((r) => r.author), ['person', 'person', 'agent', 'person', 'person']);
assert.deepEqual(rows.map((r) => r.approval), ['', 'approved', 'earlier', '', 'earlier']);
assert.deepEqual(rows.map((r) => r.current), [true, false, false, false, false]);
assert.equal(rows[4].snapshotOnly, true);
assert.deepEqual(rows[0].changes, ['3D review cleared']);
assert.deepEqual(rows[1].changes, ['3D review · 1 change']);
assert.deepEqual(rows[2].changes, ['New file']);
assert.deepEqual(rows[3].changes, ['First version']);
assert.equal(rows[1].parentVersion, 2);
assert.deepEqual(related, []);
assert.deepEqual(f, before, 'reading the timeline never changes the board');
assert.equal(approvalState(f, f.cards[0], 'b3'), 'approved');
// A stale approval is flagged on its row.
assert.equal(cardTimeline(f, f.cards[0], { stale: () => true }).rows[1].stale, true);

// Older boards without parent links: the revision before is the parent.
const legacy = { id: 'old', kind: 'draft', revisionId: 'o2', revisions: [{ id: 'o1', url: '/a.png' }, { id: 'o2', url: '/b.png' }] };
assert.equal(parentOf(legacy, legacy.revisions[1]).id, 'o1');
assert.deepEqual(changesOf({ cards: [legacy] }, legacy, legacy.revisions[1]), ['New file']);

// An alternative shows its own revisions, then the source's line up to the branch point, not the source's later work.
const g = phase();
const { copies: [alt] } = createAlternative(g, ['bridge'], { stamp, makeId, name: 'Stone' });
g.cards[0].revisions.push({ id: 'b5', parent: 'b4', url: '/drafts/c.glb' });
g.cards[0].revisionId = 'b5';
alt.revisions.push({ id: 'a2', parent: alt.revisions[0].id, url: '/drafts/stone.glb', jobId: 'job-9' });
alt.revisionId = 'a2';
const tl = cardTimeline(g, alt, { summarize });
assert.deepEqual(tl.rows.map((r) => [r.cardId, r.revisionId, r.ancestor]),
  [['id1', 'a2', false], ['id1', alt.revisions[0].id, false], ['bridge', 'b4', true], ['bridge', 'b3', true], ['bridge', 'b2', true], ['bridge', 'b1', true]]);
assert.deepEqual(tl.rows[1].changes, ['Alternative of Bridge v4']);
assert.equal(tl.rows[0].lane, 'A · Stone');
assert.equal(tl.rows[2].lane, 'Main');
assert.deepEqual(tl.related.map((r) => [r.cardId, r.version, r.approval]), [['bridge', 5, '']]);
assert.deepEqual(relatedCards(g, g.cards[0]).map((c) => c.id), ['id1']);
// An alternative of an alternative still reaches the first card, and all three are related.
g.cards = g.cards.filter((c) => c.kind !== 'note');
const { copies: [alt2] } = createAlternative(g, [alt.id], { stamp, makeId });
const chain = cardTimeline(g, alt2);
assert.deepEqual(chain.rows.map((r) => r.cardId), [alt2.id, alt.id, alt.id, 'bridge', 'bridge', 'bridge', 'bridge']);
assert.deepEqual(chain.related.map((r) => r.cardId).sort(), ['bridge', alt.id].sort());

// Restore: a new draft on top of the current one, nothing else changes.
const h = phase();
const card = h.cards[0];
const restored = restoredDraft(card, card.revisions[1], { id: 'r1', stamp });
assert.equal(restored.id, 'r1');
assert.equal(restored.parent, 'b4');
assert.equal(restored.restoredRevision, 'b2');
assert.equal(restored.jobId, undefined, 'a restore is yours, not the agent job’s');
assert.equal(restored.url, '/drafts/b.glb');
assert.equal(restored.notes, 'Restored from v2');
card.revisions.push(restored);
card.revisionId = 'r1';
assert.deepEqual(cardTimeline(h, card).rows[0].changes, ['Restored from v2']);
assert.deepEqual(h.approvals, phase().approvals, 'approvals untouched');
assert.equal(versionOf(card, 'r1'), 5);
// A revision kept only with an approval restores too.
const fromSnapshot = restoredDraft(card, { ...h.approvals[0].snapshot.revision }, { id: 'r2', stamp });
assert.equal(fromSnapshot.notes, 'Restored from Removed');
assert.deepEqual(changesOf(h, card, fromSnapshot), ['Restored from an approval snapshot', 'New file']);

// 20-D: a restore from another card names that card and version, not an approval snapshot.
{
  const other = { id: 'main-card', kind: 'draft', caption: 'Main bridge', revisionId: 'm1', revisions: [{ id: 'm1', url: '/drafts/m1.png' }] };
  h.cards.push(other);
  const cross = restoredDraft(card, other.revisions[0], { id: 'r3', stamp, from: { cardId: 'main-card' } });
  assert.deepEqual(cross.restoredFrom, { cardId: 'main-card', revisionId: 'm1' });
  assert.ok(changesOf(h, card, cross).includes('Restored from Main bridge v1'));
  const kept = restoredDraft(card, other.revisions[0], { id: 'r4', stamp, from: { cardId: 'main-card', approvalId: 'a1' } });
  assert.ok(changesOf(h, card, kept).includes('Restored from an approval snapshot'));
}

// Markup: a pick box per row, Show and Restore on earlier revisions, Compare starts disabled.
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const button = (action, label, glyph, { value = '', disabled = false } = {}) => `<button data-sb-action="${action}" data-sb-value="${esc(value)}"${disabled ? ' disabled' : ''}>${label}</button>`;
const html = timelineMarkup(cardTimeline(g, alt), { esc, button, thisCard: alt });
assert.equal((html.match(/data-sb-timeline-pick/g) || []).length, 6);
assert.match(html, /data-sb-action="timeline-compare" data-sb-value="" disabled/);
assert.match(html, /Before the branch · Bridge \(Main\)/);
assert.match(html, /Agent job job-9/);
assert.match(html, /data-sb-action="timeline-lane" data-sb-value="id1:bridge:b5"/);
assert.equal((html.match(/data-sb-action="use-revision"/g) || []).length, 1, 'Show this version only for this card’s earlier revisions');
assert.equal((html.match(/data-sb-action="restore-revision"/g) || []).length, 5, 'restore any non-current revision, ancestors included');

// 1.19.4: a duplicate of an alternative records only its copy origin.
const k = phase();
const { copies: [kAlt] } = createAlternative(k, ['bridge'], { stamp, makeId });
const [dup] = duplicateCards(k, [kAlt.id], { stamp, makeId });
assert.deepEqual(dup.revisions[0].copiedFrom, { cardId: kAlt.id, revisionId: kAlt.revisionId });
assert.equal(dup.revisions[0].branchedFrom, undefined);
assert.equal(dup.revisions[0].parent, undefined);
assert.deepEqual(cardTimeline(k, dup).rows[0].changes, ['Duplicate of Bridge v1']);

console.log('PASS timeline: rows, approvals, snapshots, ancestry, lanes, restore, markup, copy origins');
