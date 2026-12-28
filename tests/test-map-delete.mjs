// Swipe a storyboard left on the map to delete it. Undo restores it, and work that would break refuses or asks first.
import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
import {withGates} from './with-gates.mjs';
const {window,document}=parseHTML('<html><body><main></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
window.matchMedia=()=>({matches:true});
globalThis.CSS={escape:s=>s}; globalThis.requestAnimationFrame=f=>setTimeout(f,1); globalThis.cancelAnimationFrame=clearTimeout;
globalThis.FormData=class{};
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 650}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:650});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};
const dispatch=(el,type,props={})=>el.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),props));

const board=(id,extra={})=>withGates({boards:[{id,title:id,recipe:'concept',stage:'concept',brief:'',
  frames:{concept:{cards:[],pick:null,evidence:{},approvals:[],approvalId:null}},...extra}]}).boards[0];
let locked=false;
let state={revision:1,data:{activeBoard:'east',boards:[board('east'),board('west'),
  board('child',{parent:{boardId:'west',stage:'concept',cardId:'c',revisionId:'r',snapshot:{id:'r'}}})]}};
globalThis.fetch=async(path,opt={})=>{
  let data={};
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){
      const body=JSON.parse(opt.body);
      if(locked&&!body.data.boards.some(b=>b.id==='east')) return {ok:false,status:423,json:async()=>({error:'Tower is locked.'})};
      state={revision:state.revision+1,data:body.data};
    }
    data=state;
  } else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else if(path==='/api/jobs') data={jobs:[{id:'j',status:'working',board:'busy',stage:'concept'}]};
  return {ok:true,json:async()=>structuredClone(data)};
};
const root=document.querySelector('main');
const wait=(ms=250)=>new Promise(r=>setTimeout(r,ms));
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const cover=id=>q(`[data-map-board="${id}"]`);
const ids=()=>state.data.boards.map(b=>b.id);
const zoom=()=>Number.parseFloat(q('.hm-world').style.transform.match(/scale\((.+)\)/)[1]);
// dx and dy are in map units, so the thresholds do not depend on the zoom.
const swipe=(id,dx,dy=0,release='pointerup')=>{
  const z=zoom(), at=(x,y)=>({pointerId:1,button:0,clientX:600+x*z,clientY:300+y*z});
  dispatch(cover(id),'pointerdown',at(0,0));
  dispatch(q('.hm-viewport'),'pointermove',at(dx,dy));
  dispatch(q('.hm-viewport'),release,at(dx,dy));
  dispatch(q('.hm-viewport'),'click',{detail:1});  // the click a browser sends after a drag
};
const isOpen=()=>q('.hm-delete').classList.contains('is-open');
await mountStoryboard(root);
await wait(20);

// A short swipe shows Delete. A small one, a cancelled one and a tap on the open storyboard close it again.
swipe('east',-200);
assert.ok(isOpen()); assert.equal(cover('east').style.left,'-170px');
assert.equal(q('.hm-delete').getAttribute('aria-label'),'Delete east');
dispatch(cover('east'),'pointerdown',{pointerId:1,button:0,clientX:9,clientY:9});
dispatch(q('.hm-viewport'),'pointerup',{pointerId:1,button:0,clientX:9,clientY:9});
dispatch(cover('east'),'click',{detail:1});
assert.ok(!isOpen()); assert.ok(q('.hm'),'the tap did not open the storyboard');
swipe('east',-40); assert.ok(!isOpen());
swipe('east',-900,0,'pointercancel'); assert.ok(!isOpen());
swipe('east',200); assert.ok(!isOpen(),'swiping right does nothing');
// A mostly vertical drag still reorders.
swipe('east',-60,180); assert.ok(!isOpen()); assert.equal(cover('west').style.top,'0px');
await wait();
assert.deepEqual(ids(),['east','west','child']);

// Delete removes it, and Undo brings it back.
swipe('east',-200);
q('.hm-delete').click();
await wait();
assert.deepEqual(ids(),['west','child']); assert.equal(state.data.activeBoard,'west');
assert.ok(q('.hm'),'the map stays open');
q('.sb-toast [data-sb-action=undo]').click();
await wait();
assert.deepEqual(ids(),['east','west','child']); assert.equal(state.data.activeBoard,'east');
// The keyboard reaches the same button.
dispatch(cover('east'),'keydown',{key:'Delete'}); assert.ok(isOpen());
dispatch(cover('east'),'keydown',{key:'Escape'}); assert.ok(!isOpen());

// A storyboard others were made from asks first.
swipe('west',-900);
assert.match(q('dialog').textContent,/Delete west\?.*child/s);
assert.equal(root.querySelectorAll('[data-map-board]').length,3);
dispatch(q('dialog form'),'submit');
await wait();
assert.deepEqual(ids(),['east','child']);

// A locked asset is refused by the server, so the storyboard comes back.
locked=true;
swipe('east',-900);
await wait(400);
assert.deepEqual(ids(),['east','child']); assert.ok(cover('east'));
assert.match(q('.sb-toast').textContent,/Tower is locked/);
locked=false;

// A full swipe deletes without the button. The last storyboard stays.
swipe('east',-900);
await wait();
assert.deepEqual(ids(),['child']);
swipe('child',-900);
await wait();
assert.deepEqual(ids(),['child']); assert.match(q('.sb-toast').textContent,/Keep at least one storyboard/);

// So does one with a running job.
const running=document.createElement('main'); document.body.append(running);
state.data.boards.push(board('busy',{frames:{concept:{cards:[],pick:null,evidence:{},approvals:[],approvalId:null,run:{job:'j'}}}}));
root.remove();
await mountStoryboard(running); await wait(20);
dispatch(running.querySelector('[data-map-board=busy]'),'keydown',{key:'Delete'});
running.querySelector('.hm-delete').click();
assert.match(running.querySelector('.sb-toast').textContent,/A job is running/);
assert.ok(ids().includes('busy'));
console.log('PASS swipe to delete, reorder, undo, keyboard, linked storyboards, locked assets, last storyboard and running jobs');
process.exit(0);
