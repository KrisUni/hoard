// Canvas 1.24: cameras the Unreal editor script sent, as 3D Focus offers them, and an asset's In Unreal lines.
import assert from 'node:assert/strict';
import { unrealCameraChoices, mergeUnrealCamera, usageLines, levelName, captureEntries, captureRevision, captureText, findingSummary, capturesByCamera } from '../web/unreal.js';

const cam = (id, extra = {}) => ({ id, name: 'Shot 010', projection: 'perspective', position: [0, -10, 1.7], rotation: [0.766, 0.643, 0, 0],
  lens: 35, aspect: 1.777778, fromUnreal: { level: '/Game/Maps/Harbor', actor: 'CineCameraActor_1' }, created: 't0', ...extra });
const levels = [{ level: '/Game/Maps/Harbor', at: '2026-12-20T10:00:00Z', cameras: [cam('ue-1'), cam('ue-2', { name: 'Top' })] },
  { level: '/Game/Maps/Open', cameras: [{ name: 'no id' }] }];

// Not on the board: offered as new.
assert.deepEqual(unrealCameraChoices(levels, []).map((c) => [c.camera.id, c.state]), [['ue-1', 'new'], ['ue-2', 'new']]);
// On the board with the same view (renamed there): not offered. Moved in Unreal: offered as changed.
const board = [{ ...cam('ue-1'), name: 'Hero shot', reference: { url: '/art.png' } }, { ...cam('ue-2'), position: [0, -10, 2.5] }];
const choices = unrealCameraChoices(levels, board);
assert.deepEqual(choices.map((c) => [c.camera.id, c.state, c.boardName]), [['ue-2', 'changed', 'Shot 010']]);
assert.deepEqual(unrealCameraChoices(null, null), []);

// Adding keeps the board's name, reference and creation time on an update, and never touches other cameras.
const added = mergeUnrealCamera([], cam('ue-1'), 'now');
assert.equal(added.length, 1);
assert.equal(added[0].fromUnreal.added, 'now');
const updated = mergeUnrealCamera(board, cam('ue-1', { position: [1, 1, 1], created: 't9' }), 'later');
assert.equal(updated[0].name, 'Hero shot');
assert.deepEqual(updated[0].reference, { url: '/art.png' });
assert.equal(updated[0].created, 't0');
assert.deepEqual(updated[0].position, [1, 1, 1]);
assert.equal(updated[0].updated, 'later');
assert.deepEqual(updated[1], board[1]);
assert.equal(board[0].position[2], 1.7);  // the input list is not changed

// Where an asset is used: levels from the project files and actors from level sends, one line per level.
const lines = usageLines({ levels: [{ level: '/Game/Maps/Open', packages: 2 }, { level: '/Game/Maps/Harbor', packages: 1 }],
  actors: [{ level: '/Game/Maps/Harbor', label: 'Bridge_1', location: [1, 2, 0.5], at: '2026-12-20T10:00:00Z' }] });
assert.deepEqual(lines.map((l) => [l.name, l.text]), [['Harbor', 'Referenced in saved level · Observed in editor · 1 actor: Bridge_1 at 1.00, 2.00, 0.50 m'], ['Open', 'Referenced in saved level']]);
assert.equal(lines[0].sent, '2026-12-20T10:00:00Z');
const empty = usageLines({ levels: [{level:'Harbor'}], actors:[], editorSends: {Harbor:'t1'} })[0];
assert.equal(empty.sent, 't1');
assert.match(empty.text, /Referenced in saved level.*No matching actor reported/);
assert.deepEqual(usageLines(null), []);
assert.equal(levelName('/Game/Maps/Harbor'), 'Harbor');

// 1.25 captures: waiting, ready and failed requests of this board until added, dismissed or cancelled.
const report = { level: '/Game/Maps/Harbor', engine: '5.4.4', size: [1920, 1080], findings: [
  { status: 'ok', text: 'Captured from Shot 010 as saved on the board.' }, { status: 'check', text: 'Moved.' },
  { status: 'blocked', text: 'Missing.' }, { status: 'info', text: 'Scene capture.' }] };
const capture = (id, extra = {}) => ({ id, kind: 'capture', board: 'b', stage: 'game', status: 'ready', created: 't',
  results: [{ name: 'Shot 010 - Harbor.png', url: '/drafts/cc.png', sha256: 'cc' }], route: { card: 'shot', revision: '' },
  capture: { camera: { id: 'cam-1', name: 'Shot 010' } }, source: { report }, ...extra });
const captureBoard = { id: 'b', frames: { game: { cards: [{ id: 'shot', caption: 'Harbor shot', revisions: [] }] } } };
const captureJobs = [capture('c1'), capture('c2', { status: 'queued', results: [] }), capture('c3', { status: 'failed', results: [] }),
  capture('c4', { dismissed: true }), capture('c5', { status: 'cancelled' }), capture('c6', { board: 'other' }), { id: 'x', kind: 'extension', board: 'b' }];
assert.deepEqual(captureEntries(captureJobs, captureBoard).map((e) => [e.job.id, e.state]), [['c1', 'ready'], ['c2', 'waiting'], ['c3', 'failed']]);
assert.equal(findingSummary(report), '1 to check · 1 blocked');
assert.equal(findingSummary({ findings: [{ status: 'ok' }, { status: 'info' }] }), 'No problems found');
const revision = captureRevision(capture('c1'));
assert.deepEqual([revision.kind, revision.title, revision.url, revision.jobId], ['Unreal capture', 'Shot 010 in Unreal', '/drafts/cc.png', undefined]);
assert.deepEqual([revision.unreal.job, revision.unreal.camera, revision.unreal.check, revision.unreal.blocked, revision.unreal.findings.length], ['c1', 'cam-1', 1, 1, 4]);
assert.equal(captureText(revision.unreal), 'Captured in Unreal · Harbor · Shot 010 · 1 to check · 1 blocked');
assert.equal(captureText(null), '');
// Once on the board, a capture leaves the list; undo (removing it) brings it back.
captureBoard.frames.game.cards[0].revisions.push({ id: 'r1', created: '2026-12-20T10:00:00Z', ...revision });
assert.deepEqual(captureEntries(captureJobs, captureBoard).map((e) => e.job.id), ['c2', 'c3']);
assert.deepEqual(capturesByCamera(captureBoard), { 'cam-1': { at: '2026-12-20T10:00:00Z', url: '/drafts/cc.png', level: '/Game/Maps/Harbor', caption: 'Harbor shot' } });
console.log('unreal ok');
