import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
const {window,document}=parseHTML('<html><body><main id="root"></main></body></html>');
globalThis.window=window; globalThis.document=document;globalThis.ResizeObserver=class{observe(){} disconnect(){}};window.matchMedia=()=>({matches:true});
globalThis.CSS={escape:s=>s}; globalThis.requestAnimationFrame=f=>setTimeout(f,1);
const proto=window.HTMLElement.prototype;
const picked=Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype,'value');
Object.defineProperty(window.HTMLSelectElement.prototype,'value',{...picked,set(v){for(const o of this.querySelectorAll('option')) o.selected=o.value===v}});
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 650}}});
proto.getClientRects=()=>[{}];proto.setPointerCapture=()=>{};proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:650});
proto.showModal=proto.show=function(){this.open=true};proto.close=function(){this.open=false};
globalThis.FormData=class{constructor(el){this.fields=[...el.querySelectorAll('[name]')].filter(e=>e.type!=='checkbox'||e.checked)}getAll(k){return this.fields.filter(e=>e.getAttribute('name')===k).map(e=>e.value||e.getAttribute('value')||'')}get(k){return this.getAll(k)[0]}has(k){return !!this.getAll(k).length}};
import * as gates from '../web/gates.js';
import {forkBranch} from '../web/branches.js';
import {runAgent} from '../web/agents.js';
for (const mode of Object.keys(gates.modes)) {
  const b = gates.install({},gates.template(mode));
  const copy = gates.copyTemplate(b,crypto.randomUUID);
  assert.deepEqual(b.gates,copy.gates);
  assert.ok(b.gates.every(g=>gates.library(mode).some(item=>item.kind===g.kind)));
  assert.equal(b.gates.filter(g=>gates.pauseAt(b,g.id,{})).length,mode==='asset' ? 3 : 2,'an asset also stops for its color palette');
  assert.throws(()=>gates.range(b,b.stage,b.stage,[b.stage]),/skipped/);
}
assert.throws(()=>gates.instance('unknown'));
assert.match(gates.modelFacts({triangles:2,materialCount:1,textureBytes:1048576}),/^2 triangles · 1 materials · 1\.0 MiB/);
assert.equal(gates.modelFacts({error:'Could not verify this GLB.'}),'');
{
  const model = (id,names,dependencies) => ({id,modelStats:{parts:names.length,names},dependencies});
  const frames = {whitebox:{cards:[{id:'w',revisions:[model('w1',['Helmet','Sword','Scale 1.8 m']),model('w2',['Helmet'])]}]}};
  const from = revisionId => [{boardId:'b',stage:'whitebox',cardId:'w',revisionId}];
  assert.deepEqual(gates.missingParts({id:'b',frames},model('g',['Helmet','Visor'],from('w1'))),['Sword'],'The scale person may go');
  assert.deepEqual(gates.missingParts({id:'b',frames},model('g',['Helmet'],from('w2'))),[],'It compares with the version it was made from');
  assert.deepEqual(gates.missingParts({id:'b',frames},{id:'g',dependencies:from('w1')}),[],'A picture has no parts to miss');
  const original = model('g1',['Helmet','Cloak','Sword'],from('w2'));
  frames.geometry = {cards:[{id:'g',revisionId:'g2',revisions:[original,model('g2',['Helmet'])]}]};
  const alternate = {...model('alt',['Helmet','Cloak'],from('w2')),sourceRevision:'g1'};
  const board = {id:'b',frames};
  assert.deepEqual(gates.missingParts(board,alternate),['Sword'],'Check the exact alternate source, even after edits');
  assert.deepEqual(gates.missingParts(board,{...alternate,sourceRevision:'g2',dependencies:from('w1')}),[],
    'An intentionally removed part in the selected model does not come back from an earlier gate');
  assert.deepEqual(gates.missingParts(board,{...alternate,sourceRevision:'gone',dependencies:from('w1')}),['Sword'],
    'An unavailable source falls back to upstream pins');
  assert.deepEqual(gates.missingParts(board,{...alternate,modelStats:{parts:501,names:['Helmet']}}),[],
    'An incomplete inventory cannot establish a loss');
}
for (const key of Object.keys(gates.presets)) {
  const b = gates.template(key), order = gates.library(b.mode).map(d=>d.kind);
  const all = order.filter(kind=>b.gates.some(g=>g.kind===kind));
  assert.deepEqual(b.gates.map(g=>g.kind),all,'Templates follow the working order');
  for (const {kind} of gates.unused(b)) b.gates.splice(gates.unused(b).find(d=>d.kind===kind).at,0,gates.instance(kind));
  assert.deepEqual(b.gates.map(g=>g.kind),order,'Every unused gate lands in its place');
  assert.deepEqual(gates.unused(b),[]);
}
// A suggestion with a tool becomes that type of gate, after the gate it names, also when the board has one.
{
  const b = gates.install({},gates.template('character')), before = structuredClone(b.gates);
  for (const id of ['g_1','g_2']) {
    gates.suggestGate(b,{gate:'skinning',name:'Walk',reason:'It has to move.',instructions:'Make a walk.',tool:'animation'},id);
    assert.ok(!b.gates.some(g=>g.id===id),'It waits for the person');
    gates.answerSuggestion(b,id,true);
    assert.deepEqual(b.gates[b.gates.findIndex(g=>g.id==='skinning')+1],
      {...gates.instance('animation',id),label:'Walk',instructions:'Make a walk.'});
    assert.deepEqual(b.frames[id].cards,[]);
  }
  assert.deepEqual(b.gates.filter(g=>g.kind!=='animation'),before);
}
for (const mode of Object.keys(gates.modes)) for (const {kind} of gates.library(mode)) {
  const gate = gates.instance(kind), prompt = gates.promptFor(gate);
  assert.match(prompt,/^This is the .+\.$/,kind);
  assert.ok(prompt.length <= 300,`${kind}: a default only says what the step is`);
  gates.setPrompt(gate,' My own words. ');
  assert.equal(gates.promptFor(gate),'My own words.');
  gates.setPrompt(gate,prompt);
  assert.equal(gate.instructions,'','An unchanged default keeps following the default');
}
const asset = kind => gates.library('asset').find(d=>d.kind===kind);
assert.equal(asset('collision').verb,'Make');
assert.ok(asset('collision').makesModel);
assert.equal(asset('lighting').verb,'Check');
assert.ok(!asset('lighting').makesModel);
const character = gates.template('character');
assert.equal(character.mode,'asset');
assert.ok(character.gates.some(g=>g.kind==='skinning'));
assert.ok(!gates.template('prop').gates.some(g=>g.kind==='skinning'));
assert.equal(gates.waitingFor('sculpt',false,false),'Waiting for Blender');
assert.equal(gates.waitingFor('in_game',true,false),'Waiting for Unreal');
assert.equal(gates.waitingFor('uv',false,false),'');
assert.equal(gates.waitingFor('integration',false,true),'');
for (const [mode,kind] of [['asset','uv'],['animation_layered','fairness'],['vfx_layered','readability']]) {
  for (const candidate of Object.keys(gates.modes))
    assert.equal(gates.library(candidate).some(g=>g.kind===kind),candidate===mode);
}
// One board can hold an asset with its animation and effects.
{
  const board = gates.install({id:'m'},gates.starter());
  assert.deepEqual(board.gates.map(g=>g.kind),['concept']);
  for (const key of ['asset','animation_layered','vfx_layered','asset']) gates.addSet(board,gates.template(key),crypto.randomUUID);
  assert.deepEqual(board.gates.map(g=>g.kind),[...gates.presets.asset,...gates.presets.animation_layered,...gates.presets.vfx_layered],
    'Sets stack in order, and adding one twice changes nothing');
  assert.deepEqual(Object.keys(board.frames),board.gates.map(g=>g.id));
  assert.deepEqual(['anim_gameplay','vfx_concept','vfx_timing'].map(id=>board.gates.find(g=>g.id===id).label),
    ['Animation gameplay','VFX concept','VFX timing'],'A name that is taken says which mode it is from');
  assert.equal(gates.modesLabel(board),'Asset Build · Animation · VFX');
  gates.useGate(board,gates.instance('skinning'),crypto.randomUUID);
  assert.equal(board.gates.findIndex(g=>g.kind==='skinning'),board.gates.findIndex(g=>g.kind==='lighting')-1,'An asset gate joins the asset gates');
  gates.useGate(board,gates.instance('in_game'),crypto.randomUUID);
  assert.equal(board.gates.at(-1).kind,'in_game');
  assert.equal(gates.gateMode(board,'in_game'),'vfx_layered','A shared gate looks at the work before it');

  const add = (stage,file) => {
    board.frames[stage].cards = [{id:stage,revisionId:'r',revisions:[{id:'r',url:'/'+file}]}];
    board.frames[stage].pick = stage;
  };
  const stages = id => gates.sources(board,id,r=>r.url.endsWith('.glb')).map(s=>s.stage);
  for (const [stage,file] of [['concept','c.png'],['skinning','s.glb'],['lighting','l.png'],['anim_brief','a.png']]) add(stage,file);
  assert.deepEqual(stages('key_poses'),['anim_brief','concept','skinning'],'Animation gets its reference and the rigged model');
  add('refinement','walk.mp4');
  add('vfx_concept','v.png');
  assert.deepEqual(stages('shape'),['vfx_concept','concept','refinement','skinning'],'An effect also gets the motion it is made for');
  assert.deepEqual(stages('materials'),['concept'],'Asset gates never see later work');
  assert.match(gates.clipRequest(board,'blocking'),/^Animation/);
  assert.match(gates.clipRequest(board,'shape'),/^VFX/);
  assert.equal(gates.clipRequest(board,'geometry'),'');

  // A saved template keeps the order a person gave it.
  const saved = {mode:'asset',gates:['concept','texturing','geometry','geometry'].map((kind,i)=>gates.instance(kind,kind+i))};
  const other = gates.install({id:'o'},gates.starter());
  gates.addSet(other,saved,crypto.randomUUID,{keepOrder:true});
  assert.deepEqual(other.gates.map(g=>g.kind),['concept','texturing','geometry','geometry']);
  // A removed gate comes back with its work.
  gates.removeGate(board,'skinning');
  gates.addSet(board,gates.template('character'),crypto.randomUUID);
  assert.equal(board.frames.skinning.cards.length,1);
}
const b = gates.install({id:'b',recipe:'asset',title:'Crossing',control:'codex',brief:'Keep the entrance visible.'},gates.template('asset'));
const concept = b.frames.concept;
concept.cards = [{id:'art',kind:'draft',caption:'Tower',x:0,y:0,w:300,h:150,revisionId:'r1',
  revisions:[{id:'r1',title:'Tower',url:'/storyboard-art/concept.jpg'}]},
  {id:'private',kind:'note',caption:'Personal',text:'PRIVATE NOTE',private:true,x:450,y:0,w:300,h:160}];
