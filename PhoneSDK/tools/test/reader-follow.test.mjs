import test from 'node:test';
import assert from 'node:assert/strict';
import { createFollowSync } from '../../examples/novel-reader/reader-follow.js';
import { decodeReaderEvent } from '../../examples/novel-reader/reader-protocol.js';

test('a narrated page turn accepts only its own layout reply, not a transport ACK or stale progress', async () => {
  const sent = [];
  const gate = createFollowSync(data => { sent.push([...data]); return {sent:true}; });
  const turn = gate.align(7, {direction:6});
  await Promise.resolve();
  assert.deepEqual(sent[0], [1,15,0,0,0,7,0,0,0,1,6]);
  const ack = {type:'followReady',session:7,requestId:1,offset:500,endOffset:700};
  assert.equal(gate.accept({...ack,type:'progress'}), false);
  assert.equal(gate.accept({...ack,requestId:2}), false);
  assert.equal(gate.accept({...ack,session:8}), false);
  assert.equal(gate.pending, true);
  assert.equal(gate.accept(ack), true);
  assert.equal((await turn).offset, 500);
  const back = gate.align(7, {direction:5});
  await Promise.resolve();
  assert.deepEqual(sent[1], [1,15,0,0,0,7,0,0,0,2,5]);
  gate.cancel();
  await assert.rejects(back, /interrupted/);
  assert.equal(gate.accept({...ack,requestId:2}), false);
  await assert.rejects(gate.align(7,{direction:4}),/Invalid page direction/);
  const failed = createFollowSync(() => ({sent:false}));
  await assert.rejects(failed.align(7,{direction:6}),/did not receive/);
});

test('page preview uses separate command/reply and rejects unavailable ranges', async () => {
  let packet;const gate=createFollowSync(data=>{packet=data;},globalThis,true);
  const wait=gate.align(3,{offset:123});await Promise.resolve();assert.equal(packet[1],9);
  const bytes=new Uint8Array(18),view=new DataView(bytes.buffer);
  bytes[0]=1;bytes[1]=7;view.setUint32(2,3);view.setUint32(6,1);
  view.setUint32(10,123);view.setUint32(14,200);
  const ack=decodeReaderEvent(bytes);
  assert.equal(gate.accept({...ack,type:'followReady'}),false);
  assert.equal(gate.accept(ack),true);assert.equal((await wait).endOffset,200);
  const missing=gate.align(3,{offset:200});
  gate.accept({...ack,requestId:2,offset:200,endOffset:0});
  await assert.rejects(missing,/does not fit/);
});

test('follow packet and matching layout ACK; wrong session/id/offset ignored', async () => {
  let packet;
  const gate=createFollowSync(data=>{packet=data;});
  let done=false;
  const wait=gate.align(3,{offset:123,endOffset:150}).then(()=>{done=true;});
  await Promise.resolve();
  assert.deepEqual([...packet],[1,8,0,0,0,3,0,0,0,1,0,0,0,123]);
  const bytes=new Uint8Array(18), view=new DataView(bytes.buffer);
  bytes[0]=1;bytes[1]=6;view.setUint32(2,3);view.setUint32(6,1);
  view.setUint32(10,123);view.setUint32(14,200);
  const ack=decodeReaderEvent(bytes);
  assert.equal(gate.accept({...ack,session:4}),false);
  assert.equal(gate.accept({...ack,requestId:2}),false);
  assert.equal(gate.accept({...ack,offset:124}),false);
  assert.equal(done,false);assert.equal(gate.accept(ack),true);
  await wait;assert.equal(done,true);
});

test('timeout, transport rejection, cancellation and truncated page never permit speech', async () => {
  let timeout;
  const env={setTimeout(fn){timeout=fn;},clearTimeout(){}};
  const gate=createFollowSync(()=>{},env);
  let wait=gate.align(1,{offset:0,endOffset:10}); timeout();
  await assert.rejects(wait,/did not confirm/);
  wait=gate.align(1,{offset:0,endOffset:10});gate.cancel('disconnected');
  await assert.rejects(wait,/disconnected/);
  wait=gate.align(1,{offset:0,endOffset:10});
  gate.accept({type:'followReady',session:1,requestId:3,offset:0,endOffset:5});
  await assert.rejects(wait,/does not fit/);
  const failed=createFollowSync(()=>Promise.reject(new Error('denied')),env);
  await assert.rejects(failed.align(1,{offset:0,endOffset:10}),/denied/);
});
