const settle = 'cubic-bezier(.2,.75,.22,1)';

function visible(rect) {
  return rect.bottom > 0 && rect.top < window.innerHeight;
}

function canAnimate(element) {
  return element?.animate && !document.hidden && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

let cancelFlight;
export function stopBookMotion() {
  cancelFlight?.();
}

// Capture the tapped cover before renderLibrary moves its cached image.
// Only the visual copy travels; loading, speech and focus never await it.
export function captureBookOpening(cover) {
  if (!canAnimate(cover) || !cover.isConnected) return;
  // A fast tap can arrive while the returning book still hides its shelf cover.
  stopBookMotion();
  const from = cover.getBoundingClientRect();
  if (!from.width || !from.height || !visible(from)) return;
  const front = cover.cloneNode(true);
  return reader => {
    if (!canAnimate(reader)) return;
    flyBook(reader.querySelector('.reading').getBoundingClientRect(), from, front);
  };
}

export function returnBook(panel, cover) {
  if (!cover) return; // A guide opened from the toolbar may not be on the shelf.
  // A rotation or a new import can move the target to a different row.
  if (!visible(cover.getBoundingClientRect())) cover.scrollIntoView({ block: 'nearest' });
  const slot = cover.getBoundingClientRect();
  if (!canAnimate(cover) || !slot.width || !slot.height || !visible(slot)) return;
  flyBook(panel, slot, cover.cloneNode(true), cover);
}

function flyBook(panel, slot, front, target) {
  const scale = Math.min(panel.width * .65 / slot.width, window.innerHeight * .5 / slot.height, 2.4);
  const x = panel.left + (panel.width - slot.width) / 2 - slot.left;
  const centerY = Math.min(panel.top + panel.height / 2, window.innerHeight / 2);
  const y = Math.max(centerY, slot.height * scale / 2 + 12) - slot.top - slot.height / 2;
  const tilted = `translate(${x}px, ${y}px) scale(${scale}) rotate(-3deg)`;
  const open = `translate(${x}px, ${y}px) scale(${scale * 1.12})`;
  const layer = document.createElement('div');
  layer.className = target ? 'book-returning' : 'book-opening';
  layer.setAttribute('aria-hidden', 'true');
  const volume = document.createElement('div');
  volume.className = 'opening-volume';
  Object.assign(volume.style, {
    left: `${slot.left}px`, top: `${slot.top}px`, width: `${slot.width}px`, height: `${slot.height}px`,
  });
  volume.append(front);
  layer.append(volume);
  document.body.append(layer);
  target?.classList.add('book-docking');
  const flight = volume.animate(target ? [
    { transform: open, easing: settle },
    { transform: tilted, offset: .42, easing: 'cubic-bezier(.46,0,.18,1)' },
    { transform: 'translateY(2px) scale(.98)', offset: .92, easing: 'ease-out' },
    { transform: 'none' },
  ] : [
    { transform: 'none', easing: settle },
    { transform: tilted, offset: .43, easing: settle },
    { transform: open },
  ], { duration: 630 });
  const scrollY = window.scrollY;
  function onScroll() {
    if (window.scrollY !== scrollY) finish();
  }
  function finish() {
    if (cancelFlight !== finish) return;
    flight.onfinish = flight.oncancel = null;
    flight.cancel();
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', finish);
    target?.classList.remove('book-docking');
    layer.remove();
    cancelFlight = undefined;
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', finish);
  flight.onfinish = flight.oncancel = finish;
  cancelFlight = finish;
}

// The shelf rebuilds its DOM on refresh. Match the old and new slots by
// persistent file ID, not by title, sort order, or the cover image URL.
export function captureShelf(list, { added, removed }) {
  if (!canAnimate(list)) return;
  const old = new Map();
  for (const entry of list.children) {
    const rect = entry.getBoundingClientRect();
    if (visible(rect)) old.set(entry.dataset.fileId, { entry, rect });
  }
  return () => {
    const slots = Array.from(list.children, entry => ({ entry, rect: entry.getBoundingClientRect() }));
    const leaving = old.get(removed);
    if (leaving) closeBook(list, leaving);
    let order = 0;
    for (const { entry, rect } of slots) {
      if (!visible(rect)) continue;
      const id = entry.dataset.fileId;
      const previous = old.get(id)?.rect;
      if (id === added) {
        entry.classList.add('book-arriving');
        entry.onanimationend = entry.onanimationcancel = event => {
          if (event.animationName !== 'book-arrive') return;
          entry.classList.remove('book-arriving');
          entry.onanimationend = entry.onanimationcancel = null;
        };
      } else if (previous) {
        const x = previous.left - rect.left, y = previous.top - rect.top;
        if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
        // A book wrapping to another row should not fly across its neighbours.
        const wrap = Math.abs(y) > rect.height / 2;
        const from = wrap ? `translateY(${Math.sign(y) * 24}px) scale(.93)` : `translate(${x}px, ${y}px)`;
        entry.animate([
          { transform: from, opacity: wrap ? 0 : 1 },
          { transform: 'none', opacity: 1 },
        ], { duration: 325, delay: (removed ? 225 : 0) + Math.min(order++, 6) * 16, easing: settle, fill: 'backwards' });
      } else if (removed) {
        // Includes the built-in guides returning after the last book is removed.
        entry.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }],
          { duration: 300, delay: 200, easing: settle, fill: 'backwards' });
      }
    }
  };
}

function closeBook(list, { entry, rect }) {
  // Reuse the removed node (including its decoded original cover) outside
  // the grid so it cannot interfere with cover lookup or book indexing.
  entry.inert = true;
  entry.setAttribute('aria-hidden', 'true');
  entry.className = 'book-entry book-leaving';
  Object.assign(entry.style, {
    left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
  });
  list.after(entry);
  const exit = entry.animate([
    { transform: 'none', opacity: 1 },
    { transform: 'translateY(-7px) rotate(-3deg) scale(1.04)', opacity: 1, offset: .3 },
    { transform: 'translateY(6px) rotate(5deg) scale(.84)', opacity: .86, offset: .65 },
    { transform: 'translateY(20px) rotate(9deg) scale(.52)', opacity: 0 },
  ], { duration: 380, easing: 'ease-in-out' });
  exit.onfinish = exit.oncancel = () => entry.remove();
}
