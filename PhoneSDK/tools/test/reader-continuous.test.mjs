import test from 'node:test';
import assert from 'node:assert/strict';
import { continuousSegment, createContinuousNarrationSource, createAudioFollower } from '../../examples/novel-reader/reader-continuous.js';
import { createNarrator } from '../../examples/novel-reader/reader-narration.js';
const enc = new TextEncoder();
const tick = async () => { for(let i=0;i<30;i++) await Promise.resolve(); };
const windowOf = text => ({bytes:enc.encode(text),byteOffset:0,final:true});

test('manual turns reuse the confirmed layout and continue following at the next boundary', async () => {
  const requests = [];
  const follower = createAudioFollower(async offset => {
    requests.push(offset);
    return { offset, endOffset: offset + 10 };
  }, () => true, assert.fail);
  await follower.initialize(10, { offset: 10, endOffset: 20 });
  follower.update(19);
  assert.deepEqual(requests, []);
  follower.update(20);
  await tick();
  assert.deepEqual(requests, [20]);
  follower.dispose();
});

test('Edge short-first ramp preserves all bytes and positions across prepared commits', async () => {
  for (const raw of [('这是中文测试文字。'.repeat(200)), ('A simple English sentence with several words for testing. '.repeat(100))]) {
    const w=windowOf(raw), positions=[];
    const source=createContinuousNarrationSource(w,0,w.bytes.length,()=>{throw Error('unexpected read');},n=>positions.push(n),async()=>{}, {fastStart:true});
    const first=await source.next();
    assert.ok(first.text.length <= (raw.startsWith('这') ? 60 : 160));
    const second=await source.prepareNext();
    assert.equal(second.offset,first.endOffset);assert.ok(second.text.length<=400);
    assert.equal((await source.prepareNext()).offset,second.offset);
    await source.commitPrepared(second);await source.commitPrepared(second);
    let end=second.endOffset;source.progress(first,0);source.progress(second,0);
    while(true) {
      const chunk=await source.next();if(!chunk) break;
      assert.equal(chunk.offset,end);end=chunk.endOffset;
      assert.equal(chunk.positions.length,chunk.text.length+1);
      source.progress(chunk,chunk.text.length);
    }
    assert.equal(end,w.bytes.length);assert.equal(positions.at(-1),end);
    assert.ok(positions.every((n,i)=>i===0||n>=positions[i-1]));
  }
});

test('short-first segmentation keeps surrogate pairs, markers and UTF-8 cursors intact',async()=>{
  const raw='\x1eGMIMG:00000001\x1e'+('中文😀测试'.repeat(300));
  const w=windowOf(raw);
  const source=createContinuousNarrationSource(w,0,w.bytes.length,()=>{},()=>{},async()=>{}, {fastStart:true});
  let text='',end=0;
  for(let chunk; (chunk=await source.next());) {
    assert.equal(chunk.offset,end);end=chunk.endOffset;text+=chunk.text;
    assert.ok(!/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u.test(chunk.text));
  }
  assert.equal(text,raw.slice(16));assert.equal(end,w.bytes.length);
});

test('continuous UTF-16 speech positions map to raw UTF-8 across wraps and image markers', () => {
  const raw=' 中文\n文本😀\x1eGMIMG:00000001\x1e\nEnd ';
  const s=continuousSegment(raw,100,true);
  assert.equal(s.text,'中文文本😀 End');
  assert.equal(s.positions[0],101);
  assert.equal(s.positions[s.text.indexOf('文',2)],100+enc.encode(' 中文\n').length);
  assert.equal(s.positions[s.text.indexOf('E')],100+enc.encode(raw.slice(0,raw.indexOf('E'))).length);
  assert.equal(s.positions.length,s.text.length+1);
  assert.equal(s.endOffset,100+enc.encode(raw).length);
  assert.equal(continuousSegment('\x1eGMIMG:00000001\x1e\n',0,true).text,'');
});

test('long text uses natural sentence boundaries, never pages or broken surrogate pairs', () => {
  const s=continuousSegment('甲'.repeat(850)+'。'+'😀'.repeat(500),0,true);
  assert.equal(s.text,'甲'.repeat(850)+'。');assert.equal(s.endOffset,851*3);
  const emoji=continuousSegment('😀'.repeat(1600),0,true);
  assert.equal(emoji.text.length,2400);assert.equal(emoji.endOffset,4800);
});

test('source preloads one segment, commits without display ACK, and preserves all book text', async () => {
  const raw='甲'.repeat(2500),w=windowOf(raw);let reads=0,initial=0;
  const s=createContinuousNarrationSource(w,0,w.bytes.length,()=>{reads++;},()=>{},async()=>initial++);
  const a=await s.next(),b=await s.prepareNext();
  assert.equal(a.text.length,1200);assert.equal(b.offset,a.endOffset);assert.equal(initial,1);
  await s.commitPrepared(b);const c=await s.next();
  assert.equal(a.text+b.text+c.text,raw);assert.equal(await s.next(),null);assert.equal(reads,0);
});

test('cross-window marker and word boundaries are retained; dispose rejects old read completion', async () => {
  const first=windowOf('First \x1eGMIMG:0000');first.final=false;
  const second={bytes:enc.encode('0001\x1e second.'),byteOffset:first.bytes.length,final:true};
  const s=createContinuousNarrationSource(first,0,first.bytes.length+second.bytes.length,async()=>second,()=>{});
  assert.equal((await s.next()).text,'First  second.');
  let resolve;
  const stale=createContinuousNarrationSource(first,0,first.bytes.length+second.bytes.length,()=>new Promise(r=>resolve=r),()=>{});
  const work=stale.next();await tick();stale.dispose();resolve(second);await assert.rejects(work,/interrupted/);
});

