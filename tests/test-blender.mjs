// Canvas 1.22: what the Blender extension sent to a board, and how cameras join it.
import assert from 'node:assert/strict';
import { pendingSends, blenderRevision, mergeCameras, sendSummary } from '../web/blender.js';

const glb = { name: 'Pillar.glb', url: '/drafts/aa.glb', sha256: 'aa' };
const job = (id, extra = {}) => ({ id, kind: 'extension', board: 'b', stage: 'whitebox', status: 'ready', results: [glb], cameras: [],
  route: { card: 'bridge', revision: 'v1' }, source: { file: '/p/Bridge.blend', objects: ['Pillar'], scope: 'selection', blender: '5.2.6' }, created: 't', ...extra });
const board = { id: 'b', cameras: [{ id: 'cam-1', name: 'Front', reference: { url: '/art.png' }, created: 'c0' }],
  frames: { whitebox: { cards: [{ id: 'bridge', revisions: [{ id: 'v1' }] }] } } };

// Only ready, undismissed sends of this board whose draft or cameras are not on it yet.
const jobs = [job('j1'), job('j2', { results: [], cameras: [{ name: 'Cam' }] }), job('j3', { dismissed: true }),
  job('j4', { board: 'other' }), job('j5', { kind: 'manual' }), job('j6', { status: 'queued' })];
assert.deepEqual(pendingSends(jobs, board).map((send) => send.job.id), ['j1', 'j2']);
assert.equal(sendSummary(pendingSends(jobs, board)[0]), 'Pillar.glb');
assert.equal(sendSummary(pendingSends(jobs, board)[1]), '1 camera');
assert.deepEqual(pendingSends(jobs, null), []);

// The revision: the GLB, credited to Blender (no jobId, so the timeline says "you").
const revision = blenderRevision(job('j1'));
assert.deepEqual(revision, { name: 'Pillar.glb', title: 'Pillar', url: '/drafts/aa.glb', sha256: 'aa', kind: 'Blender export',
  blender: { job: 'j1', file: '/p/Bridge.blend', objects: ['Pillar'], scope: 'selection', version: '5.2.6' } });
assert.equal(revision.jobId, undefined);

// Once on the board, a send is no longer pending. Removing it again (undo) brings it back.
const added = structuredClone(board);
added.frames.whitebox.cards[0].revisions.push({ id: 'v2', blender: { job: 'j1' } });
assert.deepEqual(pendingSends(jobs, added).map((send) => send.job.id), ['j2']);
const both = job('j7', { cameras: [{ name: 'Cam' }] });
added.frames.whitebox.cards[0].revisions.push({ id: 'v3', blender: { job: 'j7' } });
assert.deepEqual(pendingSends([both], added).map((send) => [send.draft, send.cameras.length]), [[null, 1]], 'cameras still wait');

// Cameras: the same id updates in place and keeps its reference image; others are added with a new id.
let n = 0;
const merged = mergeCameras(board.cameras, [{ id: 'cam-1', name: 'Front moved', position: [1, -10, 0] }, { name: 'New', id: '' }], 'j2', () => `new-${++n}`);
assert.equal(merged.added, 1); assert.equal(merged.updated, 1);
assert.deepEqual(merged.list[0], { id: 'cam-1', name: 'Front moved', position: [1, -10, 0], reference: { url: '/art.png' }, created: 'c0', fromBlender: 'j2' });
assert.equal(merged.list[1].id, 'new-1'); assert.equal(merged.list[1].fromBlender, 'j2');
assert.equal(board.cameras[0].name, 'Front', 'the input list is not changed');
const unknownId = mergeCameras([], [{ id: 'gone', name: 'Old' }], 'j9', () => 'fresh');
assert.equal(unknownId.list[0].id, 'fresh', 'a camera deleted on the board comes back as a new camera');
const incoming = ['first', 'second'].map((id, i) => job(id, { results: [], cameras: [{id:'cam-1', lens:35 + i * 20}] }));
const first = mergeCameras(board.cameras, incoming[0].cameras, 'first').list;
const second = mergeCameras(first, incoming[1].cameras, 'second').list;
assert.deepEqual(pendingSends(incoming, {...board, cameras:second}), []);
assert.deepEqual(pendingSends(incoming, {...board, cameras:first}).map(s => s.job.id), ['second']);
console.log('blender ok');

// 1.23: a draft that reports a proposal applied in Blender keeps a short summary; the job keeps every transform.
{
  const { appliedSummary, appliedText } = await import('../web/blender.js');
  const { changesOf } = await import('../web/timeline.js');
  const t = { location: [0, 0, 0], rotation: [1, 0, 0, 0], scale: [1, 1, 1] };
  const applied = { format: 'hoard-applied-v1', revision: 'v1', version: 1, card: 'bridge', stage: 'whitebox', by: 'Sam',
    objects: [{ object: 'Pillar', before: t, after: t }], skipped: [{ object: 'Rail', reason: 'not in this file' }] };
  const sent = job('j8', { source: { ...job('j8').source, applied } });
  const revision = blenderRevision(sent);
  assert.deepEqual(revision.blender.applied, { revision: 'v1', version: 1, card: 'bridge', stage: 'whitebox', title: '', by: 'Sam', at: '',
    objects: ['Pillar'], skipped: ['Rail'] });
  assert.equal(blenderRevision(job('j1')).blender.applied, undefined, 'an ordinary send has no applied record');
  assert.equal(appliedSummary({ version: 2 }), null);
  assert.equal(appliedText(revision.blender.applied), 'Applied proposal v1 in Blender by Sam');
  assert.equal(sendSummary(pendingSends([sent], board)[0]), 'Pillar.glb (applied proposal v1 in Blender by Sam)');
  // Timeline: the new draft says what it applied; the reviewed revision says where it was applied. Nothing approves.
  const frame = { cards: [{ id: 'bridge', caption: 'Bridge', revisionId: 'v2', revisions: [{ id: 'v1', spatial3d: { transforms: [{}] } }, { id: 'v2', parentId: 'v1', ...revision }] },
    { id: 'stone', caption: 'Stone', revisions: [{ id: 's1', blender: { applied: { ...revision.blender.applied, by: '' } } }] }] };
  const [bridge, stone] = frame.cards;
  assert.ok(changesOf(frame, bridge, bridge.revisions[1]).includes('Applied proposal v1 in Blender by Sam'));
  assert.ok(!changesOf(frame, bridge, bridge.revisions[1]).includes('3D review cleared'), 'a Blender export does not clear the review');
  assert.ok(changesOf(frame, stone, stone.revisions[0]).includes('Applied Bridge proposal v1 in Blender'));
  const reviewed = changesOf(frame, bridge, bridge.revisions[0]);
  assert.ok(reviewed.includes('Applied in Blender → v2'), reviewed.join(' | '));
  assert.ok(reviewed.includes('Applied in Blender → Stone v1'), reviewed.join(' | '));
  console.log('blender 1.23 ok');
}
