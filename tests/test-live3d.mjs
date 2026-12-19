// Live 3D cards: double-click a model card to orbit it in place, F frames, Escape returns to the board.
import assert from 'node:assert/strict';
import {mountStoryboard} from '../web/storyboard.js';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window,document} = parseHTML('<html><body><main></main></body></html>');
Object.assign(globalThis, {window,document, CSS:{escape:s=>s}, ResizeObserver:class {observe(){} disconnect(){}},
  requestAnimationFrame:fn => setTimeout(()=>fn(performance.now()), 1), cancelAnimationFrame:clearTimeout});
const el = window.HTMLElement.prototype;
Object.defineProperties(el,{clientWidth:{get:()=>1100},clientHeight:{get:()=>750}});
el.getClientRects = () => [{}];
el.getBoundingClientRect = () => ({top:0,left:0,width:1100,height:750});
el.setPointerCapture = () => {};
el.showModal = el.show = function(){this.open=true}; el.close = function(){this.open=false};
const event = (node,type,data={}) => node.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),data));
const wait = (ms=5) => new Promise(resolve=>setTimeout(resolve,ms));
const q = (selector) => {
  const node = document.querySelector(selector);
  assert.ok(node, 'Expected '+selector+' in '+document.body.textContent.slice(0,200));
  return node;
};

const digest = 'a'.repeat(64);
const model = {id:'m1',title:'Bridge whitebox',url:`/drafts/${digest}.glb`,kind:'Whitebox',jobId:'job-agent-1'};
const image = {id:'i1',title:'Bridge sketch',url:'/storyboard-art/tower.jpg',kind:'Concept art'};
const frame = () => ({question:'Bridge?',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames = Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,frame()]));
const buildModel = {id:'b1',title:'Bridge build',url:`/drafts/${'b'.repeat(64)}.glb`,kind:'Build draft'};
Object.assign(frames.build,{cards:[{id:'build',kind:'draft',x:20,y:10,w:400,h:225,caption:'Bridge build',revisionId:buildModel.id,revisions:[buildModel]}]});
const concept = {id:'c1',title:'Concept',url:'/storyboard-art/tower.jpg',kind:'Concept art'};
const approval = {id:'ok',cardId:'art',revisionId:'c1',snapshot:{caption:'Concept',revision:structuredClone(concept)},dependencies:[]};
Object.assign(frames.concept,{cards:[{id:'art',kind:'draft',x:20,y:10,w:400,h:225,caption:'Concept',revisionId:'c1',revisions:[concept]}],pick:'art',approvals:[approval],approvalId:'ok'});
Object.assign(frames.whitebox,{cards:[
  {id:'block',kind:'draft',x:20,y:10,w:400,h:225,caption:'Bridge block',revisionId:model.id,revisions:[model]},
  {id:'sketch',kind:'draft',x:460,y:10,w:400,h:225,caption:'Sketch',revisionId:image.id,revisions:[image]},
],viewport:{x:24,y:70,z:.9}});
const uploads = [];
let db={revision:1,data:{activeBoard:'board',boards:[{id:'board',title:'West tower',recipe:'location',stage:'whitebox',brief:'Keep the route visible.',frames}]}};
globalThis.fetch = async (url,options={})=>{
  if(url==='/api/workspace/boards'){
    if(options.method==='POST'){ const input=JSON.parse(options.body); db={revision:db.revision+1,data:input.data}; }
    return {ok:true,json:async()=>structuredClone(db)};
  }
  if(url==='/api/catalogue'||url==='/api/workspace/library')return {ok:true,json:async()=>({items:[],data:{}})};
  if(url==='/api/previews')return {ok:true,json:async()=>({sources:{},previews:{},blender:false})};
  if(url.startsWith('/api/upload?name=')){ uploads.push(decodeURIComponent(url.slice(17))); return {ok:true,json:async()=>({url:`/drafts/${'c'.repeat(64)}.png`,sha256:'c'.repeat(64),name:'x.png'})}; }
  throw Error('Unexpected request '+url);
};

// A stand-in for live3d.js: records what the storyboard asks of the shared viewport.
const calls = [];
let hooks, loads = 0;
const fake = {
  open: async (host,{url,title}) => { calls.push(['open',host.dataset.sbCard,url,title]); },
  attach: host => calls.push(['attach',host.dataset.sbCard]),
  frame: () => calls.push(['frame']),
  close: notify => calls.push(['close',notify]),
};
const root = q('main');
let focusOptions = null, focusLoads = 0;
const agentCalls = [];
await mountStoryboard(root,{openAgent(options){ agentCalls.push(options); }, loadLive3d: async () => { loads++; return {createLiveView: options => { hooks = options; return fake; }}; },
  loadFocus3d: async () => { focusLoads++; return {openFocus3d: options => { focusOptions = options; return {}; }}; }});
await wait();
q('[data-map-action="in"]').click();
q('[data-map-board="board"]').click();
await wait();

