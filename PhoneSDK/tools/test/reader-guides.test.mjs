import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { GUIDES, guideForLanguage } from '../../examples/novel-reader/reader-guides.js';
import { ReaderStorage } from '../../examples/novel-reader/reader-storage.js';
import { shouldAutoNarrate } from '../../examples/novel-reader/reader-narration-controls.js';
import { restoreVoiceChoices } from '../../examples/novel-reader/reader-voices.js';
import { indexPersistentNovel, readNovelWindow } from '../../examples/novel-reader/reader-file.js';

test('empty library includes both readable guides; existing novels replace fallback without deletion',async()=>{
  let files=[];const values=new Map();
  const gm={files:{list:async()=>({files}),delete:()=>{throw Error('must not delete');}},
    storage:{get:async key=>({value:values.get(key)}),set:async(key,value)=>values.set(key,value)}};
  const storage=new ReaderStorage(gm,{includeGuides:true});await storage.open();
  const books=await storage.listBooks();assert.equal(books.length,2);
  assert.match(GUIDES[0].text,/^使用说明\n\n第一章/);
  assert.match(GUIDES[1].text,/^User Guide\n\nChapter 1/);
  assert.match(GUIDES[0].text,/卸载 MemoMind 应用或清除应用数据后，需要重新导入/);
  assert.match(GUIDES[1].text,/uninstall MemoMind or clear its app data, you will need to import your books again/);
  for(const guide of GUIDES) {
    const {file}=await storage.getBook(guide.fileId);
    const indexed=await indexPersistentNovel(storage,file);
    assert.equal(indexed.speechLanguage, guide.language);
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

test('startup stays on the shelf and preserves narration preferences for a later selection', async () => {
  const html = await readFile(new URL('../../examples/novel-reader/index.html', import.meta.url), 'utf8');
  assert.match(html, /<section class="library" id="library" aria-labelledby="library-title">/);
  assert.match(html, /<button id="back-to-reader"[^>]* hidden>/);
  assert.match(html, /<button id="open-library"[^>]*aria-controls="library"/);
  const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
  const startup = ['restoreVoice', 'changeEngine', 'applyBookVoice', 'initialize', 'tryAutoNarration']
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
      VOICE_STORAGE_KEY: 'legacy', ENGINE_STORAGE_KEY: 'engine', engineVoices: { system: restoreVoiceChoices(), edge: restoreVoiceChoices() },
      waitWithTimeout: promise => promise, restoreVoiceChoices, voiceDisposed: false, renderVoices() {},
      saveEngine() { storage.set('engine', { autoNarration: context.autoNarration, glassesDisplay: context.glassesDisplay }); },
      systemSynth: {}, edgeSpeech: { env: {} }, speechRate: { value: '1' }, reportNarration() {}, narrator: { dispose() {} },
      createNarrator: () => ({ state: 'idle', setVoice(value) { selected = value; }, setRate() {} }),
      element: () => ({ value: 1, showModal() { prompts++; } }), setStatus(message) { assert.fail(message); },
      autoNarration: true, audioPromptDecision: 'pending', shouldAutoNarrate, speechAllowed: true, connected: true,
      readyNarrationSession: 7, currentSession: 7, autoStartSession: 7, manualGuideSession: 0, currentOffset: 0, currentFile: {},
      current: undefined, findCachedWindow: () => ({}), document: { hidden: false },
    };
    await runInNewContext(startup + '\ninitialize()', context);
    assert.equal(opened, undefined);
    assert.equal(context.books.length, 2);
    assert.equal(context.importButton.disabled, false);
    assert.equal(prompts, 0);
    await context.openBook(guideForLanguage(lang).fileId);
    assert.equal(context.current.fileId, guideForLanguage(lang).fileId);
    assert.equal(context.speechEngine, saved?.engine ?? 'system');
    if (!saved || saved.engine === 'system') assert.equal(context.voiceSynth, context.systemSynth);
    context.tryAutoNarration();
    assert.equal(prompts, saved?.autoNarration === false ? 0 : 1);
    assert.equal(context.glassesDisplay, saved?.glassesDisplay !== false || saved.autoNarration === false);
    if (saved?.glassesDisplay === false && !saved.autoNarration)
      assert.deepEqual(storage.get('engine'), { autoNarration: false, glassesDisplay: true });
    assert.equal(selected, saved ? voices[saved.engine] : '');
    assert.equal(context.voicePreference, selected);
  }
});

test('the current shelf cover returns to the live book or guide without reopening it', async () => {
  const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
  const calls = [], cover = {}, reveal = () => {};
  const context = {
    voiceDisposed: false, shelf: { hidden: false }, readerView: { hidden: false },
    current: { fileId: 'book' }, currentFile: {}, window: { scrollY: 132 },
    database: { isBuiltInGuide: id => id === 'guide' },
    captureBookOpening(node) { assert.equal(node, cover); return reveal; },
    showReader(y, animation) { assert.equal(animation, reveal); calls.push(['return', y]); },
    async openBook(id) { calls.push(['open', id]); },
    async openGuide(id) { calls.push(['guide', id]); },
    setImportStatus: assert.fail,
  };
  runInNewContext(js.match(/function openShelfBook\([^)]*\) \{[\s\S]*?\n\}/)[0], context);
  context.openShelfBook('book', cover);
  context.openShelfBook('other', cover);
  context.openShelfBook('guide', cover);
  context.current = { fileId: 'guide' };
  context.openShelfBook('guide', cover);
  context.readerView.hidden = true;
  context.openShelfBook('guide', cover);
  context.voiceDisposed = true;
  context.openShelfBook('other', cover);
  assert.deepEqual(calls, [
    ['return', 132], ['open', 'other'], ['guide', 'guide'], ['return', 132], ['guide', 'guide'],
  ]);
});

