import assert from 'node:assert/strict';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
import {mountCollections} from '../web/collections.js';
const {window,document}=parseHTML('<html><body><main id="root"></main></body></html>');
globalThis.window=window; globalThis.document=document; globalThis.CustomEvent=window.CustomEvent;
globalThis.CSS={escape:s=>s};

const summary=(id,name,extra)=>({id,name,type:'Environment',status:'draft',phase:'concept',phaseLabel:'Concept',currentRevision:1,
  approvedRevision:null,revisions:1,placements:1,representations:['concept_art'],updated:'2026-01-0'+id.length+'T00:00:00Z',thumbnail:'/drafts/'+id+'.png',...extra});
let assets=[summary('a','Fallen bell tower',{status:'approved',approvedRevision:1}),
  summary('bb','Crossing blockout',{phase:'whitebox',phaseLabel:'Whitebox',status:'changes_pending',currentRevision:2,approvedRevision:1,revisions:2,thumbnail:null,activeBranch:'A · Ancient stone'}),
  summary('ccc','Stone kit',{type:'Prop',status:'needs_review'})];
const detail=id=>({...assets.find(a=>a.id===id),
  placements:[{board:'east',boardTitle:'East approach',stage:'whitebox',stageLabel:'Whitebox',card:'card-'+id,status:'changes_pending',currentRevision:2},
    {board:'east',boardTitle:'East approach',stage:'whitebox',stageLabel:'Whitebox',card:'alt-'+id,status:'draft',currentRevision:3,branch:'B · Rope'}],
  representationList:[{role:'blender_object',ref:{file:'EastBridge.blend',object:'Bridge_Main'},origin:'manual'},{role:'preview_3d',ref:{url:'/drafts/x.glb'},label:'Bridge',revision:2,origin:'derived'}],
  dependencies:[{asset:'a',name:'Fallen bell tower',role:'approval_input',origin:'derived'},
    {asset:'a',name:'Fallen bell tower',role:'uses',origin:'manual'}],dependents:[],impact:[{asset:'ccc',name:'Stone kit'}],
  revisionHistory:[{number:1,title:'First',author:'person',created:'2026-01-01T00:00:00Z'},{number:2,title:'Second',author:'agent',created:'2026-01-02T00:00:00Z'}],
  preview:{status:'ready',glb:'/drafts/x.glb',views:{front:'/drafts/f.png',side:'/drafts/s.png',top:'/drafts/t.png'},stats:{triangles:384,bounds:{dimensions:[6,2,3.15]}}}});
const posts=[];
globalThis.fetch=async(path,opt={})=>{
  let data;
  if(path==='/api/catalogue') data={items:[{uid:'f',id:'src/f',name:'File',source:'Source'}]};
  else if(path==='/api/workspace/library') data={revision:0,data:{}};
  else if(path==='/api/assets') data={assets,types:['Environment','Prop','Other'],stages:{concept:'Concept',whitebox:'Whitebox'}};
  else if(path.startsWith('/api/assets/')) {
    const id=decodeURIComponent(path.slice(12).split('/')[0]);
    if(opt.method==='POST') {const body=JSON.parse(opt.body);posts.push([path.slice(12),body]);
      if (path.endsWith('/'+id)||path.endsWith('/lock')) assets=assets.map(a=>a.id===id?{...a,...body}:a);}
    data=detail(id);
  } else throw Error('Unexpected '+path);
  return {ok:true,json:async()=>structuredClone(data),text:async()=>''};
};

const root=document.querySelector('#root'); const opened=[];
await mountCollections(root,{sendToBoard(){},openOnBoard:p=>opened.push(p)});
const wait=()=>new Promise(r=>setTimeout(r,30));
const q=s=>{const e=root.querySelector(s);assert.ok(e,'missing '+s+' in '+root.textContent.slice(0,300));return e};
const event=(target,extras={})=>({target,key:'',preventDefault(){},stopPropagation(){},...extras});
const click=async s=>{root.onclick(event(q(s)));await wait();};
const pick=(el,value)=>{for(const o of el.querySelectorAll('option'))o.toggleAttribute('selected',o.value===value);};
const choose=async(s,value)=>{const el=q(s);pick(el,value);root.onchange(event(el));await wait();};

// The view sits beside the file collections and starts with the most recently changed asset.
await click('[data-nav=hoard]');
assert.equal(q('.hc-heading h2').textContent,'Hoard assets');
assert.deepEqual([...root.querySelectorAll('[data-ha-asset]')].map(e=>e.dataset.haAsset),['ccc','bb','a']);
assert.equal(q('[data-ha-asset=bb] .ha-state').textContent,'Draft changes');
assert.equal(q('[data-ha-asset=a] img').getAttribute('src'),'/drafts/a.png');
assert.equal(root.querySelector('[data-ha-asset=bb] img'),null);

