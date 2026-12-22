// A definition describes the work. An instance owns a frame for its entire life.
export const modes = {
  asset: 'Asset Build', animation_layered: 'Animation', vfx_layered: 'VFX',
};

export const presets = {
  asset: ['concept', 'whitebox', 'gameplay', 'geometry', 'materials', 'texturing', 'lighting'],
  character: ['concept','style_sheet','whitebox','geometry','uv','materials','texturing','skinning','lighting'],
  prop: ['concept', 'geometry', 'materials', 'texturing'],
  animation_layered: ['anim_brief', 'key_poses', 'blocking', 'timing', 'refinement', 'anim_gameplay'],
  vfx_layered: ['vfx_concept', 'shape', 'motion', 'vfx_timing', 'vfx_color', 'vfx_shaders', 'vfx_optimization'],
};

// The last column determines how to start work. A review reuses the actual
// upstream mesh so a screenshot or measurement cannot replace editable geometry.
const catalog = {
  asset: [
    ['concept','Concept','Which visual references and constraints should guide the build?','Visual direction chosen'],
    ['style_sheet','Style sheet','Which palette, materials and orthographic views define this asset?','Palette and views agreed'],
    ['modular_kit','Modular kit','Do the pieces join cleanly at the chosen grid size?','Grid and seams checked','review'],
    ['sculpt','High-poly sculpt','Which sculpted details need to survive baking?','Forms and detail checked','generate'],
    ['whitebox','Whitebox','Do the layout, silhouette and proportions work at player scale?','Scale and proportions checked','generate'],
    ['gameplay','Gameplay','Can the player traverse the route, see the target and interact?','Clearance, sightlines and interaction checked','review'],
    ['geometry','Geometry','Does the detailed mesh preserve the layout and modular seams?','Topology, UVs and pivot checked','generate'],
    ['uv','UVs & baking','Do the UV islands fit the intended texture layout?','Seams and required bakes checked','generate'],
    ['skinning','Skinning','Do joints, armour and cloth deform properly in test poses?','Bones and deformations reviewed','generate'],
    ['sockets','Sockets & parts','Do grip points, hit areas and detachable parts align?','Attachments checked','review'],
    ['variants','Variants & damage','Which details change between variants?','Variants compared','generate'],
    ['materials','Materials','How should each surface respond to light?','Surface zones and material parameters checked','generate'],
    ['texturing','Texturing','Do the maps read correctly at gameplay distance?','Maps, seams and tiling checked','generate'],
    ['lighting','Lighting','Do the lights and reflections guide the eye?','Preview lighting and reflections compared','review'],
    ['collision','Collision','Do collision volumes match the playable surfaces?','Collision and clearance checked','review'],
    ['optimization','Optimization','Does the mesh fit its target budget?','Triangle and memory budgets verified','review'],
    ['integration','Engine integration','Does the imported model match the approved build?','Target engine capture reviewed'],
  ],
  animation_layered: [
    ['anim_brief','Reference','What action, duration and gameplay cues matter?','Action and target duration chosen'],
    ['moveset','Moveset','Which attacks can follow each move?','Move list and follow-ups verified'],
    ['fairness','Fairness','Can players read the wind-up, hit and recovery windows?','Warning, contact and recovery reviewed'],
    ['transitions','Transitions','Do blends preserve foot contact and momentum?','Transitions verified'],
    ['cloth','Cloth & secondary parts','Do capes and chains clear the body?','Clipping checked'],
    ['rig','Rig setup','Are the joints, pivots and bindings ready?','Skeleton or rigid bindings verified'],
    ['key_poses','Key poses','Do anticipation, contact and recovery read in silhouette?','Key silhouettes checked'],
    ['blocking','Blocking','Does the stepped action communicate intent?','Sequence and weight checked'],
    ['timing','Timing','Do arcs and timing match the event frames?','Timing and event markers checked'],
    ['refinement','Refinement','Do contacts hold without sliding?','Arcs and foot contacts checked'],
    ['secondary','Secondary motion','Does follow-through settle naturally?','Overlap and settling checked'],
    ['anim_gameplay','Gameplay','Do root motion, hit frames and transitions match the action?','Root travel and gameplay events checked'],
    ['anim_integration','Engine integration','Does the clip play correctly on the target rig?','Target playback reviewed'],
  ],
  vfx_layered: [
    ['vfx_concept','Concept','What event should the player recognize?','Signal, duration and scale chosen'],
    ['readability','Combat readability','Can the player see the warning during overlapping effects?','Warning visible in combat'],
    ['variations','Variations','Are light, heavy and phase changes distinguishable?','Variants compared'],
    ['shape','Shape','Does the silhouette read in grayscale?','Emitter bounds and shape checked'],
    ['motion','Motion','Do spread, velocity and trails guide the eye?','Direction and motion checked'],
    ['vfx_timing','Timing','Do the burst, impact and decay match the trigger?','Trigger and lifetime checked'],
    ['vfx_color','Color','Is the effect readable on bright and dark backgrounds?','Palette and ramps checked'],
    ['vfx_shaders','Shaders','Do masks, blending and distortion hold up?','Shader and emissive response checked'],
    ['vfx_lighting','Lighting','Does the flash fall off at the right time and distance?','Light radius and decay checked'],
    ['vfx_optimization','Optimization','What do profiling captures show about overdraw and frame time?','Measured cost within budget'],
    ['vfx_integration','Engine integration','Does the effect fire on the correct event in game?','In-engine trigger verified'],
  ],
};
const definitions = new Map();
export function library(mode) {
  if (!definitions.has(mode)) definitions.set(mode,[...catalog[mode],
    ['sound_cue','Sound cue','What is heard and on which frame?','Cue and sync reviewed'],
    ['in_game','In-game look','How does it read in a gameplay capture?','Real play distance and lighting reviewed'],
    ['evidence','Evidence','What needs to be verified?','Evidence reviewed']]
    .map(([kind,label,question,check,action = 'import']) => ({
      kind, label, question, action, checks:[check], accept:'Approve ' + label.toLowerCase(),
      add: kind === 'concept' ? 'Add reference' : 'Add draft', empty:'Add ' + label.toLowerCase(),
    })));
  return definitions.get(mode);
}
export function definition(board, id, legacy) {
  const gate = board.gates?.find(g => g.id === id);
  if (!gate) return legacy[id];
  const base = library(board.mode).find(item => item.kind === gate.kind);
  return {...base, label:gate.label, question:gate.question, checks:gate.checks,
    accept:'Approve ' + gate.label.toLowerCase(), empty:'Add ' + gate.label.toLowerCase()};
}

