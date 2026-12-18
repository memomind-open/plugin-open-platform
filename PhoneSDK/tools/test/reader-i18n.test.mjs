import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { language, translate, localizeStatic, messages } from '../../examples/novel-reader/reader-i18n.js';

test('Chinese variants follow the primary system language; all others fall back to English', () => {
  for (const tag of ['zh','zh-CN','zh-TW','ZH_hant']) assert.equal(language({language:tag}),'zh-CN');
  for (const tag of ['en-US','fr-FR','zho','']) assert.equal(language({language:tag}),'en');
  assert.equal(language({languages:['en-US','zh-CN'],language:'zh-CN'}),'en');
  assert.equal(language(null),'en');
});

test('static and dynamic messages translate in both languages without altering user titles', () => {
  assert.equal(translate('Pause Narration','zh-CN'),'暂停朗读');
  assert.equal(translate('Pause Narration','en'),'Pause Narration');
  assert.equal(translate('15 books','zh-CN'),'15 本书');
  assert.equal(translate('10s','zh-CN'),'10秒');
  assert.equal(translate('Reading · 1.5× · system default','zh-CN'),'正在朗读 · 1.5倍速 · 系统默认');
  assert.equal(translate('Import failed: TXT file is empty','zh-CN'),'导入失败：TXT 文件为空');
  assert.equal(translate('Follow-along failed: Reading interrupted. Tap Continue to retry.','zh-CN'),
    '跟读失败：阅读已中断。点击继续重试。');
  assert.equal(translate('Remove "Contents" from the phone library?','zh-CN'),'从手机书架移除《Contents》？');
  assert.equal(translate('An unknown engine error','zh-CN'),'An unknown engine error');
});

test('static localization preserves nested controls, opaque novel content and supports switching back', () => {
  const previous=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  let tag='zh-CN';
  Object.defineProperty(globalThis,'navigator',{configurable:true,get:()=>({language:tag})});
  try {
    const title={nodeValue:'Smart Reader'}, label={nodeValue:'Glasses Font\n  '};
    const nodes=[title,label]; let index=-1;
    const root={documentElement:{},createTreeWalker:()=>({nextNode(){return nodes[++index];},get currentNode(){return nodes[index];}}),querySelectorAll:()=>[]};
    const refresh=localizeStatic(root); refresh();
    assert.equal(title.nodeValue,'Smart Reader');assert.equal(label.nodeValue,'眼镜字号\n  ');
    assert.equal(root.documentElement.lang,'zh-CN');
    tag='en';refresh();assert.equal(title.nodeValue,'Smart Reader');assert.equal(label.nodeValue,'Glasses Font\n  ');
    title.nodeValue='User title';tag='zh-CN';refresh();assert.equal(title.nodeValue,'User title');
  } finally {
    if(previous) Object.defineProperty(globalThis,'navigator',previous);else delete globalThis.navigator;
  }
});

test('all static English UI copy has a Chinese translation', async () => {
  const html=await readFile(new URL('../../examples/novel-reader/index.html',import.meta.url),'utf8');
  for(const [,raw] of html.matchAll(/>([^<>]+)</g)) {
    const text=raw.trim();
    if(!/[A-Za-z]/.test(text) || /^(UTF-|GBK|\d+s|0 books)/.test(text)) continue;
    assert.ok(Object.hasOwn(messages,text),`Missing static translation: ${text}`);
  }
});

test('voice probe is removed and page-mode narration is gated in UI and handler', async () => {
  const base=new URL('../../examples/novel-reader/',import.meta.url);
  const html=await readFile(new URL('index.html',base),'utf8');
  const script=await readFile(new URL('plugin.js',base),'utf8');
  assert.doesNotMatch(html,/speech-test|Test Voice/);
  assert.doesNotMatch(script,/createSpeechProbe|speech\.speak/);
  assert.match(script,/disabled = !speechAllowed \|\| current\?\.readingMode !== 'page'/);
  assert.match(script,/function startNarration\(startOffset = currentOffset, freshOutput = false\) \{\s*if \(current\?\.readingMode !== 'page'\)/);
});
