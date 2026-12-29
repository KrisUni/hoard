// Proposals share positions and decisions. Camera, selection and unsent feedback belong to this page.
import {updateActivity, showActivity, openChat, outcome, reply, implementation} from './proposal-activity.js';
import {icon, esc} from './board-elements.js';
import {source, thumb, image, video, preview, drawPins, tile, viewLabel, wipe, proposalZoomFactor} from './proposal-media.js';

const $ = id => document.getElementById(id);
const root = $('prop'), area = $('propView'), world = $('pcWorld'), dialog = $('pcDialog');
root.querySelector('[data-do=nav]').textContent = '← Proposals';

const initial = new URLSearchParams(location.search);

const names = {blocked:'Test blocked', open:'Review', previous:'Previous', accepted:'Accepted', rejected:'Rejected', applied:'Applied',
  requested:'Test requested', staging:'Staging', ready:'Ready to test', restore:'Restore requested'};
const heading = g => g.question || g.context || (g.exclusive ? 'Choose one version' : 'Review each change');
const button = (action, label, glyph='', extra='') =>
  `<button data-do="${action}" ${extra}>${glyph ? icon(glyph) : ''}${esc(label)}</button>`;
const status = c => {
  const state = outcome(c)==='blocked' ? 'blocked' : c.test?.state || c.state;
  const choice = c.test && c.state!=='open' ? names[c.state]+' · ' : '';
  return `<span class="pc-state ${esc(state)}">${esc(choice + (names[state] || state))}</span>`;
};
const pos = (node,x,y) => { node.style.transform = `translate(${x}px,${y}px)`; };
const views = new Map(), nodes = new Map(), selection = new Set();
const key = (g,c) => JSON.stringify([g.name,c.id]);
const viewKey = (g,c) => key(g,c)+'/'+(c.state==='applied'?c.report?.revision || 0:0);
const viewOf = (g,c) => views.get(viewKey(g,c)) ?? (c.state==='applied' ?
  Math.max(0,c.images.indexOf(c.report?.images?.[0])) : 0);
const group = name => groups.find(g => g.name === name);
const card = (g,id) => g?.options.find(c => c.id === id);
const visible = () => groups.filter(g => !g.archived);
const open = () => visible().filter(g => g.status === 'open');
const ready = () => visible().filter(g => g.options.some(c => c.test?.state === 'ready'));
let groups = [], active, selectedGroup, notice, initialized = false, loading = 0, drag, pendingRefresh;
let camera = {x:0,y:0,z:1}, listMode, handoff;
const warn = message => {
  if (dialog.open) {
    dialog.querySelector('.pc-error').textContent = message;
    dialog.scrollTop = 0;
  }
  else if (window.__hoardToast) window.__hoardToast(message, true);
  else { $('flash').hidden = false; $('flash').textContent = message; }
};

