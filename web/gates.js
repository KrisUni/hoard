import {PROMPTS} from './prompts.js';

// A definition describes the work. An instance owns a frame for its entire life.
export const modes = {
  asset: 'Asset Build', animation_layered: 'Animation', vfx_layered: 'VFX',
};

export const presets = {
  asset: ['concept', 'palette', 'whitebox', 'gameplay', 'geometry', 'materials', 'texturing', 'lighting'],
  character: ['concept','palette','style_sheet','whitebox','geometry','uv','materials','texturing','skinning','lighting'],
  prop: ['concept', 'palette', 'geometry', 'materials', 'texturing'],
  animation_layered: ['anim_brief', 'key_poses', 'blocking', 'timing', 'refinement', 'anim_gameplay'],
  vfx_layered: ['vfx_concept', 'shape', 'motion', 'vfx_timing', 'vfx_color', 'vfx_shaders', 'vfx_optimization'],
};

// Listed in working order. The last column determines how to start work. A review reuses the actual
// upstream mesh so a screenshot or measurement cannot replace editable geometry.
const catalog = {
  asset: [
    ['concept','Concept','Visual direction chosen'],
    ['palette','Color palette','Colors and what each is for agreed'],
    ['style_sheet','Style sheet','Palette and views agreed'],
    ['whitebox','Whitebox','Scale and proportions checked','generate'],
    ['gameplay','Gameplay','Clearance, sightlines and interaction checked','review'],
    ['modular_kit','Modular kit','Grid and seams checked','review'],
    ['geometry','Geometry','Topology, UVs and pivot checked','generate'],
    ['sculpt','High-poly sculpt','Forms and detail checked','generate'],
    ['uv','UVs & baking','Seams and required bakes checked','generate'],
    ['materials','Materials','Surface zones and material parameters checked','generate'],
    ['texturing','Texturing','Maps, seams and tiling checked','generate'],
    ['skinning','Skinning','Bones and deformations reviewed','generate'],
    ['animation','Animation','Weight, foot contacts and loop checked','generate'],
    ['sockets','Sockets & parts','Attachments checked','review'],
    ['variants','Variants & damage','Variants compared','generate'],
    ['lighting','Lighting','Preview lighting and reflections compared','review'],
    ['collision','Collision','Collision and clearance checked','review'],
    ['optimization','Optimization','Triangle and memory budgets verified','review'],
    ['integration','Engine integration','Target engine capture reviewed'],
  ],
  animation_layered: [
    ['anim_brief','Reference','Action and target duration chosen'],
    ['moveset','Moveset','Move list and follow-ups verified'],
    ['rig','Rig setup','Skeleton or rigid bindings verified'],
    ['key_poses','Key poses','Key silhouettes checked'],
    ['blocking','Blocking','Sequence and weight checked'],
    ['timing','Timing','Timing and event markers checked'],
    ['refinement','Refinement','Arcs and foot contacts checked'],
    ['secondary','Secondary motion','Overlap and settling checked'],
    ['cloth','Cloth & secondary parts','Clipping checked'],
    ['fairness','Fairness','Warning, contact and recovery reviewed'],
    ['transitions','Transitions','Transitions verified'],
    ['anim_gameplay','Gameplay','Root travel and gameplay events checked'],
    ['anim_integration','Engine integration','Target playback reviewed'],
  ],
  vfx_layered: [
    ['vfx_concept','Concept','Signal, duration and scale chosen'],
    ['shape','Shape','Emitter bounds and shape checked'],
    ['motion','Motion','Direction and motion checked'],
    ['vfx_timing','Timing','Trigger and lifetime checked'],
    ['vfx_color','Color','Palette and ramps checked'],
    ['vfx_shaders','Shaders','Shader and emissive response checked'],
    ['vfx_lighting','Lighting','Light radius and decay checked'],
    ['variations','Variations','Variants compared'],
    ['readability','Combat readability','Warning visible in combat'],
    ['vfx_optimization','Optimization','Measured cost within budget'],
    ['vfx_integration','Engine integration','In-engine trigger verified'],
  ],
};
// These look at finished work. All other gates make something.
const CHECKS = new Set(['gameplay','lighting','fairness','readability','vfx_optimization','in_game','evidence',
  'integration','anim_integration','vfx_integration']);
