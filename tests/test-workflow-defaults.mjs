// Bundle the editor's definitions so a Python-only installation can prepare jobs.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { kindModes, template } from '../web/gates.js';
import { PROMPTS } from '../web/prompts.js';

const templates = {};
for (const mode of ['animation_layered', 'vfx_layered', 'asset', 'character', 'prop']) {
  templates[mode] = template(mode);
}
const file = new URL('../workflow_defaults.json', import.meta.url);
const defaults = { templates, kindModes, prompts: PROMPTS };
if (process.argv.includes('--write')) writeFileSync(file, JSON.stringify(defaults, null, 2) + '\n');
assert.deepEqual(JSON.parse(readFileSync(file)), defaults,
  'Refresh backend gate definitions with node tests/test-workflow-defaults.mjs --write');
