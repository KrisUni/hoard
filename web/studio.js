import {openConnections} from './connections.js';
import {mountCompanion} from './companion.js';
import {mountStoryboard} from './storyboard.js';
import {mountCollections} from './collections.js';
import {openAgent, runAgent} from './agents.js';
import {openEvidence} from './evidence.js';
import './feedback.js';

const $ = id => document.getElementById(id);
const tabs = [...document.querySelectorAll('#tabbar [data-tab]')];
const query = new URLSearchParams(location.search);
let board, companion, catalogue, viewer, active, lastScan;

// Keep the same palette as users move between tools.
function initTheme() {
  const button = $('themeBtn');
  let light = false;
  try { light = localStorage.getItem('hoardWorkspaceTheme') === 'light'; } catch { /* Storage is optional. */ }
  function apply() {
    document.documentElement.classList.toggle('light', light);
    button.textContent = light ? '☾' : '☀';
    button.title = light ? 'Switch to dark theme' : 'Switch to light theme';
    button.setAttribute('aria-label', button.title);
  }
  apply();
  button.onclick = () => {
    light = !light;
    apply();
    try { localStorage.setItem('hoardWorkspaceTheme', light ? 'light' : 'dark'); } catch { /* Session only. */ }
  };
}
initTheme();
const get = async (path, body) => {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || 'Unable to save. Reload and retry.');
  return result;
};
function warn(error) {
  console.error(error);
  if (window.__hoardToast) window.__hoardToast(error.message, true);
  else { $('flash').hidden = false; $('flash').textContent = error.message; }
}
async function sendToBoard(item) {
  await navigate('board');
  const controller = await board;
  await controller.addItem(item);
}
async function openOnBoard(placement) {
  await navigate('board');
  const controller = await board;
  controller.reveal(placement);
}
async function navigate(tab) {
  if (!tabs.some(t => t.dataset.tab === tab)) tab = 'board';
  active = tab;
  document.body.dataset.tab = tab;
  $('boardPage').hidden = tab !== 'board';
  $('collectionsPage').hidden = tab !== 'collections';
  if (window.__library) window.__library.setTab(tab);
  else {
    $('app').hidden = tab !== 'anim';
    $('lib').hidden = !['assets','vfx','textures','materials'].includes(tab);
    $('prop').hidden = tab !== 'proposals';
    const url = new URL(location.href);
    url.searchParams.set('tab',tab);
    history.replaceState(null,'',url);
  }
  for (const t of tabs) {
    t.classList.toggle('on', t.dataset.tab === tab);
    t.setAttribute('aria-pressed', String(t.dataset.tab === tab));
  }
  if (tab === 'board') {
    board ??= mountStoryboard($('boardRoot'), {openAgent, runAgent, demo:query.get('demo') === '1'});
    const controller = await board;
    if (active === 'board') companion ??= mountCompanion(controller);
  } else if (tab === 'collections') {
    if (!catalogue) catalogue = mountCollections($('collectionsRoot'), {sendToBoard, openOnBoard});
    else await (await catalogue).refresh();
  } else if (tab === 'anim') {
    viewer ??= import('./viewer.js').catch(e => {
      $('status').textContent = 'The 3D viewer requires WebGL. Use Library to browse clips.';
      warn(e);
    });
  }
}
tabs.forEach(t => t.onclick = () => {
  if (t.dataset.tab === 'board' && active === 'board' && board) {
    return board.then(controller => controller.goToMap()).catch(warn);
  }
  return navigate(t.dataset.tab).catch(warn);
});
$('connectionsBtn').onclick = () => openConnections();
$('evidenceBtn').onclick = () => openEvidence();
window.addEventListener('hoard-legacy-ready', () => window.__library.setTab(active));
window.hoardBoardItem = async (id, info) => {
  try {
    const [lib, {data}] = await Promise.all([get('/api/catalogue'), get('/api/workspace/library')]);
    const item = lib.items.find(a => a.id === id && !a.offline && !a.aliasOf);
    if (!item) throw new Error('The item is offline. Relink it in Library first.');
    const base = data.aliases?.[item.uid] || item.name;
    const label = info?.note ? base + ' · ' + Number(info.time).toFixed(2) + 's · ' + info.note : base;
    await sendToBoard({...item, ...info, label});
  } catch (e) { warn(e); }
};
window.hoardArchive = async ids => {
  try {
    const confirmed = await window.__hoardConfirm('Archive in Hoard?',
      'Hide ' + ids.length + ' item(s) from browsing. Originals stay on disk. Restore from Library → Archive.', 'Archive');
    if (!confirmed) return;
    const [lib, ws] = await Promise.all([get('/api/catalogue'), get('/api/workspace/library')]);
    const matches = new Set(ids);
    ws.data.archived = [...new Set([...(ws.data.archived || []),
      ...lib.items.filter(a => matches.has(a.id) && !a.offline).map(a => a.uid)])];
    await get('/api/workspace/library', ws);
    window.dispatchEvent(new Event('hoard-library-changed'));
    window.__hoardToast('Archived in Hoard. Your files are unchanged.');
    return true;
  } catch (e) { warn(e); }
};
setInterval(async () => {
  if (active !== 'board' || !board || document.hidden || document.body.classList.contains('is-companion')) return;
  try { await (await board).syncBoards(); }
  catch { /* Retry after a local server restart. */ }
}, 2000);
setInterval(async () => {
  if (active !== 'collections' || !catalogue || document.hidden) return;
  try {
    const version = (await get('/api/version')).lib.split('-')[0];
    if (lastScan && lastScan !== version && !$('collectionsRoot').querySelector('.hc-overlay, :focus')) {
      await (await catalogue).refresh();
    }
    lastScan = version;
  } catch { /* Leave the last view intact while the server is restarting. */ }
}, 5000);
async function start() {
  let tab = query.get('tab');
  if (!tab && query.has('list')) {
    const lists = await get('/api/lists');
    tab = lists.find(l => l.name === query.get('list'))?.tab;
  }
  await navigate(tab || (query.has('clip') || query.has('q') ? 'anim'
    : query.has('proposal') ? 'proposals' : 'board'));
}
start().catch(warn);
