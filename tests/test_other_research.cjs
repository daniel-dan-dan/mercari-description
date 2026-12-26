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
assert.match(text,/公式で確認した機能です。/); assert.match(text,/・電源コード/); assert.doesNotMatch(text,/取扱説明書|要確認：/); assert.match(text,/【動作確認】\n動作確認済です。\n\n/);
assert.doesNotMatch(text,/【カラー】|【寸法】|【サイズ】|【素材|フォロー割|出典のない宣伝文/);
review.choices[1]='missing'; review.extras='ケース';
text=h.buildDescription(data,'','title','other');
assert.match(text,/欠品：取扱説明書/); assert.match(text,/・ケース/);
const namedOnly={...research,model:'',verified_name:'そよ風ライト'};
const namedAgain=h.normalizeOtherResearch_(h.normalizeOtherResearch_(namedOnly));
assert.equal(namedAgain.status,'verified');
assert.equal(namedAgain.verified_name,'そよ風ライト');
assert.equal(namedAgain.model,'');
assert.equal(namedAgain.standard_accessories.length,0);
assert.equal(namedAgain.features.length,1);
for (const change of [{verified_name:''},{status:'needs_review'},{sources:[{url:'https://other.example.org'}]}]) {
  assert.equal(h.normalizeOtherResearch_({...namedOnly,...change}).features.length,0);
}
const bad=h.normalizeOtherResearch_({...research,sources:[{url:'javascript:alert(1)'}]}); assert.equal(bad.features.length,0);
const unverified=h.buildDescription({...data,research:{...research,status:'needs_review'}},'','','other');
assert.doesNotMatch(unverified,/公式で確認した機能です|出典のない宣伝文/);
const none=h.buildDescription({other_review:{choices:[],extras:'',operation:'動作確認が不要な商品です。',confirmed:true}},'','','other');
assert.doesNotMatch(none,/付属品|動作確認|動作未確認/);
const apparel=h.buildDescription({brand:'テスト',material:'綿100%',color:'白'},'肩幅：45cm','','men');
assert.match(apparel,/フォロー割/); assert.match(apparel,/【素材】綿100%/); assert.match(apparel,/肩幅：45cm/); assert.doesNotMatch(apparel,/発送|自宅保管/);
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

const stepper = {item:'ステッパー',title_keywords:['ハンドル付き','取扱説明書'],
  photo_notes:['全体／ハンドル付き台座・取扱説明書あり／要確認：品番は不明'], photo_count:1,
  research:{status:'needs_review',pictured_accessories:['ハンドル付き台座','取扱説明書','説明書','リモコン']}};
const contents = info => h.buildDescription(info,'',h.buildMercariTitle(info),'other').split('【付属品】')[1]?.split('\n\n')[0] || '';
assert.equal(contents(stepper),'\n・ハンドル付き台座\n・取扱説明書');
assert.equal(contents({...stepper,photo_count:2}),'');
for (const note of ['説明書に台座のイラスト','外箱の取扱説明書の印刷','説明書らしきもの','取扱説明書はありません','要確認：リモコン','説明書の有無は不明']) {
  assert.equal(contents({...stepper,photo_notes:[note]}),'',note);
}
for (const override of [{manualAccessories:true},{sellerAccessories:true}]) {
  const other_review={...h.initialOtherReview_(stepper.research,stepper),...override,extras:'本体のみ'};
  assert.equal(contents({...stepper,other_review}),'\n・本体のみ');
  assert.doesNotMatch(h.buildMercariTitle({...stepper,other_review}),/ハンドル|説明書/);
}
const overlapping={...stepper,research:{...research,pictured_accessories:['取扱説明書']}};
assert.equal(contents(overlapping),'\n・電源コード\n・取扱説明書');
const missing=h.initialOtherReview_(overlapping.research,overlapping);
missing.choices[1]='missing';
assert.equal(contents({...overlapping,other_review:missing}),'\n・電源コード\n欠品：取扱説明書');
console.log('PASS photo-backed extras, no illustration or unknown claims, duplicates, seller priority and missing items');

