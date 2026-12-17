import { spokenSentenceRange } from './reader-highlight.js';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

// Keep each request below 2400 UTF-16 units, independent of display pagination.
// Offsets map spoken UTF-16 positions back to the original UTF-8 book stream.
export function continuousSegment(raw, offset, final, { min = 800, max = 1200, firstSentence = false } = {}) {
  let text = '', positions = [], bytes = 0, count = 0, sentence, word;
  for (let i = 0; i < raw.length && count < max;) {
    const marker = /^\x1eGMIMG:[0-9a-f]{8}\x1e/iu.exec(raw.slice(i));
    if (marker) { i += marker[0].length; bytes += marker[0].length; continue; }
    if (raw[i] === '\x1e' && !final && raw.length - i < 16) break;
    const char = String.fromCodePoint(raw.codePointAt(i));
    const start = offset + bytes;
    i += char.length; bytes += encoder.encode(char).length;
    if (char === '\r') continue;
    // Soft CJK wraps do not introduce pauses; English wraps remain spaces.
    if (char === '\n' && /[\u3400-\u9fff]$/u.test(text) && /^[\u3400-\u9fff]/u.test(raw.slice(i))) continue;
    const spoken = char === '\n' || char === '\t' ? ' ' : char;
    for (let j = 0; j < spoken.length; j++) positions.push(start);
    text += spoken; count++;
    if (count >= min && /[。！？.!?]/u.test(char)) {
      sentence = { length: text.length, bytes };
      if (firstSentence) break;
    }
    if (count >= min && /\s/u.test(char)) word = { length: text.length, bytes };
  }
  // Prefer a natural sentence end, never a page boundary.
  const split = sentence ?? word;
  if (count === max && split) {
    text = text.slice(0, split.length); positions = positions.slice(0, split.length); bytes = split.bytes;
  }
  const leading = text.length - text.trimStart().length;
  const trailing = text.trimEnd().length;
  text = text.trim();
  positions = positions.slice(leading, Math.max(leading, trailing));
  positions.push(offset + bytes);
  return { text, positions, offset, endOffset: offset + bytes };
}

export function createContinuousNarrationSource(initial, start, total, loadNext, onPosition, initialize = async () => {}, { fastStart = false } = {}) {
  let windows = [initial], cursor = start, closed = false, preparation, initialized = false, segments = 0;
  const check = () => { if (closed) throw new Error('Reading interrupted'); };
  async function readChunk() {
    check();
    if (cursor >= total) return null;
    let position = cursor, raw = '', final = false;
    // One bounded window usually covers the whole segment. Read across a
    // window boundary before segmenting so words/markers are not truncated.
    const target = fastStart && segments === 0 ? 352 : fastStart && segments === 1 ? 832 : 2432;
    while (raw.length < target && !final) {
      let window = windows.find(w => position >= w.byteOffset && position < w.byteOffset + w.bytes.length);
      if (!window) {
        const previous = windows.at(-1);
        if (previous.final) throw new Error('Invalid next text window');
        window = await loadNext(previous); check();
        if (!window?.bytes?.length || window.byteOffset !== previous.byteOffset + previous.bytes.length)
          throw new Error('Invalid next text window');
        windows.push(window);
      }
      raw += decoder.decode(window.bytes.subarray(position - window.byteOffset));
      position = window.byteOffset + window.bytes.length;
      final = window.final || position >= total;
    }
    const cjk = /[\u3400-\u9fff]/u.test(raw.slice(0, 160));
    const limits = !fastStart || segments > 1 ? undefined : segments === 0
      ? { min: cjk ? 30 : 80, max: cjk ? 60 : 160, firstSentence: true }
      : { min: 200, max: 400 };
    const result = continuousSegment(raw, cursor, final, limits);
    if (result.endOffset <= cursor || result.endOffset > total) throw new Error('Invalid narration range');
    return result;
  }
  function advance(result) {
    check();
    if (result.offset !== cursor) throw new Error('Reading interrupted');
    cursor = result.endOffset;
    segments++;
    windows = windows.filter((w, i) => i === windows.length - 1 || w.byteOffset + w.bytes.length > cursor);
  }
  return {
    audioPriority: true,
    async next() {
      if (!initialized) { await initialize(start); check(); initialized = true; }
      if (preparation) await preparation.catch(() => {});
      const result = await readChunk(); if (result) advance(result); return result;
    },
    prepareNext() {
      if (!preparation) preparation = readChunk().finally(() => { preparation = undefined; });
      return preparation;
    },
    async commitPrepared(result) {
      check();
      if (result.committed && cursor === result.endOffset) return;
      advance(result); result.committed = true;
    },
    progress(chunk, index, approximate = false) {
      if (!closed) onPosition(chunk.positions[Math.min(index, chunk.text.length)], approximate,
        spokenSentenceRange(chunk, index));
    },
    dispose() { closed = true; windows = []; },
  };
}

// Coalesce speech events into serial display requests. Display latency/failure
// never blocks audio. Cancellation is enforced by the caller's ownership guard.
export function createAudioFollower(align, isActive, onError, nextText = offset => offset) {
  let page, desired, running = false, closed = false;
  async function pump() {
    if (running || closed || !isActive() || desired === undefined) return;
    running = true;
    try {
      while (!closed && isActive() && ( !page || desired < page.offset || desired >= page.endOffset )) {
        const target = nextText(!page || desired < page.offset || desired - page.endOffset > 4096 ? desired : page.endOffset);
        // While speech is still on a separator, retain the preceding text page.
        if (target > desired) return;
        const next = await align(target);
        if (closed || !isActive()) return;
        if (next.offset !== target || !Number.isSafeInteger(next.endOffset) || next.endOffset <= target)
          throw new Error('Invalid glasses page range');
        page = next;
      }
    } catch (error) { if (!closed && isActive()) onError(error); }
    finally { running = false; }
  }
  return {
    async initialize(offset) { page = await align(nextText(offset)); },
    update(offset) { if (closed) return; desired = offset; void pump(); },
    dispose() { closed = true; },
  };
}
