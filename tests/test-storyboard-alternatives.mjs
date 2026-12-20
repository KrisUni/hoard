// Canvas 1.19: object and phase alternatives on the storyboard canvas.
import assert from 'node:assert/strict';
import {installFocusFixture} from './focus-fixture.mjs';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountStoryboard} from '../web/storyboard.js';
const {window,document}=parseHTML('<html><body><main id="root"></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.ResizeObserver=class{observe(){} disconnect(){}};
window.matchMedia=()=>({matches:true});
globalThis.CSS={escape:s=>s}; globalThis.requestAnimationFrame=f=>setTimeout(f,1); globalThis.cancelAnimationFrame=clearTimeout;
const proto=window.HTMLElement.prototype;
Object.defineProperties(proto,{clientWidth:{get(){return 1280}},clientHeight:{get(){return 650}}});
proto.getClientRects=()=>[{}]; proto.setPointerCapture=()=>{}; proto.getBoundingClientRect=()=>({left:0,top:0,width:1280,height:650});
proto.showModal=proto.show=function(){this.open=true}; proto.close=function(){this.open=false};
globalThis.FormData=class{constructor(el){this.fields=[...el.querySelectorAll('[name]')]}getAll(k){return this.fields.filter(e=>e.getAttribute('name')===k).map(e=>e.value||'')}get(k){return this.getAll(k)[0]}has(k){return !!this.getAll(k).length}};
const dispatch=(el,type,props={})=>el.dispatchEvent(Object.assign(new window.Event(type,{bubbles:true,cancelable:true}),props));
installFocusFixture(window,document,dispatch);

const rev=(id,title)=>({id,title,url:`/drafts/${id}.png`,kind:'Concept art',sha256:id});
const accepted={id:'ok',cardId:'bridge',revisionId:'bridge-1',snapshot:{caption:'Bridge',revision:rev('bridge-1','Bridge')},dependencies:[]};
const empty=()=>({question:'?',cards:[],pick:null,evidence:{},approvals:[],approvalId:null});
const frames=Object.fromEntries(['concept','whitebox','build','surface','game','review'].map(k=>[k,empty()]));
Object.assign(frames.concept,{question:'Which crossing?',pick:'bridge',approvals:[accepted],approvalId:'ok',cards:[
  {id:'bridge',kind:'draft',x:0,y:0,w:275,h:155,caption:'Bridge',revisionId:'bridge-1',revisions:[rev('bridge-1','Bridge')]},
  {id:'pillar',kind:'draft',x:320,y:0,w:275,h:155,caption:'Pillar',revisionId:'pillar-2',revisions:[rev('pillar-1','Pillar'),rev('pillar-2','Pillar')]},
  {id:'moss',kind:'note',x:320,y:260,w:220,h:120,caption:'Note',text:'Mossy base',pin:{cardId:'pillar',revisionId:'pillar-2'}},
  {id:'narrow',kind:'note',x:0,y:260,w:220,h:120,caption:'Deck',text:'Keep the deck narrow',private:false},
  {id:'scale',kind:'note',x:0,y:420,w:220,h:120,caption:'Scale',text:'Human scale everywhere',private:false,global:true},
]});
// An arrow from Main's note, and a shared note in another phase, for the full-board summary.
frames.concept.links=[{id:'link-1',from:'narrow',to:'bridge'}];
frames.whitebox.cards=[{id:'wb-note',kind:'note',x:0,y:0,w:220,h:120,caption:'Route',text:'Keep the ramp gentle',private:false}];
let state={revision:1,data:{activeBoard:'board',boards:[{id:'board',title:'Crossing',recipe:'location',stage:'concept',brief:'',frames}]}};
globalThis.fetch=async(path,opt={})=>{
  let data;
  if(path==='/api/workspace/boards'){
    if(opt.method==='POST'){const body=JSON.parse(opt.body);assert.equal(body.revision,state.revision);state={revision:state.revision+1,data:body.data};}
    data=state;
  } else if(path==='/api/catalogue') data={items:[]};
  else if(path==='/api/workspace/library') data={data:{}};
  else throw Error('Unexpected '+path);
  return {ok:true,json:async()=>structuredClone(data)};
};
const root=document.querySelector('#root');
const wait=(ms=10)=>new Promise(r=>setTimeout(r,ms));
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s);return e};
const concept=()=>state.data.boards[0].frames.concept;
const card=id=>concept().cards.find(c=>c.id===id);
const tap=async id=>{const el=q(`[data-sb-card="${id}"]`),area=el.closest('.sb-viewport');for(const t of ['pointerdown','pointerup'])dispatch(t==='pointerdown'?el:area,t,{pointerId:3,button:0,clientX:50,clientY:50,detail:1});await wait(400);};
const key=async(k,extra={})=>{dispatch(document,'keydown',{key:k,ctrlKey:true,...extra});await wait();};
const submit=async(submitter)=>{dispatch(q('dialog form'),'submit',submitter?{submitter}:{});await wait(250);};
let brief;
await mountStoryboard(root,{openAgent:x=>{brief=x;}});
await wait();
q('[data-map-board="board"]').click();
await wait();
assert.equal(root.querySelectorAll('[data-sb-card]').length,6);  // five in Concept, one note in Whitebox
assert.equal(root.querySelector('.sb-lanes'),null,'no lanes before the first alternative');
assert.ok(q('.sb-work.is-active [data-sb-action="alternative"]').textContent.includes('Alternative layout'));

