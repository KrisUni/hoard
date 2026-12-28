// Runs that are cancelled, answered late or finished elsewhere. Each result reaches its own source once, and only while its run is still there.
import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
import * as gates from '../web/gates.js';
import {agentToConnect} from '../web/agents.js';
const {window,document}=parseHTML('<html><body><main></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
globalThis.FormData=class{
  constructor(form){this.values=[...form.querySelectorAll('[name]')].filter(e=>e.type!=='checkbox'||e.checked).map(e=>[e.getAttribute('name'),e.value]);}
  get(k){return this.values.find(v=>v[0]===k)?.[1]??null}
  getAll(k){return this.values.filter(v=>v[0]===k).map(v=>v[1])}
  has(k){return this.values.some(v=>v[0]===k)}
};
globalThis.sessionStorage={getItem:()=>null,setItem(){},removeItem(){}};
window.matchMedia=()=>({matches:true});
globalThis.CSS={escape:s=>s}; globalThis.requestAnimationFrame=f=>setTimeout(()=>f(performance.now()),1); globalThis.cancelAnimationFrame=clearTimeout;
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 4000}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:4000});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};
// The job list is read every two seconds. Here it is read every 20 ms. Notices fade when the test says so.
const later=globalThis.setTimeout, fades=[];
globalThis.setTimeout=(f,ms,...rest)=>ms===5000 ? fades.push(f) : later(f,ms===2000?20:ms,...rest);

const card=(id,url)=>({id,kind:'draft',caption:id,x:0,y:0,w:280,h:150,revisionId:id+'-1',revisions:[{id:id+'-1',title:id,url}]});
const knight=gates.install({id:'knight',recipe:'asset',title:'Death Knight',brief:''},gates.template('prop'));
const horns=card('horns','/horns.glb');
Object.assign(knight.frames.geometry,{cards:[horns,card('cloak','/cloak.glb')],pick:'horns',approvalId:'ok',
  approvals:[{id:'ok',cardId:'horns',revisionId:'horns-1',checks:{},dependencies:[],snapshot:{caption:'horns',revision:horns.revisions[0],notes:[]}}]});
