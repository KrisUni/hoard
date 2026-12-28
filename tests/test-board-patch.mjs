// What Hoard saved for a chat joins newer edits on the page. The same part changed on both sides is a conflict.
import assert from 'node:assert/strict';
import {patchBetween, fits, apply, same, boardOf, picksIn} from '../web/board-patch.js';

const card=(id,...versions)=>({id,kind:'draft',caption:id,x:0,w:280,revisionId:versions.at(-1),revisions:versions.map(v=>({id:v}))});
const base={activeBoard:'k',boards:[{id:'k',title:'Knight',brief:'',stage:'b',
  gates:['a','b','c'].map(id=>({id,kind:id,label:id})),
  links:[{id:'link-1',from:{stage:'a',cardId:'A'},to:{stage:'b',cardId:'B'}}],
  frames:{a:{cards:[card('A','A1','A2'),card('spare','s1')],pick:'A',pickInfo:{by:'agent',revisionId:'A1'}},b:{cards:[card('B','B1')],pick:null},c:{cards:[]}}}]};
const board=d=>d.boards[0];
const change=(fn,from=base)=>{const d=structuredClone(from);fn(board(d),d);return d};
const removeGate=b=>{
  const index=b.gates.findIndex(g=>g.id==='b');
  (b.removedGates??=[]).push({gate:b.gates[index],frame:b.frames.b,index,links:b.links});
  b.links=[]; b.gates.splice(index,1); delete b.frames.b;
};
const removeSpare=b=>{b.frames.a.cards=b.frames.a.cards.filter(c=>c.id!=='spare')};
const note=(b,extra)=>b.frames.a.cards.push({id:'n',kind:'note',text:'mine',x:300,y:22,w:227,...extra});

// Each: what the chat did, an edit here that fits, and an edit here that does not.
const cases={
  title:[b=>{b.title='Dark knight'},b=>{b.brief='Mine'},b=>{b.title='Mine'}],
  gate:[b=>{b.gates[1].models={claude:'opus'}},b=>{b.gates[2].label='Mine'},b=>{b.gates[1].label='Mine'}],
  'gate order':[b=>{b.gates.reverse()},b=>note(b),b=>{b.gates.unshift(b.gates.pop())}],
  'added gate':[b=>{b.gates.splice(1,0,{id:'x',label:'x'});b.frames.x={cards:[]}},b=>{b.gates[2].label='Mine'},b=>{b.gates.push({id:'x',label:'other'})}],
  'removed gate':[removeGate,b=>note(b),b=>{b.frames.b.cards.push({id:'n',kind:'note'})}],
  caption:[b=>{b.frames.a.cards[0].caption='New'},b=>{b.frames.a.cards[0].x=40},b=>{b.frames.a.cards.shift()}],
  'shown version':[b=>{b.frames.a.cards[0].revisionId='A1'},b=>{b.frames.a.cards[0].caption='Mine'},
    b=>{b.frames.a.cards[0].revisions.push({id:'A3'});b.frames.a.cards[0].revisionId='A3'}],
  'removed card':[removeSpare,b=>note(b),b=>note(b,{pin:{cardId:'spare',revisionId:'s1'}})],
  'removed card with an arrow':[removeSpare,b=>{b.title='Mine'},b=>{b.links.push({id:'link-2',from:{stage:'a',cardId:'spare'},to:{stage:'b',cardId:'B'}})}],
  'pinned note':[b=>b.frames.a.cards.push({id:'m',kind:'note',x:600,y:22,w:227,pin:{cardId:'spare'}}),b=>note(b),removeSpare],
  pick:[b=>{Object.assign(b.frames.a,{pick:'spare',pickInfo:{by:'agent',revisionId:'s1'}})},b=>note(b),
    b=>{b.frames.a.pickInfo={by:'person',revisionId:'A1'}}],
};
for (const [name,[chat,mine,clash]] of Object.entries(cases)) {
  const theirs=change(chat), patch=patchBetween(base,theirs);
  const alone=structuredClone(base);
  assert.ok(fits(alone,patch),name);
  apply(alone,patch);
  assert.deepEqual(patchBetween(alone,theirs),[],name+' arrives whole');
  const both=change(mine);
  assert.ok(fits(both,patch),name+' joins an independent edit');
  apply(both,patch);
  assert.ok(fits(both,patch),name+' can arrive twice');
  // The page's own edit is all that is left to save.
  const left=patchBetween(theirs,both);
  assert.ok(left.length && same(left.map(boardOf),left.map(()=>'k')),name+' keeps the edit made here');
  assert.ok(!fits(change(clash),patch),name+' never replaces the same part changed here');
}

// A gate added here stays behind the gate it followed, and an open gate that a chat removed is closed.
const mine=change(b=>{b.gates.splice(1,0,{id:'mine',label:'mine'});b.frames.mine={cards:[]}});
apply(mine,patchBetween(base,change(b=>{b.gates.push(b.gates.shift())})));
assert.deepEqual(board(mine).gates.map(g=>g.id),['b','c','a','mine']);
const open=structuredClone(base);
apply(open,patchBetween(base,change(removeGate)));
assert.equal(board(open).stage,'a');

// Two new notes in the same free place end up next to each other.
const beside=change(b=>note(b));
apply(beside,patchBetween(base,change(b=>note(b,{id:'theirs'}))));
assert.deepEqual(board(beside).frames.a.cards.slice(-2).map(c=>[c.id,c.x]),[['n',300],['theirs',550]]);

// A pick needs its version here. An older undo step may not have it.
const picked=patchBetween(base,change(b=>{b.frames.b.pick='B';b.frames.b.pickInfo={by:'agent',revisionId:'B1'}}));
assert.equal(picksIn(picked).length,1);
assert.ok(!fits(change(b=>{b.frames.b.cards[0].revisions=[{id:'B0'}]}),picked));
console.log('PASS chat edits join independent edits, overlapping picks, versions, gate order and deletions are conflicts');
