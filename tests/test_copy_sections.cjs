'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ctx = vm.createContext({console, URL, __MERCARI_TEST__:true,
  localStorage:{getItem:()=>null}, document:{getElementById:()=>null}});
vm.runInContext(['catalog-data.js','prep-voice.js','app.js']
  .map(file=>fs.readFileSync(file,'utf8')).join('\n'),ctx);
const h = ctx.MercariAppTestHooks;
const photo = '全体／ハンドル付き台座・取扱説明書の現物あり／要確認：品番不明';
const sample = {item:'運動用ステッパー', condition:'台座に擦れがあります。動作は未確認です。',
  photo_count:1, photo_notes:[photo], research:{pictured_accessories:['ハンドル付き台座','取扱説明書','説明書']}};
function copy(fields={},seller={}) {
  const raw=h.sanitizeAiDataForSeason({...sample,...fields},'other');
  const data=ctx.MercariPrepVoice.apply(raw,seller,'other');
  const text=h.buildDescription(data,'',h.buildMercariTitle(data),'other');
  assert.equal(h.buildDraftPayload_({description:text,photos:[]}).description,text);
  return text;
}
const section=(text,name)=>text.split('【'+name+'】\n')[1]?.split('\n\n')[0] || '';
const accessories=(note,extra={})=>section(copy({photo_notes:[note],...extra}),'付属品');
const list='・ハンドル付き台座\n・取扱説明書';
assert.equal(accessories(photo),list);
assert.equal(accessories('ハンドル付き台座と説明書の実物を確認'),list);
assert.equal(accessories('取扱説明書の現物が写っています。ハンドル付き台座が見える'),list);
assert.equal(accessories('台座／取扱説明書の現品あり'),'・取扱説明書');
assert.equal(accessories(photo,{photo_count:2}),'');
for(const note of ['外箱の印刷にハンドル付き台座・説明書の現物あり','説明書にハンドル付き台座のイラスト',
  'ハンドル付き台座・取扱説明書の写真を掲載','取扱説明書の現物は不明','ハンドル付き台座・説明書の現物なし',
  'ハンドル付き台座・説明書の実物は未確認','説明書の現物らしきもの','説明書の現物はありません',
  '本体のみ。ハンドル付き台座・説明書の現物あり','ハンドル付き台座・取扱説明書の現物あり。付属品はありません']) {
  assert.equal(accessories(note),'',note);
}
assert.equal(section(copy({},{accessories:'本体のみ'}),'付属品'),'・本体のみ');
assert.equal(section(copy({},{accessories:'説明書なし'}),'付属品'),'・説明書なし');
for(const status of ['動作は未確認です。','動作の確認は行っていません。','動作確認をしていません。',
    '動作確認は未実施です。','動作については未確認です。','動作未確認です。',
    '動作の確認は未実施です。','作動テストは行っていません。','動作は確認していません。']) {
  const text=copy({condition:'側面に傷があります。'+status});
  assert.equal(section(text,'状態'),'側面に傷があります。',status);
  assert.equal(section(text,'動作確認'),'動作未確認です。',status);
}
const updated=copy({},{operation:'動作確認済み'});
assert.equal(section(updated,'動作確認'),'動作確認済みです。');
assert.doesNotMatch(updated,/未確認/);
const duplicate = copy({condition:'液晶が映りません。'},{operation:'液晶が映りません。'});
assert.equal(duplicate.split('液晶が映りません。').length,2);
assert.equal(section(duplicate,'動作確認'),'液晶が映りません。');
assert.equal(section(copy({condition:'動作は画像から判断できません。'},{operation:'通電のみ'}),'動作確認'),'通電のみ確認しました。');
for (const note of ['液晶は未確認です。','通電のみ確認。','動作が不安定です。','電源が入りません。']) {
  const text=copy({condition:note+'動作は未確認です。'});
  assert.equal(section(text,'状態'),note);
  assert.equal(section(text,'動作確認'),'動作未確認です。');
}
assert.equal(section(copy({condition:'目立つ傷はありません。動作確認済みです。'},{operation:'通電のみ'}),'動作確認'),'通電のみ確認しました。');
assert.equal(section(copy({condition:'動作は未確認ですが、左側に欠けがあります。'}),'状態'),'左側に欠けがあります。');
assert.equal(section(copy({condition:'右側に欠けがありますが、動作は未確認です。'}),'状態'),'右側に欠けがあります。');
assert.equal(section(copy({condition:'動作は未確認です。'},{operation:'動作確認は不要です。'}),'動作確認'),'');
assert.doesNotMatch(copy({item:'スニーカー'}),/【動作確認】|動作は未確認/);
console.log('PASS pictured accessory evidence and separate operation status retained once');
