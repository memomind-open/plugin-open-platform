import test from 'node:test';
import assert from 'node:assert/strict';
import { spokenSentenceRange,highlightParts,createHighlightSync,unreadRange } from '../../examples/novel-reader/reader-highlight.js';
import { continuousSegment,createContinuousNarrationSource } from '../../examples/novel-reader/reader-continuous.js';
import { encodeHighlight } from '../../examples/novel-reader/reader-protocol.js';
const encode=text=>new TextEncoder().encode(text);
test('phone dims spoken words without changing the sentence sent to glasses', () => {
  const chunk = continuousSegment('甲😀乙。丙。', 25, true);
  const sentence = Object.freeze(spokenSentenceRange(chunk, 0));
  const focus = unreadRange(sentence, chunk.positions[3]);
  assert.deepEqual(highlightParts(encode(chunk.text), 25, focus), [
    {text: '甲😀', highlight: false}, {text: '乙。', highlight: true}, {text: '丙。', highlight: false},
  ]);
  assert.deepEqual(unreadRange(sentence, 0), sentence);
  assert.equal(unreadRange(sentence, sentence.end), null);
  assert.equal(unreadRange(null, 25), null);
});
test('sentence highlights use exact book bytes for Chinese, emoji, quotes, decimals and removed CJK wraps',()=>{
  const raw='他说：“你好😀！” 下一句。 Price 3.14 is fine. Next!';
  const chunk=continuousSegment(raw,100,true);
  for(const [word,sentence] of [['你好','他说：“你好😀！”'],['”','他说：“你好😀！”'],
    ['下一','下一句。'],['3.14','Price 3.14 is fine.'],['Next','Next!']]) {
    const range=spokenSentenceRange(chunk,chunk.text.indexOf(word));
    const actual=new TextDecoder().decode(encode(raw).subarray(range.start-100,range.end-100));
    assert.equal(actual,sentence);
  }
  const wrapped=continuousSegment('中\n文。后句。',0,true);
  assert.deepEqual(spokenSentenceRange(wrapped,1),{start:0,end:10});
  assert.equal(spokenSentenceRange({text:'',positions:[]},0),null);
});
test('continuous speech progress exports sentence ranges across windows and disposes stale positions',async()=>{
  const first=encode('第一句。'),second=encode('第二句😀。');const reports=[];
  const source=createContinuousNarrationSource({byteOffset:0,bytes:first,final:false},0,first.length+second.length,
    async()=>({byteOffset:first.length,bytes:second,final:true}),(...args)=>reports.push(args));
  const chunk=await source.next();source.progress(chunk,4);
  assert.deepEqual(reports[0][2],{start:first.length,end:first.length+second.length});
  source.dispose();source.progress(chunk,0);assert.equal(reports.length,1);
});
test('preview highlights clip a sentence crossing pages and keep user HTML as inert text',()=>{
  const bytes=encode('前句。<b>中文😀</b>。后句。');
  const start=encode('前句。').length,end=encode('前句。<b>中文😀</b>。').length;
  const parts=highlightParts(bytes,0,{start,end});
  assert.equal(parts[1].text,'<b>中文😀</b>。');assert.equal(parts[1].highlight,true);
  const page=highlightParts(bytes.subarray(start),start,{start:0,end});
  assert.equal(page[0].highlight,true);assert.equal(page[0].text,parts[1].text);
  assert.equal(highlightParts(bytes,0,null).length,1);
});
test('highlight wire format validates ranges and coalesces updates, clear and stale sessions',async()=>{
  assert.deepEqual([...encodeHighlight(7,{start:3,end:9})],[1,10,0,0,0,7,0,0,0,3,0,0,0,9]);
  assert.deepEqual([...encodeHighlight(7,null)].slice(6),[0,0,0,0,0,0,0,0]);
  for(const args of [[0,null],[1,{start:3,end:2}],[1,{start:-1,end:5}]])assert.throws(()=>encodeHighlight(...args));
  const sent=[],errors=[];let session=7,fail=false;
  const sync=createHighlightSync(async p=>{if(fail)throw Error('denied');sent.push(p);},s=>s===session,e=>errors.push(e));
  const stale=sync(7,{start:0,end:3});const latest=sync(7,{start:4,end:8});await Promise.all([stale,latest]);
  assert.equal(sent.length,1);await sync(7,{start:4,end:8});assert.equal(sent.length,1);
  await sync(7,null);assert.equal(sent.length,2);
  const old=sync(7,{start:8,end:9});session=8;await old;assert.equal(sent.length,2);
  fail=true;await sync(8,{start:0,end:9});assert.equal(errors.length,1);
  fail=false;await sync(8,{start:0,end:9});assert.equal(sent.length,3);
});