const closing='✅即購入OKです！\n✅プチプチやロールラップ、ダンボールなど必要に応じた梱包資材で厳重、丁寧に梱包して発送いたします。';
for (const audience of ['men','women','other']) {
  for (const lines of [1,180]) {
    const paragraph='すっきりしたデザインです。'.repeat(lines);
    const value=h.buildDescription({...data,appeal:paragraph,visual_intro:paragraph},'','',audience);
    if (audience==='other') {
      assert.ok(value.includes(closing+'\n※あくまで自宅保管の中古品ですので、ご理解のある方のご購入をお願いいたします。\n\n【購入元】'));
      assert.equal(value.split('梱包して発送').length,2);
    } else {
      assert.doesNotMatch(value,/自宅保管|梱包|ロールラップ/);
      assert.match(value,/✅即購入OKです！\n\n【購入元】/);
    }
    assert.equal(value.split('即購入OK').length,2);
    assert.ok(value.length<=1000);
    assert.ok(value.includes(data.condition));
    assert.equal(value.split('【購入元】').length,2);
    assert.equal(h.buildDraftPayload_({description:value,photos:[]}).description,value);
  }
}

// A photographed standard item used to bypass the per-photo check when
// it did not also occur in pictured_accessories.
const handset = {item:'扇風機 リモコン付き',photo_count:1,photo_notes:['リモコンあり'],
  research:{...research,standard_accessories:[{name:'リモコン',source_url:url,observation:'pictured'}]}};
for (const pictured_accessories of [[],['リモコン']]) {
  const current = {...handset,research:{...handset.research,pictured_accessories}};
  assert.equal(contents(current),'\n・リモコン');
  assert.equal(contents({...current,photo_count:2}),'');
  for (const note of ['箱にリモコン、説明書の絵が印刷','リモコン用電池','リモコンの説明','リモコンは付属せず',
    'リモコンは別売り','リモコンが写っていない','本体のみ','付属なし','リモコンの写真を掲載','リモコンあり。リモコンは付属しておりません']) {
    const rejected = {...current,photo_notes:[note]};
    assert.equal(contents(rejected),'',note);
    assert.doesNotMatch(h.buildMercariTitle(rejected),/リモコン付き/,note);
  }
}
const pack={...handset,research:{pictured_accessories:['リモコン2個']}};
assert.equal(contents(pack),'');
assert.equal(contents({...pack,photo_notes:['リモコン1個']}),'');
assert.equal(contents({...pack,photo_notes:['リモコンが２個写っています']}),'\n・リモコン2個');
assert.equal(contents({...pack,photo_notes:['リモコンが２個。リモコン1個']}),'');
assert.equal(contents({...pack,photo_notes:['リモコン×2'],research:{pictured_accessories:['リモコン','リモコン2個']}}),'\n・リモコン2個');
vm.runInContext(fs.readFileSync('prep-voice.js','utf8'),ctx);
const voice = ctx.MercariPrepVoice;
const checkMemo = accessories => voice.apply(handset,{accessories},'other');
for(const memo of ['リモコンは付属しておりません','欠品：リモコン','リモコンは同梱しません']) {
  assert.equal(contents(checkMemo(memo)),'\n欠品：リモコン');
}
for(const memo of ['リモコン2個、リモコンなし','リモコン２個、リモコン1個','リモコンの有無は未確認']) {
  assert.equal(checkMemo(memo).voiceConflict,true);
  assert.equal(contents(checkMemo(memo)),'');
}
assert.equal(contents(checkMemo('リモコン2個、リモコンあり')),'\n・リモコン2個');
assert.equal(contents(checkMemo('リモコン別売')),'\n・リモコン別売');
const maybe = voice.parse('リモコンがあるかどうか不明。',ctx.getMeasurementDict('other'));
assert.equal(contents(voice.apply(handset,maybe,'other')),'');
console.log('PASS accessory packaging, partial notes, counts, uncertain speech and explicit seller evidence');