export function instance(mode, kind, id = kind) {
  const entry = library(mode).find(item => item.kind === kind);
  if (!entry) throw Error('Choose a gate in this mode.');
  const {label,question,checks} = entry;
  return {id, kind, label, question, checks, review:false};
}
export function template(key) {
  const mode = ['prop','character'].includes(key) ? 'asset' : key;
  const gates = presets[key].map(kind => instance(mode, kind));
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
  return {question:gate.question, cards:[],pick:null,evidence:{},approvals:[],approvalId:null};
}
export function install(board, setup) {
  Object.assign(board, setup);
  board.stage = board.gates[0].id;
  board.frames = Object.fromEntries(board.gates.map(g => [g.id,emptyFrame(g)]));
  return board;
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
    return {...instance(mode,kind,id), label:legacy[id].label, question:board.frames[id].question,
      checks:[...legacy[id].checks], review:true};
  });
  Object.assign(board,{mode,gates,finalReview:true});
}

export function range(board, start, end, skip = []) {
  const ids = board.gates.map(g => g.id);
  if (!ids.includes(start) || ids.indexOf(end) < ids.indexOf(start)) throw Error('Choose an end gate at or after the start.');
  const path = ids.slice(ids.indexOf(start),ids.indexOf(end)+1).filter(id => !skip.includes(id));
  if (!path.length) throw Error('All gates in this run were skipped. Nothing started.');
  return path;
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

// Resolve the newest compatible source plus the original direction. Only
// these sources become pins. A skipped gate cannot leak a prior result.
export function sources(board, id, isMesh, skipped = []) {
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
  const kind = board.gates[index]?.kind;
  const direction = candidates.find(c => c.kind === 'concept');
  const style = candidates.find(c => c.kind === 'style_sheet');
  const mesh = candidates.find(c => isMesh(c.revision));
  const primary = board.mode !== 'asset' ? candidates[0] :
    kind === 'whitebox' ? direction || candidates[0] : mesh || candidates[0];
  return [...new Set([primary,direction,style,board.parent && candidates.at(-1)].filter(Boolean))];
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
  if (!gate || board.mode === 'asset' ||
      ['anim_brief','vfx_concept','anim_integration','vfx_integration','in_game','sound_cue','evidence','vfx_optimization'].includes(gate.kind)) return '';
  const deliverable = gate.kind === 'rig' ? 'a rigged GLB' :
    ['key_poses','shape','vfx_color'].includes(gate.kind) ? 'a pose or preview sheet as PNG, or a playback clip' :
    'an MP4 or WebM playback clip';
  return `${modes[board.mode]} · ${gate.label}. ${gate.question} Use the pinned inputs and event markers. Return ${deliverable}. Keep earlier work intact.`;
}

export function clipCompatible(kind,url) {
  if (kind === 'rig') return /\.glb$/i.test(url);
  return /\.(webm|mp4)$/i.test(url) ||
    (['key_poses','shape','vfx_color'].includes(kind) && /\.(png|jpe?g|webp)$/i.test(url));
}

export function blockedBy(board,id,stale) {
  for (const gate of board.gates || []) {
    if (gate.id===id) break;
    if (!gate.locked) continue;
    const f=board.frames[gate.id];
    const decision=f.approvals.find(a=>a.id===f.approvalId);
    const card=f.cards.find(c=>c.id===f.pick);
    if (!decision || !card || decision.cardId!==card.id || decision.revisionId!==card.revisionId || stale(decision))
      return gate;
  }
}

export function waitingFor(kind,blender,unreal) {
  if (kind === 'sculpt' && !blender) return 'Waiting for Blender';
  if (['integration','anim_integration','vfx_integration','in_game'].includes(kind) && !unreal)
    return 'Waiting for Unreal';
  return '';
}

// Gate policy is evaluated on the immutable revision, including after a gate edit.
export function checkModel(gate,stats,prior) {
  if (!gate || !stats) return null;
  const {kind} = gate;
  if (!['whitebox','geometry','uv','materials','texturing','skinning','optimization','collision'].includes(kind)) return null;
  if (stats.error) return {passed:false,summary:stats.error};
  const problems = [];
  if (['whitebox','geometry'].includes(kind) && !stats.named) problems.push('Missing or duplicate part names');
  if (kind==='whitebox' && !stats.names.some(n=>/1[.,]8\s*m/i.test(n))) problems.push('Missing 1.8 m scale figure');
  else if (kind==='whitebox' && (!stats.scaleHeight || Math.abs(stats.scaleHeight-1.8)>.05))
    problems.push('Check the height of the 1.8 m figure');
  if (kind==='geometry') {
    if (stats.openEdges && !gate.openSurfaces) problems.push(stats.openEdges+' open edges');
    if (stats.winding) problems.push('Check winding or non-manifold edges');
    if (prior?.names?.some(n=>!stats.names.includes(n))) problems.push('Part names changed');
  }
  if (kind==='uv' || kind==='texturing') {
    if (!stats.uv) problems.push('Missing UVs');
    if (stats.uvOutside && !gate.tiled) problems.push('UVs outside 0–1');
    if (stats.stackedFaces && !gate.stacked) problems.push('Stacked UV triangles');
  }
  if (kind==='materials' || kind==='texturing') {
    if (!stats.materials) problems.push('Unassigned surfaces');
    if (prior?.geometry && prior.geometry!==stats.geometry) problems.push('Geometry changed');
  }
  if (kind==='texturing') {
    if (!stats.textured || !stats.images.length) problems.push('Missing bound textures');
    if (gate.maxTexture && stats.images.some(size=>Math.max(...size)>gate.maxTexture)) problems.push('Texture too large');
  }
  if (kind==='skinning') {
    if (!stats.weighted) problems.push('Incomplete skin weights');
    if (!stats.bones.length || stats.bones.includes('')) problems.push('Missing bone names');
    if (prior?.bones?.some(n=>!stats.bones.includes(n))) problems.push('Rig names changed');
  }
  const metrics = stats.triangles.toLocaleString()+' triangles · '+stats.materialCount+' materials · '+
    (stats.textureBytes/1048576).toFixed(1)+' MiB base textures';
  return {passed:!problems.length,summary:[...problems,metrics].join(' · ')};
}
