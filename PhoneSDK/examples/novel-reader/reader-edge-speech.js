import { startSynthesis, VOICES } from './edge-direct.js';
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
// Two bounded passages maximum; no persistent audio cache or native channel.
export function createEdgeSpeech(env = globalThis, synthesize = startSynthesis) {
  let context, current, queue = [], timer, disposed = false, unlockError, unlocking;
  let paused = false, transition = 0;
  const voices = EDGE_VOICES.map(voice => ({ ...voice, voiceURI: `edge:${voice.name}`,
    localService: false }));
  const AudioContext = env.AudioContext || env.webkitAudioContext;
  function unlock() {
    if (disposed || !AudioContext) return Promise.resolve(false);
    try {
      context ??= new AudioContext();
      // Must be invoked directly from the user's Read/Continue gesture.
      const pending = Promise.resolve(context.resume()).then(() => !disposed && context.state === 'running',
        error => { unlockError = error; return false; });
      unlocking = pending;
      void pending.then(() => { if (unlocking === pending) unlocking = undefined; });
      return pending;
    } catch (error) { unlockError = error; return Promise.resolve(false); }
  }
  function release(entry) {
    entry.cancelled = true;
    entry.job?.cancel();
    if (entry.node) { entry.node.onended = null; try { entry.node.stop(); } catch {} entry.node.disconnect(); }
    entry.buffer = null;
  }
  function cancel() {
    transition++;
    paused = false;
    env.clearTimeout(timer);
    const entries = queue; queue = []; current = null;
    entries.forEach(release);
    if (context?.state === 'suspended' && !disposed) void unlock();
  }
  function fail(entry, error) {
    if (entry.cancelled || disposed) return;
    const callback = entry.item.onerror;
    cancel();
    callback?.({ error: `Edge TTS: ${error.message || error}` });
  }
  function pump() {
    if (disposed || paused || current || !queue.length) return;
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
      const started = context.currentTime;
      let boundary = 0;
      const tick = () => {
        if (current !== entry || entry.cancelled || paused) return;
        const time = context.currentTime - started;
        while (boundary < entry.boundaries.length && entry.boundaries[boundary].time <= time)
          item.onboundary?.({ charIndex: entry.boundaries[boundary++].index });
        timer = env.setTimeout(tick, 50);
      };
      entry.tick = tick;
      node.onended = () => {
        if (current !== entry || entry.cancelled) return;
        env.clearTimeout(timer);
        queue.shift(); current = null; node.disconnect(); entry.buffer = null;
        item.onend?.();
        pump();
      };
      node.start(); item.onstart?.(); tick();
    } catch (error) { fail(entry, error); }
  }
  const speechSynthesis = {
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
      if (!context) unlock();
      if (!context) throw unlockError || new Error('Web Audio is unavailable');
      if (queue.length >= 2) throw new Error('Speech queue is full');
      const entry = { item, cancelled: false, stage: 'Preparing speech…' };
      queue.push(entry);
      pump();
      entry.job = synthesize({ text: item.text, voice: item.voice?.name ||
        (item.lang.startsWith('zh') ? VOICES[0] : VOICES[2]), rate: item.rate,
        log(type) {
          if (entry.cancelled || disposed) return;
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
      performance: env.performance, speechStartTimeout: 75000, prefetchBeforeStart: true },
    unlock,
    isUnlocked: () => !disposed && context?.state === 'running',
    dispose() { cancel(); disposed = true; void context?.close().catch(() => {}); },
  };
}
