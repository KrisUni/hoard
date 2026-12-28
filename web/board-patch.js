// What Hoard itself saved between two copies of the boards, item by item, so it can join newer edits on this page.
// A part that was also changed here does not fit. That is a conflict for the person, never a silent choice.

// The server returns object keys in another order.
const sortKeys = (key, value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map((name) => [name, value[name]])) : value;
export const text = (value) => JSON.stringify(value, sortKeys);
export const same = (one, other) => text(one) === text(other);

// The parts that merge on their own. Everything else is taken as a whole, such as a gate, a revision or an arrow.
const cards = { lists: { revisions: {} } };
const frames = { lists: { cards, links: {}, groups: {}, branches: {} }, together: ['pick', 'pickInfo'] };
const board = { lists: { gates: {}, links: {}, removedGates: {}, suggestedGates: {} }, map: { frames }, view: ['stage', 'viewport'] };
const root = { lists: { boards: board }, view: ['activeBoard'] };

const keyOf = (item) => item.id ?? item.gate?.id;
const find = (list, id) => list?.find((item) => keyOf(item) === id);
const read = (from, keys) => Object.fromEntries(keys.map((key) => [key, from[key] ?? null]));
// How often a board names a card or gate: in picks, arrows, groups, pins and inputs. The open gate is no use of it.
const uses = ({ stage, viewport, ...content }, id) => JSON.stringify(content).split(JSON.stringify(id)).length;

// A step of a path is a key of an object, or [list, id] for an item of a list.
const at = (doc, path) => path.reduce((value, step) => Array.isArray(step) ? find(value?.[step[0]], step[1]) : value?.[step], doc);

export function patchBetween(before, after) {
  const out = [];
  function compare(old, now, shape, path) {
    const { lists = {}, map = {}, together = [], view = [] } = shape;
    const special = new Set([...Object.keys(lists), ...Object.keys(map), ...together, ...view]);
    const plain = [...new Set([...Object.keys(old), ...Object.keys(now)])].filter((key) => !special.has(key)).map((key) => [key]);
    for (const keys of together.length ? [...plain, together] : plain) {
      if (!same(read(old, keys), read(now, keys))) out.push({ path, set: Object.fromEntries(keys.map((key) => [key, now[key]])), before: read(old, keys) });
    }
    for (const [name, item] of Object.entries(lists)) {
      const was = old[name] || [], is = now[name] || [];
      const ids = was.map(keyOf), order = is.map(keyOf);
      for (const entry of was) if (!find(is, keyOf(entry))) out.push({ path, list: name, remove: entry,
        ...(['cards', 'gates'].includes(name) && { uses: uses(at(before, [path[0]]), keyOf(entry)) }) });
      for (const entry of is) {
        const known = find(was, keyOf(entry));
        if (!known) out.push({ path, list: name, add: entry });
        else if (item.lists) compare(known, entry, item, [...path, [name, keyOf(entry)]]);
        else if (!same(known, entry)) out.push({ path, list: name, replace: entry, before: known });
      }
      // Only the order of gates means something.
      if (name === 'gates' && !same(ids, order)) out.push({ path, list: name, order, before: ids });
    }
    for (const [name, item] of Object.entries(map)) {
      const was = old[name] || {}, is = now[name] || {};
      for (const key of new Set([...Object.keys(was), ...Object.keys(is)])) {
        if (was[key] && is[key]) compare(was[key], is[key], item, [...path, name, key]);
        else out.push({ path: [...path, name], set: { [key]: is[key] }, before: { [key]: was[key] ?? null } });
      }
    }
  }
  compare(before, after, root, []);
  return out;
}

export const boardOf = ({ path, add }) => path.length ? path[0][1] : add?.id;
export const picksIn = (patch) => patch.filter((entry) => entry.set?.pickInfo);

function fitsEntry(doc, entry, patch) {
  const target = at(doc, entry.path);
  if (!target) return false;
  if (entry.set) {
    const keys = Object.keys(entry.set), now = read(target, keys);
    if (!same(now, entry.before) && !same(now, read(entry.set, keys))) return false;
    if (!entry.set.pickInfo) return true;
    // The picked version must still be here, or come along.
    const added = patch.filter((other) => other.add && same(other.path, entry.path)).map((other) => other.add);
    const { pick, pickInfo } = entry.set, card = find([...target.cards, ...added], pick);
    return [...card?.revisions || [], ...patch.filter((other) => other.add && same(other.path, [...entry.path, ['cards', pick]])).map((other) => other.add)]
      .some((revision) => revision.id === pickInfo.revisionId);
  }
  const list = target[entry.list] || [];
  if (entry.order) {
    const kept = list.map(keyOf).filter((id) => entry.before.includes(id));
    return same(kept, entry.before.filter((id) => kept.includes(id))) || same(kept, entry.order.filter((id) => kept.includes(id)));
  }
  if (entry.replace) return [entry.before, entry.replace].some((item) => same(item, find(list, keyOf(item))));
  if (entry.remove) {
    const here = find(list, keyOf(entry.remove));
    // Something new here may point at it, such as an arrow or a pinned note.
    return !here || same(here, entry.remove) && (!entry.uses || uses(at(doc, [entry.path[0]]), keyOf(here)) <= entry.uses);
  }
  const { add } = entry, here = find(list, keyOf(add));
  const owner = entry.list === 'boards' ? add.parent?.boardId : entry.list === 'cards' ? add.pin?.cardId : null;
  if (owner && !find(list, owner) && !patch.some((other) => other.add && keyOf(other.add) === owner)) return false;
  return !here || same(here, add);
}
export const fits = (doc, patch) => patch.every((entry) => fitsEntry(doc, entry, patch));

// Puts the items in this order. Gates that were added here stay behind the gate they followed.
function arrange(list, order) {
  const result = order.map((id) => find(list, id)).filter(Boolean);
  list.forEach((item, index) => {
    if (!order.includes(keyOf(item))) result.splice(index ? result.indexOf(list[index - 1]) + 1 : 0, 0, item);
  });
  list.splice(0, list.length, ...result);
}

export function apply(doc, patch) {
  for (const entry of structuredClone(patch)) {
    const target = at(doc, entry.path);
    if (entry.set) {
      for (const [key, value] of Object.entries(entry.set)) if (value === undefined) delete target[key]; else target[key] = value;
      continue;
    }
    const list = target[entry.list] ||= [];
    if (entry.order) arrange(list, entry.order);
    else {
      const id = keyOf(entry.add || entry.remove || entry.replace), index = list.findIndex((item) => keyOf(item) === id);
      if (entry.remove) { if (index >= 0) list.splice(index, 1); }
      else if (index < 0) {
        const { add } = entry;
        // Both sides put a new card in the next free place, so one would hide the other.
        if (entry.list === 'cards' && list.some((item) => item.x === add.x && item.y === add.y)) {
          add.x = Math.max(...list.map((item) => item.x + item.w + 23));
        }
        list.push(add);
      }
      else if (entry.replace) list[index] = entry.replace;
    }
  }
  // The gate that was open here may be gone.
  for (const item of doc.boards) if (item.stage && item.gates && !item.frames[item.stage]) item.stage = item.gates[0].id;
}
