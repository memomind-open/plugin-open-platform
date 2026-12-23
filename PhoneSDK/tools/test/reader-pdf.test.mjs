import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { PDF_INDEX_VERSION, indexPersistentPdf, readPdfWindow, closePdfReader, pdfText, renderPdfCover }
  from '../../examples/novel-reader/reader-pdf.js';
import { ReaderStorage, createDefaultMetadata } from '../../examples/novel-reader/reader-storage.js';

// The Node tests exercise text extraction, never Canvas rendering. Browser hosts
// provide DOMMatrix; PDF.js constructs one at module load even for text-only use.
globalThis.DOMMatrix ??= class DOMMatrix {};

test('PDF URL filenames use the decoded basename from paths, queries and fragments', async () => {
  const { getPdfFilenameFromUrl } = await import('../../examples/novel-reader/vendor/pdfjs/pdf.js');
  const base = 'https://example.test/';
  for (const suffix of ['dir%2Fname.pdf', '?file=dir/name.pdf', '?file=dir%2Fname.pdf', '#dir%2Fname.pdf']) {
    assert.equal(getPdfFilenameFromUrl(base + suffix), 'name.pdf');
  }
  assert.equal(getPdfFilenameFromUrl(base + 'dir%2FMy%20File.PDF'), 'My File.PDF');
  assert.equal(getPdfFilenameFromUrl(base + 'dir%2F.pdf', 'fallback.pdf'), 'fallback.pdf');
  assert.equal(getPdfFilenameFromUrl(base + 'normal.pdf'), 'normal.pdf');
});

