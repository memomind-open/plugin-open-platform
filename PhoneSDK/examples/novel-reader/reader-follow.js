import { encodeFollow, encodePageTurn } from './reader-protocol.js';

// A Bridge send ACK is not a display ACK. Wait for the reader's layout reply.
export function createFollowSync(send, env = globalThis, preview = false) {
  let sequence = 0, pending;
  function cancel(reason = 'Reading interrupted') {
    if (!pending) return;
    const old = pending; pending = null;
    env.clearTimeout(old.timer); old.reject(new Error(reason));
  }
  return {
    get pending() { return Boolean(pending); },
    cancel,
    align(session, chunk) {
      cancel();
      const requestId = sequence = (sequence + 1) >>> 0 || 1;
      return new Promise((resolve, reject) => {
        const item = { session, requestId, chunk, resolve, reject };
        pending = item;
        item.timer = env.setTimeout(() => cancel('Glasses did not confirm the text position. Update the glasses reader or reconnect'), 10000);
        Promise.resolve().then(() => {
          if (pending === item) return send(chunk.direction === undefined
            ? encodeFollow(session, requestId, chunk.offset, preview)
            : encodePageTurn(session, requestId, chunk.direction));
        }).then(result => {
          if (pending === item && result?.sent === false) cancel('Glasses did not receive the request');
        }).catch(error => { if (pending === item) cancel(error.message); });
      });
    },
    accept(event) {
      const item = pending;
      if (!item || event.type !== (preview ? 'pagePreview' : 'followReady') || event.session !== item.session ||
          event.requestId !== item.requestId ||
          (item.chunk.direction === undefined && event.offset !== item.chunk.offset)) return false;
      if (!Number.isSafeInteger(event.endOffset) || event.endOffset <= event.offset ||
          event.endOffset < item.chunk.endOffset) {
        cancel('The spoken text does not fit on the glasses page'); return false;
      }
      pending = null; env.clearTimeout(item.timer); item.resolve(event); return true;
    },
  };
}
