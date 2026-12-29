import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import {
  SCROLL_SPEED_PROFILE_VERSION,
  chapterByteOffsets,
  chapterIndexAt,
  decodeNovel,
  findChapters,
  migrateScrollSpeed,
  normalizeNovelText,
  trimWindowEnd,
} from '../../examples/novel-reader/reader-core.js';
import {
  decodeReaderEvent,
  encodeChapter,
  encodeControl,
  encodeImageBegin,
  encodeImageTile,
  encodeOpen,
  encodeWindow,
  readerControl,
  readerMode,
} from '../../examples/novel-reader/reader-protocol.js';
import {
  EPUB_INDEX_VERSION,
  imageMarkerAt,
  indexPersistentEpub,
  readEpubCover,
  readEpubImage,
  readEpubWindow,
} from '../../examples/novel-reader/reader-epub.js';
import {
  NOVEL_INDEX_VERSION,
  indexPersistentNovel,
  readNovelWindow,
  readNovelWindowSpan,
} from '../../examples/novel-reader/reader-file.js';
import {
  ReaderStorage,
  createDefaultMetadata,
} from '../../examples/novel-reader/reader-storage.js';
import { rgbaToGray4 } from '../../examples/novel-reader/reader-image.js';

test('normalizes UTF-8 TXT content and detects chapters', () => {
  const source = new TextEncoder().encode('\uFEFF前言\r\n\r\n第一章 开始\r\n你好，世界。\r\n第二章 继续\r\n正文');
  const decoded = decodeNovel(source);
  assert.equal(decoded.encoding, 'utf-8');
  assert.equal(decoded.text, '前言\n\n第一章 开始\n你好，世界。\n第二章 继续\n正文');
  const chapters = chapterByteOffsets(decoded.text, findChapters(decoded.text));
  assert.deepEqual(chapters.map((chapter) => chapter.title), ['前言', '第一章 开始', '第二章 继续']);
  assert.equal(chapterIndexAt(chapters, chapters[1].byteOffset), 1);
});

test('detects UTF-16 LE without a BOM', () => {
  const bytes = new Uint8Array(Buffer.from('第一章\r\n内容', 'utf16le'));
  const decoded = decodeNovel(bytes);
  assert.equal(decoded.encoding, 'utf-16le');
  assert.equal(decoded.text, '第一章\n内容');
});

test('normalization removes NUL characters and bounds empty lines', () => {
  assert.equal(normalizeNovelText('\u0000A\n\n\n\n\nB'), 'A\n\n\nB');
});

test('text windows end on UTF-8 and paragraph boundaries', () => {
  const bytes = new TextEncoder().encode(`${'小说内容'.repeat(40)}\n${'下一段'.repeat(80)}`);
  const end = trimWindowEnd(bytes, 0, 700);
  assert.equal(bytes[end - 1], 0x0a);
  assert.doesNotThrow(() => new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, end)));
});

test('doubles legacy scroll presets exactly once', () => {
  assert.equal(migrateScrollSpeed(4), 8);
  assert.equal(migrateScrollSpeed(8), 16);
  assert.equal(migrateScrollSpeed(12), 24);
  assert.equal(migrateScrollSpeed(24, SCROLL_SPEED_PROFILE_VERSION), 24);
});

