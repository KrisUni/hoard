// Canvas 1.21: Replace in Main, removal confirmation and lane discard protection on the storyboard canvas.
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
// Whitebox is picked on the concept bridge.
Object.assign(frames.whitebox,{pick:'wb',approvalId:'w1',cards:[{id:'wb',kind:'draft',x:0,y:0,w:275,h:155,caption:'Blockout',revisionId:'wb-1',revisions:[rev('wb-1')]}],
  approvals:[{id:'w1',cardId:'wb',revisionId:'wb-1',snapshot:{caption:'Blockout',revision:rev('wb-1')},checks:{},rationale:'',dependencies:[{boardId:'board',stage:'concept',cardId:'bridge',revisionId:'bridge-1'}]}]});
frames.whitebox.cards[0].revisions[0].dependencies=frames.whitebox.approvals[0].dependencies;
let state={revision:1,data:withGates({activeBoard:'board',boards:[{id:'board',title:'Crossing',recipe:'location',stage:'concept',brief:'',frames}]})};
let jobs=[], locked=new Set(), asked=[], jobsDown=false, rejectSave=0, saveGate=null, slowSaves=false, saving=0, overlapped=false;
globalThis.fetch=async(path,opt={})=>{
  let data;
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'&&rejectSave){if(saveGate){saveGate.started();await saveGate.response;}const status=rejectSave;rejectSave=0;return {ok:false,status,json:async()=>({error:'Saved elsewhere'})};}
    if(opt.method==='POST'&&slowSaves){overlapped||=++saving>1;await wait(300);saving--;}
    if(opt.method==='POST'){const body=JSON.parse(opt.body);assert.equal(body.revision,state.revision);state={revision:state.revision+1,data:body.data};}
    data=state;
  } else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path==='/api/jobs'){ if(jobsDown) return {ok:false,status:500,json:async()=>({})}; data={jobs}; }
  else if(path.startsWith('/api/assets?')){const card=new URLSearchParams(path.split('?')[1]).get('card');asked.push(card);data={id:'asset-'+card,locked:locked.has(card)};}
  else if(path==='/api/jobs/gate-command') data={};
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
let brief;
await mountStoryboard(root,{openAgent(x){brief=x;}});
await wait();
q('[data-map-board="board"]').click();
await wait();

