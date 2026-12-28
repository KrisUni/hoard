// Optional end-to-end check of object and phase alternatives (Canvas 1.19) in a real browser.
// Needs Playwright with Chromium: NODE_PATH=<global node_modules> node tests/browser-alternatives.mjs [screenshot-dir]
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
try { ({ chromium } = require('playwright')); } catch { console.log('browser-alternatives skipped: Playwright is not installed'); process.exit(0); }

const shots = process.argv[2];
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-alternatives-'));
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
  const frame = (cards = []) => ({ question: 'Which crossing reads best?', cards, pick: null, evidence: {}, approvals: [], approvalId: null });
  const card = (id, caption, image, x) => ({ id, kind: 'draft', x, y: 10, w: 300, h: 190, caption, revisionId: `${id}-1`,
    revisions: [{ id: `${id}-1`, title: caption, url: `/storyboard-art/${image}`, kind: 'Concept art' }] });
  const frames = Object.fromEntries(['concept', 'whitebox', 'build', 'surface', 'game', 'review'].map((stage) => [stage, frame()]));
  frames.concept = frame([card('bridge', 'Bridge', 'concept.jpg', 20), card('pillar', 'Pillar', 'palette.jpg', 360)]);
  frames.concept.pick = 'bridge';
  const boards = withGates({ activeBoard: 'e2e', boards: [{ id: 'e2e', title: 'E2E crossing', recipe: 'location', stage: 'concept', brief: '', frames }] });
  const api = async (path, body) => (await fetch(`${origin}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)).json();
  const current = await api('/api/workspace/boards');
  await api('/api/workspace/boards', { revision: current.revision, data: boards });
  const stored = async () => (await api('/api/workspace/boards')).data.boards[0].frames.concept;

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 820 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?tab=board`);
  await page.click('[data-map-board="e2e"]');
  await page.click('[data-sb-card="pillar"] .sb-card-name');

  // Ctrl+D, name the alternative, Enter creates it (Duplicate needs its own click).
  await page.keyboard.press('Control+d');
  await page.waitForSelector('dialog[open] [name=name]');
  await page.fill('dialog [name=name]', 'Ancient stone');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.sb-lane:not(.is-main)');
  await page.waitForTimeout(700);
  let concept = await stored();
  assert.equal(concept.branches?.[0]?.name, 'Ancient stone');
  const alt = concept.cards.find((entry) => entry.alternativeOf === 'pillar');
  assert.ok(alt, 'alternative saved');
  assert.equal(concept.pick, 'bridge');
  await page.click('[data-sb-action="fit"]');
  await page.waitForTimeout(400);
  // The lane sits right of the main direction and its header is on screen.
  const [main, lane] = await page.$$eval('.sb-lane', (nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  assert.ok(lane.left > main.right, 'alternatives expand horizontally');
  assert.ok(Math.abs(lane.top - main.top) < 2, 'lanes share the phase top');
  if (shots) await page.screenshot({ path: join(shots, 'alternatives-lanes.png') });

  // The registry shares the identity and names the branch.
  const { assets } = await api('/api/assets');
  const pillar = assets.find((asset) => asset.name === 'Pillar');
  const detail = await api(`/api/assets/${pillar.id}`);
  assert.deepEqual(detail.placements.map((p) => p.branch).sort(), ['A · Ancient stone', 'Main']);
  assert.equal(assets.filter((asset) => asset.name === 'Pillar').length, 1);

  // Collapse into a stack, then expand it.
  await page.hover(`.sb-lane-header[data-branch-id="${concept.branches[0].id}"]`);
  await page.click(`[data-sb-action="lane-collapse"][data-sb-value="${concept.branches[0].id}"]`);
  await page.waitForSelector('.sb-stack');
  assert.equal(await page.$(`[data-sb-card="${alt.id}"]`), null);
  if (shots) await page.screenshot({ path: join(shots, 'alternatives-stack.png') });
  await page.click('.sb-stack');
  await page.waitForSelector(`[data-sb-card="${alt.id}"]`);

  // Make it the main direction: the pick is unchanged.
  await page.hover(`.sb-lane-header[data-branch-id="${concept.branches[0].id}"]`);
  await page.click(`[data-sb-action="lane-main"][data-sb-value="${concept.branches[0].id}"]`);
  await page.waitForSelector('[data-sb-make-main]');
  await page.click('dialog[open] button[type=submit]');
  await page.waitForTimeout(700);
  concept = await stored();
  assert.equal(concept.mainName, 'Ancient stone');
  assert.equal(concept.pick, 'bridge');
  assert.equal(await page.textContent('.sb-lane.is-main .sb-lane-name'), 'Ancient stone');
  if (shots) await page.screenshot({ path: join(shots, 'alternatives-main.png') });
  assert.deepEqual(errors, []);
  console.log('PASS browser alternatives: Ctrl+D, lanes, registry branch names, stack, make main');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