concept.pick='art';
const state = {revision:1,data:{activeBoard:'b',boards:[b]}};
const saved = ()=>state.data.boards[0];
const requests=[],jobs=[];
let command, commandHandle, meanwhile;
const codex={id:'codex',kind:'agent',connected:true,automatic:false,buildMethods:['python']};
globalThis.fetch=async(path,opt={})=>{
  const response = obj=>({ok:true,json:async()=>structuredClone(obj)});
  const body = opt.body ? JSON.parse(opt.body) : {};
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){
      assert.equal(body.revision,state.revision);
      state.revision++;
      state.data=body.data;
    }
    return response(state);
  }
  if(path==='/api/board-events')return response({revision:state.revision,runs:[]});
  if(path==='/api/jobs/range-step'){
    const {gate}=body, target=saved(), f=target.frames[gate], flow=target.flow;
    assert.equal(flow.path[0],gate);
    const card=f.cards.find(c=>c.id===f.pick) || f.cards.find(c=>c.kind!=='note');
    if (!card) return response(flow.budget ? {action:'start'} : {action:'pause',reason:'Job limit reached'});
    if (['person','agent'].includes(f.pickInfo?.by)) return response({action:'pass'});
    if (gates.pauseAt(target,gate,flow)) return response({action:'pause',reason:'Waiting for your pick'});
    return response(f.pickInfo ? {action:'pass'} : {action:'pick',card:card.id,revision_id:card.revisionId});
  }
  if(path==='/api/jobs/gate-command'){
    const c=command;
    command=null;
    if(c) await meanwhile?.();
    return response({command:c,...(commandHandle && {commandHandle,client:'claude'})});
  }
  if(path==='/api/jobs/preview')return {ok:true,json:async()=>({versions:[]})};
  else if(path==='/api/jobs' && opt.method==='POST'){
    requests.push(body);
    const job={...body,id:body.requestId,status:'ready',results:[{name:body.stage+'.obj',url:'/drafts/'+body.stage+'.obj'}]};
    jobs.push(job);
    return response(job);
  }
  if(path==='/api/connections')return response({clients:[codex]});
  if(path==='/api/jobs')return response({jobs});
  if(path==='/api/catalogue'||path==='/api/workspace/library')return response({items:[],data:{}});
  if(path==='/api/previews')return response({sources:{},previews:{},blender:false});
  throw Error('Unexpected request '+path);
};
const root=document.querySelector('main');
const wait=(ms=250)=>new Promise(resolve=>setTimeout(resolve,ms));
const q=s=>{const el=root.querySelector(s);assert.ok(el,s);return el;};
const click=(action,prefix='')=>q(prefix+' [data-sb-action="'+action+'"]').click();
const submit=async()=>{
  q('dialog form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await wait();
  assert.ok(!root.querySelector('dialog .sb-error:not([hidden])'),root.querySelector('dialog .sb-error')?.textContent);
};
const mounted=await mountStoryboard(root,{runAgent,agentToConnect:async ready=>{ready([codex],codex);return '';}});
q('[data-map-board="b"]').click();
await wait();
assert.equal(root.querySelectorAll('[data-sb-section]').length,8);

click('gates');
click('gate-copy','[data-gate=gameplay]');
await wait();
const other=saved().gates[4];
assert.notEqual(other.id,'gameplay');
click('gate-up','[data-gate="'+other.id+'"]');
await wait();
assert.equal(saved().gates[3].id,other.id);
click('gate-remove','[data-gate="'+other.id+'"]');
await wait();
assert.equal(saved().frames[other.id],undefined);
click('gate-restore','dialog');
await wait();
assert.ok(saved().frames[other.id]);
click('gate-remove','[data-gate="'+other.id+'"]');
click('gate-template','dialog');
q('dialog input[name=title]').value='My bridge';
await submit();
assert.equal(state.data.templates[0].title,'My bridge');
assert.equal(requests.length,0);
// An agent's gate waits for the person: Dismiss leaves no trace, Accept puts it after the gate it names.
const suggestion={action:'suggest',gate:'geometry',name:'Pose',reason:'A stance reads better.',instructions:'Pose the approved mesh.'};
const suggested=async()=>{
  command=suggestion;
  for(let i=0;i<50 && !saved().suggestedGates?.length;i++) await wait(100);
  assert.match(q('.sb-suggestion').textContent,/Suggested gate: Pose after Geometry\. A stance reads better\. Toolset: Geometry \(Asset Build\)\./);
};
const before=saved().gates.length;
// Something outside this board changes and this page loads it while the command is on its way. The command still applies.
meanwhile=async()=>{
  meanwhile=null;
  const data=structuredClone(state.data);
  data.boards[0]=Object.fromEntries(Object.entries(data.boards[0]).reverse());  // the server returns keys in another order
  data.map={notes:[]};
  Object.assign(state,{revision:state.revision+1,data});
  assert.ok(await mounted.syncBoards());
};
await suggested();
assert.equal(meanwhile,null);
assert.equal(saved().gates.length,before);
assert.equal(forkBranch(state.data,'b','copy').boards[0].suggestedGates,undefined);
click('dismiss-gate');
await wait();
assert.equal(root.querySelector('.sb-suggestion'),null);
assert.equal(saved().gates.length,before);
await suggested();
click('accept-gate');
await wait();
const pose=saved().gates[saved().gates.findIndex(g=>g.id==='geometry')+1];
assert.deepEqual([pose.label,pose.kind,gates.promptFor(pose)],['Pose','geometry','Pose the approved mesh.']);
assert.deepEqual(saved().frames[pose.id].cards,[]);
assert.equal(requests.length,0);
click('remove-gate','[data-sb-section="'+pose.id+'"]');
await wait();
assert.equal(saved().frames[pose.id],undefined);
command={action:'run',gate:'concept',through:'geometry',skip:['palette','gameplay'],budget:2};
for(let i=0;i<50 && !saved().flow?.reason?.includes('pick');i++) await wait(100);
assert.equal(requests.length,1,JSON.stringify(saved().flow));
assert.equal(requests[0].stage,'whitebox');
assert.equal(requests[0].launch,false);
assert.ok(!requests[0].context.includes('PRIVATE NOTE'));
assert.ok(!saved().frames.concept.approvalId);
assert.equal(saved().frames.concept.pickInfo.revisionId,'r1');
assert.equal(saved().frames.whitebox.cards.length,1);
assert.ok(!forkBranch(state.data,'b','copy').boards[0].flow);
click('pick','[data-sb-section=whitebox]');
await wait(600);
assert.deepEqual(requests.map(r=>r.stage),['whitebox','geometry']);
const sourcePin=requests[1].dependencies.find(pin=>pin.stage==='whitebox');
assert.equal(sourcePin.cardId,saved().frames.whitebox.pick);
assert.equal(saved().frames.whitebox.cards[0].revisions.find(r=>r.id===sourcePin.revisionId).url,'/drafts/whitebox.obj');
assert.deepEqual(requests[1].gateIntent,{resolve:true});
assert.ok(requests[1].boardRevision > requests[0].boardRevision);
assert.equal(saved().frames.gameplay.cards.length,0);
assert.equal(saved().frames.whitebox.pickInfo.by,'person');
assert.ok(!saved().frames.geometry.approvalId);
assert.ok(saved().frames.geometry.pickInfo);
assert.equal(saved().flow,undefined);
console.log('PASS mode libraries, isolated custom gates, template, paired run, skip, human stop, mesh pins and attributed picks');

// Gate tools, imports and menu actions must keep their identity after editing.
assert.equal(gates.assessment('gameplay',1.8,1.2).passed,false);
assert.equal(gates.assessment('gameplay',1.8,1.9).passed,true);
assert.equal(gates.assessment('vfx_optimization',2,3).passed,false);
assert.equal(gates.assessment('vfx_optimization',2,NaN),null);
const animation=gates.install({id:'door'},gates.template('animation_layered'));
assert.match(gates.clipRequest(animation,'blocking'),/MP4/);
assert.equal(gates.clipRequest(animation,'anim_brief'),'');
assert.ok(gates.clipCompatible('blocking','/drafts/open.mp4'));
assert.ok(!gates.clipCompatible('timing','/drafts/mesh.glb'));
assert.ok(gates.clipCompatible('timing','/drafts/run.glb',{clips:['Run']}));
assert.ok(!gates.clipCompatible('vfx_timing','/drafts/run.glb',{clips:['Run']}));
const effect=gates.install({id:'glow'},gates.template('vfx_layered'));
assert.match(gates.clipRequest(effect,'vfx_timing'),/VFX/);
assert.equal(gates.clipRequest(effect,'vfx_optimization'),'');
const crossing=saved();
const mesh = r=>r.url?.endsWith('.obj');
assert.equal(gates.sources(crossing,'materials',mesh)[0].stage,'geometry');
assert.equal(gates.sources(crossing,'materials',mesh,['geometry'])[0].stage,'whitebox');
click('gates');
click('gate-add','[data-gate="whitebox"]');
const kind=q('dialog select[name=kind]');
kind.querySelector('option[value=gameplay]').selected=true;
kind.onchange();
q('dialog [name=label]').value='Entrance visibility';
q('dialog [name=prompt]').value='Is the door visible?';
q('dialog [name=model_claude]').value='--model';
await assert.rejects(submit(),/model identifier/,'A flag is not a model');
q('dialog [name=model_claude]').value=' claude-sonnet-5-6 ';
q('dialog [name=agentReview]').checked=true;
q('dialog [name=reviewer_claude]').value='claude-opus-5-6';
await submit();
const added=saved().gates[3];
assert.deepEqual(added.models,{claude:'claude-sonnet-5-6'});
assert.deepEqual(added.agentReview,{models:{claude:'claude-opus-5-6'}});
assert.ok(!('agentReview' in saved().gates[2]),'A review costs extra, so no gate has one by default');
assert.equal(added.kind,'gameplay');
assert.equal(added.label,'Entrance visibility');
assert.equal(added.instructions,'Is the door visible?');
click('stage','[data-gate="'+added.id+'"]');
await wait();
click('use-model','[data-sb-section="'+added.id+'"]');
await wait();
const review=saved().frames[added.id].cards[0].revisions[0];
assert.equal(review.url,'/drafts/whitebox.obj');
assert.equal(review.dependencies[0].stage,'whitebox');
assert.equal(requests.length,2);
console.log('PASS custom gameplay panel, pinned review model, budget checks and mode-specific clip requests');

// The run dialog can explicitly stop at an existing pick without sending work.
click('gate-run');
const choose=(name,value)=>{
  const select=q('dialog select[name='+name+']');
  for(const entry of select.querySelectorAll('option')) entry.removeAttribute('selected');
  select.querySelector('option[value="'+value+'"]').selected=true;
};
choose('start','geometry');
choose('end','geometry');
choose('policy','none');
choose('executor','paired');
await submit();
assert.equal(saved().flow,undefined);
assert.equal(saved().runMessage,'Run complete · Geometry');
assert.equal(requests.length,2);
click('gates');
click('stage','[data-gate=geometry]');
const model=q('[data-sb-section=geometry] [data-sb-card]');
for (const type of ['pointerdown','pointerup']) model.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),
  {clientX:125,clientY:100,pointerId:7,button:0,detail:1}));
