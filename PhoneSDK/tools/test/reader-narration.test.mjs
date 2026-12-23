import assert from 'node:assert/strict';
import test from 'node:test';
import { speechSegment, pageSpeechText, createNarrationSource, createPagedNarrationSource, createNarrator } from '../../examples/novel-reader/reader-narration.js';
const enc = new TextEncoder();
const tick = async () => { for (let i=0;i<12;i++) await Promise.resolve(); };
function fixture(beforeSpeak) {
  const spoken=[], reports=[], timers=new Map(); let id=0;
  const env={
    setTimeout(fn) { timers.set(++id,fn); return id; },
    clearTimeout(key) { timers.delete(key); },
    SpeechSynthesisUtterance: class { constructor(text) { this.text=text; } },
    speechSynthesis:{speak:item=>spoken.push(item),cancel(){},getVoices:()=>[]},
  };
  const narrator=createNarrator(env,v=>reports.push(v),beforeSpeak);
  return {env,narrator,spoken,reports,timers};
}
function source(texts) {
  let i=0;
  return {next:()=> i<texts.length ? {text:texts[i],offset:i,endOffset:++i} : null};
}

test('page turns replace speech without suspending the engine; a paused turn waits for Continue', () => {
  const f = fixture(), engine = f.env.speechSynthesis;
  Object.assign(engine, {
    paused: false,
    pause() { this.paused = true; },
    resume() { this.paused = false; },
    cancel() { /* Web Speech can keep the global pause flag. */ },
    speak(item) { if (!this.paused) f.spoken.push(item); },
  });
  f.narrator.start(source(['first']));
  const stale = f.spoken[0].onend;
  f.narrator.pauseForTurn();
  assert.equal(engine.paused, false);
  f.narrator.start(source(['second']));
  stale();
  assert.equal(f.narrator.state, 'playing');
  f.narrator.pause();
  f.narrator.start(source(['first']), 0, true);
  assert.deepEqual(f.spoken.map(item => item.text), ['first', 'second']);
  f.narrator.resume();
  assert.equal(f.spoken[2].text, 'first');
  f.narrator.dispose();
});

test('a rejected startup alignment cannot interrupt the manual page request', async () => {
  const f = fixture();
  let reject;
  f.narrator.start({ next: () => new Promise((_, fail) => { reject = fail; }) });
  f.narrator.pauseForTurn();
  const reports = f.reports.length;
  reject(new Error('Reading interrupted'));
  await tick();
  assert.equal(f.reports.length, reports);
  f.narrator.start(source(['new page']));
  assert.equal(f.spoken[0].text, 'new page');
  f.narrator.dispose();
});

function queuedFixture(alignOverride) {
  const bytes=enc.encode('one.two.three.'), turns=[], previews=[];
  const ranges=new Map([[0,4],[4,8],[8,14]]);
  const pages=createPagedNarrationSource({bytes,byteOffset:0,final:true},0,14,()=>{},async offset=>{
    turns.push(offset);
    if(alignOverride) await alignOverride(offset);
    return {offset,endOffset:ranges.get(offset)};
  },async offset=>{previews.push(offset);return {offset,endOffset:ranges.get(offset)};});
  const f=fixture();f.narrator.start(pages);
  return {...f,turns,previews};
}

test('queues exactly one actual page ahead without turning; end turns in parallel with queued speech', async () => {
  let ack;
  const f=queuedFixture(offset=>offset===4?new Promise(r=>{ack=r;}):undefined);
  await tick();f.spoken[0].onstart();await tick();
  assert.deepEqual(f.spoken.map(x=>x.text),['one.','two.']);
  assert.deepEqual(f.turns,[0]);assert.deepEqual(f.previews,[4]);
  f.spoken[0].onend();f.spoken[1].onstart();await tick();
  assert.deepEqual(f.turns,[0,4]);assert.equal(f.spoken.length,2);
  ack();await tick();await tick();
  assert.deepEqual(f.spoken.map(x=>x.text),['one.','two.','three.']);
  assert.deepEqual(f.turns,[0,4]);
  f.spoken[1].onend();f.spoken[2].onstart();await tick();
  f.spoken[2].onend();await tick();assert.equal(f.narrator.state,'ended');
});

