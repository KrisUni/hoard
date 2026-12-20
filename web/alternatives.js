// Object and phase alternatives: tracked branches inside one phase of a storyboard.
// An alternative is a copy of one card (an object branch) or of a layout of cards (a phase branch).
// It keeps the asset identity of the card it came from, lives in its own lane to the right of the
// main direction and can be collapsed into a stack or made the main direction.
// Approvals, picks and the source cards are never changed by these functions.

export const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const MAIN = '@main';
const GAP = 120;          // between the phase's content and a new lane
const LANE_PAD = 24;      // lane outline around its cards
const LANE_HEAD = 50;     // lane header above its cards
const GROUP_HEAD = 52;    // frame (group) header above its cards, see shapes.js
const STACK = { w: 260, h: 204 };

const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const newId = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const activeRevision = (card) => card?.revisions?.find((revision) => revision.id === card.revisionId) || card?.revisions?.at(-1);
const frameKey = (id) => `@frame/${id}`;
const number = (value, fallback) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;

function nextID(records = [], type) {
  const taken = new Set(records.map((record) => record.id));
  let index = 1;
  while (taken.has(`${type}-${index}`)) index++;
  return `${type}-${index}`;
}

// The card's outline on the canvas, caption included.
export function cardBox(card) {
  const x = Number(card.x) || 0, y = Number(card.y) || 0;
  const w = number(card.w, 275);
  const h = card.kind === 'note' ? number(card.h, 145) : number(card.h, 155) + 55;
  return { x, y, w, h };
}
function bounds(cards) {
  if (!cards.length) return null;
  const boxes = cards.map(cardBox);
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  return { x, y, right: Math.max(...boxes.map((box) => box.x + box.w)), bottom: Math.max(...boxes.map((box) => box.y + box.h)) };
}

export const branchById = (frame, id) => (frame?.branches || []).find((branch) => branch.id === id) || null;
export const branchOf = (frame, card) => card?.branch ? branchById(frame, card.branch) : null;
export const mainCards = (frame) => (frame?.cards || []).filter((card) => !branchById(frame, card.branch));
export function laneCards(frame, id) {
  if (id === MAIN) return mainCards(frame);
  return (frame?.cards || []).filter((card) => card.branch === id && branchById(frame, id));
}
export const laneOf = (frame, card) => branchOf(frame, card)?.id || MAIN;

// The object a card is (1.21): alternatives carry `object`, the id of the first card of their line, which survives the
// removal of that card. Older boards follow alternativeOf; a dangling alternativeOf names the removed original.
// A card that is no one's alternative (including a duplicate) is its own object.
export function objectOf(frame, card) {
  if (!card) return null;
  const seen = new Set();
  let current = card;
  while (!current.object && current.alternativeOf && !seen.has(current.id)) {
    seen.add(current.id);
    const source = (frame?.cards || []).find((item) => item.id === current.alternativeOf && item.kind !== 'note');
    if (!source) return current.alternativeOf;
    current = source;
  }
  return current.object || current.id;
}

// A lane id that was never used on this phase, even by a discarded lane, so a late agent result can never land in a
// different lane that happens to reuse an old id (19-A). frame.laneSeq remembers the highest number handed out.
function newLaneId(frame) {
  const used = (frame.branches || []).map((branch) => Number(/^branch-(\d+)$/.exec(branch.id)?.[1]) || 0);
  const next = Math.max(Number(frame.laneSeq) || 0, ...used) + 1;
  frame.laneSeq = next;
  return `branch-${next}`;
}
// The lane a note belongs to: the lane of the card it is pinned to, else its own.
function noteLane(frame, note) {
  const target = note.pin?.cardId && (frame?.cards || []).find((card) => card.id === note.pin.cardId);
  return laneOf(frame, target || note);
}
// Notes that apply to work in one lane: that lane's notes and notes marked global (note.global). Notes pinned to another
// revision, or copied from a note about an earlier revision of the source (pin.from), are left out. Main's notes never reach an alternative, nor the reverse.
export function laneNotes(frame, lane, revisionId) {
  return (frame?.cards || []).filter((card) => card.kind === 'note' && (!card.pin || (card.pin.revisionId === revisionId && !card.pin.from)) &&
    (card.global === true || noteLane(frame, card) === lane));
}
// Where a draft returned to a lane goes: under that lane's cards, so lanes keep their width and order.
export function lanePlacement(frame, lane) {
  // Below everything in the lane, notes included, so nothing is covered.
  const box = bounds(laneCards(frame, lane));
  if (!box) return null;
  return { x: box.x, y: box.bottom + 30 };
}
export const mainName = (frame) => String(frame?.mainName || '').trim() || 'Main';
export function laneLabel(frame, card) {
  const branch = branchOf(frame, card);
  return branch ? `${branch.letter} · ${branch.name}` : frame?.branches?.length ? mainName(frame) : '';
}
// Cards that are drawn: everything except the members of collapsed alternatives.
export function visibleCards(frame) {
  return (frame?.cards || []).filter((card) => !branchOf(frame, card)?.collapsed);
}

