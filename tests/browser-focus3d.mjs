// Optional end-to-end check of 3D Focus in a real browser with WebGL.
// Needs Playwright with Chromium: NODE_PATH=<global node_modules> node tests/browser-focus3d.mjs
// It starts a private server on a temporary workspace and never touches your own workspace.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { glb } from './glb-fixture.mjs';
import {withGates} from './with-gates.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('browser-focus3d skipped: Playwright is not installed'); process.exit(0); }

const whitebox = glb([['Deck', [-3, -1, .35], [3, 1, .65]], ['Pillar', [-.3, -.3, -2.5], [.3, .3, .35]]]);
const build = glb([['Deck', [-3, -1.25, .35], [3, 1.25, .65]], ['Pillar', [1.7, -.3, -2.5], [2.3, .3, .35]]]);

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-focus3d-'));
const server = spawn('python3', ['server.py', '--demo', '--workspace', workspace, '--port', '0'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
try {
  const origin = await new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${text}`)), 20000);
    server.stdout.on('data', (data) => {
      text += data;
      const match = text.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
    server.on('exit', (code) => reject(new Error(`Server exited ${code}: ${text}`)));
  });
  const upload = async (name, bytes) => (await (await fetch(`${origin}/api/upload?name=${name}`, { method: 'POST', body: bytes })).json()).url;
  const [whiteURL, buildURL] = [await upload('whitebox.glb', whitebox), await upload('build.glb', build)];
  const frame = (cards = []) => ({ question: '', cards, pick: null, evidence: {}, approvals: [], approvalId: null });
  const card = (id, caption, url) => ({ id, kind: 'draft', x: 20, y: 10, w: 400, h: 225, caption, revisionId: `${id}-1`, revisions: [{ id: `${id}-1`, title: caption, url, kind: 'Draft' }] });
  const frames = Object.fromEntries(['concept', 'whitebox', 'build', 'surface', 'game', 'review'].map((stage) => [stage, frame()]));
  frames.whitebox = frame([card('white', 'Bridge whitebox', whiteURL)]);
  frames.build = frame([card('build', 'Bridge build', buildURL)]);
  const boards = withGates({ activeBoard: 'e2e', boards: [{ id: 'e2e', title: 'E2E bridge', recipe: 'location', stage: 'whitebox', brief: '', frames }] });
  const current = await (await fetch(`${origin}/api/workspace/boards`)).json();
  const saved = await fetch(`${origin}/api/workspace/boards`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: current.revision, data: boards }) });
  assert.ok(saved.ok, 'board saved');

  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 880 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?tab=board`);
  await page.click('[data-map-board="e2e"]');
  await page.dblclick('[data-sb-card="white"] .sb-preview');
  await page.waitForSelector('.hoard-focus3d[open]');
  await page.waitForFunction(() => /triangles/.test(document.querySelector('.f3-stats')?.textContent || ''));
  const stats = await page.textContent('.f3-stats');
  assert.match(stats, /24 triangles · 2 objects/);
  assert.match(stats, /6 × 2 × 3\.15 m/);
  const focus = (body, arg) => page.evaluate(body, arg);

  // Keep the assembly in view and browse its individual parts. Typing never deletes geometry.
  assert.equal(await page.isVisible('.f3-view-settings'), false, 'the view settings start folded');
  const viewWidth = () => page.evaluate(() => document.querySelector('.f3-view').clientWidth);
  const selectWidth = await viewWidth();
  await page.keyboard.press('t');
  assert.equal(await viewWidth(), selectWidth, 'the view keeps its size between tools');
  await page.keyboard.press('v');
  await page.click('[data-f3-object="0"]');
  assert.equal(await page.textContent('.f3-part-name'), 'Deck');
  assert.equal(await page.isVisible('.f3-object'), false, 'the numbers start folded');
  await page.click('[data-f3-action="partNumbers"]');
  await page.fill('[data-f3-input="factor"]', '1500');
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  assert.equal(await page.locator('.f3-part-groups .f3-tile').count(), 2);
  await page.click('[data-f3-action="resizePart"]');
  assert.match(await page.textContent('.f3-object'), /9 × 3 × 0.45/);
  await page.click('[data-f3-object="1"]');
  await page.keyboard.press('Backspace');
  assert.equal(await page.locator('.f3-part-groups .f3-tile').count(), 1);
  await page.keyboard.press('Control+z');
  assert.equal(await page.getAttribute('[data-f3-object="1"]','aria-pressed'), 'true');
  await page.click('.f3-part-bar [data-f3-action="deletePart"]');
  assert.equal(await page.locator('.f3-part-groups .f3-tile').count(), 1);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert.equal(await page.textContent('.f3-stats'), stats);
  assert.equal(await focus(() => document.querySelector('.hoard-focus3d').focus3d.dirty), false);

  // Trackpad-sized events zoom quickly and symmetrically in both projections.
  const wheel = (deltaY, ctrlKey = false) => page.dispatchEvent('.f3-canvas', 'wheel', {deltaY, ctrlKey, clientX:450, clientY:390});
  const distance = () => focus(() => {
    const {position, target, orthoScale} = document.querySelector('.hoard-focus3d').focus3d.pose;
    return orthoScale || Math.hypot(...position.map((v,i)=>v-target[i]));
  });
  for (const pinch of [false, true]) {
    const initial = await distance();
    await wheel(-24, pinch);
    assert.ok(await distance() < initial * .91);
    await wheel(24, pinch);
    assert.ok(Math.abs(await distance() - initial) < .001);
    await page.keyboard.press('5');
  }
  await page.keyboard.press('l');
  await page.click('[data-light-action="add"]');
  await page.locator('[data-light="reflections"]').evaluate(field => {
    field.value = '1.2';
    for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, {bubbles:true}));
  });
  await page.waitForFunction(() => document.querySelector('.hoard-focus3d').focus3d.dirty);
  await page.click('[data-light-action="reset"]');
  assert.equal(await focus(() => document.querySelector('.hoard-focus3d').focus3d.dirty), false);

  // Front view, then measure the deck's front top edge corner to corner: vertices snap, so it is exact.
  await page.keyboard.press('1');
  await page.keyboard.press('t');
  // Click just inside each corner; the point snaps to the corner vertex.
  for (const [point, inward] of [[[-3, -1, .65], 4], [[3, -1, .65], -4]]) {
    const [x, y] = await focus((p) => document.querySelector('.hoard-focus3d').focus3d.project(p), point);
    await page.mouse.move(x + inward, y + 4);
    await page.mouse.click(x + inward, y + 4);
  }
  const [measure] = await focus(() => document.querySelector('.hoard-focus3d').focus3d.measurements);
  assert.ok(Math.abs(measure.distance - 6) < 1e-4, `measured ${measure.distance}`);
  assert.ok(measure.vertical < 1e-4);

  // Select the pillar.
  await page.keyboard.press('v');
  const [px, py] = await focus(() => document.querySelector('.hoard-focus3d').focus3d.project([0, -.3, -1]));
  await page.mouse.click(px, py);
  assert.equal(await focus(() => document.querySelector('.hoard-focus3d').focus3d.selected), 'Pillar');

  assert.ok(await focus(() => {
    const row = document.querySelector('[data-f3-object="1"]').getBoundingClientRect();
    const strip = document.querySelector('.f3-part-groups').getBoundingClientRect();
    return row.left >= strip.left && row.right <= strip.right + 1 && row.top >= strip.top && row.bottom <= strip.bottom + 1;
  }));
  // Hide it from its own bar, then find it again by clicking the faint shape it leaves.
  await page.click('[data-f3-action="hidePart"]');
  assert.ok(await page.locator('[data-f3-object="1"].is-hidden').count());
  await page.mouse.click(110, 130);
  assert.equal(await page.isVisible('.f3-part-bar'), false, 'a click beside the model clears the selection');
  await page.mouse.click(px, py);
  assert.equal(await focus(() => document.querySelector('.hoard-focus3d').focus3d.selected), 'Pillar', 'a hidden part can still be clicked');
  await page.click('[data-f3-action="hidePart"]');
  assert.equal(await page.locator('.f3-tile.is-hidden').count(), 0);
  await page.click('[data-f3-action="onlyPart"]');
  assert.equal(await page.getAttribute('[data-f3-object="0"]', 'aria-label'), 'Deck, hidden');
  await page.click('[data-f3-action="onlyPart"]');
  // A note from the bar lands on the part and opens for typing.
  await page.click('[data-f3-action="notePart"]');
  assert.equal(await focus(() => document.querySelector('.hoard-focus3d').focus3d.review.pins[0].object), 'Pillar');
  assert.ok(await focus(() => document.activeElement.matches('[data-f3-pin-text="0"]')));
  await focus(() => document.querySelector('.f3-stage').focus());
  await page.keyboard.press('Control+z');
  await page.keyboard.press('v');
  await page.click('[data-f3-object="0"]', {modifiers:['Meta']});
  assert.equal(await focus(() => document.querySelector('.hoard-focus3d').focus3d.selectedParts.length), 2);
  assert.ok(await page.isDisabled('.f3-part-bar .f3-delete'), 'cannot remove every part');
  await page.fill('[data-f3-input="factor"]', '200');
  await page.click('[data-f3-action="resizePart"]');
  assert.match(await page.textContent('.f3-stats'), /12 × 4 × 6\.3 m/);
  await page.keyboard.press('Control+z');
  await page.click('[data-f3-object="0"]', {modifiers:['ControlOrMeta']});
  assert.equal(await focus(() => document.querySelector('.hoard-focus3d').focus3d.selected), 'Pillar');

  // Save the front view as a board camera: Blender's front view is at -Y with rotation (90°, 0°, 0°).
  await page.keyboard.press('c');
  await page.click('[data-f3-action="saveCamera"]');
  await page.fill('[data-f3-input="cameraName"]', 'Front check');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  const stored = (await (await fetch(`${origin}/api/workspace/boards`)).json()).data.boards[0].cameras;
  assert.equal(stored.length, 1);
  assert.equal(stored[0].name, 'Front check');
  assert.equal(stored[0].projection, 'orthographic');
  assert.ok(stored[0].position[1] < 0, 'front cameras sit at -Y');
  stored[0].euler.forEach((value, i) => assert.ok(Math.abs(value - [90, 0, 0][i]) < .01, `euler ${stored[0].euler}`));

  // Spatial review (1.18): move and turn the pillar by typing, pin a note, draw, mask, undo and redo.
  const api = (body, arg) => page.evaluate(`(${body})(document.querySelector('.hoard-focus3d').focus3d, ${JSON.stringify(arg ?? null)})`);
  await page.keyboard.press('g');
  assert.ok(await api((f) => f.selectObject('Pillar')));
  const near = (a, b) => assert.ok(a.every((value, i) => Math.abs(value - b[i]) < .01), `${a} is not ${b}`);
  const type = async (kind, axis, value) => { await page.fill(`[data-f3-tf="${kind}"][data-axis="${axis}"]`, value); await page.keyboard.press('Enter'); };
  assert.equal(await page.isVisible('[data-f3-tf="location"][data-axis="0"]'), true);
  assert.equal(await page.isVisible('[data-f3-tf="rotation"][data-axis="0"]'), false, 'only the numbers of the active tool show');
  near(await api((f) => f.handle), [0, 0, 0]);  // the pillar holds its own origin
  assert.equal(await page.isVisible('[data-f3-action="resetObject"]'), false);
  await type('location', 0, '2');
  await page.click('[data-f3-tool="rotate"]');
  await type('rotation', 2, '30');
  let review = await api((f) => f.review);
  assert.equal(review.transforms.length, 1);
  assert.equal(review.transforms[0].object, 'Pillar');
  assert.deepEqual(review.transforms[0].proposed.location, [2, 0, 0]);
  assert.ok(Math.abs(review.transforms[0].proposed.euler[2] - 30) < .01, `euler ${review.transforms[0].proposed.euler}`);
  assert.match(await page.getAttribute('.f3-tile.is-changed', 'data-f3-tip'), /Pillar · moved \+2 m along X; rotated \+30° about Z/);
  // The deck's origin lies outside it, so the handle sits at its centre. A turn keeps that centre and moves the origin.
  await page.evaluate(() => document.querySelector('.f3-stage').focus());
  await api((f) => f.selectObject('Deck'));
  near(await api((f) => f.handle), [0, 0, .5]);
  await type('rotation', 0, '90');
  near(await api((f) => f.handle), [0, 0, .5]);
  near((await api((f) => f.review)).transforms.find(({ object }) => object === 'Deck').proposed.location, [0, .5, .5]);
  assert.equal(await page.textContent('.f3-change'), 'rotated +90° about X', 'turning a part in place is not a move');
  // Only the changed parts, then put one back.
  assert.equal(await page.isVisible('[data-f3-action="resetAll"]'), false);
  await page.click('[data-f3-action="changed"]');
  assert.equal(await page.locator('.f3-part-groups .f3-tile').count(), 2);
  assert.equal(await page.isVisible('[data-f3-action="resetAll"]'), true);
  await page.click('[data-f3-action="resetObject"]');
  assert.equal(await page.locator('.f3-part-groups .f3-tile').count(), 1);
  await page.click('[data-f3-action="changed"]');
  // Drag the up arrow with snap on: the change shows at the handle, the bar steps aside, and it is one undo step.
  await page.click('[data-f3-tool="move"]');
  await page.click('[data-f3-action="snap"]');
  assert.equal(await page.getAttribute('[data-f3-action="snap"]', 'aria-pressed'), 'true');
  const [hx, hy] = await api((f) => f.project(f.handle));
  await page.mouse.move(hx, hy - 60);
  await page.mouse.down();
  await page.mouse.move(hx, hy - 100, { steps: 5 });
  assert.match(await page.textContent('.f3-tip'), /^moved \+[\d.]+ c?m along Z$/);
  assert.equal(await page.isVisible('.f3-part-bar'), false);
  await page.mouse.up();
  await page.waitForSelector('.f3-part-bar');
  const lifted = (await api((f) => f.review)).transforms.find(({ object }) => object === 'Deck').proposed.location[2];
  assert.ok(lifted > .05 && Math.abs(lifted * 10 - Math.round(lifted * 10)) < 1e-6, `snapped to 0.1 m: ${lifted}`);
  await page.keyboard.press('Control+z');
  assert.equal((await api((f) => f.review)).transforms.length, 1);
  await page.click('[data-f3-action="snap"]');
  // The other tools keep their sidebar, and the view keeps its size.
  assert.equal(await viewWidth(), selectWidth);
  await page.keyboard.press('t');
  assert.deepEqual([await page.isVisible('.f3-tool-options'), await page.isVisible('.f3-parts'), await page.isVisible('.f3-part-bar')], [false, false, false]);
  await page.evaluate(() => document.querySelector('.f3-stage').focus());
  await page.keyboard.press('p');
  const [nx, ny] = await api((f, p) => f.project(p), [-1.5, -1, .5]);
  await page.mouse.click(nx, ny);
  await page.fill('[data-f3-pin-text="0"]', 'Widen the deck here');
  await page.evaluate(() => { document.querySelector('[data-f3-pin-text="0"]').blur(); document.querySelector('.f3-stage').focus(); });
  await page.keyboard.press('d');
  const [ax, ay] = await api((f, p) => f.project(p), [-2.5, -1, .5]);
  const [bx, by] = await api((f, p) => f.project(p), [-.8, -1, .5]);
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(ax + (bx - ax) * i / 12, ay + Math.sin(i / 2) * 10);
  await page.mouse.up();
  await page.keyboard.press('m');
  const [mx, my] = await api((f, p) => f.project(p), [2.5, -1, .5]);
  await page.mouse.move(mx, my);
  await page.mouse.down();
  await page.mouse.move(mx + 30, my, { steps: 4 });
  await page.mouse.up();
  review = await api((f) => f.review);
  assert.equal(review.pins.length, 1);
  assert.equal(review.pins[0].object, 'Deck');
  assert.equal(review.pins[0].text, 'Widen the deck here');
  assert.ok(Math.abs(review.pins[0].point[1] + 1) < 1e-3, `the note sits on the deck front: ${review.pins[0].point}`);
  assert.equal(review.strokes.length, 1);
  assert.ok(review.strokes[0].points.length > 5);
  assert.deepEqual(review.strokes[0].objects, ['Deck']);
  assert.equal(review.masks.length, 1);
  assert.ok(review.masks[0].radius > .1, `radius ${review.masks[0].radius}`);
  assert.equal(review.measurements.length, 1, 'measurements are part of the review');
  await page.keyboard.press('Control+z');
  assert.equal((await api((f) => f.review)).masks.length, 0, 'undo removes the mask');
  await page.keyboard.press('Control+Shift+z');
  assert.equal((await api((f) => f.review)).masks.length, 1, 'redo restores it');
  // Closing with unsaved changes asks first.
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('.f3-confirm'), true);
  await page.click('[data-f3-action="keepEditing"]');
  await page.screenshot({ path: process.env.HOARD_SHOT || join(workspace, 'review.png') });
  await page.click('[data-f3-action="save"]');
  await page.waitForFunction(() => /Saved as a new draft/.test(document.querySelector('.f3-status').textContent));
  await page.waitForTimeout(600);
  const white = (await (await fetch(`${origin}/api/workspace/boards`)).json()).data.boards[0].frames.whitebox.cards[0];
  assert.equal(white.revisions.length, 2);
  const draft = white.revisions[1];
  assert.equal(white.revisionId, draft.id);
  assert.equal(draft.parent, 'white-1');
  assert.equal(draft.url, whiteURL, 'the model file is unchanged');
  assert.equal(white.revisions[0].spatial3d, undefined);
  assert.equal(draft.spatial3d.transforms[0].node, 1, 'objects are identified by glTF node');
  assert.equal(draft.spatial3d.camera.projection, 'orthographic');
  assert.match(draft.spatial3d.view, /^\/drafts\/[0-9a-f]{64}\.png$/);
  const view = await fetch(`${origin}${draft.spatial3d.view}`);
  assert.equal(view.headers.get('content-type'), 'image/png');
  assert.ok((await view.arrayBuffer()).byteLength > 5000, 'the annotated view is a real image');
  assert.equal(await api((f) => f.dirty), false);
  await page.evaluate(() => document.querySelector('.f3-stage').focus());

  // A narrow window hides the settings. Tools that start from them open them.
  await page.setViewportSize({ width: 740, height: 800 });
  for (const tool of ['section', 'lighting', 'camera', 'compare']) {
    await page.click(`[data-f3-tool="${tool}"]`);
    assert.ok(await page.isVisible(`[data-panel="${tool}"]`), `${tool} shows its settings`);
    await page.click('[data-f3-action="side"]');
  }
  await page.setViewportSize({ width: 1400, height: 880 });
  await page.evaluate(() => document.querySelector('.f3-stage').focus());

  // Compare with the build draft in every mode.
  await page.keyboard.press('k');
  const option = await page.$eval('[data-f3-input="compare"]', (select) => [...select.options].find((o) => /Bridge build/.test(o.textContent)).value);
  await page.selectOption('[data-f3-input="compare"]', option);
  await page.waitForFunction(() => /Comparing with/.test(document.querySelector('.f3-status').textContent));
  for (const mode of ['side', 'overlay', 'difference', 'ab', 'slider']) await page.click(`[data-f3-mode="${mode}"]`);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.hoard-focus3d'));
  assert.ok(await page.$('[data-sb-card="white"]'), 'back on the board');
  assert.deepEqual(errors, []);
  console.log('browser-focus3d ok');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