test('pause cancels queued speech; resume retains current page rather than skipping it', async () => {
  const f=queuedFixture();let cancels=0;f.env.speechSynthesis.cancel=()=>cancels++;
  await tick();f.spoken[0].onstart();await tick();
  const stale=f.spoken[1].onstart;
  f.narrator.pause();stale();assert.equal(cancels,1);
  assert.equal(f.spoken[1].onend,null);
  f.narrator.resume();assert.equal(f.spoken[2].text,'one.');
  assert.deepEqual(f.turns,[0]);f.narrator.dispose();
});

test('failed parallel turn cancels speech, and resume retries the same page', async () => {
  let reject, attempts=0;
  const f=queuedFixture(offset=>offset===4&&++attempts===1?new Promise((a,b)=>{reject=b;}):undefined);
  await tick();f.spoken[0].onstart();await tick();f.spoken[0].onend();
  f.spoken[1].onstart();reject(new Error('offline'));await tick();
  assert.equal(f.narrator.state,'paused');
  f.narrator.resume();await tick();
  assert.deepEqual(f.turns,[0,4,4]);assert.equal(f.spoken.at(-1).text,'two.');
  f.narrator.dispose();
});

test('unavailable preview falls back to confirmed page turn, without skipping', async () => {
  const f=fixture(),bytes=enc.encode('one.two.'),turns=[];
  const pages=createPagedNarrationSource({bytes,byteOffset:0,final:true},0,8,()=>{},async offset=>{
    turns.push(offset);return {offset,endOffset:offset+4};
  },async()=>{throw new Error('not ready');});
  f.narrator.start(pages);await tick();f.spoken[0].onstart();await tick();
  assert.equal(f.spoken.length,1);assert.equal(f.narrator.state,'playing');
  f.spoken[0].onend();await tick();
  assert.equal(f.spoken[1].text,'two.');assert.deepEqual(turns,[0,4]);f.narrator.dispose();
});

test('stop during asynchronous preview cannot enqueue old speech', async () => {
  const f=fixture(),bytes=enc.encode('one.two.');let resolve;
  const pages=createPagedNarrationSource({bytes,byteOffset:0,final:true},0,8,()=>{},async offset=>({offset,endOffset:offset+4}),
    ()=>new Promise(r=>{resolve=r;}));
  f.narrator.start(pages);await tick();f.spoken[0].onstart();await tick();f.narrator.stop();
  resolve({offset:4,endOffset:8});await tick();assert.equal(f.spoken.length,1);
});

