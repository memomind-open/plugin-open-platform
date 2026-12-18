import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { GUIDES, guideForLanguage } from '../../examples/novel-reader/reader-guides.js';
import { ReaderStorage } from '../../examples/novel-reader/reader-storage.js';
import { shouldAutoNarrate } from '../../examples/novel-reader/reader-narration-controls.js';
import { validVoicePreference } from '../../examples/novel-reader/reader-voices.js';
import { indexPersistentNovel, readNovelWindow } from '../../examples/novel-reader/reader-file.js';

test('empty library includes both readable guides; existing novels replace fallback without deletion',async()=>{
  let files=[];const values=new Map();
  const gm={files:{list:async()=>({files}),delete:()=>{throw Error('must not delete');}},
    storage:{get:async key=>({value:values.get(key)}),set:async(key,value)=>values.set(key,value)}};
  const storage=new ReaderStorage(gm,{includeGuides:true});await storage.open();
  const books=await storage.listBooks();assert.equal(books.length,2);
  assert.match(GUIDES[0].text,/^使用说明\n\n第一章/);
  assert.match(GUIDES[1].text,/^User Guide\n\nChapter 1/);
  for(const guide of GUIDES) {
    const {file}=await storage.getBook(guide.fileId);
    const indexed=await indexPersistentNovel(storage,file);
    assert.equal(indexed.encoding,'utf-8');assert.ok(indexed.chapters.length>=4);
    const window=await readNovelWindow(storage,file,indexed.encoding,0,4096);
    assert.match(window.text,/TXT/);
    assert.equal((window.text.match(/^(?:第.章 |Chapter \d ).+\n\u3000{2}\S/gmu) ?? []).length,5);
    assert.doesNotMatch(window.text,/aiwen/i);
    assert.equal(await storage.deleteBook(file.fileId),false);
  }
  files=[{fileId:'b'.repeat(32),name:'My novel.txt',size:10}];
  const imported=await storage.listBooks();assert.equal(imported.length,1);
  assert.equal(imported[0].fileId,'b'.repeat(32));
  // The explicit Help entry must work even when real books hide fallback guides.
  for (const guide of GUIDES) {
    const {file}=await storage.getBook(guide.fileId);
    const index=await indexPersistentNovel(storage,file);
    assert.equal(index.textBytes,new TextEncoder().encode(guide.text).length);
    assert.ok(index.chapters.length>=5);
    assert.equal(await storage.deleteBook(file.fileId),false);
  }
  files=[];assert.equal((await storage.listBooks()).length,2);
});

test('Chinese system variants select Chinese; other languages select English',()=>{
  for(const tag of ['zh','zh-CN','zh-TW','ZH_hant']) assert.equal(guideForLanguage(tag).language,'zh');
  for(const tag of ['en-US','ja','fr','de','']) assert.equal(guideForLanguage(tag).language,'en');
});

