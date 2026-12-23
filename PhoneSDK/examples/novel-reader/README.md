> Custom paired plugin: use the matching device plugin for this example and declare and grant device.messaging channel permissions before communicating. Package admission and controlled messaging are available again. Do not arbitrarily pair this example with the default Web Bridge; hardware functionality still requires validation with its matching device plugin.

# Smart Reader Web plugin

## Reading controls (0.4.73 / glasses v34)

Opening a book and returning to its shelf slot use a cover transition unless
reduced motion is enabled. Returning to the library keeps narration active.
Phone and glasses pause controls cancel the system speech queue and retain
the text position. Continue repeats the last reported word. If the system
voice supplies no positions, it restarts the sentence selected by the
follow-along estimate, which can differ from the audio. Edge TTS suspends
its own audio output and preserves its buffers.

Use the three controls below the text to move by page or by line in Scroll
mode. The center button controls narration while it is active, otherwise it
controls automatic page turns or scrolling. During narration, a manual phone
page turn waits for the actual glasses layout and keeps the prior playing or
paused state. Stop Speech remains in the speech panel. Remove books from the
library only. Keep the original files for reimport after clearing app data or
uninstalling MemoMind.

## Phone bookshelf (0.4.59)

Smart Reader starts on the bookshelf. Tap a cover to open a book or guide.
Importing validates and indexes the file without opening it, starting narration,
or interrupting the current book. Duplicate imports also leave the shelf open.
Nearby cards load local EPUB cover
images or PDF first-page thumbnails. PDF cover detection is approximate: blank
pages and plain small text use the generated cover, as do TXT files and missing
or unreadable images. Thumbnails are cached in memory for this session only.
Cached covers follow their file IDs across imports and deletions without waiting
for new thumbnails. Tap the trash icon below a book and confirm its title to
remove it without opening it. Built-in guides cannot be removed.
The check mark identifies the current book. Tap **Library** on the reading page to
browse the shelf. Tap the checked cover or the back button beside **My Library**
to return without reloading the book or changing playback, position, or the
glasses session. Tap the book count for import limits and storage usage.
New TXT imports detect encoding automatically; existing indexes retain their
saved encoding.

## Browse chapters on glasses (0.4.54 / glasses v32)

Pair with Smart Reader v34 (gm.novel-reader 1.15). Triple-click on compatible
firmware to browse the current book without moving the saved reading position.
The initial selection follows the spoken text during narration or the visible
chapter otherwise. Bookmarks are grouped by chapter. The phone sends a sliding
window of up to 15 titles, not the complete index. The [glasses controls and
wire format](../../../GlassSDK/examples/novel_reader/README.md) also cover HOGP.

Cancel or wait 30 seconds to return. After a selection, the phone commits the
new reading session only on a matching progress, window or image request from
the glasses. A paused voice stays paused without requesting speech for the new
chapter; a stopped voice stays stopped. The phone expires abandoned menus after
40 seconds without a refresh. A disconnect closes the menu without restarting audio.

## Manual guide playback and speech fallback (0.4.52 / glasses v31)

The User Guide button always starts at the first line in Page Turn mode.
Tapping the current guide's cover returns to it without restarting. Opening a
different guide or tapping User Guide requests narration for that session
only, subject to the audio prompt. It does not change the saved auto-read
preference. Opening an imported book still restores its own position.

As of 0.4.55, if system or Edge speech fails or times out during playback,
the phone retries after 1, 2 and 4 seconds, keeping the glasses timer paused.
Retries resume at the last reported word or the start of the passage if the
voice reports no boundaries. Completing a passage resets the retry count.
Only if all three retries fail does the phone hand the current page back to
the glasses timer at the selected interval. Pausing, stopping, losing the
connection or receiving a call cancels pending retries without forcing a turn.

## Exit from the glasses (0.4.50 / glasses v30)