// Object alternative: select the pillar, Ctrl+D, name it.
const approvals=JSON.stringify(concept().approvals);
await tap('pillar');
assert.ok(q('.sb-work.is-active .sb-footer [data-sb-action="alternative"]'));
await key('d');
assert.ok(root.querySelector('dialog').open);
assert.equal(q('dialog [name=name]').getAttribute('placeholder'),'Alternative A');
const buttons=[...root.querySelectorAll('dialog button[type=submit]')].map(b=>b.getAttribute('value'));
assert.deepEqual(buttons,['alternative','duplicate'],'Enter creates the tracked alternative');
q('dialog [name=name]').value='Ancient stone';
await submit();
assert.equal(concept().branches.length,1);
const [branch]=concept().branches;
assert.deepEqual([branch.letter,branch.name,branch.kind,branch.from],['A','Ancient stone','object',['pillar']]);
const copy=concept().cards.find(c=>c.alternativeOf==='pillar');
assert.equal(copy.branch,branch.id);
assert.equal(copy.revisions.length,1);
assert.equal(copy.revisions[0].parent,'pillar-2');
assert.ok(copy.x>card('pillar').x+275,'the alternative opens to the right');
const copiedNote=concept().cards.find(c=>c.kind==='note'&&c.branch===branch.id);
assert.equal(copiedNote.pin.cardId,copy.id,'pinned notes travel with their card');
assert.equal(JSON.stringify(concept().approvals),approvals);
assert.equal(concept().pick,'bridge');
assert.ok(q('.sb-lane.is-main .sb-lane-name').textContent==='Main');
assert.ok(q(`.sb-lane[data-sb-lane="${branch.id}"] .sb-lane-name`).textContent==='Ancient stone');
assert.ok(q(`[data-sb-card="${copy.id}"]`).classList.contains('is-alternative'));
assert.equal(q(`[data-sb-card="${copy.id}"] .sb-option.is-branch`).textContent,'A');
assert.ok(q(`[data-sb-card="${copy.id}"]`).classList.contains('is-selected'),'the new alternative is selected');

