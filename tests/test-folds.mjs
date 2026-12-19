import assert from 'node:assert/strict';
import {coverPosition,foldMap,foldPlan,sheetMotion} from '../web/folds.js';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const {window,document} = parseHTML('<html><body><main></main></body></html>');
Object.assign(globalThis,{window,document});
let reduced=false, frame, time=0;
window.matchMedia=()=>({matches:reduced});
globalThis.requestAnimationFrame=fn=>{ frame=fn; return 1; };
globalThis.cancelAnimationFrame=()=>{ frame=null; };
Object.defineProperty(globalThis,'performance',{value:{now:()=>time}});
const host=document.querySelector('main');
const rect={top:100,left:0,width:1200,height:720,bottom:820};
host.getBoundingClientRect=()=>rect;
const ids=['concept','whitebox','build','surface','game','review'];
function project(){
  host.innerHTML='<section class="hm"><button data-map-board="sample">East approach</button></section>';
  host.querySelector('button').getBoundingClientRect=()=>({top:240,left:60,width:1080,height:116});
  return coverPosition(host,'sample');
}
const cover=project();
host.innerHTML='<div class="sb-viewport">'+ids.map(name=>'<section aria-label="'+name+'" data-sb-section="'+name+'"><div class="sb-divider"></div></section>').join('')+'</div>';
const outgoing={node:host.querySelector('.sb-viewport'),bounds:rect};
const plan=foldPlan(ids.length);
const leaves=()=>[...document.querySelectorAll('.sb-hinge')];
const count=()=>leaves().filter(el=>el.style.visibility==='visible').length;
const tick=t=>{time=t;frame(t);};
foldMap(host,cover);
assert.equal(leaves().length,6);
assert.equal(count(),0);
for(let i=0;i<ids.length;i++){
  const t=plan.lift+(i+.425)*plan.beat;
  tick(t);
  assert.equal(count(),i+1);
  assert.ok(Math.abs(sheetMotion(plan,t,i).angle-90)<.0001);
  assert.ok(leaves().slice(0,i).every(el=>el.querySelector('.sb-leaf').style.transform==='rotateX(0deg)'));
}
tick(plan.settle);
assert.equal(count(),6);
tick(plan.duration);
assert.equal(document.querySelector('.sb-paper'),null);
const destination=project();
foldMap(host,destination,true,outgoing);
assert.equal(count(),6);
assert.ok(document.querySelector('.sb-paper').inert);
for(let i=5;i>=0;i--){
  const t=plan.lift+(i-.04)*plan.beat;
  tick(plan.duration+(plan.duration-t)/1.12);
  assert.equal(count(),i);
}
tick(3*plan.duration);
assert.equal(document.querySelector('.sb-paper'),null);
host.replaceChildren(outgoing.node);
foldMap(host,destination);
tick(time+620);
assert.equal(count(),2);
host.dispatchEvent(new window.Event('wheel'));
assert.equal(document.querySelector('.sb-paper'),null);
reduced=true;
foldMap(host,destination);
assert.equal(document.querySelector('.sb-paper'),null);
console.log('PASS sequential 180-degree hinges, reverse stack, interrupted motion and reduced motion');
