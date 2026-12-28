// Canvas 1.20: the revision timeline in card Details — compare, show, restore. Approvals never change.
import assert from 'node:assert/strict';
import {installFocusFixture} from './focus-fixture.mjs';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
import {withGates} from './with-gates.mjs';
const {window,document}=parseHTML('<html><body><main id="root"></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
window.matchMedia=()=>({matches:true});
globalThis.CSS={escape:s=>s}; globalThis.requestAnimationFrame=f=>setTimeout(f,1); globalThis.cancelAnimationFrame=clearTimeout;
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 650}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:650});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};
globalThis.FormData=class{constructor(el){this.fields=[...el.querySelectorAll('[name]')]}getAll(k){return this.fields.filter(e=>e.getAttribute('name')===k).map(e=>e.value||'')}get(k){return this.getAll(k)[0]}has(k){return !!this.getAll(k).length}};
const dispatch=(el,type,props={})=>el.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),props));
installFocusFixture(window,document,dispatch);

const rev=(id,title,extra={})=>({id,title,url:`/drafts/${id}.png`,kind:'Concept art',sha256:id,created:'2026-12-0'+id.at(-1)+'T10:00:00Z',...extra});
const accepted={id:'ok',cardId:'bridge',revisionId:'bridge-2',snapshot:{caption:'Bridge',revision:rev('bridge-2','Arched')},dependencies:[]};
const empty=()=>({question:'?',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames=Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,empty()]));
Object.assign(frames.concept,{question:'Which crossing?',pick:'bridge',pickInfo:{by:'person',revisionId:'bridge-2'},approvals:[accepted],approvalId:'ok',cards:[
  {id:'bridge',kind:'draft',x:0,y:0,w:275,h:155,caption:'Bridge',revisionId:'bridge-3',revisions:[
    rev('bridge-1','Flat'),rev('bridge-2','Arched',{parent:'bridge-1',jobId:'job-abcdef123'}),rev('bridge-3','Arched, lower',{parent:'bridge-2'})]},
]});
let state={revision:1,data:withGates({activeBoard:'board',boards:[{id:'board',title:'Crossing',recipe:'location',stage:'concept',brief:'',frames}]})};
globalThis.fetch=async(path,opt={})=>{
  let data;
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){const body=JSON.parse(opt.body);assert.equal(body.revision,state.revision);state={revision:state.revision+1,data:body.data};}
    data=state;
  } else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path.startsWith('/api/assets')) return {ok:false,status:404,json:async()=>({error:'none'})};
  else throw Error('Unexpected '+path);
  return {ok:true,json:async()=>structuredClone(data)};
};
const root=document.querySelector('#root');
const wait=(ms=10)=>new Promise(r=>setTimeout(r,ms));
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const all=s=>[...root.querySelectorAll(s)];
const concept=()=>state.data.boards[0].frames.concept;
const bridge=()=>concept().cards.find(c=>c.id==='bridge');
const tap=async id=>{const el=q(`[data-sb-card="${id}"]`),area=el.closest('.sb-viewport');for(const t of ['pointerdown','pointerup'])dispatch(t==='pointerdown'?el:area,t,{pointerId:3,button:0,clientX:50,clientY:50,detail:1});await wait(400);};
const details=async()=>{await tap('bridge');q('.sb-work.is-active .sb-footer [data-sb-action="card"]').click();await wait();};
const tick=(key)=>{const box=q(`[data-sb-timeline-pick][value="bridge:${key}"]`);box.checked=true;dispatch(box,'change');};
await mountStoryboard(root,{});
await wait();
q('[data-map-board="board"]').click();
await wait();
const approvals=JSON.stringify(concept().approvals);

// The timeline: newest first, who made each revision, what changed, and which one is approved.
await details();
const rows=all('[data-sb-timeline-row]');
assert.deepEqual(rows.map(r=>r.dataset.sbTimelineRow),['bridge:bridge-3','bridge:bridge-2','bridge:bridge-1']);
assert.match(rows[0].textContent,/v3 · Arched, lower[\s\S]*You[\s\S]*New file/);
assert.match(rows[1].textContent,/v2 · Arched[\s\S]*Picked[\s\S]*Agent job job-abcd/);
assert.match(rows[2].textContent,/First version/);
assert.ok(rows[0].classList.contains('is-current'));
assert.equal(q('[data-sb-action="timeline-compare"]').disabled,true);

// At most two picks; Compare enables at two and labels both sides with version and approval.
tick('bridge-1'); tick('bridge-3');
assert.equal(q('[data-sb-action="timeline-compare"]').disabled,false);
tick('bridge-2');
assert.deepEqual(all('[data-sb-timeline-pick]').filter(b=>b.checked).map(b=>b.value),['bridge:bridge-3','bridge:bridge-2'],'the oldest pick is dropped');
q('[data-sb-action="timeline-compare"]').click();
await wait();
const labels=all('dialog .sb-compare-tile h3').map(h=>h.textContent);
assert.deepEqual(labels,['Bridge · v3 draft · picked is v2','Bridge · v2 picked']);
q('dialog [data-sb-action="close"]').click();
await wait();

// Show this version: the card shows v1; the pick and the approval stay.
await details();
q('[data-sb-action="use-revision"][data-sb-value="bridge:bridge-1"]').click();
await wait(250);
assert.equal(bridge().revisionId,'bridge-1');
assert.equal(concept().pick,'bridge');
assert.equal(JSON.stringify(concept().approvals),approvals);

// Restore v2 (the approved one) as a new draft: a new revision on top, earlier revisions and approvals untouched.
await details();
q('[data-sb-action="restore-revision"][data-sb-value="bridge:bridge:bridge-2"]').click();
await wait(250);
assert.equal(bridge().revisions.length,4);
const restored=bridge().revisions.at(-1);
assert.equal(bridge().revisionId,restored.id);
assert.equal(restored.restoredRevision,'bridge-2');
assert.equal(restored.jobId,undefined,'a restore is yours');
assert.equal(restored.parent,'bridge-1','on top of the version that was showing');
assert.equal(restored.url,'/drafts/bridge-2.png');
assert.deepEqual(bridge().revisions.slice(0,3).map(r=>r.id),['bridge-1','bridge-2','bridge-3']);
assert.equal(JSON.stringify(concept().approvals),approvals);
await details();
assert.match(q('[data-sb-timeline-row]').textContent,/v4 · Arched[\s\S]*You[\s\S]*Restored from v2/);
// Undo removes the restore.
q('dialog [data-sb-action="close"]').click();
await wait();
dispatch(document,'keydown',{key:'z',ctrlKey:true});
await wait(250);
assert.equal(bridge().revisions.length,3);

console.log('PASS storyboard timeline: rows, authors, approval badges, two-pick compare with labels, show, restore, undo');
process.exit(0);
