// What the pointer does on the canvas: select, move, resize and pin cards, pan, and give up halfway.
// Arrows are in test-board.mjs, moving gates and resizing fields in test-fields.mjs, the camera in test-storyboard-camera.mjs.
import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
import {withGates} from './with-gates.mjs';
const {window,document}=parseHTML('<html><body><main></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
window.matchMedia=()=>({matches:true});
globalThis.CSS={escape:s=>s}; globalThis.cancelAnimationFrame=()=>{}; globalThis.requestAnimationFrame=()=>1;
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 650}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:650});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};
const dispatch=(el,type,props={})=>el.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),props));

const card=(id,x)=>({id,kind:'draft',caption:id,x,y:0,w:300,h:150,revisionId:id+'1',revisions:[{id:id+'1',title:id,url:`/${id}.png`,kind:'Concept art'}]});
const note={id:'n',kind:'note',caption:'Note',text:'',x:0,y:300,w:227,h:150,pin:{cardId:'a',revisionId:'a1'}};
const phase=(cards=[])=>({question:'',cards,pick:null,evidence:{},approvals:[],approvalId:null});
const Z=.5, LEFT=100, TOP=154;  // the saved zoom and pan, and where the cards of the first phase start
let state;
globalThis.fetch=async(path,opt={})=>{
  let data={};
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST') state={revision:state.revision+1,data:JSON.parse(opt.body).data};
    data=state;
  } else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path==='/api/jobs') data={jobs:[]};
  else if(path==='/api/previews') data={sources:{},previews:{}};
  return {ok:true,json:async()=>structuredClone(data)};
};
const wait=(ms=10)=>new Promise(r=>setTimeout(r,ms));
const saved=()=>wait(300);
let root;
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const area=()=>q('.sb-viewport'), el=id=>q(`[data-sb-card="${id}"]`);
const camera=()=>q('.sb-world').dataset.camera.split(',').map(Number);
const onServer=id=>state.data.boards[0].frames.concept.cards.find(c=>c.id===id);
const place=id=>{const {x,y,w,h}=onServer(id);return [x,y,w,h];};
const selected=()=>[...root.querySelectorAll('.sb-card.is-selected')].map(e=>e.dataset.sbCard).sort().join('');
const at=(x,y,extra={})=>({pointerId:4,button:0,clientX:x,clientY:y,...extra});
const down=(target,x,y,extra)=>dispatch(target,'pointerdown',at(x,y,extra));
const move=(x,y,extra)=>dispatch(area(),'pointermove',at(x,y,extra));
const up=(x,y,extra)=>dispatch(area(),'pointerup',at(x,y,extra));
const cancel=(x,y)=>dispatch(area(),'pointercancel',at(x,y));
const drag=(target,dx,dy,extra)=>{down(target,200,200,extra);move(200+dx,200+dy,extra);up(200+dx,200+dy,extra);};
const tap=(target,extra)=>{down(target,200,200,extra);up(200,200,extra);};
const key=(name,type='keydown')=>dispatch(root,type,{key:name});
// Cards a, b and c in a row, and a note under a that is pinned to it.
async function start(){
  await saved();  // nothing from the previous editor may reach the next one
  const frames=Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,phase()]));
  frames.concept=phase([card('a',0),card('b',400),card('c',800),structuredClone(note)]);
  state={revision:1,data:withGates({activeBoard:'one',boards:[{id:'one',title:'One',recipe:'location',stage:'concept',brief:'',viewport:{x:LEFT,y:0,z:Z},frames}]})};
  // An editor keeps its document listeners. Hidden, it leaves the keys to the next one.
  root?.setAttribute('hidden',''); root?.remove(); root=document.createElement('main'); document.body.append(root);
  await mountStoryboard(root); q('[data-map-board=one]').click(); await wait();
}

// Shift and drag selects what the box touches and keeps what was selected. A cancelled box changes nothing.
await start();
const boxed=(from,to,end=up)=>{
  const [x1,y1,x2,y2]=[...from,...to].map((n,i)=>i%2?(n+TOP)*Z:n*Z+LEFT);
  down(q('[data-sb-section=concept]'),x1,y1,{shiftKey:true}); move(x2,y2,{shiftKey:true});
  const {left,top,width,height}=q('.sb-marquee').style;
  assert.deepEqual([left,top,width,height].map(parseFloat),[Math.min(from[0],to[0]),Math.min(from[1],to[1]),Math.abs(to[0]-from[0]),Math.abs(to[1]-from[1])]);
  end(x2,y2,{shiftKey:true});
  assert.equal(root.querySelector('.sb-marquee'),null);
};
boxed([720,100],[390,-20]); assert.equal(selected(),'b');
boxed([790,-20],[850,100]); assert.equal(selected(),'bc');
boxed([-20,-20],[1200,600],cancel); assert.equal(selected(),'bc');
tap(area()); assert.equal(selected(),'','a click on the empty canvas');

