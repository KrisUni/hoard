/** Read-only local review evidence viewer. No file is sent to the server. */
const cssURL = new URL('./evidence.css', import.meta.url).href;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}

async function sha256(bytes) {
  if (!globalThis.crypto?.subtle) return null;
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
}

function line(parent, label, value) {
  const row = element('div', undefined, 'ev-line');
  row.append(element('span', label), element('strong', value ?? 'Not recorded'));
  parent.append(row);
}

function section(parent, title) {
  const block = element('section', undefined, 'ev-section');
  block.append(element('h3', title));
  parent.append(block);
  return block;
}

function render(parent, item, items) {
  parent.replaceChildren();
  const data = item.data;
  line(parent, 'File', item.name);
  if (item.hash) {
    line(parent, 'File SHA-256', item.hash);
    const copy = element('button', 'Copy digest');
    copy.type = 'button';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(item.hash);
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Copy unavailable';
      }
    };
    parent.append(copy);
  }
  if (['hoard-handoff-v2','hoard-storyboard-review-v1'].includes(data.format) && Array.isArray(data.decisions)) {
    line(parent, 'Board', data.board?.title);
    line(parent, 'Status', data.status);
    for (const decision of data.decisions) {
      if (!decision?.snapshot) continue;
      const block = section(parent, decision.stage);
      line(block, 'Decision', decision.status);
      line(block, 'Choice', decision.snapshot.caption);
      const reason = decision.reason || decision.rationale;
      if (reason) line(block, 'Reason', reason);
      const rev = decision.snapshot.revision;
      if (rev?.sha256) line(block, 'SHA-256', rev.sha256);
      if (rev?.referenceOnly) line(block, 'Retention', 'Fingerprint only');
    }
  } else if (typeof data.revision === 'string' && data.files && typeof data.files === 'object') {
    line(parent, 'Base revision', data.revision);
    line(parent, 'Patch SHA-256', data.patch_sha256);
    const files = Object.entries(data.files);
    const changes = section(parent, 'Changed files · ' + files.length);
    for (const [path, change] of files) {
      if (!change || typeof change !== 'object') continue;
      const row = element('article', undefined, 'ev-file');
      row.append(element('strong', path));
      const kind = !change.before ? 'Added' : !change.after ? 'Removed' : 'Replaced';
      row.append(element('span', kind, 'ev-badge'));
      line(row, 'Before', change.before || 'Absent');
      line(row, 'After', change.after || 'Absent');
      changes.append(row);
    }
    const deps = Object.entries(data.dependencies || {});
    const locks = section(parent, 'Locked dependencies · ' + deps.length);
    for (const [path, hash] of deps) line(locks, path, hash);
    parent.append(element('p', 'Hashes identify the reviewed bytes. This view cannot verify the patch or source files.', 'ev-muted'));
  } else if (Array.isArray(data.findings) || Array.isArray(data.captures)) {
    line(parent, 'Engine', data.engine);
    line(parent, 'Level', data.level);
    line(parent, 'Review digest', data.review_digest);
    if (data.review_digest) {
      const manifests = items.filter(x => typeof x.data.revision === 'string' && x.data.files);
      if (manifests.some(x => x.hash === data.review_digest)) {
        parent.append(element('p', 'Capture digest matches an imported manifest.', 'ev-muted'));
      } else if (manifests.length) {
        parent.append(element('p', 'Warning · Capture digest does not match the imported manifests.', 'ev-warning'));
      }
    }
    line(parent, 'Conditions', data.conditions);
    const findings = section(parent, 'Checks and findings');
    for (const finding of Array.isArray(data.findings) ? data.findings : []) {
      if (!finding || typeof finding !== 'object') continue;
      const row = element('article', undefined, 'ev-file');
      const status = String(finding.status || 'Needs judgement');
      row.append(element('span', status, 'ev-badge ' + (status === 'Blocked' ? 'ev-blocked' : status === 'Passed' ? 'ev-passed' : 'ev-warning')));
      row.append(element('strong', finding.reason || 'Finding'));
      for (const key of ['camera', 'package', 'dependency']) if (finding[key]) line(row, key, finding[key]);
      findings.append(row);
    }
    const captures = section(parent, 'Camera captures');
    for (const capture of Array.isArray(data.captures) ? data.captures : []) {
      if (!capture || typeof capture !== 'object') continue;
      const row = element('article', undefined, 'ev-file');
      row.append(element('strong', capture.camera || 'Camera'));
      for (const key of ['file', 'location', 'rotation', 'field_of_view']) line(row, key, capture[key]);
      captures.append(row);
    }
    if (data.note) parent.append(element('p', data.note, 'ev-muted'));
  } else if (Array.isArray(data.objects)) {
    line(parent, 'Blender', data.blender);
    line(parent, 'Source file', data.file);
    line(parent, 'Unit scale', data.unit_scale);
    const objects = section(parent, 'Objects · ' + data.objects.length);
    for (const obj of data.objects) {
      if (!obj || typeof obj !== 'object') continue;
      const row = element('article', undefined, 'ev-file');
      row.append(element('strong', obj.name || 'Object'));
      for (const key of ['type', 'dimensions', 'location', 'vertices', 'polygons', 'material_slots', 'uv_layers']) {
        if (obj[key] !== undefined) line(row, key, Array.isArray(obj[key]) ? obj[key].join(', ') : obj[key]);
      }
      objects.append(row);
    }
    parent.append(element('p', 'Geometry inspection only. Visual quality and collision require review.', 'ev-muted'));
  } else {
    parent.append(element('p', 'Unrecognized report format. View the JSON below.', 'ev-muted'));
  }
  const raw = element('details');
  raw.append(element('summary', 'View JSON'), element('pre', JSON.stringify(data, null, 2)));
  parent.append(raw);
}

