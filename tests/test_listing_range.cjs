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

// Start with an isolated form, render each synthetic response with the real
// phone formatter and stop at a mismatch or once every case has passed.
let count = 0;
function render(item, details={}, seller={}, gender='other') {
  const ai = h.sanitizeAiDataForSeason({
    item, brand:'試験社', title_keywords:[], tag_size:'---', photo_count:2,
    photo_notes:['正面の写真。','背面の写真。'], condition:'目立つ傷はありません。', ...details
  }, gender);
  const state=ctx.MercariPrepVoice.apply(ai,seller,gender);
  const title=fields['title-text'].value=h.buildMercariTitle(state);
  const body=fields['result-text'].value=h.buildDescription(state,'',title,gender);
  assert.ok(title && [...title].length<=40 && [...body].length<=1000, item);
  assert.equal((body.match(/【状態】/g)||[]).length,1,item);
  assert.equal(body.includes('✅プチプチ'),gender==='other',item);
  count++;
  return {title,body,all:title+'\n'+body};
}

for (const [machine,part] of [
  ['電子ピアノ スタンド・椅子付き','電子ピアノ用椅子'],
  ['電動ドリル ビット付き','電動ドリル用ビットセット'],
  ['充電式掃除機 ケース付き','充電式掃除機用ケース'],
  ['ワイヤレスイヤホン用充電ケース','イヤホン用イヤーピース'],
  ['カメラ 三脚・ストラップ付き','カメラ入門書'],
  ['電動アシスト自転車','電動アシスト自転車 交換用タイヤ'],
  ['テレビ 壁掛け金具付き','テレビ用壁掛け金具'],
  ['電気ホットサンドメーカー','直火式ホットサンドメーカー'],
  ['カメラ用電動雲台','撮影用ライトスタンド'],
  ['デジタルマルチテスタ','デジタルマルチメーター用テストリード'],
  ['電子辞書','電子辞書用タッチペン替芯'],
  ['炊飯器','炊飯器用内ぶた'],
  ['シンセサイザー','シンセサイザー用譜面台'],
  ['フロアライト','照明用シェード'],
  ['カーナビ','カーナビ用取付キット'],
  ['VRヘッドセット','ワイヤレスマウスパッド'],
  ['電気圧力鍋','電子レンジ対応弁当箱'],
  ['Nintendo Switch 本体 ソフト2本付き','Nintendo Switch用ソフト AB-730'],
  ['NintendoSwitch 本体','Ｎｉｎｔｅｎｄｏ　Ｓｗｉｔｃｈ用ソフト レースゲーム'],
  ['PlayStation 5 本体 ゲームソフト付き','PlayStation 5 専用ソフト 通常版'],
  ['携帯ゲーム機 本体','ゲーム機用ソフト パズル'],
  ['ゲーム機 本体 ゲームソフト3本付き','Nintendo Switch ゲームソフト 2本セット'],
  ['Nintendo Switch用コントローラー','Nintendo Switch 2 ソフト 初回版'],
]) {
  assert.doesNotMatch(render(part).body,/【動作確認】|動作確認済/,part);
  assert.match(render(machine).body,/【動作確認】\n動作確認済です。/,machine);
  assert.doesNotMatch(render(machine,{}, {operation:'通電のみ'}).body,/動作確認済/,machine);
}
const voice=sentence=>ctx.MercariPrepVoice.parse(sentence,ctx.getMeasurementDict('other'));
const positive=/動作良好|動作確認済|完動品|✨美品✨|まだまだ十分/;
for (const [item,fault] of [
  ['ヘッドフォン','片耳しか聞こえません'],['扇風機','弱のみ動作します'],
  ['イヤホン','右だけ聞こえます'],['カメラ','シャッターが切れません'],
  ['カメラ','レンズが出てきません'],['腕時計','時刻がずれます'],
  ['掃除機','電源がたまに落ちます'],['コピー機 プリンター','印刷がかすれます'],
  ['電気圧力鍋','蓋が閉まりません'],['スピーカー','Bluetoothにつながりません'],
  ['洗濯機','水漏れはありませんが途中で止まります'],['テレビ','画面に縦線が出ます'],
]) {
  for (const [input,memo] of [
    [{condition:fault+'。'},{operation:'完動品です。'}], [{},{condition:fault,operation:'動作確認済み'}],
    [{},voice(fault)], [{},{operation:fault}]
  ]) {
    const r=render(item,input,memo);
    assert.ok(r.body.includes(fault),fault);
    assert.doesNotMatch(r.all,positive,fault);
  }
  const inspection=render(item,{}, {condition:'側面に大きな傷があります。'+fault+'。'});
  assert.ok(inspection.body.includes('側面に大きな傷があります。'),fault);
  assert.ok(inspection.body.includes('【動作確認】\n'+fault+'。'),fault);
  assert.equal(inspection.body.split(fault).length,2,fault);
  assert.doesNotMatch(inspection.body,/動作未確認|動作確認済/,fault);
  const caution=render(item,{}, {condition:'札に'+fault+'と記載されています。'});
  assert.ok(caution.body.includes('札に'+fault+'と記載されています。'),fault);
  assert.match(caution.body,/【動作確認】\n動作未確認です。/,fault);
  const unchecked=render(item,{}, {condition:fault, operation:'動作未確認'});
  assert.match(unchecked.body,/【動作確認】\n動作未確認です。/,fault);
  const label=render(item,{photo_notes:['裏面', '札に'+fault+'と記載。']},{operation:'動作確認済み'});
  assert.doesNotMatch(label.all,positive,fault);
}
for (const negative of ['故障や異音はありません','電源が入らないことはありません','予備の電池は未開封です']) {
  assert.match(render('ラジオ',{condition:negative}).body,/動作確認済です。/,negative);
}
for (const note of ['購入時のシュリンクのままです','本体は未開梱です','封を開けていません','電源を入れるところまで確認','音出しのみ確認','動作を確認できる環境がありません']) {
  assert.doesNotMatch(render('ラジオ',{condition:note}).all,/動作確認済/,note);
}
assert.match(render('ラジオ',{condition:'動作未確認です。'},{operation:'動作確認済み'}).body,/動作確認済/);
assert.doesNotMatch(render('【新品未開封】電子辞書').body,/動作確認済/);
for (const part of ['電源コード','取扱説明書','ストラップ','バッテリー','レンズキャップ','収納袋']) {
  const details={title_keywords:[part+'付き'],visual_intro:part+'が付属します。側面にボタンがあります。',
    research:{pictured_accessories:[part]},photo_notes:[part+'が写っています。','正面']};
  const miss=part+'は付属しません。';
  for (const memo of [{condition:miss},{accessories:miss},{accessories:'本体のみです。'}]) {
    const r=render('カメラ',details,memo);
    assert.ok(!r.all.includes(part+'付き')&&!r.body.includes(part+'が付属')&&!r.body.includes('・'+part+'\n'),part);
    assert.match(r.body,/ボタン/);
    assert.match(r.body,/付属しません|本体のみ/);
  }
  const r=render('カメラ',{...details,condition:miss+'背面に傷があります。'},{accessories:part+'付き'});
  assert.ok(r.body.includes(part)&&r.body.includes('背面に傷')&&!r.body.includes(miss));
}
for(const [item,tag,obs] of [
  ['スニーカー','2足セット','左右で1足です。'],['グラス','ペアグラス','1個のみです。'],
  ['ショルダーバッグ','A4収納可能','A4は入りません。'],['腕時計','防水','防水かは未確認です。'],
  ['ベビーカー','両対面式','背面式のみです。'],['キャリーケース','機内持ち込み可','機内持ち込みはできません。']
]) {
  const r=render(item,{title_keywords:[tag],photo_notes:[obs,'全体']});
  assert.ok(!r.all.includes(tag),tag);
}
assert.match(render('チェア',{title_keywords:['2脚セット'],photo_notes:['2脚のうち1脚だけ傷があります。','裏面']}).all,/2脚セット/);
assert.match(render('バッグ',{title_keywords:['A4収納可能'],photo_notes:['A4が入りますが製造年は不明です。','裏面']}).all,/A4収納可能/);
const chair=render('本革 チェア',{material:'合成皮革',title_keywords:['本革'],visual_intro:'本革製です。縁にステッチがあります。'});
assert.doesNotMatch(chair.all,/本革/);
assert.match(chair.body,/ステッチ/);
for (const group of ['men','women']) {
  const coat=render('綿麻混 ジャケット',{material:'麻55% レーヨン45%',title_keywords:['綿麻混'],appeal:'背中にスリットが入っています。'}, {}, group);
  assert.doesNotMatch(coat.all,/綿麻混/);
  assert.match(coat.body,/スリット/);
}
for(const observation of ['持ち手2つに傷があります','背面に横一列の傷があります','右横2センチの傷があります','裾二重のステッチに汚れがあります']) {
  const heard=voice(observation);
  assert.equal(heard.measurementText,'');
  assert.equal(heard.condition,observation);
}
assert.equal(voice('縦20横30高さ40').measurementText,'縦20 横30 高さ40');
assert.equal(ctx.MercariPrepVoice.parse('一度起動した後で止まります',[]).measurementText,'');
console.log('PASS',count,'synthetic listings and voice dimension boundaries');
