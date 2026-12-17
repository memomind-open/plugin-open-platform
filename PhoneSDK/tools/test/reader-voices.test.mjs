import test from 'node:test';
import assert from 'node:assert/strict';
import { availableVoices, chooseVoice, voiceKey, validVoicePreference } from '../../examples/novel-reader/reader-voices.js';
import { createNarrator } from '../../examples/novel-reader/reader-narration.js';

const first={voiceURI:'voice-a',name:'Voice A',lang:'zh-CN',localService:true};
const second={voiceURI:'voice-b',name:'Voice B',lang:'en-US',localService:false};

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
