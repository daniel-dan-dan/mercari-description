'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { compareFields, contains, listing, display, request } = require('../phone-assist.js');
const item = compareFields({title:'試着品',description:'説明',photos:[{base64:'PRIVATE'}],price:2500,inventoryUuid:'private'});
assert.deepEqual(Object.keys(item).sort(),['description','mercari_brand','mercari_category','mercari_condition','mercari_size','title']);
assert.ok(contains({list:[{title:'ＳＩＺＥ'}]},'size'));
assert.equal(contains(['ＡＢＣ'],'d'),false);
assert.equal(listing('m12345678'), 'https://jp.mercari.com/item/m12345678');
for (const invalid of ['m0000000','m12345678/abc','https://example.invalid','<img>','m12345678\n']) assert.equal(listing(invalid),'');
assert.equal(display('公式の価格',3000),'3,000円');
assert.equal(display('番号',12),'12枚目');
for (const asset of ['phone-assist.js','phone-photos.js']) {
  const src=fs.readFileSync(require.resolve('../'+asset),'utf8');
  assert.doesNotMatch(src, /innerHTML|localStorage|sessionStorage|indexedDB|sendBeacon/);
}
(async function () {
  const calls=[];
  const io={getUrl:async()=>'https://example.invalid',fetch:async(url,opts)=>{
    calls.push({url,opts});
    return {ok:true};
  },json:async()=>({ok:true})};
  const ctrl=new AbortController();
  await request(null,ctrl.signal,io);
  await request({action:'suggest',item},ctrl.signal,io);
  assert.equal(calls[0].url,'https://example.invalid/inventory/phone');
  assert.equal(calls[0].opts.cache,'no-store');
  assert.equal(calls[0].opts.body,undefined);
  assert.doesNotMatch(calls[1].opts.body,/PRIVATE|photos|price|private/);
  assert.equal(calls[1].opts.redirect,'error');
  ctrl.abort();
  await assert.rejects(request(null,ctrl.signal,io));
  assert.equal(calls.length,2);
  let writes=0;
  await assert.rejects(request({action:'watch'},new AbortController().signal,
    {...io,fetch:async()=>{ writes++; throw Error('connection'); }}));
  assert.equal(writes,1);
  await assert.rejects(request(null,new AbortController().signal,
    {...io,json:async()=>({ok:false,code:'CONFLICT'})}),{code:'CONFLICT'});
  console.log('phone assist tests passed');
})().catch(error=>{ console.error(error); process.exitCode=1; });