export function openEvidence() {
  if (!document.querySelector('link[data-hoard-evidence]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = cssURL;
    link.dataset.hoardEvidence = '';
    document.head.append(link);
  }
  const existing = document.querySelector('dialog.hoard-evidence');
  if (existing) { existing.focus(); return; }
  const dialog = element('dialog', undefined, 'hoard-evidence');
  const header = element('header');
  const heading = element('div');
  heading.append(element('h2', 'Review evidence'), element('p', 'Inspect a local manifest or technical report.'));
  const close = element('button', 'Close');
  close.type = 'button';
  close.onclick = () => dialog.close();
  header.append(heading, close);
  const input = element('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.multiple = true;
  input.hidden = true;
  const select = element('button', 'Choose JSON files');
  select.type = 'button';
  select.onclick = () => input.click();
  const status = element('p', 'Files stay in this browser session.', 'ev-muted');
  status.setAttribute('role', 'status');
  const tabs = element('div', undefined, 'ev-tabs');
  const content = element('div', undefined, 'ev-content');
  const items = [];
  function show(index) {
    Array.from(tabs.children).forEach((tab, i) => tab.setAttribute('aria-pressed', String(i === index)));
    render(content, items[index], items);
  }
  input.onchange = async () => {
    const errors = [];
    for (const file of input.files) {
      try {
        if (file.size > 5 * 1024 * 1024) throw new Error('File exceeds 5 MB');
        const bytes = await file.arrayBuffer();
        const data = JSON.parse(new TextDecoder().decode(bytes));
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected a JSON object');
        const hash = await sha256(bytes);
        const index = items.length;
        items.push({name: file.name, data, hash});
        const tab = element('button', file.name);
        tab.type = 'button';
        tab.onclick = () => show(index);
        tabs.append(tab);
        show(index);
      } catch (error) {
        errors.push(file.name + ': ' + error.message);
      }
    }
    status.textContent = errors.length ? errors.join(' · ') : 'Loaded ' + items.length + ' file(s) locally.';
    input.value = '';
  };
  dialog.append(header, select, input, status, tabs, content);
  dialog.addEventListener('close', () => dialog.remove(), {once: true});
  document.body.append(dialog);
  dialog.showModal();
}
