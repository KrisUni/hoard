// Hoard's Z-up camera convention, checked against known Blender values.
import assert from 'node:assert/strict';
import * as c from '../web/coords.js';

const near = (actual, expected, tolerance = 1e-4, label = '') => {
  if (Array.isArray(expected)) return expected.forEach((value, i) => near(actual[i], value, tolerance, `${label}[${i}]`));
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} ≠ ${expected}`);
};

// Points: glTF Y-up <-> Hoard Z-up.
near(c.toZup([1, 2, 3]), [1, -3, 2]);
near(c.fromZup(c.toZup([1, 2, 3])), [1, 2, 3]);
near(c.dimensions([-3, -2.5, -1], [3, .65, 1]), [6, 2, 3.15]);

// A Three.js camera at glTF (0, 0, 10) with no rotation looks down -Z at the origin.
// In Blender that is the front view: at (0, -10, 0), rotation (90°, 0°, 0°).
const front = c.cameraRecord({ id: 'a', name: 'Front', position: [0, 0, 10], quaternion: [0, 0, 0, 1], target: [0, 0, 0], lens: 50, aspect: 16 / 9 });
near(front.position, [0, -10, 0]);
near(front.euler, [90, 0, 0], 1e-3, 'front euler');
near(front.rotation, [Math.SQRT1_2, Math.SQRT1_2, 0, 0], 1e-6, 'front quaternion w,x,y,z');
assert.equal(front.axes, 'z-up');
assert.equal(front.units, 'metres');
assert.equal(front.sensor, 36);

// Top view: looking straight down from +Z is identity rotation in Blender.
const down = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];  // Three.js: rotate -90° about X to look down -Y
const top = c.cameraRecord({ id: 'b', name: 'Top', projection: 'orthographic', position: [0, 10, 0], quaternion: down, target: [0, 0, 0], height: 9, aspect: 16 / 9 });
near(top.position, [0, 0, 10]);
near(top.euler, [0, 0, 0], 1e-3, 'top euler');
near(top.orthoScale, 16);  // Blender's ortho_scale spans the wider side

// Right view: from +X looking at -X is (90°, 0°, 90°) in Blender.
const yaw = [0, Math.SQRT1_2, 0, Math.SQRT1_2];  // Three.js: +90° about Y looks down -X
near(c.cameraRecord({ id: 'c', name: 'Right', position: [10, 0, 0], quaternion: yaw, target: [0, 0, 0] }).euler, [90, 0, 90], 1e-3, 'right euler');

// Round trip.
const pose = c.cameraPose(top);
near(pose.position, [0, 10, 0]);
near(pose.quaternion, down, 1e-6);
near(pose.height, 9);
assert.equal(pose.projection, 'orthographic');

// Lens and field of view, sensor fit Auto (36 mm across the wider side).
near(c.lensFromFov(c.fovFromLens(35, 16 / 9), 16 / 9), 35);
near(c.lensFromFov(c.fovFromLens(85, 9 / 16), 9 / 16), 85);
near(c.fovFromLens(50, 1), 39.5978, 1e-3);  // Blender: 50 mm on a 36 mm sensor is 39.6°
near(front.fov, c.fovFromLens(50, 16 / 9), 1e-3);

// The frame sits inside the viewport with a margin, centred.
const g = c.gate(1000, 600, 16 / 9, 20);
near([g.width / g.height], [16 / 9]);
assert.ok(g.width <= 960 && g.height <= 560);
near([g.x * 2 + g.width, g.y * 2 + g.height], [1000, 600]);
near(c.viewFov(40, 600, 600), 40);
assert.ok(c.viewFov(40, 600, 300) > 40);

// Malformed records from other tools fall back safely.
const fallback = c.cameraPose({ position: 'x', rotation: [1, 2], lens: -5, aspect: 0 });
near(fallback.position, [0, 0, 10]);
assert.equal(fallback.lens, 50);
near(fallback.aspect, 16 / 9);

// Measurements.
const m = c.measure([0, 0, 0], [3, 4, 12]);
near([m.distance, m.horizontal, m.vertical], [13, 5, 12]);
assert.equal(c.metres(3.14159), '3.14 m');
assert.equal(c.metres(.456), '45.6 cm');
assert.equal(c.metres(.004), '4 mm');
assert.equal(c.aspectLabel(16 / 9), '16:9');
console.log('coords ok');
