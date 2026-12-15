# Audio Capture Lab

Audio Capture Lab is the reference Web plugin for the complete native glasses
audio API. It is strictly paired with the `audio_capture_lab` GMP so the
glasses show the same foreground application while capture or playback owns
the audio channel.

The example intentionally provides no browser-microphone fallback and sends no
audio to a server. It exists to expose the exact Host contract:

- the Host exposes only `openCapture()` and always returns
  `ReadableStream<AudioChunk>` over the SDK's transferable
  binary MessagePort path, never Bridge JSON or Base64;
- the short-recording tab uses the Web SDK-only `openRecording()` helper, which
  immediately consumes that same stream and returns bounded Opus bytes to H5;
- `captureState` drives native capture UI; playback is ordinary H5 `<audio>`;
- short-recording playback uses local PCM WAV decoding, even when the browser
  advertises Ogg/Opus support, to avoid native Ogg media timeline overestimates
  (WebKit bug 293310). WAV length follows collected samples, not the configured
  maximum or Host wall-clock duration. The bundled pure JavaScript decoder
  needs no network/WASM/eval grant;
- hiding or backgrounding the Web plugin does not call `stop()` or abort an
  opening capture; capture continues until the user stops it, a user-selected
  duration limit is reached, the page is actually unloaded, or the Host/system
  ends the plugin runtime;
- a single click on the glasses asks the Web plugin to stop active audio, while
  a long press exits the GMP and lets the Host release the paired runtime.

The default UI shows only capture mode, pickup mode, noise reduction, and the
stream profile. Detailed timing, queue, overflow, backpressure, capability,
and event data remain available in collapsed advanced and diagnostics panels.
Recording mode presents only duration, Opus frame count, and encoded size;
stream-only chunk, queue, drop, and discontinuity metrics stay hidden until
real-time streaming is selected.
When the page is hidden or the Host reports `suspended`, `stopped`, or
`failed`, the status-dot animation stops and phone metrics and the event list
pause. During suspension, capture and glasses synchronization can continue.
Stream diagnostics keep counting frames, drops, and discontinuities while
capture is active. When the page is visible and the Host allows rendering, the
phone shows the latest metrics and buffered lifecycle, stop, and error events.
English and Chinese are selected from the header; each run initially follows
the phone language and a manual switch lasts only for that run.

## Parameters demonstrated

Common capture options:

- the five active `pickupMode` values, with `frontBalanced` selected by default;
- native `noiseReduction` on/off;
- fixed Opus, 16 kHz, mono format;
- `AbortSignal` cancellation.

Short recording demonstrates the Web SDK's 1-15 second, 750-frame, and 64 KiB
in-page limits plus H5 playback of the transferred Opus recording. These are
not Host capture modes or Host-side recording buffers.
Short recording checks elapsed whole seconds every 500 ms, independently of audio
arrival. A changed second sends immediately, with no additional page timeout.
SDK audio progress shares the same second gate, so it remains an extra trigger
without duplicate per-second updates. In-flight updates coalesce to the latest
state and drain directly after ACK; missed seconds are never replayed. WebKit
background suspension can still delay both paths.
A normal
stream-end callback also finalizes the recording if the separate Host stopped
event is delayed; concurrent stop notifications are coalesced.
The short-recording clock is capped at the resolved duration limit while
background terminal notifications are pending.

Real-time capture demonstrates `interactive`, `balanced`, `reliable`, and `custom`
profiles. Custom mode exposes 20-200 ms chunks, a 100-5000 ms Host queue,
`drop-oldest`, `drop-newest`, or `error` overflow behavior, and an optional
1 second to 1 hour duration. A diagnostic consumer delay deliberately applies
backpressure so developers can observe queue latency, dropped frames, and
discontinuities.

## Run

Build both halves from the Plugin Open Platform root:

```sh
# Ubuntu/macOS
./build.py

# Windows PowerShell
py build.py
```

In Desktop Studio, select the Audio Capture Lab Web plugin and its automatically
paired Audio Capture Lab GMP. Desktop Studio uses the computer microphone: it
can validate parameter transport, binary streaming, backpressure, state, and
playback. Its `noiseReduction` option maps to the browser microphone constraint,
but it cannot reproduce the physical differences between glasses pickup modes.

Use the Android App with connected glasses for final pickup-mode and native
noise-reduction validation. Starting audio may show Host-owned consent and
recording indicators outside the WebView.

## Architecture boundary

The GMP receives only a 23-byte status packet on channel `0x414C`; audio never
passes through plugin Bluetooth messages. The Web stream consumer discards
each Opus chunk after updating metrics. Replace that isolated consumption point
with an application-owned binary network sink when building real-time
translation or assistant features.

Playback diagnostics record `playback.format` (expected `wav-pcm`) and
`playback.metadata` with the player duration and encoded frame duration. A
configured 15-second limit can yield slightly less audio due to startup and
frame delivery; no silence is added to force a 15-second file.
