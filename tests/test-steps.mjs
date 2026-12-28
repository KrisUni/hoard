// What the request for a step says.
import assert from 'node:assert/strict';
import {stepRequest} from '../web/steps.js';

assert.equal(stepRequest('My own words.'), 'My own words.');
const revise = stepRequest('My own words.', {revise: true, note: 'Widen the deck.'});
assert.match(revise, /keep their edits/);
assert.ok(revise.endsWith('Change this: Widen the deck.'));
console.log('Step request checks passed.');
