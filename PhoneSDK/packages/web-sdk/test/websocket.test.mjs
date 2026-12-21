import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';

import { NETWORK_WEBSOCKET_PROFILE } from '@memomind/gm-plugin-bridge-contract';
import { AppWebViewTransport, createGMPlugin } from '../src/index.js';

const url = 'wss://example.org/stream';

function fixture(t) {
  const requests = [];
  const app = { MemoPluginBridge: { postMessage: raw => requests.push(JSON.parse(raw)) } };
  const transport = new AppWebViewTransport({ globalObject: app });
  const gm = createGMPlugin({ transport });
  app.__memoPluginBootstrap('session', 7);
  t.after(() => gm.close());

  function reply(request, result, error) {
    const { requestId, runtimeGeneration } = request;
    app.__memoPluginResolve({ requestId, runtimeGeneration, ok: !error, result, error });
  }
  function emit(type, fields = {}, runtimeGeneration = 7) {
    app.__memoPluginEmit({
      name: 'network.websocket.' + type, runtimeGeneration, data: { socketId: 'ws-1', ...fields },
    });
  }
  return { gm, app, requests, reply, emit };
}

test('support follows the current method list, including legacy hosts and revocation', async t => {
  const { gm, requests, reply } = fixture(t);
  const profile = { methods: ['network.websocket.connect'], networkWebSocket: NETWORK_WEBSOCKET_PROFILE };
  const capabilities = gm.runtime.getCapabilities();
  reply(requests.at(-1), profile);
  assert.deepEqual(await capabilities, profile);
  for (const [result, error, expected] of [
    [profile, undefined, true],
    [{ methods: ['runtime.ready'] }, undefined, false],
    [{}, undefined, false],
    [undefined, { code: 'METHOD_NOT_FOUND' }, false],
  ]) {
    const supported = gm.network.isWebSocketSupported();
    assert.equal(requests.at(-1).method, 'runtime.getCapabilities');
    reply(requests.at(-1), result, error);
    assert.equal(await supported, expected);
  }
});

test('WebSocket serializes only connect options and exchanges text, buffers, views and blobs', async t => {
  const { gm, requests, reply, emit } = fixture(t);
  const options = { headers: { 'User-Agent': 'Test/1.0', 'X-Trace': 'demo' }, protocols: ['v1'], timeoutMs: 29000 };
  const socket = gm.network.createWebSocket(url, { ...options, ignored: true });
  assert.deepEqual([socket.CONNECTING, socket.OPEN, socket.CLOSING, socket.CLOSED], [0, 1, 2, 3]);
  assert.equal(socket.readyState, socket.CONNECTING);
  assert.equal(socket.url, url);
  assert.equal(socket.protocol, '');
  assert.equal(socket.binaryType, 'blob');
  assert.throws(() => socket.send('early'), { name: 'InvalidStateError' });
  assert.equal(requests[0].method, 'network.websocket.connect');
  assert.deepEqual(requests[0].params, { url, ...options });
  const opened = [], messages = [], closed = [];
  socket.onopen = function (event) { opened.push([this, event.target, this.readyState]); };
  socket.onmessage = event => messages.push(event.data);
  const removed = () => messages.push('removed');
  socket.addEventListener('message', removed);
  socket.removeEventListener('message', removed);
  socket.addEventListener('close', event => closed.push([event.code, event.reason, event.wasClean]));
  reply(requests[0], { socketId: 'ws-1' });
  await tick();
  assert.equal(socket.readyState, socket.CONNECTING);
  emit('open', { protocol: 'v1' });
  emit('open');
  assert.deepEqual(opened, [[socket, socket, socket.OPEN]]);
  assert.equal(socket.protocol, 'v1');

  const bytes = Uint8Array.of(0, 1, 255, 2);
  socket.send('你好');
  socket.send(bytes.buffer);
  socket.send(bytes.subarray(1, 3));
  socket.send(new DataView(bytes.buffer, 2, 1));
  assert.deepEqual(requests.slice(1).map(r => r.params), [
    { socketId: 'ws-1', binary: false, data: '你好' },
    { socketId: 'ws-1', binary: true, data: 'AAH/Ag==' },
    { socketId: 'ws-1', binary: true, data: 'Af8=' },
    { socketId: 'ws-1', binary: true, data: '/w==' },
  ]);
  for (const request of requests.slice(1)) {
    assert.equal(request.method, 'network.websocket.send');
    const { binary, data } = request.params;
    reply(request, { bytes: Buffer.byteLength(data, binary ? 'base64' : 'utf8') });
  }
  emit('message', { binary: false, data: '你好' });
  emit('message', { binary: true, data: 'Af8=' });
  socket.binaryType = 'arraybuffer';
  emit('message', { binary: true, data: 'AAH/Ag==' });
  assert.equal(messages[0], '你好');
  assert.ok(messages[1] instanceof Blob);
  assert.deepEqual(new Uint8Array(await messages[1].arrayBuffer()), bytes.slice(1, 3));
  assert.deepEqual(messages[2], bytes.buffer);

  socket.close(3000, 'done');
  assert.equal(socket.readyState, socket.CLOSING);
  socket.send('late');
  socket.close();
  assert.equal(requests.length, 6);
  assert.equal(requests[5].method, 'network.websocket.close');
  assert.deepEqual(requests[5].params, { socketId: 'ws-1', code: 3000, reason: 'done' });
  reply(requests[5], { closed: true });
  emit('close', { code: 3000, reason: 'done', wasClean: true });
  emit('close', { code: 1006 });
  emit('message', { binary: false, data: 'late' });
  assert.equal(socket.readyState, socket.CLOSED);
  assert.deepEqual(closed, [[3000, 'done', true]]);
  assert.equal(messages.length, 3);
});

