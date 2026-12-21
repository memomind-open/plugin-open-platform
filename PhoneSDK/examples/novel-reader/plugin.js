import { createGMPlugin } from './vendor/gm-plugin-web-sdk.esm.js';
import { createNarrator } from './reader-narration.js';
import { guideForLanguage } from './reader-guides.js';
import { toggleNarration, createCallRecovery, createNarrationStateSync, shouldAutoNarrate } from './reader-narration-controls.js';
import { createEdgeSpeech } from './reader-edge-speech.js';
import { createContinuousNarrationSource, createAudioFollower } from './reader-continuous.js';
import { createFollowSync } from './reader-follow.js';
import { translate as t, language, localizeStatic, createLocaleSync } from './reader-i18n.js';
import { availableVoices, voiceKey, validVoicePreference } from './reader-voices.js';
import {
  DEFAULT_SCROLL_SPEED,
  SCROLL_SPEED_PROFILE_VERSION,
  chapterIndexAt,
  migrateScrollSpeed,
  trimWindowEnd,
} from './reader-core.js';
import {
  READER_CHANNEL,
  READER_EVENT_CHANNEL,
  decodeReaderEvent,
  encodeChapter,
  encodeClose,
  encodeControl,
  encodeImageBegin,
  encodeImageTile,
  encodeLocaleRequest,
  encodeOpen,
  encodeWindow,
  readerAction,
  readerControl,
  readerMode,
} from './reader-protocol.js';
import { ReaderStorage } from './reader-storage.js';
import { createGlassesDirectory } from './reader-directory.js';
import { rgbaToGray4 } from './reader-image.js';
import {
  NOVEL_INDEX_VERSION,
  indexPersistentNovel,
  readNovelWindow,
  readNovelWindowSpan,
} from './reader-file.js';
import {
  EPUB_INDEX_VERSION,
  imageMarkerAt,
  indexPersistentEpub,
  readEpubImage,
  readEpubWindow,
} from './reader-epub.js';
import { PDF_INDEX_VERSION, indexPersistentPdf, readPdfWindow, closePdfReader } from './reader-pdf.js';
import { createHighlightSync, highlightParts, unreadRange } from './reader-highlight.js';

const element = (selector) => document.querySelector(selector);
const refreshStaticLanguage = localizeStatic();
refreshStaticLanguage();
const importButton = element('#import-button');
const importStatus = element('#import-status');
const fileImportHint = element('#file-import-hint');
const encodingSelect = element('#encoding');
const bridgeState = element('#bridge-state');
const bookList = element('#book-list');
const bookCount = element('#book-count');
const emptyState = element('#empty-state');
const readerView = element('#reader');
const bookTitle = element('#book-title');
const chapterName = element('#chapter-name');
const phonePreview = element('#phone-preview');
const phoneIllustration = element('#phone-illustration');
const progress = element('#progress');
const progressText = element('#progress-text');
const playToggle = element('#play-toggle');
const fontMode = element('#font-mode');
const readingMode = element('#reading-mode');
const scrollSpeed = element('#scroll-speed');
const scrollSpeedSetting = element('#scroll-speed-setting');
const pageIntervalSetting = element('#page-interval-setting');
const pageInterval = element('#page-interval');
const pageIntervalValue = element('#page-interval-value');
const pushButton = element('#push-to-glasses');
const status = element('#status');
const dialog = element('#list-dialog');
const dialogTitle = element('#dialog-title');
const dialogList = element('#dialog-list');

const decoder = new TextDecoder();
const encoder = new TextEncoder();
const PROGRESS_SAVE_INTERVAL_MS = 1000;
const GLASSES_WINDOW_BYTES = 12_288;
const WINDOW_CACHE_LIMIT = 6;
const MAX_BOOKMARKS = 500;
const IMAGE_TILE_ROWS = 24;
const IMAGE_ACK_TIMEOUT_MS = 6000;
let gm;
let database;
let bridgeReady = false;
let connected = false;
let subscriptionId;
let books = [];
let current;
let currentFile;
let currentChapters = [];
let windowCache = [];
let currentOffset = 0;
let narrationOffset = 0;
let narrationHighlight = null, phonePreviewState;
let currentSession = 0;
let glassesChapterTitle = '';
let visibleEnd, chapterSync = Promise.resolve();
let playing = true;
let saveTimer;
let savePromise = Promise.resolve();
let lastSaveAt = 0;
let phoneImageUrl;
let phoneImageId;
let phoneImageRequest = 0;
let imageStatusWaiter;
let imageTransfer = Promise.resolve();
let imageGeneration = 0;
let openingImage;
let speechAllowed = false;
let narrationBusy = false;
let lastStatus, lastImportMessage, lastNarrationReport, lastUsage;
let narrationPageEnd;
const VOICE_STORAGE_KEY = 'novel-reader.narration-voice.v1';
let voicePreference = '', voiceReady = false, voiceDisposed = false;
let voiceSave = Promise.resolve();
let voiceSynth;
try { voiceSynth = globalThis.speechSynthesis; } catch { /* Host may deny access. */ }
const systemSynth = voiceSynth;
const edgeSpeech = createEdgeSpeech();
const callRecovery = createCallRecovery(globalThis,
  (session, owner) => !voiceDisposed && speechAllowed && connected && bridgeReady &&
    session === currentSession && narrator === owner && current?.readingMode === 'page',
  () => setStatus('Audio interrupted. Tap Continue Narration to restore sound.', true));
voiceSynth = edgeSpeech.env.speechSynthesis;
let speechEngine = 'edge';
let autoNarration = true, autoStartSession = 0;
let audioPromptDecision = 'pending';
let readyNarrationSession = 0;
let manualGuideSession = 0;
function tryAutoNarration() {
  if (readyNarrationSession !== currentSession || !currentFile || !findCachedWindow(currentOffset)) return;
  if (shouldAutoNarrate({ enabled: autoNarration || manualGuideSession === currentSession, pendingSession: autoStartSession,
    session: currentSession, allowed: speechAllowed, connected,
    hidden: document.hidden && audioPromptDecision === 'pending',
    mode: current?.readingMode, state: narrator.state })) {
    if (audioPromptDecision === 'pending') {
      const prompt = element('#audio-start-dialog');
      if (!prompt.open) prompt.showModal();
      return;
    }
    if (speechEngine === 'edge' && !edgeSpeech.isUnlocked()) {
      reportNarration({ state: narrator.state,
        message: 'Tap Read from Current Position once to enable online audio.', offset: currentOffset });
      return;
    }
    startNarration();
  }
}
let glassesDisplay = true, displaySync = Promise.resolve();
const engineVoices = { system: '', edge: '' };
const ENGINE_STORAGE_KEY = 'novel-reader.tts-engines.v1';
let dialogKind = 'directory';
let directoryIndex = -1;
const follow = createFollowSync(data => gm.plugin.sendMessage(READER_CHANNEL, data));
const localeSync = createLocaleSync(
  token => gm.plugin.sendMessage(READER_CHANNEL, encodeLocaleRequest(token)), refreshLanguage);
const audioFollowOffsets = new Set();
function updateNarrationAvailability() {
  element('#speech-preview').disabled = !speechAllowed || current?.readingMode !== 'page';
}
element('#speech-preview').addEventListener('click', () => {
  if (speechAllowed) { audioPromptDecision = 'enabled'; startNarration(currentOffset, true); }
});
element('#speech-stop').addEventListener('click', () => { autoStartSession = 0; narrator.stop(); });
const syncNarrationState = createNarrationStateSync(
  (session, mode) => gm.plugin.sendMessage(READER_CHANNEL, encodeControl(session, readerControl.narrationState, mode)),
  session => session === currentSession && connected && !voiceDisposed,
  error => setStatus(`Could not synchronize narration controls: ${error.message}`, true));
const syncHighlight = createHighlightSync(
  data => gm.plugin.sendMessage(READER_CHANNEL,data),
  session => session === currentSession && connected && !voiceDisposed,
  error => setStatus(`Could not synchronize narration highlight: ${error.message}`,true));
