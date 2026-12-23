import {modes,library,instance,emptyFrame,copyTemplate,customize,range,promptFor,setPrompt,unused,
  startsWithConcept,assertIdle,assertNoFlow,moveGate,removeGate} from './gates.js';

export function gatePanel({board:b,data,stages,legacy,dialog,modal,close,edit,button,submit,esc,uid,run,reset}) {
  const btn = (action,label,value,disabled=false) => button(action,label,'',{value,disabled,css:'sb-quiet'});
  const check = (name,label,checked) => `<label class="sb-check"><input name="${name}" type="checkbox"${checked ? ' checked':''}>${esc(label)}</label>`;
  const option = (value,label,selected) => `<option value="${esc(value)}"${selected ? ' selected':''}>${esc(label)}</option>`;
  const busy = () => Object.values(b.frames).some(f => f.run && !f.run.error);
  function mutate(fn, check = assertIdle) {
    check(b);
    close();
    edit(() => { fn(); reset(); });
    list();
  }
  function move(id,index) {
    mutate(() => moveGate(b,id,index), assertNoFlow);
  }
  function restore(id) {
    const [item] = b.removedGates.splice(b.removedGates.findIndex(r=>r.gate.id===id),1);
    b.gates.splice(item.index,0,item.gate);
    b.frames[id] = item.frame;
    (b.links ||= []).push(...item.links.filter(l=>b.frames[l.from.stage] && b.frames[l.to.stage]));
  }
  // A gate that was removed comes back with its work.
  function use(kind) {
    const old = b.removedGates?.find(r=>r.gate.kind===kind);
    if (old) return restore(old.gate.id);
    const gate = instance(b.mode,kind,'g_'+uid());
    b.gates.splice(unused(b).find(d=>d.kind===kind).at,0,gate);
    b.frames[gate.id] = emptyFrame(gate);
  }
  function access() {
    return `<label>Paired agent access<select name="client" ${busy() || b.flow ? 'disabled' : ''}>
      ${[['all','All paired agents'],['','Off · Private'],['claude','All · Prefer Claude Code'],['codex','All · Prefer Codex'],['antigravity','All · Prefer Antigravity']].map(([key,name]) => option(key,name,(b.control ?? 'all')===key)).join('')}</select>
      <span class="sb-fieldhint">Workspace agents can see cards and request drafts. A preference only sets the default for manual runs. Off also hides linked boards. Private notes stay private.</span></label>`;
  }
  function bindAccess() {
    const client = dialog.querySelector('[name=client]');
    client.onchange = () => {
      if (!busy() && !b.flow) edit(()=>{ b.control = client.value; },'Agent access updated');
    };
  }
  function list() {
    if (!b.gates) {
      modal({title:'Customize gates',description:'Keep the current order, cards and approvals. Unlock all sections and choose which ones need review.',
        body:access()+'<p>Opening a gate will only show its contents. Use Run when you want the agent to start work.</p>',
        footer:submit('Customize this board'),onSubmit:() => mutate(() => customize(b,stages,legacy))});
      bindAccess();
      return;
    }
    const locked = busy() || !!b.flow;
    const rest = unused(b);
    const top = startsWithConcept(b) ? 1 : 0;  // the first place a gate can move to
    const off = at => rest.filter(d => d.at === at).map(d => `<div class="sb-gate-row sb-gate-off">
      <span class="sb-gate-index">–</span><span class="sb-gate-name">${esc(d.label)}</span>
      ${btn('gate-use','+ Add',d.kind,locked)}</div>`).join('');
    const rows = b.gates.map((g,i) => off(i) + `<div class="sb-gate-row" data-gate="${esc(g.id)}" draggable="${!b.flow && i >= top}">
      <span class="sb-gate-index">${i+1}</span>${btn('stage',g.label,g.id)}
      ${button('gate-lock',g.locked?'Unlock':'Lock','lock',{value:g.id,disabled:locked,iconOnly:true,pressed:!!g.locked,css:g.locked?'sb-primary':'sb-quiet'})}
      <span class="sb-stat">${g.review || (b.finalReview && i === b.gates.length-1) ? 'Review' : ''}</span>
      ${btn('gate-up','↑',g.id,!!b.flow || i<=top)}${btn('gate-down','↓',g.id,!!b.flow || i<top || i===b.gates.length-1)}
      ${btn('gate-edit','Edit',g.id,locked)}${btn('gate-copy','Duplicate',g.id,locked)}
      ${btn('gate-remove','Remove',g.id,locked || b.gates.length===1)}
      ${btn('gate-add','+ Gate',g.id,locked)}</div>`).join('') + off(b.gates.length);
    const removed = (b.removedGates || []).map(({gate}) => btn('gate-restore','Restore '+gate.label,gate.id,locked)).join('');
    modal({title:modes[b.mode]+' gates',css:'sb-wide',description:b.flow ? 'Stop the run to edit the sequence.' : locked ? 'Gates can still be moved. Finish or stop the run for other changes.' : 'Every gate for this kind of board. Greyed gates are not in use: + Add puts one in. Drag to reorder. Click a name to inspect its work.',
      body:`<div>${rows}</div>${removed ? '<details><summary>Removed gates</summary>'+removed+'</details>':''}
        ${rest.length ? btn('gate-use-all','Add all '+rest.length+' unused gates','',locked) : ''}
        ${btn('gate-final',b.finalReview ? 'Final review · On' : 'Final review · Off','',locked)}
        ${access()}`,
      footer:btn('gate-template','Save as template')+btn('gate-add','+ Add gate','',locked)+btn('gate-run','Run…',b.stage,locked)+submit('Done'),
      onSubmit:close});
    bindAccess();
    let source;
    for (const row of dialog.querySelectorAll('[data-gate]')) {
      row.ondragstart = e => { source = row.dataset.gate; e.dataTransfer.setData('text/plain',source); };
      row.ondragover = e => {if (source) e.preventDefault();};
      row.ondrop = e => {e.preventDefault(); if(source) move(source,Math.max(top,b.gates.findIndex(g=>g.id===row.dataset.gate)));};
    }
  }

  function configure(gate, after) {
    const tools = library(b.mode);
    const base = gate || instance(b.mode,tools[0].kind,'g_'+uid());
    modal({title:gate ? 'Edit gate' : 'Add gate',description:'Choose the closest toolset, then customize the prompt and checks.',
      body:`${gate ? '' : '<label>Toolset<select name="kind">'+tools.map(d=>option(d.kind,d.label)).join('')+'</select></label>'}
        <label>Name<input name="label" type="text" maxlength="60" required value="${esc(base.label)}"></label>
        <label>Prompt<textarea name="prompt" rows="8" maxlength="1500">${esc(promptFor(base))}</textarea>
          <span class="sb-fieldhint">Clear the box to go back to the default.</span></label>
        <label>Review checks · one per line<textarea name="checks" maxlength="1000">${esc(base.checks.join('\n'))}</textarea></label>
        ${check('review','Pause here for my review',base.review)}
        ${check('locked','Lock later agent jobs until I approve this gate',base.locked)}`,footer:btn('gates','Back')+submit(gate?'Save gate':'Add gate'),
      onSubmit(v) {
        const item = {...base,kind:gate?.kind || v.get('kind'),label:v.get('label').trim(),
          checks:v.get('checks').split('\n').map(s=>s.trim()).filter(Boolean),review:v.has('review'),locked:v.has('locked')};
        if (!item.label) throw Error('Name the gate.');
        setPrompt(item,v.get('prompt'));
        mutate(() => {
          if (gate) Object.assign(gate,item);
          else insert(item,after);
        });
      }});
    const select = dialog.querySelector('[name=kind]');
    if (select) select.onchange = () => {
      const item = tools.find(t=>t.kind===select.value);
      for (const field of ['label','checks']) dialog.querySelector('[name='+field+']').value =
        field === 'checks' ? item.checks.join('\n') : item[field];
      dialog.querySelector('[name=prompt]').value = promptFor(item);
    };
  }
  function insert(item,after) {
    const index = after ? b.gates.findIndex(g=>g.id===after)+1 : b.gates.length;
    b.gates.splice(index,0,item);
    b.frames[item.id] = emptyFrame(item);
  }
  function plan(start) {
    const options = id => b.gates.map(g=>option(g.id,g.label,g.id===id)).join('');
    modal({title:'Run gates',description:'Use the current pick where available. Review tools and missing inputs can pause the run.',
      body:`<div class="sb-inline"><label>Start<select name="start">${options(start)}</select></label>
        <label>Through<select name="end">${options(b.gates.at(-1).id)}</select></label></div>
        <label>Executor<select name="executor"><option value="">Automatic CLI</option>
          <option value="claude">Claude Code CLI</option><option value="codex">Codex CLI</option><option value="antigravity">Antigravity CLI</option>
          ${b.control && b.control !== 'all' ? option('paired','Wait for '+b.control+' via MCP',true) : ''}</select></label>
        <label>Pause for review<select name="policy"><option value="default">Use gate settings</option>
          <option value="every">Every gate</option><option value="none">Continue without approval</option></select></label>
        <label>Maximum new jobs<input name="budget" type="number" min="0" max="${b.gates.length}" value="${b.gates.length}" required></label>
        ${b.control && b.control !== 'all' ? `<details><summary>Paired GLB review</summary>
          <label>Maximum reviews per job<input name="reviews" type="number" min="0" max="5" value="2"></label>
          <label>Reported review tokens per job (0 for unlimited)<input name="reviewTokens" type="number" min="0" max="1000000" value="0"></label>
          <small>Uses the agent’s reported usage. This does not cap provider billing.</small></details>` : ''}
        <details><summary>Prompts</summary>${b.gates.map(g=>'<label>'+esc(g.label)+'<textarea name="prompt_'+esc(g.id)+'" maxlength="1500">'+esc(promptFor(g))+'</textarea></label>').join('')}</details>
        <details><summary>Skip for this run</summary>${b.gates.map(g=>check('skip_'+g.id,g.label,false)).join('')}</details>`,
      footer:submit('Start run'),onSubmit(v) {
        const skip = b.gates.filter(g=>v.has('skip_'+g.id)).map(g=>g.id);
        const path = range(b,v.get('start'),v.get('end'),skip);
        for (const g of b.gates) setPrompt(g,v.get('prompt_'+g.id));
        const executor = v.get('executor');
        run({path,skip,maxReviews:Number(v.get('reviews') ?? 2),reviewTokenBudget:Number(v.get('reviewTokens')),policy:v.get('policy'),budget:Number(v.get('budget')),client:executor==='paired' ? b.control : executor,paired:executor==='paired'});
      }});
  }
  return (action,id) => {
    const i = b.gates?.findIndex(g=>g.id===id);
    const gate = b.gates?.[i];
    switch(action) {
      case 'gates': return list();
      case 'gate-add': return configure(null,id);
      case 'gate-lock': return mutate(()=>{gate.locked = !gate.locked;});
      case 'gate-edit': return configure(gate);
      case 'gate-up': return move(id,i-1);
      case 'gate-down': return move(id,i+1);
      case 'gate-copy': return mutate(()=>insert({...structuredClone(gate),id:'g_'+uid(),label:gate.label+' copy'},id));
      case 'gate-final': return mutate(()=>{b.finalReview = !b.finalReview;});
      case 'gate-remove': return mutate(()=>removeGate(b,id));
      case 'gate-restore': return mutate(()=>restore(id));
      case 'gate-use': return mutate(()=>use(id));
      case 'gate-use-all': return mutate(()=>unused(b).forEach(d=>use(d.kind)));
      case 'gate-template': return modal({title:'Save as template',description:'Copies this mode, order, instructions and review settings. Project work stays here.',
        body:'<label>Name<input name="title" type="text" maxlength="80" required autofocus></label>',footer:submit('Save template'),
        onSubmit(v) {
          const title = v.get('title').trim();
          if (!title) throw Error('Enter a template name.');
          close();
          edit(()=>{(data.templates ||= []).push({...copyTemplate(b,uid),id:uid(),title});},'Template saved');
        }});
      case 'gate-run': return plan(id || b.stage);
    }
  };
}
