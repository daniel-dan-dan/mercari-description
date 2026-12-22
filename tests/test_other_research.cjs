'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const ctx={console,URL,__MERCARI_TEST__:true,localStorage:{getItem:()=>null}}; ctx.globalThis=ctx;
vm.createContext(ctx); vm.runInContext(fs.readFileSync('catalog-data.js','utf8')+'\n'+fs.readFileSync('app.js','utf8'),ctx);
const h=ctx.MercariAppTestHooks, url='https://maker.example.com/model';
const research={status:'verified',manufacturer:'メーカー',model:'MODEL-123',sources:[{url,title:'公式製品'}],
 features:[{text:'公式で確認した機能です。',source_url:url}],
 standard_accessories:[{name:'電源コード',source_url:url,observation:'pictured'},{name:'取扱説明書',source_url:url,observation:'unknown'}],pictured_accessories:['ケース']};
const data={brand:'メーカー',item:'家電 MODEL-123',condition:'側面に傷があります。',appeal:'出典のない宣伝文',research};
const review=h.initialOtherReview_(research); data.other_review=review;
let text=h.buildDescription(data,'縦：100cm','メーカー 家電 MODEL-123','other');
for(const label of ['【商品名】','【状態】','【付属品】','【動作確認】']) assert.ok(text.includes(label));
assert.match(text,/公式で確認した機能です。/); assert.match(text,/・電源コード/); assert.doesNotMatch(text,/取扱説明書|要確認：/); assert.match(text,/動作未確認です。/);
assert.doesNotMatch(text,/【カラー】|【寸法】|【サイズ】|【素材|フォロー割|発送|出典のない宣伝文/);
review.choices[1]='missing'; review.extras='ケース';
text=h.buildDescription(data,'','title','other');
assert.match(text,/欠品：取扱説明書/); assert.match(text,/・ケース/);
const bad=h.normalizeOtherResearch_({...research,sources:[{url:'javascript:alert(1)'}]}); assert.equal(bad.features.length,0);
const unverified=h.buildDescription({...data,research:{...research,status:'needs_review'}},'','','other');
assert.doesNotMatch(unverified,/公式で確認した機能です|出典のない宣伝文/);
const none=h.buildDescription({other_review:{choices:[],extras:'',operation:'動作確認が不要な商品です。',confirmed:true}},'','','other');
assert.doesNotMatch(none,/付属品|動作確認|動作未確認/);
const apparel=h.buildDescription({brand:'テスト',material:'綿100%',color:'白'},'肩幅：45cm','','men');
assert.match(apparel,/フォロー割/); assert.match(apparel,/【素材】綿100%/); assert.match(apparel,/肩幅：45cm/); assert.match(apparel,/発送/);
for (const description of [text, unverified, none, h.buildDescription(data, '', '', 'other')]) {
  assert.ok(description.endsWith('\n\n【購入元】\n大手リサイクルショップ'));
  assert.equal(description.split('【購入元】').length, 2);
  assert.equal(h.buildDraftPayload_({description, photos:[]}).description, description);
}
for (const audience of ['men', 'women']) {
  const description = h.buildDescription(data, '', '', audience);
  assert.match(description, /【購入元】\n大手リユースストア/);
  assert.doesNotMatch(description, /大手リサイクルショップ/);
}
const html=fs.readFileSync('index.html','utf8'); assert.doesNotMatch(html,/id="other-review-panel"|商品調査・動作確認/);
console.log('PASS sourced other template, accessories states, optional edits, edited/rehydrated state, unsafe sources, apparel preservation');
