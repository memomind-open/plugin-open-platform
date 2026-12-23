# Smart Reader

## Narrated page turns (v34 / phone 0.4.64 / gm.novel-reader 1.15)

Command 15 contains version 1, command, session and request ID (big-endian
uint32 each), and a direction byte (5 previous, 6 next). The glasses use
their layout and page history and return FOLLOW_READY (event 6) with that
request ID and the actual byte range, after any required window arrives.
At a boundary the same page is acknowledged. The phone preserves paused
speech and only restarts active narration after a matching reply. Normal
page and line controls continue to use command 3.

## Narrated illustrations (v33 / phone 0.4.61 / gm.novel-reader 1.14)

The phone stages one 384 × 224 GRAY_4 EPUB illustration in page mode. The
glasses preserve the current text page underneath an LVGL 1.1 overlay.
After the preceding speech ends, show a localized one-second notice, then
the image for five seconds. Closing the overlay releases the phone's speech
queue. Pause, a hidden display, calls, contents, exit or disconnect clear it.
Ordinary reading still uses full-screen image commands 6 and 7.

Command 14: version byte 1, command byte, session and transfer token (both
nonzero big-endian uint32), part byte, optional pixels. Parts 0–5 carry 7168
bytes each in order, high nibble first. Part 6 requests display only after
all parts; part 7 cancels. Event 11 echoes the same header without pixels
for each accepted part and notice start. Part 7 reports dismissal. The phone
waits at most three seconds for a pending transfer at the speech boundary,
three seconds for notice acceptance, and seven seconds for dismissal.

## Contents (v32 / phone 0.4.54 / gm.novel-reader 1.13)

The five-row menu uses an arrow for selection, a dot for the current chapter
and a bookmark for chapters with saved positions. It pauses page turns,
scrolling and narration. Confirm to read from the selected chapter's start;
cancel or wait 30 seconds to return to the same position. The previous
play/pause state and hidden reading display are preserved.

| Device | Open | Move | Confirm | Cancel |
| --- | --- | --- | --- | --- |
| Glasses primary button | Triple | Single down, double up | Triple | Hold |
| Keyboard / remote | Menu | Up/down; left/right or Page Up/Down move five | Select | Back or Menu |
| Mouse | Middle | Wheel | Left | Right or middle |
| Gamepad | Y | D-pad; L1/R1 move five | A | B or Y |
| Two-button pager | Hold previous | Tap previous/next | Hold next | Hold previous |

Triple-click requires firmware that reports it. The optional Input extension
provides KEY, REL and ABS events. Legacy host buttons remain usable without
it. Pager holds require paired down/up events at least 600 ms apart on
Prev/Next or non-keyboard, non-gamepad Page Up/Down. Keyboard Page Up/Down
remain page keys. Accessory support depends on the keys mapped by the host.

### Wire additions

Version byte 1, big-endian integers and zero-based indexes. Existing Host ABI
and Bridge versions are unchanged.

- Event 10 (0x4E53): version, event, session u32, operation u8, menu token u32,
  value u32. Operations: 1 open (visible byte), 2 prefetch (index), 3 select
  (index), 4 cancel, 5 keep alive (every 12 seconds).
- Command 12 (0x4E52): version, command, session, token, total, current and
  first index (each u32), count u8, then up to 15 entries: bookmark flag u8,
  title length u8 and at most 96 UTF-8 bytes. The range centers on the requested
  index, clamped at both ends. Stale replies do not replace the cache.
- Command 13 (0x4E52): version, command, old session u32, token u32, narration
  u8 (0 off, 1 playing, 2 paused), then a complete WINDOW message with a new
  session and the first bytes of the chosen chapter.

Version 31 shows the 3-second exit countdown over an opaque full-screen
panel. Releasing early restores the reader, including hidden-display mode,
and requests a fresh image if necessary. The page timer resets when speech
takes over so that a speech failure can restore the full reading interval.

Version 30 (gm.novel-reader 1.12) sends ACTION 5 (exit) on a completed
long press or Back/Home. Its existing 11-byte ACTION envelope carries the
book session (or the locale watch token before opening a book) and visible
UTF-8 offset. The phone acknowledges with CLOSE using the same token.
The glasses retry every 150 ms for up to 600 ms, then exit locally even
without an acknowledgement. Releasing before the countdown ends cancels exit.

Version 29 (gm.novel-reader 1.11) lets the phone follow the glasses UI language
before a book is opened. WATCH_LOCALE on 0x4E52 is six bytes: version 1, command
11, and a nonzero big-endian u32 token. LOCALE on 0x4E53 returns version 1,
event 9, the same token, and a byte: 0 unavailable, 1 Chinese, 2 English.
The watch replies immediately, then only on changes. A busy send is retried
at the next locale check. The token is independent of book sessions and is
replaced by a new watch or cleared on disconnect or stop.

