// Opening a card grows its picture into the view, and closing shrinks it back into the card.
import assert from 'node:assert/strict';
import {mountStoryboard} from '../web/storyboard.js';
import {withGates} from './with-gates.mjs';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window,document} = parseHTML('<html><body><main></main></body></html>');
Object.assign(globalThis, {window,document, CSS:{escape:s=>s}, ResizeObserver:class {observe(){} disconnect(){}},
  requestAnimationFrame:fn => setTimeout(()=>fn(performance.now()), 1), cancelAnimationFrame:clearTimeout});
const el = window.HTMLElement.prototype;
Object.defineProperties(el,{clientWidth:{get:()=>1100},clientHeight:{get:()=>750},offsetWidth:{get:()=>400},offsetHeight:{get:()=>225}});
el.getClientRects = () => [{}];
let cardLeft = 50;
el.getBoundingClientRect = function(){
  const [left,top,width,height] = this.classList.contains('sb-preview') ? [cardLeft,100,200,112.5] : [0,0,1100,750];
  return {left,top,width,height,right:left+width,bottom:top+height};
};
el.setPointerCapture = el.showPopover = () => {};
el.showModal = el.show = function(){this.open=true}; el.close = function(){this.open=false};
let reduced = false, running = [];
window.matchMedia = () => ({matches:reduced});
el.animate = function(frames){
  let finish;
  const animation = {node:this, frames, finished:new Promise(resolve => { finish = resolve; }), finish};
  running.push(animation);
  return animation;
};
const event = (node,type,data={}) => node.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),data));
const wait = () => new Promise(resolve=>setTimeout(resolve,5));
const land = async () => { for (const animation of running.splice(0)) animation.finish(); await wait(); };
const q = selector => document.querySelector(selector);

const frame = () => ({question:'',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames = Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,frame()]));
const model = {id:'m1',title:'Block',url:`/drafts/${'a'.repeat(64)}.glb`,kind:'Whitebox',modelStats:{clips:[]}};
frames.whitebox.cards = [{id:'block',kind:'draft',x:20,y:10,w:400,h:225,caption:'Block',revisionId:'m1',revisions:[model]}];
const db = {revision:1,data:withGates({activeBoard:'board',boards:[{id:'board',title:'Bridge',recipe:'location',stage:'whitebox',brief:'',frames}]})};
globalThis.fetch = async url => ({ok:true,json:async()=>structuredClone(url==='/api/workspace/boards' ? db : {items:[],data:{},jobs:[],levels:[],sources:{},previews:{}})});

let loaded, options, ready;
const module = {openFocus3d(given){
  options = given;
  const dialog = document.createElement('dialog');
  dialog.className = 'hoard-focus hoard-focus3d';
  dialog.innerHTML = '<div class="hf-stage"><p class="hf-stage-message"></p></div>';
  given.root.append(dialog);
  return {dialog, ready:new Promise(resolve => { ready = resolve; })};
}};
await mountStoryboard(q('main'),{openAgent(){}, loadFocus3d:() => new Promise(resolve => { loaded = () => resolve(module); })});
await wait();
q('[data-map-board="board"]').click();
await wait();
const card = () => q('[data-sb-card="block"]');
const open = () => { for (const type of ['pointerdown','pointerup']) event(card(),type,{clientX:100,clientY:100,pointerId:7,button:0,detail:2}); };
const escape = () => event(window,'keydown',{key:'Escape'});
running = [];

// The card moves before the 3D module has loaded, from its place on the board.
open();
assert.ok(q('.card-flight > .sb-preview'));
assert.match(running.find(({node}) => node.classList.contains('sb-preview')).frames[0].transform, /^translate\(50px, 100px\) scale\(0.5, 0.5\)$/);
loaded(); await wait();
assert.ok(!options, 'the model starts loading after the movement');
await land();
assert.ok(!q('.card-flight'));
assert.ok(q('.hoard-focus3d .card-flight-cover .sb-preview'), 'the picture stays until the model is ready');
ready(); await wait(); await land();
assert.ok(!q('.card-flight-cover'));

// Closing goes to where the card is now, and Escape ends the movement.
const close = () => { const view = q('dialog.hoard-focus3d'); view.remove(); options.onClose(view); };
cardLeft = 300;
close();
assert.match(running.find(({node}) => node.classList.contains('sb-preview')).frames[0].transform, /^translate\(300px, 100px\)/);
running.forEach(animation => { const {finish} = animation; animation.finish = () => { animation.ended = true; finish(); }; });
const back = running;
escape();
assert.ok(back.every(({ended}) => ended));
await wait(); await land();
assert.ok(!q('.card-flight'));
assert.ok(card());

// Escape while the view is still loading gives up. The view does not open later.
options = undefined;
open(); await land(); escape(); await land();
assert.ok(!q('.card-flight'));
loaded(); await wait();
assert.ok(!options);

// A card that is out of sight gets a plain fade, and reduced motion gets no movement.
open(); loaded(); await wait(); await land();
cardLeft = -900;
running = [];
close();
assert.ok(!q('.card-flight > .sb-preview'));
assert.ok(running.length && running.every(({frames}) => frames.every(({transform}) => !transform)));
await land(); await land();
cardLeft = 50; reduced = true;
open(); loaded(); await wait();
assert.ok(q('dialog.hoard-focus3d'));
close();
assert.ok(!q('.card-flight'));
assert.equal(running.length, 0);
console.log('PASS card grows into the view and back, early start, Escape, giving up, hidden card, reduced motion');
