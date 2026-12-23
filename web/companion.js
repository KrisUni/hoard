// Companion is a view over the mounted editor. All writes still go through
// the same board controller, including edits made in Focus.
const keys = ['board', 'stage', 'card', 'revision'];
const id = target => JSON.stringify(keys.map(k => target?.[k]));
const $ = name => document.getElementById(name);

export function mountCompanion(editor) {
  const panel = document.createElement('section');
  panel.className = 'companion';
  panel.setAttribute('aria-label', 'Hoard companion');
  panel.hidden = true;
  panel.innerHTML = `
    <header>
      <strong>Hoard</strong>
      <button class="sb-btn sb-quiet" data-follow aria-pressed="true">Following</button>
      <button class="sb-btn" data-full>Full board</button>
    </header>
    <div class="cp-title">
      <small></small>
      <h2></h2>
      <span></span>
    </div>
    <div class="cp-media"></div>
    <div class="cp-status" role="status"></div>
    <footer>
      <button class="sb-btn" data-inspect hidden></button>
      <button class="sb-btn sb-primary" data-feedback>Feedback</button>
    </footer>`;
  $('boardRoot').append(panel);
  const find = selector => panel.querySelector(selector);
  const media = find('.cp-media'), status = find('.cp-status');
  const host = $('boardRoot').querySelector('.sb-host');
  const follow = find('[data-follow]'), inspect = find('[data-inspect]');
  const query = new URL(location.href).searchParams;
  let target, preview, pending, mediaKey, inspecting, polling = false;
  let seq = Number(query.get('seq')) || 0;
  let targetSeq = seq;
  let following = true;

  function setFollow(enabled) {
    following = enabled;
    follow.textContent = enabled ? 'Following' : 'Follow';
    follow.setAttribute('aria-pressed', String(enabled));
  }

  function showModel(url) {
    const img = document.createElement('img');
    img.alt = 'Model preview';
    media.textContent = 'Preparing model…';
    import('./live3d.js').then(module => module.modelSnapshot(url)).then(blob => {
      if (mediaKey !== url) return;
      img.onload = img.onerror = () => URL.revokeObjectURL(img.src);
      img.src = URL.createObjectURL(blob);
      media.replaceChildren(img);
    }).catch(() => {
      if (mediaKey === url) media.textContent = '3D preview unavailable.';
    });
  }

  function display() {
    const title = find('.cp-title');
    title.querySelector('small').textContent = preview ? 'Work in progress' :
      target ? [target.title, target.gate].join(' · ') : 'Companion';
    title.querySelector('h2').textContent = preview ? preview.text || 'Interim preview' :
      target ? target.caption || 'Untitled draft' : 'Waiting for a card';
    title.querySelector('span').textContent = preview ? 'Preview only' : target ?
      ['Version ' + (target.versions.indexOf(target.revision) + 1), target.older && 'Earlier version',
        target.approved && 'Approved'].filter(Boolean).join(' · ') : '';
    inspect.hidden = !!preview || !target?.inspect;
    inspect.textContent = target?.inspect || '';
    find('[data-feedback]').disabled = !!preview || !target?.control;

    const url = preview?.url;
    const model = preview ? (/\.glb$/i.test(url) && url) : target?.model;
    const next = model || url || (!preview && target?.html);
    if (next === mediaKey && media.childNodes.length) return;
    mediaKey = next;
    if (model) showModel(model);
    else if (url) {
      const img = document.createElement('img');
      img.alt = 'Interim preview';
      img.src = url;
      media.replaceChildren(img);
    } else if (preview) media.textContent = 'Working…';
    else if (target) media.innerHTML = target.html || 'This version’s source is unavailable.';
    else media.textContent = 'Open a card on the full board or ask your paired agent to show one.';
  }

  function writeURL() {
    const url = new URL(location.href);
    const params = url.searchParams;
    for (const k of [...keys, 'companion', 'seq']) params.delete(k);
    if (!panel.hidden) {
      params.set('companion', '1');
      if (target) for (const k of keys) params.set(k, target[k]);
      if (targetSeq) params.set('seq', targetSeq);
    }
    history.replaceState(null, '', url);
  }

  function open(link) {
    preview = null;
    const previous = target;
    target = editor.companionTarget(link);
    if (!link && id(previous) !== id(target)) targetSeq = 0;
    if (link && !target) {
      status.textContent = 'This card or version is unavailable.';
      setFollow(false);
    } else {
      if (link) editor.reveal(target);
      status.textContent = target && !target.control ? 'Enable agent control on the full board to send feedback.' : '';
      writeURL();
    }
    display();
  }

  function toggle(compact, link) {
    host.inert = compact;
    panel.hidden = !compact;
    document.body.classList.toggle('is-companion', compact);
    pending = null;
    if (compact) {
      setFollow(true);
      open(link);
      void poll();
    } else {
      mediaKey = null;
      media.replaceChildren();
      writeURL();
      editor.refresh();
    }
  }

  // Never move the canvas while a review, gesture or save is in progress.
  // Keep the latest presentation until the user resumes following.
  function present() {
    if (panel.hidden || editor.companionBusy()) return;
    if (inspecting) {
      const current = editor.companionTarget({...target, revision: null});
      if (current && !target.older && current.revision !== target.revision) {
        target = current;
        writeURL();
        display();
      }
      inspecting = false;
    }
    if (!pending || !following) return;
    const {target: next, preview: interim} = pending;
    pending = null;
    if (next) {
      targetSeq = seq;
      if (id(next) === id(target)) writeURL();
    }
    if (next && id(next) !== id(target)) open(next);
    else {
      preview = interim;
      display();
    }
  }

  async function poll() {
    if (panel.hidden || polling || document.hidden) return;
    if (!following) { present(); return; }
    polling = true;
    try {
      const res = await fetch('/api/companion?after=' + seq, {cache:'no-store'});
      if (!res.ok) throw Error();
      const state = await res.json();
      if (panel.hidden || !following) return;
      if (status.dataset.offline) {
        delete status.dataset.offline;
        status.textContent = '';
      }
      if (state.seq !== seq) {
        seq = state.seq;
        pending = state;
      }
      // A server-side draft can arrive on a board this tab has never loaded.
      if (pending?.target && !editor.companionBusy()) await editor.syncBoards?.();
      if (following) present();
    } catch {
      if (panel.hidden || !following) return;
      status.dataset.offline = '1';
      status.textContent = 'Hoard is unavailable. Reconnecting…';
    } finally { polling = false; }
  }

  function feedback(card) {
    if (card) {
      const detail = {...card, ...(id(card) === id(target) && targetSeq && {seq:targetSeq})};
      window.dispatchEvent(new CustomEvent('hoard-feedback', {detail}));
    } else window.__hoardToast?.('Select a card to send feedback.');
  }
  $('companionBtn').hidden = $('boardFeedback').hidden = false;
  $('companionBtn').onclick = () => toggle(true);
  $('boardFeedback').onclick = () => feedback(editor.companionTarget());
  find('[data-full]').onclick = () => toggle(false);
  find('[data-feedback]').onclick = () => feedback(target);
  follow.onclick = () => { setFollow(!following); void poll(); };
  inspect.onclick = async () => {
    setFollow(false);
    await editor.inspectCompanion(target);
    inspecting = true;
  };
  window.addEventListener('focus', poll);
  document.addEventListener('visibilitychange', poll);
  setInterval(poll, 1800)?.unref?.();
  if (query.get('companion') === '1') {
    toggle(true, keys.some(k => query.has(k)) ? Object.fromEntries(keys.map(k => [k, query.get(k)])) : null);
  }
  return panel;
}
