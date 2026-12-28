import assert from 'node:assert/strict';
import {appTitle} from '../web/version.js';
import {mountMap} from '../web/map.js';

const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window, document} = parseHTML('<html data-version="2.10"><body><main></main></body></html>');
globalThis.window = window;
globalThis.document = document;
Object.defineProperties(window.HTMLElement.prototype, {
  clientWidth: {get: () => 1280},
  clientHeight: {get: () => 650},
});
window.HTMLElement.prototype.getBoundingClientRect = () => ({left: 0, top: 0, width: 1280, height: 650});
const root = document.querySelector('main');
const q = (selector) => {
  const found = root.querySelector(selector);
  assert.ok(found, `Missing ${selector}`);
  return found;
};
const action = (name) => q(`[data-map-action="${name}"]`);
const cover = (id) => q(`[data-map-board="${id}"]`);
const dispatch = (node, type, fields) =>
  node.dispatchEvent(Object.assign(new window.Event(type, {bubbles: true, cancelable: true}), fields));
const gesture = (target, dx, dy) => {
  dispatch(target, 'pointerdown', {pointerId: 1, button: 0, clientX: 100, clientY: 100});
  dispatch(q('.hm-viewport'), 'pointermove', {pointerId: 1, button: 0, clientX: 100 + dx, clientY: 100 + dy});
  dispatch(q('.hm-viewport'), 'pointerup', {pointerId: 1, button: 0, clientX: 100 + dx, clientY: 100 + dy});
};
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[char]);
const east = {id: 'east', title: 'East approach', recipe: 'location', stage: 'whitebox', frames: {
  concept: {pick: 'tower', approvalId: 'approved', approvals: [{id: 'approved'}], cards: [
    {id: 'first', revisions: [{id: 'first', url: '/causeway.jpg'}]},
    {id: 'tower', revisionId: 'current', revisions: [{id: 'old', url: '/old.jpg'}, {id: 'current', url: '/tower.jpg'}]},
  ]},
  whitebox: {pick:'w',cards:[{id:'w',revisionId:'v',revisions:[{id:'v'}]}]},
}};
const west = {id: 'west', title: 'West passage', recipe: 'location', stage: 'concept', frames: {}};
const stages = {concept: {label: 'Concept'}, whitebox: {label: 'Whitebox'}, build: {label: 'Build'}};
const recipes = {location: {label: 'Location or mesh', stages: ['concept', 'whitebox', 'build']}};
let saved;
let created = false;
const opened = [], renamed = [];
const mount = (boards, layout) => mountMap(root, {
  boards, layout, project: 'Archtree', stages, recipes, esc,
  preview: revision => revision ? `<img src="${esc(revision.url)}">` : '',
  stale: approval => approval.cardId === 'w',
  openBoard: (id, rect) => opened.push({id, rect}),
  newBoard: () => { created = true; },
  renameBoard: id => renamed.push(id),
  onChange: state => { saved = state; },
});

let dispose = mount([east]);
assert.equal(root.querySelectorAll('[data-map-board]').length, 1);
assert.equal(q('.hm-version').textContent, 'Hoard 2.10');
assert.equal(appTitle('Hoard'), 'Hoard 2.10');
assert.equal(appTitle('Hoard demo'), 'Hoard 2.10');
assert.equal(appTitle('Archtree'), 'Archtree · Hoard 2.10');
assert.equal(root.querySelector('[data-map-action="select"], [data-map-action="pan"]'), null);
assert.equal(q('.hm-cover img').getAttribute('src'), '/tower.jpg');
assert.equal(root.querySelectorAll('.hm-folds i').length, 3);
assert.equal(q('.hm-pip-approved').title, 'Concept, picked');
assert.equal(q('.hm-pip-stale.is-current').title, 'Whitebox, current phase, newer input available');
assert.equal(action('link').disabled, true);
cover('east').click();
assert.equal(opened[0].id, 'east');
assert.equal(opened[0].rect.width, 1280);
const name = (id) => cover(id).querySelector('.hm-name strong');
name('east').click();
assert.deepEqual(renamed, ['east'], 'A click on the name renames');
assert.equal(opened.length, 1, 'and does not open the storyboard');
action('new').click();
assert.equal(created, true);

action('note').click();
const note = q('[data-map-note]');
assert.ok(saved.notes[0].x > saved.positions.east.x + 1080);
const textarea = q('[data-map-note-text]');
textarea.value = '\nUse the doorway <reference>';
dispatch(textarea, 'input');
gesture(q('[data-map-note-grip]'), 50, -20);
assert.equal(saved.notes[0].text, textarea.value);
assert.equal(saved.notes[0].x, Number.parseFloat(note.style.left));
assert.ok(saved.notes[0].x > 1080);
dispose();

const staleCamera = {...saved, camera: {x: 90000, y: 90000, z: 2}};
dispose = mount([east, west], staleCamera);
assert.ok(q('.hm-cover-empty'));
assert.equal(q('[data-map-note-text]').value, '\nUse the doorway <reference>');
assert.doesNotMatch(q('.hm-world').style.transform, /90000/);
action('search').click();
const input = q('.hm-search input');
input.value = 'not present';
dispatch(input, 'input');
assert.equal(q('.hm-search-results p').textContent, 'No matching storyboards.');
input.value = 'west';
dispatch(input, 'input');
assert.equal(root.querySelectorAll('[data-map-result]').length, 1);
dispatch(input, 'keydown', {key: 'Enter'});
assert.deepEqual(saved.positions.west, {x:0,y:176});
assert.equal(cover('west').style.left,cover('east').style.left);
assert.equal(q('.hm-search').hidden, true);
assert.ok(saved.camera.x < 0);

