import assert from 'node:assert/strict';
import {replan, range} from '../web/gates.js';

const board = {gates:['base','model','review','added','texture','final'].map(id=>({id,locked:id==='review'}))};
const flow = {plan:['base','model','removed','texture'],path:['model','removed','texture'],budget:1,limit:3};
const result = replan(board, flow, ['texture','review'], 3);
assert.deepEqual(result.plan,['base','model','review','texture']);
assert.deepEqual(result.path,['model','review','texture']);
assert.deepEqual(result.skip,['added']);
assert.equal(result.limit,5);
assert.equal(flow.limit,3);
assert.throws(()=>range(board,'model','texture',['review']),/locked/);
assert.throws(()=>replan(board,flow,['texture'],1),/locked/);
assert.throws(()=>replan(board,{...flow,commandHandle:'command'},['review'],2),/assigned/);
assert.deepEqual(replan(board,flow,[],1).path,['model']);
