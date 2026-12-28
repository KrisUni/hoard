// The only writer of the saved boards: the queue, the revision, the last copy the server confirmed and the recovery copy.
// The live document stays in the editor, which passes getData to read it.
import {same, text, patchBetween, fits, apply} from './board-patch.js';
export const ENDPOINT = '/api/workspace/boards';
const recoveryKey = 'hoard-pending-board-save';

const cardsAt = (document, { board, stage }) => document.boards.find((entry) => entry.id === board)?.frames[stage]?.cards;
const gateAt = (document, { board, before }) => document.boards.find((entry) => entry.id === board)?.gates?.find((gate) => gate.id === before.id);
const frameAt = (document, { board, stage }) => document.boards.find((entry) => entry.id === board)?.frames[stage];
const decision = ({pick = null, pickInfo = null} = {}) => ({pick,pickInfo});
export function acceptsChatWork(document, { boards, drafts, edits, picks, patch = [] }) {
  if (!fits(document, patch)) return false;
  const has = (id) => document.boards.some(b => b.id === id);
  // A gate that was also changed here is the person's to decide.
  return drafts.every(draft => cardsAt(document, draft)) && edits.every(edit => same(gateAt(document, edit), edit.before)) &&
    picks.every(({before,after,...place}) => {
      const cards = [...cardsAt(document,place) || [], ...drafts.filter(d=>d.board===place.board && d.stage===place.stage).map(d=>d.card)];
      return cards.some(c=>c.id === after.pick && c.revisions?.some(r=>r.id===after.pickInfo.revisionId)) &&
        same(decision(frameAt(document,place)),before);
    }) &&
    boards.every(b => !has(b.id) && (!b.parent || has(b.parent.boardId) || boards.some(parent => parent.id === b.parent.boardId)));
}

export function addChatWork(document, { boards, drafts, edits, picks, patch = [] }) {
  apply(document, patch);
  document.boards.push(...structuredClone(boards));
  for (const draft of drafts) cardsAt(document, draft)?.push(structuredClone(draft.card));
  for (const edit of edits) {
    const gate = gateAt(document, edit);
    Object.assign(gate, structuredClone(edit.after));
    if (!edit.after.agentReview) delete gate.agentReview;  // the only field that a chat can remove
  }
  for (const {after,...place} of picks) Object.assign(frameAt(document,place),structuredClone(after));
}

// The open phase and the older saved camera only say how someone looks at a board. The same rule as board_contents in workspace.py.
const withoutView = ({ stage, viewport, ...board }) => board;
export const boardContent = (board) => text(withoutView(board));

// What the server saved for paired chats between two copies: new boards, and drafts, gate edits and picks on the boards that were there.
// When anything else changed too, only a patch from Hoard's own saves is taken. An edit in another tab looks the same, so that
// is null and stays a conflict.
export function chatWork(before, after, fromServer = false) {
  const rest = structuredClone(after);
  const boards = rest.boards.filter(({ id }) => !before.boards?.some((entry) => entry.id === id));
  rest.boards = rest.boards.filter((entry) => !boards.includes(entry));
  const drafts = [], edits = [], picks = [];
  for (const { id: board, frames, gates } of rest.boards) {
    const gatesBefore = before.boards?.find((entry) => entry.id === board)?.gates;
    gates?.forEach((gate, index) => {
      const old = gatesBefore?.[index];
      if (old?.id !== gate.id || same(old, gate)) return;
      // Only what _edited in gate_control.py can change.
      const { label, instructions, checks, review, agentReview } = gate;
      if (!same({ ...old, label, instructions, checks, review, agentReview }, gate)) return;
      edits.push({ board, before: old, after: gate });
      gates[index] = old;
    });
    for (const [stage, frame] of Object.entries(frames)) {
      const known = cardsAt(before, { board, stage });
      frame.cards = frame.cards.filter((card) => {
        const added = card.revisions?.length === 1 && card.revisions[0].kind === 'Agent draft' && card.revisions[0].jobId
          && !known?.some((entry) => entry.id === card.id);
        if (added) drafts.push({ board, stage, card });
        return !added;
      });
      const old = frameAt(before,{board,stage});
      if (old && ['agent','range','automatic'].includes(frame.pickInfo?.by) && !same(decision(frame),decision(old))) {
        picks.push({board,stage,before:decision(old),after:decision(frame)});
        for (const k of ['pick','pickInfo']) if (k in old) frame[k] = old[k]; else delete frame[k];
      }
    }
  }
  if (same(before, rest)) return { boards, drafts, edits, picks };
  return fromServer ? { boards: [], drafts: [], edits: [], picks: [], patch: patchBetween(before, after) } : null;
}

