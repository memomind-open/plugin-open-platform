import { availableVoices, chooseVoice, validVoicePreference } from './reader-voices.js';
import { spokenSentenceBounds } from './reader-highlight.js';
import { SPEECH_LOCALES } from './reader-language.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const SPEECH_RETRY_DELAYS = [1000, 2000, 4000];

// Consume bounded sentences without losing UTF-8 offsets or reading EPUB markers.
export function speechSegment(text, final = false) {
  let consumed = '', spoken = '', count = 0, skipped = 0;
  for (let i = 0; i < text.length;) {
    if (text[i] === '\x1e') {
      if (spoken.trim()) return { text: spoken.trim(), bytes: encoder.encode(consumed).length, skipped };
      const tail = text.slice(i);
      const marker = /^\x1eGMIMG:[0-9a-f]{8}\x1e/iu.exec(tail);
      if (!marker && tail.length < 16 && !final) return null;
      const length = marker ? marker[0].length : 1;
      consumed += text.slice(i, i + length); i += length;
      if (!spoken) skipped = encoder.encode(consumed).length;
      continue;
    }
    const char = String.fromCodePoint(text.codePointAt(i));
    consumed += char; i += char.length;
    if (!spoken && /\s/u.test(char)) { skipped = encoder.encode(consumed).length; continue; }
    spoken += char; count++;
    if (count >= 40 || (/[。！？.!?\n]/u.test(char) && spoken.trim()))
      return { text: spoken.trim(), bytes: encoder.encode(consumed).length, skipped };
  }
  return final && consumed ? { text: spoken.trim(), bytes: encoder.encode(consumed).length, skipped } : null;
}

// One small text window plus a sentence tail. Never loads the whole TXT novel.
export function createNarrationSource(initialWindow, startOffset, loadNext) {
  let window = initialWindow;
  let offset = startOffset;
  let buffer = decoder.decode(window.bytes.subarray(startOffset - window.byteOffset));
  let loading;
  function next() {
    const segment = speechSegment(buffer, window.final);
    if (segment) {
      const result = { text: segment.text, offset: offset + segment.skipped, endOffset: offset + segment.bytes };
      buffer = decoder.decode(encoder.encode(buffer).subarray(segment.bytes));
      offset = result.endOffset;
      return result;
    }
    if (window.final) return null;
    if (!loading) loading = Promise.resolve().then(() => loadNext(window)).then(loaded => {
      if (!loaded?.bytes?.length || loaded.byteOffset !== window.byteOffset + window.bytes.length)
        throw new Error('Invalid next text window');
      window = loaded; buffer += decoder.decode(loaded.bytes);
    }).finally(() => { loading = null; });
    return loading.then(next);
  }
  return { next };
}

export function pageSpeechText(text) {
  return text.replace(/\x1eGMIMG:[0-9a-f]{8}\x1e/giu, '')
    .replace(/\r\n?/g, '\n').split(/\n[\t ]*\n+/)
    .map(paragraph => paragraph.replace(/([\u3400-\u9fff])\n(?=[\u3400-\u9fff])/gu, '$1')
      .replace(/[\t ]*\n[\t ]*/g, ' ').trim())
    .filter(Boolean).join('\n\n');
}