export function nextLetter(frame) {
  const used = new Set((frame?.branches || []).map((branch) => branch.letter));
  return [...LETTERS].find((letter) => !used.has(letter)) || `${LETTERS.at(-1)}${(frame?.branches || []).length}`;
}

// Copy cards with their frames (groups), arrows and pinned notes. Each copy starts from its card's
// current revision, as a new revision whose parent is that revision.
function copyCards(frame, ids, { dx = 0, dy = 0, stamp, makeId = newId, track = true } = {}) {
  const chosen = new Set(ids);
  // Notes pinned to a copied card travel with it.
  for (const card of frame.cards) if (card.kind === 'note' && chosen.has(card.pin?.cardId)) chosen.add(card.id);
  const sources = frame.cards.filter((card) => chosen.has(card.id));
  const map = new Map(), revisions = new Map();
  const copies = sources.map((card) => {
    const copy = structuredClone(card);
    copy.id = makeId();
    map.set(card.id, copy.id);
    delete copy.branch;
    delete copy.alternativeOf;
    delete copy.copiedFrom;
    delete copy.object;
    copy.x = (Number(card.x) || 0) + dx;
    copy.y = (Number(card.y) || 0) + dy;
    if (card.kind !== 'note') {
      const source = activeRevision(card);
      const revision = { ...structuredClone(source), id: makeId(), created: stamp };
      // Only this copy's own origin is recorded: never the source revision's branch, copy or restore origin (1.19.4).
      for (const key of ['jobId', 'earlier', 'branchedFrom', 'copiedFrom', 'restoredRevision']) delete revision[key];
      // lineage lists every branch point back to the original, so the history survives the removal of a card in between.
      const first = (card.revisions || [])[0];
      const before = first?.lineage || (first?.branchedFrom ? [first.branchedFrom] : []);
      delete revision.lineage;
      if (track) { revision.parent = source.id; revision.branchedFrom = { cardId: card.id, revisionId: source.id }; revision.lineage = [revision.branchedFrom, ...before]; }
      else { delete revision.parent; revision.copiedFrom = { cardId: card.id, revisionId: source.id }; }
      revisions.set(source.id, revision.id);
      copy.revisions = [revision];
      copy.revisionId = revision.id;
      if (track) { copy.alternativeOf = card.id; copy.object = objectOf(frame, card); } else copy.copiedFrom = card.id;
    }
    return copy;
  });
  // A copied note pins the copy's revision. A note about an earlier revision of the source, which the copy does not
  // carry, keeps that as `from` (card, revision, version) and stays out of agent context, as it did on the source.
  for (const copy of copies) {
    if (!copy.pin || !map.has(copy.pin.cardId)) continue;
    const source = sources.find((card) => card.id === copy.pin.cardId);
    const target = copies.find((card) => card.id === map.get(copy.pin.cardId));
    const mapped = revisions.get(copy.pin.revisionId);
    const pinned = (source?.revisions || []).findIndex((r) => r.id === copy.pin.revisionId);
    const from = copy.pin.from || (!mapped && pinned >= 0 ? { cardId: source.id, revisionId: copy.pin.revisionId, version: pinned + 1 } : null);
    copy.pin = { cardId: target.id, revisionId: mapped || target.revisionId, ...(from && { from }) };
  }
  // Frames whose members are all copied, and arrows between copied objects.
  const groups = [], links = [];
  const keys = new Map(map);
  for (const group of frame.groups || []) {
    if (!group.cardIds?.length || !group.cardIds.every((id) => map.has(id))) continue;
    const copy = { ...structuredClone(group), id: nextID([...(frame.groups || []), ...groups], 'group'), cardIds: group.cardIds.map((id) => map.get(id)) };
    groups.push(copy);
    keys.set(frameKey(group.id), frameKey(copy.id));
  }
  for (const link of frame.links || []) {
    if (!keys.has(link.from) || !keys.has(link.to)) continue;
    links.push({ ...structuredClone(link), id: nextID([...(frame.links || []), ...links], 'link'), from: keys.get(link.from), to: keys.get(link.to) });
  }
  return { copies, groups, links, map };
}

