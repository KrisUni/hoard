// Messages are saved against a specific review. The bridge explicitly acknowledges
// each one, even if the designer has since navigated away or closed the browser.
async function request(action, payload) {
  const response = await fetch('/api/companion/' + action, {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Hoard could not save this message.');
  return result;
}

window.addEventListener('hoard-feedback', ({detail}) => {
  const {board, stage, card, revision, seq} = detail;
  const target = {board, stage, card, revision, seq};
  const dialog = document.createElement('dialog');
  dialog.className = 'sb-dialog cp-feedback';
  dialog.setAttribute('aria-labelledby', 'feedback-title');
  dialog.innerHTML = `
    <form>
      <header class="sb-dialog-head"><div><h2 id="feedback-title">Feedback</h2><p></p></div></header>
      <div class="sb-dialog-body">
        <p data-recipient></p>
        <label>What should change?<textarea maxlength="2000" autofocus required></textarea></label>
        <div data-history></div>
        <p role="status">Checking the saved version…</p>
      </div>
      <footer class="sb-dialog-footer">
        <button type="button" class="sb-btn">Close</button>
        <button type="submit" class="sb-btn sb-primary" disabled>Send feedback</button>
      </footer>
    </form>`;
  const find = selector => dialog.querySelector(selector);
  const input = find('textarea'), send = find('[type=submit]'), status = find('[role=status]');
  const version = detail.versions.indexOf(revision) + 1;
  find('header p').textContent = [detail.gate, detail.caption, 'Version ' + version].join(' · ');
  document.getElementById('boardRoot').append(dialog);
  find('[type=button]').onclick = () => dialog.close();
  let timer, pending, sequence = 0;
  dialog.onclose = () => { clearTimeout(timer); dialog.remove(); };
  dialog.showModal();

  async function update(message) {
    const current = ++sequence;
    clearTimeout(timer);
    send.disabled = true;
    try {
      const result = await request(message ? 'feedback' : 'review', {...target, ...message});
      if (!dialog.open || current !== sequence) return;
      if (message) {
        if (input.value.trim() === message.text) input.value = '';
        pending = null;
      }
      const labels = {spatial3d:'3D annotations', markup:'markup', cues:'cues', time:'time pin', notes:'revision notes'};
      const includes = result.annotations.map(name => labels[name]).join(', ');
      find('[data-recipient]').textContent = 'To ' + result.client + (includes ? ' · Includes ' + includes : '');
      find('[data-history]').replaceChildren(...result.history.map(item => {
        const line = document.createElement('p');
        line.textContent = (item.received ? 'Received · ' : 'Pending · ') + item.text;
        return line;
      }));
      status.textContent = 'The agent reads messages at its next check. You can ask “Check my Hoard feedback.”';
      send.disabled = false;
      if (result.history.some(entry => !entry.received)) timer = setTimeout(() => update(), 4000);
    } catch (error) {
      if (current !== sequence) return;
      status.textContent = error.message;
      send.disabled = !message;
    }
  }

  find('form').onsubmit = event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || send.disabled) return;
    if (pending?.text !== text) pending = {id:crypto.randomUUID(), text};
    void update(pending);
  };
  void update();
});
