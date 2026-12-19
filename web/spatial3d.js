// Spatial 3D reviews saved with a model revision by 3D Focus: proposed transforms, pinned notes,
// drawings, masks and measurements, all in Hoard's Z-up metres (Blender's convention).
// Pure functions: validation, summaries and the agent brief.
import { metres } from './coords.js';

export const VERSION = 1;
export const INTENTS = [['modify', 'Modify'], ['preserve', 'Preserve'], ['remove', 'Remove']];
export const LIMITS = { transforms: 200, pins: 100, strokes: 200, points: 500, masks: 50, measurements: 100, text: 400 };

const finite = (list, length) => Array.isArray(list) && list.length === length && list.every(Number.isFinite);
const round = (value, places = 4) => {
  const factor = 10 ** places;
  const result = Math.round(value * factor) / factor;
  return Object.is(result, -0) ? 0 : result;
};
const vector = (list, places = 4) => list.map((value) => round(value, places));
const text = (value, limit = LIMITS.text) => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, limit);
const id = (value, index) => text(value, 80) || `item-${index + 1}`;
const color = (value) => /^#[0-9a-f]{6}$/i.test(value || '') ? value.toLowerCase() : '#ff6b73';
const node = (value) => Number.isInteger(value) && value >= 0 ? value : null;

function transform(value) {
  if (!value || !finite(value.location, 3) || !finite(value.rotation, 4) || !finite(value.scale, 3)) return null;
  const result = { location: vector(value.location, 5), rotation: vector(value.rotation, 6), scale: vector(value.scale, 5) };
  if (finite(value.euler, 3)) result.euler = vector(value.euler, 3);
  return result;
}

// A measurement with an end on the compared model B names that model and its revision.
function against(value) {
  if (!value || typeof value !== 'object') return {};
  const ends = Array.isArray(value.ends) && value.ends.length === 2 ? value.ends.map((end) => end === 'b' ? 'b' : 'a') : ['a', 'b'];
  if (!ends.includes('b')) return {};
  const ref = value.ref && typeof value.ref === 'object' ? Object.fromEntries(['stage', 'cardId', 'revisionId']
    .map((key) => [key, text(value.ref[key], 80)]).filter(([, item]) => item)) : null;
  return { against: { label: text(value.label, 200) || 'compared model', ends, ...(ref && Object.keys(ref).length && { ref }) } };
}

// Keep only well-formed entries, within limits. Returns null when there is nothing to keep.
export function normalizeSpatial3d(value) {
  if (!value || typeof value !== 'object') return null;
  const transforms = (Array.isArray(value.transforms) ? value.transforms : []).slice(0, LIMITS.transforms).map((entry) => {
    const original = transform(entry?.original), proposed = transform(entry?.proposed);
    return original && proposed ? { node: node(entry.node), object: text(entry.object, 120) || 'Object', original, proposed } : null;
  }).filter(Boolean);
  const pins = (Array.isArray(value.pins) ? value.pins : []).slice(0, LIMITS.pins).map((entry, index) => finite(entry?.point, 3) ? {
    id: id(entry.id, index), point: vector(entry.point), ...(finite(entry.normal, 3) ? { normal: vector(entry.normal, 3) } : {}),
    node: node(entry.node), object: text(entry.object, 120), text: text(entry.text),
  } : null).filter(Boolean);
  const strokes = (Array.isArray(value.strokes) ? value.strokes : []).slice(0, LIMITS.strokes).map((entry, index) => {
    const points = (Array.isArray(entry?.points) ? entry.points : []).filter((point) => finite(point, 3)).slice(0, LIMITS.points).map((point) => vector(point));
    return points.length > 1 ? { id: id(entry.id, index), color: color(entry.color), width: Math.min(24, Math.max(1, Number(entry.width) || 4)),
      objects: (Array.isArray(entry.objects) ? entry.objects : []).slice(0, 20).map((name) => text(name, 120)).filter(Boolean), points } : null;
  }).filter(Boolean);
  const masks = (Array.isArray(value.masks) ? value.masks : []).slice(0, LIMITS.masks).map((entry, index) => finite(entry?.center, 3) && Number(entry.radius) > 0 ? {
    id: id(entry.id, index), intent: INTENTS.some(([key]) => key === entry.intent) ? entry.intent : 'modify',
    center: vector(entry.center), radius: round(Math.min(1e4, Number(entry.radius))),
    objects: (Array.isArray(entry.objects) ? entry.objects : []).slice(0, 40).map((name) => text(name, 120)).filter(Boolean),
  } : null).filter(Boolean);
  const measurements = (Array.isArray(value.measurements) ? value.measurements : []).slice(0, LIMITS.measurements).map((entry, index) =>
    finite(entry?.a, 3) && finite(entry?.b, 3) ? { id: id(entry.id, index), a: vector(entry.a), b: vector(entry.b), ...against(entry.against) } : null).filter(Boolean);
  if (!transforms.length && !pins.length && !strokes.length && !masks.length && !measurements.length) return null;
  const result = { version: VERSION, axes: 'z-up', units: 'metres', transforms, pins, strokes, masks, measurements };
  if (value.camera && typeof value.camera === 'object') result.camera = value.camera;
  if (typeof value.view === 'string' && /^\/drafts\/[0-9a-f]{64}\.png$/.test(value.view)) result.view = value.view;
  return result;
}

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function spatial3dSummary(value) {
  const spatial = normalizeSpatial3d(value);
  if (!spatial) return '';
  return [
    spatial.transforms.length && plural(spatial.transforms.length, 'proposed transform'),
    spatial.pins.length && plural(spatial.pins.length, 'note'),
    spatial.strokes.length && plural(spatial.strokes.length, 'drawing'),
    spatial.masks.length && plural(spatial.masks.length, 'mask'),
    spatial.measurements.length && plural(spatial.measurements.length, 'measurement'),
  ].filter(Boolean).join(' · ');
}

