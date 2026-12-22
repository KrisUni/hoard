import {edgeSpeed} from './arrows.js';

// Dragging up or down the board: a gate by its name, or the dotted line under a field.
// worldY turns a pointer position into a board position, so resting at an edge can scroll and keep dragging.
export function dragVertically(area, {worldY, pan, paint}) {
  let y, raf, last;
  function scroll(time) {
    raf = null;
    const rect = area.getBoundingClientRect();
    const speed = edgeSpeed(y - rect.top, rect.height);
    if (!speed || !area.isConnected) { last = undefined; return; }
    const step = Math.min(32, Math.max(0, time - (last ?? time - 16))) * .85;
    last = time;
    if (!pan(0, speed * step)) return;
    paint(worldY(y));
    raf = requestAnimationFrame(scroll);
  }
  return {
    move(event) {
      y = event.clientY;
      paint(worldY(y));
      raf ??= requestAnimationFrame(scroll);
    },
    stop() { if (raf != null) cancelAnimationFrame(raf); },
  };
}

// The dotted line nearest to y, by position. `first` is the earliest line that accepts a drop.
export function nearestLine(lines, y, first = 0) {
  let best = first;
  lines.forEach((line, index) => {
    if (index > first && Math.abs(line - y) < Math.abs(lines[best] - y)) best = index;
  });
  return best;
}
