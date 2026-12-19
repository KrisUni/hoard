// Spatial 3D reviews: validation, summaries and the agent brief.
import assert from 'node:assert/strict';
import { normalizeSpatial3d, spatial3dSummary, describeChange, spatial3dBrief, LIMITS } from '../web/spatial3d.js';

assert.equal(normalizeSpatial3d(null), null);
assert.equal(normalizeSpatial3d({ pins: [{ point: [1, 2] }] }), null, 'malformed entries are dropped');

const original = { location: [2.5, 0, -1], rotation: [1, 0, 0, 0], euler: [0, 0, 0], scale: [1, 1, 1] };
const proposed = { location: [0.5, 0, -1], rotation: [0.994522, 0, 0.104528, 0], euler: [0, 12, 0], scale: [1, 1, 1.5] };
const review = normalizeSpatial3d({
  transforms: [{ node: 3, object: 'Pillar_2.5', original, proposed }, { object: 'Broken', original }],
  pins: [{ id: 'p1', point: [0.5, 0, 0.3], normal: [0, -1, 0], node: 3, object: 'Pillar_2.5', text: 'Make this look partially collapsed.\u0007' }],
  strokes: [{ id: 's1', color: '#FF6B73', width: 99, objects: ['Pillar_2.5'], points: [[0, 0, 0], [1, 0, 0], [1, 1, 'x'], [1, 1, 1]] }, { points: [[0, 0, 0]] }],
  masks: [{ id: 'm1', intent: 'remove', center: [0.5, 0, 1], radius: 0.8, objects: ['Pillar_2.5'] }, { center: [0, 0, 0], radius: -1 }],
  measurements: [{ a: [0, 0, 0], b: [3, 4, 12] }],
  view: 'javascript:alert(1)',
  camera: { name: 'View', position: [0, -10, 2] },
});
assert.equal(review.transforms.length, 1);
assert.equal(review.pins[0].text, 'Make this look partially collapsed.', 'control characters are stripped');
assert.equal(review.strokes.length, 1);
assert.equal(review.strokes[0].points.length, 3, 'bad points are dropped');
assert.equal(review.strokes[0].width, 24, 'widths are clamped');
assert.equal(review.strokes[0].color, '#ff6b73');
assert.equal(review.masks.length, 1);
assert.equal(review.view, undefined, 'only local draft images are kept as the view');
assert.equal(review.axes, 'z-up');
assert.equal(normalizeSpatial3d({ ...review, view: `/drafts/${'a'.repeat(64)}.png` }).view, `/drafts/${'a'.repeat(64)}.png`);
const many = normalizeSpatial3d({ pins: Array.from({ length: 500 }, () => ({ point: [0, 0, 0], text: 'x'.repeat(2000) })) });
assert.equal(many.pins.length, LIMITS.pins);
assert.equal(many.pins[0].text.length, LIMITS.text);

assert.equal(spatial3dSummary(review), '1 proposed transform · 1 note · 1 drawing · 1 mask · 1 measurement');
assert.equal(spatial3dSummary({}), '');
assert.equal(describeChange(original, proposed), 'moved −2 m along X; rotated +12° about Y; scaled ×1.5 along Z');
assert.equal(describeChange(original, { ...original, scale: [2, 2, 2] }), 'scaled ×2');
assert.equal(describeChange(original, { ...original, euler: [0, 0, 350] }), 'rotated −10° about Z', 'rotations take the short way');
assert.equal(describeChange(original, original), 'unchanged');

const brief = spatial3dBrief(review, { title: 'Bridge', file: 'bridge.glb', view: 'Bridge annotated view.png' });
assert.match(brief, /Z up, metres, Blender convention/);
assert.match(brief, /- Pillar_2\.5 \[node 3\]: moved −2 m along X; rotated \+12° about Y/);
assert.match(brief, /1\. On Pillar_2\.5 at \(0\.5, 0, 0\.3\): Make this look partially collapsed\./);
assert.match(brief, /- Remove: centre \(0\.5, 0, 1\), radius 80 cm, touches Pillar_2\.5\./);
assert.match(brief, /Annotated view: Bridge annotated view\.png/);
assert.match(brief, /13 m, height 12 m/);
const json = JSON.parse(brief.slice(brief.lastIndexOf('\n') + 1));
assert.equal(json.strokes[0].points, 3);
assert.deepEqual(json.strokes[0].bounds, { min: [0, 0, 0], max: [1, 1, 1] });
assert.ok(brief.length < 28000);
// A measurement with an end on the compared model names that model and revision (1.17.2).
{
  const measured = normalizeSpatial3d({ measurements: [
    { id: 'm1', a: [2, 0, 3], b: [2, 0, .3], against: { label: 'v2 draft · Bridge', ends: ['b', 'b'], ref: { stage: 'whitebox', cardId: 'bridge', revisionId: 'b-2', extra: 'x' } } },
    { id: 'm2', a: [0, 0, 0], b: [1, 0, 0], against: { label: 'ignored', ends: ['a', 'a'] } },
  ] });
  assert.deepEqual(measured.measurements[0].against, { label: 'v2 draft · Bridge', ends: ['b', 'b'], ref: { stage: 'whitebox', cardId: 'bridge', revisionId: 'b-2' } });
  assert.equal(measured.measurements[1].against, undefined, 'both ends on A is a plain measurement');
  assert.match(spatial3dBrief(measured), /on v2 draft · Bridge to on v2 draft · Bridge/);
}
console.log('spatial3d ok');
