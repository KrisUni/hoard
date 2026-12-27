import {modes,kindModes,gateMode,boardModes,library,instance,emptyFrame,template,copyTemplate,customize,range,promptFor,setPrompt,unused,
  useGate,addSet,missingFrom,startsWithConcept,assertIdle,assertNoFlow,moveGate,removeGate,restoreGate} from './gates.js';
import {suggestModels} from './model-list.js';

const AGENTS = {claude:'Claude Code', codex:'Codex', antigravity:'Antigravity'};
const SETS = {asset:'Asset', character:'Character', prop:'Static prop', animation_layered:'Animation', vfx_layered:'VFX'};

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
  // A recommended set or a template that was saved from a board.
  const saved = key => data.templates?.find(t=>t.id===key);
  function setButton(key,label,setup,locked) {
    const missing = missingFrom(b,setup);
    return button('gate-set',label,missing.length ? 'plus' : 'check',{value:key,disabled:locked || !missing.length,
      title:missing.length ? 'Add '+missing.map(g=>g.label).join(', ') : 'Every gate of this set is on the board'});
  }
  function access() {
    return `<label>Paired agent access<select name="client" ${busy() || b.flow ? 'disabled' : ''}>
      ${[['all','All paired agents'],['','Off · Private'],['claude','All · Prefer Claude Code'],['codex','All · Prefer Codex'],['antigravity','All · Prefer Antigravity']].map(([key,name]) => option(key,name,(b.control ?? 'all')===key)).join('')}</select>
      <span class="sb-fieldhint">Workspace agents can see cards and request drafts. A preference only sets the default for manual runs. Off also hides linked boards. Private notes stay private.</span></label>
      ${b.gates ? check('chatApprovals','Let paired agents approve drafts when I ask them to',b.chatApprovals) +
        '<p class="sb-fieldhint">For this board only. Hoard cannot check what you told the agent. It marks these approvals as made by the agent. A locked gate always waits for you.</p>' : ''}`;
  }
  function bindAccess() {
    const client = dialog.querySelector('[name=client]');
    client.onchange = () => {
      if (!busy() && !b.flow) edit(()=>{ b.control = client.value; },'Agent access updated');
    };
    const approvals = dialog.querySelector('[name=chatApprovals]');
    if (approvals) approvals.onchange = () => edit(()=>{
      if (approvals.checked) b.chatApprovals = true;
      else delete b.chatApprovals;
    },approvals.checked ? 'Paired agents can approve on this board when you ask' : 'Only you can approve on this board');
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
    const off = list => list.map(d => `<div class="sb-gate-row sb-gate-off">
      <span class="sb-gate-index">–</span><span class="sb-gate-name">${esc(d.label)}</span>
      ${btn('gate-use','+ Add',d.kind,locked)}</div>`).join('');
    const mixed = boardModes(b).length > 1;
    // On a mixed board a heading opens each run of gates of one mode. Unused gates stay with their own mode.
    const above = (g,i) => {
      const mode = gateMode(b,g.id), here = rest.filter(d => d.at === i);
      const opens = mixed && (!i || gateMode(b,b.gates[i-1].id) !== mode);
      return off(here.filter(d => kindModes[d.kind] !== mode)) + (opens ? `<h3>${esc(modes[mode])}</h3>` : '') +
        off(here.filter(d => kindModes[d.kind] === mode));
    };
    const rows = b.gates.map((g,i) => above(g,i) + `<div class="sb-gate-row" data-gate="${esc(g.id)}" draggable="${!b.flow && i >= top}">
      <span class="sb-gate-index">${i+1}</span>${btn('stage',g.label,g.id)}
      ${button('gate-lock',g.locked?'Unlock':'Lock','lock',{value:g.id,disabled:locked,iconOnly:true,pressed:!!g.locked,css:g.locked?'sb-primary':'sb-quiet'})}
      <span class="sb-stat">${g.review || (b.finalReview && i === b.gates.length-1) ? 'Review' : ''}</span>
      ${btn('gate-up','↑',g.id,!!b.flow || i<=top)}${btn('gate-down','↓',g.id,!!b.flow || i<top || i===b.gates.length-1)}
      ${btn('gate-edit','Edit',g.id,locked)}${btn('gate-copy','Duplicate',g.id,locked)}
      ${btn('gate-remove','Remove',g.id,locked || b.gates.length===1)}
      ${btn('gate-add','+ Gate',g.id,locked)}</div>`).join('') + off(rest.filter(d => d.at === b.gates.length));
    const removed = (b.removedGates || []).map(({gate}) => btn('gate-restore','Restore '+gate.label,gate.id,locked)).join('');
    const sets = Object.entries(SETS).map(([key,label]) => setButton(key,label,template(key),locked)).join('') +
      (data.templates || []).map(t => setButton(t.id,t.title,t,locked)).join('');
    modal({title:'Gates',css:'sb-wide',description:b.flow ? 'Stop the run to edit the sequence.' : locked ? 'Gates can still be moved. Finish or stop the run for other changes.' : 'Add a recommended set, or several, then change what you like. Greyed gates are not in use: + Add puts one in. Drag to reorder. Click a name to inspect its work.',
      body:`<div class="sb-gate-sets" role="group" aria-label="Recommended sets">${sets}</div><div>${rows}</div>${removed ? '<details><summary>Removed gates</summary>'+removed+'</details>':''}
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
    const groups = Object.entries(modes).map(([mode,label]) => [label,library(mode).filter(d=>kindModes[d.kind])]);
    groups.push(['Any work',library('asset').filter(d=>!kindModes[d.kind])]);
    const tools = groups.flatMap(([,list]) => list);
    const modelFields = (field,models) => Object.entries(AGENTS).map(([id,name]) => `<label>${name}
          <input name="${field}_${id}" type="text" maxlength="120" spellcheck="false" placeholder="From Connections, or pick a model" value="${esc(models?.[id])}"></label>`).join('');
    const base = gate || instance(library(gateMode(b,after || b.gates.at(-1).id))[0].kind,'g_'+uid());
    modal({title:gate ? 'Edit gate' : 'Add gate',description:'Choose the closest toolset, then customize the prompt and checks.',
      body:`${gate ? '' : '<label>Toolset<select name="kind">'+groups.map(([label,list])=>`<optgroup label="${esc(label)}">${list.map(d=>option(d.kind,d.label,d.kind===base.kind)).join('')}</optgroup>`).join('')+'</select></label>'}
        <label>Name<input name="label" type="text" maxlength="60" required value="${esc(base.label)}"></label>
        <label>Prompt<textarea name="prompt" rows="8" maxlength="1500">${esc(promptFor(base))}</textarea>
          <span class="sb-fieldhint">Clear the box to go back to the default.</span></label>
        <label>Review checks · one per line<textarea name="checks" maxlength="1000">${esc(base.checks.join('\n'))}</textarea></label>
        <details><summary>Model</summary>${modelFields('model',base.models)}
          <small>For runs that Hoard starts. A paired chat uses its own model. Changing the model between gates starts a new agent session.</small></details>
        ${check('agentReview','Let a second agent review each draft',!!base.agentReview)}
        <details><summary>Reviewer model</summary>${modelFields('reviewer',base.agentReview?.models)}
          <small>For runs that Hoard starts. The reviewer does not see the maker’s notes. If it finds problems, the maker corrects the draft once and it is reviewed again. That can add up to three paid agent runs to a job. If problems remain, the run pauses for you.</small></details>
        ${check('review','Pause here for my review',base.review)}
        ${check('locked','Lock later agent jobs until I approve this gate',base.locked)}`,footer:btn('gates','Back')+submit(gate?'Save gate':'Add gate'),
      onSubmit(v) {
        const models = field => Object.fromEntries(Object.keys(AGENTS).map(id => [id,v.get(field+'_'+id).trim()]).filter(([,name]) => name));
        const item = {...base,kind:gate?.kind || v.get('kind'),label:v.get('label').trim(),
          checks:v.get('checks').split('\n').map(s=>s.trim()).filter(Boolean),review:v.has('review'),locked:v.has('locked'),
          models:models('model'),agentReview:v.has('agentReview') ? {models:models('reviewer')} : undefined};
        if (!item.label) throw Error('Name the gate.');
        if ([...Object.values(item.models),...Object.values(item.agentReview?.models || {})].some(name => !/^[a-z0-9][\w.:/+@ -]*$/i.test(name)))
          throw Error('Enter a model identifier without flags, or leave it empty.');
        setPrompt(item,v.get('prompt'));
        mutate(() => {
          if (gate) Object.assign(gate,item);
          else insert(item,after);
        });
      }});
    for (const field of ['model','reviewer'])
      for (const id of Object.keys(AGENTS)) suggestModels(dialog.querySelector(`[name=${field}_${id}]`),id);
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
        ${check('continuous','Reuse the agent session across compatible gates',true)}
        <small>Claude Code and Codex can keep local conversation history within one phase of work, such as shape or surface. Turn this off for isolated jobs. Each gate still saves a separate draft.</small>
        <details><summary>Session limit</summary><label>Start a new session after this many new tokens
          <input type="number" min="0" max="100000000" name="sessionLimit" value="0"></label>
          <small>Checked between gates using reported input, output and cache writes. Zero keeps the session open. This does not cap billing.</small></details>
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
        run({path,skip,continuous:v.has('continuous'),sessionLimit:Number(v.get('sessionLimit') || 0),maxReviews:Number(v.get('reviews') ?? 2),reviewTokenBudget:Number(v.get('reviewTokens')),policy:v.get('policy'),budget:Number(v.get('budget')),client:executor==='paired' ? b.control : executor,paired:executor==='paired'});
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
      case 'gate-restore': return mutate(()=>restoreGate(b,id));
      case 'gate-set': return mutate(()=>addSet(b,saved(id) || template(id),uid,{keepOrder:!!saved(id)}));
      case 'gate-use': return mutate(()=>useGate(b,instance(id),uid));
      case 'gate-use-all': return mutate(()=>unused(b).forEach(d=>useGate(b,instance(d.kind),uid)));
      case 'gate-template': return modal({title:'Save as template',description:'Copies these gates with their order, instructions and review settings. It then shows beside the recommended sets. Project work stays here.',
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
