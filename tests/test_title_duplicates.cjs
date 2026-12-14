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
function check(data, expected, product = expected) {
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
  'テスト コート ノバチェック ２ＷＡＹ');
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
