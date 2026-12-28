// The agent jobs started from the boards: launch, cancel, lost answers and handing each result over once.
// One instance per mounted editor. What may start, where a draft goes and how a run looks stay in the editor.
// Work is found by its IDs after every wait, because undo and a refresh replace the board objects.
import { createRunMonitor } from './run-monitor.js';
import { BUILD_LABELS } from './steps.js';
import { dropRun, failRun, findRun, runsOf, setRuns } from './runs.js';

// The editor passes these for the results:
//   paused()            true while a canvas gesture must not be interrupted
//   onPoll(jobs, next)  wraps each poll; jobs is null when Hoard did not answer, and next() handles the updates
//   onJob(id, job)      what the server says about a pending run, before anything else happens to it
//   prepare(job, run)   the drafts with their previews; it may wait
//   deliver(result)     puts the drafts on the board; it must not wait, or the run could be cancelled in between
//   onEnd(run)          a run finished, or failed when it has an error; a cancelled one is not reported
export function createBoardRuns({ getData, saves, runAgent, render, paused, onPoll, onJob, prepare, deliver, onEnd, onStop }) {
  // Jobs that have no answer from the executor yet: 'saving', then 'launching'. The monitor leaves them alone.
  const starting = new Map();
  const watch = createRunMonitor(pending, (jobs, updates) => onPoll(jobs, () => collect(updates)));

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
  async function launch({ boardId, stage, run, retry, brief, request, buildWith, options, keyFor }) {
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
      const job = await runAgent(brief, request, id, buildWith, { ...options, boardRevision: saves.revision });
      if (current()) {
        current().agentName = [job.agentName, job.model, BUILD_LABELS[job.buildWith]].filter(Boolean).join(' · ');
        if (keyFor && job.dependencies) current().sourceKey = keyFor(job.dependencies);
      } else await cancelJob(id);
    } catch (error) {
      if (current()) {
        const reason = error.message || 'Hoard could not start this step.';
        if (starting.get(id) === 'launching' && !error.rejected) {
          // A lost response is not a rejection. Follow this same ID through reloads.
          current().confirming = reason;
        } else {
          failRun(phaseOf(boardId, stage), id, reason);
          onEnd({ boardId, stage, job: id, error: reason });
        }
      }
    } finally {
      starting.delete(id);
    }
    changed();
    void watch();
  }

  const post = (id, action) => fetch(`/api/jobs/${encodeURIComponent(id)}/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15000)
  });
  const cancelJob = id => post(id, 'cancel');
  const stopping = new Set();

  function remove(id) {
    const entry = find(id);
    if (entry) { dropRun(entry.phase, id); changed(); }
  }

  function preserve(job) {
    const entry = find(job.id);
    if (!entry) return;
    const run = findRun(entry.phase, job.id);
    dropRun(entry.phase, job.id);
    onStop?.({...entry, run, job});
    changed();
  }

  async function cancel(id) {
    const run = findRun(find(id)?.phase, id);
    if (!run || stopping.has(id)) return;
    if (starting.get(id) === 'saving') return remove(id);
    run.cancelling = true;
    delete run.cancelFailed;
    changed();
    // Launch may still be uploading files. Cancel once it is discoverable.
    if (starting.has(id)) return;
    stopping.add(id);
    try {
      const response = await cancelJob(id);
      if (!response.ok) throw Error();
      const result = await response.json();
      if (result.status === 'stopping') return;
      if (result.status === 'stopped') preserve(result);
      else if (result.status === 'cancelled') remove(id);
      else if (['ready','failed'].includes(result.status)) {
        const current = findRun(find(id)?.phase, id);
        if (current) { delete current.cancelling; changed(); }
      } else throw Error();
    } catch {
      const current = findRun(find(id)?.phase, id);
      if (current) {
        delete current.cancelling;
        current.cancelFailed = true;
        changed();
      }
    } finally {
      stopping.delete(id);
    }
  }

  async function collect(updates) {
    for (let { boardId, stage, jobId, job } of updates) {
      if (paused()) break;
      // An earlier result may have waited for a preview while the user cancelled or retried this one.
      const waiting = () => {
        const run = findRun(phaseOf(boardId, stage), jobId);
        return run && !run.error ? run : null;
      };
      const pendingRun = waiting();
      if (!pendingRun || stopping.has(jobId)) continue;
      if (!job) {
        // A second tab can see the saved run while the first is still uploading.
        if (!pendingRun.confirming && Date.now() - Date.parse(pendingRun.started) < 60000) continue;
        try {
          const answer = await post(jobId, 'resolve-launch');
          if (!answer.ok) continue;
          job = await answer.json();
          if (!waiting() || stopping.has(jobId) || job.id !== jobId) continue;
        } catch { continue; }
      }
      const active = waiting();
      if (job.status === 'stopping') continue;
      if (job.status === 'stopped' || (job.status === 'failed' && job.checkpoint && onStop)) {
        preserve(job);
        continue;
      }
      if (active.cancelling || (active.cancelFailed && job.status === 'cancelled')) {
        if (['cancelled', 'missing'].includes(job.status)) { remove(jobId); continue; }
        if (['queued','working'].includes(job.status)) { await cancel(jobId); continue; }
        delete active.cancelling;
      }
      if (active.confirming && job.status !== 'missing') { delete active.confirming; changed(); }
      onJob(jobId, job);
      if (job?.status === 'queued' || job?.status === 'working') continue;
      if (job?.status === 'ready' && job.results?.length) {
        const drafts = await prepare(job, waiting());
        const run = waiting();
        if (!run || run.cancelling) continue;
        dropRun(phaseOf(boardId, stage), jobId);
        deliver({ boardId, stage, job, run, drafts });
        onEnd({ boardId, stage, job: jobId });
      } else {
        const reason = job?.status === 'ready'
          ? 'The agent finished without a draft. Retry to generate one.'
          : job?.message || waiting().confirming || 'This run was interrupted. Try again.';
        failRun(phaseOf(boardId, stage), jobId, reason);
        changed();
        // Cancelled from the header, another tab or by removing the connection.
        if (job?.status !== 'cancelled') onEnd({ boardId, stage, job: jobId, error: reason });
      }
    }
  }

  return { launch, cancel, cancelJob, watch, phases, phaseOf, find, isStarting: () => starting.size > 0 };
}