function renderPreviewHighlight() {
  if (!phonePreviewState) return;
  const {bytes,offset,suffix} = phonePreviewState;
  const focus = unreadRange(narrationHighlight, narrationOffset);
  const nodes = highlightParts(bytes,offset,focus).map(part => {
    const text=part.text.replace(/\x1eGMIMG:[0-9a-f]{8}\x1e/giu,t('[Illustration]'));
    if (!part.highlight) return document.createTextNode(text);
    const mark=document.createElement('mark');mark.textContent=text;return mark;
  });
  if (suffix) nodes.push(document.createTextNode(suffix));
  phonePreview.replaceChildren(...nodes);
  const spoken = phonePreview.querySelector('mark');
  phonePreview.classList.toggle('following', Boolean(spoken));
  // Only scroll the excerpt; leave the user's position in the settings unchanged.
  if (!spoken) phonePreview.scrollTop = 0;
  else {
    const line = parseFloat(getComputedStyle(phonePreview).lineHeight);
    const top = Math.round(spoken.offsetTop / line) * line;
    if (top < phonePreview.scrollTop - 1 || top >= phonePreview.scrollTop + 4 * line - 1) {
      phonePreview.scrollTop = Math.max(0, top - line);
    }
  }
}
function updateNarrationHighlight(range, position = narrationOffset) {
  const changed = range?.start !== narrationHighlight?.start || range?.end !== narrationHighlight?.end;
  const moved = position !== narrationOffset;
  narrationOffset = position;
  if (!changed && !moved) return;
  if (moved) updateDirectoryPosition();
  narrationHighlight = range;
  renderPreviewHighlight();
  if (changed) void syncHighlight(currentSession,range);
}
function reportNarration({ state, message, offset, text, loading = false }) {
  if (state !== 'paused') callRecovery.cancel();
  phonePreview.classList.toggle('paused', state === 'paused');
  if (!['playing','paused'].includes(state)) updateNarrationHighlight(null);
  void syncNarrationState(currentSession, state);
  element('#speech-loading').hidden = !loading;
  element('#speech-loading-text').textContent = loading ? t(message) : '';
  element('#narration-status').setAttribute('aria-busy', String(loading));
  lastNarrationReport = { state, message, offset, loading };
  if (state !== 'playing') follow.cancel();
  const busy = state === 'playing' || state === 'paused';
  if (busy && !narrationBusy) cancelImageTransfers();
  narrationBusy = busy;
  updateDirectoryPosition();
  if (!narrationBusy) narrationPageEnd = undefined;
  element('#narration-status').textContent = current
    ? `${t(message)} · ${(Math.min(offset, current.textBytes) / Math.max(1, current.textBytes) * 100).toFixed(1)}%`
    : t(message);
  element('#speech-pause').disabled = !speechAllowed || !['playing', 'paused'].includes(state);
  element('#speech-pause').classList.toggle('primary', narrationBusy);
  element('#speech-preview').classList.toggle('primary', !narrationBusy);
  element('#speech-pause').textContent = t(state === 'paused' ? 'Continue Narration' : 'Pause Narration');
  element('#speech-stop').disabled = !['playing', 'paused'].includes(state);
}
let narrator = createNarrator(edgeSpeech.env, reportNarration);
let callActive = false;
const glassesDirectory = createGlassesDirectory({
  snapshot: () => ({ session: currentSession, chapters: currentChapters, bookmarks: current?.bookmarks ?? [],
    narrator, spokenOffset: narrationOffset }),
  send: data => gm.plugin.sendMessage(READER_CHANNEL, data),
  load: chapter => readWindow(chapter.sourceOffset, chapter.byteOffset, GLASSES_WINDOW_BYTES),
  label: chapterLabel, newSession,
  canResume: () => !voiceDisposed && !callActive && speechAllowed && connected && bridgeReady && current?.readingMode === 'page',
  onError: error => setStatus(`Chapter sync failed: ${error.message}`, true),
  commit({ nextSession, speech, window }) {
    narrator.stop();
    cancelImageTransfers();
    currentSession = nextSession;
    autoStartSession = readyNarrationSession = manualGuideSession = 0;
    currentOffset = window.byteOffset;
    visibleEnd = undefined;
    chapterSync = Promise.resolve();
    glassesChapterTitle = '';
    cacheWindow(window);
    void syncChapter(true);
    if (speech) prepareNarration(currentOffset, speech === 2);
    else void syncNarrationState(currentSession, 'idle');
  },
});
const audioStartDialog = element('#audio-start-dialog');
element('#audio-start-enable').addEventListener('click', () => {
  if (voiceDisposed || !speechAllowed || document.hidden) return;
  audioPromptDecision = 'enabled';
  // Call resume inside this click, before any Promise, storage or Bluetooth work.
  const unlocking = speechEngine === 'edge' ? edgeSpeech.unlock() : null;
  audioStartDialog.close();
  if (!unlocking) { tryAutoNarration(); return; }
  void unlocking.then(ready => {
    if (voiceDisposed || !speechAllowed) return;
    if (ready) tryAutoNarration();
    else reportNarration({ state: narrator.state,
      message: 'Audio is blocked. Tap Continue to enable playback.', offset: currentOffset });
  });
});
function declineAutomaticAudio() {
  audioPromptDecision = 'declined';
  autoStartSession = 0; autoNarration = false;
  if (!glassesDisplay) {
    glassesDisplay = true;
    void syncGlassesDisplay();
  }
  audioStartDialog.close();
  renderVoices(); saveEngine();
}
element('#audio-start-decline').addEventListener('click', declineAutomaticAudio);
audioStartDialog.addEventListener('cancel', event => {
  event.preventDefault(); declineAutomaticAudio();
});

function changeEngine(engine, remember = true) {
  if (remember) engineVoices[speechEngine] = voicePreference;
  narrator.dispose();
  speechEngine = engine === 'system' ? 'system' : 'edge';
  voiceSynth = speechEngine === 'edge' ? edgeSpeech.env.speechSynthesis : systemSynth;
  voicePreference = engineVoices[speechEngine];
  narrator = createNarrator(speechEngine === 'edge' ? edgeSpeech.env : globalThis, reportNarration);
  narrator.setVoice(voicePreference);
  narrator.setRate(Number(element('#speech-rate').value));
  element('#speech-engine').value = speechEngine;
  renderVoices();
}
function saveEngine() {
  engineVoices[speechEngine] = voicePreference;
  const value = { engine: speechEngine, voices: { ...engineVoices }, autoNarration, glassesDisplay };
  voiceSave = voiceSave.then(() => gm.storage.set(ENGINE_STORAGE_KEY, value))
    .catch(error => { if (!voiceDisposed) setStatus(`Could not save the selected voice: ${error.message}`, true); });
}
element('#speech-engine').addEventListener('change', event => {
  changeEngine(event.target.value);
  narrator.refresh();
  saveEngine();
});
let outputHintTimer;
function allowOutputChange(input, otherEnabled, hint) {
  const notice = element('#output-hint');
  clearTimeout(outputHintTimer);
  if (input.checked || otherEnabled) {
    notice.hidden = true;
    return true;
  }
  input.checked = true;
  notice.textContent = t(hint);
  notice.hidden = false;
  outputHintTimer = setTimeout(() => { notice.hidden = true; }, 2500);
  return false;
}
element('#speech-auto').addEventListener('change', async event => {
  if (!allowOutputChange(event.target, glassesDisplay, 'Enable “Display on glasses” first.')) return;
  autoNarration = event.target.checked;
  autoStartSession = 0;
  saveEngine();
  if (!autoNarration) { narrator.stop(); return; }
  audioPromptDecision = 'enabled';
  if (speechEngine === 'edge') edgeSpeech.unlock();
  if (!current || !currentFile) return;
  const book = current;
  try {
    book.readingMode = 'page';
    await database.putMetadata({ ...book, updatedAt: Date.now() });
    if (!autoNarration || current !== book || voiceDisposed) return;
    renderReader();
    await openOnGlasses(currentOffset, true);
  } catch (error) { setStatus(`Could not save the selected voice: ${error.message}`, true); }
});
function ensureScrollDisplay() {
  if (current?.readingMode !== 'scroll' || glassesDisplay) return;
  glassesDisplay = true;
  element('#glasses-display').checked = true;
  saveEngine();
}
function syncGlassesDisplay() {
  const session = currentSession, visible = glassesDisplay;
  displaySync = displaySync.then(async () => {
    if (!gm || !session || session !== currentSession || visible !== glassesDisplay || voiceDisposed || !connected) return;
    await gm.plugin.sendMessage(READER_CHANNEL, encodeControl(session, readerControl.displayVisible, visible ? 1 : 0));
  }).catch(error => setStatus(`Could not synchronize glasses display: ${error.message}`, true));
  return displaySync;
}
element('#glasses-display').addEventListener('change', event => {
  const scrolling = current?.readingMode === 'scroll';
  if (!allowOutputChange(event.target, autoNarration && !scrolling,
    scrolling ? 'Switch to Page Turn before hiding the glasses display.' : 'Enable “Auto-read” first.')) return;
  glassesDisplay = event.target.checked;
  saveEngine();
  void syncGlassesDisplay();
});

