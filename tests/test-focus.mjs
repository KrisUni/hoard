import assert from 'node:assert/strict';
import { openFocus } from '../web/focus.js';

const { parseHTML } = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const { window, document } = parseHTML('<html><body><main></main></body></html>');
globalThis.document = document;
window.requestAnimationFrame = (fn) => setTimeout(fn, 0);
window.cancelAnimationFrame = clearTimeout;
window.matchMedia = () => ({ matches: true });

const root = document.querySelector('main');
const wait = () => new Promise((resolve) => setTimeout(resolve, 10));
const dispatch = (element, type, props = {}) => element.dispatchEvent(Object.assign(
  new window.Event(type, { bubbles: true, cancelable: true }), props,
));
const proto = window.HTMLElement.prototype;
proto.showModal = function () { this.setAttribute('open', ''); this.open = true; };
proto.close = function () { this.removeAttribute('open'); this.open = false; dispatch(this, 'close'); };
proto.getBoundingClientRect = function () {
  if (this.classList.contains('hf-sheet')) {
    const width = Number.parseFloat(this.style.width);
    const height = Number.parseFloat(this.style.height);
    return { left: 500 - width / 2, top: 300 - height / 2, width, height };
  }
  return { left: 0, top: 0, width: 1000, height: 600 };
};

const paints = [];
window.HTMLCanvasElement.prototype.getContext = function () {
  const canvas = this;
  return new Proxy({ canvas }, {
    get(context, key) {
      if (key in context) return context[key];
      return (...args) => { paints.push({ canvas, key, args }); };
    },
    set(context, key, value) { context[key] = value; return true; },
  });
};
const createElement = document.createElement.bind(document);
let photo;
document.createElement = (tagName, ...args) => {
  const element = createElement(tagName, ...args);
  if (tagName === 'img') photo = element;
  return element;
};

let editor;
const sourceOptions = { root, title: 'Bridge view', url: '/test.png' };
const q = (selector) => {
  const element = editor.querySelector(selector);
  assert.ok(element, `missing ${selector}`);
  return element;
};
const action = (name) => q(`[data-focus-action=${name}]`);
const choose = (tool) => q(`[data-focus-tool=${tool}]`).click();
const set = (key, value) => {
  const input = q(`[data-focus-input=${key}]`);
  input.value = value;
  dispatch(input, 'input');
  dispatch(input, 'change');
};
const key = (name, type = 'keydown') => dispatch(q('.hf-stage'), type, { key: name });
const layers = () => [...editor.querySelectorAll('[data-focus-layer]')];
const gesture = (from, to = from) => {
  const rect = q('.hf-sheet').getBoundingClientRect();
  for (const [type, [x, y]] of [['pointerdown', from], ['pointermove', to], ['pointerup', to]]) {
    dispatch(q('.hf-stage'), type, {
      button: 0, pointerId: 1, clientX: rect.left + rect.width * x, clientY: rect.top + rect.height * y,
    });
  }
};
const start = async (options) => {
  editor = openFocus({ ...sourceOptions, ...options });
  Object.defineProperties(photo, { naturalWidth: { value: 1000 }, naturalHeight: { value: 750 } });
  dispatch(photo, 'load');
  await wait();
};

let markup;
let savingAttempts = 0;
await start({
  initialTool: 'draw',
  onSave(value) {
    if (++savingAttempts === 1) throw Error('Try again');
    markup = structuredClone(value);
  },
});
assert.equal(openFocus(sourceOptions), editor);
assert.equal(action('save').disabled, true);
assert.equal(q('.hf-size').textContent, '1000 × 750');
assert.equal(q('[data-focus-tool=draw]').getAttribute('aria-pressed'), 'true');
gesture([.1, .2], [.4, .45]);
choose('arrow');
gesture([.15, .81], [.35, .63]);
assert.equal(layers().length, 2);
action('undo').click();
assert.equal(layers().length, 1);
action('redo').click();
assert.equal(layers().length, 2);

choose('note');
gesture([.75, .3]);
assert.equal(q('.hf-workspace').classList.contains('is-side-open'), true);
set('text', 'Keep the stone piers');
assert.equal(layers()[0].textContent, 'Keep the stone piers');
choose('move');
action('moveMask').click();
assert.equal(q('[data-focus-intent=move]').getAttribute('aria-pressed'), 'true');
gesture([.55, .55], [.65, .60]);
choose('move');
gesture([.6, .575], [.78, .815]);
set('scale', '140');
set('rotation', '30');
action('flipX').click();
await wait();
const preview = q('canvas');
assert.ok(paints.some(({ canvas, key, args }) => canvas === preview && key === 'scale' && args[0] === -1.4));
assert.ok(paints.some(({ canvas, key, args }) => canvas === preview && key === 'rotate' && args[0] === Math.PI / 6));
assert.equal(layers()[0].textContent, 'Moved cutout');