test('encodes commands and decodes glasses events in network byte order', () => {
  const open = encodeOpen({
    session: 0x01020304, totalBytes: 9000, offset: 120, fontMode: 1, speed: 16,
    mode: readerMode.page, pageIntervalSeconds: 12,
  });
  assert.equal(open.length, 18);
  assert.deepEqual([...open.slice(2, 6)], [1, 2, 3, 4]);
  assert.equal(open[15], 16);
  assert.equal(open[16], readerMode.page);
  assert.equal(open[17], 12);
  const control = encodeControl(0x01020304, readerControl.pageDown, 0);
  assert.equal(control[6], 6);
  const chapter = encodeChapter(0x01020304, '第三章 山雨欲来');
  assert.equal(chapter[1], 5);
  assert.deepEqual([...chapter.slice(2, 6)], [1, 2, 3, 4]);
  assert.equal(new TextDecoder().decode(chapter.slice(6)), '第三章 山雨欲来');
  const window = encodeWindow({ session: 7, offset: 10, final: true, bytes: Uint8Array.of(65, 66) });
  assert.deepEqual([...window.slice(-2)], [65, 66]);
  const begin = encodeImageBegin({ session: 7, imageId: 3, width: 600, height: 350, tileCount: 15 });
  assert.equal(begin.length, 16);
  assert.deepEqual([...begin.slice(6, 10)], [0, 0, 0, 3]);
  const tile = encodeImageTile({
    session: 7, imageId: 3, tileIndex: 2, y: 48, height: 2, stride: 3,
    final: false, bytes: Uint8Array.of(1, 2, 3, 4, 5, 6),
  });
  assert.equal(tile.length, 25);
  assert.deepEqual([...tile.slice(-6)], [1, 2, 3, 4, 5, 6]);

  const need = Uint8Array.of(1, 1, 0, 0, 0, 7, 0, 0, 0, 10, 0x30, 0x00);
  assert.deepEqual(decodeReaderEvent(need), {
    type: 'needWindow', session: 7, offset: 10, maxBytes: 12_288,
  });
  const progress = Uint8Array.of(1, 2, 0, 0, 0, 7, 0, 0, 0, 20, 1, 0);
  assert.deepEqual(decodeReaderEvent(progress), {
    type: 'progress', session: 7, offset: 20, playing: true, fontMode: 0,
  });
  const needImage = Uint8Array.of(1, 4, 0, 0, 0, 7, 0, 0, 0, 3, 2, 88, 1, 94);
  assert.deepEqual(decodeReaderEvent(needImage), {
    type: 'needImage', session: 7, imageId: 3, width: 600, height: 350,
  });
  const imageStatus = Uint8Array.of(1, 5, 0, 0, 0, 7, 0, 0, 0, 3, 0, 2, 0, 1);
  assert.deepEqual(decodeReaderEvent(imageStatus), {
    type: 'imageStatus', session: 7, imageId: 3, tileIndex: 2, status: 0, complete: true,
  });
});

