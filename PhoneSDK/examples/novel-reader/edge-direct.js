import { CLIENT_TOKEN, CLIENT_VERSION, edgeToken } from './edge-token.js';
import { EDGE_VOICES } from './edge-voices.js';

export const VOICES = EDGE_VOICES.map(voice => voice.name);
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/159.0.0.0';
const decoder = new TextDecoder();
const xml = value => value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function uuid(crypto) {
  const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
function timestamp(now) {
  const parts=new Date(now).toUTCString().replace(',','').split(' ');
  return `${parts[0]} ${parts[2]} ${parts[1]} ${parts[3]} ${parts[4]} GMT+0000 (Coordinated Universal Time)`;
}
export function requestMessages(text,voice,id,now=Date.now(),rate=1) {
  const role = EDGE_VOICES.find(entry => entry.name === voice);
  if(!role) throw new Error('Unsupported voice');
  if(typeof text!=='string'||!text.trim()||Array.from(text).length>1200) throw new Error('Enter 1–1200 characters');
  if(!Number.isFinite(rate)||rate<0.5||rate>2) throw new Error('Invalid speech rate');
  if(/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(text)) throw new Error('Text contains unsupported control characters');
  const stamp=timestamp(now);
  const speed=Math.round((rate-1)*100);
  const ssml=`<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${role.lang}'><voice name='${voice}'><prosody pitch='+0Hz' rate='${speed>=0?'+':''}${speed}%' volume='+0%'>${xml(text)}</prosody></voice></speak>`;
  return [
    `X-Timestamp:${stamp}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n${JSON.stringify({context:{synthesis:{audio:{metadataoptions:{sentenceBoundaryEnabled:'false',wordBoundaryEnabled:'true'},outputFormat:'audio-24khz-48kbitrate-mono-mp3'}}}})}\r\n`,
    `X-RequestId:${id}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${stamp}Z\r\nPath:ssml\r\n\r\n${ssml}`,
  ];
}
export function parseFrame(data) {
  let header,body;
  if(typeof data==='string') {
    const end=data.indexOf('\r\n\r\n');
    if(end<0||end>16384) throw new Error('Invalid text frame');
    header=data.slice(0,end);body=data.slice(end+4);
  } else {
    const bytes=new Uint8Array(data);
    if(bytes.length<2) throw new Error('Missing binary header');
    const n=(bytes[0]<<8)|bytes[1];
    if(n>16384||n+2>bytes.length) throw new Error('Invalid binary header length');
    header=decoder.decode(bytes.subarray(2,n+2));body=bytes.subarray(n+2);
  }
  const headers={};
  for(const line of header.split('\r\n')) {
    const colon=line.indexOf(':');if(colon>0) headers[line.slice(0,colon).toLowerCase()]=line.slice(colon+1).trim();
  }
  return {path:headers.path,type:headers['content-type'],body};
}

export function startSynthesis({text,voice,rate=1,log=()=>{},network}, env=globalThis) {
  let socket,settled=false,opened=false,idle,total,resolve,reject;
  let chunks=[],bytes=0,packets=0,boundaries=[];
  const promise=new Promise((a,b)=>{resolve=a;reject=b;});
  function finish(error) {
    if(settled) return;
    settled=true;env.clearTimeout(idle);env.clearTimeout(total);
    if(socket) {
      socket.onopen=socket.onmessage=socket.onerror=socket.onclose=null;
      try { socket.close(1000,'done'); } catch { /* Already closed. */ }
    }
    if(error) { chunks=[];reject(error); }
    else { resolve({blob:new env.Blob(chunks,{type:'audio/mpeg'}),bytes,packets,boundaries});chunks=[]; }
  }
  const arm=(ms,label)=>{env.clearTimeout(idle);idle=env.setTimeout(()=>finish(new Error(label)),ms);};
  function failSocket(event) {
    if (settled) return;
    // Never log raw errors, headers, service messages or the URL with its query.
    const { code, httpStatus } = event ?? {};
    let failure = typeof code === 'string' && /^[A-Z][A-Z_0-9]{0,63}$/.test(code) ? code : 'WebSocket error';
    if (Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599)
      failure += ` (HTTP ${httpStatus})`;
    log('WS_ERROR', failure);
    finish(new Error(failure));
  }
  async function connect() {
    total=env.setTimeout(()=>finish(new Error('Synthesis exceeded 60 seconds')),60000);
    const messages=requestMessages(text,voice,uuid(env.crypto),Date.now(),rate);
    const url=new URL('wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1');
    url.searchParams.set('TrustedClientToken',CLIENT_TOKEN);
    url.searchParams.set('ConnectionId',uuid(env.crypto));
    url.searchParams.set('Sec-MS-GEC',edgeToken());
    url.searchParams.set('Sec-MS-GEC-Version',CLIENT_VERSION);
    log('CONNECTING',`speech.platform.bing.com | GEC v2 | ${voice}`);
    try {
      const useBridge = typeof network?.createWebSocket === 'function' && await network.isWebSocketSupported?.();
      if (settled) return;
      // Give the host's 15 s handshake timeout time to deliver CONNECT_TIMEOUT.
      arm(useBridge ? 20000 : 15000, 'WebSocket connection timed out');
      socket = useBridge
        ? network.createWebSocket(url.toString(), { headers: { 'User-Agent': USER_AGENT } })
        : new env.WebSocket(url.toString());
      socket.onerror = useBridge ? failSocket : () => log('WS_ERROR', 'Browser WebSocket error; waiting for close code');
    } catch (error) { return failSocket(error); }
    socket.binaryType='arraybuffer';
    socket.onopen=()=>{
      if(settled) return;opened=true;log('OPEN','WebSocket handshake accepted');
      try { for(const message of messages) socket.send(message);log('SENT','Configuration + SSML');arm(30000,'No synthesis data for 30 seconds'); }
      catch(error) { failSocket(error); }
    };
    socket.onmessage=event=>{
      if(settled) return;
      try {
        if(typeof event.data==='string'&&event.data.length>262144) throw new Error('Text frame too large');
        const frame=parseFrame(event.data);
        arm(30000,'No synthesis data for 30 seconds');
        if(frame.body instanceof Uint8Array) {
          if(frame.path!=='audio'||(frame.type&&frame.type!=='audio/mpeg')) throw new Error('Unexpected binary frame');
          if(frame.body.length) {
            bytes+=frame.body.length;packets++;
            if(bytes>3*1024*1024) throw new Error('Audio exceeded 3 MB test limit');
            chunks.push(frame.body);if(packets===1||packets%10===0) log('AUDIO',`${packets} packets / ${bytes} bytes`);
          }
        } else if(frame.path==='turn.end') {
          log('TURN_END',`${packets} packets / ${bytes} bytes`);
          finish(bytes?undefined:new Error('Turn ended without audio'));
        } else if(frame.path==='audio.metadata') {
          for(const entry of JSON.parse(frame.body).Metadata ?? []) {
            if(entry.Type!=='WordBoundary') continue;
            const data=entry.Data;
            if(Number.isFinite(data?.Offset)&&data.Offset>=0&&typeof data.text?.Text==='string') {
              if(boundaries.length>=5000) throw new Error('Too many speech boundaries');
              boundaries.push({time:data.Offset/1e7,text:data.text.Text});
            }
          }
        } else if(['turn.start','response'].includes(frame.path)) {
          // Do not log response bodies, input text or subtitle text.
          if(frame.path!=='audio.metadata') log('FRAME',frame.path);
        } else throw new Error(`Unexpected service response: ${String(frame.path).slice(0,80)}`);
      } catch(error) { finish(error); }
    };
    socket.onclose=event=>{
      log('CLOSE',`code=${event.code}; clean=${event.wasClean}; phase=${opened?'synthesis':'handshake'}; bytes=${bytes}`);
      finish(new Error(`WebSocket closed (${event.code}) before turn.end; ${bytes} audio bytes.`));
    };
  }
  void connect().catch(finish);
  return {promise,cancel(){finish(new Error('Test cancelled'));}};
}
