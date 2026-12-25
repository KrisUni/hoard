// The editable sections are the paper. Keep their local coordinates and camera
// intact. Each lower hinge is the previous panel's transformed bottom edge.
export const SETTLE = 650;         // ms from the closed strip to the working view
export const RETURN_SPEED = 1.14;  // closing plays a little faster
const running = new WeakMap();
const unit = t => Math.max(0, Math.min(1,t));
const ease = t => { t=unit(t); return t*t*(3-2*t); };
const mix = (a,b,t) => a+(b-a)*t;
const px = n => n+'px';

export function foldPlan(heights, visibleBottom=Infinity) {
  const starts=[];
  let at=100, depth=0;
  const total=heights.reduce((s,n)=>s+n,0);
  for (const h of heights) {
    // Leaves beneath the window settle together. Keep the full sequence
    // when the user has chosen Fit all.
    const offscreen=depth>=visibleBottom;
    const span=offscreen ? 155 : heights.length===1 ? 600 : 344+100*Math.min(1.7,h*heights.length/total);
    depth+=h;
    starts.push({at,span});
    at+=offscreen ? 30 : span*.58;
  }
  const flat=Math.max(...starts.map(({at,span})=>at+span));
  return {starts,total,flat,duration:flat+65};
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
  return {planes,height:y,spread,land:ease((ms-plan.flat+200)/265)};
}

// Shading drawn once and stretched over a sheet. Chrome gives a board's sheets about 475 MB of its 655 MB for drawn
// layers when ten gates show at 33% zoom, and leaves sheets blank past that. A small canvas stays out of that budget.
// Keep it above 128 x 129 pixels, or Chrome may draw it into a layer the size of the sheet instead.
function drawnOnce(pixels, width, height, paint) {
  const canvas=document.createElement('canvas');
  [canvas.width,canvas.height]=pixels;
  const context=canvas.getContext('2d');
  if (!context) return canvas;
  context.scale(canvas.width/width,canvas.height/height);
  // The same line a CSS linear-gradient(angle) follows across the sheet.
  const wash=(degrees,...stops)=>{
    const angle=degrees*Math.PI/180, sin=Math.sin(angle), cos=Math.cos(angle);
    const reach=(Math.abs(width*sin)+Math.abs(height*cos))/2;
    const fill=context.createLinearGradient(width/2-sin*reach,height/2+cos*reach,width/2+sin*reach,height/2-cos*reach);
    for (const [at,color] of stops) fill.addColorStop(at,color);
    context.fillStyle=fill;
    context.fillRect(0,0,width,height);
  };
  paint(context,wash);
  return canvas;
}

function drawShade(width, height, strength, thinnest) {
  return drawnOnce([32,1024],width,height,(context,wash)=>{
    wash(160,[0,'rgb(2 8 6 / 0)'],[1,`rgb(2 8 6 / ${strength})`]);
    wash(180,[0,'rgb(239 227 194 / .95)'],[.05,'rgb(239 227 194 / 0)'],[.94,'rgb(14 13 10 / 0)'],[1,`rgb(14 13 10 / ${strength})`]);
    context.fillStyle='rgb(255 246 217 / .95)';
    context.fillRect(0,0,width,Math.max(3,thinnest));
    context.fillStyle='rgb(210 196 161 / .95)';
    const edge=Math.max(4,thinnest);
    context.fillRect(0,height-edge,width,edge);
  });
}

function drawGlint(width, height) {
  return drawnOnce([512,64],width,height,(context,wash)=>
    wash(112,[.26,'rgb(255 235 194 / 0)'],[.5,'rgb(255 235 194 / .28)'],[.82,'rgb(255 235 194 / 0)']));
}

export function coverPosition(host, id) {
  const tile=[...host.querySelectorAll('[data-map-board]')].find(el=>el.dataset.mapBoard===id);
  if (!tile) return;
  return {id, tile, bounds:tile.getBoundingClientRect(), map:tile.closest('.hm')};
}

