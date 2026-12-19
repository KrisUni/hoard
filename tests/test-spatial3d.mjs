// Spatial 3D reviews: validation, summaries and the agent brief.
import assert from 'node:assert/strict';
import { normalizeSpatial3d, spatial3dSummary, describeChange, spatial3dBrief, spatial3dData, validSpatialData, DATA_FORMAT, LIMITS } from '../web/spatial3d.js';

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
assert.ok(!brief.includes('{'), 'the brief carries no JSON');
assert.ok(brief.length < 28000);
// A measurement with an end on the compared model names that model and revision (1.17.2).
{
  const measured = normalizeSpatial3d({ measurements: [
    { id: 'm1', a: [2, 0, 3], b: [2, 0, .3], against: { label: 'v2 draft · Bridge', ends: ['b', 'b'], ref: { stage: 'whitebox', cardId: 'bridge', revisionId: 'b-2', extra: 'x' } } },
    { id: 'm2', a: [0, 0, 0], b: [1, 0, 0], against: { label: 'ignored', ends: ['a', 'a'] } },
  ] });
  assert.deepEqual(measured.measurements[0].against, { label: 'v2 draft · Bridge', ends: ['b', 'b'], ref: { stage: 'whitebox', cardId: 'bridge', revisionId: 'b-2' } });
  assert.equal(measured.measurements[1].against, undefined, 'both ends on A is a plain measurement');
  assert.match(spatial3dBrief(measured), /height 2\.7 m \(measured on v2 draft · Bridge\)/);
}
// 1.18.2: the complete review travels as JSON next to a readable brief. A review at every limit (200 transforms,
// 200 strokes of 500 points, 100 measurements, 100 notes, 50 masks) keeps every entry and every stroke point.
{
  const transform = (x) => ({ location: [x, 0, 0], rotation: [1, 0, 0, 0], scale: [1, 1, 1] });
  const full = normalizeSpatial3d({
    transforms: Array.from({ length: LIMITS.transforms }, (_, i) => ({ node: i, object: `Object_${i}`, original: transform(0), proposed: transform(i / 10) })),
    strokes: Array.from({ length: LIMITS.strokes }, (_, i) => ({ id: `s${i}`, points: Array.from({ length: LIMITS.points }, (_, j) => [i, j / 100, 1.23456]) })),
    measurements: Array.from({ length: LIMITS.measurements }, (_, i) => ({ id: `m${i}`, a: [0, 0, 0], b: [i, 0, 1] })),
    pins: Array.from({ length: LIMITS.pins }, (_, i) => ({ id: `p${i}`, point: [i, 0, 0], text: `Note ${i}` })),
    masks: Array.from({ length: LIMITS.masks }, (_, i) => ({ id: `k${i}`, center: [i, 0, 0], radius: 1, intent: 'preserve' })),
  });
  const data = spatial3dData(full, { title: 'Bridge', file: '/drafts/x.glb', view: '/drafts/v.png', revision: 'r2', card: 'bridge', stage: 'whitebox' });
  assert.equal(data.format, DATA_FORMAT);
  assert.deepEqual(data.model, { title: 'Bridge', file: '/drafts/x.glb', revision: 'r2', card: 'bridge', stage: 'whitebox' });
  const received = JSON.parse(JSON.stringify(data));
  assert.ok(validSpatialData(received), 'the received document validates');
  assert.equal(received.transforms.length, 200);
  assert.equal(received.strokes.length, 200);
  assert.ok(received.strokes.every((stroke) => stroke.points.length === 500), 'exact stroke points, not bounds');
  assert.deepEqual(received.strokes[7].points[499], [7, 4.99, 1.2346]);
  assert.equal(received.measurements.length, 100);
  assert.ok(!validSpatialData({ ...received, transforms: [...received.transforms, { object: 'bad' }] }), 'a malformed entry fails validation');
  assert.ok(!validSpatialData({ ...received, format: 'other' }));
  const text = spatial3dBrief(full, { title: 'Bridge', dataFile: 'Bridge-spatial-review.json' });
  assert.match(text, /Exact data: Bridge-spatial-review\.json \(JSON attachment, format hoard-spatial-review-v1\)/);
  assert.match(text, /Proposed transforms \(200;/);
  assert.match(text, /… and 160 more in the JSON attachment/);
  assert.match(text, /200 strokes with 100000 points/);
  assert.ok(text.length < 20000, `the readable brief stays well inside the shared context: ${text.length}`);
}
console.log('spatial3d ok');