Version 28 (gm.novel-reader 1.10) starts scrolling from the visible line when
switching from Page Turn to Scroll. Delayed narration state messages no longer
pause scrolling. A manual pause still takes precedence.

On 0x4E52, CONTROL 13 with value 1 opts this session into extended PROGRESS
events on 0x4E53. The original 12 bytes are unchanged; bytes 12–15 contain
the exclusive UTF-8 end offset (u32 big-endian) of the visible page, including
fully scrolled-in text lines but not offscreen prefetch. Value 0 or a new OPEN
restores 12-byte events. FOLLOW_READY already includes its own page range.

Version 26 adds optional CALL_UI (gm.novel-reader 1.9), sent on 0x4E53:
7 bytes, wire version 1, event 8, session u32 big-endian, active u8 (0/1).
The glasses report call overlay transitions during narration and retry busy
sends after 250 ms. No caller data is sent. An accepted send is not an App
acknowledgement. Firmware without system events continues reading without
call notifications. Older readers ignore the new event.

Version 25 reserves separate areas above the text for a single clipped chapter
title, an LVGL line icon and right-aligned progress. Pause stays visible;
play and bookmark feedback last 1.5 seconds. Bookmarking while paused restores
the pause icon afterwards. No font symbols or changes to pagination are needed.

Version 23 suppresses EPUB image requests and cancels partial image reception
while narration is playing or paused. Stopping narration on an illustration
requests a fresh frame. Normal reading still displays illustrations.

Version 22 updates the display name to Smart Reader. The plugin ID, protocol
and reading controls are unchanged.

Version 21 increases spoken/unspoken contrast: the current sentence stays at
0xFF, while other novel text uses 0x30 gray (previously 0x60). Clearing narration
selection restores normal brightness. Protocol and phone compatibility are unchanged.

Version 20 changes the glasses focus style to bright spoken text on a transparent
selection background, with other novel text dimmed to 0x60 gray. Clearing the
highlight restores normal 0xFF text. Phone protocol 1.8 and all range/position
messages remain unchanged; existing phone 0.4.35 or later can use this GMP.

Version 19 adds sentence highlighting for phone 0.4.35, protocol 1.8. On channel
0x4E52, HIGHLIGHT command 10 is exactly 14 bytes: wire version 1, command 10,
session u32, inclusive start UTF-8 book-byte offset u32, exclusive end offset u32,
all integers big-endian. Start/end zero clears selection; otherwise start < end
<= total book bytes. Missing/wrong sessions, invalid ranges and lengths are
rejected without changing state. Transport success is not a display ACK; this
message has no separate application reply and never blocks audio.

The selection intersects both retained text pages and converts UTF-8 byte ranges
to LVGL character positions, preserving CJK and supplementary Unicode characters.
Newly laid-out pages reapply the latest range, including a sentence crossing a
page boundary. Since version 20 selected text stays bright without a background;
other novel text is dimmed while a highlight range is active.
images are not selected. Pause retains selection. Stop, new book/session,
disconnect, manual navigation and teardown clear it. FOLLOW itself retains the
range for automatic audio tracking. Selection APIs are optional at runtime:
Hosts without them keep ordinary text reading. Core Host/Bridge ABI is unchanged.

Version 17 adds speech controls and content visibility for phone 0.4.15, protocol
1.7. Existing wire version and Host ABI are unchanged. CONTROL (command 3,
9 bytes: version, command, session u32, control u8, value u16; big-endian)
adds control 11 NARRATION_STATE: 0 off, 1 playing/preparing, 2 paused. It keeps
timed scrolling/turning stopped. While nonzero, a primary single-click emits
ACTION (event 3, existing 11-byte layout) with action 4 TOGGLE_NARRATION rather
than changing progress. The phone toggles speech and acknowledges with control
11; failed/disconnected sends must not imply successful playback. Session reset
clears narration mode. Outside narration, the original button behavior remains.

Control 12 DISPLAY_VISIBLE takes 0 hidden or 1 visible. It hides plugin-owned
novel objects and suppresses direct image writes while retaining protocol ACKs,
layout and audio-follow positions. Revealing an image requests a fresh frame.
It does not hide the Host root or power off the screen. Exit-hold feedback remains
usable. Bad values, lengths and sessions are rejected; visibility does not change
narration or reading position. Update both packages together for these controls.