test('close before the ID is issued suppresses open and sends the first close exactly once', async t => {
  const { gm, requests, reply, emit } = fixture(t);
  const socket = gm.network.createWebSocket(url);
  const events = [];
  socket.onopen = socket.onclose = socket.onmessage = e => events.push(e.type);
  socket.close();
  socket.close(4000);
  assert.equal(socket.readyState, socket.CLOSING);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].params, { url });
  reply(requests[0], { socketId: 'ws-1' });
  emit('open');
  await tick();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].method, 'network.websocket.close');
  assert.deepEqual(requests[1].params, { socketId: 'ws-1', code: 1000, reason: '' });
  emit('open');
  emit('message', { binary: false, data: 'late' });
  emit('close', { code: 1000, reason: '', wasClean: false });
  reply(requests[1], undefined, { code: 'CONNECTION_CLOSED' });
  await tick();
  assert.deepEqual(events, ['close']);
});

test('connect rejection emits error then one abnormal close, including during cancellation', async t => {
  const { gm, requests, reply } = fixture(t);
  for (const code of ['PERMISSION_DENIED', 'INVALID_REQUEST', 'NETWORK_BLOCKED', 'RESOURCE_LIMIT_EXCEEDED']) {
    const events = [];
    const socket = gm.network.createWebSocket(url);
    socket.onerror = e => { events.push([e.type, e.code]); socket.close(); };
    socket.onclose = e => events.push([e.type, e.code, e.reason, e.wasClean]);
    if (code === 'NETWORK_BLOCKED') socket.close();
    reply(requests.at(-1), undefined, { code, message: code });
    await tick();
    assert.equal(socket.readyState, socket.CLOSED);
    assert.deepEqual(events, [['error', code], ['close', 1006, '', false]]);
  }
  assert.equal(requests.length, 4);
});

test('same-turn handshake error preserves HTTP status and the host close event', async t => {
  const { gm, requests, reply, emit } = fixture(t);
  const socket = gm.network.createWebSocket(url);
  const events = [];
  socket.addEventListener('error', e => {
    events.push([e.code, e.message, e.httpStatus]);
    socket.close();
  });
  socket.onclose = e => events.push([e.code, e.reason, e.wasClean]);
  reply(requests[0], { socketId: 'ws-1' });
  emit('error', { code: 'HANDSHAKE_FAILED', message: 'Handshake failed', httpStatus: 403 });
  emit('close', { code: 1006, reason: '', wasClean: false });
  await tick();
  emit('error', { code: 'CONNECTION_CLOSED' });
  emit('close', { code: 1006 });
  assert.deepEqual(events, [['HANDSHAKE_FAILED', 'Handshake failed', 403], [1006, '', false]]);
  assert.equal(requests.length, 1);
});

