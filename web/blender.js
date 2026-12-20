// What the Blender extension sent to a board (Canvas 1.22). Pure functions; the storyboard adds the results.
// A send is a ready draft job of kind "extension" with a GLB result, cameras or both, routed to a card and lane.
// It stays pending until its draft is on the board (a revision whose blender.job is the job id) and its cameras
// are on the board (cameras whose fromBlender is the job id), or until it is dismissed. Undo brings it back.

const revisions = (board) => Object.values(board?.frames || {}).flatMap((phase) => (phase?.cards || []).flatMap((card) => card.revisions || []));

export function pendingSends(jobs, board) {
  if (!board) return [];
  const drafts = new Set(revisions(board).map((revision) => revision.blender?.job).filter(Boolean));
  const cameras = new Set((board.cameras || []).map((camera) => camera.fromBlender).filter(Boolean));
  return (jobs || []).filter((job) => job?.kind === 'extension' && job.board === board.id && job.status === 'ready' && !job.dismissed)
    .map((job) => ({
      job, stage: job.stage,
      draft: job.results?.length && !drafts.has(job.id) ? job.results[0] : null,
      cameras: job.cameras?.length && !cameras.has(job.id) ? job.cameras : [],
    }))
    .filter((send) => send.draft || send.cameras.length);
}

// The draft revision for a send: the GLB, credited to the person who sent it from Blender (not an agent).
export function blenderRevision(job) {
  const result = job.results[0];
  const source = job.source || {};
  return {
    name: result.name, title: result.name.replace(/\.glb$/i, ''), url: result.url, sha256: result.sha256, kind: 'Blender export',
    blender: { job: job.id, file: source.file || '', objects: (source.objects || []).slice(0, 50), scope: source.scope || 'scene', version: source.blender || '' },
  };
}

// Cameras from Blender join the board's list. A camera that came from this board (same id) is updated in place and
// keeps its concept-art reference; any other camera is added with a new id.
export function mergeCameras(list, cameras, jobId, makeId) {
  const next = (list || []).map((camera) => ({ ...camera }));
  let added = 0, updated = 0;
  for (const camera of cameras || []) {
    const index = camera.id ? next.findIndex((entry) => entry.id === camera.id) : -1;
    if (index >= 0) {
      next[index] = { ...camera, ...(next[index].reference && { reference: next[index].reference }),
        created: next[index].created || camera.created, fromBlender: jobId };
      updated += 1;
    } else {
      next.push({ ...camera, id: makeId(), created: camera.created || new Date().toISOString(), fromBlender: jobId });
      added += 1;
    }
  }
  return { list: next, added, updated };
}

export function sendSummary(send) {
  const parts = [];
  if (send.draft) parts.push(send.draft.name);
  if (send.cameras.length) parts.push(`${send.cameras.length} camera${send.cameras.length === 1 ? '' : 's'}`);
  return parts.join(' and ');
}
