import assert from 'node:assert/strict';
import {openAgent} from '../web/agents.js';

const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window, document} = parseHTML('<html><head></head><body></body></html>');
Object.assign(globalThis, {window, document});

const dispatch = (element, type) => element.dispatchEvent(new window.Event(type, {bubbles: true, cancelable: true}));
const prototype = window.HTMLElement.prototype;
prototype.showModal = function () { this.open = true; };
prototype.close = function () { this.open = false; dispatch(this, 'close'); };
Object.defineProperty(prototype, 'elements', {
  get() { return Object.fromEntries([...this.querySelectorAll('[name]')].map((element) => [element.name, element])); },
});
Object.defineProperty(window.HTMLInputElement.prototype, 'checked', {
  get() { return this.hasAttribute('checked'); },
  set(value) { this.toggleAttribute('checked', value); },
});
Object.defineProperty(window.HTMLSelectElement.prototype, 'value', {
  get() { return this.getAttribute('data-selected') || this.querySelector('option').value; },
  set(value) { this.setAttribute('data-selected', value); },
});
globalThis.FormData = class {
  constructor(form) {
    this.fields = [...form.querySelectorAll('[name]')].filter((element) =>
      !element.disabled && (element.type !== 'checkbox' || element.checked));
  }
  getAll(name) { return this.fields.filter((element) => element.name === name).map((element) => element.value || 'on'); }
  get(name) { return this.getAll(name)[0] ?? null; }
};

const source = new Blob(['original image bytes'], {type: 'image/png'});
const sourceURL = '/thumb/asset.png?s=1024';
let decoded;
globalThis.Image = class {
  naturalWidth = 120;
  naturalHeight = 80;
  set src(value) { decoded = fetch(value).then((response) => response.text()); queueMicrotask(() => this.onload()); }
};
const getContext = function () {
  return new Proxy({canvas: this}, {get: (target, key) => target[key] ?? (() => {})});
};
window.HTMLCanvasElement.prototype.getContext = getContext;
window.HTMLCanvasElement.prototype.toBlob = (callback, type) => callback(new Blob(['encoded pixels'], {type}));

const pending = [];
const uploaded = [];
const jobs = [];
const reads = [];
const resultURL = `/drafts/${'a'.repeat(64)}.png`;
const realFetch = globalThis.fetch;
globalThis.fetch = async (path, options = {}) => {
  const respond = (data) => ({ok: true, json: async () => structuredClone(data)});
  if (path === sourceURL) return new Response(source);
  if (path.startsWith('blob:')) return realFetch(path, options);
  if (path === '/api/connections') return respond({clients: []});
  if (path.startsWith('/api/upload?')) {
    const name = new URLSearchParams(path.split('?')[1]).get('name');
    const url = `/drafts/${String(uploaded.length + 1).padStart(64, '0')}.png`;
    uploaded.push({name, url, bytes: await options.body.text()});
    return respond({url});
  }
  if (path === '/api/jobs' && options.method === 'POST') {
    const payload = JSON.parse(options.body);
    pending.push(payload);
    const stamp = '2025-01-01T00:00:00Z';
    const job = {
      ...payload, id: payload.requestId, inputOrigin: payload.requestId,
      created: stamp, settings: {}, cost: {amount: 0, currency: 'USD'}, activity: [], status: 'ready',
      inputs: payload.inputs.map((item, index) => ({...item, index, sha256: 'hash', mediaType: 'image/png'})),
      results: [{name: 'Draft.png', url: resultURL, sha256: 'hash'}],
    };
    jobs.unshift(job);
    return respond(job);
  }
  if (path === '/api/jobs') return respond({jobs, tools: {}, bridge: {}});
  if (path.startsWith('/api/jobs/') && path.endsWith('/input')) {
    const {index, offset} = JSON.parse(options.body);
    reads.push({path, index, offset});
    return respond(offset === 0 ? {data: btoa('original '), nextOffset: 9} : {data: btoa('image bytes'), nextOffset: null});
  }
  throw new Error(`Unexpected request ${path}`);
};