// Generated gates return a model, and so do these.
const MODELS = new Set(['modular_kit','sockets','collision','optimization','rig']);
// Every kind belongs to one mode, except the last three of each library.
export const kindModes = Object.fromEntries(Object.entries(catalog).flatMap(([mode,entries]) => entries.map(([kind]) => [kind,mode])));
// A run of several gates reuses an agent session only within one phase. A kind that is not listed belongs to the phase of its mode.
const phases = {
  direction: ['concept','palette','style_sheet'],
  shape: ['whitebox','modular_kit','geometry','sculpt','collision','optimization'],
  surface: ['uv','materials','texturing','variants'],
  rigging: ['skinning','sockets','rig'],
  animation_layered: ['animation'],
  sound: ['sound_cue'],
  checks: [...CHECKS],
};
export const kindPhases = {...kindModes,
  ...Object.fromEntries(Object.entries(phases).flatMap(([phase,kinds]) => kinds.map(kind => [kind,phase])))};
// A board can mix modes, so rules follow the gate. A shared gate looks at the work before it.
export function gateMode(board, id) {
  const index = board.gates.findIndex(g => g.id === id);
  return kindModes[board.gates.slice(0,index+1).findLast(g => kindModes[g.kind])?.kind] || board.mode;
}
export const boardModes = board => Object.keys(modes).filter(mode => board.gates.some(g => gateMode(board,g.id) === mode));
export const modesLabel = board => board.gates && boardModes(board).map(mode => modes[mode]).join(' · ');
const definitions = new Map();
export function library(mode) {
  if (!definitions.has(mode)) definitions.set(mode,[...catalog[mode],
    ['sound_cue','Sound cue','Cue and sync reviewed'],
    ['in_game','In-game look','Real play distance and lighting reviewed'],
    ['evidence','Evidence','Evidence reviewed']]
    .map(([kind,label,check,action = 'import']) => ({
      kind, label, action, verb: CHECKS.has(kind) ? 'Check' : 'Make', makesModel: action === 'generate' || MODELS.has(kind), checks:[check], accept:'Approve ' + label.toLowerCase(),
      add: kind === 'concept' ? 'Add reference' : 'Add draft', empty:'Add ' + label.toLowerCase(),
    })));
  return definitions.get(mode);
}
const entryFor = kind => library(kindModes[kind] || 'asset').find(item => item.kind === kind);
export function definition(board, id, legacy) {
  const gate = board.gates?.find(g => g.id === id);
  if (!gate) return legacy[id];
  const base = entryFor(gate.kind);
  return {...base, label:gate.label, checks:gate.checks,
    accept:'Approve ' + gate.label.toLowerCase(), empty:'Add ' + gate.label.toLowerCase()};
}

