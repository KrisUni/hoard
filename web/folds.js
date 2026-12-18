// The map cover opens like an accordion. Each strip shares its neighbour's
// projected edge, so the art stays continuous while the creases straighten.
const running = new WeakMap();

export function coverPosition(host, id) {
  const tile = [...host.querySelectorAll('[data-map-board]')].find(el => el.dataset.mapBoard === id);
  if (!tile) return;
  const art = tile.querySelector('.hm-cover-art') || tile;
  const bounds = art.getBoundingClientRect();
  const image = art.querySelector('img')?.getAttribute('src');
  return {bounds, image};
}

export function foldMap(host, cover, closing = false, outgoing) {
  running.get(host)?.();
  if (!cover || !host.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const area = host.getBoundingClientRect();
  const {bounds, image} = cover;
  if (!area.width || !area.height || !bounds?.width || !bounds.height) return;
  const duration = closing ? 395 : 515;
  const layer = document.createElement('div');
  layer.className = 'sb-paper';
  layer.setAttribute('aria-hidden', 'true');
  Object.assign(layer.style, {left:area.left+'px', top:area.top+'px', width:area.width+'px', height:area.height+'px'});
  // Reuse the outgoing canvas for the closing motion. Removing the old DOM
  // immediately is important for hit testing, so its temporary parent is inert.
  if (outgoing) {
    const {node, bounds: rect} = outgoing;
    const holder = document.createElement('div');
    holder.className = 'sb sb-fold-away';
    holder.inert = true;
    Object.assign(holder.style, {position:'absolute', left:(rect.left-area.left)+'px',
      top:(rect.top-area.top)+'px', width:rect.width+'px', height:rect.height+'px'});
    holder.append(node);
    layer.append(holder);
  }
  const leaves = Array.from({length:4}, (_, i) => {
    const leaf = document.createElement('div');
    leaf.className = 'sb-paper-leaf';
    if (image) {
      const photo = document.createElement('img');
      photo.src = image;
      photo.alt = '';
      photo.style.top = -100 * i + '%';
      leaf.append(photo);
    }
    const shade = document.createElement('div');
    leaf.append(shade);
    layer.append(leaf);
    return {leaf, shade};
  });
  document.body.append(layer);
  const phases = [...(outgoing?.node || host).querySelectorAll('[data-sb-section]')];
  const animations = [];
  if (outgoing) animations.push(outgoing.node.animate([{opacity:1}, {opacity:0}], {
    duration:duration*.75, fill:'both', easing:'ease-in',
  }));
  // Phase origins sit on the actual divider, including when a phase is collapsed.
  const visible = phases.filter(node => {
    const rect = node.querySelector('.sb-divider')?.getBoundingClientRect();
    return rect && (rect.top >= area.top && rect.top < area.bottom || node.classList.contains('is-active'));
  });
  visible.forEach((phase, i) => {
    const timing = {duration:duration*.68, delay:duration*(closing ? .02 : .12)
      + (closing ? visible.length-i-1 : i)*16, fill:'backwards', easing:'cubic-bezier(.15,.55,.35,1)'};
    animations.push(phase.animate([
      {transform:'perspective(2200px) rotateX('+(i%2 ? -53 : 53)+'deg)', opacity:.12},
      {transform:'perspective(2200px) rotateX(0deg)', opacity:1},
    ], {...timing, direction:closing ? 'reverse' : 'normal'}));
  });
  const surface = host.animate(closing ? [{opacity:.28,transform:'scale(1.05)'},{opacity:1,transform:'scale(1)'}]
    : [{opacity:.08,transform:'scale(.955)'},{opacity:1,transform:'scale(1)'}],
    {duration, easing:'cubic-bezier(.22,.62,.23,1)'});
  let raf;
  function clean() {
    cancelAnimationFrame(raf);
    surface.cancel();
    for (const effect of animations) effect.cancel();
    layer.remove();
    running.delete(host);
  }
  running.set(host, clean);
  const start = performance.now();
  function animate(now) {
    const time = Math.min(1, Math.max(0, (now-start)/duration));
    const t = closing ? 1-time : time;
    const p = t*t*(3-2*t);
    const mix = (a,b) => a+(b-a)*p;
    const width = mix(bounds.width,area.width);
    const height = mix(bounds.height,area.height);
    const left = mix(bounds.left-area.left,0);
    const top = mix(bounds.top-area.top,0);
    const edge = Math.sin(Math.PI * p) * .043 * width;
    const opacity = String(Math.min(1, (1-p)*1.75));
    leaves.forEach(({leaf,shade}, i) => {
      const upper = i%2 ? edge : 0;
      const lower = i%2 ? 0 : edge;
      Object.assign(leaf.style, {opacity, left:left+'px', top:(top+i*height/4)+'px', width:width+'px', height:(height/4+.5)+'px',
        clipPath:'polygon('+upper+'px 0, '+(width-upper)+'px 0, '+(width-lower)+'px 100%, '+lower+'px 100%)'});
      shade.style.opacity = String((1-p) * (i%2 ? .72 : .34));
    });
    if (time < 1) raf = requestAnimationFrame(animate);
    else clean();
  }
  animate(start);
}
