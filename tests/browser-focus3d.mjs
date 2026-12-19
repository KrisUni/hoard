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

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('browser-focus3d skipped: Playwright is not installed'); process.exit(0); }

// A GLB of named boxes, given in Hoard's Z-up metres and written Y-up as glTF requires.
function glb(boxes) {
  const chunks = [], accessors = [], views = [], meshes = [], nodes = [];
  let offset = 0;
  const push = (array, target) => {
    const bytes = Buffer.from(array.buffer);
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target });
    chunks.push(bytes, Buffer.alloc((4 - bytes.length % 4) % 4));
    offset += bytes.length + (4 - bytes.length % 4) % 4;
    return views.length - 1;
  };
  for (const [name, min, max] of boxes) {
    const corners = [];
    for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) corners.push([x, z, -y]);
    const positions = new Float32Array(corners.flat());
    // Corner index = ix*4 + iy*2 + iz (Z-up). Twelve outward triangles.
    const faces = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
    const indices = new Uint16Array(faces.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]));
    const lo = [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i])));
    const hi = [0, 1, 2].map((i) => Math.max(...corners.map((c) => c[i])));
    accessors.push({ bufferView: push(positions, 34962), componentType: 5126, count: 8, type: 'VEC3', min: lo, max: hi });
    accessors.push({ bufferView: push(indices, 34963), componentType: 5123, count: indices.length, type: 'SCALAR' });
    meshes.push({ name, primitives: [{ attributes: { POSITION: accessors.length - 2 }, indices: accessors.length - 1 }] });
    nodes.push({ name, mesh: meshes.length - 1 });
  }
  const bin = Buffer.concat(chunks);
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes, meshes, accessors, bufferViews: views, buffers: [{ byteLength: bin.length }] }));
  const jsonPadded = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonPadded.length + 8 + bin.length, 8);
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32LE(data.length, 0); head.writeUInt32LE(type, 4); return Buffer.concat([head, data]); };
  return Buffer.concat([header, chunk(0x4e4f534a, jsonPadded), chunk(0x004e4942, bin)]);
}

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
  const boards = { activeBoard: 'e2e', boards: [{ id: 'e2e', title: 'E2E bridge', recipe: 'location', stage: 'whitebox', brief: '', frames }] };
  const current = await (await fetch(`${origin}/api/workspace/boards`)).json();
  const saved = await fetch(`${origin}/api/workspace/boards`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: current.revision, data: boards }) });
  assert.ok(saved.ok, 'board saved');

  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 880 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?tab=board`);
  await page.click('[data-map-board="e2e"]');
  await page.click('[data-sb-card="white"] [data-sb-action="focus3d"]');
  await page.waitForSelector('.hoard-focus3d[open]');
  await page.waitForFunction(() => /triangles/.test(document.querySelector('.f3-stats')?.textContent || ''));
  const stats = await page.textContent('.f3-stats');
  assert.match(stats, /24 triangles · 2 objects/);
  assert.match(stats, /6 × 2 × 3\.15 m/);
  const focus = (body, arg) => page.evaluate(body, arg);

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
  assert.equal(await page.isVisible('.f3-transform'), true);
  await page.fill('[data-f3-tf="location"][data-axis="0"]', '2');
  await page.keyboard.press('Enter');
  await page.fill('[data-f3-tf="rotation"][data-axis="2"]', '30');
  await page.keyboard.press('Enter');
  let review = await api((f) => f.review);
  assert.equal(review.transforms.length, 1);
  assert.equal(review.transforms[0].object, 'Pillar');
  assert.deepEqual(review.transforms[0].proposed.location, [2, 0, 0]);
  assert.ok(Math.abs(review.transforms[0].proposed.euler[2] - 30) < .01, `euler ${review.transforms[0].proposed.euler}`);
  assert.match(await page.textContent('.f3-changes'), /moved \+2 m along X; rotated \+30° about Z/);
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