test('short queued speech ending before display ACK does not issue concurrent turns', async () => {
  let ack;
  const f=queuedFixture(offset=>offset===4?new Promise(r=>{ack=r;}):undefined);
  await tick();f.spoken[0].onstart();await tick();f.spoken[0].onend();
  f.spoken[1].onstart();f.spoken[1].onend();await tick();
  assert.deepEqual(f.turns,[0,4]);ack();await tick();await tick();
  assert.deepEqual(f.turns,[0,4,8]);assert.equal(f.spoken[2].text,'three.');f.narrator.dispose();
});
test('sentence boundaries and byte offsets preserve Chinese and surrogate pairs', () => {
  const result=speechSegment('中文😀。下一句。');
  assert.equal(result.text,'中文😀。');
  assert.equal(result.bytes,enc.encode(result.text).length);
  assert.equal(Array.from(speechSegment('😀'.repeat(200),true).text).length,40);
  assert.equal(speechSegment('unfinished',false),null);
});
test('source joins windows, skips split EPUB markers and preserves logical offsets', async () => {
  const pieces=['第一句。第二','句。\x1eGMIMG:0000','0001\x1e\n第三章。最后'];
  let offset=0;
  const windows=pieces.map((text,i)=>{
    const bytes=enc.encode(text), w={bytes,byteOffset:offset,final:i===pieces.length-1};
    offset+=bytes.length; return w;
  });
  let loaded=0;
  const s=createNarrationSource(windows[0],0,()=>windows[++loaded]);
  let text='', end=0, item;
  while ((item=await s.next())) { assert.ok(item.offset>=end); end=item.endOffset; text+=item.text; }
  assert.equal(text,'第一句。第二句。第三章。最后');
  assert.equal(end,offset); assert.equal(loaded,2);
});
test('source begins at the requested byte cursor and rejects nonadvancing reads', async () => {
  const bytes=enc.encode('忽略。开始。');
  const s=createNarrationSource({bytes,byteOffset:0,final:true},enc.encode('忽略。').length,()=>{});
  assert.equal(s.next().text,'开始。'); assert.equal(s.next(),null);
  const bad=createNarrationSource({bytes:enc.encode('x'),byteOffset:0,final:false},0,()=>({bytes:new Uint8Array(),byteOffset:1}));
  await assert.rejects(bad.next(),/Invalid next/);
});
test('continuous playback advances only after end and applies rate to next sentence', () => {
  const f=fixture(); f.narrator.start(source(['first.','second.']));
  assert.equal(f.spoken[0].text,'first.');
  f.narrator.setRate(1.5); f.spoken[0].onend();
  assert.equal(f.spoken[1].text,'second.'); assert.equal(f.spoken[1].rate,1.5);
  f.spoken[1].onend(); assert.equal(f.narrator.state,'ended'); assert.equal(f.timers.size,0);
});
test('pause and continue replay the interrupted sentence; stale events cannot advance', () => {
  const f=fixture(); f.narrator.start(source(['one','two'])); const stale=f.spoken[0].onend;
  f.narrator.pause(); stale(); assert.equal(f.spoken.length,1);
  f.narrator.resume(); assert.equal(f.spoken[1].text,'one');
  f.spoken[1].onend(); assert.equal(f.spoken[2].text,'two');
  f.narrator.dispose(); assert.equal(f.timers.size,0);
});
test('pause while awaiting the next window retains the loaded sentence', async () => {
  const f=fixture(); let resolve;
  f.narrator.start({next:()=>new Promise(r=>{resolve=r;})});
  f.narrator.pause(); resolve({text:'loaded',offset:0,endOffset:6}); await tick();
  assert.equal(f.spoken.length,0);
  f.narrator.resume(); assert.equal(f.spoken[0].text,'loaded'); f.narrator.dispose();
});
test('book switch cancels old asynchronous reads', async () => {
  const f=fixture(); let resolve;
  f.narrator.start({next:()=>new Promise(r=>{resolve=r;})});
  f.narrator.start(source(['new book'])); resolve({text:'old book',offset:0,endOffset:1}); await tick();
  assert.deepEqual(f.spoken.map(x=>x.text),['new book']); f.narrator.dispose();
});
test('engine denial and start timeout pause without skipping text', () => {
  const f=fixture(); f.narrator.start(source(['retry me']));
  f.spoken[0].onerror({error:'not-allowed'}); assert.equal(f.narrator.state,'paused');
  assert.match(f.reports.at(-1).message,/not-allowed/);
  f.narrator.resume(); assert.equal(f.spoken[1].text,'retry me');
  [...f.timers.values()][0](); assert.equal(f.narrator.state,'paused'); assert.equal(f.timers.size,0);
});
test('missing TTS is nonfatal and failed file reads can be retried', async () => {
  const f=fixture(); let attempt=0;
  f.narrator.start({next:()=>++attempt===1 ? Promise.reject(new Error('disconnected')) : {text:'retried',offset:0,endOffset:1}});
  await tick(); assert.equal(f.narrator.state,'paused');
  f.narrator.resume(); assert.equal(f.spoken[0].text,'retried'); f.narrator.dispose();
  const unavailable=createNarrator({clearTimeout(){}});
  unavailable.start(source(['text'])); assert.equal(unavailable.state,'idle');
});
test('blank segments do not recurse and whole books are not prequeued', async () => {
  const f=fixture(); const texts=Array(1000).fill(''); texts.push('end');
  f.narrator.start(source(texts));
  for(let i=0;i<100;i++) await tick();
  assert.equal(f.spoken.length,1); assert.equal(f.spoken[0].text,'end'); f.narrator.dispose();
});