// A new alternative to the right of everything in the phase. Returns { branch, copies }.
export function createAlternative(frame, ids, { name, stamp = new Date().toISOString(), makeId = newId } = {}) {
  const sources = frame.cards.filter((card) => ids.includes(card.id));
  if (!sources.length) throw new Error('Select a card or frame to branch.');
  if (!sources.some((card) => card.kind !== 'note')) throw new Error('An alternative needs at least one draft, not only notes.');
  const from = bounds(sources);
  const all = bounds(frame.cards);
  // A note marked for every direction already applies to the new lane: copying it would repeat it in every brief (19-C).
  const copied = sources.filter((card) => !(card.kind === 'note' && card.global === true && !card.pin));
  const { copies, groups, links } = copyCards(frame, copied.map((card) => card.id), { dx: all.right + GAP - from.x, stamp, makeId });
  const parents = [...new Set(sources.map((card) => branchOf(frame, card)?.id || null))];
  const letter = nextLetter(frame);
  const branch = {
    id: newLaneId(frame), letter, name: String(name || '').trim().slice(0, 60) || `Alternative ${letter}`,
    kind: sources.filter((card) => card.kind !== 'note').length === 1 ? 'object' : 'phase',
    from: sources.filter((card) => card.kind !== 'note').map((card) => card.id), parent: parents.length === 1 ? parents[0] : null,
    created: stamp, collapsed: false,
  };
  for (const copy of copies) copy.branch = branch.id;
  frame.branches = [...(frame.branches || []), branch];
  frame.cards.push(...copies);
  if (groups.length) frame.groups = [...(frame.groups || []), ...groups];
  if (links.length) frame.links = [...(frame.links || []), ...links];
  return { branch, copies };
}

// A plain duplicate: new cards beside the originals, with identities of their own. Not tracked as a branch.
export function duplicateCards(frame, ids, { stamp = new Date().toISOString(), makeId = newId, offset = 36 } = {}) {
  const sources = frame.cards.filter((card) => ids.includes(card.id));
  if (!sources.length) throw new Error('Select something to duplicate.');
  const { copies, groups, links, map } = copyCards(frame, sources.map((card) => card.id), { dx: offset, dy: offset, stamp, makeId, track: false });
  // A duplicate stays in the lane it was made in.
  for (const card of frame.cards) {
    const copy = map.has(card.id) && copies.find((entry) => entry.id === map.get(card.id));
    if (copy && card.branch && branchById(frame, card.branch)) copy.branch = card.branch;
  }
  frame.cards.push(...copies);
  if (groups.length) frame.groups = [...(frame.groups || []), ...groups];
  if (links.length) frame.links = [...(frame.links || []), ...links];
  return copies;
}

// The alternative becomes the main direction; the previous main direction becomes an alternative.
// Cards keep their ids, positions, revisions and approvals.
export function promoteBranch(frame, id, { stamp = new Date().toISOString() } = {}) {
  const branch = branchById(frame, id);
  if (!branch) throw new Error('This alternative no longer exists.');
  const formerMain = mainCards(frame);
  const promoted = laneCards(frame, id);
  const others = (frame.branches || []).filter((entry) => entry.id !== id);
  let demoted = null;
  if (formerMain.length) {
    const letter = branch.letter;
    demoted = { id: newLaneId(frame), letter, name: mainName(frame) === 'Main' ? 'Previous main' : mainName(frame),
      kind: 'phase', from: [], parent: null, created: stamp, collapsed: false };
    for (const card of formerMain) card.branch = demoted.id;
  }
  for (const card of promoted) delete card.branch;
  frame.mainName = branch.name;
  frame.branches = demoted ? [...others, demoted] : others;
  // Alternatives that came from the promoted lane now come from the main direction, and the reverse.
  for (const entry of frame.branches) {
    if (entry.parent === id) entry.parent = null;
    else if (entry.parent === null && demoted && entry !== demoted) entry.parent = demoted.id;
  }
  return demoted;
}

export function renameLane(frame, id, name) {
  const clean = String(name || '').trim().slice(0, 60);
  if (!clean) throw new Error('Enter a name.');
  if (id === MAIN) { frame.mainName = clean; return; }
  const branch = branchById(frame, id);
  if (!branch) throw new Error('This alternative no longer exists.');
  branch.name = clean;
}

export function setCollapsed(frame, id, collapsed) {
  const branch = branchById(frame, id);
  if (branch) branch.collapsed = !!collapsed;
  return branch;
}

// Drop lanes without cards and membership in lanes that no longer exist.
export function pruneBranches(frame) {
  if (!frame) return;
  const branches = (frame.branches || []).filter((branch) => frame.cards.some((card) => card.branch === branch.id));
  for (const card of frame.cards) if (card.branch && !branches.some((branch) => branch.id === card.branch)) delete card.branch;
  for (const branch of branches) if (branch.parent && !branches.some((other) => other.id === branch.parent)) branch.parent = null;
  if (branches.length) frame.branches = branches; else { delete frame.branches; }
}