click('link-animation','[data-sb-section=geometry]');
choose('recipe','animation_layered');
q('dialog [name=name]').value='Door opening';
await submit();
const child=state.data.boards[1];
assert.equal(child.mode,'animation_layered');
assert.equal(child.parent.revisionId,saved().frames.geometry.pickInfo.revisionId);
assert.equal(child.parent.snapshot.url,'/drafts/geometry.obj');
assert.equal(child.control,undefined);
assert.equal(child.frames.gameplay,undefined);
assert.equal(root.querySelectorAll('[data-sb-section]').length,6);
assert.equal(requests.length,2);
console.log('PASS explicit range on existing result and separate linked Animation board');

// A chat can ask Hoard to launch its own CLI for a range. The page starts it, within the job limit, in one session.
await mounted.goToMap();
await wait(1000);
q('[data-map-board="b"]').click();
codex.automatic=true;
commandHandle='h'.repeat(32);
command={action:'run',gate:'materials',through:'lighting',budget:1,launch:true,agent:'codex',build_with:'python'};
for(let i=0;i<50 && !/limit/.test(saved().flow?.reason);i++) await wait(100);
assert.equal(requests.length,3,JSON.stringify(saved().flow));
const paid=requests[2];
assert.deepEqual([paid.stage,paid.launch,paid.agent,paid.buildWith,paid.commandHandle],['materials',true,'codex','python',commandHandle]);
assert.deepEqual([saved().flow.continuous,saved().flow.limit,saved().flow.path],[true,1,['texturing','lighting']]);
assert.match(saved().flow.reason,/Job limit reached/);
assert.ok(!saved().frames.materials.approvalId);
click('flow-stop');
await wait();
console.log('PASS a chat-launched range with one session and a job limit');

