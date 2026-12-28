// 3D cards: double-click or Enter on a model card opens 3D Focus.
import assert from 'node:assert/strict';
import {mountStoryboard} from '../web/storyboard.js';
import {foldEnd} from '../web/folds.js';
import {withGates} from './with-gates.mjs';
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
const model = {id:'m1',modelStats:{clips:['Open']},title:'Bridge whitebox',url:`/drafts/${digest}.glb`,kind:'Whitebox',jobId:'job-agent-1'};
const image = {id:'i1',title:'Bridge sketch',url:'/storyboard-art/concept.jpg',kind:'Concept art'};
const frame = () => ({question:'Bridge?',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames = Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,frame()]));
const buildModel = {id:'b1',title:'Bridge build',url:`/drafts/${'b'.repeat(64)}.glb`,kind:'Build draft'};
Object.assign(frames.build,{cards:[{id:'build',kind:'draft',x:20,y:10,w:400,h:225,caption:'Bridge build',revisionId:buildModel.id,revisions:[buildModel]}]});
const concept = {id:'c1',title:'Concept',url:'/storyboard-art/concept.jpg',kind:'Concept art'};
const approval = {id:'ok',cardId:'art',revisionId:'c1',snapshot:{caption:'Concept',revision:structuredClone(concept)},dependencies:[]};
Object.assign(frames.concept,{cards:[{id:'art',kind:'draft',x:20,y:10,w:400,h:225,caption:'Concept',revisionId:'c1',revisions:[concept]}],pick:'art',approvals:[approval],approvalId:'ok'});
Object.assign(frames.whitebox,{cards:[
  {id:'block',kind:'draft',x:20,y:10,w:400,h:225,caption:'Bridge block',revisionId:model.id,revisions:[model]},
  {id:'sketch',kind:'draft',x:460,y:10,w:400,h:225,caption:'Sketch',revisionId:image.id,revisions:[image]},
],pick:'block',viewport:{x:24,y:70,z:.9}});
frames.build.run = {job:'revise-1',card:'build',started:new Date().toISOString()};
const uploads = [], thumbs = {};
const editedURL = `/drafts/${'e'.repeat(64)}.glb`;
const changes = [{ node: 1, remove: true }];
let db={revision:1,data:withGates({activeBoard:'board',boards:[{id:'board',title:'West tower',recipe:'location',stage:'whitebox',brief:'Keep the route visible.',frames}]})};
globalThis.fetch = async (url,options={})=>{
  if (url === '/api/jobs') return {ok:true,json:async()=>({jobs:[{id:'revise-1',status:'working',progress:{idle:1,lines:[{text:'Fitting the deck'}]}}]})};
  if (url === '/api/model-edit') {
    assert.deepEqual(JSON.parse(options.body), { url: model.url, changes });
    return {ok:true, json:async()=>({url:editedURL, sha256:'e'.repeat(64)})};
  }
  if(url==='/api/workspace/boards'){
    if(options.method==='POST'){ const input=JSON.parse(options.body); db={revision:db.revision+1,data:input.data}; }
    return {ok:true,json:async()=>structuredClone(db)};
  }
  if(url==='/api/catalogue'||url==='/api/workspace/library')return {ok:true,json:async()=>({items:[],data:{}})};
  if(url==='/api/previews')return {ok:true,json:async()=>({blender:false,sources:Object.fromEntries(Object.keys(thumbs).map(d=>[`draft:/drafts/${d}.glb`,d])),
    previews:Object.fromEntries(Object.entries(thumbs).map(([d,thumb])=>[d,{status:'ready',glb:`/drafts/${d}.glb`,thumb}]))})};
  if(url.startsWith('/api/previews/')){ const d=url.split('/')[3]; assert.ok(!thumbs[d],'one picture per model'); thumbs[d]=JSON.parse(options.body).url; return {ok:true,json:async()=>({})}; }
  if(url.startsWith('/api/upload?name=')){ uploads.push(decodeURIComponent(url.slice(17))); return {ok:true,json:async()=>({url:`/drafts/${'c'.repeat(64)}.png`,sha256:'c'.repeat(64),name:'x.png'})}; }
  throw Error('Unexpected request '+url);
};

const root = q('main');
let focusOptions = null, focusLoads = 0;
const agentCalls = [], plays = [];
await mountStoryboard(root,{openAgent(options){ agentCalls.push(options); },
  loadLive3d: async () => ({modelSnapshot:async url => new Blob([url]),
    playModel:async (url,canvas) => { plays.push(url); return () => plays.push('stop'); }}),
  loadFocus3d: async () => { focusLoads++; return {openFocus3d: options => { focusOptions = options; return {}; }}; }});