// Headroom a phase needs above its top card for lane and frame headers.
export const headroom = (frame) => (frame?.branches?.length ? LANE_HEAD + (frame.groups?.length ? GROUP_HEAD : 0) : frame?.groups?.length ? GROUP_HEAD : 0);

function laneBox(frame, cards) {
  const box = bounds(cards);
  if (!box) return null;
  const ids = new Set(cards.map((card) => card.id));
  const framed = (frame.groups || []).some((group) => group.cardIds?.some((id) => ids.has(id)));
  const top = box.y - (framed ? GROUP_HEAD : 0) - LANE_HEAD;
  return { x: box.x - LANE_PAD, y: top, w: box.right - box.x + LANE_PAD * 2, h: box.bottom - top + LANE_PAD };
}

// Lane outlines, headers and collapsed stacks, drawn behind the cards of one phase.
// thumb(card) gives a preview image URL; icon(name) gives an inline SVG.
export function lanesMarkup(frame, { thumb = () => '', icon = () => '' } = {}) {
  if (!frame?.branches?.length) return '';
  const tool = (action, value, label, glyph, text = '') => `<button type="button" class="sb-lane-tool" data-sb-action="${action}" data-sb-value="${escapeHTML(value)}" title="${escapeHTML(label)}" aria-label="${escapeHTML(label)}">${icon(glyph)}${text ? `<span>${escapeHTML(text)}</span>` : ''}</button>`;
  const parts = [];
  const main = mainCards(frame);
  const mainBox = laneBox(frame, main);
  if (mainBox) {
    parts.push(`<div class="sb-lane is-main" data-sb-lane="${MAIN}" style="left:${mainBox.x}px;top:${mainBox.y}px;width:${mainBox.w}px;height:${mainBox.h}px"><div class="sb-lane-header" data-branch-id="${MAIN}" title="Main direction · drag to move"><span class="sb-lane-letter">${icon('check')}</span><span class="sb-lane-name">${escapeHTML(mainName(frame))}</span><span class="sb-lane-kind">Main direction</span>${tool('lane-rename', MAIN, `Rename ${mainName(frame)}`, 'pen')}</div></div>`);
  }
  for (const branch of frame.branches) {
    const cards = laneCards(frame, branch.id);
    if (!cards.length) continue;
    const parent = branch.parent ? branchById(frame, branch.parent) : null;
    const origin = branch.kind === 'object'
      ? `Object alternative${branch.from?.[0] ? ` · from ${escapeHTML(frame.cards.find((card) => card.id === branch.from[0])?.caption || 'a removed card')}` : ''}`
      : `Layout alternative${parent ? ` · from ${escapeHTML(parent.letter)}` : ''}`;
    if (branch.collapsed) {
      const first = cards.find((card) => card.kind !== 'note') || cards[0];
      const box = bounds(cards);
      const url = thumb(first);
      parts.push(`<button type="button" class="sb-stack" data-sb-action="lane-expand" data-sb-value="${escapeHTML(branch.id)}" style="left:${box.x}px;top:${box.y}px;width:${STACK.w}px" title="Expand ${escapeHTML(branch.name)}" aria-label="Expand alternative ${escapeHTML(branch.letter)}, ${escapeHTML(branch.name)}, ${cards.length} ${cards.length === 1 ? 'card' : 'cards'}"><span class="sb-stack-sheet"></span><span class="sb-stack-sheet"></span><span class="sb-stack-face">${url ? `<img alt="" draggable="false" src="${escapeHTML(url)}">` : `<span class="sb-stack-empty">${icon('branch')}</span>`}</span><span class="sb-stack-caption"><b>${escapeHTML(branch.letter)}</b><span>${escapeHTML(branch.name)}</span><small>${cards.length} ${cards.length === 1 ? 'card' : 'cards'}</small></span></button>`);
      continue;
    }
    const box = laneBox(frame, cards);
    parts.push(`<div class="sb-lane" data-sb-lane="${escapeHTML(branch.id)}" style="left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px"><div class="sb-lane-header" data-branch-id="${escapeHTML(branch.id)}" title="${escapeHTML(branch.name)} · drag to move"><span class="sb-lane-letter">${escapeHTML(branch.letter)}</span><span class="sb-lane-name">${escapeHTML(branch.name)}</span><span class="sb-lane-kind">${origin}</span>${tool('lane-main', branch.id, `Make ${branch.name} the main direction`, 'check', 'Make main')}${tool('lane-collapse', branch.id, `Collapse ${branch.name}`, 'minus')}${tool('lane-rename', branch.id, `Rename ${branch.name}`, 'pen')}${tool('lane-discard', branch.id, `Discard ${branch.name}`, 'close')}</div></div>`);
  }
  return `<div class="sb-lanes" aria-label="Alternatives">${parts.join('')}</div>`;
}
