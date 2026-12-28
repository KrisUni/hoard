// Saving under delay: a run waits for its own save, remote drafts wait for local edits, and refused or failed saves lose nothing.
import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
import {acceptsChatWork,addChatWork,chatWork,createBoardSave} from '../web/board-save.js';
import * as gates from '../web/gates.js';
import {withGates} from './with-gates.mjs';
const {window,document}=parseHTML('<html><body><main></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
globalThis.FormData=class{
  constructor(form){this.values=[...form.querySelectorAll('[name]')].map(e=>[e.getAttribute('name'),e.value]);}
  get(k){return this.values.find(v=>v[0]===k)?.[1]??null}
  getAll(k){return this.values.filter(v=>v[0]===k).map(v=>v[1])}
  has(k){return this.values.some(v=>v[0]===k)}
};
const stored=new Map();
globalThis.sessionStorage={getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)};
window.matchMedia=()=>({matches:true});
globalThis.CSS={escape:s=>s}; globalThis.requestAnimationFrame=f=>setTimeout(()=>f(performance.now()),1); globalThis.cancelAnimationFrame=clearTimeout;
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 4000}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:4000});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};

const card=(id,url)=>({id,kind:'draft',caption:id,x:0,y:0,w:280,h:150,revisionId:id+'-1',revisions:[{id:id+'-1',title:id,url}]});
const knight=gates.install({id:'knight',recipe:'asset',title:'Knight',brief:''},gates.template('prop'));
const A=card('A','/a.png');
Object.assign(knight.frames.concept,{cards:[A],pick:'A',approvalId:'ok',
  approvals:[{id:'ok',cardId:'A',revisionId:'A-1',checks:{},dependencies:[],snapshot:{caption:'A',revision:A.revisions[0],notes:[]}}]});
const plain=id=>withGates({boards:[{id,title:id,brief:'',stage:'concept',recipe:'concept',frames:{concept:gates.emptyFrame()}}]}).boards[0];
let state={revision:1,data:{activeBoard:'knight',boards:[knight,plain('other'),plain('spare')]}};
let holdSave, holdRead, refuses, offline=false;
const jobs=[], launched=[];
const hold=()=>({arrived:Promise.withResolvers(),open:Promise.withResolvers()});
globalThis.fetch=async(path,opt={})=>{
  let data={};
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){
      const body=JSON.parse(opt.body), held=holdSave;
      if(held){ holdSave=null; held.arrived.resolve(body); await held.open.promise; }
      if(offline) throw new Error('Connection lost');
      if(refuses?.(body.data)) return {ok:false,status:423,json:async()=>({error:'Tower is locked.'})};
      if(body.revision!==state.revision) return {ok:false,status:409,json:async()=>({current:structuredClone(state)})};
      state={revision:state.revision+1,data:body.data};
    }
    data=structuredClone(state);
    if(!opt.method && holdRead){ const held=holdRead; holdRead=null; held.arrived.resolve(); await held.open.promise; }
  } else if(path==='/api/board-events') data={revision:state.revision,runs:[]};
  else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path==='/api/previews') data={sources:{},previews:{}};
  else if(path==='/api/jobs/preview') data={versions:[]};
  else if(path==='/api/jobs') data={jobs};
  return {ok:true,json:async()=>structuredClone(data)};
};
const root=document.querySelector('main');
const wait=(ms=20)=>new Promise(r=>setTimeout(r,ms));
const until=async(check,what)=>{for(let i=0;i<300&&!check();i++)await wait();assert.ok(check(),what)};
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const saved=id=>state.data.boards.find(b=>b.id===id);
const status=()=>q('.sb-status').dataset.state;
const settled=()=>until(()=>status()==='saved','the board is saved');
const open=async id=>{ if(!root.querySelector('.hm')) editor.goToMap(); q(`[data-map-board="${id}"]`).click(); await wait(); };
// Adds a note with this text and returns once it is on the board. It is saved after the usual delay.
const note=text=>{
  q('[data-sb-action=note]').click();
  const field=[...root.querySelectorAll('.sb-note-body')].at(-1);
  field.value=text;
  field.dispatchEvent(new window.Event('input',{bubbles:true}));
};
const notes=id=>Object.values(saved(id).frames).flatMap(f=>f.cards).filter(c=>c.kind==='note').map(c=>c.text);