function renderVoices() {
  if (voiceDisposed) return;
  const select = element('#speech-voice');
  const voices = availableVoices(voiceSynth);
  const option = (value, label) => {
    const node = document.createElement('option'); node.value = value; node.textContent = label; return node;
  };
  select.replaceChildren(option('', t('Automatic (match text language)')),
    ...voices.map(voice => option(voiceKey(voice),
      `${voice.name} · ${voice.lang}${voice.gender ? ` · ${t(voice.gender)}` : ''} · ${t(voice.localService ? 'Local voice' : 'Online voice')}`)));
  const missing = voicePreference && !voices.some(voice => voiceKey(voice) === voicePreference);
  if (missing) select.append(option(voicePreference, t('Saved voice unavailable (using automatic)')));
  select.value = voicePreference;
  select.disabled = !voiceReady || !speechAllowed;
  element('#speech-engine').disabled = !voiceReady || !speechAllowed;
  element('#speech-auto').disabled = !voiceReady || !speechAllowed;
  element('#speech-auto').checked = autoNarration;
  element('#glasses-display').disabled = !voiceReady || !speechAllowed;
  element('#glasses-display').checked = glassesDisplay;
  element('#speech-voice-hint').hidden = !missing;
  element('#speech-voice-hint').textContent = missing ? t('Saved voice unavailable (using automatic)') : '';
}
systemSynth?.addEventListener?.('voiceschanged', renderVoices);
element('#speech-voice').addEventListener('focus', renderVoices);
element('#speech-voice').addEventListener('change', event => {
  voicePreference = validVoicePreference(event.target.value);
  narrator.setVoice(voicePreference);
  renderVoices();
  saveEngine();
  restartNarrationWithSettings();
});

async function restoreVoice() {
  try {
    const result = await waitWithTimeout(gm.storage.get(VOICE_STORAGE_KEY), 4000, 'Storage timed out');
    if (voiceDisposed) return;
    engineVoices.system = validVoicePreference(result?.value);
    const saved = await waitWithTimeout(gm.storage.get(ENGINE_STORAGE_KEY), 4000, 'Storage timed out');
    if (voiceDisposed) return;
    autoNarration = saved?.value?.autoNarration !== false;
    glassesDisplay = saved?.value?.glassesDisplay !== false || !autoNarration;
    if (saved?.value?.voices) {
      engineVoices.system = validVoicePreference(saved.value.voices.system);
      engineVoices.edge = validVoicePreference(saved.value.voices.edge);
    }
    changeEngine(saved?.value?.engine, false);
    if (!autoNarration && saved?.value?.glassesDisplay === false) saveEngine();
  } catch (error) {
    if (!voiceDisposed) setStatus(`Could not restore the saved voice: ${error.message}`, true);
  } finally {
    voiceReady = true; renderVoices();
  }
}
element('#speech-pause').addEventListener('click', () => {
  if (!speechAllowed || glassesDirectory.active) return;
  callRecovery.cancel();
  if (speechEngine === 'edge' && narrator.state === 'paused') edgeSpeech.unlock();
  if (narrator.state === 'paused') narrator.resume(); else narrator.pause();
});
element('#speech-rate').addEventListener('input', event => {
  const rate = Number(event.target.value);
  narrator.setRate(rate);
  element('#speech-rate-value').textContent = `${rate}×`;
});
element('#speech-rate').addEventListener('change', restartNarrationWithSettings);
function restartNarrationWithSettings() {
  // Settings are not consent to start or resume online synthesis.
  if (narrator.state !== 'playing') return;
  if (!speechAllowed || !connected || !bridgeReady || document.hidden || current?.readingMode !== 'page') return;
  // Replace the source and both queued audio segments. Keep the latest spoken
  // byte position, not the beginning of the displayed glasses page.
  startNarration(narrationOffset);
}
function startNarration(startOffset = currentOffset, freshOutput = false) {
  if (current?.readingMode !== 'page') {
    element('#narration-status').textContent = t('Narration is available only in Page Turn mode.');
    return;
  }
  if (glassesDirectory.active) return;
  prepareNarration(startOffset, false, freshOutput);
}
function prepareNarration(startOffset, paused, freshOutput = false) {
  autoStartSession = 0;
  if (!connected || !bridgeReady || !currentSession) {
    element('#narration-status').textContent = t('Connect the glasses and send the book before starting follow-along.');
    return;
  }
  if (!current || !currentFile) {
    element('#narration-status').textContent = t('Import and open a file first.');
    return;
  }
  const first = findCachedWindow(startOffset);
  if (!first) {
    element('#narration-status').textContent = t('Wait for the current text to load, then retry.');
    return;
  }
  if (!paused && speechEngine === 'edge') {
    if (freshOutput) edgeSpeech.invalidateOutput();
    edgeSpeech.unlock();
  }
  narrationOffset = startOffset;
  const book = current, file = currentFile, storage = database;
  const session = currentSession;
  let estimated = false;
  const source = createContinuousNarrationSource(first, startOffset, book.textBytes, async previous => {
    if (!narrator.owns(source)) throw new Error('Reading interrupted');
    const byteOffset = previous.byteOffset + previous.bytes.length;
    const loaded = book.format === 'pdf'
      ? await readPdfWindow(storage, file, book, byteOffset, GLASSES_WINDOW_BYTES)
      : book.format === 'epub'
      ? await readEpubWindow(storage, file, book, byteOffset, GLASSES_WINDOW_BYTES)
      : await readNovelWindow(storage, file, book.encoding,
        previous.sourceOffset + previous.sourceLength, GLASSES_WINDOW_BYTES);
    const entry = { ...loaded, byteOffset };
    if (narrator.owns(source) && current?.fileId === book.fileId) cacheWindow(entry);
    return entry;
  }, (offset, approximate, range) => {
    updateNarrationHighlight(range, Math.min(offset, book.textBytes));
    if (approximate !== estimated) {
      estimated = approximate;
      setStatus(approximate ? 'Audio priority: estimated page tracking (voice provides no position).' : 'Audio priority: following voice position.');
    }
    follower.update(Math.min(offset, book.textBytes - 1));
  }, offset => follower.initialize(offset), { fastStart: speechEngine === 'edge' });
  const follower = createAudioFollower(async offset => {
    if (!connected || !bridgeReady || !currentSession) throw new Error('Connect the glasses and open the book first');
    if (session !== currentSession || !narrator.owns(source) || current?.readingMode !== 'page')
      throw new Error('Reading interrupted');
    audioFollowOffsets.add(offset);
    if (audioFollowOffsets.size > 8) audioFollowOffsets.delete(audioFollowOffsets.values().next().value);
    const page = await follow.align(session, { offset });
    if (session !== currentSession || !narrator.owns(source)) throw new Error('Reading interrupted');
    // Progress events for FOLLOW are deliberately ignored. Use its layout ACK
    // without making the audio queue wait for a chapter-title send.
    narrationPageEnd = page.endOffset;
    void applyReaderPosition(page.offset, page.endOffset, false);
    return page;
  }, () => session === currentSession && narrator.owns(source),
  () => setStatus('Audio continues; glasses page tracking is delayed.', true),
  book.format === 'epub' ? nextNarrationOffset : undefined);
  const disposeSource = source.dispose;
  source.dispose = () => { follower.dispose(); audioFollowOffsets.clear(); disposeSource(); };
  source.onSpeechFailure = () => void resumePageTurns(session, narrator);
  narrator.start(source, startOffset, paused);
}

async function resumePageTurns(session, owner) {
  // Drop speech ownership before PLAY so the next glasses click controls the page timer.
  await syncNarrationState(session, 'idle');
  if (session !== currentSession || voiceDisposed || !connected || !speechAllowed ||
      owner !== narrator || owner.state !== 'idle' || current?.readingMode !== 'page') return;
  try {
    await gm.plugin.sendMessage(READER_CHANNEL, encodeControl(session, readerControl.play, 0));
  } catch (error) {
    if (session === currentSession) setStatus(`Control failed: ${error.message}`, true);
  }
}
document.addEventListener('visibilitychange', () => {
  // Screen lock/backgrounding must not pause an existing reading session.
  // A new permission dialog still waits until the page is visible.
  if (!document.hidden || audioPromptDecision === 'enabled') tryAutoNarration();
});

