// Canvas 1.22 in a real browser: pair the Blender extension in Connections, let "Blender" send a GLB and a camera
// with the pairing code (as extension/blender/client.py does), then add both on the board. Needs Playwright:
// NODE_PATH=<global node_modules> node tests/browser-blender.mjs [screenshot-dir]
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
try { ({ chromium } = require('playwright')); } catch { console.log('browser-blender skipped: Playwright is not installed'); process.exit(0); }

const shots = process.argv[2];
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-blender-'));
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
  const api = async (path, body, headers = {}) => {
    const response = await fetch(`${origin}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) } : { headers });
    return { status: response.status, body: await response.json() };
  };
  const model = glb([['Deck', [-3, -1, 0], [3, 1, 0.3]], ['Pillar', [-0.3, -0.3, -2], [0.3, 0.3, 0]]]);
  const upload = await (await fetch(`${origin}/api/upload?name=bridge.glb`, { method: 'POST', body: model })).json();
  const rev = (id) => ({ id, title: 'Bridge', url: upload.url, sha256: upload.sha256, kind: 'Blockout draft', created: '2026-12-01T10:00:00Z' });
  const frame = (cards = []) => ({ question: 'Does the layout work?', cards, pick: null, evidence: {}, approvals: [], approvalId: null });
  const frames = Object.fromEntries(['concept', 'whitebox', 'build', 'surface', 'game', 'review'].map((stage) => [stage, frame()]));
  frames.whitebox = frame([{ id: 'bridge', kind: 'draft', x: 20, y: 10, w: 300, h: 190, caption: 'Bridge', revisionId: 'b-1', revisions: [rev('b-1')] }]);
  Object.assign(frames.whitebox, { pick: 'bridge', approvalId: 'ok', approvals: [{ id: 'ok', cardId: 'bridge', revisionId: 'b-1', rationale: '', checks: {}, dependencies: [], created: 't0', snapshot: { caption: 'Bridge', revision: rev('b-1') } }] });
  const boards = withGates({ activeBoard: 'bl', boards: [{ id: 'bl', title: 'Blender crossing', recipe: 'location', stage: 'whitebox', brief: '', frames,
    cameras: [{ id: 'cam-1', name: 'Front', projection: 'perspective', position: [0, -10, 0], rotation: [0.707107, 0.707107, 0, 0], euler: [90, 0, 0], target: [0, 0, 0], lens: 50, sensor: 36, fov: 22.895, aspect: 1.777778, units: 'metres', axes: 'z-up', created: 'c0' }] }] });
  const current = await api('/api/workspace/boards');
  await api('/api/workspace/boards', { revision: current.body.revision, data: boards });
  const stored = async () => (await api('/api/workspace/boards')).body.data.boards[0];

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 880 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(`${origin}/?tab=board`);

  // Pair in Connections: the code names the port and a token.
  await page.click('#connectionsBtn');
  const blenderCard = page.locator('.connections-card', { has: page.locator('h4', { hasText: 'Blender' }) });
  await blenderCard.locator('[data-action="manual"]').click();
  await page.click('[data-confirm-action] .sb-primary');
  await blenderCard.locator('.connections-config textarea').waitFor();
  const code = await blenderCard.locator('.connections-config textarea').inputValue();
  assert.match(code, new RegExp(`^hoard:${new URL(origin).port}:[\\w-]{32,}$`));
  assert.equal(await blenderCard.locator('.connections-download').getAttribute('href'), '/api/blender/extension.zip');
  const token = code.split(':')[2];
  const asBlender = { 'X-Hoard-Token': token };

  // "Blender" reads where its file stands and sends a GLB and a moved camera for the card.
  const status = await api('/api/blender/assets', undefined, asBlender);
  assert.equal(status.status, 200);
  const place = status.body.assets[0].placements[0];
  assert.deepEqual([place.cardName, place.shownApproved], ['Bridge', true]);
  const sent = await api('/api/blender/send', { requestId: 'a'.repeat(32), board: 'bl', stage: 'whitebox', card: 'bridge', name: 'Bridge',
    data: Buffer.from(glb([['Deck', [-3, -1, 0], [3, 1, 0.5]]])).toString('base64'), file: '/home/you/east/Bridge.blend', objects: ['Deck'], scope: 'selection', blender: '5.2.6',
    applied: { format: 'hoard-applied-v1', board: 'bl', stage: 'whitebox', card: 'bridge', revision: 'b-1', version: 1, by: 'Sam',
      objects: [{ object: 'Deck', before: { location: [0, 0, 0], rotation: [1, 0, 0, 0], scale: [1, 1, 1] }, after: { location: [1, 0, 0], rotation: [1, 0, 0, 0], scale: [1, 1, 1] } }] },
    cameras: [{ ...boards.boards[0].cameras[0], position: [2, -10, 0] }] }, asBlender);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.match(await blenderCard.locator('.connections-status').textContent(), /Extension (live|paired)/);
  await page.click('.connections-close');

  // The board lists the send; nothing is on the board yet.
  await page.waitForSelector('[data-map-board="bl"]', { state: 'attached' });
  await page.evaluate(() => document.querySelector('[data-map-board="bl"]').click());
  await page.waitForSelector('[data-sb-card="bridge"]');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const head = '[data-sb-section="whitebox"] [data-sb-action="blender-sends"]';
  await page.waitForSelector(head);
  assert.equal((await page.textContent(head)).trim(), 'From Blender · 1');
  assert.equal((await stored()).frames.whitebox.cards[0].revisions.length, 1);
  await page.click(head);
  await page.waitForSelector('.sb-blender-send');
  assert.match(await page.textContent('.sb-blender-send'), /Bridge\.glb \(applied proposal v1 in Blender by Sam\) and 1 camera.*For Bridge · from Bridge\.blend/s);
  if (shots) await page.screenshot({ path: join(shots, 'blender-sends.png') });
  await page.click('[data-sb-action="blender-add"]');
  await page.click('[data-sb-action="blender-cameras"]');
  await page.waitForSelector(head, { state: 'detached' });
  for (let i = 0; i < 50; i++) {  // wait until both edits are saved
    const saved = await stored();
    if (saved.cameras[0].fromBlender && saved.frames.whitebox.cards[0].revisions.length === 2) break;
    await page.waitForTimeout(100);
  }
  const board = await stored();
  const card = board.frames.whitebox.cards[0];
  assert.equal(card.revisions.length, 2);
  assert.deepEqual([card.revisions[1].kind, card.revisions[1].blender.file, card.revisionId], ['Blender export', '/home/you/east/Bridge.blend', card.revisions[1].id]);
  assert.equal(board.frames.whitebox.approvalId, 'ok');
  assert.equal(board.frames.whitebox.approvals[0].revisionId, 'b-1', 'the approval stays on v1');
  assert.deepEqual([board.cameras.length, board.cameras[0].id, board.cameras[0].fromBlender], [1, 'cam-1', 'a'.repeat(32)]);

  // Details: the new revision is credited to Blender, not an agent.
  await page.click('[data-sb-card="bridge"] .sb-card-name');
  await page.click('.sb-work.is-active .sb-footer [data-sb-action="card"]');
  await page.waitForSelector('[data-sb-timeline]');
  const rows = await page.$$eval('[data-sb-timeline-row]', (list) => list.map((row) => row.textContent.replace(/\s+/g, ' ').trim()));
  assert.match(rows[0], /v2 · Bridge.*You.*Sent from Blender · Bridge\.blend.*Applied proposal v1 in Blender by Sam/);
  assert.deepEqual(card.revisions[1].blender.applied.objects, ['Deck'], 'the board keeps the summary; the job keeps the transforms');
  if (shots) await page.screenshot({ path: join(shots, 'blender-timeline.png') });

  // Unpair: the code stops working.
  await api('/api/connections/blender/unpair', {});
  assert.equal((await api('/api/blender/hello', undefined, asBlender)).status, 401);
  assert.deepEqual(errors, []);
  console.log('browser-blender ok');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