// 1.19.1: A gets its own shared note through the note dialog (pinned to A's copy, so it joins lane A).
dispatch(document,'keydown',{key:'n'});
await wait();
q('dialog [name=text]').value='Widen the deck';
for(const o of root.querySelectorAll('dialog [name=pin] option'))o.toggleAttribute('selected',o.getAttribute('value')===copy.id);
assert.ok(q('dialog [name=global]'),'a phase with alternatives offers global notes');
q('dialog [name=global]').closest('label').remove();  // unchecked (this FormData stub reads every named field)
await submit();
const widen=concept().cards.find(c=>c.text==='Widen the deck');
assert.equal(widen.branch,branch.id,'the note joins the lane of its card');
assert.equal(widen.global,undefined);
// The agent works on the alternative only: A's notes and global notes, never Main's.
await tap(copy.id);
q('.sb-work.is-active .sb-framehead [data-sb-action="agent"]').click();
await wait();
assert.match(brief.context,/Direction: alternative A · Ancient stone of this phase \(main direction: Main\)/);
// Notes are shared unless marked private, so A's copy of the unmarked moss note is in A's brief too.
assert.match(brief.context,/Notes for A · Ancient stone:\n- Note: Mossy base\n- Note: Widen the deck/);
assert.match(brief.context,/Notes for every direction:\n- Scale: Human scale everywhere/);
assert.match(brief.context,/Full board context:\nStage: Concept \(current\)/);
assert.doesNotMatch(brief.context,/Keep the deck narrow/,'Main notes stay out of A, full-board summary included');
assert.match(brief.context,/Arrows: Note \(not shared with this job\) -> Card "Bridge"/,'an arrow names a hidden note without its text');
assert.match(brief.context,/Stage: Whitebox\n  Notes: Route: Keep the ramp gentle/,'other phases contribute their main direction');
assert.deepEqual({...brief.route,notes:undefined,globalNotes:undefined},{lane:branch.id,laneName:'A · Ancient stone',card:copy.id,cardName:'Pillar',revision:copy.revisionId,notes:undefined,globalNotes:undefined});
assert.deepEqual(brief.route.notes,[concept().cards.find(c=>c.text==='Mossy base'&&c.branch===branch.id).id,widen.id]);
assert.deepEqual(brief.route.globalNotes,['scale']);
const forA=brief;
// Main's job sees Main and global notes only.
await tap('bridge');
q('.sb-work.is-active .sb-framehead [data-sb-action="agent"]').click();
await wait();
assert.match(brief.context,/Notes for Main:\n- Deck: Keep the deck narrow/);
assert.doesNotMatch(brief.context,/Widen the deck/);
assert.match(brief.context,/Arrows: Note "Deck: Keep the deck narrow" -> Card "Bridge"/);
assert.equal(brief.route.lane,'@main');
// A's result returns to lane A even when the drawer was opened from Main; pick and approval stay.
const result=(name)=>({name,url:`/drafts/${name}.png`,sha256:name,jobId:'job-a',route:forA.route,revision:forA.route.revision});
await brief.onResult(result('wide-a'));
await wait(250);
const returned=concept().cards.find(c=>c.revisions?.[0]?.url==='/drafts/wide-a.png');
assert.equal(returned.branch,branch.id,'the draft joins lane A');
assert.ok(!returned.revisions[0].earlier,'judged against its own source, not the Main card the drawer was opened from');
assert.equal(concept().pick,'bridge');
assert.equal(JSON.stringify(concept().approvals),approvals);

// Collapse into a stack and expand again.
q(`[data-sb-action="lane-collapse"][data-sb-value="${branch.id}"]`).click();
await wait(250);
assert.equal(concept().branches[0].collapsed,true);
assert.equal(root.querySelector(`[data-sb-card="${copy.id}"]`),null,'collapsed cards are not drawn');
assert.ok(q('.sb-stack').textContent.includes('Ancient stone'));
assert.ok(q('.sb-stack small').textContent.includes('4 cards'),q('.sb-stack small').textContent);
assert.ok(q('.sb-stack img').getAttribute('src').endsWith('pillar-2.png'));
q('.sb-stack').click();
await wait(250);
assert.equal(concept().branches[0].collapsed,false);
assert.ok(q(`[data-sb-card="${copy.id}"]`));

// Drag the lane header: every card of the lane moves, the main direction stays.
const before={x:card(copy.id).x,note:copiedNote.x,pillar:card('pillar').x};
const header=q(`.sb-lane-header[data-branch-id="${branch.id}"]`), area=header.closest('.sb-viewport');
for(const [t,x] of [['pointerdown',100],['pointermove',180],['pointerup',180]])
  dispatch(t==='pointerdown'?header:area,t,{pointerId:5,button:0,clientX:x,clientY:100});
await wait(250);
assert.ok(card(copy.id).x>before.x);
assert.equal(concept().cards.find(c=>c.id===copiedNote.id).x-copiedNote.x,card(copy.id).x-before.x);
assert.equal(card('pillar').x,before.pillar);

// Details show the direction.
await tap(copy.id);
q('.sb-work.is-active .sb-footer [data-sb-action="card"]').click();
await wait();
assert.match(q('dialog').textContent,/Alternative A · Ancient stone · from Pillar/);
q('dialog [data-sb-action="close"]').click();
await wait();

