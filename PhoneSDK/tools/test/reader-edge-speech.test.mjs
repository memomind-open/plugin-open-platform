import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createEdgeSpeech, mapBoundaries } from '../../examples/novel-reader/reader-edge-speech.js';
import { requestMessages, startSynthesis } from '../../examples/novel-reader/edge-direct.js';
import { createNarrator } from '../../examples/novel-reader/reader-narration.js';
import { createContinuousNarrationSource } from '../../examples/novel-reader/reader-continuous.js';
import { imageMarker } from '../../examples/novel-reader/reader-epub.js';
import { createCallRecovery } from '../../examples/novel-reader/reader-narration-controls.js';
import { validVoicePreference, voiceKey } from '../../examples/novel-reader/reader-voices.js';
import { webcrypto } from 'node:crypto';
import { EDGE_VOICES } from '../../examples/novel-reader/edge-voices.js';
import { chooseVoice } from '../../examples/novel-reader/reader-voices.js';

test('expanded catalog preserves identities/defaults and accepts all 158 roles with their locales',()=>{
  const f=fixture();
  const voices=f.adapter.env.speechSynthesis.getVoices();
  assert.equal(voices.length,158);
  assert.equal(new Set(voices.map(v=>v.name)).size,158);
  assert.equal(voices.filter(v=>v.lang.startsWith('zh')).length,14);
  assert.equal(voices.filter(v=>v.lang.startsWith('en')).length,30);
  assert.equal(chooseVoice(voices,'','zh-CN').name,'zh-CN-XiaoxiaoNeural');
  assert.equal(chooseVoice(voices,'','en-US').name,'en-US-AriaNeural');
  const saved=JSON.stringify(['edge:en-US-GuyNeural','en-US-GuyNeural','en-US',false]);
  assert.equal(chooseVoice(voices,saved,'zh-CN').name,'en-US-GuyNeural');
  for(const voice of EDGE_VOICES) {
    assert.ok(['Male','Female'].includes(voice.gender));
    assert.ok(voice.name.startsWith(voice.lang+'-'));
    assert.ok(requestMessages('Hello 你好',voice.name,'test')[1].includes(voice.name));
    assert.ok(requestMessages('Hello 你好',voice.name,'test')[1].includes("xml:lang='" + voice.lang + "'"));
    assert.equal(chooseVoice(voices,voiceKey({...voice,voiceURI:`edge:${voice.name}`,localService:false}),'en-US').name,voice.name);
  }
  f.adapter.dispose();
});

const settle = async () => { for(let i=0;i<20;i++) await Promise.resolve(); };
function fixture({ delayedResume = false } = {}) {
  const jobs=[], nodes=[], timers=new Map(); let id=0, context;
  let finishResume;
  class AudioContext {
    constructor(){context=this;this.state='suspended';this.currentTime=0;}
    resume(){
      if(delayedResume && this.state !== 'running')return new Promise(resolve=>{
        const previous=finishResume;
        finishResume=()=>{previous?.();this.state='running';resolve();};
      });
      this.state='running';return Promise.resolve();
    }
    suspend(){this.state='suspended';return Promise.resolve();}
    close(){this.closed=true;return Promise.resolve();}
    decodeAudioData(){return Promise.resolve({duration:10});}
    createBufferSource(){const node={connect(){},disconnect(){},start(when,offset){this.started=true;this.offset=offset;},stop(){this.stopped=true;}};nodes.push(node);return node;}
  }
  const adapter=createEdgeSpeech({AudioContext,setTimeout(fn){timers.set(++id,fn);return id;},clearTimeout(id){timers.delete(id);}}, options=>{
    let resolve,reject;
    const job={options,promise:new Promise((a,b)=>{resolve=a;reject=b;}),
      resolve(boundaries=[]){resolve({blob:new Blob(['mp3']),boundaries});}, reject,
      cancel(){this.cancelled=true;reject(new Error('cancelled'));}};
    jobs.push(job);return job;
  });
  adapter.unlock();
  const item=text=>({text,lang:'en-US',rate:1});
  return {adapter,jobs,nodes,timers,item,finishResume:()=>finishResume?.(),get context(){return context;}};
}
function illustratedReading(f) {
  const narrator = createNarrator(f.adapter.env);
  const positions = [];
  let dismiss;
  const slides = {
    enabled: () => true, preload() {}, cancel() {},
    present: () => new Promise(resolve => { dismiss = resolve; }),
  };
  const before = 'Before.' + imageMarker(1);
  const bytes = new TextEncoder().encode(before + 'After.');
  const source = createContinuousNarrationSource({ bytes, byteOffset: 0, final: true },
    0, bytes.length, null, offset => positions.push(offset), undefined, { slides, fastStart: true });
  narrator.start(source);
  return { narrator, positions, dismiss: () => dismiss(), afterOffset: before.length };
}