Version 16 adds a non-mutating next-page query for phone 0.4.10 (protocol 1.6).
PEEK_PAGE command 9 on 0x4E52 uses the same 14-byte layout as FOLLOW.
PAGE_PREVIEW event 7 on 0x4E53 uses the same 18-byte layout as FOLLOW_READY,
with the requested offset and the prepared next page's end offset. An end of
zero means unavailable. Session, nonzero request ID, length, and offset are
validated. It neither changes the visible page nor initiates a window transfer.
The phone may queue one page of speech ahead; current-page speech completion
sends FOLLOW in parallel with starting queued speech. Audio may lead the display.
The firmware Host ABI and existing commands are unchanged.

Version 14 includes English and Simplified Chinese UI in the same GMP. It reads
the optional Host `locale_get` when starting and every second: `zh`, `zh-*`,
and `zh_*` (case-insensitive) select Chinese; all other, missing or failed
locales use English. Play/pause, bookmark confirmation, exit countdown and the
generated "Full Text" heading follow the glasses system language. Book text
and author-supplied chapter names are unchanged. If the locale is unavailable,
the phone uses its WebView language. No new ABI or firmware requirement.
An empty CHAPTER payload title requests the localized "Full Text" heading.

Version 13 adds protocol 1.5 follow-along for phone reader 0.4.5. Existing
commands remain compatible; the firmware Host ABI is unchanged.

On channel 0x4E52, FOLLOW (command 8) is 14 bytes: wire version 1, command,
session u32, nonzero request ID u32, UTF-8 offset u32 (all integers big-endian).
It pauses automatic scrolling, reuses cached text when possible, and otherwise
requests a normal text window at that offset.
After layout, FOLLOW_READY (event 6 on 0x4E53) is 18 bytes: wire version 1,
event, session u32, request ID u32, visible page start u32, page end u32.
This confirms the exact rendered page range, not a physical display scanout
timestamp. The first page and non-prefetched fallback wait for this reply;
phone 0.4.10 can start a prequeued page while FOLLOW is in flight. Timeouts stop
speech and require explicit retry. There is no per-word highlighting.

This glasses plugin receives bounded UTF-8 windows from the paired Web plugin,
wraps them with the firmware font, and performs continuous vertical scrolling
locally. EPUB JPEG/PNG illustrations are represented by markers in that logical
text stream. When a marker becomes the current page, the glasses request a
600 x 350 GRAY_4 frame and commit its acknowledged row tiles atomically through
the Host framebuffer. Novel text and images are never written to persistent
storage. Only the text pages, one incoming text window, and the currently
presented Host framebuffer exist in volatile memory, and plugin-owned buffers
are cleared on disconnect, suspend, stop, or exit.

The reading view has no title or border. Its only status line shows the exact
directory title on the left and reading progress on the right, above the text.

Automatic scrolling batches display movement to 10 frames per second and only
updates the progress label when its percentage changes, reducing long-running
CPU load and repeated label allocations without changing reading speed.
The bottom-aligned reading viewport displays five scrolling text lines at a
time, directly below the chapter and progress status line.
The implementation uses the Host libc extension for memory operations and
formatting, avoiding private libc replacements and redundant window clearing.

Controls:

- Up / scroll up: move up one rendered line.
- Down / scroll down: move down one rendered line.
- Page up / page down: move one rendered page.
- Left / right: request the previous / next chapter from the phone.
- Primary single click: pause or resume automatic scrolling.
- Primary double click: save a bookmark on the phone.
- Primary long press: show the exit countdown.
- Release before the countdown completes: cancel exit.
- Back / Home: exit immediately.

Head gestures are intentionally not used, so normal head movement cannot
start or complete the exit countdown.

With the reading display hidden, v27 briefly shows playback and bookmark icons
without revealing the chapter, progress or book text. A double click shows the
bookmark for 1.5 seconds if the Host accepts the request for transmission.
The phone confirms storage separately.

Automatic scrolling uses 8, 16, or 24 pixels per second for the slow,
standard, and fast presets respectively.
An illustration is a standalone page and remains visible for the configured
page-turn interval before automatic reading continues. Up/Page Up returns to
the previous page; Down/Page Down advances past the illustration.

Build from the GlassSDK root:

Version 15 reduces narration page-turn work: FOLLOW reuses the current or
prefetched page (including when its original text window has been replaced),
and sends READY before preparing/requesting the following page. Repeated
requests do not duplicate an in-flight text-window prefetch. Protocol 1.5 and
the Host ABI are unchanged; use with phone package 0.4.9 or later. The phone
still waits for the current page's speech to finish before requesting a turn.
Bluetooth round-trip and system TTS startup latency remain device-dependent.

```sh
python3 build.py build --example novel_reader
```

On Windows PowerShell use `py build.py build --example novel_reader`. The GMP
is written to `build-host/.build/novel_reader/novel_reader.gmp`.
