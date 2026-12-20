// Hoard's shared 3D convention is Blender's: right-handed, Z up, metres, the front view looks along +Y.
// GLB files and Three.js are Y-up, so a glTF point (x, y, z) is the Hoard point (x, -z, y).
// Saved cameras use this convention so Blender and Unreal tools can reuse them unchanged.
// Pure math, no Three.js, so it can be tested without WebGL.

export const SENSOR_WIDTH = 36;  // mm, Blender's default full-frame sensor
export const ASPECTS = [['16:9', 16 / 9], ['4:3', 4 / 3], ['1:1', 1], ['2.39:1', 2.39], ['9:16', 9 / 16]];

const round = (value, places = 5) => {
  const factor = 10 ** places;
  const result = Math.round(value * factor) / factor;
  return Object.is(result, -0) ? 0 : result;
};
const deg = (radians) => radians * 180 / Math.PI;
const rad = (degrees) => degrees * Math.PI / 180;

export const toZup = ([x, y, z]) => [x, -z, y];
export const fromZup = ([x, y, z]) => [x, z, -y];

// Quaternions are [x, y, z, w] here, as in Three.js. Y-up to Z-up is +90° about X.
const HALF = Math.SQRT1_2;
const Y_TO_Z = [HALF, 0, 0, HALF];
const Z_TO_Y = [-HALF, 0, 0, HALF];
function multiply([ax, ay, az, aw], [bx, by, bz, bw]) {
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
function normalize(q) {
  const length = Math.hypot(...q) || 1;
  return q.map((value) => value / length);
}
export const quaternionToZup = (q) => normalize(multiply(Y_TO_Z, q));
export const quaternionFromZup = (q) => normalize(multiply(Z_TO_Y, q));

// Object transforms (not cameras): Blender's exporter conjugates by the axis change, and swaps Y and Z scale.
export const objectQuaternionToZup = (q) => normalize(multiply(multiply(Y_TO_Z, q), Z_TO_Y));
export const objectQuaternionFromZup = (q) => normalize(multiply(multiply(Z_TO_Y, q), Y_TO_Z));
export function transformToZup({ position, quaternion, scale }) {
  const rotation = objectQuaternionToZup(quaternion);
  return {
    location: toZup(position).map((value) => round(value)),
    rotation: [rotation[3], rotation[0], rotation[1], rotation[2]].map((value) => round(value, 6)),  // w, x, y, z
    euler: eulerXYZ(rotation),
    scale: [scale[0], scale[2], scale[1]].map((value) => round(value)),
  };
}
export function transformFromZup({ location, rotation, scale }) {
  const [w, x, y, z] = rotation;
  return { position: fromZup(location), quaternion: objectQuaternionFromZup([x, y, z, w]), scale: [scale[0], scale[2], scale[1]] };
}
// XYZ Euler degrees (Blender) to a Z-up quaternion [x, y, z, w].
export function quaternionFromEuler([ex, ey, ez]) {
  const [x, y, z] = [ex, ey, ez].map((value) => rad(value) / 2);
  const [cx, cy, cz, sx, sy, sz] = [Math.cos(x), Math.cos(y), Math.cos(z), Math.sin(x), Math.sin(y), Math.sin(z)];
  // Rz · Ry · Rx
  return normalize([
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ]);
}

// Blender's rotation_euler in XYZ order (matrix Rz · Ry · Rx), in degrees.
export function eulerXYZ([x, y, z, w]) {
  const m00 = 1 - 2 * (y * y + z * z), m10 = 2 * (x * y + w * z);
  const m20 = 2 * (x * z - w * y), m21 = 2 * (y * z + w * x), m22 = 1 - 2 * (x * x + y * y);
  const pitch = Math.asin(Math.max(-1, Math.min(1, -m20)));
  if (Math.abs(m20) > .999999) {
    // Gimbal lock: fold Z into X.
    const m01 = 2 * (x * y - w * z), m11 = 1 - 2 * (x * x + z * z);
    return [deg(Math.atan2(-Math.sign(m20) * m01, m11)), deg(pitch), 0].map((value) => round(value, 3));
  }
  return [deg(Math.atan2(m21, m22)), deg(pitch), deg(Math.atan2(m10, m00))].map((value) => round(value, 3));
}

// Blender fits the sensor to the larger image side (sensor fit Auto).
export function lensFromFov(verticalFov, aspect, sensor = SENSOR_WIDTH) {
  const half = Math.tan(rad(verticalFov) / 2);
  return sensor / 2 / (aspect >= 1 ? half * aspect : half);
}
export function fovFromLens(lens, aspect, sensor = SENSOR_WIDTH) {
  const half = sensor / 2 / lens;
  return deg(2 * Math.atan(aspect >= 1 ? half / aspect : half));
}
// Blender's ortho_scale spans the larger image side.
export const orthoScale = (height, aspect) => aspect >= 1 ? height * aspect : height;
export const orthoHeight = (scale, aspect) => aspect >= 1 ? scale / aspect : scale;

// The camera frame inside a viewport, with a margin, centred.
export function gate(width, height, aspect, margin = 28) {
  const room = [Math.max(1, width - margin * 2), Math.max(1, height - margin * 2)];
  const w = Math.min(room[0], room[1] * aspect);
  const h = w / aspect;
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}
// The viewport field of view that shows a camera's field of view inside its frame.
export const viewFov = (cameraFov, viewHeight, gateHeight) => deg(2 * Math.atan(Math.tan(rad(cameraFov) / 2) * viewHeight / gateHeight));

// A saved camera from a Three.js pose (glTF space). Every value Hoard stores is Z-up.
export function cameraRecord({ id, name, projection = 'perspective', position, quaternion, target, lens = 50, aspect = 16 / 9, height = 10, created, reference = null }) {
  const rotation = quaternionToZup(quaternion);
  const record = {
    id, name: String(name || 'Camera').slice(0, 80), projection: projection === 'orthographic' ? 'orthographic' : 'perspective',
    position: toZup(position).map((value) => round(value)),
    rotation: [rotation[3], rotation[0], rotation[1], rotation[2]].map((value) => round(value, 6)),  // w, x, y, z as in Blender
    euler: eulerXYZ(rotation),
    target: toZup(target).map((value) => round(value)),
    lens: round(lens, 2), sensor: SENSOR_WIDTH, fov: round(fovFromLens(lens, aspect), 3), aspect: round(aspect, 6),
    units: 'metres', axes: 'z-up', created: created || new Date().toISOString(),
  };
  if (record.projection === 'orthographic') record.orthoScale = round(orthoScale(height, aspect), 4);
  if (reference) record.reference = reference;
  return record;
}

// Back to a Three.js pose (glTF space). Tolerates partial records written by other tools.
export function cameraPose(record) {
  const finite = (list, length) => Array.isArray(list) && list.length === length && list.every(Number.isFinite);
  const aspect = Number(record?.aspect) > .1 && Number(record.aspect) < 10 ? Number(record.aspect) : 16 / 9;
  const position = finite(record?.position, 3) ? fromZup(record.position) : [0, 0, 10];
  const [w, x, y, z] = finite(record?.rotation, 4) ? record.rotation : [1, 0, 0, 0];
  const target = finite(record?.target, 3) ? fromZup(record.target) : null;
  const lens = Number(record?.lens) >= 1 && Number(record.lens) <= 2000 ? Number(record.lens) : 50;
  const projection = record?.projection === 'orthographic' ? 'orthographic' : 'perspective';
  return {
    projection, position, quaternion: quaternionFromZup([x, y, z, w]), target, lens, aspect,
    height: projection === 'orthographic' ? orthoHeight(Number(record.orthoScale) > 0 ? Number(record.orthoScale) : 10, aspect) : null,
  };
}

export function aspectLabel(aspect) {
  const known = ASPECTS.find(([, value]) => Math.abs(value - aspect) < .01);
  return known ? known[0] : `${round(aspect, 2)}:1`;
}

// Distances between two Z-up points.
export function measure(a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  return { distance: Math.hypot(dx, dy, dz), horizontal: Math.hypot(dx, dy), vertical: Math.abs(dz) };
}

export function metres(value) {
  if (!Number.isFinite(value)) return '—';
  const size = Math.abs(value);
  if (size > 0 && size < .01) return `${+(value * 1000).toFixed(1)} mm`;
  if (size < 1) return `${+(value * 100).toFixed(1)} cm`;
  return `${+value.toFixed(size < 100 ? 2 : 1)} m`;
}

// Width × depth × height of a glTF-space box, in Hoard's Z-up order.
export const dimensions = (min, max) => [max[0] - min[0], max[2] - min[2], max[1] - min[1]];

// Unreal (Canvas 1.24): left-handed, Z up, centimetres, an actor looks along +X with +Y right. A point maps as
// (x, y, z) m -> (100x, -100y, 100z) cm. Rotators are [pitch, yaw, roll] degrees (FRotationMatrix). Mirrors
// extension/unreal/convert.py, which tests both against the same known values.
const rotateVector = ([w, x, y, z], [vx, vy, vz]) => {
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
};
const mirrorY = ([x, y, z]) => [x, -y, z];
function unrealAxes(pitch, yaw, roll) {
  const [p, y, r] = [pitch, yaw, roll].map(rad);
  const [sp, cp, sy, cy, sr, cr] = [Math.sin(p), Math.cos(p), Math.sin(y), Math.cos(y), Math.sin(r), Math.cos(r)];
  return { forward: [cp * cy, cp * sy, sp], right: [sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, -sr * cp],
    up: [-(cr * sp * cy + sr * sy), cy * sr - cr * sp * sy, cr * cp] };
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function unrealRotator(rotation) {
  const forward = mirrorY(rotateVector(rotation, [0, 0, -1]));
  const up = mirrorY(rotateVector(rotation, [0, 1, 0]));
  const flat = Math.hypot(forward[0], forward[1]);
  const pitch = deg(Math.atan2(forward[2], flat));
  let yaw, roll = 0;
  if (flat < 1e-9) {
    const sp = forward[2] > 0 ? 1 : -1;
    yaw = deg(Math.atan2(-sp * up[1], -sp * up[0]));
  } else {
    yaw = deg(Math.atan2(forward[1], forward[0]));
    const axes = unrealAxes(pitch, yaw, 0);
    roll = deg(Math.atan2(dot(up, axes.right), dot(up, axes.up)));
  }
  return [pitch, yaw, roll].map((value) => round(value, 4)).map((value) => value === -180 ? 180 : value);
}
export function unrealFilmback(aspect) {
  return aspect >= 1 ? [SENSOR_WIDTH, round(SENSOR_WIDTH / aspect, 4)] : [round(SENSOR_WIDTH * aspect, 4), SENSOR_WIDTH];
}
// What to type into an Unreal CineCameraActor (or CameraActor) for a board camera.
export function unrealCamera(record) {
  const finite = (list, length) => Array.isArray(list) && list.length === length && list.every(Number.isFinite);
  const position = finite(record?.position, 3) ? record.position : [0, 0, 10];
  const rotation = finite(record?.rotation, 4) ? record.rotation : [1, 0, 0, 0];
  const aspect = Number(record?.aspect) > .1 && Number(record.aspect) < 10 ? Number(record.aspect) : 16 / 9;
  const lens = Number(record?.lens) >= 1 && Number(record.lens) <= 2000 ? Number(record.lens) : 50;
  const [sensorWidth, sensorHeight] = unrealFilmback(aspect);
  const result = {
    location: [position[0] * 100, -position[1] * 100, position[2] * 100].map((value) => round(value, 3)),
    rotation: unrealRotator(rotation), focalLength: round(lens, 3), sensorWidth, sensorHeight,
    fieldOfView: round(deg(2 * Math.atan(sensorWidth / 2 / lens)), 3), aspectRatio: round(aspect, 6),
    projection: record?.projection === 'orthographic' ? 'orthographic' : 'perspective',
  };
  if (result.projection === 'orthographic') {
    const scale = Number(record.orthoScale) > 0 ? Number(record.orthoScale) : 10;
    result.orthoWidth = round((aspect >= 1 ? scale : scale * aspect) * 100, 3);
  }
  return result;
}
const g = (value) => String(+value.toPrecision(6));
export function unrealCameraText(name, values) {
  const [x, y, z] = values.location, [p, yaw, r] = values.rotation;
  const lines = [`${name} (Hoard board camera)`, `Location  X=${g(x)} Y=${g(y)} Z=${g(z)}  (cm)`,
    `Rotation  Roll=${g(r)} Pitch=${g(p)} Yaw=${g(yaw)}  (degrees)`];
  if (values.projection === 'orthographic') lines.push(`Projection Orthographic  Ortho Width=${g(values.orthoWidth)}  Aspect Ratio=${g(values.aspectRatio)}`);
  else lines.push(`CineCamera  Current Focal Length=${g(values.focalLength)} mm  Sensor Width=${g(values.sensorWidth)} mm  Sensor Height=${g(values.sensorHeight)} mm`,
    `CameraActor  Field of View=${g(values.fieldOfView)}  Aspect Ratio=${g(values.aspectRatio)}`);
  return lines.join('\n');
}
