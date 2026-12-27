// Board camera input: trackpad axis lock and zoom speed.
import assert from 'node:assert/strict';
import { createWheelLock, leftEdge, stopAtWall, wheelZoomFactor, ZOOM_STEP, GESTURE_GAP } from '../web/camera.js';

const run = (lock, events, start = 0, every = 16) => events.map(([dx, dy], i) => lock(dx, dy, start + i * every));
const sum = (moves) => moves.reduce((total, move) => ({ dx: total.dx + move.dx, dy: total.dy + move.dy }), { dx: 0, dy: 0 });

// A two-finger scroll down with a little sideways drift stays vertical for the whole gesture,
// including momentum events where the drift briefly matches the vertical delta.
{
  const lock = createWheelLock();
  const gesture = [[-1, 4], [-2, 9], [-3, 14], [-2, 12], [-2, 8], [-1, 3], [-1, 1], [-1, 1]];
  const total = sum(run(lock, gesture));
  assert.equal(total.dx, 0, 'no sideways drift while scrolling down');
  assert.equal(total.dy, 52);
}
// A horizontal swipe with vertical wobble stays horizontal.
{
  const total = sum(run(createWheelLock(), [[10, 1], [14, -2], [12, 3], [6, 2]]));
  assert.deepEqual(total, { dx: 42, dy: 0 });
}
// A deliberate diagonal pan keeps both axes.
{
  const total = sum(run(createWheelLock(), [[6, 7], [10, 9], [12, 11]]));
  assert.deepEqual(total, { dx: 28, dy: 27 });
}
// The lock ends after a pause; the next gesture decides again.
{
  const lock = createWheelLock();
  run(lock, [[0, 12], [1, 14]]);
  const next = sum(run(lock, [[12, 0], [14, 1]], 100 + GESTURE_GAP + 20));
  assert.deepEqual(next, { dx: 26, dy: 0 }, 'a new horizontal gesture after a pause');
}
// A gesture that really turns sideways unlocks.
{
  const lock = createWheelLock();
  run(lock, [[0, 10], [0, 10]]);
  const turned = run(lock, [[20, 2], [20, 2], [20, 2], [20, 2]], 40);
  assert.ok(turned.at(-1).dx > 0 && turned.at(-1).dy > 0, 'turning sideways frees both axes');
}
// Shift + wheel (converted to dx by the caller) is a horizontal gesture.
assert.deepEqual(sum(run(createWheelLock(), [[54, 0], [54, 0]])), { dx: 108, dy: 0 });

// Zoom speed: buttons and keys take bigger steps than before (1.2), pinch is continuous and faster
// than the old exp(-dy * .002), a mouse wheel notch is one fixed step.
assert.ok(ZOOM_STEP >= 1.4);
assert.equal(wheelZoomFactor(0), 1);
const pinch = wheelZoomFactor(-4);
assert.ok(pinch > Math.exp(4 * .002) * 1.02 && pinch < 1.1, `pinch step ${pinch}`);
assert.ok(Math.abs(wheelZoomFactor(4) * wheelZoomFactor(-4) - 1) < 1e-9, 'pinch in and out are symmetric');
assert.ok(wheelZoomFactor(-1) < wheelZoomFactor(-2), 'pinch follows the delta continuously');
assert.ok(wheelZoomFactor(-100) >= 1.35 && wheelZoomFactor(-100) === wheelZoomFactor(-400), 'a mouse notch is one step');
assert.equal(wheelZoomFactor(3, 1), 1 / wheelZoomFactor(-3, 1));
// The left edge: a margin when there is room, both sides flush when the content just fits, then the right side in view.
assert.deepEqual([400, 52, 20, 0, -10, -400].map((spare) => leftEdge(spare)), [26, 26, 10, 0, -15, -426]);
// A wall holds a view that is inside it. One already past it stays, pans no further and zooms freely.
{
  const wall = (z) => 10 * z;
  assert.equal(stopAtWall({ at: 5, z: 1 }, { at: 20, z: 1 }, wall), 10);
  assert.equal(stopAtWall({ at: 5, z: 2 }, { at: 20, z: 1 }, wall), 20);
  assert.equal(stopAtWall({ at: -50, z: 1 }, { at: -40, z: 1 }, wall), -40);
  assert.equal(stopAtWall({ at: -30, z: 1 }, { at: -40, z: 1 }, wall), -30);
  assert.equal(stopAtWall({ at: -50, z: 2 }, { at: -40, z: 1 }, wall), -50);
}
console.log('camera ok');