async function waitWithTimeout(promise, timeoutMs, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function setStatus(message, isError = false) {
  lastStatus = { message, isError };
  status.textContent = t(message);
  status.classList.toggle('error', isError);
}

function setImportStatus(message = '', isError = false) {
  lastImportMessage = message;
  importStatus.hidden = !message;
  importStatus.textContent = t(message);
  importStatus.classList.toggle('error', isError);
  if (isError) {
    element('#library').open = true;
    importStatus.scrollIntoView({ block: 'nearest' });
  }
}

function formatSize(bytes) {
  return bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function renderLibrary() {
  bookCount.textContent = t(`${books.length} ${books.length === 1 ? 'book' : 'books'}`);
  bookList.replaceChildren(...books.map((book) => {
    const button = document.createElement('button');
    const title = document.createElement('strong');
    const detail = document.createElement('small');
    button.type = 'button';
    button.className = `book-card${book.fileId === current?.fileId ? ' active' : ''}`;
    title.textContent = book.title;
    detail.textContent = `${Math.round((book.progressOffset ?? 0) / Math.max(1, book.textBytes) * 100)}% · ${formatSize(book.sourceBytes)}`;
    button.append(title, detail);
    button.addEventListener('click', () => {
      if (database.isBuiltInGuide(book.fileId)) void openGuide(book.fileId);
      else void openBook(book.fileId);
    });
    return button;
  }));
}

function updateDeleteButton() {
  element('[data-action="delete"]').hidden = !current || database.isBuiltInGuide(current.fileId);
}

function renderReader() {
  updateNarrationAvailability();
  updateDeleteButton();
  updateDirectoryPosition();
  const activeWindow = findCachedWindow(currentOffset);
  const available = Boolean(current && currentFile && activeWindow);
  emptyState.hidden = available;
  readerView.hidden = !available;
  if (!available) {
    element('#library').open = true;
    phonePreviewState=undefined;
    clearPhoneIllustration();
    return;
  }
  const percent = Math.min(100, currentOffset / Math.max(1, current.textBytes) * 100);
  const chapter = currentChapters[chapterIndexAt(currentChapters, chapterDisplayOffset())];
  const localOffset = Math.max(0, currentOffset - activeWindow.byteOffset);
  const previewEnd = trimWindowEnd(activeWindow.bytes, localOffset,
    narrationPageEnd === undefined ? 720 : Math.min(720, narrationPageEnd - currentOffset));
  const marker = current.format === 'epub' ? imageMarkerAt(activeWindow.bytes, localOffset) : null;
  const rawPreview = decoder.decode(activeWindow.bytes.subarray(localOffset, previewEnd));
  const leadingBytes = encoder.encode(rawPreview.slice(0,rawPreview.length-rawPreview.trimStart().length)).length;
  bookTitle.textContent = current.title;
  chapterName.textContent = chapterLabel(chapter);
  phonePreviewState={bytes:activeWindow.bytes.subarray(localOffset+leadingBytes,previewEnd),
    offset:currentOffset+leadingBytes,
    suffix:previewEnd < activeWindow.bytes.length || !activeWindow.final ? '\n…' : ''};
  renderPreviewHighlight();
  if (marker) void renderPhoneIllustration(marker.imageId);
  else clearPhoneIllustration();
  progress.value = percent;
  progressText.textContent = `${percent.toFixed(1)}%`;
  const pageTurnMode = current.readingMode === 'page';
  playToggle.textContent = t(playing
    ? `Pause Auto-${pageTurnMode ? 'turn' : 'scroll'}`
    : `Resume Auto-${pageTurnMode ? 'turn' : 'scroll'}`);
  playToggle.dataset.control = playing ? 'pause' : 'play';
  fontMode.value = String(current.fontMode ?? 0);
  readingMode.value = current.readingMode === 'page' ? 'page' : 'scroll';
  scrollSpeed.value = String(current.speed ?? DEFAULT_SCROLL_SPEED);
  const intervalSeconds = Math.max(4, Math.min(20, current.pageIntervalSeconds ?? 10));
  pageInterval.value = String(intervalSeconds);
  pageIntervalValue.textContent = t(`${intervalSeconds}s`);
  scrollSpeedSetting.hidden = pageTurnMode;
  pageIntervalSetting.hidden = !pageTurnMode;
}

async function renderPhoneIllustration(imageId) {
  if (phoneImageId === imageId && !phoneIllustration.hidden) return;
  const request = ++phoneImageRequest;
  try {
    const image = await readEpubImage(database, currentFile, current, imageId);
    if (request !== phoneImageRequest) return;
    clearPhoneIllustration(false);
    phoneImageUrl = URL.createObjectURL(new Blob([image.bytes], { type: image.mediaType }));
    phoneIllustration.src = phoneImageUrl;
    phoneIllustration.alt = image.alt || 'EPUB illustration';
    phoneIllustration.hidden = false;
    phoneImageId = imageId;
  } catch (error) {
    if (request === phoneImageRequest) setStatus(`Illustration preview failed: ${error.message}`, true);
  }
}

function clearPhoneIllustration(invalidate = true) {
  if (invalidate) phoneImageRequest += 1;
  phoneIllustration.hidden = true;
  phoneIllustration.removeAttribute('src');
  if (phoneImageUrl) URL.revokeObjectURL(phoneImageUrl);
  phoneImageUrl = undefined;
  phoneImageId = undefined;
}

async function reloadBooks() {
  books = (await database.listBooks()).sort((left, right) => right.updatedAt - left.updatedAt);
  renderLibrary();
  const usage = await database.getUsage();
  lastUsage = `${formatSize(usage.totalBytes)} of ${formatSize(usage.maxTotalBytes)} used. Book count is not limited.`;
  fileImportHint.textContent = t(lastUsage);
}

async function openGuide(fileId) {
  if (!database || voiceDisposed) return;
  // This click requests one reading. Never enable automatic speech for other books.
  if (audioPromptDecision === 'declined') audioPromptDecision = 'pending';
  if (audioPromptDecision === 'enabled' && speechEngine === 'edge') void edgeSpeech.unlock();
  try { await openBook(fileId, { readGuide: true }); }
  catch (error) { setStatus(`Could not open the user guide: ${error.message}`, true); }
}

async function openBook(fileId, { requestedEncoding, readGuide = false, reportIndex = setStatus } = {}) {
  glassesDirectory.close();
  autoStartSession = 0;
  narrator.stop();
  if (readGuide && current) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    await persistReadingState();
  }
  const loaded = await database.getBook(fileId);
  if (!loaded || voiceDisposed) return;
  let novelIndex = loaded.meta;
  const format = ['epub', 'pdf'].includes(loaded.meta.format) ? loaded.meta.format : 'txt';
  if (format !== 'pdf') await closePdfReader();
  const selectedEncoding = requestedEncoding ?? loaded.meta.encoding ?? 'auto';
  const isGuide = database.isBuiltInGuide(fileId);
  const needsIndex = requestedEncoding !== undefined || (isGuide && novelIndex.textBytes !== loaded.file.size) ||
    novelIndex.indexVersion !== (format === 'pdf' ? PDF_INDEX_VERSION : format === 'epub' ? EPUB_INDEX_VERSION : NOVEL_INDEX_VERSION) ||
    novelIndex.encoding === 'auto' ||
    !Number.isSafeInteger(novelIndex.textBytes) || novelIndex.textBytes <= 0 ||
    !Array.isArray(novelIndex.chapters) || novelIndex.chapters.length === 0 ||
    (format === 'epub' && (!Array.isArray(novelIndex.epubSections) ||
      !Array.isArray(novelIndex.epubImages))) ||
    (format === 'pdf' && !novelIndex.chapters?.every(page => Number.isInteger(page.pdfPage)));
  if (needsIndex) {
    reportIndex(`Indexing ${format.toUpperCase()} "${loaded.meta.title}" from the binary stream…`);
    let shownProgress = -1;
    const reportProgress = (loadedBytes, totalBytes) => {
      const percent = Math.floor(loadedBytes / Math.max(1, totalBytes) * 100);
      if (percent >= shownProgress + 10) {
        shownProgress = percent;
        reportIndex(`Indexing "${loaded.meta.title}": ${percent}%`);
      }
    };
    const result = format === 'pdf'
      ? await indexPersistentPdf(database, loaded.file, reportProgress)
      : format === 'epub'
      ? await indexPersistentEpub(database, loaded.file, reportProgress)
      : await indexPersistentNovel(database, loaded.file, selectedEncoding, reportProgress);
    novelIndex = { ...novelIndex, ...result };
  }
  const migratedSpeed = migrateScrollSpeed(
    loaded.meta.speed ?? 8,
    loaded.meta.speedProfileVersion ?? 1,
  );
  current = {
    ...loaded.meta,
    ...novelIndex,
    fileId,
    format,
    readingMode: loaded.meta.readingMode === 'scroll' ? 'scroll' : 'page',
    title: novelIndex.epubTitle || loaded.meta.title,
    sourceBytes: loaded.file.size,
    speed: migratedSpeed,
    speedProfileVersion: SCROLL_SPEED_PROFILE_VERSION,
    updatedAt: Date.now(),
  };
  if (isGuide) {
    Object.assign(current, { readingMode: 'page', playing: true, progressOffset: 0,
      progressSourceOffset: 0, progressWindowOffset: 0 });
  }
  // Ignore delayed progress from the previous book while loading the new window.
  currentSession = 0;
  await database.putMetadata(current, { writeIndex: needsIndex });
  currentFile = loaded.file;
  currentChapters = current.chapters;
  windowCache = [];
  const cursor = savedCursor(current);
  ensureScrollDisplay();
  currentOffset = cursor.offset;
  visibleEnd = undefined;
  await loadWindow(cursor.sourceOffset, cursor.windowOffset);
  playing = current.playing !== false;
  const index = books.findIndex((book) => book.fileId === fileId);
  if (index >= 0) books[index] = current;
  renderReader();
  renderLibrary();
  setImportStatus();
  element('#library').open = false;
  const illustrationCount = current.format === 'epub' ? t(` and ${current.epubImages.length} illustrations`) : '';
  setStatus(`Opened "${current.title}" with ${currentChapters.length} contents entries${illustrationCount}.`);
  await openOnGlasses(cursor, false, readGuide);
}

async function importNovel() {
  if (!database || importButton.disabled) return;
  importButton.disabled = true;
  let importedFile;
  try {
    setImportStatus('Opening the app file picker…');
    const picked = await database.pickBook();
    if (!picked) {
      setImportStatus();
      return;
    }
    const { file, duplicate } = picked;
    if (!duplicate) importedFile = file;
    await reloadBooks();
    const requestedEncoding = duplicate || /\.(?:epub|pdf)$/iu.test(file.name) || ['epub', 'pdf'].includes(file.extension)
      ? undefined
      : encodingSelect.value;
    await openBook(file.fileId, { requestedEncoding, reportIndex: setImportStatus });
    if (duplicate) {
      setStatus(`"${current.title}" is already in the library. Opened the existing copy.`);
    } else {
      setStatus(current.format === 'pdf'
        ? `PDF imported successfully. ${current.pdfPageCount} pages; ${current.pdfEmptyPages} pages without text skipped.`
        : current.format === 'epub'
        ? `EPUB imported successfully with ${current.epubImages.length} supported illustrations.`
        : `TXT imported successfully. Detected encoding: ${current.encoding}.`);
    }
  } catch (error) {
    setImportStatus(`Import failed: ${error.message}`, true);
    if (importedFile?.fileId) await database.deleteBook(importedFile.fileId).catch(() => undefined);
    await reloadBooks().catch(() => undefined);
  } finally {
    importButton.disabled = false;
  }
}

function newSession() {
  const values = new Uint32Array(1);
  globalThis.crypto?.getRandomValues?.(values);
  return values[0] || (Date.now() >>> 0) || 1;
}

function savedCursor(book) {
  const offset = Number.isSafeInteger(book.progressOffset) ? book.progressOffset : 0;
  if (Number.isSafeInteger(book.progressSourceOffset) &&
      Number.isSafeInteger(book.progressWindowOffset) &&
      book.progressWindowOffset <= offset) {
    return {
      offset: Math.min(offset, Math.max(0, book.textBytes - 1)),
      sourceOffset: book.progressSourceOffset,
      windowOffset: book.progressWindowOffset,
    };
  }
  const chapter = book.chapters?.[chapterIndexAt(book.chapters, offset)] ??
    { byteOffset: 0, sourceOffset: 0 };
  return { offset: chapter.byteOffset, sourceOffset: chapter.sourceOffset, windowOffset: chapter.byteOffset };
}

function findCachedWindow(offset) {
  return windowCache.find((entry) => offset >= entry.byteOffset &&
    (offset < entry.byteOffset + entry.bytes.length ||
      (entry.final && offset === entry.byteOffset + entry.bytes.length)));
}

// Skip standalone illustrations without changing the original UTF-8 offsets.
// A cache miss falls back to normal FOLLOW; the transfer guard still applies.
function nextNarrationOffset(offset) {
  while (offset < current.textBytes) {
    const entry = findCachedWindow(offset);
    const marker = entry && imageMarkerAt(entry.bytes, offset - entry.byteOffset);
    if (!marker || offset + marker.length >= current.textBytes) break;
    offset += marker.length;
  }
  return offset;
}

function cursorAt(offset) {
  const activeWindow = findCachedWindow(offset);
  if (activeWindow) {
    return { offset, sourceOffset: activeWindow.sourceOffset, windowOffset: activeWindow.byteOffset };
  }
  const bookmark = current?.bookmarks?.find((entry) => entry?.offset === offset);
  if (bookmark) return bookmark;
  const chapter = currentChapters[chapterIndexAt(currentChapters, offset)] ??
    { byteOffset: 0, sourceOffset: 0 };
  return { offset: chapter.byteOffset, sourceOffset: chapter.sourceOffset, windowOffset: chapter.byteOffset };
}

async function readWindow(sourceOffset, byteOffset, maxBytes) {
  const loaded = current.format === 'pdf'
    ? await readPdfWindow(database, currentFile, current, byteOffset, maxBytes)
    : current.format === 'epub'
    ? await readEpubWindow(database, currentFile, current, byteOffset, maxBytes)
    : await readNovelWindow(database, currentFile, current.encoding, sourceOffset, maxBytes);
  return { ...loaded, byteOffset };
}

async function loadWindow(sourceOffset, byteOffset, maxBytes = GLASSES_WINDOW_BYTES) {
  const entry = await readWindow(sourceOffset, byteOffset, maxBytes);
  cacheWindow(entry);
  return entry;
}

function cacheWindow(entry) {
  windowCache = [
    ...windowCache.filter((window) => window.byteOffset !== entry.byteOffset),
    entry,
  ].slice(-WINDOW_CACHE_LIMIT);
}

async function openOnGlasses(cursorOrOffset, forceAuto = false, readGuide = false) {
  if (voiceDisposed) return;
  glassesDirectory.close();
  const allowAuto = autoNarration && (forceAuto || narrator.state !== 'paused');
  narrator.stop('Reading position changed. Start narration from the new position.');
  if (!currentFile || !bridgeReady) {
    setStatus('The file is open on the phone, but the glasses plugin is unavailable.', true);
    return;
  }
  const cursor = typeof cursorOrOffset === 'number' ? cursorAt(cursorOrOffset) : cursorOrOffset;
  if (!findCachedWindow(cursor.offset)) {
    await loadWindow(cursor.sourceOffset, cursor.windowOffset);
  }
  if (voiceDisposed) return;
  cancelImageTransfers();
  currentSession = newSession();
  const session = currentSession;
  visibleEnd = undefined;
  chapterSync = Promise.resolve();
  readyNarrationSession = 0;
  manualGuideSession = readGuide ? session : 0;
  autoStartSession = allowAuto || readGuide ? session : 0;
  glassesChapterTitle = '';
  currentOffset = Math.min(cursor.offset, Math.max(0, current.textBytes - 1));
  try {
    await gm.plugin.sendMessage(READER_CHANNEL, encodeOpen({
      session: currentSession,
      totalBytes: current.textBytes,
      offset: currentOffset,
      fontMode: current.fontMode ?? 0,
      speed: current.speed ?? DEFAULT_SCROLL_SPEED,
      mode: current.readingMode === 'page' ? readerMode.page : readerMode.scroll,
      pageIntervalSeconds: current.pageIntervalSeconds ?? 10,
    }));
    if (session !== currentSession) return;
    await syncChapter(true);
    if (session !== currentSession) return;
    await syncGlassesDisplay();
    if (session !== currentSession) return;
    if (currentChapters.length > 1) {
      // Older glasses retain the original 12-byte progress message.
      void gm.plugin.sendMessage(READER_CHANNEL, encodeControl(session, readerControl.progressRange, 1))
        .catch(() => {});
    }
    setStatus(connected ? 'Reading session sent. Waiting for the glasses to request text…' : 'Reading session sent. Waiting for the device to connect.');
  } catch (error) {
    autoStartSession = 0;
    setStatus(`Send failed: ${error.message}`, true);
  }
}

async function sendTextWindow(request) {
  if (!currentFile || request.session !== currentSession) return;
  const start = Math.min(request.offset, current.textBytes);
  const requested = Math.min(request.maxBytes, GLASSES_WINDOW_BYTES);
  let activeWindow = findCachedWindow(start);
  if (current.format === 'epub' || current.format === 'pdf') {
    if (!activeWindow || activeWindow.byteOffset !== start) {
      activeWindow = {
        ...(await (current.format === 'pdf' ? readPdfWindow : readEpubWindow)(database, currentFile, current, start, requested)),
        byteOffset: start,
      };
      if (request.session !== currentSession) return;
      cacheWindow(activeWindow);
    }
    await gm.plugin.sendMessage(READER_CHANNEL, encodeWindow({
      session: currentSession,
      offset: start,
      final: activeWindow.final,
      bytes: activeWindow.bytes.subarray(0, requested),
    }));
    setStatus(current.format === 'pdf' ? 'The glasses received PDF text for local layout.' : 'The glasses received EPUB content for local layout.');
    return;
  }
  if (!activeWindow) {
    const previous = windowCache.find((entry) => !entry.final &&
      entry.byteOffset + entry.bytes.length === start);
    if (!previous) throw new Error('The requested reading cursor is no longer available');
    activeWindow = await readWindow(
      previous.sourceOffset + previous.sourceLength,
      previous.byteOffset + previous.bytes.length,
      requested,
    );
    if (request.session !== currentSession) return;
    cacheWindow(activeWindow);
  }
  const span = await readNovelWindowSpan(
    database,
    currentFile,
    current.encoding,
    activeWindow,
    start,
    requested,
  );
  if (request.session !== currentSession) return;
  for (const loadedWindow of span.loadedWindows) cacheWindow(loadedWindow);
  if (span.bytes.length === 0) return;
  await gm.plugin.sendMessage(READER_CHANNEL, encodeWindow({
    session: currentSession,
    offset: start,
    final: span.final,
    bytes: span.bytes,
  }));
  setStatus('The glasses received a temporary text window for local layout and scrolling.');
}

function queueImageTransfer(request) {
  if (narrator.active || request.session !== currentSession) return;
  // The glasses can request the cover before reporting the opening position.
  if (autoStartSession === currentSession && readyNarrationSession !== currentSession &&
      current?.readingMode === 'page' && audioPromptDecision === 'enabled') {
    openingImage = request;
    return;
  }
  const generation = imageGeneration;
  const valid = () => generation === imageGeneration && request.session === currentSession && !narrator.active;
  imageTransfer = imageTransfer.catch(() => undefined).then(async () => {
    try {
      if (valid()) await sendEpubImage(request, valid);
    } catch (error) {
      if (valid()) setStatus(`Failed to send illustration: ${error.message}`, true);
    }
  });
}

async function sendEpubImage(request, valid) {
  if (current?.format !== 'epub' || !currentFile || request.session !== currentSession) return;
  const session = currentSession;
  const width = Math.max(1, Math.min(2048, request.width));
  const height = Math.max(1, Math.min(2048, request.height));
  setStatus('Preparing EPUB illustration for the glasses…');
  const source = await readEpubImage(database, currentFile, current, request.imageId);
  if (!valid()) return;
  const frame = await renderGray4Frame(source, width, height);
  if (!valid()) return;
  const stride = Math.ceil(width / 2);
  const tileCount = Math.ceil(height / IMAGE_TILE_ROWS);
  await gm.plugin.sendMessage(READER_CHANNEL, encodeImageBegin({
    session, imageId: request.imageId, width, height, tileCount,
  }));
  for (let tileIndex = 0; tileIndex < tileCount; tileIndex += 1) {
    if (!valid()) return;
    const y = tileIndex * IMAGE_TILE_ROWS;
    const rows = Math.min(IMAGE_TILE_ROWS, height - y);
    const tile = encodeImageTile({
      session,
      imageId: request.imageId,
      tileIndex,
      y,
      height: rows,
      stride,
      final: tileIndex + 1 === tileCount,
      bytes: frame.subarray(y * stride, (y + rows) * stride),
    });
    const acknowledged = waitForImageStatus(session, request.imageId, tileIndex);
    try {
      await Promise.all([acknowledged, gm.plugin.sendMessage(READER_CHANNEL, tile)]);
    } finally {
      clearImageWaiter();
    }
  }
  if (valid()) setStatus(`Illustration sent (${source.alt || t(`image ${request.imageId}`)}).`);
}

function waitForImageStatus(session, imageId, tileIndex) {
  if (imageStatusWaiter) imageStatusWaiter.reject(new Error('Image transfer was replaced'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (imageStatusWaiter?.timer === timer) imageStatusWaiter = undefined;
      reject(new Error(`Glasses did not acknowledge image tile ${tileIndex + 1}`));
    }, IMAGE_ACK_TIMEOUT_MS);
    imageStatusWaiter = { session, imageId, tileIndex, resolve, reject, timer };
  });
}

