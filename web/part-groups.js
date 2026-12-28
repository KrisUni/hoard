// Groups the parts of a model by the first word of their names, so a large model fits in a row of pictures.
// Agents name parts freely. A first word shared by every part says nothing and is skipped.
const wordsOf = (name) => name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replace(/(\p{L})(\d)/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// names -> [{ label, indexes }], in the order the groups first appear.
export function groupParts(names) {
  const words = names.map(wordsOf);
  while (names.length > 1 && words.every((list) => list.length > 1 && list[0].toLowerCase() === words[0][0].toLowerCase())) {
    for (const list of words) list.shift();
  }
  const groups = new Map();
  words.forEach((list, index) => {
    const key = (list[0] || names[index]).toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(index);
  });
  return [...groups.values()].map((indexes) => {
    const [first, ...others] = indexes.map((index) => words[index]);
    const shared = first.filter((word, at) => others.every((list) => first.slice(0, at + 1).every((w, i) => w.toLowerCase() === list[i]?.toLowerCase())));
    return { label: others.length ? shared.join(' ') : names[indexes[0]], indexes };
  });
}
