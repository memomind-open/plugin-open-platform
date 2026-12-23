export const READER_CHANNEL = 0x4e52;
export const READER_EVENT_CHANNEL = 0x4e53;
export const PROTOCOL_VERSION = 1;
export const directoryOp = Object.freeze({ open: 1, page: 2, select: 3, cancel: 4, keepAlive: 5 });
const MAX_CHAPTER_TITLE_BYTES = 320;

export const readerControl = Object.freeze({
  play: 1,
  pause: 2,
  lineUp: 3,
  lineDown: 4,
  pageUp: 5,
  pageDown: 6,
  setFont: 7,
  setSpeed: 8,
  setMode: 9,
  setPageInterval: 10,
  narrationState: 11,
  displayVisible: 12,
  progressRange: 13,
});

export const readerMode = Object.freeze({
  scroll: 0,
  page: 1,
});

export const readerAction = Object.freeze({
  previousChapter: 1,
  nextChapter: 2,
  bookmark: 3,
  toggleNarration: 4,
  exit: 5,
});

export function encodeOpen({
  session,
  totalBytes,
  offset,
  fontMode,
  speed,
  mode = readerMode.scroll,
  pageIntervalSeconds = 10,
}) {
  const data = new Uint8Array(18);
  const view = new DataView(data.buffer);
  data[0] = PROTOCOL_VERSION;
  data[1] = 1;
  view.setUint32(2, session);
  view.setUint32(6, totalBytes);
  view.setUint32(10, offset);
  data[14] = fontMode === 1 ? 1 : 0;
  data[15] = Math.max(2, Math.min(30, Math.round(speed)));
  data[16] = mode === readerMode.page ? readerMode.page : readerMode.scroll;
  data[17] = Math.max(4, Math.min(20, Math.round(pageIntervalSeconds)));
  return data;
}

export function encodeWindow({ session, offset, final, bytes }) {
  const data = new Uint8Array(11 + bytes.length);
  const view = new DataView(data.buffer);
  data[0] = PROTOCOL_VERSION;
  data[1] = 2;
  view.setUint32(2, session);
  view.setUint32(6, offset);
  data[10] = final ? 1 : 0;
  data.set(bytes, 11);
  return data;
}

export function encodeControl(session, control, value = 0) {
  const data = new Uint8Array(9);
  const view = new DataView(data.buffer);
  data[0] = PROTOCOL_VERSION;
  data[1] = 3;
  view.setUint32(2, session);
  data[6] = control;
  view.setUint16(7, value);
  return data;
}

export function encodeChapter(session, title) {
  const encoded = new TextEncoder().encode(String(title ?? ''));
  let length = Math.min(encoded.length, MAX_CHAPTER_TITLE_BYTES);
  while (length > 0 && length < encoded.length && (encoded[length] & 0xc0) === 0x80) {
    length -= 1;
  }
  const data = new Uint8Array(6 + length);
  const view = new DataView(data.buffer);
  data[0] = PROTOCOL_VERSION;
  data[1] = 5;
  view.setUint32(2, session);
  data.set(encoded.subarray(0, length), 6);
  return data;
}

// Directory messages use a per-opening token in addition to the book session.
export function encodeDirectory({ session, token, active, center, chapters, marked, label }) {
  const total = chapters.length;
  if (![session, token, total].every(v => Number.isInteger(v) && v > 0 && v <= 0xffffffff) ||
      ![active, center].every(v => Number.isInteger(v) && v >= 0 && v < total))
    throw new RangeError('Invalid directory range');
  const count = Math.min(total, 15);
  const first = Math.max(0, Math.min(total - count, center - 7));
  const data = new Uint8Array(23 + count * 98);
  const view = new DataView(data.buffer);
  data.set([PROTOCOL_VERSION, 12]);
  view.setUint32(2, session);
  view.setUint32(6, token);
  view.setUint32(10, total);
  view.setUint32(14, active);
  view.setUint32(18, first);
  data[22] = count;
  let at = 23;
  const encoder = new TextEncoder();
  for (let i = first; i < first + count; ++i) {
    const text = label(chapters[i]).replace(/[\x00-\x1f]+/gu, ' ').trim() || String(i + 1);
    const bytes = encoder.encode(text.slice(0, 96));
    let n = Math.min(96, bytes.length);
    while (n < bytes.length && (bytes[n] & 0xc0) === 0x80) --n;
    data[at++] = marked.has(i) ? 1 : 0;
    data[at++] = n;
    data.set(bytes.subarray(0, n), at);
    at += n;
  }
  return data.slice(0, at);
}

// Commit the new session only together with its first text window.
export function encodeDirectoryJump({ session, token, nextSession, speech, window }) {
  if (![session, token, nextSession].every(v => Number.isInteger(v) && v > 0 && v <= 0xffffffff) ||
      session === nextSession || ![0, 1, 2].includes(speech) || !window.bytes.length || window.bytes.length > 12288)
    throw new RangeError('Invalid directory jump');
  const data = new Uint8Array(22 + window.bytes.length);
  const view = new DataView(data.buffer);
  data.set([PROTOCOL_VERSION, 13]);
  view.setUint32(2, session);
  view.setUint32(6, token);
  data[10] = speech;
  data.set(encodeWindow({ session: nextSession, offset: window.byteOffset, final: window.final, bytes: window.bytes }), 11);
  return data;
}

