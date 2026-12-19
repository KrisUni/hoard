// The editable sections are the paper. Keep their local coordinates and camera
// intact. Each lower hinge is the previous panel's transformed bottom edge.
const running = new WeakMap();
const unit = t => Math.max(0, Math.min(1,t));
const ease = t => { t=unit(t); return t*t*(3-2*t); };
const mix = (a,b,t) => a+(b-a)*t;
const px = n => n+'px';

export function foldPlan(heights) {
  const starts=[];
  let at=100;
  const total=heights.reduce((s,n)=>s+n,0);
  for (const h of heights) {
    const span=heights.length===1 ? 600 : 344+100*Math.min(1.7,h*heights.length/total);
    starts.push({at,span});
    at+=span*.58;
  }
  const last=starts.at(-1);
  const flat=last.at+last.span;
  return {starts,total,flat,duration:flat+525};
}

// Forward kinematics in board units. A little sideways travel gives the
// folded edges an uneven fan. Adjacent faces share both ends of a crease.
export function sheetPose(plan, heights, ms) {
  let x=0, y=0, z=0, offset=0;
  const spread=ease(ms/265);
  const planes=heights.map((height,i)=>{
    const {at,span}=plan.starts[i];
    const t=unit((ms-at)/span);
    const rest=(1-ease(t/.86));
    const bend=t>.86 ? .027*Math.sin((t-.86)/.14*Math.PI) : 0;
    const sign=i%2 ? -1 : 1;
    const closed=Math.acos(Math.min(.2, (1+spread*(5+i%3)*1.6)/plan.total));
    const angle=t===1 ? 0 : sign*(closed*rest-bend);
    const dy=Math.cos(angle), dz=Math.sin(angle);
    const dx=sign*Math.min(28,height*.075)*(1+.22*Math.sin(2*i+1))*rest;
    const pose={x,y,z,offset,height,dy,dz,shear:dx/height};
    x+=dx; y+=height*dy; z+=height*dz; offset+=height;
    return pose;
  });
  return {planes,height:y,spread,land:ease((ms-plan.flat+105)/(plan.duration-plan.flat+105))};
}

export function coverPosition(host, id) {
  const tile=[...host.querySelectorAll('[data-map-board]')].find(el=>el.dataset.mapBoard===id);
  if (!tile) return;
  return {id, tile, bounds:tile.getBoundingClientRect(), map:tile.closest('.hm')};
}

export function finishFold(host) { running.get(host)?.finish(); }
export function isFolding(host) { return running.has(host); }

