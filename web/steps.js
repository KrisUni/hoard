// Only dispatched by explicit generation actions or a bounded run.
const REQUESTS = {
  whitebox: 'Make a whitebox of the approved concept: plain grey volumes only, no surface detail. Match its layout, proportions and silhouette, and keep what the notes ask for. Use one named part per element a person may want to move, such as each pier, arch, step or wall. Add one part named "Scale 1.8 m" the size of a standing person.',
  geometry: 'Build a detailed mesh from the selected reference or model. Preserve layout, scale, edited parts and gameplay constraints. Keep named parts, pivots and modular seams.',
  sculpt: 'Sculpt the approved forms in Blender, adding only detail that serves the reference. Return a detailed GLB.',
  uv: 'Unwrap the pinned model into UV islands with padding, preserving names and shape. Bake only with available baking tools. Report any deferred bakes.',
  skinning: 'Bind the approved mesh to the target rig. Normalize weights, preserve bone names and rest pose and return a skinned GLB.',
  variants: 'Produce the requested damage or palette variant of the pinned GLB, keeping shared pieces intact.',
  materials: 'Assign distinct surface zones, base colors, roughness and metallic values to the input mesh. Preserve its geometry and names.',
  texturing: 'Produce a GLB with texture maps bound to the existing mesh. Check UV seams and tiling. Preserve material zones and geometry. If maps cannot be produced, report the limitation.',
  detail: 'Turn the approved whitebox into a detailed mesh. Keep its layout, scale and part names. Break each volume into the shapes the concept shows: trims, steps, broken edges, openings. Keep one neutral color.',
  base_color: 'Give the approved mesh its base colors. Do not move or reshape any part. Take flat colors from the concept and keep material zones clearly separate. No wear or noise.',
  textures: 'Set the final material values on the approved mesh. Do not move or reshape any part. Tune color, roughness and metallic per part so each material in the concept reads correctly.',
  build: 'Turn the approved whitebox into buildable geometry. Keep its layout, scale and part names. Split it into reusable kit pieces and add the main shapes the concept shows.',
  surface: 'Give the approved geometry its surface look. Do not move or reshape any part. Take color, roughness and metallic for each part from the concept.',
};

export const canMake = (stage) => Object.hasOwn(REQUESTS, stage);

export function stepRequest(stage, { revise = false, note = '' } = {}) {
  return [REQUESTS[stage],
    revise && 'Revise the selected draft. Start from that model (its parts file, if it has one), keep every part that is not mentioned exactly as it is, and follow the notes and 3D review shared with this job. A person may have edited that draft: keep their edits.',
    note && `Change this: ${note}`].filter(Boolean).join('\n\n');
}
