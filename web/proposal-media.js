import { esc, icon } from './board-elements.js';

export const video = url => /\.(webm|mp4)$/i.test(url);
export const model = url => /\.glb$/i.test(url);
export const image = url => url && !model(url) && !video(url);
export const source = (g, file) => !file ? '' : /^\/drafts\/[a-f0-9]{64}\.\w+$/.test(file) ? file :
  '/proposal/' + encodeURIComponent(g.name) + '/' + encodeURIComponent(file);
export const thumb = url => /\.(png|jpe?g)$/i.test(url) ? url + '?s=960' : url;
const $ = id => document.getElementById(id);

export function viewLabel(c, view) {
  if (c.state!=='applied' || !c.images.length) return '';
  if (!c.report?.images?.length) return 'Proposal · No result capture';
  return c.report.images.includes(c.images[view]) ? 'Applied result' : 'Original proposal';
}

export function tile(g, c, view) {
  const url = source(g, c.images[view]), before = source(g, g.before);
  const wipe = view === 0 && image(url) && image(before);
  const content = video(url) ? `<video controls preload="metadata" playsinline src="${esc(url)}"></video>` :
    model(url) ? `<div class="pc-paper">${icon('cube', 36)} Inspect 3D model</div>` :
    url ? `<img draggable="false" loading="lazy" src="${esc(thumb(url))}" alt="${esc(c.title)}">` :
    `<div class="pc-paper">${esc(c.note || c.title)}</div>`;
  const label=viewLabel(c,view);
  return content + (label?`<span class="pc-media-label">${label}</span>`:'') + (wipe ? `<button data-do="wipe" class="pc-wipe">${icon('compare')} Before</button>` :
    video(url) ? `<button data-do="review" class="pc-expand">${icon('expand')} Open</button>` : '') +
    (c.images.length > 1 ? `<button data-do="prev" class="pc-prev" aria-label="Previous view">‹</button>
    <button data-do="nextView" class="pc-next" aria-label="Next view">${view+1}/${c.images.length} ›</button>` : '');
}

export function wipe(host, g) {
  if (host.querySelector('input')) {
    host.querySelectorAll('input,.pc-before').forEach(el => el.remove());
    return;
  }
  host.insertAdjacentHTML('beforeend', `<img class="pc-before" draggable="false" alt="Before" src="${esc(thumb(source(g,g.before)))}">
    <input type="range" min="0" max="100" value="50" aria-label="Drag to compare with the current scene">`);
  const slider = host.querySelector('input');
  slider.oninput = () => { host.querySelector('.pc-before').style.clipPath = `inset(0 ${100-slider.value}% 0 0)`; };
  slider.oninput();
}

// The layer follows the actual image bounds, excluding any letterboxing.
export function drawPins(layer,pins,onSeek) {
  layer.replaceChildren(...pins.map((item,index)=>{
    const dot=document.createElement('button');
    dot.className='pc-pin'+(item.draft?' pc-draft-pin':'');
    dot.textContent=item.number ?? index+1;
    dot.title=item.note || 'Pin '+dot.textContent;
    dot.setAttribute('aria-label',(item.draft?'Edit pin ':'Pin ')+dot.textContent);
    dot.style.left=item.pin[0]*100+'%';
    dot.style.top=item.pin[1]*100+'%';
    dot.onclick=()=>onSeek?.(item);
    return dot;
  }));
}

