// Links the open board to the paired agents, with no mode to switch on. A card an agent shows opens here, a
// finished draft gets a notice, and the interim preview of a run appears above the notices.
// In return Hoard learns which card is open, so an agent can tell which one "this" is.
const keys = ['board', 'stage', 'card', 'revision'];

export function mountCompanion(editor) {
  const root = document.getElementById('boardRoot');
  const panel = document.createElement('section');
  panel.className = 'sb-notice companion-preview';
  panel.setAttribute('aria-label', 'Work in progress');
  panel.hidden = true;
  panel.innerHTML = '<strong>Work in progress</strong><span></span><div class="cp-media"></div>';
  root.querySelector('.sb-notices').prepend(panel);
  const media = panel.querySelector('.cp-media');
  const url = new URL(location.href);
  let seq = Number(url.searchParams.get('seq')) || 0;
  let pending = null, mediaURL, polling = false;
  const busy = () => editor.companionBusy() || !!document.activeElement?.closest('#boardRoot textarea, #boardRoot input');

  function picture(src) {
    const img = document.createElement('img');
    img.alt = 'Interim preview';
    img.src = src;
    media.replaceChildren(img);
    return img;
  }

  function showPreview(preview) {
    panel.hidden = !preview;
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

  function show(target) {
    const found = editor.companionTarget(target);
    if (!found) window.__hoardToast?.('The card your agent shared is unavailable.');
    else if (target.job) editor.noticeRun({boardId:target.board, stage:target.stage, job:target.job});
    else {
      editor.reveal(target);
      if (found.older) window.__hoardToast?.(`Your agent means version ${found.version} of ${found.caption}. Open Details to see it.`);
    }
  }

  async function poll() {
    if (polling || document.hidden || document.body.dataset.tab !== 'board') return;
    polling = true;
    try {
      const response = await fetch('/api/companion', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({after:seq, viewing:editor.viewing()})
      });
      if (!response.ok) return;
      const state = await response.json();
      if (state.seq !== seq) {
        // The first answer can hold a card from before this page opened. Only its own link opens that one.
        if (seq && state.target) pending = state.target;
        seq = state.seq;
        showPreview(state.preview);
      }
      // Never move the canvas during a gesture, a dialog, a save or typing.
      if (!pending || busy()) return;
      // The card can be on a board this tab has never loaded.
      await editor.syncBoards();
      if (busy()) return;
      const target = pending;
      pending = null;
      show(target);
    } catch { /* Retry after a local server restart. */ }
    finally { polling = false; }
  }

  if (keys.every(k => url.searchParams.has(k))) show(Object.fromEntries(keys.map(k => [k, url.searchParams.get(k)])));
  // A reload should not jump back to a card the person has left.
  for (const k of [...keys, 'companion', 'seq']) url.searchParams.delete(k);
  history.replaceState(null, '', url);
  window.addEventListener('focus', poll);
  document.addEventListener('visibilitychange', poll);
  setInterval(poll, 1800)?.unref?.();
  void poll();
}
