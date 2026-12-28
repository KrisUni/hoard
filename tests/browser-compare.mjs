// Optional end-to-end check of 3D Focus compare (stabilization of 1.17 and 1.18): revision and approval labels,
// each revision's proposed transforms, measuring on model B, and two animations playing side by side.
// Needs Playwright with Chromium: NODE_PATH=<global node_modules> node tests/browser-compare.mjs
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
try { ({ chromium } = require('playwright')); } catch { console.log('browser-compare skipped: Playwright is not installed'); process.exit(0); }

// The deck sits on Z 0..0.3; the pillar is a 0.6 m column whose origin is the world origin.
const model = glb([['Deck', [-6, -1, 0], [6, 1, .3]], ['Pillar', [-.3, -.3, .3], [.3, .3, 3]]]);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-compare-'));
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
  // One GLB, three revisions: the pillar at X = 0 (v1, approved), 2 m (v2) and 5 m (v3, the active draft).
  const moved = (x) => ({ version: 1, axes: 'z-up', units: 'metres', transforms: [{ node: 1, object: 'Pillar', original: identity(0), proposed: identity(x) }],
    pins: [], strokes: [], masks: [], measurements: [] });
  const revisions = [{ id: 'b-1', title: 'Bridge', url, kind: 'Draft' },
    { id: 'b-2', title: 'Bridge', url, kind: 'Draft', parent: 'b-1', spatial3d: moved(2) },
    { id: 'b-3', title: 'Bridge', url, kind: 'Draft', parent: 'b-2', spatial3d: moved(5) }];
  const frame = (cards = [], extra = {}) => ({ question: '', cards, pick: null, evidence: {}, approvals: [], approvalId: null, ...extra });
  const frames = Object.fromEntries(['concept', 'whitebox', 'build', 'surface', 'game', 'review'].map((stage) => [stage, frame()]));
  frames.whitebox = frame([{ id: 'bridge', kind: 'draft', x: 20, y: 10, w: 400, h: 225, caption: 'Bridge', revisionId: 'b-3', revisions }],
    { pick: 'bridge', approvals: [{ id: 'ap', cardId: 'bridge', revisionId: 'b-1', rationale: '', checks: {}, dependencies: [], created: '2026-12-01',
      snapshot: { caption: 'Bridge', revision: revisions[0], brief: '', notes: [] } }], approvalId: 'ap' });
  // Build: an approved card whose approved revision was removed but kept in the approval snapshot.
  // Concept: an approved revision that is gone with no snapshot.
  const kept = { id: 'k-1', title: 'Kept', url, kind: 'Draft', spatial3d: moved(2) };
  frames.build = frame([{ id: 'kept', kind: 'draft', x: 20, y: 10, w: 400, h: 225, caption: 'Kept', revisionId: 'k-2', revisions: [{ id: 'k-2', title: 'Kept', url, kind: 'Draft' }] }],
    { pick: 'kept', approvals: [{ id: 'ak', cardId: 'kept', revisionId: 'k-1', rationale: '', checks: {}, dependencies: [], created: '2026-12-01', snapshot: { caption: 'Kept', revision: kept, brief: '', notes: [] } }], approvalId: 'ak' });
  frames.concept = frame([{ id: 'lost', kind: 'draft', x: 20, y: 10, w: 400, h: 225, caption: 'Lost', revisionId: 'l-2', revisions: [{ id: 'l-2', title: 'Lost', url, kind: 'Draft' }] }],
    { pick: 'lost', approvals: [{ id: 'al', cardId: 'lost', revisionId: 'l-1', rationale: '', checks: {}, dependencies: [], created: '2026-12-01', snapshot: { caption: 'Lost', brief: '', notes: [], revision: { id: 'other' } } }], approvalId: 'al' });
  const walks = await Promise.all([1, 2].map(async (slide) => (await (await fetch(`${origin}/api/upload?name=walk${slide}.glb`, { method: 'POST', body: glb([['Box', [-.5, -.5, 0], [.5, .5, 1], { slide }]]) })).json()).url));
  const walkFrames = { ...Object.fromEntries(Object.keys(frames).map((stage) => [stage, frame()])), whitebox: frame(walks.map((walk, i) => (
    { id: `walk${i}`, kind: 'draft', x: 20 + 450 * i, y: 10, w: 400, h: 225, caption: `Walk ${i}`, revisionId: `w-${i}`, revisions: [{ id: `w-${i}`, title: 'Walk', url: walk, kind: 'Draft' }] }))) };
  const boards = withGates({ activeBoard: 'cmp', boards: [{ id: 'cmp', title: 'Compare', recipe: 'location', stage: 'whitebox', brief: '', frames },
    { id: 'walks', title: 'Walks', recipe: 'location', stage: 'whitebox', brief: '', frames: walkFrames }] });
  const current = await (await fetch(`${origin}/api/workspace/boards`)).json();
  const saved = await fetch(`${origin}/api/workspace/boards`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: current.revision, data: boards }) });
  assert.ok(saved.ok, await saved.text());

  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 880 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?tab=board`);
  await page.waitForSelector('[data-map-board="cmp"]', { state: 'attached' });
  await page.evaluate(() => document.querySelector('[data-map-board="cmp"]').click());
  await page.dblclick('[data-sb-card="bridge"] .sb-preview');
  await page.waitForSelector('.hoard-focus3d[open]');
  await page.waitForFunction(() => /triangles/.test(document.querySelector('.f3-stats')?.textContent || ''));
  const api = (body, arg) => page.evaluate(([source, value]) => (0, eval)(source)(document.querySelector('.hoard-focus3d').focus3d, value), [body.toString(), arg]);

  // 1.17.1: the active v3 is a draft, not approved; only v1 is labelled approved.
  assert.match(await page.textContent('.hoard-focus3d'), /Whitebox · v3 draft/);
  const options = await page.$$eval('[data-f3-input="compare"] option', (list) => list.map((o) => [o.value, o.textContent]));
  const v1 = options.find(([, text]) => /^v1 /.test(text)), v2 = options.find(([, text]) => /^v2 /.test(text));
  assert.match(v1[1], /v1 approved/);
  assert.match(v2[1], /v2 draft/);
  assert.ok(!/approved/.test(v2[1].replace('approved is v1', '')), `v2 is not labelled approved: ${v2[1]}`);
  // The approved snapshot stands in for a removed revision; a missing one says so and cannot be chosen.
  const keptOption = options.find(([, text]) => /Build · Kept · approved \(kept snapshot\)/.test(text));
  assert.ok(keptOption, options.map(([, t]) => t).join(' | '));
  assert.ok(options.some(([, text]) => /Build · Kept · v1 draft/.test(text)));
  assert.equal(await page.$eval('[data-f3-input="compare"] option[value$=":missing"]', (o) => [o.disabled, o.textContent]).then(([d, t]) => d && /Concept · Lost · Approved revision unavailable/.test(t)), true);
  // A shows its proposal: the pillar at X = 5 m.
  assert.equal(Math.round((await api((f) => f.review)).transforms[0].proposed.location[0]), 5);

  // 1.18.3: B shows its own revision's transforms.
  await page.keyboard.press('k');
  for (const [option, x] of [[keptOption, 2], [v1, 0], [v2, 2]]) {
    await page.selectOption('[data-f3-input="compare"]', option[0]);
    await page.waitForFunction(() => /Comparing with/.test(document.querySelector('.f3-status').textContent));
    const compared = await api((f) => f.compared);
    const pillar = compared.objects.find((o) => o.name === 'Pillar');
    assert.ok(Math.abs(pillar.location[0] - x) < 1e-4, `${option[1]} shows the pillar at X = ${x}: ${pillar.location}`);
  }

  // 1.17.2: side by side, measure on B's pillar (at X = 2) top to bottom; both ends land on B.
  await page.click('[data-f3-mode="side"]');
  assert.match(await api((f) => f.badge), /A · Bridge · Whitebox · v3 draft.*B · v2 draft/);
  await page.keyboard.press('1');
  await page.keyboard.press('t');
  await page.waitForTimeout(200);
  const [tx, ty] = await api((f, p) => f.project(p, 'b'), [2, -.3, 2.6]);
  const [bx, by] = await api((f, p) => f.project(p, 'b'), [2, -.3, .5]);
  const box = await page.$eval('.f3-stage canvas', (c) => c.getBoundingClientRect().toJSON());
  assert.ok(tx > box.left + box.width / 2, 'B is drawn in the right half');
  await page.mouse.click(tx, ty);
  await page.mouse.click(bx, by);
  const measured = await api((f) => f.measurements);
  assert.equal(measured.length, 1, 'measured on B');
  assert.deepEqual(measured[0].against.ends, ['b', 'b']);
  assert.ok(Math.abs(measured[0].a[0] - 2) < .35 && Math.abs(measured[0].b[0] - 2) < .35, `the points are on B's pillar, not A's: ${measured[0].a} ${measured[0].b}`);
  assert.ok(Math.abs(measured[0].vertical - 2.1) < .2, `height ${measured[0].vertical}`);
  // Notes cannot be pinned on B.
  await page.keyboard.press('p');
  await page.mouse.click(tx, ty);
  assert.match(await page.textContent('.f3-status'), /B is read-only/);
  assert.equal((await api((f) => f.review)).pins.length, 0);
  // The saved review keeps what the measurement was against.
  assert.equal((await api((f) => f.review)).measurements[0].against.ref.revisionId, 'b-2');

  // 1.18.3: the phase sheet names what it shows: this card as edited, a saved proposal, or source geometry.
  await page.keyboard.press('c');
  await page.click('[data-f3-action="saveCamera"]');
  await page.click('[data-f3-action="sheet"]');
  await page.waitForFunction(() => ![...document.querySelectorAll('.f3-phase-view span')].some((s) => /Rendering/.test(s.textContent)));
  const captions = await page.$$eval('.f3-phase figcaption', (list) => list.map((c) => c.textContent));
  assert.ok(captions.some((c) => /Whitebox.*This card · v3 draft · approved is v1 · as edited here/.test(c)), captions.join(' | '));
  assert.ok(captions.some((c) => /Build.*approved \(kept snapshot\) · proposal applied/.test(c)), captions.join(' | '));
  assert.ok(captions.some((c) => /Concept.*Approved revision unavailable/.test(c)), captions.join(' | '));
  assert.equal(await page.$$eval('.f3-phase canvas', (list) => list.length), 2, 'both models rendered');
  await page.click('[data-f3-action="closeSheet"]');
  await page.evaluate(() => document.querySelector('.f3-stage').focus());
  await page.keyboard.press('t');

  // 1.18.1: success is reported only for what the server accepted. The board save fails: the review stays
  // unsaved and a camera is not reported saved. Retrying stores the same revision, not a second one.
  const revisionsNow = async () => (await (await fetch(`${origin}/api/workspace/boards`)).json()).data.boards[0].frames.whitebox.cards[0].revisions.length;
  const before = await revisionsNow();
  await page.route('**/api/workspace/boards', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"disk full"}' }) : route.continue());
  await page.click('[data-f3-action="save"]');
  await page.waitForFunction(() => /Not saved/.test(document.querySelector('.f3-status').textContent));
  assert.equal(await api((f) => f.dirty), true, 'a review the server refused stays unsaved');
  await page.evaluate(() => document.querySelector('.f3-stage').focus());
  await page.keyboard.press('c');
  await page.click('[data-f3-action="saveCamera"]');
  await page.waitForFunction(() => /not saved yet/.test(document.querySelector('.f3-status').textContent));
  await page.evaluate(() => document.querySelector('.f3-stage').focus());
  await page.keyboard.press('t');
  await page.unroute('**/api/workspace/boards');
  await page.click('[data-f3-action="save"]');
  await page.waitForFunction(() => /Saved as a new draft revision/.test(document.querySelector('.f3-status').textContent));
  assert.equal(await api((f) => f.dirty), false);
  assert.equal(await revisionsNow(), before + 1, 'one new revision, not one per attempt');
  // Measure again so the next checks start from an unsaved review.
  await page.mouse.click(tx, ty);
  await page.mouse.click(bx, by);

  // 1.18.1: Details with an unsaved review asks first, like Close.
  assert.equal(await api((f) => f.dirty), true);
  await page.click('[data-f3-action="details"]');
  assert.equal(await page.isVisible('.f3-confirm'), true, 'Details asks before leaving an unsaved review');
  assert.ok(await page.$('.hoard-focus3d[open]'), 'Focus is still open');
  await page.click('[data-f3-action="keepEditing"]');
  // A slow save: an edit made while it runs stays unsaved, and Close waits for the save, then asks.
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/upload**', async (route) => { await held; await route.continue(); });
  await page.click('[data-f3-action="save"]');
  await page.waitForFunction(() => /Saving/.test(document.querySelector('.f3-status').textContent));
  await page.evaluate(() => document.querySelector('.f3-stage').focus());
  await page.keyboard.press('Control+z');
  await page.click('[data-f3-action="close"]');
  assert.match(await page.textContent('.f3-status'), /closes when the save finishes/);
  release();
  await page.waitForFunction(() => /new draft revision/.test(document.querySelector('.f3-status').textContent) || !document.querySelector('.f3-confirm')?.hidden);
  await page.waitForSelector('.f3-confirm:not([hidden])');
  assert.equal(await api((f) => f.dirty), true, 'the undo made during the save is still unsaved');
  assert.ok(await page.$('.hoard-focus3d[open]'), 'Focus waited and asked instead of closing');
  await page.unroute('**/api/upload**');
  await page.waitForTimeout(500);
  const stored = (await (await fetch(`${origin}/api/workspace/boards`)).json()).data.boards[0].frames.whitebox.cards[0];
  assert.equal(stored.revisions.length, 5, 'the save before the undo became v5');
  assert.equal(stored.revisions[4].spatial3d.measurements.length, 2);
  await page.click('[data-f3-action="discard"]');
  await page.waitForFunction(() => !document.querySelector('.hoard-focus3d'));

  // Two animations keep playing in Compare, and Stop holds both.
  await page.goto(`${origin}/?tab=board`);
  await page.waitForSelector('[data-map-board="walks"]', { state: 'attached' });
  await page.evaluate(() => document.querySelector('[data-map-board="walks"]').click());
  await page.dblclick('[data-sb-card="walk0"] .sb-preview');
  await page.waitForFunction(() => /triangles/.test(document.querySelector('.f3-stats')?.textContent || ''));
  await page.click('[data-f3-tool="compare"]');
  await page.selectOption('[data-f3-input="compare"]', { label: 'Whitebox · Walk 1 · v1 draft' });
  await page.waitForFunction(() => /Comparing with/.test(document.querySelector('.f3-status').textContent));
  await page.click('[data-f3-mode="side"]');
  const area = await page.$eval('.f3-stage canvas', (c) => c.getBoundingClientRect().toJSON());
  const half = (side) => page.screenshot({ clip: { x: area.x + side * area.width / 2 + 40, y: area.y + 90, width: area.width / 2 - 80, height: area.height - 180 } });
  const moves = async () => {
    const before = [await half(0), await half(1)];
    await page.waitForTimeout(300);
    return [!before[0].equals(await half(0)), !before[1].equals(await half(1))];
  };
  await page.waitForTimeout(400);  // the new layout is drawn
  assert.deepEqual(await moves(), [true, true], 'A and B both play');
  await page.click('[data-f3-action="play"]');
  await page.waitForTimeout(200);
  assert.deepEqual(await moves(), [false, false], 'Stop holds both');
  assert.deepEqual(errors, []);
  console.log('PASS browser compare: approval labels, per-revision transforms, measuring on B, exit protection, animations');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
