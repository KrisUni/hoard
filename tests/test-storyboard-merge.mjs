// Canvas 1.21: Replace in Main, removal confirmation and lane discard protection on the storyboard canvas.
import assert from 'node:assert/strict';
import {installFocusFixture} from './focus-fixture.mjs';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
const {window,document}=parseHTML('<html><body><main id="root"></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
window.matchMedia=()=>({matches:true});
globalThis.CSS={escape:s=>s}; globalThis.requestAnimationFrame=f=>setTimeout(f,1); globalThis.cancelAnimationFrame=clearTimeout;
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 650}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:650});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};
globalThis.FormData=class{constructor(el){this.fields=[...el.querySelectorAll('[name]')].filter(e=>e.getAttribute('type')!=='checkbox'||e.hasAttribute('checked'))}getAll(k){return this.fields.filter(e=>e.getAttribute('name')===k).map(e=>e.value||'')}get(k){return this.getAll(k)[0]??null}has(k){return !!this.getAll(k).length}};
const dispatch=(el,type,props={})=>el.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),props));
installFocusFixture(window,document,dispatch);

const rev=(id,extra={})=>({id,title:id,url:`/drafts/${id}.png`,kind:'Concept art',sha256:id,...extra});
const empty=()=>({question:'?',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames=Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,empty()]));
const approval={id:'ok',cardId:'bridge',revisionId:'bridge-1',snapshot:{caption:'Bridge',revision:rev('bridge-1')},dependencies:[],checks:{},rationale:''};
Object.assign(frames.concept,{pick:'bridge',approvals:[approval],approvalId:'ok',
  branches:[{id:'branch-1',letter:'A',name:'Stone',kind:'phase',from:['bridge','gate'],parent:null,created:'t0',collapsed:false}],
  cards:[
    {id:'bridge',kind:'draft',x:0,y:0,w:275,h:155,caption:'Bridge',revisionId:'bridge-1',revisions:[rev('bridge-1')]},
    {id:'gate',kind:'draft',x:320,y:0,w:275,h:155,caption:'Gate',revisionId:'gate-1',revisions:[rev('gate-1')]},
    {id:'bridge-a',kind:'draft',x:800,y:0,w:275,h:155,caption:'Stone bridge',branch:'branch-1',alternativeOf:'bridge',revisionId:'ba-1',revisions:[rev('ba-1',{parent:'bridge-1',branchedFrom:{cardId:'bridge',revisionId:'bridge-1'}})]},
    {id:'gate-a',kind:'draft',x:1120,y:0,w:275,h:155,caption:'Stone gate',branch:'branch-1',alternativeOf:'gate',revisionId:'ga-1',revisions:[rev('ga-1',{parent:'gate-1',branchedFrom:{cardId:'gate',revisionId:'gate-1'},dependencies:[{boardId:'board',stage:'whitebox',cardId:'wb',revisionId:'wb-0'}]})]},
  ]});
// Whitebox is approved on the concept bridge.
Object.assign(frames.whitebox,{pick:'wb',approvalId:'w1',cards:[{id:'wb',kind:'draft',x:0,y:0,w:275,h:155,caption:'Blockout',revisionId:'wb-1',revisions:[rev('wb-1')]}],
  approvals:[{id:'w1',cardId:'wb',revisionId:'wb-1',snapshot:{caption:'Blockout',revision:rev('wb-1')},checks:{},rationale:'',dependencies:[{boardId:'board',stage:'concept',cardId:'bridge',revisionId:'bridge-1'}]}]});
let state={revision:1,data:{activeBoard:'board',boards:[{id:'board',title:'Crossing',recipe:'location',stage:'concept',brief:'',frames}]}};
let jobs=[], locked=new Set(), asked=[];
globalThis.fetch=async(path,opt={})=>{
  let data;
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){const body=JSON.parse(opt.body);assert.equal(body.revision,state.revision);state={revision:state.revision+1,data:body.data};}
    data=state;
  } else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path==='/api/jobs') data={jobs};
  else if(path.startsWith('/api/assets?')){const card=new URLSearchParams(path.split('?')[1]).get('card');asked.push(card);data={id:'asset-'+card,locked:locked.has(card)};}
  else throw Error('Unexpected '+path);
  return {ok:true,json:async()=>structuredClone(data)};
};
const root=document.querySelector('#root');
const wait=(ms=10)=>new Promise(r=>setTimeout(r,ms));
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const concept=()=>state.data.boards[0].frames.concept;
const card=id=>concept().cards.find(c=>c.id===id);
const tap=async(id,extra={})=>{const el=q(`[data-sb-card="${id}"]`),area=el.closest('.sb-viewport');for(const t of ['pointerdown','pointerup'])dispatch(t==='pointerdown'?el:area,t,{pointerId:3,button:0,clientX:50,clientY:50,detail:1,...extra});await wait(400);};
const submit=async()=>{dispatch(q('dialog form'),'submit',{});await wait(250);};
await mountStoryboard(root,{openAgent(){}});
await wait();
q('[data-map-board="board"]').click();
await wait();

