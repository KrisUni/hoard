// The evidence viewer reads the review JSON that Hoard downloads, and the one from before picks.
import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {openEvidence} from '../web/evidence.js';
const {window,document}=parseHTML('<html><head></head><body></body></html>');
globalThis.document=document;
window.HTMLElement.prototype.showModal=()=>{};
openEvidence();
const input=document.querySelector('input'), content=document.querySelector('.ev-content');
for(const [format,key] of [['hoard-handoff-v2','reason'],['hoard-storyboard-review-v1','rationale']]) {
  const data={format,board:{title:'Knight'},status:'Draft',decisions:[{stage:'geometry',status:'Picked by you',[key]:'Best shape',
    snapshot:{caption:'Visor',revision:{sha256:'abc'}}}]};
  const bytes=new TextEncoder().encode(JSON.stringify(data));
  Object.defineProperty(input,'files',{configurable:true,value:[{name:'review.json',size:bytes.length,arrayBuffer:async()=>bytes}]});
  await input.onchange();
  const lines=[...content.querySelectorAll('.ev-line')].map(line=>line.textContent);
  for(const line of ['BoardKnight','DecisionPicked by you','ChoiceVisor','ReasonBest shape','SHA-256abc']) assert.ok(lines.includes(line),format+' '+line);
}
console.log('PASS evidence viewer reads both review formats');
