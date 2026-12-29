import test from 'node:test';
import assert from 'node:assert/strict';
import { availableVoices, chooseVoice, voiceKey, validVoicePreference, restoreVoiceChoices } from '../../examples/novel-reader/reader-voices.js';
import { createBookLanguageDetector, SPEECH_LOCALES } from '../../examples/novel-reader/reader-language.js';
import { EDGE_VOICES } from '../../examples/novel-reader/edge-voices.js';
import { createNarrator } from '../../examples/novel-reader/reader-narration.js';

const first={voiceURI:'voice-a',name:'Voice A',lang:'zh-CN',localService:true};
const second={voiceURI:'voice-b',name:'Voice B',lang:'en-US',localService:false};

test('body samples prefer the primary language and ignore illustration markers and unsupported scripts', () => {
  function detect(...parts) {
    const detector = createBookLanguageDetector();
    for (const part of parts) detector.add(part);
    return detector.result();
  }
  assert.equal(detect('第一章 Smart Reader 使用说明，这是一段中文朗读示例。'), 'zh');
  assert.equal(detect('序言 ', 'This is an English story about a bilingual family.'), 'en');
  assert.equal(detect('The introduction. '.repeat(100), '这里是中文正文。'.repeat(3000)), 'zh');
  assert.equal(detect('中文序言。'.repeat(250), 'This is the main story. '.repeat(2000)), 'en');
  assert.equal(detect('これは日本語の本です。'), 'ja');
  assert.equal(detect('Привет мир'), 'ru');
  for (const text of ['', '1234 !!!', '\x1eGMIMG:1234ffff\x1e\n', 'Αυτό είναι ένα βιβλίο στα ελληνικά.']) {
    assert.equal(detect(text), '');
  }
});

test('identify multilingual body text and keep the matching voice through restoration and playback', () => {
  const samples = {
    en: 'This is an English story about a bilingual family.',
    zh: '这是一本中文小说，故事发生在一个偏远的小村庄。',
    ja: 'これは日本語の本です。今日はとても良い天気なので、友達と一緒に公園へ行きました。',
    ko: '이것은 한국어로 쓰인 책입니다. 오늘은 날씨가 좋아서 친구들과 함께 공원으로 산책을 나갔습니다.',
    ru: 'Это книга на русском языке. Однажды утром мы вышли из дома и отправились на прогулку в лес, который находился рядом с нашей деревней.',
    ar: 'هذا كتاب مكتوب باللغة العربية. في صباح يوم جميل خرجنا من المنزل وذهبنا إلى الحديقة لنقرأ قصة جديدة مع الأصدقاء.',
    th: 'นี่คือเรื่องราวของเด็กหญิงคนหนึ่งที่อาศัยอยู่ในหมู่บ้านเล็ก ๆ ใกล้แม่น้ำ ทุกเช้าเธอจะออกไปเดินเล่นกับเพื่อน',
    hi: 'यह पुस्तक हिंदी भाषा में लिखी गई है। एक दिन सुबह हम घर से निकले और अपने दोस्तों के साथ नदी के किनारे घूमने गए।',
    fr: 'Ce livre raconte l’histoire d’une jeune fille qui habitait dans un petit village au bord de la mer. Tous les matins, elle allait se promener avec son chien.',
    de: 'Dieses Buch erzählt die Geschichte eines kleinen Jungen, der mit seiner Familie in einem Dorf am Rande des Waldes lebte. Jeden Morgen ging er zur Schule.',
    es: 'Este libro cuenta la historia de una niña que vivía en un pequeño pueblo cerca del mar. Todas las mañanas salía a caminar con sus amigos.',
    it: 'Questo libro racconta la storia di una ragazza che viveva in un piccolo paese vicino al mare. Ogni mattina andava a passeggiare con i suoi amici.',
    pt: 'Este livro conta a história de uma menina que morava em uma pequena cidade perto do mar. Todas as manhãs ela saía para caminhar com os seus amigos.',
    vi: 'Đây là một cuốn sách viết bằng tiếng Việt. Mỗi buổi sáng, cô bé thường đi bộ cùng bạn bè trên con đường nhỏ dẫn đến trường.',
    id: 'Buku ini menceritakan kisah seorang anak perempuan yang tinggal di sebuah desa kecil di tepi laut. Setiap pagi dia pergi ke sekolah bersama teman-temannya.',
  };
  const synth = { getVoices: () => EDGE_VOICES };
  const saved = {};
  assert.deepEqual(Object.keys(samples).sort(), Object.keys(SPEECH_LOCALES).sort());
  for (const [lang, text] of Object.entries(samples)) {
    const detector = createBookLanguageDetector();
    detector.add(text.slice(0, 11));
    detector.add(text.slice(11));
    assert.equal(detector.result(), lang, text);
    const voices = availableVoices(synth, lang);
    assert.ok(voices.length >= 2);
    assert.ok(voices.every(v => v.lang.startsWith(lang + '-')));
    assert.equal(chooseVoice(voices, '', SPEECH_LOCALES[lang]).lang, SPEECH_LOCALES[lang]);
    saved[lang] = voiceKey(voices.at(-1));
  }
  assert.deepEqual(restoreVoiceChoices(saved), {all: '', ...saved});
  for (const [lang, key] of Object.entries(saved)) {
    const spoken = [];
    const narrator = createNarrator({
      setTimeout() {}, clearTimeout() {},
      SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
      speechSynthesis: { ...synth, speak: item => spoken.push(item), cancel() {} },
    });
    narrator.setVoice(key);
    narrator.start({ speechLanguage: lang, next: () => ({text: 'Chapter 1', offset: 0, endOffset: 9}) });
    assert.equal(voiceKey(spoken[0].voice), key);
    assert.equal(spoken[0].lang, spoken[0].voice.lang);
    narrator.dispose();
  }
});

