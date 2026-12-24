import {promptFor} from './gates.js';

// Keep one-off direction separate from the prompt saved with the gate. A closed
// details element still submits its fields, so a saved prompt survives each run.
export function stepFields({gate, revise = false, canStartOver = false, buildChoice}) {
  const title = revise ? 'What should change?' : 'Instructions for this run';
  const hint = revise ? 'Describe the change and what to keep.' : 'Leave blank to use the board and gate instructions.';
  const note = `<label class="sb-run-note">${title} (optional)<textarea name="note" rows="2" maxlength="2000" autofocus placeholder="${hint}"></textarea></label>`;
  const fresh = canStartOver ? '<label class="sb-check"><input type="checkbox" name="fresh" value="1"><span>Start over instead of changing this version</span></label>' : '';
  const advanced = gate ? `<details class="sb-advanced">
    <summary>Advanced settings <span>${gate.instructions ? 'Custom prompt' : 'Default prompt'}</span></summary>
    <label class="sb-gate-prompt">Gate prompt<textarea name="prompt" rows="8" maxlength="1500">${promptFor(gate).replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</textarea>
      <small class="sb-fieldhint">Saved with this gate. Clear the box to restore the default.</small></label>
    </details>` : '';
  // The execution method and local-code warning must stay visible.
  return note + fresh + buildChoice + advanced;
}
