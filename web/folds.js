// A row is the closed end of one sheet. Only already-open stages can appear
// as leaves. Playback uses the same timeline in both directions.
const running = new WeakMap();
const unit = n => Math.max(0, Math.min(1, n));
const ease = t => t*t*(3-2*t);
const mix = (a,b,t) => a+(b-a)*t;

export function foldPlan(count) {
  const lift = 265;
  const beat = count === 1 ? 385 : 236;
  const settle = lift + beat*count + 115;
  return {lift, beat, settle, duration:settle+365};
}

export function sheetMotion(plan, ms, i) {
  // Start the next leaf only after its neighbour lands. The last few degrees
  // spring back slightly before the next crease moves.
  const t = unit((ms-plan.lift-i*plan.beat)/plan.beat);
  const angle = t < .85 ? 180*(1-ease(t/.85)) : 3.5*Math.sin(Math.PI*(t-.85)/.15);
  return {visible:t>0, angle:t===1 ? 0 : angle,
    lift:ease(unit(ms/plan.lift)), zoom:ease(unit((ms-plan.settle)/(plan.duration-plan.settle)))};
}

export function coverPosition(host, id) {
  const tile = [...host.querySelectorAll('[data-map-board]')].find(el => el.dataset.mapBoard === id);
  if (!tile) return;
  return {id, bounds:tile.getBoundingClientRect(), tile:tile.cloneNode(true), map:host.querySelector('.hm')};
}

function element(parent, name) {
  const node=document.createElement('div');
  node.className=name;
  parent.append(node);
  return node;
}

function makeLeaf(deck, section, row, width, height, index) {
  const hinge=element(deck,'sb-hinge');
  hinge.style.top = (row+index*height)+'px';
  hinge.style.height = height+'px';
  const leaf=element(hinge,'sb-leaf');
  const face=element(leaf,'sb-leaf-face');
  const back=element(leaf,'sb-leaf-back');
  const number=element(face,'sb-leaf-label');
  number.textContent=String(index+1).padStart(2,'0')+'   '+section.getAttribute('aria-label');
  const content=section.querySelector('.sb-phase-content');
  const cards=[...(content?.querySelectorAll('[data-sb-card]') || [])];
  if (cards.length) {
    // Scale a copy of the actual card placements into this leaf. Never move
    // the live canvas, change the saved camera, or load a locked stage.
    const boxes=cards.map(card=>({
      x:parseFloat(card.style.left)||0, y:parseFloat(card.style.top)||0,
      w:parseFloat(card.style.width)||260,
      h:parseFloat(card.style.height)|| (parseFloat(card.querySelector('.sb-preview')?.style.height)||155)+62,
    }));
    const x=Math.min(...boxes.map(b=>b.x)), y=Math.min(...boxes.map(b=>b.y));
    const w=Math.max(...boxes.map(b=>b.x+b.w))-x, h=Math.max(...boxes.map(b=>b.y+b.h))-y;
    const scale=Math.min(width*.52/w,height*.82/h);
    const art=content.cloneNode(true);
    art.style.left=(width*.54-(x+w/2)*scale)+'px';
    art.style.top=(height*.5-(y+h/2)*scale)+'px';
    art.style.transformOrigin='0 0';
    art.style.transform='scale('+scale+')';
    face.append(art);
  }
  const status=element(face,'sb-leaf-status');
  status.textContent=section.querySelector('.sb-step-status')?.textContent ||
    section.querySelector('.sb-stat')?.textContent || '';
  const shade=element(face,'sb-leaf-shade');
  return {hinge, leaf, shade, back};
}

