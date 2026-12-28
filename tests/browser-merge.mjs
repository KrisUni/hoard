// Lifecycle of an alternative in a real browser (Canvas 1.21, 1.19.7): branch, replace one object in Main, undo, reload,
// locked assets, removal confirmation, make main and discard. Needs Playwright with Chromium:
// NODE_PATH=<global node_modules> node tests/browser-merge.mjs [screenshot-dir]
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
try { ({ chromium } = require('playwright')); } catch { console.log('browser-merge skipped: Playwright is not installed'); process.exit(0); }

const shots = process.argv[2];
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-merge-'));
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
  const snap = (c) => ({ caption: c.caption, revision: c.revisions[0] });
  Object.assign(frames.concept, { pick: 'bridge', approvalId: 'ok', approvals: [{ id: 'ok', cardId: 'bridge', revisionId: 'bridge-1', rationale: '', checks: {}, dependencies: [], created: 't0', snapshot: snap(frames.concept.cards[0]) }] });
  frames.whitebox = frame([card('wb', 'Blockout', 'style-sheet.jpg', 20)]);
  Object.assign(frames.whitebox, { pick: 'wb', approvalId: 'w1', approvals: [{ id: 'w1', cardId: 'wb', revisionId: 'wb-1', rationale: '', checks: {}, created: 't1', snapshot: snap(frames.whitebox.cards[0]),
    dependencies: [{ boardId: 'e2e', stage: 'concept', cardId: 'bridge', revisionId: 'bridge-1' }] }] });
  const boards = withGates({ activeBoard: 'e2e', boards: [{ id: 'e2e', title: 'E2E crossing', recipe: 'location', stage: 'concept', brief: '', frames }] });
  const api = async (path, body) => (await fetch(`${origin}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)).json();
  const current = await api('/api/workspace/boards');
  await api('/api/workspace/boards', { revision: current.revision, data: boards });
  const stored = async () => (await api('/api/workspace/boards')).data.boards[0];
  const concept = async () => (await stored()).frames.concept;

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 820 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const open = async () => { await page.goto(`${origin}/?tab=board`); await page.click('[data-map-board="e2e"]'); await page.click('[data-sb-action="stage"][data-sb-value="concept"], [data-sb-section="concept"]').catch(() => {}); };
  await open();
  await page.waitForSelector('[data-sb-card="bridge"]');

  // Branch both objects as one layout alternative.
  await page.click('[data-sb-card="bridge"] .sb-card-name');
  await page.click('[data-sb-card="pillar"] .sb-card-name', { modifiers: ['Shift'] });
  if (shots) await page.screenshot({ path: join(shots, 'merge-start.png') });
  await page.keyboard.press('Control+d');
  await page.waitForSelector('dialog[open] [name=name]', { timeout: 4000 });
  await page.fill('dialog [name=name]', 'Stone');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.sb-lane:not(.is-main)');
  await page.waitForTimeout(700);
  let phase = await concept();
  const lane = phase.branches[0].id;
  const bridgeA = phase.cards.find((c) => c.alternativeOf === 'bridge');
  const pillarA = phase.cards.find((c) => c.alternativeOf === 'pillar');
  const approvals = JSON.stringify(phase.approvals);
  const whitebox = JSON.stringify((await stored()).frames.whitebox.approvals);
  const assetsBefore = (await api('/api/assets')).assets.map((a) => a.id).sort();

  // Replace the bridge only.
  await page.click('[data-sb-action="fit"]');
  await page.waitForTimeout(300);
  await page.click(`[data-sb-card="${bridgeA.id}"] .sb-card-name`);
  await page.click('[data-sb-section="concept"] .sb-footer [data-sb-action="replace-main"]');
  await page.waitForSelector('dialog[open] [data-sb-replace]');
  const impact = await page.textContent('dialog[open] [data-sb-impact]');
  assert.match(impact, /Main's Bridge holds the approval of this phase on v1, Whitebox is approved on v1/);
  assert.ok(await page.isChecked('dialog[open] [name=prefer]'));
  if (shots) await page.screenshot({ path: join(shots, 'merge-preview.png') });
  await page.click('dialog[open] button[type=submit]');
  await page.waitForTimeout(800);
  phase = await concept();
  const by = (id) => phase.cards.find((c) => c.id === id);
  assert.equal(by(bridgeA.id).branch, undefined);
  assert.equal(by('bridge').branch, lane);
  assert.equal(by('pillar').branch, undefined, 'only the chosen object moved');
  assert.equal(phase.pick, bridgeA.id);
  assert.equal(JSON.stringify(phase.approvals), approvals);
  assert.equal(JSON.stringify((await stored()).frames.whitebox.approvals), whitebox);
  // The registry keeps one asset per object and names the swapped lanes.
  const { assets } = await api('/api/assets');
  assert.deepEqual(assets.map((a) => a.id).sort(), assetsBefore, 'no asset is created or lost');
  const bridgeAsset = assets.find((a) => a.name === 'Bridge');
  const detail = await api(`/api/assets/${bridgeAsset.id}`);
  const lanes = Object.fromEntries(detail.placements.filter((p) => p.stage === 'concept').map((p) => [p.card, p.branch]));
  assert.equal(lanes[bridgeA.id], 'Main'); assert.equal(lanes.bridge, 'A · Stone');
  if (shots) await page.screenshot({ path: join(shots, 'merge-after.png') });

  // Undo reverses the whole merge.
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(800);
  phase = await concept();
  assert.equal(phase.cards.find((c) => c.id === 'bridge').branch, undefined);
  assert.equal(phase.pick, 'bridge');
  assert.equal(phase.merges, undefined);

  await page.keyboard.press('Control+y');
  await page.waitForTimeout(800);
  assert.equal((await concept()).cards.find((c) => c.id === 'bridge').branch, lane, 'redo applies it again');

  // The timeline records it; reload keeps it.
  await open();
  await page.waitForSelector(`[data-sb-card="${bridgeA.id}"]`);
  await page.click(`[data-sb-card="${bridgeA.id}"] .sb-card-name`);
  await page.click('[data-sb-section="concept"] .sb-footer [data-sb-action="card"]');
  await page.waitForSelector('dialog[open] .sb-tl-merges');
  assert.match(await page.textContent('dialog[open] .sb-tl-merges'), /v1 brought into Main from A · Stone, replacing Bridge v1/);
  await page.keyboard.press('Escape');

  // A locked asset blocks the merge with a reason.
  const pillarAsset = assets.find((a) => a.name === 'Pillar');
  await api(`/api/assets/${pillarAsset.id}/lock`, { locked: true });
  await page.click(`[data-sb-card="${pillarA.id}"] .sb-card-name`);
  await page.click('[data-sb-section="concept"] .sb-footer [data-sb-action="replace-main"]');
  await page.waitForSelector('dialog[open] [data-sb-blockers]');
  assert.match(await page.textContent('dialog[open] [data-sb-blockers]'), /Pillar is locked/);
  assert.equal(await page.$('dialog[open] button[type=submit]'), null);
  await page.keyboard.press('Escape');
  await api(`/api/assets/${pillarAsset.id}/lock`, { locked: false, confirm: 'Pillar' });

  // Downstream work prompts for confirmation, without requiring a replacement.
  await page.click('[data-sb-card="bridge"] .sb-card-name');
  await page.click('[data-sb-section="concept"] .sb-footer [data-sb-action="remove"]');
  await page.click('dialog[open] button[type=submit]');
  await page.waitForTimeout(500);
  assert.equal((await concept()).approvalId, null);
  assert.equal(JSON.stringify((await concept()).approvals), approvals);
  assert.equal(JSON.stringify((await stored()).frames.whitebox.approvals), whitebox);
  await page.waitForSelector('[data-sb-section="whitebox"] .sb-step-status.is-stale');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(500);
  assert.equal((await concept()).approvalId, 'ok');
  assert.ok((await concept()).cards.some((c) => c.id === 'bridge'));

  // Make main swaps whole lanes; the approved previous main cannot be discarded.
  await page.hover(`.sb-lane-header[data-branch-id="${lane}"]`);
  await page.click(`[data-sb-action="lane-main"][data-sb-value="${lane}"]`);
  await page.click('dialog[open] button[type=submit]');
  await page.waitForTimeout(800);
  phase = await concept();
  const demoted = phase.branches[0].id;
  await page.hover(`.sb-lane-header[data-branch-id="${demoted}"]`);
  await page.click(`[data-sb-action="lane-discard"][data-sb-value="${demoted}"]`);
  await page.waitForTimeout(400);
  assert.equal((await concept()).branches.length, 1, 'the lane holding the approval stays');

  // Merge between two alternatives: branch Main's pillar into a new lane, then bring that card into the other lane.
  await page.click(`[data-sb-card="${pillarA.id}"] .sb-card-name`);
  await page.keyboard.press('Control+d');
  await page.waitForSelector('dialog[open] [name=name]');
  await page.fill('dialog [name=name]', 'Tall');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  phase = await concept();
  const tall = phase.branches.find((b) => b.name === 'Tall');
  const tallPillar = phase.cards.find((c) => c.branch === tall.id && c.kind !== 'note');
  await page.click('[data-sb-action="fit"]');
  await page.waitForTimeout(300);
  await page.click(`[data-sb-card="${tallPillar.id}"] .sb-card-name`);
  await page.click('[data-sb-section="concept"] .sb-footer [data-sb-action="replace-main"]');
  await page.waitForSelector('dialog[open] [data-sb-replace-lane]');
  await page.selectOption('dialog[open] [data-sb-replace-lane]', demoted);
  await page.waitForFunction(() => /Replace in A · /.test(document.querySelector('dialog[open] h2')?.textContent || ''));
  if (shots) await page.screenshot({ path: join(shots, 'merge-lane-picker.png') });
  await page.click('dialog[open] button[type=submit]');
  await page.waitForTimeout(900);
  phase = await concept();
  assert.equal(phase.cards.find((c) => c.id === tallPillar.id).branch, demoted, 'the Tall pillar is now in the other lane');
  assert.equal(phase.cards.find((c) => c.id === 'pillar').branch, tall.id, 'and that lane\'s pillar moved to Tall');
  assert.equal(phase.cards.find((c) => c.id === pillarA.id).branch, undefined, 'Main is untouched');
  assert.deepEqual(errors, []);
  console.log('PASS browser merge: branch, replace one object, registry lanes, timeline, reload, undo, lock blocker, removal confirmation, make main, protected discard, merge between alternatives');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
