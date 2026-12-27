// A flexible board: move and remove gates in place, resize fields by their dotted line, and the Color palette gate.
import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
import {nearestLine} from '../web/fields.js';
import * as gates from '../web/gates.js';
const {window,document}=parseHTML('<html><body><main></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
window.matchMedia=()=>({matches:true});
globalThis.CSS={escape:s=>s}; globalThis.requestAnimationFrame=f=>setTimeout(()=>f(performance.now()),1); globalThis.cancelAnimationFrame=clearTimeout;
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 4000}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:4000});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};
const dispatch=(el,type,props={})=>el.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),props));

assert.equal(nearestLine([0,430,860],600),1);
assert.equal(nearestLine([0,430,860],20,1),1,'nothing lands above the concept');

// The palette reaches the gates that use color, and never becomes the thing to build from.
const revision=(id,url)=>({id,title:id,url});
const picked=(id,url)=>({cards:[{id,kind:'draft',caption:id,x:0,y:0,w:300,h:150,revisionId:id,revisions:[revision(id,url)]}],pick:id,evidence:{},approvals:[],approvalId:null});
const asset=gates.install({id:'a'},gates.template('asset'));
assert.deepEqual(asset.gates.slice(0,3).map(g=>g.kind),['concept','palette','whitebox']);
assert.ok(asset.gates[1].review,'a run stops for the artist to choose the colors');
Object.assign(asset.frames,{concept:picked('art','/a.png'),palette:picked('colors','/c.png'),whitebox:picked('box','/b.glb')});
const used=stage=>gates.sources(asset,stage,r=>r.url.endsWith('.glb')).map(s=>s.stage);
assert.deepEqual(used('whitebox'),['concept']);
assert.deepEqual(used('geometry'),['whitebox','concept'],'changing a color never sends geometry back to review');
assert.deepEqual(used('materials'),['whitebox','concept','palette']);
for (const kind of ['sculpt','uv']) gates.useGate(asset,gates.instance(kind),()=>kind);
Object.assign(asset.frames,{geometry:picked('low','/l.glb'),sculpt:picked('high','/h.glb')});
assert.deepEqual(used('uv'),['geometry','concept','sculpt'],'UVs go on the geometry, and a new sculpt means a new bake');
assert.deepEqual(gates.thread(asset,'geometry').map(s=>s.stage),['whitebox','palette','concept'],'the job still gets the colors');
const prop=gates.install({id:'p'},gates.template('prop'));
Object.assign(prop.frames,{concept:picked('art','/a.png'),palette:picked('colors','/c.png')});
assert.equal(gates.sources(prop,'geometry',()=>false)[0].stage,'concept');

const board=gates.install({id:'b',recipe:'asset',title:'Knight',brief:''},gates.template('asset'));
board.frames.concept=picked('art','/a.png');
let locked=false;
let state={revision:1,data:{activeBoard:'b',boards:[board]}};
globalThis.fetch=async(path,opt={})=>{
  let data={};
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){
      const body=JSON.parse(opt.body);
      if(locked&&!body.data.boards[0].frames.materials) return {ok:false,status:423,json:async()=>({error:'Knight is locked.'})};
      state={revision:state.revision+1,data:body.data};
    }
    data=state;
  } else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path==='/api/jobs') data={jobs:[{id:'j',status:'working',board:'b',stage:'whitebox'}]};
  else if(path==='/api/previews') data={sources:{},previews:{}};
  return {ok:true,json:async()=>structuredClone(data)};
};
let root=document.querySelector('main');
const wait=(ms=250)=>new Promise(r=>setTimeout(r,ms));
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const saved=()=>state.data.boards[0];
const order=()=>saved().gates.map(g=>g.id);
const top=id=>Number.parseFloat(q(`[data-sb-section="${id}"]`).style.top);
const camera=()=>q('.sb-world').dataset.camera.split(',').map(Number);
const screen=y=>{const [,offset,z]=camera();return y*z+offset;};
// Drag from one board height to another, staying clear of the edges that scroll.
const drag=async(el,from,to,{release='pointerup',during}={})=>{
  const at=y=>({pointerId:5,button:0,clientX:300,clientY:screen(y)});
  dispatch(el,'pointerdown',at(from));
  dispatch(q('.sb-viewport'),'pointermove',at(to));
  during?.();
  if(release==='Escape') dispatch(document,'keydown',{key:'Escape'});
  else dispatch(q('.sb-viewport'),release,at(to));
  await wait();
};
const grip=id=>q(`[data-gate-grip="${id}"]`), line=id=>q(`[data-field-line="${id}"]`);
await mountStoryboard(root,{runAgent:()=>{}});
q('[data-map-board="b"]').click();
await wait();
const start=order();

