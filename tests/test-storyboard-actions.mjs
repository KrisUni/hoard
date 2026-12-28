// Actions on the board: which ones work before it is loaded, where their errors show, and what each view of the board draws.
import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
import {withGates} from './with-gates.mjs';
const {window,document}=parseHTML('<html><body><main></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
let reduced=true;
window.matchMedia=()=>({matches:reduced});
globalThis.CSS={escape:s=>s}; globalThis.cancelAnimationFrame=()=>{}; globalThis.requestAnimationFrame=()=>1;
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 650}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:650});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};
let animated=[];
proto.animate=function(){animated.push(this.dataset?.sbSection||this.className);return {}};

const card=(id,x)=>({id,kind:'draft',caption:id,x,y:0,w:300,h:150,revisionId:id+'1',revisions:[{id:id+'1',title:id,url:`/${id}.png`,kind:'Concept art'}]});
const phase=(cards=[],extra={})=>({question:'',cards,pick:null,evidence:{},approvals:[],approvalId:null,...extra});
const approval={id:'ok',cardId:'a',revisionId:'a1',snapshot:{caption:'The chosen one',revision:card('a').revisions[0]},dependencies:[],checks:{}};
const frames=Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,phase()]));
frames.concept=phase([card('a',0),card('b',400)],{pick:'a',approvals:[approval],approvalId:'ok'});
frames.whitebox=phase([card('w',0)]);
const boards=withGates({activeBoard:'one',boards:[{id:'one',title:'One',recipe:'location',stage:'concept',brief:'Keep it <short>.',frames}]});
let offline=true;
globalThis.fetch=async path=>{
  if(path==='/api/workspace/boards') return {ok:!offline,json:async()=>structuredClone({revision:1,data:boards})};
  return {ok:true,json:async()=>({items:[],data:{},jobs:[],sources:{},previews:{}})};
};
const wait=(ms=10)=>new Promise(r=>setTimeout(r,ms));
const root=document.querySelector('main');
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const act=async(action,value,on=root)=>{
  const control=document.createElement('button');
  control.dataset.sbAction=action; if(value!==undefined) control.dataset.sbValue=value;
  on.append(control); control.click(); control.remove(); await wait();
};
const click=async s=>{q(s).click();await wait();};
const toast=()=>q('.sb-toast');

// Until the boards are loaded only Retry and the shortcuts work.
await mountStoryboard(root);
await act('undo'); await act('library'); await act('map');
assert.equal(q('dialog').open,undefined); assert.match(root.textContent,/Could not load boards/);
await act('help'); assert.ok(q('dialog').open); assert.match(q('dialog').textContent,/Canvas shortcuts.*Back to the map/s); q('dialog').close();
offline=false; await click('[data-sb-action=load]');
await click('[data-map-board=one]');
assert.equal(root.querySelectorAll('.sb-work').length,6);

// A name that is no action does nothing, also one that every object has.
const before=q('.sb-host').innerHTML;
for(const name of ['no-such-action','constructor','toString']) await act(name);
assert.equal(q('.sb-host').innerHTML,before); assert.ok(toast().hidden!==false);

// An error shows on the board, or in the dialog when one is open.
await act('gate-nonsense','x'); await act('use-model');
assert.match(toast().textContent,/Choose a model from an earlier gate first/);
await act('help'); await act('timeline-compare');
assert.match(q('dialog .sb-error').textContent,/Choose two revisions to compare/); await act('close');

// The list, the history and the canvas each draw the same board. A redraw keeps the view.
await click('[data-sb-action=list]');
assert.equal(root.querySelectorAll('.sb-list-row').length,2); assert.ok(q('.sb-viewport').classList.contains('is-list'));
await click('[data-sb-action=select-list][data-sb-value=b]');
assert.ok(q('.sb-list-row.is-selected[data-sb-value=b]'));
await click('[data-sb-action=list]'); assert.equal(root.querySelector('.sb-list'),null);
await click('[data-sb-action=hand]'); assert.ok(q('.sb-viewport').classList.contains('is-hand')); await click('[data-sb-action=hand]');
await click('[data-sb-action=overview]');
assert.equal(root.querySelector('.sb-viewport'),null); assert.match(q('.sb-brief').innerHTML,/Keep it &lt;short&gt;\./);
await click('.sb-overview [data-sb-action=stage]'); assert.ok(q('.sb-viewport'));

// Folding an approved phase draws its caption instead of its cards and moves the next phase up, with one animation.
const top=stage=>parseFloat(q(`[data-sb-section=${stage}]`).style.top), open=top('whitebox');
reduced=false; animated=[];
await click('[data-sb-action=fold][data-sb-value=concept]');
assert.ok(q('[data-sb-section=concept]').classList.contains('is-folded')); assert.equal(q('.sb-fold-caption').textContent,'a');
assert.equal(top('whitebox'),72); assert.ok(open>72);
assert.ok(q('[data-sb-section=whitebox]').classList.contains('is-active'),'the next open phase is the active one');
assert.ok(animated.includes('whitebox')&&animated.includes('sb-phase-content'));
animated=[]; await click('[data-sb-action=hand]'); assert.deepEqual(animated,[],'later redraws do not animate');
await click('[data-sb-action=fold][data-sb-value=concept]');
assert.equal(top('whitebox'),open); assert.ok(q('[data-sb-section=concept] [data-sb-card=a]'));
console.log('PASS actions before loading, unknown actions, errors on the board and in a dialog, list, history, hand, fold and unfold');
process.exit(0);
