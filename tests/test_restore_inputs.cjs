'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const nodes = new Map();
const genders = ['men','women','other'].map(value => ({value, checked:value==='other'}));
function element() {
  return {value:'', hidden:false, dataset:{}, appendChild(){}, addEventListener(){},
    querySelectorAll:()=>[], classList:{remove(){},toggle(){}}};
}
function get(id) {
  if (!nodes.has(id)) nodes.set(id, element());
  return nodes.get(id);
}
const context = {__MERCARI_TEST__:true, console, URL, window:{scrollTo(){}},
  localStorage:{getItem:()=>null, setItem(){}},
  document:{getElementById:get, createElement:element,
    querySelector:s=>s.includes('product-gender') ? genders.find(r=>r.checked) : null,
    querySelectorAll:s=>s.includes('product-gender') ? genders : []}};
vm.createContext(context);
const run = script => vm.runInContext(script, context);
run(['catalog-data.js','prep-flow.js','app.js'].map(file=>fs.readFileSync(file,'utf8')).join('\n'));
run(`
  renderPreviews = renderTemporaryDrafts_ = updatePhotoSummary = updateListingWorkflow_ =
    updateDraftChecklist = setInventoryReference_ = setSelectedMercariCategoryKey =
    updateMercariSizeNote = positionListingPrice_ = clearInventorySelection_ =
    renderInventoryCandidates_ = hideStatus = scheduleSave = () => {};
  clearSessionDb = async () => {};
  getTemporaryDraft_ = async () => record;
`);

(async () => {
  // Open unfinished clothing from a non-apparel product in the tray.
  get('category').value='other';
  const photos=[{mediaType:'image/jpeg',base64:'QUFBQQ=='}];
  context.record={id:'a',status:'incomplete',updatedAt:2,snapshot:{photos,category:'',productGender:'men'}};
  await context.openTemporaryDraft_('a');
  assert.equal(context.getSelectedProductGender(),'men');
  assert.equal(get('category').value,'');
  assert.equal(get('measurement-fields').dataset.category,'');
  assert.equal(context.collectState().category,'');
  assert.equal(get('generate-btn').disabled,true,'wait for a category on this product');

  await context.clearCurrentProduct_();
  const editing={photos,category:'outer',productGender:'men',resultVisible:true,
    title:'手入力の商品名',result:'',price:'3200',mercariSettingsVisible:true,
    mercariSize:'',mercariSizeUserEdited:true,
    lastAiData:{prepId:'prep-b',tag_size:'L',description:'古い生成文'}};
  context.record={id:'b',status:'saved',updatedAt:3,snapshot:editing};
  await context.openTemporaryDraft_('b');
  assert.equal(run('lastAiData.description'),'','a cleared field takes precedence over old generated text');
  const session=context.collectState();
  await context.clearCurrentProduct_();
  context.restoreState(session);
  assert.equal(get('result-section').hidden,false,'an empty description remains editable after reopening');
  assert.equal(get('result-text').value,'');
  assert.equal(get('title-text').value,editing.title);
  assert.equal(get('price-input').value,editing.price);
  assert.equal(context.collectState().lastAiData.prepId,'prep-b');
  assert.equal(context.collectState().mercariSizeUserEdited,true);
  context.syncMercariSizeFromMeasurements();
  assert.equal(get('m-size').value,'','keep the cleared size even if a tag suggests L');

  await context.clearCurrentProduct_();
  context.restoreState({...session,resultVisible:false});
  assert.equal(get('result-section').hidden,false,'recover previously hidden edits with visible settings');

  await context.clearCurrentProduct_();
  context.restoreState({...session,productGender:'other',category:'',mercariSize:'L'});
  assert.equal(get('category').value,'other');
  assert.equal(get('m-size').value,'');
  assert.equal(context.collectState().mercariSizeUserEdited,false);
  console.log('PASS tray and session restore of unset category, empty description and manual size');
})().catch(error=>{console.error(error);process.exitCode=1;});
