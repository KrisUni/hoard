import assert from 'node:assert/strict';
import { createRunMonitor } from '../web/run-monitor.js';
import { createBoardRuns } from '../web/board-runs.js';

// Drive the next scheduled check without waiting two seconds or mounting the editor.
const timers = new Set();
globalThis.setTimeout = callback => {
  const timer = { callback };
  timers.add(timer);
  return timer;
};
globalThis.clearTimeout = timer => timers.delete(timer);
async function tick() {
  assert.equal(timers.size, 1);
  const [timer] = timers;
  timers.delete(timer);
  await timer.callback();
}

const first = { boardId: 'board', stage: 'whitebox', jobId: 'a' };
const replacement = { ...first, jobId: 'b' };
const other = { boardId: 'other', stage: 'whitebox', jobId: 'c' };
const response = jobs => ({ ok: true, json: async () => ({ jobs }) });
let runs = [first], calls = 0, release;
globalThis.fetch = async url => {
  assert.equal(url, '/api/jobs');
  calls++;
  if (calls === 1) return new Promise(resolve => { release = resolve; });
  return response([{ id: 'c' }, { id: 'b' }]);
};
const batches = [];
const poll = createRunMonitor(() => runs, (jobs, updates) => batches.push({ jobs, updates }));
const inFlight = poll();
runs = [replacement, other];
void poll();
void poll();
assert.equal(calls, 1, 'launches during a poll must wait for it');
release(response([{ id: 'a' }]));
await inFlight;
assert.equal(calls, 2, 'one fresh poll covers both launches');
assert.deepEqual(batches[0].updates, [{ ...first, job: { id: 'a' } }]);
assert.deepEqual(batches[1].updates, [
  { ...replacement, job: { id: 'b' } },
  { ...other, job: { id: 'c' } }
]);

globalThis.fetch = async () => { throw Error('offline'); };
await tick();
assert.deepEqual(batches.at(-1), { jobs: null, updates: [] }, 'offline is not a missing job');
globalThis.fetch = async () => response([{ id: 'b', status: 'ready' }]);
await tick();
assert.deepEqual(batches.at(-1).updates, [
  { ...replacement, job: { id: 'b', status: 'ready' } },
  { ...other, job: undefined }
]);

// A scheduled check after cancellation should neither fetch nor reschedule.
runs = [];
await tick();
assert.equal(batches.length, 4);
assert.equal(timers.size, 0);
console.log('PASS single board poll, replacement, recovery, missing job and idle stop');

// The run module needs no page: a document, a save queue, an executor and the editor's callbacks are enough.
const frame = { run: { job: 'a', card: 'horns' }, otherRuns: [{ job: 'b', card: 'cloak' }] };
const data = { boards: [{ id: 'knight', frames: { geometry: frame } }] };
let jobs = [{ id: 'a', status: 'ready', results: [{}] }, { id: 'b', status: 'ready', results: [{}, {}] }];
let gesture = true, saveFails = false, preview;
const delivered = [], launched = [], ended = [];
globalThis.fetch = async () => response(jobs);
const board = createBoardRuns({
  getData: () => data, render() {}, paused: () => gesture, onPoll: (_, next) => next(), onJob() {},
  saves: { enqueueSave() {}, persisted: async () => { if (saveFails) throw Error('Not saved'); } },
  runAgent: async (brief, request, id) => { launched.push(id); return { agentName: 'Agent' }; },
  prepare: async job => { if (job.id === 'a') await new Promise(resolve => { preview = resolve; }); return job.results; },
  deliver: ({ job, run, drafts }) => delivered.push([job.id, run.card, drafts.length]),
  onEnd: ({ job, error }) => ended.push([job, error])
});
await board.watch();
assert.deepEqual(delivered, [], 'results wait for a canvas gesture');
gesture = false;
const collecting = tick();
while (!preview) await null;
// The run is replaced while its preview is made. Only the other result is delivered, and the new run stays.
frame.run = { job: 'c', card: 'horns' };
jobs = [];
preview();
await collecting;
assert.deepEqual(delivered, [['b', 'cloak', 2]]);
assert.deepEqual(ended, [['b', undefined]], 'several drafts are one result, and a replaced run is not one');
assert.equal(frame.run.job, 'c');
assert.equal(frame.otherRuns, undefined);
frame.run = { job: 'd', error: 'Failed' };
saveFails = true;
await board.launch({ boardId: 'knight', stage: 'geometry', run: {}, retry: 'd' });
assert.equal(launched.length, 0, 'an unsaved run is not started');
assert.match(frame.run.error, /Not saved/);
assert.match(ended.at(-1)[1], /Not saved/);
saveFails = false;
await board.launch({ boardId: 'knight', stage: 'geometry', run: {} });
assert.equal(frame.run.job, launched[0]);
assert.equal(frame.run.agentName, 'Agent');
assert.equal(frame.otherRuns, undefined, 'a new start clears the failed run');
console.log('PASS run module without a page: gesture, replaced run, several drafts, failed save and launch');
