// Approving a new direction when the next phase already contains work.
import assert from 'node:assert/strict';
import {mountStoryboard} from '../web/storyboard.js';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window,document} = parseHTML('<html><body><main></main></body></html>');
Object.assign(globalThis, {window,document, CSS:{escape:s=>s}, ResizeObserver:class {observe(){} disconnect(){}},
  requestAnimationFrame:fn => setTimeout(()=>fn(performance.now()), 1), cancelAnimationFrame:clearTimeout,
  FormData:class {
    constructor(form) { this.form = form; }
    get(name) { return this.form.querySelector(`[name="${name}"]`)?.value || ''; }
    getAll() { return []; }
  }});
const el = window.HTMLElement.prototype;
Object.defineProperties(el,{clientWidth:{get:()=>1100},clientHeight:{get:()=>750}});
el.getClientRects = () => [{}];
el.getBoundingClientRect = () => ({top:0,left:0,width:1100,height:750});
el.setPointerCapture = () => {};
el.showModal = function(){this.open=true};
el.close = function(){this.open=false};
const root = document.querySelector('main');
const wait = (ms=10) => new Promise(resolve=>setTimeout(resolve,ms));
const q = selector => {
  const node = root.querySelector(selector);
  assert.ok(node, selector);
  return node;
};
const event = (node,type,data={}) => node.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),data));
const submit = async value => {
  event(q('dialog form'),'submit',{ submitter:q(`dialog button[value="${value}"]`) });
  await wait(240);
};
const stage = name => `[data-sb-section="${name}"]`;
const click = action => q(stage('concept') + ` [data-sb-action="${action}"]`).click();
const select = id => {
  for (const type of ['pointerdown','pointerup']) event(q(`[data-sb-card="${id}"]`),type,{clientX:125,clientY:100,pointerId:7,button:0,detail:1});
};
const frames = Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(key =>
  [key,{question:'Bridge?',cards:[],pick:null,evidence:{},approvals:[],approvalId:null}]));
for (const [phase, id] of [['concept','tower'],['whitebox','block']]) {
  const revision = {id:id+'-1',title:id,url:'/storyboard-art/'+id+'.jpg',kind:'Draft'};
  const card = {id,kind:'draft',caption:id,revisionId:revision.id,revisions:[revision],x:0,y:0,w:300,h:200};
  const dependencies = phase === 'concept' ? [] : [{boardId:'b',stage:'concept',cardId:'tower',revisionId:'tower-1'}];
  const approval = {id:'ok-'+id,cardId:id,revisionId:revision.id,dependencies,snapshot:{caption:id,revision}};
  Object.assign(frames[phase],{cards:[card],pick:id,approvals:[approval],approvalId:approval.id});
}
let db = {revision:1,data:{activeBoard:'b',boards:[{id:'b',title:'Bridge',recipe:'location',stage:'concept',brief:'Keep the route visible.',frames}]}};
const saved = () => db.data.boards[0].frames;
const jobs = [{id:'old',board:'other',launch:true,tokens:{input:9000,output:0,cacheRead:0,cacheWrite:0,final:true}}];
const calls = [], told = [];
globalThis.fetch = async (url,options={})=>{
  const response = value => ({ok:true,json:async()=>structuredClone(value)});
  if(url==='/api/workspace/boards'){
    if(options.method==='POST') db={revision:db.revision+1,data:JSON.parse(options.body).data};
    return response(db);
  }
  if(url==='/api/jobs') return response({jobs});
  if(url===`/api/jobs/${jobs[0].id}/log`) return response({lines:[{at:'2026-01-01T10:00:00Z',text:'Writing build.py',said:false},{at:'2026-01-01T10:00:04Z',text:'The deck is too thin. I will widen it.',said:true},...told],listening:jobs[0].status==='working'});
  if(url===`/api/jobs/${jobs[0].id}/message`) { told.push({at:'2026-01-01T10:00:09Z',text:JSON.parse(options.body).text,said:true,you:true,waiting:true}); return response({}); }
  if(url==='/api/catalogue'||url==='/api/workspace/library')return response({items:[],data:{}});
  if(url==='/api/previews')return response({sources:{},previews:{},blender:false});
  throw Error('Unexpected request '+url);
};
await mountStoryboard(root,{runAgent:async(brief, request, id)=>{
  calls.push(brief);
  const job = {id,stage:brief.stage,board:brief.board,agent:'claude',agentName:'Claude Code',model:'opus',launch:true,request:request+'\n\nChange this: Make it wider.',
    status:'working',progress:{idle:1,lines:[{text:'Building the bridge'}]},tokens:{input:35,output:5,cacheRead:40,cacheWrite:20,final:false}};
  jobs.unshift(job);
  return job;
}});
q('[data-map-board="b"]').click();
await wait();

