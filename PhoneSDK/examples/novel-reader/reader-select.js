import { translate } from './reader-i18n.js';

// Keep the existing select as the application model, never open the OS picker.
export function installSelects(doc = document) {
  const dialog = doc.createElement('dialog');
  dialog.className = 'reader-picker';
  const heading = doc.createElement('h2');
  heading.id = 'picker-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  const header = doc.createElement('div');
  header.className = 'dialog-heading';
  const dismiss = doc.createElement('button');
  dismiss.type = 'button';
  dismiss.onclick = close;
  header.append(heading, dismiss);
  const list = doc.createElement('div');
  list.className = 'reader-picker-list';
  dialog.append(header, list);
  doc.body.append(dialog);
  let active;
  function close() {
    active?.button.setAttribute('aria-expanded', 'false');
    dialog.close(); active?.button.focus(); active = null;
  }
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  dialog.addEventListener('close', () => { active?.button.setAttribute('aria-expanded', 'false'); });
  for (const select of doc.querySelectorAll('select')) {
    const button = doc.createElement('button');
    button.type = 'button'; button.className = 'reader-select';
    button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-expanded', 'false');
    select.hidden = true; select.after(button);
    function label() {
      const copy = select.labels?.[0]?.cloneNode(true);
      copy?.querySelectorAll('select, button, input').forEach(node => node.remove());
      return copy?.textContent.trim() || '';
    }
    function sync() {
      button.textContent = select.selectedOptions[0]?.textContent || '—';
      button.disabled = select.disabled;
      button.setAttribute('aria-label', `${label()}: ${button.textContent}`);
      if (active?.select === select) {
        if (select.disabled) close(); else render();
      }
    }
    function render() {
      heading.textContent = label();
      dismiss.textContent = translate('Close');
      list.replaceChildren(...Array.from(select.options, option => {
        const choice = doc.createElement('button');
        choice.type = 'button'; choice.textContent = option.textContent;
        choice.disabled = option.disabled;
        choice.className = option.selected ? 'selected' : '';
        choice.setAttribute('aria-pressed', String(option.selected));
        choice.onclick = () => {
          if (option.selected) { close(); return; }
          select.value = option.value;
          close();
          select.dispatchEvent(new Event('change', { bubbles: true }));
          sync();
        };
        return choice;
      }));
    }
    button.onclick = () => {
      active = { select, button }; render();
      button.setAttribute('aria-expanded', 'true');
      dialog.showModal();
      list.querySelector('.selected')?.focus();
    };
    // Programmatic restoration and asynchronous voice lists must update too.
    for (const name of ['value', 'selectedIndex']) {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, name);
      Object.defineProperty(select, name, { configurable: true,
        get() { return descriptor.get.call(this); },
        set(value) { descriptor.set.call(this, value); sync(); } });
    }
    new MutationObserver(sync).observe(select, { subtree: true, childList: true, characterData: true, attributes: true });
    select.addEventListener('change', sync);
    sync();
  }
}

installSelects();
