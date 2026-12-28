// Arrow keys flip from card to card in the full view, and double-clicking one of several selected cards compares them.
import assert from 'node:assert/strict';
import {mountStoryboard} from '../web/storyboard.js';
import {withGates} from './with-gates.mjs';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window,document} = parseHTML('<html><body><main></main></body></html>');
Object.assign(globalThis, {window,document, CSS:{escape:s=>s}, ResizeObserver:class {observe(){} disconnect(){}},
  requestAnimationFrame:() => 1, cancelAnimationFrame() {}});
const el = window.HTMLElement.prototype;
Object.defineProperties(el,{clientWidth:{get:()=>1100},clientHeight:{get:()=>750}});
el.getClientRects = () => [{}];
el.setPointerCapture = () => {};
el.showModal = el.show = function(){this.open=true}; el.close = function(){this.open=false};
window.matchMedia = () => ({matches:true});
const event = (node,type,data={}) => node.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),data));
const wait = () => new Promise(resolve=>setTimeout(resolve,5));
const q = selector => document.querySelector(selector);

// a and b in a row, c below b.
const at = {a:[0,0], b:[400,20], c:[400,300]};
el.getBoundingClientRect = function(){
  const [left,top] = at[this.dataset.sbCard] || [0,0];
  const [width,height] = at[this.dataset.sbCard] ? [300,200] : [1100,750];
  return {left,top,width,height,right:left+width,bottom:top+height};
};
const frame = () => ({question:'',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames = Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,frame()]));
const spatial3d = {version:1,transforms:[{node:0,object:'Leg',original:{location:[0,0,0],rotation:[1,0,0,0],scale:[1,1,1]},proposed:{location:[1,0,0],rotation:[1,0,0,0],scale:[1,1,1]}}]};
frames.whitebox.cards = Object.entries(at).map(([id,[x,y]]) => ({id,kind:'draft',x,y,w:300,h:145,caption:id,revisionId:id+'1',
  revisions:[{id:id+'1',title:id,url:`/drafts/${id.repeat(64)}.glb`,kind:'Whitebox',...(id==='b' && {spatial3d})}]}));
const db = {revision:1,data:withGates({activeBoard:'board',boards:[{id:'board',title:'Bridge',recipe:'location',stage:'whitebox',brief:'',frames}]})};
globalThis.fetch = async url => ({ok:true,json:async()=>structuredClone(url==='/api/workspace/boards' ? db : {items:[],data:{},jobs:[],levels:[],sources:{},previews:{}})});

let view, compared, ended = 0;
await mountStoryboard(q('main'),{openAgent(){},
  loadFocus3d:async () => ({openFocus3d(options){ view = options; return {dialog:document.createElement('dialog'), ready:Promise.resolve()}; }}),
  loadCompare3d:async () => ({compareModels(items){ compared = items; return () => { ended += 1; }; }})});
await wait();
q('[data-map-board="board"]').click();
await wait();
const click = async (id, keys={}) => {
  for (const type of ['pointerdown','pointerup']) event(q(`[data-sb-card="${id}"]`),type,{clientX:100,clientY:100,pointerId:7,button:0,...keys});
  await wait();
};
const doubleClick = async (id, keys) => { await click(id, keys); await click(id, keys); };
const selected = () => [...document.querySelectorAll('.sb-card.is-selected')].map(card => card.dataset.sbCard).sort().join('');

// Each arrow key opens the nearest card on that side. Without one, and for other keys, nothing happens.
await doubleClick('a');
assert.equal(view.title,'a');
for (const [key,title] of [['ArrowRight','b'],['ArrowDown','c'],['ArrowUp','b'],['ArrowLeft','a']]) {
  view.onStep(key)();
  await wait();
  assert.equal(view.title,title,key);
  assert.equal(selected(),title);
}
for (const key of ['ArrowLeft','ArrowUp','ArrowDown','v']) assert.ok(!view.onStep(key),key);

// Double-click on one of the selected cards compares them. Each model brings the moves proposed for it.
view = null;
await click('a'); await click('b',{ctrlKey:true}); await doubleClick('a');
assert.ok(!view);
assert.deepEqual([...document.querySelectorAll('dialog .sb-compare-tile h3')].map(h => h.textContent),['a','b']);
assert.deepEqual(compared.map(({url,spatial,host}) => [url[8],spatial?.transforms.length,!!host.closest('.sb-compare-tile')]),[['a',undefined,true],['b',1,true]]);
assert.equal(selected(),'ab');
q('dialog [data-sb-action="close"]').click();
assert.equal(ended,1,'closing ends the live models');

// With Ctrl held, the double-clicked card joins the others. A card outside the selection opens on its own.
await doubleClick('c',{ctrlKey:true});
assert.equal(document.querySelectorAll('dialog .sb-compare-tile').length,3);
q('dialog [data-sb-action="close"]').click();
await click('a'); await click('b',{ctrlKey:true}); await doubleClick('c');
assert.equal(view.title,'c');
console.log('PASS arrow keys flip between cards, double-click compares the selected ones');
