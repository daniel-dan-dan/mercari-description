'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const fields = { 'title-text': {}, 'result-text': {} };
const ctx = { console, URL, __MERCARI_TEST__: true,
  document: { getElementById: id => fields[id] || null } };
vm.createContext(ctx);
vm.runInContext(['catalog-data.js', 'app.js'].map(f => fs.readFileSync(f, 'utf8')).join('\n'), ctx);
const h = ctx.MercariAppTestHooks;
function check(data, expected, product = expected.replaceAll('✨','')) {
  const title = h.buildMercariTitle(data);
  assert.equal(title, expected);
  assert.ok(Array.from(title).length <= 40);
  const name = h.buildDescriptionProductName(data, title);
  assert.equal(name, product);
  fields['title-text'].value = title;
  fields['result-text'].value = '【商品名】\n' + name + '\n【状態】';
  assert.deepEqual([...ctx.missingTitleWordsInDescription_()], []);
}
check({brand:'ソニー',item:'ヘッドホン',research:{status:'verified',manufacturer:'ソニー オーディオ',model:'ABC-101',sources:[{url:'https://example.test/'}]}},
  'ソニー ヘッドホン','ソニー ヘッドホン オーディオ ABC-101');
check({brand:'テスト',item:'ダウン ダウンジャケット ジャケット',title_keywords:['フード','フード付き']},
  'テスト ダウンジャケット フード付き');
check({brand:'ナイキ',item:'長袖シャツ',title_keywords:['長袖','黒・黒','長袖 紺']},
  'ナイキ 長袖シャツ 黒 紺');
check({brand:'ナイキ',item:'ナイキ ダウンジャケット',title_keywords:['ダウンジャケット 黒','黒 L']},
  'ナイキ ダウンジャケット 黒 L');
check({brand:'ソニー',brand_en:'SONY',item:'SONY ヘッドホン WH-1000XM5',
  research:{status:'verified',manufacturer:'Sony',model:'WH-1000XM5',sources:[{url:'https://example.test/'}]},
  title_keywords:['ＷＨ-１０００ＸＭ５','ブラック']},
  'ソニー ヘッドホン WH-1000XM5 ブラック','ソニー SONY ヘッドホン WH-1000XM5 ブラック');
check({brand:'無印良品',item:'シャツ シャツ',condition:'タグ付き未使用'},
  '✨タグ付き未使用✨ 無印良品 シャツ','無印良品 シャツ タグ付き未使用');
check({brand:'Miu Miu',brand_en:'MIU MIU',item:'Miu Miu バッグ',title_keywords:['バッグ','黒 黒']},
  'Miu Miu バッグ 黒');
check({brand:'テスト',item:'コート',title_keywords:['チェック','ノバチェック','２ＷＡＹ','2way']},
  '✨ノバチェック✨ テスト コート ２ＷＡＹ','テスト コート ノバチェック ２ＷＡＹ');
check({brand:'SAMPLE',item:'AB-10 1.5L',title_keywords:['AB-1','1.5L','15L','M','ＡＢ-１０']},
  'SAMPLE AB-10 1.5L AB-1 15L M');
check({brand:'サンプル',item:'ジャケット　黒 ジャケット',title_keywords:['黒 Ｌ','L','フード付き','フード付き 黒']},
  'サンプル ジャケット 黒 Ｌ フード付き');
check({brand:'サンプル',item:'トレンチコート',title_keywords:['コート','トレンチコート ベルト付き']},
  'サンプル トレンチコート ベルト付き');
check({brand:'テスト',item:'バッグ',condition:'美品',title_keywords:['美品','美品 黒','黒']},
  '✨美品✨ テスト バッグ 黒','テスト バッグ 黒');
check({brand:'サンプル',item:'サンプル ロングダウンジャケット ロングダウンジャケット',title_keywords:['ネイビー','XL']},
  'サンプル ロングダウンジャケット ネイビー XL');
assert.equal(h.normalizeMercariTitleEditingValue_('手動 手動', {finalize:true}), '手動 手動');
console.log('PASS generated title and description name duplicates, protected brand, models, size, draft checks and manual input');

check({item:'木製チェア 2脚セット',condition:'傷があります。',title_keywords:['美品','2脚セット']},
  '✨2脚セット✨ 木製チェア','木製チェア 2脚セット');
check({item:'カシミヤコート',brand:'無印良品',condition:'目立った傷や汚れのない美品です。'},
  '✨美品✨ 無印良品 カシミヤコート','無印良品 カシミヤコート');
check({item:'バッグ',brand:'テスト',mercari_condition:'未使用に近い',title_keywords:['未使用級','✨美品✨']},
  '✨未使用級✨ テスト バッグ','テスト バッグ');
check({item:'ガラス皿',brand:'---',condition:'状態は写真をご確認ください。'},
  'ガラス皿','ガラス皿');
check({item:'ガラス皿',title_keywords:['即購入OK','✨即購入OK✨','即購入OKです！']},'ガラス皿');
const full='あ'.repeat(40);
assert.equal(h.buildMercariTitle({item:full}),full);
assert.equal(h.buildMercariTitle({item:'即購入OK'}),'');
const base = {brand:'バーバリー',item:'チェック柄 スニーカー',title_keywords:['✨美品✨','未使用級','チェック柄']};
for(const info of [
  {condition:'目立つ汚れがあります。'}, {condition:'美品とは言えません。'}, {condition:'未使用級ではないです。'},
  {mercari_condition:'やや傷や汚れあり'}, {voiceCaution:true}, {condition:'気に入ってくださる方にお譲りできれば嬉しいです。'},
  {condition:'美品',other_review:{choices:['missing']}},
]) check({...base,...info},'✨ノバチェック✨ バーバリー スニーカー','バーバリー ノバチェック スニーカー');
const longItem='カメラ 長いシリーズ名のテスト用コンパクトデジタルカメラ ABC-12345';
const longTitle=h.buildMercariTitle({brand:'テスト',item:longItem,mercari_condition:'未使用に近い'});
assert.match(longTitle,/^✨未使用級✨ テスト カメラ ABC-12345$/);
assert.ok(Array.from(longTitle).length<=40);
assert.equal(h.buildMercariTitle({}),'');
console.log('PASS highlight, condition priority, model, negative evidence and no repeat');

