// Board camera input: wheel axis lock and zoom rates (pure, so they can be unit tested).

// A pause longer than this ends a wheel gesture; the next event starts a new one.
export const GESTURE_GAP = 180;
// One +/- button press or key press.
export const ZOOM_STEP = 1.5;
// Pinch and Ctrl/Cmd + wheel with pixel deltas: zoom = exp(-deltaY * PINCH_RATE).
export const PINCH_RATE = .011;
// A mouse wheel notch with Ctrl/Cmd held (line or page deltas, or large pixel jumps).
export const NOTCH_STEP = 1.4;

// The minor axis is dropped when it is below this share of the major axis.
const LOCK_RATIO = .4;
// Movement needed before a gesture commits to an axis.
const DECIDE_AFTER = 6;

const sign = (value) => value > 0 ? 1 : value < 0 ? -1 : 0;

// Keeps a mostly vertical (or mostly horizontal) trackpad gesture on its axis for the whole
// gesture, so a two-finger scroll down does not drift sideways. A clearly diagonal start
// pans freely, and a gesture that turns sideways for real unlocks.
export function createWheelLock({ gap = GESTURE_GAP } = {}) {
  let axis = null, last = -Infinity, sumX = 0, sumY = 0, lockedMajor = 0, lockedMinor = 0;
  return function filter(dx, dy, time) {
    if (time - last > gap) { axis = null; sumX = 0; sumY = 0; }
    last = time;
    const ax = Math.abs(dx), ay = Math.abs(dy);
    if (!axis) {
      sumX += ax; sumY += ay;
      if (Math.max(sumX, sumY) >= DECIDE_AFTER) {
        axis = sumX < sumY * LOCK_RATIO ? 'y' : sumY < sumX * LOCK_RATIO ? 'x' : 'free';
        lockedMajor = 0; lockedMinor = 0;
      } else {
        // Undecided: drop a minor axis that is small for this event alone.
        if (ax < ay * LOCK_RATIO) return { dx: 0, dy };
        if (ay < ax * LOCK_RATIO) return { dx, dy: 0 };
        return { dx, dy };
      }
    }
    if (axis === 'free') return { dx, dy };
    const major = axis === 'y' ? ay : ax, minor = axis === 'y' ? ax : ay;
    lockedMajor += major; lockedMinor += minor;
    // A deliberate turn: sideways movement adds up to most of the gesture.
    if (lockedMinor > 40 && lockedMinor > lockedMajor * .75) { axis = 'free'; return { dx, dy }; }
    return axis === 'y' ? { dx: 0, dy } : { dx, dy: 0 };
  };
}

// The zoom factor for one Ctrl/Cmd + wheel event. Trackpad pinches send small pixel deltas and
// follow them continuously; a mouse wheel notch is one fixed step.
export function wheelZoomFactor(deltaY, deltaMode = 0) {
  if (!deltaY) return 1;
  if (deltaMode > 0 || Math.abs(deltaY) >= 50) return deltaY < 0 ? NOTCH_STEP : 1 / NOTCH_STEP;
  return Math.exp(-sign(deltaY) * Math.min(Math.abs(deltaY), 50) * PINCH_RATE);
}
