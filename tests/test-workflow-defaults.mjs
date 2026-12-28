// Bundle the editor's definitions so a Python-only installation can prepare jobs.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { instance, kindModes, kindPhases, library, measurements, modes, template } from '../web/gates.js';
import { PROMPTS } from '../web/prompts.js';

const templates = {};
for (const mode of ['animation_layered', 'vfx_layered']) {
  templates[mode] = template(mode);
}
// The gates a paired chat can choose for a new asset board.
const gates = Object.fromEntries(library('asset').map(({ kind }) => [kind, instance(kind)]));
// Every gate a chat can add to a board, of any mode.
const allGates = Object.fromEntries(Object.keys(modes).flatMap(mode => library(mode)).map(({ kind }) => [kind, instance(kind)]));
const file = new URL('../workflow_defaults.json', import.meta.url);
const defaults = { templates, gates, allGates, kindModes, kindPhases, measurements, prompts: PROMPTS };
if (process.argv.includes('--write')) writeFileSync(file, JSON.stringify(defaults, null, 2) + '\n');
assert.deepEqual(JSON.parse(readFileSync(file)), defaults,
  'Refresh backend gate definitions with node tests/test-workflow-defaults.mjs --write');
// A new asset gate needs a phase of its own choosing, or a run would put it in one that no other gate has.
assert.deepEqual(Object.keys(kindPhases).filter(kind => kindPhases[kind] === 'asset'), []);
assert.deepEqual(Object.keys(PROMPTS).filter(kind => !kindPhases[kind]), []);
