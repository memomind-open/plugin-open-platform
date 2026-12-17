import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

import {
  AUDIO_LAB_STATE_CHANNEL,
  encodeAudioLabState,
} from '../../examples/audio-capture-lab/device-protocol.js';
import { StreamMetrics } from '../../examples/audio-capture-lab/stream-metrics.js';
import { createI18n } from '../../examples/audio-capture-lab/i18n.js';

const root = fileURLToPath(new URL('../..', import.meta.url));

test('short recording time stays within its limit while background stop notifications are delayed', async () => {
  const plugin = await readFile(`${root}/examples/audio-capture-lab/plugin.js`, 'utf8');
  const clock = plugin.slice(plugin.indexOf('function currentElapsedMs()'),
    plugin.indexOf('function deviceStateModel()'));
  const context = { operationStartedAt: 100, performance: { now: () => 23100 },
    currentCaptureMode: 'recording', currentCapture: { resolvedOptions: { maxDurationMs: 5000 } } };
  assert.equal(runInNewContext(`${clock}\ncurrentElapsedMs()`, context), 5000);
  context.currentCaptureMode = 'stream';
  assert.equal(runInNewContext(`${clock}\ncurrentElapsedMs()`, context), 23000);
});

test('short recording audio drives device sync without interval ticks and ignores obsolete sessions', async () => {
  const plugin = await readFile(`${root}/examples/audio-capture-lab/plugin.js`, 'utf8');
  const startCapture = plugin.slice(plugin.indexOf('async function startCapture()'),
    plugin.indexOf('async function stopCapture('));
  let now = 100;
  let onProgress;
  let onEnded;
  let stopCalls = 0;
  let finishStop;
  const stopResult = new Promise((resolve) => { finishStop = resolve; });
  let renders = 0;
  const syncs = [];
  const context = {
    audioAvailable: true, deviceConnected: true, captureOpening: false,
    currentCapture: undefined, playbackActive: false, captureGeneration: 0,
    selectedMode: 'recording', lastDeviceMetricSync: 0, finalStreamMetrics: undefined,
    metrics: { reset() {} }, renderRecordingMetrics() { renders += 1; },
    renderStreamMetrics() {}, ui: { finalResult: {}, resolvedOptions: {} },
    AbortController, performance: { now: () => now },
    buildCaptureOptions: () => ({ maxDurationMs: 5000 }),
    setLabState() {}, t: (key) => key, logEvent() {}, updateControls() {},
    asJson: JSON.stringify, syncDeviceState: () => syncs.push(0),
    currentElapsedMs: () => now - 100,
    applyFinalResult() {},
    gm: { audio: { async openRecording(options) {
      onProgress = options.onProgress;
      onEnded = options.onEnded;
      return { sessionId: 'recording-1', resolvedOptions: {}, stop() {
        stopCalls += 1;
        return stopResult;
      } };
    } } },
  };
  const stopCapture = plugin.slice(plugin.indexOf('async function stopCapture('),
    plugin.indexOf('function abortCapture()'));
  const syncRecordingSecond = plugin.slice(plugin.indexOf('function syncRecordingSecond()'),
    plugin.indexOf('function scheduleDeviceSync('));
  await runInNewContext(`let stoppingCapture;\n${syncRecordingSecond}\n${startCapture}\n${stopCapture}\nstartCapture();`, context);
  const initialRenders = renders;
  now = 1100;
  onProgress();
  assert.deepEqual(syncs, [0]);
  assert.equal(renders, initialRenders + 1);
  now = 1200;
  onProgress();
  assert.deepEqual(syncs, [0]);
  now = 2100;
  onProgress();
  assert.deepEqual(syncs, [0, 0]);
  // No native stopped event or interval tick: the binary stream alone ends capture.
  onEnded();
  onEnded();
  assert.equal(stopCalls, 1);
  finishStop({ durationMs: 2000 });
  await new Promise(setImmediate);
  assert.equal(context.currentCapture, undefined);
  assert.equal(context.operationStartedAt, 0);
  context.captureGeneration += 1;
  now = 3100;
  onProgress();
  assert.deepEqual(syncs, [0, 0]);
});

