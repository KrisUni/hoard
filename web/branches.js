import { setRuns } from './runs.js';

function remapPins(record, ids) {
  if (!record || typeof record !== 'object') return;

  if (ids.has(record.boardId)) record.boardId = ids.get(record.boardId);

  // Agent drafts created before a card is selected use a board-qualified stage pin.
  const stagePin = typeof record.sourceRevision === 'string'
    && /^stage:([^:]+):([^:]+)$/.exec(record.sourceRevision);
  if (stagePin && ids.has(stagePin[1])) {
    record.sourceRevision = `stage:${ids.get(stagePin[1])}:${stagePin[2]}`;
  }

  for (const value of Object.values(record)) remapPins(value, ids);
}

export function forkBranch(data, boardId, title) {
  const root = data.boards.find((board) => board.id === boardId);
  if (!root) throw new Error('This storyboard could not be found.');

  const childrenByParent = new Map();
  for (const board of data.boards) {
    if (!board.parent) continue;
    const parentId = board.parent.boardId;
    if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, []);
    childrenByParent.get(parentId).push(board);
  }

  const source = [root];
  const ids = new Map();
  const usedIds = new Set(data.boards.map((board) => board.id));
  const boards = [];
  for (const board of source) {
    if (ids.has(board.id)) continue;
    let id;
    do {
      id = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    } while (usedIds.has(id));
    usedIds.add(id);
    ids.set(board.id, id);

    boards.push({ ...structuredClone(board), id });
    for (const child of childrenByParent.get(board.id) || []) source.push(child);
  }

  // Traverse frozen snapshots as well as current cards and their revision histories.
  // Pins outside this subtree and immutable artifact links keep their original targets.
  for (const board of boards) {
    remapPins(board, ids);
    delete board.flow;
    delete board.stops;
    if (board.control !== '') delete board.control;

    delete board.suggestedGates;
    delete board.runMessage;
    for (const frame of Object.values(board.frames || {})) {
      setRuns(frame, []);
      if (frame.pickInfo?.by === 'person') frame.pickInfo.by = 'inherited';
    }
  }
  // Record each copy's source so the asset registry can keep card identities across branches.
  for (const board of boards) board.forkedFrom = [...ids].find(([, copy]) => copy === board.id)[0];
  boards[0].title = title;
  return { boards, rootId: boards[0].id };
}
