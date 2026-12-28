// Several runs at once: each gets its whole thread, and finishing, failing or retrying one leaves the others alone.
import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
import * as gates from '../web/gates.js';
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


const picked=(id,url)=>({...gates.emptyFrame(),pick:id,cards:[{id,kind:'draft',caption:id,x:0,y:0,w:280,h:150,revisionId:id+'-1',revisions:[{id:id+'-1',title:id,url}]}]});
const knight=gates.install({id:'knight',recipe:'asset',title:'Knight',brief:''},gates.template('asset'));
// A board from before concepts were picked on arrival.
const older=gates.install({id:'older',recipe:'asset',title:'Older',brief:''},gates.template('asset'));
older.frames.concept={...picked('art','/a.png'),pick:null};
// Whitebox is picked, Geometry has one unpicked draft, and a range is about to make Materials.
const ranged=gates.install({id:'ranged',recipe:'asset',title:'Ranged',brief:''},gates.template('asset'));
ranged.frames.whitebox=picked('box','/drafts/box.glb');
ranged.frames.geometry={...picked('mesh','/drafts/mesh.glb'),pick:null};
ranged.flow={id:'f',path:['materials'],plan:['materials'],skip:[],budget:1,reason:'Ready to continue'};
// Made from the first version of a concept that has a newer one.
const linked=gates.install({id:'linked',recipe:'asset',title:'Linked',brief:'',
  parent:{boardId:'older',stage:'concept',cardId:'art',revisionId:'art-0',snapshot:{id:'art-0',title:'art',url:'/old.png'}}},gates.template('asset'));
let state={revision:1,data:{activeBoard:'knight',boards:[knight,older,ranged,linked]}};
const jobs=[], launched=[];
globalThis.fetch=async(path,opt={})=>{
  let data={};
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST') state={revision:state.revision+1,data:JSON.parse(opt.body).data};
    data=state;
  } else if(path.startsWith('/api/upload?')) data={name:'Sketch.png',sha256:'sketch',url:'/drafts/sketch.png'};
  else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path==='/api/previews') data={sources:{},previews:{}};
  else if(path==='/api/jobs/range-step') data={action:'start'};
  else if(path==='/api/jobs/preview')return {ok:true,json:async()=>({versions:[{caption:'Art',version:1,role:'build'}]})};
  else if(path==='/api/jobs') data={jobs};
  else if(path.endsWith('/cancel')) data={status:'cancelled'};
  return {ok:true,json:async()=>structuredClone(data)};
};
const root=document.querySelector('main');
const wait=(ms=20)=>new Promise(r=>setTimeout(r,ms));
const until=async(check,what)=>{for(let i=0;i<300&&!check();i++)await wait();assert.ok(check(),what)};
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const frames=()=>state.data.boards[0].frames;
const fire=(el,type,props={})=>el.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),props));
const open=stage=>q(`[data-sb-section="${stage}"] [data-sb-action=open-step]`).click();
const start=async stage=>{ const n=launched.length; open(stage); await wait(); fire(q('dialog form'),'submit'); await until(()=>launched.length>n,stage+' starts'); };

const editor=await mountStoryboard(root,{runAgent:async(brief,request,id)=>{
  launched.push({...brief,request,id});
  // The server resolves the inputs of a range, and there it may use an unpicked draft.
  const dependencies=brief.gateIntent?.resolve ? [{boardId:'ranged',stage:'geometry',cardId:'mesh',revisionId:'mesh-1'}] : brief.dependencies;
  jobs.push({id,revision:brief.revision,status:'working',stage:brief.stage,board:brief.board,dependencies,route:brief.route,results:[]});
  return jobs.at(-1);
}});
q('[data-map-board="knight"]').click(); await wait();

// The first concept someone adds is the chosen one, so the palette is made from the picture and is connected to it.
fire(root,'paste',{clipboardData:{files:[{type:'image/png',name:'Sketch.png'}]}});
await until(()=>frames().concept.pick,'the uploaded concept is picked');
await start('palette');
assert.deepEqual(launched[0].inputs.map(i=>[i.name,i.url]),[['Concept: Sketch','/drafts/sketch.png']]);
assert.deepEqual(launched[0].dependencies.map(pin=>pin.stage),['concept']);
Object.assign(jobs[0],{status:'ready',results:[{name:'Colors.png',url:'/drafts/colors.png'}]});
await until(()=>frames().palette.pick,'the palette arrives');

// Two whiteboxes at once. Both get the concept and the colors, and the second does not replace the first.
await start('whitebox');
await start('whitebox');
const [one,two]=launched.slice(1);
for(const run of [one,two]) assert.deepEqual(run.inputs.map(i=>i.name),['Concept: Sketch','Color palette: Colors']);
assert.match(one.context,/thread, oldest first\. Build on "Concept: Sketch"/);
assert.match(one.request,/^This is the whitebox/);
await until(()=>frames().whitebox.otherRuns?.length===1,'both runs are saved');
assert.equal(root.querySelectorAll('.sb-run-bar').length,2);

// One fails, for example at the usage limit. The other is still the gate's active run and its draft arrives.
Object.assign(jobs.find(j=>j.id===two.id),{status:'failed',message:'Your usage limit is reached.'});
await until(()=>root.querySelector('.sb-run-bar.is-error'),'the failure shows');
await until(()=>frames().whitebox.otherRuns?.[0].error,'the failure is saved');
assert.equal(frames().whitebox.run.job,one.id);
Object.assign(jobs.find(j=>j.id===one.id),{status:'ready',results:[{name:'Box.png',url:'/drafts/box.png'}]});
await until(()=>frames().whitebox.cards.length===1,'the first whitebox arrives');
await until(()=>!frames().whitebox.otherRuns,'only the failed run is left');
assert.equal(frames().whitebox.run.job,two.id);

// Retry replaces the run that failed.
q('.sb-run-bar.is-error [data-sb-action=retry-step]').click();
await until(()=>launched.length===4,'the retry starts');
await until(()=>frames().whitebox.run.job===launched[3].id,'the retry is saved');
assert.equal(frames().whitebox.otherRuns,undefined);
q(`.sb-run-bar [data-sb-action=cancel-step]`).click();
await until(()=>!frames().whitebox.run,'cancel removes it');

// With a single unpicked draft the server offers its exact version before dispatch.
editor.goToMap(); q('[data-map-board="older"]').click(); await wait();
open('palette'); await wait();
assert.ok(root.querySelector('dialog')?.open);
assert.match(q('[data-resolved]').textContent,/Art · v1/);
assert.equal(launched.length,4);
q('dialog').close();

// A draft made from the inputs the server chose is not outdated.
const board=id=>state.data.boards.find(b=>b.id===id);
editor.goToMap(); q('[data-map-board="ranged"]').click(); await wait();
q('[data-sb-action=flow-resume]').click();
await until(()=>launched.length===5,'the range starts Materials');
Object.assign(jobs.at(-1),{status:'ready',results:[{name:'Skin.glb',url:'/drafts/skin.glb'}]});
await until(()=>board('ranged').frames.materials.cards.length,'the Materials draft arrives');
assert.ok(!board('ranged').frames.materials.cards[0].revisions[0].earlier);

// A linked board can move to the newer version of its parent.
editor.goToMap(); q('[data-map-board="linked"]').click(); await wait();
q('[data-sb-action=review-parent]').click(); await wait();
fire(q('dialog form'),'submit');
await until(()=>board('linked').parent.revisionId==='art-1','the parent is updated');
assert.equal(root.querySelector('[data-sb-action=review-parent]'),null);
console.log('PASS chosen concept, whole thread, parallel runs, one failure, retry and cancel');
