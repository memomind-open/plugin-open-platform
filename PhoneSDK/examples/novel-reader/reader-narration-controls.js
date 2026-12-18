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

// CALL_UI refers to the glasses' phone overlay, never to ordinary app hiding.
export function createCallRecovery(env, canResume, onBlocked) {
  let pending, timer;
  function cancel() {
    env.clearTimeout(timer);
    pending = undefined;
  }
  function changed(active, session, narrator, edge) {
    if (active) {
      const interrupted = narrator.state === 'playing';
      const repeated = pending?.session === session && pending.owner === narrator;
      cancel();
      if (interrupted) narrator.pause();
      // Even an already paused Edge queue needs a new route on manual Continue.
      if (narrator.state !== 'paused') return;
      edge?.invalidateOutput();
      if (interrupted || repeated) pending = { session, owner: narrator };
      return;
    }
    const request = pending;
    if (!request || request.session !== session || request.owner !== narrator || request.ending) return;
    request.ending = true;
    const valid = () => pending === request && narrator.state === 'paused' && canResume(session, narrator);
    // Allow the phone to switch from the call route back to media output.
    timer = env.setTimeout(async () => {
      if (!valid()) return;
      if (edge) {
        const blocked = () => {
          if (!valid()) return;
          cancel();
          onBlocked();
        };
        timer = env.setTimeout(blocked, 3000);
        const ready = await edge.unlock();
        if (!ready) { blocked(); return; }
      }
      if (valid()) { cancel(); narrator.resume(); }
    }, 800);
  }
  return { changed, cancel };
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
