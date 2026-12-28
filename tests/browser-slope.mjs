// Optional end-to-end check of the walkable-slope shading in a real browser (1.17.3): a 30° ramp is walkable, the
// same ramp under a parent squeezed to half width along X is 49° and is not. Normals need the inverse transpose.
// Needs Playwright with Chromium: NODE_PATH=<global node_modules> node tests/browser-slope.mjs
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
try { ({ chromium } = require('playwright')); } catch { console.log('browser-slope skipped: Playwright is not installed'); process.exit(0); }

// +θ about glTF Z tilts the top face (glTF +Y) towards -X: a θ ramp. Each ramp is a 4 × 3 m slab along Hoard Y.
const tilt = (degrees) => [0, 0, Math.sin(degrees * Math.PI / 360), Math.cos(degrees * Math.PI / 360)];
const ramps = [
  // [name, degrees, extra options, walkable at the 44° default]
  ['Ramp30', 30, {}, true],
  ['Squeezed30', 30, { parentScale: [.5, 1, 1] }, false],  // tan 30° / 0.5: 49.1°
  ['Ramp40', 40, {}, true],
  ['Ramp48', 48, {}, false],
  ['Stretched50', 50, { parentScale: [2, 1, 1] }, true],     // tan 50° / 2: 30.8°
  ['SmoothLies', 30, { parentScale: [.5, 1, 1], normal: [0, 1, 0] }, false],  // normals claim flat; the geometry is 49°
];
const model = glb(ramps.map(([name, degrees, options], i) => [name, [-2, i * 5 - 14, -.1], [2, i * 5 - 11, .1], { rotation: tilt(degrees), ...options }]));
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-slope-'));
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
  const url = (await (await fetch(`${origin}/api/upload?name=ramps.glb`, { method: 'POST', body: model })).json()).url;
  const frame = (cards = []) => ({ question: '', cards, pick: null, evidence: {}, approvals: [], approvalId: null });
  const frames = Object.fromEntries(['concept', 'whitebox', 'build', 'surface', 'game', 'review'].map((stage) => [stage, frame()]));
  frames.whitebox = frame([{ id: 'ramps', kind: 'draft', x: 20, y: 10, w: 400, h: 225, caption: 'Ramps', revisionId: 'r-1', revisions: [{ id: 'r-1', title: 'Ramps', url, kind: 'Draft' }] }]);
  const boards = withGates({ activeBoard: 'slope', boards: [{ id: 'slope', title: 'Slope', recipe: 'location', stage: 'whitebox', brief: '', frames }] });
  const current = await (await fetch(`${origin}/api/workspace/boards`)).json();
  await fetch(`${origin}/api/workspace/boards`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: current.revision, data: boards }) });

  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 880 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?tab=board`);
  await page.waitForSelector('[data-map-board="slope"]', { state: 'attached' });
  await page.evaluate(() => document.querySelector('[data-map-board="slope"]').click());
  await page.dblclick('[data-sb-card="ramps"] .sb-preview');
  await page.waitForFunction(() => /triangles/.test(document.querySelector('.f3-stats')?.textContent || ''));
  await page.click('[data-f3-action="side"]');
  await page.selectOption('[data-f3-input="shading"]', 'slope');
  await page.click('[data-f3-action="side"]');
  const project = (point) => page.evaluate((p) => document.querySelector('.hoard-focus3d').focus3d.project(p), point);
  const green = ([r, g]) => g > r * 1.4, red = ([r, g]) => r > g * 1.4;
  // The same answer from straight above and from the default perspective view.
  await page.click('[data-f3-view="top"]');
  const box = await page.$eval('.f3-stage canvas', (c) => c.getBoundingClientRect().toJSON());
  for (const view of ['top', 'top-perspective', 'oblique']) {
    if (view === 'top-perspective') await page.keyboard.press('5');
    if (view === 'oblique') {
      // Orbit about 25° away from straight down.
      await page.mouse.move(box.left + box.width * .8, box.top + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.left + box.width * .8 + 60, box.top + box.height / 2 + 90, { steps: 6 });
      await page.mouse.up();
    }
    await page.waitForTimeout(300);
    const shot = await page.screenshot({ path: process.env.HOARD_SHOT ? `${process.env.HOARD_SHOT}-${view}.png` : join(workspace, `${view}.png`) });
    // Read pixels in the page instead of decoding the PNG here.
    const colour = (x, y) => page.evaluate(async ({ x, y, data }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return [...context.getImageData(Math.round(x), Math.round(y), 1, 1).data].slice(0, 3);
    }, { x, y, data: shot.toString('base64') });
    for (const [i, [name, , , walkable]] of ramps.entries()) {
      // The slab's middle, slightly above the pivot so the top face is hit.
      const seen = await colour(...await project([0, i * 5 - 12.5, .1]));
      assert.ok(walkable ? green(seen) : red(seen), `${view}: ${name} should be ${walkable ? 'walkable' : 'too steep'}: ${seen}`);
    }
  }
  assert.match(await page.textContent('[data-f3-input="shading"]'), /geometry estimate/);
  assert.deepEqual(errors, []);
  console.log('PASS browser slope: walkable slope under non-uniform scale');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