export function instance(kind, id = kind) {
  const entry = entryFor(kind);
  if (!entry) throw Error('Choose a gate from the list.');
  const {label,checks} = entry;
  return {id, kind, label, checks, review:kind === 'palette'};  // choosing colors is the artist's call
}
// The board starts from its concept, so that gate keeps the first place.
export const startsWithConcept = board => ['concept','anim_brief','vfx_concept'].includes(board.gates?.[0]?.kind);
// A single running step keeps the inputs it started with, so gates may move around it. A run of several gates follows their order.
export function assertNoFlow(board) {
  if (board.flow) throw Error('Finish or stop the run of several gates before moving gates.');
}
export function assertIdle(board) {
  if (board.flow || Object.values(board.frames).some(f => f.run && !f.run.error)) throw Error('Finish or stop the run before changing gates.');
}
export function moveGate(board, id, index) {
  const from = board.gates.findIndex(g => g.id === id);
  if (startsWithConcept(board) && (from === 0 || index === 0)) throw Error(board.gates[0].label + ' stays first.');
  const [gate] = board.gates.splice(from,1);
  board.gates.splice(index,0,gate);
}
// The gate leaves with its cards, approvals and arrows, so it can be restored later.
export function removeGate(board, id) {
  const index = board.gates.findIndex(g => g.id === id);
  const links = (board.links || []).filter(l => l.from.stage === id || l.to.stage === id);
  (board.removedGates ||= []).push({gate:board.gates[index],frame:board.frames[id],index,links});
  board.links = (board.links || []).filter(l => !links.includes(l));
  board.gates.splice(index,1);
  delete board.frames[id];
  if (board.stage === id) board.stage = board.gates[Math.min(index,board.gates.length-1)].id;
}
export function restoreGate(board, id) {
  const [item] = board.removedGates.splice(board.removedGates.findIndex(r => r.gate.id === id),1);
  board.gates.splice(item.index,0,item.gate);
  board.frames[id] = item.frame;
  (board.links ||= []).push(...item.links.filter(l => board.frames[l.from.stage] && board.frames[l.to.stage]));
}
// An agent's proposal, made with its own tool or that of the gate it follows. Nothing changes until the person accepts it.
export function suggestGate(board, {gate:after, name, reason, instructions, tool}, id) {
  (board.suggestedGates ||= []).push({id, after, label:name.trim(), reason:reason.trim(), instructions:instructions.trim(), kind:tool});
}
export function answerSuggestion(board, id, accepted) {
  const {after, label, instructions, kind} = board.suggestedGates.find(s => s.id === id);
  const index = board.gates.findIndex(g => g.id === after);
  if (accepted) {
    assertIdle(board);
    if (index < 0) throw Error('The gate before it is gone. Dismiss this suggestion.');
    // A chosen tool brings its usual checks. A copied one is a variation, so those would not fit.
    const gate = kind ? {...instance(kind,id), label, instructions}
      : {...instance(board.gates[index].kind,id), label, instructions, checks:[label+' checked'], review:false};
    board.gates.splice(index+1,0,gate);
    board.frames[id] = emptyFrame(gate);
  }
  board.suggestedGates = board.suggestedGates.filter(s => s.id !== id);
}
// Where a new gate goes: in working order among the gates of its mode, or at the end when it is the first of them.
function placeFor(board, kind) {
  const mode = kindModes[kind] || gateMode(board,board.gates.at(-1).id);
  const order = library(mode).map(d => d.kind);
  const section = board.gates.filter(g => gateMode(board,g.id) === mode);
  const next = section.find(g => order.indexOf(g.kind) > order.indexOf(kind));
  if (next) return board.gates.indexOf(next);
  return section.length ? board.gates.indexOf(section.at(-1)) + 1 : board.gates.length;
}
// Gates that the board does not use, from the modes it has, each with the place it would take.
export function unused(board) {
  const kinds = new Set(boardModes(board).flatMap(mode => library(mode).map(d => d.kind)));
  for (const gate of board.gates) kinds.delete(gate.kind);
  return [...kinds].map(kind => ({...entryFor(kind), at:placeFor(board,kind)}));
}
// Two modes can use one name, like Timing. The later gate then says which it is.
function distinctLabel(board, gate) {
  if (!kindModes[gate.kind] || !board.gates.some(g => g.label === gate.label)) return gate.label;
  return modes[kindModes[gate.kind]].split(' ')[0] + ' ' + gate.label.toLowerCase();
}
// A gate that was removed comes back with its work.
export function useGate(board, gate, uid, at = placeFor(board,gate.kind)) {
  const old = board.removedGates?.find(r => r.gate.kind === gate.kind);
  if (old) return restoreGate(board,old.gate.id);
  const id = board.gates.some(g => g.id === gate.id) ? 'g_' + uid() : gate.id;
  board.gates.splice(at,0,{...structuredClone(gate),id,label:distinctLabel(board,gate)});
  board.frames[id] = emptyFrame(gate);
}
export function missingFrom(board, setup) {
  return setup.gates.filter(gate => !board.gates.some(g => g.kind === gate.kind));
}
// Adds what the board lacks. A recommended set follows the working order. A saved template can keep its own.
export function addSet(board, setup, uid, {keepOrder = false} = {}) {
  for (const gate of missingFrom(board,setup)) useGate(board,gate,uid,keepOrder ? board.gates.length : undefined);
}
// A new storyboard. Its other gates come from the Gates panel.
export const starter = () => ({mode:'asset', gates:[instance('concept')], finalReview:true});
export function template(key) {
  const mode = ['prop','character'].includes(key) ? 'asset' : key;
  const gates = presets[key].map(kind => instance(kind));
  const stop = {character:'geometry',asset:'whitebox', prop:'geometry', animation_layered:'blocking', vfx_layered:'vfx_timing'}[key];
  gates.find(g => g.kind === stop).review = true;
  return { mode, gates, finalReview:true };
}
export function copyTemplate(board, uid) {
  const used = new Set();
  return {mode:board.mode, finalReview:board.finalReview, gates:board.gates.map(g => {
    const id = used.has(g.kind) ? 'g_' + uid() : g.kind;
    used.add(id);
    return {...structuredClone(g),id};
  })};
}
export function emptyFrame(gate) {
  return {cards:[],pick:null,evidence:{},approvals:[],approvalId:null};
}
export function install(board, setup) {
  Object.assign(board, setup);
  board.stage = board.gates[0].id;
  board.frames = Object.fromEntries(board.gates.map(g => [g.id,emptyFrame(g)]));
  return board;
}