test('Audio Capture Lab encodes one bounded big-endian GMP state packet', () => {
  const packet = encodeAudioLabState({
    state: 'streaming', mode: 'stream', pickupMode: 'frontFocus',
    profile: 'interactive', noiseReduction: true, voice: 'deep',
    elapsedMs: 65_432, chunkCount: 123, droppedFrameCount: 7,
    queueLatencyMs: 250, errorCode: 'none', language: 'zh',
  });
  assert.equal(AUDIO_LAB_STATE_CHANNEL, 0x414c);
  assert.equal(packet.byteLength, 23);
  assert.deepEqual([...packet.slice(0, 8)], [1, 3, 2, 5, 1, 1, 2, 0]);
  const view = new DataView(packet.buffer);
  assert.equal(view.getUint32(8, false), 65_432);
  assert.equal(view.getUint32(12, false), 123);
  assert.equal(view.getUint32(16, false), 7);
  assert.equal(view.getUint16(20, false), 250);
  assert.equal(packet[22], 1);
});

test('Audio Capture Lab stream metrics aggregate chunk and drop metadata', () => {
  let now = 1000;
  const metrics = new StreamMetrics(() => now);
  now = 1200;
  metrics.add({
    sequence: 4, timestampUs: 80_000, durationMs: 40, frameCount: 2,
    frameLengths: [40, 42], droppedFrameCount: 3, discontinuity: true,
    queueLatencyMs: 18, data: new Uint8Array(82),
  });
  now = 1400;
  metrics.add({
    sequence: 5, timestampUs: 120_000, durationMs: 40, frameCount: 2,
    frameLengths: [41, 41], droppedFrameCount: 0, discontinuity: false,
    queueLatencyMs: 9, data: new Uint8Array(82),
  });
  const snapshot = metrics.snapshot();
  assert.equal(snapshot.chunkCount, 2);
  assert.equal(snapshot.frameCount, 4);
  assert.equal(snapshot.byteCount, 164);
  assert.equal(snapshot.droppedFrameCount, 3);
  assert.equal(snapshot.discontinuityCount, 1);
  assert.equal(snapshot.latestSequence, 5);
  assert.equal(snapshot.maxQueueLatencyMs, 18);
});