function transform(framing=null) {
  camera.framing = framing;
  camera.width = area.clientWidth;
  camera.height = area.clientHeight;
  const {x,y,z} = camera;

  world.style.transform = `translate(${x}px,${y}px) scale(${z})`;
  area.style.backgroundPosition = x+'px '+y+'px';
  const step = z < .4 ? 96 : z < .8 ? 48 : 24;
  area.style.backgroundSize = step*z+'px '+step*z+'px';
  root.querySelector('[data-do=actual]').textContent = Math.round(z*100)+'%';

}
function zoom(factor, x=area.clientWidth/2, y=area.clientHeight/2) {
  const z = Math.max(.012, Math.min(3,camera.z*factor));
  camera = {x:x-(x-camera.x)*z/camera.z, y:y-(y-camera.y)*z/camera.z, z};
  transform();
}
// Wrap the default row locally in a narrow pane. Leave manually placed cards wherever they were dropped.
function placement(g,c) {
  const i=g.options.indexOf(c);
  if (g.options.length>2 && area.clientWidth<950 && area.clientHeight>area.clientWidth*.8 &&
      c.w===520 && c.y===0 && c.x===i*544) {
    return {x:(i%2)*544,y:Math.floor(i/2)*474,w:c.w};
  }
  return c;
}
function frame(list, focus) {
  if (!list.length || !area.clientWidth) return;
  const boxes = list.flatMap(g => [ ...(!focus ? [[g.x,g.y+Math.min(0,...g.options.map(c=>c.y)),g.x+510,g.y+70]] : []),
    ...g.options.filter(c => !focus || c.id === focus).map(c=>placement(g,c)).map(c =>
      [g.x+c.x, g.y+72+c.y, g.x+c.x+c.w, g.y+72+c.y+c.w*9/16+156]) ]);
  if (!boxes.length) return;
  const [x,y,r,b] = [0,1,2,3].map(i => (i<2 ? Math.min : Math.max)(...boxes.map(box => box[i])));
  const w = area.clientWidth, h = area.clientHeight-53;
  const z = Math.max(.012, Math.min((w-55)/(r-x), (h-32)/(b-y), focus ? 1.4 : 1.12));
  camera = {x:(w-(r+x)*z)/2, y:(h-(b+y)*z)/2, z};
  transform({name:list.length===1 ? list[0].name : null, focus});
}
function resizeView() {
  const {clientWidth:w,clientHeight:h} = area;
  if (!initialized || !w || !h || drag || (camera.width===w && camera.height===h)) return;
  const current=group(active), row=nodes.get(active);
  if (current && row) {
    updateHeading(current,row);
    for (const card of current.options) {
      const {x,y}=placement(current,card);
      pos(row.cards.get(card.id),x,y+72);
    }
  }
  const fit = camera.framing;
  if (fit) {
    const g = group(fit.name);
    if (g && !g.archived) frame([g],fit.focus);
  } else {
    camera.x += (w-camera.width)/2;
    camera.y += (h-camera.height)/2;
    transform();
  }
}
if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resizeView).observe(area);
function address(name,focus,push=false) {
  const u=new URL(location.href);
  for (const field of ['proposal','card','view']) u.searchParams.delete(field);
  if (name) u.searchParams.set('proposal',name);
  if (focus) {
    u.searchParams.set('card',focus);
    const index=viewOf(group(name),card(group(name),focus));
    if (index || card(group(name),focus).state==='applied') u.searchParams.set('view',index+1);
  }
  if (u.href!==location.href) history[push?'pushState':'replaceState'](null,'',u);
}
function jump(g, focus, push=false) {
  if (!g) return panel('find');
  if (g.archived) return details(g);
  if (active!==g.name) selection.clear();
  active=g.name;
  $('pcNotice').hidden=true;
  const id=card(g,focus)?.id;
  tools(); draw();
  frame([g],id);
  root.querySelectorAll('.pc-highlight').forEach(el => el.classList.remove('pc-highlight'));
  nodes.get(g.name)?.cards.get(id)?.classList.add('pc-highlight');
  address(active,id,push);
}
function panel(mode) {
  if (listMode!==mode) $('pcQuery').value='';
  listMode=mode;
  active=null;
  selection.clear();
  $('pcReceipt').hidden=true;
  tools(); draw();
  address(null);
}
function renderList() {
  const q = $('pcQuery').value?.trim().toLowerCase();
  const list = listMode==='queue' ? open() : listMode==='ready' ? ready() : groups;
  const matches = list.filter(g => !q || JSON.stringify([g.title,g.name,g.question,g.context,g.history,
    g.options.map(c => [c.title,c.note])]).toLowerCase().includes(q));
  $('pcSection').textContent=({queue:'To review',ready:'Ready to test',find:'All proposals'})[listMode];
  $('propList').innerHTML = matches.map(g=>{
    const applied=g.options.filter(c=>c.state==='applied');
    const result=applied.flatMap(c=>c.report?.images || []).find(image);
    const file=result || (g.status==='applied'?applied:g.options).flatMap(c=>c.images).find(image);
    const src=file && thumb(source(g,file));
    const label=g.archived?'Archived':g.options.some(c=>c.test?.state==='ready')?'Ready to test':
      ({open:'To review',decided:'Decided',applied:!result && file?'Applied · Proposal preview':'Applied'})[g.status];
    return `<button data-do="jump" data-name="${esc(g.name)}" class="pc-project">
      <div class="pc-cover">${src?'<img loading="lazy" src="'+esc(src)+'" alt="">':icon('film',32)}</div>
      <div class="pc-summary"><small>${listMode==='find'?esc(label)+' · ':''}${g.options.length} ${g.options.length===1?'option':'options'}</small>
      <strong>${esc(g.title)}</strong><span>${esc(heading(g))}</span></div></button>`;
  }).join('') || '<p class="muted">'+(q?'No matching proposals.':listMode==='queue'?'Nothing waiting for review. Choose All to browse past decisions.':'No proposals here yet.')+'</p>';
}
function tools() {
  const count = open().length;
  const board=group(active);
  updateActivity(board);
  $('propCount').textContent = count || '';
  $('propCount').classList.toggle('hot', count>0);
  $('pcNext').textContent=count+' to review';
  $('pcReady').textContent=ready().length+' ready to test';
  $('pcReady').hidden=!!board || !ready().length;
  $('pcNext').hidden=!!board;
  root.querySelector('[data-do=find]').hidden=!!board;
  root.querySelector('[data-do=nav]').hidden=!board;
  $('pcTitle').textContent=board?.title || 'Proposals';
  $('propSide').hidden=!!board;
  area.hidden=!board;
  root.querySelector('.pc-dock').hidden=!board;
  for (const [action,mode] of [['queue','queue'],['ready','ready'],['find','find']])
    root.querySelector('[data-do='+action+']').setAttribute('aria-pressed',String(!board && listMode===mode));
  if (!board && listMode) renderList();
}
function navigate(query) {
  const g=group(query.get('proposal'));
  if (!g || g.archived) {
    panel(listMode || (open().length?'queue':'find'));
    if (g) details(g);
    return;
  }
  const target=card(g,query.get('card'));
  const index=Number(query.get('view'))-1;
  if (target?.images[index]) views.set(viewKey(g,target),index);
  jump(g,target?.id);
}
window.addEventListener('popstate',()=>{
  const query=new URLSearchParams(location.search);
  if (query.get('tab')==='proposals') navigate(query);
});
function trialHelp(c) {
  if (c.state==='applied' && c.report?.revision>= (c.comments.at(-1)?.revision || 0)) return c.report.note;
  if (c.needs_approval && c.test?.state==='ready') return c.test.note+' · Approve after playing to start the build.';
  if (c.state==='accepted' && !c.needs_approval && implementation(c) && outcome(c)!=='waiting')
    return reply(c) || deliveryText(c);
  if (outcome(c)==='blocked') return reply(c) || 'The agent finished without a playable test. Open Agent activity.';
  if (c.needs_approval && !c.test) return 'Test ended. Approve the build to proceed.';
  if (!c.test) return c.state==='accepted' ? reply(c) || (c.recipient ?
    'Accepted. Use Send to apply to request implementation.' : 'Accepted. No posting chat linked.') : '';
  if (c.test.state==='ready') return c.test.note;
  if (!c.move && c.test.state==='requested' && (!c.recipient || ['failed','unavailable','unconfirmed'].includes(c.delivery?.state)))
    return deliveryText(c);
  if (!c.move) return c.test.state==='restore' ? 'Waiting for the agent to restore the previous setup.' :
    'Waiting for the agent to stage this test. Start in Unreal when marked ready.';
  const verb = c.test.state==='restore'?'restore':'stage';
  return 'In Unreal, choose Hoard → Proposal tests to '+verb+' '+c.move.label+'.';
}
function deliveryText(c) {
  if (!c.recipient) return 'No posting chat linked. Saved in Hoard only.';
  const agent=c.recipient;
  if (outcome(c)==='desktop_wait') return 'Waiting for Claude Desktop. Open Agent activity to connect.';
  if (outcome(c)==='desktop_sent') return 'Sent to Claude Desktop. Follow progress and approve there.';
  if (implementation(c)) return ({
    queued:'Queued for '+agent+' to apply.',implementing:agent+' is working on the accepted version.',
    waiting:'Implementation waits for the test.',applied:'Applied and checked by '+agent+'.',
    unapplied:agent+' finished without reporting a verified change.',failed:agent+' could not finish implementation.',
    unconfirmed:'Check the project before retrying. No confirmation from '+agent+'.',
    unavailable:agent+' is unavailable. Your choice is saved.',cancelled:'Implementation request cancelled.'
  })[outcome(c)];
  return ({queued:'Queued for '+agent, sending:'Contacting '+agent+'…', sent:agent+' received your feedback',
    unavailable:agent+' is unavailable. Feedback saved.',failed:'Could not reach '+agent+'. Feedback saved.',
    unconfirmed:'Delivery to '+agent+' unconfirmed.',cancelled:'Request no longer pending.'})[c.delivery?.state] ||
    'Notes, tests and accepted choices go to the original '+agent+' chat.';
}
function refreshReceipt() {
  const box=$('pcReceipt');
  if (box.hidden || !box.dataset.notify) return;
  const c=card(group(box.dataset.group),box.dataset.card);
  if (!c) return;
  box.querySelector('span').textContent=box.dataset.message+' · '+deliveryText(c);
  box.querySelector('[data-do=handoff]').hidden=['queued','waiting','sending','sent','implementing','applied','desktop_wait','desktop_sent'].includes(outcome(c));
}
function actions(c, compact=false) {
  const test = c.test?.state;
  const pending=test && test!=='ready';
  const canSend=c.state==='accepted' && !pending && (c.recipient || c.needs_approval) &&
    !['queued','waiting','sending','desktop_wait','desktop_sent'].includes(c.delivery?.state);
  return (test ? button('testInfo',test==='ready'?'Test info':'Test status') :
    ['open','accepted'].includes(c.state) ? button('test','Test','film','title="Request a playable test"') : '') +
    (canSend ? button('request_apply',c.needs_approval?'Approve build':'Send to apply') : '') +
    (c.state === 'open' ? button('accept',c.recipient && !pending?'Accept & apply':'Accept','check') + button('reject','Reject','close') :
      button('reopen','Reopen','undo')) + (compact ? '' : '<div class="pc-space"></div>' +
    button('comment', c.comments.length ? String(c.comments.length)+(c.comments.some(m=>pinsOf(m).length)?' · Pin':'') : 'Comment','note','aria-label="Comment"'));
}
function updateHeading(g, row) {
  const count = selectedGroup === g.name ? selection.size : 0;
  const cards=g.options.map(c=>placement(g,c));
  const left = Math.min(0,...cards.map(c=>c.x));
  row.head.style.width = Math.max(510,...cards.map(c=>c.x+c.w-left))+'px';
  pos(row.head,left,Math.min(0,...cards.map(c=>c.y)));
  row.head.innerHTML = `<div class="pc-title"><h2>${esc(g.title)}</h2><p>${esc(heading(g))}</p></div>` +
    (g.request ? button('details',g.request.action==='again'?'Revision requested':'Combination requested','','class="pc-request"') : '') +
    (count > 1 ? button('combine','Combine '+count,'branch') : '') +
    (g.options.length>1 || g.before ? button('compare','Compare','compare') : '') +
    button('add','','plus','aria-label="Add card" title="Add card"') +
    button('details','','dots','aria-label="Group details" title="Details and history"');
}
const visibility = new IntersectionObserver(entries => {
  for (const e of entries) if (!e.isIntersecting) e.target.querySelector('video')?.pause();
}, {root:area});
function updateCard(g,c,node) {
  const {x,y}=placement(g,c);
  pos(node,x,y+72);
  node.style.width = c.w+'px';
  const chosen = selectedGroup===g.name && selection.has(c.id);
  node.classList.toggle('pc-chosen',chosen);
  const label = c.id.length<=3 ? c.id.toUpperCase() : String(g.options.indexOf(c)+1);
  node.querySelector('.pc-top').innerHTML = button('select',chosen?'✓':label,'',
    `class="pc-select" aria-pressed="${chosen}" title="Select for comparison or combination" aria-label="Select ${esc(c.title)}"`) +
    `<h3 title="${esc(c.title)}">${esc(c.title)}</h3>${status(c)}`;
  const msg = c.comments.at(-1);
  const caption = trialHelp(c) || c.test?.note || msg?.note || msg?.pins?.find(p=>p.note)?.note || (msg?.pins?'Review marked spots':'') || c.note || c.report?.note || (c.parents.length ? 'Revision of '+c.parents.map(id=>card(g,id)?.title).join(' + ') : '');
  node.querySelector('.pc-desc').innerHTML = `<span>${msg && !trialHelp(c) ? '<b>'+esc(msg.actor==='player'?'You':msg.actor)+(pinsOf(msg).length?' · '+pinLabel(msg):'')+' · </b>' : ''}${esc(caption)}</span>`;
  node.querySelector('.pc-actions').innerHTML = actions(c);
  const host = node.querySelector('.pc-media');
  const view = viewOf(g,c);
  const mediaKey=JSON.stringify([view,c.images[view],c.images.length,viewLabel(c,view)]);
  if (host.dataset.view !== mediaKey) {
    host.dataset.view = mediaKey;
    host.innerHTML = tile(g,c,view);
  }
}
function draw() {
  if (root.hidden) return;
  if (!initialized && groups.length) {
    initialized=true;
    listMode=open().length?'queue':'find';
    return navigate(initial);
  }
  if (active && (!group(active) || group(active).archived)) return panel('find');
  for (const [id,row] of nodes) {
    if (id!==active) {
      for (const node of row.cards.values()) visibility.unobserve(node);
      row.el.remove();
      nodes.delete(id);
    }
  }
  for (const g of active ? [group(active)] : []) {
    if (!nodes.has(g.name)) {
      const el = document.createElement('section'), head = document.createElement('div');
      el.className='pc-group'; head.className='pc-heading';
      el.dataset.name=g.name;
      el.append(head); world.append(el);
      nodes.set(g.name,{el,head,cards:new Map()});
    }
    const row = nodes.get(g.name);
    const selectionKey = selectedGroup === g.name ? JSON.stringify([...selection]) : '';
    const delivery=JSON.stringify(g.options.map(c=>[c.recipient,c.delivery]));
    if (row.revision === g.revision && row.selection === selectionKey && row.delivery===delivery) continue;
    row.delivery=delivery;
    row.revision = g.revision;
    row.selection = selectionKey;
    pos(row.el,g.x,g.y);
    updateHeading(g,row);
    for (const c of g.options) {
      if (!row.cards.has(c.id)) {
        const node = document.createElement('article');
        node.className = 'pc-card';
        node.dataset.card = c.id;
        node.innerHTML = '<div class="pc-top"></div><div class="pc-media" data-do="review" tabindex="0" role="button"></div><div class="pc-desc" data-do="review"></div><div class="pc-actions"></div><div class="pc-grip" title="Resize"></div>';
        node.querySelector('.pc-media').setAttribute('aria-label','Open '+c.title);
        row.el.append(node); row.cards.set(c.id,node);
        visibility.observe(node);
      }
      updateCard(g,c,row.cards.get(c.id));
    }
  }
  if (!groups.length) {
    $('pcSection').textContent='Start a proposal';
    $('propList').innerHTML='<p class="muted">Post a capture, clip, model or note to get started.</p>';
  }
}
async function reload(local=false) {
  const token = ++loading;
  try {
    const res = await fetch('/api/proposals');
    if (!res.ok) throw new Error('Cannot read proposals.');
    const data = await res.json();
    if (token !== loading) return;
    if (drag) {pendingRefresh = true; return;}
    const changed = data.find(g => g.revision > (group(g.name)?.revision || 0) && !g.archived);
    if (!local && initialized && changed) {
      const event=changed.history.at(-1);
      const updated=card(changed,event?.card);
      const outcome=event && event.revision===changed.revision && ({ready:'Ready to test',applied:'Applied',
        restored:'Restored',comment:'New comment',post:'New version'})[event.action];
      notice = {name:changed.name,card:outcome && updated?.id};
      if ($('pcReceipt').dataset.group===changed.name) $('pcReceipt').hidden=true;
      $('pcNotice').textContent = (outcome || 'Updated')+' · '+(outcome && updated?.title || changed.title)+'  →';
      $('pcNotice').hidden = false;
    }
    groups = data;
    tools(); draw(); refreshReceipt();
  } catch (e) { warn(e.message); }
}
async function save(change, g, c) {
  const response = await fetch('/api/proposals',{method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:g?.name, revision:g?.revision, card:c?.id, request_id:crypto.randomUUID(), ...change})});
  const data = await response.json();
  if (!response.ok) {
    if (response.status===409) {
      await reload(true);
      throw new Error('This group changed. Check the latest version before trying again.');
    }
    throw new Error(data.error || 'Could not save this change.');
  }
  await reload(true);
  return data;
}