Completing the long press or pressing Back/Home ends the current reading
session. The phone cancels system or Edge narration and queued speech,
acknowledges with CLOSE, saves progress, and shows a localized end screen.
The Web Bridge cannot dismiss the native App page; use the App's close
button. A disconnected phone cannot receive the exit notification.

## Chapter headers and scrolling (0.4.56)

The phone and glasses show the first chapter with text on the visible page.
A heading further down the page does not change the header. Leading blank
separators can be skipped when the visible range and cached text are available.
Bookmarks and saved progress still use the first visible line. Older glasses
can continue reporting only the first line outside narration. Switching to
Scroll shows the text and starts scrolling from the current position.

## Calls during narration (0.4.45 / glasses v26)

On firmware with call UI notifications, the glasses report the overlay opening
and closing. Both engines pause. Only previously playing narration resumes
after the call, following an 800 ms media-route delay. Edge replaces its Web
Audio output and reuses the decoded passage and queue. If autoplay is blocked,
tap Continue Narration. On older firmware or if sound is still missing, tap
Read from Current Position to reopen the output. Ordinary backgrounding is not
a phone call. The phone still accepts protocol 1.8 without these notifications.

## Narrated EPUB illustrations (0.4.61 / glasses v33)

**Show illustrations during narration** is on by default and saved on the phone.
With the glasses display enabled, the phone stages supported EPUB illustrations
while speaking the preceding text. Both speech engines stop at the image marker.
The glasses show a one-second text notice in the glasses language, then the
illustration for five seconds. The phone resumes on the next text after the
glasses dismiss the image. From 0.4.63, Edge TTS synthesizes and decodes a
short passage during the slide, without starting playback or highlighting.
System TTS prepares the text and waits for dismissal before calling speak.
No spoken prompt is inserted. Unavailable images
and timed-out transfers are skipped. Disabling the switch keeps narration
text-only and does not change ordinary full-screen illustration pages.
TXT and PDF narration remain text-only.

Phone 0.4.40 and glasses v22 use the name Smart Reader for TXT, EPUB and
text-based PDF reading. The plugin ID, storage keys and `gm.novel-reader`
protocol remain unchanged.

## Voice and speed changes (0.4.39)

During playback, choosing a different voice or narration speed (0.5× to 2× in 0.1× steps) restarts
narration at the latest spoken position. Otherwise, changing either setting
does not start playback or send text to Edge TTS. This includes choosing
**Not now**, stopping, pausing and reaching the end of a book. Continue keeps
any retained audio; new settings apply to the next passage not already queued.

## Narration sentence highlight (0.4.35 / glasses 19)

Phone preview and glasses text highlight the current spoken sentence. Online
word timings or system speech boundary events map through the source's original
UTF-8 offsets; engines without boundary events use the existing approximate
progress estimate. Sentence boundaries include Chinese/English terminators and
closing quotation marks, with decimal points retained inside a sentence. A very
long sentence split across bounded synthesis passages highlights the current
passage portion. Highlight updates coalesce and are sent only when the selected
range changes, not on every audio tick. Display delay/failure does not pause audio.

The new additive command 10 is documented in the glasses README. Both packages
must be updated to gm.novel-reader 1.8. It does not alter the Host/Bridge ABI.
Preview uses text nodes and mark elements, keeping user book HTML inert. Pausing
retains the current range; stopping, ending or switching books clears it. On the
glasses, a crossing sentence is clipped to each page and retained across FOLLOW
page updates. Hidden/call-covered text remains hidden while state can update.

Checks: reader-highlight.test.mjs, test_reader_highlight.c (including existing
call-UI/lifecycle tests), and RV32 preview frame comparisons for applying/clearing
selection. Physical timing, optical contrast and lock-screen behavior still need
device testing.

## Lock screen and background (0.4.34)

Page visibility changes and the Host suspended lifecycle state no longer pause
narration. A session whose user has already enabled audio may finish preparing
and begin while hidden. An unanswered enable-audio dialog waits for a visible
page. The glasses narration toggle can pause/resume while the phone page is
hidden. Explicit pause/stop, connection loss, denied permissions, failed runtime
states and actual page teardown retain their existing handling. The plugin
cannot prevent an OS or App host from freezing its WebView/audio process;
physical lock-screen and background execution must be checked on each host.

