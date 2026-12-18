import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassesDirectory } from '../../examples/novel-reader/reader-directory.js';
import { createNarrator } from '../../examples/novel-reader/reader-narration.js';
import { decodeReaderEvent, directoryOp as op } from '../../examples/novel-reader/reader-protocol.js';

function setup(state = 'playing') {
  const packets = [], jumps = [], errors = [];
  const narrator = {
    state, get active() { return this.state === 'playing' || this.state === 'paused'; },
    pause() { this.state = 'paused'; }, resume() { this.state = 'playing'; },
  };
  const book = {
    session: 7, narrator, spokenOffset: 130, bookmarks: [{ offset: 141 }],
    chapters: Array.from({ length: 31 }, (_, i) => ({ byteOffset: 10*i, title: '章节'.repeat(24) })),
  };
  let expire;
  const api = {
    snapshot: () => book, newSession: () => 8, label: c => c.title, canResume: () => true,
    send: data => packets.push(data), commit: data => jumps.push(data), onError: error => errors.push(error),
    load: async c => ({ byteOffset: c.byteOffset, bytes: Uint8Array.of(65,66), final: true }),
    clock: { setTimeout(fn) { expire = fn; }, clearTimeout() { expire = undefined; } },
  };
  const directory = createGlassesDirectory(api);
  const event = (action, value = 0, token = 1) => directory.handle(decodeReaderEvent(
    Uint8Array.of(1,10,0,0,0,7,action,0,0,0,token,0,0,0,value)));
  return { directory, event, book, narrator, packets, jumps, errors, expire: () => expire() };
}

test('directory uses spoken chapter, clips UTF-8, pages by index and marks bookmarks without seeking', async () => {
  const f = setup();
  await f.event(op.open, 22);
  assert.equal(f.narrator.state, 'paused');
  const p = f.packets[0];
  assert.deepEqual([...p.slice(0,23)], [1,12,0,0,0,7,0,0,0,1,0,0,0,31,0,0,0,13,0,0,0,6,15]);
  assert.equal(p[23 + 8*98], 1);
  assert.equal(p[24], 96);
  assert.equal(new TextDecoder('utf-8', { fatal: true }).decode(p.slice(25,121)), '章节'.repeat(16));
  await f.event(op.page, 30);
  assert.equal(f.packets[1][21], 16);
  await f.event(op.cancel);
  assert.equal(f.narrator.state, 'playing');
  await f.event(op.open);
  assert.equal(f.directory.active, false);
  assert.deepEqual(f.jumps, []);
});

test('only a matching first device response commits the requested chapter and prior speech mode', async () => {
  for (const [state, mode] of [['playing',1], ['paused',2], ['idle',0]]) {
    const f = setup(state);
    await f.event(op.open, 21);
    assert.equal(f.packets[0][17], mode ? 13 : 2);
    await f.event(op.select, 19, 2);
    await f.event(op.select, 31);
    assert.equal(f.packets.length, 1);
    await f.event(op.select, 14);
    await f.event(op.select, 15);
    assert.equal(f.packets.length, 2);
    assert.deepEqual([...f.packets[1]], [1,13,0,0,0,7,0,0,0,1,mode,1,2,0,0,0,8,0,0,0,140,1,65,66]);
    f.directory.accept({ session: 7, type: 'progress' });
    assert.equal(f.jumps.length, 0);
    f.directory.accept({ session: 8, type: 'progress' });
    f.directory.accept({ session: 8, type: 'progress' });
    assert.equal(f.jumps.length, 1);
    assert.equal(f.jumps[0].speech, mode);
    assert.equal(f.jumps[0].window.byteOffset, 140);
    assert.equal(f.directory.active, false);
  }
});

test('cancel, timeout, disconnect and manual stop never resume a previously paused or stopped reader', async () => {
  for (const state of ['playing','paused','idle']) {
    const f = setup(state);
    await f.event(op.open);
    await f.event(op.keepAlive);
    f.expire();
    assert.equal(f.narrator.state, state);
    await f.event(op.open, 2, 2);
    f.narrator.state = 'idle';
    await f.event(op.cancel, 0, 2);
    assert.equal(f.narrator.state, 'idle');
  }
  const f = setup();
  await f.event(op.open);
  const work = f.event(op.select, 13);
  f.directory.close();
  await work;
  assert.equal(f.narrator.state, 'paused');
  assert.equal(f.packets.length, 1);
  assert.equal(f.jumps.length, 0);
});

test('invalid operations, zero tokens and truncated directory events fail decoding', () => {
  const p = Uint8Array.of(1,10,0,0,0,7,1,0,0,0,1,0,0,0,0);
  for (let n = 0; n < 15; ++n) assert.throws(() => decodeReaderEvent(p.subarray(0,n)));
  for (const i of [5,6,10]) assert.throws(() => decodeReaderEvent(p.with(i, 0)));
  assert.throws(() => decodeReaderEvent(p.with(6, 6)));
});

test('a chapter selected while paused queues no text or online speech until Continue', () => {
  let reads = 0, speaks = 0;
  const n = createNarrator({ SpeechSynthesisUtterance: class {}, setTimeout, clearTimeout,
    speechSynthesis: { speak() { ++speaks; }, cancel() {}, getVoices: () => [] } });
  n.start({ next() { ++reads; return { text: 'abc', offset: 10, endOffset: 13 }; } }, 10, true);
  assert.equal(n.state, 'paused');
  assert.equal(reads + speaks, 0);
  n.resume();
  assert.equal(reads, 1);
  assert.equal(speaks, 1);
  n.dispose();
});