test('guides cannot be removed; only a confirmed file deletion closes the reading session', async () => {
  const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../../examples/novel-reader/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /data-action="delete"/);
  assert.match(html, /<template id="book-remove-icon">/);
  const calls = [], notices = [], button = { disabled: false, isConnected: true };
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
    t: text => text, voiceDisposed: false, confirmRemoval(kind, title) {
      assert.equal(kind, 'book');
      assert.equal(title, book.title); calls.push('confirm'); return true;
    },
    shelf: {hidden: false}, importButton: {disabled: false}, setImportStatus: (...args) => notices.push(args),
    narrator: { stop() { calls.push('stop'); } }, cancelImageTransfers() {}, clearTimeout,
    renderReader() {}, closePdfReader() {}, reloadBooks(change) {
      assert.equal(change.removed, book.fileId);
      context.setImportStatus(change.message);
    }, READER_CHANNEL: 20050, encodeClose: id => id,
  };
  runInNewContext(js.match(/async function removeBook\(button, book\) \{[\s\S]*?\n\}/)[0], context);
  assert.match(js, /if \(!database\.isBuiltInGuide\(book\.fileId\)\) \{\s*const remove/);
  for (const guide of GUIDES) {
    context.current = guide;
    await context.removeBook(button, guide);
    assert.equal(context.current, guide);
    assert.equal(notices.at(-1)[1], true);
  }
  assert.deepEqual(calls, []);
  context.current = book; // An imported file with the same name is not a built-in guide.
  assert.match(js, /removeBook\(remove, book\)/);
  const confirmRemoval = context.confirmRemoval;
  context.confirmRemoval = () => false;
  await context.removeBook(button, book);
  assert.deepEqual(calls, []);
  assert.equal(context.current, book);
  assert.equal(context.currentSession, 7);
  context.confirmRemoval = () => { button.isConnected = false; return true; };
  await context.removeBook(button, book);
  assert.deepEqual(calls, []);
  button.isConnected = true;
  context.current = book;
  context.confirmRemoval = confirmRemoval;
  for (outcome of [false, new Error('Permission denied')]) {
    await context.removeBook(button, book);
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
  await context.removeBook(button, book);
  assert.deepEqual(calls, ['confirm', file.fileId, 'stop', 7]);
  assert.equal(context.current, undefined);
  assert.equal(context.currentSession, 0);
  assert.equal(values.size, 0);
  assert.deepEqual(notices.at(-1), ['File removed from the phone library.']);
});

