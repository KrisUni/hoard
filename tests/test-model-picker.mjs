import assert from 'node:assert/strict';
import {pickModel} from '../web/model-picker.js';

const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window, document} = parseHTML('<html><body><label>Default model<input placeholder="Client default"></label></body></html>');
Object.assign(globalThis, {window, document, Event: window.Event});
Object.defineProperty(window.HTMLSelectElement.prototype, 'value', {
  get() { return this.getAttribute('data-selected') ?? this.querySelector('option').value; },
  set(value) { this.setAttribute('data-selected', value); },
});
let asked = 0;
globalThis.fetch = async (url) => {
  asked += 1;
  return {ok: true, json: async () => ({models: url.includes('claude') ? [{id: 'opus', name: 'Opus 5.6'}] : []})};
};
const settle = () => new Promise((resolve) => setTimeout(resolve));
const input = document.querySelector('input');
let heard = 0;
input.addEventListener('input', () => { heard += 1; });

input.value = 'claude-opus-9';
pickModel(input, 'claude');
const select = document.querySelector('select');
assert.ok(select.hidden && !input.hidden, 'Before the list arrives the name can be typed');
await settle();
assert.ok(!select.hidden && input.hidden);
assert.deepEqual([...select.querySelectorAll('option')].map((option) => option.textContent),
  ['Client default', 'Opus 5.6 · opus', 'claude-opus-9', 'Other…'], 'A saved model the CLI does not list stays');
assert.equal(select.value, 'claude-opus-9');
assert.equal(select.getAttribute('aria-label'), 'Default model');

const option = select.querySelector('option');
pickModel(input, 'claude');
assert.equal(select.querySelector('option'), option, 'A refresh leaves an open dropdown alone');
assert.equal(asked, 1);

const choose = (value) => { select.value = value; select.dispatchEvent(new window.Event('change')); };
choose('opus');
assert.equal(input.value, 'opus');
assert.equal(heard, 1);
choose([...select.querySelectorAll('option')].at(-1).value);
assert.ok(!input.hidden, 'Other… takes any name');
input.value = 'typed-name';
pickModel(input, 'claude');
assert.ok(!input.hidden && input.value === 'typed-name', 'A refresh keeps the typed name');

pickModel(input, 'codex');
await settle();
assert.ok(select.hidden && !input.hidden, 'Without a list the name can be typed');
console.log('PASS model picker lists, keeps unlisted names, survives refreshes and falls back to typing');
