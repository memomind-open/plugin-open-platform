import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { language, translate, localizeStatic, messages, createLocaleSync } from '../../examples/novel-reader/reader-i18n.js';
import { encodeLocaleRequest, decodeReaderEvent } from '../../examples/novel-reader/reader-protocol.js';
import { guideForLanguage } from '../../examples/novel-reader/reader-guides.js';

test('locale messages have an independent nonzero token and a bounded language code', () => {
  assert.deepEqual([...encodeLocaleRequest(0x12345678)], [1,11,18,52,86,120]);
  for (const token of [0, -1, 0x100000000, 1.5]) assert.throws(() => encodeLocaleRequest(token));
  const event = (...data) => decodeReaderEvent(Uint8Array.of(1,9,...data));
  assert.deepEqual(event(18,52,86,120,2), {type:'locale',token:0x12345678,language:'en'});
  assert.equal(event(0,0,0,1,1).language,'zh-CN');
  assert.equal(event(0,0,0,1,0).language,undefined);
  for (const bytes of [[0,0,0,0,1],[0,0,0,1],[0,0,0,1,3],[0,0,0,1,1,1]])
    assert.throws(() => event(...bytes));
});

test('glasses choose the initial guide and UI; stale messages cannot override a reconnect', async () => {
  const phone = {language:'zh-CN'};
  const sent = [], labels = [];
  const sync = createLocaleSync(token => sent.push(token), () => labels.push(translate('Library',language(phone))));
  try {
    const ready = sync.request(7);
    await Promise.resolve();
    assert.deepEqual(sent,[7]);
    sync.accept({token:7,language:'en'});
    await ready;
    assert.equal(guideForLanguage(language(phone)),guideForLanguage('en'));
    assert.equal(labels.at(-1),'Library');
    sync.accept({token:7,language:'zh-CN'});
    assert.equal(language({language:'en'}),'zh-CN');
    assert.equal(labels.at(-1),'我的书架');
    sync.accept({token:7,language:undefined});
    assert.equal(language({language:'en'}),'en');
    sync.accept({token:7,language:'en'});
    sync.reset();
    assert.equal(language(phone),'zh-CN');
    const reconnect = sync.request(8);
    sync.accept({token:7,language:'en'});
    assert.equal(language(phone),'zh-CN');
    sync.accept({token:8,language:'en'});
    await reconnect;
    assert.equal(language(phone),'en');
  } finally { sync.reset(); }
});

test('missing companion retries once, unblocks startup and accepts a late reply', async () => {
  const tasks = new Map();
  const timers = {
    setTimeout(fn,ms) { tasks.set(ms,fn); return ms; },
    clearTimeout(ms) { tasks.delete(ms); },
  };
  let attempts = 0;
  const sync = createLocaleSync(() => { attempts++; throw new Error('busy'); }, () => {}, timers);
  try {
    const ready = sync.request(9);
    await Promise.resolve();
    await tasks.get(600)();
    tasks.get(1500)();
    await ready;
    assert.equal(attempts,2);
    assert.equal(tasks.size,0);
    assert.equal(language({language:'en'}),'en');
    sync.accept({token:9,language:'zh-CN'});
    assert.equal(language({language:'en'}),'zh-CN');
    const pending = sync.request(10);
    sync.reset();
    await pending;
    assert.equal(tasks.size,0);
    assert.equal(language({language:'en'}),'en');
  } finally { sync.reset(); }
});

test('Chinese variants follow the primary system language; all others fall back to English', () => {
  for (const tag of ['zh','zh-CN','zh-TW','ZH_hant']) assert.equal(language({language:tag}),'zh-CN');
  for (const tag of ['en-US','fr-FR','zho','']) assert.equal(language({language:tag}),'en');
  assert.equal(language({languages:['en-US','zh-CN'],language:'zh-CN'}),'en');
  assert.equal(language(null),'en');
});

