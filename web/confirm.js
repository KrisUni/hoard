// Inside the existing dialog so an embedded browser never needs a native prompt.
export function confirmAction(host, message, label) {
  if (host.querySelector('[data-confirm-action]')) return Promise.resolve(false);
  return new Promise(resolve => {
    const box = document.createElement('dialog');
    box.dataset.confirmAction = '';
    box.setAttribute('aria-label', label);
    box.className = 'sb-dialog';
    box.innerHTML = '<div class="sb-dialog-body"><p></p></div><footer class="sb-dialog-footer"><button type="button" class="sb-btn" autofocus>Cancel</button><button type="button" class="sb-btn sb-primary"></button></footer>';
    box.querySelector('p').textContent = message;
    const [cancel, accept] = box.querySelectorAll('button');
    accept.textContent = label;
    const dismiss = () => box.close();
    cancel.onclick = dismiss;
    accept.onclick = () => box.close('accept');
    host.addEventListener('close', dismiss, {once:true});
    box.onclose = () => {
      host.removeEventListener('close', dismiss);
      box.remove();
      resolve(host.open && box.returnValue === 'accept');
    };
    host.append(box);
    box.showModal();
  });
}
