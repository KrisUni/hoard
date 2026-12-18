import {openConnections} from './connections.js';

const STATUS = {
  queued: 'Queued', working: 'Working', ready: 'Ready to review',
  cancelled: 'Cancelled', failed: 'Failed',
};
const FILES = '.png,.jpg,.jpeg,.gif,.webp,.bmp,.tga,.exr,.tif,.tiff,.mp4,.webm,.glb,.fbx,.obj,.blend,.zip';
const ACTIVE = new Set(['queued', 'working']);
const agentNames = new Map([
  ['codex', 'Codex'], ['claude', 'Claude Code'], ['antigravity', 'Antigravity'],
]);
let drawer;

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) =>
  ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
const draftURL = (url) => /^\/drafts\/[a-f0-9]{64}\.[a-z0-9]+$/.test(url || '') ? url : '';
const requestID = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
  (byte) => byte.toString(16).padStart(2, '0')).join('');

async function json(path, body) {
  const response = await fetch('/api/jobs' + path, body === undefined ? {cache: 'no-store'} : {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Hoard could not complete this job action.');
  return result;
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('Hoard could not read this file.'));
    reader.readAsDataURL(file);
  });
}

function briefText(job) {
  const selection = job.inputs.map((input) =>
    `- ${input.name}${input.unavailable ? ` (${input.unavailable})` : ` [SHA-256 ${input.sha256}]`}`).join('\n');
  return [
    `Hoard draft job ${job.id}`, `Board ${job.board} · ${job.stage}`,
    job.revision && `Revision ${job.revision}`,
    job.agent && [agentNames.get(job.agent) || job.agent, job.model].filter(Boolean).join(' · '),
    '', job.request, '',
    job.context && `Shared context\n${job.context}\n`,
    `Shared inputs\n${selection || 'None selected.'}`, '',
    `Return at most ${job.maxVariants} ${job.maxVariants === 1 ? 'alternative' : 'alternatives'} for draft review.`,
    'Use an isolated workspace. Return draft files to this job in Hoard.',
  ].filter((line) => line !== false).join('\n').replace(/\n{3,}/g, '\n\n');
}

function mcpPrompt(job) {
  return [
    'Use the connected Hoard MCP server for this draft job.',
    `Call list_jobs, then get_brief(job_id="${job.id}") to retrieve the request and shared references.`,
    `Call claim_job(job_id="${job.id}") before starting work.`,
    `Use read_input for any shared files you need. Work in an isolated folder, return drafts with submit_result using job_id="${job.id}", and call finish_job(job_id="${job.id}") when done. A person reviews and adds drafts to the board in Hoard.`,
  ].join('\n');
}

