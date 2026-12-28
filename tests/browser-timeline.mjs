// Optional end-to-end check of the 1.20 revision timeline with 3D models: compare two revisions from Details in
// 3D Focus (read-only A when it is not the active draft), the lane comparison, and ancestry of an alternative.
// Needs Playwright with Chromium: NODE_PATH=<global node_modules> node tests/browser-timeline.mjs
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
const shots = process.argv[2];
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('browser-timeline skipped: Playwright is not installed'); process.exit(0); }

// The deck sits on Z 0..0.3; the pillar is a 0.6 m column whose origin is the world origin.
const model = glb([['Deck', [-6, -1, 0], [6, 1, .3]], ['Pillar', [-.3, -.3, .3], [.3, .3, 3]]]);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-timeline-'));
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
  const url = (await (await fetch(`${origin}/api/upload?name=bridge.glb`, { method: 'POST', body: model })).json()).url;
  const identity = (x) => ({ location: [x, 0, 0], rotation: [1, 0, 0, 0], scale: [1, 1, 1] });
  const moved = (x) => ({ version: 1, axes: 'z-up', units: 'metres', transforms: [{ node: 1, object: 'Pillar', original: identity(0), proposed: identity(x) }],
    pins: [], strokes: [], masks: [], measurements: [] });
  // Bridge: v1 approved earlier and still picked (pillar at 0), v2 by an agent (2 m), v3 a review (5 m, active). Alternative A from v3 (8 m).
  const revisions = [{ id: 'b-1', title: 'Bridge', url, kind: 'Draft', created: '2026-12-01T10:00:00Z' },
    { id: 'b-2', title: 'Bridge', url, kind: 'Draft', parent: 'b-1', jobId: 'job-42', spatial3d: moved(2), created: '2026-12-02T10:00:00Z' },
    { id: 'b-3', title: 'Bridge', url, kind: 'Draft', parent: 'b-2', spatial3d: moved(5), created: '2026-12-03T10:00:00Z' }];
  const frame = (cards = [], extra = {}) => ({ question: '', cards, pick: null, evidence: {}, approvals: [], approvalId: null, ...extra });
  const frames = Object.fromEntries(['concept', 'whitebox', 'build', 'surface', 'game', 'review'].map((stage) => [stage, frame()]));
  frames.whitebox = frame([
    { id: 'bridge', kind: 'draft', x: 20, y: 10, w: 400, h: 225, caption: 'Bridge', revisionId: 'b-3', revisions },
    { id: 'alt', kind: 'draft', x: 520, y: 10, w: 400, h: 225, caption: 'Bridge', branch: 'branch-1', alternativeOf: 'bridge', revisionId: 'a-1',
      revisions: [{ id: 'a-1', title: 'Bridge', url, kind: 'Draft', parent: 'b-3', branchedFrom: { cardId: 'bridge', revisionId: 'b-3' }, spatial3d: moved(8) }] },
  ], { pick: 'bridge', pickInfo: { by: 'person', revisionId: 'b-1' }, branches: [{ id: 'branch-1', letter: 'A', name: 'Stone', kind: 'object', from: ['bridge'], parent: null, created: '2026-12-04', collapsed: false }],
    approvals: [{ id: 'ap', cardId: 'bridge', revisionId: 'b-1', rationale: '', checks: {}, dependencies: [], created: '2026-12-01',
      snapshot: { caption: 'Bridge', revision: revisions[0], brief: '', notes: [] } }] });
  const boards = withGates({ activeBoard: 'tl', boards: [{ id: 'tl', title: 'Timeline', recipe: 'location', stage: 'whitebox', brief: '', frames }] });
  const current = await (await fetch(`${origin}/api/workspace/boards`)).json();
  const saved = await fetch(`${origin}/api/workspace/boards`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: current.revision, data: boards }) });
  assert.ok(saved.ok, await saved.text());
  const stored = async () => (await (await fetch(`${origin}/api/workspace/boards`)).json()).data.boards[0].frames.whitebox;
  const before = JSON.stringify((await stored()).approvals);

  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 880 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?tab=board`);
  await page.waitForSelector('[data-map-board="tl"]', { state: 'attached' });
  await page.evaluate(() => document.querySelector('[data-map-board="tl"]').click());
  await page.waitForSelector('[data-sb-card="bridge"]');
  const details = async (id) => {
    await page.click(`[data-sb-card="${id}"] .sb-card-name`);
    await page.click('.sb-work.is-active .sb-footer [data-sb-action="card"]');
    await page.waitForSelector('[data-sb-timeline]');
  };
  const api = (body, arg) => page.evaluate(([source, value]) => (0, eval)(source)(document.querySelector('.hoard-focus3d').focus3d, value), [body.toString(), arg]);
  const opened = async () => {
    await page.waitForSelector('.hoard-focus3d[open]');
    await page.waitForFunction(() => /triangles/.test(document.querySelector('.f3-stats')?.textContent || ''));
  };
  const closeFocus = async () => { await page.click('.hoard-focus3d [data-f3-action="close"]'); await page.waitForSelector('.hoard-focus3d[open]', { state: 'detached' }).catch(() => {}); };

  // The timeline in Details: who made each revision, what changed and exactly which revision is picked.
  await details('bridge');
  const rows = await page.$$eval('[data-sb-timeline-row]', (list) => list.map((row) => row.textContent.replace(/\s+/g, ' ').trim()));
  assert.equal(rows.length, 3);
  assert.match(rows[0], /v3 · Bridge.*You · Main.*3D review/);
  assert.match(rows[1], /v2 · Bridge.*Agent job job-42/);
  assert.match(rows[2], /v1 · Bridge.*Picked by you.*First version/);
  assert.match(await page.textContent('.sb-tl-related'), /A · Stone · v1/);
  if (shots) { await page.$eval('[data-sb-timeline]', (el) => el.scrollIntoView()); await page.screenshot({ path: join(shots, 'timeline-details.png') }); }

  // Tick v1 then v2: 3D Focus opens with the newer v2 as A (read-only, not the active draft) and v1 as B.
  await page.check('[data-sb-timeline-pick][value="bridge:b-1"]');
  await page.check('[data-sb-timeline-pick][value="bridge:b-2"]');
  await page.click('[data-sb-action="timeline-compare"]');
  await opened();
  await page.waitForFunction(() => !!document.querySelector('.hoard-focus3d').focus3d.compared);
  assert.match(await page.textContent('.hoard-focus3d .hf-identity'), /Whitebox \(Main\) · v2 draft · picked is v1 · read only/);
  assert.equal(await page.$('.hoard-focus3d [data-f3-action="save"]'), null, 'no saving from an earlier revision');
  assert.equal(await api((f) => f.tool), 'compare');
  const compared = await api((f) => f.compared);
  assert.match(compared.label, /v1 picked/);
  assert.deepEqual(compared.objects.find((o) => o.name === 'Pillar').location.map((v) => Math.round(v * 100) / 100), [0, 0, 0], 'B is v1 as picked');
  if (shots) await page.screenshot({ path: join(shots, 'timeline-compare.png') });
  await closeFocus();

  // 1.19.3: in 3D Focus on the main card, the same object in the other lane is the first compare choice.
  await page.dblclick('[data-sb-card="bridge"] .sb-preview');
  await opened();
  const groups = await page.$$eval('[data-f3-input="compare"] optgroup', (list) => list.map((g) => [g.label, [...g.querySelectorAll('option')].map((o) => o.textContent)]));
  assert.equal(groups[0][0], 'Other lanes');
  assert.match(groups[0][1][0], /A · Stone · Bridge · v1 draft/);
  assert.ok(await page.$('.hoard-focus3d [data-f3-action="save"]'), 'the active draft can still save a review');
  await closeFocus();

  // The alternative's timeline reaches back through the branch point; "Compare" with the other lane opens A/B.
  await details('alt');
  const altRows = await page.$$eval('[data-sb-timeline-row]', (list) => list.map((row) => row.dataset.sbTimelineRow));
  assert.deepEqual(altRows, ['alt:a-1', 'bridge:b-3', 'bridge:b-2', 'bridge:b-1']);
  assert.match(await page.textContent('[data-sb-timeline]'), /Alternative of Bridge v3[\s\S]*Before the branch · Bridge \(Main\)/);
  await page.click('[data-sb-action="timeline-lane"]');
  await opened();
  await page.waitForFunction(() => !!document.querySelector('.hoard-focus3d').focus3d.compared);
  assert.match(await page.textContent('.hoard-focus3d .hf-identity'), /Whitebox \(A · Stone\) · v1 draft$/m);
  assert.deepEqual((await api((f) => f.compared)).objects.find((o) => o.name === 'Pillar').location.map((v) => Math.round(v)), [5, 0, 0], 'B is main v3 as proposed');
  await closeFocus();

  // Restore the picked v1 into the alternative as a new draft: history and approvals are untouched.
  await details('alt');
  await page.click('[data-sb-action="restore-revision"][data-sb-value="alt:bridge:b-1"]');
  await page.waitForTimeout(800);
  const after = await stored();
  const alt = after.cards.find((c) => c.id === 'alt');
  assert.equal(alt.revisions.length, 2);
  assert.equal(alt.revisions[1].restoredRevision, 'b-1');
  assert.equal(alt.revisions[1].parent, 'a-1');
  assert.equal(alt.revisionId, alt.revisions[1].id);
  assert.equal(after.cards.find((c) => c.id === 'bridge').revisions.length, 3);
  assert.equal(JSON.stringify(after.approvals), before);
  assert.deepEqual([after.pick, after.pickInfo], ['bridge', { by: 'person', revisionId: 'b-1' }], 'the pick stays on v1');
  assert.deepEqual(errors, []);
  console.log('PASS browser timeline: rows, compare two revisions in 3D (read-only A), lanes first, ancestry, lane A/B, restore');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
