// 20-A: the timeline, Compare and Restore use each revision's own file. Approvals from before picks are not shown,
// but the version they kept a copy of still opens.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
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

const asset=(digest)=>({uid:'u1',id:'gate',name:'gate.png',thumb:true,digest});
const rev=(id,digest,extra={})=>({id,title:id,kind:'Library asset',created:'2026-12-01T10:00:00Z',asset:asset(digest),...extra});
const snap=(id,revision,extra={})=>({id,cardId:'gate',revisionId:revision.id,dependencies:[],checks:{},rationale:'',created:'2026-12-02T10:00:00Z',snapshot:{caption:'Gate',revision:{...revision,...extra}}});
const g1=rev('g1','d1'),g2=rev('g2','d2',{parent:'g1'}),g3=rev('g3','d3',{parent:'g2'}),gx=rev('gx','dx');
const empty=()=>({question:'?',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames=Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,empty()]));
Object.assign(frames.concept,{pick:'gate',pickInfo:{by:'person',revisionId:'g2'},approvalId:'a-ok',approvals:[
  snap('a-x1',gx,{url:'/drafts/x1.png',preview:'/drafts/x1.png'}),snap('a-x2',gx,{url:'/drafts/x2.png',preview:'/drafts/x2.png'}),
  snap('a-ok',g2,{url:'/drafts/retained-g2.png',preview:'/drafts/retained-g2.png',sha256:'h2'}),
  {id:'a-n1',cardId:'linked',revisionId:'n1',dependencies:[],checks:{},rationale:'',snapshot:{caption:'Linked model',revision:{id:'n1',title:'n1',kind:'Library asset',asset:{uid:'u2',id:'tower.glb',name:'tower.glb',digest:'e1'},url:'/drafts/kept-n1.glb',sha256:'n1'}}}],
  cards:[{id:'gate',kind:'draft',x:0,y:0,w:275,h:155,caption:'Gate',revisionId:'g3',revisions:[g1,g2,g3]},
    {id:'linked',kind:'draft',x:800,y:0,w:275,h:155,caption:'Linked model',revisionId:'n2',revisions:[
      {id:'n0',title:'n0',kind:'Library asset',asset:{uid:'u2',id:'tower.glb',name:'tower.glb',digest:'e0'}},
      {id:'n1',title:'n1',kind:'Library asset',parent:'n0',asset:{uid:'u2',id:'tower.glb',name:'tower.glb',digest:'e1'}},
      {id:'n2',title:'n2',kind:'Library asset',parent:'n1',asset:{uid:'u2',id:'tower.glb',name:'tower.glb',digest:'e2'}}]},
    {id:'kept',kind:'draft',x:1200,y:0,w:275,h:155,caption:'Kept',revisionId:'k2',revisions:[
      rev('k1','d1',{url:'/drafts/k1.png',preview:'/drafts/k1.png',sha256:'k1',retained:true}),rev('k2','d3',{parent:'k1'})]},
    {id:'model',kind:'draft',x:400,y:0,w:275,h:155,caption:'Model',revisionId:'m3',revisions:['m1','m2','m3'].map((id,i)=>({id,title:id,kind:'Blockout draft',url:`/drafts/${id}.glb`,...(i&&{parent:'m'+i})}))}]});
// The upgrade puts the kept copies on the versions themselves.
const migrated=data=>JSON.parse(execFileSync('python3',['-c','import json,sys; from picks import migrate; data=json.load(sys.stdin); migrate(data); print(json.dumps(data))'],
  {cwd:new URL('..',import.meta.url),input:JSON.stringify(data)}));
let state={revision:1,data:migrated(withGates({activeBoard:'board',boards:[{id:'board',title:'Crossing',recipe:'location',stage:'concept',brief:'',frames}]}))};
globalThis.fetch=async(path,opt={})=>{
  let data;
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){const body=JSON.parse(opt.body);state={revision:state.revision+1,data:body.data};}
    data=state;
  } else if(path==='/api/catalogue') data={items:[{uid:'u1',id:'gate',name:'gate.png',tab:'textures',thumb:true,digest:'d3'},{uid:'u2',id:'tower.glb',name:'tower.glb',digest:'e2'}]};
  else if(path.startsWith('/api/previews')) data={sources:{'catalogue:u2':'dg'},previews:{dg:{status:'ready',glb:'/drafts/now.glb'}}};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path.startsWith('/api/')) return {ok:false,status:404,json:async()=>({error:'none'})};
  else throw Error('Unexpected '+path);
  return {ok:true,json:async()=>structuredClone(data)};
};
const root=document.querySelector('#root');
const wait=(ms=10)=>new Promise(r=>setTimeout(r,ms));
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const concept=()=>state.data.boards[0].frames.concept;
const gate=()=>concept().cards[0];
const tap=async id=>{const el=q(`[data-sb-card="${id}"]`),area=el.closest('.sb-viewport');for(const t of ['pointerdown','pointerup'])dispatch(t==='pointerdown'?el:area,t,{pointerId:3,button:0,clientX:50,clientY:50,detail:1});await wait(400);};
const details=async()=>{await tap('gate');q('.sb-work.is-active .sb-footer [data-sb-action="card"]').click();await wait();};
const img=(row)=>row.querySelector('img')?.getAttribute('src')||'';
let focusOptions=null;
await mountStoryboard(root,{loadFocus3d:async()=>({openFocus3d:o=>{focusOptions=o;return {};}})});
await wait(50);
q('[data-map-board="board"]').click();
await wait();
const approvals=JSON.stringify(concept().approvals);

