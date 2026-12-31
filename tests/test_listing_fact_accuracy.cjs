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
const cases = [];
function check(name, test) {
  try { test(); }
  catch (error) { cases.push(name); console.error(name, error.message.split('\n')[0]); }
}
check('調整できると断定しない',()=>{
  const text=intro('健康ステッパー',{condition:'動作は未確認です。',visual_intro:'ペダルの表面に凹凸があります。',
    research:verified('踏み込む高さを調節して、運動量を変えられます。')});
  assert.doesNotMatch(text,/変えられます/);
  assert.match(text,/凹凸/);
});
check('通電と機能の切り分け',()=>{
  const text=render('扇風機',{visual_intro:'上部に持ち手があります。',research:verified('風量を3段階に切り替えられます。','液晶に残り時間が表示されます。')},{operation:'通電のみです。'}).copy;
  assert.doesNotMatch(text,/切り替えられます|表示されます|動作確認済/);
  assert.match(text,/持ち手/);
  assert.match(text,/通電/);
});
check('未開封品の動作断定なし',()=>{
  const sealed=render('扇風機',{condition:'新品未開封の商品です。状態は写真をご確認ください。',mercari_condition:'新品、未使用'}).copy;
  assert.doesNotMatch(sealed,/動作確認済/);
  assert.match(sealed,/新品未開封/);
  assert.match(render('扇風機',{condition:'説明書は未開封です。'}).copy,/動作確認済です。/);
  assert.match(render('扇風機',{condition:'未開封ではありません。'}).copy,/動作確認済です。/);
});
check('未開封の伝え方を変えても初期文と矛盾しない',()=>{
  for (const condition of ['未開封のまま保管していました。','新品・未使用・未開封です。','購入後未開封です。','購入後、一度も開封していません。','新品未開封品のため、中身は未確認です。','外箱の封は切っていません。']) {
    assert.doesNotMatch(render('扇風機',{condition}).copy,/動作確認済/,condition);
  }
  for (const details of [{title_keywords:['新品未開封']},{photo_notes:['外箱は未開封です。']}]) {
    assert.doesNotMatch(render('扇風機',{condition:'外箱にへこみがあります。',...details}).copy,/動作確認済/);
  }
  for (const condition of ['未開封の説明書が付きます。','未開封品ではありません。','箱のみ開封済みです。','電池とケーブルは未開封です。']) {
    assert.match(render('扇風機',{condition}).copy,/動作確認済です。/,condition);
  }
});
check('別売りの部品で別の付属品の断定を通さない',()=>{
  const text=intro('スピーカー',{visual_intro:'リモコンが付属し、専用スタンドは別売です。',
    research:{pictured_accessories:['リモコン','専用スタンド']}},{accessories:'本体のみ'});
  assert.doesNotMatch(text,/リモコンが付属/);
});
check('制約と故障は維持',()=>{
  const copy=render('扇風機',{visual_intro:'首振りは動きません。',research:verified('タイマーで停止できます。')},{operation:'ボタンが反応しません。'}).copy;
  assert.match(copy,/首振りは動きません/);
  assert.doesNotMatch(copy,/停止できます|動作確認済/);
  assert.match(copy,/ボタンが反応しません/);
});
for(const accessories of ['本体のみ','リモコンなし','リモコンは欠品です']) check('使えない付属機能 '+accessories,()=>{
  const lead=intro('扇風機',{visual_intro:'持ち手があります。',research:verified('リモコンで離れた場所から操作できます。')},{accessories});
  assert.doesNotMatch(lead,/リモコンで/);
  assert.match(lead,/持ち手/);
});
check('別売りの注意を維持',()=>{
  assert.match(intro('スピーカー',{visual_intro:'リモコンは別売りです。'},{accessories:'本体のみ'}),/別売り/);
});
check('本体がリモコンの場合',()=>{
  assert.match(intro('テレビ用リモコン',{visual_intro:'リモコンの下部にボタンが並んでいます。'},{accessories:'本体のみ'}),/下部/);
});
for(const [item,visual_intro,reviewed_intro] of [
  ['チェア','座面の幅は42cmです。','座面の高さは42cmです。'],
  ['ラック','上段の幅は35cm、下段の幅は45cmです。','下段の幅は35cm、上段の幅は45cmです。'],
  ['バッグ','内側にポケットが2つあります。','外側にポケットが2つあります。'],
  ['バッグ','マチの幅は約15cmです。','マチの幅は15cmです。'],
  ['トートバッグ','内側にファスナー付きポケットがあります。','黒い生地です。']
]) check('写真の事実を維持 '+visual_intro,()=>{
   const text=intro(item,{visual_intro,reviewed_intro});
   assert.ok(text.includes(visual_intro),text);
   assert.ok(!text.includes(reviewed_intro),text);
});
check('正しい推敲は残す',()=>{
  const revised='内側にはファスナー付きのポケットがあります。';
  assert.ok(intro('バッグ',{visual_intro:'内側にファスナー付きポケットがあります。',reviewed_intro:revised}).includes(revised));
});
check('調査値の取り違え防止',()=>{
  const text=intro('チェア',{research:verified('座面の幅は42cmです。'),visual_intro:'丸い背もたれです。',reviewed_intro:'丸い背もたれで、座面の高さは42cmです。'});
  assert.match(text,/幅は42cm/);
  assert.doesNotMatch(text,/高さは42cm/);
});
check('衣類の数字サイズと裏地混同',()=>{
  const ai=h.sanitizeAiDataForSeason({brand:'サンプル',item:'ジャケット',tag_size:'３８',material:'表地 毛100% 裏地 ポリエステル100%',
    appeal:'サイズ40のジャケットです。ポリエステル100%です。袖口にボタンが並んでいます。',title_keywords:['サイズ40','サイズ38','ポリエステル100%']},'women');
  assert.doesNotMatch(ai.appeal+ai.title_keywords.join(' '),/40|ポリエステル100%/);
  assert.ok(ai.title_keywords.includes('サイズ38'));
  assert.match(ai.appeal,/袖口にボタン/);
});
check('衣類の混率と数字の関係',()=>{
  const ai=h.sanitizeAiDataForSeason({brand:'サンプル',item:'コート',tag_size:'11号',material:'表地 綿70% ナイロン30%',
    appeal:'100%コットンです。サイズは9号です。後ろにスリットが入っています。',title_keywords:['100%コットン','11号']},'women');
  assert.doesNotMatch(ai.appeal+ai.title_keywords.join(' '),/100%|9号/);
  assert.ok(ai.title_keywords.includes('11号'));
  assert.match(ai.appeal,/スリット/);
});
check('写真で裏付けられた特徴を補う',()=>{
  const observed={photo_notes:['正面と内側。内側にファスナー付きポケットあり。'],title_keywords:['内ポケット'],visual_intro:'持ち手が2本あります。'};
  const bag=patch=>intro('トートバッグ',{...observed,...patch});
  assert.match(bag({}),/持ち手[\s\S]*内側にはファスナー付き/);
  for(const patch of [{title_keywords:[]},{photo_count:2},{modelEdited:true},
      {photo_notes:['内側にファスナー付きポケットがあるか不明。']},
      {photo_notes:['内側にファスナー付きポケット。','ポケットは破損。']},
      {photo_notes:['外箱に内側にファスナー付きポケットと記載。']},
      {photo_notes:['要確認：内側にファスナー付きポケット。']}]) {
    assert.doesNotMatch(bag(patch),/内側にはファスナー付き/);
  }
  assert.equal(bag({visual_intro:'内側にポケットがあります。'}).split('ポケット').length,2);
});
check('衣類のタグサイズと他の数字',()=>{
  const garment=h.sanitizeAiDataForSeason({brand:'テスト',item:'ジャケット',tag_size:'１１号',material:'綿70% ナイロン30%',
    appeal:'身幅は50cmです。袖にボタンがあります。',title_keywords:['11号','ナイロン30%','綿70%','70%ナイロン']},'women');
  assert.equal(garment.tag_size,'11号');
  assert.equal(garment.title_keywords.join(' '),'11号 ナイロン30% 綿70%');
  assert.match(garment.appeal,/50cm/);
});
check('ハンドルと専用台座の呼び方が違っても、写真で確認できた同梱品だけを強調',()=>{
  const base={photo_notes:['ハンドル付き専用台座の現物あり。'],title_keywords:['ハンドル付き台座'],
    research:{pictured_accessories:['ハンドル付き専用台座']}};
  for (const title_keywords of [[],['ハンドル付き専用台座'],['ハンドル付き台座']]) {
    const ok=render('運動器具',{...base,title_keywords});
    assert.match(ok.title,/^✨ハンドル付き✨/);
    assert.match(ok.copy,/【付属品】\n・ハンドル付き専用台座/);
  }
  for (const why of ['本体のみ','ハンドル付き専用台座なし','ハンドルは欠品']) {
    assert.doesNotMatch(render('運動器具',base,{accessories:why}).title,/ハンドル/);
  }
  for (const patch of [{photo_count:2},{photo_notes:['外箱にハンドル付き専用台座の写真。']},
    {photo_notes:['ハンドル付き専用台座は未確認。']},{condition:'台座は別売です。'}]) {
    assert.doesNotMatch(render('運動器具',{...base,...patch}).title,/ハンドル/);
  }
  assert.match(render('ハンドル付き専用台座').title,/専用台座/);
});
check('混率が隣の繊維に移らない',()=>{
  for (const material of ['綿70% ナイロン30%', '表地 70%綿 30%ナイロン']) {
    const ai=h.sanitizeAiDataForSeason({item:'100%コットン ジャケット',brand:'テスト',material,tag_size:'M',
      appeal:'綿70% ナイロン30%です。', title_keywords:['ナイロン70%','30%ナイロン','70%綿','100%綿']},'women');
    assert.equal(ai.item,'ジャケット');
    assert.match(ai.appeal,/ナイロン30%/);
    assert.equal(ai.title_keywords.join(' '),'30%ナイロン 70%綿');
  }
});
check('条件つきの仕様を変えず、モデルの数値と実測を区別',()=>{
  const spec='フレックスは75、ラスト幅は98mmです。';
  assert.ok(intro('スキーブーツ',{research:verified(spec),photo_notes:['要確認：サイズ表記は判読不可。']}).includes('このモデルの'+spec));
  assert.ok(intro('スキーブーツ',{research:verified(spec),photo_notes:['サイズ表記は26cm。']}).includes('\n'+spec));
  const qualified='フレックスは75、ラスト幅は26cmの場合のみ98mmです。';
  assert.ok(intro('スキーブーツ',{research:verified(qualified)}).includes(qualified));
  assert.match(intro('トートバッグ',{visual_intro:'角は丸く、周囲を細い縁取りで囲んでいます。'}),/周囲に細い縁取りが入っています/);
});
check('取付品と機能を本文でも照合し、欠品の注意は残す',()=>{
  const details={research:{pictured_accessories:['ハンドル付き専用台座']},
    photo_notes:['ペダル、ハンドル付き専用台座の現物あり。'],
    visual_intro:'左右のグリップに両手を添えて運動できます。ペダルには凹凸があります。'};
  assert.match(intro('ステッパー',details),/グリップ/);
  for(const accessories of ['本体のみ','ハンドルなし','ハンドル付き専用台座は欠品']) {
    const text=intro('ステッパー',details,{accessories});
    assert.doesNotMatch(text,/グリップ/);
    assert.match(text,/凹凸/);
  }
  assert.match(intro('ステッパー',{...details,visual_intro:'ハンドル付き専用台座は別売です。'},{accessories:'本体のみ'}),/別売/);
});
check('通電のみでの機能断定と写真の所見を区別',()=>{
  const text=intro('ステッパー',{visual_intro:'ペダルを交互に踏み込めます。表面に凹凸が見られます。'},
    {operation:'動作は未確認です。'});
  assert.doesNotMatch(text,/踏み込めます/);
  assert.match(text,/凹凸/);
});
assert.deepEqual(cases, []);
console.log('PASS model evidence, inspection, accessories, measurements and clothing labels');