test('indexes a reflowable EPUB and exposes its illustration as a logical page', async () => {
  const imageBytes = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const epub = createStoredZip(new Map([
    ['mimetype', new TextEncoder().encode('application/epub+zip')],
    ['META-INF/container.xml', new TextEncoder().encode(
      '<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>')],
    ['OEBPS/content.opf', new TextEncoder().encode(`<?xml version="1.0"?>
      <package><metadata><dc:title xmlns:dc="urn:dc">Illustrated Demo</dc:title></metadata>
      <manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
      <item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>
      <item id="picture" href="images/picture.png" media-type="image/png"/></manifest>
      <spine><itemref idref="chapter"/></spine></package>`)],
    ['OEBPS/nav.xhtml', new TextEncoder().encode(
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><nav epub:type="toc" xmlns:epub="urn:epub"><a href="chapter.xhtml">Demo Chapter</a></nav></body></html>')],
    ['OEBPS/chapter.xhtml', new TextEncoder().encode(
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter One</h1><p>Before image.</p><img src="images/picture.png" alt="Rabbit"/><p>After image.</p></body></html>')],
    ['OEBPS/images/picture.png', imageBytes],
  ]));
  const file = { fileId: 'e'.repeat(32), size: epub.length };
  const storage = memoryFileStorage(epub);
  const index = await indexPersistentEpub(storage, file);
  assert.equal(index.indexVersion, EPUB_INDEX_VERSION);
  assert.equal(index.format, 'epub');
  assert.equal(index.epubTitle, 'Illustrated Demo');
  assert.equal(index.speechLanguage, 'en');
  assert.deepEqual(index.chapters.map(({ title }) => title), ['Demo Chapter']);
  assert.deepEqual(index.epubImages, [{
    id: 1, path: 'OEBPS/images/picture.png', mediaType: 'image/png', alt: 'Rabbit',
  }]);
  const window = await readEpubWindow(storage, file, index, 0, 12_288);
  const markerOffset = window.bytes.indexOf(0x1e);
  assert.match(window.text, /Before image\./u);
  assert.match(window.text, /After image\./u);
  assert.deepEqual(imageMarkerAt(window.bytes, markerOffset), { imageId: 1, length: 17 });
  assert.deepEqual((await readEpubImage(storage, file, index, 1)).bytes, imageBytes);
  assert.equal(await readEpubCover(storage, file), null, 'body illustrations are not covers');
});

test('shelf reads EPUB 3, EPUB 2 and wrapped covers outside the reading order', async () => {
  for (const kind of ['epub3', 'epub2', 'wrapper', 'missing']) {
    const encode = text => new TextEncoder().encode(text);
    const meta = kind === 'epub2' ? '<meta name="cover" content="front"/>' : '';
    const properties = kind === 'epub3' ? 'properties="cover-image"' : '';
    const guide = kind === 'wrapper' ? '<guide><reference type="cover" href="pages/front.xhtml#start"/></guide>' : '';
    const bytes = createStoredZip(new Map([
      ['mimetype', encode('application/epub+zip')],
      ['META-INF/container.xml', encode('<container><rootfile full-path="OEBPS/book.opf"/></container>')],
      ['OEBPS/book.opf', encode(`<package><metadata>${meta}</metadata><manifest>
        <item id="front" href="art/front%20image.png" media-type="image/png" ${properties}/>
        <item id="page" href="pages/front.xhtml" media-type="application/xhtml+xml"/>
        </manifest>${guide}</package>`)],
      ['OEBPS/pages/front.xhtml', encode('<svg><image xlink:href="../art/front%20image.png"/></svg>')],
      ['OEBPS/art/front image.png', encode('art bytes')],
    ]));
    const cover = await readEpubCover(memoryFileStorage(bytes), { fileId: kind, size: bytes.length });
    if (kind === 'missing') assert.equal(cover, null);
    else {
      assert.equal(cover.type, 'image/png');
      assert.equal(await cover.text(), 'art bytes');
    }
  }
});

test('reads plaintext EPUB chapters when only embedded fonts are obfuscated', async () => {
  for (const [id, algorithm] of [['a', 'http://ns.adobe.com/pdf/enc#RC'], ['b', 'http://www.idpf.org/2008/embedding']]) {
    const { file, storage } = epubWithEncryption(id, encryptedEntry('OEBPS/fonts/demo%20font.ttf', algorithm));
    const index = await indexPersistentEpub(storage, file);
    const page = await readEpubWindow(storage, file, index, 0, 1024);
    assert.equal(page.text.trim(), 'Readable chapter');
  }
});

test('rejects mixed EPUB encryption, unknown algorithms and invalid font declarations', async () => {
  const font = 'OEBPS/fonts/demo%20font.ttf';
  const cases = [
    encryptedEntry(font) + encryptedEntry('OEBPS/chapter.xhtml', 'urn:aes'),
    encryptedEntry('OEBPS/chapter.xhtml'),
    encryptedEntry(font, 'urn:unknown'),
    encryptedEntry('OEBPS/fonts/missing.ttf'),
    encryptedEntry(''),
    '',
  ];
  for (const [id, entries] of cases.entries()) {
    const { storage, file } = epubWithEncryption(String(id), entries);
    await assert.rejects(indexPersistentEpub(storage, file), /Encrypted or DRM-protected EPUB/u);
  }
});

function encryptedEntry(uri, algorithm = 'http://ns.adobe.com/pdf/enc#RC') {
  return `<enc:EncryptedData><enc:EncryptionMethod Algorithm="${algorithm}"/>
    <enc:CipherData><enc:CipherReference URI="${uri}"/></enc:CipherData></enc:EncryptedData>`;
}

function epubWithEncryption(id, entries) {
  const encode = (text) => new TextEncoder().encode(text);
  const bytes = createStoredZip(new Map([
    ['mimetype', encode('application/epub+zip')],
    ['META-INF/container.xml', encode('<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>')],
    ['META-INF/encryption.xml', encode(`<encryption xmlns:enc="http://www.w3.org/2001/04/xmlenc#">${entries}</encryption>`)],
    ['OEBPS/content.opf', encode(`<package><manifest>
      <item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>
      <item id="font" href="fonts/demo%20font.ttf" media-type="application/x-font-truetype"/>
      </manifest><spine><itemref idref="chapter"/></spine></package>`)],
    ['OEBPS/chapter.xhtml', encode('<html><body><p>Readable chapter</p></body></html>')],
    ['OEBPS/fonts/demo font.ttf', Uint8Array.of(255, 254)],
  ]));
  return { file: { fileId: id.repeat(32), size: bytes.length }, storage: memoryFileStorage(bytes) };
}

test('packs EPUB illustration pixels into the glasses GRAY_4 format', () => {
  const packed = rgbaToGray4(new Uint8ClampedArray([
    0, 0, 0, 255,
    255, 255, 255, 255,
    255, 0, 0, 255,
  ]), 3, 1);
  assert.deepEqual([...packed], [0x0f, 0x30]);
});

test('indexes a binary stream and reads only the requested novel window', async () => {
  const source = new TextEncoder().encode(
    `前言\r\n第一章 开始\r\n${'小说正文内容。'.repeat(10_000)}\r\n第二章 继续\r\n结尾`,
  );
  const calls = [];
  const storage = {
    async openRead(fileId, { offset = 0, length = source.length - offset } = {}) {
      calls.push({ fileId, offset, length });
      const selected = source.subarray(offset, offset + length);
      let cursor = 0;
      return {
        fileId,
        size: source.length,
        offset,
        length,
        stream: new ReadableStream({
          pull(controller) {
            if (cursor >= selected.length) {
              controller.close();
              return;
            }
            const end = Math.min(selected.length, cursor + 4096);
            controller.enqueue(selected.slice(cursor, end));
            cursor = end;
          },
        }),
      };
    },
  };
  const file = {
    fileId: '1'.repeat(32),
    size: source.length,
  };
  const index = await indexPersistentNovel(storage, file);
  assert.equal(index.indexVersion, NOVEL_INDEX_VERSION);
  assert.equal(index.speechLanguage, 'zh');
  assert.equal(index.encoding, 'utf-8');
  assert.deepEqual(index.chapters.map(({ title }) => title), ['前言', '第一章 开始', '第二章 继续']);
  assert.ok(index.textBytes > 100_000);

  const window = await readNovelWindow(storage, file, index.encoding, 0, 12_288);
  assert.ok(window.bytes.length <= 12_288);
  assert.ok(window.sourceLength < source.length);
  assert.equal(window.final, false);
  assert.match(window.text, /^前言\n第一章 开始\n/u);
  assert.ok(calls.some(({ length }) => length === source.length));
  assert.equal(calls.some((call) => 'dataBase64' in call), false);
});

test('fills a forward-reading span across persistent window boundaries', async () => {
  const lines = Array.from(
    { length: 2000 },
    (_, index) => `line-${String(index).padStart(4, '0')} novel text`,
  );
  const source = new TextEncoder().encode(lines.join('\r\n'));
  const normalized = new TextEncoder().encode(lines.join('\n'));
  const storage = {
    async openRead(fileId, { offset = 0, length = source.length - offset } = {}) {
      const selected = source.subarray(offset, offset + length);
      return {
        fileId,
        size: source.length,
        offset,
        length,
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue(selected.slice());
            controller.close();
          },
        }),
      };
    },
  };
  const file = { fileId: '3'.repeat(32), size: source.length };
  const first = {
    ...(await readNovelWindow(storage, file, 'utf-8', 0, 1024)),
    byteOffset: 0,
  };
  const start = first.bytes.length - 160;
  const span = await readNovelWindowSpan(storage, file, 'utf-8', first, start, 1024);

  assert.ok(span.bytes.length > first.bytes.length - start);
  assert.ok(span.loadedWindows.length >= 1);
  assert.deepEqual(span.bytes, normalized.subarray(start, start + span.bytes.length));
  assert.equal(span.final, false);
});

test('indexes a very long source line with bounded streaming carry-over', async () => {
  const source = new TextEncoder().encode('A'.repeat(1024 * 1024 + 65_537));
  const storage = {
    async openRead(fileId, { offset = 0, length = source.length - offset } = {}) {
      let cursor = 0;
      const selected = source.subarray(offset, offset + length);
      return {
        fileId,
        size: source.length,
        offset,
        length,
        stream: new ReadableStream({
          pull(controller) {
            if (cursor === selected.length) return controller.close();
            const end = Math.min(selected.length, cursor + 8192);
            controller.enqueue(selected.slice(cursor, end));
            cursor = end;
          },
        }),
      };
    },
  };
  const index = await indexPersistentNovel(storage, {
    fileId: '2'.repeat(32),
    size: source.length,
  });
  assert.equal(index.textBytes, source.length);
  assert.deepEqual(index.chapters, [{ title: 'Full Text', generatedTitle: true, sourceOffset: 0, byteOffset: 0 }]);
});

test('restores metadata by stable fileId and deletes file state together', async () => {
  const fileId = 'a'.repeat(32);
  const file = {
    fileId,
    name: 'persistent-book.txt',
    size: 32 * 1024 * 1024,
    importedAt: '2026-09-03T00:00:00.000Z',
    extension: 'txt',
  };
  const files = new Map([[fileId, file]]);
  const state = new Map();
  const gm = {
    files: {
      list: async () => ({ files: [...files.values()] }),
      stat: async (id) => ({ file: files.get(id) }),
      pick: async () => ({ files: [file] }),
      openRead: async () => { throw new Error('not used'); },
      getUsage: async () => ({
        fileCount: files.size,
        totalBytes: [...files.values()].reduce((total, item) => total + item.size, 0),
        maxTotalBytes: 400 * 1024 * 1024,
      }),
      delete: async (id) => ({ deleted: files.delete(id) }),
    },
    storage: {
      get: async (key) => ({ value: state.get(key) ?? null }),
      set: async (key, value) => { state.set(key, structuredClone(value)); return { stored: true }; },
      remove: async (key) => ({ removed: state.delete(key) }),
    },
  };

  const firstRun = await new ReaderStorage(gm).open();
  const [initial] = await firstRun.listBooks();
  assert.equal(initial.fileId, fileId);
  assert.equal(initial.sourceBytes, 32 * 1024 * 1024);
  assert.equal(initial.readingMode, 'page');
  assert.equal(initial.pageIntervalSeconds, 10);
  const chapters = Array.from({ length: 1200 }, (_, index) => ({
    title: `Chapter ${index} ${'title'.repeat(8)}`,
    sourceOffset: index * 1000,
    byteOffset: index * 1200,
  }));
  await firstRun.putMetadata({
    ...initial,
    indexVersion: NOVEL_INDEX_VERSION,
    chapters,
    progressOffset: 12_345,
    readingMode: 'page',
    pageIntervalSeconds: 14,
    bookmarks: [{ offset: 12_345, sourceOffset: 10_000, windowOffset: 12_000 }],
  }, { writeIndex: true });

  const restarted = await new ReaderStorage(gm).open();
  const [restored] = await restarted.listBooks();
  assert.equal(restored.progressOffset, 12_345);
  assert.equal(restored.readingMode, 'page');
  assert.equal(restored.pageIntervalSeconds, 14);
  assert.equal('chapters' in restored, false);
  const restoredBook = await restarted.getBook(fileId);
  assert.deepEqual(restoredBook.meta.chapters, chapters);
  assert.deepEqual(restoredBook.meta.bookmarks, [
    { offset: 12_345, sourceOffset: 10_000, windowOffset: 12_000 },
  ]);
  assert.ok(state.size > 2);

  assert.equal(await restarted.deleteBook(fileId), true);
  assert.equal(files.size, 0);
  assert.equal(state.size, 0);
});

test('deletes one bookmark and persists the remaining reading metadata', async () => {
  const file = {
    fileId: 'f'.repeat(32),
    name: 'bookmarks.txt',
    size: 50_000,
    importedAt: '2026-09-15T00:00:00.000Z',
    extension: 'txt',
  };
  const state = new Map();
  const gm = {
    files: {},
    storage: {
      get: async (key) => ({ value: state.get(key) ?? null }),
      set: async (key, value) => { state.set(key, structuredClone(value)); return { stored: true }; },
      remove: async (key) => ({ removed: state.delete(key) }),
    },
  };
  const reader = new ReaderStorage(gm);
  const metadata = {
    ...createDefaultMetadata(file),
    progressOffset: 12_345,
    bookmarks: [
      { offset: 1_000, sourceOffset: 900, windowOffset: 800, savedAt: 1 },
      { offset: 12_345, sourceOffset: 12_000, windowOffset: 11_900, savedAt: 2 },
      { offset: 40_000, sourceOffset: 39_500, windowOffset: 39_000, savedAt: 3 },
    ],
  };
  await reader.putMetadata(metadata);

  const updated = await reader.deleteBookmark(metadata, 12_345);
  assert.notEqual(updated, metadata);
  assert.equal(updated.progressOffset, metadata.progressOffset);
  assert.deepEqual(updated.bookmarks.map((bookmark) => bookmark.offset), [1_000, 40_000]);
  assert.deepEqual(metadata.bookmarks.map((bookmark) => bookmark.offset), [1_000, 12_345, 40_000]);
  const restored = await reader.getMetadata(file.fileId, false);
  assert.deepEqual(restored.bookmarks, updated.bookmarks);

  assert.equal(await reader.deleteBookmark(updated, 12_345), updated);
  await assert.rejects(() => reader.deleteBookmark(updated, -1), /bookmark offset/u);
});

test('phone and glasses use the first visible chapter across page turns, scrolling and narration', async () => {
  const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
  const sent = [], headers = [];
  const context = {
    current: { textBytes: 400 }, currentSession: 7, currentOffset: 0, visibleEnd: undefined,
    decoder: new TextDecoder(),
    findCachedWindow: () => ({ byteOffset: 40, bytes: new TextEncoder().encode('a'.repeat(58) + '\n\n' + 'b'.repeat(300)) }),
    currentChapters: [0, 100, 200].map(byteOffset => ({ byteOffset, title: String(byteOffset) })),
    chapterIndexAt, encodeChapter, glassesChapterTitle: '', chapterSync: Promise.resolve(), READER_CHANNEL: 20050,
    gm: { plugin: { async sendMessage(channel, data) {
      assert.equal(channel, 20050);
      sent.push(new TextDecoder().decode(data.subarray(6)));
    } } },
    renderReader() { headers.push(context.chapterTitleAt(context.chapterDisplayOffset())); },
    scheduleSave() {}, setStatus(message) { assert.fail(message); },
  };
  runInNewContext(js.slice(js.indexOf('function applyReaderPosition('), js.indexOf('function clearImageWaiter(')) +
    js.slice(js.indexOf('function chapterLabel('), js.indexOf('function bookmarkLabel(')), context);
  const progress = decodeReaderEvent(Uint8Array.of(1, 2, 0, 0, 0, 7, 0, 0, 0, 42, 1, 0, 0, 0, 0, 100));
  assert.equal(progress.endOffset, 100);
  await context.applyReaderPosition(progress.offset, progress.endOffset, progress.playing);
  await context.applyReaderPosition(42, 101, true);
  assert.equal(context.currentOffset, 42);
  await context.applyReaderPosition(42, 250, false);
  assert.deepEqual(sent, ['0'], 'later chapters must not take over a mixed page');
  await context.applyReaderPosition(98, 180, true);
  assert.equal(context.currentOffset, 98, 'leading blank lines do not move the saved cursor');
  assert.equal(sent.at(-1), '100');
  await context.applyReaderPosition(100, 210, false);
  await context.applyReaderPosition(101, 200, false);
  await context.applyReaderPosition(200, 260, false);
  await context.applyReaderPosition(42, 100, false);
  await context.applyReaderPosition(101, undefined, false);
  assert.deepEqual(headers, ['0', '0', '0', '100', '100', '100', '200', '0', '100']);
  assert.deepEqual(sent, ['0', '100', '200', '0', '100']);
  await Promise.all([context.applyReaderPosition(200, 260, false), context.applyReaderPosition(42, 100, false)]);
  assert.equal(sent.at(-1), '0');
  assert.deepEqual([...encodeControl(7, readerControl.progressRange, 1)], [1, 3, 0, 0, 0, 7, 13, 0, 1]);
});

test('contents follows the reading position and shows one bookmark per marked chapter', async () => {
  const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
  const list = { children: [], replaceChildren() { this.children = []; }, append(row) { this.children.push(row); } };
  let centered, jumped;
  const context = {
    chapterIndexAt, currentChapters: [0, 100, 200].map(byteOffset => ({ byteOffset, title: String(byteOffset) })),
    currentOffset: 100, visibleEnd: undefined, narrationBusy: false, current: { bookmarks: [{ offset: 99 }, { offset: 100 }, { offset: 199 }] },
    dialogList: list, dialogTitle: {}, dialog: { showModal() { this.open = true; }, close() { this.open = false; } },
    openOnGlasses(offset) { jumped = offset; }, t: value => value,
    element: () => ({ cloneNode: () => 'bookmark' }),
    document: { createElement: () => ({
      icons: [], append(icon) { this.icons.push(icon); }, addEventListener(type, fn) { this[type] = fn; },
      setAttribute(key, value) { this[key] = value; }, removeAttribute(key) { delete this[key]; },
      scrollIntoView() { centered = this; },
    }) },
  };
  runInNewContext(js.slice(js.indexOf('function chapterLabel('), js.indexOf('importButton.addEventListener(')), context);
  context.showList('directory');
  const active = () => list.children.filter(row => row['aria-current'] === 'location').map(row => row.textContent);
  assert.deepEqual(active(), ['100']);
  assert.equal(centered, list.children[1]);
  assert.deepEqual(list.children.map(row => row.icons.length), [1, 1, 0]);
  assert.equal(list.children[1]['aria-label'], '100 · Bookmarked');
  context.narrationBusy = true;
  context.narrationOffset = 200;
  context.updateDirectoryPosition();
  assert.deepEqual(active(), ['200']);
  context.narrationBusy = false;
  context.currentOffset = 0;
  context.current.bookmarks = [{ offset: 220 }];
  list.scrollTop = 60;
  context.refreshBookmarks();
  assert.equal(list.scrollTop, 60);
  assert.deepEqual(active(), ['0']);
  assert.deepEqual(list.children.map(row => row.icons.length), [0, 0, 1]);
  list.children[2].click();
  assert.equal(jumped, 200);
  assert.equal(context.dialog.open, false);
});

test('bookmark dialog exposes a persisted per-bookmark delete action', async () => {
  const [plugin, css] = await Promise.all([
    readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8'),
    readFile(new URL('../../examples/novel-reader/style.css', import.meta.url), 'utf8'),
  ]);
  assert.match(plugin, /database\.deleteBookmark\(book, bookmark\.offset\)/u);
  assert.match(plugin, /deleteButton\.textContent = t\('Delete'\)/u);
  assert.match(plugin, /renderDialogList\('bookmark'\)/u);
  assert.match(css, /\.bookmark-row\s*\{/u);
  assert.match(css, /\.bookmark-delete\s*\{/u);
});

test('reuses an existing book and removes a repeated imported file', async () => {
  const existing = {
    fileId: 'd'.repeat(32),
    name: '回到明朝当王爷_月关.txt',
    size: 9_900_000,
    importedAt: '2026-09-01T00:00:00.000Z',
    extension: 'txt',
  };
  const repeated = {
    ...existing,
    fileId: 'e'.repeat(32),
    importedAt: '2026-09-10T00:00:00.000Z',
  };
  const files = new Map([[existing.fileId, existing]]);
  const deleted = [];
  const gm = {
    files: {
      list: async () => ({ files: [...files.values()] }),
      pick: async () => {
        files.set(repeated.fileId, repeated);
        return { files: [repeated] };
      },
      delete: async (fileId) => {
        deleted.push(fileId);
        return { deleted: files.delete(fileId) };
      },
    },
    storage: {},
  };

  const reader = await new ReaderStorage(gm).open();
  const picked = await reader.pickBook();
  assert.equal(picked.duplicate, true);
  assert.equal(picked.file.fileId, existing.fileId);
  assert.deepEqual(deleted, [repeated.fileId]);
  assert.deepEqual([...files.keys()], [existing.fileId]);
  assert.equal(reader.filesById.has(repeated.fileId), false);
});

function memoryFileStorage(source) {
  return {
    async openRead(fileId, { offset = 0, length = source.length - offset } = {}) {
      const selected = source.subarray(offset, offset + length);
      return {
        fileId,
        size: source.length,
        offset,
        length,
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue(selected.slice());
            controller.close();
          },
        }),
      };
    },
  };
}