test('Edge synthesizes and decodes during the slide, but starts audio and follow only on dismissal', async () => {
  const f = fixture(), read = illustratedReading(f);
  let decoded = 0;
  f.context.decodeAudioData = async () => { ++decoded; return { duration: 10 }; };
  await settle();
  f.jobs[0].resolve(); await settle();
  assert.equal(f.jobs.length, 1);
  f.nodes[0].onended(); await settle();
  assert.equal(f.jobs[1].options.text, 'After.');
  f.jobs[1].resolve([{ time: 0, text: 'After' }]); await settle();
  assert.equal(decoded, 2);
  assert.equal(f.nodes.length, 1);
  assert.ok(read.positions.every(n => n < read.afterOffset));
  read.dismiss(); await settle();
  assert.equal(f.nodes.length, 2);
  assert.equal(read.positions.at(-1), read.afterOffset);
  assert.equal(f.jobs.length, 2);
  f.nodes[1].onended(); await settle();
  assert.equal(read.narrator.state, 'ended');
  read.narrator.dispose(); f.adapter.dispose();
});

test('dismissing a slide cannot override pause, stop or a pending Edge decode', async () => {
  for (const action of ['pause', 'stop', 'late']) {
    const f = fixture(), read = illustratedReading(f);
    await settle();
    f.jobs[0].resolve(); await settle();
    f.nodes[0].onended(); await settle();
    if (action === 'pause') read.narrator.pause();
    if (action === 'stop') read.narrator.stop();
    read.dismiss(); await settle();
    assert.equal(f.nodes.length, 1);
    f.jobs[1].resolve(); await settle();
    if (action === 'pause') {
      assert.equal(f.nodes.length, 1);
      read.narrator.resume(); await settle();
    }
    assert.equal(f.nodes.length, action === 'stop' ? 1 : 2);
    assert.equal(f.jobs.length, 2);
    read.narrator.dispose(); f.adapter.dispose();
  }
});

function callTimers() {
  const timers=new Map();
  return {timers, env:{
    setTimeout(fn,ms){timers.set(ms,()=>{timers.delete(ms);return fn();});return ms;},
    clearTimeout(id){timers.delete(id);},
  }};
}
test('call recovery replaces even a running output and retains playback time, word index and prefetch', async () => {
  const f=fixture(), positions=[], {timers,env}=callTimers();
  const recovery=createCallRecovery(env,()=>true,()=>assert.fail('unexpected autoplay error'));
  const narrator=createNarrator(f.adapter.env);
  let committed=false;
  narrator.start({audioPriority:true,next:()=>committed?null:{text:'one two three',offset:0,endOffset:13},
    prepareNext:async()=>committed?null:{text:'next',offset:13,endOffset:17},
    commitPrepared:async()=>{committed=true;},progress:(chunk,index)=>positions.push(chunk.offset+index)});
  f.jobs[0].resolve([{time:0,text:'one'},{time:1,text:'two'},{time:4,text:'three'}]);
  await settle();f.jobs[1].resolve();await settle();
  const old=f.context, stale=f.nodes[0].onended;
  old.currentTime=2.25;
  const notify=active=>recovery.changed(active,7,narrator,f.adapter);
  notify(true);await settle();
  assert.equal(narrator.state,'paused');assert.ok(f.nodes[0].stopped);
  notify(false);const first=timers.get(800);
  notify(true);await first();assert.equal(narrator.state,'paused');
  notify(false);await timers.get(800)();await settle();
  assert.ok(old.closed);assert.notEqual(old,f.context);assert.equal(f.nodes[1].offset,2.25);
  assert.equal(f.jobs.length,2);assert.equal(narrator.state,'playing');
  assert.equal(positions.at(-1),4);
  stale();assert.equal(committed,false);
  f.nodes[1].onended();await settle();
  assert.ok(committed);assert.equal(f.nodes.length,3);assert.equal(f.jobs.length,2);
  narrator.dispose();f.adapter.dispose();assert.equal(timers.size,0);
});