function acceptImageStatus(event) {
  const waiter = imageStatusWaiter;
  if (!waiter || waiter.session !== event.session || waiter.imageId !== event.imageId ||
      waiter.tileIndex !== event.tileIndex) return;
  clearTimeout(waiter.timer);
  imageStatusWaiter = undefined;
  if (event.status === 0) waiter.resolve(event);
  else waiter.reject(new Error(`Glasses rejected image tile ${event.tileIndex + 1} (status ${event.status})`));
}

async function renderGray4Frame(source, width, height) {
  const blob = new Blob([source.bytes], { type: source.mediaType });
  const drawable = await decodeBrowserImage(blob);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!context) throw new Error('Canvas rendering is unavailable');
  context.fillStyle = '#000';
  context.fillRect(0, 0, width, height);
  const scale = Math.min(width / drawable.width, height / drawable.height);
  const drawWidth = Math.max(1, Math.round(drawable.width * scale));
  const drawHeight = Math.max(1, Math.round(drawable.height * scale));
  context.drawImage(drawable, Math.floor((width - drawWidth) / 2),
    Math.floor((height - drawHeight) / 2), drawWidth, drawHeight);
  drawable.close?.();
  const rgba = context.getImageData(0, 0, width, height).data;
  return rgbaToGray4(rgba, width, height);
}