// The whole text an agent gets for a gate: the person's own, or the default for its kind.
export const promptFor = gate => gate.instructions || PROMPTS[gate.kind];
export function setPrompt(gate, text) {
  gate.instructions = text.trim() === PROMPTS[gate.kind] ? '' : text.trim();
}

const legacyModes = {location:'asset',concept:'asset',material:'asset',animation:'animation_layered',effect:'vfx_layered'};
export function modeFor(recipe) { return modes[recipe] ? recipe : legacyModes[recipe]; }
export function customize(board, stages, legacy) {
  const mode = modeFor(board.recipe);
  if (!mode) throw Error('Combined encounters stay in their original workflow.');
  const aliases = {detail:'geometry',build:'geometry',base_color:'materials',textures:'texturing',
    surface:'materials',material:'materials',anim_polish:'refinement',animation:'blocking',
    effect:'motion',vfx_shape:'shape',game:{asset:'integration',animation_layered:'anim_integration',vfx_layered:'vfx_integration'}[mode]};
  const gates = stages.map(id => {
    const kind = aliases[id] || (library(mode).some(d => d.kind === id) ? id : 'evidence');
    return {...instance(kind,id), label:legacy[id].label,
      checks:[...legacy[id].checks], review:true};
  });
  Object.assign(board,{mode,gates,finalReview:true});
}

export function range(board, start, end, skip = []) {
  const ids = board.gates.map(g => g.id);
  if (!ids.includes(start) || ids.indexOf(end) < ids.indexOf(start)) throw Error('Choose an end gate at or after the start.');
  const span = ids.slice(ids.indexOf(start),ids.indexOf(end)+1);
  if (board.gates.some(g => g.locked && span.includes(g.id) && skip.includes(g.id)))
    throw Error('A locked gate cannot be skipped.');
  const path = span.filter(id => !skip.includes(id));
  if (!path.length) throw Error('All gates in this run were skipped. Nothing started.');
  return path;
}
// Rebuild the suffix from the current board order. Only explicitly checked gates can start work.
export function replan(board, flow, selected, budget) {
  const ids = board.gates.map(g=>g.id);
  const start = ids.indexOf(flow.path[0]);
  if (start < 0 || !Number.isInteger(budget) || budget < 0) throw Error('Check the current gate and job limit.');
  const path = ids.slice(start).filter((key,i)=>!i || selected.includes(key));
  const plan = flow.plan || flow.path;
  const done = plan.slice(0,plan.indexOf(flow.path[0])).filter(id=>ids.includes(id));
  if (done.some(id=>ids.indexOf(id)>=start)) throw Error('A finished gate moved after this step. Start a new range.');
  const skip = ids.filter((id,i)=>i<start ? flow.skip?.includes(id) : i<=ids.indexOf(path.at(-1)) && !path.includes(id));
  range(board, path[0], path.at(-1), skip);
  if (flow.commandHandle && (path.join()!==flow.path.join() || budget!==flow.budget))
    throw Error('Start a new command to change an assigned range.');
  return {...flow, path, plan:[...done,...path], skip, budget, limit:(flow.limit ?? plan.length)-flow.budget+budget};
}

export function pauseAt(board, id, flow) {
  const gate = board.gates.find(g => g.id === id);
  return gate.locked || flow.policy === 'every' || (flow.policy !== 'none' && (gate.review ||
    (board.finalReview && id === board.gates.at(-1).id)));
}