// Main cards offer no Replace in Main; an alternative card does.
await tap('bridge');
assert.equal(root.querySelector('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]'),null);
await tap('bridge-a');
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
assert.ok(root.querySelector('dialog').open);
const body=q('[data-sb-replace]').textContent;
assert.match(body,/Stone bridge v1/); assert.match(body,/replaces Main's Bridge v1, which moves to A · Stone/);
const impact=q('[data-sb-impact]').textContent;
assert.match(impact,/holds the approval of this phase/); assert.match(impact,/Whitebox is approved on it/); assert.match(impact,/keeps the approval in A · Stone/);
assert.ok(q('dialog [name=prefer]').hasAttribute('checked'),'preferred moves only with the box ticked, which it is by default');
assert.deepEqual(asked.sort(),['bridge','bridge-a'],'locks are checked for both cards');
const approvals=JSON.stringify(concept().approvals), whitebox=JSON.stringify(state.data.boards[0].frames.whitebox);
await submit();
assert.equal(card('bridge-a').branch,undefined,'the alternative card is in Main');
assert.equal(card('bridge').branch,'branch-1','the replaced card moved aside');
assert.deepEqual([card('bridge-a').x,card('bridge').x],[0,800]);
assert.equal(concept().pick,'bridge-a');
assert.equal(JSON.stringify(concept().approvals),approvals,'approvals never change');
assert.equal(JSON.stringify(state.data.boards[0].frames.whitebox),whitebox,'later phases keep their pins');
assert.equal(concept().merges.length,1);
assert.match(root.textContent,/Stone bridge is now in Main\. Preferred draft moved; approvals are unchanged/);
assert.match(q('.sb-work.is-active').textContent,/Approval pinned · Draft changed|Earlier approval is pinned/,'Main shows the approval is elsewhere');

// The timeline records the merge; undo reverses the whole merge.
q('[data-sb-action="undo"]').click();
await wait(250);
assert.equal(card('bridge').branch,undefined); assert.equal(card('bridge-a').branch,'branch-1');
assert.equal(concept().pick,'bridge'); assert.equal(concept().merges,undefined);

// Unticking keeps the pick; Details offers Replace in Main for an alternative card.
await tap('bridge-a');
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
q('dialog [name=prefer]').removeAttribute('checked');
await submit();
assert.equal(concept().pick,'bridge','the pick stays when unticked');
assert.equal(card('bridge-a').branch,undefined);
q('[data-sb-action="undo"]').click();
await wait(250);

// A running agent job on either card blocks the merge, with the reason and no submit button.
jobs=[{id:'j',status:'working',board:'board',route:{card:'gate'}}];
await tap('gate-a');
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
assert.match(q('[data-sb-blockers]').textContent,/agent job is still working on Gate/);
assert.match(q('[data-sb-blockers]').textContent,/inputs of Stone gate changed since it was made/,'an agent draft made from an approval that has since changed needs review first');
assert.equal(root.querySelector('dialog button[type=submit]'),null);
q('dialog').close();
jobs=[];
locked=new Set(['gate']);
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
assert.match(q('[data-sb-blockers]').textContent,/Gate is locked/);
q('dialog').close();
locked=new Set();

// Removing the approved card asks first and names what depends on it.
await tap('bridge');
q('.sb-work.is-active .sb-footer [data-sb-action="remove"]').click();
await wait(250);
assert.ok(root.querySelector('dialog').open,'removing the approved card asks');
assert.match(q('[data-sb-impact]').textContent,/Bridge holds the approval of this phase, Whitebox is approved on it/);
await submit();
assert.equal(card('bridge'),undefined);
assert.equal(concept().approvals.length,1,'the approval stays in Decision history');
q('[data-sb-action="undo"]').click();
await wait(250);
assert.ok(card('bridge'));
// A plain draft is removed without a question.
await tap('gate');
q('.sb-work.is-active .sb-footer [data-sb-action="remove"]').click();
await wait(250);
assert.equal(card('gate'),undefined);
q('[data-sb-action="undo"]').click();
await wait(250);

// A lane whose card a later phase is approved on cannot be discarded: replace the bridge, so the approved card sits in A.
await tap('bridge-a');
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
await submit();
q(`[data-sb-action="lane-discard"][data-sb-value="branch-1"]`).click();
await wait(250);
assert.ok(concept().branches?.length,'not discarded');
assert.match(root.textContent,/holds the pick or an approval|is used by Whitebox/);

console.log('PASS storyboard merge: Replace in Main, impact, preferred opt-out, undo, blockers, removal confirmation, lane discard protection');
