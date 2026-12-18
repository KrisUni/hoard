// Each phase is a separate leaf. Project its height onto the screen and
// carry its lower edge to the next hinge, even with uneven or collapsed rows.
const running = new WeakMap();

export function coverPosition(host, id) {
  const tile = [...host.querySelectorAll('[data-map-board]')].find(el => el.dataset.mapBoard === id);
  if (!tile) return;
  return {bounds:tile.getBoundingClientRect(), tile:tile.cloneNode(true)};
}

export function foldMap(host, cover, closing = false, outgoing) {
  running.get(host)?.();
  if (!cover || !host.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const area = host.getBoundingClientRect();
  const {bounds, tile} = cover;
  const canvas = outgoing?.node || host.querySelector('.sb-viewport');
  if (!canvas || !area.width || !area.height || !bounds?.width || !bounds.height) return;
  const layer = document.createElement('div');
  layer.className = 'sb-paper';
  layer.inert = true;
  layer.setAttribute('aria-hidden', 'true');
  Object.assign(layer.style, {left:area.left+'px', top:area.top+'px', width:area.width+'px', height:area.height+'px'});
  if (outgoing) {
    const rect = outgoing.bounds;
    const holder = document.createElement('div');
    holder.className = 'sb sb-fold-away';
    holder.inert = true;
    Object.assign(holder.style, {position:'absolute', left:(rect.left-area.left)+'px',
      top:(rect.top-area.top)+'px', width:rect.width+'px', height:rect.height+'px'});
    holder.append(canvas);
    layer.append(holder);
  }
  const paper = document.createElement('div');
  paper.className = 'sb hm sb-cover-ghost';
  Object.assign(paper.style, {left:(bounds.left-area.left)+'px', top:(bounds.top-area.top)+'px',
    width:bounds.width+'px', height:bounds.height+'px'});
  tile.removeAttribute('data-map-board');
  Object.assign(tile.style, {left:'0', top:'0', translate:'none'});
  paper.append(tile);
  layer.append(paper);
  document.body.append(layer);
  tile.style.transform = 'scale('+bounds.width/(tile.offsetWidth || bounds.width)+')';
  const rect = outgoing?.bounds || canvas.getBoundingClientRect();
  const duration = closing ? 520 : 690;
  const zoom = 1/(Number(canvas.style.getPropertyValue('--sb-chrome-scale')) || 1);
  // This is the exact screen-space offset of the dotted rule inside a section.
  const hinge = canvas.classList.contains('is-distant') ? 15 * Math.min(1, zoom * 4) : 18;
  const phases = [...canvas.querySelectorAll('[data-sb-section]')].map(node => ({
    node, top:parseFloat(node.style.top) || 0,
  }));
  const steps = 32;
  const timing = {duration, direction:closing ? 'reverse' : 'normal', fill:'both', easing:'ease-in-out'};
  const effects = [];
  const play = (node, frames) => effects.push(node.animate(frames, timing));
  const displacement = Array(steps+1).fill(0);
  phases.forEach(({node,top}, i) => {
    const height = (phases[i+1]?.top ?? top) - top;
    play(node, displacement.map((shift, j) => {
      const t = j/steps;
      const delay = .24 * i / Math.max(1, phases.length-1);
      const f = Math.max(0, Math.min(1, (t-delay)/.74));
      const angle = 87 * (1-f) * (i%2 ? -1 : 1);
      displacement[j] += height * (Math.cos(angle*Math.PI/180)-1);
      return {transformOrigin:'0 '+hinge/zoom+'px',
        transform:'translateY('+shift+'px) rotateX('+angle+'deg)',
        filter:'brightness('+(1-(1-f)*(i%2 ? .5 : .12))+')'};
    }));
  });
  const dx = bounds.left + bounds.width/2 - rect.left - rect.width/2;
  const dy = bounds.top - rect.top;
  play(canvas, [
    {transform:'translate('+dx+'px,'+dy+'px) scale('+bounds.width/rect.width+')', opacity:0, transformOrigin:'50% 0'},
    {transform:'translate(0,0) scale(1)', opacity:1, transformOrigin:'50% 0'},
  ]);
  play(paper, [{opacity:1, transform:'rotateX(0deg)'}, {opacity:0, transform:'rotateX(85deg)', offset:.56},
    {opacity:0, transform:'rotateX(85deg)'}]);
  for (const link of canvas.querySelectorAll('[data-cross-phase]')) play(link, [{opacity:0,offset:0},{opacity:0,offset:.85},{opacity:1}]);
  function clean() {
    for (const effect of effects) effect.cancel();
    layer.remove();
    running.delete(host);
    for (const type of ['pointerdown','wheel','keydown']) host.removeEventListener(type, clean, true);
  }
  running.set(host, clean);
  for (const type of ['pointerdown','wheel','keydown']) host.addEventListener(type, clean, true);
  effects.at(-1).onfinish = clean;
}
