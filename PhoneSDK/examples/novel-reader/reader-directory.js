import { chapterIndexAt } from './reader-core.js';
import { directoryOp as op, encodeDirectory, encodeDirectoryJump } from './reader-protocol.js';

// Browsing never moves the book cursor. The first event for the replacement
// session confirms the glasses accepted the jump, not just its transport.
export function createGlassesDirectory({ snapshot, send, load, commit, newSession, label,
  canResume, onError, clock = globalThis }) {
  let menu, timer, lastSession, lastToken;
  function close(resume = false) {
    const old = menu;
    menu = undefined;
    clock.clearTimeout(timer);
    if (!old || !resume || !old.wasSpeaking) return;
    const { session, narrator } = snapshot();
    if (old.session === session && narrator === old.owner && narrator.state === 'paused' && canResume())
      narrator.resume();
  }
  function renew() {
    clock.clearTimeout(timer);
    // The glasses return after 30 s idle. Recover even if CANCEL was lost.
    timer = clock.setTimeout(() => close(true), 40000);
  }
  async function handle(event) {
    const { session, chapters, bookmarks, narrator, spokenOffset } = snapshot();
    if (!session || event.session !== session || !chapters.length) return;
    if (event.op === op.open && menu?.token !== event.token) {
      if (lastSession === session && event.token <= lastToken) return;
      const wasSpeaking = narrator.state === 'playing' ||
        (menu?.session === session && menu.owner === narrator && menu.wasSpeaking && narrator.state === 'paused');
      const active = chapterIndexAt(chapters, narrator.active ? spokenOffset : event.value);
      lastSession = session;
      lastToken = event.token;
      menu = { session, token: event.token, active, wasSpeaking, owner: narrator };
      if (narrator.state === 'playing') narrator.pause();
    }
    const current = menu;
    if (!current || current.session !== session || current.token !== event.token) return;
    if (event.op === op.cancel) { close(true); return; }
    renew();
    if (current.selecting || event.op === op.keepAlive) return;
    try {
      if (event.op === op.select) {
        const chapter = chapters[event.value];
        if (!chapter) return;
        current.selecting = true;
        const window = await load(chapter);
        if (menu !== current || snapshot().session !== session) return;
        const speech = current.owner === narrator && narrator.state === 'paused'
          ? (current.wasSpeaking && canResume() ? 1 : 2) : 0;
        const nextSession = newSession();
        const packet = encodeDirectoryJump({ session, token: current.token, nextSession, speech, window });
        current.pending = { nextSession, speech, window };
        await send(packet);
      } else if (event.op === op.open || event.op === op.page) {
        const center = event.op === op.open ? current.active : event.value;
        const marked = new Set(bookmarks.map(b => chapterIndexAt(chapters, b.offset)));
        await send(encodeDirectory({ ...current, chapters, center, marked, label }));
      }
    } catch (error) {
      if (menu !== current) return;
      // Keep the old book and voice until cancellation or the UI timeout.
      onError(error);
    }
  }
  function accept(event) {
    if (!menu?.pending || event.session !== menu.pending.nextSession ||
        !['progress', 'needWindow', 'needImage'].includes(event.type)) return;
    const { session, narrator } = snapshot();
    if (menu.session !== session) return;
    const jump = menu.pending;
    if (narrator !== menu.owner || narrator.state !== 'paused') jump.speech = 0;
    else if (jump.speech === 1 && !canResume()) jump.speech = 2;
    close();
    commit(jump);
  }
  return { handle, accept, close, get active() { return Boolean(menu); } };
}
