// Optional end-to-end check of asset identity through the real UI (1.15.5 acceptance test): rename the shared bridge
// asset, remove its original card, wait for the save, undo, restart Hoard. Both placements resolve to the original
// asset with its name, manual links and revision history; a plain duplicate still gets a new asset.
// Needs Playwright with Chromium: NODE_PATH=<global node_modules> node tests/browser-identity.mjs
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
try { ({ chromium } = require('playwright')); } catch { console.log('browser-identity skipped: Playwright is not installed'); process.exit(0); }

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-identity-'));
function start() {
  const server = spawn('python3', ['server.py', '--demo', '--workspace', workspace, '--port', '0'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  const origin = new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error(`Server did not start: ${text}`)), 20000);
    server.stdout.on('data', (data) => {
      text += data;
      const match = text.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
    server.on('exit', (code) => reject(new Error(`Server exited ${code}: ${text}`)));
  });
  return { server, origin };
}
let { server, origin: started } = start();
let browser;
try {
  let origin = await started;
  const api = async (path, body) => (await fetch(`${origin}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)).json();
  const frame = (cards = []) => ({ question: '', cards, pick: null, evidence: {}, approvals: [], approvalId: null });
  const card = (id, caption, image, x) => ({ id, kind: 'draft', x, y: 10, w: 300, h: 190, caption, revisionId: `${id}-1`,
    revisions: [{ id: `${id}-1`, title: caption, url: `/storyboard-art/${image}`, kind: 'Concept art' }] });
  const frames = Object.fromEntries(['concept', 'whitebox', 'build', 'surface', 'game', 'review'].map((stage) => [stage, frame()]));
  frames.concept = frame([card('bridge', 'Bridge', 'concept.jpg', 20), card('stone', 'Stone', 'palette.jpg', 360)]);
  const current = await api('/api/workspace/boards');
  await api('/api/workspace/boards', { revision: current.revision, data: withGates({ activeBoard: 'east', boards: [{ id: 'east', title: 'East Approach', recipe: 'location', stage: 'concept', brief: '', frames }] }) });
  const concept = async () => (await api('/api/workspace/boards')).data.boards[0].frames.concept;
  const assetOf = async (cardId) => {
    const { assets } = await api('/api/assets');
    for (const asset of assets) {
      const detail = await api(`/api/assets/${asset.id}`);
      if (detail.placements.some((p) => p.card === cardId)) return detail;
    }
    return null;
  };

  browser = await chromium.launch();
  let page = await browser.newPage({ viewport: { width: 1400, height: 820 } });
  const errors = [];
  const open = async () => {
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${origin}/?tab=board`);
    await page.waitForSelector('[data-map-board="east"]', { state: 'attached' });
    await page.evaluate(() => document.querySelector('[data-map-board="east"]').click());
    await page.waitForSelector('[data-sb-card="bridge"]');
  };
  await open();
  // An alternative of the bridge shares its asset.
  await page.click('[data-sb-card="bridge"] .sb-card-name');
  await page.keyboard.press('Control+d');
  await page.waitForSelector('dialog[open] [name=name]');
  await page.fill('dialog [name=name]', 'Wide');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
  const alt = (await concept()).cards.find((c) => c.alternativeOf === 'bridge');
  const original = await assetOf('bridge');
  const stone = await assetOf('stone');
  assert.equal((await assetOf(alt.id)).id, original.id, 'the alternative shares the asset');
  // Rename it and add manual links.
  await api(`/api/assets/${original.id}`, { name: 'East Approach Bridge' });
  await api(`/api/assets/${original.id}/dependencies`, { asset: stone.id });
  await api(`/api/assets/${original.id}/representations`, { role: 'unreal', ref: { path: '/Game/Bridge' } });
  // Remove the original card, wait for the save, undo.
  await page.click('[data-sb-card="bridge"] .sb-card-name');
  await page.keyboard.press('Delete');
  // The alternative was branched from it, so removal asks first (19-B).
  await page.waitForSelector('dialog[open] [data-sb-impact]');
  assert.match(await page.textContent('dialog[open] [data-sb-impact]'), /Wide.*branched from it|branched from it/);
  await page.click('dialog[open] button[type=submit]');
  await page.waitForTimeout(900);
  assert.ok(!(await concept()).cards.some((c) => c.id === 'bridge'), 'the removal was saved');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(900);
  assert.ok((await concept()).cards.some((c) => c.id === 'bridge'), 'undo was saved');
  // Restart Hoard on the same workspace.
  await page.close();
  server.kill();
  await new Promise((resolve) => server.once('exit', resolve));
  ({ server, origin: started } = start());
  origin = await started;
  page = await browser.newPage({ viewport: { width: 1400, height: 820 } });
  await open();
  for (const id of ['bridge', alt.id]) {
    const asset = await assetOf(id);
    assert.equal(asset.id, original.id, `${id} resolves to the original asset after undo and restart`);
  }
  const restored = await api(`/api/assets/${original.id}`);
  assert.equal(restored.name, 'East Approach Bridge');
  assert.deepEqual(restored.dependencies.map((d) => [d.asset, d.origin]), [[stone.id, 'manual']]);
  assert.ok(restored.representationList.some((r) => r.role === 'unreal' && r.ref.path === '/Game/Bridge'));
  assert.deepEqual(restored.placements.map((p) => p.card).sort(), ['bridge', alt.id].sort());
  assert.deepEqual(restored.revisionHistory.slice(0, original.revisionHistory.length).map((r) => r.id),
    original.revisionHistory.map((r) => r.id), 'the revision history is intact');
  assert.ok(restored.revisionHistory.some((r) => r.id === 'bridge-1'));
  assert.equal((await api('/api/assets')).assets.filter((a) => /Bridge/.test(a.name)).length, 1, 'one bridge asset');
  // A plain duplicate is a new asset.
  await page.click('[data-sb-card="bridge"] .sb-card-name');
  await page.keyboard.press('Control+d');
  await page.waitForSelector('dialog[open] button[value=duplicate]');
  await page.click('dialog button[value=duplicate]');
  await page.waitForTimeout(900);
  const copy = (await concept()).cards.find((c) => c.copiedFrom === 'bridge');
  assert.ok(copy, 'duplicated');
  assert.notEqual((await assetOf(copy.id)).id, original.id, 'a plain duplicate gets a new asset ID');
  assert.deepEqual(errors, []);
  console.log('PASS browser identity: rename, remove, save, undo and restart keep one asset; a duplicate is new');
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
