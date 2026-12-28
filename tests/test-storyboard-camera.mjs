// Where a board opens: the camera kept in this browser, the older one saved with the board or a phase, or a fit. A move never saves the boards.
import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
import {withGates} from './with-gates.mjs';
const {window,document}=parseHTML('<html><body><main></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
let reduced=true;
window.matchMedia=()=>({matches:reduced});
globalThis.CSS={escape:s=>s}; globalThis.cancelAnimationFrame=()=>{};
let frames=[];
globalThis.requestAnimationFrame=f=>frames.push(f);
// Runs the waiting animation steps as if this many ms had passed since they were asked for.
const step=ms=>{const due=frames;frames=[];for(const f of due) f(performance.now()+ms);};
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 650}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:650});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};
globalThis.FormData=class{constructor(el){this.el=el}get(name){return this.el.querySelector(`[name=${name}]`)?.value}};
const dispatch=(el,type,props={})=>el.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),props));

const card=(id,x,y)=>({id,kind:'draft',caption:id,x,y,w:300,h:150,revisionId:id+'1',revisions:[{id:id+'1',title:id,url:`/${id}.png`,kind:'Concept art'}]});
const phase=(cards=[],extra={})=>({question:'',cards,pick:null,evidence:{},approvals:[],approvalId:null,...extra});
const make=(id,stage,phases,extra={})=>({id,title:id,recipe:'location',stage,brief:'',...extra,
  frames:Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,phases[k]||phase()]))});
const boards=()=>[
  make('saved','concept',{concept:phase([card('s',0,0)],{viewport:{x:9,y:9,z:2}})},{viewport:{x:120,y:-40,z:.8}}),
  make('older','whitebox',{concept:phase([card('o',0,0)],{viewport:{x:1,y:1,z:1}}),whitebox:phase([card('w',30,20)],{viewport:{x:70,y:-15,z:.9}})}),
  make('fresh','concept',{concept:phase([card('f',200,0)])}),
];
let state, posts;
const stored=new Map();
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v)}});
const kept=id=>JSON.parse(stored.get('hoard-board-view:'+id)??'null');
globalThis.fetch=async(path,opt={})=>{
  let data={};
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){const body=JSON.parse(opt.body);posts.push(body.data);state={revision:state.revision+1,data:body.data};}
    data=state;
  } else if(path==='/api/board-events') data={revision:state.revision,runs:[]};
  else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path==='/api/jobs') data={jobs:[]};
  else if(path==='/api/previews') data={sources:{},previews:{}};
  return {ok:true,json:async()=>structuredClone(data)};
};
const wait=(ms=10)=>new Promise(r=>setTimeout(r,ms));
let root;
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const camera=()=>q('.sb-world').dataset.camera.split(',').map(Number);
const near=(actual,expected,message)=>actual.forEach((n,i)=>assert.ok(Math.abs(n-expected[i])<1e-6,`${message}: ${actual} instead of ${expected}`));
const click=async action=>{q(`[data-sb-action="${action}"]`).click();await wait();};
const open=async id=>{if(root.querySelector('.sb-viewport')) {editor.goToMap();await wait();}q(`[data-map-board="${id}"]`).click();await wait();};
const wheel=(dx,dy,extra={})=>dispatch(q('.sb-viewport'),'wheel',{deltaX:dx,deltaY:dy,...extra});
const drag=(el,dx,dy,release='pointerup')=>{
  for(const [type,x,y] of [['pointerdown',100,100],['pointermove',100+dx,100+dy],[release,100+dx,100+dy]])
    dispatch(type==='pointerdown'?el:q('.sb-viewport'),type,{pointerId:4,button:0,clientX:x,clientY:y});
};
const onServer=id=>state.data.boards.find(b=>b.id===id);
// A reload: a new editor on what the server has.
let editor;
async function mount(){
  root?.remove();
  root=document.createElement('main'); document.body.append(root);
  editor=await mountStoryboard(root); await wait();
}
async function start(){
  await wait(500);  // nothing from the previous editor may reach the next one
  state={revision:1,data:withGates({activeBoard:'saved',boards:boards()})}; posts=[]; stored.clear();
  await mount();
}

// A saved camera wins over the older one on its phase.
await start(); await open('saved');
assert.deepEqual(camera(),[120,-40,.8]);