test('blocked post-call output stays paused and a delayed unlock cannot override cancellation', async () => {
  const f=fixture({delayedResume:true}), {timers,env}=callTimers();
  let blocked=0;
  const recovery=createCallRecovery(env,()=>true,()=>blocked++);
  const narrator=createNarrator(f.adapter.env);
  f.finishResume();await settle();
  narrator.start({next:()=>({text:'hello',offset:0,endOffset:5})});
  f.jobs[0].resolve();await settle();
  recovery.changed(true,7,narrator,f.adapter);
  recovery.changed(false,7,narrator,f.adapter);
  const resume=timers.get(800)();
  timers.get(3000)();f.finishResume();await resume;await settle();
  assert.equal(blocked,1);assert.equal(narrator.state,'paused');assert.equal(f.nodes.length,1);
  await f.adapter.unlock();narrator.resume();await settle();
  assert.equal(f.nodes.length,2);assert.equal(f.jobs.length,1);
  narrator.dispose();f.adapter.dispose();
});

test('voice and rate changes only submit book text to Edge during active playback', async () => {
  const js = await readFile(new URL('../../examples/novel-reader/plugin.js', import.meta.url), 'utf8');
  const f = fixture({ delayedResume: true });
  const narrator = createNarrator(f.adapter.env);
  const listeners = new Map(), offsets = [];
  const context = {
    narrator, speechAllowed: true, connected: true, bridgeReady: true, document: { hidden: false },
    current: { readingMode: 'page' }, currentOffset: 20, narrationOffset: 42, autoStartSession: 0,
    audioPromptDecision: 'declined', autoNarration: false, voicePreference: '', validVoicePreference,
    speechEngine: 'edge', engineVoices: { edge: {} },
    element: id => ({ addEventListener: (type, fn) => listeners.set(id + ':' + type, fn) }),
    renderVoices() {}, saveEngine() {},
    startNarration(offset) {
      offsets.push(offset);
      narrator.start({ next: () => ({ text: 'private passage', offset, endOffset: offset + 15 }) }, offset);
    },
  };
  context.speechRate = context.element('#speech-rate');
  runInNewContext([
    js.slice(js.indexOf("element('#speech-stop').addEventListener"), js.indexOf('const syncNarrationState =')),
    js.slice(js.indexOf("element('#speech-voice').addEventListener('change'"), js.indexOf('async function restoreVoice')),
    js.slice(js.indexOf("speechRate.addEventListener('change'"), js.indexOf('function startNarration(')),
  ].join('\n'), context);
  const changeRate = value => {
    context.speechRate.value = value;
    listeners.get('#speech-rate:change')();
  };
  const changeVoice = name => listeners.get('#speech-voice:change')({
    target: { value: voiceKey(f.adapter.env.speechSynthesis.getVoices().find(v => v.name === name)) },
  });
  const checkSilent = state => {
    const before = f.jobs.length;
    changeRate('1.5');
    changeVoice('en-US-GuyNeural');
    assert.equal(f.jobs.length, before, state + ' must not submit text for synthesis');
    assert.equal(narrator.state, state);
  };
  checkSilent('idle'); // Not now
  context.audioPromptDecision = 'enabled';
  context.startNarration(20);
  assert.equal(f.jobs[0].options.voice, 'en-US-GuyNeural');
  assert.equal(f.jobs[0].options.rate, 1.5);
  changeRate('1.25');
  changeVoice('en-US-AriaNeural');
  assert.deepEqual(offsets, [20, 42, 42]);
  assert.equal(f.jobs[2].options.voice, 'en-US-AriaNeural');
  assert.equal(f.jobs[2].options.rate, 1.25);
  narrator.pause();
  checkSilent('paused');
  assert.ok(!f.jobs[2].cancelled);
  listeners.get('#speech-stop:click')();
  checkSilent('idle');
  narrator.start({ next: () => null });
  checkSilent('ended');
  narrator.dispose();
  f.adapter.dispose();
});

