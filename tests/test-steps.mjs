// Which steps are made automatically, and what each request says.
import assert from 'node:assert/strict';
import {STAGES} from '../web/board-stages.js';
import {canMake, stepRequest} from '../web/steps.js';

for (const stage of ['whitebox', 'detail', 'base_color', 'textures', 'build', 'surface']) {
  assert.ok(canMake(stage), stage);
  assert.ok(STAGES[stage], `${stage} is a board stage`);
}
// A concept, a capture and a review come from a person or an engine. Inherited names are not stages.
for (const stage of ['concept', 'game', 'review', 'key_poses', 'vfx_shape', 'toString']) assert.ok(!canMake(stage), stage);

assert.doesNotMatch(stepRequest('whitebox'), /Revise|Change this/);
const revise = stepRequest('whitebox', {revise: true, note: 'Widen the deck.'});
assert.match(revise, /keep their edits/);
assert.ok(revise.endsWith('Change this: Widen the deck.'));
assert.ok(stepRequest('g_1', {prompt: 'My own words.'}) === 'My own words.');
console.log('Step request checks passed.');