const AXES = ['X', 'Y', 'Z'];
const signed = (value) => `${value < 0 ? '−' : '+'}${metres(Math.abs(value))}`;

// "moved −2 m along X; rotated +12° about Y; scaled ×1.5 along Z"
export function describeChange(original, proposed) {
  const parts = [];
  const moves = AXES.map((axis, i) => [axis, proposed.location[i] - original.location[i]]).filter(([, delta]) => Math.abs(delta) > 5e-4);
  if (moves.length) parts.push(`moved ${moves.map(([axis, delta]) => `${signed(delta)} along ${axis}`).join(', ')}`);
  if (original.euler && proposed.euler) {
    const turns = AXES.map((axis, i) => {
      let delta = proposed.euler[i] - original.euler[i];
      delta = ((delta + 540) % 360) - 180;
      return [axis, delta];
    }).filter(([, delta]) => Math.abs(delta) > .05);
    if (turns.length) parts.push(`rotated ${turns.map(([axis, delta]) => `${delta < 0 ? '−' : '+'}${+Math.abs(delta).toFixed(1)}° about ${axis}`).join(', ')}`);
  } else if (original.rotation.some((value, i) => Math.abs(value - proposed.rotation[i]) > 1e-5)) parts.push('rotated');
  const scales = AXES.map((axis, i) => [axis, original.scale[i] ? proposed.scale[i] / original.scale[i] : 1]).filter(([, ratio]) => Math.abs(ratio - 1) > 5e-4);
  if (scales.length) {
    const uniform = scales.length === 3 && scales.every(([, ratio]) => Math.abs(ratio - scales[0][1]) < 5e-4);
    parts.push(uniform ? `scaled ×${+scales[0][1].toFixed(3)}` : `scaled ${scales.map(([axis, ratio]) => `×${+ratio.toFixed(3)} along ${axis}`).join(', ')}`);
  }
  return parts.join('; ') || 'unchanged';
}

const point = (list) => `(${list.map((value) => +value.toFixed(2)).join(', ')})`;

export const DATA_FORMAT = 'hoard-spatial-review-v1';
// Readable lines per section in the brief; the JSON attachment always has every entry.
const BRIEF_ROWS = 40;

// The complete review as one JSON document for an agent job: every transform, exact stroke points, masks,
// measurements, the camera and the files it belongs to. Built from normalized data, so it is always valid.
export function spatial3dData(value, { title = 'Model', file = '', view = '', revision = '', card = '', stage = '' } = {}) {
  const spatial = normalizeSpatial3d(value);
  if (!spatial) return null;
  return { format: DATA_FORMAT, model: { title: text(title, 200), file: text(file, 2048), revision: text(revision, 240), card: text(card, 240), stage: text(stage, 100) },
    ...(view && { annotatedView: text(view, 2048) }), ...spatial };
}