export function output(board, id) {
  const frame = board.frames[id];
  const approved = frame?.approvals.find(a => a.id === frame.approvalId);
  const pass = frame?.passed;
  if (!pass) return approved;
  const card = frame.cards.find(c => c.id === pass.cardId);
  const revision = card?.revisions.find(r => r.id === pass.revisionId);
  return revision && card.revisionId === revision.id ? {...pass,snapshot:{revision,caption:card.caption}} : null;
}

// Only these use the palette, so changing a color never sends finished geometry back to review.
const COLORED = new Set(['style_sheet','materials','texturing','variants']);

// The thread behind a gate: the approved or picked card of every earlier gate, nearest first.
// A job gets all of it. Only sources() below become pins, so a changed reference does not send later work back to review.
export function thread(board, id, skipped = []) {
  const index = board.gates.findIndex(g => g.id === id);
  const candidates = board.gates.slice(0,index).reverse().filter(g => !skipped.includes(g.id)).flatMap(g => {
    const f = board.frames[g.id];
    let result = output(board,g.id);
    // A manually picked import can start a range without a human approval.
    if (!result && !f.passed && f.pick) {
      const card = f.cards.find(c=>c.id===f.pick && c.kind!=='note');
      const revision = card?.revisions.find(r=>r.id===card.revisionId);
      if (revision && !revision.earlier && revision.assessment?.passed !== false) {
        result = {automatic:true, cardId:card.id, revisionId:revision.id,
          dependencies:revision.dependencies,snapshot:{revision,caption:card.caption}};
      }
    }
    if (!result) return [];
    const {revision,caption} = result.snapshot;
    return [{title:caption,revision,kind:g.kind,stage:g.id,boardId:board.id,result,
      pin:{boardId:board.id,stage:g.id,cardId:result.cardId,revisionId:result.revisionId,
        ...(result.automatic && {cardOnly:true})}}];
  });
  if (board.parent?.snapshot) {
    const {snapshot,...pin} = board.parent;
    candidates.push({title:snapshot.title || 'Linked source',revision:snapshot,stage:pin.stage,
      boardId:pin.boardId,pin:{...pin,cardOnly:true}});
  }
  return candidates;
}

// Resolve the newest compatible source plus the original direction. Only
// these sources become pins. A skipped gate cannot leak a prior result.
export function sources(board, id, isMesh, skipped = []) {
  const candidates = thread(board, id, skipped);
  const kind = board.gates.find(g => g.id === id)?.kind;
  const direction = candidates.find(c => c.kind === 'concept');
  const style = candidates.find(c => c.kind === 'style_sheet');
  const palette = COLORED.has(kind) && candidates.find(c => c.kind === 'palette');
  // UVs go on the geometry. The sculpt is baked onto it.
  const bake = kind === 'uv' && candidates.find(c => c.kind === 'sculpt');
  const mesh = candidates.find(c => c !== bake && isMesh(c.revision)) || bake;
  const latest = candidates.find(c => c.kind !== 'palette');  // colors are never the thing to build from
  const mode = gateMode(board,id);
  const primary = mode !== 'asset' ? latest :
    kind === 'whitebox' ? direction || latest : mesh || latest;
  // Motion and effects stay tied to what they are made for, as a linked board is to its source.
  const model = mode !== 'asset' && candidates.find(c => kindModes[c.kind] === 'asset' && isMesh(c.revision));
  const motion = mode === 'vfx_layered' && candidates.find(c => kindModes[c.kind] === 'animation_layered');
  return [...new Set([primary,direction,style,palette,bake,motion,model,board.parent && candidates.at(-1)].filter(Boolean))];
}


// These measurements come from the designer's capture or review, never a guess.
export const measurements = {
  gameplay: {title:'Route clearance', unit:'m', min:true, target:'Required width', value:'Narrowest measured width'},
  optimization: {title:'Mesh budget', unit:'triangles', target:'Maximum triangles', value:'Measured triangles'},
  vfx_optimization: {title:'Effect budget', unit:'ms', target:'Frame time budget', value:'Measured effect time'},
};

export function assessment(kind, target, value) {
  const spec = measurements[kind];
  if (!spec || !Number.isFinite(target) || !Number.isFinite(value) || target <= 0 || value < 0) return null;
  const passed = spec.min ? value >= target : value <= target;
  return {kind,target,value,passed,summary:`${spec.title} · ${value} ${spec.unit} · ${spec.target} ${target} ${spec.unit} · ${passed?'Pass':'Failed'}`};
}


