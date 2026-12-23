import assert from 'node:assert/strict';
import {mountStoryboard} from '../web/storyboard.js';
import {mountCompanion} from '../web/companion.js';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window,document} = parseHTML(`<html><body data-tab="board">
  <button id="companionBtn"></button><button id="boardFeedback"></button><main id="boardRoot"></main>
</body></html>`);
const location = {href:'http://localhost/?tab=board&demo=1&companion=1&board=b&stage=concept&card=first&revision=a&seq=3'};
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
let state = {seq:3};
globalThis.fetch = async (url,options={})=>{
  const result = value => ({ok:true,json:async()=>structuredClone(value)});
  if(url==='/api/board-events') return result({revision:db.revision, runs:[]});
  if(url==='/api/workspace/boards'){
    if(options.method==='POST') db={revision:db.revision+1,data:JSON.parse(options.body).data};
    return result(db);
  }
  if(url.startsWith('/api/companion?')) return result(state);
  if(url==='/api/catalogue'||url==='/api/workspace/library')return result({items:[],data:{}});
  throw Error('Unexpected request '+url);
};
const editor = await mountStoryboard(q('main'));
const controller = Object.create(editor);
let busy = false;
controller.companionBusy = () => busy;
mountCompanion(controller);
await wait();
const poll = async () => {window.dispatchEvent(new window.Event('focus')); await wait();};
assert.equal(q('.cp-media img').getAttribute('src'),'/drafts/old.png');
assert.equal(q('.cp-title i'),null);
assert.equal(editor.companionTarget().revision,'b');
assert.equal(editor.companionTarget({...next, revision:'deleted'}),null);
let receipt;
window.addEventListener('hoard-feedback', e=>receipt=e.detail);
q('[data-feedback]').click();
assert.equal(receipt.seq,3);
assert.equal(receipt.revision,'a');
assert.equal(receipt.job,'origin');
busy = true;
state = {seq:4, target:next};
await poll();
assert.equal(q('.cp-media img').getAttribute('src'),'/drafts/old.png');
busy = false;
await poll();
assert.equal(q('.cp-media img').getAttribute('src'),'/drafts/new.png');
assert.equal(q('.cp-title h2').textContent,'second <i>Draft</i>');
q('[data-follow]').click();
state = {seq:5, preview:{text:'<img> working',url:'/api/companion/preview/p.png'}};
await poll();
assert.equal(q('.cp-media img').getAttribute('src'),'/drafts/new.png');
q('[data-follow]').click();
await wait();
assert.equal(q('.cp-media img').getAttribute('src'),state.preview.url);
assert.equal(q('.cp-title h2 img'),null);
assert.ok(q('[data-feedback]').disabled);
state = {seq:6,preview:null,target:null};
await poll();
assert.equal(q('.cp-media img').getAttribute('src'),'/drafts/new.png');
q('[data-feedback]').click();
assert.equal(receipt.seq,4);
assert.equal(receipt.job,'origin');
q('[data-full]').click();
assert.equal(q('.sb-host').inert,false);
assert.equal(new URL(location.href).search,'?tab=board&demo=1');
q('#companionBtn').click();
assert.equal(q('.cp-media img').getAttribute('src'),'/drafts/new.png');
await wait(300);
assert.equal(db.data.boards[0].frames.concept.pick,'second');
assert.equal(db.data.boards[0].frames.concept.cards[0].revisionId,'b');
console.log('PASS companion pins, feedback, focus protection, previews, switching');
