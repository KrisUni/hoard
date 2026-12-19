// Proposals tab: options Claude puts up before changing a scene (proposals.py writes them to <data>/proposals/<name>/).
// Left: the proposals, open ones first. Right: the question, the scene as it is now, and each option with its images
// (a slider compares an option with "now"), the library items it would use, and a choice with a note that is written
// back into proposal.json for Claude to read before applying.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const img = (p, f) => `/proposal/${encodeURIComponent(p.name)}/${encodeURIComponent(f)}`;

let all = [], current = null, choice = undefined;

async function reload() {
  try { all = await fetch('/api/proposals').then((r) => r.json()); } catch { return; }
  const open = all.filter((p) => (p.status || 'open') === 'open').length;
  $('propSummary').textContent = open + ' open · ' + all.length + ' total';
  $('propCount').textContent = open || '';
  $('propCount').classList.toggle('hot', open > 0);
  if (document.body.dataset.tab !== 'proposals') return;
  renderList();
  const keep = current && all.find((p) => p.name === current.name);
  if (keep) { current = keep; renderView(); } else if (all.length) pick(all[0]); else { current = null; renderView(); }
}

function renderList() {
  const box = $('propList');
  if (!all.length) {
    box.innerHTML = '<div class="muted" style="padding:12px">No proposals</div>';
    return;
  }
  box.innerHTML = all.map((p) => `<div class="pitem ${current && current.name === p.name ? 'sel' : ''}" data-name="${esc(p.name)}">
    <div class="pt">${esc(p.title)}</div>
    <div class="muted small"><span class="chip ${esc(p.status || 'open')}">${esc(p.status || 'open')}</span> ${esc(p.created || '')} · ${p.options.length} options</div></div>`).join('');
  for (const el of box.querySelectorAll('.pitem')) el.onclick = () => pick(all.find((p) => p.name === el.dataset.name));
}

function pick(p) {
  current = p;
  choice = p.decision ? p.decision.option : undefined;
  renderList();
  renderView();
  const u = new URL(location.href);
  u.searchParams.set('proposal', p.name);
  history.replaceState(null, '', u);
}

function itemCard(id) {
  const lib = window.__library;
  const it = lib && lib.items.find((x) => x.id === id);
  if (!it) return `<div class="pli missing" title="${esc(id)}">missing<br><span class="small">${esc(id.split('/').pop())}</span></div>`;
  const thumb = it.thumb ? `<img loading="lazy" src="/thumb/${encodeURI(it.id)}?s=128">` : `<div class="noimg">${esc(it.kind)}</div>`;
  return `<div class="pli" data-id="${esc(it.id)}" title="${esc(it.kind)} · ${esc(it.ue || it.id)}">${thumb}<span>${esc(it.name)}</span></div>`;
}

