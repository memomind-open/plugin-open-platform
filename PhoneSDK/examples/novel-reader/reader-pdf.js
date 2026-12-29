import { trimWindowEnd } from './reader-core.js';
import { createBookLanguageDetector } from './reader-language.js';

export const PDF_INDEX_VERSION = 1;
const MAX_FILE_BYTES = 128 * 1024 * 1024;
const MAX_PAGE_BYTES = 512 * 1024;
const MAX_TEXT_BYTES = 16 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
let active;
let pdfModule;

async function engine() {
  pdfModule ??= import('./vendor/pdfjs/pdf.js').then(pdf => {
    pdf.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.js', import.meta.url).href;
    return pdf;
  });
  return pdfModule;
}

const pdfOptions = {
  isEvalSupported: false, useWasm: false, disableFontFace: true, useSystemFonts: true,
  cMapUrl: new URL('./vendor/pdfjs/cmaps/', import.meta.url).href,
  cMapPacked: true, stopAtErrors: true,
};

// Shelf rendering must never replace the active document used for narration.
// Ask the host for the ranges needed by page one, not the entire PDF.
export async function renderPdfCover(storage, file, canvas, signal) {
  if (!Number.isSafeInteger(file.size) || file.size < 5 || file.size > MAX_FILE_BYTES) return false;
  const pdf = await engine();
  const chunkSize = 256 * 1024;
  const first = await readPdfRange(storage, file, 0, Math.min(file.size, chunkSize));
  if (signal.aborted || decoder.decode(first.subarray(0, 5)) !== '%PDF-') return false;
  const range = new pdf.PDFDataRangeTransport(file.size, first, true);
  let fail;
  const failed = new Promise((_, reject) => { fail = reject; });
  const cancel = () => fail(new Error('Cover cancelled'));
  signal.addEventListener('abort', cancel, { once: true });
  range.requestDataRange = (begin, end) => {
    readPdfRange(storage, file, begin, end - begin)
      .then(bytes => { if (!signal.aborted) range.onDataRange(begin, bytes); }).catch(fail);
  };
  const task = pdf.getDocument({ ...pdfOptions, range, rangeChunkSize: chunkSize,
    disableAutoFetch: true, disableStream: true, maxImageSize: 24 * 1024 * 1024 });
  try {
    const doc = await Promise.race([task.promise, failed]);
    const page = await Promise.race([doc.getPage(1), failed]);
    const { width, height } = page.getViewport({ scale: 1 });
    // PDF has no universal cover flag. Ignore a plain body-text page unless
    // it contains a title-sized line, a drawing, or an embedded image.
    const { fnArray } = await Promise.race([page.getOperatorList(), failed]);
    const graphics = new Set([pdf.OPS.constructPath, pdf.OPS.shadingFill, pdf.OPS.paintImageXObject,
      pdf.OPS.paintInlineImageXObject, pdf.OPS.paintImageMaskXObject]);
    if (!fnArray.some(op => graphics.has(op))) {
      const { items } = await Promise.race([page.getTextContent(), failed]);
      if (!items.some(item => item.str?.trim() && item.height >= Math.min(width, height) * 0.035)) return false;
    }
    const viewport = page.getViewport({ scale: Math.min(canvas.width / width, canvas.height / height) });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const render = page.render({ canvas, viewport, canvasContext: canvas.getContext('2d') });
    await Promise.race([render.promise, failed]);
    return true;
  } finally {
    signal.removeEventListener('abort', cancel);
    await task.destroy().catch(() => {});
  }
}

// Retain one parsed document and four extracted pages, not a book-sized text copy.
async function documentFor(storage, file) {
  if (active?.storage === storage && active.fileId === file.fileId && active.size === file.size) {
    return active.promise;
  }
  await closePdfReader();
  active = createDocumentEntry(storage, file);
  return active.promise;
}

function createDocumentEntry(storage, file) {
  const entry = { storage, fileId: file.fileId, size: file.size, pages: new Map() };
  entry.promise = (async () => {
    if (!Number.isSafeInteger(file.size) || file.size < 5 || file.size > MAX_FILE_BYTES) {
      throw new Error('PDF must be no larger than 128 MiB');
    }
    const data = await readPdfRange(storage, file, 0, file.size);
    if (decoder.decode(data.subarray(0, 5)) !== '%PDF-') throw new Error('The selected file is not a valid PDF');
    const pdf = await engine();
    entry.task = pdf.getDocument({ ...pdfOptions, data });
    entry.doc = await entry.task.promise;
    if (entry.doc.numPages > 10000) throw new Error('PDF exceeds the 10000-page limit');
    return entry;
  })().catch(async error => {
    if (active === entry) active = undefined;
    await entry.task?.destroy().catch(() => {});
    if (error.name === 'PasswordException') throw new Error('Password-protected PDF files are not supported');
    throw error;
  });
  return entry;
}

export async function closePdfReader(fileId) {
  if (!active || (fileId && active.fileId !== fileId)) return;
  const previous = active;
  active = undefined;
  // Wait for an outstanding file read too, so it cannot leak a late-created task.
  await previous.promise?.catch(() => {});
  await previous.task?.destroy().catch(() => {});
  previous.pages.clear();
}

