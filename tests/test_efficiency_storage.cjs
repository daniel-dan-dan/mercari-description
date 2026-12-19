'use strict';
// A change during an awaited save must leave the editor open even if two
// photos have identical dimensions/lengths. These are synthetic strings.
const fs = require('node:fs'),vm = require('node:vm'),assert = require('node:assert/strict');
const ctx = {__MERCARI_TEST__:true,console,URL,localStorage:{getItem:()=>null}};
ctx.window=ctx;
vm.createContext(ctx);
vm.runInContext(['catalog-data.js','prep-flow.js','app.js'].map(f=>fs.readFileSync(f,'utf8')).join('\n'),ctx);
const photo={mediaType:'image/jpeg',adjust:{brightness:0},textOverlay:{text:'abc',width:0.3}};
const imageFields=['base64','base64HQ','originalBase64','originalBase64HQ','listingBase64','listingBase64HQ',
  'thumbnailBase64','listingThumbnailBase64'];
imageFields.forEach((field,i)=>photo[field]='A'.repeat(50000)+i+'B'.repeat(50000));
const row={title:'機種A',photos:[{...structuredClone(photo),prepOriginal:structuredClone(photo)},structuredClone(photo)],
  other_review:{choices:['unknown']},inventoryUuid:'abc'};
const test=ctx.temporaryInputGuard_(row);
assert.equal(test(structuredClone(row)),true);
for (const key of imageFields) {
  for(const path of ['normal','source','second']) {
    const change=structuredClone(row);
    const target=path==='normal'?change.photos[0]:path==='source'?change.photos[0].prepOriginal:change.photos[1];
    target[key]=target[key].slice(0,50000)+'Z'+target[key].slice(50001);
    assert.equal(test(change),false,path+' '+key);
  }
}
for (const mutate of [
  x=>x.photos[0].adjust.brightness=1, x=>x.photos[0].textOverlay.width=0.2,
  x=>x.photos[0].prepOriginal.textOverlay.text='aaa', x=>x.photos.reverse(), x=>x.photos[1].skipDraft=true,
  x=>x.title='機種B',x=>x.inventoryUuid='xyz', x=>x.other_review.choices[0]='missing',
  x=>delete x.photos[0].base64HQ
]) {
  const change=structuredClone(row);mutate(change);assert.equal(test(change),false);
}
row.photos[0].adjust.brightness=1;
assert.equal(test(row),false);
const p=ctx.MercariPrep.test;
const item={productId:'input-draft-demo',operationId:'prep-demo',accepted:true,status:'unknown',backgroundStatus:'none'};
for(const misses of [0,1,2,3,4,5,6]) assert.equal(p.needsPoll({...item,misses}),misses>0&&misses<5);
assert.equal(p.needsPoll({...item,status:'completed',backgroundStatus:'unknown',misses:1}),true);
assert.equal(p.needsPoll({...item,...p.resultPatch({...item,misses:1},{...item,ok:true,updatedAt:7})}),false);
console.log('PASS save guards for all photo variants, same-size edits, revision fields and bounded missing-receipt checks');