await wait();
q('[data-map-action="in"]').click();
q('[data-map-board="board"]').click();
await wait(20);
assert.deepEqual(plays, [], 'a model does not load while the board unfolds, which would freeze the movement');
await foldEnd(q('.sb-unfolding'));
await wait();

const card = id => q(`[data-sb-card="${id}"]`);
// Drafts that arrived without a picture get one, which stays out of the board.
for (let i = 0; i < 100 && !card('build').querySelector('.sb-preview img'); i++) await wait(20);
for (const id of ['block', 'build']) assert.ok(card(id).querySelector('.sb-preview img').getAttribute('src').startsWith(`/drafts/${'c'.repeat(64)}.png`));
assert.deepEqual(Object.keys(thumbs), [digest, 'b'.repeat(64)]);
assert.ok(!JSON.stringify(db.data).includes('c'.repeat(64)));
assert.ok(card('block').querySelector('.sb-chip.sb-3d'), 'model cards show the 3D chip');
assert.equal(card('sketch').querySelector('.sb-chip.sb-3d'), null, 'image cards do not');
assert.equal(focusLoads, 0, '3D Focus loads only when a model is opened');
assert.equal(document.querySelector('[data-sb-card] .sb-caption button'), null, 'cards have no three-dots button');

const doubleClick = target => {
  for(const type of ['pointerdown','pointerup']) event(target,type,{clientX:100,clientY:100,pointerId:7,button:0,detail:2});
};
// The picked walk plays without a click, stays on its card when the board is redrawn, and stops on request for good.
const play = id => card(id).querySelector('[data-sb-action="play-card"]');
assert.equal(play('build'), null, 'a model without movement has no Play');
assert.deepEqual(plays, [model.url]);
const drawn = card('block');
for(const type of ['pointerdown','pointerup']) event(card('sketch'),type,{clientX:500,clientY:100,pointerId:7,button:0,detail:1});
await wait();
assert.notEqual(card('block'), drawn, 'selecting another card redrew the board');
assert.ok(card('block').querySelector('.sb-preview canvas'));
assert.equal(play('block').textContent, 'Stop');
for(const type of ['pointerdown','pointerup']) event(card('build'),type,{clientX:500,clientY:500,pointerId:7,button:0,detail:1});
await wait();
assert.ok(card('build').classList.contains('is-selected'));
assert.ok(card('block').querySelector('canvas'), 'work in another gate does not stop it');
play('block').click();
await wait(400); // outside the double-tap window
assert.deepEqual(plays, [model.url, 'stop']);
assert.equal(card('block').querySelector('canvas'), null);
assert.equal(play('block').textContent, 'Play');
for(const type of ['pointerdown','pointerup']) event(card('sketch'),type,{clientX:500,clientY:100,pointerId:7,button:0,detail:1});
await wait();
assert.equal(plays.length, 2, 'a stopped walk does not start again by itself');

// A single click only selects.
for(const type of ['pointerdown','pointerup']) event(card('block'),type,{clientX:100,clientY:100,pointerId:7,button:0,detail:1});
await wait();
assert.ok(card('block').classList.contains('is-selected'));
assert.equal(focusLoads, 0);
assert.ok(document.querySelector('[data-sb-action="alternative"]'));
assert.equal(document.querySelector('[data-sb-action="revise"], [data-sb-action="connect"]'), null);
assert.equal(q('[data-sb-card="build"] .sb-revising').getAttribute('aria-label'), 'Making an alternate');
assert.equal(q('[data-sb-card="build"] .sb-revising').textContent, '', 'a running card shows only the circle');
assert.ok(q('[data-sb-card="build"] .sb-revising .sb-spinner'));
assert.equal(card('block').querySelector('.sb-revising'), null);

// An image card still opens Focus on double-click.
await wait(400); // outside the double-tap window
doubleClick(card('sketch'));
await wait(20);
assert.equal(focusOptions, null);
assert.ok(document.querySelector('.hf-stage, .hf'), 'image cards open Focus');

