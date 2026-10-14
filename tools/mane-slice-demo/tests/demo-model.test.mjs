import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {initialDemoState,advanceDemo,scrubDemoProgress,scenarioDemoState,DEMO_SCENARIOS} from '../src/demo-model.js';
test('generated printing advances consistently without mutating its source',()=>{
  const initial=initialDemoState(),next=advanceDemo(initial,2);
  assert.equal(initial.completion,64);assert.ok(next.completion>64);
  assert.equal(next.elapsed+next.remaining,7200);
});
test('frozen, paused, idle, disconnected and error states do not advance',()=>{
  const initial=initialDemoState();assert.equal(advanceDemo(initial,2,{frozen:true}),initial);
  for(const mode of DEMO_SCENARIOS.filter(mode=>mode!=='printing')){
    const state=scenarioDemoState(initial,mode);assert.equal(advanceDemo(state,2),state);
  }
});
test('progress scrub clamps boundaries and rejects invalid input',()=>{
  const initial=initialDemoState();assert.equal(scrubDemoProgress(initial,-20).completion,0);
  assert.equal(scrubDemoProgress(initial,150).completion,100);
  assert.equal(scrubDemoProgress(initial,NaN),initial);
  assert.equal(scenarioDemoState(initial,'not-a-mode'),initial);
});
test('finishing the generated job becomes idle and reports zero remaining',()=>{
  const next=advanceDemo(scrubDemoProgress(initialDemoState(),99.8),2);
  assert.equal(next.mode,'idle');assert.equal(next.completion,100);assert.equal(next.remaining,0);
});
test('public entry has local source links, upload denied and no network bridge',async()=>{
  const main=await readFile(new URL('../src/main.jsx',import.meta.url),'utf8');
  const app=await readFile(new URL('../src/vendor/App.jsx',import.meta.url),'utf8');
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  assert.match(main,/name !== 'FILES_UPLOAD'/);assert.doesNotMatch(main,/fixture-media|data-fixture-mode|fixture-restore-permissions|window\.OctoPrint/);
  assert.match(main,/Marlin \(generated demo identity\)/);
  assert.match(app,/href=\{'\.\/corresponding-source\.zip'\}/);assert.doesNotMatch(app,/plugin\/mane_slice/);
  assert.match(html,/connect-src 'none'/);assert.match(html,/Generated sample data/);
  for(const file of await readdir(new URL('../src/vendor/',import.meta.url))){
    if(!/\.(js|jsx)$/.test(file))continue;
    const source=await readFile(new URL(`../src/vendor/${file}`,import.meta.url),'utf8');
    assert.doesNotMatch(source,/\bfetch\s*\(|new\s+WebSocket|XMLHttpRequest|navigator\.serial|window\.OctoPrint/);
  }
});
test('production component provenance matches every vendored derivative',async()=>{
  const provenance=JSON.parse(await readFile(new URL('../provenance.json',import.meta.url),'utf8'));
  assert.equal(provenance.commit,'dd6a36766235d7aad398f956426d601b3cb30594');
  for(const file of provenance.files){
    const bytes=await readFile(new URL(`../${file.path}`,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256,file.path);
    assert.match(file.sourceSHA256,/^[a-f0-9]{64}$/);
  }
});