export function finishFold(host) { running.get(host)?.finish(); }
export function isFolding(host) { return running.has(host); }
// Resolves when no fold is moving. Work that blocks the page waits for this.
export async function foldEnd(host) { while (running.has(host)) await running.get(host).ended; }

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
  const {width:w,height:h}=rect;
  const camera=world.style.transform;
  const [vx,vy,zoom]=world.dataset.camera.split(',').map(Number);
  const plan=foldPlan(heights,(h-vy)/zoom);
  const inverse=1/zoom;
  // Chrome never draws a sheet that is seen in perspective below its layout size. Far out, full-size sheets ran past its
  // memory limit and blinked. So each sheet is laid out at the size it lands on screen, and its transform makes up for it.
  const scale=Math.min(1,zoom);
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
  let raf, end, done=false;
  const state={id:cover.id,finish,fraction:initial,ended:new Promise(resolve=>{ end=resolve; })};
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
    section.style.setProperty('--sheet-scale',scale);
    section.style.setProperty('--sheet-height',px(heights[i]*scale));
    section.style.setProperty('--sheet-top',px(hinge*scale));
    section.style.setProperty('--sheet-left',px(left*scale));
    section.style.setProperty('--sheet-width',px((right-left)*scale));
  });
  // Each frame only changes the opacity and position of these, so no gate is repainted.
  const shading=sections.map((section,i)=>{
    const shadow=document.createElement('div'), light=document.createElement('div');
    shadow.className='sb-fold-shadow';
    light.className='sb-fold-light';
    const shade=drawShade(right-left,heights[i],i%2 ? .65 : .40,1/scale), glint=drawGlint(right-left,heights[i]);
    light.append(shade,glint);
    section.append(shadow,light);
    return {shadow,light,shade,glint};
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
    shading.forEach(({shadow,light})=>{ shadow.remove(); light.remove(); });
    world.classList.remove('is-flat');
    world.style.transform=camera;
    complete();
    end();
  }
  for (const type of ['pointerdown','wheel','keydown']) host.addEventListener(type,finish,true);
  window.addEventListener('resize',finish);

  const epoch=performance.now();
  function draw(now) {
    if (done) return;
    const ms=initial*plan.duration+(now-epoch)*(closing ? -RETURN_SPEED : 1);
    state.fraction=unit(ms/plan.duration);
    const {planes,height,spread,land}=sheetPose(plan,heights,ms);
    world.classList.toggle('is-flat',ms>=plan.flat);
    // One monotonic move from the closed strip to the saved working view.
    // Keep the first crease anchored even as the sheet grows past the window.
    const settle=ease(ms/Math.min(SETTLE,plan.flat));
    const k=mix(fit,zoom,settle);
    const cx=mix(titleX,vx+center*zoom,settle);
    const startY=titleY+bounds.height-2;
    const follow=vy < 0 ? ease(ms/plan.flat) : settle;
    const top=mix(startY,hinge*zoom,settle)+vy*follow;
    const mid=Math.min(h/(2*k),height/2);
    const tilt=Math.sin(spread*Math.PI)*-1.8;
    const focal=Math.max(3600,plan.total*k*6);
    world.style.transform='translate3d('+px(cx)+','+px(top+mid*k)+',0) perspective('+px(focal)+') '+
      'rotateZ('+tilt+'deg) scale3d('+k+','+k+','+k+') translate3d('+px(-center)+','+px(-hinge-mid)+',0)';
    planes.forEach(({x,y,z,offset,dy,dz,shear},i)=>{
      const section=sections[i];
      section.style.transform='matrix3d(1,0,0,0,'+[shear,dy,dz,0,0,-dz,dy,0,x,y-offset,z,1].join(',')+') '+
        'translateY('+px(hinge*(1/scale-1))+') scale('+1/scale+')';
      const {shadow,shade,glint}=shading[i], slope=Math.abs(dz);
      shadow.style.opacity=1-land;
      shade.style.opacity=slope;
      glint.style.opacity=Math.sin(slope*Math.PI);
      glint.style.transform='translateX('+(26-63*slope)+'%)';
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
