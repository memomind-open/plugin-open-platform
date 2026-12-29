import { spokenSentenceRange } from './reader-highlight.js';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

// Keep each request below 2400 UTF-16 units, independent of display pagination.
// Offsets map spoken UTF-16 positions back to the original UTF-8 book stream.
export function continuousSegment(raw, offset, final, { min = 800, max = 1200, firstSentence = false, stopAtImage = false } = {}) {
  let text = '', positions = [], bytes = 0, count = 0, sentence, word;
  const images = [];
  for (let i = 0; i < raw.length && count < max;) {
    const marker = /^\x1eGMIMG:([0-9a-f]{8})\x1e/iu.exec(raw.slice(i));
    if (marker) {
      images.push({ offset: offset + bytes, imageId: parseInt(marker[1], 16) });
      i += marker[0].length; bytes += marker[0].length;
      if (stopAtImage) {
        if (raw[i] === '\n') { ++i; ++bytes; }
        break;
      }
      continue;
    }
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
  return { text, positions, offset, endOffset: offset + bytes,
    images: images.filter(image => image.offset < offset + bytes) };
}

export function createContinuousNarrationSource(initial, start, total, loadNext, onPosition, initialize = async () => {}, { fastStart = false, slides, speechLanguage } = {}) {
  let windows = [initial], cursor = start, closed = false, preparation, initialized = false, segments = 0;
  let illustration;
  const check = () => { if (closed) throw new Error('Reading interrupted'); };
  async function readChunk(afterSlide = false) {
    check();
    if (cursor >= total) return null;
    let position = cursor, raw = '', final = false;
    // One bounded window usually covers the whole segment. Read across a
    // window boundary before segmenting so words/markers are not truncated.
    const shortStart = fastStart && (segments === 0 || afterSlide);
    const target = shortStart ? 352 : fastStart && segments === 1 ? 832 : 2432;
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
    const limits = shortStart
      ? { min: cjk ? 30 : 80, max: cjk ? 60 : 160, firstSentence: true }
      : fastStart && segments === 1 ? { min: 200, max: 400 } : undefined;
    const stopAtImage = slides?.enabled() ?? false;
    const result = continuousSegment(raw, cursor, final, { ...limits, stopAtImage });
    if (stopAtImage) result.illustration = result.images[0];
    if (result.endOffset <= cursor || result.endOffset > total) throw new Error('Invalid narration range');
    return result;
  }
  function advance(result) {
    check();
    if (result.offset !== cursor) throw new Error('Reading interrupted');
    cursor = result.endOffset;
    illustration = result.illustration;
    segments++;
    windows = windows.filter((w, i) => i === windows.length - 1 || w.byteOffset + w.bytes.length > cursor);
  }
  return {
    audioPriority: true,
    speechLanguage,
    async next({ bufferDuringSlide = false } = {}) {
      if (!initialized) { await initialize(start); check(); initialized = true; }
      if (preparation) await preparation.catch(() => {});
      // Read ahead immediately. Only an engine with a separate playback gate
      // can accept text before dismissal. Keep adjacent images and EOF serial.
      const dismissal = illustration && slides.present(illustration);
      illustration = undefined;
      const result = await readChunk(Boolean(dismissal));
      if (dismissal) {
        if (bufferDuringSlide && result?.text) result.playAfter = dismissal;
        else await dismissal;
      }
      check();
      if (result) advance(result);
      return result;
    },
    prepareNext() {
      if (illustration) return null;
      if (!preparation) preparation = readChunk().finally(() => { preparation = undefined; });
      return preparation;
    },
    async commitPrepared(result) {
      check();
      if (result.committed && cursor === result.endOffset) return;
      advance(result); result.committed = true;
    },
    progress(chunk, index, approximate = false) {
      if (closed) return;
      const position = chunk.positions[Math.min(index, chunk.text.length)];
      const image = chunk.illustration;
      if (image && position + 360 >= image.offset) slides.preload(image);
      onPosition(image && index >= chunk.text.length ? chunk.positions[chunk.text.length - 1] : position,
        approximate, spokenSentenceRange(chunk, index));
    },
    dispose() { closed = true; slides?.cancel(); windows = []; },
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
    async initialize(offset, confirmedPage) {
      const target = nextText(offset);
      // TURN already returned a layout ACK. Do not block speech on a second
      // round trip unless skipping an illustration changed the text offset.
      page = confirmedPage?.offset === target && confirmedPage.endOffset > target
        ? confirmedPage : await align(target);
    },
    update(offset) { if (closed) return; desired = offset; void pump(); },
    dispose() { closed = true; },
  };
}
