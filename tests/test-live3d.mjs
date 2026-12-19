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
const model = {id:'m1',title:'Bridge whitebox',url:`/drafts/${digest}.glb`,kind:'Whitebox'};
const image = {id:'i1',title:'Bridge sketch',url:'/storyboard-art/tower.jpg',kind:'Concept art'};
const frame = () => ({question:'Bridge?',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames = Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,frame()]));
Object.assign(frames.whitebox,{cards:[
  {id:'block',kind:'draft',x:20,y:10,w:400,h:225,caption:'Bridge block',revisionId:model.id,revisions:[model]},
  {id:'sketch',kind:'draft',x:460,y:10,w:400,h:225,caption:'Sketch',revisionId:image.id,revisions:[image]},
],viewport:{x:24,y:70,z:.9}});
let db={revision:1,data:{activeBoard:'board',boards:[{id:'board',title:'West tower',recipe:'location',stage:'whitebox',brief:'Keep the route visible.',frames}]}};
globalThis.fetch = async (url,options={})=>{
  if(url==='/api/workspace/boards'){
    if(options.method==='POST'){ const input=JSON.parse(options.body); db={revision:db.revision+1,data:input.data}; }
    return {ok:true,json:async()=>structuredClone(db)};
  }
  if(url==='/api/catalogue'||url==='/api/workspace/library')return {ok:true,json:async()=>({items:[],data:{}})};
  if(url==='/api/previews')return {ok:true,json:async()=>({sources:{},previews:{},blender:false})};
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
await mountStoryboard(root,{openAgent(){}, loadLive3d: async () => { loads++; return {createLiveView: options => { hooks = options; return fake; }}; }});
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
console.log('live3d ok');
