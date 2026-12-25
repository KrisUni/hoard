// Records the demo fixtures: starts Hoard on a temporary workspace with an Almos demo board, drives the UI
// in Chromium, and saves every API response and asset it needs. Usage: NODE_PATH=<global node_modules> node tools/demo/record.mjs [out]
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync as makeDir } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), 'build', 'rec');
const facts = {};
makeDir(out, { recursive: true });
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const workspace = mkdtempSync(join(tmpdir(), 'hoard-demo-'));
const server = spawn('python3', ['server.py', '--demo', '--workspace', workspace, '--port', '0'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
const step = (name) => console.log('·', name);
try {
  const origin = await new Promise((resolve, reject) => {
    let text = '';
    server.stdout.on('data', (d) => { text += d; const m = text.match(/http:\/\/127\.0\.0\.1:\d+/); if (m) resolve(m[0]); });
    server.on('exit', (c) => reject(new Error(`exit ${c} ${text}`)));
  });
  const upload = async (name, bytes) => (await (await fetch(`${origin}/api/upload?name=${name}`, { method: 'POST', body: bytes })).json()).url;
  const api = async (path, body) => (await fetch(`${origin}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)).json();
  const almos = await upload('almos.glb', readFileSync(join(root, 'examples', 'almos', 'whitebox.glb')));
  const wide = (await api('/api/model-edit', { url: almos,
    changes: [{ node: 18, translation: [0, .9, -.1], rotation: [0, 0, 0, 1], euler: [0, 0, 0], scale: [1.3, 1, 1] }] })).url;  // Cloak_Back
  const at = (x) => ({ location: [x, -.16, 1.035], rotation: [.991445, 0, .130526, 0], scale: [1, 1, 1] });
  const moved = (x) => ({ version: 1, axes: 'z-up', units: 'metres', transforms: [{ node: 27, object: 'Satchel', original: at(-.12), proposed: at(x) }], pins: [], strokes: [], masks: [], measurements: [] });
  const rev = (id, url, extra = {}) => ({ id, title: 'Almos', url, kind: 'Blockout draft', created: '2026-12-18T10:00:00Z', ...extra });
  const revisions = [rev('b-1', almos, { created: '2026-12-16T10:00:00Z' }),
    rev('b-2', almos, { parent: 'b-1', jobId: 'job-demo-satchel', spatial3d: moved(-.2), notes: '3D review · 1 proposed transform', created: '2026-12-17T10:00:00Z' }),
    rev('b-3', almos, { parent: 'b-2', spatial3d: moved(-.3), notes: '3D review · 1 proposed transform' })];
  const frame = (cards = [], extra = {}) => ({ question: '', cards, pick: null, evidence: {}, approvals: [], approvalId: null, ...extra });
  const frames = Object.fromEntries(['concept', 'whitebox', 'build', 'surface', 'game', 'review'].map((s) => [s, frame()]));
  const approval = (id, cardId, revision) => ({ id, cardId, revisionId: revision.id, rationale: 'Reads well from a distance.', checks: {}, dependencies: [], created: '2026-12-18T11:00:00Z', snapshot: { caption: 'Almos', revision, brief: '', notes: [] } });
  frames.concept = frame([{ id: 'art', kind: 'draft', x: 20, y: 10, w: 340, h: 200, caption: 'Concept · Almos', revisionId: 'c-1', revisions: [{ id: 'c-1', title: 'Almos', url: '/storyboard-art/concept.jpg', kind: 'Concept art' }] }],
    { question: 'Which direction fits the Shadowlands?', pick: 'art', approvals: [approval('ac', 'art', { id: 'c-1', title: 'Almos', url: '/storyboard-art/concept.jpg', kind: 'Concept art' })], approvalId: 'ac' });
  frames.whitebox = frame([
    { id: 'almos', kind: 'draft', x: 20, y: 10, w: 340, h: 200, caption: 'Almos', revisionId: 'b-3', revisions },
    { id: 'cloak', kind: 'note', x: 20, y: 300, w: 230, h: 130, caption: 'Cloak', text: 'Keep the cloak narrow', private: false },
    { id: 'scale', kind: 'note', x: 270, y: 300, w: 230, h: 130, caption: 'Scale', text: 'He is 1.8 m tall everywhere', private: false, global: true },
    { id: 'almos-a', kind: 'draft', branch: 'lane-a', alternativeOf: 'almos', x: 640, y: 10, w: 340, h: 200, caption: 'Almos', revisionId: 'a-1',
      revisions: [rev('a-1', wide, { parent: 'b-3', branchedFrom: { cardId: 'almos', revisionId: 'b-3' } })] },
    { id: 'widen', kind: 'note', branch: 'lane-a', x: 640, y: 300, w: 230, h: 130, caption: 'Cloak', text: 'Widen the cloak by a third', private: false, pin: { cardId: 'almos-a', revisionId: 'a-1' } },
  ], { question: 'Does the silhouette read at game distance?', pick: 'almos', approvals: [approval('aw', 'almos', revisions[0])], approvalId: 'aw',
    branches: [{ id: 'lane-a', letter: 'A', name: 'Wide cloak', kind: 'object', from: ['almos'], created: '2026-12-18T12:00:00Z' }] });
  const current = await api('/api/workspace/boards');
  await api('/api/workspace/boards', { revision: current.revision, data: { activeBoard: 'almos', boards: [{ id: 'almos', title: 'Almos', recipe: 'location', walkthrough: true, stage: 'whitebox', brief: 'A wanderer of the Shadowlands, with a serpent ring and a sword on his back.', frames }] } });


  // Record every API GET and every binary asset the UI asks for.
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  const recorded = {}, binaries = new Set(), posts = [];
  page.on('response', async (response) => {
    const url = new URL(response.url());
    const req = response.request();
    if (url.origin !== origin) return;
    const key = url.pathname + url.search;
    if (req.method() === 'POST') { posts.push([key, req.postData()?.slice(0, 300), response.status()]); if (url.pathname.startsWith('/api/jobs')) { try { recorded['POST ' + key] = await response.json(); } catch {} } return; }
    if (url.pathname.startsWith('/api/')) { try { recorded[key] = { status: response.status(), body: await response.json() }; } catch { recorded[key] = { status: response.status(), text: true }; } }
    else if (!url.pathname.startsWith('/__ui__/') && !url.pathname.startsWith('/vendor/') && url.pathname !== '/') binaries.add(url.pathname);
  });
  await page.goto(`${origin}/?tab=board`);
  await page.waitForTimeout(2500);
  for (const tab of await page.$$eval('nav button[data-tab]', (l) => l.map((b) => b.dataset.tab))) {
    await page.evaluate((t) => document.querySelector(`nav button[data-tab="${t}"]`).click(), tab);
    await page.waitForTimeout(1500);
  }
  await page.evaluate(() => document.querySelector('#tabbar button[data-tab="board"]')?.click());
  await page.waitForTimeout(800);
  await page.evaluate(() => document.querySelector('[data-map-board="almos"]').click());
  await page.waitForTimeout(1500);
  await page.evaluate(() => document.querySelector('[data-sb-card="almos"] [data-sb-action="focus3d"]').click());
  await page.waitForTimeout(3000);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  await page.click('[data-sb-card="almos-a"] .sb-card-name');
  await page.evaluate(() => document.querySelector('.sb-work.is-active [data-sb-action="stage-settings"]').click());
  await page.click('dialog [data-sb-action="agent"]');
  await page.waitForTimeout(1500);
  await page.fill('#agent-request', 'Widen the cloak by a third.');
  await page.click('.agent-submit');
  await page.waitForTimeout(1500);
  const { jobs } = await api('/api/jobs');
  await api(`/api/jobs/${jobs[0].id}/result`, { name: 'Almos-wide-v2.glb', data: Buffer.from('glTF').toString('base64') });
  recorded.__jobAfterResult = await api(`/api/jobs/${jobs[0].id}`);
  recorded.__jobsAfterResult = await api('/api/jobs');
  await page.click('.agent-close');
  // Asset detail of every asset.
  for (const asset of (await api('/api/assets')).assets) recorded[`/api/assets/${asset.id}`] = { status: 200, body: await api(`/api/assets/${asset.id}`) };
  writeFileSync(join(out, 'recorded.json'), JSON.stringify({ origin, recorded, binaries: [...binaries], posts, uploads: { almos, wide } }, null, 1));
  // Fetch the binaries.
  const { mkdirSync } = await import('node:fs');
  for (const path of [...binaries, almos, wide]) {
    const r = await fetch(origin + path);
    if (!r.ok) { console.log('miss', path, r.status); continue; }
    const file = join(out, 'files', decodeURIComponent(path));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  }
  console.log('recorded', Object.keys(recorded).length, 'binaries', binaries.size);
} finally {
  await browser?.close();
  server.kill();
  rmSync(workspace, { recursive: true, force: true });
}
