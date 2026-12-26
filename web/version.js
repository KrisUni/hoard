// The server and offline packager put the release number in the page.
export function appTitle(project = '') {
  const name = `Hoard ${document.documentElement.dataset.version}`;
  return project && project !== 'Hoard' && project !== 'Hoard demo' ? `${project} · ${name}` : name;
}