## Start narration confirmation (0.4.31)

Before the first automatic narration in a newly opened reader, an in-page
confirmation offers Enable narration and Not now. Enable resumes Web Audio
directly in the phone click handler, then continues once playback is unlocked
and the book/glasses are ready. Not now (or dismissing with Escape/Back) turns
automatic narration off and saves that preference; explicit manual reading
remains available. Other page clicks no longer unlock and start automatic audio.
The Chinese and English built-in instructions now begin with their User Guide
heading and explain this choice.

## Built-in instructions (0.4.30)

The User Guide button opens the built-in Chinese or English guide in the reader,
including when imported novels occupy the library. The revised guide covers PDF
text-layer support and limits, initial online-audio activation, primary-button
single/double/long presses, exit cancellation, and optional host-mapped accessory
navigation. Its new built-in file identities ensure old saved indexes are not
reused for the expanded text. No imported book or saved bookmark is removed.

## Online audio activation (0.4.29)

WebView autoplay policy can require a phone gesture before the first online
voice playback. A newly opened reader waits with an explicit enable-audio hint
instead of starting and immediately reporting a blocked/paused state. A trusted
phone click unlocks Web Audio synchronously; when ready, pending automatic
narration can continue. Later playback waits for an in-flight AudioContext resume
before declaring audio blocked. Explicit pause/stop and background handling still
apply. If the host denies playback, the reader retains its position and shows
the failure. A glasses/Bluetooth input does not grant phone user activation.

## PDF import (0.4.28)

The existing custom `novel_reader` glasses companion is reused without changing
the gm.novel-reader 1.7 protocol. Phone-side PDF.js extracts UTF-8 text, and the
glasses receive the same bounded text windows used for local layout. PDF text
supports page-based contents, reading progress, bookmarks, scroll/page modes,
font selection, and the existing narration pipeline. TXT/EPUB import is retained.

PDF resources and CMaps are bundled locally; no online converter or OCR service
is used. Import accepts files up to 128 MiB (since 0.4.33), at most 10000 pages, 512 KiB extracted
text per page and 16 MiB extracted text overall. The parser temporarily retains
the PDF binary and one parsed document. Only four extracted text pages are
cached; text is extracted again on demand after reopening. Page positions are
stored in the existing paginated chapter index, not as a whole-book string in
Bridge storage. Cached PDF objects are released on reader teardown or when
switching away from the PDF.

This is text reflow, not a PDF page viewer. Reading order depends on the PDF's
text layer; multi-column layouts may not extract in natural novel order. Original
font/layout/illustrations are not preserved. Empty/image-only pages are skipped,
and their count is shown after import. An entirely scanned PDF is rejected with
an OCR explanation. Password-required PDFs are rejected with a specific message.
The text extractor disables dynamic code evaluation and WebAssembly. The bundled
PDF.js release and Apache-2.0 notice are under `vendor/pdfjs/`.

Verify with `node --test tools/test/reader-pdf.test.mjs` from `PhoneSDK/`, then
import a text-layer PDF on the phone and check contents navigation, resume,
font/page controls and narration against the matching glasses package. Simulator
and unit checks do not establish physical-device compatibility or memory use.

Version 0.4.18 imports user-selected TXT and reflowable EPUB novels through the Host Bridge and
stores the selected source files in the App's private plugin directory. The
phone plugin normalizes book text to UTF-8 and serves bounded text windows to
the paired `novel_reader.gmp`. For EPUB, JPEG and PNG resources referenced by
the reading spine become standalone illustration pages. The phone decodes,
scales and converts each requested illustration to a full-screen GRAY_4 frame,
then sends it in acknowledged row tiles. The glasses plugin owns font
measurement, wrapping, automatic scrolling, page continuity, illustration
presentation, and device input. It never persists novel data.
If an Android lifecycle race invalidates a newly issued short-lived file
ticket, the reader transparently requests a fresh ticket before reporting an
error.

