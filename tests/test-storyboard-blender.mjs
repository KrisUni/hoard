// Canvas 1.22: drafts and cameras sent from Blender wait on the board until someone adds them.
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
globalThis.FormData=class{constructor(el){this.fields=[...el.querySelectorAll('[name]')].filter(e=>e.getAttribute('type')!=='checkbox'||e.hasAttribute('checked'))}getAll(k){return this.fields.filter(e=>e.getAttribute('name')===k).map(e=>e.value||'')}get(k){return this.getAll(k)[0]??null}has(k){return !!this.getAll(k).length}};
const dispatch=(el,type,props={})=>el.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),props));
installFocusFixture(window,document,dispatch);


const rev=(id,extra={})=>({id,title:id,url:`/drafts/${id}.glb`,kind:'Blockout draft',sha256:id,...extra});
const empty=()=>({question:'?',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames=Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,empty()]));
const approval={id:'ok',cardId:'bridge',revisionId:'v1',snapshot:{caption:'Bridge',revision:rev('v1')},dependencies:[],checks:{},rationale:''};
Object.assign(frames.whitebox,{pick:'bridge',approvals:[approval],approvalId:'ok',
  branches:[{id:'branch-1',letter:'A',name:'Stone',kind:'phase',from:['bridge'],parent:null,created:'t0',collapsed:false}],
  cards:[{id:'bridge',kind:'draft',x:0,y:0,w:275,h:155,caption:'Bridge',revisionId:'v1',revisions:[rev('v1')]},
         {id:'stone',kind:'draft',x:800,y:0,w:275,h:155,caption:'Stone bridge',branch:'branch-1',alternativeOf:'bridge',revisionId:'s1',revisions:[rev('s1')]}]});
const camera={id:'cam-1',name:'Front',projection:'perspective',position:[0,-10,0],rotation:[0.707107,0.707107,0,0],euler:[90,0,0],target:[0,0,0],lens:50,sensor:36,fov:22.895,aspect:1.777778,reference:{url:'/art.png'},created:'c0'};
let state={revision:1,data:withGates({activeBoard:'board',boards:[{id:'board',title:'Crossing',recipe:'location',stage:'whitebox',brief:'',cameras:[camera],frames}]})};
const send=(id,extra={})=>({id,kind:'extension',board:'board',stage:'whitebox',status:'ready',created:'2026-12-20T00:00:00Z',results:[{name:'Stone.glb',url:'/drafts/stone2.glb',sha256:'stone2'}],cameras:[],
  route:{card:'stone',cardName:'Stone bridge',lane:'branch-1',laneName:'A · Stone',revision:'s1'},source:{file:'/p/Bridge.blend',objects:['Arch'],scope:'selection',blender:'5.2.6'},...extra});
let jobs=[send('j1'),send('j2',{results:[],cameras:[{...camera,name:'Front moved',position:[1,-10,0],reference:undefined}],route:{card:'bridge',cardName:'Bridge',revision:'v1'}}),{id:'agent',kind:'manual',board:'board',stage:'whitebox',status:'ready',results:[]}];
const dismissed=[];
globalThis.fetch=async(path,opt={})=>{
  let data;
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){const body=JSON.parse(opt.body);assert.equal(body.revision,state.revision);state={revision:state.revision+1,data:body.data};}
    data=state;
  } else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path==='/api/jobs') data={jobs};
  else if(path.startsWith('/api/jobs/')&&path.endsWith('/dismiss')){const id=path.split('/')[3];dismissed.push(id);jobs=jobs.map(j=>j.id===id?{...j,dismissed:true}:j);data={};}
  else if(path.startsWith('/api/assets')) data={assets:[]};
  else throw Error('Unexpected '+path);
  return {ok:true,json:async()=>structuredClone(data)};
};
const root=document.querySelector('#root');
const wait=(ms=10)=>new Promise(r=>setTimeout(r,ms));
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const wb=()=>state.data.boards[0].frames.whitebox;
const card=id=>wb().cards.find(c=>c.id===id);
await mountStoryboard(root,{openAgent(){}});
await wait();
q('[data-map-board="board"]').click();
await wait(50);
const head=()=>root.querySelector('[data-sb-section="whitebox"] [data-sb-action="blender-sends"]');
assert.equal(head()?.textContent.trim(),'From Blender · 2','both sends wait; the agent job is not listed');
head().click(); await wait(50);
const list=q('dialog').textContent;
assert.match(list,/Stone\.glb/); assert.match(list,/For Stone bridge · A · Stone · from Bridge\.blend/); assert.match(list,/1 camera/);
assert.match(list,/nothing is picked/);
// A poll may update all three inboxes without replacing an open form.
jobs.push(send('j3'), send('failed', {kind:'capture', status:'failed'}), send('plan', {kind:'apply', status:'queued', plan:{steps:[{stage:'whitebox'}]}}));
window.dispatchEvent(new window.Event('focus')); await wait(100);
assert.equal(q('dialog').textContent,list);
dispatch(q('dialog'),'cancel'); await wait(100);
assert.equal(head().textContent.trim(),'From Blender · 3');
assert.match(q('[data-sb-action="captures"]').textContent,/1 failed/);
assert.match(q('[data-sb-action="apply"]').textContent,/1 waiting/);
assert.match(q('[data-sb-action="overview-blender"]').textContent,/Blender · 3/);
jobs.splice(-3);
window.dispatchEvent(new window.Event('focus')); await wait(100);
head().click(); await wait(50);
const approvals=JSON.stringify(wb().approvals);

