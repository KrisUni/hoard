// Unreal (Canvas 1.24, captures since 1.25). Pure helpers for what the Hoard editor script sent: cameras that can join a
// board in 3D Focus, and where an asset is used. Nothing here writes to Unreal.

const close = (a, b, tolerance) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => Math.abs(value - b[i]) <= tolerance);
const sameView = (a, b) => close(a.position, b.position, 1e-4) && close(a.rotation, b.rotation, 1e-5)
  && Math.abs((a.lens || 0) - (b.lens || 0)) < .01 && Math.abs((a.aspect || 0) - (b.aspect || 0)) < 1e-4
  && (a.projection || 'perspective') === (b.projection || 'perspective') && Math.abs((a.orthoScale || 0) - (b.orthoScale || 0)) < 1e-4;

// Cameras from the latest level sends that are not on the board, or that changed in Unreal since they were added.
export function unrealCameraChoices(levels, boardCameras) {
  const onBoard = new Map((boardCameras || []).map((camera) => [camera.id, camera]));
  const result = [];
  for (const level of levels || []) {
    for (const camera of level?.cameras || []) {
      if (!camera?.id) continue;
      const existing = onBoard.get(camera.id);
      if (existing && sameView(existing, camera)) continue;
      result.push({ camera, level: level.level, at: level.at, state: existing ? 'changed' : 'new', boardName: existing?.name || '' });
    }
  }
  return result;
}

// Add a camera from Unreal, or update the one added before (same id): the board keeps its name, reference image
// and creation time. Returns the new list.
export function mergeUnrealCamera(list, camera, now = new Date().toISOString()) {
  const next = (list || []).map((entry) => ({ ...entry }));
  const index = next.findIndex((entry) => entry.id === camera.id);
  const fromUnreal = { ...(camera.fromUnreal || {}), added: now };
  if (index < 0) next.push({ ...camera, fromUnreal });
  else {
    const old = next[index];
    next[index] = { ...camera, name: old.name || camera.name, created: old.created || camera.created, updated: now, fromUnreal,
      ...(old.reference && { reference: old.reference }) };
  }
  return next;
}

export const levelName = (path) => String(path || '').split('/').pop() || 'Level';

// "Used in Harbor and Open (2 levels)" and the per-level lines for an asset's In Unreal section.
export function usageLines(view) {
  if (!view) return [];
  const levels = new Map();
  for (const entry of view.levels || []) levels.set(entry.level, { level: entry.level, scanned: entry.packages || 1, actors: [] });
  for (const actor of view.actors || []) {
    if (!levels.has(actor.level)) levels.set(actor.level, { level: actor.level, scanned: 0, actors: [] });
    levels.get(actor.level).actors.push(actor);
  }
  return [...levels.values()].sort((a, b) => a.level.localeCompare(b.level)).map((entry) => {
    const actors = entry.actors.map((actor) => actor.label || actor.name);
    const where = entry.actors[0]?.location ? ` at ${entry.actors[0].location.map((value) => value.toFixed(2)).join(', ')} m` : '';
    const sent = entry.actors[0]?.at || view.editorSends?.[entry.level] || '';
    const evidence = entry.scanned ? ['Referenced in saved level'] : [];
    if (actors.length) evidence.push(`Observed in editor · ${actors.length} actor${actors.length === 1 ? '' : 's'}: ${actors.slice(0, 6).join(', ')}${actors.length > 6 ? '…' : ''}${actors.length === 1 ? where : ''}`);
    else if (sent) evidence.push('No matching actor reported in the latest send');
    return { level: entry.level, name: levelName(entry.level),
      text: evidence.join(' · '), sent };
  });
}

// Captures (Canvas 1.25). A capture job waits for Unreal (queued, working), then holds one image (ready) until it is
// on the board (a revision whose unreal.job is the job id) or dismissed. Failed and cancelled ones show until dismissed.
const revisionsOf = (board) => Object.values(board?.frames || {}).flatMap((phase) => (phase?.cards || []).flatMap((card) => card.revisions || []));

export function captureEntries(jobs, board) {
  if (!board) return [];
  const added = new Set(revisionsOf(board).map((revision) => revision.unreal?.job).filter(Boolean));
  return (jobs || []).filter((job) => job?.kind === 'capture' && job.board === board.id && !job.dismissed && !added.has(job.id)
      && job.status !== 'cancelled')
    .map((job) => ({ job, stage: job.stage, state: job.status === 'ready' ? (job.results?.length ? 'ready' : 'failed') : job.status === 'failed' ? 'failed' : 'waiting' }));
}

export function findingCounts(report) {
  const counts = { ok: 0, info: 0, check: 0, blocked: 0 };
  for (const finding of report?.findings || []) if (finding.status in counts) counts[finding.status] += 1;
  return counts;
}

// "2 to check · 1 blocked", or "No problems found" when every finding is ok or a note.
export function findingSummary(report) {
  const counts = findingCounts(report);
  const parts = [counts.check && `${counts.check} to check`, counts.blocked && `${counts.blocked} blocked`].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'No problems found';
}

// The draft revision for a capture: the image, credited to the person who asked for it (not an agent).
export function captureRevision(job) {
  const result = job.results[0];
  const report = job.source?.report || {};
  const camera = job.capture?.camera || {};
  const counts = findingCounts(report);
  return {
    name: result.name, title: `${camera.name || 'Camera'} in Unreal`, url: result.url, sha256: result.sha256, kind: 'Unreal capture',
    unreal: { job: job.id, level: report.level || '', engine: report.engine || '', camera: camera.id || '', cameraName: camera.name || '',
      size: report.size || null, findings: (report.findings || []).slice(0, 20).map((f) => ({ status: f.status, text: String(f.text || '').slice(0, 300) })),
      check: counts.check, blocked: counts.blocked },
  };
}

// "Captured in Unreal · Harbor · Shot 010 · 1 to check"
export function captureText(unreal) {
  if (!unreal?.job) return '';
  const counts = { check: unreal.check || 0, blocked: unreal.blocked || 0 };
  const problems = [counts.check && `${counts.check} to check`, counts.blocked && `${counts.blocked} blocked`].filter(Boolean).join(' · ');
  return ['Captured in Unreal', unreal.level && levelName(unreal.level), unreal.cameraName, problems].filter(Boolean).join(' · ');
}

// The newest capture of each board camera, for "Phases from this camera".
export function capturesByCamera(board) {
  const latest = {};
  for (const phase of Object.values(board?.frames || {})) {
    for (const card of phase?.cards || []) {
      for (const revision of card.revisions || []) {
        const camera = revision.unreal?.camera;
        if (!camera || !revision.url) continue;
        const at = revision.created || '';
        if (!latest[camera] || at >= latest[camera].at) latest[camera] = { at, url: revision.url, level: revision.unreal.level, caption: card.caption || '' };
      }
    }
  }
  return latest;
}

export const CAPTURE_SIZES = [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160], [1080, 1920], [1024, 1024]];
