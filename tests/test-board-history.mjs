// Undo restores the document but never the live state: running jobs, gate runs and the map layout stay as they are now.
import assert from 'node:assert/strict';
import {createBoardHistory} from '../web/board-history.js';

const doc=(title,{run,flow,control,stages=['a'],map}={})=>({map,boards:[{id:'b',title,...(flow&&{flow}),...(control!==undefined&&{control}),
  frames:Object.fromEntries(stages.map(s=>[s,{cards:[],...(run&&{run})}]))}]});
const undoTo=(before,now)=>{const h=createBoardHistory();h.push(before);return h.undo(now).boards[0]};

// A finished job stays finished, and one that started since keeps running.
assert.equal(undoTo(doc('old',{run:{job:'done'}}),doc('new')).frames.a.run,undefined);
assert.equal(undoTo(doc('old'),doc('new',{run:{job:'live'}})).frames.a.run.job,'live');
// A gate run survives only while its gates exist and its client still has access.
const flow={path:['a','c'],paired:true};
assert.equal(undoTo(doc('old',{flow:{path:['a']}}),doc('new')).flow,undefined);
assert.equal(undoTo(doc('old'),doc('new',{flow,stages:['a','c']})).flow,undefined);
assert.ok(undoTo(doc('old',{stages:['a','c']}),doc('new',{flow,stages:['a','c']})).flow);
assert.equal(undoTo(doc('old',{control:'',stages:['a','c']}),doc('new',{flow,stages:['a','c']})).flow,undefined);

const h=createBoardHistory();
assert.equal(h.undo(doc('only')),undefined);
for(let i=0;i<51;i++) h.push(doc('v'+i));
let now=h.undo(doc('v51',{map:'moved'}));
assert.equal(now.boards[0].title,'v50'); assert.equal(now.map,'moved');
now=h.redo(now); assert.equal(now.boards[0].title,'v51'); assert.ok(!h.canRedo);
let steps=0; while(h.canUndo){now=h.undo(now);steps++}
assert.equal(steps,50); assert.equal(now.boards[0].title,'v1','the oldest step is dropped');
h.push(doc('edit')); assert.ok(!h.canRedo,'a new edit clears redo');

// A refused step leaves no entry, and the documents recorded after it get their work back.
h.clear();
const mark=d=>{d.restored=true};
h.push(doc('before removal')); const removal=h.latest();
h.push(doc('newer edit')); now=h.undo(doc('now'));
assert.ok(h.withdraw(removal,mark));
assert.ok(!h.canUndo); assert.ok(h.redo(now).restored);
assert.equal(h.withdraw(removal,mark),false);
console.log('PASS undo and redo keep live jobs, gate runs and the map, 50 steps, refused steps');
