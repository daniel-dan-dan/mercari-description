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

// Assert the text actually shown on the phone, including partial verification.
const intro = (...args) => render(...args).copy.split('【商品名】')[0];
const url = 'https://maker.example.invalid/model';
const verified = (...lines) => ({status:'verified',manufacturer:'サンプル',model:'AB-501',
  sources:[{url}],features:lines.map(text=>({source_url:url,text})),standard_accessories:[]});
let count = 0;
const cases = [];
function check(name, test) {
  count++;
  try { test(); }
  catch (error) { cases.push(name); console.error(name, error.message.split('\n')[0]); }
}
// Do not inherit an operation assertion from a compatible appliance.
for (const noun of ['撮影用照明スタンド','ランタンスタンド','カメラ用三脚','スピーカー用壁掛け金具',
  'カメラ用レンズキャップ','時計用工具','腕時計用交換ベルト','掃除機用交換ブラシ','テレビ台',
  '炊飯器用内釜','電気ケトル用ふた','コーヒーメーカー用交換部品','シェーバー用替刃',
  'プリンター用インク','インパクトドライバー用ビット','スマートフォン用ホルダー','電動歯ブラシ用替えブラシ',
  'キャリーバッグ','ダイニングチェア','ギターケース','シルバーカー','ガラス食器','キッチンラック',
  '卓上ランプ用シェード','ヘッドホンスタンド','スマートフォン用保護ガラス','テニスラケット',
  'インテリアポスター','ベビーカー','アウトドアワゴン','スキー板','スニーカー','ネクタイ','コットンシャツ']) {
  check('部品と手動品 '+noun,()=>assert.doesNotMatch(render(noun).copy,/動作確認済|【動作確認】/));
}
for (const noun of ['デジタルカメラ バッグ付き','スピーカー スタンド付き','コーヒーメーカー 交換用フィルター付き',
  'テレビ スタンド付き','プリンター インク付き','照明器具 ペンダントライト','扇風機','ゲーム機','掃除機',
  '電動昇降スタンド','カメラ用電動雲台','時計','電動ドリル','ドライヤー']) {
  check('本体と付帯品 '+noun,()=>{
    assert.match(render(noun).copy,/【動作確認】\n動作確認済です。/);
    assert.match(render(noun,{}, {operation:'動作未確認です。'}).copy,/動作未確認/);
    assert.doesNotMatch(render(noun,{}, {operation:'通電のみ確認しています。'}).copy,/動作確認済/);
  });
}
for (const noun of ['撮影用スタンド','センチュリースタンド','カメラ用三脚','キャリーケース','アームチェア','ベビーカー']) {
  check('実測を使う '+noun,()=>{
    assert.match(render(noun,{}, {}, {other_width:'41.5'}).copy,/【サイズ】[^【]*41\.5cm/);
    assert.doesNotMatch(render(noun).copy,/【サイズ】/);
  });
}
check('色と収納家具を区別',()=>{
  assert.equal(ctx.otherItemProfile_({item:'イヤホン ブラック'}).measured,false);
  assert.equal(ctx.otherItemProfile_({item:'ブラック メタルラック'}).measured,true);
});
for(const [name,first,word,note,match] of [
  ['撮影用スタンド','脚が三方向に広がります。','固定ノブ','支柱に固定ノブがあります。',/支柱.*ノブ/],
  ['キャリーケース','側面にはベルトがあります。','持ち手','上部に持ち手があります。',/上.*持ち手/],
  ['アームチェア','脚は先に向かって細くなっています。','肘掛け','背もたれから肘掛けまで一続きです。',/背もたれ.*肘掛け/],
  ['ペンダントライト','コードは黒です。','木目調','シェードの上部に木目調の縁取りがあります。',/上.*木目調/],
  ['ベビーカー','前の車輪はダブルです。','小窓','幌に小窓があります。',/幌.*小窓/],
  ['ペアグラス','底が丸い形です。','金色のライン','飲み口に金色のラインがあります。',/飲み口.*金色/],
  ['デジタルカメラ','本体は黒です。','ダイヤル','本体上部にダイヤルがあります。',/上.*ダイヤル/],
  ['トートバッグ','開口部にファスナーがあります。','両サイドポケット','両サイドにポケットがあります。',/両サイド.*ポケット/],
]) check('観察と見出しの両方が必要 '+name,()=>{
  const props={visual_intro:first,photo_notes:[note],title_keywords:[word]};
  const value=patch=>intro(name,{...props,...patch});
  assert.match(value({}),match);
  for (const skip of [{title_keywords:[]},{photo_count:2},{photo_notes:[note+' 別商品です。']},
    {photo_notes:['外箱に'+note]},{photo_notes:['要確認 '+note]},{photo_notes:[note.replace('。','か不明。')]},
    {photo_notes:[note,word+'は破損しています。']},{modelEdited:true}]) {
    assert.doesNotMatch(value(skip),match);
  }
});
for(const [name,source,rewrite,bad] of [
  ['椅子','座面はレザー調です。','座面はレザーです。',/レザーです/],
  ['フォトフレーム','枠は金属調です。','枠は金属です。',/金属です/],
  ['キャリーケース','上部に持ち手があります。','上部に持ち手があり、機内に持ち込めます。',/機内/],
  ['キャリーケース','横にステップがあります。','横にステップがあり、子どもを乗せられます。',/乗せ/],
  ['ガラス食器','底に模様があります。','底に模様があり、食洗機が使えます。',/食洗機/],
  ['トートバッグ','内側にポケットがあります。','外側にポケットがあります。',/外側/],
  ['撮影用スタンド','支柱にはノブがあります。','アルミ製の支柱にはノブがあります。',/アルミ/]
]) check('推敲で付け加えない '+name+bad,()=>{
  const result=intro(name,{visual_intro:source,reviewed_intro:rewrite});
  assert.doesNotMatch(result,bad);
  assert.ok(result.includes(source));
});
for (const [item,material,keep,reject] of [
  ['ウールコート','表地：ポリエステル100%','コート','ウール'],
  ['カシミヤニット','本体 綿100%','ニット','カシミヤ'],
  ['シルクブラウス','表地 綿100% 裏地 絹100%','ブラウス','シルク'],
  ['コットンシャツ','ポリエステル100%','シャツ','コットン'],
  ['ナイロンジャケット','綿100%','ジャケット','ナイロン'],
  ['リネン混ワンピース','綿60% ポリエステル40%','ワンピース','リネン'],
  ['カシミヤ混ニット','毛70% アクリル30%','ニット','カシミヤ'],
]) for (const gender of ['men','women']) check('混率の照合 '+gender+item,()=>{
  const data=h.sanitizeAiDataForSeason({item,material,brand:'サンプル',tag_size:'M',
    title_keywords:[reject],appeal:reject+'素材です。袖口に細いラインが入っています。'},gender);
  assert.ok(data.item.includes(keep));
  assert.ok(![data.item,data.appeal,...data.title_keywords,h.buildMercariTitle(data)].join(' ').includes(reject));
  assert.match(data.appeal,/袖口/);
  assert.equal(data.material,material);
});
for (const [item,material,keep] of [['ウールコート','表地 毛100%','ウール'],['ウール調コート','ポリエステル100%','ウール調'],
  ['シルクブラウス','絹100%','シルク'],['リネンシャツ','麻100%','リネン'],['中綿ジャケット','ポリエステル100%','中綿'],
  ['ナイロンジャケット','素材不明','ナイロン'],['綿混シャツ','綿60% ポリエステル40%','綿混'],
  ['カシミヤ混ニット','毛70% カシミヤ30%','カシミヤ混']]) {
  check('正しい素材表記を残す '+item,()=>assert.ok(h.sanitizeAiDataForSeason({item,material},'men').item.includes(keep)));
}
check('使い方が部位の一覧に変わらない',()=>{
  for (const [item,visual_intro,reviewed_intro,kept] of [
     ['照明スタンド','支柱を伸ばして高さを調節し、横のノブで固定します。','支柱の上部には丸いノブがあります。',/高さを調節/],
     ['デスクチェア','座面の高さを調節できます。','座面の下にはレバーがあります。',/高さを調節/],
     ['ミニバッグ','両側からファスナーを開けられます。','ファスナーは銀色です。',/両側から/],
     ['卓上ライト','つまみを回して明るさを変えられます。','土台には丸いつまみが付いています。',/明るさ/]
  ]) assert.match(intro(item,{visual_intro,reviewed_intro}),kept);
  const kept=intro('ライトスタンド',{visual_intro:'支柱の高さが調整できます。',reviewed_intro:'高さは横のノブで調節できます。',photo_notes:['支柱には調節ノブ']});
  assert.match(kept,/横のノブ/);
});
check('単なる形容を使い方の後に重ねない',()=>{
  const text=intro('折り畳みテーブル',{visual_intro:'足元の脚は外側へ広がり、ゆるやかに曲がった形が目を引きます。'});
  assert.doesNotMatch(text,/足元の脚|形が目を引/);
  assert.match(text,/脚は外側へ広がり、ゆるやかに/);
});
check('強みを出す時も写真で照合し、品名からは切り出さない',()=>{
  const carry=props=>render('旅行用キャリーケース',{condition:'底に小さな傷があります。',title_keywords:['L字型'],photo_notes:['L字型の本体'],...props}).title;
  assert.match(carry({}),/^✨L字型✨/);
  assert.equal(carry({}).split('L字型').length,2);
  for(const note of ['説明書にL字型の図','L字型か不明','長方形の本体','L字型ではありません','別商品のL字型のパーツ']) {
    assert.doesNotMatch(carry({photo_notes:[note]}),/L字型/);
  }
  assert.doesNotMatch(carry({photo_count:2}),/L字型/);
  assert.doesNotMatch(carry({modelEdited:true}),/✨L字型/);
  assert.doesNotMatch(carry({brand:'L字型'}),/✨L字型/);
});
check('手動で残した注意点を推敲で消さない',()=>{
  const text=render('テーブルライト',{visual_intro:'支柱にノブがあります。',condition:'土台にひびがあります。'},{operation:'点灯しません。'}).copy;
  assert.match(text,/ひび/);assert.match(text,/点灯しません/);assert.doesNotMatch(text,/動作確認済/);
});
check('肘掛けの形と否定を分けて判断',()=>{
  const seat=note=>render('椅子',{title_keywords:['肘掛け付き'],photo_notes:[note],condition:'角に傷があります。'}).title;
  assert.match(seat('背もたれと左右の肘掛けが一続き'),/^✨肘掛け付き✨/);
  for(const bad of ['肘掛けなし','肘掛けは別売です','肘掛けは未確認','取り外した肘掛けが背景に写る']) {
    assert.doesNotMatch(seat(bad),/肘掛け/);
  }
});
check('品名だけの短い一文が続かない',()=>{
  const simple=(name,text)=>intro(name,{brand:'---',visual_intro:text,photo_notes:[text]});
  assert.match(simple('キャリーバッグ','上部に段差があるL字型です。側面にはベルトがあります。'),/上部に段差があるL字型のキャリーバッグです。/);
  assert.match(simple('ダイニングチェア','丸い背もたれが、左右の肘掛けにつながっています。座面は手前も丸くなっています。'),/背もたれが左右の肘掛けにつながったダイニングチェアです。/);
  assert.doesNotMatch(simple('ワゴン','別売りの棚はL字型です。'),/L字型のワゴン/);
});
for (const gender of ['men','women']) {
  for (const [material,item] of [['デニム','パンツ'],['ツイード','ジャケット'],['コーデュロイ','スカート'],['チェック柄','シャツ'],['ストライプ','シャツ']]) {
    check('提案を商品名に混ぜない '+gender+material,()=>{
      const data=h.sanitizeAiDataForSeason({item:'ハイネックニット',title_keywords:['長袖'],material:'---',tag_size:'---',
        appeal:'襟と袖口はリブ編みです。'+material+'の'+item+'にも合わせやすいです。'},gender);
      const title=h.buildMercariTitle(data);
      const body=h.buildDescription(data,'',title,gender);
      assert.ok(!title.includes(material));
      assert.ok(!ctx.productNameSection_(body).includes(material));
      assert.match(body,/リブ編み/);
      assert.doesNotMatch(body,/【サイズ】|【素材】|【カラー】|---|平置き採寸/);
      assert.ok(h.buildMercariTitle({...data,item:material+item}).includes(material));
    });
  }
}
check('表示済みと未測定の区別',()=>{
  const shirt={brand:'サンプル',item:'シャツ',material:'綿100%',tag_size:'M',color:'白'};
  const text=h.buildDescription(shirt,'','シャツ','men');
  assert.match(text,/【サイズ】M\n\n【カラー】白\n\n【素材】綿100%/);
  assert.doesNotMatch(text,/平置き採寸|多少の誤差/);
  const measured=h.buildDescription(shirt,'身幅：50cm','シャツ','men');
  assert.match(measured,/【サイズ】M（平置き採寸）\n身幅：50cm\n※多少の誤差/);
});
check('採寸追加・変更・削除、手書きの保護と旧版復元',()=>{
  const base={brand:'テスト',item:'セーター',tag_size:'---',material:'---',color:'---'};
  const title=h.buildMercariTitle(base);
  const data={...base,generatedName:ctx.buildDescriptionProductName(base,title),generatedSizeBlock:'',
    measurements:{category:'tops',values:{}}};
  const field={value:h.buildDescription(base,'',title,'men')};
  const before=field.value;
  const sync=chest=>ctx.syncApparelMeasurements_(data,field,{category:'tops',values:{chest}});
  sync('44');assert.match(field.value,/【サイズ】（平置き採寸）\n身幅：44cm/);
  sync('48');assert.match(field.value,/身幅：48cm/);assert.doesNotMatch(field.value,/44cm/);
  sync('');assert.equal(field.value,before);
  sync('53');field.value=field.value.replace('53cm','53cm（実測）');const manual=field.value;
  sync('57');assert.equal(field.value,manual);
  field.value=before.replace('【状態】','【サイズ】手書きの追記\n\n【状態】');const hand=field.value;
  data.generatedSizeBlock='';sync('58');assert.equal(field.value,hand);
  delete data.generatedSizeBlock;data.measurements={category:'tops',values:{}};
  field.value=before.replace('【状態】','【サイズ】（平置き採寸）\n\n【状態】');
  sync('45');assert.match(field.value,/身幅：45cm/);
  assert.equal(field.value.split('【サイズ】').length,2);
});
check('傷がないことと、部品がないことを区別',()=>{
  const chair=condition=>render('リビングチェア',{title_keywords:['肘掛け付き'],photo_notes:['両側に肘掛けが付いています。'],condition}).title;
  assert.match(chair('肘掛けに擦れがありますが、背もたれに破れはありません。'),/^✨肘掛け付き✨/);
  for(const negative of ['肘掛けがありません。','肘掛けは付属しません。','左の肘掛けは欠損しています。','肘掛けは取り外し済みです。']) {
    assert.doesNotMatch(chair(negative),/肘掛け付き/);
  }
});
console.log('genre checks',count,'passed',count-cases.length,'failed',cases.length);
assert.deepEqual(cases, []);
