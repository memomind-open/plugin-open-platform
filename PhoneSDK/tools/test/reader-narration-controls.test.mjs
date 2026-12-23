import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { toggleNarration, createCallRecovery, createNarrationStateSync, shouldAutoNarrate } from '../../examples/novel-reader/reader-narration-controls.js';
import { createNarrator } from '../../examples/novel-reader/reader-narration.js';
import { decodeReaderEvent, encodeClose, encodeControl, readerControl, readerAction } from '../../examples/novel-reader/reader-protocol.js';

test('glasses exit stops audio before saving and ignores stale or duplicate exits',async()=>{
  const js=await readFile(new URL('../../examples/novel-reader/plugin.js',import.meta.url),'utf8');
  const code=js.slice(js.indexOf('async function handleReaderEvent('),js.indexOf('function applyReaderPosition('))+
    js.slice(js.indexOf('function eyeballCleanup('),js.lastIndexOf('void initialize();'));
  for(const session of [7,0]) {
    const calls=[], nodes={};
    let saved;
    const saving=new Promise(resolve=>{saved=resolve;});
    const context={
      READER_CHANNEL:20050,READER_EVENT_CHANNEL:20051,readerAction,decodeReaderEvent,encodeClose,
      currentSession:session,current:{textBytes:100},currentOffset:11,connected:true,
      voiceDisposed:false,voiceSave:Promise.resolve(),autoStartSession:7,readyNarrationSession:7,
      subscriptionId:3,systemSynth:null,audioStartDialog:{open:false},outputHintTimer:0,saveTimer:0,
      narrator:{dispose(){calls.push('stop');}},edgeSpeech:{dispose(){calls.push('close audio');}},
      localeSync:{matches:token=>token===9,reset(){}},callRecovery:{cancel(){}},
      glassesDirectory:{accept(){},close(){}},shelfCovers:{stop(){calls.push('stop covers');}},
      stopBookMotion(){calls.push('stop motion');},
      document:{querySelectorAll:()=>[]},element:selector=>nodes[selector]??={},
      gm:{plugin:{async sendMessage(channel,data){assert.equal(channel,20050);calls.push([...data]);}},
        device:{async unsubscribeEvents(id){assert.equal(id,3);}},close(){calls.push('closed');}},
      clearTimeout,closePdfReader(){},cancelImageTransfers(){},clearPhoneIllustration(){},
      persistReadingState(){calls.push(['save',context.currentOffset]);return saving;},
    };
    runInNewContext(code,context);
    const exit=token=>context.handleReaderEvent({channel:20051,data:Uint8Array.of(1,3,0,0,0,token,5,0,0,0,42)});
    await exit(8); await exit(0);
    assert.deepEqual(calls,[]);
    const token=session||9;
    await exit(token); await exit(token); context.eyeballCleanup();
    assert.deepEqual(calls,['stop motion','stop covers','stop','close audio',[1,4,0,0,0,token],['save',session?42:11]]);
    assert.equal(context.currentSession,0);
    assert.equal(context.autoStartSession,0);
    assert.equal(context.speechAllowed,false);
    assert.equal(nodes.main.hidden,true);
    assert.equal(nodes['#reader-ended'].hidden,false);
    saved();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls.at(-1),'closed');
  }
});

test('TTS hands back page turns only after the initial failure and three failed retries', () => {
  for (const cause of ['network','timeout','throw','mid-playback','paused','stopped','unavailable']) {
    let item, timeout, delay, fallbacks=0, reads=0, attempts=0;
    const reports=[];
    const env={SpeechSynthesisUtterance:class {constructor(text){this.text=text;}},
      setTimeout(fn,ms){timeout=fn;delay=ms;return 1;},clearTimeout(){},
      speechSynthesis:{speak(value){attempts++;item=value;if(cause==='throw')throw new Error('offline');},
        cancel(){},pause(){},resume(){},getVoices:()=>[]}};
    if(cause==='unavailable') delete env.speechSynthesis;
    const narrator=createNarrator(env,event=>reports.push(event));
    narrator.start({next(){reads++;return {text:'test',offset:0,endOffset:4};},onSpeechFailure(){fallbacks++;}});
    for(let i=0;i<=3;i++){
      const fail=item?.onerror;
      if(cause==='paused') narrator.pause();
      if(cause==='stopped') narrator.stop();
      if(cause==='mid-playback') item.onstart();
      if(cause==='timeout') timeout();
      fail?.({error:'network'});
      fail?.({error:'late'});
      if(cause==='paused'||cause==='stopped'||i===3) break;
      assert.equal(fallbacks,0,cause);
      assert.equal(narrator.state,'playing');
      assert.equal(reports.at(-1).loading,true);
      assert.equal(reports.at(-1).message,`Retrying narration (${i+1}/3)…`);
      assert.equal(delay,[1000,2000,4000][i]);
      timeout();
    }
    assert.equal(reads,cause==='unavailable'?0:1);
    assert.equal(attempts,cause==='unavailable'?0:['paused','stopped'].includes(cause)?1:4);
    assert.equal(fallbacks,['paused','stopped'].includes(cause)?0:1,cause);
    assert.equal(narrator.state,cause==='paused'?'paused':'idle',cause);
    narrator.dispose();
  }
});

