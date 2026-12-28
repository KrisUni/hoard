// Run again: the saved Materials script on a new mesh. Offered only when it still applies, and never turned into an agent run.
import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
import * as gates from '../web/gates.js';
const {window,document}=parseHTML('<html><body><main></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
const stored=new Map();
globalThis.sessionStorage={getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)};
window.matchMedia=()=>({matches:true});
globalThis.CSS={escape:s=>s}; globalThis.requestAnimationFrame=f=>setTimeout(()=>f(performance.now()),1); globalThis.cancelAnimationFrame=clearTimeout;
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 4000}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:4000});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};

const pin=(stage,cardId)=>({boardId:'b',stage,cardId,revisionId:cardId+'-1'});
const card=(id,url,more={})=>({id,kind:'draft',caption:id,x:0,y:0,w:280,h:150,revisionId:id+'-1',revisions:[{id:id+'-1',title:id,url,...more}]});
const board=gates.install({id:'b',recipe:'asset',title:'Knight',brief:''},gates.template('asset'));
const fill=(stage,cards,pick)=>Object.assign(board.frames[stage],{cards,pick});
fill('concept',[card('art','/art.png')],'art');
fill('palette',[card('colors','/colors.png'),card('colors2','/colors2.png')],'colors');
fill('geometry',[card('G1','/drafts/g1.glb'),card('G2','/drafts/g2.glb')],'G2');
fill('materials',[card('M1','/drafts/m1.glb',{sha256:'m1',jobId:'made',dependencies:[pin('geometry','G1'),pin('concept','art'),pin('palette','colors')]})],null);
let state={revision:1,data:{activeBoard:'b',boards:[board]}};
const jobs=[{id:'made',board:'b',stage:'materials',launch:true,buildWith:'python',status:'ready',results:[]}], launched=[];
globalThis.fetch=async(path,opt={})=>{
  let data={};
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST') state={revision:state.revision+1,data:JSON.parse(opt.body).data};
    data=state;
  } else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path==='/api/previews') data={sources:{},previews:{}};
  else if(path==='/api/jobs/preview')return {ok:true,json:async()=>({versions:[]})};
  else if(path==='/api/jobs') data={jobs};
  return {ok:true,json:async()=>structuredClone(data)};
};
const root=document.querySelector('main');
const wait=(ms=20)=>new Promise(r=>setTimeout(r,ms));
const until=async(check,what)=>{for(let i=0;i<300&&!check();i++)await wait();assert.ok(check(),what)};
const again=()=>root.querySelector('[data-sb-action=run-again]');
const frame=()=>state.data.boards[0].frames.materials;
const pick=async id=>{
  for(const type of ['pointerdown','pointerup'])
    root.querySelector(`[data-sb-card="${id}"]`).dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),{pointerId:3,button:0,clientX:9,clientY:9}));
  await wait(30); root.querySelector(".sb-work.is-active [data-sb-action=pick]")?.click();
  await wait(450);
};
const claude={id:'claude',buildMethods:['blender','python']};
await mountStoryboard(root,{runAgent:async(brief,request,id,buildWith,options)=>{
  launched.push({brief,id,buildWith,options});
  jobs.push({id,board:'b',stage:'materials',launch:true,buildWith:'python',rerun:options.rerun,revision:brief.revision,status:'working',dependencies:brief.dependencies,route:brief.route,results:[]});
  return jobs.at(-1);
},agentToConnect:async ready=>{ready([claude],claude);return '';},loadLive3d:async()=>({modelSnapshot:async()=>{throw Error('no 3D here')}})});
root.querySelector('[data-map-board="b"]').click(); await wait();
root.querySelector('[data-sb-action=stage][data-sb-value=materials]')?.click();

await pick('colors2');
assert.equal(again(),null,'the script has the old colors in it');
await pick('G1');
assert.equal(again(),null,'this mesh has its materials');
await pick('colors'); await pick('G2');
await until(again,'a new mesh with the same colors can use the script');
again().click();
await until(()=>launched.length===1,'the script starts');
assert.equal(launched[0].options.rerun,'m1');
assert.deepEqual(launched[0].brief.inputs,[{name:'G2',url:'/drafts/g2.glb'}]);
assert.equal(launched[0].brief.dependencies[0].cardId,'G2');
assert.equal(again(),null,'once is enough');

Object.assign(jobs.at(-1),{status:'failed',message:'The saved script does not fit this model.'});
await until(()=>frame().run?.error,'the refusal shows');
assert.equal(frame().cards.length,1);
root.querySelector('[data-sb-action=retry-step]').click();
await until(()=>launched.length===2,'the retry starts');
assert.equal(launched[1].options.rerun,'m1','a retry stays a script run');

Object.assign(jobs.at(-1),{status:'ready',results:[{name:'M2.glb',url:'/drafts/m2.glb',sha256:'m2'}]});
await until(()=>frame().cards.length===2,'the draft arrives');
assert.equal(frame().pick,frame().cards[1].id);
assert.equal(again(),null);
assert.doesNotMatch(root.querySelector('[data-sb-action=tokens]').textContent,/partial/);

// A new agent run follows the server's default, its first method, until the person picks another one for the gate.
const remembered=new Map();
globalThis.localStorage={getItem:k=>remembered.get(k)??null,setItem:(k,v)=>remembered.set(k,v)};
const offered=async()=>{
  root.querySelector('[data-sb-section=materials] [data-sb-action=revise-step]').click(); await wait();
  const method=root.querySelector('dialog [data-sb-build] option[selected]').value;
  root.querySelector('dialog [data-sb-action=close]').click(); await wait();
  return method;
};
assert.equal(await offered(),'blender');
claude.buildMethods=['python'];
assert.equal(await offered(),'python','without Blender');
claude.buildMethods=['blender','python'];
remembered.set('hoardBuildWith.materials','python');
assert.equal(await offered(),'python','the remembered choice');
remembered.set('hoardBuildWith.materials','hoard');
assert.equal(await offered(),'blender','a choice that no longer exists');
console.log('PASS Run again on a new mesh, refusal and retry, and the default build method');
process.exit(0);