## Persistent library

Version 0.4.18 restyles native selects with a muted dark-green palette, compact
13–14px text, a consistent arrow and visible keyboard focus. Controls retain
44px touch targets. Native popup styling remains partly controlled by the phone
OS/WebView. Speech, saved preferences and glasses v17 compatibility are unchanged.

As of 0.4.56, new books default to Page Turn and new users start with
automatic narration enabled and System TTS. Saved engine, switch and book-mode choices
are respected. Previously saved Scroll books must be switched to Page Turn for
narration, or enable the automatic narration switch explicitly to change mode.

Version 0.4.16 removes explanatory copy below narration settings and switches
and shortens voice/rate labels. Loading, playback and error status remain.
Behavior and the glasses v17 requirement are unchanged.

### Speech controls and display switches (0.4.15, glasses v17 required)

Update both components: phone 0.4.15 requires `gm.novel-reader` 1.7 from glasses
v17. During narration, glasses single-click now pauses/resumes the retained
speech source instead of restarting the auto-turn timer or destroying narration.
Phone state acknowledges the request; both Edge and system voices use the same
toggle. A suspended/hidden phone page or disconnected glasses cannot resume
speech. Browser autoplay restrictions may still require tapping Continue on the
phone. Ordinary glasses auto-scroll/turn controls are unchanged outside narration.

**Automatic narration** defaults on for new users. Startup restores the saved
setting and voice selection but waits for a book selection before reading. Choosing
**Not now** disables automatic narration across restarts. Enabling it switches the
current book to Page Turn mode and starts when glasses report progress; later
book opens start automatically. Pause remains paused, Stop cancels the pending
auto-start, and disabling the switch stops speech. Errors do not auto-retry.
The current spoken-passage preview on the phone has been removed; playback and
loading controls and the ordinary book preview remain.

**Auto-read** and **Display on glasses** cannot both be off. Enable one before
disabling the other. Declining automatic narration or restoring older settings
with both switches off enables the display instead of starting speech.

**Display on glasses** defaults on. Turning it off
hides novel text, chapter/progress labels and image rendering without
stopping speech. Internal layout/text synchronization continues so enabling it
shows the current tracked position. This is content visibility, not hardware
screen power control or exiting the glasses plugin. Playback and bookmark
icons (glasses v27) briefly appear even when the text is hidden. Long-hold
exit feedback remains available. Current EPUB images are requested again when revealed.

### Faster Edge start and loading feedback (0.4.14)

Edge narration starts with a short passage: 30–60 CJK characters, or roughly
80–160 English characters (usually 15–25 words), preferring a sentence ending.
The second passage uses 200–400 characters; subsequent passages retain the
bounded 800–1200 character policy. Short book endings may contain less text.
The next passage is requested while the first is still synthesizing, not only
after playback starts. At most two synthesis/audio entries remain in flight.
This reduces the initial amount of synthesis; it cannot eliminate network or
service latency and does not guarantee gapless playback on a slow connection.

The phone shows a localized spinner/status while loading text, preparing or
synthesizing speech, downloading/decoding audio, and waiting between passages.
Background prefetch does not replace the current playback status. Stop/pause,
engine changes, disconnection and errors clear loading and cancel stale work.
System TTS segmentation remains unchanged. UTF-8 book offsets, speech-boundary
follow-along and automatic page turns are retained; synthesis completion alone
does not advance the displayed page. No changes to glasses v16 are needed.

### System and Edge TTS (0.4.12)

