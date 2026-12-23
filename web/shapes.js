const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

const cardIDs = frame => new Set(frame.cards.map(card => card.id));
// User cards have generated IDs. A reserved prefix lets frames participate in
// existing local and cross-phase arrows without rewriting old board files.
export const frameKey = id => '@frame/' + id;
const hasObject = (frame, id) => frame?.cards.some(card => card.id === id) ||
  frame?.groups?.some(group => frameKey(group.id) === id);

export const arrowHandle = `<button type="button" class="sb-arrow-handle" data-arrow-handle
  aria-label="Connect to another object" title="Drag to connect · Click to pick a destination">
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="3" cy="12" r="1.7"/><path d="M4.5 10.5 12 3M6 3h6v6"/></svg></button>`;

const existingIDs = (ids, available) => [...new Set(ids)].filter(id => available.has(id));
const close = '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="m3 3 6 6M9 3 3 9"/></svg>';

export function nextID(records, type) {
  const taken = new Set(records.map(record => record.id));
  let index = 1;
  while (taken.has(`${type}-${index}`)) index++;
  return `${type}-${index}`;
}

export function groupCards(frame, ids, title) {
  const cardIds = existingIDs(ids, cardIDs(frame));
  if (cardIds.length < 2) return null;
  const groups = frame.groups ?? [];
  const group = { id: nextID(groups, 'group'), title: String(title ?? '').trim() || 'Frame', cardIds };
  const members = new Set(cardIds);
  frame.groups = groups.map(other => ({
    ...other, cardIds: other.cardIds.filter(id => !members.has(id)),
  })).filter(other => other.cardIds.length);
  frame.groups.push(group);
  return group;
}

export function groupIds(frame, id) {
  const group = frame.groups?.find(group => group.id === id);
  return group ? existingIDs(group.cardIds, cardIDs(frame)) : [];
}

export function ungroup(frame, id) {
  if (!frame.groups?.some(group => group.id === id)) return false;
  frame.groups = frame.groups.filter(group => group.id !== id);
  return true;
}

export function linkCards(frame, from, to) {
  if (from === to || !hasObject(frame,from) || !hasObject(frame,to)) return null;
  const links = frame.links ?? [];
  if (links.some(link => link.from === from && link.to === to)) return null;
  const link = { id: nextID(links, 'link'), from, to };
  frame.links = [...links, link];
  return link;
}

const endpointKey = ({stage, cardId}) => JSON.stringify([stage, cardId]);

export function linkPhases(board, from, to) {
  const links = board.links ?? [];
  const exists = ({stage, cardId}) => hasObject(board.frames[stage],cardId);
  if (from.stage === to.stage || !exists(from) || !exists(to) ||
      links.some(link => endpointKey(link.from) === endpointKey(from) && endpointKey(link.to) === endpointKey(to))) return null;
  const link = { id: nextID(links, 'link'), from: { ...from }, to: { ...to } };
  board.links = [...links, link];
  return link;
}

export function prunePhaseLinks(board, stage, removed = new Set()) {
  if (board.links) board.links = board.links.filter(link =>
    ![link.from, link.to].some(endpoint => endpoint.stage === stage && (removed.has(endpoint.cardId) || !hasObject(board.frames[stage],endpoint.cardId))));
}

export function unlink(frame, id) {
  if (!frame.links?.some(link => link.id === id)) return false;
  frame.links = frame.links.filter(link => link.id !== id);
  return true;
}

export function pruneShapes(frame) {
  const cards = cardIDs(frame);
  if (frame.groups) {
    frame.groups = frame.groups.map(group => ({ ...group, cardIds: existingIDs(group.cardIds, cards) }))
      .filter(group => group.cardIds.length);
  }
  if (frame.links) frame.links = frame.links.filter(link => hasObject(frame,link.from) && hasObject(frame,link.to) && link.from !== link.to);
}