// A range waits at a review gate. A chat's approval, saved by the server, lets it go on.
const chatPicks=async stage=>{
  await wait(400);
  const data=structuredClone(state.data), frame=data.boards[0].frames[stage], card=frame.cards.find(c=>c.id===frame.pick);
  const id='chat-'+stage;
  frame.pick=card.id; frame.pickInfo={revisionId:card.revisionId,by:'agent',agent:'Codex',user_request:'Pick it'};
  Object.assign(state,{revision:state.revision+1,data});
  assert.ok(await mounted.syncBoards());
  await wait(400);
};
commandHandle=undefined;
command={action:'review',gate:'materials',review:true};
for(let i=0;i<50 && !saved().gates.find(g=>g.id==='materials').review;i++) await wait(100);
commandHandle='k'.repeat(32);
command={action:'run',gate:'materials',through:'lighting',budget:1,launch:true,agent:'codex',build_with:'python'};
for(let i=0;i<50 && !/Waiting for your pick/.test(saved().flow?.reason);i++) await wait(100);
assert.equal(requests.length,3,'nothing runs before the pick');
await chatPicks('materials');
for(let i=0;i<50 && requests.length<4;i++) await wait(100);
assert.deepEqual([requests.length,requests[3]?.stage],[4,'texturing'],JSON.stringify(saved().flow));
assert.equal(saved().frames.materials.pickInfo.agent,'Codex');
for(let i=0;i<50 && saved().flow?.path[0]!=='lighting';i++) await wait(100);
click('flow-stop');
await wait();
{
  const byChat={by:'agent',agent:'Codex'};
  const board=gates.install({},gates.template('prop')), decision={id:'x',cardId:'c',revisionId:'r'};
  board.gates[0].locked=true;
  Object.assign(board.frames.concept,{cards:[{id:'c',revisionId:'r',revisions:[{id:'r'}]}],pick:'c',pickInfo:Object.assign(decision,{by:'person'})});
  assert.equal(gates.blockedBy(board,'geometry',()=>false),undefined);
  Object.assign(decision,byChat);
  assert.equal(gates.blockedBy(board,'geometry',()=>false).id,'concept','only a person opens a lock');
}
console.log('PASS a range goes on after an pick by a chat, and a lock waits for the person');
const locked=gates.install({},gates.template('asset'));
locked.gates.find(g=>g.id==='whitebox').locked=true;
assert.equal(gates.blockedBy(locked,'geometry',()=>false).id,'whitebox');
assert.equal(gates.blockedBy(locked,'whitebox',()=>false),undefined);
assert.equal(gates.pauseAt(locked,'whitebox',{policy:'none'}),true);
assert.equal(gates.copyTemplate(locked,crypto.randomUUID).gates.find(g=>g.id==='whitebox').locked,true);

// A new storyboard asks for no type. Gates then adds sets, and a click on a name renames it.
await mounted.goToMap();
await wait(1000);
q('[data-map-action=new]').click();
assert.equal(root.querySelector('dialog [name=recipe]'),null);
q('dialog [name=name]').value='Knight';
await submit();
const made=()=>state.data.boards.find(b=>b.id===state.data.activeBoard);
assert.deepEqual(made().gates.map(g=>g.kind),['concept']);
for (const key of ['character','animation_layered']) {
  click('gates');
  q('dialog [data-sb-action=gate-set][data-sb-value='+key+']').click();
  await wait();
}
assert.equal(made().gates.length,16);
assert.ok(q('dialog [data-sb-action=gate-set][data-sb-value=character]').disabled,'Nothing is left to add');
click('rename-gate','[data-sb-section=blocking]');
q('dialog [name=name]').value='Rough walk';
await submit();
assert.equal(made().gates.find(g=>g.id==='blocking').label,'Rough walk');
click('overview');
click('rename-board');
q('dialog [name=name]').value='Death Knight';
await submit();
assert.equal(made().title,'Death Knight');
console.log('PASS sets on one board, inputs by gate, and renaming');