test('audio prepared before asynchronous gesture unlock waits instead of reporting blocked',async()=>{
  const f=fixture({delayedResume:true});let error,started=0;
  const item=f.item('hello');item.onerror=e=>{error=e;};item.onstart=()=>started++;
  assert.equal(f.adapter.isUnlocked(),false);
  f.adapter.env.speechSynthesis.speak(item);f.jobs[0].resolve();await settle();
  assert.equal(error,undefined);assert.equal(started,0);assert.equal(f.nodes.length,0);
  f.finishResume();await settle();
  assert.equal(f.adapter.isUnlocked(),true);assert.equal(error,undefined);assert.equal(started,1);
  f.adapter.dispose();
});
test('stop while waiting for audio unlock cannot start cancelled speech',async()=>{
  const f=fixture({delayedResume:true});let started=0;
  const item=f.item('hello');item.onstart=()=>started++;
  f.adapter.env.speechSynthesis.speak(item);f.jobs[0].resolve();await settle();
  f.adapter.env.speechSynthesis.cancel();f.finishResume();await settle();
  assert.equal(started,0);assert.equal(f.nodes.length,0);f.adapter.dispose();
});

test('service word positions preserve repeated words, XML entities and UTF-16 offsets',()=>{
  assert.deepEqual(mapBoundaries('hello hello & 😀中文',[
    {time:0,text:'hello'},{time:1,text:'hello'},{time:2,text:'&amp;'},
    {time:3,text:'😀'},{time:4,text:'中文'}]).map(x=>x.index),[0,6,12,14,16]);
  assert.deepEqual(mapBoundaries('hello',[{time:1,text:'missing'}]),[]);
});
test('Edge prefetches one passage without playing or reporting its position early',async()=>{
  const f=fixture(), events=[];
  const a=f.item('one'),b=f.item('two');
  a.onstart=()=>events.push('one');a.onend=()=>events.push('end');
  b.onstart=()=>events.push('two');
  f.adapter.env.speechSynthesis.speak(a);f.adapter.env.speechSynthesis.speak(b);
  assert.equal(f.jobs.length,2);
  f.jobs[1].resolve();await settle();assert.equal(f.nodes.length,0);
  f.jobs[0].resolve();await settle();assert.deepEqual(events,['one']);
  f.nodes[0].onended();assert.deepEqual(events,['one','end','two']);
  f.adapter.dispose();assert.equal(f.timers.size,0);assert.ok(f.nodes[1].stopped);
});
test('stop cancels synthesis, stale results and playback; restart remains usable',async()=>{
  const f=fixture();let starts=0;
  const item=f.item('one');item.onstart=()=>starts++;
  f.adapter.env.speechSynthesis.speak(item);f.adapter.env.speechSynthesis.cancel();
  f.jobs[0].resolve();await settle();assert.equal(starts,0);assert.ok(f.jobs[0].cancelled);
  f.adapter.env.speechSynthesis.speak(item);f.jobs[1].resolve();await settle();assert.equal(starts,1);
  const stale=f.nodes[0].onended;f.adapter.env.speechSynthesis.cancel();stale();
  assert.equal(f.timers.size,0);f.adapter.dispose();
});
test('network/permission failures surface and cancel both current and prefetched audio',async()=>{
  const f=fixture();let error;
  const a=f.item('one'),b=f.item('two');b.onerror=e=>error=e.error;
  f.adapter.env.speechSynthesis.speak(a);f.jobs[0].resolve();await settle();
  f.adapter.env.speechSynthesis.speak(b);f.jobs[1].reject(new Error('network denied'));
  await settle();assert.match(error,/network denied/);assert.ok(f.nodes[0].stopped);
  assert.equal(f.timers.size,0);f.adapter.dispose();
});
test('Edge prefetch failure waits for the current passage and retries only the next passage',async()=>{
  const f=fixture(), {timers,env}=callTimers();
  let commits=0, reads=0;
  const narrator=createNarrator({...f.adapter.env,...env});
  narrator.start({
    next:()=>reads++?null:{text:'one',offset:0,endOffset:3},
    prepareNext:async()=>commits?null:{text:'two',offset:3,endOffset:6},
    commitPrepared:async()=>{commits++;},
    onSpeechFailure(){assert.fail('unexpected page timer');},
  });
  await settle();
  f.jobs[0].resolve();await settle();
  f.jobs[1].reject(new Error('network'));await settle();
  assert.ok(!f.nodes[0].stopped);
  assert.equal(timers.has(1000),false);
  assert.equal(commits,0);
  f.nodes[0].onended();await settle();
  assert.equal(commits,1);
  timers.get(1000)();await settle();
  assert.deepEqual(f.jobs.map(job=>job.options.text),['one','two','two']);
  f.jobs[2].resolve();await settle();
  assert.ok(f.nodes[1].started);
  f.nodes[1].onended();await settle();
  assert.equal(commits,1);
  assert.equal(narrator.state,'ended');
  narrator.dispose();f.adapter.dispose();
});
test('narrator uses Edge roles/rate, word tracking, prefetch and pause/resume',async()=>{
  const f=fixture(),positions=[];
  const narrator=createNarrator(f.adapter.env);
  narrator.setVoice(voiceKey(f.adapter.env.speechSynthesis.getVoices()[3]));narrator.setRate(1.5);
  let cursor=0;
  const source={audioPriority:true,next:()=>cursor++?null:{text:'one two',offset:0,endOffset:7},
    prepareNext:async()=>cursor<2?{text:'three',offset:7,endOffset:12}:null,
    commitPrepared:async()=>{cursor=2;},progress:(chunk,index)=>positions.push([chunk.offset,index])};
  narrator.start(source);assert.equal(f.jobs[0].options.voice,'en-US-GuyNeural');
  assert.equal(f.jobs[0].options.rate,1.5);
  f.jobs[0].resolve([{time:0,text:'one'},{time:1,text:'two'}]);await settle();
  assert.equal(f.jobs.length,2);
  f.context.currentTime=1.1;for(const [id,fn] of [...f.timers]) { /* only adapter tick, not watchdog */ if(fn.toString().includes('current !== entry')) { f.timers.delete(id);fn(); } }
  assert.ok(positions.some(x=>x[1]===4));
  narrator.pause();await settle();assert.equal(narrator.state,'paused');assert.ok(!f.jobs[1].cancelled);
  assert.equal(f.context.state,'suspended');
  narrator.resume();await settle();assert.equal(f.jobs.length,2);
  assert.equal(f.context.state,'running');assert.equal(f.nodes.length,1);
  assert.ok(!f.nodes[0].stopped);
  narrator.stop();await settle();assert.equal(f.timers.size,0);f.adapter.dispose();
});
test('novel synthesis accepts long bounded passages, roles, rate and word timings',()=>{
  const [config,ssml]=requestMessages('文'.repeat(1200),'zh-CN-YunxiNeural','id',0,1.5);
  assert.match(config,/wordBoundaryEnabled.*true/);assert.match(ssml,/rate='\+50%'/);
  assert.throws(()=>requestMessages('文'.repeat(1201),'zh-CN-YunxiNeural','id'),/1200/);
  assert.throws(()=>requestMessages('text','bad','id'),/voice/);
});

