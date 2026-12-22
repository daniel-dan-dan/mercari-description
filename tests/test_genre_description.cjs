'use strict';
// Synthetic response and inspection notes only. Exercise the same merge and
// rendering path for every genre, without a network, microphone or account.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const fields = { 'title-text': {}, 'result-text': {} };
const ctx = vm.createContext({
  __MERCARI_TEST__: true, console, URL,
  localStorage: { getItem: () => null },
  document: { getElementById: id => fields[id] || null },
});
ctx.window = ctx;
vm.runInContext(['catalog-data.js', 'prep-voice.js', 'app.js']
  .map(file => fs.readFileSync(file, 'utf8')).join('\n'), ctx);
const h = ctx.MercariAppTestHooks;

function render(item, details = {}, notes = {}, values = {}) {
  const ai = h.sanitizeAiDataForSeason({
    item, brand: 'サンプル', title_keywords: [], tag_size: '---',
    condition: '外側に目立った汚れはありません。', photo_notes: ['正面', '裏側'],
    ...details,
  }, 'other');
  const data = ctx.MercariPrepVoice.apply(ai, notes, 'other');
  const measurements = h.formatMeasurements({category: 'other', values});
  const title = fields['title-text'].value = h.buildMercariTitle(data);
  const copy = fields['result-text'].value = h.buildDescription(data, measurements, title, 'other');
  assert.ok(title && Array.from(title).length <= 40, item);
  assert.equal(ctx.missingTitleWordsInDescription_().length, 0, title);
  assert.ok(Array.from(copy).length <= 1000, item);
  assert.match(copy, /【状態】\n\S/);
  assert.match(copy, /【購入元】\n大手リサイクルショップ$/);
  assert.doesNotMatch(copy, /フォロー割|要確認：|付属品は確認中|付属品の有無は|【[^】]+】\s*\n\s*【/);
  return {title, copy};
}

const checked = {
  brand: 'バーバリー', brand_en: 'BURBERRY',
  title_keywords: ['チェック柄', 'ノバチェック', '厚底'],
  visual_intro: 'ベージュのチェック柄が目を引く一足です。黒のパンツに合わせると柄が引き立ちます。',
};
const shoes = render('チェック柄 スニーカー サイズ43', checked);
assert.match(shoes.title, /ノバチェック/);
assert.equal(shoes.title.match(/チェック/g)?.length, 1);
assert.doesNotMatch(shoes.title + shoes.copy, /ノバノバ/);
assert.match(shoes.copy.split('【商品名】')[0], /ノバチェック/);
assert.match(shoes.copy, /黒のパンツ/);
assert.match(shoes.copy, /【サイズ】[^【]*43/);
assert.doesNotMatch(shoes.copy, /動作|付属品/);
assert.match(render('チェック柄 スニーカー', {brand: 'バーバリー'}).title, /ノバチェック/);
const otherBrand = render('チェック柄 スニーカー AB-43', {title_keywords: ['チェック柄']});
assert.doesNotMatch(otherBrand.title + otherBrand.copy, /ノバチェック|【サイズ】/);
assert.doesNotMatch(render('無地のスニーカー', {brand_en: 'BURBERRY', brand: 'バーバリー'}).copy, /ノバチェック/);
assert.doesNotMatch(render('ギンガムチェック柄 スニーカー', {brand: 'バーバリー'}).copy, /ノバチェック/);
assert.doesNotMatch(render('スニーカー', {brand: 'バーバリー', visual_intro:'検品時にチェックしました。'}).copy, /ノバチェック/);

for (const item of ['スキーブーツ', 'トートバッグ', 'ペアグラス', '木製チェア 2脚セット']) {
  assert.doesNotMatch(render(item).copy, /動作|付属品|【サイズ】/, item);
}
const chair = render('木製チェア 2脚セット', {}, {},
  {other_height: '42', other_width: '45.5', other_depth: '88'}).copy;
assert.match(chair, /【サイズ】[^【]*42cm[^【]*45\.5cm[^【]*88cm/);
assert.doesNotMatch(chair, /座面高|動作|付属品/);
for (const item of ['オレンジ パーカー', 'カメラバッグ', '電動ドリル用ケース', 'コーヒーメーカー用ガラスポット', '時計ベルト', '照明用シェード']) {
  assert.doesNotMatch(render(item).copy, /【動作確認】|動作未確認|動作確認済/, item);
}
assert.match(render('カメラ ケース付き').copy, /【動作確認】\n動作確認済です。\n\n/);
const data = {item:'木製チェア 2脚セット',generatedSizeBlock: chair.match(/【サイズ】[^【]+/)[0].trim()};
const field = {value:chair};
ctx.collectMeasurements = () => ({category:'other',values:{other_width:'46'}});
ctx.updateDraftChecklist = () => {};
ctx.syncOtherMeasurements_(data, field);
assert.match(field.value, /横：46cm/);
assert.doesNotMatch(field.value, /45\.5cm/);
field.value = field.value.replace('横：46cm', '横：約46cm（最大幅）');
ctx.collectMeasurements = () => ({category:'other',values:{other_width:'44'}});
ctx.syncOtherMeasurements_(data, field);
assert.match(field.value, /横：約46cm（最大幅）/);
const bag = render('ショルダーバッグ', {}, {accessories: '保存袋', condition: '右側に破れあり'}).copy;
assert.match(bag, /【付属品】[^【]*保存袋/);
assert.match(bag, /右側に破れ/);
assert.doesNotMatch(bag, /【動作確認】|動作未確認|動作確認済/);

for (const item of ['コーヒーメーカー', '電動ドリル', '扇風機']) {
  const {copy} = render(item);
  assert.match(copy, /【動作確認】\n動作確認済です。\n\n/, item);
  assert.doesNotMatch(copy, /【付属品】|動作未確認|正常に動作/);
  assert.equal(copy.match(/動作確認済/g).length,1);
  assert.doesNotMatch(render(item, {}, {operation:'動作確認不要'}).copy, /【動作確認】/);
  assert.doesNotMatch(render(item, {}, {condition:'動作未確認'}).copy, /動作確認済/);
  assert.doesNotMatch(render(item, {photo_notes:['ジャンク品のラベル']}).copy, /動作確認済/);
}
const url = 'https://example.invalid/fixture';
const research = {
  status: 'verified', manufacturer: 'サンプル', model: 'ABC-01', sources: [{url}],
  features: [{text: '風量を切り替えられます。', source_url: url}],
  standard_accessories: [
    {name: 'リモコン', source_url: url, observation: 'pictured'},
    {name: '取扱説明書', source_url: url, observation: 'unknown'},
  ],
};
const fan = render('扇風機 ABC-01', {research}).copy;
assert.match(fan, /風量を切り替えられます/);
assert.match(fan, /【付属品】[^【]*リモコン/);
assert.doesNotMatch(fan, /取扱説明書/);

// An overlong generated introduction must not displace any material disclosure.
const long = render('扇風機 ABC-01', {
  research,
  visual_intro: Array.from({length: 90}, (_, i) => 'テスト用の長い紹介文' + i + 'です。').join(''),
  condition: '土台に大きな亀裂があります。',
}, {accessories: 'リモコンなし', operation: '電源が入りません'}).copy;
assert.match(long, /土台に大きな亀裂/);
assert.match(long, /欠品：リモコン/);
assert.match(long, /電源が入りません/);
assert.doesNotMatch(long, /動作未確認|動作確認済|十分にご利用/);
console.log('PASS genre-specific sections, checked pattern wording, size, evidence and disclosure retention');
