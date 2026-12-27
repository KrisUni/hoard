// A dropdown for a field that takes a model name, filled with the models the installed agent CLI reports.
// The input keeps the value, so forms and scripts read and set it as before. It shows for "Other…", and when there is no list.
const OTHER = '\0other';  // not a possible model name
const lists = new Map();  // client -> promise of its models, asked once per page
const pickers = new WeakMap();

function modelsOf(client) {
  if (!lists.has(client)) lists.set(client, fetch(`/api/connections/${client}/models`, { cache: 'no-store' })
    .then((response) => response.ok ? response.json() : {})
    .then(({ models }) => models || [])
    .catch(() => []));
  return lists.get(client);
}

// Call again after setting input.value or changing the client. Changes the page only when something differs, so an open dropdown stays open.
export function pickModel(input, client) {
  let picker = pickers.get(input);
  if (!picker) {
    const select = document.createElement('select');
    // A label names only its first field, so name both.
    const name = input.closest('label')?.firstChild.textContent.trim() || 'Model';
    for (const field of [select, input]) field.setAttribute('aria-label', name);
    select.hidden = true;
    input.before(select);
    picker = { select, models: [], other: false, shown: '' };
    pickers.set(input, picker);
    select.addEventListener('change', () => {
      picker.other = select.value === OTHER;
      if (!picker.other) input.value = select.value;
      paint(input, picker);
      if (picker.other) input.focus();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  if (picker.client !== client) {
    Object.assign(picker, { client, models: [], other: false });
    modelsOf(client).then((models) => {
      if (picker.client !== client) return;
      picker.models = models;
      paint(input, picker);
    });
  }
  paint(input, picker);
}

function paint(input, picker) {
  const { select, models, other } = picker;
  const options = [['', input.placeholder], ...models.map(({ id, name }) => [id, name === id ? id : `${name} · ${id}`])];
  // A saved name the CLI does not list, as with an older CLI, stays selectable.
  if (!other && !options.some(([id]) => id === input.value)) options.push([input.value, input.value]);
  options.push([OTHER, 'Other…']);
  const shown = JSON.stringify(options);
  if (picker.shown !== shown) {
    picker.shown = shown;
    select.replaceChildren(...options.map(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    }));
  }
  const value = other ? OTHER : input.value;
  if (select.value !== value) select.value = value;
  select.disabled = input.disabled;
  select.hidden = !models.length;
  input.hidden = !!models.length && !other;
}
