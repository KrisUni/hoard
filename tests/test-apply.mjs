// Canvas 1.26: staged plans on the board: which reviews a plan can hold, the history lines and the timeline lines.
import assert from 'node:assert/strict';
import { reviewSteps, checkSteps, planEntries, planState, planLine, skippedLines, stepsText, appliedLines } from '../web/apply.js';
import { cardTimeline } from '../web/timeline.js';

const t = (location) => ({ location, rotation: [1, 0, 0, 0], scale: [1, 1, 1] });
const review = { transforms: [{ object: 'Bridge', original: t([0, 0, 0]), proposed: t([1, 0, 0]) }] };
const board = { id: 'east', frames: {
  build: { pick:'bridge',pickInfo:{revisionId:'b1',by:'person'}, approvalId: 'ap1', approvals: [{ id: 'ap1', cardId: 'bridge', revisionId: 'b1' }], cards: [
    { id: 'bridge', caption: 'Bridge', revisionId: 'b2', revisions: [{ id: 'b1', spatial3d: review }, { id: 'b2', spatial3d: { pins: [{}] } }, { id: 'b3', spatial3d: review }] },
    { id: 'note', kind: 'note', revisions: [{ id: 'n1', spatial3d: review }] }] },
  game: { cards: [{ id: 'tower', caption: 'Tower', revisionId: 't1', revisions: [{ id: 't1', spatial3d: review }] }] } } };

// Only revisions with proposed transforms, notes skipped; approval and current revision marked.
assert.deepEqual(reviewSteps(board).map((s) => [s.stage, s.card, s.version, s.count, s.picked, s.current]),
  [['build', 'bridge', 1, 1, true, false], ['build', 'bridge', 3, 1, false, false], ['game', 'tower', 1, 1, false, true]]);
assert.deepEqual(reviewSteps(board, ['game']).map((s) => s.card), ['tower']);
assert.throws(() => checkSteps([]), /at least one/);
assert.throws(() => checkSteps(Array(11).fill({})), /at most 10/);

const steps = [{ stage: 'build', card: 'bridge', cardName: 'Bridge', revision: 'b1', version: 1 }, { stage: 'game', card: 'tower', cardName: 'Tower', revision: 't1', version: 1 }];
const applied = { tool: 'unreal', by: 'Sam', file: '/Game/Maps/Harbor', steps: [
  { card: 'bridge', revision: 'b1', objects: [{ object: 'Bridge' }], skipped: [] },
  { card: 'tower', revision: 't1', objects: [{ object: 'Tower' }, { object: 'Bridge' }], skipped: [{ object: 'Lamp', reason: 'several actors have this label' }] }], stopped: null };
const job = (extra) => ({ id: 'j', kind: 'apply', board: 'east', created: '2026-12-20T10:00:00Z', status: 'queued', plan: { tool: 'unreal', target: {project:'Harbor', level:'/Game/Maps/Harbor'}, steps }, ...extra });

assert.equal(stepsText(job()), 'Bridge v1 → Tower v1');
assert.equal(planLine(job()), 'Waiting for Unreal: Hoard, Apply plans in the editor');
assert.equal(planLine(job({ plan: { tool: 'blender', steps } })), 'Waiting for Blender: Apply plan in the Hoard panel');
assert.equal(planState(job({ status: 'working' })), 'applying');
const done = job({ status: 'ready', applied });
const legacy = { tool: 'unreal', steps };
assert.match(planLine(job({plan:legacy})), /Cancel and stage again/);
assert.match(planLine({...done,plan:legacy}), /Restore manually/);
assert.equal(planLine(done), 'Applied in Unreal · Harbor by Sam · 2 objects · restore available');
assert.deepEqual(skippedLines(done), ['Step 2: Lamp left alone (several actors have this label)']);
const stopped = job({ status: 'ready', applied: { ...applied, steps: applied.steps.slice(0, 1), stopped: { step: 1, message: 'Tower is locked' } } });
assert.equal(planLine(stopped), 'Applied steps 1 to 1 in Unreal · Harbor by Sam, stopped at step 2: Tower is locked · restore available');
const restored = job({ status: 'ready', applied, restored: { by: 'Sam', objects: ['Bridge'] } });
assert.equal(planState(restored), 'restored');
assert.equal(planLine(restored), 'Applied in Unreal · Harbor by Sam, restored by Sam');
assert.equal(planLine(job({ status: 'cancelled' })), 'Cancelled before it was applied');
assert.equal(planLine(job({ status: 'failed', message: 'Nothing applied: step 1 failed.' })), 'Nothing applied: step 1 failed.');
const blenderDone = job({ status: 'ready', plan: { tool: 'blender', steps }, applied: { ...applied, tool: 'blender', file: '/p/Bridge.blend', by: '' } });
assert.equal(planLine(blenderDone), 'Applied in Blender · Bridge.blend · 2 objects · restore available');

// The history: this board, not dismissed, newest first; filtered by phase through the steps.
const jobs = [job({ id: 'a', created: '1' }), job({ id: 'b', created: '2', dismissed: true }), job({ id: 'c', created: '3', plan: { tool: 'unreal', steps: steps.slice(1) } }),
  job({ id: 'd', board: 'west' }), { id: 'e', kind: 'capture', board: 'east' }];
assert.deepEqual(planEntries(jobs, board).map((j) => j.id), ['c', 'a']);
assert.deepEqual(planEntries(jobs, board, 'build').map((j) => j.id), ['a']);

// Timeline: the reviewed revision says where it was applied; queued plans and other revisions do not.
assert.deepEqual(appliedLines([done, job()], 'east', 'bridge', 'b1'), ['Applied in Unreal · Harbor by Sam · 2 objects · restore available']);
assert.deepEqual(appliedLines([done], 'east', 'bridge', 'b3'), []);
assert.deepEqual(appliedLines([done], 'west', 'bridge', 'b1'), []);
const partial = { ...done, partialRestore: { objects: ['Tower'], left: [{ object: 'Bridge', reason: 'changed' }] } };
assert.equal(planState(partial), 'partial');
assert.match(planLine(partial), /1 unresolved/);
assert.match(skippedLines(partial)[0], /Bridge unresolved .*changed/);
const frame = board.frames.build;
const timeline = cardTimeline(frame, frame.cards[0], { applies: (card, revision) => appliedLines([done], 'east', card, revision) });
const v1 = timeline.rows.find((row) => row.revisionId === 'b1');
assert.ok(v1.changes.includes('Applied in Unreal · Harbor by Sam · 2 objects · restore available'), v1.changes);
assert.ok(!cardTimeline(frame, frame.cards[0]).rows.find((row) => row.revisionId === 'b1').changes.some((c) => c.startsWith('Applied in Unreal')));
console.log('apply ok');
