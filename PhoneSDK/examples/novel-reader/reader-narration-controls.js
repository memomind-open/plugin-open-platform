// A glasses click is a speech toggle, not a seek or an auto-turn command.
export function shouldAutoNarrate({ enabled, pendingSession, session, allowed, connected, hidden, mode, state }) {
  return enabled && Boolean(session) && pendingSession === session && allowed && connected && !hidden &&
    mode === 'page' && state === 'idle';
}

export function toggleNarration(narrator, canResume, unlock = () => {}) {
  if (narrator.state === 'playing') { narrator.pause(); return true; }
  if (narrator.state !== 'paused' || !canResume) return false;
  unlock();
  narrator.resume();
  return true;
}

// Serialize state acknowledgements. Superseded sessions/states never enter a
// new book. A failed send is retryable on the next report or glasses action.
export function createNarrationStateSync(send, isCurrent, onError) {
  let desired, sent, work = Promise.resolve();
  return (session, state) => {
    if (!session) return;
    const mode = state === 'playing' ? 1 : state === 'paused' ? 2 : 0;
    const key = `${session}:${mode}`;
    desired = key;
    work = work.then(async () => {
      if (desired !== key || sent === key || !isCurrent(session)) return;
      try { await send(session, mode); sent = key; }
      catch (error) { if (desired === key && isCurrent(session)) onError(error); }
    });
    return work;
  };
}