test('a successful retry resumes the last word and resets the budget only after the passage ends',()=>{
  const spoken=[];
  let timer, delay, reads=0;
  const narrator=createNarrator({
    SpeechSynthesisUtterance:class {constructor(text){this.text=text;}},
    setTimeout(fn,ms){timer=fn;delay=ms;return 1;},clearTimeout(){},
    speechSynthesis:{speak(item){spoken.push(item);},cancel(){},getVoices:()=>[]},
  });
  narrator.start({next:()=>reads++ ? {text:'third',offset:10,endOffset:15} : {text:'one second',offset:0,endOffset:10},
    onSpeechFailure(){assert.fail('unexpected fallback');}});
  spoken[0].onstart();
  spoken[0].onboundary({charIndex:4});
  const late=spoken[0].onend;
  spoken[0].onerror({error:'network'});
  timer();late();
  assert.equal(spoken[1].text,'second');
  spoken[1].onstart();spoken[1].onerror({error:'interrupted'});
  assert.equal(delay,2000);
  timer();spoken[2].onstart();spoken[2].onend();
  assert.equal(spoken[3].text,'third');
  spoken[3].onerror({error:'network'});
  assert.equal(delay,1000);
  assert.equal(reads,2);
  narrator.dispose();
});

test('a scheduled retry cannot outlive pause, call, stop, replacement or disposal',()=>{
  for(const action of ['pause','call','stop','replace','dispose']){
    const spoken=[];
    let timer;
    const env={SpeechSynthesisUtterance:class {constructor(text){this.text=text;}},
      setTimeout(fn){timer=fn;return 1;},clearTimeout(){timer=null;},
      speechSynthesis:{speak(item){spoken.push(item);},cancel(){},getVoices:()=>[]}};
    const narrator=createNarrator(env);
    const source={next:()=>({text:'first',offset:0,endOffset:5}),onSpeechFailure(){assert.fail('unexpected fallback');}};
    narrator.start(source);
    spoken[0].onerror({error:'network'});
    const stale=timer;
    if(action==='call') createCallRecovery(env,()=>true,()=>assert.fail()).changed(true,7,narrator,null);
    else if(action==='replace') narrator.start({...source,next:()=>({text:'other',offset:0,endOffset:5})});
    else narrator[action]();
    if(action!=='replace') assert.equal(timer,null);
    if(action==='pause') narrator.resume();
    stale();
    assert.deepEqual(spoken.map(v=>v.text),action==='replace'?['first','other']:action==='pause'?['first','first']:['first']);
    narrator.dispose();
  }
});

test('call overlay events require an exact payload, a live session and a boolean state', () => {
  const data = Uint8Array.of(1,8,0,0,0,7,1);
  assert.deepEqual(decodeReaderEvent(data), { type:'callUi', session:7, active:true });
  assert.throws(() => decodeReaderEvent(data.slice(0,6)));
  assert.throws(() => decodeReaderEvent(Uint8Array.of(...data,0)));
  data[6]=2; assert.throws(() => decodeReaderEvent(data));
  data[6]=0; assert.equal(decodeReaderEvent(data).active,false);
  data[5]=0; assert.throws(() => decodeReaderEvent(data));
});

