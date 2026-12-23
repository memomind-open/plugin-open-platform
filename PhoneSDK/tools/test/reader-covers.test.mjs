import assert from 'node:assert/strict';
import test from 'node:test';
import { createShelfCovers } from '../../examples/novel-reader/reader-covers.js';

test('a slow import and a cancelled read never block previously decoded covers', async t => {
  const original = globalThis.Image;
  globalThis.Image = class { async decode() {} };
  t.after(() => {
    if (original) globalThis.Image = original;
    else delete globalThis.Image;
  });
  const list = {}, library = { hidden: false };
  const reads = [];
  let release, pending;
  const covers = createShelfCovers(library, list, async (_, book, signal) => {
    reads.push(book.fileId);
    if (book.fileId === 'slow') {
      pending = signal;
      return new Promise(resolve => { release = resolve; });
    }
    return book.fileId;
  });
  t.after(() => covers.stop());
  function render(...ids) {
    const cells = ids.map(() => ({
      isConnected: true,
      querySelector() { return this.image; },
      append(image) { this.image = image; image.parentNode = this; },
    }));
    list.children = cells.map(cell => ({ querySelector: () => cell }));
    covers.show({}, ids.map(fileId => ({ fileId, format: 'epub' })));
    return cells;
  }
  const first = render('A', 'B');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(first.map(cell => cell.image.src), ['A', 'B']);
  const reordered = render('slow', 'B', 'A');
  assert.equal(reordered[1].image, first[1].image);
  assert.equal(reordered[2].image, first[0].image);
  library.hidden = true;
  covers.stop();
  assert.equal(pending.aborted, true);
  library.hidden = false;
  const latest = render('C', 'A', 'B');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(latest.map(cell => cell.image.src), ['C', 'A', 'B']);
  release('late');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reordered[0].image, undefined);
  assert.deepEqual(reads, ['A', 'B', 'slow', 'C']);
});
