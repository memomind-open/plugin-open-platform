import assert from 'node:assert/strict';
import test from 'node:test';
import { createSpeechProbe } from '../../examples/novel-reader/reader-speech.js';
function fixture() {
  const reports=[], spoken=[], timers=new Map(), listeners=new Map(); let id=0;
  const env={
    setTimeout(fn) { timers.set(++id,fn); return id; },
    clearTimeout(key) { timers.delete(key); },
    SpeechSynthesisUtterance: class { constructor(text) { this.text=text; } },
    speechSynthesis: {
      getVoices: () => [{ name:'Chinese', lang:'zh-CN' }],
      speak: item => spoken.push(item), cancel() {},
      addEventListener: (key,fn) => listeners.set(key,fn),
      removeEventListener: key => listeners.delete(key),
    },
  };
  const probe=createSpeechProbe(env, value => reports.push(value));
  return {env,probe,reports,spoken,timers,listeners};
}
test('unsupported WebView reports missing API', () => {
  const results=[];
  const probe=createSpeechProbe({clearTimeout(){}}, x=>results.push(x));
  probe.speak('test'); assert.equal(results.at(-1).supported,false);
  assert.match(results.at(-1).message,/not supported/); probe.dispose();
});
test('bounded snapshot reports actual start/end and chooses Chinese voice', () => {
  const f=fixture(); f.probe.speak('中文'.repeat(300)); const item=f.spoken[0];
  assert.equal(item.text.length,400); assert.equal(item.voice.name,'Chinese');
  assert.match(f.reports.at(-1).message,/Waiting/);
  item.onstart(); assert.match(f.reports.at(-1).message,/Speaking/);
  item.onend(); assert.match(f.reports.at(-1).message,/completed/);
  assert.equal(f.timers.size,0); assert.equal(f.reports.at(-1).busy,false);
});
test('no voices allows default test; errors and timeout are explicit', () => {
  const f=fixture(); f.env.speechSynthesis.getVoices=()=>[];
  f.probe.inspect(); assert.match(f.reports.at(-1).message,/no voices/);
  f.probe.speak('Hello'); assert.equal(f.spoken[0].voice,null);
  f.spoken[0].onerror({error:'not-allowed'}); assert.match(f.reports.at(-1).message,/not-allowed/);
  f.probe.speak('Again'); [...f.timers.values()][0]();
  assert.match(f.reports.at(-1).message,/10 seconds/); assert.equal(f.timers.size,0);
});
test('stop/restart ignores stale callbacks and disposal removes listeners', () => {
  const f=fixture(); f.probe.speak('old'); const oldEnd=f.spoken[0].onend;
  f.probe.stop(); f.probe.speak('new'); oldEnd(); assert.equal(f.reports.at(-1).busy,true);
  f.probe.dispose(); const count=f.spoken.length; f.probe.speak('ignored');
  assert.equal(f.spoken.length,count); assert.equal(f.timers.size,0); assert.equal(f.listeners.size,0);
});
test('empty text and synchronous engine failure recover', () => {
  const f=fixture(); f.probe.speak(' '); assert.equal(f.spoken.length,0);
  f.env.speechSynthesis.speak=()=>{throw new Error('engine unavailable');};
  f.probe.speak('test'); assert.match(f.reports.at(-1).message,/engine unavailable/);
  assert.equal(f.timers.size,0); assert.equal(f.reports.at(-1).busy,false);
});
