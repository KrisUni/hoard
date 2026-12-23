import assert from 'node:assert/strict';
import {demoProjects} from '../web/demo.js';
import {followPath} from '../web/paths.js';
import {sources} from '../web/gates.js';

const sample = () => ({id:'east', frames:{concept:{cards:['tower','causeway','lift'].map(id =>
  ({id, caption:id, revisions:[{id:id+'-1'}]})), pick:'tower', evidence:{}, approvals:[]}}});
const stages = {concept:{checks:[]}};
const models = Object.fromEntries(['block','crown','frost','ember','ice'].map(key =>
  [key,{url:'/drafts/'+key+'.glb',preview:'/drafts/'+key+'.png'}]));
const {boards,activeBoard} = demoProjects(sample,stages,models);
assert.deepEqual(boards.map(b=>b.id),['demo-knight','east','sample-causeway','sample-lift']);
const [board] = boards;
assert.equal(activeBoard,board.id);
assert.equal(board.mode,'asset');
assert.deepEqual(board.gates.map(g=>g.kind),['concept','whitebox','geometry','materials']);
const {geometry,materials} = board.frames;
for (const [stage,id,mesh,surface] of [['geometry','frost','frost','ice'],['materials','ember','crown','ember']]) {
  followPath(board,stage,id);
  assert.equal(geometry.pick,mesh);
  assert.equal(materials.pick,surface);
  assert.equal(materials.approvalId,null);
  assert.equal(geometry.approvalId,'example-'+mesh);
  assert.equal(sources(board,'materials',revision=>revision.url.endsWith('.glb'))[0].revision.url,models[mesh].url);
}
assert.equal(demoProjects(sample,stages).activeBoard,'east');
console.log('PASS editable knight paths, approvals, agent input and classic demo fallback');