Select **System TTS** (the default) or **Edge TTS (online)** under Read Aloud.
Both use the existing audio-first follow-along and automatic page-turn path.
Changing engines stops current/queued speech; press Read from Current Position
to restart. The engine and each engine's voice choice are saved independently.
System voices still come from the phone. Version 0.4.73 includes 158 Edge roles:
the original 14 Chinese and 30 English voices plus 114 across 13 more languages.
The list shows locale and gender. Original role identities and automatic defaults
(Xiaoxiao/Aria) are unchanged. Automatic language matching and 0.5–2x speed remain.
`edge-voices.js` records the service catalog snapshot checked on 2026-12-23;
listing is not a guarantee of permanent service availability or a playback test
of every voice. No catalog request is required at plugin startup.

Online narration checks for `network.websocket.connect` before
each connection. Supported Apps connect to Microsoft's read-aloud service
through the Bridge with a User-Agent scoped to that handshake. Browser Studio
and older Apps use the browser's native WebSocket with its default headers.
Online narration needs the optional network grant and audio playback permission.
A denied Bridge request stops synthesis without a native retry. The error log
can include a Bridge code and HTTP status, such as `HANDSHAKE_FAILED (HTTP 403)`.
The unofficial endpoint may reject either connection. Select System TTS to
use the phone's speech engine instead.

Edge sends the current passage and one prefetched passage to Microsoft. Each
passage is bounded to 1200 Unicode code points and 3 MiB compressed audio; decoded
audio exists only for the current/next passage. Word timings drive existing
UTF-16-to-book-offset tracking. Missing/unmappable timings use the existing
explicitly approximate tracking. Following-page display requests never block
audio. The next passage is synthesized/decoded while the current one plays;
network latency can still create a gap if prefetch is not ready in time.
Pause, stop, engine/book changes, disconnect and lifecycle suspension cancel
current/queued work and invalidate late callbacks. Continue restarts at the last
reported word. No audio is stored persistently.

`edge-token.js` adapts LGPL-3.0-only code from
`rany2/edge-tts@cb000db4fc6ca508faf482ca4aa889f225835622`; its source and license
copies are included in this package. `edge-direct.js` extends the previously
tested direct-lab transport with long passages, rate and word metadata.
No changes to the glasses protocol or companion v16 are required.

### Narration voices (0.4.73)

System and Edge TTS filter voices by the main language of the book: Chinese,
English, Japanese, Korean, Russian, Arabic, Thai, Hindi, French, German,
Spanish, Italian, Portuguese, Vietnamese or Indonesian. Each engine remembers
the voice for each language independently. Unrecognized books show all voices.
Automatic remains available even before the system loads its voices.

The reader samples decoded TXT, EPUB or PDF text during indexing. Older indexes
use the first reading window loaded after upgrading. Detection runs locally
using the bundled franc-min 6.2.0 model and script/word cues. It does not
send samples to a server. Online playback still sends text for synthesis.
The result is independent of the interface language and stays fixed across
chapters. Short, mixed or closely related languages can be misidentified.
See [third-party notices](vendor/franc-min-notice.txt) for model attribution.

The voice selector lists actual system/browser voices with their language and
local/online indicator. Automatic matches the text language. An explicit choice
uses that voice and its language. See **Voice and speed changes** above for
when the choice takes effect. The choice is saved through
Bridge storage using a stable voice identity, not a list index. If a saved voice
is missing, the UI explains the automatic fallback and retains the preference
for when that voice returns. Delayed `voiceschanged` events refresh the list.
For System TTS, no extra voices or voice cloning are installed. Availability
depends on the phone's speech engine. Edge roles are listed separately.

### Audio-first continuous narration (0.4.11)

Read Aloud is available only in Page Turn mode. The Test Voice button has been
removed. Only initial positioning waits for a glasses layout reply. Each TTS
request now contains up to 1200 Unicode code points (at most 2400 UTF-16 units),
preferring a sentence/word boundary after 800 characters. These segments span
multiple screen pages; page turns do not stop, restart, or replace the utterance.
One following segment is queued ahead. File reads and memory remain bounded;
the entire novel is never queued. EPUB illustration markers are omitted.

