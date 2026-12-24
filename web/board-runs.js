// Runs one agent job per pending entry on a board: launch, cancel and lost answers, one instance per mounted editor.
// What may start, and how it looks, stays in the editor. Work is found by its IDs after every wait, because undo
// and a refresh replace the board objects.
import { createRunMonitor } from './run-monitor.js';
import { dropRun, failRun, findRun, runsOf, setRuns } from './runs.js';

export function createBoardRuns({ getData, saves, runAgent, render, applyUpdates }) {
  // Jobs that have no answer from the executor yet: 'saving', then 'launching'. The monitor leaves them alone.
  const starting = new Map();
  const watch = createRunMonitor(pending, applyUpdates);

  const phases = () => getData().boards.flatMap((target) => Object.entries(target.frames).map(([stage, phase]) => ({ target, stage, phase })));
  const phaseOf = (boardId, stage) => getData().boards.find((entry) => entry.id === boardId)?.frames[stage];
  const find = (job) => phases().find(({ phase }) => findRun(phase, job));

  function pending() {
    if (!getData()) return [];
    return phases().flatMap(({ target, stage, phase }) => runsOf(phase).filter((run) => !run.error && !starting.has(run.job))
      .map((run) => ({ boardId: target.id, stage, jobId: run.job })));
  }

  function changed() {
    saves.enqueueSave();
    render();
  }

  // The run is kept on the phase, so a reload still collects its draft. The job has the same ID, so it starts only once.
  // A retry replaces the run that failed. Any other start clears every failed run and leaves the active ones going.
  async function launch({ boardId, stage, run, retry, brief, request, buildWith, options }) {
    const id = crypto.randomUUID().replaceAll('-', '');
    const current = () => findRun(phaseOf(boardId, stage), id);
    const phase = phaseOf(boardId, stage);
    starting.set(id, 'saving');
    setRuns(phase, [{ ...run, job: id }, ...runsOf(phase).filter((other) => retry ? other.job !== retry : !other.error)]);
    changed();
    try {
      // The run is saved first, so a board that cannot be saved never starts a paid run.
      await saves.persisted();
      if (!current()) return;
      starting.set(id, 'launching');
      const job = await runAgent(brief, request, id, buildWith, options);
      const agentName = [job.agentName, job.model, job.buildWith === 'python' ? 'Python script' : job.buildWith && 'Blender'].filter(Boolean).join(' · ');
      // Cancelled while it was starting: stop the job too.
      if (current()) current().agentName = agentName; else await cancelJob(id);
    } catch (error) {
      // The job may exist even though its answer was lost; then keep waiting for it.
      const found = starting.get(id) === 'launching' && await fetch(`/api/jobs/${id}`, { cache: 'no-store' }).then((response) => response.ok).catch(() => false);
      if (current()) {
        if (!found) failRun(phaseOf(boardId, stage), id, error.message || 'Hoard could not start this step.');
      } else if (found) await cancelJob(id).catch(() => {});
    } finally {
      starting.delete(id);
    }
    changed();
    void watch();
  }

  // Stops a job on the server only. It may have no run on any board here.
  const cancelJob = (id) => fetch(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });

  async function cancel(id) {
    dropRun(find(id).phase, id);
    changed();
    // While its board is being saved there is no job yet, and launch() stops before making one.
    if (starting.get(id) !== 'saving' && !(await cancelJob(id)).ok) throw new Error('Hoard could not cancel this run.');
  }

  return { launch, cancel, cancelJob, watch, phases, phaseOf, find, isStarting: () => starting.size > 0 };
}
