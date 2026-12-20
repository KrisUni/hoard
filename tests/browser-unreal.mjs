// Canvas 1.24 in a real browser: pair the Unreal editor script in Connections, let "Unreal" send a level with an
// actor and a CineCamera (as extension/unreal/client.py does), add the camera in 3D Focus, read its Unreal values,
// and see where the asset is used in Library, Hoard assets. Needs Playwright:
// NODE_PATH=<global node_modules> node tests/browser-unreal.mjs [screenshot-dir]
// It starts a private server on a temporary workspace and never touches your own workspace.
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
try { ({ chromium } = require('playwright')); } catch { console.log('browser-unreal skipped: Playwright is not installed'); process.exit(0); }

const shots = process.argv[2];
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-unreal-'));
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
  frames.build = frame([{ id: 'bridge', kind: 'draft', x: 20, y: 10, w: 300, h: 190, caption: 'Bridge', revisionId: 'b-1', revisions: [rev('b-1')] }]);
  Object.assign(frames.build, { pick: 'bridge', approvalId: 'ok', approvals: [{ id: 'ok', cardId: 'bridge', revisionId: 'b-1', rationale: '', checks: {}, dependencies: [], created: 't0', snapshot: { caption: 'Bridge', revision: rev('b-1') } }] });
  const boards = { activeBoard: 'ue', boards: [{ id: 'ue', title: 'Harbor crossing', recipe: 'location', stage: 'build', brief: '', frames, cameras: [] }] };
  const current = await api('/api/workspace/boards');
  await api('/api/workspace/boards', { revision: current.body.revision, data: boards });
  const stored = async () => (await api('/api/workspace/boards')).body.data.boards[0];
  const asset = (await api('/api/assets')).body.assets.find((entry) => entry.name === 'Bridge').id;
  await api(`/api/assets/${asset}/representations`, { role: 'unreal', ref: { path: '/Game/Props/SM_Bridge' } });

  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 880 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(`${origin}/?tab=board`);

  // Pair in Connections; the download then carries the code.
  await page.click('#connectionsBtn');
  const card = page.locator('.connections-card', { has: page.locator('h4', { hasText: 'Unreal Engine' }) });
  assert.equal((await card.locator('[data-action="pair"]').textContent()).trim(), 'Pair editor script');
  await card.locator('[data-action="pair"]').click();
  await card.locator('.connections-config textarea').waitFor();
  const code = await card.locator('.connections-config textarea').inputValue();
  assert.match(code, new RegExp(`^hoard:${new URL(origin).port}:[\\w-]{32,}$`));
  assert.equal(await card.locator('.connections-download').getAttribute('href'), '/api/unreal/extension.zip');
  assert.match(await card.locator('.connections-download').textContent(), /with code/);
  const asUnreal = { 'X-Hoard-Token': code.split(':')[2] };

  // "Unreal" sends the open level: the bridge actor and a CineCamera looking along +Y, 10° down.
  const sent = await api('/api/unreal/level', { level: '/Game/Maps/Harbor.Harbor', project: 'Harbor', engine: '5.4.4', by: 'Sam',
    actors: [{ name: 'StaticMeshActor_3', label: 'Bridge_1', class: 'StaticMeshActor', assets: ['/Game/Props/SM_Bridge.SM_Bridge'], location: [100, -200, 50], rotation: [0, -90, 0], scale: [1, 1, 1] }],
    cameras: [{ name: 'CineCameraActor_1', label: 'Shot 010', location: [0, 1000, 170], rotation: [-10, -90, 0], focal: 35, sensor: [36, 20.25] }] }, asUnreal);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const status = await api('/api/unreal/status', { items: [{ path: '/Game/Props/SM_Bridge', actors: ['Bridge_1'] }] }, asUnreal);
  assert.equal(status.body.paths[0].assets[0].placements[0].shownApproved, true);
  await page.click('.connections-close');

  // 3D Focus offers the camera; nothing is on the board until Add.
  await page.click('[data-map-board="ue"]');
  await page.click('[data-sb-card="bridge"] [data-sb-action="focus3d"]');
  await page.waitForSelector('.hoard-focus3d[open]');
  await page.click('[data-f3-tool="camera"]');
  await page.waitForSelector('.f3-from-unreal:not([hidden]) [data-f3-unreal-add]');
  assert.match(await page.textContent('.f3-unreal-cameras'), /Shot 010.*Harbor · 35 mm · 16:9/s);
  assert.equal((await stored()).cameras.length, 0);
  await page.click('[data-f3-unreal-view]');
  assert.equal((await stored()).cameras.length, 0, 'looking through it adds nothing');
  if (shots) await page.screenshot({ path: join(shots, 'unreal-focus-cameras.png') });
  await page.click('[data-f3-unreal-add]');
  await page.waitForSelector('.f3-from-unreal', { state: 'hidden' });
  for (let i = 0; i < 50 && !(await stored()).cameras.length; i++) await page.waitForTimeout(100);
  const camera = (await stored()).cameras[0];
  assert.deepEqual([camera.name, camera.lens, camera.position, camera.euler, camera.fromUnreal.level], ['Shot 010', 35, [0, -10, 1.7], [80, 0, 0], '/Game/Maps/Harbor']);
  // Its values for Unreal come back as sent.
  await page.click('.f3-unreal summary');
  const values = await page.textContent('[data-f3-out="unreal"]');
  assert.match(values, /Location {2}X=0 Y=1000 Z=170 {2}\(cm\)\nRotation {2}Roll=0 Pitch=-10 Yaw=-90/);
  assert.match(values, /Current Focal Length=35 mm {2}Sensor Width=36 mm {2}Sensor Height=20\.25 mm/);
  if (shots) await page.screenshot({ path: join(shots, 'unreal-focus-values.png') });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.hoard-focus3d[open]'));
  const board = await stored();
  assert.equal(board.frames.build.approvals[0].revisionId, 'b-1', 'approvals stay as they are');

  // Library, Hoard assets: In Unreal lists the level and the actor.
  await page.goto(`${origin}/?tab=collections`);
  await page.click('[data-nav="hoard"]');
  await page.click(`[data-ha-asset="${asset}"]`);
  await page.waitForSelector('.ha-unreal');
  const unreal = (await page.textContent('.ha-unreal')).replace(/\s+/g, ' ');
  assert.match(unreal, /In Unreal ?\/Game\/Props\/SM_Bridge Harbor 1 actor: Bridge_1 at 1\.00, 2\.00, 0\.50 m/);
  if (shots) await page.screenshot({ path: join(shots, 'unreal-asset.png') });

  await api('/api/connections/unreal/unpair', {});
  assert.equal((await api('/api/unreal/hello', undefined, asUnreal)).status, 401);
  assert.deepEqual(errors, []);
  console.log('browser-unreal ok');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
