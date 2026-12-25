import assert from 'node:assert/strict';
import {coverPosition,foldMap,foldPlan,sheetPose,isFolding} from '../web/folds.js';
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
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} vs ${b}`);
const heights=[528,72,962,378,670,441];
const plan=foldPlan(heights,(rect.height+160)/.8);
for(const sizes of [heights,[72],[420,2099,72],[528,511,764,479,663,514]]) {
  const timeline=foldPlan(sizes);
  for(let t=0;t<=timeline.duration;t+=13){
    const pose=sheetPose(timeline,sizes,t);
    for(const [i,p] of pose.planes.entries()){
      const next=pose.planes[i+1];
      near(p.dy*p.dy+p.dz*p.dz,1);
      if(next){
        near(p.x+p.shear*p.height,next.x);
        near(p.y+p.dy*p.height,next.y);
        near(p.z+p.dz*p.height,next.z);
      }else near(p.y+p.dy*p.height,pose.height);
    }
  }
  const end=sheetPose(timeline,sizes,timeline.duration);
  near(end.height,timeline.total);
  end.planes.forEach(p=>{near(p.y,p.offset);near(p.x,0);near(p.z,0);near(p.dy,1);near(p.shear,0);});
}
function project(){
  const mount=document.createElement('div');
  mount.innerHTML='<section class="hm"><button data-map-board="sample">East approach</button></section>';
  mount.querySelector('button').getBoundingClientRect=()=>({top:240,left:60,width:1080,height:116});
  return coverPosition(mount,'sample');
}
const camera='translate(125px, -160px) scale(0.8)';
function board() {
  let top=0;
  host.innerHTML='<header class="sb-command"></header><div class="sb-viewport"><div class="sb-world" data-camera="125,-160,0.8">'+heights.map((height,i)=>{
    const start=top;
    top+=height;
    return `<section class="sb-work" style="top:${start}px" data-sheet-height="${height}" data-sb-section="${i}"><div class="sb-divider"></div><div class="sb-phase-content"><article data-sb-card="${i}" style="top:0;left:-42px;width:300px">Editable</article></div></section>`;
  }).join('')+'</div></div>';
  host.querySelector('.sb-viewport').getBoundingClientRect=()=>rect;
  host.querySelector('.sb-world').style.transform=camera;
}
const matrix=node=>node.style.transform.match(/^matrix3d\(([^)]*)\)/)[1].split(',').map(Number);
const tick=t=>{time=t;frame(t);};
board();
const world=host.querySelector('.sb-world');
const originals=[...world.querySelectorAll('[data-sb-card]')];
const check=()=>{
  assert.equal(host.querySelector('.sb-world'),world);
  assert.equal(host.querySelectorAll('[data-sb-card]').length,originals.length);
  originals.forEach((card,i)=>assert.equal(host.querySelector('[data-sb-card="'+i+'"]'),card));
  for (const node of [world,world.parentNode,...world.querySelectorAll('.sb-work')]) assert.ok(!node.style.opacity);
};
// Changing anything but opacity and transform repaints every gate on every frame, which made the fold flicker.
const painted=()=>[...world.querySelectorAll('.sb-work, .sb-work div, .sb-work canvas')].map(node=>
  (node.getAttribute('style')||'').replace(/(^|;)\s*(opacity|transform):[^;]*/g,''));
foldMap(host,project());
assert.ok(isFolding(host));
const poses=[];
let lastScale=0;
const drawnOnce=painted();
assert.equal(world.querySelectorAll('.sb-fold-light').length,heights.length);
for (const t of [50,400,900,plan.flat,plan.duration-1]){
  tick(t);
  check();
  assert.deepEqual(painted(),drawnOnce);
  assert.match(world.style.transform,/perspective/);
  const scale=Number(world.style.transform.match(/scale3d\(([^,]+)/)[1]);
  assert.ok(scale>=lastScale && scale<=.800001, 'No zoom-out or overshoot');
  lastScale=scale;
  const items=[...world.querySelectorAll('.sb-work')];
  const matrices=items.map(matrix);
  for(const [i,node] of items.entries()){
    assert.equal(node.style.transformOrigin,'0 22.5px');
    // Laid out at its size on screen, and scaled back up. A full-size sheet runs past Chrome's memory limit and blinks.
    near(parseFloat(node.style.getPropertyValue('--sheet-height')),heights[i]*.8);
    assert.ok(node.style.transform.endsWith(' translateY(5.625px) scale(1.25)'));
    if(i===items.length-1)break;
    const m=matrices[i],n=matrices[i+1];
    near(m[12]+heights[i]*m[4],n[12]);
    near(m[13]+heights[i]*(m[5]-1),n[13]);
    near(m[14]+heights[i]*m[6],n[14]);
  }
  poses.push([t,matrices]);
}
tick(plan.duration);
check();
assert.equal(world.querySelector('[class*="sb-fold-"]'),null);
assert.equal(world.style.transform,camera);
assert.ok(!isFolding(host));
assert.ok(!host.querySelector('.hm'));
originals[0].textContent='Edited in place';
const slot=project();
foldMap(host,slot,true);
for(const [t,expected] of poses.reverse()){
  tick(plan.duration+(plan.duration-t)/1.14);
  check();
  assert.equal(originals[0].textContent,'Edited in place');
  [...world.querySelectorAll('.sb-work')].forEach((el,i)=>{
    matrix(el).forEach((n,j)=>near(n,expected[i][j]));
  });
}
tick(3*plan.duration);
assert.equal(host.querySelector('.sb-world'),null);
assert.equal(host.querySelector('.hm'),slot.map);
assert.equal(slot.tile.style.transform||'','');
board();
foldMap(host,project());
tick(time+620);
const before=host.querySelector('.sb-world').style.transform;
foldMap(host,project(),true);
assert.equal(host.querySelector('.sb-world').style.transform,before);
tick(time+800);
assert.equal(host.querySelector('.sb-world'),null);
board();
foldMap(host,project());
host.dispatchEvent(new window.Event('wheel'));
assert.ok(!isFolding(host));
assert.equal(host.querySelector('.sb-world').style.transform,camera);
reduced=true;
foldMap(host,project());
assert.ok(!isFolding(host));
foldMap(host,project(),true);
assert.ok(host.querySelector('.hm'));
assert.ok(!host.querySelector('.sb-viewport'));
console.log('PASS live node identity, unequal hinge joins, saved camera, reverse frames, interruptions and reduced motion');