const pair={item:'ダイニングチェア',title_keywords:['2脚','ハイバック'],photo_notes:['同形の椅子２脚、曲線脚']};
check(pair,'✨2脚セット✨ ダイニングチェア ハイバック','ダイニングチェア 2脚セット ハイバック');
check({...pair,item:'ダイニングチェア２脚',title_keywords:['2脚セット','2脚','✨ハイバック✨']},
  '✨2脚セット✨ ダイニングチェア ハイバック','ダイニングチェア 2脚セット ハイバック');
check({...pair,condition:'美品です。'},'✨美品✨ ダイニングチェア 2脚セット ハイバック','ダイニングチェア 2脚セット ハイバック');
for (const note of ['椅子12脚','2脚用カバー','脚数不明','椅子2脚のうち1脚のみ']) {
  assert.doesNotMatch(h.buildMercariTitle({...pair,photo_notes:[note]}),/2脚セット/);
}
check({item:'スキーブーツ X-DEM 50 A',brand:'テスト社',title_keywords:['4バックル','4バックル']},
  '✨4バックル✨ テスト社 スキーブーツ X-DEM 50 A','テスト社 スキーブーツ X-DEM 50 A 4バックル');
const handle = {item:'ステッパー',brand:'テスト',title_keywords:['ハンドル付き','ハンドル付']};
check(handle,'✨ハンドル付き✨ テスト ステッパー','テスト ステッパー ハンドル付き');
const withStand = {...handle,title_keywords:['ハンドル付き台座','液晶表示部'],
  research:{pictured_accessories:['ハンドル付き台座']},photo_notes:['ハンドル付き台座・説明書あり']};
check(withStand,'✨ハンドル付き✨ テスト ステッパー 液晶表示部','テスト ステッパー ハンドル付き 液晶表示部');
for (const data of [{...withStand,photo_notes:['ハンドル付き台座の有無不明']},
                    {...withStand,other_review:{extras:'本体のみ'}},{...withStand,photo_count:2}]) {
  assert.doesNotMatch(h.buildMercariTitle(data),/ハンドル/);
}
assert.match(h.buildMercariTitle({item:'ハンドル付き台座',brand:'テスト'}),/ハンドル付き台座/);
for(const extras of ['本体のみ','ハンドルは欠品','ハンドルなし']) {
  assert.doesNotMatch(h.buildMercariTitle({...handle,other_review:{extras}}),/ハンドル/);
}
console.log('PASS confirmed chair counts, distinctive features, seller override, priority and title-to-name checks');

// A selling point may be emphasized. The brand belongs in the ordinary name.
const bag={brand:'例示社',brand_en:'EXAMPLE',item:'ショルダーバッグ',
  title_keywords:['✨例示社✨','EXAMPLE','ダブルファスナー','サイドポケット','長さ調節ベルト']};
check(bag,'✨ダブルファスナー✨ 例示社 ショルダーバッグ サイドポケット 長さ調節ベルト',
  '例示社 EXAMPLE ショルダーバッグ ダブルファスナー サイドポケット 長さ調節ベルト');
const plain={brand:'例示社',item:'バッグ',title_keywords:['✨例示社✨','希少','新品','美品']};
check(plain,'例示社 バッグ');
check({...plain,brand:'---',brand_en:'EXAMPLE',title_keywords:['✨EXAMPLE✨']},'EXAMPLE バッグ');
check({...plain,condition:'美品です。'},'✨美品✨ 例示社 バッグ','例示社 バッグ');
check({...plain,mercari_condition:'新品、未使用',condition:'新品未使用です。'},'✨未使用✨ 例示社 バッグ','例示社 バッグ');
for(const condition of ['一度使用しました。','付属品のみ未使用です。','新品かどうか不明です。']) {
  check({...plain,mercari_condition:'新品、未使用',condition},'例示社 バッグ');
}
check({...bag,condition:'ダブルファスナーではありません。サイドポケットなし。'},
  '✨長さ調節ベルト✨ 例示社 ショルダーバッグ','例示社 EXAMPLE ショルダーバッグ 長さ調節ベルト');
check({brand:'ペア',item:'バッグ',title_keywords:['ペア']},'ペア バッグ');
check({brand:'例示社',brand_en:'２ＷＡＹ',item:'バッグ',title_keywords:['2way']},'例示社 バッグ','例示社 ２ＷＡＹ バッグ');
const url='https://example.invalid/bag';
const research={status:'verified',manufacturer:'例示社',model:'AB-20',sources:[{url}],
  features:[{text:'希少なモデルです。',source_url:url}]};
check({...plain,research},'✨希少✨ 例示社 バッグ','例示社 バッグ AB-20');
for(const text of ['希少なモデルではありません。','希少な素材を使用。','限定色です。']) {
  check({...plain,research:{...research,features:[{text,source_url:url}]}},'例示社 バッグ','例示社 バッグ AB-20');
}
check({...plain,research:{...research,sources:[]}},'例示社 バッグ');
assert.equal(h.normalizeMercariTitleEditingValue_('✨例示社✨ 手入力',{finalize:true}),'✨例示社✨ 手入力');
console.log('PASS generated selling points, brand placement, verified rarity, condition evidence and editable titles');
