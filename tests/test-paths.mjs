// Version paths: Alternate keeps every version, strings show what was made from what, and each path keeps its approvals.
import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
import {followPath, nextOnPath, strings} from '../web/paths.js';
import * as gates from '../web/gates.js';
const {window,document}=parseHTML('<html><body><main></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
globalThis.FormData=class{
  constructor(form){this.values=[];
    for(const e of form.querySelectorAll('[name]'))if((e.type!=='checkbox'&&e.type!=='radio')||e.checked)this.values.push([e.getAttribute('name'),e.value]);}
  get(k){return this.values.find(v=>v[0]===k)?.[1]??null}
  getAll(k){return this.values.filter(v=>v[0]===k).map(v=>v[1])}
  has(k){return this.values.some(v=>v[0]===k)}
};
window.matchMedia=()=>({matches:true});
globalThis.CSS={escape:s=>s}; globalThis.requestAnimationFrame=f=>setTimeout(()=>f(performance.now()),1); globalThis.cancelAnimationFrame=clearTimeout;
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 4000}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:4000});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};

const pin=(stage,cardId,extra)=>({boardId:'b',stage,cardId,revisionId:cardId+'-1',...extra});
const card=(id,url,dependencies,x=0)=>({id,kind:'draft',caption:id,x,y:0,w:280,h:150,revisionId:id+'-1',revisions:[{id:id+'-1',title:id,url,...(dependencies&&{dependencies})}]});
const approve=(frame,c,dependencies=[])=>{
  const id='ok-'+c.id;
  frame.approvals.push({id,cardId:c.id,revisionId:c.revisionId,checks:{},dependencies,snapshot:{caption:c.caption,revision:c.revisions[0],notes:[]}});
  return id;
};
const board=gates.install({id:'b',recipe:'asset',title:'Knight',brief:''},gates.template('prop'));
board.gates.splice(1,1,gates.instance('whitebox'));   // concept, whitebox, geometry, materials, texturing
board.frames.whitebox=gates.emptyFrame(); delete board.frames.palette;
const f=board.frames;
const A=card('A','/a.png'), B=card('B','/b.png',null,400);
const W1=card('W1','/w1.glb',[pin('concept','A')]);
W1.revisions[0].modelStats={parts:2,names:['Helmet','Sword']};
const G1=card('G1','/g1.glb',[pin('whitebox','W1'),pin('concept','A')]);
Object.assign(f.concept,{cards:[A,B],pick:'A',approvalId:approve(f.concept,A)});
Object.assign(f.whitebox,{cards:[W1],pick:'W1',approvalId:approve(f.whitebox,W1,[pin('concept','A')])});
Object.assign(f.geometry,{cards:[G1],pick:'G1',approvalId:approve(f.geometry,G1,G1.revisions[0].dependencies)});

// Pure rules, on a copy.
{
  const b=structuredClone(board);
  const on=()=>new Map(b.gates.map(g=>[g.id,{cards:b.frames[g.id].cards,y:0}]));
  const ends=()=>strings(b,on()).map(s=>`${s.from.cardId}>${s.to.cardId}${s.lit?'*':''}`).sort();
  assert.deepEqual(ends(),['A>W1*','W1>G1*'],'the concept behind the whitebox gets no second string');
  const folded=on(); folded.delete('whitebox');
  assert.deepEqual(strings(b,folded).map(s=>s.from.cardId+'>'+s.to.cardId),['A>G1'],'a string skips a folded gate');
  b.frames.whitebox.cards.push(card('W2','/w2.glb',[pin('concept','B')]));
  followPath(b,'whitebox','W2');
  assert.deepEqual(b.gates.map(g=>b.frames[g.id].pick),['B','W2',null,null,null]);
  assert.deepEqual(b.gates.slice(0,3).map(g=>b.frames[g.id].approvalId),[null,null,null]);
  // An upload without inputs is connected by the arrow a person draws, or by its own approval.
  b.frames.geometry.cards.push(card('U','/u.glb'));
  b.links=[{id:'l',from:{stage:'whitebox',cardId:'W2'},to:{stage:'geometry',cardId:'U'}}];
  followPath(b,'whitebox','W2');
  assert.equal(b.frames.geometry.pick,'U');
  followPath(b,'geometry','G1');
  assert.deepEqual(b.gates.map(g=>b.frames[g.id].pick),['A','W1','G1',null,null]);
  assert.deepEqual(b.gates.slice(0,3).map(g=>b.frames[g.id].approvalId),['ok-A','ok-W1','ok-G1'],'approvals come back with their path');
  // A run keeps the picked card as an input and saves the reference it was given after it.
  b.frames.geometry.cards.push(card('G2','/g2.glb',[pin('whitebox','W1'),pin('whitebox','W2')]));
  assert.deepEqual(ends().filter(end=>end.includes('>G2')),['W2>G2'],'one string per gate, from the last input');
  followPath(b,'geometry','G2');
  assert.equal(b.frames.whitebox.pick,'W2','the path follows the reference');
  // Up and Down along a string. At a fork the lit path wins.
  const next=(stage,cardId,step)=>nextOnPath(b,on(),{stage,cardId},step)?.cardId;
  assert.deepEqual([next('concept','B',1),next('whitebox','W2',1),next('geometry','G2',-1)],['W2','G2','W2']);
  followPath(b,'geometry','U');
  assert.equal(next('whitebox','W2',1),'U');
  assert.deepEqual([next('geometry','U',1),next('concept','B',-1)],[undefined,undefined],'nothing past an end');
}