const selected = {name: 'Source painting', url: sourceURL};
const reference = {name: 'Other reference', url: '/storyboard-art/causeway.jpg'};
const spatial = {...selected, markup: {width: 120, height: 80, layers: [
  {id: 'stay', type: 'mask', intent: 'preserve', points: [[0.35, 0.4]]},
  {id: 'cut', type: 'mask', intent: 'move', points: [[0.25, 0.5]]},
  {id: 'place', type: 'move', sourceId: 'cut', dx: 0.4, dy: 0.1, scale: 1.5, flipX: true, rotation: Math.PI / 2},
  {id: 'note', type: 'note', x: 0.35, y: 0.4, text: 'Keep the threshold visible.'},
]}};

const query = (selector) => {
  const element = document.querySelector(selector);
  assert.ok(element, `missing ${selector}`);
  return element;
};
async function until(test) {
  for (let count = 0; count < 60 && !test(); count++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(test(), document.querySelector('.agent-message')?.textContent);
}
const submit = () => dispatch(query('.agent-form'), 'submit');

openAgent({stage: 'concept', board: 'fixture', context: 'Board context', inputs: [selected, reference], spatial});
try {
  const share = query('input[name=spatial]');
  const originalRef = query('label[data-spatial-source] input');
  assert.equal(share.checked, true);
  assert.equal(originalRef.disabled, true);
  assert.match(query('.agent-spatial-details').textContent, /mask-move-destination\.png/);
  assert.match(query('.agent-spatial-details').textContent, /Keep the threshold visible/);

  query('textarea[name=request]').value = 'Explore a wider crossing.';
  share.checked = false;
  dispatch(share, 'change');
  assert.equal(originalRef.disabled, false);
  assert.equal(originalRef.checked, false);
  submit();
  await until(() => jobs.length === 1 && !query('.agent-submit').disabled);
  assert.deepEqual(pending[0].inputs, [reference]);
  assert.equal(pending[0].context, 'Board context');
  assert.deepEqual(uploaded, []);
  assert.equal(document.querySelector('.agent-comparison'), null);

  share.checked = true;
  dispatch(share, 'change');
  query('input[name=context]').checked = false;
  query('textarea[name=request]').value = 'Make the marked revision.';
  submit();
  await until(() => jobs.length === 2 && !query('.agent-submit').disabled);
  assert.equal(await decoded, 'original image bytes');
  assert.deepEqual(uploaded.map(({name}) => name), [
    'original.png', 'annotated.png', 'mask-preserve.png', 'mask-move-source.png', 'mask-move-destination.png',
  ]);
  assert.equal(uploaded[0].bytes, 'original image bytes');
  assert.equal(pending[1].context.includes('Board context'), false);
  assert.match(pending[1].context, /Keep the threshold visible/);
  assert.match(pending[1].context, /destination center \(65%, 60%\).*Scale 150%.*Flip horizontal.*Rotate 90°/);
  assert.deepEqual(pending[1].inputs, [reference, ...uploaded.map(({name, url}, index) => index === 0
    ? {name: selected.name, url, role: 'spatial-original'} : {name, url, role: 'spatial-attachment'})]);

  const comparison = query('.agent-comparison');
  comparison.open = true;
  comparison.setAttribute('open', '');
  dispatch(comparison, 'toggle');
  const originalLink = query('.agent-comparison figure:first-child a');
  await until(() => !originalLink.hidden);
  assert.equal(comparison.querySelector('figure:last-child img').src, resultURL);
  assert.equal(await (await fetch(originalLink.href)).text(), 'original image bytes');
  assert.deepEqual(reads, [0, 9].map((offset) => ({path: `/api/jobs/${jobs[0].id}/input`, index: 1, offset})));
} finally {
  query('.hoard-agent').close();
}

console.log('PASS Ask agent spatial opt-out, generated attachments, move directions, and original snapshot comparison');
