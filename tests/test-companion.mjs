import assert from 'node:assert/strict';
import {mountStoryboard} from '../web/storyboard.js';
import {mountCompanion} from '../web/companion.js';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window,document} = parseHTML('<html><body data-tab="board"><main id="boardRoot"></main></body></html>');
const location = {href:'http://localhost/?tab=board&demo=1&board=b&stage=concept&card=first&revision=a&seq=3'};
Object.assign(globalThis, {window,document,location,CustomEvent:window.CustomEvent,
  history:{replaceState:(_,__,url)=>location.href=url.href},CSS:{escape:s=>s},
  ResizeObserver:class {observe(){} disconnect(){}},
  requestAnimationFrame:fn => setTimeout(()=>fn(performance.now()), 1), cancelAnimationFrame:clearTimeout});
const el = window.HTMLElement.prototype;
Object.defineProperties(el,{clientWidth:{get:()=>1100},clientHeight:{get:()=>750}});
el.getClientRects = () => [{}];
el.getBoundingClientRect = () => ({top:0,left:0,width:1100,height:750});
const wait = (ms=5) => new Promise(resolve=>setTimeout(resolve,ms));
const q = selector => document.querySelector(selector);
const frame = () => ({question:'',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames = Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,frame()]));
function card(id, revisionId) {
  return {id,kind:'draft',x:10,y:15,w:360,h:270,caption:id+' <i>Draft</i>',revisionId,
    revisions:[{id:'a',url:'/drafts/old.png',jobId:'origin'}, {id:'b',url:'/drafts/new.png',parent:'a'}]};
}
Object.assign(frames.concept,{cards:[card('first','b'),card('second','b')],pick:'second'});
const data = {activeBoard:'b',boards:[{id:'b',title:'Desk',recipe:'location',stage:'concept',control:'codex',brief:'',frames}]};
let db = {revision:3,data};
const next = {board:'b',stage:'concept',card:'second',revision:'b'};
let state = {seq:3}, sent;
globalThis.fetch = async (url,options={})=>{
  const result = value => ({ok:true,json:async()=>structuredClone(value)});
  if(url==='/api/board-events') return result({revision:db.revision, runs:[]});
  if(url==='/api/workspace/boards'){
    if(options.method==='POST') db={revision:db.revision+1,data:JSON.parse(options.body).data};
    return result(db);
  }
  if(url==='/api/companion') { sent = JSON.parse(options.body); return result(state); }
  if(url==='/api/catalogue'||url==='/api/workspace/library')return result({items:[],data:{}});
  throw Error('Unexpected request '+url);
};
const toasts = [];
window.__hoardToast = text => toasts.push(text);
const editor = await mountStoryboard(q('main'));
const controller = Object.create(editor);
let busy = false;
controller.companionBusy = () => busy;
mountCompanion(controller);
const selected = () => q('.sb-card.is-selected')?.dataset.sbCard;
const poll = async () => {window.dispatchEvent(new window.Event('focus')); await wait();};
await wait();
// The link opens its card on the full board. A reload must not come back to it.
assert.equal(selected(),'first');
assert.match(toasts.pop(),/version 1 of first/);
assert.equal(new URL(location.href).search,'?tab=board&demo=1');
await poll();
assert.deepEqual(sent,{after:3,viewing:{board:'b',stage:'concept',card:'first',revision:'b'}});
// A card the agent shows waits for the person's gesture, dialog or save.
busy = true;
state = {seq:4, target:next};
await poll();
assert.equal(selected(),'first');
busy = false;
await poll();
assert.equal(selected(),'second');
assert.equal(toasts.length,0);
// A finished draft only gets a notice.
state = {seq:5, target:{...next, card:'first', job:'origin'}};
await poll();
assert.equal(selected(),'second');
assert.match(q('[data-sb-notice=origin]').textContent,/Desk · Concept.* ready/);
const panel = q('.companion-preview');
assert.ok(panel.hidden);
state = {seq:6, preview:{text:'<img> working',url:'/api/companion/preview/p.png'}};
await poll();
assert.ok(!panel.hidden);
assert.equal(panel.querySelector('span').textContent,state.preview.text);
assert.equal(panel.querySelector('img').getAttribute('src'),state.preview.url);
state = {seq:7,preview:null,target:null};
await poll();
assert.ok(panel.hidden);
state = {seq:8, target:{...next, revision:'deleted'}};
await poll();
assert.match(toasts.pop(),/unavailable/);
assert.equal(selected(),'second');
editor.goToMap();
await poll();
assert.equal(sent.viewing,null);
await wait(300);
assert.equal(db.data.boards[0].frames.concept.pick,'second');
assert.equal(db.data.boards[0].frames.concept.cards[0].revisionId,'b');
console.log('PASS agent links, shown cards, notices, previews and the open card');