const other=gates.install({id:'other',recipe:'asset',title:'Other',brief:''},gates.template('prop'));
other.frames.concept.cards=[card('sketch','/sketch.png')];
gates.useGate(other,gates.instance('sculpt'),()=>'sculpt');
let state={revision:1,data:{activeBoard:'knight',boards:[knight,other]}};
let holdSave, holdLaunch, holdThumb, loseAnswer=false, offline=false, listDown=false, polls=0;
const jobs=[], launched=[], cancelled=[];
let clients=[{id:'claude',kind:'agent',connected:true,automatic:true}], connecting=0;
const hold=()=>({arrived:Promise.withResolvers(),open:Promise.withResolvers()});
globalThis.fetch=async(path,opt={})=>{
  let data={};
  const [,id,op]=path.match(/^\/api\/jobs\/(\w+)(?:\/(\w+))?$/)||[];
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){
      const held=holdSave; holdSave=null;
      if(held){ held.arrived.resolve(); await held.open.promise; }
      if(offline) throw new Error('Connection lost');
      state={revision:state.revision+1,data:JSON.parse(opt.body).data};
    }
    data=state;
  } else if(path==='/api/connections') data={clients};
  else if(path==='/api/jobs/preview')return {ok:true,json:async()=>({versions:[]})};
  else if(path==='/api/jobs'){
    polls++;
    if(listDown) return {ok:false};
    data={jobs};
  } else if(id){
    const job=jobs.find(j=>j.id===id);
    if(op==='cancel') cancelled.push(id);
    if(!job) return {ok:false,json:async()=>({error:'Unknown job.'})};
    if(op==='cancel') job.status='cancelled';
    data=op==='log'?{lines:[],listening:false}:job;
  } else if(path.startsWith('/api/upload?')) data={url:'/drafts/thumb.png'};
  else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path==='/api/previews') data={sources:{},previews:{}};
  return {ok:true,json:async()=>structuredClone(data)};
};
const root=document.querySelector('main');
const wait=(ms=20)=>new Promise(r=>later(r,ms));
const until=async(check,what)=>{for(let i=0;i<300&&!check();i++)await wait();assert.ok(check(),what)};
const polled=async()=>{const n=polls; await until(()=>polls>n+1,'the job list is read again')};
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const saved=()=>state.data.boards[0].frames.geometry;
const settled=()=>until(()=>q('.sb-status').dataset.state==='saved','the board is saved');
const open=async id=>{ if(!root.querySelector('.hm')) editor.goToMap(); q(`[data-map-board="${id}"]`).click(); await wait(); };
const from=job=>saved().cards.filter(c=>c.revisions?.some(r=>r.jobId===job));
const act=(action,job)=>q(`[data-sb-action="${action}"][data-sb-value="${job}"]`).click();
const select=id=>{ for(const type of ['pointerdown','pointerup']) q(`[data-sb-card="${id}"]`).dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),{clientX:125,clientY:100,pointerId:7,button:0,detail:1})); };
// Starts an alternate of this card. The run is on the board when this returns; launch() also waits for the executor.
const alternate=async(source='horns')=>{
  select(source); await wait();
  q('[data-sb-section=geometry] [data-sb-action=revise-step]').click(); await wait();
  q('dialog form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})); await wait();
};
const launch=async source=>{ const n=launched.length; await alternate(source); await until(()=>launched.length>n,'the run starts'); await settled(); return launched.at(-1).id; };
const finish=(id,...files)=>Object.assign(jobs.find(j=>j.id===id),{status:'ready',results:files.map(name=>({name,url:'/drafts/'+name}))});

const editor=await mountStoryboard(root,{agentToConnect,openConnections:()=>{connecting++},runAgent:async(brief,request,id)=>{
  launched.push({...brief,id});
  const held=holdLaunch; holdLaunch=null;
  if(held){ held.arrived.resolve(id); await held.open.promise; }
  const job={id,revision:brief.revision,status:'working',stage:brief.stage,board:brief.board,dependencies:brief.dependencies,route:brief.route,results:[]};
  jobs.push(job);
  if(loseAnswer){ loseAnswer=false; throw new Error('Connection lost'); }
  return job;
},loadLive3d:async()=>({modelSnapshot:async()=>{
  const held=holdThumb; holdThumb=null;
  if(held){ held.arrived.resolve(); await held.open.promise; }
  return new Blob(['png']);
}})});
await open('knight'); await settled();

// Cancelled while its first save waits: nothing is launched, and there is no server job to cancel.
let held=holdSave=hold();
await alternate(); await held.arrived.promise;
q('.sb-run-bar [data-sb-action=cancel-step]').click();
held.open.resolve(); await settled();
assert.equal(launched.length,0); assert.deepEqual(cancelled,[]); assert.equal(saved().run,undefined);

// A save that fails launches nothing either, and says why.
offline=true;
await alternate();
await until(()=>root.querySelector('.sb-run-bar.is-error'),'the failed save shows on the run');
assert.match(q('.sb-run-bar.is-error').textContent,/Not saved/);
assert.equal(launched.length,0);
offline=false;
q('[data-sb-action=dismiss-step]').click(); await settled();

// Cancelled while the executor is starting: its late answer cancels the server job. The other run on the gate goes on.
const sibling=await launch();
held=holdLaunch=hold();
await alternate();
const late=await held.arrived.promise;
act('cancel-step',late); await wait();
held.open.resolve();
await until(()=>jobs.find(j=>j.id===late)?.status==='cancelled','the late job is cancelled');
await settled(); await polled();
assert.equal(saved().run.job,sibling); assert.equal(saved().otherRuns,undefined);

// An accepted launch whose answer was lost keeps waiting for the same job and is not launched again.
loseAnswer=true;
const lost=await launch();
await polled();
assert.ok(!root.querySelector('.sb-run-bar.is-error'));
finish(lost,'lost.png');
await until(()=>from(lost).length,'the draft of the lost launch arrives');
assert.equal(launched.filter(run=>run.id===lost).length,1);

// Two sources on one gate, finished out of order. A failed list changes nothing, and several drafts arrive once each.
const cloak=await launch('cloak');
listDown=true;
await polled();
assert.equal(root.querySelectorAll('.sb-run-bar:not(.is-error)').length,2,'no answer is not a missing job');
finish(cloak,'cloak-a.png','cloak-b.png');
listDown=false;
await until(()=>from(cloak).length,'the later run arrives first');
finish(sibling,'horns.png');
await until(()=>from(sibling).length,'the earlier run arrives');
await wait(100);
assert.deepEqual(from(cloak).map(c=>c.alternativeOf),['cloak','cloak']);
assert.deepEqual(from(sibling).map(c=>c.alternativeOf),['horns']);
assert.equal(saved().pick,'horns'); assert.equal(saved().run,undefined);

// Cancelled in Watch while its model is drawn, after an undo and from another board. Its sibling still arrives, once, on the knight.
const doomed=await launch(), kept=await launch();
act('watch-step',doomed); await wait();
held=holdThumb=hold();
finish(doomed,'doomed.glb'); await held.arrived.promise;
q('[data-sb-action=undo]').click(); await wait();
select('horns'); await wait();
await open('other'); select('sketch');
const chosen=()=>root.querySelector('[data-sb-section=concept] [data-sb-card=sketch]').classList.contains('is-selected');
assert.ok(chosen());
q('.sb-watch [data-sb-action=cancel-watched]').click(); await wait();
held.open.resolve();
held=holdThumb=hold();
finish(kept,'kept.glb'); await held.arrived.promise;
held.open.resolve();
await until(()=>from(kept).length,'the other alternative arrives');
await settled(); await wait(100);
assert.equal(from(doomed).length,0); assert.equal(from(kept).length,1); assert.equal(from(kept)[0].revisions[0].preview,'/drafts/thumb.png');
assert.equal(saved().run,undefined); assert.equal(saved().approvalId,'ok');
assert.equal(state.data.activeBoard,'other'); assert.ok(chosen(),'the open board keeps its selection');
assert.equal(state.data.boards[1].frames.concept.cards.length,1);

// A failed run that is retried is replaced alone. A note added meanwhile marks the result as made from earlier inputs.
await open('knight');
const steady=await launch(), failing=await launch();
Object.assign(jobs.find(j=>j.id===failing),{status:'failed',message:'Usage limit reached.'});
await until(()=>root.querySelector('.sb-run-bar.is-error'),'the failure shows');
act('retry-step',failing);
await until(()=>launched.at(-1).id!==failing,'the retry starts'); await settled();
assert.deepEqual([saved().run,...saved().otherRuns].map(run=>run.job).sort(),[steady,launched.at(-1).id].sort());
q('[data-sb-action=note]').click();
const field=[...root.querySelectorAll('.sb-note-body')].at(-1);
field.value='Longer horns'; field.dispatchEvent(new window.Event('input',{bubbles:true}));
const before=saved().pick;
finish(steady,'steady.png');
await until(()=>from(steady).length,'the earlier result is kept');
assert.equal(from(steady)[0].revisions[0].earlier,true); assert.equal(saved().pick,before);
act('cancel-step',launched.at(-1).id); await settled();

// Cancelled while starting, and then the answer is lost too: the accepted job is still cancelled.
held=holdLaunch=hold(); loseAnswer=true;
await alternate();
const orphan=await held.arrived.promise;
act('cancel-step',orphan); await wait();
held.open.resolve();
await until(()=>jobs.find(j=>j.id===orphan)?.status==='cancelled','the accepted job is cancelled');

// Notices: two runs that end together while another board is open each get one, which opens its own board and gate.
const notices=()=>[...root.querySelectorAll('.sb-notice')];
const words=()=>notices().map(n=>[...n.querySelectorAll('strong,span')].map(e=>e.textContent).filter(Boolean).join(' | '));
const dismissAll=()=>notices().forEach(n=>n.querySelector('[data-sb-action=close-notice]').click());
assert.ok(!words().some(text=>/cancelled/i.test(text)));
dismissAll(); assert.equal(notices().length,0);
const good=await launch(), bad=await launch();
await open('other');
finish(good,'good.png');
Object.assign(jobs.find(j=>j.id===bad),{status:'failed',message:'Usage limit reached.'});
await until(()=>notices().length===2,'both notices show on the other board');
await wait(100);
const gate=gates.definition(knight,'geometry',{}).label;
assert.deepEqual(words().sort(),[`Death Knight · ${gate} failed | Usage limit reached.`,`Death Knight · ${gate} ready`]);
editor.goToMap(); await wait();
assert.equal(notices().length,2,'they stay on the map');
act('open-notice',good); await until(()=>root.querySelector('.sb-viewport')?.dataset.board==='knight','the notice opens its board');
assert.ok(q('[data-sb-section=geometry]').classList.contains('is-active'));
assert.deepEqual(words(),[`Death Knight · ${gate} failed | Usage limit reached.`]);
act('dismiss-step',bad); await settled();
assert.equal(notices().length,0,'dismissing the failed run clears its notice');
// A notice goes by itself after 5 seconds. The timers of notices closed before do nothing, and a failure stays on its gate.
const unseen=await launch();
await open('other');
Object.assign(jobs.find(j=>j.id===unseen),{status:'failed',message:'The agent stopped.'});
await until(()=>notices().length===1,'the failed run gets a notice');
fades.forEach(fade=>fade());
assert.equal(notices().length,0,'the notice fades');
await open('knight');
assert.match(q('.sb-run-bar.is-error[data-run-stage=geometry]').textContent,/The agent stopped\./);
act('dismiss-step',unseen); await settled();

// A run cancelled here, or on the server from the header or another tab, is not news.
const mine=await launch(), elsewhere=await launch();
act('cancel-step',mine);
Object.assign(jobs.find(j=>j.id===elsewhere),{status:'cancelled',message:'Cancelled.'});
await until(()=>saved().run?.error,'the gate shows the server cancel'); await wait(100);
assert.equal(notices().length,0);

// With no agent that can run a step, its Make button leads to Connections. It is Make again once one is connected.
await open('other');
const emptyStep=()=>q('[data-sb-section=geometry] .sb-dropzone .sb-primary');
const connection=async(list)=>{ clients=list; window.dispatchEvent(new window.Event('hoard-connections-changed')); await wait(60); };
const claude={id:'claude',kind:'agent',connected:false,automatic:true}, blender={id:'blender',kind:'engine',connected:true};
const starts=launched.length;
assert.equal(emptyStep().dataset.sbAction,'open-step');
await connection([claude,blender]);
assert.equal(emptyStep().textContent,'Connect Claude Code');
emptyStep().click(); await wait();
assert.equal(connecting,1); assert.equal(launched.length,starts); assert.equal(notices().length,0);
await connection([{...claude,connected:true,automatic:false}]);
assert.equal(emptyStep().textContent,'Connect an agent','a paired app without a CLI cannot run a step');
await connection([{...claude,connected:true}]);
assert.equal(emptyStep().dataset.sbAction,'open-step');
// Alternate does the same on a gate that has a draft.
await open('knight'); select('horns'); await wait();
const footer=()=>q('[data-sb-section=geometry] .sb-footer');
assert.match(footer().textContent,/Alternate/);
await connection([claude]);
assert.doesNotMatch(footer().textContent,/Alternate/);
footer().querySelector('[data-sb-action=connect-agent]').click(); await wait();
assert.equal(connecting,2); assert.equal(launched.length,starts);
await connection([{...claude,connected:true}]);
assert.match(footer().textContent,/Alternate/);

// Reopening Hoard does not announce old runs again.
await settled();
const reopened=document.createElement('main'); document.body.append(reopened);
await mountStoryboard(reopened,{}); await wait(100);
assert.equal(reopened.querySelectorAll('.sb-notice').length,0);
reopened.remove();

// A draft the server attached while no editor had the run is shown once.
await wait(200); await settled();
state=structuredClone(state); state.revision++;
saved().cards.push({...card('chat','/chat.png'),revisions:[{id:'chat-1',title:'chat',url:'/chat.png',jobId:'f00d'}]});
jobs.push({id:'f00d',status:'ready',board:'knight',stage:'geometry',results:[{name:'chat.png',url:'/chat.png'}]});
const read=globalThis.fetch;
globalThis.fetch=async(path,opt)=>path==='/api/board-events'?{ok:true,json:async()=>({revision:state.revision,runs:[]})}:read(path,opt);
await editor.syncBoards(); await wait(100);
assert.equal(root.querySelectorAll('[data-sb-card=chat]').length,1);
assert.equal(from('f00d').length,1);

// A job that a chat started is on the board while it runs, with no second start, and is never saved there.
let runs=[{job:'cafe',board:'knight',agent:'claude',status:'queued',stage:'texturing',started:new Date().toISOString(),card:null,launch:0}];
globalThis.fetch=async(path,opt)=>path==='/api/board-events'?{ok:true,json:async()=>({revision:state.revision,runs})}:read(path,opt);
jobs.push({id:'cafe',status:'queued',agent:'claude',board:'knight',stage:'texturing',results:[]});
const texturing=()=>q('[data-sb-section=texturing]').textContent, make='[data-sb-section=texturing] [data-sb-action=open-step]';
await editor.syncBoards(); await wait();
assert.match(q('.sb-run-bar[data-run-stage=texturing]').textContent,/claude.*Waiting for the paired client/s);
assert.match(texturing(),/Making texturing/);
assert.equal(root.querySelector(make),null);
runs=[{...runs[0],status:'working'}];
await editor.syncBoards();
assert.match(q('.sb-run-bar [data-sb-live=cafe]').textContent,/Working/);
assert.ok(!JSON.stringify(state).includes('cafe'));
// Hoard has no log of work in a chat, so Watch says where to follow it.
act('watch-step','cafe'); await wait();
assert.ok(!q('.sb-watch-log p').hidden);
// Previews the chat sends are listed there, with the time since the last one.
const ago=s=>new Date(Date.now()-s*1000).toISOString();
const quiet=globalThis.fetch, sent=[{at:ago(300),text:'Blocking the roof',url:null,said:true},{at:ago(125),text:'Roof done',url:'/api/companion/preview/a.png',said:true}];
globalThis.fetch=async(path,opt)=>path==='/api/jobs/cafe/log'?{ok:true,json:async()=>({lines:sent,listening:false})}:quiet(path,opt);
await editor.syncBoards(); await wait();
assert.ok(q('.sb-watch-log p').hidden);
assert.deepEqual([...root.querySelectorAll('.sb-watch-log li span')].map(e=>e.textContent),['Blocking the roof','Roof done']);
assert.equal(q('.sb-watch-log li img').getAttribute('src'),'/api/companion/preview/a.png');
assert.match(q('.sb-watch [data-watch-state]').textContent,/last update 2:0\d ago/);
act('cancel-step','cafe'); await wait();
assert.equal(cancelled.at(-1),'cafe');
assert.equal(root.querySelector('.sb-run-bar[data-run-stage=texturing]'),null);
assert.ok(root.querySelector(make));
// A chat can sculpt without Blender. The gate waits for Blender only until such a job runs.
await open('other');
const sculpt=()=>q('[data-sb-section=sculpt]').textContent;
assert.match(sculpt(),/Waiting for Blender/);
runs=[{...runs[0],job:'babe',board:'other',stage:'sculpt'}];
await editor.syncBoards(); await wait();
assert.match(sculpt(),/Making high-poly sculpt/i);
assert.doesNotMatch(sculpt(),/Waiting for Blender/);
console.log('PASS cancel before, during and after launch, lost answers, late thumbnails, other boards, undo, retry, earlier inputs, notices and connecting an agent');
process.exit(0);
