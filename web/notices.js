// The runs that finished or failed. Each notice goes after 5 seconds, or when the person opens or dismisses it.
// A failed run keeps its message, log and Retry on its gate.
// They live in this page only: the monitor hands every run over once, so a reload does not bring them back.
export function createNotices(panel, { button, esc }) {
  const told = new Map();
  const close = (job) => panel.querySelector(`[data-sb-notice="${job}"]`)?.remove();

  // A conflicting save can load a board from before the result, and then the same run ends again.
  function add({ job, boardId, stage, title, error }) {
    if (told.has(job)) return;
    told.set(job, { boardId, stage });
    panel.insertAdjacentHTML('beforeend', `<div class="sb-notice${error ? ' is-error' : ''}" data-sb-notice="${esc(job)}">
      <button type="button" data-sb-action="open-notice" data-sb-value="${esc(job)}"><strong>${esc(title)}</strong>${error ? `<span>${esc(error)}</span>` : ''}</button>
      ${button('close-notice', 'Dismiss', 'close', { value: job, iconOnly: true, css: 'sb-quiet' })}</div>`);
    setTimeout(() => close(job), 5000);
  }

  return { add, close, placeOf: (job) => told.get(job) };
}