area.onwheel = e => {
  e.preventDefault();
  if (drag || !e.deltaY) return;
  const {left,top} = area.getBoundingClientRect();
  zoom(proposalZoomFactor(e),e.clientX-left,e.clientY-top);
};
area.onpointerdown = e => {
  if (drag || e.button>1 || e.target.closest('button,input,video')) return;
  const node = e.target.closest('.pc-card'), el = e.target.closest('.pc-group');
  const g = group(el?.dataset.name), c = card(g,node?.dataset.card);
  if (g) active = g.name;
  const resize = e.target.closest('.pc-grip');
  const target = !e.button && (resize || e.target.closest('.pc-top,.pc-heading')) ? (c || g) : camera;
  drag = {target,g,c,node,el,resize,from:{...target},start:{...(target===c?placement(g,c):target)}, x:e.clientX,y:e.clientY,id:e.pointerId};
};
area.onpointermove = e => {
  if (!drag || drag.id !== e.pointerId) return;
  const {target,start:from,resize,el,node,c} = drag;
  const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
  if (!drag.moved && Math.abs(dx)+Math.abs(dy)<5) return;
  if (!drag.moved) area.setPointerCapture(e.pointerId);
  drag.moved=true;
  if (target===camera) {
    camera.x=from.x+dx; camera.y=from.y+dy; transform();
  } else if (resize) {
    target.x=from.x; target.y=from.y;
    target.w = Math.round(Math.max(360,Math.min(1100,from.w+dx/camera.z)));
    node.style.width=target.w+'px';
  } else {
    target.x=Math.round(from.x+dx/camera.z); target.y=Math.round(from.y+dy/camera.z);
    pos(node || el,target.x,target.y+(c?72:0));
  }
};
async function endDrag(e) {
  if (!drag || drag.id !== e.pointerId) return;
  const {target,from,g,c,moved} = drag;
  drag=null;
  if (moved && target!==camera) {
    if (e.type==='pointercancel') {Object.assign(target,from); nodes.get(g.name).revision=null; draw();}
    else try { await save({action:'layout', x:target.x,y:target.y,w:target.w},g,c); }
    catch (error) {nodes.get(g.name).revision=null; warn(error.message); await reload(true);}
  }
  if (pendingRefresh) {pendingRefresh=false; reload();}
}
window.addEventListener('pointerup',endDrag);
window.addEventListener('pointercancel',endDrag);

