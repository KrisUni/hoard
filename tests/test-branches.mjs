import assert from 'node:assert/strict';
import { forkBranch } from '../web/branches.js';

const parentPin = { boardId: 'parent', stage: 'whitebox', cardId: 'p', revisionId: 'p-v1' };
const rootPin = { boardId: 'root', stage: 'concept', cardId: 'c', revisionId: 'c-v1' };
const childPin = { boardId: 'child', stage: 'build', cardId: 'b', revisionId: 'b-v2' };
const note = { id: 'note', kind: 'note', text: 'Keep this', private: true, pin: { cardId: 'b', revisionId: 'b-v2' } };
const notes = [note];
const revision = {
  id: 'b-v2', parent: 'b-v1', url: '/drafts/mesh.glb', jobId: 'original-job',
  sourceRevision: 'stage:child:build', dependencies: [rootPin, parentPin],
};
const decision = {
  id: 'd2', restoredFrom: 'd1', cardId: 'b', revisionId: 'b-v2',
  dependencies: [{ ...rootPin, cardOnly: true }, parentPin],
  snapshot: { revision, brief: 'Old brief', notes },
};
const parent = { id: 'parent', parent: null };
const root = {
  id: 'root', title: 'Root', stage: 'game', parent: parentPin, brief: 'Root brief',
  frames: {
    concept: { pick: 'c', cards: [{ id: 'c', revisionId: 'c-v1', revisions: [{ id: 'c-v1' }] }] },
    game: { approvals: [{ dependencies: [childPin] }] },
  },
};
const child = {
  id: 'child', title: 'Child', parent: { ...rootPin, snapshot: { id: 'c-v1' } },
  frames: {
    build: {
      pick: 'b', approvalId: 'd2', viewport: { x: 10, y: 20, z: 2 },
      evidence: { 'b-v2': { 'Collision checked': true } },
      cards: [{ id: 'b', revisionId: 'b-v2', revisions: [{ id: 'b-v1' }, revision] }, note],
      approvals: [{ ...decision, id: 'd1', restoredFrom: undefined }, decision],
    },
  },
};
const grandchild = { id: 'grandchild', title: 'Grandchild', parent: { ...childPin, snapshot: revision } };
const sibling = { id: 'sibling', title: 'Sibling', parent: parentPin };
const data = { activeBoard: 'root', boards: [grandchild, sibling, child, parent, root] };
const before = structuredClone(data);

const { boards, rootId } = forkBranch(data, 'root', 'Exploration');
assert.equal(boards.length, 3);
const [rootCopy, childCopy, grandchildCopy] = boards;
assert.equal(rootCopy.id, rootId);
assert.equal(new Set([...data.boards, ...boards].map((board) => board.id)).size, 8);
assert.equal(rootCopy.title, 'Exploration');
assert.equal(rootCopy.stage, 'game');
assert.equal(rootCopy.brief, 'Root brief');
assert.deepEqual(rootCopy.parent, parentPin);
assert.deepEqual(rootCopy.frames.concept, root.frames.concept);
assert.deepEqual(rootCopy.frames.game.approvals[0].dependencies, [{ ...childPin, boardId: childCopy.id }]);
assert.equal(childCopy.title, 'Child');
assert.deepEqual(childCopy.parent, { ...child.parent, boardId: rootId });
assert.deepEqual(grandchildCopy.parent, {
  ...childPin, boardId: childCopy.id,
  snapshot: { ...revision, sourceRevision: `stage:${childCopy.id}:build`, dependencies: [{ ...rootPin, boardId: rootId }, parentPin] },
});

const buildCopy = childCopy.frames.build;
const copiedRevision = buildCopy.cards[0].revisions[1];
assert.equal(buildCopy.pick, 'b');
assert.deepEqual(buildCopy.evidence, child.frames.build.evidence);
assert.deepEqual(buildCopy.viewport, child.frames.build.viewport);
assert.equal(buildCopy.approvalId, 'd2');
assert.deepEqual(buildCopy.cards[1], note);
assert.deepEqual(copiedRevision, grandchildCopy.parent.snapshot);
assert.deepEqual(buildCopy.approvals.map((approval) => approval.id), ['d1', 'd2']);
assert.deepEqual(buildCopy.approvals[1], {
  ...decision,
  dependencies: [{ ...rootPin, boardId: rootId, cardOnly: true }, parentPin],
  snapshot: { ...decision.snapshot, revision: copiedRevision },
});

copiedRevision.dependencies[0].revisionId = 'new choice';
buildCopy.approvals[1].snapshot.notes[0].text = 'Changed in exploration';
rootCopy.frames.concept.cards[0].revisions.push({ id: 'c-v2' });
assert.deepEqual(data, before);
assert.equal(boards[0].forkedFrom, 'root');
assert.ok(boards.slice(1).every((copy) => data.boards.some((b) => b.id === copy.forkedFrom && b.id !== copy.id)));
assert.throws(() => forkBranch(data, 'missing', 'Exploration'), /storyboard could not be found/);
console.log('PASS storyboard branch copy, nested pin remapping, approval history, and source isolation');