test('manual page turn drops Edge prefetch without suspending output and plays the new page',async()=>{
  const f=fixture(), narrator=createNarrator(f.adapter.env);
  narrator.start({next:()=>({text:'first',offset:0,endOffset:5}),
    prepareNext:async()=>({text:'cached',offset:5,endOffset:11}),commitPrepared:async()=>{}});
  f.jobs[0].resolve();await settle();
  narrator.pauseForTurn();
  assert.ok(f.nodes[0].stopped);
  assert.ok(f.jobs[1].cancelled);
  assert.equal(f.context.state,'running');
  narrator.start({next:()=>({text:'new page',offset:20,endOffset:28})},20);
  assert.equal(f.jobs[2].options.text,'new page');
  f.jobs[1].resolve();f.jobs[2].resolve();await settle();
  assert.equal(f.nodes.length,2);
  assert.equal(narrator.state,'playing');
  narrator.dispose();f.adapter.dispose();
});

test('restarting with new voice/rate cancels old audio and prefetch before replacement',async()=>{
  const f=fixture(), narrator=createNarrator(f.adapter.env);
  narrator.start({next:()=>({text:'one two',offset:0,endOffset:7}),
    prepareNext:async()=>({text:'three',offset:7,endOffset:12}),commitPrepared:async()=>{}});
  f.jobs[0].resolve();await settle();
  assert.equal(f.jobs.length,2);
  narrator.setVoice(voiceKey(f.adapter.env.speechSynthesis.getVoices()[3]));
  narrator.setRate(1.6);
  narrator.start({next:()=>({text:'two',offset:4,endOffset:7})},4);
  assert.ok(f.nodes[0].stopped);assert.ok(f.jobs[1].cancelled);
  assert.equal(f.jobs[2].options.text,'two');
  assert.equal(f.jobs[2].options.voice,'en-US-GuyNeural');assert.equal(f.jobs[2].options.rate,1.6);
  f.jobs[1].resolve();f.jobs[2].resolve();await settle();
  assert.equal(f.nodes.length,2);
  narrator.dispose();f.adapter.dispose();
});