// The older camera was measured inside its phase, so the card keeps its place on screen: y = -15 + 20 * .9.
await open('older');
const [x,y,z]=camera(), top=Number.parseFloat(q('[data-sb-section=whitebox]').style.top)+154;
assert.deepEqual([x,z],[70,.9]);
near([(top+20)*z+y],[-15+20*.9],'the card moved');
await wait(500);
assert.equal(kept('older'),null,'opening a board keeps no camera');
// Once moved, the browser keeps the camera and the older ones stay as they are.
wheel(0,30); await wait(500);
assert.deepEqual(kept('older'),{x:70,y:y-30,z:.9,stage:'build'});  // the gate now in the middle of the view
assert.equal(posts.length,0);
assert.deepEqual(onServer('older').frames.whitebox.viewport,{x:70,y:-15,z:.9});
await mount(); await open('older');
near(camera(),[70,y-30,.9],'after a reload the saved camera is used, not the older one');

// Neither: the phase is fitted, and that is not saved either.
await open('fresh');
const fitted=camera();
assert.equal(fitted[1],0); assert.ok(fitted[2]>1);
near([200*fitted[2]+fitted[0]],[1280-(500*fitted[2]+fitted[0])],'centered');
await wait(500);
assert.equal(kept('fresh'),null);

// Each board keeps its own camera. Leaving saves a move at once, without waiting for the timer.
await start(); await open('saved');
wheel(25,60);
const moved=[95,-100,.8];
near(camera(),moved,'panned');
await open('older'); wheel(-10,0);
await open('saved'); near(camera(),moved,'switching back');
await open('older'); near([camera()[0]],[80],'the other board');
await open('fresh'); near(camera(),fitted,'a board nobody moved is fitted again');
await wait(500); await mount(); await open('saved');
near(camera(),moved,'after a reload');

// A scroll into another phase, a zoom and a fit save nothing. Right after an outside change they do not stop later ones.
await start(); state.data.boards[0].frames.concept.approvals=[{id:'ok',cardId:'s',revisionId:'s1',checks:{},dependencies:[],snapshot:{caption:'s',revision:{id:'s1',url:'/s.png'},notes:[]}}]; state.data.boards[0].frames.concept.pick='s';
await mount(); await open('saved');
const outside=caption=>{state=structuredClone(state);state.revision++;onServer('saved').frames.concept.cards[0].caption=caption;onServer('saved').stage='concept';state.data.activeBoard='fresh';};
outside('First');
for(let i=0;i<5;i++){wheel(5,60);await wait(16);}
await click('zoom-in');
await wait(500);
assert.equal(posts.length,0,'nothing is saved');
const active=()=>q('.sb-work.is-active').dataset.sbSection;
assert.equal(active(),'whitebox'); assert.equal(kept('saved').stage,'whitebox');
assert.equal(q('.sb-status').dataset.state,'saved');
const looking=camera();
outside('Second'); await editor.syncBoards();
assert.match(q('[data-sb-card=s]').textContent,/Second/,'later changes still arrive');
// What the page that made the change had open does not move this one.
assert.equal(q('.sb-viewport').dataset.board,'saved'); assert.equal(active(),'whitebox'); near(camera(),looking,'after the update');
await mount(); await open('saved');
assert.equal(active(),'whitebox','a reload keeps the phase in view');

// A cancelled drag of the canvas goes back and is not kept.
await start(); await open('saved'); const held=camera();
drag(q('.sb-viewport'),90,-70,'pointercancel');
assert.deepEqual(camera(),held);
await wait(500); assert.equal(kept('saved'),null);
drag(q('.sb-viewport'),90,-70);
near(camera(),[held[0]+90,held[1]-70,.8],'dragged');