action('link').click();
cover('east').click();
assert.ok(cover('east').classList.contains('is-link-source'));
name('west').click();
assert.deepEqual(renamed, ['east'], 'While connecting, the name is part of the cover');
assert.deepEqual(saved.links, [{from: 'east', to: 'west'}]);
const previousPath = q('.hm-links path').getAttribute('d');
gesture(cover('west'), 74, -180);
assert.deepEqual(saved.positions.west,{x:0,y:0});
assert.deepEqual(saved.positions.east,{x:0,y:176});
assert.equal(cover('west').querySelector('.hm-sheet').textContent,'01');
assert.notEqual(q('.hm-links path').getAttribute('d'), previousPath);
dispatch(name('west'), 'click', {detail: 1});
assert.equal(opened.length, 1, 'Dragging a cover should not open it');
assert.deepEqual(renamed, ['east'], 'or rename it');

const source = structuredClone(saved);
dispose();
dispose = mount([east, west], source);
assert.equal(Number.parseFloat(cover('west').style.top), source.positions.west.y);
const zoom = q('output').textContent;
assert.equal(q('.hm-world').style.transform,
  `translate(${640 + source.camera.x}px, ${325 + source.camera.y}px) scale(${source.camera.z})`);
action('in').click();
assert.notEqual(q('output').textContent, zoom);
const position = Number.parseFloat(cover('east').style.left);
const previousCamera = q('.hm-world').style.transform;
gesture(q('.hm-viewport'), -40, 20);
assert.notEqual(q('.hm-world').style.transform, previousCamera);
const movedCamera = q('.hm-world').style.transform;
dispatch(q('.hm-viewport'), 'keydown', {code: 'Space', key: ' '});
gesture(cover('east'), -90, 60);
dispatch(window, 'keyup', {code: 'Space', key: ' '});
assert.equal(Number.parseFloat(cover('east').style.left), position);
assert.notEqual(q('.hm-world').style.transform, movedCamera);
q('.hm-unlink').click();
assert.deepEqual(saved.links, []);
q('[data-map-delete-note]').click();
assert.deepEqual(saved.notes, []);
action('fit').click();
assert.equal(saved.camera.z <= 1, true);
dispose();

dispose = mount([east,west], {positions:{east:{x:386,y:0},west:{x:0,y:0}},camera:{x:9000,y:4000,z:2}});
assert.equal(cover('east').style.top,'176px');
assert.equal(cover('west').style.top,'0px');
assert.doesNotMatch(q('.hm-world').style.transform,/9000/);
dispatch(cover('east'),'keydown',{key:'ArrowUp'});
assert.equal(cover('east').style.top,'0px');
assert.equal(cover('west').style.top,'176px');
dispose();

// Invisible walls at the top and on the left: whatever the zoom, no scroll, drag or key moves the storyboards out there.
const many = Array.from({length: 6}, (_, i) => ({...structuredClone(east), id: 'b' + i}));
const near = (actual, expected) => actual.forEach((n, i) => assert.ok(Math.abs(n - expected[i]) < .01, `${actual} instead of ${expected}`));
const shown = () => q('.hm-world').style.transform.match(/-?[\d.]+(?:e-?\d+)?/g).map(Number);
const wheel = (props) => dispatch(q('.hm-viewport'), 'wheel', {deltaX: 0, deltaY: 0, clientX: 300, clientY: 200, ...props});
dispose = mount(many);
for (const pinch of [0, 300, -500, -400]) {
  wheel({ctrlKey: true, deltaY: pinch});
  wheel({deltaY: -9000});
  wheel({deltaX: 9000});
  gesture(q('.hm-viewport'), -900, 900);
  const [x, y, z] = shown();
  const spare = 1280 - 1080 * z;
  assert.ok(y >= 0 && y <= Math.max(57, (650 - 996 * z) / 2) + .01, `top at ${z}: ${y}`);
  if (spare >= 0) assert.ok(x >= 0, `left at ${z}: ${x}`);
  else assert.ok(1080 * z + x >= 1280 - 26.01, `right side in view at ${z}: ${x}`);
}
// A pinch at the walls moves in small steps.
let before = shown();
for (const deltaY of [...Array(80).fill(12), ...Array(80).fill(-12)]) {
  wheel({ctrlKey: true, deltaY});
  const now = shown();
  for (const axis of [0, 1]) assert.ok(Math.abs(now[axis] - before[axis]) <= 1080 * Math.abs(now[2] - before[2]) * 1.5 + 1, `no jump: ${before} to ${now}`);
  before = now;
}
// A view kept in a larger window, or lost above the storyboards before there was a wall, opens inside the walls.
dispose();
dispose = mount(many, {...saved, camera: {x: -900, y: 500, z: .5}});
near(shown(), [26, 76, .5]);
// Down and right stay open.
wheel({deltaY: 9000});
assert.ok(shown()[1] < -8000);
wheel({deltaX: -9000});
assert.ok(shown()[0] > 8000);
dispose();

dispose = mount([]);
assert.equal(q('.hm-empty h2').textContent, 'Create a storyboard');
assert.equal(action('search').disabled, true);
dispose();
console.log('Storyboard map covers, search, positioning, notes, links and camera passed');
