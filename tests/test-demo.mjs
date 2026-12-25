import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {almosBoard} from '../web/demo.js';
import {sources} from '../web/gates.js';

const models = Object.fromEntries(['whitebox','geometry','textured','walk'].map(key =>
  [key,{url:'/drafts/'+key+'.glb',preview:'/drafts/'+key+'.png'}]));
const board = almosBoard(models);
assert.deepEqual(board.gates.map(g=>g.kind),['concept','palette','style_sheet','whitebox','geometry','texturing','animation']);
assert.equal(board.stage,'animation');
for (const [stage,frame] of Object.entries(board.frames)) {
  assert.equal(frame.approvalId,stage === 'animation' ? null : 'example-'+stage);
  // The recorded inputs are the ones a run of this gate would use.
  const [card] = frame.cards;
  assert.deepEqual(card.revisions[0].dependencies,
    sources(board,stage,revision=>revision.url.endsWith('.glb')).map(source=>source.pin));
}
const pictures = almosBoard();
assert.equal(pictures.stage,'style_sheet');
assert.equal(pictures.walkthrough,false);
for (const stage of ['concept','palette','style_sheet']) {
  const {url} = pictures.frames[stage].cards[0].revisions[0];
  assert.ok(existsSync(new URL('../web'+url,import.meta.url)),url);
}
console.log('PASS Almos demo gates, approvals, recorded inputs and the pictures-only sample');