// The dialog stays mounted across remote updates. Actions use the revision it actually displayed.
let stopPreview, context, attached = [], stamp;
const pinDrafts = new Map();
const pinsOf = e => e?.pins || (e?.pin ? [e] : []);
const pinLabel = e => pinsOf(e).length===1 ? 'Pin on view '+(pinsOf(e)[0].view+1) : pinsOf(e).length+' pins';
function cleanup() {
  stopPreview?.(); stopPreview=null;
  stamp=null;
  const lb=$('lightbox');
  if (lb && dialog.contains(lb)) {lb.hidden=true; document.body.append(lb);}
}
dialog.oncancel = e=>{if (dialog.inert) e.preventDefault();};
dialog.onclose = () => {if (!dialog.open) {cleanup(); context=null;}};
function show(title,html,g,c,wide=false) {
  cleanup();
  context = {g,c};
  dialog.classList.toggle('pc-wide',wide);
  dialog.innerHTML = `<header><h2>${esc(title)}</h2>${button('close','','close','aria-label="Close"')}</header>
    <p class="pc-error" role="alert"></p>${html}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function eventLog(g, events) {
  const starts=new Map(), counts=new Map();
  for (const e of events) {
    const start=counts.get(e.card) || 0;
    starts.set(e.revision,start);
    counts.set(e.card,start+pinsOf(e).length);
  }
  return events.slice().reverse().map(e => `<div class="pc-event"><small>${esc(e.actor)} · ${esc(e.action)} · ${esc(e.at?.slice(0,16).replace('T',' '))}</small>
    ${e.note ? '<p>'+esc(e.note)+'</p>' : ''}
    ${pinsOf(e).map((p,i)=>{
      const number=starts.get(e.revision)+i+1;
      return '<div class="pc-saved-pin">'+button('view','Pin '+number+' · view '+(p.view+1),'pin',
        `data-id="${esc(e.card)}" data-index="${p.view}" data-spot="${number}"`)+
        (e.pins && p.note?'<span>'+esc(p.note)+'</span>':'')+'</div>';
    }).join('')}
    ${e.seconds != null ? button('seek',e.seconds.toFixed(2)+' s','','data-id="'+esc(e.card)+'" data-time="'+e.seconds+'" data-index="'+e.view+'"') : ''}
    ${(e.images || []).map(file => `<a href="${esc(source(g,file))}" target="_blank" rel="noopener">View result</a>`).join('')}</div>`).join('');
}
function details(g) {
  const links = (g.related || []).map(group).filter(Boolean);
  show(g.title,`<div class="pc-pad"><p>${esc(g.question)}</p><p class="muted">${esc(g.context)}</p>
    <small>${g.exclusive?'Choose one version':'Independent changes'} · ${esc(g.status)}</small>
    <div class="pc-row">${button('archive',g.archived?'Restore group':'Archive group')}${button('copy','Copy link')}</div>
    ${g.request ? `<h3>Pending request</h3><p>${esc(g.request.parents.map(id=>card(g,id)?.title).join(' + '))}</p><p>${esc(g.request.note)}</p>${button('clear_request','Dismiss request')}` : ''}
    <h3>Cards</h3>${g.options.map(c=>`<div class="pc-row">${status(c)}${button('review',c.title,'','data-id="'+esc(c.id)+'"')}</div>`).join('')}
    <h3>Related groups</h3>${links.map(other=>button('jump',other.title,'arrow','data-name="'+esc(other.name)+'"')).join('')}
    <div class="pc-row"><select id="pcRelated" aria-label="Related group" style="max-width:70%"><option value="">Choose group…</option>
    ${groups.filter(other=>other!==g && !links.includes(other)).map(other=>`<option value="${esc(other.name)}">${esc(other.title)}</option>`).join('')}</select>${button('link','Link')}</div>
    <h3>History</h3>${eventLog(g,g.history)}</div>`,g);
}
function compare(g) {
  const cards = g.name===selectedGroup && selection.size>1 ? g.options.filter(c=>selection.has(c.id)) : g.options;
  const items = cards.map(c=>({title:c.title,url:source(g,c.images[viewOf(g,c)]),note:c.note}));
  if (g.before && cards.every(c=>!viewOf(g,c))) items.unshift({title:'Before',url:source(g,g.before)});
  show(g.title,'<div class="pc-views"></div>',g,null,true);
  stopPreview=preview(dialog.querySelector('.pc-views'),items);
}
function review(g,c,focus=false,seek, draft='') {
  const view=viewOf(g,c), url=source(g,c.images[view]);
  const events=g.history.filter(e=>(e.card===c.id || e.parents?.includes(c.id)) && e.action!=='post');
  const saved=c.comments.flatMap(e=>pinsOf(e).map(p=>({...p,note:p.note || e.note})));
  const batch=pinDrafts.get(key(g,c)) || {pins:[],text:draft,placing:false};
  const isImage=image(url);
  const markerNumber=i=>saved.length+i+1;
  const items=(c.items || []).map(id => {
    const item=window.__library?.items.find(i=>i.id===id);
    return item ? button('asset',item.name,'','data-item="'+esc(id)+'"') : `<p>${esc(id.split('/').pop())}</p>`;
  });
  const titleOf = id=>card(g,id)?.title || id;
  show(c.title,`<div class="pc-review"><div class="pc-views"></div><div class="pc-pad">
    ${status(c)} ${viewLabel(c,view)?'<small>'+esc(viewLabel(c,view))+'</small>':''}<p>${esc(c.note)}</p>
    ${c.parents.length ? '<small>Based on '+esc(c.parents.map(titleOf).join(' + '))+'</small>' : ''}
    ${trialHelp(c) ? `<p>${esc(trialHelp(c))}</p>` : ''}
    ${c.images.length>1 ? '<div class="pc-row pc-film">'+c.images.map((file,i)=>{
      const src=source(g,file);
      return `<button data-do="view" data-index="${i}" aria-label="View ${i+1}" class="${i===view?'pc-current':''}">${image(src)?'<img alt="" src="'+esc(thumb(src))+'">':i+1}</button>`;
    }).join('')+'</div>' : ''}
    <div class="pc-row">${actions(c,true)}
    ${c.test && c.test.state!=='restore'?button('cancel','Cancel test'):''}${button('again','Try again')}</div>
    <div class="pc-row">${button('revision','Add revision','plus')}${button('copy','Copy link')}</div>
    <label><span id="pcNoteLabel">Comment</span><textarea id="pcNote" maxlength="4000" placeholder="What should change?">${esc(batch.text)}</textarea></label>
    <div id="pcDraftPins"></div>
    <div class="pc-row pc-send-row">${isImage?button('pin','Pin on image','pin'):video(url) && !batch.pins.length?button('stamp','At current time','film'):''}
      <div class="pc-space"></div>${button('send','Send','','class="pc-primary"')}</div>
    <p id="pcAnchor" class="muted" aria-live="polite"></p>
    <small class="pc-recipient">${esc(c.recipient ? 'Sends to the original '+c.recipient+' chat.' : 'No posting chat linked. Notes stay in Hoard.')}</small>
    <div id="pcEvents">${eventLog(g,events)}</div>
    <details><summary>Group and context</summary><p>${esc(g.title)}</p><p>${esc(g.question)}</p><p>${esc(g.context)}</p></details>
    ${items.length?'<details><summary>Library items ('+items.length+')</summary>'+items.join('')+'</details>':''}
    </div></div>`,g,c,true);
  const host=dialog.querySelector('.pc-views');
  const list=$('pcDraftPins'), toggle=dialog.querySelector('[data-do=pin]');
  const fields=()=>list.querySelectorAll('input');
  const selectPin=item=>{
    if (item.draft) fields()[item.index]?.focus();
    else $('pcAnchor').textContent='Pin '+item.number+(item.note?' · '+item.note:'');
  };
  function renderDraft() {
    const count=batch.pins.length;
    const placing=isImage && batch.placing;
    if (count) pinDrafts.set(key(g,c),batch);
    else pinDrafts.delete(key(g,c));
    $('pcNoteLabel').textContent=count?'Comment for all pins (optional)':'Comment';
    dialog.querySelector('[data-do=send]').textContent=count?'Send '+count+(count===1?' pin':' pins'):'Send';
    if (toggle) {
      host.firstChild.classList.toggle('pc-pinning',placing);
      toggle.setAttribute('aria-pressed',String(placing));
      toggle.innerHTML=icon('pin')+(placing?'Done pinning':count?'Add pins':'Pin on image');
    }
    $('pcAnchor').textContent=placing?'Click more spots or switch views. Send all pins together.':
      count?'Unsent pins · Only visible to you.':'';
    list.innerHTML=batch.pins.map((p,i)=>`<div class="pc-draft-row">
      <button data-do="locatePin" data-slot="${i}" aria-label="Show pin ${markerNumber(i)} on view ${p.view+1}"><b>${markerNumber(i)}</b> View ${p.view+1}</button>
      <input maxlength="500" aria-label="Note for pin ${markerNumber(i)}" placeholder="Optional note" value="${esc(p.note)}">
      ${button('removePin','','close',`data-slot="${i}" aria-label="Remove pin ${markerNumber(i)}"`)}
    </div>`).join('');
    fields().forEach((input,i)=>{
      input.oninput=()=>{
        batch.pins[i].note=input.value;
        const dot=host.querySelector(`[aria-label="Edit pin ${markerNumber(i)}"]`);
        if (dot) dot.title=input.value || 'Pin '+markerNumber(i);
      };
      input.onfocus=()=>host.querySelectorAll('.pc-draft-pin').forEach(dot=>
        dot.classList.toggle('pc-active-pin',Number(dot.textContent)===markerNumber(i)));
    });
    if (isImage) {
      const points=saved.map((p,i)=>({...p,number:i+1})).concat(
        batch.pins.map((p,i)=>({...p,index:i,number:markerNumber(i),draft:true})));
      drawPins(host.querySelector('.pc-markers'),points.filter(p=>p.view===view),selectPin);
    }
  }
  $('pcNote').oninput=e=>{batch.text=e.target.value;};
  context.batch=batch;
  context.renderDraft=renderDraft;
  stopPreview=preview(host,[{title:c.title,note:c.note,url}],point=>{
    if (batch.pins.length>=50) return warn('Send these 50 pins before adding more.');
    batch.pins.push({pin:point,view,note:''});
    renderDraft();
    list.scrollTop=list.scrollHeight;
    if (!matchMedia('(pointer: coarse)').matches) fields()[batch.pins.length-1].focus({preventScroll:true});
  });
  renderDraft();
  if (seek!=null && host.querySelector('video')) host.querySelector('video').currentTime=seek;
  if (focus) $('pcNote').focus();
}
function compose(g,c,files=[]) {
  attached=Array.from(files);
  const parents = c ? [c.id] : g?.request?.parents || [];
  show(c?'Add a revision':g?'Add to '+g.title:'New post',`<form class="pc-pad" id="pcPost">
    ${!g?'<label>Group name<input type="text" name="title" maxlength="240" placeholder="e.g. Pierce recoil"></label>':''}
    <label>Card title<input name="caption" type="text" maxlength="240" placeholder="What changed?"></label>
    <label>Short note<textarea name="note" maxlength="4000" placeholder="Optional"></textarea></label>
    <label>Views · images, MP4, WebM or GLB<input name="files" type="file" accept=".png,.jpg,.jpeg,.gif,.webp,.mp4,.webm,.glb" multiple></label>
    <small id="pcFiles"></small>
    ${!g?`<label>Before (optional)<input type="file" name="before" accept=".png,.jpg,.jpeg,.webp,.gif,.mp4,.webm,.glb"></label>
      <label><input type="checkbox" name="exclusive" checked> Choose one version in this group</label>`:''}
    ${parents.length?'<p>Based on '+esc(parents.map(id=>card(g,id)?.title).join(' + '))+'</p>':''}
    <div class="pc-row"><div class="pc-space"></div><button type="submit" class="pc-primary">Post</button></div>
    </form>`,g,c);
  const form=$('pcPost'), fields=form.elements;
  const showFiles=()=>{$('pcFiles').textContent=attached.map(f=>f.name).join(' · ');};
  showFiles();
  fields.files.onchange=()=>{attached=Array.from(fields.files.files); showFiles();};
  const upload = async file => {
    if (!file.size || file.size>100*1024**2 || !/\.(png|jpe?g|gif|webp|mp4|webm|glb)$/i.test(file.name))
      throw new Error('Choose a supported, nonempty file up to 100 MiB.');
    const res=await fetch('/api/upload?name='+encodeURIComponent(file.name),{method:'POST',body:file});
    const result=await res.json();
    if (!res.ok) throw new Error(result.error || 'Upload failed.');
    return result.url;
  };
  let request_id=crypto.randomUUID();
  form.oninput=()=>{request_id=crypto.randomUUID();};
  form.onsubmit=async e=>{
    e.preventDefault();
    const submit=form.querySelector('button');
    if (submit.disabled) return;
    submit.disabled=true;
    try {
      const caption=fields.caption.value.trim() || attached[0]?.name || fields.title?.value.trim() || '';
      const images=[];
      for (const file of attached) images.push(await upload(file));
      const before=fields.before?.files[0];
      const result=await save({action:'post',request_id,append:!!g,title:fields.title?.value.trim() || caption || fields.note.value.slice(0,70),
        note:fields.note.value, caption,images,parents,exclusive:fields.exclusive?.checked,
        before:before?await upload(before):undefined},g);
      dialog.close(); jump(group(result.name),result.card);
    } catch (error) {warn(error.message);}
    finally {submit.disabled=false;}
  };
}
function receipt(g,c,message,extra='',notify=false) {
  const box=$('pcReceipt');
  const u=new URL('/', location.href);
  u.searchParams.set('tab','proposals');
  u.searchParams.set('proposal',g.name);
  if (c) {
    u.searchParams.set('card',c.id);
    if (c.images.length>1) u.searchParams.set('view',viewOf(g,c)+1);
  }
  const title=c?.title || g.title;
  handoff=[g.title, c?.title, message, extra, u.href].filter(Boolean).join('\n');
  box.dataset.message=title+' — '+message;
  box.querySelector('span').textContent=box.dataset.message;
  box.querySelector('[data-do=handoff]').textContent='Copy for chat';
  box.querySelector('[data-do=handoff]').hidden=false;
  box.dataset.group=g.name;
  box.dataset.card=c?.id || '';
  box.dataset.notify=notify?'yes':'';
  box.hidden=false;
  refreshReceipt();
  if (notify && c?.recipient) showActivity(true);
}
async function run(action,el,g,c) {
  const current=group(active) || visible()[0];
  const note=dialog.open ? $('pcNote')?.value.trim() || '' : '';
  const batch=dialog.open ? context?.batch : null;
  if (stamp!=null && ['view','seek'].includes(action)) throw new Error('Send the timed note before changing views.');
  if ((batch?.pins.length || stamp!=null) && ['test','accept','request_apply','reject','reopen','cancel','again','revision'].includes(action))
    throw new Error('Send or remove your attached notes before choosing an action.');
  switch(action) {
    case 'activity': return showActivity($('pcActivity').hidden);
    case 'chat': return openChat(el.dataset.option);
    case 'continueApply':
      await openChat(el.dataset.option,true);
      el.textContent='Check your terminal ↗';
      return;
    case 'nav': return panel(listMode || 'queue');
    case 'find': return panel('find');
    case 'queue': case 'ready': return panel(action);
    case 'jump': {
      if (dialog.open) dialog.close();
      const target=group(el.dataset.name);
      return jump(target,listMode==='ready' ? target.options.find(o=>o.test?.state==='ready')?.id : null,true);
    }
    case 'dismiss': $('pcReceipt').hidden=true; return;
    case 'handoff': await navigator.clipboard.writeText(handoff); el.textContent='Copied'; return;
    case 'notice': return jump(group(notice.name),notice.card);
    case 'fit': return frame(current?[current]:[]);

    case 'in': return zoom(1.25);
    case 'out': return zoom(.8);
    case 'actual': return zoom(1/camera.z);
    case 'close': return dialog.close();
    case 'post': return compose();
    case 'revision': return compose(g,c);
    case 'add': return compose(g);
    case 'details': return details(g);
    case 'compare': return compare(g);
    case 'asset': dialog.close(); return window.__library.select(el.dataset.item);
    case 'copy': {
      const u=new URL('/', location.href);
      u.searchParams.set('tab','proposals'); u.searchParams.set('proposal',g.name);
      if (c) u.searchParams.set('card',c.id);
      await navigator.clipboard.writeText(u.href);
      el.textContent='Copied'; return;
    }
    case 'review': case 'comment': case 'testInfo': {
      const last = c.comments.at(-1);
      const target=pinDrafts.get(key(g,c))?.pins.at(-1) || pinsOf(last).at(-1);
      if (action==='comment' && target && (c.state!=='applied' || pinDrafts.has(key(g,c)) || last.revision>c.report?.revision))
        views.set(viewKey(g,c),target.view);
      return review(g,c,action==='comment',undefined,note);
    }
    case 'view': case 'seek': case 'locatePin': {
      const slot=Number(el.dataset.slot);
      views.set(viewKey(g,c),action==='locatePin'?batch.pins[slot].view:Number(el.dataset.index));
      if (nodes.has(g.name)) updateCard(g,c,nodes.get(g.name).cards.get(c.id));
      const placing=batch?.placing;
      review(g,c,false,el.dataset.time,note);
      if (placing && !context.batch.placing) {context.batch.placing=true; context.renderDraft();}
      if (action==='locatePin') $('pcDraftPins').querySelectorAll('input')[slot]?.focus();
      if (el.dataset.spot) dialog.querySelector(`.pc-pin[aria-label="Pin ${el.dataset.spot}"]`)?.focus();
      return;
    }
    case 'prev': case 'nextView':
      views.set(viewKey(g,c),(viewOf(g,c)+(action==='prev'?-1:1)+c.images.length)%c.images.length);
      return updateCard(g,c,nodes.get(g.name).cards.get(c.id));
    case 'wipe': return wipe(el.closest('.pc-media'),g);
    case 'select':
      if (selectedGroup!==g.name) selection.clear();
      selectedGroup=g.name;
      if (selection.has(c.id)) selection.delete(c.id); else selection.add(c.id);
      draw();
      if (selection.size===1) window.__hoardToast?.('Select another card to compare or combine. Use Accept to choose this version.');
      return;
    case 'pin':
      batch.placing=!batch.placing;
      return context.renderDraft();
    case 'removePin':
      batch.pins.splice(Number(el.dataset.slot),1);
      return context.renderDraft();
    case 'stamp':
      stamp=dialog.querySelector('video').currentTime;
      $('pcAnchor').textContent='At '+stamp.toFixed(2)+' seconds'; return;
    case 'send': {
      const pins=batch.pins.map(p=>({...p,note:p.note.trim()}));
      if (!note && !pins.length) throw new Error('Write a note or place a pin before sending.');
      const anchor=pins.length===1?'Pin saved on view '+(pins[0].view+1):pins.length?pins.length+' pins saved together':
        stamp!=null?'Note saved at '+stamp.toFixed(2)+' s':'Note saved';
      const change={action:'comment',note};
      if (pins.length===1 && !pins[0].note && note) Object.assign(change,{view:pins[0].view,pin:pins[0].pin});
      else if (pins.length) change.pins=pins;
      else if (stamp!=null) Object.assign(change,{view:viewOf(g,c),seconds:stamp});
      const signature=JSON.stringify(change);
      if (batch.signature!==signature) Object.assign(batch,{signature,id:crypto.randomUUID(),revision:g.revision});
      dialog.inert=true;
      try { await save({...change,request_id:batch.id,revision:batch.revision},g,c); }
      finally { dialog.inert=false; }
      pinDrafts.delete(key(g,c));
      const offset=c.comments.flatMap(pinsOf).length;
      const extra=[note,...pins.map((p,i)=>`Pin ${offset+i+1} · view ${p.view+1} · ${p.pin.map(n=>Math.round(n*100)+'%').join(', ')} ${p.note}`)].filter(Boolean).join('\n');
      dialog.close(); receipt(g,c,anchor,extra,true); return;
    }
    case 'combine': case 'again': {
      const parents=action==='combine'?[...selection]:[c.id];
      show(action==='combine'?'Combine choices':'Request another version',`<div class="pc-pad"><p>${esc(parents.map(id=>card(g,id).title).join(' + '))}</p>
        <textarea id="pcNote" maxlength="4000" placeholder="Optional direction">${esc(note)}</textarea>
        <div class="pc-row">${button('request','Send request','','class="pc-primary"')}</div></div>`,g,c);
      context.request={action,parents}; return;
    }
    case 'request':
      await save({...context.request,note},g,c); selection.clear(); draw(); dialog.close();
      receipt(g,c,'Revision request saved on the board.',note); return;
    case 'link':
      await save({action,other:$('pcRelated').value},g); return details(group(g.name));
    case 'archive': case 'clear_request':
      await save({action},g); dialog.close(); return group(g.name).archived ? panel('find') : jump(group(g.name));
    case 'reopen': case 'test': case 'cancel': case 'accept': case 'request_apply': case 'reject': {
      const switchPick=action==='accept' && g.exclusive && g.options.some(other=>other!==c && ['accepted','applied'].includes(other.state));
      if (switchPick && !window.confirm('Replace the current choice? This will not undo work already done.')) return;
      await save({action,note,switch:switchPick},g,c);
      if (dialog.open) dialog.close();
      const saved=card(group(g.name),c.id);
      const choiceOnly=action==='accept' && saved?.needs_approval;
      const restoring=c.test?.state==='ready' && saved?.test?.state==='restore';
      const message={
        accept: choiceOnly?'Accepted · Approve the build after testing.':'Accepted',
        request_apply:c.recipient?'Implementation requested':'Build approved',
        reject: saved?.test ? 'Rejected · Restoration requested.' : 'Rejected · Kept in history.',
        reopen: restoring?'Reopened · Restoration requested.':'Reopened for review.',
        cancel: saved?.test ? 'Restoration requested.' : 'Test cancelled.',
        test: c.move?'Test requested · In Unreal, choose Hoard → Proposal tests.':'Test requested'
      }[action];
      const notify=restoring ? !c.move : !choiceOnly && ['test','accept','request_apply'].includes(action);
      receipt(g,c,message,note,notify);
      return;
    }
  }
}
root.onclick = async e => {
  if (e.target.closest('video,input,textarea,select')) return;

  const el=e.target.closest('[data-do]');
  if (!el || el.disabled) return;
  const inDialog=dialog.contains(el);
  const g=inDialog?context?.g:group(el.closest('.pc-group')?.dataset.name);
  const c=card(g,el.dataset.id || el.closest('.pc-card')?.dataset.card) || (inDialog?context?.c:null);
  if (g) active=g.name;
  if (!['review','close'].includes(el.dataset.do)) el.disabled=true;
  try { await run(el.dataset.do,el,g,c); }
  catch (error) {warn(error.message);}
  finally {el.disabled=false;}
};
root.onkeydown=e=>{
  if (dialog.open || e.target.closest('input,textarea,select,video')) return;
  if (e.key==='Escape') {showActivity(false); selection.clear(); draw();}
  if (e.key==='Enter' && e.target.matches('.pc-media')) e.target.click();
  if (active && e.key.toLowerCase()==='f' && !e.metaKey && !e.ctrlKey) root.querySelector('[data-do=fit]').click();
};
$('pcQuery').oninput=renderList;
$('propSide').ondragover=area.ondragover=e=>e.preventDefault();
$('propSide').ondrop=area.ondrop=e=>{
  e.preventDefault();
  if (e.dataTransfer.files.length) compose(group(e.target.closest('.pc-group')?.dataset.name),null,e.dataTransfer.files);
};
window.__proposals={reload,show:()=>{tools();draw();}};
reload();
