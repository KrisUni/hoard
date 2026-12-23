import assert from 'node:assert/strict';
import { createRunMonitor } from '../web/run-monitor.js';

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
