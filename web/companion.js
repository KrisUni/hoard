// Links the open board to the paired agents, with no mode to switch on. A card an agent shows opens here if its board
// is the open one. Otherwise it gets a notice, like a finished draft. The interim preview of a run appears above the notices.
// In return Hoard learns which card is open, so an agent can tell which one "this" is.
import { icon } from './board-elements.js';

const keys = ['board', 'stage', 'card', 'revision'];

export function mountCompanion(editor) {
  const root = document.getElementById('boardRoot');
  const panel = document.createElement('section');
  panel.className = 'sb-notice companion-preview';
  panel.setAttribute('aria-label', 'Work in progress');
  panel.hidden = true;
  panel.innerHTML = `<strong>Work in progress</strong><button type="button" class="sb-btn sb-quiet sb-icon" title="Close" aria-label="Close">${icon('close')}</button><span></span><div class="cp-media"></div>`;
  const offer = document.createElement('section');
  offer.className = 'sb-notice companion-offer';
  offer.hidden = true;
  offer.innerHTML = '<div><strong></strong><span></span></div><button type="button" class="sb-btn sb-primary">Open</button><button type="button" class="sb-btn sb-quiet">Dismiss</button>';
  root.querySelector('.sb-notices').prepend(panel, offer);
  const [openOffer, dismissOffer] = offer.querySelectorAll('button');
  const media = panel.querySelector('.cp-media');
  const url = new URL(location.href);
  let seq = 0, pending = null, drafts = [], used = Date.now(), mediaURL, polling = false, previewJob, closedJob = null;
  // A field keeps the focus after the person has moved to another window, so that alone is not typing.
  const busy = () => editor.companionBusy() || (document.hasFocus() && !!document.activeElement?.closest('#boardRoot textarea, #boardRoot input'));

  function picture(src) {
    const img = document.createElement('img');
    img.alt = 'Interim preview';
    img.src = src;
    media.replaceChildren(img);
    return img;
  }

  function showPreview(preview) {
    previewJob = preview?.job;
    panel.hidden = !preview || previewJob === closedJob;
    panel.querySelector('span').textContent = preview?.text || '';
    if (mediaURL === preview?.url) return;
    const next = mediaURL = preview?.url;
    media.replaceChildren();
    if (!next) return;
    if (!/\.glb$/i.test(next)) { picture(next); return; }
    media.textContent = 'Preparing model…';
    import('./live3d.js').then(module => module.modelSnapshot(next)).then(blob => {
      if (mediaURL !== next) return;
      const img = picture(URL.createObjectURL(blob));
      img.onload = img.onerror = () => URL.revokeObjectURL(img.src);
    }).catch(() => {
      if (mediaURL === next) media.textContent = '3D preview unavailable.';
    });
  }

  // Only the person moves the page to another board, or from the map to one: with a link or with Open.
  function show(target, asked) {
    const found = editor.companionTarget(target);
    offer.hidden = true;
    if (!found) window.__hoardToast?.('The card your agent shared is unavailable.');
    else if (!asked && !found.open) {
      offer.querySelector('strong').textContent = `Your agent wants to show you ${found.caption}`;
      offer.querySelector('span').textContent = found.place;
      openOffer.onclick = () => show(target, true);
      offer.hidden = false;
    } else {
      editor.reveal(target);
      if (found.older) window.__hoardToast?.(`Your agent means version ${found.version} of ${found.caption}. Open Details to see it.`);
    }
  }

  // It stays closed for this job. Watch still lists everything the chat sends.
  panel.querySelector('button').onclick = () => { closedJob = previewJob; panel.hidden = true; };
  dismissOffer.onclick = () => { offer.hidden = true; };

  const ask = () => fetch('/api/companion', {
    method:'POST', headers:{'Content-Type':'application/json'}, keepalive:true, body:JSON.stringify({after:seq, used, viewing:editor.viewing()})
  });

  async function poll() {
    if (polling || document.hidden || document.body.dataset.tab !== 'board') return;
    polling = true;
    try {
      const response = await ask();
      if (!response.ok) return;
      const state = await response.json();
      if (state.seq !== seq) {
        // The first answer holds news from before this page opened. Only its own link opens a card then.
        if (seq) {
          pending = state.target || pending;
          drafts.push(...state.drafts);
        }
        seq = state.seq;
        showPreview(state.preview);
      }
      // Never move the canvas during a gesture, a dialog, a save or typing.
      if (!(pending || drafts.length) || busy()) return;
      // The card can be newer than this page's boards. They cannot load during a local run, so it waits until they do.
      const latest = await editor.syncBoards();
      if (busy()) return;
      drafts = drafts.filter(draft => {
        const found = editor.companionTarget(draft);
        if (found) editor.noticeRun({boardId:draft.board, stage:draft.stage, job:draft.job});
        return !found && !latest;
      });
      if (!pending || !(latest || editor.companionTarget(pending))) return;
      const target = pending;
      pending = null;
      show(target);
    } catch { /* Retry after a local server restart. */ }
    finally { polling = false; }
  }

  if (keys.every(k => url.searchParams.has(k))) show(Object.fromEntries(keys.map(k => [k, url.searchParams.get(k)])), true);
  // A reload should not jump back to a card the person has left.
  for (const k of [...keys, 'companion', 'seq']) url.searchParams.delete(k);
  history.replaceState(null, '', url);
  const touch = () => { used = Date.now(); };
  window.addEventListener('pointerdown', touch, true);
  window.addEventListener('keydown', touch, true);
  window.addEventListener('focus', () => { touch(); void poll(); });
  document.addEventListener('visibilitychange', () => {
    // The last pick may be newer than the last poll, and a hidden page does not poll.
    if (document.hidden && document.body.dataset.tab === 'board') ask().catch(() => {});
    else void poll();
  });
  // Report the selection after editor handlers have run. Coalesce key repeats.
  let selectionTimer;
  const report = () => {
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(poll, 80);
  };
  window.addEventListener('pointerup', report, true);
  window.addEventListener('keyup', report, true);
  setInterval(poll, 500)?.unref?.();
  void poll();
}
