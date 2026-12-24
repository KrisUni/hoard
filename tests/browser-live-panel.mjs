// Optional check in a real browser that a running gate's row of buttons stays inside its gate, at every zoom (issue 70).
// Needs Playwright with Chromium: NODE_PATH=<global node_modules> node tests/browser-live-panel.mjs
// It starts a private server on a temporary workspace and never touches your own workspace. The run is made up.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as gates from '../web/gates.js';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('browser-live-panel skipped: Playwright is not installed'); process.exit(0); }

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-live-panel-'));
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
  const api = async (path, body) => (await fetch(`${origin}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)).json();

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 1300 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const job = { id: 'live', status: 'working', progress: { idle: 0, lines: [{ text: 'Writing build.py' }] } };
  await page.route('**/api/jobs', (route) => route.fulfill({ json: { jobs: [job] } }));
  await page.route('**/api/jobs/live', (route) => route.fulfill({ json: job }));

  const problems = [];
  for (const width of [1400, 390]) for (const height of [undefined, 370]) for (const z of [.3, .62, .85, .86, .88, 1, 1.25, 1.5, 2.5]) {
    await page.setViewportSize({ width, height: 1300 });
    const board = gates.install({ id: 'live', recipe: 'asset', title: 'Live', brief: '' }, gates.template('prop'));
    const stage = board.gates.findIndex((gate) => gate.id === 'geometry');
    Object.assign(board.frames.geometry, { height, run: { job: 'live', started: new Date().toISOString(), agentName: 'Claude Code on the work account · claude-opus-5-6 · Python script' } });
    Object.assign(board, { stage: 'geometry', viewport: { x: 0, y: -430 * stage * z, z } });
    const { revision } = await api('/api/workspace/boards');
    await api('/api/workspace/boards', { revision, data: { activeBoard: 'live', boards: [board] } });
    await page.goto(`${origin}/?tab=board`);
    await page.click('[data-map-board="live"]');
    await page.waitForSelector('[data-sb-section="geometry"] .sb-empty', { state: 'attached' });
    await page.waitForTimeout(100);
    const seen = await page.evaluate(() => {
      const gate = document.querySelector('[data-sb-section="geometry"]');
      const panel = gate.querySelector('.sb-empty'), box = panel.getBoundingClientRect();
      return {
        over: Math.round(box.bottom - gate.nextElementSibling.getBoundingClientRect().top),
        title: Math.round(panel.querySelector('h2').getBoundingClientRect().width),
        size: [Math.round(box.width), Math.round(box.height)],
        clickable: [...panel.querySelectorAll('.sb-btn')].filter((node) => { const r = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }).map((node) => node.textContent.trim()),
      };
    });
    const name = `${width} wide, ${Math.round(z * 100)}%, ${height || 430} high`;
    if (process.env.SHOTS) { await page.screenshot({ path: join(process.env.SHOTS, `${name.replace(/\W+/g, '-')}.png`) }); console.log(name, JSON.stringify(seen)); }
    // On a phone zoomed far out there is only room for the buttons.
    if (seen.over > 0 || (!seen.title && !(width === 390 && z < .62)) || seen.clickable.join() !== 'Watch,Cancel,Make another') problems.push(`${name}: ${JSON.stringify(seen)}`);
  }
  assert.deepEqual(problems, [], 'the row stays inside its gate and its buttons can be clicked');
  assert.deepEqual(errors, []);
  console.log('browser-live-panel ok');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
