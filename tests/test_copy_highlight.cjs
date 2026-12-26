'use strict';
// Synthetic photos and made-up names only. Review field overrides win over guesses.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const c=vm.createContext({console,URL,__MERCARI_TEST__:true,document:{getElementById:()=>null}});
vm.runInContext(['catalog-data.js','prep-voice.js','app.js'].map(p=>fs.readFileSync(p,'utf8')).join('\n'),c);
const title=x=>c.buildMercariTitle(c.MercariPrepVoice.apply(c.sanitizeAiDataForSeason(x,'other'),{},'other'));
const product={brand:'サンプル社',item:'運動器具 ステッパー',title_keywords:['液晶表示'],condition:'グリップに大きな傷みはありません。',
  research:{status:'needs_review',pictured_accessories:['ハンドル付き台座','取扱説明書']},
  photo_notes:['赤いフレーム／ハンドル付き台座・取扱説明書あり／要確認：型番は不明']};
assert.equal(title(product),'✨ハンドル付き✨ サンプル社 運動器具 ステッパー 液晶表示');
for (const variant of ['ハンドル付き台座','ハンドル付台座','ハンドル付き','ハンドル付']) {
  const t=title({...product,title_keywords:['液晶表示',variant]});
  assert.match(t,/^✨ハンドル付き✨/);
  assert.equal(t.match(/ハンドル/g).length,1);
  assert.ok(!t.includes('台座'));
  assert.ok(Array.from(t).length<=40);
}
for (const bad of ['台座にハンドルが付くか不明','ハンドル付き台座は別売','説明書の図にハンドル付き台座あり','箱にハンドル付き台座の写真','ハンドル付き台座用のネジ']) {
  assert.doesNotMatch(title({...product,photo_notes:[bad]}),/ハンドル/);
}
for (const extras of ['本体のみ','ハンドルなし','ハンドルは別売','取扱説明書のみ']) {
  assert.doesNotMatch(c.buildMercariTitle({...product,other_review:{extras}}),/ハンドル/);
}
assert.doesNotMatch(title({...product,item:'ステッパー用 ハンドル付き台座'}),/^✨ハンドル付き✨/);
assert.doesNotMatch(title({...product,photo_count:3}),/ハンドル/);
assert.match(title({...product,condition:'全体的に綺麗な状態です。'}),/^✨美品✨/);
const ski={brand:'サンプル社',item:'スキーブーツ AB-101',title_keywords:['ストラップ'],photo_notes:['全体 4バックルとベルト']};
assert.match(title(ski),/^✨4バックル✨.*AB-101/);
for(const more of ['3バックル','4バックルのうち1つ破損','4バックルか不明','4バックル仕様の印刷']) {
 assert.doesNotMatch(title({...ski,photo_notes:[ski.photo_notes[0],more]}),/バックル/);
}
assert.doesNotMatch(title({...ski,item:'スキーブーツ用ケース'}),/バックル/);
assert.match(title({...product,research:{},photo_notes:['正面'],title_keywords:['折りたたみ','液晶表示']}),/^✨折りたたみ✨/);
console.log('PASS evidence-based title highlights, consented contents, condition priority and variant exclusions');
