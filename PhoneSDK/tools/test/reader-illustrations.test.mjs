import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createAudioFollower } from '../../examples/novel-reader/reader-continuous.js';
import { imageMarker, imageMarkerAt } from '../../examples/novel-reader/reader-epub.js';
import { encodeImageBegin, encodeImageTile } from '../../examples/novel-reader/reader-protocol.js';

const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
const block = (from, to) => js.slice(js.indexOf(from), js.indexOf(to, js.indexOf(from)));
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
  const sent = [], errors = [];
  const context = {
    current: { format: 'epub', readingMode: 'page', textBytes: 100 }, currentSession: 7, voiceDisposed: false,
    currentFile: {}, database: {}, autoStartSession: 0, readyNarrationSession: 0,
    audioPromptDecision: 'enabled', narrator: { active: false }, narrationBusy: false,
    imageGeneration: 0, imageTransfer: Promise.resolve(), imageStatusWaiter: undefined,
    openingImage: undefined, IMAGE_TILE_ROWS: 24, IMAGE_ACK_TIMEOUT_MS: 6000,
    glassesDirectory: { accept() {}, active: false },
    READER_CHANNEL: 20050, READER_EVENT_CHANNEL: 20051, decodeReaderEvent: data => data,
    encodeImageBegin, encodeImageTile, imageMarkerAt, setTimeout, clearTimeout,
    setStatus(message, error) { if (error) errors.push(message); },
    readEpubImage: async () => ({ alt: 'test' }), renderGray4Frame: async () => new Uint8Array(48),
    gm: { plugin: { async sendMessage(channel, data) { sent.push(data[1]); } } },
    phonePreview: { classList: { toggle() {} } }, follow: { cancel() {} }, callRecovery: { cancel() {} },
    updateNarrationHighlight() {}, updateDirectoryPosition() {}, syncNarrationState() {}, t: text => text,
    element: () => ({ classList: { toggle() {} }, setAttribute() {} }), speechAllowed: true,
    renderReader() {}, scheduleSave() {}, syncChapter() {}, tryAutoNarration() {},
  };
  runInNewContext([
    block('function reportNarration(', 'let narrator ='),
    block('function findCachedWindow(', 'function cursorAt('),
    block('function queueImageTransfer(', 'async function renderGray4Frame('),
    block('async function handleReaderEvent(', 'async function sendControl('),
  ].join('\n'), context);
  const event = data => context.handleReaderEvent({ channel: 20051, data: { session: 7, imageId: 1, ...data } });
  const request = () => event({ type: 'needImage', width: 2, height: 48 });
  const ack = tileIndex => event({ type: 'imageStatus', tileIndex, status: 0 });
  function state(value) {
    context.narrator.active = value === 'playing' || value === 'paused';
    context.reportNarration({ state: value, message: '', offset: 0 });
  }
  return { context, sent, errors, request, ack, state, event };
}

test('starting narration cancels pending tiles and queued images; stop permits a fresh frame', async () => {
  const f = fixture();
  await f.request(); await f.request(); await tick();
  assert.deepEqual(f.sent, [6, 7]);
  f.state('playing');
  await f.request(); await f.ack(0);
  f.state('paused');
  await f.request();
  f.state('idle');
  await f.context.imageTransfer;
  assert.deepEqual(f.sent, [6, 7]);
  assert.equal(f.context.imageStatusWaiter, undefined);
  await f.request(); await tick();
  await f.ack(0); await tick();
  await f.ack(1); await f.context.imageTransfer;
  assert.deepEqual(f.sent, [6, 7, 6, 7, 7]);
  assert.deepEqual(f.errors, []);
});

test('an interrupted decode cannot send an old image even after an immediate stop', async () => {
  const f = fixture();
  let finish;
  f.context.renderGray4Frame = () => new Promise(resolve => { finish = resolve; });
  await f.request(); await tick();
  f.state('playing'); f.state('idle');
  finish(new Uint8Array(48));
  await f.context.imageTransfer;
  assert.deepEqual(f.sent, []);
  assert.deepEqual(f.errors, []);
});

test('opening cover waits for auto-start and is released if playback cannot start', async () => {
  for (const starts of [true, false]) {
    const f = fixture();
    f.context.autoStartSession = 7;
    f.context.tryAutoNarration = () => { if (starts) f.state('playing'); };
    await f.request(); await tick();
    assert.deepEqual(f.sent, []);
    await f.event({ type: 'progress', offset: 0, playing: false }); await tick();
    assert.deepEqual(f.sent, starts ? [] : [6, 7]);
    f.context.cancelImageTransfers();
    await f.context.imageTransfer;
  }
});

test('follow skips consecutive EPUB illustrations and opens on the first text after a cover', async () => {
  const { context } = fixture();
  const bytes = new TextEncoder().encode(imageMarker(1) + 'abc' + imageMarker(2) + imageMarker(3) + 'xyz');
  context.current.textBytes = bytes.length;
  context.windowCache = [{ bytes, byteOffset: 0, final: true }];
  const pages = [], errors = [];
  const follower = createAudioFollower(async offset => {
    pages.push(offset);
    return { offset, endOffset: offset + 3 };
  }, () => true, err => errors.push(err), context.nextNarrationOffset);
  await follower.initialize(0);
  follower.update(36); await tick(); // Separator before the next spoken word.
  assert.deepEqual(pages, [17]);
  follower.update(54); await tick();
  assert.deepEqual(pages, [17, 54]);
  assert.deepEqual(errors, []);
});