export function foldMap(host, cover, closing=false, outgoing) {
  const prior=running.get(host);
  prior?.clean();
  if (!cover || typeof requestAnimationFrame!=='function' ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const area=host.getBoundingClientRect();
  const canvas=outgoing?.node || host.querySelector('.sb-viewport');
  const {bounds,tile,map}=cover;
  const stages=[...(canvas?.querySelectorAll('[data-sb-section]') || [])];
  if (!map || !stages.length || !area.width || !area.height || !bounds.width || !bounds.height) return;

  const plan=foldPlan(stages.length);
  const width=Math.min(area.width*.88,1240);
  const row=width*bounds.height/bounds.width;
  const height=Math.min(width*.133,(area.height*.92-row)/stages.length);
  if (height<10) return;
  const left=(area.width-width)/2;
  const top=(area.height-row-stages.length*height)/2;
  const layer=element(document.body,'sb sb-paper');
  layer.inert=true;
  layer.setAttribute('aria-hidden','true');
  Object.assign(layer.style,{left:area.left+'px', top:area.top+'px', width:area.width+'px', height:area.height+'px'});
  // On exit the overview is already underneath. Keep the outgoing viewport
  // in the transition until the sheet has pulled back from its saved zoom.
  if (outgoing) {
    const rect=outgoing.bounds;
    const holder=element(layer,'sb sb-fold-away');
    Object.assign(holder.style,{left:(rect.left-area.left)+'px',top:(rect.top-area.top)+'px',
      width:rect.width+'px',height:rect.height+'px'});
    holder.append(canvas);
  }
  const scene=element(layer,'sb-fold-scene');
  const background=map.cloneNode(true);
  for (const node of background.querySelectorAll('[data-map-board]')) {
    if (node.dataset.mapBoard===cover.id) node.style.visibility='hidden';
    node.removeAttribute('data-map-board');
  }
  scene.append(background);
  const deck=element(scene,'sb-deck');
  Object.assign(deck.style,{left:left+'px',top:top+'px',width:width+'px',height:row+'px'});
  const header=element(deck,'hm sb-cover-ghost');
  tile.removeAttribute('data-map-board');
  Object.assign(tile.style,{left:'0',top:'0'});
  header.append(tile);
  tile.style.transform='scale('+width/(tile.offsetWidth || 1080)+')';
  const leaves=stages.map((node,i)=>makeLeaf(deck,node,row,width,height,i));
  const active=Math.max(0,stages.findIndex(node=>node.classList.contains('is-active')));
  const targetY=row+height*(active+.5);
  const offsetX=bounds.left-area.left-left;
  const offsetY=bounds.top-area.top-top;
  const scale=bounds.width/width;
  let raf;
  function clean() {
    cancelAnimationFrame(raf);
    layer.remove();
    running.delete(host);
    for (const type of ['pointerdown','wheel','keydown']) host.removeEventListener(type,clean,true);
    window.removeEventListener('resize',clean);
  }
  const state={clean,id:cover.id,progress:closing ? 1 : 0};
  if (prior?.id===cover.id) state.progress=prior.progress;
  const start=state.progress*plan.duration;
  running.set(host,state);
  // A new interaction always wins over a decorative transition.
  for (const type of ['pointerdown','wheel','keydown']) host.addEventListener(type,clean,true);
  window.addEventListener('resize',clean);
  let epoch;
  function draw(now) {
    epoch ??= now;
    const time=start+(closing ? -1.12 : 1)*(now-epoch);
    state.progress=unit(time/plan.duration);
    const {lift,zoom}=sheetMotion(plan,time,0);
    background.style.opacity=String(1-lift);
    scene.style.opacity=String(1-ease(unit((zoom-.28)/.72)));
    if (closing) layer.style.opacity=String(unit(state.progress*10));
    const x=mix(offsetX,0,lift)-width*.5*zoom;
    const y=mix(offsetY,0,lift)+(area.height*.44-top-2*targetY)*zoom;
    deck.style.transform='translate('+x+'px,'+y+'px) scale('+(mix(scale,1,lift)+zoom)+')';
    leaves.forEach(({hinge,leaf,shade,back},i)=>{
      const {visible,angle}=sheetMotion(plan,time,i);
      hinge.style.visibility=visible?'visible':'hidden';
      leaf.style.transform='rotateX('+angle+'deg)';
      back.style.opacity=String(ease(unit((180-angle)/48)));
      shade.style.opacity=String(.72*Math.sin(Math.PI*angle/180));
    });
    if (closing ? time<=0 : time>=plan.duration) clean();
    else raf=requestAnimationFrame(draw);
  }
  draw(performance.now());
}