// Move: the concept has no grip and nothing goes above it.
assert.equal(root.querySelector('[data-gate-grip="concept"]'),null);
assert.equal(root.querySelector('[data-sb-action="remove-gate"][data-sb-value="concept"]'),null);
const before=camera();
await drag(grip('palette'),top('palette'),top('geometry')+10,{during(){
  assert.ok(q('[data-sb-section="geometry"] .sb-phase-chrome').classList.contains('is-drop-line'));
  assert.ok(q('[data-sb-section="palette"]').classList.contains('is-moving-gate'));
}});
assert.deepEqual(order(),['concept','whitebox','gameplay','palette','geometry','materials','texturing','lighting']);
assert.deepEqual(camera(),before,'the board stays put, so the gate is where it was dropped');
await drag(grip('palette'),top('palette'),top('concept'));
assert.deepEqual(order(),start,'dropped above the concept, it lands right below it');
await drag(grip('whitebox'),top('whitebox'),top('lighting')+800);
assert.equal(order().at(-1),'whitebox','the end of the board takes a drop');
q('[data-sb-action=undo]').click(); await wait();
assert.deepEqual(order(),start);
await drag(grip('whitebox'),top('whitebox'),top('lighting'),{release:'Escape'});
await drag(grip('whitebox'),top('whitebox'),top('lighting'),{release:'pointercancel'});
assert.deepEqual(order(),start,'Escape and a lost pointer change nothing');
assert.equal(root.querySelector('.is-moving-gate, .is-drop-line'),null);

// Resize: only the field above the line changes, and the ones below follow.
const next=top('whitebox'), below=top('gameplay');
await drag(line('palette'),next,next+300);
assert.equal(top('whitebox'),next+300); assert.equal(top('gameplay'),below+300);
assert.equal(saved().frames.palette.height,730);
await drag(line('palette'),top('whitebox'),top('palette')-900);
assert.equal(saved().frames.palette.height,370,'an empty field keeps room for its buttons');
q('[data-sb-action=undo]').click(); await wait();
assert.equal(saved().frames.palette.height,730);
await drag(line('palette'),top('whitebox'),top('whitebox')+90,{release:'pointercancel'});
assert.equal(top('whitebox'),next+300); assert.equal(saved().frames.palette.height,730);
// A field with cards never cuts them off. Back at its cards it follows them again.
const fitted=top('palette');
await drag(line('concept'),fitted,fitted+200);
assert.equal(top('palette'),fitted+200);
await drag(line('concept'),top('palette'),top('palette')-900);
assert.equal(top('palette'),fitted); assert.equal(saved().frames.concept.height,undefined);
const end=Number.parseFloat(q('.sb-field-end').style.top);
await drag(line('lighting'),end,end+150);
assert.equal(Number.parseFloat(q('.sb-field-end').style.top),end+150,'the last field has a line too');

// Remove in place, with undo. The work is kept for Gates.
q('[data-sb-action="remove-gate"][data-sb-value="palette"]').click(); await wait();
assert.ok(!order().includes('palette')); assert.equal(saved().removedGates[0].frame.height,730);
assert.ok(!q('dialog').open,'no panel opens');
q('[data-sb-action=undo]').click(); await wait();
assert.deepEqual(order(),start);
locked=true;
q('[data-sb-action="remove-gate"][data-sb-value="materials"]').click(); await wait(400);
assert.deepEqual(order(),start); assert.ok(q('[data-sb-section="materials"]'));
assert.match(q('.sb-toast').textContent,/Knight is locked/);
locked=false;

// A run of several gates keeps their order. One running step does not: it already has its inputs.
async function dragLighting(flow) {
  root.remove();
  root=document.createElement('main'); document.body.append(root);
  saved().frames.whitebox.run={job:'j'};
  saved().flow=flow;
  await mountStoryboard(root,{runAgent:()=>{}});
  q('[data-map-board="b"]').click(); await wait(50);
  await drag(grip('lighting'),top('lighting'),top('geometry')+10);
}
await dragLighting({path:['whitebox'],index:0,skip:[],budget:1});
assert.match(q('.sb-toast').textContent,/Finish or stop the run/);
assert.deepEqual(order(),start);
await dragLighting();
assert.equal(order().indexOf('lighting'),start.indexOf('geometry'));
assert.equal(saved().frames.whitebox.run.job,'j','the step keeps running');
console.log('PASS palette inputs, move gates, concept first, resize fields, cancel, remove, undo, locked assets and running jobs');
process.exit(0);
