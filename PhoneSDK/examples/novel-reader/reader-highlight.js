import { encodeHighlight } from './reader-protocol.js';

// Speech synthesis and String.slice both use UTF-16 indices.
export function spokenSentenceBounds(text, index) {
  const stop = i => /[。！？!?；;\n]/u.test(text[i]) ||
    (text[i] === '.' && !(/[0-9]/.test(text[i-1] || '') && /[0-9]/.test(text[i+1] || '')));
  const cursor = Math.max(0, Math.min(index, text.length - 1));
  let start = 0;
  while (start < text.length) {
    while (start < text.length && /\s/u.test(text[start])) start++;
    if (start === text.length) return null;
    let end = start;
    while (end < text.length && !stop(end)) end++;
    if (end < text.length) end++;
    while (end < text.length && /[”’」』"']/u.test(text[end])) end++;
    if (cursor < end || end === text.length) return { start, end };
    start = end;
  }
  return null;
}

// Keep UTF-16 speech boundaries mapped to UTF-8 book offsets, not string indices.
export function spokenSentenceRange(chunk, index) {
  if (!chunk?.text?.length || !Array.isArray(chunk.positions)) return null;
  const bounds = spokenSentenceBounds(chunk.text, index);
  if (!bounds) return null;
  const from = chunk.positions[bounds.start], to = chunk.positions[bounds.end];
  return Number.isInteger(from) && Number.isInteger(to) && from < to ? {start:from,end:to} : null;
}

// The phone follows the unread part of a sentence. The glasses still receive
// the complete sentence, and the two views share the original UTF-8 offsets.
export function unreadRange(sentence, position) {
  if (!sentence || position >= sentence.end) return null;
  return { start: Math.max(sentence.start, position), end: sentence.end };
}

export function highlightParts(bytes, offset, range) {
  const decode = part => new TextDecoder('utf-8', {fatal:true}).decode(part);
  if (!range || range.end <= offset || range.start >= offset + bytes.length)
    return [{text:decode(bytes),highlight:false}];
  const start = Math.max(0,range.start-offset), end = Math.min(bytes.length,range.end-offset);
  return [{text:decode(bytes.subarray(0,start)),highlight:false},
    {text:decode(bytes.subarray(start,end)),highlight:true},
    {text:decode(bytes.subarray(end)),highlight:false}].filter(part=>part.text);
}

// Coalesce sentence updates; a slow display never blocks the audio clock.
export function createHighlightSync(send,isCurrent,onError) {
  let desired, sent, work=Promise.resolve();
  return (session,range) => {
    if (!session) return Promise.resolve();
    const packet=encodeHighlight(session,range), key=`${session}:${range?.start || 0}:${range?.end || 0}`;
    desired=key;
    work=work.then(async()=>{
      if(desired!==key || sent===key || !isCurrent(session))return;
      try {const result=await send(packet);if(result?.sent===false)throw Error('Highlight send failed');sent=key;}
      catch(error){if(desired===key && isCurrent(session))onError(error);}
    });
    return work;
  };
}
