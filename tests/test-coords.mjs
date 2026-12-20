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

// Object transforms, checked against nodes Blender 4.0 exported to GLB.
// Pillar_4.5: Blender location (4.5, 0, -1), rotation (0°, 12°, 0°).
const pillar = c.transformToZup({ position: [4.5, -1, 0], quaternion: [0, 0, -0.10452848672866821, 0.994521975517273], scale: [1, 1, 1] });
near(pillar.location, [4.5, 0, -1]);
near(pillar.euler, [0, 12, 0], 1e-3, 'pillar euler');
near(pillar.scale, [1, 1, 1]);
// Deck: Blender scale (6, 2.5, 0.3). Rail_L: Blender location (0, -1.15, 1.15).
near(c.transformToZup({ position: [0, .5, 0], quaternion: [0, 0, 0, 1], scale: [6, .3, 2.5] }).scale, [6, 2.5, .3]);
near(c.transformToZup({ position: [0, 1.15, 1.15], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }).location, [0, -1.15, 1.15]);
// Round trip, and Euler entry as in Blender's N panel.
const back = c.transformFromZup(pillar);
near(back.position, [4.5, -1, 0]);
near(back.quaternion, [0, 0, -0.10452848672866821, 0.994521975517273], 1e-6);
for (const euler of [[0, 12, 0], [30, -20, 75], [90, 0, 90]]) near(c.eulerXYZ(c.quaternionFromEuler(euler)), euler, 1e-3, `euler ${euler}`);

// Canvas 1.24: board cameras in Unreal (cm, left-handed, rotator [pitch, yaw, roll]). Worked out from the axes:
// Blender's (90°, 0, 0) camera looks along +Y, which is Unreal's -Y.
const wxyz = (euler) => { const [x, y, z, w] = c.quaternionFromEuler(euler); return [w, x, y, z]; };
for (const [euler, rotator] of [[[90, 0, 0], [0, -90, 0]], [[90, 0, -90], [0, 0, 0]], [[90, 0, 90], [0, 180, 0]],
  [[60, 0, 0], [-30, -90, 0]], [[75, 0, 30], [-15, -120, 0]], [[0, 0, 0], [-90, -90, 0]], [[90, 20, 0], [0, -90, 20]]]) {
  near(c.unrealRotator(wxyz(euler)), rotator, 1e-3, `unreal ${euler}`);
}
const shot = c.unrealCamera({ position: [3, -12, 1.7], rotation: wxyz([80, 0, 0]), lens: 35, aspect: 16 / 9 });
assert.deepEqual(shot.location, [300, 1200, 170]);
assert.deepEqual([shot.focalLength, shot.sensorWidth, shot.sensorHeight], [35, 36, 20.25]);
near([shot.fieldOfView], [54.432], 1e-3);
assert.deepEqual(c.unrealFilmback(9 / 16), [20.25, 36]);
const plan = c.unrealCamera({ position: [0, 0, 20], rotation: [1, 0, 0, 0], projection: 'orthographic', orthoScale: 16, aspect: 16 / 9 });
assert.equal(plan.orthoWidth, 1600);
assert.match(c.unrealCameraText('Top', plan), /Projection Orthographic {2}Ortho Width=1600/);
assert.match(c.unrealCameraText('Shot', shot), /^Shot \(Hoard board camera\)\nLocation {2}X=300 Y=1200 Z=170 {2}\(cm\)\nRotation {2}Roll=0 Pitch=-10 Yaw=-90/);
console.log('coords ok');
