'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ctx = { console, URL, __MERCARI_TEST__: true,
  localStorage: { getItem: () => null }, document: { querySelector: () => null } };
vm.createContext(ctx);
vm.runInContext(['catalog-data.js', 'app.js'].map(f => fs.readFileSync(f, 'utf8')).join('\n'), ctx);
const h = ctx.MercariAppTestHooks;
const base = { brand: '無印良品', brand_en: 'MUJI', item: 'コート', tag_size: 'M', color: 'ブラック 黒色', material: '---',
  condition: '袖口に擦れがあります。', appeal: '・シンプルな形で合わせやすいです。\n・長めの丈です。',
  mercari_category_key: 'men_trench_coat', mercari_condition: 'やや傷や汚れあり', title_keywords: ['ブラック', 'ロング丈'] };
function title(extra) {
  const data = h.sanitizeAiDataForSeason(h.validateAiResponseData_(h.parseAiJson(JSON.stringify({ ...base, ...extra }))));
  return h.buildMercariTitle(data);
}
for (const [condition, unwanted, keyword] of [
  ['タグ付きですが新品ではありません。着用済みです。', /タグ付き未使用/, 'タグ付き未使用'],
  ['タグ付き。未使用か不明です。', /タグ付き未使用/, 'タグ付き未使用'],
  ['美品ではありません。シミがあります。', /✨美品✨/, '美品'],
  ['美品とは言えない状態です。', /✨美品✨/, '美品'],
  ['ベルトは付属しません。', /ベルト付き/, 'ベルト付き'],
  ['ベルト欠品です。', /ベルト付き/, 'ベルト付き'],
  ['フードは付属しません。', /フード付き/, 'フード付き'],
  ['ライナーは付属しません。', /ライナー付き/, 'ライナー付き'],
]) {
  for (const extra of [{}, { title_keywords: [keyword, 'ロング丈'] }, { item: `${keyword} コート` }]) {
    const result = title({ condition, ...extra });
    assert.doesNotMatch(result, unwanted, `${condition} must override keyword/item claims`);
    assert.match(result, /無印良品/, 'a brand containing 良品 must remain intact');
    assert.match(result, /コート/);
  }
}
assert.match(title({ condition: '目立った傷や汚れのない美品です。', mercari_condition: '目立った傷や汚れなし' }), /✨美品✨/);
assert.match(title({ condition: 'タグ付きの未使用品です。', mercari_condition: '新品、未使用' }), /^✨タグ付き未使用✨/);
assert.match(title({ condition: 'フードは取り外し不可です。' }), /フード付き/, 'fixed hood is present, not missing');
const mixed = title({ condition: 'ベルト欠品です。フード付きです。', title_keywords: ['ベルト付き', 'フード付き'] });
assert.doesNotMatch(mixed, /ベルト付き/); assert.match(mixed, /フード付き/);
console.log('PASS title facts: negative/unknown condition, keywords and item claims; positive, fixed-hood and brand preservation');

for (const term of ['肘掛けなし','肘掛無し','ひじ掛けなし','肘置きなし','肘なし','アームレストなし','背もたれナシ',
  '外箱なし','箱無し','説明書なし','リモコン欠品','欠品あり','傷あり','小傷有り','汚れあり','使用感あり',
  '訳あり','難あり','動作未確認','通電のみ','動作不良','要修理','付属品なし','サイズ不明','型番不明']) {
  const given={item:'ダイニングチェア',title_keywords:['2脚セット','ハイバック','猫脚',term]};
  const result=h.buildMercariTitle(given);
  assert.equal(result,'✨2脚セット✨ ダイニングチェア ハイバック 猫脚',term);
  assert.equal(given.title_keywords.at(-1),term);
}
for (const name of ['肘掛けなしチェア','チェア（肘掛け無し）','チェア 肘掛け なし','チェア アームレストなし']) {
  assert.equal(h.buildMercariTitle({brand:'テスト',item:name}),'✨テスト✨ チェア',name);
}
assert.equal(h.buildMercariTitle({brand:'無印良品',item:'コードレス掃除機 AB-100',title_keywords:['箱なし','充電器欠品']}),
  '✨無印良品✨ コードレス掃除機 AB-100');
assert.match(h.buildMercariTitle({item:'ダメージデニム',brand:'テスト'}),/ダメージデニム/);
assert.equal(h.normalizeMercariTitleEditingValue_('手入力 肘掛けなし',{finalize:true}),'手入力 肘掛けなし');
const damaged={item:'チェア',condition:'左角に傷があります。',title_keywords:['傷あり','箱なし'],other_review:{choices:[],extras:'外箱なし',operation:''}};
const generated=h.buildMercariTitle(damaged);
const body=h.buildDescription(damaged,'',generated,'other');
assert.match(body,/左角に傷があります。/);
assert.match(body,/外箱なし/);
assert.doesNotMatch(generated,/傷|箱/);
console.log('PASS title excludes negative qualifiers only in generated text and keeps inspection details');
assert.doesNotMatch(h.buildMercariTitle({item:'チェア',brand:'テスト',condition:'美品',title_keywords:['傷みあり']}),/美品|傷み/);

for(const [material,bad] of [['毛90％ カシミヤ10％','カシミヤ100%'],['表地 ポリエステル100% 裏地 綿100%','綿100%'],
  ['合成皮革','本革'],['綿65% ナイロン35%','綿100%'],['ポリエステル100%','ウール混'],['麻50% 綿50%','麻100%'],
  ['ウール100%','Lサイズ'],['綿100%','XXL']]){
  const d=h.sanitizeAiDataForSeason({...base,material,item:bad+' コート',title_keywords:[bad],appeal:bad+'のコートです。襟を立てても素敵です。'},'women');
  const generated=h.buildMercariTitle(d);
  const copy=h.buildDescription(d,'',generated,'women');
  assert.ok(!(generated+copy.split('【素材】')[0]).includes(bad),bad);
  assert.ok(copy.includes('【素材】'+material),material);
  assert.match(copy,/襟を立てても素敵です。/);
  assert.match(generated,/コート/);
}
assert.doesNotMatch(title({material:'羽毛90％'}),/ウール/);
assert.match(title({material:'綿100％',title_keywords:['綿100%']}),/綿100%/);
console.log('PASS garment size, composition, outer vs. lining and honest percentages');
