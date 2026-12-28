export const BUILD_LABELS = { blender: 'Blender', python: 'Python script' };

export function stepRequest(prompt, { revise = false, note = '' } = {}) {
  return [prompt,
    revise && 'Revise the selected draft. Start from that file, keep every part that is not mentioned exactly as it is, and follow the notes and 3D review shared with this job. A person may have edited that draft: keep their edits.',
    note && `Change this: ${note}`].filter(Boolean).join('\n\n');
}
