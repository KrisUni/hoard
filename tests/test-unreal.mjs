// Canvas 1.24: cameras the Unreal editor script sent, as 3D Focus offers them, and an asset's In Unreal lines.
import assert from 'node:assert/strict';
import { unrealCameraChoices, mergeUnrealCamera, usageLines, levelName } from '../web/unreal.js';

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
assert.deepEqual(lines.map((l) => [l.name, l.text]), [['Harbor', '1 actor: Bridge_1 at 1.00, 2.00, 0.50 m'], ['Open', 'Placed (from the project files)']]);
assert.equal(lines[0].sent, '2026-12-20T10:00:00Z');
assert.deepEqual(usageLines(null), []);
assert.equal(levelName('/Game/Maps/Harbor'), 'Harbor');
console.log('unreal ok');