const card = id => q(`[data-sb-card="${id}"]`);
assert.ok(card('block').querySelector('.sb-chip.sb-3d'), 'model cards show the 3D chip');
assert.equal(card('sketch').querySelector('.sb-chip.sb-3d'), null, 'image cards do not');
assert.equal(loads, 0, 'the 3D module loads only when a model is explored');

const doubleClick = target => {
  for(const type of ['pointerdown','pointerup']) event(target,type,{clientX:100,clientY:100,pointerId:7,button:0,detail:2});
};
// A single click only selects.
for(const type of ['pointerdown','pointerup']) event(card('block'),type,{clientX:100,clientY:100,pointerId:7,button:0,detail:1});
await wait();
assert.ok(card('block').classList.contains('is-selected'));
assert.ok(!card('block').classList.contains('is-live3d'));
assert.equal(calls.length, 0);

await wait(400); // outside the double-tap window
doubleClick(card('block'));
await wait(20);
assert.equal(loads, 1);
assert.deepEqual(calls.find(c=>c[0]==='open'), ['open','block',model.url,'Bridge block']);
assert.ok(card('block').classList.contains('is-live3d'), 'the live card gets the mint border');
assert.ok(card('block').classList.contains('is-selected'));
assert.ok(!card('sketch').classList.contains('is-live3d'));

event(document,'keydown',{key:'f'});
assert.deepEqual(calls.at(-1), ['frame']);

calls.length = 0;
event(document,'keydown',{key:'Escape'});
await wait();
assert.deepEqual(calls[0], ['close',false]);
assert.ok(!card('block').classList.contains('is-live3d'));
assert.ok(card('block').classList.contains('is-selected'), 'the card stays selected');
assert.ok(document.querySelector('.sb-viewport'), 'Escape returns to the storyboard, not the map');
assert.equal(document.querySelector('.hm'), null);

// Done in the overlay calls onExit; the storyboard re-renders without the live card.
doubleClick(card('block'));
await wait(20);
assert.ok(card('block').classList.contains('is-live3d'));
assert.equal(loads, 1, 'one shared viewport is reused');
hooks.onExit();
await wait();
assert.ok(!card('block').classList.contains('is-live3d'));

// Enter on a focused model card enters 3D too.
calls.length = 0;
card('block').focus?.();
event(card('block'),'keydown',{key:'Enter'});
await wait(20);
assert.ok(calls.some(c=>c[0]==='open'), 'Enter explores a model card');
event(document,'keydown',{key:'Escape'});
await wait();

// A load failure keeps the thumbnail and explains.
hooks.onError(new Error('bad glb'));
assert.match(document.body.textContent, /could not be loaded/);

// An image card still opens Focus on double-click.
calls.length = 0;
await wait(400);
doubleClick(card('sketch'));
await wait(20);
assert.equal(calls.length, 0);
assert.ok(document.querySelector('.hf-stage, .hf'), 'image cards open Focus');

// 3D Focus: the three dots on a model card open it; image cards keep image Focus.
assert.equal(focusLoads, 0, '3D Focus loads on first use');
await wait(400);
document.querySelector('dialog.hoard-focus')?.close?.();
document.querySelector('.hoard-focus')?.remove();
const dots = card('block').querySelector('[data-sb-action="focus3d"]');
assert.ok(dots, 'model cards offer 3D Focus');
assert.equal(card('sketch').querySelector('[data-sb-action="focus3d"]'), null);
assert.ok(card('sketch').querySelector('[data-sb-action="focus"]'));
const before = structuredClone(db.data.boards[0].frames);
dots.click();
await wait(20);
assert.equal(focusLoads, 1);
assert.equal(focusOptions.url, model.url);
assert.equal(focusOptions.title, 'Bridge block');
assert.equal(focusOptions.subtitle, 'Whitebox · v1 draft');
assert.deepEqual(focusOptions.cameras, []);
const labels = focusOptions.others.map(o => `${o.kind}:${o.label}`);
assert.ok(labels.includes('model:Build · Bridge build · v1 draft'), labels.join());
assert.ok(labels.includes('image:Concept · Concept · v1 approved'), labels.join());
assert.ok(labels.includes('image:Whitebox · Sketch · v1 draft'), labels.join());
assert.ok(!labels.some(l => l.includes('Bridge block')), 'the card is not compared with itself');
const build = focusOptions.others.find(o => o.label === 'Build · Bridge build · v1 draft');
assert.deepEqual(build.ref, {stage:'build', cardId:'build', revisionId:'b1'});
assert.equal(build.url, buildModel.url);
const sheet = Object.fromEntries(focusOptions.phases.map(p => [p.stage, p]));
assert.equal(sheet.concept.kind, 'image');
assert.equal(sheet.concept.note, 'v1 approved');
assert.equal(sheet.whitebox.note, 'This card · v1 draft');
assert.equal(sheet.whitebox.url, model.url);
assert.equal(sheet.build.kind, 'model');
assert.equal(sheet.surface.kind, 'empty');