function dimension(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function cardBox(card, size) {
  const x = Number(card.x);
  const y = Number(card.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const w = dimension(size?.w, dimension(card.w, 275));
  const h = dimension(size?.h, card.kind === 'note' ? dimension(card.h, 145) : dimension(card.h, 155) + 55);
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
}

function removeButton(action, id, label, style = '') {
  return `<button type="button" class="sb-shape-remove" data-sb-action="${action}" data-sb-value="${escapeHTML(id)}" aria-label="${escapeHTML(label)}" title="${escapeHTML(label)}"${style}>${close}</button>`;
}

function groupBox(group, boxes) {
  const cards = group.cardIds.map(id => boxes.get(id)).filter(Boolean);
  if (!cards.length) return null;
  const x = Math.min(...cards.map(card => card.x)) - 18;
  const y = Math.min(...cards.map(card => card.y)) - 52;
  const w = Math.max(...cards.map(card => card.x + card.w)) - x + 18;
  const h = Math.max(...cards.map(card => card.y + card.h)) - y + 18;
  return {x,y,w,h,cx:x+w/2,cy:y+h/2};
}

function groupMarkup(group, boxes, captions) {
  const box=groupBox(group,boxes);
  if (!box) return '';
  const {x,y,w,h}=box;
  const title = group.title || 'Frame';
  boxes.set(frameKey(group.id),box);
  captions.set(frameKey(group.id),title);
  return `<div class="sb-group" data-sb-frame="${escapeHTML(frameKey(group.id))}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><div class="sb-group-header" data-group-id="${escapeHTML(group.id)}"><span>${escapeHTML(title)}</span>${arrowHandle}${removeButton('ungroup', group.id, `Ungroup ${title}`)}</div></div>`;
}

function edge(box, dx, dy) {
  const step = Math.min(box.w / (2 * Math.abs(dx)), box.h / (2 * Math.abs(dy)));
  return [box.cx + dx * step, box.cy + dy * step];
}

function route(a, b, reciprocal, reverse) {
  const dx = b.cx - a.cx;
  const dy = b.cy - a.cy;
  if (dx || dy) {
    const start = edge(a, dx, dy);
    const end = edge(b, -dx, -dy);
    const gap = ((end[0] - start[0]) * dx + (end[1] - start[1]) * dy) / Math.hypot(dx, dy);
    if (!reciprocal && gap >= 26) return [start, end];
  }
  // When the gap is narrow, route outside both cards to keep the arrow and its control accessible.
  if (Math.abs(dx) >= Math.abs(dy)) {
    const outside = reverse ? Math.max(a.y + a.h, b.y + b.h) + 54 : Math.min(a.y, b.y) - 54;
    const startX = dx ? a.cx : a.x + a.w / 3;
    const endX = dx ? b.cx : b.x + b.w * 2 / 3;
    return [[startX, reverse ? a.y + a.h : a.y], [startX, outside], [endX, outside], [endX, reverse ? b.y + b.h : b.y]];
  }
  const outside = reverse ? Math.min(a.x, b.x) - 54 : Math.max(a.x + a.w, b.x + b.w) + 54;
  return [[reverse ? a.x : a.x + a.w, a.cy], [outside, a.cy], [outside, b.cy], [reverse ? b.x : b.x + b.w, b.cy]];
}

function linkMarkup(link, boxes, captions, reciprocal, selected, crossPhase = false) {
  const a = boxes.get(link.from);
  const b = boxes.get(link.to);
  if (!a || !b || link.from === link.to) return '';
  const points = route(a, b, reciprocal, reciprocal && String(link.from) > String(link.to));
  const start = points[0];
  const end = points.at(-1);
  const beforeEnd = points.at(-2);
  const dx = end[0] - beforeEnd[0];
  const dy = end[1] - beforeEnd[1];
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uy = dy / length;
  const arrow = [end, [end[0] - ux * 10 + uy * 4.5, end[1] - uy * 10 - ux * 4.5],
    [end[0] - ux * 10 - uy * 4.5, end[1] - uy * 10 + ux * 4.5]];
  const middle = [0, 1].map(axis => {
    if (points.length === 2) return (start[axis] + end[axis]) / 2;
    return (start[axis] + 3 * points[1][axis] + 3 * points[2][axis] + end[axis]) / 8;
  });
  const x = Math.min(...points.map(point => point[0])) - 16;
  const y = Math.min(...points.map(point => point[1])) - 16;
  const w = Math.max(...points.map(point => point[0])) - x + 16;
  const h = Math.max(...points.map(point => point[1])) - y + 16;
  const path = `M ${start.join(' ')} ${points.length === 2 ? 'L' : 'C'} ${points.slice(1).map(point => point.join(' ')).join(' ')}`;
  const label = `Remove arrow from ${captions.get(link.from) || 'card'} to ${captions.get(link.to) || 'card'}`;
  const buttonPosition = ` style="left:${middle[0] - x}px;top:${middle[1] - y}px"`;
  return `<div class="sb-link${selected ? ' is-selected' : ''}" data-link-id="${escapeHTML(link.id)}"${crossPhase ? ' data-cross-phase' : ''} style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><svg viewBox="${x} ${y} ${w} ${h}" aria-hidden="true"><path class="sb-link-stroke" d="${path}"/><polygon class="sb-link-arrow" points="${arrow.map(point => point.join(',')).join(' ')}"/><path class="sb-link-hit" d="${path}"/></svg>${removeButton(crossPhase ? 'unlink-phase' : 'unlink', link.id, label, buttonPosition)}</div>`;
}

export function shapesMarkup(frame, stage, { selectedLink, cardSizes } = {}) {
  if (!frame.groups?.length && !frame.links?.length) return '<div class="sb-shapes"></div>';
  const boxes = new Map(frame.cards.map(card => [card.id, cardBox(card, cardSizes?.get(card.id))]));
  const captions = new Map(frame.cards.map(card => [card.id, card.caption]));
  const links = frame.links ?? [];
  const groups = (frame.groups ?? []).map(group => groupMarkup(group, boxes, captions)).join('');
  const arrows = links.map(link => linkMarkup(link, boxes, captions,
    links.some(other => other.from === link.to && other.to === link.from), selectedLink === link.id)).join('');
  return `<div class="sb-shapes" data-shapes-stage="${escapeHTML(stage)}">${groups}${arrows}</div>`;
}

export function phaseLinksMarkup(links = [], stages, selectedLink, strings = '') {
  const boxes = new Map(), captions = new Map();
  for (const [stage, { cards, groups, y }] of stages) {
    const local = new Map();
    for (const card of cards) {
      const key = endpointKey({stage, cardId: card.id});
      boxes.set(key, cardBox({...card, y: card.y + y}));
      captions.set(key, card.caption);
      local.set(card.id,boxes.get(key));
    }
    for (const group of groups || []) {
      const key=endpointKey({stage,cardId:frameKey(group.id)});
      boxes.set(key,groupBox(group,local));
      captions.set(key,group.title);
    }
  }
  const endpoints = links.map(link => ({
    id: link.id, from: endpointKey(link.from), to: endpointKey(link.to),
  }));
  return `<div class="sb-board-links">${strings || ''}${endpoints.map(link => linkMarkup(link, boxes, captions,
    endpoints.some(other => other.from === link.to && other.to === link.from), selectedLink === link.id, true)).join('')}</div>`;
}
