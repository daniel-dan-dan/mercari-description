'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {clearPatch} = require('../background-engine.js');
const n = 320*320, mask = new Uint8ClampedArray(n).fill(255);
const pixels = new Uint8ClampedArray(n*4).fill(90);
for (let y=60; y<90; y++) for (let x=10; x<32; x++) pixels.fill(216,4*(y*320+x),4*(y*320+x+1));
const chair = new Uint8ClampedArray(n);
chair.fill(255,0,320*50);
assert.equal(clearPatch(chair,pixels,8,12),false);
assert.equal(chair.filter(v=>v===255).length,320*50,'refuse a large similarly coloured seat');
const before = mask.slice();
assert.equal(clearPatch(mask,pixels,-1,10),false);
assert.equal(clearPatch(mask,pixels,35,60),false);
assert.deepEqual(mask,before,'large area must be rejected without any partial deletion');
assert.equal(clearPatch(mask,pixels,15.8,65.1),true);
assert.equal(mask.filter(v=>v===0).length,30*22);
assert.equal(mask[70*320+32],255);

function canvas() {
  return {width:1080,height:1080,getContext:()=>({fillRect(){},drawImage(){}}),
    toDataURL(){return 'data:image/jpeg;base64,'+Buffer.from('cover-'+this.width).toString('base64');}};
}
function harness(count=2) {
  const events=[], nodes=new Map(), ctx = {__MERCARI_TEST__:true,console,
    window:{}, document:{createElement:canvas,querySelectorAll:()=>[],querySelector:()=>null,
      getElementById(id){if(!nodes.has(id))nodes.set(id,{value:'',classList:{toggle(){}}});return nodes.get(id);}},
    localStorage:{getItem:()=>null}, URL, Intl, log:v=>events.push(v),
    MercariBackgroundEditor:{open(options){ctx.editor=options;}},
    fetch(){throw Error('no requests from editor');}};
  ctx.window=ctx;
  vm.createContext(ctx);
  const run=code=>vm.runInContext(code,ctx);
  for(const script of ['catalog-data.js','photo-adjust.js','photo-text.js','app.js'])run(fs.readFileSync(script,'utf8'));
  run(`
    setPhotoProcessingLock_=value=>log('lock:'+value);
    scheduleSave=()=>log('save');
    updateGenerateButton=updateDraftChecklist=()=>{};
    renderPreviews=()=>log('render:'+isProductInputLocked_());
    showStatus=(target,message,level)=>log(level);
    uploadedImages=Array.from({length:${count}},(_,i)=>hydrateTemporaryDraftPhoto_({
      base64:'YWJj'+i, base64HQ:'YXNk'+i,mediaType:'image/jpeg',
    }));
  `);
  const photos=run('uploadedImages.slice()');
  return {ctx,run,events,photos,open(){run('openBackgroundEditor_()');return ctx.editor;}};
}
{
  const h=harness(), fingerprint=h.run('generationSourceFingerprint_()');
  const s=h.open();
  assert.ok(h.run('getCurrentProductWorkflowId_()'));
  assert.equal(s.current(),true,'initial autosave must keep the same product');
  assert.ok(h.run('isProductInputLocked_()'));
  s.add(s.photos[1],canvas());
  assert.throws(()=>s.add(s.photos[1],canvas()));
  s.release(); s.release();
  assert.equal(h.run('uploadedImages.length'),3);
  assert.equal(h.run('uploadedImages[1]'),h.photos[0]);
  assert.equal(h.run('uploadedImages[2]'),h.photos[1]);
  assert.deepEqual(h.events,['lock:true','lock:false','save','render:false','success']);
  assert.equal(h.run('generationSourceFingerprint_()'),fingerprint);
  assert.deepEqual(h.run('descriptionPhotos_()'),h.photos);
  h.run('uploadedImages=uploadedImages.map(p=>hydrateTemporaryDraftPhoto_(compactTemporaryDraftPhoto_(p)))');
  assert.equal(h.run('generationSourceFingerprint_()'),fingerprint);
  assert.equal(h.run('descriptionPhotos_().length'),2);
  const notes = ['要確認：型番末尾が不鮮明', '正面'];
  h.ctx.result = {photo_notes:notes.slice(),photo_count:2};
  h.run('renderResultMetadata_(result)');
  const meta = h.ctx.document.getElementById('result-meta').innerHTML;
  assert.match(meta,/2枚中2枚を確認/);
  assert.doesNotMatch(meta,/要確認|型番末尾|result-photo-warnings/);
  assert.doesNotMatch(fs.readFileSync('index.html','utf8'),/photo-review-alert|result-photo-warnings/);
  assert.deepEqual(h.ctx.result.photo_notes,notes,'retain all original photo checks internally');
  h.run('uploadedImages.pop()');
  assert.equal(h.run('descriptionPhotos_()[0]===uploadedImages[0]'),true,'keep the photo if its source was removed');
}
for (const mutation of ['currentProductWorkflowId="other"','activeTemporaryDraftId="new"','uploadedImages.reverse()',
    'uploadedImages.pop()','productSwitchInProgress_=true','photoProcessingOperationId++']) {
  const h=harness(),s=h.open();
  h.run(mutation);
  const current=h.run('uploadedImages.slice()');
  assert.throws(()=>s.add(s.photos[0],canvas()));
  s.release();
  assert.deepEqual(h.run('uploadedImages'),current);
  assert.equal(h.events.includes('save'),false);
  if(mutation==='photoProcessingOperationId++')assert.deepEqual(h.events,['lock:true']);
}
for(const count of [1,30]){
  const h=harness(count),s=h.open();
  if(count===30)assert.throws(()=>s.add(s.photos[0],canvas()),/減らし/);
  else assert.throws(()=>s.add(s.photos[0],{...canvas(),toDataURL:()=> 'data:,'}),/保存/);
  s.release();
  assert.deepEqual(h.events,['lock:true','lock:false']);
  assert.deepEqual(h.run('uploadedImages'),h.photos);
}
for (const condition of ['draftSaveInProgress','temporarySaveInProgress','productSwitchInProgress_','descriptionGenerationInProgress']) {
  const h=harness();h.run(condition+'=true');assert.equal(h.open(),undefined);
}
console.log('PASS background isolation, patch eraser, automatic save, stale/cancelled session, photo limit, and AI photo selection');