key('o');
await wait();
assert.equal(q('.hf-original-badge').hidden, false);
assert.equal(q('.hf-selection').hidden, true);
key('o', 'keyup');
assert.equal(q('.hf-original-badge').hidden, true);
choose('erase');
gesture([.22, .3], [.33, .39]);
assert.equal(layers()[0].textContent, 'Eraser stroke');
action('zoomIn').click();
assert.equal(q('.hf-zoom-label').textContent, '125%');
action('fit').click();
assert.equal(q('.hf-zoom-label').textContent, '100%');

action('save').click();
await wait();
assert.equal(editor.open, true);
assert.equal(q('.hf-save-status').textContent, 'Try again');
action('save').click();
await wait();
assert.equal(editor.isConnected, false);
assert.deepEqual(markup.layers.map(({ type }) => type), ['draw', 'arrow', 'note', 'mask', 'move', 'erase']);
assert.deepEqual(markup.layers[1].points, [[.15, .81], [.35, .63]]);
assert.equal(markup.layers[3].intent, 'move');
assert.deepEqual(markup.layers[4], {
  id: markup.layers[4].id, type: 'move', sourceId: markup.layers[3].id,
  dx: .18, dy: .24, scale: 1.4, rotation: Math.PI / 6, flipX: true, flipY: false,
});

let confirmed = 0;
let discard = false;
window.confirm = () => { confirmed++; return discard; };
let detailsOpened = false;
const legacy = { width: 1000, height: 750, paths: [{ width: .02, color: '#ffffff', points: [[.3, .4]] }] };
await start({ strokes: legacy, onSave: () => assert.fail('Unexpected save'), onDetails() {
  assert.equal(editor.open, false);
  detailsOpened = true;
} });
assert.equal(layers()[0].textContent, 'Drawing');
assert.equal(action('save').disabled, true);
choose('note');
gesture([.3, .4]);
assert.equal(action('save').disabled, true);
set('text', 'Remove this flag');
action('details').click();
assert.equal(confirmed, 1);
assert.equal(detailsOpened, false);
assert.equal(editor.open, true);
discard = true;
action('details').click();
assert.equal(confirmed, 2);
assert.equal(detailsOpened, true);
assert.deepEqual(legacy.paths[0].points, [[.3, .4]]);

await start({ strokes: { width: 1000, height: 750, paths: [{ width: .02, color: '#ffffff', points: [[.3, .4]] }] } });
const position = () => [q('.hf-sheet').style.left, q('.hf-sheet').style.top].map(Number.parseFloat);
const isSelected = () => layers()[0].getAttribute('aria-pressed') === 'true';
const wheel = (props) => dispatch(q('.hf-stage'), 'wheel', { deltaX: 0, deltaY: 0, clientX: 500, clientY: 300, ...props });
const size = Number.parseFloat(q('.hf-sheet').style.width);
layers()[0].click();
assert.equal(isSelected(), true);
gesture([.8, .8]);
assert.equal(isSelected(), false, 'clicking an empty part clears the selection');
assert.deepEqual(position(), [500, 300]);
gesture([.8, .8], [.7, .8]);
assert.ok(Math.abs(position()[0] - (500 - size * .1)) < .01, 'dragging an empty part moves the image');
assert.equal(position()[1], 300);
assert.equal(action('undo').disabled, true);
action('fit').click();
gesture([.3, .4], [.4, .4]);
assert.deepEqual(position(), [500, 300], 'dragging an annotation leaves the image in place');
assert.equal(isSelected(), true);
assert.equal(action('undo').disabled, false);
choose('move');
gesture([.8, .8], [.7, .8]);
assert.deepEqual(position(), [500, 300], 'the Move tool does not pan');

wheel({ deltaX: 30, deltaY: 20 });
assert.deepEqual(position(), [470, 280]);
wheel({ deltaY: 20, shiftKey: true });
assert.deepEqual(position(), [450, 280]);
assert.equal(q('.hf-zoom-label').textContent, '100%');
action('fit').click();
for (const modifier of ['ctrlKey', 'metaKey']) {
  wheel({ deltaY: -100, clientX: 600, [modifier]: true });
  assert.equal(q('.hf-zoom-label').textContent, '122%');
  assert.ok(Math.abs(position()[0] - (600 - 100 * Math.exp(.2))) < .01, 'zoom keeps the point under the pointer');
  action('fit').click();
}
action('close').click();

let promptMarkup;
await start({ strokes: markup, onAsk(value) { promptMarkup = value; } });
layers().find((row) => row.textContent === 'Move mask').click();
action('delete').click();
assert.equal(layers().some((row) => row.textContent === 'Moved cutout'), false);
action('ask').click();
await wait();
assert.deepEqual(promptMarkup.layers.map(({ type }) => type), ['draw', 'arrow', 'note', 'erase']);
assert.equal(markup.layers.length, 6);
assert.equal(confirmed, 3);
console.log('Focus gestures, revision save, comparison, and Agent handoff passed.');
