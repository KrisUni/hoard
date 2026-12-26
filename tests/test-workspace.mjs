import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {parseHTML} = await import(process.env.HOARD_TEST_DOM || 'linkedom');
const source = name => readFileSync(new URL('../web/' + name,import.meta.url),'utf8');
const {window,document} = parseHTML(source('index.html'));
const q = selector => document.querySelector(selector);
const tabs = ['assets','vfx','textures','materials'];
const items = tabs.map(tab => ({tab, id:tab, uid:tab, name:tab + ' example', source:'demo', group:'', kind:'Study'}));
const responses = {
  '/api/lib': {items, sources:{demo:'Demo'}, version:'1'},
  '/api/version': {lib:'1'}, '/api/lists':[], '/api/libpicks':[], '/api/proposals':[],
  '/api/catalogue': {items}, '/api/workspace/library': {revision:0, data:{}},
};
Object.assign(globalThis, {
  window, document, location:new URL('http://localhost/?tab=assets'), Event:window.Event,
  history:{replaceState(_state,_title,url){location.href=url.href;}},
  IntersectionObserver:class {observe(){}}, CSS:{escape:s=>s},
  addEventListener:window.addEventListener.bind(window), setInterval:()=>{},
  fetch:async path => {
    assert.ok(path in responses,path);
    return {ok:true,json:async()=>structuredClone(responses[path])};
  },
});
const storage = {};
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:key=>storage[key] ?? null, setItem(key,value){storage[key]=value;},
}});
window.HTMLElement.prototype.scrollIntoView = () => {};
// Linkedom provides a getter but no setter for the kind filter.
Object.defineProperty(window.HTMLSelectElement.prototype,'value',{
  get(){return this._value || '';}, set(v){this._value=v;},
});
assert.ok(q('link[href$="/workspace.css"]'));
assert.ok(!q('link[href$="/paper.css"]'));
assert.equal(q('#app .workspace-head h1').textContent,'Animations');
await import('../web/studio.js');
await import('../web/proposals.js');
const theme = () => {
  assert.equal(document.documentElement.className,q('#themeSelect').value);
  return q('#themeSelect').value;
};
const pickTheme = name => {
  assert.ok(q('#themeSelect option[value="'+name+'"]'));
  q('#themeSelect').value = name;
  q('#themeSelect').dispatchEvent(new window.Event('change'));
};
assert.equal(theme(),'black');
// The tab shell and unrendered study cards don't use Three.js.
globalThis.appTitle = (await import('../web/version.js')).appTitle;
globalThis.markTab = (await import('../web/tabs.js')).markTab;
const library = source('library.js').replace(/^import .*?;/gm,'');
await import('data:text/javascript;base64,'+Buffer.from(library).toString('base64'));
const tick = () => new Promise(resolve=>setTimeout(resolve,0));
await tick();
const go = async tab => {
  q('nav [data-tab="'+tab+'"]').click();
  await tick();
  assert.equal(document.body.dataset.tab,tab);
  assert.equal(document.querySelectorAll('.page:not([hidden])').length,1);
  // The Library's tabs have their own row, and keep Library lit in the main bar.
  const inLibrary = tab !== 'proposals';
  assert.equal(q('#tabbar .on').dataset.tab,inLibrary ? 'collections' : tab);
  assert.equal(q('#libraryTabs').hidden,!inLibrary);
  if (inLibrary) assert.equal(q('#libraryTabs .on').dataset.tab,tab);
};
for (const tab of tabs) {
  await go(tab);
  assert.equal(q('#lbTitle').textContent.toLowerCase(),tab);
  assert.ok(q('#lbDetail').hidden);
  assert.ok(!q('#lib').classList.contains('inspecting'));
  q('.card').click();
  assert.equal(q('#lbInfo h2').textContent,tab+' example');
  assert.ok(!q('#lbDetail').hidden);
  assert.ok(q('#lib').classList.contains('inspecting'));
  q('#lbClose').click();
  assert.ok(q('#lbDetail').hidden);
  assert.equal(location.searchParams.has('item'),false);
  q('.card').click();
}
await go('proposals');
assert.ok(q('#lbDetail').hidden);
assert.ok(q('#propView .workspace-empty'));
pickTheme('light');
await go('collections');
assert.equal(q('.hc-top h1').textContent,'Library');
assert.equal(document.querySelectorAll('.hc-tile').length,items.length);
assert.equal(theme(),'light');
// Each import runs studio.js again, like a reload. 'dark' is what green was saved as before black was added.
let reloads = 0;
const reload = () => import('../web/studio.js?reload='+ ++reloads);
for (const name of ['black','green','light']) {
  pickTheme(name);
  assert.equal(theme(),name);
  await reload();
  assert.equal(theme(),name);
}
storage.hoardWorkspaceTheme = 'dark';
await reload();
assert.equal(theme(),'green');
console.log('PASS shared workspace theme, tab routing, item inspector and empty proposals');