// Make it the main direction: lanes swap, approvals and pick do not move.
q(`[data-sb-action="lane-main"][data-sb-value="${branch.id}"]`).click();
await wait(250);
// 1.19.5: a preview lists both sides first; nothing moves until confirmed.
assert.equal(concept().mainName,undefined);
assert.match(q('[data-sb-make-main]').textContent,/Becomes main.*wide-a.*Moves to alternative A.*Bridge/s);
await submit();
await wait(250);
assert.equal(concept().mainName,'Ancient stone');
assert.equal(card(copy.id).branch,undefined);
const demoted=concept().branches[0];
assert.equal(card('bridge').branch,demoted.id);
assert.equal(demoted.name,'Previous main');
assert.equal(JSON.stringify(concept().approvals),approvals);
assert.equal(concept().pick,'bridge');
assert.equal(q('.sb-lane.is-main .sb-lane-name').textContent,'Ancient stone');

// The lane holding the approval and pick cannot be discarded.
q(`[data-sb-action="lane-discard"][data-sb-value="${demoted.id}"]`).click();
await wait(250);
assert.ok(card('bridge'),'approved card kept');
assert.match(q('.sb-toast, [role=status]').textContent+root.textContent,/holds the pick or an approval/);

// Promote it back, then branch the whole phase with nothing selected.
q(`[data-sb-action="lane-main"][data-sb-value="${demoted.id}"]`).click();
await wait(250);
await submit();
await wait(250);
assert.equal(concept().mainName,'Previous main');
q('.sb-work.is-active').click();
await key('Escape',{ctrlKey:false});
await key('d');
assert.equal(q('dialog h2').textContent,'Alternative layout');
assert.equal(root.querySelectorAll('dialog button[type=submit]').length,1);
await submit();
const layout=concept().branches.at(-1);
assert.equal(layout.kind,'phase');
assert.equal(layout.name,`Alternative ${layout.letter}`);
const layoutCards=concept().cards.filter(c=>c.branch===layout.id);
assert.deepEqual(layoutCards.map(c=>c.alternativeOf).filter(Boolean).sort(),['bridge','pillar']);

// Rename the alternative.
q(`[data-sb-action="lane-rename"][data-sb-value="${layout.id}"]`).click();
await wait();
q('dialog [name=name]').value='Wide arch';
await submit();
assert.equal(concept().branches.at(-1).name,'Wide arch');

// A plain duplicate is a new asset in the same lane, not a tracked alternative.
await tap('pillar');
await key('d');
const duplicateButton=q('dialog button[value=duplicate]');
await submit(duplicateButton);
const dup=concept().cards.find(c=>c.copiedFrom==='pillar');
assert.ok(dup);
assert.equal(dup.alternativeOf,undefined);
assert.equal(dup.branch,undefined);
assert.equal(dup.revisions[0].parent,undefined);
assert.deepEqual(dup.revisions[0].copiedFrom,{cardId:'pillar',revisionId:'pillar-2'});

// Discard the layout alternative; undo brings it back.
const count=concept().cards.length;
q(`[data-sb-action="lane-discard"][data-sb-value="${layout.id}"]`).click();
await wait(250);
assert.equal(concept().cards.length,count-layoutCards.length);
assert.ok(!concept().branches.some(b=>b.id===layout.id));
// A result for the discarded lane asks where it goes, and only adds it once a direction is chosen.
const orphan=brief.onResult({name:'late',url:'/drafts/late.png',sha256:'late',jobId:'job-b',route:{lane:layout.id,laneName:'B · Wide arch'}});
await wait();
assert.match(q('dialog').textContent,/made for B · Wide arch, which is no longer on this phase/);
assert.equal(concept().cards.some(c=>c.revisions?.[0]?.url==='/drafts/late.png'),false,'nothing is added before a choice');
const live=concept().branches[0].id;
assert.notEqual(live,branch.id,'a lane id is never handed out twice, even after Make main (19-A)');
for(const o of root.querySelectorAll('dialog [name=lane] option'))o.toggleAttribute('selected',o.getAttribute('value')===live);
await submit();
await orphan;
await wait(250);
assert.equal(concept().cards.find(c=>c.revisions?.[0]?.url==='/drafts/late.png').branch,live);
// Undo the late result so the discard's own undo is next.
q('[data-sb-action="undo"]').click();
await wait(250);
q('[data-sb-action="undo"]').click();
await wait(250);
assert.ok(concept().branches.some(b=>b.id===layout.id));
assert.equal(JSON.stringify(concept().approvals),approvals);
console.log('PASS alternatives: Ctrl+D dialog, lanes, stacks, lane drag, make main, protected approvals, layout branch, rename, duplicate, discard and undo');
process.exit(0);