// Cameras saved in Focus belong to the board and never touch cards or approvals.
const shot = {id:'cam1',name:'First step',projection:'perspective',position:[0,-10,1.7],rotation:[.7071,.7071,0,0],target:[0,0,1.7],lens:35,aspect:16/9,axes:'z-up'};
focusOptions.onCameras([shot]);
await wait(250);
assert.deepEqual(db.data.boards[0].cameras, [shot]);
assert.deepEqual(db.data.boards[0].frames, before, 'cameras leave every phase unchanged');
focusOptions.onCameras([]);
await wait(250);
assert.deepEqual(db.data.boards[0].cameras, []);

// The live card's Focus button opens 3D Focus for that card.
focusOptions.onClose();
await wait();
focusOptions = null;
doubleClick(card('block'));
await wait(20);
assert.ok(card('block').classList.contains('is-live3d'));
hooks.onFocus();
await wait(20);
assert.equal(focusOptions?.url, model.url);
assert.ok(!card('block').classList.contains('is-live3d'), 'the live view closes when Focus opens');
assert.equal(focusOptions.spatial, null, 'a model without a review opens empty');

// A 3D review is saved as a new draft revision of the same model file. Approvals stay as they were.
const approvalsBefore = structuredClone(db.data.boards[0].frames.concept.approvals);
const review = {transforms:[{node:2,object:'Pillar_4.5',original:{location:[4.5,0,-1],rotation:[1,0,0,0],euler:[0,0,0],scale:[1,1,1]},
  proposed:{location:[2.5,0,-1],rotation:[.994522,0,.104528,0],euler:[0,12,0],scale:[1,1,1]}}],
  pins:[{id:'p1',point:[0,0,1],node:0,object:'Deck',text:'Widen the deck here'}], strokes:[], masks:[{id:'k1',intent:'preserve',center:[0,0,0],radius:1,objects:['Deck']}], measurements:[]};
await focusOptions.onSave({spatial:review, camera:shot, image:new Blob(['png'],{type:'image/png'})});
await wait(250);
assert.match(uploads.at(-1), /^Bridge-block-review\.png$/);
const block = () => db.data.boards[0].frames.whitebox.cards.find(c => c.id === 'block');
assert.equal(block().revisions.length, 2);
const saved = block().revisions[1];
assert.equal(block().revisionId, saved.id);
assert.equal(saved.parent, 'm1');
assert.equal(saved.jobId, undefined, 'a person saving a review on an agent draft is credited, not the job (20-D)');
assert.equal(saved.url, model.url, 'the model file is unchanged');
assert.equal(saved.spatial3d.view, `/drafts/${'c'.repeat(64)}.png`);
assert.equal(saved.spatial3d.camera.name, 'First step');
assert.equal(saved.spatial3d.transforms[0].object, 'Pillar_4.5');
assert.equal(saved.preview, undefined, 'the card stays a model card');
assert.match(saved.notes, /1 proposed transform · 1 note · 1 mask/);
assert.equal(block().revisions[0].spatial3d, undefined, 'the original revision is untouched');
assert.deepEqual(db.data.boards[0].frames.concept.approvals, approvalsBefore, 'approvals are untouched');
// A second save in the same Focus builds on the first.
await focusOptions.onSave({spatial:{...review, pins:[]}, camera:shot, image:new Blob(['png'])});
await wait(250);
assert.equal(block().revisions.length, 3);
assert.equal(block().revisions[2].parent, saved.id);

// Ask Agent: the brief and the annotated view go to the agent with the model file.
focusOptions.onAsk();
const job = agentCalls.at(-1);
assert.ok(job, 'the agent opens');
assert.match(job.context, /3D spatial brief for Bridge block/);
assert.match(job.context, /Pillar_4\.5 \[node 2\]: moved −2 m along X; rotated \+12° about Y/);
assert.match(job.context, /Preserve: centre/);
assert.ok(job.inputs.some(i => i.url === model.url), 'the original model goes along');
assert.ok(job.inputs.some(i => i.url === `/drafts/${'c'.repeat(64)}.png` && /3D review view/.test(i.name)), 'the annotated view goes along');
// The exact data goes as its own JSON attachment, not inside the context (1.18.2).
assert.ok(!job.context.includes('{"'), 'no JSON in the shared context');
assert.equal(job.spatialData.name, 'Bridge-block-spatial-review.json');
assert.equal(job.spatialData.document.format, 'hoard-spatial-review-v1');
assert.equal(job.spatialData.document.model.card, 'block');
assert.equal(job.spatialData.document.transforms[0].object, 'Pillar_4.5');
assert.deepEqual(job.spatialData.files, [model.url, `/drafts/${'c'.repeat(64)}.png`]);
assert.match(job.context, /Exact data: Bridge-block-spatial-review\.json/);

// Reopening shows the saved review; a stale Focus cannot save over a newer draft.
const stale = focusOptions;
focusOptions = null;
card('block').querySelector('[data-sb-action="focus3d"]').click();
await wait(20);
assert.equal(focusOptions.spatial.transforms[0].object, 'Pillar_4.5');
await focusOptions.onSave({spatial:review, camera:shot, image:null});
await wait(250);
await assert.rejects(stale.onSave({spatial:review, camera:shot, image:null}), /active draft changed/);
console.log('live3d ok');
