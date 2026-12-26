// A failed request says nothing about a particular job. Only a successful list
// can tell the editor that an expected job is missing.
async function loadJobs() {
  try {
    const response = await fetch('/api/jobs', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const { jobs } = await response.json();
    return Array.isArray(jobs) ? jobs : null;
  } catch {
    return null;
  }
}

// One monitor per editor. A launch during a poll requests one fresh pass,
// even if several jobs launch while the previous drafts are being attached.
export function createRunMonitor(pendingRuns, applyUpdates) {
  let timer, polling = false, again = false;

  return async function poll() {
    if (polling) {
      again = true;
      return;
    }
    clearTimeout(timer);
    polling = true;
    try {
      do {
        again = false;
        // Capture IDs before fetching. Never match new runs against an old list.
        const pending = pendingRuns();
        if (!pending.length) return;
        const jobs = await loadJobs();
        const byId = new Map(jobs?.map(job => [job.id, job]));
        const updates = jobs ? pending.map(run => ({ ...run, job: byId.get(run.jobId) })) : [];
        await applyUpdates(jobs, updates);
      } while (again);
    } finally {
      polling = false;
      if (pendingRuns().length) {
        timer = setTimeout(poll, 2000);
        timer?.unref?.();
      }
    }
  };
}