// An approval with dependents warns and can be removed. Its dependents are retained.
select('tower');
click('remove');
assert.match(q('dialog').textContent,/clears this phase/);
event(q('dialog form'),'submit');
await wait(220);
assert.equal(saved().concept.approvalId,null);
assert.equal(saved().whitebox.approvalId,'ok-block');
assert.ok(q(stage('whitebox')+' .is-stale'));
q('[data-sb-action="undo"]').click();
await wait(200);
assert.equal(saved().concept.approvalId,'ok-tower');

select('tower');
click('alternative');
await submit('alternative');
const alternate = saved().concept.cards.find(c=>c.alternativeOf==='tower');
click('pick');
click('approval');
assert.ok(q('dialog button[value="only"]'));
await submit('generate');
// The approved board must finish its debounced save before the agent can start.
for (let i=0; i<100 && calls.length===0; i++) await wait(30);
assert.equal(calls.length,1);
assert.ok(calls[0].dependencies.some(pin=>pin.cardId===alternate.id));
assert.equal(calls[0].stage,'whitebox');
assert.equal(saved().whitebox.cards.length,1);
assert.match(q('.sb-run-bar').textContent,/Claude Code.*opus.*Whitebox.*Working.*60 new tokens so far.*Building the bridge/s);
// Watch shows what the agent says and does, and stays open when the run ends.
q('.sb-run-bar [data-sb-action="watch-step"]').click();
await wait();
assert.match(q('.sb-watch .is-said').textContent,/The deck is too thin/);
assert.match(q('.sb-watch [data-watch-state]').textContent,/Working/);
assert.ok(!q('.sb-watch footer').hidden);
assert.ok(!q('.sb-watch form').hidden);
q('.sb-watch textarea').value=' Make it wider. ';
await q('.sb-watch form').onsubmit({preventDefault(){}});
assert.equal(q('.sb-watch .is-you small').textContent,'The agent reads this after its current step.');
assert.match(q('.sb-watch .is-you').textContent,/Make it wider\./);
assert.equal(q('.sb-watch textarea').value,'');
Object.assign(jobs[0],{status:'ready',messages:['Paint it red.'],results:[{name:'New block',url:'/drafts/new.png'}],
  tokens:{input:35,output:10,cacheRead:40,cacheWrite:20,final:true}});
for(let i=0;i<45 && root.querySelector('.sb-run-bar');i++) await wait(100);
await wait(220);
assert.equal(root.querySelector('.sb-run-bar'),null);
assert.match(q('.sb-watch [data-watch-state]').textContent,/Finished/);
assert.ok(q('.sb-watch footer').hidden);
assert.equal(saved().whitebox.cards.length,2);
assert.equal(saved().whitebox.cards[0].id,'block');
assert.equal(saved().whitebox.approvalId,'ok-block');
assert.match(q('[data-sb-action="tokens"]').textContent,/· 65$/);
// The new version carries the prompt that made it, folded until someone opens it. Imported ones have none.
assert.equal(root.querySelectorAll('.sb-prompt').length,1);
assert.equal(root.querySelector('.sb-prompt-text'),null);
q('[data-sb-action="toggle-prompt"]').click();
await wait(240);
assert.match(q('.sb-prompt-text strong').textContent,/^Change this: Make it wider\.\s+Sent while it worked: Paint it red\.$/);
assert.ok(q('.sb-prompt-text').textContent.length>40);
assert.equal(saved().whitebox.cards[1].promptOpen,true);
q('[data-sb-action="toggle-prompt"]').click();
await wait(240);
assert.equal(root.querySelector('.sb-prompt-text'),null);
q('[data-sb-action="tokens"]').click();
assert.match(q('[data-sb-usage]').textContent,/65 new tokens · 1 of 1 runs reported usage/);
assert.doesNotMatch(q('[data-sb-usage]').textContent,/40 cache read/);
q('dialog [data-sb-action="close"]').click();
select('tower');
click('pick');
click('approval');
await submit('only');
assert.equal(calls.length,1);
assert.match(q('.sb-toast').textContent,/No new job started/);
console.log('PASS dependent removal, approval with an existing draft, live progress, token history, approve only');