test('Audio Capture Lab stays on the native binary audio path', async () => {
  const plugin = await readFile(`${root}/examples/audio-capture-lab/plugin.js`, 'utf8');
  const manifest = JSON.parse(await readFile(`${root}/examples/audio-capture-lab/manifest.json`, 'utf8'));
  const gmp = await readFile(`${root}/../GlassSDK/examples/audio_capture_lab/audio_capture_lab.c`, 'utf8');
  assert.deepEqual(manifest.permissions, [
    { name: 'audio.capture', required: true },
    { name: 'audio.playback', required: false },
    { name: 'device.events', required: true, scope: { types: ['button', 'connection'] } },
    { name: 'device.info', required: true },
    { name: 'device.messaging', required: false, scope: { channels: [0x414c] } },
  ]);
  assert.equal(manifest.deviceRequirements.requiredPluginId, 'com.memomind.demo.audio-capture-lab');
  assert.match(plugin, /session\.stream\.getReader\(\)/);
  assert.match(plugin, /await reader\.read\(\)/);
  assert.doesNotMatch(plugin, /for await\s*\(/);
  assert.doesNotMatch(plugin, /dataBase64|\bbtoa\s*\(/);
  assert.match(gmp, /AUDIO_LAB_STATE_CHANNEL UINT16_C\(0x414C\)/);
  assert.doesNotMatch(gmp, /AudioChunk|openCapture|opus/i);
});

test('Audio Capture Lab does not expose transport implementation copy in the UI', async () => {
  const html = await readFile(`${root}/examples/audio-capture-lab/index.html`, 'utf8');
  assert.doesNotMatch(html, /No Base64|不使用 Base64|data-i18n="stream\.chip"/);
});

test('Audio Capture Lab keeps advanced controls collapsed by default', async () => {
  const html = await readFile(`${root}/examples/audio-capture-lab/index.html`, 'utf8');
  assert.match(html, /<details class="advanced-section">/);
  assert.match(html, /<details class="advanced-section" id="stream-advanced">/);
  assert.match(html, /<details class="panel diagnostics-panel">/);
  assert.doesNotMatch(html, /<details[^>]*\sopen(?:\s|>)/);
});

test('Audio Capture Lab covers every visible label in English and Chinese', async () => {
  const html = await readFile(`${root}/examples/audio-capture-lab/index.html`, 'utf8');
  const keys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((match) => match[1]);
  const environment = (language) => ({
    navigator: { language },
  });
  const english = createI18n(environment('en-US'));
  const chinese = createI18n(environment('zh-CN'));
  assert.ok(keys.length > 40);
  for (const key of keys) {
    assert.notEqual(english.t(key), key, `missing English translation: ${key}`);
    assert.notEqual(chinese.t(key), key, `missing Chinese translation: ${key}`);
  }
  assert.equal(english.language, 'en');
  assert.equal(chinese.language, 'zh');
});

test('Audio Capture Lab starts and switches language without browser storage', () => {
  const translatedNodes = [
    { dataset: { i18n: 'language.switch' }, textContent: '' },
  ];
  const document = {
    documentElement: { lang: '' },
    querySelectorAll: () => translatedNodes,
  };
  const environment = {
    navigator: { language: 'en-US' },
    document,
    get localStorage() {
      throw new DOMException('Blocked by the plugin sandbox', 'SecurityError');
    },
  };

  const i18n = createI18n(environment);
  i18n.apply();
  assert.equal(i18n.language, 'en');
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(translatedNodes[0].textContent, '中文');

  i18n.toggle();
  assert.equal(i18n.language, 'zh');
  assert.equal(document.documentElement.lang, 'zh-CN');
  assert.equal(translatedNodes[0].textContent, 'EN');
});

test('Audio Capture Lab exposes only the five active pickup modes', async () => {
  const html = await readFile(`${root}/examples/audio-capture-lab/index.html`, 'utf8');
  const values = [...html.matchAll(/<option value="(frontFixed|meetingAuto|nonWearerFocus|frontBalanced|frontFocus|unchanged)"/g)]
    .map((match) => match[1]);
  assert.deepEqual(values, [
    'frontFixed', 'meetingAuto', 'nonWearerFocus', 'frontBalanced', 'frontFocus',
  ]);
  assert.match(html, /<option value="frontBalanced"[^>]* selected>/);
});

test('Audio Capture Lab plays transferred Opus in H5 without native playback methods', async () => {
  const html = await readFile(`${root}/examples/audio-capture-lab/index.html`, 'utf8');
  const plugin = await readFile(`${root}/examples/audio-capture-lab/plugin.js`, 'utf8');
  assert.doesNotMatch(html, /voice-effect|playback\.voice|voice\.(?:original|cute|deep|overlord)/);
  assert.doesNotMatch(plugin, /voiceEffect|voice\.(?:cute|deep|overlord)/);
  assert.match(plugin, /createRecordingPlayer\(ui\.recordingPlayer, opusRecordingToOgg, \{ preferWav: true \}\)/);
  assert.match(plugin, /recordingPlayback\.play\(recordingResult\)/);
  assert.doesNotMatch(plugin, /gm\.audio\.(?:playRecording|stopPlayback)/);
});

test('Audio Capture Lab separates recording results from stream-only metrics', async () => {
  const html = await readFile(`${root}/examples/audio-capture-lab/index.html`, 'utf8');
  const plugin = await readFile(`${root}/examples/audio-capture-lab/plugin.js`, 'utf8');
  assert.match(html, /id="recording-metrics"/);
  assert.match(html, /id="recording-metric-duration"/);
  assert.match(html, /id="recording-metric-frames"/);
  assert.match(html, /id="recording-metric-bytes"/);
  assert.match(html, /id="stream-metrics"[^>]*class="[^"]*hidden|class="[^"]*hidden[^"]*"[^>]*id="stream-metrics"/);
  assert.match(plugin, /renderRecordingMetrics\(result\)/);
  assert.match(plugin, /result\.frameCount\.toLocaleString\(\)/);
  assert.match(plugin, /formatBytes\(result\.opusBytes\)/);
  assert.match(plugin, /streamMetrics\.classList\.toggle\('hidden', mode !== 'stream'\)/);
});

test('Audio Capture Lab cleans up on unload and accepts explicit stop actions', async () => {
  const plugin = await readFile(`${root}/examples/audio-capture-lab/plugin.js`, 'utf8');
  assert.doesNotMatch(plugin, /pagehide/);
  assert.doesNotMatch(plugin, /Audio Capture Lab lifecycle ended/);
  assert.match(plugin, /const telemetryTimer = window\.setInterval/);
  assert.match(plugin, /window\.addEventListener\('beforeunload', cleanup, \{ once: true \}\)/);
  assert.match(plugin, /window\.clearInterval\(telemetryTimer\)/);
  assert.match(plugin, /captureAbortController\?\.abort\('Audio Capture Lab page unloaded'\)/);
  assert.match(plugin, /if \(currentCapture\) void currentCapture\.stop\(\)\.catch\(\(\) => \{\}\)/);
  assert.match(plugin, /recordingPlayback\.stop\(\)/);
  assert.match(plugin, /ui\.stopCapture\.addEventListener\('click', \(\) => void stopCapture\('phone-button'\)\)/);
  assert.match(plugin, /event\.action === 'single'\) void stopActiveOperation\('glasses-button'\)/);
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function createAudioCaptureLab({
  hidden = true,
  ready = Promise.resolve(),
  lifecycle = Promise.resolve({ state: 'running' }),
} = {}) {
  const plugin = await readFile(`${root}/examples/audio-capture-lab/plugin.js`, 'utf8');
  const elements = new Map();
  const createElement = () => ({
    children: [],
    dataset: {},
    classList: { toggle() {} },
    addEventListener() {},
    append(...children) { this.children.push(...children); },
    prepend(child) { this.children.unshift(child); },
    querySelector() { return this.label ??= createElement(); },
  });
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, createElement());
    return elements.get(id);
  };
  const document = Object.assign(new EventTarget(), {
    hidden,
    documentElement: createElement(),
    createElement,
    querySelector: element,
    querySelectorAll: () => [],
  });
  const setHidden = (hidden) => {
    document.hidden = hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const renderingSuspended = () => document.documentElement.dataset.renderingSuspended;
  let now = 100;
  let controller;
  let onLifecycle;
  let onButton;
  let poll;
  let sync;
  let cleanup;
  let stopCalls = 0;
  let readyFinished = false;
  let lifecycleRequests = 0;
  const packets = [];
  const stream = new ReadableStream({ start(value) { controller = value; } });
  const session = {
    sessionId: 'stream-1',
    resolvedOptions: {},
    stream,
    async stop() {
      stopCalls += 1;
      controller.close();
      return { sessionId: this.sessionId };
    },
  };
  const context = {
    StreamMetrics: class extends StreamMetrics { constructor() { super(() => now); } },
    AUDIO_LAB_STATE_CHANNEL, encodeAudioLabState, AbortController,
    createI18n: () => ({ apply() {}, t: (key) => key, language: 'en' }),
    createRecordingPlayer: () => ({ stop() {} }),
    opusRecordingToOgg() {},
    createGMPlugin: () => ({
      async ready() {
        await ready;
        readyFinished = true;
      },
      on(name, listener) {
        assert.equal(name, 'runtime.lifecycleChanged');
        onLifecycle = listener;
        return () => { onLifecycle = undefined; };
      },
      runtime: {
        getCapabilities: async () => ({
          audio: { transport: 'message-port', payload: 'binary-envelope-v1' },
        }),
        getLifecycleState() {
          assert.equal(readyFinished, true);
          lifecycleRequests += 1;
          return lifecycle;
        },
      },
      audio: { onCaptureState() {}, openCapture: async () => session },
      device: {
        getInfo: async () => ({ connected: true }),
        subscribeEvents: async () => {},
        onButton(listener) { onButton = listener; },
        onConnection() {},
      },
      plugin: { sendMessage: async (_channel, packet) => packets.push(new DataView(packet.buffer)) },
    }),
    document,
    performance: { now: () => now },
    window: {
      addEventListener(_name, listener) { cleanup = listener; },
      setInterval(listener) { poll = listener; },
      setTimeout(listener) { sync = listener; },
      clearInterval() {},
      clearTimeout() {},
    },
  };
  runInNewContext(plugin.replace(/^import .*;\n/gm, ''), context);
  await new Promise(setImmediate);
  const addChunk = async (sequence, discontinuity = false) => {
    now += 1000;
    controller.enqueue({
      sequence, discontinuity, droppedFrameCount: discontinuity ? 2 : 0,
      timestampUs: sequence * 40_000, durationMs: 40, frameCount: 2,
      frameLengths: [40, 40], queueLatencyMs: sequence, data: new Uint8Array(80),
    });
    await new Promise(setImmediate);
  };
  return {
    element,
    setHidden,
    renderingSuspended,
    packets,
    addChunk,
    get stopCalls() { return stopCalls; },
    get lifecycleRequests() { return lifecycleRequests; },
    get listeningForLifecycle() { return Boolean(onLifecycle); },
    advanceTime(milliseconds) { now += milliseconds; },
    startStream: () => runInNewContext('setMode("stream"); startCapture();', context),
    emitLifecycle: (state) => onLifecycle({ state }),
    pressGlassesButton: () => onButton({ action: 'single' }),
    poll: () => poll(),
    sync: () => sync(),
    cleanup: () => cleanup(),
  };
}

test('suspension pauses phone telemetry while streaming and glasses controls continue', async () => {
  const lab = await createAudioCaptureLab();
  const { addChunk, element, emitLifecycle, renderingSuspended, setHidden } = lab;
  const log = element('#event-log');
  assert.equal(renderingSuspended(), 'true');
  assert.equal(log.children.length, 0);
  setHidden(false);
  assert.equal(renderingSuspended(), undefined);
  assert.ok(log.children.some((entry) => entry.children[1].textContent === 'runtime.ready'));
  await lab.startStream();
  await addChunk(1);
  const eventCount = log.children.length;
  setHidden(true);
  assert.equal(renderingSuspended(), 'true');
  await addChunk(2, true);
  lab.poll();
  lab.sync();
  assert.equal(element('#metric-chunks').textContent, '1');
  assert.equal(log.children.length, eventCount);
  assert.equal(lab.packets.at(-1).getUint32(12), 2);
  assert.equal(lab.packets.at(-1).getUint32(16), 2);
  assert.equal(lab.stopCalls, 0);

  emitLifecycle('suspended');
  emitLifecycle('suspended');
  setHidden(false);
  assert.equal(renderingSuspended(), 'true');
  assert.equal(element('#metric-chunks').textContent, '1');
  assert.equal(log.children.length, eventCount);
  emitLifecycle('running');
  assert.equal(renderingSuspended(), undefined);
  assert.equal(element('#metric-chunks').textContent, '2');
  assert.equal(element('#metric-frames').textContent, '4');
  assert.equal(element('#metric-dropped').textContent, '2');
  assert.equal(element('#metric-discontinuities').textContent, '1');
  assert.equal(element('#metric-latency').textContent, '2 ms');
  assert.match(element('#last-chunk').textContent, /sequence=2/);
  assert.equal(log.children.length, eventCount + 2);
  emitLifecycle('running');
  assert.equal(log.children.length, eventCount + 2);

  emitLifecycle('suspended');
  assert.equal(renderingSuspended(), 'true');
  setHidden(true);
  await addChunk(3);
  lab.pressGlassesButton();
  await new Promise(setImmediate);
  assert.equal(lab.stopCalls, 1);
  assert.equal(element('#metric-chunks').textContent, '2');
  lab.advanceTime(60_000);
  emitLifecycle('running');
  assert.equal(renderingSuspended(), 'true');
  assert.equal(element('#metric-chunks').textContent, '2');
  setHidden(false);
  assert.equal(renderingSuspended(), undefined);
  assert.equal(element('#metric-chunks').textContent, '3');
  assert.equal(element('#metric-elapsed').textContent, '00:03');
  assert.ok(log.children.some((entry) => entry.children[1].textContent === 'capture.stop'));
  lab.cleanup();
  assert.equal(lab.listeningForLifecycle, false);
  setHidden(true);
  assert.equal(renderingSuspended(), undefined);
});

test('initial lifecycle snapshot holds visible phone telemetry until the suspended host resumes', async () => {
  const ready = deferred();
  const lifecycle = deferred();
  const lab = await createAudioCaptureLab({ hidden: false, ready: ready.promise, lifecycle: lifecycle.promise });
  const metric = lab.element('#metric-chunks');
  const log = lab.element('#event-log');
  assert.equal(lab.lifecycleRequests, 0);
  ready.resolve();
  await new Promise(setImmediate);
  assert.equal(lab.lifecycleRequests, 1);
  assert.equal(lab.element('#lab-state').dataset.state, 'ready');
  assert.equal(lab.renderingSuspended(), 'true');

  await lab.startStream();
  await lab.addChunk(1);
  lab.poll();
  lab.sync();
  assert.equal(metric.textContent, undefined);
  assert.equal(log.children.length, 0);
  assert.equal(lab.packets.at(-1).getUint32(12), 1);

  lifecycle.resolve({ state: 'suspended' });
  await new Promise(setImmediate);
  assert.equal(lab.renderingSuspended(), 'true');
  assert.equal(metric.textContent, undefined);
  assert.equal(log.children.length, 0);

  lab.emitLifecycle('running');
  assert.equal(lab.renderingSuspended(), undefined);
  assert.equal(metric.textContent, '1');
  assert.ok(log.children.some((entry) => entry.children[1].textContent === 'runtime.ready'));
  assert.ok(log.children.some((entry) => entry.children[1].textContent === 'stream.open'));
  lab.cleanup();
});

test('live lifecycle events take precedence over an in-flight startup snapshot', async (t) => {
  for (const [eventState, staleState, suspended] of [
    ['running', 'suspended', undefined],
    ['suspended', 'running', 'true'],
  ]) {
    await t.test(`${eventState} event ignores a stale ${staleState} snapshot`, async () => {
      const lifecycle = deferred();
      const lab = await createAudioCaptureLab({ hidden: false, lifecycle: lifecycle.promise });
      assert.equal(lab.lifecycleRequests, 1);
      lab.emitLifecycle(eventState);
      assert.equal(lab.renderingSuspended(), suspended);
      const log = lab.element('#event-log');
      const eventCount = log.children.length;

      lifecycle.resolve({ state: staleState });
      await new Promise(setImmediate);
      assert.equal(lab.renderingSuspended(), suspended);
      assert.equal(log.children.length, eventCount);
      lab.cleanup();
    });
  }
});

test('a failed lifecycle lookup falls back to visibility and live events', async () => {
  const lifecycle = deferred();
  const lab = await createAudioCaptureLab({ hidden: false, lifecycle: lifecycle.promise });
  assert.equal(lab.lifecycleRequests, 1);
  assert.equal(lab.renderingSuspended(), 'true');
  lifecycle.reject(new Error('Lifecycle snapshot unavailable'));
  await new Promise(setImmediate);
  assert.equal(lab.renderingSuspended(), undefined);
  assert.equal(lab.element('#lab-state').dataset.state, 'ready');
  assert.ok(lab.element('#event-log').children.some((entry) => entry.children[1].textContent === 'runtime.ready'));
  lab.setHidden(true);
  assert.equal(lab.renderingSuspended(), 'true');
  lab.setHidden(false);
  assert.equal(lab.renderingSuspended(), undefined);
  lab.emitLifecycle('suspended');
  assert.equal(lab.renderingSuspended(), 'true');
  lab.cleanup();
});

test('an initial lifecycle response arriving after unload has no effect', async () => {
  const lifecycle = deferred();
  const lab = await createAudioCaptureLab({ hidden: false, lifecycle: lifecycle.promise });
  assert.equal(lab.lifecycleRequests, 1);
  lab.cleanup();
  assert.equal(lab.listeningForLifecycle, false);
  const suspended = lab.renderingSuspended();
  const log = lab.element('#event-log');
  const eventCount = log.children.length;

  lifecycle.resolve({ state: 'running' });
  await new Promise(setImmediate);
  assert.equal(lab.renderingSuspended(), suspended);
  assert.equal(log.children.length, eventCount);
});

test('Audio Capture Lab exits the GMP on primary LONG and VERY_LONG actions', async () => {
  const gmp = await readFile(`${root}/../GlassSDK/examples/audio_capture_lab/audio_capture_lab.c`, 'utf8');
  assert.match(gmp, /GM_PLUGIN_BUTTON_ACTION_LONG\s*\|\|[\s\S]*GM_PLUGIN_BUTTON_ACTION_VERY_LONG/);
  assert.match(gmp, /self->host->app_exit\(\)/);
});

test('500ms recording poll sends changed seconds directly without waiting for audio or catch-up', async () => {
  const plugin = await readFile(`${root}/examples/audio-capture-lab/plugin.js`, 'utf8');
  const gate = plugin.slice(plugin.indexOf('function syncRecordingSecond()'),
    plugin.indexOf('function scheduleDeviceSync('));
  const timer = plugin.slice(plugin.indexOf('const telemetryTimer ='), plugin.indexOf('function cleanup()'));
  let poll, elapsedMs = 0;
  const sends = [];
  const context = {
    currentCapture: {}, currentCaptureMode: 'recording', deviceConnected: true,
    lastRecordingSyncSecond: -1, currentElapsedMs: () => elapsedMs,
    syncDeviceState: () => sends.push(Math.floor(elapsedMs / 1000)),
    renderRecordingMetrics() {},
    window: { setInterval(callback, interval) { assert.equal(interval, 500); poll = callback; } },
  };
  runInNewContext(`${gate}\n${timer}`, context);
  poll(); elapsedMs = 500; poll(); elapsedMs = 1000; poll();
  runInNewContext('syncRecordingSecond()', context); // Audio and timer share the same gate.
  assert.deepEqual(sends, [0, 1]);
  elapsedMs = 4000; poll();
  assert.deepEqual(sends, [0, 1, 4]); // Report current time, never replay missed seconds.
  context.deviceConnected = false; elapsedMs = 5000; poll();
  assert.deepEqual(sends, [0, 1, 4]);
  context.deviceConnected = true; poll();
  assert.deepEqual(sends, [0, 1, 4, 5]);
  context.currentCapture = undefined; elapsedMs = 6000; poll();
  assert.deepEqual(sends, [0, 1, 4, 5]);
  context.currentCapture = {}; context.lastRecordingSyncSecond = -1; elapsedMs = 0; poll();
  assert.equal(sends.at(-1), 0);
});

test('in-flight recording sends coalesce to the latest time without a retry timer', async () => {
  const plugin = await readFile(`${root}/examples/audio-capture-lab/plugin.js`, 'utf8');
  const sync = plugin.slice(plugin.indexOf('async function syncDeviceState()'),
    plugin.indexOf('function applyProfileDefaults('));
  let release, second = 1;
  const waiting = new Promise(resolve => { release = resolve; });
  const sent = [];
  const context = {
    deviceConnected: true, deviceSyncInFlight: false, deviceSyncPending: false,
    AUDIO_LAB_STATE_CHANNEL: 1, encodeAudioLabState: value => value,
    deviceStateModel: () => second,
    gm: { plugin: { async sendMessage(channel, state) {
      sent.push(state); if (sent.length === 1) await waiting;
    } } },
  };
  const first = runInNewContext(`${sync}\nsyncDeviceState()`, context);
  second = 2; await runInNewContext('syncDeviceState()', context);
  second = 3; await runInNewContext('syncDeviceState()', context);
  release(); await first; await new Promise(setImmediate);
  assert.deepEqual(sent, [1, 3]);
});

test('stream periodic device sync and zero-delay sync dispatch directly without background setTimeout', async () => {
  const plugin = await readFile(`${root}/examples/audio-capture-lab/plugin.js`, 'utf8');
  const consumeSource = plugin.slice(plugin.indexOf('async function consumeStream('),
    plugin.indexOf('async function startCapture()'));
  assert.doesNotMatch(consumeSource, /scheduleDeviceSync\(/);
  assert.match(consumeSource, /void syncDeviceState\(\);/);

  const scheduleSource = plugin.slice(plugin.indexOf('function scheduleDeviceSync('),
    plugin.indexOf('async function syncDeviceState()'));
  const timerSource = plugin.slice(plugin.indexOf('const telemetryTimer ='),
    plugin.indexOf('function cleanup()'));

  let poll;
  let now = 1500;
  let timeoutsScheduled = 0;
  let clearedTimer = null;
  const sends = [];
  const context = {
    currentCapture: {},
    currentCaptureMode: 'stream',
    deviceSyncTimer: 42,
    lastDeviceMetricSync: 0,
    performance: { now: () => now },
    renderStreamMetrics() {},
    syncDeviceState: () => sends.push(now),
    window: {
      clearTimeout(id) { clearedTimer = id; },
      setTimeout() { timeoutsScheduled += 1; return 99; },
      setInterval(callback, interval) { assert.equal(interval, 500); poll = callback; return 1; },
    },
  };
  runInNewContext(`${scheduleSource}\n${timerSource}`, context);

  poll();
  assert.deepEqual(sends, [1500]);
  assert.equal(timeoutsScheduled, 0);

  now = 2600;
  runInNewContext('scheduleDeviceSync(0)', context);
  assert.equal(clearedTimer, 42);
  assert.deepEqual(sends, [1500, 2600]);
  assert.equal(timeoutsScheduled, 0);

  runInNewContext('scheduleDeviceSync(40)', context);
  assert.equal(timeoutsScheduled, 1);
});