// onChatWork(work) puts it on the live document with addChatWork. The save then continues.
export function createBoardSave({ getData, onStatus, onSaved, onChatWork }) {
  let committed, revision, timer, saving, error;
  let editSerial = 0;
  const waiters = [];

  // Board changes the server has not confirmed yet. Opening a board or a phase is not one. It goes along with the next save.
  const content = ({ activeBoard, boards, ...rest }) => JSON.stringify({ ...rest, boards: boards?.map(withoutView) });
  const unsaved = () => !!getData() && content(getData()) !== content(committed);
  const pending = () => !!(saving || timer);
  const settled = () => !pending() && !error && !unsaved();

  // For callers that must not report success before the server has a change (3D reviews, cameras).
  function persisted() {
    const serial = editSerial;
    if (!unsaved() && !pending()) return Promise.resolve();
    const waiting = new Promise((resolve, reject) => waiters.push({ serial, resolve, reject }));
    // After a failed save nothing is queued: try again now so the caller gets an answer.
    if (error && !pending()) void retry();
    return waiting;
  }
  function settleWaiters(savedSerial, failure) {
    for (const waiter of [...waiters]) {
      if (!failure && waiter.serial > savedSerial) continue;
      waiters.splice(waiters.indexOf(waiter), 1);
      if (failure) waiter.reject(Object.assign(new Error(`Not saved: ${failure.message || 'Hoard could not save the board.'}`), { locked: failure.locked })); else waiter.resolve();
    }
  }

  function enqueueSave(delay = 120) {
    editSerial++;
    clearTimeout(timer);
    error = null;
    timer = setTimeout(() => { timer = null; void flush(); }, delay);
    rememberLocal();
    onStatus();
  }

  function rememberLocal(clear = false) {
    try {
      if (clear) sessionStorage.removeItem(recoveryKey);
      else sessionStorage.setItem(recoveryKey, JSON.stringify({ revision, data: getData() }));
    } catch { /* The server can still persist the board when browser storage is full. */ }
  }

  // Edits left by a reload before they were saved. They only fit the revision they were made on.
  function recovered() {
    let local;
    try { local = JSON.parse(sessionStorage.getItem(recoveryKey)); } catch {}
    return local?.revision === revision && local.data?.boards?.length ? local.data : null;
  }

  // Two tabs may collect the same job. IDs and timestamps come from the job.
  // Local thumbnail encoders can disagree. Only coalesce otherwise identical documents.
  function sameDelivery(local, remote) {
    function canonical({ boards, activeBoard, ...rest }) {
      return { ...rest, boards: boards.map(board => {
        const copy = structuredClone(withoutView(board));
        for (const frame of Object.values(copy.frames)) for (const card of frame.cards)
          for (const rev of card.revisions || []) if (rev.jobId && rev.id?.startsWith('result-')) delete rev.preview;
        return copy;
      }) };
    }
    return same(canonical(local), canonical(remote));
  }

  // serverSince: only Hoard itself saved after that revision, so this page misses no edit of another tab.
  const remoteWork = ({ data, serverSince }) => chatWork(committed, data, serverSince <= revision);

  async function post(snapshot) {
    const response = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, data: snapshot }) });
    if (response.status === 409) {
      const { current } = await response.json();
      if (current && sameDelivery(snapshot, current.data)) {
        revision = current.revision;
        committed = snapshot;
        error = null;
        return;
      }
      const work = current && remoteWork(current);
      // A draft for a board or gate that was removed here has no place to go, so that stays a conflict.
      if (work && acceptsChatWork(snapshot, work) && acceptsChatWork(getData(), work)) {
        addChatWork(snapshot, work);
        onChatWork(work);
        revision = current.revision;
        committed = current.data;
        rememberLocal();
        return post(snapshot);
      }
      const conflict = new Error('This workspace changed in another tab.');
      conflict.conflict = true;
      throw conflict;
    }
    if (response.status === 423) {
      const { error } = await response.json();
      throw Object.assign(new Error(error), { locked: true });
    }
    if (!response.ok) throw new Error('Hoard could not save the board.');
    const result = await response.json();
    if (!Number.isInteger(result.revision)) throw new Error('Missing board revision.');
    revision = result.revision;
    committed = snapshot;
    error = null;
  }

  async function flush() {
    if (saving) { onStatus(); return; }
    if (!unsaved()) { settleWaiters(editSerial); onStatus(); return; }
    saving = true;
    onStatus();
    const serial = editSerial;
    try {
      await post(structuredClone(getData()));
      onSaved();
      rememberLocal(!unsaved());
      // Newer edits that were taken back leave nothing to save, so no later save would answer their callers.
      settleWaiters(unsaved() ? serial : editSerial);
    } catch (failure) {
      error = failure;
      settleWaiters(serial, failure);
    } finally {
      saving = false;
      onStatus();
      if (!error && unsaved()) void flush();
    }
  }

  function retry() {
    error = null;
    return flush();
  }

  // Saves a private copy, such as a merge, that must stay out of autosave and recovery until the server accepts it.
  // apply then makes the same change to the live document, which may hold newer edits.
  async function submit(staged, apply) {
    saving = true;
    onStatus();
    try {
      await post(staged);
      apply();
      if (!unsaved()) rememberLocal(true);
    } finally {
      saving = false;
      if (unsaved()) void flush();
      else { settleWaiters(editSerial); onStatus(); }
    }
  }

  // The document as the server has it now.
  function accept(serverRevision, document) {
    revision = serverRevision;
    committed = structuredClone(document);
  }

  // Forget a failed save and its recovery copy before the latest boards are opened.
  function discard() {
    error = null;
    rememberLocal(true);
  }

  return { enqueueSave, persisted, retry, submit, accept, recovered, discard, pending, settled,
    additions: remoteWork,
    get revision() { return revision; }, get error() { return error; } };
}