test('static and dynamic messages translate in both languages without altering user titles', () => {
  assert.equal(translate('Pause Narration','zh-CN'),'暂停朗读');
  assert.equal(translate('Pause Narration','en'),'Pause Narration');
  assert.equal(translate('Retrying narration (2/3)…','zh-CN'),'正在重试朗读（2/3）…');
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

test('import failures appear next to the picker, stay visible and clear on retry or cancellation', async () => {
  const base = new URL('../../examples/novel-reader/', import.meta.url);
  const html = await readFile(new URL('index.html', base), 'utf8');
  assert.match(html, /<button id="import-button"[^>]*>[\s\S]*?<\/button>\s*<\/header>\s*<p id="import-status"/);
  const script = await readFile(new URL('plugin.js', base), 'utf8');
  const handlers = ['setImportStatus', 'importNovel'].map(name =>
    script.match(new RegExp(`(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))[0]).join('\n');
  const library = { hidden: true }, importButton = { disabled: false };
  const importStatus = {
    classList: { toggle(name, value) { importStatus[name] = value; } },
    scrollIntoView({ block }) { this.scrolled = block; },
  };
  const context = {
    importButton, importStatus, showLibrary() { library.hidden = false; }, t: text => translate(text, 'zh-CN'),
    database: { pickBook: async () => ({ file: { name: 'demo.epub', fileId: 'demo' } }), deleteBook: async () => true },
    reloadBooks: async () => {}, setStatus: () => assert.fail('Unexpected footer update'),
    async prepareBook(id, { reportIndex }) {
      reportIndex('Indexing');
      throw new Error('Encrypted or DRM-protected EPUB files are not supported');
    },
  };
  runInNewContext(handlers, context);
  await context.importNovel();
  assert.equal(importStatus.textContent, '导入失败：不支持加密或 DRM 保护的 EPUB 文件');
  assert.equal(importStatus.error, true);
  assert.equal(importStatus.hidden, false);
  assert.equal(library.hidden, false);
  assert.equal(importStatus.scrolled, 'nearest');
  assert.equal(importButton.disabled, false);
  context.database.pickBook = async () => null;
  const retry = context.importNovel();
  assert.equal(importStatus.error, false);
  await retry;
  assert.equal(importStatus.hidden, true);
  assert.equal(importButton.disabled, false);
});

test('new and duplicate imports stay on the shelf without opening or switching books', async () => {
  const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
  const handler = js.match(/async function importNovel\(\) \{[\s\S]*?\n\}/)[0];
  for (const duplicate of [false, true]) {
    const reports = [], calls = [];
    const context = {
      importButton: {}, shelf: { hidden: false }, current: { fileId: 'active' }, voiceDisposed: false,
      database: { pickBook: async () => ({ file: { fileId: 'new', name: 'demo.txt' }, duplicate }) },
      async prepareBook(id, options) {
        calls.push([id, options.forImport]);
        return { metadata: { format: 'txt', encoding: 'utf-8' } };
      },
      async reloadBooks(change) {
        assert.equal(change.added, 'new');
        calls.push('refresh');
        context.setImportStatus(change.message);
      },
      async openBook() { calls.push('open'); },
      setImportStatus(message) { reports.push(translate(message, 'zh-CN')); },
    };
    await runInNewContext(handler + '\nimportNovel()', context);
    assert.deepEqual(calls, duplicate ? [] : [['new', true], 'refresh']);
    assert.equal(context.shelf.hidden, false);
    assert.equal(context.current.fileId, 'active');
    assert.equal(context.importButton.disabled, false);
    assert.equal(reports.at(-1), duplicate ? '《demo.txt》已在书架中。' : 'TXT 导入成功，检测到编码：utf-8。');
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
  assert.match(script,/const page = current\?\.readingMode === 'page'/);
  assert.match(script,/#speech-preview'\)\.disabled = !speechAllowed \|\| !page \|\| blocked/);
  assert.match(script,/function startNarration\(startOffset = currentOffset, freshOutput = false\) \{\s*if \(current\?\.readingMode !== 'page'\)/);
});