// Double-click on a model card opens 3D Focus.
await wait(400);
document.querySelector('dialog.hoard-focus')?.close?.();
document.querySelector('.hoard-focus')?.remove();
const before = structuredClone(db.data.boards[0].frames);
doubleClick(card('block'));
await wait(20);
assert.equal(focusLoads, 1);
assert.equal(focusOptions.url, model.url);
assert.equal(focusOptions.title, 'Bridge block');
assert.equal(focusOptions.subtitle, 'Whitebox · v1 picked');
assert.deepEqual(focusOptions.cameras, []);
const labels = focusOptions.others.map(o => `${o.kind}:${o.label}`);
assert.ok(labels.includes('model:Build · Bridge build · v1 draft'), labels.join());
assert.ok(labels.includes('image:Concept · Concept · v1 picked'), labels.join());
assert.ok(labels.includes('image:Whitebox · Sketch · v1 draft'), labels.join());
assert.ok(!labels.some(l => l.includes('Bridge block')), 'the card is not compared with itself');
const build = focusOptions.others.find(o => o.label === 'Build · Bridge build · v1 draft');
assert.deepEqual(build.ref, {stage:'build', cardId:'build', revisionId:'b1'});
assert.equal(build.url, buildModel.url);
const sheet = Object.fromEntries(focusOptions.phases.map(p => [p.stage, p]));
assert.equal(sheet.concept.kind, 'image');
assert.equal(sheet.concept.note, 'v1 picked');
assert.equal(sheet.whitebox.note, 'This card · v1 picked');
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

// Enter on a model card opens it too.
focusOptions.onClose();
await wait();
focusOptions = null;
event(card('block'),'keydown',{key:'Enter'});
await wait(20);
assert.equal(focusOptions?.url, model.url);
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
event(card('block'),'keydown',{key:'Enter'});
await wait(20);
assert.equal(focusOptions.spatial.transforms[0].object, 'Pillar_4.5');
await focusOptions.onSave({spatial:review, camera:shot, image:null});
await wait(250);
await assert.rejects(stale.onSave({spatial:review, camera:shot, image:null}), /active draft changed/);
// The Parts button opens the active model. The edited GLB and updated still travel together.
card('block').querySelector('[data-sb-action="focus3d"]').click();
await wait(20);
const parent = block().revisionId;
await focusOptions.onSave({changes, spatial:null});
const edited = block().revisions.at(-1);
assert.equal(edited.parent, parent);
assert.equal(edited.url, editedURL);
assert.equal(edited.preview, `/drafts/${'c'.repeat(64)}.png`);
assert.equal(edited.spatial3d, undefined);
assert.equal(block().revisions[0].url, model.url);
assert.deepEqual(db.data.boards[0].frames.concept.approvals, approvalsBefore);
focusOptions.onAsk();
assert.ok(agentCalls.at(-1).inputs.some(i => i.url === editedURL));
// Undoing every edit in the same Focus must restore the file that was opened.
await focusOptions.onSave({changes:null, spatial:null});
assert.equal(block().revisions.at(-1).url, model.url);
assert.equal(block().revisions.at(-1).parent, edited.id);
// Light-only edits refresh the thumbnail, survive reopening and don't change the source.
const lighting = { fill:.7, reflections:1.5, lights:[{position:[1,2,3],color:'#faddac',intensity:12}] };
await focusOptions.onSave({changes:null,spatial:null,lighting});
assert.deepEqual(block().revisions.at(-1).lighting, lighting);
assert.equal(block().revisions.at(-1).url, model.url);
assert.ok(block().revisions.at(-1).preview);
card('block').querySelector('[data-sb-action="focus3d"]').click();
await wait(20);
assert.deepEqual(focusOptions.lighting, lighting);
await focusOptions.onSave({changes:null,spatial:null,lighting:null});
assert.equal(block().revisions.at(-1).lighting, undefined);

// Inline sticky notes use the same connection handle as other cards.
q('[data-sb-action="note"]').click();
const field = q('.sb-note-body');
assert.ok(!document.querySelector('.sb-dialog').open);
field.value = 'Bring the railing forward';
event(field,'input');
event(field,'keydown',{key:'Backspace'});
event(field,'keydown',{key:'Escape'});
event(q('.sb-note [data-arrow-handle]'),'click',{detail:0});
event(card('block'),'keydown',{key:'Enter'});
await wait(400);
const phase = db.data.boards[0].frames.whitebox;
assert.equal(phase.cards.find(c=>c.kind==='note').text, 'Bring the railing forward');
assert.equal(phase.links.length, 1);
for (const type of ['pointerdown','pointerup']) event(card('block'),type,{clientX:100,clientY:100,pointerId:7,button:0,detail:1});
for (const type of ['pointerdown','pointerup']) event(card('sketch'),type,{clientX:100,clientY:100,pointerId:7,button:0,detail:1,metaKey:true});
assert.ok(card('block').classList.contains('is-selected') && card('sketch').classList.contains('is-selected'));
console.log('live3d ok');