function pdfFile(pages, unicode = false) {
  const objects = [null, '<< /Type /Catalog /Pages 2 0 R >>', ''];
  const add = value => { objects.push(value); return objects.length - 1; };
  const stream = value => {
    const data = deflateSync(Buffer.from(value));
    return Buffer.concat([Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`),data,Buffer.from('\nendstream')]);
  };
  let font;
  if (unicode) {
    const chars=[...new Set(pages.join(''))];
    const cmap=`/CIDInit /ProcSet findresource begin 12 dict begin begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Test def /CMapType 2 def
1 begincodespacerange <0000> <FFFF> endcodespacerange
${chars.length} beginbfchar
${chars.map(ch=>`<${ch.charCodeAt(0).toString(16).padStart(4,'0')}> <${ch.charCodeAt(0).toString(16).padStart(4,'0')}>`).join('\n')}
endbfchar endcmap CMapName currentdict /CMap defineresource pop end end`;
    const mapping=add(stream(cmap));
    const descriptor=add('<< /Type /FontDescriptor /FontName /Test /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >>');
    const descendant=add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Test /FontDescriptor ${descriptor} 0 R /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 1000 >>`);
    font=add(`<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /Identity-H /DescendantFonts [${descendant} 0 R] /ToUnicode ${mapping} 0 R >>`);
  } else font=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const ids=[];
  for(const text of pages) {
    const literal=unicode?`<${[...text].map(ch=>ch.charCodeAt(0).toString(16).padStart(4,'0')).join('')}>`:
      `(${text.replace(/[()\\]/g,'\\$&')})`;
    const contents=add(stream(text?`BT /F1 12 Tf 30 700 Td ${literal} Tj ET`:''));
    ids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${contents} 0 R >>`));
  }
  objects[2]=`<< /Type /Pages /Count ${ids.length} /Kids [${ids.map(id=>`${id} 0 R`).join(' ')}] >>`;
  const parts=[Buffer.from('%PDF-1.7\n')],offsets=[0];let length=parts[0].length;
  for(let i=1;i<objects.length;i++) {
    offsets.push(length);const part=Buffer.concat([Buffer.from(`${i} 0 obj\n`),Buffer.from(objects[i]),Buffer.from('\nendobj\n')]);
    parts.push(part);length+=part.length;
  }
  parts.push(Buffer.from(`xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map(x=>`${String(x).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF`));
  return new Uint8Array(Buffer.concat(parts));
}
function fixture(data) {
  const file={fileId:'d'.repeat(32),name:'Novel.PDF',extension:'pdf',size:data.length};
  let reads=0;
  const storage={async openRead(id,{offset,length}) {
    reads++;
    return {fileId:id,size:data.length,offset,length,stream:new ReadableStream({start(c){c.enqueue(data.slice(offset,offset+length));c.close();}})};
  }};
  return {file,storage,get reads(){return reads;}};
}
test('extracts real compressed multi-page PDF, persists page index and supports resume windows',async()=>{
  const f=fixture(pdfFile(['First page of a novel.','','Second page: the end.']));
  const progress=[];
  try {
    const index=await indexPersistentPdf(f.storage,f.file,(n,total)=>progress.push([n,total]));
    assert.equal(index.indexVersion,PDF_INDEX_VERSION);assert.equal(index.pdfPageCount,3);assert.equal(index.pdfEmptyPages,1);
    assert.equal(index.speechLanguage,'en');
    assert.deepEqual(index.chapters.map(p=>p.pdfPage),[1,3]);assert.equal(progress.length,3);
    let cursor=0,text='';
    while(cursor<index.textBytes) {
      const window=await readPdfWindow(f.storage,f.file,index,cursor,17);
      assert(window.bytes.length<=17);assert.equal(window.sourceOffset,cursor);
      text+=window.text;cursor+=window.bytes.length;assert.equal(window.final,cursor===index.textBytes);
    }
    assert.equal(text,'First page of a novel.\n\nSecond page: the end.\n\n');assert.equal(f.reads,1);
    await closePdfReader();
    const reopened=await readPdfWindow(f.storage,f.file,JSON.parse(JSON.stringify(index)),index.chapters[1].byteOffset,100);
    assert.equal(reopened.text,'Second page: the end.\n\n');assert.equal(f.reads,2);
    await assert.rejects(()=>readPdfWindow(f.storage,f.file,index,-1,10),/cursor/);
  } finally {await closePdfReader();}
});
test('importing another PDF never replaces the active document, even on indexing failure', async () => {
  const active = fixture(pdfFile(['Still reading.']));
  try {
    const index = await indexPersistentPdf(active.storage, active.file);
    for (const text of ['New book.', '']) {
      const other = fixture(pdfFile([text]));
      other.file.fileId = 'e'.repeat(32);
      const result = indexPersistentPdf(other.storage, other.file, undefined, { isolated: true });
      if (text) assert.equal((await result).pdfPageCount, 1);
      else await assert.rejects(result, /no extractable text/);
      assert.equal((await readPdfWindow(active.storage, active.file, index, 0, 100)).text, 'Still reading.\n\n');
      assert.equal(active.reads, 1);
    }
  } finally { await closePdfReader(); }
});

test('blank and plain text first pages keep the fallback without replacing the open PDF', async () => {
  const active = fixture(pdfFile(['Still reading.']));
  try {
    const index = await indexPersistentPdf(active.storage, active.file);
    for (const text of ['', 'Body text only']) {
      const other = fixture(pdfFile([text, 'Another page.']));
      const signal = new AbortController().signal;
      assert.equal(await renderPdfCover(other.storage, other.file, {}, signal), false);
    }
    assert.equal((await readPdfWindow(active.storage, active.file, index, 0, 100)).text, 'Still reading.\n\n');
    assert.equal(active.reads, 1);
  } finally { await closePdfReader(); }
});

test('extracts Chinese using embedded ToUnicode mapping and never splits UTF-8 characters',async()=>{
  const f=fixture(pdfFile(['中文小说第一章','ABC0123'],true));
  try {
    const index=await indexPersistentPdf(f.storage,f.file);
    let cursor=0,text='';
    while(cursor<index.textBytes){const w=await readPdfWindow(f.storage,f.file,index,cursor,7);text+=w.text;cursor+=w.bytes.length;}
    assert.match(text,/中文小说第一章/);assert.match(text,/ABC0123/);assert(!text.includes('\uFFFD'));
  } finally {await closePdfReader();}
});
test('reports image-only PDFs, malformed files, oversized input and stream denial',async()=>{
  for(const [data,pattern] of [[pdfFile(['']),/OCR/],[new TextEncoder().encode('not a PDF'),/valid PDF/]]) {
    const f=fixture(data);await assert.rejects(()=>indexPersistentPdf(f.storage,f.file),pattern);
  }
  const f=fixture(pdfFile(['ok']));
  await assert.rejects(()=>indexPersistentPdf(f.storage,{...f.file,size:129*1024*1024}),/128 MiB/);
  // The previous 64 MiB limit must no longer block access to the Host stream.
  const reached=Error('stream requested');
  await assert.rejects(()=>indexPersistentPdf({openRead:async()=>{throw reached;}},
    {...f.file,size:128*1024*1024}),error=>error===reached);
  const denied=Object.assign(Error('Denied'),{code:'PERMISSION_DENIED'});
  await assert.rejects(()=>indexPersistentPdf({openRead:async()=>{throw denied;}},f.file),error=>error===denied);
  await closePdfReader();
});
test('PDF files participate in library discovery, title and picker filtering',async()=>{
  const file={fileId:'e'.repeat(32),name:'书籍.PDF',size:123,extension:'pdf'};
  let options;
  const gm={files:{list:async()=>({files:[file]}),pick:async value=>{options=value;return {files:[]};}},
    storage:{get:async()=>({value:null}),set:async()=>{}}};
  const storage=await new ReaderStorage(gm).open();
  assert.equal((await storage.listBooks())[0].format,'pdf');assert.equal(createDefaultMetadata(file).title,'书籍');
  await storage.pickBook();assert.deepEqual(options.extensions,['txt','epub','pdf']);
});
test('rejects a real password-encrypted PDF with an actionable message',async()=>{
  // Minimal PDF generated with pypdf's standard 128-bit password encryption.
  const encrypted='JVBERi0xLjMKJeLjz9MKMSAwIG9iago8PAovUHJvZHVjZXIgPGQ2MjVmOWVjNGU+Cj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9UeXBlIC9QYWdlcwovQ291bnQgMQovS2lkcyBbIDQgMCBSIF0KPj4KZW5kb2JqCjMgMCBvYmoKPDwKL1R5cGUgL0NhdGFsb2cKL1BhZ2VzIDIgMCBSCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9UeXBlIC9QYWdlCi9SZXNvdXJjZXMgPDwKPj4KL01lZGlhQm94IFsgMC4wIDAuMCAxMDAgMTAwIF0KL1BhcmVudCAyIDAgUgo+PgplbmRvYmoKNSAwIG9iago8PAovViAyCi9SIDMKL0xlbmd0aCAxMjgKL1AgNDI5NDk2NzI5MgovRmlsdGVyIC9TdGFuZGFyZAovTyA8YTgxN2MwMzIxY2ViOTJjMDQ3MDkyMDc2MTA0NjJkZjViZWIwMzJjYzBhYTQ4YTY3MGY5YWVmNTM3NTk2MzdkNj4KL1UgPDM3ZjJmOWI2YjZkNjkyOTMyNTE0NmJmOGM1M2Q2NTI0MjhiZjRlNWU0ZTc1OGE0MTY0MDA0ZTU2ZmZmYTAxMDg+Cj4+CmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA1OSAwMDAwMCBuIAowMDAwMDAwMTE4IDAwMDAwIG4gCjAwMDAwMDAxNjcgMDAwMDAgbiAKMDAwMDAwMDI2MSAwMDAwMCBuIAp0cmFpbGVyCjw8Ci9TaXplIDYKL1Jvb3QgMyAwIFIKL0luZm8gMSAwIFIKL0lEIFsgPDMwMzkzNTMzMzE2NjYzMzg2MTM3MzAzMTYzMzczMDYyMzc2MzM3MzIzMzMwMzAzNjM4MzUzNjMyMzYzODY0NjM+IDwzMDM5MzUzMzMxNjY2MzM4NjEzNzMwMzE2MzM3MzA2MjM3NjMzNzMyMzMzMDMwMzYzODM1MzYzMjM2Mzg2NDYzPiBdCi9FbmNyeXB0IDUgMCBSCj4+CnN0YXJ0eHJlZgo0NzYKJSVFT0YK';
  const f=fixture(new Uint8Array(Buffer.from(encrypted,'base64')));
  await assert.rejects(()=>indexPersistentPdf(f.storage,f.file),/Password-protected/);
  await closePdfReader();
});
test('keeps PDF lines and Chinese glyph runs readable',()=>{
  assert.equal(pdfText([{str:'中文',transform:[1,0,0,1,0,100]},{str:'小说',hasEOL:true},
    {str:'Hello',transform:[1,0,0,1,0,80],width:25},{str:'world',transform:[1,0,0,1,30,80],hasEOL:true}]),'中文小说\nHello world\n\n');
  assert.equal(pdfText([{str:'Hel',transform:[1,0,0,1,0,80],width:15},
    {str:'lo',transform:[1,0,0,1,15,80],hasEOL:true}]),'Hello\n\n');
});