test('follow waits for display ACK before speech, including retry and stop', async () => {
  let ready, reject;
  const f=fixture(()=>new Promise((a,b)=>{ready=a;reject=b;}));
  f.narrator.start(source(['first','second'])); await tick();
  assert.equal(f.spoken.length,0);
  reject(new Error('no glasses')); await tick();
  assert.equal(f.narrator.state,'paused');
  f.narrator.resume(); await tick(); ready(); await tick();
  assert.equal(f.spoken[0].text,'first');
  f.spoken[0].onend(); await tick(); assert.equal(f.spoken.length,1);
  f.narrator.stop(); ready(); await tick(); assert.equal(f.spoken.length,1);
});

test('spoken offset skips whitespace and images and does not cross an image', () => {
  const text='\n\x1eGMIMG:00000001\x1e\n中文\x1eGMIMG:00000002\x1e\n后文。';
  const s=createNarrationSource({bytes:enc.encode(text),byteOffset:0,final:true},0,()=>{});
  const first=s.next();
  assert.equal(first.offset,enc.encode(text.slice(0,text.indexOf('中文'))).length);
  assert.equal(first.text,'中文'); assert.equal(first.endOffset,first.offset+6);
  const second=s.next(); assert.equal(second.text,'后文。');
  assert.equal(second.offset,enc.encode(text.slice(0,text.indexOf('后文'))).length);
});

test('one TTS call contains the entire page; only its end turns the page', async () => {
  const first='第一行。\n第二行。', second='下一页。';
  const bytes=enc.encode(first+second), boundary=enc.encode(first).length, turns=[];
  const pages=createPagedNarrationSource({bytes,byteOffset:0,final:true},0,bytes.length,()=>{},async offset=>{
    turns.push(offset);return {offset,endOffset:offset===0?boundary:bytes.length};
  });
  const f=fixture();f.narrator.start(pages);await tick();
  assert.deepEqual(turns,[0]);assert.equal(f.spoken[0].text,'第一行。 第二行。');
  f.spoken[0].onboundary({charIndex:5});await tick();
  assert.deepEqual(turns,[0]);assert.equal(f.spoken.length,1);
  f.narrator.pause();f.narrator.resume();await tick();
  assert.equal(f.spoken[1].text,'第二行。');assert.deepEqual(turns,[0]);
  f.spoken[1].onend();await tick();
  assert.deepEqual(turns,[0,boundary]);assert.equal(f.spoken[2].text,second);
  f.spoken[2].onend();await tick();assert.equal(f.narrator.state,'ended');
  assert.deepEqual(turns,[0,boundary]);
});

test('page byte range spans windows, handles partial final pages, skips image markers', async () => {
  const marker='\x1eGMIMG:00000001\x1e\n';
  const texts=['中文。尾','句。'+marker,'结尾'];let offset=0,loads=0;
  const windows=texts.map((text,i)=>{const bytes=enc.encode(text),w={bytes,byteOffset:offset,final:i===2};offset+=bytes.length;return w;});
  const end=enc.encode('中文。尾句。').length, ranges=[];
  const s=createPagedNarrationSource(windows[0],0,offset,()=>windows[++loads],async start=>{
    ranges.push(start);return {offset:start,endOffset:start===0?end:start===end?end+17:offset};
  });
  assert.equal((await s.next()).text,'中文。尾句。');assert.deepEqual(ranges,[0]);
  assert.equal((await s.next()).text,''); // Illustration page: narrator skips its empty utterance.
  assert.equal((await s.next()).text,'结尾');assert.deepEqual(ranges,[0,end,end+17]);
  assert.equal(await s.next(),null);assert.equal(loads,2);
});