// Motion work can be assigned to a paired production client. The local
// parts generator only makes static models.
export function clipRequest(board, id) {
  const gate = board.gates.find(g=>g.id===id);
  const mode = gate && gateMode(board,id);
  if (!gate || mode === 'asset' ||
      ['anim_brief','vfx_concept','anim_integration','vfx_integration','in_game','sound_cue','evidence','vfx_optimization'].includes(gate.kind)) return '';
  const deliverable = gate.kind === 'rig' ? 'a rigged GLB' :
    ['key_poses','shape','vfx_color'].includes(gate.kind) ? 'a pose or preview sheet as PNG, or a playback clip' :
    'an MP4 or WebM playback clip';
  return `${modes[mode]} · ${gate.label}. ${promptFor(gate)} Use the pinned inputs and event markers. Return ${deliverable}. Keep earlier work intact.`;
}

export function clipCompatible(kind,url,stats) {
  if (stats?.clips?.length && /\.glb$/i.test(url) && catalog.animation_layered.some(([key])=>key===kind)) return true;
  if (kind === 'rig') return /\.glb$/i.test(url);
  return /\.(webm|mp4)$/i.test(url) ||
    (['key_poses','shape','vfx_color'].includes(kind) && /\.(png|jpe?g|webp)$/i.test(url));
}

// A chat's approval is not enough for a locked gate, or for a run that stops at every gate. The same rule as authorize in production.py.
export const needsPerson = (gate,approval,policy) => !!approval?.by && (!!gate?.locked || policy === 'every');

export function blockedBy(board,id,stale) {
  for (const gate of board.gates || []) {
    if (gate.id===id) break;
    if (!gate.locked) continue;
    const f=board.frames[gate.id];
    const decision=f.approvals.find(a=>a.id===f.approvalId);
    const card=f.cards.find(c=>c.id===f.pick);
    if (!decision || !card || decision.cardId!==card.id || decision.revisionId!==card.revisionId || stale(decision) || needsPerson(gate,decision))
      return gate;
  }
}

export function waitingFor(kind,blender,unreal) {
  if (kind === 'sculpt' && !blender) return 'Waiting for Blender';
  if (['integration','anim_integration','vfx_integration','in_game'].includes(kind) && !unreal)
    return 'Waiting for Unreal';
  return '';
}

// Alternate and Revise pin the selected revision separately from upstream dependencies.
// A fresh run has a synthetic stage ID instead of a source model.
function sourceModel(board, revision, frame) {
  const id = revision.sourceRevision;
  if (typeof id === 'string' && !id.startsWith('stage:')) {
    for (const phase of frame ? [frame] : Object.values(board.frames)) {
      for (const card of phase.cards) {
        const source = card.revisions?.find(item => item.id === id);
        if (source?.modelStats?.names) return source.modelStats;
      }
    }
  }
  for (const pin of revision.dependencies || []) {
    if (pin.boardId && pin.boardId !== board.id) continue;
    const source = board.frames[pin.stage]?.cards.find(card => card.id === pin.cardId)
      ?.revisions?.find(item => item.id === pin.revisionId);
    if (source?.modelStats?.names) return source.modelStats;
  }
}

// A rename counts as a missing part. The 1.8 m scale person can be removed.
export function missingParts(board, revision, frame) {
  // model_checks.py keeps only the first 500 names. Never compare partial lists.
  const names = stats => stats?.parts <= 500 && Array.isArray(stats.names) ? stats.names : null;
  const kept = names(revision?.modelStats);
  if (!kept) return [];
  const before = names(sourceModel(board, revision, frame));
  if (!before) return [];
  const present = new Set(kept);
  return before.filter(name => name && !present.has(name) && !/1[.,]8m/.test(name.toLowerCase().replaceAll(' ', '')));
}

// Measurements only. Whether a model is good enough is the reviewer's decision.
export function modelFacts(stats) {
  if (!stats?.triangles) return '';
  return stats.triangles.toLocaleString()+' triangles · '+stats.materialCount+' materials · '+
    (stats.textureBytes/1048576).toFixed(1)+' MiB base textures';
}
