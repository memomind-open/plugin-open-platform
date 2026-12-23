import { PROTOCOL_VERSION } from './reader-protocol.js';

// gm.novel-reader 1.14. Separate from full-screen, stop-and-wait reading images.
// Six ordered parts fit in the same message budget as an ordinary 24-row tile.
const WIDTH = 384, HEIGHT = 224, PARTS = 6;
const PART_BYTES = WIDTH * HEIGHT / 2 / PARTS;
const SHOW = PARTS, CANCEL = PARTS + 1;

function packet(session, token, part, pixels) {
  const data = new Uint8Array(11 + (pixels?.length ?? 0));
  const view = new DataView(data.buffer);
  data[0] = PROTOCOL_VERSION;
  data[1] = 14;
  view.setUint32(2, session);
  view.setUint32(6, token);
  data[10] = part;
  if (pixels) data.set(pixels, 11);
  return data;
}

// Preload while the preceding text is audible. At its end, only the glasses
// can advance the queue normally: ACK the notice, then release after 5 s.
// All waits have a deadline, including when a device goes away mid-transfer.
export function createNarrationSlides({ session, enabled, prepare, send, newToken, timers = globalThis }) {
  let job, skippedOffset;
  function finish(target, abort = false) {
    if (!target || job !== target) return;
    job = undefined;
    timers.clearTimeout(target.timer);
    target.resolve();
    if (abort) {
      skippedOffset = target.offset;
      if (target.part >= 0) void transmit(target, CANCEL);
    }
  }
  function deadline(target, ms) {
    timers.clearTimeout(target.timer);
    target.timer = timers.setTimeout(() => finish(target, true), ms);
  }
  async function transmit(target, part) {
    try {
      target.part = part;
      const pixels = part < PARTS ? target.frame.subarray(part * PART_BYTES, (part + 1) * PART_BYTES) : undefined;
      const result = await send(packet(session, target.token, part, pixels));
      if (result?.sent === false) finish(target, true);
    } catch { finish(target, true); }
  }
  function show(target) {
    if (!target.due || !target.ready || target.part === SHOW) return;
    if (!enabled()) { finish(target, true); return; }
    deadline(target, 3000);
    void transmit(target, SHOW);
  }
  async function preload(image) {
    if (!enabled() || job?.offset === image.offset || skippedOffset === image.offset) return;
    finish(job, true);
    const target = job = { offset: image.offset, token: newToken(), part: -1 };
    target.done = new Promise(resolve => { target.resolve = resolve; });
    deadline(target, 30000);
    try {
      const frame = await prepare(image.imageId, WIDTH, HEIGHT);
      if (job !== target) return;
      if (!enabled() || frame.length !== PART_BYTES * PARTS) { finish(target, true); return; }
      target.frame = frame;
      void transmit(target, 0);
    } catch { finish(target, true); }
  }
  function accept(event) {
    const target = job;
    if (!target || event.session !== session || event.token !== target.token) return;
    if (event.part === CANCEL) { skippedOffset = target.offset; finish(target); return; }
    if (event.part !== target.part || !enabled()) return;
    if (event.part === SHOW) {
      deadline(target, 7000);
    } else if (event.part === PARTS - 1) {
      target.ready = true;
      target.frame = undefined;
      timers.clearTimeout(target.timer);
      show(target);
    } else void transmit(target, event.part + 1);
  }
  function present(image) {
    if (!enabled()) { finish(job, true); return; }
    void preload(image);
    const target = job;
    if (!target || target.offset !== image.offset) return;
    target.due = true;
    deadline(target, 3000);
    show(target);
    return target.done;
  }
  return { enabled, preload, present, accept, cancel: () => finish(job, true) };
}