export function foldMap(host, cover, closing=false) {
  const prior=running.get(host);
  prior?.finish();
  const canvas=host.querySelector('.sb-viewport');
  const world=canvas?.querySelector('.sb-world');
  const command=host.querySelector('.sb-command');
  const sections=[...(world?.querySelectorAll('[data-sb-section]') || [])];
  const rect=canvas?.getBoundingClientRect();
  const heights=sections.map(el=>Number(el.dataset.sheetHeight));
  function complete() {
    if (closing) {
      canvas?.remove();
      command?.remove();
      if (cover?.map && cover.map.parentNode!==host) host.append(cover.map);
    } else cover?.map?.remove();
  }
  if (!cover?.map || !rect?.width || !rect.height || !cover.bounds.width || !cover.bounds.height ||
      !sections.length || !heights.every(h=>h>0) || canvas.classList.contains('is-list') ||
      typeof requestAnimationFrame!=='function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    complete();
    return;
  }

  const {map,tile,bounds}=cover;
  const plan=foldPlan(heights);
  const {width:w,height:h}=rect;
  const camera=world.style.transform;
  const [vx,vy,zoom]=world.dataset.camera.split(',').map(Number);
  const inverse=1/zoom;
  const miniature=canvas.classList.contains('is-distant');
  const hinge=(miniature ? 15*Math.min(1,zoom*4) : 18)*inverse;
  const cards=[...world.querySelectorAll('[data-sb-card]')];
  const left=Math.min(-vx*inverse,...cards.map(el=>parseFloat(el.style.left)-28));
  const right=Math.max((w-vx)*inverse,...cards.map(el=>parseFloat(el.style.left)+parseFloat(el.style.width)+28));
  const center=(left+right)/2;
  const titleY=bounds.top-rect.top;
  const titleX=bounds.left-rect.left+bounds.width/2;
  const fit=bounds.width/(right-left);
  const mapScale=bounds.width/(tile.offsetWidth || 1080);
  const rows=[...map.querySelectorAll('[data-map-board]')];
  const selected=rows.indexOf(tile);
  const initial=prior?.id===cover.id ? prior.fraction : closing ? 1 : 0;
  let raf, done=false;
  const state={id:cover.id,finish,fraction:initial};
  running.set(host,state);

  // The actual project strip is the last flap. It remains in the overview
  // while the actual board opens under it. Neither surface is duplicated.
  map.classList.add('sb-moving-map');
  if (map.parentNode!==host) host.append(map);
  host.classList.add('sb-unfolding');
  tile.classList.add('sb-lid');
  const oldStyles=new Map([map,...rows,...sections].map(node=>[node,node.getAttribute('style')]));
  sections.forEach((section,i)=>{
    section.style.transformOrigin='0 '+px(hinge);
    section.style.setProperty('--sheet-height',px(heights[i]));
    section.style.setProperty('--sheet-top',px(hinge));
    section.style.setProperty('--sheet-left',px(left));
    section.style.setProperty('--sheet-width',px(right-left));
  });

  function finish(event) {
    if (!closing && event?.key==='Escape') return;
    if (done) return;
    done=true;
    cancelAnimationFrame(raf);
    running.delete(host);
    for (const type of ['pointerdown','wheel','keydown']) host.removeEventListener(type,finish,true);
    window.removeEventListener('resize',finish);
    host.classList.remove('sb-unfolding');
    host.style.removeProperty('--sb-tools-shift');
    map.classList.remove('sb-moving-map');
    tile.classList.remove('sb-lid');
    for (const [node,style] of oldStyles) {
      if (style===null) node.removeAttribute('style');
      else node.setAttribute('style',style);
    }
    world.classList.remove('is-flat');
    world.style.transform=camera;
    complete();
  }
  for (const type of ['pointerdown','wheel','keydown']) host.addEventListener(type,finish,true);
  window.addEventListener('resize',finish);

  const epoch=performance.now();
  function draw(now) {
    if (done) return;
    const ms=initial*plan.duration+(now-epoch)*(closing ? -1.14 : 1);
    state.fraction=unit(ms/plan.duration);
    const {planes,height,spread,land}=sheetPose(plan,heights,ms);
    world.classList.toggle('is-flat',ms>=plan.flat);
    const lift=ease(ms/365);
    // Keep the entire growing sheet in frame, then continue the same
    // transform to the exact saved pan and zoom. At rest it is T(v) S(z).
    // Blend width and height limits smoothly as a panel drops into view.
    const full=1/Math.pow(Math.pow((right-left)/(w*.90),8)+Math.pow(height/(h*.89),8),1/8);
    const k=mix(mix(fit,full,lift),zoom,land);
    const cx=mix(mix(titleX,w/2,lift),vx+center*zoom,land);
    const startY=titleY+bounds.height-2;
    const top=mix(mix(startY,Math.min(h*.185,(h-height*full)/2),lift),vy+hinge*zoom,land);
    const mid=height/2;
    const tilt=(Math.sin(spread*Math.PI)*-2.7+Math.sin(unit(ms/plan.flat)*Math.PI)*1.6)*(1-land);
    const focal=Math.max(3600,plan.total*k*6);
    world.style.transform='translate3d('+px(cx)+','+px(top+mid*k)+',0) perspective('+px(focal)+') '+
      'rotateZ('+tilt+'deg) scale3d('+k+','+k+','+k+') translate3d('+px(-center)+','+px(-hinge-mid)+',0)';
    planes.forEach(({x,y,z,offset,dy,dz,shear},i)=>{
      const section=sections[i];
      section.style.transform='matrix3d(1,0,0,0,'+[shear,dy,dz,0,0,-dz,dy,0,x,y-offset,z,1].join(',')+')';
      section.style.setProperty('--shade',String(Math.abs(dz)*(dz<0 ? .65 : .40)));
      section.style.setProperty('--rim',String(Math.abs(dz)*.95));
      section.style.setProperty('--glint',String(Math.sin(Math.abs(dz)*Math.PI)*.28));
      section.style.setProperty('--sweep', (13+63*(1-Math.abs(dz)))+'%');
      section.style.setProperty('--paper-shadow',String((1-land)*.45));
    });

    const exit=ease(ms/345);
    rows.forEach((row,i)=>{
      if (row!==tile) row.style.transform='translateY('+px((i<selected?-1:1)*exit*(h+260)/mapScale)+')';
    });
    map.style.setProperty('--map-shift',px(exit*(h+210)));
    tile.style.transform='translate('+px((cx-titleX)/mapScale)+','+px((top-startY)/mapScale)+') '+
      'perspective(1050px) rotateX('+(-90*exit)+'deg) scaleX('+mix(1,k/fit,exit)+')';
    tile.style.visibility=exit===1?'hidden':'visible';
    host.style.setProperty('--sb-tools-shift',px((1-land)*105));
    if (closing ? ms<=0 : ms>=plan.duration) finish();
    else raf=requestAnimationFrame(draw);
  }
  draw(epoch);
}