test('WebSocket send and close limits are measured in bytes before transport', async t => {
  const { gm, requests, reply, emit } = fixture(t);
  const socket = gm.network.createWebSocket(url);
  reply(requests[0], { socketId: 'ws-1' });
  await tick();
  emit('open');
  for (const data of ['😀'.repeat(16384) + 'a', new Uint8Array(65537)]) {
    assert.throws(() => socket.send(data), { code: 'PAYLOAD_TOO_LARGE' });
  }
  assert.throws(() => socket.send({}), TypeError);
  for (const code of [1001, 2999, 3000.5, 5000]) {
    assert.throws(() => socket.close(code), { name: 'InvalidAccessError' });
  }
  assert.throws(() => socket.close(1000, '你'.repeat(42)), { name: 'SyntaxError' });
  assert.equal(requests.length, 1);
  assert.equal(socket.readyState, socket.OPEN);
  socket.send('😀'.repeat(16384));
  socket.send(new Uint8Array(65536));
  socket.close(4999, '你'.repeat(41));
  assert.equal(requests.length, 4);
  reply(requests[1], { bytes: 65536 });
  reply(requests[2], { bytes: 65536 });
  reply(requests[3], { closed: true });
  emit('close', { ...requests[3].params, wasClean: true });
});

test('sockets isolate concurrent IDs and expire on runtime replacement, stop or SDK close', async t => {
  const { gm, app, requests, reply, emit } = fixture(t);
  const a = gm.network.createWebSocket(url);
  const b = gm.network.createWebSocket(url);
  reply(requests[1], { socketId: 'ws-2' });
  reply(requests[0], { socketId: 'ws-1' });
  await tick();
  emit('open', {}, 6);
  emit('open', { socketId: 'ws-2' });
  assert.equal(a.readyState, a.CONNECTING);
  assert.equal(b.readyState, b.OPEN);
  app.__memoPluginEmit({ name: 'runtime.lifecycleChanged', data: { state: 'suspended' }, runtimeGeneration: 7 });
  assert.equal(b.readyState, b.OPEN);
  app.__memoPluginBootstrap('replacement', 8);
  assert.equal(a.readyState, a.CLOSED);
  assert.equal(b.readyState, b.CLOSED);
  const next = gm.network.createWebSocket(url);
  reply(requests[2], { socketId: 'ws-1' });
  await tick();
  emit('open', {}, 7);
  assert.equal(next.readyState, next.CONNECTING);
  emit('open', {}, 8);
  assert.equal(next.readyState, next.OPEN);
  app.__memoPluginEmit({ name: 'runtime.lifecycleChanged', data: { state: 'stopped' }, runtimeGeneration: 8 });
  assert.equal(next.readyState, next.CLOSED);
  app.__memoPluginBootstrap('restart', 9);
  const last = gm.network.createWebSocket(url);
  reply(requests[3], { socketId: 'ws-1' });
  await tick();
  gm.close();
  assert.equal(last.readyState, last.CLOSED);
  assert.equal(requests[4].method, 'network.websocket.close');
  assert.equal(requests[4].runtimeGeneration, 9);
});

test('a first frame immediately after the ID and open cannot overtake open', async t => {
  const { gm, requests, reply, emit } = fixture(t);
  const socket = gm.network.createWebSocket(url);
  const events = [];
  socket.onopen = () => events.push('open');
  socket.onmessage = event => events.push(event.data);
  reply(requests[0], { socketId: 'ws-1' });
  emit('open');
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
    emit('message', { binary: false, data: String(i) });
  }
  await tick();
  assert.deepEqual(events, ['open', '0', '1', '2', '3', '4']);
});

test('revocation during send terminates the socket even if host events are blocked', async t => {
  const { gm, requests, reply, emit } = fixture(t);
  const events = [];
  const socket = gm.network.createWebSocket(url);
  socket.onerror = socket.onclose = event => events.push([event.type, event.code]);
  reply(requests[0], { socketId: 'ws-1' });
  await tick();
  emit('open');
  socket.send('first');
  reply(requests[1], undefined, { code: 'RATE_LIMITED' });
  await tick();
  assert.equal(socket.readyState, socket.OPEN);
  socket.send('second');
  reply(requests[2], undefined, { code: 'PERMISSION_DENIED' });
  await tick();
  assert.equal(socket.readyState, socket.CLOSED);
  assert.deepEqual(events, [['error', 'RATE_LIMITED'], ['error', 'PERMISSION_DENIED'], ['close', 1006]]);
});

test('SDK teardown releases a pending ID and prevents reconnection from the close callback', async t => {
  const { gm, requests, reply } = fixture(t);
  const socket = gm.network.createWebSocket(url);
  let reconnect;
  socket.onclose = () => { reconnect = gm.network.createWebSocket(url); };
  gm.close();
  assert.equal(socket.readyState, socket.CLOSED);
  reply(requests[0], { socketId: 'ws-1' });
  await tick();
  assert.equal(reconnect.readyState, reconnect.CLOSED);
  assert.deepEqual(requests.map(r => r.method), ['network.websocket.connect', 'network.websocket.close']);
  assert.deepEqual(requests[1].params, { socketId: 'ws-1' });
});