test('pause while synthesizing retains audio; fast resume/pause stays paused',async()=>{
  const f=fixture(), narrator=createNarrator(f.adapter.env);
  narrator.start({next:()=>({text:'hello',offset:0,endOffset:5})});
  narrator.pause();f.jobs[0].resolve();await settle();
  assert.equal(f.nodes.length,0);assert.equal(f.jobs.length,1);
  narrator.resume();narrator.pause();await settle();
  assert.equal(f.context.state,'suspended');assert.equal(f.nodes.length,0);
  narrator.resume();await settle();
  assert.equal(f.nodes.length,1);assert.equal(f.jobs.length,1);
  narrator.stop();f.adapter.dispose();
});
test('prefetch starts before first audio; loading tracks foreground wait and clears on stop',async()=>{
  const f=fixture(), reports=[];
  const narrator=createNarrator(f.adapter.env,r=>reports.push(r));
  let committed=false;
  narrator.start({audioPriority:true,next:()=>({text:'first',offset:0,endOffset:5}),
    prepareNext:async()=>committed?null:{text:'next',offset:5,endOffset:9},
    commitPrepared:async()=>{committed=true;}});
  await settle();assert.equal(f.jobs.length,2);assert.equal(f.nodes.length,0);
  assert.equal(reports.at(-1).loading,true);
  narrator.refresh();assert.equal(reports.at(-1).loading,true);
  f.jobs[0].options.log('OPEN');assert.equal(reports.at(-1).message,'Synthesizing speech…');
  f.jobs[0].options.log('AUDIO');assert.equal(reports.at(-1).message,'Loading speech audio…');
  f.jobs[0].resolve();await settle();assert.equal(reports.at(-1).loading,false);
  const count=reports.length;f.jobs[1].options.log('AUDIO');assert.equal(reports.length,count);
  f.nodes[0].onended();await settle();assert.equal(reports.at(-1).loading,true);
  narrator.stop();assert.equal(reports.at(-1).loading,false);
  const stopped=reports.length;f.jobs[1].options.log('AUDIO');f.jobs[1].resolve();await settle();
  assert.equal(reports.length,stopped);assert.equal(f.nodes.length,1);f.adapter.dispose();
});
test('prefetched Edge passage hands off through narrator and follows the next book offset',async()=>{
  const f=fixture(), positions=[];
  const narrator=createNarrator(f.adapter.env);let committed=false;
  narrator.start({audioPriority:true,next:()=>committed?null:{text:'first',offset:0,endOffset:5},
    prepareNext:async()=>committed?null:{text:'second',offset:5,endOffset:11},
    commitPrepared:async()=>{committed=true;},progress:(chunk,index)=>positions.push(chunk.offset+index)});
  f.jobs[0].resolve([{time:0,text:'first'}]);await settle();
  f.jobs[1].resolve([{time:0,text:'second'}]);await settle();
  assert.equal(f.nodes.length,1);f.nodes[0].onended();await settle();
  assert.equal(f.nodes.length,2);assert.ok(committed);assert.ok(positions.includes(5));
  f.nodes[1].onended();await settle();assert.equal(narrator.state,'ended');
  assert.ok(positions.includes(11));assert.equal(f.timers.size,0);f.adapter.dispose();
});
test('blocked or unavailable audio pauses narration instead of silently advancing',async()=>{
  const f=fixture();const narrator=createNarrator(f.adapter.env);
  narrator.start({next:()=>({text:'hello',offset:0,endOffset:5})});
  f.context.state='suspended';f.jobs[0].resolve();await settle();
  assert.equal(narrator.state,'paused');assert.equal(f.nodes.length,0);
  f.adapter.unlock();narrator.resume();f.jobs[1].resolve();await settle();assert.equal(f.nodes.length,1);
  narrator.dispose();f.adapter.dispose();
  const unsupported=createEdgeSpeech({setTimeout,clearTimeout});
  assert.throws(()=>unsupported.env.speechSynthesis.speak({text:'hello'}),/unavailable/);
  unsupported.dispose();
});
test('transport returns bounded word metadata alongside MP3',async()=>{
  let socket;const timers=new Map();let id=0;
  class WS {constructor(){socket=this;}send(){}close(){}}
  const job=startSynthesis({text:'hello',voice:'en-US-AriaNeural'},
    {WebSocket:WS,crypto:webcrypto,Blob,setTimeout(fn){timers.set(++id,fn);return id;},clearTimeout(id){timers.delete(id);}});
  socket.onopen();
  socket.onmessage({data:'Path:audio.metadata\r\n\r\n'+JSON.stringify({Metadata:[{Type:'WordBoundary',Data:{Offset:10000000,text:{Text:'hello'}}}]})});
  const header=new TextEncoder().encode('Path:audio\r\nContent-Type:audio/mpeg\r\n');
  const bytes=new Uint8Array(3+header.length);new DataView(bytes.buffer).setUint16(0,header.length);bytes.set(header,2);bytes[bytes.length-1]=1;
  socket.onmessage({data:bytes.buffer});socket.onmessage({data:'Path:turn.end\r\n\r\n'});
  assert.deepEqual((await job.promise).boundaries,[{time:1,text:'hello'}]);assert.equal(timers.size,0);
});