async function decodeBrowserImage(blob) {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await new Promise((resolve, reject) => {
      image.addEventListener('load', resolve, { once: true });
      image.addEventListener('error', () => reject(new Error('EPUB image decoding failed')), { once: true });
    });
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function persistReadingState() {
  if (!current) return savePromise;
  const cursor = cursorAt(currentOffset);
  const metadata = {
    ...current,
    progressOffset: currentOffset,
    progressSourceOffset: cursor.sourceOffset,
    progressWindowOffset: cursor.windowOffset,
    playing,
    updatedAt: Date.now(),
  };
  current = metadata;
  lastSaveAt = metadata.updatedAt;
  const index = books.findIndex((book) => book.fileId === metadata.fileId);
  if (index >= 0) books[index] = metadata;
  renderLibrary();
  savePromise = savePromise
    .then(() => database.putMetadata(metadata))
    .catch((error) => setStatus(`Failed to save reading progress: ${error.message}`, true));
  return savePromise;
}

function scheduleSave() {
  if (saveTimer) return;
  const delay = Math.max(0, PROGRESS_SAVE_INTERVAL_MS - (Date.now() - lastSaveAt));
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    void persistReadingState();
  }, delay);
}

async function handleReaderEvent(message) {
  if (message.channel !== READER_EVENT_CHANNEL || voiceDisposed) return;
  let event;
  try {
    event = decodeReaderEvent(message.data);
  } catch {
    return;
  }
  if (event.type === 'locale') {
    localeSync.accept(event);
    return;
  }
  if (event.type === 'action' && event.action === readerAction.exit) {
    if (!connected || !event.session ||
        (currentSession ? event.session !== currentSession : !localeSync.matches(event.session))) return;
    if (currentSession && current && event.offset < current.textBytes) currentOffset = event.offset;
    eyeballCleanup(event.session);
    // The Web Bridge can end the reader, but only the App can pop its native route.
    for (const openDialog of document.querySelectorAll('dialog[open]')) openDialog.close('cancel');
    element('main').hidden = true;
    element('#output-hint').hidden = true;
    element('#reader-ended').hidden = false;
    return;
  }
  glassesDirectory.accept(event);
  if (event.session !== currentSession) return;
  if (event.type === 'directory') {
    if (connected && current && !voiceDisposed) await glassesDirectory.handle(event);
    return;
  }
  if (event.type === 'callUi') {
    callActive = event.active;
    callRecovery.changed(event.active, event.session, narrator, speechEngine === 'edge' ? edgeSpeech : null);
    return;
  }
  if (event.type === 'followReady') { follow.accept(event); return; }
  if (event.type === 'imageStatus') {
    acceptImageStatus(event);
    return;
  }
  if (event.type === 'needImage') {
    queueImageTransfer(event);
    return;
  }
  if (event.type === 'needWindow') {
    try {
      await sendTextWindow(event);
    } catch (error) {
      setStatus(`Failed to send text: ${error.message}`, true);
    }
    return;
  }
  if (event.type === 'progress') {
    if (glassesDirectory.active) return;
    readyNarrationSession = event.session;
    if (narrator.active) {
      if (follow.pending || (!event.playing && audioFollowOffsets.has(event.offset))) return;
      if (event.playing || event.offset !== currentOffset)
        narrator.stop('Glasses reading position changed. Start narration again to follow it.');
    }
    current.fontMode = event.fontMode;
    await applyReaderPosition(event.offset, event.endOffset, event.playing);
    if (event.session !== currentSession) return;
    tryAutoNarration();
    if (openingImage && event.session === currentSession) {
      const request = openingImage;
      openingImage = undefined;
      queueImageTransfer(request);
    }
    return;
  }
  if (event.type !== 'action') return;
  if (event.action === readerAction.toggleNarration) {
    callRecovery.cancel();
    toggleNarration(narrator, speechAllowed && connected,
      () => { if (speechEngine === 'edge') edgeSpeech.unlock(); });
    void syncNarrationState(currentSession, narrator.state);
    return;
  }
  if (![readerAction.bookmark, readerAction.previousChapter, readerAction.nextChapter].includes(event.action)) return;
  currentOffset = event.offset;
  if (event.action === readerAction.bookmark) {
    const added = { ...cursorAt(currentOffset), savedAt: Date.now() };
    const bookmarks = [...(current.bookmarks ?? []).filter((entry) => entry.offset !== added.offset), added]
      .sort((left, right) => (right.savedAt ?? 0) - (left.savedAt ?? 0))
      .slice(0, MAX_BOOKMARKS)
      .sort((left, right) => left.offset - right.offset);
    current = { ...current, bookmarks, updatedAt: Date.now() };
    await database.putMetadata(current);
    refreshBookmarks();
    setStatus('Bookmark saved on the phone.');
    return;
  }
  const index = chapterIndexAt(currentChapters, currentOffset);
  const targetIndex = event.action === readerAction.previousChapter
    ? Math.max(0, index - 1)
    : Math.min(currentChapters.length - 1, index + 1);
  const chapter = currentChapters[targetIndex];
  await openOnGlasses({
    offset: chapter.byteOffset,
    sourceOffset: chapter.sourceOffset,
    windowOffset: chapter.byteOffset,
  });
}