const classic={id:'classic',title:'Classic concept',brief:'',stage:'concept',recipe:'concept',frames:{concept:gates.emptyFrame()}};
let state={revision:1,data:{activeBoard:'b',boards:[board,classic]}};
let pauseSave;
function holdNextRun() {
  let release;
  const response = new Promise(resolve=>{ release=resolve; });
  pauseSave = () => { pauseSave=null; return response; };
  return release;
}
const jobs=[];
let releasePoll;
globalThis.fetch=async(path,opt={})=>{
  let data={};
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){
      const snapshot=JSON.parse(opt.body).data;
      if(pauseSave && snapshot.boards[0].frames.whitebox.run){
        const failure=await pauseSave();
        if(failure) return failure;
      }
      state={revision:state.revision+1,data:snapshot};
    }
    data=state;
  } else if(path==='/api/catalogue')data={items:[]};
  else if(path==='/api/workspace/library')data={data:{}};
  else if(path==='/api/previews')data={sources:{},previews:{}};
  else if(path==='/api/jobs/preview') return {ok:true,json:async()=>({versions:[]})};
  else if(path==='/api/jobs'){
    // The response contains only jobs known when the poll started.
    data=structuredClone({jobs});
    if(jobs.length===1 && !releasePoll) await new Promise(resolve=>{ releasePoll=resolve; });
  } else if(path==='/api/jobs/'+jobs[0]?.id+'/cancel'){
    jobs[0].status='cancelled';
    data=jobs[0];
  }
  else if(path.startsWith('/api/jobs/'))return {ok:false,status:404};
  return {ok:true,json:async()=>structuredClone(data)};
};
const root=document.querySelector('main');
const wait=(ms=250)=>new Promise(r=>setTimeout(r,ms));
const until=async(check,what)=>{for(let i=0;i<100&&!check();i++)await wait(80);assert.ok(check(),what)};
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const frames=()=>state.data.boards[0].frames;
const picks=()=>['concept','whitebox','geometry'].map(id=>frames()[id].pick);
const tap=async id=>{
  for(const type of ['pointerdown','pointerup'])
    q(`[data-sb-card="${id}"]`).dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),{pointerId:3,button:0,clientX:9,clientY:9}));
  await wait(400);  // a second tap this late is not a double-click
};
const submit=async()=>{q('dialog form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await wait();
  assert.ok(!root.querySelector('dialog .sb-error:not([hidden])'),root.querySelector('dialog .sb-error')?.textContent)};
const requests=[];
const editor=await mountStoryboard(root,{runAgent:async(brief,request,id,build)=>{
  requests.push({brief,request,build});
  // The server returns pins with their keys in another order.
  const job={id,revision:brief.revision,status:'working',stage:'whitebox',dependencies:brief.dependencies.map(({revisionId,...rest})=>({...rest,revisionId})),route:brief.route,results:[]};
  jobs.push(job);
  return job;
},loadLive3d:async()=>({modelSnapshot:async()=>{throw Error('no 3D here')}})});
q('[data-map-board="b"]').click(); await wait();
assert.equal(root.querySelectorAll('.sb-strings .is-lit').length,2);
assert.ok(q('[data-sb-card="B"]').classList.contains('is-off-path'));

// Up and Down walk the string and move nothing. Shift + Down still moves the card.
const press=async(key,shiftKey=false)=>{document.dispatchEvent(Object.assign(new window.Event('keydown',{bubbles:true,cancelable:true}),{key,shiftKey})); await wait(400)};
const chosen=()=>[...root.querySelectorAll('.sb-card.is-selected')].map(e=>e.dataset.sbCard).join();
const heights=()=>['concept','whitebox','geometry'].map(id=>frames()[id].cards[0].y);
await tap('A');
for(const [key,id] of [['ArrowDown','W1'],['ArrowDown','G1'],['ArrowDown','G1'],['ArrowUp','W1'],['ArrowUp','A']]){await press(key); assert.equal(chosen(),id,key)}
assert.deepEqual([picks(),heights()],[['A','W1','G1'],[0,0,0]]);
await press('ArrowDown',true);
assert.deepEqual([chosen(),heights()],['A',[10,0,0]]);

// Alternate: a new card, and the original keeps its version, pick and approval.
await tap('W1');
assert.equal(q('.is-active [data-sb-action="revise-step"]').textContent.trim(),'Alternate');
const revise=()=>q('.is-active [data-sb-action="revise-step"]').click();
// Block the save with a promise, then exercise the three outcomes before the agent can start.
const conflict=holdNextRun();
revise();
await submit();
await until(()=>!pauseSave,'conflicting save reaches the server');
conflict({ok:false,status:409});
await until(()=>frames().whitebox.run?.error,'failed save reports a run error');
assert.equal(requests.length,0);
q('[data-sb-action=dismiss-step]').click();
await until(()=>!frames().whitebox.run,'error dismissed');

const cancelled=holdNextRun();
revise();
await submit();
await until(()=>!pauseSave,'cancelled save reaches the server');
q('[data-sb-action=cancel-step]').click();
const beforeCancel=state.revision;
cancelled();
await until(()=>state.revision>beforeCancel && !frames().whitebox.run,'cancellation persisted');
assert.equal(requests.length,0);

const release=holdNextRun();
revise();
const advanced=q('dialog details.sb-advanced');
assert.ok(!advanced.hasAttribute('open'));
assert.ok(!advanced.contains(q('dialog [name=note]')));
assert.ok(!advanced.contains(q('dialog [data-build-notice]')));
assert.equal(advanced.querySelector('[name=prompt]').value,gates.promptFor(board.gates[1]));
q('dialog [name=note]').value='Longer legs';
await submit();
await until(()=>!pauseSave,'delayed save reaches the server');
editor.goToMap();
q('[data-map-board=classic]').click();
assert.equal(requests.length,0);
release();
await until(()=>state.data.activeBoard==='classic' && (jobs.length || frames().whitebox.run?.error),'the delayed launch settles');
assert.equal(requests.length,1,frames().whitebox.run?.error);
assert.equal(requests[0].brief.board,'b');
assert.equal(requests[0].brief.stage,'whitebox');
assert.equal(requests[0].brief.revision,'W1-1');
assert.equal(requests[0].brief.dependencies[0].cardId,'A');
assert.equal(requests[0].build,'','no agent is known here, so the server picks the method');
assert.ok(requests[0].request.startsWith(gates.promptFor(board.gates[1])));
editor.goToMap();
q('[data-map-board=b]').click(); await wait();
assert.match(requests[0].request,/Longer legs/);
// Replace the running job while its first status response is still in flight.
await until(()=>releasePoll,'first poll started');
q('[data-sb-action=cancel-step]').click();
await until(()=>jobs[0].status==='cancelled' && !frames().whitebox.run,'first job cancelled');
revise();
await submit();
await until(()=>jobs.length===2 && frames().whitebox.run?.job===jobs[1].id,'replacement launched');
releasePoll();
// Looking at the other concept while it works does not disturb it.
await tap('B');
assert.deepEqual(picks(),['B',null,null]);
assert.equal(frames().whitebox.run.error,undefined,'an old poll cannot interrupt the replacement');
Object.assign(jobs[1],{status:'ready',results:[{name:'W2.glb',url:'/drafts/w2.glb',modelStats:{parts:1,names:['Helmet']}}]});
await until(()=>frames().whitebox.cards.length===2,'the alternate arrives');
const made=frames().whitebox.cards[1];
assert.equal(frames().whitebox.cards[0].revisions.length,1,'nothing is hidden inside the original');
assert.equal(made.alternativeOf,'W1');
assert.equal(made.revisions[0].jobId,jobs[1].id);
assert.equal(q(`[data-sb-card="${made.id}"] .sb-missing`).textContent,'Missing: Sword');
assert.equal(made.revisions[0].earlier,undefined);
assert.deepEqual(picks(),['B',null,null],'a result for another path does not join this one');

// Its path shares the concept, has no geometry yet, and leaves the first path approved.
await tap(made.id);
assert.deepEqual(picks(),['A',made.id,null]);
assert.equal(frames().concept.approvalId,'ok-A'); assert.equal(frames().whitebox.approvalId,null);
assert.match(q('[data-sb-card="W1"] .sb-overlays').textContent,/Approved/);
assert.match(q('[data-sb-card="G1"] .sb-overlays').textContent,/Approved/,'off the lit path it still counts as approved');
q('[data-sb-section=whitebox] [data-sb-action=approval]').click();
assert.match(q('dialog .sb-warning').textContent,/Sword/);
for(const e of root.querySelectorAll('dialog [name=check]'))e.checked=true;
await submit();
const second=frames().whitebox.approvalId;
assert.ok(second && second!=='ok-W1');

// Both paths keep their own approvals.
await tap('G1');
assert.deepEqual(picks(),['A','W1','G1']);
assert.deepEqual(['concept','whitebox','geometry'].map(id=>frames()[id].approvalId),['ok-A','ok-W1','ok-G1']);
// Only the card in use looks approved. The other one says when it was.
const badge=id=>{const el=q(`[data-sb-card="${id}"]`);return [el.querySelector('.sb-overlays .sb-chip').textContent,el.classList.contains('is-approved'),el.getAttribute('aria-label').split(', ').at(-1)]};
assert.deepEqual(badge('W1'),['Approved',true,'approved']);
assert.deepEqual(badge(made.id),['Approved earlier',false,'approved earlier']);
await tap(made.id);
assert.equal(frames().whitebox.approvalId,second);
q('[data-sb-section=geometry] [data-sb-action=open-step]').click(); await wait();
assert.match(q('dialog h2').textContent,/geometry/i,'this path can make its own geometry');
assert.ok(!q('dialog details.sb-advanced').hasAttribute('open'));
q('dialog [name=note]').value='Keep the crown.';
q('dialog [name=prompt]').value='Use smooth shading.';
await submit();
await until(()=>requests.length===3,'the geometry job starts');
assert.match(requests[2].request,/Use smooth shading.*Keep the crown/s);
assert.equal(state.data.boards[0].gates.find(g=>g.id==='geometry').instructions,'Use smooth shading.');

// Alternate can also start over: the same dialog, but the job does not get this version.
await tap('W1');
revise();
q('dialog [name=fresh]').checked=true;
await submit();
await until(()=>requests.length===4,'the new take starts');
assert.ok(!requests[3].brief.route.card);
assert.notEqual(requests[3].brief.revision,'W1-1');
assert.doesNotMatch(requests[3].request,/Revise the selected draft/);

// A card edited after its approval: work made from the edited or the approved version is up to date, older work is not.
const edited=structuredClone(board);
Object.assign(edited,{id:'edited',frames:Object.fromEntries(edited.gates.map(g=>[g.id,gates.emptyFrame()]))});
const E=card('E','/e.png');
Object.assign(edited.frames.concept,{cards:[E],pick:'E',approvalId:approve(edited.frames.concept,E)});
E.revisions=['E-0','E-1','E-2'].map(id=>({id,title:id,url:'/e.png'})); E.revisionId='E-2';
E.revisions.forEach(({id},i)=>{
  const c=card('from-'+id,'/x.glb',null,i*400);
  edited.frames.whitebox.cards.push(c);
  approve(edited.frames.whitebox,c,[{boardId:'edited',stage:'concept',cardId:'E',revisionId:id,cardOnly:true}]);
});
state={revision:1,data:{activeBoard:'edited',boards:[edited]}};
document.body.innerHTML='<main></main>';
const page=document.querySelector('main');
await mountStoryboard(page,{loadLive3d:async()=>({modelSnapshot:async()=>{throw Error('no 3D here')}})});
page.querySelector('[data-map-board=edited]').click(); await wait();
const review=id=>/Needs review/.test(page.querySelector(`[data-sb-card="from-${id}"] .sb-overlays`).textContent);
assert.deepEqual(['E-0','E-1','E-2'].map(review),[true,false,false]);
console.log('PASS strings, paths, Alternate, switching during a job and approvals per path');
process.exit(0);
