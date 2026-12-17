// Bounded browser TTS probe. No Edge service or automatic audiobook playback.
export function createSpeechProbe(env = globalThis, report = () => {}) {
  let synth;
  try { synth = env.speechSynthesis; } catch { /* Host may disable access. */ }
  const supported = Boolean(synth && typeof synth.speak === 'function' &&
    typeof synth.cancel === 'function' && typeof synth.getVoices === 'function' &&
    typeof env.SpeechSynthesisUtterance === 'function');
  let utterance = null, timer, generation = 0, disposed = false;
  const emit = (message, busy = false) => { if (!disposed) report({ supported, message, busy }); };
  function voices() {
    try { return supported ? synth.getVoices() : []; } catch { return []; }
  }
  function inspect() {
    if (utterance || disposed) return;
    const list = voices();
    emit(!supported ? 'Browser TTS is not supported by this WebView.' : list.length
      ? `Browser TTS: ${list.length} voices available. Click Test Voice to verify playback.`
      : 'Browser TTS API exists, but no voices are listed yet. Try the default voice.');
  }
  function stop(message = 'Speech stopped.') {
    generation++;
    env.clearTimeout(timer);
    const active = utterance;
    utterance = null;
    if (active) active.onstart = active.onend = active.onerror = null;
    try { if (active) synth.cancel(); } catch { /* Cleanup must remain safe. */ }
    emit(message);
  }
  function speak(text) {
    if (disposed) return;
    if (!supported) { inspect(); return; }
    stop();
    const excerpt = Array.from(String(text ?? '').trim()).slice(0, 400).join('');
    if (!excerpt) { emit('No preview text. Import a book or use Test Voice.'); return; }
    const run = generation;
    try {
      const item = new env.SpeechSynthesisUtterance(excerpt);
      utterance = item;
      item.lang = /[\u3400-\u9fff]/u.test(excerpt) ? 'zh-CN' : 'en-US';
      item.voice = voices().find(v => v.lang?.toLowerCase().startsWith(item.lang.slice(0, 2))) ?? null;
      item.rate = 1;
      const finish = message => { if (run === generation) stop(message); };
      item.onstart = () => {
        if (run !== generation) return;
        env.clearTimeout(timer);
        emit(`Speaking: ${item.voice?.name ?? 'system default'} (${item.lang}).`, true);
        timer = env.setTimeout(() => finish('Speech timed out. Check the device TTS engine.'), 90000);
      };
      item.onend = () => finish('Speech completed.');
      item.onerror = event => finish(`Speech failed: ${event.error || 'unknown error'}.`);
      emit('Waiting for the browser speech engine…', true);
      timer = env.setTimeout(() => finish('No speech start event within 10 seconds. Check the device TTS engine.'), 10000);
      // Synchronous with the user's click, preserving user activation.
      synth.speak(item);
    } catch (error) { stop(`Speech failed: ${error.message || 'unavailable'}.`); }
  }
  if (supported) synth.addEventListener?.('voiceschanged', inspect);
  inspect();
  return { speak, stop, inspect, dispose() {
    stop(); disposed = true;
    if (supported) synth.removeEventListener?.('voiceschanged', inspect);
  } };
}