function applyReaderPosition(offset, endOffset, isPlaying) {
  currentOffset = Math.min(offset, Math.max(0, current.textBytes - 1));
  visibleEnd = endOffset;
  playing = isPlaying;
  renderReader();
  scheduleSave();
  return syncChapter();
}

function clearImageWaiter() {
  if (!imageStatusWaiter) return;
  clearTimeout(imageStatusWaiter.timer);
  imageStatusWaiter.resolve();
  imageStatusWaiter = undefined;
}

function cancelImageTransfers() {
  imageGeneration++;
  openingImage = undefined;
  clearImageWaiter();
}

async function sendControl(control, value = 0) {
  narrator.stop('Reading controls changed. Start narration from the current position.');
  if (!gm || !currentSession) return false;
  try {
    await gm.plugin.sendMessage(READER_CHANNEL, encodeControl(currentSession, control, value));
    return true;
  } catch (error) {
    setStatus(`Control failed: ${error.message}`, true);
    return false;
  }
}

function chapterLabel(chapter) {
  return !chapter || chapter.generatedTitle ? t('Full Text') : chapter.title;
}

// A heading can appear halfway down a page. Use the last visible byte for
// titles only; progress, resuming and bookmarks still refer to the first line.
function chapterDisplayOffset() {
  return visibleEnd > currentOffset && visibleEnd <= current.textBytes ? visibleEnd - 1 : currentOffset;
}

function chapterTitleAt(offset) {
  if (currentChapters.length === 0) return '';
  const index = chapterIndexAt(currentChapters, offset);
  const chapter = currentChapters[index];
  // Empty title asks the glasses to localize their own "Full Text" label.
  return !chapter || chapter.generatedTitle ? '' : chapter.title;
}

function syncChapter(force = false) {
  if (!gm || !currentSession) return;
  const session = currentSession;
  chapterSync = chapterSync.then(async () => {
    if (session !== currentSession) return;
    const title = chapterTitleAt(chapterDisplayOffset());
    if (!force && title === glassesChapterTitle) return;
    await gm.plugin.sendMessage(READER_CHANNEL, encodeChapter(session, title));
    if (session === currentSession) glassesChapterTitle = title;
  }).catch(error => {
    if (session === currentSession) setStatus(`Chapter sync failed: ${error.message}`, true);
  });
  return chapterSync;
}

function bookmarkLabel(bookmark) {
  const percentage = (bookmark.offset / Math.max(1, current.textBytes) * 100).toFixed(1);
  const chapter = chapterLabel(currentChapters[chapterIndexAt(currentChapters, bookmark.offset)]);
  return `${percentage}% · ${chapter}`;
}

async function deleteBookmark(bookmark, row) {
  const book = current;
  if (!book || !confirm(t(`Delete bookmark at ${bookmarkLabel(bookmark)}?`))) return;
  row.querySelectorAll('button').forEach((button) => { button.disabled = true; });
  try {
    const updated = await database.deleteBookmark(book, bookmark.offset);
    if (current?.fileId !== book.fileId) return;
    current = updated;
    refreshBookmarks();
    setStatus('Bookmark deleted.');
  } catch (error) {
    if (row.isConnected) {
      row.querySelectorAll('button').forEach((button) => { button.disabled = false; });
    }
    setStatus(`Bookmark deletion failed: ${error.message}`, true);
  }
}

function updateDirectoryPosition() {
  if (!dialog.open || dialogKind !== 'directory') return;
  const index = chapterIndexAt(currentChapters, narrationBusy ? narrationOffset : chapterDisplayOffset());
  if (index === directoryIndex) return;
  dialogList.children[directoryIndex]?.removeAttribute('aria-current');
  dialogList.children[index]?.setAttribute('aria-current', 'location');
  directoryIndex = index;
}

function refreshBookmarks() {
  if (!dialog.open) return;
  if (dialogKind === 'bookmark') {
    renderDialogList('bookmark');
    return;
  }
  const scrollTop = dialogList.scrollTop;
  renderDialogList('directory');
  dialogList.scrollTop = scrollTop;
}

function renderDialogList(kind) {
  dialogKind = kind;
  if (!current) return;
  dialogList.replaceChildren();
  if (kind === 'directory') {
    dialogTitle.textContent = t('Contents');
    directoryIndex = -1;
    const marked = new Set((current.bookmarks ?? []).map(({ offset }) => chapterIndexAt(currentChapters, offset)));
    const icon = element('[data-action="bookmark"] svg');
    for (const [index, chapter] of currentChapters.entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chapter-item';
      button.textContent = chapterLabel(chapter);
      if (marked.has(index)) {
        button.setAttribute('aria-label', `${button.textContent} · ${t('Bookmarked')}`);
        button.append(icon.cloneNode(true));
      }
      button.addEventListener('click', () => {
        dialog.close();
        void openOnGlasses(chapter.byteOffset);
      });
      dialogList.append(button);
    }
    updateDirectoryPosition();
  } else {
    dialogTitle.textContent = t('Bookmarks');
    const bookmarks = current.bookmarks ?? [];
    if (bookmarks.length === 0) {
      const note = document.createElement('p');
      note.textContent = t('No bookmarks yet. Double-click the primary glasses button to add one.');
      dialogList.append(note);
    }
    for (const bookmark of bookmarks) {
      const row = document.createElement('div');
      row.className = 'bookmark-row';
      const label = bookmarkLabel(bookmark);
      const openButton = document.createElement('button');
      openButton.type = 'button';
      openButton.className = 'bookmark-open';
      openButton.textContent = label;
      openButton.addEventListener('click', () => {
        dialog.close();
        void openOnGlasses(bookmark);
      });
      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'bookmark-delete danger';
      deleteButton.textContent = t('Delete');
      deleteButton.setAttribute('aria-label', t(`Delete bookmark at ${label}`));
      deleteButton.addEventListener('click', () => void deleteBookmark(bookmark, row));
      row.append(openButton, deleteButton);
      dialogList.append(row);
    }
  }
}

function showList(kind) {
  renderDialogList(kind);
  if (!current) return;
  dialog.showModal();
  if (kind === 'directory') {
    updateDirectoryPosition();
    dialogList.children[directoryIndex]?.scrollIntoView({ block: 'center' });
  }
}

importButton.addEventListener('click', () => void importNovel());
element('#user-guide').addEventListener('click', () => void openGuide(guideForLanguage(language()).fileId));

document.querySelectorAll('[data-control]').forEach((button) => {
  button.addEventListener('click', () => {
    const control = readerControl[button.dataset.control];
    if (control) narrator.stop();
    if (control) void sendControl(control);
  });
});

function confirmBookRemoval(title) {
  const prompt = element('#delete-book-dialog');
  if (prompt.open) return false;
  const name = element('#delete-book-name');
  name.textContent = title;
  // Escape / Android Back must never reuse a previous confirmation.
  prompt.returnValue = 'cancel';
  prompt.showModal();
  name.scrollTop = 0;
  return new Promise(resolve => prompt.addEventListener('close', () => {
    name.textContent = '';
    resolve(prompt.returnValue === 'delete');
  }, { once: true }));
}

element('#delete-book-dialog').addEventListener('click', event => {
  if (event.target === event.currentTarget) event.currentTarget.close('cancel');
});

