import {createAssetView} from './assets.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2);
const clone = v => JSON.parse(JSON.stringify(v));
async function request(path, body) {
  const r = await fetch(path, body === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if (!r.ok) {
    if (r.status === 409) throw new Error('Library changed elsewhere. Reloaded the latest version.');
    const result = await r.json().catch(() => ({}));
    throw new Error(result.error || 'Request failed (' + r.status + ').');
  }
  return r.json();
}
export async function mountCollections(root, {sendToBoard, openOnBoard, compact=false}={}) {
  const generation=Symbol(); root._hcGeneration=generation;
  const live=()=>root._hcGeneration===generation;
  root.classList.add('hc','hc-root');
  root.classList.toggle('compact',compact);
  root.tabIndex = -1;
  let items=[], byId=new Map(), archiveSet=new Set(), revision=0, data={}, history=[], scope='all', selected=new Set(), query='', sort='manual', limit=100, dialog=null, message='', busy=false, drag=null;
  const hoard = createAssetView({request, esc, render:()=>render(), openOnBoard, notify:m=>{message=m;render();}});
  const normalize = d => ({aliases:{},archived:[],collections:[],...d});
  const label = a => data.aliases[a.uid] || a.name || a.id;
  const coll = id => data.collections.find(c=>c.id===id);
  const title = () => scope==='hoard'?'Hoard assets':scope==='all'?'All assets':scope==='archive'?'Archive':scope.startsWith('source:')?scope.slice(7):coll(scope)?.name || 'All assets';
  const archived = a => archiveSet.has(a.uid);
  const asset = id => byId.get(id);
  const children = parent => data.collections.filter(c=>(c.parent||null)===(parent||null)).sort((a,b)=>(a.rank??0)-(b.rank??0)||a.name.localeCompare(b.name));
  const orderTree = (parent=null,depth=0,seen=new Set()) => children(parent).flatMap(c=>{
    if(seen.has(c.id)) return [];
    seen.add(c.id); return [{...c,depth},...orderTree(c.id,depth+1,seen)];
  });
  async function reload() {
    const assetsLoaded=hoard.load();
    const [lib,ws]=await Promise.all([request('/api/catalogue'),request('/api/workspace/library')]);
    await assetsLoaded;
    if(revision !== ws.revision) history=[];
    items=lib.items||[]; byId=new Map(items.map(a=>[a.uid,a])); revision=ws.revision; data=normalize(ws.data||{}); archiveSet=new Set(data.archived);
    if(!['all','archive','hoard'].includes(scope)&&!scope.startsWith('source:')&&!coll(scope)) scope='all';
    if(scope==='hoard'&&!hoard.available) scope='all';
    selected=new Set([...selected].filter(id=>byId.has(id)));
  }
  async function save(change, undo=false) {
    if(busy) return;
    busy=true;
    const before=clone(data), next=clone(data);
    try {
      if(undo) { if(!history.length) return; Object.assign(next,clone(history[history.length-1])); }
      else change(next);
      const result=await request('/api/workspace/library',{revision,data:next});
      revision=result.revision; data=normalize(result.data||next); archiveSet=new Set(data.archived);
      if(undo) history.pop(); else {history.push(before); if(history.length>50) history.shift();}
      message=undo?'Undone.':'Library updated.';
      window.dispatchEvent(new CustomEvent('hoard-library-changed'));
    } catch(e) {message=e.message; history=[]; await reload().catch(()=>{});}
    finally {busy=false; dialog=null; render();}
  }
  function list() {
    let a=items.filter(x=>!x.aliasOf && (scope==='archive'?archived(x):!archived(x)));
    if(scope.startsWith('source:')) a=a.filter(x=>String(x.source)===scope.slice(7));
    else if(!['all','archive'].includes(scope)) {
      const members=coll(scope)?.members||[]; const rank=new Map(members.map((id,i)=>[byId.get(id)?.aliasOf||id,i]));
      a=a.filter(x=>rank.has(x.uid)); if(sort==='manual') a.sort((x,y)=>rank.get(x.uid)-rank.get(y.uid));
    }
    const q=query.trim().toLowerCase();
    if(q) a=a.filter(x=>[label(x),x.name,x.id,x.path,x.source,x.tab,...Object.entries(x.tags||{}).flat()].join(' ').toLowerCase().includes(q));
    if(sort==='name') a.sort((x,y)=>label(x).localeCompare(label(y)));
    return a;
  }
  function nav(id,name,depth=0,icon='▱') {
    return `<button class="hc-nav ${scope===id?'active':''}" data-nav="${esc(id)}" style="padding-left:${8+depth*15}px" ${!['all','archive','hoard'].includes(id)&&!id.startsWith('source:')?`draggable="true" data-coll="${esc(id)}"`:''}><span>${icon}</span><span>${esc(name)}</span></button>`;
  }
  function tile(a) {
    const selectedClass=selected.has(a.uid)?'selected':'';
    const src='/thumb/'+encodeURIComponent(a.thumbId||a.id)+'?s=256';
    return `<div class="hc-tile ${selectedClass}" tabindex="0" role="option" aria-selected="${!!selectedClass}" draggable="true" data-item="${esc(a.uid)}">
      <div class="hc-art"><span class="hc-fallback">◇</span>${a.thumb&&!a.offline?`<img loading="lazy" src="${esc(src)}" alt="">`:''}
      ${a.offline||archived(a)?`<span class="hc-badge">${a.offline?'Offline':'Archived'}</span>`:''}</div>
      <div class="hc-tile-label"><strong>${esc(label(a))}</strong><small>${esc(a.source||a.tab||'Asset')}</small></div></div>`;
  }
  function render() {
    if(!live())return;
    const scrollTop=root.querySelector('.hc-scroll')?.scrollTop||0;
    const rows=list(), tree=orderTree(), active=[...selected].map(asset).filter(Boolean), a=active[0];
    const sources=[...new Set(items.map(x=>x.source).filter(Boolean))].sort();
    root.innerHTML=`
      <header class="hc-top workspace-head"><h1>Library</h1><input class="hc-search" type="search" aria-label="Search library" placeholder="Search names, filenames and tags" value="${esc(query)}">
      <button data-act="undo" ${history.length?'':'disabled'}>Undo</button></header>
      <div class="hc-body"><aside class="hc-side">${hoard.available?`<div class="hc-section">Storyboard</div>${nav('hoard','Hoard assets',0,'◆')}<div class="hc-section" style="margin-top:12px">Collections`:'<div class="hc-section">Collections'} <button data-act="new" title="New collection">＋</button></div>
      ${nav('all','All assets',0,'▦')}${tree.map(c=>nav(c.id,c.name,c.depth)).join('')}${nav('archive','Archive',0,'▣')}
      <div class="hc-section" style="margin-top:16px">Sources · Read only</div>${sources.map(s=>nav('source:'+s,s,0,'◈')).join('')}</aside>
      <section class="hc-main"><div class="hc-mobile"><select class="hc-scope" aria-label="Collection">
      ${[...(hoard.available?[['hoard','Hoard assets']]:[]),['all','All assets'],...tree.map(c=>[c.id,'　'.repeat(c.depth)+c.name]),['archive','Archive'],...sources.map(s=>['source:'+s,s])].map(([id,n])=>`<option value="${esc(id)}" ${scope===id?'selected':''}>${esc(n)}</option>`).join('')}</select> <button data-act="new">＋</button></div>
      ${scope==='hoard'?hoard.main(query):`
      <div class="hc-heading"><h2>${esc(title())}</h2><span class="hc-muted">${rows.length.toLocaleString()} assets</span>
      <select class="hc-sort" aria-label="Sort"><option value="manual" ${sort==='manual'?'selected':''}>Manual order</option><option value="name" ${sort==='name'?'selected':''}>Name</option></select>
      ${coll(scope)?'<button data-act="collection">Collection options</button>':''}</div>
      <div class="hc-scroll"><div class="hc-grid" role="listbox" aria-label="Assets" aria-multiselectable="true">${rows.slice(limit-100,limit).map(tile).join('')}</div>
      ${rows.length===0?'<div class="hc-empty">No assets in this view.</div>':''}
      ${limit>100||rows.length>limit?`<div class="hc-pages"><button data-act="prev" ${limit<=100?'disabled':''}>Previous</button><span class="hc-muted">${limit-99}–${Math.min(limit,rows.length)} of ${rows.length}</span><button data-act="more" ${rows.length<=limit?'disabled':''}>Next</button></div>`:''}</div>
      ${a?`<div class="hc-detail"><strong>${active.length>1?active.length+' assets selected':esc(label(a))}</strong>
      ${active.length===1?`<div class="hc-path">Original: ${esc(a.filename || a.name)}<br>${esc(a.path||a.id)}</div>`:''}
      <div class="hc-actions">
      ${sendToBoard?'<button class="hc-primary" data-act="board">Add to board</button>':''}
      ${active.length===1?'<button data-act="rename">Rename in Hoard</button><button data-act="reset">Reset name</button>':''}
      ${active.length===1&&!a.offline?'<button data-act="reveal">Open location</button>':''}
      <button data-act="add">Add to collection</button>
      ${coll(scope)?'<button data-act="move">Move to</button><button data-act="remove">Remove from collection</button>':''}
      ${scope==='archive'?'<button data-act="restore">Restore</button>':'<button data-act="archive">Archive</button>'}
      ${active.length===1&&a.offline?'<button data-act="relink">Locate / relink</button>':''}
      </div></div>`:''}
      `}
      <div class="hc-foot" role="status">${esc(message||'Select an asset to see its details. Drag assets to collections to add them.')}</div></section></div>
      ${dialog?dialogHTML():''}`;
    const scroll=root.querySelector('.hc-scroll'); if(scroll)scroll.scrollTop=scrollTop;
    root.querySelectorAll('.hc-art img').forEach(img=>img.onerror=()=>img.remove());
    if(dialog) root.querySelector('.hc-dialog input, .hc-dialog select, .hc-dialog button')?.focus();
    else if(hoard.dialogOpen) root.querySelector('[data-ha-form] input, [data-ha-form] select')?.focus();
  }
  function dialogHTML() {
    const {type}=dialog;
    if(type==='options') return optionsHTML();
    if(type==='location') return `<div class="hc-overlay"><div class="hc-dialog" role="dialog" aria-modal="true"><strong>Asset location</strong><input type="text" readonly value="${esc(dialog.path)}"><div class="hc-muted">Select and copy the folder path.</div><button data-act="cancel">Close</button></div></div>`;
    let heading='', body='', confirm='Save';
    if(type==='new'||type==='rename'||type==='renameColl') {
      heading=type==='new'?'New collection':type==='rename'?'Rename in Hoard':'Rename collection';
      body=`<input name="name" type="text" maxlength="160" value="${esc(dialog.value||'')}" placeholder="Name" required>`;
      if(type==='new') body+=`<label class="hc-muted">Parent collection</label>${collectionSelect('parent',true,dialog.parent)}`;
      if(type==='rename') body+='<div class="hc-muted">Changes the shared library label. The original filename stays unchanged.</div>';
    } else if(type==='add'||type==='move'||type==='parent') {
      heading=type==='add'?'Add to collection':type==='move'?'Move to collection':'Move collection';
      body=collectionSelect('target',type==='parent',type==='parent'?coll(scope)?.parent:null);
      body+=`<div class="hc-muted">${type==='add'?'Existing memberships are kept.':type==='move'?'Removes membership from the current collection.':'Choose a new parent.'}</div>`;
    } else if(type==='deleteColl') {
      heading='Remove collection'; confirm='Remove collection';
      body=`<div>Remove ${esc(title())} and its nested collections? Assets remain in All assets.</div>`;
    } else if(type==='archive'||type==='remove') {
      heading=type==='archive'?'Archive in Hoard':'Remove from collection'; confirm=heading;
      body=`<div>${type==='archive'?'Hide':'Remove'} ${selected.size} selected asset(s) ${type==='archive'?'from normal browsing.':'from '+esc(title())+'.'} You can undo this action.</div>`;
    } else if(type==='relink') {
      heading='Relink offline asset'; confirm='Relink';
      body=`<div class="hc-muted">Choose an online asset to replace the locator. Compare the original and new paths before confirming.</div>
      <div class="hc-path">Original: ${esc(asset([...selected][0])?.path||asset([...selected][0])?.id)}</div>
      <input type="search" name="find" placeholder="Search online assets"><select name="target" size="6" required>${relinkOptions('')}</select><div class="hc-path" data-compare></div>`;
    }
    return `<div class="hc-overlay"><form class="hc-dialog" role="dialog" aria-modal="true" aria-label="${esc(heading)}"><strong>${esc(heading)}</strong>${body}
      <div class="hc-actions"><button type="submit" class="hc-primary">${esc(confirm)}</button><button type="button" data-act="cancel">Cancel</button></div></form></div>`;
  }
  function collectionSelect(name, allowRoot, current) {
    return `<select name="${name}" ${allowRoot?'':'required'}>${allowRoot?'<option value="">Library root</option>':''}
    ${orderTree().filter(c=>dialog?.type!=='parent'||!isDescendant(c.id,scope)).map(c=>`<option value="${esc(c.id)}" ${current===c.id?'selected':''}>${esc('　'.repeat(c.depth)+c.name)}</option>`).join('')}</select>`;
  }
  function relinkOptions(q) {
    const s=q.toLowerCase(), current=[...selected][0];
    return '<option value="">Choose a target</option>'+items.filter(a=>!a.offline&&!a.aliasOf&&a.tab===asset(current)?.tab&&a.uid!==current&&[label(a),a.id,a.path].join(' ').toLowerCase().includes(s)).slice(0,250).map(a=>`<option value="${esc(a.uid)}">${esc(label(a)+' · '+(a.path||a.id))}</option>`).join('');
  }
  function isDescendant(id, ancestor) {
    let c=coll(id), seen=new Set();
    while(c&&!seen.has(c.id)) {if(c.id===ancestor)return true; seen.add(c.id); c=coll(c.parent);}
    return false;
  }
  function open(type, extra={}) {dialog={type,...extra}; render();}
  function choose(id,e={}) {
    if(e.ctrlKey||e.metaKey) {if(selected.has(id))selected.delete(id);else selected.add(id);}
    else if(e.shiftKey&&selected.size) {
      const ids=list().map(a=>a.uid), start=ids.indexOf([...selected].at(-1)), end=ids.indexOf(id);
      if(start>=0&&end>=0) ids.slice(Math.min(start,end),Math.max(start,end)+1).forEach(i=>selected.add(i)); else selected.add(id);
    } else selected=new Set([id]);
    render();
    root.querySelector('[data-item="'+CSS.escape(id)+'"]')?.focus({preventScroll:true});
  }
  function setScope(id) {scope=id; selected.clear(); limit=100; message='';const sc=root.querySelector('.hc-scroll');if(sc)sc.scrollTop=0; render();}
  function send() {
    const chosen=[...selected].map(asset).filter(Boolean);
    chosen.forEach(a=>sendToBoard?.({...a,label:label(a)}));
    message=chosen.length+' asset(s) sent to board.'; render();
  }
  function addMembers(d,id,ids) {
    const c=d.collections.find(x=>x.id===id); if(!c)return;
    c.members=[...new Set([...(c.members||[]),...ids])];
  }
  function act(action) {
    if(action==='undo') return save(()=>{},true);
    if(action==='new') return open('new',{parent:coll(scope)?.id});
    if(action==='collection') return open('options');
    if(action==='more'||action==='prev') {limit=Math.max(100,limit+(action==='more'?100:-100));const sc=root.querySelector('.hc-scroll');if(sc)sc.scrollTop=0;return render();}
    if(action==='cancel') {dialog=null;return render();}
    if(action==='board') return send();
    if(action==='reveal') {
      const id=[...selected][0]; if(!id)return;
      return request('/api/reveal',{uid:id}).then(r=>{if(r.opened){message='Location opened.';render();}else open('location',{path:r.path});}).catch(e=>{message=e.message;render();});
    }
    if(action==='rename') return open('rename',{value:label(asset([...selected][0]))});
    if(['add','move','archive','remove','relink'].includes(action)) {
      if(action==='remove'&& !coll(scope))return;
      if(action==='add'||action==='move') {
        if(!data.collections.length) {message='Create a collection first.';return render();}
      }
      return open(action);
    }
    if(action==='restore') return save(d=>{d.archived=d.archived.filter(id=>!selected.has(id));});
    if(action==='reset') {dialog=null;return save(d=>{delete d.aliases[[...selected][0]];});}
    if(action==='renameColl') return open('renameColl',{value:coll(scope)?.name});
    if(action==='parent') return open('parent');
    if(action==='deleteColl') return open('deleteColl');
    if(action==='up'||action==='down') {
      const c=coll(scope); if(!c)return;
      const siblings=children(c.parent), i=siblings.findIndex(x=>x.id===c.id), j=i+(action==='up'?-1:1);
      if(j<0||j>=siblings.length)return;
      [siblings[i],siblings[j]]=[siblings[j],siblings[i]];
      return save(d=>siblings.forEach((s,k)=>{d.collections.find(x=>x.id===s.id).rank=k;}));
    }
  }
  function optionsHTML() {
    return `<div class="hc-overlay"><div class="hc-dialog" role="dialog" aria-modal="true"><strong>Collection options</strong>
    <div class="hc-actions">${[['renameColl','Rename'],['parent','Change parent'],['up','Move up'],['down','Move down'],['deleteColl','Remove collection']].map(([a,n])=>`<button data-act="${a}">${n}</button>`).join('')}
    <button data-act="cancel">Close</button></div></div></div>`;
  }
  async function submit(form) {
    const f=new FormData(form), type=dialog.type, ids=[...selected];
    if(type==='relink') {
      const target=f.get('target'); if(!target)return;
      busy=true;
      try {
        await request('/api/relink',{uid:ids[0],target_uid:target});
        await reload(); message='Asset relinked.'; window.dispatchEvent(new CustomEvent('hoard-library-changed'));
      } catch(e) {message=e.message;}
      finally {busy=false;dialog=null;render();}
      return;
    }
    if(['new','rename','renameColl'].includes(type)&&!String(f.get('name')||'').trim())return;
    if(type==='new') {
      const id=uid(), name=String(f.get('name')).trim(), parent=f.get('parent')||null;
      await save(d=>d.collections.push({id,name,parent,rank:d.collections.length,members:[]}));
      if(coll(id))setScope(id);
      return;
    }
    if(type==='rename') return save(d=>{d.aliases[ids[0]]=String(f.get('name')).trim();});
    if(type==='renameColl') return save(d=>{d.collections.find(c=>c.id===scope).name=String(f.get('name')).trim();});
    if(type==='parent') {
      const target=f.get('target')||null;
      if(target&&isDescendant(target,scope))return;
      return save(d=>{d.collections.find(c=>c.id===scope).parent=target;});
    }
    if(type==='add'||type==='move') {
      const target=f.get('target'); if(!target)return;
      return save(d=>{addMembers(d,target,ids); if(type==='move'&&target!==scope) {const c=d.collections.find(x=>x.id===scope);if(c)c.members=(c.members||[]).filter(id=>!selected.has(byId.get(id)?.aliasOf||id));}});
    }
    if(type==='archive') return save(d=>{d.archived=[...new Set([...d.archived,...ids])];});
    if(type==='remove') return save(d=>{const c=d.collections.find(x=>x.id===scope);if(c)c.members=(c.members||[]).filter(id=>!selected.has(byId.get(id)?.aliasOf||id));});
    if(type==='deleteColl') {
      const remove=new Set(data.collections.filter(c=>isDescendant(c.id,scope)).map(c=>c.id));
      await save(d=>{d.collections=d.collections.filter(c=>!remove.has(c.id));});
      if(!coll(scope))setScope('all');
    }
  }
  root.onclick = e => {
    if(scope==='hoard'&&hoard.click(e.target)) {e.preventDefault();return;}
    const action=e.target.closest('[data-act]')?.dataset.act;
    if(action) {e.preventDefault();act(action);return;}
    const n=e.target.closest('[data-nav]'); if(n) {setScope(n.dataset.nav);return;}
    const t=e.target.closest('[data-item]'); if(t) {choose(t.dataset.item,e);root.querySelector('[data-item="'+CSS.escape(t.dataset.item)+'"]')?.focus({preventScroll:true});}
  };
  root.onsubmit = e => {e.preventDefault(); if(e.target.hasAttribute?.('data-ha-form'))hoard.submit(e.target); else if(dialog)submit(e.target);};
  root.onchange = e => {
    if(scope==='hoard'&&hoard.change(e.target))return;
    if(e.target.matches('.hc-scope')) setScope(e.target.value);
    else if(e.target.matches('.hc-sort')) {sort=e.target.value;render();}
    else if(e.target.matches('.hc-dialog select[name=target]')&&dialog?.type==='relink') {
      const a=asset(e.target.value); root.querySelector('[data-compare]').textContent=a?'New: '+(a.path||a.id):'';
    }
  };
  let timer;
  root.oninput = e => {
    if(scope==='hoard'&&hoard.input(e.target))return;
    if(e.target.matches('.hc-search')) {
      query=e.target.value; limit=100; clearTimeout(timer);
      timer=setTimeout(()=>{
        if(!root.isConnected||!live())return;
        const current=root.querySelector('.hc-search'), focused=document.activeElement===current;
        const pos=current?.selectionStart;
        render(); if(focused) {const s=root.querySelector('.hc-search');s.focus();try{s.setSelectionRange(pos,pos);}catch{}}
      },150);
    } else if(e.target.matches('.hc-dialog input[name=find]')) {
      root.querySelector('.hc-dialog select[name=target]').innerHTML=relinkOptions(e.target.value);
      root.querySelector('[data-compare]').textContent='';
    }
  };
  root.onkeydown = e => {
    if(e.key==='Escape'&&dialog) {e.preventDefault();dialog=null;render();return;}
    if(scope==='hoard') {if(e.key==='Escape'&&hoard.escape())e.preventDefault();return;}
    if(e.target.closest('input,textarea,select,[contenteditable=true]')||dialog)return;
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z') {e.preventDefault();act('undo');return;}
    if(e.key==='F2'&&selected.size===1) {e.preventDefault();act('rename');return;}
    if((e.key==='Delete'||e.key==='Backspace')&&selected.size) {
      e.preventDefault();
      if(scope==='archive')act('restore'); else if(coll(scope))act('remove'); else act('archive');
      return;
    }
    const t=e.target.closest('[data-item]');
    if(t&&(e.key==='Enter'||e.key===' ')) {e.preventDefault();choose(t.dataset.item,e);return;}
    if(t&&['ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(e.key)) {
      const tiles=[...root.querySelectorAll('[data-item]')], i=tiles.indexOf(t);
      const columns=Math.max(1,Math.round(root.querySelector('.hc-grid').clientWidth/(t.clientWidth+12)));
      const step={ArrowRight:1,ArrowLeft:-1,ArrowUp:-columns,ArrowDown:columns}[e.key];
      const next=tiles[i+step]; if(next) {e.preventDefault();choose(next.dataset.item,e);root.querySelector('[data-item="'+CSS.escape(next.dataset.item)+'"]')?.focus();}
    }
  };
  function clearDrop() {
    root.querySelectorAll('.hc-drop-add,.hc-before,.hc-after').forEach(n=>n.classList.remove('hc-drop-add','hc-before','hc-after'));
  }
  root.ondragstart = e => {
    const t=e.target.closest('[data-item]'), c=e.target.closest('[data-coll]');
    if(t) {
      const id=t.dataset.item;
      if(!selected.has(id))selected=new Set([id]);
      drag={type:'assets',ids:[...selected]};
      const a=asset(id);
      e.dataTransfer.setData('application/x-hoard-item',JSON.stringify({...a,label:label(a)}));
      e.dataTransfer.setData('text/plain',label(a));
    } else if(c) {
      drag={type:'collection',id:c.dataset.coll};
      e.dataTransfer.setData('application/x-hoard-collection',drag.id);
    } else return;
    e.dataTransfer.effectAllowed='copyMove';
  };
  function dropTarget(e) {
    const c=e.target.closest('[data-coll]'), t=e.target.closest('[data-item]');
    if(c&&drag?.type==='assets') return {el:c,mode:'add',id:c.dataset.coll};
    if(c&&drag?.type==='collection'&&!isDescendant(c.dataset.coll,drag.id)) {
      const r=c.getBoundingClientRect(), fraction=(e.clientY-r.top)/r.height;
      return {el:c,mode:fraction<.25?'before':fraction>.75?'after':'add',id:c.dataset.coll};
    }
    if(t&&drag?.type==='assets'&&coll(scope)&&sort==='manual') {
      const r=t.getBoundingClientRect();
      return {el:t,mode:e.clientX<r.left+r.width/2?'before':'after',id:t.dataset.item};
    }
    return null;
  }
  root.ondragover = e => {
    if(!drag)return;
    const dest=dropTarget(e); clearDrop(); if(!dest)return;
    e.preventDefault(); e.stopPropagation();
    e.dataTransfer.dropEffect=dest.mode==='add'&&drag.type==='assets'?'copy':'move';
    dest.el.classList.add('hc-'+(dest.mode==='add'?'drop-add':dest.mode));
    message=dest.mode==='add'?'Add to '+(coll(dest.id)?.name||'collection'):'Insert '+dest.mode+' '+(coll(dest.id)?.name||label(asset(dest.id)));
    const foot=root.querySelector('.hc-foot'); if(foot)foot.textContent=message;
  };
  root.ondrop = e => {
    if(!drag)return;
    const dest=dropTarget(e), current=drag; drag=null;clearDrop();
    if(!dest)return;
    e.preventDefault();e.stopPropagation();
    if(current.type==='assets'&&dest.mode==='add') return save(d=>addMembers(d,dest.id,current.ids));
    if(current.type==='assets') {
      if(current.ids.includes(dest.id))return;
      return save(d=>{
        const c=d.collections.find(x=>x.id===scope); if(!c)return;
        const members=(c.members||[]).filter(id=>!current.ids.includes(id));
        let i=members.indexOf(dest.id); if(i<0)return;
        members.splice(i+(dest.mode==='after'?1:0),0,...current.ids); c.members=members;
      });
    }
    if(current.id===dest.id)return;
    return save(d=>{
      const c=d.collections.find(x=>x.id===current.id), target=d.collections.find(x=>x.id===dest.id);
      if(!c||!target)return;
      if(dest.mode==='add') {c.parent=target.id;c.rank=children(target.id).length;return;}
      c.parent=target.parent||null;
      const siblings=d.collections.filter(x=>(x.parent||null)===c.parent&&x.id!==c.id).sort((a,b)=>(a.rank??0)-(b.rank??0));
      const i=siblings.findIndex(x=>x.id===target.id);
      siblings.splice(i+(dest.mode==='after'?1:0),0,c);siblings.forEach((x,k)=>x.rank=k);
    });
  };
  root.ondragend = () => {drag=null;clearDrop();};
  root.innerHTML='<div class="hc-empty">Loading library…</div>';
  const refresh=async()=>{try {await reload(); if(live())render();} catch(e) {if(live())root.innerHTML='<div class="hc-empty hc-error">'+esc(e.message)+'</div>';}};
  await refresh();
  return {refresh, destroy(){if(live()){root._hcGeneration=null;root.classList.remove('hc','hc-root','compact');root.onclick=root.onsubmit=root.onchange=root.oninput=root.onkeydown=root.ondragstart=root.ondragover=root.ondrop=root.ondragend=null;}}};
}