Spoken UTF-16 boundary positions map back to original UTF-8 book offsets even
after soft wraps and image markers are removed. FOLLOW requests are serialized
and coalesced independently of playback. Slow/failed display replies warn but
do not stop audio; actual disconnection and lifecycle suspension still pause it.
If the engine reports no boundary positions after two seconds, the UI explicitly
labels approximate tracking, using elapsed time and rate (5 CJK or 14 other
UTF-16 units per second at 1x). This is not measured speech progress and can drift.
Real boundary events take precedence. Audio continuity takes priority over exact
page synchronization; the prior guarantee of reading a whole page before turning
does not apply to estimated tracking.

Pausing cancels current and queued system speech; resume uses the last reported
word or the estimated current sentence start when no positions are available. Automatic
timed page turns remain paused. Changing mode stops narration. Use glasses v16;
no new native protocol/firmware is required by this update. The previous page
preview command is no longer used by phone 0.4.11. Segment transitions can still
have engine-specific gaps; queueing does not provide a pre-rendered audio cache.

### System language (0.4.49 / glasses v29)

The phone follows the glasses UI language, not the phone app setting directly.
Chinese tags (`zh`, `zh-*`, `zh_*`) select Simplified Chinese; other languages
select English. The phone requests the language before selecting the first
guide, on reconnect and on runtime resume. It retries once after 600 ms.
If disconnected, unsupported, or unanswered after 1.5 seconds, the UI uses
the WebView's primary `navigator.languages` / `navigator.language` preference.
Late replies from the current watch and subsequent glasses language changes
update the UI without replacing an open book or restarting narration.
Labels, narration statuses, confirmations and known errors are localized.
Unknown Host error details remain verbatim for diagnosis. Book narration
follows the actual text.

Original book titles, chapters and prose are not translated. TXT index v2 marks
generated "Full Text" headings for localization; existing TXT books are reindexed
on next open, preserving saved progress/bookmarks. No extra fonts or firmware
ABI changes are required. Use phone 0.4.6 with glasses v14 for bilingual UI.

### Browser speech behavior

Grant `audio.playback`, open a TXT or EPUB book, and select Read from Current
Position in the Read Aloud panel. The browser speaks bounded multi-page passages,
continues across windows and chapters, and skips EPUB illustration markers.
Only bounded text windows and up to two passages are held for narration.
Display page boundaries still come from the glasses layout.

Pause Narration cancels speech, avoiding unreliable native pause/resume engines.
Continue resumes at the last reported UTF-16 speech boundary, potentially
repeating that word. If the engine supplies no boundaries, it replays the passage.
This changes spoken text only, not raw UTF-8 book offsets or displayed position.
Stop Speech clears the narration session. Speed ranges from 0.5x to 2x; see
**Voice and speed changes** above for timing. The panel displays the
current passage. Displayed/saved reading positions update on FOLLOW acknowledgement;
speech does not wait for those replies. Auto-scroll is paused.
This is whole-page follow-along, not word-by-word highlighting. Blank space
and illustration markers are skipped. Stop leaves automatic scrolling paused.

Opening/deleting a book or explicitly changing pages, chapters, or bookmarks
stops old narration. Manual glasses movement also stops narration when its
progress report arrives. Disconnection, page hiding and runtime suspension pause narration; returning does not
automatically resume. Closing the plugin cancels pending speech. Old file reads
and speech callbacks cannot enter a new narration session. File read failures
pause for explicit retry; speech failures fall back to timed page turns. Late/duplicate engine
callbacks cannot advance another page. Playback timeout scales with text length
and rate (2–10 minutes); startup has a separate timeout. No continuous playback
guarantee is made for OS TTS latency, online synthesis or Bluetooth transport.

This uses `speechSynthesis`, not the Edge TTS service, and does not export MP3.
Online system voices may send text to their provider. Voice availability and
output routing belong to the phone/Host. Long-session playback, lock-screen
behavior and output through glasses require physical-device verification.
Requires the reader glasses plugin v16, protocol 1.6. Update BOTH packages in Studio.
Initial alignment failure pauses narration. Later tracking failures warn without
interrupting audio; text/engine errors still pause for retry.

