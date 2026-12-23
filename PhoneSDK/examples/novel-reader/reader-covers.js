import { readEpubCover } from './reader-epub.js';
import { renderPdfCover } from './reader-pdf.js';

async function drawEpubCover(storage, file, canvas) {
  const blob = await readEpubCover(storage, file);
  if (!blob) return false;
  const image = new Image();
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
    const scale = Math.min(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const context = canvas.getContext('2d');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return true;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function thumbnail(database, book, signal) {
  const storage = {
    openRead(id, options) {
      if (signal.aborted) throw new Error('Cover cancelled');
      return database.openRead(id, { ...options, signal });
    },
  };
  const file = { fileId: book.fileId, size: book.sourceBytes };
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 360;
  const drawn = book.format === 'epub'
    ? await drawEpubCover(storage, file, canvas)
    : await renderPdfCover(storage, file, canvas, signal);
  if (!drawn || signal.aborted || !canvas.width || !canvas.height) return null;
  // A blank flyleaf or an image that failed to render is not a cover.
  const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  if (!pixels.some((v, i) => Math.abs(v - pixels[i % 4]) > 12)) return null;
  return canvas.toDataURL('image/jpeg', 0.86);
}

// Load nearby books sequentially. Keep only small thumbnails in this session;
// no book content is written to Bridge storage or requested from the network.
export function createShelfCovers(library, list, load = thumbnail) {
  const cache = new Map();
  const queue = new Map();
  let observer, running;

  function restore(cover, key) {
    if (!cache.has(key)) return false;
    const image = cache.get(key);
    cache.delete(key);
    cache.set(key, image);
    if (image && image.parentNode !== cover) cover.append(image);
    return true;
  }

  async function loadImage(database, book, signal) {
    const src = await load(database, book, signal);
    if (!src || signal.aborted) return null;
    const image = new Image();
    image.alt = '';
    image.src = src;
    await image.decode();
    return image;
  }

  async function pump() {
    if (running) return;
    while (queue.size && !library.hidden) {
      const [cover, { database, book }] = queue.entries().next().value;
      queue.delete(cover);
      const key = book.fileId;
      if (cover.querySelector('img') || restore(cover, key)) continue;
      const controller = new AbortController();
      running = controller;
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        // Some host reads or browser image decodes do not settle on abort.
        // A cancelled generation must not hold up the next shelf.
        const cancelled = new Promise(resolve => {
          controller.signal.addEventListener('abort', () => resolve(null), { once: true });
        });
        const image = await Promise.race([loadImage(database, book, controller.signal), cancelled]);
        if (controller.signal.aborted || library.hidden || !cover.isConnected) continue;
        cache.set(key, image);
        if (cache.size > 48) cache.delete(cache.keys().next().value);
        if (image) cover.append(image);
      } catch {
        // Keep the generated cover. Transient failures can retry on the next open.
      } finally {
        clearTimeout(timeout);
        running = undefined;
      }
    }
  }

  function stop() {
    observer?.disconnect();
    observer = undefined;
    queue.clear();
    running?.abort();
  }

  function show(database, books) {
    stop();
    if (!database) return;
    const ids = new Set(books.map(book => book.fileId));
    for (const key of cache.keys()) if (!ids.has(key)) cache.delete(key);
    if (library.hidden) return;
    const targets = new Map();
    for (const [index, book] of books.entries()) {
      if (book.format !== 'epub' && book.format !== 'pdf') continue;
      const cover = list.children[index].querySelector('.book-cover');
      // Reattach decoded covers synchronously by file ID, even after reordering.
      restore(cover, book.fileId);
      targets.set(cover, { database, book });
    }
    if (typeof IntersectionObserver === 'undefined') {
      for (const [cover, entry] of targets) queue.set(cover, entry);
      void pump();
      return;
    }
    observer = new IntersectionObserver((entries, source) => {
      if (source !== observer) return;
      for (const { target, isIntersecting } of entries) {
        const entry = targets.get(target);
        if (isIntersecting) {
          if (!target.querySelector('img') && !restore(target, entry.book.fileId)) queue.set(target, entry);
        } else {
          queue.delete(target);
          target.querySelector('img')?.remove();
        }
      }
      void pump();
    }, { rootMargin: '200px' });
    for (const cover of targets.keys()) observer.observe(cover);
  }

  return { show, stop };
}
