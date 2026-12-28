import {PROMPTS} from './prompts.js';

// Stages of classic boards, which have no gate to edit. Only dispatched by explicit generation actions.
const REQUESTS = {
  whitebox: PROMPTS.whitebox,
  detail: 'Turn the approved whitebox into a detailed mesh. Keep its layout, scale and part names. Break each volume into the shapes the concept shows: trims, steps, broken edges, openings. Keep one neutral color.',
  base_color: 'Give the approved mesh its base colors. Do not move or reshape any part. Take flat colors from the concept and keep material zones clearly separate. No wear or noise.',
  textures: 'Set the final material values on the approved mesh. Do not move or reshape any part. Tune color, roughness and metallic per part so each material in the concept reads correctly.',
  build: 'Turn the approved whitebox into buildable geometry. Keep its layout, scale and part names. Split it into reusable kit pieces and add the main shapes the concept shows.',
  surface: 'Give the approved geometry its surface look. Do not move or reshape any part. Take color, roughness and metallic for each part from the concept.',
};

export const BUILD_LABELS = { blender: 'Blender', python: 'Python script' };

export const canMake = (stage) => Object.hasOwn(REQUESTS, stage);

export function stepRequest(stage, { prompt = REQUESTS[stage], revise = false, note = '' } = {}) {
  return [prompt,
    revise && 'Revise the selected draft. Start from that file, keep every part that is not mentioned exactly as it is, and follow the notes and 3D review shared with this job. A person may have edited that draft: keep their edits.',
    note && `Change this: ${note}`].filter(Boolean).join('\n\n');
}
