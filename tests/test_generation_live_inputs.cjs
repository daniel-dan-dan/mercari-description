'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const assert = require('node:assert/strict');
const source = ['catalog-data.js', 'app.js'].map(f => fs.readFileSync(f, 'utf8')).join('\n');
const reply = JSON.stringify({
  brand:'---', brand_en:'---', item:'シャツ', tag_size:'---', color:'白', material:'---',
  appeal:'試験文です。', condition:'良好です。', mercari_condition:'目立った傷や汚れなし',
  mercari_category_key:'men_shirt', title_keywords:['シャツ'], photo_notes:['正面'],
});
const tick = () => new Promise(setImmediate);
function fixture() {
  const nodes = new Map();
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, {id, value:'', hidden:false, disabled:false, dataset:{},
      classList:{add(){},remove(){},toggle(){}}, scrollIntoView(){}});
    return nodes.get(id);
  }
  const fields = ['m-shoulder','m-chest','m-yuki'].map(get);
  const measure = [...fields,get('multi-voice-btn'),get('raglan-toggle')];
  measure.forEach(f => { f.closest = s => s === '#measurement-fields' ? get('measurement-fields') : null; });
  const locked = ['photo-input','category','reset-btn','temporary-save-btn','title-text','result-text','generate-btn','draft-btn'].map(get);
  const price = get('price-input'), slot = get('listing-price-field'), settings = get('mercari-settings');
  slot.parentElement = settings;
  settings.querySelector = () => ({ before(n) { n.parentElement = settings; } });
  get('size-suggestion').after = n => { n.parentElement = get('product-input-stage'); };
  get('product-input-stage').contains = f => measure.includes(f) || f === price;
  const document = {
    activeElement:null, getElementById:get, querySelector:() => null,
    querySelectorAll: s => s.startsWith('#description-panel button') ? [...locked, ...measure, price]
      : s.startsWith('#measurement-fields input') ? fields : [],
  };
  const ctx = { console:{...console, error(){}}, URL, document, crypto:webcrypto,
    setInterval, clearInterval, __MERCARI_TEST__:true, localStorage:{ getItem:() => null },
    submissions:[], snapshots:[], alerts:[], alert:msg => ctx.alerts.push(msg) };
  ctx.window = ctx;
  vm.createContext(ctx);
  const run = script => vm.runInContext(script, ctx);
  run(source);
  run(`
    activeTemporaryDraftId = 'a';
    uploadedImages = [{base64:'QQ==',mediaType:'image/jpeg'}];
    saveCurrentSessionNow_ = refreshTemporaryDrafts_ = async () => {};
    claimTemporaryDraftGeneration_ = async () => ({claimed:true, token:'task'});
    finalizeTemporaryDraftGeneration_ = async (id,token,entry) => { snapshots.push({id,token,...entry}); return true; };
    callDescriptionAi = () => new Promise((resolve,reject) => submissions.push({resolve,reject}));
    renderFinalSize = renderResultMetadata_ = scheduleSave = updateDraftChecklist = updateGenerateButton =
      updateListingWorkflow_ = updateTemporarySaveButton_ = updateSizeSuggestion = () => {};
    setSelectedMercariCategoryKey = key => { el('m-category').value = key; };
  `);
  get('category').value = 'tops';
  settings.hidden = get('result-section').hidden = true;
  return {get, ctx, run, price, slot, locked, measure};
}

(async () => {
  const {get, ctx, run, price, slot, locked, measure} = fixture();
  const task = ctx.generateDescription();
  await tick();
  assert.ok(locked.every(n => n.disabled));
  assert.ok(measure.every(n => !n.disabled));
  assert.equal(price.disabled,false);
  assert.equal(slot.parentElement, get('product-input-stage'));
  assert.equal(slot.parentElement.open,true);
  await ctx.generateDescription();
  assert.equal(ctx.submissions.length,1);
  get('m-chest').value = '56.5';
  get('raglan-toggle').checked = true;
  get('m-yuki').value = '73';
  price.value = '8000';
  ctx.document.activeElement = price;
  assert.equal(ctx.invalidateGeneratedResultAfterInputChange_('採寸'),false);
  assert.equal(ctx.collectState().resultVisible,false);
  ctx.submissions[0].resolve(reply);
  await task;
  assert.equal(ctx.isGeneratedResultCurrent_(),true);
  const saved = ctx.snapshots[0];
  assert.equal(saved.token,'task');
  assert.equal(saved.status,'generated');
  assert.equal(saved.snapshot.price,'8000');
  assert.equal(saved.snapshot.lastAiData.measurements.values.chest,'56.5');
  assert.match(saved.snapshot.result,/56\.5cm/);
  assert.match(saved.snapshot.result,/73cm/);
  assert.equal(slot.parentElement, get('product-input-stage'), 'price stays focused when the response arrives');
  ctx.document.activeElement = null;
  ctx.positionListingPrice_();
  assert.equal(slot.parentElement, get('mercari-settings'));
  assert.ok(locked.every(n => !n.disabled));

  const manual = get('result-text').value += '\n手入力の追記';
  const retry = ctx.generateDescription();
  await tick();
  get('m-chest').value = '53';
  ctx.invalidateGeneratedResultAfterInputChange_('採寸');
  price.value = '8700';
  const during = ctx.collectState();
  assert.equal(during.price,'8700');
  assert.equal(during.measurements['m-chest'],'53');
  assert.equal(during.result,manual);
  assert.equal(during.lastAiData.description,manual,'autosave keeps prior text during retry');
  ctx.submissions[1].reject(Error('offline'));
  await retry;
  assert.equal(ctx.snapshots[1].status,'failed');
  assert.equal(ctx.snapshots[1].snapshot.price,'8700');
  assert.match(ctx.snapshots[1].snapshot.result,/手入力の追記/);
  assert.match(ctx.snapshots[1].snapshot.result,/53cm/);
  assert.equal(ctx.isGeneratedResultCurrent_(),false,'a failed retry cannot mark a previous listing approved');
  assert.equal(run('pendingGenerationUi_'),null);

  const changed = fixture();
  const wrongItem = changed.ctx.generateDescription();
  await tick();
  changed.run("uploadedImages[0].base64='Qg=='");
  changed.ctx.submissions[0].resolve(reply);
  await wrongItem;
  assert.equal(changed.ctx.snapshots[0].status,'failed');
  assert.equal(changed.run('lastAiData'),null);
  console.log('PASS live measurements and price, locked photos, duplicate guard, retry edits, and temporary draft snapshots');
})().catch(err => { console.error(err); process.exitCode = 1; });
