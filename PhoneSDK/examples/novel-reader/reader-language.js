import { francAll } from './vendor/franc-min.js';

// The same language keys drive indexing, voice selection and synthesis.
export const SPEECH_LOCALES = Object.freeze({
  zh: 'zh-CN', en: 'en-US', ja: 'ja-JP', ko: 'ko-KR', ru: 'ru-RU', ar: 'ar-SA',
  th: 'th-TH', hi: 'hi-IN', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', it: 'it-IT',
  pt: 'pt-BR', vi: 'vi-VN', id: 'id-ID',
});
export const LANGUAGE_VERSION = 2;

const languages = {
  cmn: 'zh', eng: 'en', jpn: 'ja', kor: 'ko', rus: 'ru', arb: 'ar', tha: 'th',
  hin: 'hi', fra: 'fr', deu: 'de', spa: 'es', ita: 'it', por: 'pt', vie: 'vi', ind: 'id',
};

function detect(sample) {
  const text = sample.replace(/\x1eGMIMG:[0-9a-f]{8}\x1e/giu, ' ').normalize('NFC').toLowerCase();
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (letters < 2) return '';
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const kana = text.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
  // Japanese kanji share the Han script. Count kana before testing for Chinese.
  if (kana >= 2 && (kana + han) * 2 >= letters && kana * 10 >= han) return 'ja';
  if (han >= 2 && han * 4 > letters) return 'zh';
  if (letters < 4) return '';

  // Short or mixed samples can rank closely related languages first. Require
  // script/word evidence rather than forcing every result into our catalog.
  const ranked = francAll(text, { minLength: 4 });
  const [best] = ranked[0];
  if (/[\u0400-\u04ff]/u.test(text) && /(?:^|\s)(?:это|что|был|была|были|его|как|или|для|который|русском)(?:\s|[.,!?]|$)/u.test(text)
      && ranked.some(([code, score]) => code === 'rus' && score > 0.8)) return 'ru';
  if (/\p{Script=Devanagari}/u.test(text) && /(?:है|हैं|था|थी|हिंदी|और|में)/u.test(text)) return 'hi';
  if (best === 'zlm' && /\b(?:indonesia|seorang|sebuah|yang|dengan|tidak|untuk)\b/u.test(text)
      && ranked.some(([code, score]) => code === 'ind' && score > 0.8)) return 'id';
  if (letters < 60) {
    if (/\b(?:hello|english|the|this|chapter|page)\b/u.test(text)) return 'en';
    if (/\bbonjour\b/u.test(text)) return 'fr';
    if (/\bhola\b/u.test(text)) return 'es';
  }
  return languages[best] ?? '';
}

// Keep evenly spaced excerpts, halving the sample count as the book grows.
// franc-min reads at most 2048 characters; never hold or send the whole book.
export function createBookLanguageDetector() {
  let samples = [], cursor = 0, stride = 256;
  return {
    add(text) {
      for (let start = 0; start < text.length;) {
        if (cursor % stride === 0 && samples.length === 16) {
          samples = samples.filter((_, i) => i % 2 === 0);
          stride *= 2;
        }
        const pos = cursor % stride;
        const length = Math.min(text.length - start, stride - pos);
        if (!pos) samples.push('');
        if (pos < 256) {
          samples[samples.length - 1] += text.slice(start, start + Math.min(length, 256 - pos));
        }
        cursor += length;
        start += length;
      }
    },
    result() {
      if (!samples.length) return '';
      const width = Math.floor(2048 / samples.length) - 1;
      return detect(samples.map(sample => sample.slice(0, width)).join(' '));
    },
  };
}
