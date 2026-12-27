// Suggests the models an installed agent CLI reports, in any field that takes a model name. Typing another name still works.
// The list is asked once per page and client. It stays empty when the CLI is missing or does not answer.
export function suggestModels(input, client) {
  const id = `hoard-models-${client}`;
  input.setAttribute('list', id);
  if (document.getElementById(id)) return;
  const list = document.createElement('datalist');
  list.id = id;
  document.body.append(list);
  fetch(`/api/connections/${client}/models`, { cache: 'no-store' })
    .then((response) => response.ok ? response.json() : { models: [] })
    .then(({ models }) => list.replaceChildren(...(models || []).map(({ id: value, name }) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = name;
      return option;
    })))
    .catch(() => { /* The name can still be typed. */ });
}