export function pdfText(items) {
  const lines = [];
  let line = '', lastY, lastEnd;
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const y = item.transform?.[5];
    if (line && Number.isFinite(y) && Number.isFinite(lastY) && Math.abs(y - lastY) > 2) {
      lines.push(line.trim()); line = ''; lastEnd = undefined;
    }
    // Do not insert gaps between separately positioned letters/Chinese glyphs.
    const x = item.transform?.[4];
    const separated = Number.isFinite(x) && Number.isFinite(lastEnd) &&
      x - lastEnd > Math.max(1, Math.abs(item.transform?.[0] || 0) * 0.12);
    if (line && /[\p{L}\p{N}]$/u.test(line) && /^[A-Za-z0-9]/u.test(item.str) &&
        separated && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(line)) line += ' ';
    line += item.str.replace(/\x00/g, '');
    if (Number.isFinite(y)) lastY = y;
    lastEnd = Number.isFinite(x) && Number.isFinite(item.width) ? x + item.width : undefined;
    if (item.hasEOL) { lines.push(line.trim()); line = ''; lastY = lastEnd = undefined; }
  }
  if (line) lines.push(line.trim());
  const text = lines.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return text ? text + '\n\n' : '';
}

async function pageBytes(entry, pageNumber) {
  if (entry.pages.has(pageNumber)) return entry.pages.get(pageNumber);
  const page = await entry.doc.getPage(pageNumber);
  try {
    const content = await page.getTextContent();
    const bytes = encoder.encode(pdfText(content.items));
    if (bytes.length > MAX_PAGE_BYTES) throw new Error('PDF page text exceeds the supported limit');
    entry.pages.set(pageNumber, bytes);
    while (entry.pages.size > 4) entry.pages.delete(entry.pages.keys().next().value);
    return bytes;
  } finally { page.cleanup(); }
}

export async function indexPersistentPdf(storage, file, onProgress = () => {}, { isolated = false } = {}) {
  // Shelf imports may run alongside narration of a different PDF.
  const entry = isolated ? await createDocumentEntry(storage, file).promise : await documentFor(storage, file);
  try {
    const chapters = [];
    const language = createBookLanguageDetector();
    let textBytes = 0, emptyPages = 0;
    for (let page = 1; page <= entry.doc.numPages; page++) {
      const bytes = await pageBytes(entry, page);
      if (bytes.length) {
        language.add(decoder.decode(bytes));
        chapters.push({ title: `Page ${page}`, byteOffset: textBytes, sourceOffset: textBytes,
          pdfPage: page, pdfBytes: bytes.length });
        textBytes += bytes.length;
        if (textBytes > MAX_TEXT_BYTES) throw new Error('PDF extracted text exceeds 16 MiB');
      } else emptyPages++;
      onProgress(page, entry.doc.numPages);
    }
    if (!textBytes) throw new Error('PDF has no extractable text. Scanned PDFs require OCR and are not supported');
    return { format: 'pdf', encoding: 'utf-8', indexVersion: PDF_INDEX_VERSION, textBytes,
      chapters, speechLanguage: language.result(), pdfPageCount: entry.doc.numPages, pdfEmptyPages: emptyPages };
  } catch (error) {
    if (active === entry) await closePdfReader(file.fileId);
    throw error;
  } finally {
    if (isolated) await entry.task.destroy().catch(() => {});
  }
}

export async function readPdfWindow(storage, file, index, byteOffset, maxUtf8Bytes) {
  if (!Number.isSafeInteger(byteOffset) || byteOffset < 0 || byteOffset >= index.textBytes ||
      !Number.isSafeInteger(maxUtf8Bytes) || maxUtf8Bytes < 1) throw new Error('Invalid PDF reading cursor');
  const pages = index.chapters;
  if (!Array.isArray(pages) || !pages.length || !pages.every(page =>
    Number.isInteger(page.pdfPage) && page.pdfPage > 0 && Number.isInteger(page.pdfBytes) && page.pdfBytes > 0)) {
    throw new Error('PDF page index is unavailable; reimport the book');
  }
  const entry = await documentFor(storage, file);
  const output = new Uint8Array(Math.min(maxUtf8Bytes, index.textBytes - byteOffset));
  let written = 0, cursor = byteOffset;
  for (const page of pages) {
    if (page.byteOffset + page.pdfBytes <= cursor) continue;
    const bytes = await pageBytes(entry, page.pdfPage);
    if (bytes.length !== page.pdfBytes) throw new Error('PDF text changed after indexing; reimport the book');
    const start = cursor - page.byteOffset;
    if (start < 0 || start >= bytes.length) throw new Error('Invalid PDF page index');
    const end = trimWindowEnd(bytes, start, output.length - written);
    if (end === start) break;
    output.set(bytes.subarray(start, end), written);
    written += end - start; cursor += end - start;
    if (written === output.length || end < bytes.length) break;
  }
  if (!written) throw new Error('PDF window is too small for the next character');
  const bytes = output.subarray(0, written);
  return { sourceOffset: byteOffset, sourceLength: written, bytes, text: decoder.decode(bytes),
    final: cursor === index.textBytes };
}

async function readPdfRange(storage, file, offset, length) {
  const opened = await storage.openRead(file.fileId, { offset, length });
  if (opened?.fileId !== file.fileId || opened.size !== file.size || opened.offset !== offset ||
      opened.length !== length || !opened.stream?.getReader) throw new Error('Invalid PDF file stream');
  const data = new Uint8Array(length);
  const reader = opened.stream.getReader();
  let count = 0, completed = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) { completed = true; break; }
      if (!(value instanceof Uint8Array) || count + value.length > length) throw new Error('Invalid PDF binary stream');
      data.set(value, count); count += value.length;
    }
  } finally {
    if (!completed) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (count !== length) throw new Error('PDF download is incomplete');
  return data;
}