test('voice lists include regional variants and support delayed system voices', () => {
  const edge = { getVoices: () => EDGE_VOICES };
  assert.equal(availableVoices(edge, 'zh').length, 14);
  assert.equal(availableVoices(edge, 'en').length, 30);
  assert.equal(availableVoices(edge, '').length, 158);
  let voices = [];
  const system = { getVoices: () => voices };
  assert.deepEqual(availableVoices(system, 'en'), []);
  voices = ['zh_Hant_TW', 'yue-HK', 'cmn-CN', 'en_GB', 'EN-au', 'fr-FR'].map(lang => ({lang}));
  assert.deepEqual(availableVoices(system, 'zh'), voices.slice(0, 3));
  assert.deepEqual(availableVoices(system, 'en'), voices.slice(3, 5));
  assert.deepEqual(availableVoices(system, ''), voices);
});

test('migrate legacy choices by locale and keep automatic independent per language', () => {
  const zh = voiceKey(first), en = voiceKey(second);
  const defaults = Object.fromEntries(Object.keys(SPEECH_LOCALES).map(lang => [lang, '']));
  assert.deepEqual(restoreVoiceChoices(zh), { ...defaults, zh, en: '', all: zh });
  assert.deepEqual(restoreVoiceChoices(en), { ...defaults, zh: '', en, all: en });
  assert.deepEqual(restoreVoiceChoices({ zh, en, all: '' }), { ...defaults, zh, en, all: '' });
  assert.deepEqual(restoreVoiceChoices({ zh: en, en: '', all: zh }), { ...defaults, zh: '', en: '', all: zh });
});

test('narration sticks to the book language across mixed passages and missing voices', () => {
  const spoken = [];
  let voices = [first, second];
  const narrator = createNarrator({
    setTimeout() {}, clearTimeout() {},
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: { getVoices: () => voices, speak: item => spoken.push(item), cancel() {} },
  });
  narrator.setVoice(voiceKey(first));
  narrator.start({speechLanguage: 'en', next: () => ({text: '中文引言。', offset: 0, endOffset: 15})});
  assert.equal(spoken[0].voice, second);
  voices = [first];
  spoken[0].onend();
  assert.equal(spoken[1].voice, null);
  assert.equal(spoken[1].lang, 'en-US');
  narrator.dispose();
});

test('iOS Chinese automatic voice prefers Ting-Ting without overriding manual or Edge voices',()=>{
  const ios={userAgent:'Mozilla/5.0 (iPhone)',platform:'iPhone'};
  const ting={voiceURI:'com.apple.tts.tingting',name:'婷婷',lang:'zh-CN',localService:true};
  const voices=[first,second,ting];
  assert.equal(chooseVoice(voices,'','zh-CN',ios),ting);
  assert.equal(chooseVoice(voices,'','zh-CN',{platform:'MacIntel',maxTouchPoints:5}),ting);
  assert.equal(chooseVoice(voices,voiceKey(first),'zh-CN',ios),first);
  assert.equal(chooseVoice(voices,'','en-US',ios),second);
  assert.equal(chooseVoice([first,second],'','zh-CN',ios),first);
  assert.equal(chooseVoice(voices,'','zh-CN',{userAgent:'Android'}),first);
  const latin={...ting,name:'Ting-Ting',voiceURI:'apple-voice'};
  assert.equal(chooseVoice([first,latin],'','zh-CN',ios),latin);
  const edge={...ting,voiceURI:'edge:tingting'};
  assert.equal(chooseVoice([first,edge],'','zh-CN',ios),first);
});
test('stable persisted identities survive ordering changes; unavailable voices fall back',()=>{
  const saved=voiceKey(second);
  assert.equal(validVoicePreference(saved),saved);
  assert.equal(chooseVoice([first,second],saved,'zh-CN'),second);
  assert.equal(chooseVoice([second,first],saved,'zh-CN'),second);
  assert.equal(chooseVoice([first],saved,'zh-CN'),first);
  assert.equal(chooseVoice([],saved,'zh-CN'),null);
  assert.equal(chooseVoice([second,first],'','zh-CN'),first);
  for(const value of [null,23,'bad','[]','[1,2,3,4]']) assert.equal(validVoicePreference(value),'');
});

test('voice discovery handles delayed availability, duplicates and denied APIs',()=>{
  let voices=[];const synth={getVoices:()=>voices};
  assert.deepEqual(availableVoices(synth),[]);
  voices=[first,first,second];assert.deepEqual(availableVoices(synth),[first,second]);
  assert.deepEqual(availableVoices({getVoices(){throw new Error('denied');}}),[]);
  assert.deepEqual(availableVoices(undefined),[]);
});

test('role changes affect the next utterance, preserve current speech and survive stop/restart',()=>{
  const spoken=[];let voices=[first,second];
  const env={setTimeout(){return 1;},clearTimeout(){},
    SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
    speechSynthesis:{getVoices:()=>voices,speak:item=>spoken.push(item),cancel(){}},};
  const narrator=createNarrator(env);
  const source=()=>{let i=0;return {next:()=>i<2?{text:'中文。',offset:i,endOffset:++i}:null};};
  narrator.setVoice(voiceKey(first));narrator.start(source());
  assert.equal(spoken[0].voice,first);
  narrator.setVoice(voiceKey(second));assert.equal(spoken.length,1);
  spoken[0].onend();assert.equal(spoken[1].voice,second);assert.equal(spoken[1].lang,'en-US');
  narrator.stop();narrator.start(source());assert.equal(spoken[2].voice,second);
  voices=[first];spoken[2].onend();assert.equal(spoken[3].voice,first);
  narrator.dispose();
});
