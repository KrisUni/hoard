import assert from 'node:assert/strict';
import {createBoardRuns} from '../web/board-runs.js';
import {createBoardSave} from '../web/board-save.js';
import {runAgent} from '../web/agents.js';

let jobs = [], attempts = 0, deliveries = 0, offline = true, refused = false;
const result = data => ({ok:true, json:async()=>structuredClone(data)});
const frame = {cards:[]}, data = {boards:[{id:'a',frames:{gate:frame}}]};
globalThis.fetch = async path => {
  if (offline) throw Error('Disconnected');
  if (path === '/api/jobs') return result({jobs});
  if (path.endsWith('/cancel')) return refused ? {ok:false} : result({status:'cancelled'});
  if (path.endsWith('/resolve-launch')) return result({id:frame.run.job, status:'missing'});
  throw Error(path);
};
const callbacks = {getData:()=>data, saves:{enqueueSave(){},persisted:async()=>{}}, render(){}, paused:()=>false,
  onPoll:(_,next)=>next(), onJob(){}, prepare:async job=>job.results, deliver(){deliveries++}, onEnd(){},
  runAgent:async(_,__,id)=>{
    attempts++;
    jobs.push({id,status:'working'});
    throw Error('Launch reply lost');
  }};
const board = createBoardRuns(callbacks);
await board.launch({boardId:'a', stage:'gate',run:{}});
await board.watch();
assert.equal(frame.run.confirming,'Launch reply lost');
assert.ok(!frame.run.error);
const id = frame.run.job;
await board.cancel(id);
assert.equal(frame.run.job,id);
assert.ok(frame.run.cancelFailed);
offline = false;
const reopened = createBoardRuns(callbacks);
await reopened.watch();
assert.equal(frame.run.confirming, undefined);
refused = true;
await reopened.cancel(id);
assert.ok(frame.run.cancelFailed && !frame.run.error);
jobs[0].status = 'ready';
jobs[0].results = [{}];
await reopened.watch();
assert.equal(deliveries,1);
assert.equal(attempts,1);
assert.equal(frame.run,undefined);
frame.run = {job:'missing',confirming:'No reply'};
await reopened.watch();
assert.equal(frame.run.error,'No reply');
frame.run = {job:'another'};
refused = false;
await reopened.cancel('another');
assert.equal(frame.run,undefined);

// A saved reference is sent as intent. A rejected build choice never posts a job.
let posted;
for (const id of ['codex','antigravity','claude']) {
  posted = undefined;
  const methods = ['python','hoard',...(id==='claude'?['blender']:[])];
  globalThis.fetch = async (path,options) => {
    if (path==='/api/connections') return result({clients:[{id,kind:'agent',connected:true,automatic:true,buildMethods:methods}]});
    posted=JSON.parse(options.body);
    return result(posted);
  };
  const brief={board:'a',stage:'geometry',gateIntent:{note:'Three arches'},context:'old client summary',inputs:[{url:'/old.png'}]};
  const run=method=>runAgent(brief,'request','requestId',method,{boardRevision:8});
  if(id!=='claude'){
    await assert.rejects(run('blender'),/cannot use blender/);
    assert.equal(posted,undefined);
  } else assert.equal((await run('blender')).buildWith,'blender');
  const job=await run('python');
  assert.equal(job.boardRevision,8);
  assert.deepEqual(job.gateIntent,brief.gateIntent);
  assert.deepEqual(job.inputs,[]);
  assert.equal(job.context,'');
}

// Both tabs finish one job. The losing write can differ in view and thumbnail only.
const start={boards:[{id:'a',frames:{gate:{cards:[],run:{job:'j'}}}}]};
const finished=()=>({boards:[{id:'a',frames:{gate:{cards:[{id:'draft-j-0',revisions:[{id:'result-j-0',jobId:'j',url:'/model.glb'}]}]}}}]});
const local=finished(), remote=finished();
remote.boards[0].stage='gate';
remote.boards[0].frames.gate.cards[0].revisions[0].preview='/thumb.png';
globalThis.fetch=async()=>({status:409,json:async()=>({current:{revision:2,data:remote}})});
const save=createBoardSave({getData:()=>local,onStatus(){},onSaved(){}});
save.accept(1,start);
await save.retry();
assert.ok(save.settled());
assert.equal(save.revision,2);
assert.equal(local.boards[0].frames.gate.cards.length,1);
console.log('PASS uncertain jobs, cancellation recovery, provider capabilities and concurrent collection');