function createStoredZip(files) {
  const encoder = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, bytes] of files) {
    const encodedName = encoder.encode(name);
    const local = new Uint8Array(30 + encodedName.length + bytes.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint32(18, bytes.length, true);
    localView.setUint32(22, bytes.length, true);
    localView.setUint16(26, encodedName.length, true);
    local.set(encodedName, 30);
    local.set(bytes, 30 + encodedName.length);
    locals.push(local);

    const central = new Uint8Array(46 + encodedName.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint32(20, bytes.length, true);
    centralView.setUint32(24, bytes.length, true);
    centralView.setUint16(28, encodedName.length, true);
    centralView.setUint32(42, offset, true);
    central.set(encodedName, 46);
    centrals.push(central);
    offset += local.length;
  }
  const directorySize = centrals.reduce((total, item) => total + item.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, files.size, true);
  eocdView.setUint16(10, files.size, true);
  eocdView.setUint32(12, directorySize, true);
  eocdView.setUint32(16, offset, true);
  const output = new Uint8Array(offset + directorySize + eocd.length);
  let cursor = 0;
  for (const part of [...locals, ...centrals, eocd]) {
    output.set(part, cursor);
    cursor += part.length;
  }
  return output;
}

test('reacquires a short-lived Host file ticket after a transient HTTP 404', async () => {
  const fileId = 'b'.repeat(32);
  let attempts = 0;
  const expected = { fileId, size: 8, offset: 0, length: 8, stream: {} };
  const gm = {
    files: {
      openRead: async () => {
        attempts += 1;
        if (attempts < 3) {
          throw Object.assign(new Error('Host file stream failed: HTTP 404'), {
            code: 'INTERNAL_ERROR',
          });
        }
        return expected;
      },
    },
    storage: {},
  };

  const reader = new ReaderStorage(gm);
  assert.equal(await reader.openRead(fileId, { offset: 0, length: 8 }), expected);
  assert.equal(attempts, 3);
});

test('does not retry permanent Host file errors', async () => {
  const fileId = 'c'.repeat(32);
  let attempts = 0;
  const expected = Object.assign(new Error('File does not exist'), { code: 'FILE_NOT_FOUND' });
  const gm = {
    files: {
      openRead: async () => {
        attempts += 1;
        throw expected;
      },
    },
    storage: {},
  };

  const reader = new ReaderStorage(gm);
  await assert.rejects(() => reader.openRead(fileId), (error) => error === expected);
  assert.equal(attempts, 1);
});