// Checks a parsed spatial data document: the format, Z-up metres and well-formed entries, nothing dropped.
export function validSpatialData(document) {
  if (!document || typeof document !== 'object' || document.format !== DATA_FORMAT) return false;
  const spatial = normalizeSpatial3d(document);
  if (!spatial || document.axes !== 'z-up' || document.units !== 'metres') return false;
  return ['transforms', 'pins', 'strokes', 'masks', 'measurements'].every((key) =>
    JSON.stringify(spatial[key]) === JSON.stringify(document[key] || []));
}

const more = (lines, list, row) => {
  list.slice(0, BRIEF_ROWS).forEach((entry, index) => lines.push(row(entry, index)));
  if (list.length > BRIEF_ROWS) lines.push(`- … and ${list.length - BRIEF_ROWS} more in the JSON attachment.`);
};

// Readable directions for the agent's shared context. The exact data travels as a separate JSON attachment
// (dataFile), so this text never carries JSON and is never cut in the middle of it.
export function spatial3dBrief(value, { title = 'Model', file = '', view = '', dataFile = '' } = {}) {
  const spatial = normalizeSpatial3d(value);
  if (!spatial) return '';
  const lines = [`3D spatial brief for ${title}${file ? ` (${file})` : ''}.`,
    'Coordinates are Hoard world space: Z up, metres, Blender convention. Object names are Blender object names; node is the glTF node index.'];
  if (dataFile) lines.push(`Exact data: ${dataFile} (JSON attachment, format ${DATA_FORMAT}). It has every entry below, exact stroke points and the camera. Use it as the source of truth.`);
  if (view) lines.push(`Annotated view: ${view}, from the camera saved with the review.`);
  if (spatial.transforms.length) {
    lines.push('', `Proposed transforms (${spatial.transforms.length}; apply these to the named objects):`);
    more(lines, spatial.transforms, (entry) => `- ${entry.object}${entry.node != null ? ` [node ${entry.node}]` : ''}: ${describeChange(entry.original, entry.proposed)}. Location ${point(entry.original.location)} → ${point(entry.proposed.location)}.`);
  }
  if (spatial.pins.length) {
    lines.push('', `Notes pinned on the model (${spatial.pins.length}):`);
    more(lines, spatial.pins, (pin, index) => `${index + 1}. ${pin.object ? `On ${pin.object} ` : ''}at ${point(pin.point)}: ${pin.text || '(no text)'}`);
  }
  if (spatial.masks.length) {
    lines.push('', `Masked regions (${spatial.masks.length} spheres):`);
    more(lines, spatial.masks, (mask) => `- ${INTENTS.find(([key]) => key === mask.intent)[1]}: centre ${point(mask.center)}, radius ${metres(mask.radius)}${mask.objects.length ? `, touches ${mask.objects.join(', ')}` : ''}.`);
    lines.push('Modify regions are where to change the model. Keep Preserve regions as they are. Remove regions should be taken away.');
  }
  if (spatial.strokes.length) {
    const touched = [...new Set(spatial.strokes.flatMap((stroke) => stroke.objects))];
    const points = spatial.strokes.reduce((total, stroke) => total + stroke.points.length, 0);
    lines.push('', `Drawings: ${plural(spatial.strokes.length, 'stroke')} with ${plural(points, 'point')} on the model${touched.length ? `, over ${touched.join(', ')}` : ''}. ${dataFile ? 'The exact paths are in the JSON attachment; the' : 'The'} annotated view shows them.`);
  }
  if (spatial.measurements.length) {
    lines.push('', `Measurements (${spatial.measurements.length}):`);
    more(lines, spatial.measurements, (entry) => {
      const dx = entry.b[0] - entry.a[0], dy = entry.b[1] - entry.a[1], dz = entry.b[2] - entry.a[2];
      const [from, to] = entry.against?.ends || [];
      const where = !entry.against ? '' : from === 'b' && to === 'b' ? ` (measured on ${entry.against.label})`
        : ` (from ${from === 'b' ? entry.against.label : 'this model'} to ${to === 'b' ? entry.against.label : 'this model'})`;
      return `- ${point(entry.a)} to ${point(entry.b)}: ${metres(Math.hypot(dx, dy, dz))}, height ${metres(Math.abs(dz))}${where}.`;
    });
  }
  lines.push('', 'Return a complete new revision of the model as a draft. Keep everything that is not mentioned unchanged.');
  return lines.join('\n');
}
