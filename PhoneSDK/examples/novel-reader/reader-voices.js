import { SPEECH_LOCALES } from './reader-language.js';

export function voiceKey(voice) {
  return JSON.stringify([voice.voiceURI || '', voice.name || '', voice.lang || '', Boolean(voice.localService)]);
}

function voiceLanguage(tag) {
  const code = (tag || '').toLowerCase().split(/[-_]/, 1)[0];
  if (['zh', 'cmn', 'yue', 'wuu', 'nan', 'hak'].includes(code)) return 'zh';
  if (code === 'in') return 'id';
  return code;
}

export function availableVoices(synth, language = '') {
  try {
    const voices = synth?.getVoices?.() ?? [];
    return [...new Map(voices.filter(voice => !language || voiceLanguage(voice.lang) === language)
      .map(voice => [voiceKey(voice), voice])).values()];
  } catch { return []; }
}

export function chooseVoice(voices, preference, language, nav = globalThis.navigator) {
  const ios = /iPhone|iPad|iPod/i.test(nav?.userAgent || '') ||
    (/Mac/i.test(nav?.platform || '') && nav?.maxTouchPoints > 1);
  const tingting = ios && /^zh/i.test(language) ? voices.find(voice =>
    !voice.voiceURI?.startsWith('edge:') && /^zh[-_]cn$/i.test(voice.lang || '') &&
    /婷婷|ting[-_ ]?ting/i.test(`${voice.name} ${voice.voiceURI}`)) : null;
  return voices.find(voice => voiceKey(voice) === preference) ?? tingting ??
    voices.find(voice => voiceLanguage(voice.lang) === voiceLanguage(language)) ?? null;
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

// Older installations saved one identity per engine. Keep that choice only
// for the matching language and for books whose language is undetermined.
export function restoreVoiceChoices(saved) {
  const legacy = typeof saved === 'string';
  const all = validVoicePreference(legacy ? saved : saved?.all);
  const choices = { all };
  for (const language of Object.keys(SPEECH_LOCALES)) {
    const key = legacy ? all : validVoicePreference(saved?.[language]);
    choices[language] = key && voiceLanguage(JSON.parse(key)[2]) === language ? key : '';
  }
  return choices;
}