test('bad page replies and failed page reads are retried without skipping a page', async () => {
  const bytes=enc.encode('第一页。');let attempts=0;
  const s=createPagedNarrationSource({bytes,byteOffset:0,final:true},0,bytes.length,()=>{},async offset=>{
    if(++attempts===1) return {offset,endOffset:99999};
    return {offset,endOffset:bytes.length};
  });
  await assert.rejects(s.next(),/Invalid glasses page range/);
  assert.equal((await s.next()).text,'第一页。');assert.equal(await s.next(),null);
  let reads=0;
  const partial={bytes:bytes.subarray(0,3),byteOffset:0,final:false};
  const retry=createPagedNarrationSource(partial,0,bytes.length,async()=>{
    if(++reads===1) throw new Error('disconnected');
    return {bytes:bytes.subarray(3),byteOffset:3,final:true};
  },async offset=>({offset,endOffset:bytes.length}));
  await assert.rejects(retry.next(),/disconnected/);
  assert.equal((await retry.next()).text,'第一页。');
});

test('stopping while waiting for a page ACK cannot start speech or turn another page', async () => {
  let ready;const bytes=enc.encode('一。二。'), turns=[];
  const s=createPagedNarrationSource({bytes,byteOffset:0,final:true},0,bytes.length,()=>{},offset=>{
    turns.push(offset);return new Promise(resolve=>{ready=resolve;});
  });
  const f=fixture();f.narrator.start(s);await tick();f.narrator.stop();
  ready({offset:0,endOffset:bytes.length});await tick();
  assert.equal(f.spoken.length,0);assert.deepEqual(turns,[0]);assert.equal(f.narrator.owns(s),false);
});

test('page normalization preserves punctuation and paragraphs without artificial CJK line gaps', () => {
  assert.equal(pageSpeechText('中文\n换行。\n\nNew\nparagraph!'),'中文换行。\n\nNew paragraph!');
  assert.equal(pageSpeechText('甲\x1eGMIMG:00000001\x1e\n乙'),'甲乙');
});

test('preloads one following window while speaking, but does not align or speak the next page', async () => {
  const a=enc.encode('第一页。'),b=enc.encode('第二页。');let reads=0,resolve,turns=[];
  const s=createPagedNarrationSource({bytes:a,byteOffset:0,final:false},0,a.length+b.length,()=>{
    reads++;return new Promise(r=>{resolve=r;});
  },async offset=>{turns.push(offset);return {offset,endOffset:offset===0?a.length:a.length+b.length};});
  const f=fixture();f.narrator.start(s);await tick();
  assert.equal(reads,1);assert.deepEqual(turns,[0]);assert.equal(f.spoken.length,1);
  resolve({bytes:b,byteOffset:a.length,final:true});await tick();
  assert.deepEqual(turns,[0]);assert.equal(f.spoken.length,1);
  f.spoken[0].onend();await tick();
  assert.equal(reads,1);assert.equal(f.spoken[1].text,'第二页。');
  assert.deepEqual(turns,[0,a.length]);f.narrator.dispose();
});

test('prefetch failure does not interrupt current speech and is retried on demand', async () => {
  const bytes=enc.encode('一。');let reads=0;
  const s=createPagedNarrationSource({bytes,byteOffset:0,final:false},0,bytes.length*2,async()=>{
    if(++reads===1)throw new Error('offline');return {bytes,byteOffset:bytes.length,final:true};
  },async offset=>({offset,endOffset:offset+bytes.length}));
  const f=fixture();f.narrator.start(s);await tick();
  assert.equal(f.narrator.state,'playing');assert.equal(f.spoken.length,1);
  f.spoken[0].onend();await tick();assert.equal(reads,2);assert.equal(f.spoken.length,2);
  f.narrator.dispose();
});

test('missing boundaries replay the current page; stale duplicate callbacks cannot skip the next page', () => {
  const f=fixture();f.narrator.start(source(['full page','next page','last page']));
  f.narrator.pause();f.narrator.resume();assert.equal(f.spoken[1].text,'full page');
  const ended=f.spoken[1].onend, boundary=f.spoken[1].onboundary;
  ended();assert.equal(f.spoken[2].text,'next page');
  ended();boundary({charIndex:5});assert.equal(f.spoken.length,3);
  f.narrator.pause();f.narrator.resume();assert.equal(f.spoken[3].text,'next page');
  f.narrator.dispose();
});
