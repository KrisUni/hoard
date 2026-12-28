import assert from 'node:assert/strict';
import {mountStoryboard} from '../web/storyboard.js';
import {mountCompanion} from '../web/companion.js';
import {withGates} from './with-gates.mjs';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window,document} = parseHTML('<html><body data-tab="board"><main id="boardRoot"></main></body></html>');
const location = {href:'http://localhost/?tab=board&demo=1&board=b&stage=concept&card=first&revision=a&seq=3'};
let focused = true, hidden = false;
document.hasFocus = () => focused;
window.matchMedia = () => ({matches:true}); // no fold animation
Object.defineProperty(document,'hidden',{get:()=>hidden});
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
const data = withGates({activeBoard:'b',boards:[{id:'b',title:'Desk',recipe:'location',stage:'concept',control:'codex',brief:'',frames},
  {id:'other',title:'Lamp',recipe:'location',stage:'concept',brief:'',frames:{...structuredClone(frames),concept:{...frame(),cards:[card('bulb','b')]}}}]});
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
  if(url==='/api/companion') { sent = JSON.parse(options.body); return result({drafts:[],...state}); }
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
assert.ok(sent.used>0);
assert.deepEqual(sent,{after:3,used:sent.used,viewing:{board:'b',stage:'concept',card:'first',revision:'b'}});
// A card the agent shows waits for the person's gesture, dialog or save.
busy = true;
state = {seq:4, target:next};
await poll();
assert.equal(selected(),'first');
busy = false;
await poll();
assert.equal(selected(),'second');
assert.equal(toasts.length,0);
// Finished drafts only get a notice, one each. One that these boards do not have yet waits for them.
state = {seq:5, drafts:[{...next, card:'first', job:'origin'}, {...next, card:'late', job:'late'}], target:{...next, card:'late'}};
controller.syncBoards = async () => false;
await poll();
assert.equal(selected(),'second');
assert.match(q('[data-sb-notice=origin]').textContent,/Desk · Concept.* ready/);
assert.equal(q('[data-sb-notice=late]'),null);
assert.equal(toasts.length,0);
await wait(300); // the page's own saves are done
db = {revision:db.revision+1,data:structuredClone(db.data)};
db.data.boards[0].frames.concept.cards.push(card('late','b'));
delete controller.syncBoards;
await poll();
assert.ok(q('[data-sb-notice=late]'));
assert.equal(selected(),'late');
// A note holds the page only while the person is in this window.
const note = document.createElement('textarea');
q('main').append(note);
Object.defineProperty(document,'activeElement',{configurable:true,get:()=>note});
state = {seq:5.5, target:next};
await poll();
assert.equal(selected(),'late');
focused = false;
await poll();
assert.equal(selected(),'second');
delete document.activeElement;
note.remove();
// The last pick is reported as the page hides.
sent = null; hidden = true;
document.dispatchEvent(new window.Event('visibilitychange'));
assert.equal(sent.viewing.card,'second');
hidden = false;
const panel = q('.companion-preview');
assert.ok(panel.hidden);
state = {seq:6, preview:{job:'one',text:'<img> working',url:'/api/companion/preview/p.png'}};
await poll();
assert.ok(!panel.hidden);
assert.equal(panel.querySelector('span').textContent,state.preview.text);
assert.equal(panel.querySelector('img').getAttribute('src'),state.preview.url);
// Closed, it stays away for later previews of that job and returns for another job.
panel.querySelector('button').onclick();
assert.ok(panel.hidden);
state = {seq:6.1, preview:{job:'one',text:'Still working',url:null}};
await poll();
assert.ok(panel.hidden);
state = {seq:6.2, preview:{job:'two',text:'Next job',url:null}};
await poll();
assert.ok(!panel.hidden);
state = {seq:7,preview:null,target:null};
await poll();
assert.ok(panel.hidden);
state = {seq:8, target:{...next, revision:'deleted'}};
await poll();
assert.match(toasts.pop(),/unavailable/);
assert.equal(selected(),'second');
// A card on another board waits for Open. So does any card while the map is open.
const offer = q('.companion-offer'), [openOffer] = offer.querySelectorAll('button');
const shownBoard = () => q('.sb-viewport')?.dataset.board;
state = {seq:9, target:{...next, board:'other', card:'bulb'}};
await poll();
assert.equal(shownBoard(),'b');
assert.equal(selected(),'second');
assert.ok(!offer.hidden);
assert.match(offer.textContent,/bulb <i>Draft<\/i>.*Lamp · Concept/);
openOffer.click();
assert.ok(offer.hidden);
assert.equal(shownBoard(),'other');
assert.equal(selected(),'bulb');
editor.goToMap();
state = {seq:10, target:next};
await poll();
assert.equal(sent.viewing,null);
assert.equal(shownBoard(),undefined);
assert.ok(!offer.hidden);
await wait(300);
// A drag on the map holds the page too.
assert.ok(!editor.companionBusy());
q('.hm-viewport').classList.add('is-dragging');
assert.ok(editor.companionBusy());
assert.equal(db.data.boards[0].frames.concept.pick,'second');
assert.equal(db.data.boards[0].frames.concept.cards[0].revisionId,'b');
console.log('PASS agent links, shown cards, notices, previews and the open card');
