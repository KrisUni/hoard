// Default prompt for each gate kind. A gate's own `instructions` replace it.
// Only what the step is, what it must not change and which file comes back. The direction comes from the thread
// behind the gate, its notes and what the person writes, and a long default would drown that out.
export const PROMPTS = {
  // Asset Build
  concept: 'This is the concept: a picture that sets the direction. Return one image per direction.',
  palette: 'This is the color palette: 8 to 12 base colors for this asset, each with a swatch, name, hex code and use. Take them from the concept. Return one PNG.',
  style_sheet: 'This is the style sheet: the concept from the front, side and back at one scale, with its colors and materials. Keep any model you build simple. Beside each material, note its surface and wear, marked “seen” or “suggested”, and repeat the notes in your closing message. Label guesses. Return one PNG.',
  modular_kit: 'This is the modular kit: the approved layout split into named pieces that snap together on one grid. Return one GLB.',
  sculpt: 'This is the high-poly sculpt: a detailed version of the approved mesh for baking, with the same silhouette and part names. Return one GLB.',
  whitebox: 'This is the whitebox: plain grey volumes that match the concept’s silhouette and proportions, with no surface detail. Start from the style sheet’s script if it built a model. Name each part. Return one GLB.',
  gameplay: 'This is the gameplay check: does the asset work in play? Mark what you measured and never invent a number. Do not change the model. Return one annotated image.',
  geometry: 'This is the geometry: the finished shape in one neutral color, built from the whitebox and the concept. Extend the whitebox’s script, if any. Keep the part names and any edits a person made. In a new mesh, spend triangles where they change the shape, not on flat or hidden areas. Return one GLB.',
  uv: 'This is the UV step: clean UVs for the approved mesh. Keep the part names. If a part clearly looks wrong next to the concept, fix it, even its shape. Return one GLB.',
  skinning: 'This is the skinning: attach the approved mesh to its target skeleton, using the exact bone names and rest pose. If none is given, use Unreal’s standard mannequin names. Return one skinned GLB.',
  animation: 'This is the animation: move the approved model with its own skeleton. If nothing names an action, make a walk that loops in place. Keep the mesh, weights, materials and rest pose unchanged. Return one GLB with one named clip per action.',
  sockets: 'This is the sockets and parts step: named attachment points and separate pieces on the approved asset. Keep its look unchanged. Return one GLB.',
  variants: 'This is the variants step: a changed version of the approved asset that still belongs to the same family. Return one GLB.',
  materials: 'This is the materials step: a named material with base color, roughness and metallic for each surface, using the approved colors and any material notes on the style sheet. Keep the part names. If a part clearly looks wrong next to the concept, fix it, even its shape. Return one GLB.',
  texturing: 'This is the texturing: base color, normal and packed occlusion, roughness and metallic images in the approved colors. Match surface and wear to the concept and style sheet notes. Fix what clearly looks wrong, even the shape. No visible repeats or painted light. Return one GLB with images inside.',
  lighting: 'This is the lighting check: the approved asset in neutral, moody and strong back light from one camera. Do not change the asset. Return one image.',
  collision: 'This is the collision: simple shapes around the approved asset, each named UCX_ plus the mesh name. Do not change the visible mesh. Return one GLB.',
  optimization: 'This is the optimization: a cheaper asset with no visible change at game distance. Keep the silhouette, part names and skeleton. Return one GLB.',
  integration: 'This is the engine check: bring a copy of the approved asset into an Unreal test folder and leave existing game assets alone. Return one capture that lists each check as passed, failed or not tested.',

  // Animation
  anim_brief: 'This is the reference: what the action is for, how it feels and how long it takes. Mark numbers you suggest. Return one image.',
  moveset: 'This is the moveset: the character’s moves, with the purpose, range, speed and follow-ups of each. Mark numbers you suggest. Return one image.',
  fairness: 'This is the fairness check: can the player see the attack coming and react? Use exact frames. Do not change the animation. Return one image.',
  transitions: 'This is the transitions step: connect the approved clip to the moves before and after it.',
  cloth: 'This is the cloth step: capes, cloth and chains that move without cutting through anything.',
  rig: 'This is the rig: the character prepared for animation on its target skeleton, using the exact bone names. Do not change the shape of the model.',
  key_poses: 'This is the key poses step: only the poses that tell the story, in order, with suggested times.',
  blocking: 'This is the blocking: the approved poses as a stepped clip, with no smooth movement between them.',
  timing: 'This is the timing: movement between the approved poses. Do not redesign the poses.',
  refinement: 'This is the refinement: clean up the approved motion. Keep its timing and poses.',
  secondary: 'This is the secondary motion: follow-through on loose and soft parts. Do not change the main motion.',
  anim_gameplay: 'This is the gameplay step: root movement and markers for hits, sound and effects on the approved clip. Do not restyle the motion.',
  anim_integration: 'This is the engine check: test a copy of the approved clip on the real character in an Unreal test folder. Return one capture that lists each check as passed, failed or not tested.',

  // VFX
  vfx_concept: 'This is the effect concept: its start, peak and fade as a strip. Return one image per direction.',
  readability: 'This is the readability check: can the player still see everything that matters in a real fight? Mark the frames where they cannot. Do not change the effect.',
  variations: 'This is the variations step: light, heavy and late-fight versions of the approved effect.',
  shape: 'This is the shape: the main form of the effect in grayscale, with no color, glow or fine detail.',
  motion: 'This is the motion: movement for the approved shape, still in grayscale.',
  vfx_timing: 'This is the timing: match the approved effect to its trigger and the animation’s markers. Mark times you had to assume.',
  vfx_color: 'This is the color step: color for the approved effect. Show it on a dark, a bright and a busy background.',
  vfx_shaders: 'This is the shader step: masks, soft edges, dissolve and glow. Keep the shape, timing and colors.',
  vfx_lighting: 'This is the lighting: light that supports the approved effect without hiding anything.',
  vfx_optimization: 'This is the optimization: measure the approved effect in the engine, then cut what players will not miss. Never estimate a number. Return one before and after image with the numbers.',
  vfx_integration: 'This is the engine check: test a copy of the approved effect with its real trigger in an Unreal test folder. Return one capture that lists each check as passed, failed or not tested.',

  // Any mode
  sound_cue: 'This is the sound plan: each sound, its exact moment and its character. Return one timeline image.',
  in_game: 'This is the in-game check: the finished work in the real level, next to its concept. Do not change anything. Return one image.',
  evidence: 'This is the evidence: each point of the brief marked as passed, failed or not tested, with what shows it. Do not change the work. Return one image.',
};
