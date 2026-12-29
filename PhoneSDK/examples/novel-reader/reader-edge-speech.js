import { startSynthesis } from './edge-direct.js';
import { chooseVoice } from './reader-voices.js';
import { EDGE_VOICES } from './edge-voices.js';

// Map service word timings to original UTF-16 text, including repeated words.
export function mapBoundaries(text, boundaries) {
  let cursor = 0;
  return boundaries.flatMap(boundary => {
    const word = boundary.text.replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    const index = word ? text.indexOf(word, cursor) : -1;
    if (index < 0) return [];
    cursor = index + word.length;
    return [{ time: boundary.time, index }];
  }).sort((a, b) => a.time - b.time);
}

// Adapter only: reuse the narrator's ownership, pause, queue and follow logic.
// Two bounded passages maximum; no persistent audio cache.
export function createEdgeSpeech(env = globalThis, synthesize = startSynthesis) {
  let network, context, current, queue = [], timer, disposed = false, unlockError, unlocking;
  let paused = false, transition = 0, staleOutput = false;
  const voices = EDGE_VOICES.map(voice => ({ ...voice, voiceURI: `edge:${voice.name}`,
    localService: false }));
  const AudioContext = env.AudioContext || env.webkitAudioContext;
  // An Android call can leave a running Web Audio clock connected to a silent
  // output. Keep the decoded buffers, but never reuse that output or node.
  function invalidateOutput() {
    staleOutput = true;
    if (!current) return;
    env.clearTimeout(timer);
    const entry = current;
    current = null;
    entry.elapsed = Math.max(0, context.currentTime - entry.startedAt);
    stopNode(entry);
  }
  function unlock() {
    if (disposed || !AudioContext) return Promise.resolve(false);
    try {
      if (staleOutput || context?.state === 'closed') {
        const previous = context;
        context = unlocking = undefined;
        staleOutput = false;
        if (previous && previous.state !== 'closed') void previous.close().catch(() => {});
      }
      context ??= new AudioContext();
      const output = context;
      // Must be invoked directly from the user's Read/Continue gesture.
      const pending = Promise.resolve(output.resume()).then(() =>
        !disposed && output === context && !staleOutput && output.state === 'running',
        error => { if (output === context) unlockError = error; return false; });
      unlocking = pending;
      void pending.then(() => { if (unlocking === pending) unlocking = undefined; });
      return pending;
    } catch (error) { unlockError = error; return Promise.resolve(false); }
  }
  function stopNode(entry) {
    if (entry.node) { entry.node.onended = null; try { entry.node.stop(); } catch {} entry.node.disconnect(); }
    entry.node = null;
  }
  function release(entry) {
    entry.cancelled = true;
    entry.job?.cancel();
    stopNode(entry);
    entry.buffer = null;
  }
  function cancel() {
    transition++;
    paused = false;
    env.clearTimeout(timer);
    const entries = queue; queue = []; current = null;
    entries.forEach(release);
    if (context?.state === 'suspended' && !disposed && !staleOutput) void unlock();
  }
  function fail(entry, error) {
    if (entry.cancelled || disposed) return;
    if (entry.held || (entry !== queue[0] && entry.item.deferErrorUntilPlayback)) {
      entry.failure = error || new Error('Synthesis failed');
      return;
    }
    const callback = entry.item.onerror;
    cancel();
    callback?.({ error: `Edge TTS: ${error.message || error}` });
  }
  function pump() {
    if (disposed || paused || current || !queue.length || queue[0].held) return;
    if (queue[0].failure) return fail(queue[0], queue[0].failure);
    if (!queue[0].buffer) {
      queue[0].item.onwaiting?.({ message: queue[0].stage || 'Buffering speech…' });
      return;
    }
    const entry = queue[0], item = entry.item;
    if (context.state !== 'running' && unlocking) {
      if (!entry.waitingForUnlock) {
        entry.waitingForUnlock = true;
        void unlocking.then(ready => {
          entry.waitingForUnlock = false;
          if (entry.cancelled || disposed || paused) return;
          if (ready) pump();
          else fail(entry, unlockError || new Error('Audio is blocked. Tap Continue to enable playback.'));
        });
      }
      return;
    }
    current = entry;
    try {
      if (context.state !== 'running') throw new Error('Audio is blocked. Tap Continue to enable playback.');
      const node = entry.node = context.createBufferSource();
      node.buffer = entry.buffer; node.connect(context.destination);
      const started = entry.startedAt = context.currentTime - (entry.elapsed ?? 0);
      let boundary = entry.nextBoundary ?? 0;
      const tick = () => {
        if (current !== entry || entry.node !== node || entry.cancelled || paused) return;
        const time = context.currentTime - started;
        while (boundary < entry.boundaries.length && entry.boundaries[boundary].time <= time)
          item.onboundary?.({ charIndex: entry.boundaries[boundary++].index });
        entry.nextBoundary = boundary;
        timer = env.setTimeout(tick, 50);
      };
      entry.tick = tick;
      node.onended = () => {
        if (current !== entry || entry.node !== node || entry.cancelled) return;
        env.clearTimeout(timer);
        queue.shift(); current = null; node.disconnect(); entry.buffer = null;
        item.onend?.();
        pump();
      };
      node.start(0, entry.elapsed ?? 0);
      if (entry.elapsed === undefined) item.onstart?.();
      tick();
    } catch (error) { fail(entry, error); }
  }
  const speechSynthesis = {
    retainOnPause: true,
    getVoices: () => voices,
    cancel,
    pause() {
      transition++;
      paused = true;
      env.clearTimeout(timer);
      return context?.suspend();
    },
    async resume() {
      const request = ++transition;
      await context?.resume();
      if (disposed || request !== transition) {
        if (!disposed && paused) await context?.suspend();
        return;
      }
      paused = false;
      if (current) current.tick(); else pump();
    },
    speak(item) {
      if (disposed) throw new Error('Edge TTS disposed');
      if (!context || staleOutput) unlock();
      if (!context) throw unlockError || new Error('Web Audio is unavailable');
      if (queue.length >= 2) throw new Error('Speech queue is full');
      const entry = { item, cancelled: false, stage: 'Preparing speech…' };
      queue.push(entry);
      if (item.playAfter) {
        // Synthesize and decode now, but create no audio node or word events
        // until this exact slide closes. A stopped session cannot release a new one.
        entry.held = true;
        item.playAfter.then(() => {
          if (entry.cancelled || disposed) return;
          entry.held = false;
          pump();
        });
      }
      pump();
      entry.job = synthesize({ network, text: item.text, voice: item.voice?.name ||
        chooseVoice(voices, '', item.lang || 'en-US')?.name, rate: item.rate,
        log(type, detail) {
          if (entry.cancelled || disposed) return;
          if (type === 'WS_ERROR') {
            env.console?.warn('Edge TTS WebSocket:', detail);
            return;
          }
          entry.stage = type === 'AUDIO' ? 'Loading speech audio…' : 'Synthesizing speech…';
          if (!current && queue[0] === entry) pump();
        } }, env);
      entry.job.promise.then(async result => {
        if (entry.cancelled) return;
        entry.stage = 'Loading speech audio…';
        if (!current && queue[0] === entry) pump();
        const buffer = await context.decodeAudioData(await result.blob.arrayBuffer());
        if (entry.cancelled || disposed) return;
        entry.buffer = buffer; entry.boundaries = mapBoundaries(item.text, result.boundaries);
        pump();
      }).catch(error => fail(entry, error));
    },
  };
  return {
    env: { speechSynthesis, SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
      setTimeout: env.setTimeout.bind(env), clearTimeout: env.clearTimeout.bind(env),
      performance: env.performance, speechStartTimeout: 75000, prefetchBeforeStart: true,
      bufferDuringSlide: true },
    unlock, invalidateOutput,
    setNetwork(value) { network = value; },
    isUnlocked: () => !disposed && !staleOutput && context?.state === 'running',
    dispose() { disposed = true; cancel(); void context?.close().catch(() => {}); },
  };
}