Reference: https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis

The Web plugin declares `files.user-selected` and `storage` permissions and
uses the corresponding Bridge APIs:

- `files.pick` imports a user-selected TXT or EPUB into App-managed private storage.
- `files.list` rebuilds the bookshelf after plugin or App restart.
- `files.openRead` opens a runtime-bound raw binary stream. File bytes bypass
  Bridge JSON and Base64, and the plugin never retains a resource URL or a
  temporary picker URI.
- `storage.get` and `storage.set` persist metadata, progress, bookmarks, font,
  speed, and playback state under a key derived from the stable `fileId`.
- `files.delete` removes the source file, then the plugin removes its matching
  key-value state.

The plugin does not impose a per-book size limit or a book-count limit. The
Host App owns the private file quota and currently advertises a 400 MiB total
limit. The page displays current Host-reported usage.

Versions through 0.1.11 stored books in WebView IndexedDB. Those records do not
contain the stable App `fileId` required by the new storage model, and a safe
automatic migration is not possible. After upgrading to 0.3.0, import each
previous book once. Its old IndexedDB progress and bookmarks cannot be restored.

## Reader behavior

The phone synchronizes the exact title from the parsed directory with the
glasses. The frameless reading view shows that title at bottom left and reading
progress at bottom right. The phone controls and status messages use English;
novel text and detected chapter titles remain in their original language.

The phone page shows only a compact excerpt near the current reading offset.
On first TXT import the plugin scans the binary stream once to detect encoding
and build a persistent chapter/byte index without retaining the full novel. On
first EPUB import it reads the ZIP directory, package document, navigation and
spine documents to build a logical text/image index. During
reading it opens only the source range needed for the next glasses text window
and keeps a small six-window memory cache. Reopening an indexed book does not
rescan or load the full file. Reading progress is persisted at a throttled
interval together with its source-window anchor. The bookmark dialog can open
or delete individual saved positions. Deleting a bookmark updates that book's
metadata immediately without changing the current reading position.

EPUB support intentionally targets reflowable EPUB2/EPUB3 books. It supports
UTF-8 XHTML content plus JPEG and PNG `<img>` resources. As of 0.4.53, books
with only Adobe or IDPF font obfuscation can be read using device fonts.
Embedded fonts are ignored, not decrypted. Fixed-layout books, DRM-protected
content, ZIP64 archives, SVG illustrations, animated images,
CSS background images, audio and video are rejected or omitted. Illustration
pages use the saved page-turn interval even while surrounding text is in
continuous scroll mode.

Reading mode is saved separately for each book. `Scroll` is the default and
moves a fixed five-line page continuously. `Page Turn` fills the available
glasses display and replaces the complete page without a transition. Its
separate interval picker supports 4 through 20 seconds and defaults to 10.

The three automatic scrolling presets are 8, 16, and 24 pixels per second.
Saved settings from the earlier 4/8/12 profile are migrated once on open.

Supported input encodings are UTF-8, UTF-16 LE/BE, and GB18030. Automatic
detection prefers BOM information, then UTF-16 byte patterns, UTF-8, and
GB18030.

## Test and package

Browser Studio includes a local file-picker adapter for Bridge and UI checks.
Its in-memory private files survive plugin-frame reloads, but not a full Studio
page restart. Use an App Host implementing the `files.*` Bridge contract for
end-to-end phone import, App restart, and plugin-upgrade persistence checks:

```sh
node tools/run-browser-studio.mjs --plugin examples/novel-reader
```

Desktop Studio can load this directory together with the GlassSDK
`novel_reader.gmp` to test text transfer, device-side wrapping, scrolling,
controls, and privacy cleanup.

Build the Web plugin package from `PhoneSDK`:

```sh
node tools/build-mmpkg.mjs examples/novel-reader dist/novel-reader-0.4.73.mmpkg
```
