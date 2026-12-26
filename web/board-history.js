// Undo and redo for the whole boards document, as full snapshots. Presenting a card's history is history.js.
import { runsOf, setRuns } from './runs.js';

const LIMIT = 50;

// A running step is not a board edit: undo neither forgets it nor brings back a finished one.
// Navigating the map is also independent of the undo stack.
function keepLiveState(restored, current) {
  const live = new Map(current.boards.map(board => [board.id, board]));
  for (const board of restored.boards) {
    const { flow, stops, chatApprovals, frames = {} } = live.get(board.id) || {};
    if (stops) board.stops = structuredClone(stops);
    else delete board.stops;
    // Undoing other edits must not let chats approve again.
    if (chatApprovals) board.chatApprovals = true;
    else delete board.chatApprovals;
    if (flow && flow.path.every(id => board.frames[id]) && (!flow.paired || board.control !== '')) board.flow = flow;
    else delete board.flow;
    for (const [stage, phase] of Object.entries(board.frames)) {
      setRuns(phase, runsOf(frames[stage]));
    }
  }
  if (current.map) restored.map = current.map;
  return restored;
}

export function createBoardHistory() {
  const undos = [];
  const redos = [];

  function push(before) {
    undos.push(before);
    if (undos.length > LIMIT) undos.shift();
    redos.length = 0;
  }

  // Returns the document to show now, or nothing when there is no step to take.
  function step(from, to, current) {
    if (!from.length) return;
    to.push(structuredClone(current));
    return keepLiveState(from.pop(), current);
  }

  function clear() { undos.length = redos.length = 0; }

  // Drops one step that was refused and puts its work back in every document recorded after it,
  // so undo and redo cannot take it out again. False when the step was already undone or cleared.
  function withdraw(before, restore) {
    const index = undos.indexOf(before);
    if (index < 0) return false;
    undos.splice(index, 1);
    for (const snapshot of [...undos.slice(index), ...redos]) restore(snapshot);
    return true;
  }

  // Puts work that arrived from outside in every step, so undo and redo cannot take it out.
  function amend(change, compatible = () => true) {
    for (const stack of [undos, redos]) {
      // Never undo past the creation of a gate that now holds someone else's work.
      const last = stack.findLastIndex(snapshot => !compatible(snapshot));
      if (last >= 0) stack.splice(0, last + 1);
      for (const snapshot of stack) change(snapshot);
    }
  }

  return { push, clear, withdraw, amend,
    undo: current => step(undos, redos, current),
    redo: current => step(redos, undos, current),
    latest: () => undos.at(-1),
    get canUndo() { return !!undos.length; }, get canRedo() { return !!redos.length; } };
}