test('removing a shelf book does not open it or stop a different reading session', async () => {
  const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
  const calls = [], book = { fileId: 'other', title: 'Other book' };
  const context = {
    voiceDisposed: false, current: { fileId: 'reading' }, currentSession: 9,
    shelf: { hidden: false }, importButton: { disabled: false },
    database: { isBuiltInGuide: () => false, deleteBook(id) { calls.push(id); return true; } },
    confirmRemoval(kind, title) { assert.equal(kind, 'book'); calls.push(title); return true; },
    closePdfReader(id) { calls.push('close ' + id); }, reloadBooks(change) {
      assert.equal(change.removed, book.fileId);
      calls.push('reload');
      context.setImportStatus(change.message);
    },
    setImportStatus(message, error) { assert.ok(!error, message); calls.push(message); },
  };
  runInNewContext(js.match(/async function removeBook\(button, book\) \{[\s\S]*?\n\}/)[0], context);
  await context.removeBook({ isConnected: true }, book);
  assert.deepEqual(calls, ['Other book', 'other', 'close other', 'reload', 'File removed from the phone library.']);
  assert.equal(context.current.fileId, 'reading');
  assert.equal(context.currentSession, 9);
  assert.equal(context.shelf.inert, false);
});

test('book and bookmark removal require explicit Delete, never a stale confirmation or backdrop tap', async () => {
  const base = new URL('../../examples/novel-reader/', import.meta.url);
  const js = await readFile(new URL('plugin.js', base), 'utf8');
  const html = await readFile(new URL('index.html', base), 'utf8');
  const markup = html.match(/<dialog id="delete-dialog"[\s\S]*?<\/dialog>/)[0];
  assert.match(markup, /<form method="dialog">/);
  assert.match(markup, /value="cancel" autofocus>Cancel/);
  assert.match(markup, /value="delete"[^>]*>Delete/);
  const name = {}, listeners = {};
  const prompt = {
    dataset: {},
    addEventListener(type, callback) { listeners[type] = callback; },
    showModal() { this.open = true; },
    close(value = this.returnValue) { this.open = false; this.returnValue = value; listeners.close(); },
  };
  const context = { element: id => id === '#delete-dialog' ? prompt : name };
  runInNewContext(js.slice(js.indexOf('function confirmRemoval('), js.indexOf('async function removeBook(')), context);
  const title = '<img src=x> Contents';
  const first = context.confirmRemoval('book', title);
  assert.equal(prompt.dataset.kind, 'book');
  assert.equal(name.textContent, title);
  assert.equal(await context.confirmRemoval('bookmark', 'other'), false);
  prompt.close('delete');
  assert.equal(await first, true);
  const back = context.confirmRemoval('bookmark', '50% · Chapter 2');
  assert.equal(prompt.dataset.kind, 'bookmark');
  assert.equal(name.textContent, '50% · Chapter 2');
  prompt.close();
  assert.equal(await back, false);
  const outside = context.confirmRemoval('bookmark', title);
  listeners.click({ target: name, currentTarget: prompt });
  assert.equal(prompt.open, true);
  listeners.click({ target: prompt, currentTarget: prompt });
  assert.equal(await outside, false);
  assert.equal(name.textContent, '');
});

test('bookmark confirmation uses the latest progress and cannot delete a replaced bookmark', async () => {
  const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
  const bookmark = { offset: 24 }, row = { querySelectorAll: () => [] };
  const calls = [];
  const context = {
    current: { fileId: 'one', bookmarks: [bookmark], progressOffset: 24 },
    bookmarkLabel: () => '24% · Chapter 1', voiceDisposed: false,
    confirmRemoval(kind, label) {
      assert.equal(kind, 'bookmark');
      assert.equal(label, '24% · Chapter 1');
      return new Promise(resolve => { context.answer = resolve; });
    },
    database: { async deleteBookmark(book, offset) {
      calls.push([book.progressOffset, offset]);
      return { ...book, bookmarks: [] };
    } },
    refreshBookmarks() {}, setStatus(message, error) { assert.ok(!error, message); },
  };
  runInNewContext(js.match(/async function deleteBookmark\(bookmark, row\) \{[\s\S]*?\n\}/)[0], context);
  for (const change of [{ fileId: 'two' }, { bookmarks: [{ offset: 24 }] }, {}]) {
    const original = context.current;
    const pending = context.deleteBookmark(bookmark, row);
    context.current = { ...original, ...change };
    context.answer(Object.keys(change).length > 0);
    await pending;
    assert.deepEqual(calls, []);
    context.current = original;
  }
  const pending = context.deleteBookmark(bookmark, row);
  context.current = { ...context.current, progressOffset: 50 };
  context.answer(true);
  await pending;
  assert.deepEqual(calls, [[50, 24]]);
  assert.equal(context.current.progressOffset, 50);
  assert.equal(context.current.bookmarks.length, 0);
});