// One utterance per actual glasses page. Preview reads do not move the display;
// commitPrepared turns the page only when the current utterance has ended.
export function createPagedNarrationSource(initialWindow, startOffset, totalBytes, loadNext, alignPage, peekPage) {
  let windows = [initialWindow], nextOffset = startOffset, prefetched, closed = false, preparation;
  function checkOpen() { if (closed) throw new Error('Reading interrupted'); }
  async function readFollowing(previous) {
    checkOpen();
    let loaded;
    if (prefetched?.from === previous) {
      const work = prefetched; prefetched = undefined;
      loaded = await work.promise;
      checkOpen();
    }
    if (!loaded) loaded = await loadNext(previous);
    checkOpen();
    if (!loaded?.bytes?.length || loaded.byteOffset !== previous.byteOffset + previous.bytes.length)
      throw new Error('Invalid next text window');
    return loaded;
  }
  function prefetch() {
    const previous = windows.at(-1);
    if (closed || previous.final || prefetched || nextOffset >= totalBytes) return;
    const work = { from: previous };
    // Best effort and at most one window. Failure is retried on demand.
    work.promise = Promise.resolve().then(() => {
      checkOpen(); return loadNext(previous);
    }).then(value => closed ? undefined : value).catch(() => undefined);
    prefetched = work;
  }
  async function readPage(page) {
    checkOpen();
    if (page.offset !== nextOffset || !Number.isSafeInteger(page.endOffset) ||
        page.endOffset <= nextOffset || page.endOffset > totalBytes || page.endOffset - nextOffset > 4096)
      throw new Error('Invalid glasses page range');
    const bytes = new Uint8Array(page.endOffset - nextOffset);
    let cursor = nextOffset;
    while (cursor < page.endOffset) {
      let window = windows.find(w => cursor >= w.byteOffset && cursor < w.byteOffset + w.bytes.length);
      if (!window) {
        const previous = windows.at(-1);
        if (previous.final || cursor < previous.byteOffset) throw new Error('Invalid next text window');
        window = await readFollowing(previous);
        windows.push(window);
        continue;
      }
      const local = cursor - window.byteOffset;
      const length = Math.min(window.bytes.length - local, page.endOffset - cursor);
      bytes.set(window.bytes.subarray(local, local + length), cursor - nextOffset);
      cursor += length;
    }
    const result = { text: pageSpeechText(decoder.decode(bytes)), offset: nextOffset, endOffset: page.endOffset };
    return result;
  }
  function advance(result) {
    nextOffset = result.endOffset;
    windows = windows.filter((w, i) => i === windows.length - 1 || w.byteOffset + w.bytes.length > nextOffset);
    prefetch();
  }
  async function next() {
    if (preparation) await preparation.catch(() => {});
    checkOpen();
    if (nextOffset >= totalBytes) return null;
    const result = await readPage(await alignPage(nextOffset));
    advance(result);
    return result;
  }
  return {
    next,
    prepareNext() {
      if (closed || !peekPage || nextOffset >= totalBytes) return Promise.resolve(null);
      if (!preparation) {
        preparation = Promise.resolve().then(() => peekPage(nextOffset)).then(readPage)
          .finally(() => { preparation = undefined; });
      }
      return preparation;
    },
    async commitPrepared(result) {
      checkOpen();
      if (result.offset !== nextOffset && !(result.committed && result.endOffset === nextOffset))
        throw new Error('Reading interrupted');
      const page = await alignPage(result.offset);
      checkOpen();
      if (page.endOffset !== result.endOffset) throw new Error('Glasses page changed');
      advance(result);
      result.committed = true;
    },
    dispose() { closed = true; prefetched = undefined; windows = []; },
  };
}