function renderView() {
  const box = $('propView');
  const p = current;
  if (!p) {
    box.innerHTML = '<p class="workspace-empty">No proposals to review yet. New proposals will appear here for comparison.</p>';
    return;
  }
  const d = p.decision;
  let h = `<div class="phead"><h2>${esc(p.title)}</h2>`;
  if (p.question) h += `<div class="q">${esc(p.question)}</div>`;
  if (p.context) h += `<div class="muted">${esc(p.context)}</div>`;
  h += '</div>';
  if (p.before) h += `<div class="pnow"><div class="muted small">Now</div><img class="zoom" src="${img(p, p.before)}"></div>`;
  h += '<div class="popts">';
  for (const o of p.options) {
    const chosen = choice === o.id;
    h += `<div class="popt ${chosen ? 'chosen' : ''}" data-id="${esc(o.id)}">
      <div class="otitle"><b>${esc(o.id.toUpperCase())}</b> ${esc(o.title)}</div>`;
    if (o.images.length) {
      h += `<div class="oimg">${p.before ? `<div class="cmp" data-after="${img(p, o.images[0])}" data-before="${img(p, p.before)}">
          <img class="zoom after" src="${img(p, o.images[0])}"><div class="bwrap"><img src="${img(p, p.before)}"></div>
          <input type="range" min="0" max="100" value="0" title="Drag to compare with now"></div>`
        : `<img class="zoom main" src="${img(p, o.images[0])}">`}</div>`;
      if (o.images.length > 1) h += `<div class="othumbs">${o.images.map((f, i) => `<img class="${i ? '' : 'on'}" data-src="${img(p, f)}" src="${img(p, f)}">`).join('')}</div>`;
    }
    if (o.note) h += `<div class="onote">${esc(o.note)}</div>`;
    if (o.items && o.items.length) h += `<div class="muted small">Uses</div><div class="pitems">${o.items.map(itemCard).join('')}</div>`;
    h += `<button class="ochoose">${chosen ? '✓ Chosen' : 'Choose ' + esc(o.id.toUpperCase())}</button></div>`;
  }
  h += '</div>';
  h += `<div class="pdecide">
    <button id="propNone" class="${choice === null ? 'on' : ''}">None</button>
    <textarea id="propNote" placeholder="Note…">${esc(d ? d.note : '')}</textarea>
    <button id="propSend" class="primary">${d ? 'Update' : 'Send'}</button>
    <div class="muted small" id="propState">${d ? `${d.option ? esc(d.option.toUpperCase()) : 'None'} · ${esc(d.at)}${p.status === 'applied' ? ' · applied' : ''}` : ''}</div></div>`;
  box.innerHTML = h;
  for (const el of box.querySelectorAll('.popt')) {
    el.querySelector('.ochoose').onclick = () => { choice = el.dataset.id; renderView(); };
    for (const t of el.querySelectorAll('.othumbs img')) t.onclick = () => {
      const main = el.querySelector('.after, .main');
      main.src = t.dataset.src;
      el.querySelectorAll('.othumbs img').forEach((x) => x.classList.toggle('on', x === t));
    };
  }
  for (const c of box.querySelectorAll('.cmp')) {
    const r = c.querySelector('input'), w = c.querySelector('.bwrap');
    const set = () => { w.style.clipPath = `inset(0 ${100 - r.value}% 0 0)`; };   // "now" shows on the left
    r.oninput = set;
    set();
  }
  for (const z of box.querySelectorAll('img.zoom')) z.onclick = () => lightbox(z.src);
  for (const el of box.querySelectorAll('.pli[data-id]')) el.onclick = () => window.__library.select(el.dataset.id);
  $('propNone').onclick = () => { choice = null; renderView(); };
  $('propSend').onclick = async () => {
    if (choice === undefined) { $('propState').textContent = 'Pick an option first'; return; }
    const r = await fetch(`/api/proposals/${encodeURIComponent(p.name)}/decide`, { method: 'POST',
      body: JSON.stringify({ option: choice, note: $('propNote').value }) });
    if (r.ok) { Object.assign(p, await r.json()); renderList(); renderView(); }
  };
}

// The lightbox zooms freely: wheel (or a trackpad pinch) zooms toward the cursor, drag pans, double-click toggles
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
  zoomAt(Z.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
}, { passive: false });
lb.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  Z.drag = { px: e.clientX, py: e.clientY, x: Z.x, y: Z.y };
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
  if (was && !Z.moved && e.target === lb) lb.hidden = true;
});
lb.addEventListener('dblclick', (e) => {
  if (Z.s > Z.fit * 1.01) zfit(); else zoomAt(Z.fit * 3, e.clientX, e.clientY);
});
addEventListener('resize', () => { if (!lb.hidden && Z.el) zfit(); });
addEventListener('keydown', (e) => {
  if (lb.hidden) return;
  const cx = innerWidth / 2, cy = innerHeight / 2;
  if (e.key === 'Escape') lb.hidden = true;
  else if (e.key === '+' || e.key === '=') zoomAt(Z.s * 1.25, cx, cy);
  else if (e.key === '-' || e.key === '_') zoomAt(Z.s / 1.25, cx, cy);
  else if (e.key === '0') zfit();
});

window.__proposals = {
  reload,
  show: () => { renderList(); if (!current) { const want = new URLSearchParams(location.search).get('proposal'); const p = all.find((x) => x.name === want) || all[0]; if (p) pick(p); else renderView(); } },
};
reload();
