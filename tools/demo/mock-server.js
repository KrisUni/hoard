// Hoard demo: a stand-in for Hoard's Python server, running in the browser.
// The UI is the real Hoard front end. This file answers its /api calls, keeps the board in this browser,
// stores uploads in memory, and plays a demo agent that returns a draft a few seconds after a job is queued.
(() => {
  const FIXTURES = /*FIXTURES*/null;
  const STORE = 'hoard-demo-v1';
  const BASE = new URL('.', location.href);
  const STATIC = ['/storyboard-art/', '/thumb/', '/drafts/', '/file/', '/vendor/'];
  const realFetch = window.fetch.bind(window);
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const now = () => new Date().toISOString().replace(/\.\d+Z$/, '+00:00');
  const hex = (n = 16) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');

  // ----- state, kept in this browser -----
  let state;
  function fresh() {
    return { boards: { revision: 1, data: clone(FIXTURES.boards) }, library: { revision: 1, data: { aliases: {}, archived: [] } },
      jobs: [], assets: clone(FIXTURES.assets), details: clone(FIXTURES.details) };
  }
  try { state = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch { state = null; }
  if (!state?.boards?.data?.boards) state = fresh();
  const persist = () => { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* storage full: keep in memory */ } };
  window.hoardDemoReset = () => { try { localStorage.removeItem(STORE); } catch {} location.reload(); };

  // Uploads live in memory for this visit (a reload keeps the board, not files you added).
  const uploads = new Map();  // '/drafts/<sha>.<ext>' -> { bytes: Uint8Array, type }
  const dataURLs = new Map();
  const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', glb: 'model/gltf-binary', json: 'application/json', obj: 'text/plain' };

  function staticURL(path) {
    // /thumb/examples%2Fspan.jpg -> thumb/examples/span.jpg beside this page
    const clean = decodeURIComponent(path.replace(/[?#].*$/, '')).replace(/^\/+/, '');
    return new URL(clean, BASE).href;
  }
  function fixURL(value) {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return value;
    const path = value.replace(/[?#].*$/, '');
    if (uploads.has(path)) return dataURL(path);
    return STATIC.some((prefix) => value.startsWith(prefix)) ? staticURL(value) : value;
  }
  function dataURL(path) {
    if (dataURLs.has(path)) return dataURLs.get(path);
    const { bytes, type } = uploads.get(path);
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const url = `data:${type};base64,${btoa(text)}`;
    dataURLs.set(path, url);
    return url;
  }

  // Images and links the UI writes with server paths.
  const srcDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', { ...srcDescriptor, set(value) { srcDescriptor.set.call(this, fixURL(value)); } });
  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if ((name === 'src' || name === 'href') && typeof value === 'string') value = fixURL(value);
    return setAttribute.call(this, name, value);
  };
  const fixNode = (node) => {
    if (node.nodeType !== 1) return;
    for (const element of [node, ...node.querySelectorAll('img[src^="/"],source[src^="/"],a[href^="/"],[style*="url("]')]) {
      for (const name of ['src', 'href']) {
        const value = element.getAttribute?.(name);
        if (value && value.startsWith('/') && fixURL(value) !== value) setAttribute.call(element, name, fixURL(value));
      }
      const style = element.getAttribute?.('style');
      if (style && /url\(["']?\//.test(style)) setAttribute.call(element, 'style', style.replace(/url\((["']?)(\/[^"')]+)\1\)/g, (_, q, url) => `url(${q}${fixURL(url)}${q})`));
    }
  };
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') fixNode(record.target);
      else record.addedNodes.forEach(fixNode);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'href', 'style'] });

  // ----- the API -----
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const notHere = (what = 'This') => json({ error: `${what} is not available in the demo. It needs Hoard running on your computer.` }, 501);
  async function body(init, request) {
    if (init?.body !== undefined) return init.body;
    return request ? await request.clone().arrayBuffer() : undefined;
  }
  async function bytesOf(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
    if (typeof value === 'string') return new TextEncoder().encode(value);
    return new Uint8Array(0);
  }
  async function jsonBody(init, request) {
    const raw = await body(init, request);
    if (raw === undefined) return {};
    return JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(await bytesOf(raw)));
  }
  async function storeUpload(name, bytes) {
    const ext = (name.split('.').pop() || '').toLowerCase();
    if (!TYPES[ext] && !['fbx', 'blend', 'zip', 'mp4', 'webm', 'tga', 'exr', 'tif', 'tiff', 'bmp'].includes(ext)) return json({ error: 'This draft file type is unsupported.' }, 400);
    if (ext === 'json') { try { const doc = JSON.parse(new TextDecoder().decode(bytes)); if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw 0; } catch { return json({ error: 'Shared data must be a JSON object.' }, 400); } }
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
    const url = `/drafts/${digest}.${ext}`;
    uploads.set(url, { bytes, type: TYPES[ext] || 'application/octet-stream' });
    return json({ url, sha256: digest, name });
  }

  // The demo agent: queued -> working -> ready with one draft, the wide-deck model.
  function advance(job) {
    const step = (status, message, extra = () => {}) => {
      const current = state.jobs.find((item) => item.id === job.id);
      if (!current || !['queued', 'working'].includes(current.status)) return;
      extra(current);
      current.status = status; current.updated = now();
      current.activity.push({ at: now(), status, message });
      persist();
    };
    setTimeout(() => step('working', 'Demo agent is working on this brief'), 2500);
    setTimeout(() => step('ready', 'Demo agent returned one draft', (current) => {
      current.results.push({ url: FIXTURES.agentDraft, sha256: FIXTURES.agentDraft.slice(8, 72), name: `${(current.route?.cardName || 'Draft').replace(/\W+/g, '-')}-agent-draft.glb`, earlier: false, created: now() });
    }), 6000);
  }
  function makeJob(payload, parent) {
    const id = hex();
    const job = { stage: payload.stage, board: payload.board, revision: payload.revision || '', context: payload.context || '', request: payload.request || '',
      maxVariants: payload.maxVariants || 1, kind: payload.kind || 'manual', settings: payload.settings || {}, dependencies: payload.dependencies || [],
      route: payload.route || {}, id, status: 'queued', created: now(), updated: now(),
      inputs: (payload.inputs || []).map((input, index) => ({ name: input.name, index, sha256: hex(32), bytes: 0, ...(input.role && { role: input.role }) })),
      inputOrigin: id, parent: parent?.id || null, results: [], message: null, cost: { amount: 0, currency: 'USD', scope: 'Hoard' },
      activity: [{ at: now(), status: 'queued', message: 'Queued in the demo. A demo agent picks it up in a moment.' }], bridgeKey: `k${hex(20)}` };
    state.jobs.unshift(job);
    persist();
    advance(job);
    return job;
  }

  // The demo Blender (Canvas 1.22, 1.23): pairing the extension in Connections makes a stand-in Blender send the
  // wide-deck model for Whitebox's Main Bridge and one camera a few seconds later, as the real extension would.
  function connectionsSummary() {
    const agent = (id, name) => ({ id, name, kind: 'agent', detected: false, connected: false, live: false, automatic: false, managed: false, model: '',
      detail: 'Pairing an agent needs Hoard running on your computer.', serverName: '' });
    const paired = !!state.blenderCode;
    return { workspace: 'Demo workspace (in this browser)', clients: [agent('codex', 'Codex'), agent('claude', 'Claude Code'), agent('antigravity', 'Antigravity'),
      { id: 'blender', name: 'Blender', kind: 'engine', detected: false, connected: false, live: false, automatic: false, managed: false, model: '', serverName: '',
        extension: paired, extensionLive: paired,
        detail: paired ? 'Extension live: a stand-in Blender is connected in this demo.' : 'Pair the Hoard extension for Blender to send drafts and cameras.' },
      { id: 'unreal', name: 'Unreal Engine', kind: 'engine', detected: false, connected: false, live: false, automatic: false, managed: false, model: '', serverName: '',
        extension: !!state.unrealCode, extensionLive: !!state.unrealCode,
        detail: state.unrealCode ? 'Editor script live: a stand-in Unreal is connected in this demo.' : 'Pair the Hoard editor script for Unreal to see where assets are used and bring cameras in.' }] };
  }
  // The demo Unreal (Canvas 1.24): pairing the editor script makes a stand-in Unreal send its open level a few
  // seconds later: the Bridge actor and one CineCamera, as "Send level to Hoard" would. It never receives anything.
  const UNREAL_BRIDGE = '/Game/EastApproach/SM_Bridge';
  function bridgeAsset() {
    return (state.assets || []).find((asset) => /bridge/i.test(asset.name || '')) || null;
  }
  function demoUnrealSend() {
    state.unrealLevels = [{ level: '/Game/EastApproach/Maps/EastApproach', project: 'EastApproach', engine: '5.4.4', by: 'Stand-in Unreal', at: now(),
      actors: [{ name: 'StaticMeshActor_12', label: 'Bridge_Main', class: 'StaticMeshActor', assets: [UNREAL_BRIDGE],
        unreal: { location: [0, -200, 0], rotation: [0, -90, 0], scale: [1, 1, 1] }, location: [0, 2, 0], rotation: [0.707107, 0, 0, 0.707107] }],
      // Sent as location (0, 1400, 300) cm, rotation pitch -12°, yaw -90°, 35 mm on a 36 × 20.25 mm filmback.
      cameras: [{ id: 'ue-5f1c0a9e2b7d4c31', name: 'Shot 010', projection: 'perspective', position: [0, -14, 3], rotation: [0.777146, 0.62932, 0, 0],
        euler: [78, 0, 0], target: [0, -4.21852, 0.92088], lens: 35, sensor: 36, fov: 32.269, aspect: 1.777778, units: 'metres', axes: 'z-up',
        created: now(), fromUnreal: { level: '/Game/EastApproach/Maps/EastApproach', actor: 'CineCameraActor_1' } }] }];
    persist();
  }
  // 1.25: a capture request waits; when the stand-in Unreal is paired it "runs" it a few seconds later and sends back
  // an image with a report, as Hoard, Run captures would.
  function demoCaptureRequest(body) {
    const owner = state.boards.data.boards.find((b) => b.id === body.board);
    if (!owner?.frames?.[body.stage]) return { error: 'That phase is no longer on the board.' };
    const cameras = (owner.cameras || []).filter((camera) => (body.cameras || []).includes(camera.id));
    if (!cameras.length) return { error: 'Choose a board camera.' };
    const card = body.card ? owner.frames[body.stage].cards.find((c) => c.id === body.card) : null;
    const linked = body.source?.card === 'bridge' || /bridge/i.test(card?.caption || '');
    const jobs = cameras.map((camera) => {
      const job = { id: hex(), kind: 'capture', board: owner.id, stage: body.stage, revision: card?.revisionId || '', status: 'queued', created: now(), updated: now(),
        request: `Capture in Unreal from ${camera.name}.`, maxVariants: 1, inputs: [], dependencies: [], settings: {}, results: [],
        route: card ? { card: card.id, cardName: card.caption || 'Card', revision: card.revisionId || '' } : { cardName: '', revision: '' },
        capture: { camera, resolution: body.resolution || [1920, 1080], paths: linked ? [UNREAL_BRIDGE] : [] },
        message: 'Waiting for Unreal: in the editor, choose Hoard, Run captures.', activity: [{ at: now(), status: 'queued', message: 'Capture requested.' }],
        cost: { amount: 0, currency: 'USD', scope: 'Hoard' }, bridgeKey: null };
      state.jobs.unshift(job);
      if (state.unrealCode) setTimeout(() => demoRunCapture(job.id), 4000);
      return job;
    });
    persist();
    return { jobs, paired: !!state.unrealCode, message: `${jobs.length} capture${jobs.length === 1 ? '' : 's'} waiting for Unreal. In the editor, choose Hoard, Run captures.` };
  }
  function demoRunCapture(id) {
    const job = state.jobs.find((item) => item.id === id);
    if (!job || job.status !== 'queued') return;
    const name = job.capture.camera.name || 'Camera';
    const linked = job.capture.paths.length > 0;
    const findings = [{ status: 'ok', text: `Captured from ${name} as saved on the board.` },
      ...(linked ? [{ status: 'ok', text: `${UNREAL_BRIDGE} is placed 1 time in EastApproach.` }, { status: 'ok', text: `${UNREAL_BRIDGE} has 3 direct dependencies.` }]
        : [{ status: 'info', text: "This card's asset is not linked to an Unreal path, so Hoard cannot tell whether it is in this level." }]),
      { status: 'check', text: 'The level uses auto exposure: the stand-in capture shows a fixed exposure. Compare brightness in the game.' },
      { status: 'info', text: "A scene capture uses the camera's view and post-process settings. Auto exposure, some lighting features, gameplay and performance are not reproduced: check them in the game." }];
    Object.assign(job, { status: 'ready', updated: now(), message: 'Captured in Unreal. Add it on the board to review it as a draft.',
      results: [{ url: '/storyboard-art/whitebox.jpg', sha256: 'demo-capture', name: `${name} - EastApproach.png`, earlier: false, created: now() }],
      source: { report: { level: '/Game/EastApproach/Maps/EastApproach', engine: '5.4.4', project: 'EastApproach', by: 'Stand-in Unreal', at: now(),
        camera: { id: job.capture.camera.id, name }, size: [1920, 1080], findings } } });
    job.activity.push({ at: now(), status: 'ready', message: 'Captured in the stand-in Unreal.' });
    persist();
  }
  // 1.26: a staged plan waits for its tool; when that tool's stand-in is paired it "presses" Apply a few seconds later:
  // every reviewed object is applied from where the review found it, as Apply plan would after its dry run.
  function demoStagePlan(body) {
    const owner = state.boards.data.boards.find((b) => b.id === body.board);
    if (!owner?.frames?.[body.stage]) return { error: 'That phase is no longer on the board.' };
    if (!['blender', 'unreal'].includes(body.tool)) return { error: 'Choose Blender or Unreal.' };
    if (!Array.isArray(body.steps) || !body.steps.length || body.steps.length > 10) return { error: 'Choose 1 to 10 reviews.' };
    const steps = [];
    for (const item of body.steps) {
      const frame = owner.frames[item.stage];
      const card = frame?.cards.find((c) => c.id === item.card);
      const index = (card?.revisions || []).findIndex((r) => r.id === item.revision);
      const entries = (card?.revisions[index]?.spatial3d?.transforms || []).filter((t) => t.original && t.proposed)
        .map((t) => ({ object: t.object || 'Object', original: t.original, proposed: t.proposed }));
      if (!entries.length) return { error: 'A chosen revision has no saved review with proposed changes.' };
      const approval = (frame.approvals || []).find((a) => a.id === frame.approvalId);
      steps.push({ stage: item.stage, card: card.id, cardName: card.caption || 'Card', revision: item.revision, version: index + 1,
        title: card.revisions[index].title || '', approved: approval?.cardId === card.id && approval.revisionId === item.revision, entries });
    }
    const target = body.tool === 'unreal' ? { project: body.project, level: body.level } : null;
    if (target && !state.unrealLevels?.some(item => item.level === target.level && item.project === target.project)) {
      return { error: 'Choose a level sent from Unreal.' };
    }
    const where = body.tool === 'blender' ? 'Blender' : 'Unreal';
    const job = { id: hex(), kind: 'apply', board: owner.id, stage: body.stage, revision: '', status: 'queued', created: now(), updated: now(),
      request: `Apply in ${where}.`, maxVariants: 1, inputs: [], dependencies: [], settings: {}, results: [], route: {},
      plan: { tool: body.tool, by: '', steps, target },
      message: `Waiting for ${where}.`, activity: [{ at: now(), status: 'queued', message: 'Plan staged.' }],
      cost: { amount: 0, currency: 'USD', scope: 'Hoard' }, bridgeKey: null };
    state.jobs.unshift(job);
    const paired = body.tool === 'blender' ? !!state.blenderCode : !!state.unrealCode;
    if (paired) setTimeout(() => demoRunPlan(job.id), 4000);
    persist();
    return { job, paired, message: `Plan staged for ${where}: ${steps.length} step${steps.length === 1 ? '' : 's'}. `
      + (body.tool === 'blender' ? 'In Blender, press Apply plan in the Hoard panel.' : 'In Unreal, choose Hoard, Apply plans.') };
  }
  function demoRunPlan(id) {
    const job = state.jobs.find((item) => item.id === id);
    if (!job || job.status !== 'queued') return;
    const unreal = job.plan.tool === 'unreal';
    const steps = job.plan.steps.map((step) => ({ stage: step.stage, card: step.card, cardName: step.cardName, revision: step.revision,
      version: step.version, title: step.title, objects: step.entries.map((e) => ({ object: e.object, before: e.original, after: e.proposed })), skipped: [] }));
    const count = new Set(steps.flatMap((step) => step.objects.map((o) => o.object))).size;
    Object.assign(job, { status: 'ready', updated: now(), message: `Applied ${count} change${count === 1 ? '' : 's'}. Restore is available in the tool.`,
      applied: { format: 'hoard-plan-v1', tool: job.plan.tool, by: unreal ? 'Stand-in Unreal' : 'Stand-in Blender', at: now(),
        file: unreal ? job.plan.target?.level || '/Game/EastApproach/Maps/EastApproach' : '/projects/east-approach/Bridge.blend', engine: unreal ? '5.4.4' : '5.2.6', steps, stopped: null } });
    job.activity.push({ at: now(), status: 'ready', message: `Applied in the stand-in ${unreal ? 'Unreal' : 'Blender'}.` });
    persist();
  }
  function unrealAsset(id) {
    const linked = bridgeAsset()?.id === id;
    const actors = linked ? (state.unrealLevels || []).flatMap((level) => level.actors.map((actor) => ({ level: level.level, at: level.at, ...actor }))) : [];
    return { asset: id, paths: linked ? [UNREAL_BRIDGE] : [], projects: 0, levels: [], actors, scanned: '' };
  }
  function demoBlenderSend() {
    const owner = state.boards.data.boards.find((b) => b.title === 'East Approach') || state.boards.data.boards[0];
    const card = owner?.frames?.whitebox?.cards?.find((c) => c.kind !== 'note' && !c.branch && /bridge/i.test(c.caption || ''))
      || owner?.frames?.whitebox?.cards?.find((c) => c.kind !== 'note');
    if (!card) return;
    const id = hex();
    // 1.23: the stand-in Blender applied the card's latest saved 3D review before sending, and the draft says so.
    const revisions = card.revisions || [];
    const reviewIndex = revisions.map((r) => !!r.spatial3d?.transforms?.length).lastIndexOf(true);
    const review = revisions[reviewIndex];
    const change = review?.spatial3d.transforms[0];
    const applied = change ? { format: 'hoard-applied-v1', board: owner.id, stage: 'whitebox', card: card.id, revision: review.id, version: reviewIndex + 1,
      title: review.title || '', by: 'Stand-in Blender', at: now(),
      objects: [{ object: change.object, before: change.original, after: change.proposed }], skipped: [] } : null;
    state.jobs.unshift({ id, kind: 'extension', board: owner.id, stage: 'whitebox', revision: card.revisionId, status: 'ready', created: now(), updated: now(),
      request: 'Sent from Blender (Bridge.blend): Bridge.glb and 1 camera.', maxVariants: 1, inputs: [], dependencies: [], settings: {},
      results: [{ url: FIXTURES.agentDraft, sha256: FIXTURES.agentDraft.slice(8, 72), name: 'Bridge.glb', earlier: false, created: now() }],
      cameras: [{ name: 'Blender view', projection: 'perspective', position: [0, -14, 3], rotation: [0.766044, 0.642788, 0, 0], euler: [80, 0, 0],
        target: [0, -0.21, 0.54], lens: 35, sensor: 36, fov: 32.269, aspect: 1.777778, units: 'metres', axes: 'z-up' }],
      route: { card: card.id, cardName: card.caption || 'Card', revision: card.revisionId },
      source: { file: '/home/you/projects/east/Bridge.blend', objects: ['Deck', 'Pillar_4.5'], scope: 'selection', blender: '5.2.6 LTS', ...(applied && { applied }) },
      message: 'Sent from Blender. Add it on the board to review it as a draft.', activity: [{ at: now(), status: 'ready', message: 'Sent from Blender.' }],
      cost: { amount: 0, currency: 'USD', scope: 'Hoard' }, bridgeKey: null });
    persist();
  }

  async function api(method, url, init, request) {
    const path = url.pathname;
    if (path === '/api/workspace/boards' || path === '/api/workspace/library') {
      const key = path.endsWith('boards') ? 'boards' : 'library';
      if (method === 'GET') return json(state[key]);
      const { revision, data } = await jsonBody(init, request);
      if (revision !== state[key].revision) return json({ error: 'This workspace changed in another tab.', current: state[key] }, 409);
      state[key] = { revision: revision + 1, data };
      persist();
      return json(state[key]);
    }
    if (path === '/api/upload' && method === 'POST') return storeUpload(url.searchParams.get('name') || 'upload.bin', await bytesOf(await body(init, request)));
    if (path === '/api/jobs' && method === 'GET') return json({ ...FIXTURES.jobsMeta, jobs: state.jobs });
    if (path === '/api/jobs' && method === 'POST') {
      const payload = await jsonBody(init, request);
      return json(makeJob(payload));
    }
    const jobMatch = path.match(/^\/api\/jobs\/([0-9a-f]+)(?:\/(\w+))?$/);
    if (jobMatch) {
      const job = state.jobs.find((item) => item.id === jobMatch[1]);
      if (!job) return json({ error: 'Not found' }, 404);
      const action = jobMatch[2];
      if (method === 'GET' && !action) return json(job);
      if (action === 'log') return json({ lines: job.progress?.lines || [] });
      if (action === 'dismiss' && ['extension', 'capture', 'apply'].includes(job.kind)) job.dismissed = true;
      else if (action === 'cancel' && job.kind === 'apply' && job.status !== 'queued') return json({ error: 'Only a plan that is still waiting can be cancelled.' }, 400);
      else if (action === 'cancel') { job.status = 'cancelled'; job.activity.push({ at: now(), status: 'cancelled', message: null }); }
      else if (action === 'finish') { job.status = 'ready'; job.activity.push({ at: now(), status: 'ready', message: null }); }
      else if (action === 'retry') { persist(); return json(makeJob(job, job)); }
      else if (action === 'result') {
        const { name, data } = await jsonBody(init, request);
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const stored = await (await storeUpload(name, bytes)).json();
        if (!stored.url) return json(stored, 400);
        job.results.push({ url: stored.url, sha256: stored.sha256, name, earlier: false, created: now() });
        job.status = 'ready';
      } else if (action === 'input') return notHere('Downloading shared inputs');
      job.updated = now();
      persist();
      return json(job);
    }
    if (path === '/api/assets' && method === 'GET') return json({ ...FIXTURES.assetsMeta, assets: state.assets });
    const assetMatch = path.match(/^\/api\/assets\/([^/]+)(\/.*)?$/);
    if (assetMatch) {
      const id = decodeURIComponent(assetMatch[1]);
      const detail = state.details[id];
      if (!detail) return json({ error: 'Not found' }, 404);
      if (method === 'POST' && !assetMatch[2]) {
        const change = await jsonBody(init, request);
        for (const key of ['name', 'type']) if (typeof change[key] === 'string') { detail[key] = change[key]; const row = state.assets.find((a) => a.id === id); if (row) row[key] = change[key]; }
        persist();
      } else if (method === 'POST') return notHere('Editing asset links');
      return json(detail);
    }
    if (path === '/api/clipdata' || path === '/api/snapshot' || path === '/api/reveal' || path === '/api/relink' || path === '/api/rescan') return notHere();
    if (path === '/api/connections' && method === 'GET') return json(connectionsSummary());
    const blender = path.match(/^\/api\/connections\/blender\/(pair|code|unpair)$/);
    if (blender) {
      const action = blender[1];
      if (action === 'pair') {
        if (state.blenderCode) return json({ error: 'The extension is already paired. Unpair first to issue a new code.' }, 400);
        state.blenderCode = `hoard:8765:demo${hex(20)}`;
        setTimeout(demoBlenderSend, 3000);
      } else if (!state.blenderCode) return json({ error: 'Pair the Blender extension first.' }, 400);
      if (action === 'unpair') { state.blenderCode = null; persist(); return json({ client: connectionsSummary().clients[3], message: 'Blender extension unpaired. Its code no longer works.' }); }
      persist();
      return json({ client: connectionsSummary().clients[3], code: state.blenderCode,
        message: action === 'pair' ? 'Pairing code created. In the demo, a stand-in Blender sends a draft and a camera in a few seconds.' : 'Pairing code for this workspace. Keep it private.' });
    }
    const unreal = path.match(/^\/api\/connections\/unreal\/(pair|code|unpair)$/);
    if (unreal) {
      const action = unreal[1];
      if (action === 'pair') {
        if (state.unrealCode) return json({ error: 'The Unreal editor script is already paired. Unpair first to issue a new code.' }, 400);
        state.unrealCode = `hoard:8765:demo${hex(20)}`;
        setTimeout(demoUnrealSend, 3000);
      } else if (!state.unrealCode) return json({ error: 'Pair the Unreal editor script first.' }, 400);
      if (action === 'unpair') { state.unrealCode = null; persist(); return json({ client: connectionsSummary().clients[4], message: 'Unreal editor script unpaired. Its code no longer works.' }); }
      persist();
      return json({ client: connectionsSummary().clients[4], code: state.unrealCode,
        message: action === 'pair' ? 'Pairing code created. In the demo, a stand-in Unreal sends its open level in a few seconds.' : 'Pairing code for this workspace. Keep it private.' });
    }
    if (path === '/api/apply-data/plan' && method === 'POST') { const result = demoStagePlan(await jsonBody(init, request)); return json(result, result.error ? 400 : 200); }
    if (path === '/api/unreal-data/capture' && method === 'POST') return json(demoCaptureRequest(await jsonBody(init, request)));
    if (path === '/api/unreal-data/cameras') return json({ levels: state.unrealLevels || [] });
    if (path === '/api/unreal-data/paths') return json({ paths: state.unrealLevels ? ['/Game/EastApproach/SM_Railing', '/Game/EastApproach/SM_Rock'] : [] });
    const unrealMatch = path.match(/^\/api\/unreal-data\/asset\/([^/]+)$/);
    if (unrealMatch) return json(unrealAsset(decodeURIComponent(unrealMatch[1])));
    if (path.startsWith('/api/unreal/')) return notHere('The Unreal editor script');
    if (path === '/api/blender/extension.zip') return notHere('Downloading the extension');
    if (path.startsWith('/api/connections/')) return notHere('Pairing an agent');
    if (path.startsWith('/api/previews/')) return notHere('Generating previews (needs Blender)');
    const recorded = FIXTURES.get[path + url.search] || FIXTURES.get[path];
    if (method === 'GET' && recorded) return json(recorded.body, recorded.status);
    return method === 'GET' ? json({}) : notHere();
  }

  // The extension zip is served by a real Hoard only.
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href*="/api/blender/extension.zip"], a[href*="/api/unreal/extension.zip"]');
    if (!link) return;
    event.preventDefault();
    window.alert(link.href.includes('unreal')
      ? 'Downloading the Unreal editor script needs Hoard running on your computer: Connections, Unreal Engine, Download editor script.'
      : 'Downloading the Blender extension needs Hoard running on your computer: Connections, Blender, Download extension.');
  }, true);

  window.fetch = async function (input, init) {
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input), location.href);
    const method = (init?.method || request?.method || 'GET').toUpperCase();
    if (url.origin === location.origin && url.pathname.startsWith('/api/')) {
      await new Promise((resolve) => setTimeout(resolve, 40));
      try { return await api(method, url, init, request); } catch (error) { return json({ error: error.message || 'Demo server error' }, 500); }
    }
    if (url.origin === location.origin && uploads.has(url.pathname)) {
      const { bytes, type } = uploads.get(url.pathname);
      return new Response(bytes.slice(), { headers: { 'Content-Type': type } });
    }
    // Models ship as base64 text beside the page (the host serves no .glb files).
    const model = url.pathname.match(/\/drafts\/([0-9a-f]{64}\.glb)$/);
    if (url.origin === location.origin && model) {
      const text = await (await realFetch(new URL(`drafts/${model[1]}.txt`, BASE))).text();
      const bytes = Uint8Array.from(atob(text.trim()), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: { 'Content-Type': 'model/gltf-binary' } });
    }
    if (url.origin === location.origin && STATIC.some((prefix) => url.pathname.startsWith(prefix)) && !url.href.startsWith(BASE.href)) {
      return realFetch(staticURL(url.pathname), request ? undefined : init);
    }
    return realFetch(input, init);
  };
})();
