export function voiceKey(voice) {
  return JSON.stringify([voice.voiceURI || '', voice.name || '', voice.lang || '', Boolean(voice.localService)]);
}

export function availableVoices(synth) {
  try {
    return [...new Map((synth?.getVoices?.() ?? []).map(voice => [voiceKey(voice), voice])).values()];
  } catch { return []; }
}

export function chooseVoice(voices, preference, language, nav = globalThis.navigator) {
  const ios = /iPhone|iPad|iPod/i.test(nav?.userAgent || '') ||
    (/Mac/i.test(nav?.platform || '') && nav?.maxTouchPoints > 1);
  const tingting = ios && /^zh/i.test(language) ? voices.find(voice =>
    !voice.voiceURI?.startsWith('edge:') && /^zh[-_]cn$/i.test(voice.lang || '') &&
    /婷婷|ting[-_ ]?ting/i.test(`${voice.name} ${voice.voiceURI}`)) : null;
  return voices.find(voice => voiceKey(voice) === preference) ?? tingting ??
    voices.find(voice => voice.lang?.toLowerCase().replace('_', '-').startsWith(language.slice(0, 2))) ?? null;
}

// Store identities rather than list indexes: browser voice order can change.
export function validVoicePreference(value) {
  if (value === '') return '';
  if (typeof value !== 'string' || value.length > 4096) return '';
  try {
    const parts = JSON.parse(value);
    return Array.isArray(parts) && parts.length === 4 &&
      parts.slice(0, 3).every(part => typeof part === 'string') && typeof parts[3] === 'boolean' ? value : '';
  } catch { return ''; }
}