await details();
const row=(key)=>q(`[data-sb-timeline-row="${key}"]`);
assert.equal(img(row('gate:g3')),'/thumb/gate?s=1024','the current revision shows the live source');
assert.equal(img(row('gate:g2')),'/drafts/retained-g2.png?s=1024','an older revision shows its retained copy');
assert.equal(img(row('gate:g1')),'','a changed source never stands in for an older revision');
// A version that is gone from the card stays in the saved approval only.
assert.equal(root.querySelectorAll('[data-sb-timeline-row]').length,3);
assert.doesNotMatch(q('dialog').textContent,/approv/i);

// Compare v2 with v3: each side has its own file, and v2 keeps its review warning.
for(const key of ['gate:g3','gate:g2']){const box=q(`[data-sb-timeline-pick][value="${key}"]`);box.checked=true;dispatch(box,'change');}
q('[data-sb-action="timeline-compare"]').click();
await wait();
const tiles=[...root.querySelectorAll('.sb-compare-tile')];
assert.deepEqual(tiles.map(t=>t.querySelector('img')?.getAttribute('src')),['/thumb/gate?s=1024','/drafts/retained-g2.png']);
assert.match(tiles[1].textContent,/v2 picked · retained copy/);
q('dialog').close();

// Restore v1: only its fingerprint is kept, so nothing is restored.
await details();
q('[data-sb-action="restore-revision"][data-sb-value="gate:gate:g1"]').click();
await wait(250);
assert.equal(gate().revisions.length,3,'no unverified restore');
assert.match(root.textContent,/Only the fingerprint of this version is kept/);
// Restore v2: the retained copy, not the live file.
await details();
q('[data-sb-action="restore-revision"][data-sb-value="gate:gate:g2"]').click();
await wait(250);
assert.equal(gate().revisions.at(-1).url,'/drafts/retained-g2.png');
assert.equal(gate().revisions.at(-1).restoredRevision,'g2');
assert.equal(JSON.stringify(concept().approvals),approvals,'approvals never change');
// 20-C: comparing v1 with v2 while v3 is active opens v2, and the phase sheet shows v2 under v2's label.
await tap('model');
q('.sb-work.is-active .sb-footer [data-sb-action="card"]').click();
await wait();
for(const key of ['model:m1','model:m2']){const box=q(`[data-sb-timeline-pick][value="${key}"]`);box.checked=true;dispatch(box,'change');}
q('[data-sb-action="timeline-compare"]').click();
await wait(100);
assert.equal(focusOptions.url,'/drafts/m2.glb');
const own=focusOptions.phases.find(p=>p.self);
assert.equal(own.url,'/drafts/m2.glb','the sheet renders the revision open in Focus');
assert.match(own.note,/v2/);
assert.equal(concept().cards.find(c=>c.id==='model').revisionId,'m3','v3 stays current');
// 20-A in 3D Focus: comparing v1 of a linked model with v2 uses v1's retained model, not today's model;
// v0, whose source changed without a retained copy, is not offered as today's model.
focusOptions=null;
await tap('linked');
q('.sb-work.is-active .sb-footer [data-sb-action="card"]').click();
await wait();
for(const key of ['linked:n2','linked:n1']){const box=q(`[data-sb-timeline-pick][value="${key}"]`);box.checked=true;dispatch(box,'change');}
q('[data-sb-action="timeline-compare"]').click();
await wait(100);
assert.equal(focusOptions.url,'/drafts/now.glb','the current revision is today\'s model');
assert.equal(focusOptions.others.find(o=>o.id==='concept:linked:n1')?.url,'/drafts/kept-n1.glb','v1 uses its retained model');
assert.equal(focusOptions.others.some(o=>o.id==='concept:linked:n0'),false,'v0 has only a fingerprint and is not shown as today\'s model');
// A version kept by a pick restores with its exact file and stays kept, so it can be picked again.
q('dialog')?.close?.();
await tap('kept');
q('.sb-work.is-active .sb-footer [data-sb-action="card"]').click();
await wait();
assert.equal(img(row('kept:k1')),'/drafts/k1.png?s=1024');
q('[data-sb-action="restore-revision"][data-sb-value="kept:kept:k1"]').click();
await wait(250);
const again=concept().cards.find(c=>c.id==='kept').revisions.at(-1);
assert.deepEqual([again.restoredRevision,again.url,again.sha256,again.retained],['k1','/drafts/k1.png','k1',true]);
console.log('PASS history media: retained copies in timeline, Compare and Restore; unverified restore refused; old approvals hidden and unchanged');
process.exit(0);