// A drag moves the selection and the notes pinned to it, as one undo step, in board units.
tap(el('a')); tap(el('b'),{shiftKey:true}); assert.equal(selected(),'ab');
drag(el('b'),50,-10); await saved();
assert.deepEqual(['a','b','c','n'].map(id=>place(id).slice(0,2)),[[100,-20],[500,-20],[800,0],[100,280]]);
q('[data-sb-action=undo]').click(); await saved();
assert.deepEqual(['a','b','c','n'].map(id=>place(id).slice(0,2)),[[0,0],[400,0],[800,0],[0,300]]);

// Under 4 px is a click. A cancelled drag puts the card back. Another finger can't move or end the drag.
drag(el('c'),2,1); assert.equal(selected(),'c');
down(el('c'),200,200); move(260,200); assert.match(el('c').style.translate,/^120px/);
cancel(260,200); assert.equal(el('c').style.translate||'','');
down(el('c'),200,200); move(220,200);
move(900,200,{pointerId:5}); up(900,200,{pointerId:5}); assert.match(el('c').style.translate,/^40px/);
// Nor can the wheel or a key change the board halfway.
const before=camera(); dispatch(area(),'wheel',{deltaX:0,deltaY:90}); assert.deepEqual(camera(),before);
key('Backspace'); up(220,200); await saved();
assert.deepEqual(place('c'),[840,0,300,150]);

// The top left corner keeps the bottom right one in place. Shift keeps the proportions, and a card has a smallest size.
await start(); tap(el('b'));
drag(q('[data-resize=nw]'),-20,-10); await saved();
assert.deepEqual(place('b'),[360,-20,340,170]);
drag(q('[data-resize=se]'),85,0,{shiftKey:true}); await saved();
assert.deepEqual(place('b'),[360,-20,510,255]);
drag(q('[data-resize=se]'),-900,-900); await saved();
assert.deepEqual(place('b'),[360,-20,134,60]);
down(q('[data-resize=se]'),200,200); move(300,300); cancel(300,300); await saved();
assert.deepEqual(place('b'),[360,-20,134,60]);
assert.match(el('b').getAttribute('style'),/width:134px/);

// A note dropped on a card is pinned to it.
await start();
document.elementsFromPoint=()=>[el('n'),el('c')];
down(el('n'),200,200); move(230,200); assert.ok(el('c').classList.contains('is-pin-target'));
up(230,200); await saved();
assert.deepEqual(onServer('n').pin,{cardId:'c',revisionId:'c1'});
delete document.elementsFromPoint;

// Space, the middle button and the hand tool pan, also from a card, and leave the cards and the selection alone.
await start(); tap(el('a'));
const pans=(extra)=>{const [x,y]=camera();drag(el('b'),30,-20,extra);assert.deepEqual(camera(),[x+30,y-20,Z]);assert.equal(selected(),'a');};
key(' '); pans(); key(' ','keyup');
pans({button:1});
q('[data-sb-action=hand]').click(); pans();
q('[data-sb-action=hand]').click(); await saved();
assert.deepEqual(place('b'),[400,0,300,150]);

// N puts a note under the pointer. Once the canvas has moved, the pointer's old place no longer counts.
await start();
move(400,300); key('n'); await saved();
const added=()=>state.data.boards[0].frames.concept.cards.at(-1);
assert.deepEqual([added().x,added().y],[600,446]);
move(400,300); dispatch(area(),'wheel',{deltaX:0,deltaY:20}); key('n'); await saved();
assert.notDeepEqual([added().x,added().y],[600,486]);

// Leaving the window drops an arrow that is being drawn.
document.elementFromPoint=()=>null;
down(el('a').querySelector('[data-arrow-handle]'),200,200); move(300,300); assert.ok(q('.sb-arrow-preview'));
dispatch(window,'blur'); assert.equal(root.querySelector('.sb-arrow-preview'),null);
up(300,300); assert.ok(!area().classList.contains('is-connecting'));
console.log('PASS select with a box, move with pinned notes, resize, pin a note, pan tools, cancel, other pointers, note under the pointer');
process.exit(0);