function socketFixture(supported) {
  const {env, timers} = callTimers();
  const native = [], bridge = [], sent = [];
  class Socket {
    send(data) { sent.push(data); }
    close() { this.closed = true; }
  }
  const network = {
    isWebSocketSupported: async () => supported,
    createWebSocket(url, options) {
      const socket = new Socket();
      bridge.push({ url, options, socket });
      return socket;
    },
  };
  const host = {
    ...env, crypto: webcrypto, Blob,
    WebSocket: class extends Socket {
      constructor(...args) { super(); native.push({ args, socket: this }); }
    },
  };
  const start = () => startSynthesis({ text: 'private passage', voice: 'en-US-AriaNeural', network }, host);
  return { start, network, host, timers, native, bridge, sent };
}

test('online speech applies its User-Agent only to a supported Bridge and receives MP3 frames', async () => {
  const f = socketFixture(true);
  const job = f.start();
  await settle();
  assert.equal(f.native.length, 0);
  assert.equal(f.bridge.length, 1);
  const { url, options, socket } = f.bridge[0];
  assert.equal(new URL(url).origin, 'wss://speech.platform.bing.com');
  assert.deepEqual(options, { headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/159.0.0.0',
  } });
  assert.equal(socket.binaryType, 'arraybuffer');
  socket.onopen();
  assert.equal(f.sent.length, 2);
  assert.match(f.sent[0], /Path:speech.config/);
  assert.match(f.sent[1], /Path:ssml/);
  const header = new TextEncoder().encode('Path:audio\r\n');
  socket.onmessage({ data: Uint8Array.of(0, header.length, ...header, 1, 2).buffer });
  socket.onmessage({ data: 'Path:turn.end\r\n\r\n' });
  assert.equal((await job.promise).bytes, 2);
  assert.ok(socket.closed);
  assert.equal(f.timers.size, 0);
});