export function encodeImageBegin({ session, imageId, width, height, tileCount }) {
  const data = new Uint8Array(16);
  const view = new DataView(data.buffer);
  data[0] = PROTOCOL_VERSION;
  data[1] = 6;
  view.setUint32(2, session);
  view.setUint32(6, imageId);
  view.setUint16(10, width);
  view.setUint16(12, height);
  view.setUint16(14, tileCount);
  return data;
}

export function encodeImageTile({ session, imageId, tileIndex, y, height, stride, final, bytes }) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== height * stride) {
    throw new TypeError('Image tile bytes do not match its geometry');
  }
  const data = new Uint8Array(19 + bytes.length);
  const view = new DataView(data.buffer);
  data[0] = PROTOCOL_VERSION;
  data[1] = 7;
  view.setUint32(2, session);
  view.setUint32(6, imageId);
  view.setUint16(10, tileIndex);
  view.setUint16(12, y);
  view.setUint16(14, height);
  view.setUint16(16, stride);
  data[18] = final ? 1 : 0;
  data.set(bytes, 19);
  return data;
}

export function encodeFollow(session, requestId, offset, preview = false) {
  const data = new Uint8Array(14);
  const view = new DataView(data.buffer);
  data[0] = PROTOCOL_VERSION; data[1] = preview ? 9 : 8;
  view.setUint32(2, session); view.setUint32(6, requestId); view.setUint32(10, offset);
  return data;
}

export function encodePageTurn(session, requestId, direction) {
  if (direction !== readerControl.pageUp && direction !== readerControl.pageDown)
    throw new RangeError('Invalid page direction');
  const data = new Uint8Array(11);
  const view = new DataView(data.buffer);
  data[0] = PROTOCOL_VERSION; data[1] = 15;
  view.setUint32(2, session); view.setUint32(6, requestId);
  data[10] = direction;
  return data;
}

export function encodeClose(session) {
  const data = new Uint8Array(6);
  const view = new DataView(data.buffer);
  data[0] = PROTOCOL_VERSION;
  data[1] = 4;
  view.setUint32(2, session);
  return data;
}

// Command 10: UTF-8 book byte offsets; zero/zero clears both page selections.
export function encodeHighlight(session, range) {
  const start = range?.start ?? 0, end = range?.end ?? 0;
  if (![session,start,end].every(Number.isInteger) || session < 1 || session > 0xffffffff ||
      start < 0 || end < 0 || end > 0xffffffff || ((start || end) && start >= end))
    throw new RangeError('Invalid narration highlight');
  const data = new Uint8Array(14), view = new DataView(data.buffer);
  data[0] = PROTOCOL_VERSION; data[1] = 10;
  view.setUint32(2,session); view.setUint32(6,start); view.setUint32(10,end);
  return data;
}

// This token identifies a connection, not a book: the first guide depends on it.
export function encodeLocaleRequest(token) {
  if (!Number.isInteger(token) || token < 1 || token > 0xffffffff)
    throw new RangeError('Invalid locale token');
  const data = Uint8Array.of(PROTOCOL_VERSION, 11, 0, 0, 0, 0);
  new DataView(data.buffer).setUint32(2, token);
  return data;
}

export function decodeReaderEvent(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 6 || bytes[0] !== PROTOCOL_VERSION) {
    throw new Error('Invalid novel reader event');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const event = bytes[1];
  const session = view.getUint32(2);
  if (event === 11 && bytes.length === 11 && session && view.getUint32(6) && bytes[10] <= 7) {
    return { type: 'slide', session, token: view.getUint32(6), part: bytes[10] };
  }
  if (event === 10 && bytes.length === 15 && session && view.getUint32(7) &&
      Object.values(directoryOp).includes(bytes[6])) {
    return { type: 'directory', session, op: bytes[6], token: view.getUint32(7), value: view.getUint32(11) };
  }
  if (event === 9 && bytes.length === 7 && session !== 0 && bytes[6] <= 2) {
    return { type: 'locale', token: session, language: [undefined, 'zh-CN', 'en'][bytes[6]] };
  }
  if (event === 8 && bytes.length === 7 && session !== 0 && bytes[6] <= 1) {
    return { type: 'callUi', session, active: bytes[6] === 1 };
  }
  if ((event === 6 || event === 7) && bytes.length === 18) {
    return { type: event === 7 ? 'pagePreview' : 'followReady', session, requestId: view.getUint32(6),
      offset: view.getUint32(10), endOffset: view.getUint32(14) };
  }
  if (event === 1 && bytes.length === 12) {
    return { type: 'needWindow', session, offset: view.getUint32(6), maxBytes: view.getUint16(10) };
  }
  if (event === 2 && (bytes.length === 12 || bytes.length === 16)) {
    return {
      type: 'progress', session, offset: view.getUint32(6),
      playing: bytes[10] !== 0, fontMode: bytes[11],
      ...(bytes.length === 16 ? { endOffset: view.getUint32(12) } : {}),
    };
  }
  if (event === 3 && bytes.length === 11) {
    return { type: 'action', session, action: bytes[6], offset: view.getUint32(7) };
  }
  if (event === 4 && bytes.length === 14) {
    return {
      type: 'needImage', session, imageId: view.getUint32(6),
      width: view.getUint16(10), height: view.getUint16(12),
    };
  }
  if (event === 5 && bytes.length === 14) {
    return {
      type: 'imageStatus', session, imageId: view.getUint32(6),
      tileIndex: view.getUint16(10), status: bytes[12], complete: bytes[13] !== 0,
    };
  }
  throw new Error('Unsupported novel reader event');
}
