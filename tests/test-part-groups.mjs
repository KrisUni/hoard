// Part names from real models, grouped for the pictures in 3D Focus.
import assert from 'node:assert/strict';
import { groupParts } from '../web/part-groups.js';

const groups = (names) => groupParts(names).map(({ label, indexes }) => [label, indexes.length]);
assert.deepEqual(groups(['Torso', 'Neck_Scarf', 'Neck_Scarf_2', 'Neck_Scarf_End', 'Flame_Upper', 'Flame_Lower']), [['Torso', 1], ['Neck Scarf', 3], ['Flame', 2]]);
assert.deepEqual(groups(['TeethUpper', 'Skull', 'TeethLower', 'cloth_back_a', 'cloth_sash']), [['Teeth', 2], ['Skull', 1], ['cloth', 2]]);
assert.deepEqual(groups(['King_Skull', 'King_Hand_L', 'King_Hand_R']), [['King_Skull', 1], ['Hand', 2]], 'a word on every part is skipped');
assert.deepEqual(groups(['Cube.001', 'Cube.002']), [['Cube.001', 1], ['Cube.002', 1]]);
assert.deepEqual(groups(['Deck']), [['Deck', 1]]);
assert.deepEqual(groups(['手_1', '***', '手_2']), [['手', 2], ['***', 1]], 'any alphabet, and names without letters');
console.log('test-part-groups ok');