// An edit that is taken back while a save is in flight leaves nothing else to save. Its caller is answered by that save.
{
  const before=state, live=structuredClone(state.data);
  const saves=createBoardSave({getData:()=>live,onStatus(){},onSaved(){}});
  saves.accept(state.revision,live);
  const edit=title=>{ live.boards[0].title=title; saves.enqueueSave(0); };
  const held=holdSave=hold();
  edit('other');
  await held.arrived.promise;
  edit('spare'); edit('other');
  const answer=saves.persisted().then(()=>'saved');
  await wait();  // The delay runs out while the save is still in flight.
  held.open.resolve();
  assert.equal(await Promise.race([answer,wait().then(()=>'still waiting')]),'saved');
  assert.ok(saves.settled());
  assert.equal(state.revision,before.revision+1,'nothing is saved twice');
  state=before;
}

const editor=await mountStoryboard(root,{runAgent:async(brief,request,id)=>{
  launched.push(brief);
  const job={id,revision:brief.revision,status:'working',stage:brief.stage,board:brief.board,dependencies:brief.dependencies,route:brief.route,results:[]};
  jobs.push(job);
  return job;
},loadLive3d:async()=>({modelSnapshot:async()=>{throw Error('no 3D here')}})});
await open('knight'); await settled();

// A run started while an earlier save is in flight waits for the save that contains it.
const stage=knight.gates[1].id;
const first=holdSave=hold();
note('Before the run');
const sent=await first.arrived.promise;
assert.equal(sent.data.boards[0].frames[stage].run,undefined);
q(`[data-sb-section="${stage}"] [data-sb-action=open-step]`).click(); await wait();
q('dialog form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})); await wait();
const second=holdSave=hold();
first.open.resolve();
const withRun=await second.arrived.promise;
assert.ok(withRun.data.boards[0].frames[stage].run,'the second save holds the run');
assert.equal(status(),'saving');
assert.equal(launched.length,0,'the first save does not launch it');

// The board can change before the launch. The brief and the draft still belong to the first board, once.
await open('other');
second.open.resolve();
await until(()=>launched.length,'the run starts after its own save');
assert.equal(launched[0].board,'knight');
Object.assign(jobs[0],{status:'ready',results:[{name:'Palette.png',url:'/drafts/palette.png'}]});
await until(()=>saved('knight').frames[stage].cards.length,'the draft arrives');
await wait(2300);  // one more poll
assert.equal(launched.length,1);
assert.equal(saved('knight').frames[stage].cards.filter(c=>c.revisions[0].jobId===jobs[0].id).length,1);
assert.equal(saved('other').frames.concept.cards.length,0);
await settled();

// A draft that another client saved shows up in a clean editor, but never replaces an edit made while it was loading.
const remote=id=>{ state=structuredClone(state); state.revision++; saved('other').frames.concept.cards.push(card(id,`/${id}.png`)); };
remote('R1');
await editor.syncBoards();
assert.ok(root.querySelector('[data-sb-card=R1]'));
remote('R2');
const read=holdRead=hold();
const syncing=editor.syncBoards();
await read.arrived.promise;
note('Local edit');
read.open.resolve(); await syncing;
assert.ok(!root.querySelector('[data-sb-card=R2]'),'the remote draft waits');
assert.equal([...root.querySelectorAll('.sb-note-body')].at(-1).value,'Local edit');
// The stale save is refused, stays recoverable and is not retried over the newer board.
await until(()=>status()==='error','the save conflicts');
const conflicted=state.revision;
await editor.syncBoards(); await wait(300);
assert.equal(state.revision,conflicted);
assert.match(stored.get('hoard-pending-board-save'),/Local edit/);
q('[data-sb-action=save-conflict]').click();
q('dialog [data-sb-action=load-remote]').click();
await until(()=>root.querySelector('[data-sb-card=R2]'),'the latest boards open');
await settled();
assert.ok(q('[data-sb-action=undo]').hasAttribute('disabled'),'undo cannot reach the replaced document');
assert.equal(stored.size,0);

// A lost connection keeps the edit for recovery, and Retry saves it.
offline=true;
note('Offline edit');
await until(()=>status()==='error','the save fails');
assert.match(stored.get('hoard-pending-board-save'),/Offline edit/);
offline=false;
q('[data-sb-action=save-retry]').click();
await settled();
assert.deepEqual(notes('other'),['Offline edit']);
assert.equal(stored.size,0);

// The server refuses to drop a locked asset. Only that deletion comes back: an edit made while it was being saved stays.
await open('knight');
const gate=knight.gates.at(-1).id;
refuses=d=>!d.boards.find(b=>b.id==='knight').frames[gate];
let refused=holdSave=hold();
q(`[data-sb-action=remove-gate][data-sb-value="${gate}"]`).click();
await refused.arrived.promise;
note('While the gate is refused');
refused.open.resolve();
await until(()=>/Tower is locked/.test(root.querySelector('.sb-toast').textContent),'the refusal is shown');
await settled();
assert.deepEqual(saved('knight').gates.map(g=>g.id),knight.gates.map(g=>g.id));
assert.equal(saved('knight').removedGates.length,0);
assert.ok(notes('knight').includes('While the gate is refused'));

editor.goToMap();
refuses=d=>!d.boards.some(b=>b.id==='spare');
refused=holdSave=hold();
q('[data-map-board=spare]').dispatchEvent(Object.assign(new window.Event('keydown',{bubbles:true,cancelable:true}),{key:'Delete'}));
q('.hm-delete').click();
await refused.arrived.promise;
await open('other');
note('While the board is refused');
refused.open.resolve();
await until(()=>saved('other').frames.concept.cards.some(c=>c.text==='While the board is refused'),'the newer edit is saved');
await settled();
assert.deepEqual(state.data.boards.map(b=>b.id),['knight','other','spare']);
// Undo takes back the newer edits, never the restored work.
q('[data-sb-action=undo]').click(); await settled();
q('[data-sb-action=undo]').click(); await settled();
assert.ok(!notes('other').includes('While the board is refused'));
assert.deepEqual(state.data.boards.map(b=>b.id),['knight','other','spare']);
assert.equal(saved('knight').gates.length,knight.gates.length);

// Two deletions in one refused save both come back: the server does not say which one it refused.
if(!root.querySelector('.hm')) editor.goToMap();
const remove=id=>{
  q(`[data-map-board="${id}"]`).dispatchEvent(Object.assign(new window.Event('keydown',{bubbles:true,cancelable:true}),{key:'Delete'}));
  q('.hm-delete').click();
};
remove('other'); remove('spare');
await until(()=>/Tower is locked/.test(root.querySelector('.sb-toast').textContent),'the refusal is shown');
await settled();
assert.deepEqual(state.data.boards.map(b=>b.id).sort(),['knight','other','spare']);
refuses=null;

// A draft or a linked board that a paired chat saved in the meantime joins the unsaved edits. Undo takes back only the edit.
const chatSaves=change=>{
  // The server sorts the keys of what it returns.
  state=JSON.parse(JSON.stringify(state,(key,value)=>value?.constructor===Object?Object.fromEntries(Object.entries(value).sort()):value));
  state.revision++; change();
};
const chatDraft=(id,board)=>chatSaves(()=>{
  const draft=card(id,`/${id}.png`);
  Object.assign(draft.revisions[0],{kind:'Agent draft',jobId:'job-'+id});
  saved(board).frames.concept.cards.push(draft);
});
const has=(board,id)=>saved(board).frames.concept.cards.some(c=>c.id===id);
await open('spare'); await settled();
const {pick,approvalId}=saved('knight').frames.concept;
chatDraft('C1','knight'); chatDraft('C2','spare');
chatSaves(()=>state.data.boards.push({...plain('linked'),parent:{boardId:'knight',stage:'concept',cardId:'A',revisionId:'A-1'}}));
chatDraft('C4','linked');
note('With the chat drafts');
await until(()=>has('spare','C2')&&notes('spare').includes('With the chat drafts'),'both are saved');
await settled();
assert.ok(root.querySelector('[data-sb-card=C2]'),'the draft on the open board is drawn');
assert.ok(has('knight','C1')&&has('linked','C4'));
assert.deepEqual([saved('knight').frames.concept.pick,saved('knight').frames.concept.approvalId,saved('spare').frames.concept.pick],[pick,approvalId,null]);
q('[data-sb-action=undo]').click(); await settled();
assert.ok(!notes('spare').includes('With the chat drafts'));
assert.ok(has('spare','C2')&&has('knight','C1')&&has('linked','C4'));

// A clean page receives additive chat work without invalidating either history stack.
chatDraft('incoming','spare');
await editor.syncBoards();
assert.ok(root.querySelector('[data-sb-card=incoming]'));
q('[data-sb-action=redo]').click(); await settled();
assert.ok(has('spare','incoming') && notes('spare').includes('With the chat drafts'));
q('[data-sb-action=undo]').click(); await settled();
assert.ok(has('spare','incoming') && !notes('spare').includes('With the chat drafts'));

// A gate that a chat edited joins the unsaved edits and stays after undo. The same gate edited on both sides is a conflict.
await open('knight'); await settled();
const chatEdit=change=>chatSaves(()=>Object.assign(saved('knight').gates.at(-1),change));
chatEdit({label:'Final look',instructions:'Match the concept.',checks:['Colors match'],review:true});
note('With the chat edit');
await until(()=>notes('knight').includes('With the chat edit'),'the note is saved');
await settled();
assert.deepEqual([saved('knight').gates.at(-1).label,saved('knight').gates.at(-1).instructions],['Final look','Match the concept.']);
assert.match(root.querySelector('.sb-toast').textContent,/chat changed Final look in Knight/);
q('[data-sb-action=undo]').click(); await settled();
assert.ok(!notes('knight').includes('With the chat edit'));
assert.equal(saved('knight').gates.at(-1).label,'Final look');
chatEdit({instructions:'Keep the wear.'});
await editor.syncBoards(); await settled();
assert.equal(saved('knight').gates.at(-1).instructions,'Keep the wear.');
{
  const before={boards:[{id:'k',frames:{},gates:[{id:'g',label:'A',locked:true}]}]}, change=fields=>({boards:[{...before.boards[0],gates:[{...before.boards[0].gates[0],...fields}]}]});
  const work=chatWork(before,change({label:'B'}));
  assert.ok(acceptsChatWork(before,work));
  assert.ok(!acceptsChatWork(change({label:'C'}),work),'the person changed this gate too');
  assert.equal(chatWork(before,change({locked:false})),null,'a chat never unlocks a gate');
  const reviewed=change({agentReview:{models:{claude:'big'}}}), page=structuredClone(reviewed);
  addChatWork(page,chatWork(reviewed,before));
  assert.deepEqual(page,before,'a review that a chat turned off stays off');
  addChatWork(page,chatWork(before,reviewed));
  assert.deepEqual(page,reviewed);
}

// A chat pick joins unsaved edits and survives undo.
{
  const choose=()=>chatSaves(()=>{
    const frame=saved('knight').frames.geometry;
    if (!frame.cards.some(c=>c.id==='look')) frame.cards.push(card('look','/look.png'));
    Object.assign(frame,{pick:'look',pickInfo:{by:'agent',revisionId:'look-1',agent:'Codex',user_request:'Pick the look'}});
  });
  state={revision:state.revision+1,data:structuredClone(state.data)};
  saved('knight').frames.geometry.cards.push(card('look','/look.png'));
  await editor.syncBoards(); await settled();
  choose();
  note('With the approval');
  await until(()=>notes('knight').includes('With the approval'),'the note is saved');
  await settled();
  assert.equal(saved('knight').frames.geometry.pickInfo.by,'agent');
  assert.match(root.querySelector('.sb-toast').textContent,/Chosen by Codex/);
  assert.match(q('[data-sb-card=look] .sb-overlays').textContent,/Chosen by Codex/);
  q('[data-sb-action=undo]').click(); await settled();
  assert.ok(!notes('knight').includes('With the approval'));
  assert.equal(saved('knight').frames.geometry.pickInfo.agent,'Codex');

  const doc=(frame,gate={})=>({boards:[{id:'k',gates:[{id:'g',label:'A',...gate}],frames:{g:{cards:[card('look','/look.png'),card('B','/b.png')],...frame}}}]});
  const after=by=>doc({pickInfo:{revisionId:'look-1',...by},pick:'look'});
  const work=chatWork(doc(),after({by:'agent',agent:'Codex'}));
  assert.ok(acceptsChatWork(doc(),work));
  assert.ok(!acceptsChatWork(doc({pick:'B'}),work),'the person chose another draft');
  assert.equal(chatWork(doc(),after({by:'person'})),null);
}

// A batch from edit_board joins an unsaved note, and undo takes back only the note. The server says that no other tab saved.
{
  const theirs=change=>{ chatSaves(()=>{change(saved('knight'));}); state.serverSince=state.revision-1; };
  await open('knight'); await settled();
  const [first,second]=saved('knight').gates.slice(-2).map(g=>g.id);
  q('[data-sb-card=look]').click();
  theirs(k=>{
    k.title='Dark knight';
    k.gates.push(k.gates.pop(),k.gates.pop());
    const frame=k.frames.geometry; frame.cards=frame.cards.filter(c=>c.id!=='look'); frame.pick=null; delete frame.pickInfo;
  });
  note('Next to a batch');
  await until(()=>notes('knight').includes('Next to a batch'),'the note is saved');
  await settled();
  assert.equal(saved('knight').title,'Dark knight');
  assert.deepEqual(saved('knight').gates.slice(-2).map(g=>g.id),[second,first]);
  assert.ok(!root.querySelector('[data-sb-card=look]'));
  assert.match(root.querySelector('.sb-toast').textContent,/Changed by a chat or a run: Dark knight/);
  q('[data-sb-action=undo]').click(); await settled();
  assert.ok(!notes('knight').includes('Next to a batch'));
  assert.equal(saved('knight').title,'Dark knight');
  // A clean page takes the next batch at once.
  theirs(k=>{k.title='Knight';});
  await editor.syncBoards(); await settled();
  assert.match(root.querySelector('.sb-toast').textContent,/Changed by a chat or a run: Knight/);
  delete state.serverSince; // the next edits are another tab's
}

// The same draft next to another tab's edit is still a conflict, and so is one for a board that was removed here.
const refusedBy=async(change,what)=>{
  chatDraft('C3-'+what,'other');
  const theirs=change()||state.revision;
  await until(()=>status()==='error',what);
  assert.equal(state.revision,theirs,what+' saves nothing');
  q('[data-sb-action=save-conflict]').click();
  assert.match(root.querySelector('dialog').textContent,/Updates are paused/);
  q('dialog [data-sb-action=load-remote]').click();
  await until(()=>root.querySelector('.sb-status'),'the latest boards open');
  await settled();
};
await refusedBy(()=>{ saved('knight').title='Renamed elsewhere'; note('Next to a rename'); },'an edit in another tab');
await refusedBy(()=>{ state.data.boards.push(plain('theirs')); state.data.activeBoard='theirs'; note('Next to a new board'); },'a board made in another tab');
await refusedBy(()=>{ editor.goToMap(); remove('other'); },'a removed board');
assert.ok(saved('other'));

console.log('PASS delayed saves, a run on another board, remote drafts, chat drafts, conflicts, lost connection, refused deletions');
process.exit(0);