await choose('[data-ha-filter=type]','Prop');
assert.deepEqual([...root.querySelectorAll('[data-ha-asset]')].map(e=>e.dataset.haAsset),['ccc']);
await choose('[data-ha-filter=type]','');
await choose('[data-ha-filter=sort]','status');
assert.deepEqual([...root.querySelectorAll('.hc-grid [data-ha-asset]')].map(e=>e.dataset.haAsset),['ccc','bb','a']);
await choose('[data-ha-filter=status]','approved');
assert.deepEqual([...root.querySelectorAll('.hc-grid [data-ha-asset]')].map(e=>e.dataset.haAsset),['a']);
await choose('[data-ha-filter=status]','');
root.oninput(event(Object.assign(q('.hc-search'),{value:'blockout'})));await new Promise(r=>setTimeout(r,200));
assert.deepEqual([...root.querySelectorAll('.hc-grid [data-ha-asset]')].map(e=>e.dataset.haAsset),['bb']);

// Details: placements, representations, dependencies, revisions and the 3D preview.
await click('[data-ha-asset=bb]');
const text=q('.ha-detail').textContent;
for (const expected of ['East approach · Whitebox · Asset V2','Active branch: A · Ancient stone','Whitebox · B · Rope · Asset V3','EastBridge.blend · Bridge_Main','Fallen bell tower','V2 Second','384 triangles','6.00 × 2.00 × 3.15 m'])
  assert.ok(text.includes(expected),'missing '+expected+' in '+text);
assert.equal(root.querySelectorAll('.ha-views img').length,3);
await click('[data-ha-act=open]');
assert.deepEqual(opened,[{board:'east',boardTitle:'East approach',stage:'whitebox',stageLabel:'Whitebox',card:'card-bb',status:'changes_pending',currentRevision:2}]);

// Rename and change type through the registry. Other Library writes are untouched.
await click('[data-ha-act=rename]');
q('[data-ha-form] [name=name]').value='East Approach Bridge';
root.onsubmit(event(q('[data-ha-form]')));await wait();
await click('[data-ha-act=type]');
pick(q('[data-ha-form] [name=type]'),'Prop');
root.onsubmit(event(q('[data-ha-form]')));await wait();
assert.deepEqual(posts,[['bb',{name:'East Approach Bridge'}],['bb',{type:'Prop'}]]);
assert.equal(q('.ha-head strong').textContent,'East Approach Bridge');  // the search for "blockout" no longer matches it

// Escape closes a dialog without leaving the view.
await click('[data-ha-act=rename]');
root.onkeydown(event(q('[data-ha-form] input'),{key:'Escape'}));await wait();
assert.equal(root.querySelector('[data-ha-form]'),null);
assert.equal(q('.hc-heading h2').textContent,'Hoard assets');
const save=async()=>{root.onsubmit(event(q('[data-ha-form]')));await wait();};
await click('[data-ha-act=add-link]');
await choose('[data-ha-form] [name=role]','unreal');
assert.equal(q('[data-ha-object]').hidden,true);
q('[data-ha-form] [name=path]').value='/Game/Archtree/Bridge';
await save();
assert.deepEqual(posts.at(-1),['bb/representations',{role:'unreal',ref:{path:'/Game/Archtree/Bridge'},label:''}]);
assert.equal(root.querySelectorAll('[data-ha-act=remove-dependency]').length,1);
assert.ok(q('.ha-detail').textContent.includes('Pinned · approval input'));
await click('[data-ha-act=add-dependency]');
assert.ok(q('[data-ha-form]').textContent.includes('Stone kit'));
assert.equal(root.querySelector('[name=asset] option[value=bb]'),null);
assert.ok(q('[name=asset] option[value=ccc]').hasAttribute('disabled'));
root.oninput(event(Object.assign(q('[data-ha-search]'),{value:'tower'})));
assert.equal(root.querySelector('[name=asset] option[value=ccc]'),null);
pick(q('[name=asset]'),'a');
pick(q('[name=role]'),'material');
await save();
assert.deepEqual(posts.at(-1),['bb/dependencies',{asset:'a',role:'material'}]);
await click('[data-ha-act=remove-dependency]');
assert.ok(q('[data-ha-form]').textContent.includes('Pinned inputs stay in place'));
await save();
assert.deepEqual(posts.at(-1),['bb/dependencies/remove',{asset:'a',role:'uses'}]);
await click('[data-ha-act=lock]');
await save();
for(const act of ['rename','add-link','remove-link','add-dependency','remove-dependency'])
  assert.equal(root.querySelector('[data-ha-act='+act+']'),null);
await click('[data-ha-act=unlock]');
q('[name=confirm]').value='East Approach Bridge';
await save();
assert.deepEqual(posts.at(-1),['bb/lock',{locked:false,confirm:'East Approach Bridge'}]);
console.log('PASS Hoard assets view, editing, search, locks, manual links and dependencies');