function styles() {
  if (document.querySelector('link[data-hoard-agents]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.dataset.hoardAgents = '';
  link.href = new URL('./agents.css', import.meta.url).href;
  document.head.append(link);
}

function timeLabel(value) {
  return new Date(value).toLocaleString(undefined, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});
}

export function openAgent({stage, board, revision = '', context = '', inputs = [], dependencies = [], onResult}) {
  drawer?.close();
  styles();

  const dialog = document.createElement('dialog');
  drawer = dialog;
  dialog.className = 'hoard-agent';
  dialog.setAttribute('aria-labelledby', 'agent-title');
  dialog.innerHTML = `
    <header class="agent-header">
      <div><p class="agent-eyebrow">${escape(stage)}</p><h2 id="agent-title">Ask agent</h2></div>
      <div class="agent-header-actions">
        <button type="button" class="agent-connections">Connections</button>
        <button type="button" class="agent-close" aria-label="Close agent drawer">×</button>
      </div>
    </header>
    <div class="agent-scroll">
      <form class="agent-form">
        <label class="agent-label" for="agent-request">What should change?</label>
        <textarea id="agent-request" name="request" rows="3" maxlength="4000" required autofocus
          placeholder="${stage.toLowerCase() === 'whitebox' ? 'Widen the crossing. Keep both landings fixed.' : 'Describe one change to explore.'}"></textarea>
        <fieldset class="agent-inputs">
          <legend>Shared inputs</legend>
          ${inputs.slice(0, 8).map((input, index) => `<label class="agent-reference">
            <input name="share" type="checkbox" value="${index}" checked>
            <span>${escape(input.name)}</span><small>${input.url ? 'Reference' : 'Label'}</small>
          </label>`).join('')}
          ${context ? `<label class="agent-reference"><input name="context" type="checkbox" checked>
            <span>Board context</span><small>Text</small></label>
            <p class="agent-context">${escape(context)}</p>` : ''}
          ${!inputs.length && !context ? '<p class="agent-muted">No selected references.</p>' : ''}
        </fieldset>
        <div class="agent-fields">
          <label>Tool
            <select name="kind">
              <option value="manual">Manual brief</option>
              ${stage.toLowerCase() === 'whitebox' ? '<option value="blender">Blender whitebox</option>' : ''}
            </select>
          </label>
          <label>Max. alternatives
            <select name="maxVariants"><option value="1">1</option><option value="2">2</option></select>
          </label>
        </div>
        <label class="agent-model" hidden>Model
          <input name="model" type="text" maxlength="120" spellcheck="false" placeholder="Client default"
            aria-describedby="agent-model-note" disabled>
          <small id="agent-model-note">For queued jobs, choose the model in your MCP client.</small>
        </label>
        <div class="agent-fields agent-dimensions" hidden>
          <label>Crossing width (m)<input name="width" type="number" min="1.5" max="8" step="0.1" value="2.8"></label>
          <label>Crossing length (m)<input name="length" type="number" min="6" max="60" step="0.1" value="16"></label>
          <p>Blender uses these dimensions and fixed landings. The request is kept with the saved brief.</p>
        </div>
        <div class="agent-submit-actions">
          <button type="submit" class="agent-primary agent-submit">Save brief</button>
          <button type="button" class="agent-launch" aria-describedby="agent-launch-note" hidden>Run with CLI</button>
        </div>
        <p id="agent-launch-note" class="agent-muted agent-launch-note" hidden>
          Running sends the instructions and selected files to your provider and may use credits. The CLI starts in a temporary folder with your client’s normal permissions. You review and add drafts to the board yourself.
        </p>
      </form>
      <div class="agent-message" role="status" aria-live="polite"></div>
      <section class="agent-history">
        <header><h3>Draft jobs</h3><span class="agent-count"></span></header>
        <div class="agent-jobs"><p class="agent-muted">Loading draft jobs…</p></div>
      </section>
      <section class="agent-copy" hidden><label class="agent-label" for="agent-copy-text"></label>
        <textarea id="agent-copy-text" rows="7" readonly spellcheck="false"></textarea>
      </section>
    </div>`;
  document.body.append(dialog);
  dialog.showModal();
  const element = (selector) => dialog.querySelector(selector);
  const form = element('.agent-form');
  const submit = element('.agent-submit');
  const launch = element('.agent-launch');
  const mode = form.elements.kind;
  const model = form.elements.model;
  const jobsView = element('.agent-jobs');
  const rendered = new Map();
  const added = new Set();
  const retries = new Map();
  const pins = dependencies.map(({boardId, stage, cardId, revisionId, cardOnly}) =>
    ({boardId, stage, cardId, revisionId, ...cardOnly && {cardOnly: true}}));
  let tools = {};
  let bridge;
  let timer;
  let busy = false;
  let closed = false;
  let pending;
  let version = 0;
  let appliedVersion = 0;
  let connectionVersion = 0;
  let clients = new Map();
  const models = new Map();

  function status(message, error = false) {
    element('.agent-message').textContent = message;
    element('.agent-message').classList.toggle('has-error', error);
  }

  function showMode() {
    const client = clients.get(mode.value);
    const isBlender = mode.value === 'blender';
    element('.agent-dimensions').hidden = !isBlender;
    submit.textContent = client ? 'Queue for MCP' : isBlender ? 'Queue Blender drafts' : 'Save brief';
    submit.disabled = busy;
    launch.hidden = !client?.automatic;
    launch.disabled = busy || !client?.automatic;
    element('.agent-launch-note').hidden = launch.hidden;
    element('.agent-model').hidden = !client;
    model.disabled = !client;
    if (client) model.value = models.get(client.id) ?? client.model ?? '';
    for (const name of ['width', 'length']) form.elements[name].disabled = !isBlender;
  }

  async function refreshConnections() {
    const current = ++connectionVersion;
    const response = await fetch('/api/connections', {cache: 'no-store'});
    if (!response.ok) return;
    const data = await response.json();
    if (closed || current !== connectionVersion) return;
    const previous = mode.value;
    clients = new Map(data.clients
      .filter(({id, kind, connected}) => kind === 'agent' && connected && agentNames.has(id))
      .map((client) => [client.id, client]));
    mode.querySelectorAll('option[data-agent]').forEach((option) => option.remove());
    for (const [id, name] of agentNames) {
      if (!clients.has(id)) continue;
      const option = new Option(name, id);
      option.dataset.agent = '';
      mode.add(option);
    }
    mode.value = clients.has(previous) || previous === 'blender' ? previous : 'manual';
    showMode();
  }

  function isEarlier(job, result) {
    const changed = job.dependencies && (
      job.dependencies.length !== pins.length || job.dependencies.some((pin, index) =>
        ['boardId', 'stage', 'cardId', 'revisionId'].some((key) => pin[key] !== pins[index]?.[key]))
    );
    return Boolean(result?.earlier || job.status === 'cancelled' || changed ||
      (job.revision && revision && job.revision !== revision));
  }

  function jobMarkup(job) {
    const earlier = isEarlier(job);
    const offered = job.kind === 'manual' && (ACTIVE.has(job.status) || job.status === 'cancelled') && job.results.length < job.maxVariants;
    const jobTag = job.agent ? agentNames.get(job.agent) || job.agent
      : job.kind === 'blender' ? 'Blender whitebox' : 'Manual or MCP';
    const prompt = job.kind === 'manual' && job.agent && !job.launch && job.status === 'queued';
    const rows = job.results.map((result, index) => {
      const key = `${job.id}/${index}`;
      const preview = draftURL(result.preview || (/\.(png|jpe?g|gif|webp|bmp)$/i.test(result.name) && result.url));
      return `<div class="agent-result">
        ${preview ? `<img src="${preview}" alt="${escape(result.name)} preview">` : ''}
        <div class="agent-result-body">
          <p>${escape(result.name)}${isEarlier(job, result) ? '<small>Earlier brief</small>' : ''}</p>
          <div class="agent-actions">
            <button type="button" data-action="add" data-result="${index}" ${added.has(key) || !onResult ? 'disabled' : ''}>
              ${added.has(key) ? 'Added' : 'Add to board'}
            </button>
            <a href="${draftURL(result.url)}" download="${escape(result.name)}">Download</a>
            ${(result.previews || []).map((image, i) => `<a href="${draftURL(image.url)}" target="_blank" rel="noopener">${i ? 'Profile' : 'Overview'}</a>`).join('')}
          </div>
        </div>
      </div>`;
    }).join('');
    const attachments = job.inputs.map((input) => `<li>
      <span>${escape(input.name)} ${input.unavailable ? `<small>${escape(input.unavailable)}</small>` : ''}</span>
      ${!input.unavailable ? `<button type="button" data-action="input" data-input="${escape(input.index)}" title="${escape(input.sha256)}">Save input</button>` : ''}
    </li>`).join('');
    return `
      <summary>
        <div><strong>${escape(job.request)}</strong><small>${escape([jobTag, job.model, timeLabel(job.created)].filter(Boolean).join(' · '))}</small></div>
        <span class="agent-status" data-status="${escape(job.status)}">${escape(STATUS[job.status] || job.status)}</span>
      </summary>
      <div class="agent-job-body">
        ${earlier ? '<p class="agent-earlier">Earlier brief</p>' : ''}
        ${job.message ? `<p class="agent-muted agent-job-message">${escape(job.message)}</p>` : ''}
        ${job.kind === 'manual' && !job.agent && job.status === 'queued' ? '<p class="agent-muted">Copy the brief or connect a local MCP client. Import the returned draft here.</p>' : ''}
        ${prompt ? `<p class="agent-muted">Paste this prompt into ${escape(jobTag)}.</p>
          <textarea class="agent-prompt" aria-label="Hoard MCP prompt" rows="5" readonly spellcheck="false"></textarea>` : ''}
        ${rows}
        <div class="agent-actions">
          ${prompt ? '<button type="button" data-action="prompt">Copy MCP prompt</button>' : ''}
          <button type="button" data-action="brief">Copy brief</button>
          ${offered ? `<label class="agent-file">Import result<input type="file" accept="${FILES}" data-action="import" aria-label="Import result"></label>` : ''}
          ${ACTIVE.has(job.status) ? '<button type="button" data-action="cancel">Cancel job</button>' : ''}
          ${['failed', 'cancelled'].includes(job.status) ? '<button type="button" data-action="retry">Retry</button>' : ''}
          ${job.kind === 'manual' && ACTIVE.has(job.status) && job.results.length ? '<button type="button" data-action="finish">Finish job</button>' : ''}
        </div>
        ${job.kind === 'manual' && !job.agent && ACTIVE.has(job.status) ? `
        <details class="agent-details">
          <summary>Local MCP setup</summary>
          <p>Open the bridge from your isolated client. This job shares only the request and inputs listed below.</p>
          <p class="agent-muted">${[...agentNames].map(([key, name]) =>
            `${name} ${tools[key] ? 'detected' : 'not detected'}`).join(' · ')}</p>
          <div class="agent-actions">
            <button type="button" data-action="bridge">Copy Claude / Antigravity JSON</button>
            <button type="button" data-action="codex">Copy Codex TOML</button>
          </div>
        </details>` : ''}
        <details class="agent-details">
          <summary>Details</summary>
          <dl>
            <dt>Job ID</dt><dd class="agent-mono">${escape(job.id)}</dd>
            ${job.parent ? `<dt>Previous job</dt><dd class="agent-mono">${escape(job.parent)}</dd>` : ''}
            ${job.revision ? `<dt>Revision</dt><dd class="agent-mono">${escape(job.revision)}</dd>` : ''}
            ${(job.dependencies || []).map((pin) =>
              `<dt>${escape(pin.stage)} revision</dt><dd class="agent-mono">${escape(pin.revisionId)}</dd>`).join('')}
            <dt>Maximum alternatives</dt><dd>${job.maxVariants}</dd>
            ${job.settings.width ? `<dt>Dimensions</dt><dd>${job.settings.width} m wide × ${job.settings.length} m long</dd>` : ''}
            <dt>Hoard cost</dt><dd>$${job.cost.amount} ${escape(job.cost.currency)}</dd>
          </dl>
          ${job.context ? `<p class="agent-context">${escape(job.context)}</p>` : ''}
          ${attachments ? `<ul class="agent-snapshots">${attachments}</ul>` : ''}
          ${job.results.length ? `<dl>${job.results.map((result, i) =>
            `<dt>Result ${i + 1} SHA-256</dt><dd class="agent-mono">${escape(result.sha256)}</dd>`).join('')}</dl>` : ''}
          <ol class="agent-activity">${job.activity.map((event) =>
            `<li>${escape(timeLabel(event.at))} · ${escape(STATUS[event.status])}${event.message ? ` · ${escape(event.message)}` : ''}</li>`).join('')}</ol>
        </details>
      </div>`;
  }

  function mergeJobs(jobs, openID) {
    const visible = jobs.filter((job) => job.board === board && job.stage === stage);
    element('.agent-count').textContent = visible.length || '';
    if (!visible.length) {
      jobsView.innerHTML = '<p class="agent-muted">No jobs for this stage yet.</p>';
      return;
    }
    jobsView.querySelector(':scope > .agent-muted')?.remove();
    let next = jobsView.firstChild;
    for (const job of visible) {
      let entry = rendered.get(job.id);
      if (!entry) {
        const node = document.createElement('details');
        node.className = 'agent-job';
        node.dataset.job = job.id;
        entry = {node, job, markup: ''};
        rendered.set(job.id, entry);
      }
      entry.job = job;
      const markup = jobMarkup(job);
      if (entry.markup !== markup) {
        const states = [...entry.node.querySelectorAll('.agent-details')].map((detail) => detail.open);
        entry.node.innerHTML = markup;
        const prompt = entry.node.querySelector('.agent-prompt');
        if (prompt) prompt.value = mcpPrompt(job);
        entry.node.querySelectorAll('.agent-details').forEach((detail, index) => { detail.open = states[index] || false; });
        entry.markup = markup;
      }
      if (entry.node !== next) jobsView.insertBefore(entry.node, next);
      if (job.id === openID) entry.node.open = true;
      next = entry.node.nextSibling;
    }
  }

  async function refresh(openID) {
    const current = ++version;
    const data = await json('');
    if (closed || current < appliedVersion) return;
    appliedVersion = current;
    tools = data.tools;
    bridge = data.bridge;
    const option = form.querySelector('option[value="blender"]');
    if (option) {
      option.disabled = !tools.blender;
      option.textContent = tools.blender ? 'Blender whitebox' : 'Blender unavailable';
      if (option.disabled && option.selected) {
        mode.value = 'manual';
        showMode();
      }
    }
    mergeJobs(data.jobs, openID);
  }

  async function act(callback, control) {
    if (busy) return;
    busy = true;
    submit.disabled = true;
    launch.disabled = true;
    if (control) control.disabled = true;
    try {
      await callback();
    } catch (error) {
      status(error.message, true);
    } finally {
      if (control && (!control.dataset.action || control.dataset.action !== 'add')) control.disabled = false;
      busy = false;
      showMode();
    }
  }

  async function copy(label, value) {
    try {
      await navigator.clipboard.writeText(value);
      status(label + ' copied.');
    } catch {
      const box = element('.agent-copy');
      box.hidden = false;
      box.querySelector('label').textContent = label;
      const field = box.querySelector('textarea');
      field.value = value;
      field.focus();
      field.select();
      box.scrollIntoView({block: 'end'});
      status('Copy the selected text.');
    }
  }

  async function downloadInput(job, inputIndex) {
    const chunks = [];
    let offset = 0;
    do {
      const part = await json(`/${job.id}/input`, {index: inputIndex, offset});
      chunks.push(Uint8Array.from(atob(part.data), (char) => char.charCodeAt(0)));
      offset = part.nextOffset;
    } while (offset !== null);
    const url = URL.createObjectURL(new Blob(chunks, {type: 'application/octet-stream'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = job.inputs[inputIndex].name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function saveJob(runCLI) {
    act(async () => {
      const data = new FormData(form);
      const selection = data.get('kind');
      const client = clients.get(selection);
      const kind = client ? 'manual' : selection;
      const payload = {
        board, stage, revision, kind, dependencies: pins, request: data.get('request'),
        maxVariants: Number(data.get('maxVariants')), context: data.get('context') ? context : '',
        inputs: data.getAll('share').map((index) => inputs[index]),
      };
      if (client) {
        const selectedModel = data.get('model').trim();
        if (selectedModel && !/^[a-zA-Z0-9][a-zA-Z0-9._:/+@ -]{0,119}$/.test(selectedModel)) {
          throw new Error('Enter one model identifier or leave Model blank for the client default.');
        }
        Object.assign(payload, {agent: client.id, model: selectedModel, launch: runCLI});
      }
      if (kind === 'blender') payload.settings = {width: Number(data.get('width')), length: Number(data.get('length'))};
      const snapshot = JSON.stringify(payload);
      if (pending?.snapshot !== snapshot) pending = {snapshot, id: requestID()};
      const job = await json('', {...payload, requestId: pending.id});
      pending = null;
      form.elements.request.value = '';
      status(client ? (runCLI ? 'CLI job submitted.' : 'Job queued for MCP.')
        : kind === 'blender' ? 'Blender job queued.' : 'Brief saved.');
      await refresh(job.id);
      if (client && !closed) rendered.get(job.id)?.node.scrollIntoView({block: 'nearest'});
    });
  }
  mode.addEventListener('change', showMode);
  model.addEventListener('input', () => models.set(mode.value, model.value));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    saveJob(false);
  });
  launch.addEventListener('click', () => { if (form.reportValidity()) saveJob(true); });

  jobsView.addEventListener('click', (event) => {
    const control = event.target.closest('button[data-action]');
    if (!control || busy) return;
    const job = rendered.get(control.closest('[data-job]').dataset.job).job;
    const action = control.dataset.action;
    if (action === 'prompt') {
      copy('Hoard MCP prompt', mcpPrompt(job));
      return;
    }
    if (action === 'brief') {
      copy('Job brief', briefText(job));
      return;
    }
    if (action === 'bridge' || action === 'codex') {
      if (!bridge) return;
      const endpoint = `http://127.0.0.1:${location.port || '8765'}`;
      const args = [bridge.script, '--endpoint', endpoint, '--job', job.id, '--key', job.bridgeKey];
      const value = action === 'codex'
        ? `[mcp_servers.hoard_job]\ncommand = ${JSON.stringify(bridge.command)}\nargs = ${JSON.stringify(args)}\n`
        : JSON.stringify({mcpServers: {'hoard-job': {command: bridge.command, args}}}, null, 2);
      copy('MCP configuration', value);
      return;
    }
    if (action === 'retry' && job.launch &&
        !window.confirm('Retrying runs the CLI again and may use provider credits. Run again?')) return;
    act(async () => {
      if (action === 'add') {
        const index = Number(control.dataset.result);
        const result = job.results[index];
        try {
          await onResult({...result, earlier: isEarlier(job, result), jobId: job.id,
                          revision: job.revision, dependencies: job.dependencies});
          added.add(`${job.id}/${index}`);
          status('Draft added to the board.');
          control.textContent = 'Added';
        } catch (error) {
          control.disabled = false;
          throw error;
        }
      } else if (action === 'input') {
        await downloadInput(job, Number(control.dataset.input));
      } else if (action === 'retry') {
        if (!retries.has(job.id)) retries.set(job.id, requestID());
        const retry = await json(`/${job.id}/retry`, {requestId: retries.get(job.id)});
        retries.delete(job.id);
        await refresh(retry.id);
      } else {
        await json(`/${job.id}/${action}`, {});
        await refresh(job.id);
      }
    }, control);
  });

  jobsView.addEventListener('change', (event) => {
    const input = event.target.closest('input[data-action="import"]');
    const file = input?.files[0];
    if (!file) return;
    const job = rendered.get(input.closest('[data-job]').dataset.job).job;
    act(async () => {
      if (file.size > 16 * 1024 * 1024) throw new Error('Choose a draft file up to 16 MiB.');
      await json(`/${job.id}/result`, {name: file.name, data: await readFile(file)});
      await refresh(job.id);
      status('Result saved for review.');
    }, input);
    input.value = '';
  });

  const updateConnections = () => refreshConnections().catch(() => {});
  element('.agent-connections').onclick = () => openConnections();
  element('.agent-close').onclick = () => dialog.close();
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    closed = true;
    clearInterval(timer);
    window.removeEventListener('hoard-connections-changed', updateConnections);
    dialog.remove();
    if (drawer === dialog) drawer = null;
  });
  const poll = () => refresh().catch((error) => { if (!closed) status(error.message, true); });
  poll();
  timer = setInterval(poll, 1800);
  window.addEventListener('hoard-connections-changed', updateConnections);
  updateConnections();
  showMode();
}