test('system TTS resumes only an interrupted session, never a manual pause, stop or replacement', async () => {
  let timer, calls = [], session = 7;
  const env = { setTimeout(fn, ms) { assert.equal(ms,800); timer=fn; }, clearTimeout() { timer=null; } };
  const recovery = createCallRecovery(env, id => id === session, () => assert.fail('system TTS needs no Web Audio'));
  const narrator = { state:'playing', pause(){ calls.push('pause'); this.state='paused'; },
    resume(){ calls.push('resume'); this.state='playing'; } };
  const notify = active => recovery.changed(active,7,narrator,null);
  notify(true); notify(true); notify(false);
  assert.deepEqual(calls,['pause']);
  await timer();
  assert.deepEqual(calls,['pause','resume']);
  narrator.state='paused'; notify(true); notify(false); assert.equal(timer,null);
  narrator.state='playing'; notify(true); notify(false);
  const stale=timer; recovery.cancel(); await stale();
  assert.equal(narrator.state,'paused');
  narrator.state='playing'; notify(true); notify(false); session=8; await timer();
  assert.equal(narrator.state,'paused');
  recovery.cancel();
  narrator.state='playing'; notify(true); narrator.state='idle'; notify(false); await timer();
  assert.equal(narrator.state,'idle');
});

test('system pause silences an engine with a no-op pause and discards queued speech', async () => {
  const queue = [], spoken = [];
  const synth = {
    speak(item) { queue.push(item); spoken.push(item.text); },
    pause() {}, resume() {}, cancel() { queue.length = 0; },
  };
  const narrator = createNarrator({
    speechSynthesis: synth, SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    setTimeout: () => 1, clearTimeout() {},
  });
  narrator.start({
    audioPriority: true,
    next: () => ({ text: 'first second', offset: 0, endOffset: 12 }),
    prepareNext: async () => ({ text: 'third', offset: 12, endOffset: 17 }),
    commitPrepared: () => assert.fail('cancelled audio advanced the book'),
  });
  queue[0].onstart();
  queue[0].onboundary({ charIndex: 6 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queue.length, 2);
  const staleEnd = queue[0].onend, staleStart = queue[1].onstart;
  toggleNarration(narrator, true);
  assert.equal(queue.length, 0);
  staleEnd(); staleStart();
  assert.equal(narrator.state, 'paused');
  assert.deepEqual(spoken, ['first second', 'third']);
  toggleNarration(narrator, true);
  assert.deepEqual(queue.map(item => item.text), ['second']);
  narrator.dispose();
});

test('interrupted system voice ending during a call resumes at the last word without turning the page',async()=>{
  const spoken=[], positions=[];
  let finish;
  const env={setTimeout:fn=>{finish=fn;return 1;},clearTimeout(){},SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
    speechSynthesis:{speak:item=>spoken.push(item),pause(){},resume(){},cancel(){},getVoices:()=>[]}};
  const narrator=createNarrator(env);
  const recovery=createCallRecovery(env,()=>true,()=>assert.fail());
  narrator.start({next:()=>({text:'first second',offset:0,endOffset:12}),progress:(_,index)=>positions.push(index)});
  spoken[0].onstart();spoken[0].onboundary({charIndex:6});
  const interruptedEnd = spoken[0].onend;
  recovery.changed(true,7,narrator,null);
  interruptedEnd();
  assert.equal(narrator.state,'paused');assert.equal(positions.at(-1),6);
  recovery.changed(false,7,narrator,null);await finish();
  assert.equal(spoken[1].text,'second');
  narrator.dispose();
});

test('startup rechecks readiness after visibility/lifecycle changes without overriding manual pause',async()=>{
  const script=await readFile(new URL('../../examples/novel-reader/plugin.js',import.meta.url),'utf8');
  const fn=script.match(/function tryAutoNarration\(\) \{[\s\S]*?\n\}/)[0];
  let starts=0,unlocked=false;const reports=[];
  const context={readyNarrationSession:0,currentSession:7,currentFile:{},currentOffset:0,
    findCachedWindow:()=>({}),autoNarration:true,autoStartSession:7,speechAllowed:false,
    connected:true,document:{hidden:true},current:{readingMode:'page'},narrator:{state:'idle'},
    speechEngine:'edge',edgeSpeech:{isUnlocked:()=>unlocked},reportNarration:r=>reports.push(r),audioPromptDecision:'enabled',
    shouldAutoNarrate,startNarration(){starts++;context.autoStartSession=0;context.narrator.state='playing';}};
  const check=()=>runInNewContext(`${fn}; tryAutoNarration();`,context);
  check();context.readyNarrationSession=7;check();assert.equal(starts,0);
  context.document.hidden=false;check();assert.equal(starts,0);
  context.speechAllowed=true;check();assert.equal(starts,0);
  assert.equal(context.narrator.state,'idle');assert.equal(context.autoStartSession,7);
  assert.match(reports.at(-1).message,/once to enable online audio/);
  context.document.hidden=true;unlocked=true;check();assert.equal(starts,1);
  check();assert.equal(starts,1);
  context.narrator.state='paused';check();assert.equal(starts,1);
  context.narrator.state='idle';check();assert.equal(starts,1);
  context.autoStartSession=8;context.currentSession=8;check();assert.equal(starts,1);
  assert.match(script,/if \(!document.hidden \|\| audioPromptDecision === 'enabled'\) tryAutoNarration\(\)/);
  assert.match(script,/if \(speechAllowed\) tryAutoNarration\(\)/);
});
test('screen hiding and suspended lifecycle keep narration playing; failure still pauses',async()=>{
  const script=await readFile(new URL('../../examples/novel-reader/plugin.js',import.meta.url),'utf8');
  let visibility,lifecycle,pauses=0,starts=0,localeRequests=0;
  const context={audioPromptDecision:'enabled',speechAllowed:true,
    bridgeReady:true,connected:true,voiceDisposed:false,newSession:()=>77,
    localeSync:{request(token){assert.equal(token,77);localeRequests++;}},
    document:{hidden:true,addEventListener(name,fn){visibility=fn;}},
    gm:{on(name,fn){lifecycle=fn;}},callRecovery:{cancel(){}},
    narrator:{state:'playing',pause(){pauses++;this.state='paused';},refresh(){}},
    tryAutoNarration(){starts++;},updateNarrationAvailability(){},renderVoices(){}};
  const visibilityBlock=script.match(/document.addEventListener\('visibilitychange', \(\) => \{[\s\S]*?\n\}\);/)[0];
  const lifecycleBlock=script.slice(script.indexOf("gm.on('runtime.lifecycleChanged'"),script.indexOf('gm.plugin.onMessage'));
  runInNewContext(visibilityBlock,context);runInNewContext(lifecycleBlock,context);
  visibility();lifecycle({state:'suspended'});
  assert.equal(localeRequests,0);
  assert.equal(context.narrator.state,'playing');assert.equal(pauses,0);assert.equal(context.speechAllowed,true);
  context.document.hidden=false;visibility();lifecycle({state:'running'});assert.equal(pauses,0);
  assert.equal(localeRequests,1);
  lifecycle({state:'failed'});assert.equal(context.speechAllowed,false);assert.equal(pauses,1);
  assert.equal(context.narrator.state,'paused');assert.ok(starts>=2);
});

test('glasses pause retains source and resume replays the unread position instead of stopping',()=>{
  const spoken=[];let unlocks=0;
  const env={setTimeout:()=>1,clearTimeout(){},SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
    speechSynthesis:{speak:item=>spoken.push(item),cancel(){},getVoices:()=>[]}};
  const narrator=createNarrator(env);
  narrator.start({next:()=>({text:'first second',offset:0,endOffset:12})});
  spoken[0].onstart();spoken[0].onboundary({charIndex:6});
  assert.ok(toggleNarration(narrator,true));assert.equal(narrator.state,'paused');
  assert.ok(toggleNarration(narrator,true,()=>unlocks++));assert.equal(narrator.state,'playing');
  assert.equal(spoken[1].text,'second');assert.equal(unlocks,1);
  toggleNarration(narrator,true);
  assert.equal(toggleNarration(narrator,false),false);assert.equal(narrator.state,'paused');
  narrator.stop();assert.equal(toggleNarration(narrator,true),false);
});
test('automatic narration asks once before preparing audio and waits for a decision',async()=>{
  const script=await readFile(new URL('../../examples/novel-reader/plugin.js',import.meta.url),'utf8');
  const fn=script.match(/function tryAutoNarration\(\) \{[\s\S]*?\n\}/)[0];
  let opened=0,starts=0;
  const prompt={open:false,showModal(){this.open=true;opened++;}};
  const context={readyNarrationSession:7,currentSession:7,currentFile:{},currentOffset:0,
    findCachedWindow:()=>({}),autoNarration:true,autoStartSession:7,speechAllowed:true,
    connected:true,document:{hidden:false},current:{readingMode:'page'},narrator:{state:'idle'},
    audioPromptDecision:'pending',element:()=>prompt,speechEngine:'edge',edgeSpeech:{isUnlocked:()=>true},
    shouldAutoNarrate,startNarration(){starts++;}};
  runInNewContext(`${fn}; tryAutoNarration();tryAutoNarration();`,context);
  assert.equal(opened,1);assert.equal(starts,0);assert.equal(context.narrator.state,'idle');
  context.audioPromptDecision='enabled';prompt.open=false;
  runInNewContext(`${fn};tryAutoNarration();`,context);assert.equal(starts,1);
});
test('confirmation unlocks inside click before async start; decline saves automatic narration off',async()=>{
  const script=await readFile(new URL('../../examples/novel-reader/plugin.js',import.meta.url),'utf8');
  const block=script.slice(script.indexOf('const audioStartDialog ='),script.indexOf('\nfunction changeEngine('));
  const nodes=new Map();const calls=[];let resolve;
  for(const id of ['#audio-start-dialog','#audio-start-enable','#audio-start-decline'])
    nodes.set(id,{listeners:{},close(){calls.push('close');},addEventListener(name,fn){this.listeners[name]=fn;}});
  const context={element:id=>nodes.get(id),voiceDisposed:false,speechAllowed:true,document:{hidden:false},
    speechEngine:'edge',edgeSpeech:{unlock(){calls.push('unlock');return new Promise(done=>{resolve=done;});}},
    audioPromptDecision:'pending',autoNarration:true,autoStartSession:7,
    glassesDisplay:true,syncGlassesDisplay(){calls.push('display');},
    tryAutoNarration(){calls.push('start');},renderVoices(){calls.push('render');},saveEngine(){calls.push('save');}};
  runInNewContext(block,context);
  nodes.get('#audio-start-enable').listeners.click();
  assert.deepEqual(calls,['unlock','close']);assert.equal(context.audioPromptDecision,'enabled');
  resolve(true);await Promise.resolve();assert.deepEqual(calls,['unlock','close','start']);
  calls.length=0;nodes.get('#audio-start-decline').listeners.click();
  assert.equal(context.autoNarration,false);assert.equal(context.autoStartSession,0);
  assert.equal(context.audioPromptDecision,'declined');assert.deepEqual(calls,['close','render','save']);
  context.autoNarration=true;context.glassesDisplay=false;calls.length=0;
  nodes.get('#audio-start-dialog').listeners.cancel({preventDefault(){calls.push('prevent');}});
  assert.equal(context.autoNarration,false);assert.equal(context.glassesDisplay,true);
  assert.deepEqual(calls,['prevent','display','close','render','save']);
});
test('disabling the only enabled output changes neither playback nor saved settings',async()=>{
  const script=await readFile(new URL('../../examples/novel-reader/plugin.js',import.meta.url),'utf8');
  const block=script.slice(script.indexOf('let outputHintTimer;'),script.indexOf('function renderVoices('));
  const saved=[],sent=[],audio=[],hint={hidden:true};
  const input=()=>({checked:true,addEventListener(name,handler){this[name]=handler;}});
  const speech=input(),display=input();
  const nodes={'#speech-auto':speech,'#glasses-display':display,'#output-hint':hint};
  let expire;
  const context={
    element:id=>nodes[id],t:text=>text,setTimeout(fn){expire=fn;},clearTimeout(){expire=undefined;},
    autoNarration:true,glassesDisplay:true,speechEngine:'edge',current:null,currentSession:7,narrationSlides:undefined,
    displaySync:Promise.resolve(),connected:true,voiceDisposed:false,readerControl,encodeControl,READER_CHANNEL:1,
    gm:{plugin:{sendMessage:async(_,data)=>sent.push(data.at(-1))}},
    saveEngine(){saved.push([context.autoNarration,context.glassesDisplay]);},
    narrator:{stop:()=>audio.push('stop')},edgeSpeech:{unlock:()=>audio.push('unlock')},
  };
  runInNewContext(block,context);
  async function toggle(target) {
    target.checked=!target.checked;
    await target.change({target});
    await context.displaySync;
    assert.equal(target.checked,target===speech?context.autoNarration:context.glassesDisplay);
    assert.ok(speech.checked || display.checked);
  }
  await toggle(display);
  await toggle(speech);
  assert.deepEqual(audio,[]);assert.equal(hint.hidden,false);assert.match(hint.textContent,/glasses/);
  expire();assert.equal(hint.hidden,true);
  await toggle(display);
  await toggle(speech);
  await toggle(display);
  assert.deepEqual(audio,['stop']);assert.equal(hint.hidden,false);assert.match(hint.textContent,/Auto-read/);
  await toggle(speech);
  assert.equal(hint.hidden,true);assert.deepEqual(audio,['stop','unlock']);
  assert.deepEqual(saved,[[true,false],[true,true],[false,true],[true,true]]);
  assert.deepEqual(sent,[0,1]);
  await toggle(display);
  context.current={readingMode:'scroll'};
  context.ensureScrollDisplay();
  assert.equal(display.checked,true);
  await toggle(display);
  assert.equal(display.checked,true);assert.match(hint.textContent,/Page Turn/);
  assert.deepEqual(saved.at(-1),[true,true]);
});
test('state sync serializes mode acknowledgements, rejects stale sessions and retries failures',async()=>{
  const sent=[],errors=[];let session=7,fail=false;
  const sync=createNarrationStateSync(async(s,m)=>{if(fail)throw Error('offline');sent.push([s,m]);},s=>s===session,e=>errors.push(e));
  await sync(7,'playing');await sync(7,'playing');await sync(7,'paused');await sync(7,'playing');
  assert.deepEqual(sent,[[7,1],[7,2],[7,1]]);
  const stale=sync(7,'paused');session=8;await stale;assert.equal(sent.length,3);
  fail=true;await sync(8,'playing');assert.equal(errors.length,1);
  fail=false;await sync(8,'playing');await sync(8,'idle');assert.deepEqual(sent.slice(-2),[[8,1],[8,0]]);
});
test('protocol includes narration mode and explicit toggle; current speech preview is removed',async()=>{
  assert.equal(readerAction.toggleNarration,4);
  assert.deepEqual([...encodeControl(7,readerControl.narrationState,2)],[1,3,0,0,0,7,11,0,2]);
  const base=new URL('../../examples/novel-reader/',import.meta.url);
  const html=await readFile(new URL('index.html',base),'utf8');
  const js=await readFile(new URL('plugin.js',base),'utf8');
  assert.doesNotMatch(html,/id="narration-text"/);assert.doesNotMatch(js,/#narration-text/);
  assert.match(html,/id="speech-loading"/);assert.doesNotMatch(html,/id="speech-pause"/);
  assert.match(html,/id="play-toggle"/);
  assert.match(js,/playToggle\.addEventListener\('click',[\s\S]*?toggleNarration\(narrator, connected/);
  assert.match(js,/event\.action === readerAction\.toggleNarration/);
  assert.match(html,/id="speech-auto"/);assert.match(html,/id="glasses-display"/);
  assert.deepEqual([...encodeControl(7,readerControl.displayVisible,0)],[1,3,0,0,0,7,12,0,0]);
  assert.match(js,/saved\?\.value\?\.autoNarration !== false/);
  assert.match(html,/<option value="page" selected>/);
  assert.match(html,/<option value="system" selected>/);
  assert.match(html,/<option value="edge">/);
  assert.match(js,/let speechEngine = 'system';/);
  assert.match(js,/let narrator = createNarrator\(globalThis, reportNarration\);/);
  assert.match(html,/id="speech-auto" type="checkbox" checked/);
  assert.match(js,/changeEngine\(saved\?\.value\?\.engine, false\)/);
  assert.match(js,/saved\?\.value\?\.glassesDisplay !== false/);
  assert.match(js,/const sending = openOnGlasses\(currentOffset, true\)/);
  assert.match(js,/if \(autoNarration && speechEngine === 'edge'\) edgeSpeech.unlock\(\)/);
  assert.match(html, /<select id="speech-rate">/);
  assert.match(html, /<select id="page-interval">/);
  assert.match(js,/speechRate\.addEventListener\('change', \(\) => \{\s*narrator\.setRate\(Number\(speechRate\.value\)\);\s*restartNarrationWithSettings\(\)/);
  assert.match(js,/function restartNarrationWithSettings\(\) \{[^}]*if \(narrator.state !== 'playing'\) return;[^}]*startNarration\(narrationOffset\)/);
  assert.match(js,/saveEngine\(\);\s+restartNarrationWithSettings\(\)/);
});
test('automatic narration starts once ready but never overrides pause, stop, hidden page or stale session',()=>{
  const ready={enabled:true,pendingSession:7,session:7,allowed:true,connected:true,hidden:false,mode:'page',state:'idle'};
  assert.equal(shouldAutoNarrate(ready),true);
  for(const change of [{enabled:false},{pendingSession:0},{session:8},{allowed:false},{connected:false},
    {hidden:true},{mode:'scroll'},{state:'paused'},{state:'playing'},{state:'ended'}])
    assert.equal(shouldAutoNarrate({...ready,...change}),false);
});
