// The live view of one agent run: everything it says and does, newest at the bottom.
// For a paired chat that is each preview it sent. The lines come from Hoard's memory and are never saved on the board.
const picture = (url, esc) => `<img alt="Preview" ${/\.glb$/i.test(url) ? 'data-model' : 'src'}="${esc(url)}">`;
const row = (line, esc) => `<li${line.said ? ` class="is-said${line.you ? ' is-you' : ''}"` : ''}><time>${esc(new Date(line.at).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit'}))}</time><span>${esc(line.text)}${line.waiting ? '<small>The agent reads this after its current step.</small>' : ''}${line.url ? picture(line.url, esc) : ''}</span></li>`;

// One at a time, since each model needs its own 3D context while it is drawn.
async function drawModels(images) {
  for (const image of images) {
    try {
      const { modelSnapshot } = await import('./live3d.js');
      image.src = URL.createObjectURL(await modelSnapshot(image.dataset.model));
      image.onload = image.onerror = () => URL.revokeObjectURL(image.src);
    } catch { image.replaceWith('3D preview unavailable.'); }
  }
}

export function openWatch(panel, title, {button, esc, send}) {
  panel.innerHTML = `<header><div><strong>${esc(title)}</strong><span data-watch-state role="status"></span></div>${button('close-watch', 'Close', 'close', {iconOnly: true, css: 'sb-quiet'})}</header>
    <img alt="The model so far" hidden>
    <div class="sb-watch-log" tabindex="0" aria-label="What the agent is doing"><p hidden>A paired chat does this work. Follow it in that chat. Hoard only logs runs it starts itself.</p><ol></ol></div>
    <footer><form hidden><textarea name="message" rows="2" maxlength="4000" required aria-label="Message to the agent" placeholder="Tell the agent what to change…"></textarea><button type="submit" class="sb-btn sb-primary">Send</button></form>
      ${button('cancel-watched', 'Stop', 'close')}</footer>`;
  const form = panel.querySelector('form'), field = form.querySelector('textarea');
  form.onsubmit = async event => {
    event.preventDefault();
    const text = field.value.trim();
    if (text && await send(text)) field.value = '';
  };
  field.onkeydown = event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    form.requestSubmit();
  };
  panel.hidden = false;
}

// Only changed lines are replaced, so reading back or selecting text is not disturbed.
export function paintWatch(panel, {state, working, listening, paired, picture, lines}, {esc}) {
  panel.querySelector('[data-watch-state]').textContent = state;
  panel.querySelector('footer').hidden = !working;
  panel.querySelector('form').hidden = !listening;
  panel.querySelector('.sb-watch-log p').hidden = !paired || lines.length > 0;
  const log = panel.querySelector('.sb-watch-log'), list = log.querySelector('ol'), image = panel.querySelector('img');
  const following = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  if (picture && image.getAttribute('src') !== picture) { image.setAttribute('src', picture); image.hidden = false; }
  const rows = lines.map(line => row(line, esc)), shown = panel.watchRows || [];
  let same = 0;
  while (same < list.children.length && same < rows.length && shown[same] === rows[same]) same++;
  while (list.children.length > same) list.lastElementChild.remove();
  list.insertAdjacentHTML('beforeend', rows.slice(same).join(''));
  void drawModels([...list.children].slice(same).flatMap(item => [...item.querySelectorAll('img[data-model]')]));
  panel.watchRows = rows;
  if (following) log.scrollTop = log.scrollHeight;
}