export function preview(host, views, onPin) {
  const models = [];
  let stop, disposed = false;
  const observer = new ResizeObserver(() => sizes.forEach(place => place()));
  const sizes = [];
  for (const {title, url, note} of views) {
    const box = document.createElement('div');
    box.className = 'pc-view';
    host.append(box);
    if (model(url)) models.push({url, host:box});
    else if (video(url)) box.innerHTML = `<video controls playsinline src="${esc(url)}"></video>`;
    else if (!url) box.innerHTML = `<div class="pc-paper">${esc(note || title)}</div>`;
    else {
      const img = new Image();
      img.draggable = false;
      img.alt = title;
      box.append(img);
      const layer=document.createElement('div');
      layer.className='pc-markers';
      box.append(layer);
      const rect = () => {
        const ratio = Math.min(box.clientWidth / img.naturalWidth, box.clientHeight / img.naturalHeight);
        const w = img.naturalWidth * ratio, h = img.naturalHeight * ratio;
        return { w, h, x:(box.clientWidth-w)/2, y:(box.clientHeight-h)/2 };
      };
      const place = () => {
        if (!img.naturalWidth) return;
        const {x,y,w,h} = rect();
        Object.assign(layer.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
      };
      img.onload = place;
      img.src = url;
      sizes.push(place);
      observer.observe(box);
      img.onclick = e => {
        if (!box.classList.contains('pc-pinning')) return lightbox(url);
        const {x,y,w,h} = rect();
        const pin = [(e.offsetX-x)/w, (e.offsetY-y)/h];
        if (pin.every(n => n >= 0 && n <= 1)) onPin(pin);
      };
    }
    if (views.length > 1) box.insertAdjacentHTML('beforeend', `<button disabled>${esc(title)}</button>`);
  }
  if (models.length) {
    const failed = item => {
      for (const m of item ? [item] : models) m.host.textContent = 'Could not load this GLB. Check the file and WebGL support.';
    };
    import('./compare3d.js').then(module => {
      if (!disposed) stop = module.compareModels(models, failed);
    }).catch(() => failed());
  }
  return () => { disposed = true; observer.disconnect(); stop?.(); host.querySelectorAll('video').forEach(v => v.pause()); };
}
// Pinches send much smaller deltas than a mouse wheel. Limit large jumps in either direction.
export function proposalZoomFactor(e) {
  const unit = e.deltaMode===1 ? 16 : e.deltaMode===2 ? e.currentTarget.clientHeight : 1;
  const sensitivity = e.ctrlKey || e.metaKey ? 22 : 110;
  return Math.exp(-Math.tanh(e.deltaY*unit/sensitivity)*.2);
}

// The lightbox follows the canvas: wheel or pinch zooms, drag pans, double-click toggles
// fit / 3x at that spot, + - 0 on the keyboard, a click on the dark backdrop or Escape closes it
const Z = { s: 1, fit: 1, x: 0, y: 0, el: null, drag: null, moved: false };
const ZMAX = 16;

function zshow() {
  Z.el.style.transform = `translate(${Z.x}px, ${Z.y}px) scale(${Z.s})`;
  $('lbZoom').textContent = `${Math.round(Z.s / Z.fit * 100)}%`;
}

function zfit() {
  const w = Z.el.naturalWidth, h = Z.el.naturalHeight;
  Z.fit = Z.s = Math.min(innerWidth * 0.96 / w, innerHeight * 0.96 / h);
  Z.x = (innerWidth - w * Z.s) / 2;
  Z.y = (innerHeight - h * Z.s) / 2;
  zshow();
}

function zoomAt(s, cx, cy) {
  s = Math.min(Math.max(s, Z.fit), Z.fit * ZMAX);
  Z.x = cx - (cx - Z.x) * (s / Z.s);
  Z.y = cy - (cy - Z.y) * (s / Z.s);
  Z.s = s;
  if (s === Z.fit) zfit(); else zshow();
}

function lightbox(src) {
  const lb = $('lightbox');
  const dialog = $('pcDialog');
  if (dialog.open) dialog.append(lb);
  lb.innerHTML = `<img src="${src}" draggable="false"><div id="lbZoom"></div>`;
  Z.el = lb.querySelector('img');
  Z.el.style.visibility = 'hidden';
  Z.el.onload = () => { zfit(); Z.el.style.visibility = ''; };
  if (Z.el.complete && Z.el.naturalWidth) Z.el.onload();
  lb.hidden = false;
}

const lb = $('lightbox');
lb.addEventListener('wheel', (e) => {
  if (!Z.el) return;
  e.preventDefault();
  if (!Z.drag && e.deltaY) zoomAt(Z.s * proposalZoomFactor(e), e.clientX, e.clientY);
}, { passive: false });
lb.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  Z.drag = { px: e.clientX, py: e.clientY, x: Z.x, y: Z.y, backdrop:e.target===lb };
  Z.moved = false;
  lb.setPointerCapture(e.pointerId);
});
lb.addEventListener('pointermove', (e) => {
  if (!Z.drag) return;
  const dx = e.clientX - Z.drag.px, dy = e.clientY - Z.drag.py;
  if (Math.abs(dx) + Math.abs(dy) > 3) Z.moved = true;
  if (Z.moved) { Z.x = Z.drag.x + dx; Z.y = Z.drag.y + dy; zshow(); lb.classList.add('panning'); }
});
lb.addEventListener('pointerup', (e) => {
  const was = Z.drag;
  Z.drag = null;
  lb.classList.remove('panning');
  // a plain click on the backdrop (not the picture, not after a drag) closes
  if (was?.backdrop && !Z.moved) lb.hidden = true;
});
lb.addEventListener('dblclick', (e) => {
  if (Z.s > Z.fit * 1.01) zfit(); else zoomAt(Z.fit * 3, e.clientX, e.clientY);
});
addEventListener('resize', () => { if (!lb.hidden && Z.el) zfit(); });
addEventListener('keydown', (e) => {
  if (lb.hidden) return;
  const cx = innerWidth / 2, cy = innerHeight / 2;
  if (e.key === 'Escape') { e.preventDefault(); lb.hidden = true; }
  else if (e.key === '+' || e.key === '=') zoomAt(Z.s * 1.25, cx, cy);
  else if (e.key === '-' || e.key === '_') zoomAt(Z.s / 1.25, cx, cy);
  else if (e.key === '0') zfit();
});
