import {installFocusFixture} from './focus-fixture.mjs';
import assert from 'node:assert/strict';
import {mountStoryboard} from '../web/storyboard.js';
import {withGates} from './with-gates.mjs';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window,document} = parseHTML('<html><body><main></main></body></html>');
Object.assign(globalThis, {window,document, CSS:{escape:s=>s}, ResizeObserver:class {observe(){} disconnect(){}},
  requestAnimationFrame:fn => setTimeout(()=>fn(performance.now()), 1), cancelAnimationFrame:clearTimeout});
const el = window.HTMLElement.prototype;
const event = (node,type,data={}) => node.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),data));
Object.defineProperties(el,{clientWidth:{get:()=>1100},clientHeight:{get:()=>750}});
el.getClientRects = () => [{}];
el.getBoundingClientRect = () => ({top:0,left:0,width:1100,height:750});
el.setPointerCapture = () => {};
const loadImage = installFocusFixture(window,document,event);
const wait = (ms=5) => new Promise(resolve=>setTimeout(resolve,ms));
const q = (selector) => {
  const node = document.querySelector(selector);
  assert.ok(node, 'Expected '+selector+' in '+document.body.textContent.slice(0,200));
  return node;
};
const click = selector => {const node=q(selector);assert.ok(!node.disabled,selector);node.click();};
const legacy = {id:'image-v1',title:'Bridge',url:'/storyboard-art/concept.jpg',kind:'Concept art',markup:{
  width:1100,height:750,paths:[{color:'#8ef0b9',points:[[.4,.38],[.5,.51]]}],
}};
const accepted = {id:'pinned',cardId:'bridge',revisionId:legacy.id,snapshot:{caption:'Original',revision:structuredClone(legacy)},dependencies:[]};
const frame = () => ({question:'Bridge?',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames = Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,frame()]));
Object.assign(frames.concept,{cards:[{id:'bridge',kind:'draft',x:20,y:10,w:400,h:270,caption:'Bridge',
  revisionId:legacy.id,revisions:[legacy]}],pick:'bridge',approvals:[accepted],approvalId:'pinned',viewport:{x:24,y:70,z:.9}});
let db={revision:3,data:withGates({activeBoard:'board',boards:[{id:'board',title:'West tower',recipe:'location',stage:'concept',brief:'Keep the route visible.',frames}]})};
globalThis.fetch = async (url,options={})=>{
  if(url==='/api/workspace/boards'){
    if(options.method==='POST'){
      const input=JSON.parse(options.body);
      assert.equal(input.revision,db.revision);
      db={revision:db.revision+1,data:input.data};
    }
    return {ok:true,json:async()=>structuredClone(db)};
  }
  if(url==='/api/catalogue'||url==='/api/workspace/library')return {ok:true,json:async()=>({items:[],data:{}})};
  throw Error('Unexpected request '+url);
};
let brief;
const root=q('main');
const editor=await mountStoryboard(root,{openAgent: data=>{brief=data;}});
await wait();
click('[data-map-action="in"]');
click('[data-map-board="board"]');
assert.equal(root.querySelectorAll('.sb-viewport').length,1);
assert.equal(root.querySelectorAll('[data-sb-section]').length,6);
assert.equal(q('.sb-zoom').textContent,'90%');
function focus(){
  event(q('[data-sb-card="bridge"]'),'keydown',{key:'Enter'});
  assert.equal(loadImage(1100,750),legacy.url);
}
focus();
const pointer=(x,y,x2=x,y2=y)=>{
  const area=q('.hf-stage');
  for(const [type,clientX,clientY] of [['pointerdown',x,y],['pointermove',x2,y2],['pointerup',x2,y2]])
    event(area,type,{clientX,clientY,pointerId:4,button:0});
};
click('[data-focus-tool="mask"]');
click('[data-focus-intent="move"]');
pointer(220,150,275,225);
click('[data-focus-tool="move"]');
pointer(220,150,330,225);
click('[data-focus-action="flipX"]');
click('[data-focus-tool="note"]');
pointer(480,490);
const text=q('[data-focus-input="text"]');
text.value='Shift this bridge left';
event(text,'input'); event(text,'change');
click('[data-focus-action="ask"]');
await wait(300);
assert.ok(brief?.spatial);
assert.equal(brief.spatial.url,legacy.url);
const edit=db.data.boards[0].frames.concept;
assert.equal(edit.cards[0].revisions.length,2);
assert.deepEqual(edit.approvals,[accepted]);
assert.deepEqual(edit.cards[0].revisions[0],legacy);
const draft=edit.cards[0].revisions[1];
assert.equal(draft.id,brief.revision);
assert.deepEqual(brief.spatial.markup,draft.markup);
assert.deepEqual(draft.markup.layers.map(layer=>layer.type),['draw','mask','move','note']);
const move=draft.markup.layers[2];
assert.equal(move.flipX,true);
assert.ok(Math.abs(move.dx-.1)<.00001 && Math.abs(move.dy-.1)<.00001);
assert.equal(draft.markup.layers[3].text,'Shift this bridge left');
assert.equal(db.data.boards[0].frames.whitebox.cards.length,0);
assert.ok(db.data.map.camera.z>1);
assert.ok(q('[data-sb-card="bridge"] .sb-markup-layer'));
editor.goToMap();
const zoom=q('.hm-zoom output').textContent;
click('[data-map-board="board"]');
focus();
click('[data-focus-action="ask"]');
await wait(200);
assert.equal(db.data.boards[0].frames.concept.cards[0].revisions.length,2);
editor.goToMap();
assert.equal(q('.hm-zoom output').textContent,zoom);
console.log('PASS 1.4 map migration, shared camera, open image, legacy drawing, mask move, note, Ask agent, pinned approval, map return');