// The cards stop 26 px from the left edge of the screen. Nothing stops them on the right.
await start(); await open('saved');
wheel(5000,0); near(camera(),[26,-40,.8],'scrolled to the left edge');
wheel(-10,0); near(camera(),[36,-40,.8],'and straight back');
drag(q('.sb-viewport'),-900,0); near(camera(),[26,-40,.8],'dragged to the left edge');
wheel(-9000,0); near(camera(),[9026,-40,.8],'no wall on the right');
await click('fit'); near([300*camera()[2]+camera()[0]],[1280-camera()[0]],'a fit is still centered');
// 2000 px of cards fit the 1280 px screen up to 64%. Until there none leaves on the left. Above it the rightmost ends up in view.
const wide=async(z,x=40)=>{await start(); state.data.boards[0].viewport={x,y:-40,z}; state.data.boards[0].frames.concept.cards.push(card('far',1700,0)); await mount(); await open('saved');};
for (const z of [.3,.55,.62,.64]) {
  await wide(z,0); wheel(9000,0); assert.ok(camera()[0]>=0&&camera()[0]<=26.001,`all cards fit at ${z}: ${camera()}`);
  drag(q('.sb-viewport'),-900,0); assert.ok(camera()[0]>=0,`dragged at ${z}`);
}
for (const z of [.66,.8,2]) {
  await wide(z); wheel(9000,0);
  const right=2000*z+camera()[0];
  assert.ok(right<=1280&&right>=1280-26.001,`the rightmost card is in view at ${z}: ${right}`);
  wheel(-9000,0); assert.ok(camera()[0]>0,'and the leftmost can be reached');
}
// A pinch out and in at the wall moves in small steps, also through the zoom where the cards stop fitting.
await wide(.8); wheel(9000,0);
let previous=camera();
for (const delta of [...Array(60).fill(4),...Array(60).fill(-4)]) {
  dispatch(q('.sb-viewport'),'wheel',{deltaX:0,deltaY:delta,ctrlKey:true,clientX:200,clientY:300});
  const now=camera();
  assert.ok(Math.abs(now[0]-previous[0])<=2000*Math.abs(now[2]-previous[2])*1.5+1,`no jump: ${previous} to ${now}`);
  previous=now;
}
// The fit of a phase at the right end of a wide board stays centered, and a cancelled drag returns to it.
await start(); state.data.boards[2].frames.concept.cards=[card('f',1700,0)]; state.data.boards[2].frames.whitebox.cards=[card('l',0,0)]; await mount(); await open('fresh');
const single=camera();
near([1700*single[2]+single[0]],[1280-(2000*single[2]+single[0])],'a single phase is centered');
await click('fit'); near(camera(),single,'also by Fit');
drag(q('.sb-viewport'),90,0,'pointercancel'); near(camera(),single,'cancelled');
// A view already past the wall does not jump, but goes no further.
await start(); state.data.boards[0].viewport={x:-200,y:0,z:1}; await mount(); await open('saved');
assert.deepEqual(camera(),[-200,0,1]);
wheel(50,0); assert.deepEqual(camera(),[-200,0,1]);
wheel(-50,0); assert.deepEqual(camera(),[-150,0,1]);

// Undo and redo take back the edit and leave the camera on screen where it is.
await start(); await open('saved');
drag(q('[data-sb-card=s]'),80,0); await wait(300);
assert.equal(onServer('saved').frames.concept.cards[0].x,100);
wheel(0,45); await wait(500);
await click('undo'); await wait(300);
assert.equal(onServer('saved').frames.concept.cards[0].x,0);
assert.deepEqual(camera(),[120,-85,.8]);
await click('redo'); await wait(300);
assert.equal(onServer('saved').frames.concept.cards[0].x,100);
assert.deepEqual(camera(),[120,-85,.8]);

// Undo that leads to another board opens it at its own camera.
await start(); await open('saved'); wheel(0,20);
await click('overview'); await click('fork');
dispatch(q('dialog form'),'submit'); await wait(300);
assert.equal(state.data.boards.length,4); assert.equal(q('.sb-viewport').dataset.board,state.data.boards[3].id);
wheel(-33,0); await click('undo'); await wait(300);
assert.equal(q('.sb-viewport').dataset.board,'saved');
near(camera(),[120,-60,.8],'back on the first board');

// A mouse wheel scrolls smoothly. Leaving the board or pressing the pointer stops it, and the next board does not move.
await start(); await open('saved');
reduced=false; frames=[];
wheel(0,3,{deltaMode:1}); step(20);
const halfway=camera()[1];
assert.ok(halfway<-40&&halfway>-94,`moving: ${halfway}`);
wheel(0,3,{deltaMode:1}); step(1000);
near(camera(),[120,-40-2*54,.8],'two notches add up');
wheel(0,3,{deltaMode:1});
dispatch(q('.sb-viewport'),'pointerdown',{pointerId:4,button:0,clientX:9,clientY:9}); step(1000);
near(camera(),[120,-148,.8],'the pointer stops it');
dispatch(q('.sb-viewport'),'pointerup',{pointerId:4,button:0,clientX:9,clientY:9});
wheel(0,3,{deltaMode:1});
reduced=true;
await open('fresh'); step(1000);
near(camera(),fitted,'the next board');
await open('saved'); near(camera(),[120,-148,.8],'the board that was scrolling');
console.log('PASS camera from this browser, from an older board or phase, or fitted; switching, reload, undo, no save for a move, updates after a move, cancelled pan, smooth scroll, left edge');
process.exit(0);
