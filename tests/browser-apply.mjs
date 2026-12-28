// Canvas 1.26 in a real browser: stage a plan of two saved 3D reviews for Unreal from a phase's Apply sheet, let
// "Unreal" run the dry run, apply and restore it (as extension/unreal/editor.py does through the token routes), and
// read the history and the reviewed revision's timeline. Also stage and cancel a Blender plan. Needs Playwright:
// NODE_PATH=<global node_modules> node tests/browser-apply.mjs [screenshot-dir]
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
try { ({ chromium } = require('playwright')); } catch { console.log('browser-apply skipped: Playwright is not installed'); process.exit(0); }

const shots = process.argv[2];
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-apply-'));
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
  const t = (location, scale = [1, 1, 1]) => ({ location, rotation: [1, 0, 0, 0], scale });
  const review = (...changes) => ({ version: 1, axes: 'z-up', units: 'metres', transforms: changes.map(([object, a, b]) => ({ object, original: a, proposed: b })) });
  const rev = (id, spatial3d) => ({ id, title: 'Bridge', url: upload.url, sha256: upload.sha256, kind: 'Blockout draft', created: '2026-12-01T10:00:00Z', ...(spatial3d && { spatial3d }) });
  const frame = (cards = []) => ({ question: 'Does the layout work?', cards, pick: null, evidence: {}, approvals: [], approvalId: null });
  const frames = Object.fromEntries(['concept', 'whitebox', 'build', 'surface', 'game', 'review'].map((stage) => [stage, frame()]));
  frames.build = frame([
    { id: 'bridge', kind: 'draft', x: 20, y: 10, w: 300, h: 190, caption: 'Bridge', revisionId: 'b-1', revisions: [rev('b-1', review(['Deck', t([0, 0, 0]), t([2, 0, 0])]))] },
    { id: 'tower', kind: 'draft', x: 360, y: 10, w: 300, h: 190, caption: 'Tower', revisionId: 't-1', revisions: [rev('t-1', review(['Pillar', t([5, 0, 0]), t([5, 0, 0], [1, 1, 2])]))] }]);
  const boards = withGates({ activeBoard: 'ue', boards: [{ id: 'ue', title: 'Harbor crossing', recipe: 'location', stage: 'build', brief: '', frames, cameras: [] }] });
  const current = await api('/api/workspace/boards');
  await api('/api/workspace/boards', { revision: current.body.revision, data: boards });
  const stored = async () => (await api('/api/workspace/boards')).body.data.boards[0];
  const before = JSON.stringify(await stored());
  const code = (await api('/api/connections/unreal/pair', {})).body.code;
  const asUnreal = { 'X-Hoard-Token': code.split(':')[2] };

  const destination = {project: 'Harbor', level: '/Game/Maps/Harbor'};
  await api('/api/unreal/level', { ...destination, actors: [], cameras: [] }, asUnreal);
  await api('/api/unreal/level', { ...destination, level: '/Game/Maps/Other', actors: [], cameras: [] }, asUnreal);
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 880 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(`${origin}/?tab=board`);
  await page.click('[data-map-board="ue"]');
  const head = '[data-sb-section="build"] [data-sb-action="apply"]';
  const press = (selector) => page.evaluate((query) => document.querySelector(query).click(), selector);
  await page.waitForSelector(head);
  assert.equal((await page.textContent(head)).trim(), 'Stage changes');

  // Stage both reviews for Unreal.
  await press(head);
  await page.waitForSelector('[name="step"]');
  const choices = await page.$$eval('[name="step"]', (list) => list.map((input) => [input.value, input.checked, input.parentElement.textContent.trim()]));
  assert.deepEqual(choices.map(([value, checked]) => [value, checked]), [['build|bridge|b-1', true], ['build|tower|t-1', true]]);
  assert.match(choices[0][2], /Build · Bridge v1 · 1 change/);
  await page.selectOption('select[name="tool"]', 'unreal');
  await page.waitForSelector('select[name="level"]');
  assert.equal(await page.inputValue('select[name="level"]'), '');
  await page.click('.sb-dialog button[type="submit"]');
  assert.equal((await api('/api/unreal/plans', undefined, asUnreal)).body.plans.length, 0);
  await page.selectOption('select[name="level"]', destination.level);
  if (shots) await page.screenshot({ path: join(shots, 'apply-stage.png') });
  await page.click('.sb-dialog button[type="submit"]');
  await page.waitForSelector('.sb-plan[data-state="waiting"]');
  assert.match(await page.textContent('.sb-plan'), /Unreal · Bridge v1 → Tower v1.*Waiting for Unreal: Hoard, Apply plans in the editor/s);
  await page.keyboard.press('Escape');
  assert.equal((await page.textContent(head)).trim(), 'Stage changes · 1 waiting');

  // "Unreal": the dry run, then apply both steps.
  const [plan] = (await api('/api/unreal/plans', undefined, asUnreal)).body.plans;
  assert.deepEqual(plan.target, destination);
  assert.deepEqual(plan.objects, ['Deck', 'Pillar']);
  const actors = [{ label: 'Deck', actorId: '1'.repeat(32) + ':' + '2'.repeat(32), location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    { label: 'Pillar', actorId: '3'.repeat(32) + ':' + '4'.repeat(32), location: [500, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }];
  const preview = (await api(`/api/unreal/plans/${plan.id}/preview`, { ...destination, actors }, asUnreal)).body;
  assert.deepEqual(preview.counts, { apply: 2, moved: 0, skipped: 0 });
  assert.deepEqual(preview.steps.map((s) => [s.label, s.actors[0].label, s.actors[0].location, s.actors[0].scale]),
    [['Step 1 · Bridge v1', 'Deck', [200, 0, 0], [1, 1, 1]], ['Step 2 · Tower v1', 'Pillar', [500, 0, 0], [1, 1, 2]]]);
  assert.equal((await api(`/api/unreal/plans/${plan.id}/claim`, destination, asUnreal)).body.status, 'working');
  const done = (await api(`/api/unreal/plans/${plan.id}/result`, { ...destination, actors, engine: '5.4.4', by: 'Sam' }, asUnreal)).body;
  assert.equal(done.status, 'ready');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForFunction((query) => document.querySelector(query)?.textContent.trim() === 'Stage changes', head);
  await press(head);
  await page.waitForSelector('.sb-plan[data-state="applied"]');
  assert.match(await page.textContent('.sb-plan'), /Applied in Unreal · Harbor by Sam · 2 objects · restore available/);
  if (shots) await page.screenshot({ path: join(shots, 'apply-history.png') });
  await page.keyboard.press('Escape');

  // The reviewed revision's timeline says where it was applied. Nothing on the board changed or was approved.
  await page.click('[data-sb-card="bridge"] .sb-card-name');
  await press('.sb-work.is-active .sb-footer [data-sb-action="card"]');
  await page.waitForSelector('[data-sb-timeline]');
  const rows = await page.$$eval('[data-sb-timeline-row]', (list) => list.map((row) => row.textContent.replace(/\s+/g, ' ').trim()));
  assert.match(rows[0], /3D review.*Applied in Unreal · Harbor by Sam · 2 objects · restore available/);
  await page.keyboard.press('Escape');
  assert.equal(JSON.stringify(await stored()), before, 'the board document is unchanged');

  // "Unreal" restores; the history says so.
  const moved = [{ ...actors[0], location: [200, 0, 0] }, { ...actors[1], scale: [1, 1, 2] }];
  const back = (await api(`/api/unreal/plans/${plan.id}/restore-preview`, { ...destination, actors: moved }, asUnreal)).body;
  assert.deepEqual(back.actors.map((a) => [a.label, a.location, a.scale]), [['Deck', [0, 0, 0], [1, 1, 1]], ['Pillar', [500, 0, 0], [1, 1, 1]]]);
  await api(`/api/unreal/plans/${plan.id}/restore`, { ...destination, objects: ['Deck', 'Pillar'], by: 'Sam' }, asUnreal);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(300);
  await press(head);
  await page.waitForSelector('.sb-plan[data-state="restored"]');
  assert.match(await page.textContent('.sb-plan'), /Applied in Unreal · Harbor by Sam, restored by Sam/);

  // A Blender plan with one step, cancelled before Blender runs it, then dismissed.
  await page.uncheck('[name="step"][value="build|bridge|b-1"]');
  await page.selectOption('select[name="tool"]', 'blender');
  await page.click('.sb-dialog button[type="submit"]');
  await page.waitForSelector('.sb-plan[data-state="waiting"]');
  assert.match(await page.textContent('.sb-plan[data-state="waiting"]'), /Blender · Tower v1.*Apply plan in the Hoard panel/s);
  await page.click('.sb-plan[data-state="waiting"] [data-sb-action="apply-cancel"]');
  await page.waitForSelector('.sb-plan[data-state="cancelled"]');
  await page.click('.sb-plan[data-state="cancelled"] [data-sb-action="apply-dismiss"]');
  await page.waitForSelector('.sb-plan[data-state="cancelled"]', { state: 'detached' });
  // An empty choice is refused in the sheet.
  for (const box of await page.$$('[name="step"]')) await box.uncheck();
  await page.click('.sb-dialog button[type="submit"]');
  await page.waitForFunction(() => /at least one saved review/.test(document.querySelector('.sb-dialog')?.textContent || ''));
  assert.deepEqual(errors, []);
  console.log('browser-apply ok');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