// Add draft: a new revision of the routed card, in its lane, credited to Blender; approvals unchanged.
q('dialog [data-sb-action="blender-add"][data-sb-value="j1"]').click(); await wait(400);
assert.equal(card('stone').revisions.length,2);
const added=card('stone').revisions[1];
assert.deepEqual([added.kind,added.url,added.blender.job,added.blender.file,added.jobId,added.parent],['Blender export','/drafts/stone2.glb','j1','/p/Bridge.blend',undefined,'s1']);
assert.equal(card('stone').revisionId,added.id,'sent for the shown version, so it is shown');
assert.equal(card('stone').branch,'branch-1');
assert.equal(JSON.stringify(wb().approvals),approvals,'approvals never change');
assert.equal(wb().cards.length,2,'no new card');
assert.equal(head()?.textContent.trim(),'From Blender · 1');

// Add cameras: Front is updated in place and keeps its reference image.
q('dialog [data-sb-action="blender-cameras"][data-sb-value="j2"]').click(); await wait(400);
const cams=state.data.boards[0].cameras;
assert.equal(cams.length,1);
assert.deepEqual([cams[0].id,cams[0].name,cams[0].position,cams[0].reference.url,cams[0].created,cams[0].fromBlender],['cam-1','Front moved',[1,-10,0],'/art.png','c0','j2']);
assert.equal(head(),null,'nothing left');
assert.equal(root.querySelector('dialog').open,false,'the list closes when empty');

// Undo brings the camera send back; Dismiss hides it for good.
dispatch(document,'keydown',{key:'z',ctrlKey:true}); await wait(400);
assert.equal(state.data.boards[0].cameras[0].name,'Front');
assert.equal(head()?.textContent.trim(),'From Blender · 1');
head().click(); await wait(50);
q('dialog [data-sb-action="blender-dismiss"][data-sb-value="j2"]').click(); await wait(100);
assert.deepEqual(dismissed,['j2']);
assert.equal(head(),null);

// A send whose card was removed asks where the draft goes.
jobs=[...jobs,send('j3',{route:{card:'gone',cardName:'Old arch',lane:'branch-1',laneName:'A · Stone',revision:'x'}})];
window.dispatchEvent(new window.Event('focus')); await wait(100);
head().click(); await wait(50);
assert.match(q('dialog').textContent,/no longer on this phase/);
q('dialog [data-sb-action="blender-add"][data-sb-value="j3"]').click(); await wait(100);
assert.match(q('dialog').textContent,/Choose where this draft goes/);
q('dialog select[name=lane] option[value="branch-1"]').setAttribute('selected','');
dispatch(q('dialog form'),'submit',{}); await wait(400);
const placed=wb().cards.find(c=>c.revisions[0]?.blender?.job==='j3');
assert.equal(placed?.branch,'branch-1','a new card in the chosen lane');
console.log('storyboard blender ok');
process.exit(0);