test('display follower serializes and coalesces boundaries; slow or failed display cannot block audio caller', async () => {
  let resolve,active=true;const calls=[],errors=[];
  const f=createAudioFollower(offset=>{calls.push(offset);return new Promise(r=>resolve=r);},()=>active,e=>errors.push(e));
  f.update(0);f.update(5);f.update(25);assert.deepEqual(calls,[0]);
  resolve({offset:0,endOffset:10});await tick();assert.deepEqual(calls,[0,10]);
  resolve({offset:10,endOffset:30});await tick();assert.deepEqual(calls,[0,10]);
  f.dispose();f.update(100);assert.deepEqual(calls,[0,10]);assert.equal(errors.length,0);
  const bad=createAudioFollower(async()=>{throw new Error('timeout');},()=>active,e=>errors.push(e));
  bad.update(0);await tick();assert.equal(errors.length,1);active=false;bad.update(10);await tick();assert.equal(errors.length,1);
});

function fixture(raw) {
  let clock=0,id=0;const timers=new Map(),spoken=[],positions=[],w=windowOf(raw);
  const env={performance:{now:()=>clock},setTimeout(fn,ms){timers.set(++id,{fn,ms});return id;},clearTimeout(k){timers.delete(k);},
    SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
    speechSynthesis:{speak:item=>spoken.push(item),cancel(){},getVoices:()=>[]}};
  const narrator=createNarrator(env);
  const src=createContinuousNarrationSource(w,0,w.bytes.length,()=>{},(offset,approx)=>positions.push({offset,approx}));
  narrator.start(src);
  return {narrator,spoken,positions,timers,advance(ms){clock+=ms;const task=[...timers].find(([,v])=>v.ms===500);assert.ok(task);timers.delete(task[0]);task[1].fn();}};
}

test('many page boundaries remain within one utterance; progress does not cancel or restart speech', async () => {
  const f=fixture('文'.repeat(2600));await tick();f.spoken[0].onstart();await tick();
  assert.equal(f.spoken.length,2);assert.equal(f.spoken[0].text.length,1200);
  for(const charIndex of [100,300,600,900]) f.spoken[0].onboundary({charIndex});
  assert.equal(f.spoken.length,2);assert.equal(f.positions.at(-1).offset,2700);
  f.spoken[0].onend();f.spoken[1].onstart();await tick();
  assert.equal(f.spoken.length,3);assert.equal(f.spoken[1].text.length,1200);
  f.narrator.dispose();assert.equal(f.timers.size,0);
});

test('system pause without boundaries resumes at the highlighted sentence across repeated pauses', async () => {
  const second = '😀第二句还需要继续朗读。', third = '第三句的内容也要从开头读起。';
  const f = fixture('“第一句。”' + second + third);
  await tick();
  for (const remaining of [second + third, third]) {
    f.spoken.at(-1).onstart();
    f.advance(3000);
    f.narrator.pause();
    assert.equal(f.timers.size, 0);
    f.narrator.resume();
    await tick();
    assert.equal(f.spoken.at(-1).text, remaining);
  }
  f.narrator.dispose();
});

test('system sentence fallback handles decimals and yields to late word boundaries', async () => {
  const sentence = '“A price of 3.14 is just an example.” Another sentence.';
  const f = fixture('First sentence. ' + sentence);
  await tick();
  f.spoken[0].onstart();
  f.advance(3000);
  f.narrator.pause();
  f.narrator.resume();
  await tick();
  assert.equal(f.spoken.at(-1).text, sentence);
  f.spoken.at(-1).onstart();
  f.advance(3000);
  f.spoken.at(-1).onboundary({charIndex: 3});
  f.narrator.pause();
  f.narrator.resume();
  await tick();
  assert.equal(f.spoken.at(-1).text, sentence.slice(3));
  f.narrator.dispose();
});

test('missing progress gets explicitly approximate tracking; real events override it and pause clears timers', async () => {
  const f=fixture('文'.repeat(1300));await tick();f.spoken[0].onstart();await tick();
  f.advance(3000);assert.equal(f.positions.at(-1).approx,true);assert.equal(f.positions.at(-1).offset,45);
  f.spoken[0].onboundary({charIndex:12});assert.equal(f.positions.at(-1).approx,false);assert.equal(f.positions.at(-1).offset,36);
  const n=f.positions.length;f.advance(3000);assert.equal(f.positions.length,n);
  f.narrator.pause();assert.equal(f.timers.size,0);f.narrator.resume();assert.equal(f.spoken.at(-1).text.length,1188);
  f.narrator.dispose();
});

test('pause during queued passage handoff can resume without committing its cursor twice', async () => {
  const f=fixture('文'.repeat(2600));await tick();f.spoken[0].onstart();await tick();
  f.spoken[0].onend();f.narrator.pause();await tick();f.narrator.resume();await tick();
  assert.equal(f.narrator.state,'playing');assert.equal(f.spoken.at(-1).text.length,1200);
  f.narrator.dispose();
});

test('voice position events cannot rewind on duplicate/out-of-order boundaries', async () => {
  const f=fixture('文'.repeat(1300));await tick();f.spoken[0].onstart();await tick();
  f.spoken[0].onboundary({charIndex:100});f.spoken[0].onboundary({charIndex:10});
  assert.equal(f.positions.at(-1).offset,300);f.narrator.dispose();
});