test('guide-only startup honors saved narration and voice settings, including Not now', async () => {
  const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
  const startup = ['restoreVoice', 'changeEngine', 'initialize', 'tryAutoNarration']
    .map(name => js.match(new RegExp(`(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))[0]).join('\n');
  const voices = { edge: '["edge:en-US-GuyNeural","en-US-GuyNeural","en-US",false]',
    system: '["local","Local Voice","zh-CN",true]' };
  for (const saved of [undefined, { engine: 'edge', voices, autoNarration: false },
    { engine: 'edge', voices, autoNarration: false, glassesDisplay: false },
    { engine: 'edge', voices, autoNarration: true, glassesDisplay: false },
    { engine: 'system', voices, autoNarration: false }, { engine: 'system', voices, autoNarration: true }]) {
    const storage = new Map([['engine', saved]]);
    const lang = saved?.engine === 'system' ? 'zh-CN' : 'en';
    let opened, selected, prompts = 0;
    const context = {
      gm: { files: { list: async () => ({ files: [] }) }, storage: {
        get: async key => ({ value: storage.get(key) }), set: async (key, value) => storage.set(key, value),
      } },
      ReaderStorage, guideForLanguage, language: () => lang, importButton: {}, initializeBridge: async () => true,
      async reloadBooks() { context.books = await context.database.listBooks(); },
      async openBook(id) { opened = id; context.current = await context.database.getMetadata(id); },
      VOICE_STORAGE_KEY: 'legacy', ENGINE_STORAGE_KEY: 'engine', engineVoices: { system: '', edge: '' },
      waitWithTimeout: promise => promise, validVoicePreference, voiceDisposed: false, renderVoices() {},
      saveEngine() { storage.set('engine', { autoNarration: context.autoNarration, glassesDisplay: context.glassesDisplay }); },
      systemSynth: {}, edgeSpeech: { env: {} }, reportNarration() {}, narrator: { dispose() {} },
      createNarrator: () => ({ state: 'idle', setVoice(value) { selected = value; }, setRate() {} }),
      element: () => ({ value: 1, showModal() { prompts++; } }), setStatus(message) { assert.fail(message); },
      autoNarration: true, audioPromptDecision: 'pending', shouldAutoNarrate, speechAllowed: true, connected: true,
      readyNarrationSession: 7, currentSession: 7, autoStartSession: 7, manualGuideSession: 0, currentOffset: 0, currentFile: {},
      findCachedWindow: () => ({}), document: { hidden: false },
    };
    await runInNewContext(startup + '\ninitialize()', context);
    assert.equal(opened, guideForLanguage(lang).fileId);
    context.tryAutoNarration();
    assert.equal(prompts, saved?.autoNarration === false ? 0 : 1);
    assert.equal(context.glassesDisplay, saved?.glassesDisplay !== false || saved.autoNarration === false);
    if (saved?.glassesDisplay === false && !saved.autoNarration)
      assert.deepEqual(storage.get('engine'), { autoNarration: false, glassesDisplay: true });
    assert.equal(selected, saved ? voices[saved.engine] : '');
    assert.equal(context.voicePreference, selected);
  }
});

test('guides cannot be removed; only a confirmed file deletion closes the reading session', async () => {
  const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
  const calls = [], notices = [], button = { disabled: false };
  const file = { fileId: 'b'.repeat(32), name: 'User Guide.txt', size: 128 };
  const values = new Map();
  let outcome = false;
  const gm = {
    files: {
      list: async () => ({ files: [file] }),
      async delete(id) {
        calls.push(id);
        if (outcome instanceof Error) throw outcome;
        return { deleted: outcome };
      },
    },
    storage: {
      get: async key => ({ value: values.get(key) }),
      set: async (key, value) => values.set(key, value),
      remove: async key => values.delete(key),
    },
    plugin: { async sendMessage(channel, session) { calls.push(session); } },
  };
  const database = await new ReaderStorage(gm, { includeGuides: true }).open();
  const [book] = await database.listBooks();
  await database.putMetadata({ ...book, progressOffset: 42, bookmarks: [{ offset: 12 }],
    chapters: [{ title: 'Start', byteOffset: 0 }] }, { writeIndex: true });
  const context = {
    database, gm, currentSession: 7, currentFile: file, currentOffset: 0, saveTimer: undefined,
    glassesDirectory: { close() {} },
    t: text => text, voiceDisposed: false, confirmBookRemoval(title) {
      assert.equal(title, book.title); calls.push('confirm'); return true;
    },
    element: () => button, setStatus: (...args) => notices.push(args),
    narrator: { stop() { calls.push('stop'); } }, cancelImageTransfers() {}, clearTimeout,
    renderReader() {}, closePdfReader() {}, reloadBooks() {}, READER_CHANNEL: 20050, encodeClose: id => id,
  };
  runInNewContext(js.match(/async function removeCurrentBook\(button\) \{[\s\S]*?\n\}/)[0], context);
  runInNewContext(js.match(/function updateDeleteButton\(\) \{[\s\S]*?\n\}/)[0], context);
  for (const guide of GUIDES) {
    context.current = guide;
    context.updateDeleteButton();
    assert.equal(button.hidden, true);
    await context.removeCurrentBook(button);
    assert.equal(context.current, guide);
    assert.equal(notices.at(-1)[1], true);
  }
  assert.deepEqual(calls, []);
  context.current = book; // An imported file with the same name is not a built-in guide.
  context.updateDeleteButton();
  assert.equal(button.hidden, false);
  const confirmRemoval = context.confirmBookRemoval;
  context.confirmBookRemoval = () => false;
  await context.removeCurrentBook(button);
  assert.deepEqual(calls, []);
  assert.equal(context.current, book);
  assert.equal(context.currentSession, 7);
  context.confirmBookRemoval = () => { context.current = GUIDES[0]; return true; };
  await context.removeCurrentBook(button);
  assert.deepEqual(calls, []);
  context.current = book;
  context.confirmBookRemoval = confirmRemoval;
  for (outcome of [false, new Error('Permission denied')]) {
    await context.removeCurrentBook(button);
    assert.equal(button.disabled, false);
    assert.equal(context.current, book);
    assert.equal(context.currentSession, 7);
    assert.equal(notices.at(-1)[1], true);
    assert.deepEqual(calls.splice(0), ['confirm', file.fileId]);
    const { meta } = await database.getBook(file.fileId);
    assert.equal(meta.progressOffset, 42);
    assert.deepEqual(meta.bookmarks, [{ offset: 12 }]);
    assert.equal(meta.chapters[0].title, 'Start');
  }
  outcome = true;
  await context.removeCurrentBook(button);
  assert.deepEqual(calls, ['confirm', file.fileId, 'stop', 7]);
  assert.equal(context.current, undefined);
  assert.equal(context.currentSession, 0);
  assert.equal(values.size, 0);
  assert.deepEqual(notices.at(-1), ['File removed from the phone library.']);
});

test('book removal requires an explicit Delete every time, never a stale confirmation or backdrop tap', async () => {
  const base = new URL('../../examples/novel-reader/', import.meta.url);
  const js = await readFile(new URL('plugin.js', base), 'utf8');
  const html = await readFile(new URL('index.html', base), 'utf8');
  const markup = html.match(/<dialog id="delete-book-dialog"[\s\S]*?<\/dialog>/)[0];
  assert.match(markup, /<form method="dialog">/);
  assert.match(markup, /value="cancel" autofocus>Cancel/);
  assert.match(markup, /value="delete"[^>]*>Delete/);
  const name = {}, listeners = {};
  const prompt = {
    addEventListener(type, callback) { listeners[type] = callback; },
    showModal() { this.open = true; },
    close(value = this.returnValue) { this.open = false; this.returnValue = value; listeners.close(); },
  };
  const context = { element: id => id === '#delete-book-dialog' ? prompt : name };
  runInNewContext(js.slice(js.indexOf('function confirmBookRemoval('), js.indexOf('async function removeCurrentBook(')), context);
  const title = '<img src=x> Contents';
  const first = context.confirmBookRemoval(title);
  assert.equal(name.textContent, title);
  assert.equal(await context.confirmBookRemoval('other'), false);
  prompt.close('delete');
  assert.equal(await first, true);
  const back = context.confirmBookRemoval(title);
  prompt.close();
  assert.equal(await back, false);
  const outside = context.confirmBookRemoval(title);
  listeners.click({ target: name, currentTarget: prompt });
  assert.equal(prompt.open, true);
  listeners.click({ target: prompt, currentTarget: prompt });
  assert.equal(await outside, false);
  assert.equal(name.textContent, '');
});