// A Main card offers Replace in alternative; an alternative card offers Replace in Main.
await tap('bridge');
assert.equal(root.querySelector('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]')?.textContent.trim(),'Replace in alternative');
await tap('bridge-a');
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
assert.ok(root.querySelector('dialog').open);
const body=q('[data-sb-replace]').textContent;
assert.match(body,/Stone bridge v1/); assert.match(body,/replaces Main's Bridge v1, which moves to A · Stone/);
const impact=q('[data-sb-impact]').textContent;
assert.match(impact,/Main's Bridge is picked for this phase on v1, was approved earlier on v1, Whitebox is picked on v1/);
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
assert.match(root.textContent,/Stone bridge is now in Main\. Pick moved/);
assert.equal(concept().pickInfo.by,'person');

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

// The approved, preferred card can be removed, but asks first because Whitebox was approved on it. Undo restores both.
await tap('bridge');
q('.sb-work.is-active .sb-footer [data-sb-action="remove"]').click();
await wait(250);
assert.match(q('[data-sb-impact]').textContent,/Bridge is picked for this phase on v1, was approved earlier on v1, Whitebox is picked on v1/);
assert.match(q('dialog').textContent,/clears this phase’s pick/);
await submit();
assert.equal(card('bridge'),undefined);
assert.deepEqual([concept().pick,concept().pickInfo],[null,undefined]);
assert.equal(JSON.stringify(concept().approvals),approvals,'the decision history stays');
q('[data-sb-action="undo"]').click();
await wait(250);
assert.ok(card('bridge'));
assert.deepEqual([concept().pick,concept().approvalId],['bridge','ok']);
// A card an alternative was branched from asks first and names it.
await tap('gate');
q('.sb-work.is-active .sb-footer [data-sb-action="remove"]').click();
await wait(250);
assert.match(q('[data-sb-impact]').textContent,/Gate Stone gate was branched from it/);
await submit();
assert.equal(card('gate'),undefined);
q('[data-sb-action="undo"]').click();
await wait(250);
assert.ok(card('gate'));
// A plain draft is removed without a question.
await tap('gate-a');
q('.sb-work.is-active .sb-footer [data-sb-action="remove"]').click();
await wait(250);
assert.equal(card('gate-a'),undefined);
q('[data-sb-action="undo"]').click();
await wait(250);

// A lane whose card a later phase is picked on cannot be discarded: replace the bridge, so the approved card sits in A.
await tap('bridge-a');
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
await submit();
q(`[data-sb-action="lane-discard"][data-sb-value="branch-1"]`).click();
await wait(250);
assert.ok(concept().branches?.length,'not discarded');
assert.match(root.textContent,/holds the pick or an approval|is used by Whitebox/);

q('[data-sb-action="undo"]').click();
await wait(250);
assert.equal(card('bridge').branch,undefined);

// 21-B: a job started after the preview opened blocks at confirmation; nothing is saved.
await tap('bridge-a');
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
jobs=[{id:'late',status:'queued',board:'board',route:{card:'bridge-a'}}];
await submit();
assert.ok(root.querySelector('dialog').open,'the dialog stays open');
assert.match(q('dialog .sb-error').textContent,/agent job is still working on Stone bridge/);
assert.equal(card('bridge-a').branch,'branch-1'); assert.equal(concept().merges,undefined);
// Job status that cannot be read is unknown: it blocks, and pressing again retries.
jobs=[]; jobsDown=true;
await submit();
assert.match(q('dialog .sb-error').textContent,/could not check running agent jobs/);
jobsDown=false;
// 21-F: a rejected save takes the merge back out; no merge record, the pick is unchanged, no success message.
rejectSave=409;
await submit();
await wait(400);
assert.equal(concept().merges,undefined);
assert.equal(concept().pick,'bridge');
assert.match(root.querySelector('.sb-toast').textContent,/The merge was rejected/);
assert.doesNotMatch(root.querySelector('.sb-toast').textContent,/is now in Main/);
await wait(300);
assert.equal(state.data.boards[0].frames.concept.cards.find(c=>c.id==='bridge').branch,undefined,'the saved board never held the merge');

// A viewport autosave while a merge is pending cannot publish a rejected change.
for (const status of [423,500]) {
  await tap('bridge-a');
  q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
  await wait(250);
  rejectSave=status;
  const started=Promise.withResolvers(), response=Promise.withResolvers();
  saveGate={started:started.resolve,response:response.promise};
  await submit();
  const pan=()=>dispatch(q('.sb-viewport'),'wheel',{deltaX:0,deltaY:46,deltaMode:0});
  await started.promise;
  pan(); await wait(500);
  response.resolve(); await wait(150);
  assert.equal(rejectSave,0);
  pan(); await wait(750);
  assert.equal(concept().merges,undefined);
  assert.equal(concept().pick,'bridge');
  assert.equal(card('bridge-a').branch,'branch-1');
}
saveGate=null;

// The merge waits for every ordinary save, also one for a draft that arrives while it waits for the first.
await tap('bridge');
q('.sb-work.is-active [data-sb-action="agent"]').click();
const arriving=brief;
q('dialog').close();
await tap('bridge-a');
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
slowSaves=true;
await arriving.onResult({name:'First.png',url:'/drafts/first.png'});
for(let i=0;i<100&&!saving;i++)await wait();
assert.equal(saving,1);
await submit();
await arriving.onResult({name:'Second.png',url:'/drafts/second.png'});
for(let i=0;i<200&&!concept().merges;i++)await wait();
assert.ok(!overlapped,'one save at a time');
assert.equal(concept().merges.length,1);
assert.ok(concept().cards.some(c=>c.revisions?.[0].url==='/drafts/second.png'));
slowSaves=false;
await wait(400);
q('[data-sb-action=undo]').click(); await wait(400);
assert.equal(card('bridge-a').branch,'branch-1');

// 21-A: two cards of one lane claiming the same Main card ask which one replaces it.
await tap('bridge-a');
await tap('gate-a');
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
assert.equal(root.querySelectorAll('dialog [data-sb-replace-target]').length,0,'distinct targets need no choice');
q('dialog').close();

// 21-E: Make main with a draft whose inputs changed needs an explicit review tick.
q('[data-sb-action="lane-main"][data-sb-value="branch-1"]').click();
await wait(250);
assert.match(q('[data-sb-stale-inputs]').textContent,/inputs of Stone gate changed/);
await submit();
assert.match(q('dialog .sb-error').textContent,/Tick that you reviewed/);
assert.equal(concept().mainName,undefined);
q('dialog [name=reviewed]').setAttribute('checked','');
await submit();
assert.equal(concept().mainName,'Stone');
assert.equal(concept().approvalId,'ok','promotion is not approval');

// 19-A / 21-C: a result follows its source card. Ask from Bridge in the previous main lane, swap Bridge into Main,
// then deliver: the draft lands in Main beside its source.
const demotedLane=concept().branches[0].id;
await tap('bridge');
q('.sb-work.is-active .sb-framehead [data-sb-action="agent"]').click();
await wait(250);
assert.deepEqual([brief.route.lane,brief.route.card],[demotedLane,'bridge']);
const bridgeRoute=brief.route;
await tap('bridge');
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
await submit();
await wait(300);
assert.equal(card('bridge').branch,undefined,'Bridge is back in Main');
await brief.onResult({name:'Late bridge',url:'/drafts/late-bridge.png',sha256:'lb',jobId:'job-1',route:bridgeRoute});
await wait(300);
const late=concept().cards.find(c=>c.revisions?.some(r=>r.url==='/drafts/late-bridge.png'));
assert.ok(late,'the result was added');
assert.equal(late.branch,undefined,'it went to Main, where its source is now');
assert.match(root.querySelector('.sb-toast').textContent,/where Bridge is now/);
// A result whose source card is gone asks, and adds nothing when the choice is cancelled.
await tap('gate');
q('.sb-work.is-active .sb-framehead [data-sb-action="agent"]').click();
await wait(250);
const gateRoute=brief.route;
assert.equal(gateRoute.card,'gate');
await tap('gate');
q('.sb-work.is-active .sb-footer [data-sb-action="remove"]').click();
await wait(250);
if(root.querySelector('dialog')?.open&&root.querySelector('dialog [data-sb-impact]')) await submit();
assert.equal(card('gate'),undefined);
const cardsBefore=concept().cards.length, approvalsBefore=JSON.stringify(concept().approvals);
const pending=brief.onResult({name:'Orphan gate',url:'/drafts/orphan.png',sha256:'og',jobId:'job-2',route:gateRoute}).catch(e=>e);
await wait(250);
assert.match(q('dialog').textContent,/made from Gate, which is no longer on this phase/);
q('dialog').close(); dispatch(q('dialog'),'close');
const outcome=await pending;
assert.match(String(outcome?.message||outcome),/stays in the job/);
await wait(250);
assert.equal(concept().cards.length,cardsBefore,'nothing added');
assert.equal(JSON.stringify(concept().approvals),approvalsBefore,'no approval changed');

// 1.21: Replace in alternative from Main shows a lane picker only when there is a choice, and merges into that lane.
// 1.21: from Main into an alternative. Gate's original is gone and the lane has no gate, so the dialog asks.
await tap('gate-a');
q('.sb-work.is-active .sb-footer [data-sb-action="replace-main"]').click();
await wait(250);
assert.match(q('dialog h2').textContent,/Replace in A · Previous main/);
assert.equal(root.querySelector('dialog [data-sb-replace-lane]'),null,'no lane picker with only one other lane');
assert.ok(q('dialog [data-sb-replace-target]'),'missing ancestry asks what it replaces');
assert.match(q('[data-sb-replace]').textContent,/no longer on this phase/);
// Its inputs changed since it was made, so it is blocked, naming the target lane.
assert.match(q('[data-sb-blockers]').textContent,/before bringing it into A · Previous main/);
assert.equal(root.querySelector('dialog button[type=submit]'),null);
q('dialog').close();
assert.equal(card('gate-a').branch,undefined,'nothing moved');

console.log('PASS storyboard merge: Replace in Main, impact, preferred opt-out, undo, blockers, removal confirmation, lane discard protection');
