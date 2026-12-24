// The Library's tabs sit in their own row, under the Library button of the main bar.
// The main bar and the row both have a button for the Library page itself.
export function markTab(tab) {
  const library = document.getElementById('libraryTabs');
  const inLibrary = !!library.querySelector(`[data-tab="${tab}"]`);
  document.body.dataset.tab = tab;
  library.hidden = !inLibrary;
  for (const b of document.querySelectorAll('nav [data-tab]')) {
    const on = b.dataset.tab === tab || (inLibrary && b.dataset.tab === 'collections' && !library.contains(b));
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
}