// Web Speech can expose pause() without silencing the system voice. Only
// adapters that control their own output may retain audio across a pause.
export function createNarrator(env = globalThis, report = () => {}, beforeSpeak) {
  function getSynth() {
    try {
      const engine = env.speechSynthesis;
      if (typeof engine?.speak === 'function' && typeof engine.cancel === 'function' &&
          typeof env.SpeechSynthesisUtterance === 'function') return engine;
    } catch { /* Host restriction. */ }
  }
  let synth = getSynth(), retries = 0;
  let source, chunk, utterance, timer, progressTimer, loading, queued, preparing, aligning;
  let state = 'idle', generation = 0, rate = 1, offset = 0, disposed = false;
  let voicePreference = '';
  let retained = false, pausedAt = 0, pausedTime = 0;
  const clock = () => env.performance?.now?.() ?? Date.now();
  const pauseMessage = () => source?.audioPriority
    ? 'Paused. Continue resumes at the last reported word or the start of the estimated current sentence.'
    : 'Paused. Continue resumes at the last reported word, or restarts the page if unavailable.';
  let lastMessage = 'Ready to read.', lastLoading = false;
  const emit = (message, loading = false) => {
    lastMessage = message; lastLoading = state === 'playing' && loading;
    if (!disposed) report({ supported: Boolean(synth), state, message, offset, text: chunk?.text ?? '', loading: lastLoading });
  };
  function cancel() {
    retained = false;
    generation++;
    env.clearTimeout(timer);
    env.clearTimeout(progressTimer);
    if (queued) {
      queued.item.onstart = queued.item.onend = queued.item.onerror = queued.item.onboundary = queued.item.onwaiting = null;
      queued = null;
    }
    preparing = aligning = null;
    if (utterance) {
      utterance.onstart = utterance.onend = utterance.onerror = utterance.onboundary = utterance.onwaiting = null;
      utterance = null;
      try { synth.cancel(); } catch { /* Cleanup is best effort. */ }
    }
  }
  function fail(message) { cancel(); state = 'paused'; emit(message); }
  function failSpeech(message) {
    // A paused utterance can report an error when the OS takes audio focus.
    // Only an active reader may hand page turning back to the glasses.
    if (state !== 'playing' || !source?.onSpeechFailure) { fail(message); return; }
    if (retries < SPEECH_RETRY_DELAYS.length) {
      // Keep ownership of the page and the current chunk (including its last
      // word boundary). Invalidate the failed engine queue, not the source.
      cancel();
      const run = generation, delay = SPEECH_RETRY_DELAYS[retries++];
      timer = env.setTimeout(() => {
        if (run === generation && state === 'playing') pump();
      }, delay);
      emit(`Retrying narration (${retries}/${SPEECH_RETRY_DELAYS.length})…`, true);
      return;
    }
    const fallback = source.onSpeechFailure;
    stop('Narration unavailable. Continuing with automatic page turns.');
    fallback();
  }
  function prepareNext() {
    if (state !== 'playing' || !utterance || queued || preparing || aligning || !source?.prepareNext) return;
    const run = generation, currentItem = utterance, owner = source;
    const work = preparing = Promise.resolve().then(() => {
      if (run === generation && source === owner) return owner.prepareNext();
    });
    work.then(value => {
      if (run === generation && utterance === currentItem && state === 'playing' && value?.text)
        playChunk(true, value);
    }).catch(() => { /* Missing preview/read failure: use normal page-turn path. */ })
      .finally(() => { if (preparing === work) preparing = null; });
  }
  function playChunk(synchronized = false, prepared = null) {
    if (state !== 'playing' || !chunk) return;
    if (!prepared && chunk.needsCommit) {
      const run = generation, target = chunk;
      const work = aligning = source.commitPrepared(target);
      work.then(() => {
        if (run !== generation) return;
        aligning = null; target.needsCommit = false; playChunk(synchronized);
      }, error => { if (run === generation) fail(`Follow-along failed: ${error.message}. Tap Continue to retry.`); });
      return;
    }
    if (!chunk.text) {
      offset = chunk.endOffset; chunk = null;
      const run = generation;
      Promise.resolve().then(() => { if (run === generation) pump(); });
      return;
    }
    const run = generation;
    if (beforeSpeak && !synchronized) {
      emit('Aligning glasses text…', true);
      Promise.resolve().then(() => {
        if (run !== generation) return;
        return beforeSpeak(chunk);
      }).then(() => {
        if (run === generation && state === 'playing') playChunk(true);
      }, error => {
        if (run === generation) fail(`Follow-along failed: ${error.message}. Tap Continue to retry.`);
      });
      return;
    }
    try {
      const spokenChunk = prepared ?? chunk;
      const resumeIndex = spokenChunk.resumeIndex ?? 0;
      const item = new env.SpeechSynthesisUtterance(spokenChunk.text.slice(resumeIndex));
      if (spokenChunk.playAfter) item.playAfter = spokenChunk.playAfter;
      // Only the Edge adapter starts a second network job before playback.
      // Charge its failure to that passage, not the one currently audible.
      if (prepared && env.prefetchBeforeStart && source.onSpeechFailure) item.deferErrorUntilPlayback = true;
      if (prepared) queued = { item, chunk: prepared }; else utterance = item;
      const language = source.speechLanguage;
      item.lang = SPEECH_LOCALES[language] ?? (/[\u3400-\u9fff]/u.test(spokenChunk.text) ? 'zh-CN' : 'en-US');
      item.voice = chooseVoice(availableVoices(synth, language), voicePreference, item.lang, env.navigator);
      if (item.voice?.lang) item.lang = item.voice.lang;
      item.rate = rate;
      let hasBoundaries = false, startedAt;
      const now = () => clock() - pausedTime;
      const position = (index, approximate = false) => {
        if (run !== generation || utterance !== item) return;
        source?.progress?.(spokenChunk, index, approximate);
      };
      const estimate = () => {
        if (run !== generation || utterance !== item || state !== 'playing' || !source?.audioPriority) return;
        const seconds = (now() - startedAt) / 1000;
        if (!hasBoundaries && seconds >= 2) {
          const charsPerSecond = /^(zh|ja|ko|yue|cmn)\b/i.test(item.lang) ? 5 : 14;
          let index = Math.min(spokenChunk.text.length - 1, resumeIndex + Math.floor(seconds * charsPerSecond * item.rate));
          if (index > 0 && /[\uDC00-\uDFFF]/u.test(spokenChunk.text[index])) index--;
          if (synth.retainOnPause !== true) item.estimatedIndex = index;
          position(index, true);
        }
        progressTimer = env.setTimeout(estimate, 500);
      };
      item.onboundary = event => {
        if (run !== generation || utterance !== item || !Number.isInteger(event.charIndex) || event.charIndex < 0 ||
            event.charIndex >= item.text.length) return;
        let index = resumeIndex + event.charIndex;
        // Browser offsets are UTF-16; never restart inside a surrogate pair.
        if (index > 0 && /[\uDC00-\uDFFF]/u.test(chunk.text[index])) index--;
        chunk.resumeIndex = Math.max(chunk.resumeIndex ?? 0, index);
        hasBoundaries = true;
        item.estimatedIndex = undefined;
        position(chunk.resumeIndex);
      };
      item.onwaiting = event => {
        if (run === generation && utterance === item && state === 'playing') emit(event.message, true);
      };
      item.onstart = () => {
        if (run !== generation || utterance !== item) return;
        env.clearTimeout(timer);
        startedAt = now();
        position(resumeIndex);
        if (source?.audioPriority) progressTimer = env.setTimeout(estimate, 500);
        emit(`Reading · ${rate}× · ${item.voice?.name ?? 'system default'}`);
        const timeout = Math.min(600000, Math.max(120000, Array.from(item.text).length * 600 / item.rate + 30000));
        timer = env.setTimeout(() => { if (run === generation) failSpeech('Speech timed out. Tap Continue to retry the unread text.'); }, timeout);
        prepareNext();
      };
      item.resumePlayback = () => {
        env.clearTimeout(timer); env.clearTimeout(progressTimer);
        const started = startedAt !== undefined;
        emit(started ? 'Reading…' : 'Starting speech…', !started);
        timer = env.setTimeout(() => { if (run === generation && state === 'playing') failSpeech('Speech timed out. Tap Continue to retry the unread text.'); },
          started ? 600000 : (env.speechStartTimeout ?? 10000));
        if (started) estimate();
        prepareNext();
      };
      item.onend = () => {
        if (run !== generation || utterance !== item) return;
        // Some system voices report an interrupted utterance as ended. Do not
        // advance the book or commit a prefetched passage during a call.
        if (state === 'paused') { cancel(); return; }
        // A voice can start and then fail. Only completion earns a fresh budget.
        retries = 0;
        env.clearTimeout(timer); env.clearTimeout(progressTimer);
        position(spokenChunk.text.length);
        utterance = null;
        if (queued) {
          const next = queued; queued = null;
          chunk = next.chunk; utterance = next.item; offset = chunk.offset;
          chunk.needsCommit = true;
          // The engine already owns the next utterance. Turn the glasses in
          // parallel, but stop the queue if the layout ACK fails or differs.
          const work = aligning = source.commitPrepared(chunk);
          work.then(() => {
            next.chunk.needsCommit = false;
            if (run === generation && aligning === work) {
              aligning = null; prepareNext();
            }
          }, error => {
            if (run === generation) fail(`Follow-along failed: ${error.message}. Tap Continue to retry.`);
          });
          emit('Reading…');
          timer = env.setTimeout(() => { if (run === generation) failSpeech('Speech did not start. Tap Continue to retry.'); }, env.speechStartTimeout ?? 10000);
          return;
        }
        offset = chunk.endOffset; chunk = null;
        emit('Reading…');
        if (aligning) {
          aligning.then(() => { if (run === generation) pump(); }, () => {});
        } else pump();
      };
      item.onerror = event => {
        if (run === generation && (utterance === item || queued?.item === item)) failSpeech(`Speech failed: ${event.error || 'unknown'}. Tap Continue to retry.`);
      };
      if (!prepared) {
        emit('Starting speech…', true);
        timer = env.setTimeout(() => { if (run === generation) failSpeech('Speech did not start. Tap Continue to retry.'); }, env.speechStartTimeout ?? 10000);
      }
      // Web Speech can retain its global pause flag after cancel(). Only
      // unblock a fresh utterance, never a prefetch or a paused page.
      if (!prepared && synth.paused === true) synth.resume();
      synth.speak(item);
      if (!prepared && !retries && env.prefetchBeforeStart && !item.playAfter) prepareNext();
    } catch (error) { failSpeech(`Speech failed: ${error.message}`); }
  }
  function accept(result) {
    if (!result) { state = 'ended'; emit('Book finished.'); return; }
    chunk = result; offset = chunk.offset; playChunk();
  }
  function pump() {
    if (disposed || state !== 'playing' || !source || loading) return;
    synth ??= getSynth();
    if (!synth) { failSpeech('Browser TTS is unavailable.'); return; }
    if (chunk) { playChunk(); return; }
    const owner = source;
    try {
      const result = source.next({ bufferDuringSlide: env.bufferDuringSlide });
      if (result?.then) {
        const run = generation;
        loading = result;
        emit('Loading next text…', true);
        result.then(value => {
          if (disposed || source !== owner) return;
          loading = null;
          // Retain a loaded sentence while paused; do not advance twice.
          if (value) { chunk = value; offset = value.offset; if (state === 'playing') playChunk(); }
          else if (state === 'playing') { state = 'ended'; emit('Book finished.'); }
        }, error => {
          if (disposed || source !== owner) return;
          loading = null;
          // Cancelling the initial FOLLOW during a turn rejects the old
          // source. Its error must not cancel the new page request.
          if (run !== generation && state === 'paused') return;
          fail(`Cannot read the book: ${error.message}`);
        });
      } else accept(result);
    } catch (error) { fail(`Cannot read the book: ${error.message}`); }
  }
  function stop(message = 'Narration stopped.') {
    cancel(); retries = 0; source?.dispose?.(); source = chunk = loading = null; state = 'idle'; emit(message);
  }
  return {
    prepareNext,
    owns(candidate) { return source === candidate && state === 'playing'; },
    get active() { return state === 'playing' || state === 'paused'; },
    get state() { return state; },
    refresh() {
      if (state === 'playing') { emit(lastMessage, lastLoading); return; }
      if (state === 'paused' && retained) { emit('Paused.'); return; }
      emit(state === 'paused' ? pauseMessage() : 'Ready to read.');
    },
    start(nextSource, startOffset = 0, paused = false) {
      if (disposed) return;
      stop();
      if (!synth && !nextSource?.onSpeechFailure) { emit('Browser TTS is unavailable.'); return; }
      source = nextSource; offset = startOffset;
      if (paused) { state = 'paused'; emit('Paused.'); return; }
      state = 'playing';
      pump();
    },
    pauseForTurn() {
      if (state !== 'playing') return;
      // Discard old and prefetched audio without suspending the output.
      // Keep the current chunk for a turn that hits a book boundary.
      cancel();
      state = 'paused';
      emit('Paused.');
    },
    pause(message = pauseMessage()) {
      if (state !== 'playing') return;
      if (utterance && synth.retainOnPause === true &&
          typeof synth.pause === 'function' && typeof synth.resume === 'function') {
        state = 'paused'; retained = true; pausedAt = clock();
        env.clearTimeout(timer); env.clearTimeout(progressTimer);
        const run = generation;
        try { Promise.resolve(synth.pause()).catch(error => { if (run === generation) fail(`Speech failed: ${error.message}`); }); }
        catch (error) { fail(`Speech failed: ${error.message}`); return; }
        emit('Paused.'); return;
      }
      // Only commit the displayed estimate on pause, never on retry or prefetch.
      if (utterance?.estimatedIndex !== undefined) {
        const sentence = spokenSentenceBounds(chunk.text, utterance.estimatedIndex);
        if (sentence) chunk.resumeIndex = Math.max(chunk.resumeIndex ?? 0, sentence.start);
      }
      cancel(); state = 'paused'; emit(message);
    },
    resume() {
      if (disposed || state !== 'paused') return;
      state = 'playing';
      if (!retained) { pump(); return; }
      retained = false; pausedTime += clock() - pausedAt;
      const run = generation;
      try {
        Promise.resolve(synth.resume()).then(() => {
          if (run !== generation || state !== 'playing') return;
          if (utterance) utterance.resumePlayback(); else pump();
        }).catch(error => { if (run === generation) failSpeech(`Speech failed: ${error.message}`); });
      } catch (error) { failSpeech(`Speech failed: ${error.message}`); }
    },
    setRate(value) { if (Number.isFinite(value)) rate = Math.max(0.5, Math.min(2, value)); },
    setVoice(value) { voicePreference = validVoicePreference(value); },
    stop,
    dispose() { stop(); disposed = true; },
  };
}
