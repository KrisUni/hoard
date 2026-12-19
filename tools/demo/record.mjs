// Records the demo fixtures: starts Hoard on a temporary workspace with the East Approach demo board, drives the UI
// in Chromium, and saves every API response and asset it needs. Usage: NODE_PATH=<global node_modules> node tools/demo/record.mjs [out]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync as makeDir } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { glb } = await import('../../tests/glb-fixture.mjs');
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
  // A bridge: 12 m deck on a pillar.
  const bridge = await upload('bridge.glb', glb([['Deck', [-6, -1.5, 2.6], [6, 1.5, 3]], ['Pillar', [-.4, -.4, 0], [.4, .4, 2.6]], ['Ground', [-9, -5, -.2], [9, 5, 0]]]));
  const wide = await upload('wide.glb', glb([['Deck', [-6, -2.5, 2.6], [6, 2.5, 3]], ['Pillar', [-.4, -.4, 0], [.4, .4, 2.6]], ['Ground', [-9, -5, -.2], [9, 5, 0]]]));
  const tilt = (deg) => [0, 0, Math.sin(deg * Math.PI / 360), Math.cos(deg * Math.PI / 360)];
  const ramps = await upload('ramps.glb', glb([
    ['Ramp 30°', [-2, -9, -.1], [2, -6, .1], { rotation: tilt(30) }],
    ['Ramp 30° squeezed to half width', [-2, -4, -.1], [2, -1, .1], { rotation: tilt(30), parentScale: [.5, 1, 1] }],
    ['Ramp 40°', [-2, 1, -.1], [2, 4, .1], { rotation: tilt(40) }],
    ['Ramp 48°', [-2, 6, -.1], [2, 9, .1], { rotation: tilt(48) }],
  ]));
  const at = (x) => ({ location: [x, 0, 0], rotation: [1, 0, 0, 0], scale: [1, 1, 1] });
  const moved = (x) => ({ version: 1, axes: 'z-up', units: 'metres', transforms: [{ node: 1, object: 'Pillar', original: at(0), proposed: at(x) }], pins: [], strokes: [], masks: [], measurements: [] });
  const rev = (id, url, extra = {}) => ({ id, title: 'Bridge', url, kind: 'Blockout draft', created: '2026-12-18T10:00:00Z', ...extra });
  const revisions = [rev('b-1', bridge, { created: '2026-12-16T10:00:00Z' }),
    rev('b-2', bridge, { parent: 'b-1', jobId: 'job-demo-pillar', spatial3d: moved(2), notes: '3D review · 1 proposed transform', created: '2026-12-17T10:00:00Z' }),
    rev('b-3', bridge, { parent: 'b-2', spatial3d: moved(5), notes: '3D review · 1 proposed transform' })];
  const frame = (cards = [], extra = {}) => ({ question: '', cards, pick: null, evidence: {}, approvals: [], approvalId: null, ...extra });
  const frames = Object.fromEntries(['concept', 'whitebox', 'build', 'surface', 'game', 'review'].map((s) => [s, frame()]));
  const approval = (id, cardId, revision) => ({ id, cardId, revisionId: revision.id, rationale: 'Reads well from the approach.', checks: {}, dependencies: [], created: '2026-12-18T11:00:00Z', snapshot: { caption: 'Bridge', revision, brief: '', notes: [] } });
  frames.concept = frame([{ id: 'art', kind: 'draft', x: 20, y: 10, w: 340, h: 200, caption: 'Concept · Span', revisionId: 'c-1', revisions: [{ id: 'c-1', title: 'Span', url: '/storyboard-art/span.jpg', kind: 'Concept art' }] }],
    { question: 'Which crossing reads best?', pick: 'art', approvals: [approval('ac', 'art', { id: 'c-1', title: 'Span', url: '/storyboard-art/span.jpg', kind: 'Concept art' })], approvalId: 'ac' });
  frames.whitebox = frame([
    { id: 'bridge', kind: 'draft', x: 20, y: 10, w: 340, h: 200, caption: 'Bridge', revisionId: 'b-3', revisions },
    { id: 'narrow', kind: 'note', x: 20, y: 300, w: 230, h: 130, caption: 'Deck', text: 'Keep the deck narrow', private: false },
    { id: 'scale', kind: 'note', x: 270, y: 300, w: 230, h: 130, caption: 'Scale', text: 'Human scale everywhere', private: false, global: true },
    { id: 'bridge-a', kind: 'draft', branch: 'lane-a', alternativeOf: 'bridge', x: 640, y: 10, w: 340, h: 200, caption: 'Bridge', revisionId: 'a-1',
      revisions: [rev('a-1', wide, { parent: 'b-3', branchedFrom: { cardId: 'bridge', revisionId: 'b-3' } })] },
    { id: 'widen', kind: 'note', branch: 'lane-a', x: 640, y: 300, w: 230, h: 130, caption: 'Deck', text: 'Widen the deck to 5 m', private: false, pin: { cardId: 'bridge-a', revisionId: 'a-1' } },
  ], { question: 'Does the crossing work at human scale?', pick: 'bridge', approvals: [approval('aw', 'bridge', revisions[0])], approvalId: 'aw',
    branches: [{ id: 'lane-a', letter: 'A', name: 'Wide deck', kind: 'object', from: ['bridge'], created: '2026-12-18T12:00:00Z' }] });
  frames.whitebox.cards.push({ id: 'ramps', kind: 'draft', x: 20, y: 470, w: 340, h: 200, caption: 'Ramp test', revisionId: 'r-1', revisions: [{ id: 'r-1', title: 'Ramps', url: ramps, kind: 'Draft' }] });
  const current = await api('/api/workspace/boards');
  await api('/api/workspace/boards', { revision: current.revision, data: { activeBoard: 'east', boards: [{ id: 'east', title: 'East Approach', recipe: 'location', stage: 'whitebox', brief: 'A footbridge over the ravine on the east approach.', frames }] } });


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
  for (const tab of await page.$$eval('#tabbar button[data-tab]', (l) => l.map((b) => b.dataset.tab))) {
    await page.evaluate((t) => document.querySelector(`#tabbar button[data-tab="${t}"]`).click(), tab);
    await page.waitForTimeout(1500);
  }
  await page.evaluate(() => document.querySelector('#tabbar button[data-tab="board"]')?.click());
  await page.waitForTimeout(800);
  await page.evaluate(() => document.querySelector('[data-map-board="east"]').click());
  await page.waitForTimeout(1500);
  await page.evaluate(() => document.querySelector('[data-sb-card="bridge"] [data-sb-action="focus3d"]').click());
  await page.waitForTimeout(3000);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  await page.click('[data-sb-card="bridge-a"] .sb-card-name');
  await page.evaluate(() => document.querySelector('.sb-work.is-active .sb-framehead [data-sb-action="agent"]').click());
  await page.waitForTimeout(1500);
  await page.fill('#agent-request', 'Widen the deck to 5 m.');
  await page.click('.agent-submit');
  await page.waitForTimeout(1500);
  const { jobs } = await api('/api/jobs');
  await api(`/api/jobs/${jobs[0].id}/result`, { name: 'Bridge-wide-v2.glb', data: Buffer.from('glTF').toString('base64') });
  recorded.__jobAfterResult = await api(`/api/jobs/${jobs[0].id}`);
  recorded.__jobsAfterResult = await api('/api/jobs');
  await page.click('.agent-close');
  // Asset detail of every asset.
  for (const asset of (await api('/api/assets')).assets) recorded[`/api/assets/${asset.id}`] = { status: 200, body: await api(`/api/assets/${asset.id}`) };
  writeFileSync(join(out, 'recorded.json'), JSON.stringify({ origin, recorded, binaries: [...binaries], posts, uploads: { bridge, wide, ramps } }, null, 1));
  // Fetch the binaries.
  const { mkdirSync } = await import('node:fs');
  for (const path of [...binaries, bridge, wide, ramps]) {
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
