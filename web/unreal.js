// Unreal, read-only (Canvas 1.24). Pure helpers for what the Hoard editor script sent: cameras that can join a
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
    return { level: entry.level, name: levelName(entry.level),
      text: actors.length
        ? `${actors.length} actor${actors.length === 1 ? '' : 's'}: ${actors.slice(0, 6).join(', ')}${actors.length > 6 ? '…' : ''}${actors.length === 1 ? where : ''}`
        : 'Placed (from the project files)',
      sent: entry.actors[0]?.at || '' };
  });
}
