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

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('browser-slope skipped: Playwright is not installed'); process.exit(0); }

// +30° about glTF Z tilts the top face (glTF +Y) towards -X: a 30° ramp.
const tilt = [0, 0, Math.sin(Math.PI / 12), Math.cos(Math.PI / 12)];
const model = glb([
  ['Ramp', [-2, -6, -.1], [2, -2, .1], { rotation: tilt }],
  ['Squeezed', [-2, 2, -.1], [2, 6, .1], { rotation: tilt, parentScale: [.5, 1, 1] }],
]);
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
  const boards = { activeBoard: 'slope', boards: [{ id: 'slope', title: 'Slope', recipe: 'location', stage: 'whitebox', brief: '', frames }] };
  const current = await (await fetch(`${origin}/api/workspace/boards`)).json();
  await fetch(`${origin}/api/workspace/boards`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: current.revision, data: boards }) });

  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 880 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?tab=board`);
  await page.waitForSelector('[data-map-board="slope"]', { state: 'attached' });
  await page.evaluate(() => document.querySelector('[data-map-board="slope"]').click());
  await page.click('[data-sb-card="ramps"] [data-sb-action="focus3d"]');
  await page.waitForFunction(() => /triangles/.test(document.querySelector('.f3-stats')?.textContent || ''));
  await page.keyboard.press('7');
  await page.keyboard.press('v');
  await page.selectOption('[data-f3-input="shading"]', 'slope');
  await page.waitForTimeout(300);
  const project = (point) => page.evaluate((p) => document.querySelector('.hoard-focus3d').focus3d.project(p), point);
  const shot = await page.screenshot({ path: process.env.HOARD_SHOT || join(workspace, 'slope.png') });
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
  const ramp = await colour(...await project([0, -4, 0]));
  const squeezed = await colour(...await project([0, 4, 0]));
  const green = ([r, g]) => g > r * 1.4, red = ([r, g]) => r > g * 1.4;
  assert.ok(green(ramp), `the 30° ramp is walkable: ${ramp}`);
  assert.ok(red(squeezed), `the squeezed ramp is 49° and not walkable: ${squeezed}`);
  assert.deepEqual(errors, []);
  console.log('PASS browser slope: walkable slope under non-uniform scale');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