test('Studio and older hosts use native WebSocket without headers when the SDK reports no support', async () => {
  const f = socketFixture(false);
  const job = f.start();
  await settle();
  assert.equal(f.bridge.length, 0);
  assert.equal(f.native.length, 1);
  const { args, socket } = f.native[0];
  assert.equal(args.length, 1);
  assert.equal(new URL(args[0]).origin, 'wss://speech.platform.bing.com');
  assert.equal(socket.binaryType, 'arraybuffer');
  socket.onclose({ code: 1006, wasClean: false });
  await assert.rejects(job.promise, /1006/);
  assert.equal(f.timers.size, 0);
});

test('cancelling during the capability check cannot start a late synthesis connection', async () => {
  for (const supported of [true, false]) {
    const f = socketFixture(supported);
    const job = f.start();
    job.cancel();
    await assert.rejects(job.promise, /cancelled/);
    assert.equal(f.native.length + f.bridge.length, 0);
    assert.equal(f.timers.size, 0);
  }
});

test('speech logs only the Bridge error code and HTTP status and never retries a denied socket natively', async () => {
  const f = socketFixture(true), warnings = [], failures = [];
  const adapter = createEdgeSpeech({
    ...f.host,
    console: { warn: (...args) => warnings.push(args.join(' ')) },
    AudioContext: class {
      state = 'running';
      async resume() {}
      async close() {}
    },
  });
  adapter.setNetwork(f.network);
  for (const error of [{ code: 'HANDSHAKE_FAILED', httpStatus: 403 }, { code: 'PERMISSION_DENIED' }]) {
    adapter.env.speechSynthesis.speak({
      text: 'private passage', lang: 'en-US', rate: 1, onerror: event => failures.push(event.error),
    });
    await settle();
    const { socket, url } = f.bridge.at(-1);
    socket.onerror({ ...error, message: 'private passage ' + url });
    await settle();
    assert.ok(socket.closed);
    assert.equal(f.timers.size, 0);
  }
  assert.deepEqual(warnings, ['Edge TTS WebSocket: HANDSHAKE_FAILED (HTTP 403)', 'Edge TTS WebSocket: PERMISSION_DENIED']);
  assert.deepEqual(failures, ['Edge TTS: HANDSHAKE_FAILED (HTTP 403)', 'Edge TTS: PERMISSION_DENIED']);
  assert.equal(f.native.length, 0);
  adapter.dispose();
});
