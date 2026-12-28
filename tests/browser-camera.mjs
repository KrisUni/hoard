// Optional end-to-end check of board scrolling and zoom in a real browser (stabilization of 1.19).
// Needs Playwright with Chromium: NODE_PATH=<global node_modules> node tests/browser-camera.mjs
// It starts a private server on a temporary workspace and never touches your own workspace.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {withGates} from './with-gates.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('browser-camera skipped: Playwright is not installed'); process.exit(0); }

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-camera-'));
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
  const frame = (cards = []) => ({ question: '', cards, pick: null, evidence: {}, approvals: [], approvalId: null });
  const card = (id, x, y) => ({ id, kind: 'draft', x, y, w: 300, h: 190, caption: id, revisionId: `${id}-1`,
    revisions: [{ id: `${id}-1`, title: id, url: '/storyboard-art/concept.jpg', kind: 'Concept art' }] });
  const frames = Object.fromEntries(['concept', 'whitebox', 'build', 'surface', 'game', 'review'].map((stage) => [stage, frame()]));
  frames.concept = frame([card('a', 20, 10), card('b', 360, 10), card('c', 700, 10)]);
  // A board from before each board had one camera: it has one on the phase only.
  const older = structuredClone(frames);
  older.concept.viewport = { x: 90, y: -12, z: .7 };
  const boards = withGates({ activeBoard: 'cam', boards: [{ id: 'cam', title: 'Camera', recipe: 'location', stage: 'concept', brief: '', frames },
    { id: 'older', title: 'Older', recipe: 'location', stage: 'concept', brief: '', frames: older }] });
  const api = async (path, body) => (await fetch(`${origin}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)).json();
  const current = await api('/api/workspace/boards');
  await api('/api/workspace/boards', { revision: current.revision, data: boards });

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 820 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?tab=board`);
  await page.click('[data-map-board="cam"]');
  await page.waitForSelector('.sb-world[data-camera]', { state: 'attached' });
  await page.waitForTimeout(300);
  const camera = async () => (await page.getAttribute('.sb-world', 'data-camera')).split(',').map(Number);
  // Synthetic trackpad events, 16 ms apart like a real gesture (pixel deltas, deltaMode 0).
  const wheel = (events, extra = {}) => page.evaluate(async ({ events, extra }) => {
    const target = document.querySelector('.sb-viewport');
    const rect = target.getBoundingClientRect();
    for (const [deltaX, deltaY] of events) {
      target.dispatchEvent(new WheelEvent('wheel', { deltaX, deltaY, deltaMode: 0, bubbles: true, cancelable: true,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, ...extra }));
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  }, { events, extra });
  const settle = () => page.waitForTimeout(400);

  // Pan into the middle of the board first so vertical scrolling has room both ways.
  await wheel([[0, 200]]);
  await settle();
  // 1. Two-finger scroll down with a small leftward drift: x must not move.
  let [x0, y0] = await camera();
  await wheel([[-1, 4], [-2, 9], [-3, 14], [-2, 12], [-2, 8], [-1, 3], [-1, 2], [-1, 1]]);
  await settle();
  let [x1, y1] = await camera();
  assert.equal(x1, x0, `scrolling down drifted sideways: ${x0} -> ${x1}`);
  assert.ok(y1 < y0, 'scrolling down moved the view');

  // 2. A deliberate diagonal pan after a pause still moves both axes.
  await page.waitForTimeout(300);
  [x0, y0] = await camera();
  await wheel([[-8, 9], [-10, 11], [-12, 10]]);
  await settle();
  [x1, y1] = await camera();
  assert.ok(x1 > x0 && y1 < y0, `diagonal pan: ${x0},${y0} -> ${x1},${y1}`);

  // 3. A horizontal pan after a pause.
  await page.waitForTimeout(300);
  [x0, y0] = await camera();
  await wheel([[12, 1], [14, -1], [10, 2]]);
  await settle();
  [x1, y1] = await camera();
  assert.ok(x1 < x0 && y1 === y0, `horizontal pan: ${x0},${y0} -> ${x1},${y1}`);

  // 4. Pinch (Ctrl + small deltas): ten events of -3 zoom in by at least 30% and stay smooth.
  let [, , z0] = await camera();
  const steps = [];
  for (let i = 0; i < 10; i++) {
    await wheel([[0, -3]], { ctrlKey: true });
    steps.push((await camera())[2]);
  }
  assert.ok(steps.at(-1) / z0 >= 1.3, `pinch zoom too slow: ${z0} -> ${steps.at(-1)}`);
  const ratios = steps.map((z, i) => z / (steps[i - 1] || z0));
  assert.ok(ratios.every((r) => r > 1 && r < 1.08), `pinch steps are small and even: ${ratios}`);
  // Pinching back out returns to the same zoom.
  await wheel(Array(10).fill([0, 3]), { ctrlKey: true });
  assert.ok(Math.abs((await camera())[2] - z0) < 1e-6, 'pinch out undoes pinch in');

  // 5. Buttons and keys: one step is 1.5x and animates to its target.
  [, , z0] = await camera();
  await page.click('[data-sb-action="zoom-in"]');
  await settle();
  let z1 = (await camera())[2];
  assert.ok(Math.abs(z1 / z0 - 1.5) < 1e-6, `zoom-in step ${z1 / z0}`);
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await settle();
  assert.ok(Math.abs((await camera())[2] / z1 - 1 / 2.25) < 1e-6, 'two quick key presses compound');

  // 6. Reduced motion: zoom applies at once.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  [, , z0] = await camera();
  await page.click('[data-sb-action="zoom-in"]');
  assert.ok(Math.abs((await camera())[2] / z0 - 1.5) < 1e-6, 'reduced motion jumps straight to the target');

  // 7. The camera comes back after another board and after a reload.
  await wheel([[14, 60]]);
  const left = await camera();
  const open = async (id) => {
    await page.click(`[data-map-board="${id}"]`);
    await page.waitForSelector(`.sb-viewport[data-board="${id}"] .sb-world[data-camera]`, { state: 'attached' });
    await settle();
  };
  await page.click('#tabbar [data-tab="board"]');
  await open('older');
  const [olderX, , olderZ] = await camera();
  assert.deepEqual([olderX, olderZ], [90, .7], 'the older phase camera is used');
  // It was measured inside its phase, so the card at y = 10 is drawn at -12 + 10 * .7.
  const cardTop = await page.evaluate(() => document.querySelector('[data-sb-card="a"]').getBoundingClientRect().top - document.querySelector('.sb-viewport').getBoundingClientRect().top);
  assert.ok(Math.abs(cardTop - (-12 + 10 * .7)) < 1, `older phase camera drew the card at ${cardTop}`);
  await page.click('#tabbar [data-tab="board"]');
  await open('cam');
  assert.deepEqual(await camera(), left, 'switching boards and back');
  await page.waitForFunction(() => document.querySelector('.sb-status')?.dataset.state === 'saved');
  await page.reload();
  await open('cam');
  assert.deepEqual(await camera(), left, 'after a reload');

  assert.deepEqual(errors, []);
  console.log('PASS browser camera: axis lock, diagonal and horizontal pans, pinch and button zoom, restored after a switch and a reload');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
