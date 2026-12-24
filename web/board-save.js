// The only writer of the saved boards: the queue, the revision, the last copy the server confirmed and the recovery copy.
// The live document stays in the editor, which passes getData to read it.
export const ENDPOINT = '/api/workspace/boards';
const recoveryKey = 'hoard-pending-board-save';

export function createBoardSave({ getData, onStatus, onSaved }) {
  let committed, revision, timer, saving, error;
  let editSerial = 0;
  const waiters = [];

  // Board changes the server has not confirmed yet.
  const unsaved = () => !!getData() && JSON.stringify(getData()) !== JSON.stringify(committed);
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

  async function post(snapshot) {
    const response = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, data: snapshot }) });
    if (response.status === 409) {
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
    get revision() { return revision; }, get error() { return error; } };
}