async function removeCurrentBook(button) {
  const book = current;
  if (!book || button.disabled) return;
  if (database.isBuiltInGuide(book.fileId)) {
    setStatus('Built-in guides cannot be removed.', true);
    return;
  }
  if (!await confirmBookRemoval(book.title) || current?.fileId !== book.fileId || voiceDisposed) return;
  button.disabled = true;
  let removed = false;
  try {
    removed = await database.deleteBook(book.fileId);
    if (!removed) {
      setStatus('The file was not removed from the phone library.', true);
      return;
    }
    if (current?.fileId === book.fileId) {
      const session = currentSession;
      glassesDirectory.close();
      narrator.stop();
      cancelImageTransfers();
      clearTimeout(saveTimer);
      saveTimer = undefined;
      current = undefined;
      currentFile = undefined;
      currentChapters = [];
      windowCache = [];
      currentSession = 0;
      glassesChapterTitle = '';
      renderReader();
      if (gm && session) await gm.plugin.sendMessage(READER_CHANNEL, encodeClose(session)).catch(() => undefined);
    }
    await closePdfReader(book.fileId);
    await reloadBooks();
    setStatus('File removed from the phone library.');
  } catch (error) {
    setStatus(removed ? `File removed, but library refresh failed: ${error.message}`
      : `File removal failed: ${error.message}`, true);
  } finally {
    button.disabled = false;
  }
}

document.querySelectorAll('[data-action]').forEach((button) => {
  button.addEventListener('click', () => {
    const action = button.dataset.action;
    if (action === 'directory' || action === 'bookmark') showList(action);
    if (action === 'delete') void removeCurrentBook(button);
  });
});

fontMode.addEventListener('change', async () => {
  if (!current) return;
  current.fontMode = Number(fontMode.value);
  await database.putMetadata({ ...current, updatedAt: Date.now() });
  await sendControl(readerControl.setFont, current.fontMode);
});

readingMode.addEventListener('change', async () => {
  if (!current) return;
  const session = currentSession;
  current.readingMode = readingMode.value === 'page' ? 'page' : 'scroll';
  ensureScrollDisplay();
  await database.putMetadata({ ...current, updatedAt: Date.now() });
  if (!current || session !== currentSession) return;
  await sendControl(readerControl.setMode,
    current.readingMode === 'page' ? readerMode.page : readerMode.scroll);
  if (!current || session !== currentSession) return;
  if (current.readingMode === 'scroll') void syncGlassesDisplay();
  renderReader();
});

scrollSpeed.addEventListener('change', async () => {
  if (!current) return;
  current.speed = Number(scrollSpeed.value);
  current.speedProfileVersion = SCROLL_SPEED_PROFILE_VERSION;
  await database.putMetadata({ ...current, updatedAt: Date.now() });
  await sendControl(readerControl.setSpeed, current.speed);
});

pageInterval.addEventListener('input', () => {
  pageIntervalValue.textContent = t(`${pageInterval.value}s`);
});

pageInterval.addEventListener('change', async () => {
  if (!current) return;
  current.pageIntervalSeconds = Math.max(4, Math.min(20, Number(pageInterval.value)));
  await database.putMetadata({ ...current, updatedAt: Date.now() });
  await sendControl(readerControl.setPageInterval, current.pageIntervalSeconds);
});

pushButton.addEventListener('click', () => {
  // Explicit Send is a new reading request, unlike background reconnection.
  // Unlock audio inside this gesture, not the later Bluetooth ACK callback.
  const sending = openOnGlasses(currentOffset, true);
  if (autoNarration && speechEngine === 'edge') edgeSpeech.unlock();
  void sending;
});
element('#dialog-close').addEventListener('click', () => dialog.close());
bridgeState.addEventListener('click', () => {
  if (!bridgeReady) globalThis.location.reload();
});

async function initializeBridge() {
  try {
    gm = createGMPlugin();
    await waitWithTimeout(gm.ready(), 8000, 'Bridge bootstrap timed out');
    edgeSpeech.setNetwork(gm.network);
    speechAllowed = true;
    updateNarrationAvailability();
    gm.on('runtime.lifecycleChanged', ({ state }) => {
      if (voiceDisposed) return;
      if (state === 'running' && bridgeReady && connected)
        void localeSync.request(newSession());
      speechAllowed = state === 'running' || state === 'suspended';
      if (!speechAllowed) {
        callRecovery.cancel();
        narrator.pause('Runtime paused. Continue after returning to the plugin.');
      }
      updateNarrationAvailability();
      renderVoices();
      narrator.refresh();
      if (speechAllowed) tryAutoNarration();
    });
    gm.plugin.onMessage((message) => void handleReaderEvent(message));
    gm.device.onConnection((event) => {
      if (voiceDisposed) return;
      connected = event.connected === true;
      if (!connected) {
        glassesDirectory.close();
        callActive = false;
        localeSync.reset();
        callRecovery.cancel();
        cancelImageTransfers();
        narrator.pause('Glasses disconnected. Reconnect before continuing.');
      }
      bridgeState.textContent = t(connected ? 'Glasses Connected' : 'Glasses Disconnected');
      bridgeState.classList.toggle('connected', connected);
      if (connected && bridgeReady) void localeSync.request(newSession());
      if (connected && current) void openOnGlasses(currentOffset);
    });
    subscriptionId = (await gm.device.subscribeEvents(['connection'])).subscriptionId;
    const info = await gm.device.getInfo();
    connected = info.connected === true;
    bridgeReady = true;
    if (connected) await localeSync.request(newSession());
    if (voiceDisposed) return false;
    bridgeState.textContent = t(connected ? 'Glasses Connected' : 'Bridge Ready');
    bridgeState.classList.toggle('connected', connected);
    setStatus('Bridge ready. You can now import a TXT, EPUB or PDF file.');
    return true;
  } catch (error) {
    bridgeState.textContent = t('Connection Timed Out · Retry');
    setStatus(`Glasses Bridge unavailable: ${error.message}. Tap the top-right button to retry.`, true);
    return false;
  }
}

async function initialize() {
  importButton.disabled = true;
  const initialized = await initializeBridge();
  if (!initialized) return;
  await restoreVoice();
  try {
    database = new ReaderStorage(gm, { includeGuides: true });
    await database.open();
    await reloadBooks();
    importButton.disabled = false;
    if (books.length > 0) {
      const guidesOnly = books.every(book => database.isBuiltInGuide(book.fileId));
      await openBook(guidesOnly ? guideForLanguage(language()).fileId : books[0].fileId);
    } else {
      setStatus('Library ready. Import a TXT, EPUB or PDF file to start reading.');
    }
  } catch (error) {
    setStatus(`Local library unavailable: ${error.message}`, true);
  }
}

let displayedLanguage = language();
function refreshLanguage() {
  if (voiceDisposed || displayedLanguage === language()) return;
  displayedLanguage = language();
  refreshStaticLanguage();
  renderVoices();
  renderLibrary();
  renderReader();
  bridgeState.textContent = t(bridgeReady
    ? (connected ? 'Glasses Connected' : 'Glasses Disconnected')
    : 'Connection Timed Out · Retry');
  if (lastStatus) status.textContent = t(lastStatus.message);
  if (lastImportMessage) importStatus.textContent = t(lastImportMessage);
  if (lastUsage) fileImportHint.textContent = t(lastUsage);
  if (lastNarrationReport) {
    const { state, message, offset } = lastNarrationReport;
    if (lastNarrationReport.loading) element('#speech-loading-text').textContent = t(message);
    element('#narration-status').textContent = t(message) + (current
      ? ` · ${(Math.min(offset, current.textBytes) / Math.max(1, current.textBytes) * 100).toFixed(1)}%` : '');
    element('#speech-pause').textContent = t(state === 'paused' ? 'Continue Narration' : 'Pause Narration');
  }
  if (dialog.open) renderDialogList(dialogKind);
}
window.addEventListener('languagechange', refreshLanguage);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshLanguage(); });
window.addEventListener('pagehide', () => eyeballCleanup());

function eyeballCleanup(closeToken = currentSession) {
  if (voiceDisposed) return;
  voiceDisposed = true;
  glassesDirectory.close();
  autoStartSession = readyNarrationSession = 0;
  bridgeReady = false;
  speechAllowed = false;
  narrator.dispose();
  edgeSpeech.dispose();
  // CLOSE also acknowledges a glasses-initiated exit. Do not wait for storage first.
  const close = gm && closeToken
    ? gm.plugin.sendMessage(READER_CHANNEL, encodeClose(closeToken)) : undefined;
  localeSync.reset();
  const deletePrompt = element('#delete-book-dialog');
  if (deletePrompt.open) deletePrompt.close('cancel');
  callRecovery.cancel();
  if (audioStartDialog.open) audioStartDialog.close();
  void closePdfReader();
  systemSynth?.removeEventListener?.('voiceschanged', renderVoices);
  clearTimeout(outputHintTimer);
  clearTimeout(saveTimer);
  cancelImageTransfers();
  clearPhoneIllustration();
  const pendingSave = persistReadingState();
  const unsubscribe = gm && subscriptionId ? gm.device.unsubscribeEvents(subscriptionId) : undefined;
  void Promise.allSettled([close, unsubscribe, pendingSave, voiceSave]).then(() => gm?.close());
  currentFile = undefined;
  windowCache = [];
  currentSession = 0;
  glassesChapterTitle = '';
}

void initialize();
