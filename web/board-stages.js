// The stages and recipes of classic boards. Boards with gates keep their own list; gates.js has those.
export const STAGES = {
  concept: { label: 'Concept', description: 'Collect references and compare a few directions.', accept: 'Choose direction', add: 'Add reference', empty: 'Add your first reference', checks: [] },
  whitebox: { label: 'Whitebox', description: 'Use plain geometry to check proportions, scale and modular bounds.', accept: 'Approve whitebox', add: 'Add blockout', empty: 'Add a blockout', checks: ['Scale and proportions checked', 'Footprint and modular snap bounds checked'] },
  detail: { label: 'Detail mesh', description: 'Review the detailed mesh, topology, UVs and pivot before texturing.', accept: 'Approve mesh', add: 'Add mesh draft', empty: 'Add a detail mesh draft', checks: ['Silhouette and proportions checked', 'Topology, UVs and pivot checked'] },
  base_color: { label: 'Base color', description: 'Lock the base color palette and material IDs before adding surface noise or wear.', accept: 'Approve base color', add: 'Add base color draft', empty: 'Add a base color pass', checks: ['Color palette and contrast checked', 'Material zones clearly separated'] },
  textures: { label: 'Textures & materials', description: 'Review roughness, normal, metallic, wear and decal passes on the 3D mesh.', accept: 'Approve textures', add: 'Add texture draft', empty: 'Add a textured mesh or material pass', checks: ['Roughness, normal and metallic response checked', 'Seams, tiling and wear checked'] },
  anim_brief: { label: 'Brief & reference', description: 'Lock reference footage, pose sheets and key gameplay cues.', accept: 'Approve brief', add: 'Add reference', empty: 'Add animation reference', checks: [] },
  key_poses: { label: 'Key poses', description: 'Review stepped blocking poses before splining motion.', accept: 'Approve key poses', add: 'Add blocking clip', empty: 'Add a key-pose blocking clip', checks: ['Silhouette readability checked', 'Anticipation, impact and recovery poses checked'] },
  timing: { label: 'Timing & motion', description: 'Check splined timing, root motion and weapon arcs.', accept: 'Approve timing', add: 'Add motion pass', empty: 'Add a timing and motion clip', checks: ['Pacing and weight checked', 'Arcs and root travel checked'] },
  anim_polish: { label: 'Polish & contacts', description: 'Verify foot locking, follow-through and loop or transition seams.', accept: 'Approve polish', add: 'Add polished clip', empty: 'Add a polished animation clip', checks: ['Foot contacts and weapon alignment checked', 'Transitions and secondary motion checked'] },
  vfx_concept: { label: 'Concept & timing', description: 'Lock the keyframe strip, duration and visual hierarchy.', accept: 'Approve VFX concept', add: 'Add VFX concept', empty: 'Add a VFX concept or timing strip', checks: [] },
  vfx_shape: { label: 'Shape & motion', description: 'Check emitter shape and motion without color distraction.', accept: 'Approve shape & motion', add: 'Add motion proxy', empty: 'Add a grayscale shape and motion draft', checks: ['Emitter bounds and scale checked', 'Speed and trajectory checked'] },
  vfx_color: { label: 'Color & value', description: 'Lock the value contrast and color palette.', accept: 'Approve color & value', add: 'Add color pass', empty: 'Add a color and value pass', checks: ['Contrast against dark and light backgrounds checked', 'Palette matches art direction'] },
  vfx_shaders: { label: 'Textures & shaders', description: 'Inspect flipbook playback, noise masks and tiling.', accept: 'Approve textures & shaders', add: 'Add shader draft', empty: 'Add flipbooks or shader capture', checks: ['Flipbook timing and seams checked', 'Shader readability checked'] },
  build: { label: 'Build', description: 'Review the geometry and kit pieces before adding surface detail.', accept: 'Approve geometry', add: 'Add mesh draft', empty: 'Add a mesh draft', checks: ['Scale and pivots checked', 'Collision checked', 'Topology and UVs checked'] },
  surface: { label: 'Surface and motion', description: 'Review the material, animation or effects against the approved work.', accept: 'Approve surface and motion', add: 'Add craft draft', empty: 'Add a craft draft', checks: ['Target inputs checked', 'Appearance or movement checked'] },
  material: { label: 'Material', description: 'Compare colour, tile size and roughness in neutral and scene lighting.', accept: 'Approve material', add: 'Add material draft', empty: 'Add a material draft', checks: ['Maps and colour space checked', 'Tiling and seams checked', 'Scene lighting and memory checked'] },
  animation: { label: 'Animation', description: 'Check anticipation, impact and recovery against the gameplay cue.', accept: 'Approve animation', add: 'Add an animation take', empty: 'Add an animation take', checks: ['Target skeleton checked', 'Foot contacts and root motion checked', 'Timing and transitions checked'] },
  effect: { label: 'VFX', description: 'Compare timing, readability and cost with a rough emitter.', accept: 'Approve effect', add: 'Add effect draft', empty: 'Add effect draft', checks: ['Timing and readability checked', 'Emitter bounds and cost checked'] },
  encounter: { label: 'Encounter', description: 'Align the takes to one gameplay event and capture a normal-speed pass.', accept: 'Approve encounter', add: 'Add encounter draft', empty: 'Add encounter draft', checks: ['Named event recorded', 'Gameplay timing checked', 'Readability checked'] },
  game: { label: 'In-engine QA', description: 'Attach a capture of the exact revisions in a separate project workspace.', accept: 'Approve capture', add: 'Add gameplay capture', empty: 'Add a gameplay capture', checks: ['Gameplay distance and lighting checked', 'Performance and readability checked'] },
  review: { label: 'Review', description: 'Review the selected revisions, evidence and dependencies.', accept: 'Keep as draft', add: 'Add review evidence', empty: 'Review the selected revisions', checks: [] },
};

export const RECIPES = {
  asset: { label: '3D Asset (Layered)', stages: ['concept', 'whitebox', 'detail', 'base_color', 'textures', 'game'] },
  animation_layered: { label: 'Animation (Layered)', stages: ['anim_brief', 'key_poses', 'timing', 'anim_polish', 'game'] },
  vfx_layered: { label: 'VFX (Layered)', stages: ['vfx_concept', 'vfx_shape', 'vfx_color', 'vfx_shaders', 'game'] },
  location: { label: 'Location or mesh (Classic)', stages: ['concept', 'whitebox', 'build', 'surface', 'game', 'review'] },
  concept: { label: 'Concept only', stages: ['concept'] },
  material: { label: 'Texture or material', stages: ['material', 'game', 'review'] },
  animation: { label: 'Character animation (Classic)', stages: ['animation', 'game', 'review'] },
  effect: { label: 'Niagara VFX (Classic)', stages: ['effect', 'game', 'review'] },
  encounter: { label: 'Combined encounter', stages: ['encounter', 'game', 'review'] },
};

export const stageKeys = (board) => board.gates?.map(g => g.id) || (RECIPES[board.recipe] || RECIPES.location).stages;
