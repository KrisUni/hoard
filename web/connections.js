import {confirmAction} from './confirm.js';
import {openEvidence} from './evidence.js';
import {pickModel} from './model-picker.js';
let panel;

async function request(path = '', body) {
  const options = body === undefined ? {cache: 'no-store'} : {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
  };
  const response = await fetch('/api/connections' + path, options);
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(data?.error || data?.message || `Hoard could not complete the request (${response.status}).`);
  }
  return data;
}

function connectionStatus(client) {
  if (client.extensionLive) return ['Extension live', 'ready'];
  if (client.extension) return ['Extension paired', 'paired'];
  if (client.kind === 'engine') return client.detected ? ['Detected', 'ready'] : ['Undetected', ''];
  if (client.live) return ['Live', 'ready'];
  if (client.connected) return ['Paired', 'paired'];
  if (client.detected) return ['CLI detected', ''];
  return ['Unpaired', ''];
}

export function openConnections() {
  if (panel?.open) return;

  const dialog = document.createElement('dialog');
  panel = dialog;
  dialog.className = 'hoard-connections';
  dialog.setAttribute('aria-labelledby', 'connections-title');
  dialog.innerHTML = `
    <header class="connections-header">
      <h2 id="connections-title">Connections</h2>
      <button type="button" class="connections-close" aria-label="Close connections" autofocus>×</button>
    </header>
    <div class="connections-scroll">
      <div class="connections-workspace">
        <p hidden>Workspace <span></span></p>
        <button type="button" class="connections-refresh">Refresh</button>
      </div>
      <details>
        <summary>Move this workspace</summary>
        <p class="connections-description">Wait for Saved and stop active runs. The ZIP includes saved boards, history and retained drafts. External source files and pairings stay here. Only open copies you trust.</p>
        <div class="connections-actions">
          <button type="button" data-export>Take with me</button>
          <button type="button" data-restore>Bring back</button>
          <input type="file" accept=".zip" data-archive hidden>
        </div>
        <p role="status" data-transfer></p>
        <input aria-label="Open copied workspace from Hoard folder" data-launch readonly hidden>
      </details>
      <details>
        <summary>Check review files</summary>
        <p class="connections-description">Reads the JSON reports that Hoard’s command-line review tools write for Blender and Unreal changes: which files changed, their fingerprints and any findings. You only need this if you run those tools. Nothing is uploaded.</p>
        <div class="connections-actions"><button type="button" data-evidence>Open review files</button></div>
      </details>
      <p class="connections-notice" role="status">Loading connections…</p>
      <section aria-labelledby="connections-agents" hidden>
        <h3 id="connections-agents">Agent clients</h3>
        <p class="connections-description">Live means recent MCP traffic. Paired means Hoard has issued a connection. CLI detected means the client executable is available.</p>
        <p class="connections-description">Automatic setup uses the client CLI to write a named, user-level MCP entry. Manual setup gives you JSON or TOML to copy into the client once. Pairing requires no agent login or paid run.</p>
        <div class="connections-list" data-kind="agent"></div>
      </section>
      <section aria-labelledby="connections-engines" hidden>
        <h3 id="connections-engines">Engine tools</h3>
        <p class="connections-description">The Hoard extension for Blender shows the board status of the open file and sends drafts and cameras here. They wait on the board until you add them. Blender also renders previews and runs the local recipe. The Hoard editor script for Unreal is read-only: it shows the board status of selected actors and sends the open level’s actors and cameras here; Hoard also reads which levels use each asset from the project files.</p>
        <div class="connections-list" data-kind="engine"></div>
      </section>
    </div>`;
  document.body.append(dialog);

  const notice = dialog.querySelector('.connections-notice');
  const refresh = dialog.querySelector('.connections-refresh');
  const workspace = dialog.querySelector('.connections-workspace p');
  const lists = new Map(Array.from(dialog.querySelectorAll('[data-kind]'), (list) => [list.dataset.kind, list]));
  const cards = new Map();
  let busy = false;
  let version = 0;

  const picker = dialog.querySelector('[data-archive]');
  const message = dialog.querySelector('[data-transfer]');
  const launch = dialog.querySelector('[data-launch]');
  const take = dialog.querySelector('[data-export]');
  const restore = dialog.querySelector('[data-restore]');
  take.onclick = () => transfer();
  dialog.querySelector('[data-evidence]').onclick = () => openEvidence();
  restore.onclick = () => picker.click();
  picker.onchange = () => { if (picker.files[0]) transfer(picker.files[0]); };
  async function transfer(file) {
    take.disabled = restore.disabled = true;
    launch.hidden = true;
    message.textContent = file ? 'Verifying the copy…' : 'Packing saved work…';
    try {
      const response = await fetch('/api/transfer/'+(file?'restore':'export'),{method:'POST',body:file});
      if (!response.ok) throw Error((await response.json()).error || 'Transfer failed.');
      if (file) {
        const result = await response.json();
        message.textContent = (result.diverged ? 'The saved boards or library differ. Both copies were kept. ' :
          result.identical ? 'The board and library match. ' : 'Your saved copy is unchanged. ') +
          'Restored to '+result.workspace+'. Run this from the Hoard folder to open it.';
        launch.hidden = false;
        launch.value = "python3 -I start_vertical.py --workspace '" + result.workspace.replaceAll("'", "'\\''") + "'";
        launch.onclick = () => launch.select();
      } else {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(await response.blob());
        link.download = 'Hoard-'+new Date().toISOString().slice(0,10)+'.zip';
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),60000);
        message.textContent = 'Copy ready. Use Bring back on the other computer.';
      }
    } catch (error) { message.textContent = error.message; }
    finally { take.disabled = restore.disabled = false; picker.value = ''; }
  }

  function updateCard(client) {
    let card = cards.get(client.id);
    if (!card) {
      const element = document.createElement('article');
      element.className = 'connections-card';
      element.innerHTML = `
        <div class="connections-card-heading"><h4></h4><span class="connections-status"></span></div>
        <p class="connections-detail"></p>
        <div class="connections-actions">
          <button type="button" data-action="connect" class="connections-primary">Connect MCP</button>
          <button type="button" data-action="manual">Manual setup</button>
          <button type="button" data-action="share">Use shared connector</button>
          <button type="button" data-action="remove-legacy">Remove old entry</button>
          <button type="button" data-action="config">Configure</button>
          <button type="button" data-action="test">Test</button>
          <button type="button" data-action="disconnect" class="connections-danger">Disconnect</button>
          <button type="button" data-action="pair" class="connections-primary" hidden>Pair editor script</button>
          <button type="button" data-action="code" hidden>Show code</button>
          <button type="button" data-action="unpair" class="connections-danger" hidden>Unpair</button>
          <a class="connections-download" href="/api/blender/extension.zip" download hidden>Download extension</a>
        </div>
        <form class="connections-model">
          <label>Default model<input type="text" placeholder="Client default" autocomplete="off" spellcheck="false"></label>
          <button type="submit">Save model</button>
        </form>
        <div class="connections-config" hidden>
          <label><span></span><textarea rows="5" readonly spellcheck="false"></textarea></label>
          <button type="button" data-action="copy">Copy configuration</button>
        </div>
        <p class="connections-feedback" role="status"></p>`;
      const buttons = new Map(Array.from(element.querySelectorAll('[data-action]'), (button) => [button.dataset.action, button]));
      const form = element.querySelector('form');
      if (client.id==='claude') {
        const hint=document.createElement('small');
        hint.textContent='Effort follows Claude Code’s settings. Resumed chats keep their own settings.';
        form.append(hint);
      }
      card = {element, buttons, form, model: form.querySelector('input'), config: element.querySelector('.connections-config')};
      cards.set(client.id, card);
      lists.get(client.kind).append(element);
      for (const [action, button] of buttons) {
        button.addEventListener('click', () => handleAction(card, action));
      }
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        handleAction(card, 'save');
      });
    }

    const previous = card.client;
    card.client = client;
    const [label, tone] = connectionStatus(client);
    const status = card.element.querySelector('.connections-status');
    status.textContent = label;
    status.dataset.tone = tone;
    card.element.querySelector('h4').textContent = client.name;
    card.element.querySelector('.connections-detail').textContent = client.detail || '';
    const agent = client.kind === 'agent';
    const unpaired = agent && !client.connected;
    const blender = client.id === 'blender';
    card.buttons.get('connect').hidden = blender ? !client.detected || client.extensionLive : !unpaired;
    card.buttons.get('connect').textContent = blender ? 'Connect' : 'Connect MCP';
    card.buttons.get('manual').hidden = !blender && (!unpaired || !client.automatic);
    card.buttons.get('config').hidden = !agent || !client.connected;
    card.buttons.get('share').hidden = !agent || !client.connected || client.shared;
    card.buttons.get('remove-legacy').hidden = !client.legacy || !client.automatic;
    card.buttons.get('disconnect').hidden = !agent || !client.connected;
    card.form.hidden = !agent || !client.connected;
    const pairs = client.kind === 'engine';
    card.buttons.get('pair').hidden = !pairs || blender || !!client.extension;
    card.buttons.get('code').hidden = !pairs || blender || !client.extension;
    card.buttons.get('unpair').hidden = !pairs || !client.extension;
    const download = card.element.querySelector('.connections-download');
    download.hidden = blender ? card.config.hidden : !pairs;
    download.href = client.id === 'unreal' ? '/api/unreal/extension.zip' : '/api/blender/extension.zip';
    download.textContent = client.id === 'unreal' ? (client.extension ? 'Download editor script (with code)' : 'Download editor script') : 'Download extension';
    if (!previous || card.model.value === (previous.model || '')) card.model.value = client.model || '';
    if (!card.form.hidden) pickModel(card.model, client.id);
    if (!client.connected && !client.extension) clearConfig(card);
    return card;
  }

  async function load() {
    if (busy) return;
    const reading = ++version;
    try {
      const result = await request();
      if (!dialog.open || reading !== version) return;
      for (const client of result.clients) {
        if (lists.has(client.kind)) updateCard(client);
      }
      const ids = new Set(result.clients.map((client) => client.id));
      for (const [id, card] of cards) {
        if (!ids.has(id)) {
          card.element.remove();
          cards.delete(id);
        }
      }
      for (const list of lists.values()) list.parentElement.hidden = !list.childElementCount;
      workspace.hidden = !result.workspace;
      workspace.querySelector('span').textContent = result.workspace || '';
      notice.textContent = cards.size ? '' : 'No connections are available.';
      notice.classList.remove('has-error');
    } catch (error) {
      if (!dialog.open || reading !== version) return;
      notice.textContent = error.message;
      notice.classList.add('has-error');
    }
  }

  function clearConfig(card) {
    card.config.hidden = true;
    card.config.querySelector('textarea').value = '';
  }

  function showConfig(card, text, code = false) {
    const format = card.client.id === 'codex' ? 'TOML' : 'JSON';
    card.config.querySelector('span').textContent = code
      ? (card.client.id === 'unreal'
        ? 'Download the editor script again to carry this code, or save it as ~/.hoard/unreal-pairing.txt. Keep it private. Unpair to revoke it.'
        : 'Download the extension and install it in Blender: Edit, Preferences, Get Extensions, Install from Disk. Then paste this code under Add-ons, Hoard. Keep it private. Unpair to revoke it.')
      : `Copy this ${format} into your ${card.client.name} MCP settings. Keep the connection configuration private.`;
    card.config.querySelector('[data-action="copy"]').textContent = code ? 'Copy code' : 'Copy configuration';
    const textarea = card.config.querySelector('textarea');
    textarea.value = text;
    card.config.hidden = false;
    textarea.focus();
  }

  function setFeedback(card, message, error = false) {
    const feedback = card.element.querySelector('.connections-feedback');
    feedback.textContent = message;
    feedback.classList.toggle('has-error', error);
  }

  async function handleAction(card, action) {
    if (busy) return;
    if (action === 'copy') {
      const textarea = card.config.querySelector('textarea');
      try {
        await navigator.clipboard.writeText(textarea.value);
        setFeedback(card, textarea.value.startsWith('hoard:') ? 'Code copied.' : 'Configuration copied.');
      } catch {
        textarea.focus();
        textarea.select();
        setFeedback(card, 'Configuration selected. Use your keyboard shortcut to copy it.');
      }
      return;
    }

    const client = card.client;
    if (client.id === 'blender' && action === 'manual') action = client.extension ? 'code' : 'pair';
    const server = client.connected ? client.serverName : 'hoard';
    const automatic = action === 'connect' && client.automatic;
    const model = card.model.value.trim();
    const confirmation = {
      connect: client.id === 'blender'
        ? 'Install the Hoard extension in Blender, pair it with this workspace and open Blender? It lets Blender on this computer send drafts and cameras here.'
        : automatic
        ? `Use the ${client.name} CLI to add the “${server}” MCP server to your user configuration and allow it to open this project and work on all non-private boards?`
        : `Allow ${client.name} to open this project and work on all non-private boards? Copy the configuration into your client to finish pairing.`,
      manual: `Allow ${client.name} to open this project and work on all non-private boards? Copy the configuration into your client to finish pairing.`,
      share: 'Add this project to the shared hoard connector? The client can start Hoard when requested. Existing entries stay installed.',
      'remove-legacy': 'Remove the old project entry from this client? The shared hoard entry stays installed.',
      disconnect: client.shared ? 'Revoke access to this project and cancel its jobs? Other projects keep their pairing.' : client.managed
        ? `Revoke the ${client.name} pairing and remove the “${server}” entry from your user configuration? This also revokes its active job grants.`
        : `Revoke the ${client.name} pairing and revoke its active job grants? Remove any manually installed MCP entry in the client’s settings.`,
      pair: client.id === 'unreal'
        ? 'Create a pairing code for the Hoard editor script in Unreal? It lets the editor on this computer read board status and send levels and cameras to this workspace. It never changes your project.'
        : 'Create a pairing code for the Hoard extension in Blender? It lets Blender on this computer send drafts and cameras to this workspace.',
      unpair: client.id === 'unreal'
        ? 'Unpair the Unreal editor script? Its code stops working. Levels and cameras it already sent stay.'
        : 'Unpair the Blender extension? Its code stops working. Drafts it already sent stay.',
      save: model ? `Set the Hoard default model for ${client.name} to “${model}”?`
        : `Reset the Hoard model for ${client.name} to the client default?`,
    }[action];
    if (confirmation && !await confirmAction(dialog,confirmation,'Continue')) return;

    const endpoint = action === 'manual' ? 'connect' : action;
    const body = endpoint === 'connect' ? {automatic,shared:true} : endpoint === 'save' ? {model} : {};
    const controls = [...dialog.querySelectorAll('button:not(.connections-close), input, select')];
    const focused = document.activeElement;
    busy = true;
    ++version;
    for (const control of controls) control.disabled = true;
    setFeedback(card, action === 'test' ? 'Testing…' : client.id === 'blender' && action === 'connect' ? 'Setting up Blender…' : 'Working…');
    try {
      const result = await request(`/${encodeURIComponent(client.id)}/${endpoint}`, body);
      if (dialog.open) {
        if (endpoint === 'save') card.model.value = client.model || '';
        if (result.client) updateCard(result.client);
        if (result.config) showConfig(card, result.config);
        if (result.code) showConfig(card, result.code, true);
        if (endpoint === 'unpair') clearConfig(card);
        setFeedback(card, result.message || 'Done.');
      }
      if (confirmation) window.dispatchEvent(new Event('hoard-connections-changed'));
    } catch (error) {
      if (dialog.open) setFeedback(card, error.message, true);
    } finally {
      busy = false;
      for (const control of controls) control.disabled = false;
      if (dialog.open) {
        if (document.activeElement === document.body || document.activeElement === dialog) {
          const mainAction = card.client.connected ? 'config' : 'connect';
          const next = focused.hidden || focused.closest('[hidden]') ? card.buttons.get(mainAction) : focused;
          next.focus();
        }
        load();
      }
    }
  }

  refresh.addEventListener('click', load);
  dialog.querySelector('.connections-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    clearInterval(timer);
    window.removeEventListener('hoard-connections-changed', load);
    if (panel === dialog) panel = null;
    dialog.remove();
  }, {once: true});
  dialog.showModal();
  const timer = setInterval(load, 5000);
  window.addEventListener('hoard-connections-changed', load);
  load();
}
