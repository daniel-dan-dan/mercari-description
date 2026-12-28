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
const lead = (name,fields) => render(name,fields).copy.split('\n\n【商品名】')[0].split('ありがとうございます✨\n\n')[1];
const basic={...research,standard_accessories:[]};
const overviewMachine={...basic,model:'',verified_name:'テスト運動器',features:[{text:'ペダルの高さを調節できます。',source_url:url}]};
const outline='サンプルの健康ステッパー「テスト運動器」です。';
assert.ok(lead('健康ステッパー テスト運動器',{research:overviewMachine}).startsWith(outline));
const how='室内で左右のペダルを踏んで運動する健康ステッパーです。';
assert.ok(lead('健康ステッパー テスト運動器',{research:overviewMachine,visual_intro:how}).startsWith(outline+'\n\n室内で左右のペダルを踏んで運動ができます。'));
assert.equal(lead('健康ステッパー テスト運動器',{research:overviewMachine,visual_intro:outline}).split('テスト運動器').length,2);
assert.match(lead('健康ステッパー テスト運動器',{research:{...overviewMachine,verified_name:'健康ステッパー テスト運動器'}}),/健康ステッパー/);
assert.ok(lead('扇風機 ABC-01',{research:{...basic,model:'abc-01'}}).startsWith('サンプルの扇風機「ABC-01」です。'));
assert.doesNotMatch(lead('卓上扇風機',{research:{...basic,status:'needs_review'}}),/ABC-01|風量/);
assert.doesNotMatch(lead('健康ステッパー用ペダル',{research:overviewMachine}),/足踏み運動/);
assert.doesNotMatch(lead('ステッパー 専用交換ペダル 付属マット用 アクセサリー 単品販売 ブラックカラー',
  {research:overviewMachine,visual_intro:'黒い交換用のペダルです。'}),/足踏み運動/);
for (const item of ['ダイニングチェア','ダイニングチェア 2脚セット']) {
  const setIntro=lead(item,{brand:'---',brand_en:'---',title_keywords:['2脚セット'],visual_intro:'同形の2脚セットで、木目がきれいです。'});
  assert.equal(setIntro,'ダイニングチェアの2脚セットです。\n\n木目がきれいです。');
}
const introWithoutMaker='背もたれに丸みのあるダイニングチェアです。';
assert.equal(lead('ダイニングチェア',{brand:'---',visual_intro:introWithoutMaker}),introWithoutMaker);
// A generated or edited paragraph may already identify the complete set.
// Preserve its other details and any counts for the individual pieces.
const setFields={brand:'---',brand_en:'---',title_keywords:['3脚セット']};
const detail='青い座面が目を引く３脚セットです。脚はそれぞれ4本です。';
for (const reviewed_intro of ['',detail]) {
  const copy=lead('スツール',{...setFields,visual_intro:detail,reviewed_intro});
  assert.equal(copy.replace(/\s/g,''),'スツールの3脚セットです。青い座面が目を引きます。脚はそれぞれ4本です。');
}
assert.equal(lead('スツール',{...setFields,visual_intro:'スツールの３脚セットです。脚は木製です。'}),
  'スツールの3脚セットです。\n\n脚は木製です。');
const place='それぞれ絵柄が違う4枚セットです。';
assert.equal(lead('小皿 4枚セット',{visual_intro:place}),'サンプルの小皿です。\n\n'+place);
assert.equal(lead('小皿 4枚セット',{visual_intro:'縁の模様が目を引く4枚セットです。'}),
  'サンプルの小皿の4枚セットです。\n\n縁の模様が目を引きます。');
assert.match(lead('ポーチ',{title_keywords:['3点セット'],visual_intro:'口元をひもで締めるつくりです。'}),
  /^サンプルのポーチです。\n\n口元をひもで締めます。$/);
const caution='専用の部品が必要な場合は、別売の金具で固定する形です。';
assert.ok(lead('スタンド',{visual_intro:caution}).includes(caution));
assert.ok(lead('フットスイッチ',{visual_intro:'足元のペダルを踏む形です。'}).endsWith('足元のペダルを踏みます。'));
console.log('PASS one set quantity, natural actions, preserved counts and limitations');
assert.match(h.buildDescriptionSystemPrompt('','other'),/商品概要/);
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

// Keep the sourced specifications without appending textbook definitions.
const withFeatures = (...lines) => ({...research,standard_accessories:[],features:lines.map(text=>({text,source_url:url}))});
const bootData = {research:withFeatures('フレックスは85、ラスト幅は98mmです。')};
const homeMovement = 'ご自宅で左右のペダルを踏み替えて足踏み運動ができます。';
const workout = {research:withFeatures(homeMovement),reviewed_intro:homeMovement};
assert.ok(render('ステッパー ABC-01',workout).copy.includes(homeMovement));
assert.doesNotMatch(render('ステッパー ABC-01',workout).copy,/家事の合間/);
assert.doesNotMatch(render('ステッパー ABC-01',{...workout,reviewed_intro:'雨の日にも'+homeMovement}).copy,/家事の合間/);
assert.doesNotMatch(render('ステッパー ABC-01',{...workout,condition:'ペダルが破損しています。'}).copy,/家事の合間/);
const editedSki = '白いベルトが足元のアクセントに。\n\n硬さの目安になるフレックスは85、ラスト幅は98mmです。';
const editedBoots = {...bootData,visual_intro:'履き口に白いベルトがあります。',reviewed_intro:editedSki};
const reviewedCopy = render('スキーブーツ ABC-01',editedBoots).copy;
assert.equal(reviewedCopy.split('\n\n【商品名】')[0],'ご覧いただきありがとうございます✨\n\nサンプルのスキーブーツ「ABC-01」です。\n\n'+editedSki.replace('硬さの目安になる',''));
assert.equal(reviewedCopy.match(/フレックス/g).length,1);
assert.doesNotMatch(reviewedCopy,/履き口|足の前側/);
assert.match(render('スニーカー',{...checked,reviewed_intro:'チェック柄に黒いパンツがよく合います。'}).copy,/ノバチェックに黒いパンツ/);
for(const reviewed_intro of [false,{},'─'.repeat(200)+'。','別文。'.repeat(5),'途中で切れた','動作確認済みです。','未確認です。',
    '要確認です。','【状態】新品です。','出典 https://example.invalid。','写真からは判断できません。','<script>。']) {
  assert.equal(render('スキーブーツ ABC-01',{...editedBoots,reviewed_intro}).copy,
    render('スキーブーツ ABC-01',{...editedBoots,reviewed_intro:undefined}).copy);
}
assert.doesNotMatch(render('扇風機 ABC-01',{research, reviewed_intro:'取扱説明書を見ながら操作できます。'}).copy,/取扱説明書/);
assert.match(render('扇風機 ABC-01',{research:withFeatures('スタンドは別売です。'),
  reviewed_intro:'スタンドを使って設置できます。'}).copy,/スタンドは別売/);
const ski = render('スキーブーツ ABC-01',bootData);
assert.match(ski.copy,/フレックスは85、ラスト幅は98mmです。/);
assert.doesNotMatch(ski.copy,/硬さ|足の前側|目安/);
assert.doesNotMatch(ski.title,/目安|足の前側/);
assert.doesNotMatch(ski.copy,/初心者|上級者|足に合う|疲れにくい|【動作確認】/);
for (const bad of [{status:'needs_review'},{model:''},{sources:[]},{sources:[{url:'https://different.example/'}]}]) {
  assert.doesNotMatch(render('スキーブーツ ABC-01',{research:{...bootData.research,...bad}}).copy,/目安|98mm|フレックス/);
  const safe=render('スキーブーツ ABC-01',{...editedBoots,research:{...bootData.research,...bad}}).copy;
  assert.doesNotMatch(safe,/アクセントに|98mm|フレックス/);
  assert.match(safe,/履き口/);
}
for(const item of ['スキーブーツ用ケース','スノーボード','ブーツケース','スキーブーツバッグ']) {
  assert.doesNotMatch(render(item,bootData).copy,/目安/);
}
const explained = render('スキー靴',{research:withFeatures('フレックス85は硬さ、ラスト幅98mmは前足部の幅を表します。')});
assert.doesNotMatch(explained.copy,/目安/);
assert.doesNotMatch(render('スキー靴',{research:withFeatures('フレックス：８５。')}).copy,/硬さ.*目安/);
assert.doesNotMatch(render('スキー靴',{research:withFeatures('ラスト幅98mm。')}).copy,/フレックス/);
const decoration='本体のカラーがトレーニングスペースのアクセントになります。';
const exercise={visual_intro:decoration,research:withFeatures('室内で足踏み運動ができます。')};
const machine=render('ステッパー',exercise);
assert.match(machine.copy,/室内で足踏み運動ができます。/);
assert.doesNotMatch(machine.copy,/家事の合間/);
assert.doesNotMatch(machine.copy,/アクセント|脂肪燃焼/);
for(const notes of [{operation:'動作未確認'},{operation:'電源が入りません'},{condition:'ペダルにひびがあります。'},{accessories:'ハンドル欠品'}]){
  assert.doesNotMatch(render('ステッパー',exercise,notes).copy,/家事の合間/);
}
assert.doesNotMatch(render('ステッパー',{...exercise,research:withFeatures('室内で足踏みができます。空き時間にいかがでしょうか。')}).copy,/家事の合間/);
assert.doesNotMatch(render('ステッパー',{...exercise,research:withFeatures('室内に置くタイプです。')}).copy,/家事の合間/);
assert.doesNotMatch(render('ステッパー用ハンドル',exercise).copy,/家事の合間/);
assert.doesNotMatch(render('ステッパー',{...exercise,research:{status:'needs_review'}}).copy,/家事の合間|アクセント/);
assert.match(render('照明器具',{visual_intro:'落ち着いた配色がお部屋のアクセントになります。'}).copy,/アクセント/);
assert.match(render('電動工具',{visual_intro:decoration+'本体にダイヤルが付いています。'}).copy,/本体にダイヤル/);
console.log('PASS sourced terminology, practical uses, genre boundaries and accessory or inspection cautions');

const chairCopy=render('チェア', {
  title_keywords:['ハイバック','縦の飾り棒','曲線脚'],
  visual_intro:'縦の飾り棒が並ぶ背もたれと曲線脚が特徴です。木のテーブルに合わせても素敵です。',
});
assert.match(chairCopy.title,/ハイバック/);
assert.doesNotMatch(chairCopy.title+chairCopy.copy,/飾り棒|曲線脚|猫脚/);
assert.match(chairCopy.copy,/縦のライン.*カーブした脚.*木のテーブル/);
assert.match(render('模型',{visual_intro:'曲線脚の取り付け例です。'}).copy,/曲線脚/);
const shifting={research:withFeatures('重心を移しながら足踏み運動ができます。')};
const shortBreak=render('ステッパー',shifting).copy;
assert.ok(shortBreak.includes(shifting.research.features[0].text));
assert.doesNotMatch(shortBreak,/合間/);
assert.doesNotMatch(shortBreak,/室内|雨の日|屋内/);
const suggested={research:withFeatures('足踏みができます。空き時間に運動したい方におすすめです。')};
assert.equal(render('ステッパー',suggested).copy.match(/おすすめ/g)?.length,1);
for(const notes of [{operation:'動作未確認'},{condition:'ペダルが破損しています。'},{accessories:'ハンドル欠品'}]){
  for(const d of [shifting,suggested]) assert.doesNotMatch(render('ステッパー',d,notes).copy,/おすすめです|合間/);
}
const fasteners={...bootData,title_keywords:['3バックル','パワーベルト'],photo_notes:['3バックル、履き口のベルト']};
assert.match(render('スキーブーツ',fasteners).copy,/履き口にベルト.*バックルは3つ/);
for(const d of [{photo_notes:['履き口のベルト、2バックル']},{photo_notes:['3バックル、上部ベルトはなし']},
    {photo_count:3},{visual_intro:'ツートーンの一足です。'}]){
  assert.doesNotMatch(render('スキーブーツ',{...fasteners,...d}).copy,/履き口にベルト/);
}
console.log('PASS presentation, distinct use case, cautions and photo-backed details');

for (const item of ['テレビ台','テレビボード','カメラ用三脚','掃除機用の紙パック','腕時計 交換バンド',
  'アイロン台','充電式クリーナー用壁掛けスタンド','モニターアーム','スピーカースタンド','リール用ハンドル']) {
  assert.doesNotMatch(render(item).copy,/【動作確認】/,item);
}
for (const item of ['テレビ スタンド付き','カメラ 三脚付き','腕時計 バンド付き','アイロン','マッサージチェア']) {
  assert.match(render(item).copy,/【動作確認】\n動作確認済です。/,item);
}
const optimistic = {visual_intro:'動作良好で、すぐにお使いいただけます。バッテリーが長持ちします。持ち手は黒です。',
    title_keywords:['動作品','完動品'],condition:'動作良好です。外装に傷があります。'};
for (const operation of ['電源は入るが吸い込みません。','電源が入りません。','バッテリーが劣化しています。',
    '動作未確認です。','接触が悪いです。','充電ができません。','起動のみ確認しました。']) {
  const {copy,title} = render('掃除機',optimistic,{operation});
  assert.doesNotMatch(copy+title,/動作品|完動品|動作確認済|動作良好|すぐにお使い|長持ち/,operation);
  assert.ok(copy.includes(operation),operation);
  assert.match(copy,/持ち手は黒です。/);
  assert.match(copy,/外装に傷があります。/);
}
assert.match(render('カメラ',{photo_notes:['動作未確認のラベル']}).copy,/動作未確認です。/);
assert.match(render('掃除機',{}, {condition:'バッテリーの劣化はありません。'}).copy,/動作確認済です。/);
console.log('PASS appliance vs. accessories and contradictory usage claims');

// Walk through both the photo introduction and verified model lookup.
const natural=render('照明器具',{
  visual_intro:'支柱の高さを調節することができます。様々なシーンで活躍します。',
  research:withFeatures('支柱の高さを調節できます。','光の向きを変えることが可能です。')
});
assert.equal(natural.copy.match(/支柱の高さ/g)?.length,1);
assert.match(natural.copy,/支柱の高さを調節できます。\n光の向きを変えられます。/);
assert.doesNotMatch(natural.copy,/様々なシーン|ことが可能/);
assert.match(render('照明器具',{visual_intro:'外側は白です。',research:withFeatures(
  '電球は別売です。指定の電球のみ使用することができます。')}).copy,/別売です。指定の電球のみ使用することができます。/);
const noGuarantee=render('扇風機',{visual_intro:'風量を変更することが可能となっております。側面にスイッチが付いています。'},{operation:'通電のみ確認しました。'});
assert.doesNotMatch(noGuarantee.copy,/風量を変更|動作確認済/);
assert.match(noGuarantee.copy,/側面にスイッチ|通電のみ/);
const measure=render('スキー靴',{research:withFeatures('前に曲げたときの硬さの目安となるフレックスは85です。')});
assert.match(measure.copy,/フレックスは85です。/);
assert.doesNotMatch(measure.copy,/目安|硬さ/);
assert.match(render('照明器具',{research:withFeatures('長さは1.5mです。','長さは15mです。')}).copy,/1\.5m[\s\S]*15m/);
console.log('PASS buyer copy shared across visual and sourced text without losing constraints');

const paired = render('スツール',{visual_intro:'白い棚に合わせて、明るい雰囲気の玄関にしたい方におすすめです。'});
assert.match(paired.copy,/白い棚に合わせると、玄関が明るい雰囲気にまとまります。/);
const paired2 = render('ダイニングチェア',{visual_intro:'手持ちの家具と合わせて、統一感のある部屋にまとめたい方にもおすすめです。'});
assert.match(paired2.copy,/手持ちの家具と合わせると、部屋に統一感が出ます。/);
const fold = render('折りたたみテーブル',{
  visual_intro:'小さく折りたためます。',research:withFeatures('さらに、コンパクトに折りたたむことができます。','高さは2段階で調整できるのが特徴です。')
});
assert.equal(fold.copy.match(/折りたためます/g)?.length,1);
assert.match(fold.copy,/高さは2段階で調整できます。/);
const controls=render('ミキサー',{visual_intro:'ふたを開けることで内部が見えます。',
  research:withFeatures('つまみで速度を選ぶことができるので、用途に合わせて調整できます。','別売の容器のみ使用することができます。')});
assert.match(controls.copy,/ふたを開けると、内部が見えます。/);
assert.match(controls.copy,/つまみで速度を選べるので、用途に合わせて調整できます。/);
assert.match(controls.copy,/別売の容器のみ使用することができます。/);
for (const operation of ['電源が入りません。','動作未確認です。','通電のみ確認しました。']) {
  const stopped = render('ミキサー',{visual_intro:'本体は白です。',
    research:withFeatures('2段階で調節できるのが特徴です。','容器を外すことができるので、洗いやすいです。')},{operation});
  assert.doesNotMatch(stopped.copy,/調節でき|洗いやすい|動作確認済/);
  assert.ok(stopped.copy.includes(operation));
  assert.ok(stopped.copy.includes('本体は白です。'));
}
for (const phrase of ['ゲレンデでの滑走に向けた女性用モデルで、フレックス85・ラスト幅98mmの設計です。','ゲレンデでの滑走に向けた、フレックス85・ラスト幅98mmのモデルです。']){
  const skiCopy = render('スキーブーツ',{research:withFeatures(phrase)}).copy;
  assert.match(skiCopy,/ゲレンデ向けの(?:女性用)?モデルで、フレックス85・ラスト幅98mmです。/);
  assert.equal(skiCopy.includes('女性用'),phrase.includes('女性用'));
}
console.log('PASS photo and feature continuity across household goods, sports and furniture');

// The editor must not trade an observable mechanism for an obvious use or
// a suggestion to repeat a colour. No brand or model is inferred from a number.
const sampleBoots={
  visual_intro:'スキー板に足を固定するためのスキーブーツです。甲とすねのバックルを別々に留められます。',
  reviewed_intro:'スキー板に足を固定するためのスキーブーツです。赤いウェアや小物を選ぶと色をそろえられます。',
  research:withFeatures('フレックスは85です。')
};
const sampleLead=lead('スキーブーツ ABC-01',sampleBoots);
assert.equal(sampleLead.split('スキーブーツ').length,2);
assert.equal(sampleLead.split('ABC-01').length,2);
assert.match(sampleLead,/甲とすね.*[\s\S]*フレックスは85/);
assert.doesNotMatch(sampleLead,/足を固定|色をそろえ/);
const plain=lead('カメラ',{visual_intro:'サンプルのカメラです。写真を撮るためのカメラです。液晶は横に開きます。'});
assert.equal(plain,'サンプルのカメラです。\n\n液晶は横に開きます。');
assert.match(lead('カメラ',{visual_intro:'水中で写真を撮るためのカメラです。'}),/水中/);
assert.match(lead('ジャケット',{visual_intro:'袖の色を合わせるには別売のパーツが必要です。'}),/別売/);
assert.match(lead('ジャケット',{visual_intro:'紺色のパンツと合わせると、襟の白い刺繍が引き立ちます。'}),/刺繍/);
const notesOnly=['要確認：ラベルが小さく、型番・仕様を判読できません。'];
const main='ペダルはハの字に動きます。';
const featureFirst={...overviewMachine,features:[{text:main,source_url:url},...overviewMachine.features]};
const editedMovement={research:overviewMachine,photo_notes:notesOnly,visual_intro:'ペダルの表面には凹凸があります。',
  reviewed_intro:'室内で足踏み運動に使う、サンプル「テスト運動器」のステッパーです。\nペダルの高さは自分に合わせて調節できます。'};
const stepLead=d=>lead('健康ステッパー テスト運動器',{...editedMovement,...d});
assert.equal(stepLead({}).split('テスト運動器').length,2);
assert.equal(stepLead({}).split('ステッパー').length,2);
assert.match(stepLead({}),/自分に合わせて/);
assert.match(stepLead({research:featureFirst}),/ハの字/);
assert.doesNotMatch(stepLead({research:{...featureFirst,status:'needs_review'}}),/ハの字|自分に合わせて/);
assert.doesNotMatch(stepLead({photo_notes:[...notesOnly,'高さを調節できません。']}),/自分に合わせて/);
assert.doesNotMatch(stepLead({photo_notes:['動作、型番・仕様を判読できません。']}),/自分に合わせて/);
console.log('PASS one overview, specific features before colour suggestions, retained operation limits');

// The short introduction is common to all genres. An explicit count needs
// both the matching locations and a complete photo record.
const observedBoots={...sampleBoots,reviewed_intro:'',title_keywords:['4バックル'],
  photo_notes:['側面は甲２か所・すね２か所のバックル。']};
const observedLead=extra=>lead('スキーブーツ ABC-01',{...observedBoots,...extra});
assert.match(observedLead({}),/^サンプルのスキーブーツ「ABC-01」です。\n\n足の甲とすねにバックルが2つずつ.*調整できます。\n\nフレックスは85です。$/);
for(const bad of [{photo_count:2},{condition:'バックルが破損しています。'},{title_keywords:['3バックル']},
  {photo_notes:['4バックル']},{photo_notes:['甲2か所・すね2か所のバックルらしきもの。']},
  {photo_notes:[...observedBoots.photo_notes,'すねのバックルは1つ。']}]) {
  assert.doesNotMatch(observedLead(bad),/2つずつ|フィット感/);
}
const qualified='フレックスは85、ラスト幅は26.5cmの場合のみ98mmです。';
assert.ok(lead('スキー靴 ABC-01',{research:withFeatures(qualified)}).includes(qualified));
assert.equal(lead('扇風機 ABC-01',{research:basic,visual_intro:'持ち手が付いた扇風機です。'}),
  'サンプルの扇風機「ABC-01」です。\n\n持ち手が付いています。\n風量を切り替えられます。');
assert.equal(lead('ダイニングチェア 2脚セット',{brand:'---',visual_intro:introWithoutMaker}),
  '背もたれに丸みのあるダイニングチェアの2脚セットです。');
assert.doesNotMatch(lead('トートバッグ',{visual_intro:'長い持ち手のトートバッグです。'}),/持ち手のサンプル/);
console.log('PASS short introductions, confirmed counts, product details and qualified measurements');

// No lookup result: corroborate each spec separately, never paste photo notes.
const onBox={photo_notes:['外箱正面 4L 120レシピ内蔵。要確認：蒸し台は写真のみ。','箱のラベル 4L 50-60Hz。'],
  title_keywords:['4L','120レシピ内蔵'], visual_intro:'---', condition:'未開封です。'};
const potName='電気圧力鍋';
const cooking=lead(potName,onBox);
assert.match(cooking,/4Lサイズ.*まとめて/);
assert.match(cooking,/献立.*120種類/);
assert.doesNotMatch(cooking,/外箱|付属|確認|蒸し台|50-60/);
assert.match(render(potName,onBox).title,/^✨120レシピ内蔵✨ サンプル 電気圧力鍋 4L$/);
for (const patch of [{photo_count:3},{photo_notes:['','箱 4L 120レシピ内蔵']},
    {photo_notes:['箱 4L 120レシピ内蔵か不明。']},{photo_notes:['箱 4L 120レシピ内蔵。','ラベル 5L 100レシピ内蔵。']},
    {title_keywords:[]}, {condition:'破損していて使用不可です。'}]) {
  assert.doesNotMatch(lead(potName,{...onBox,...patch}),/まとめて|献立/);
}
assert.doesNotMatch(lead(potName,{...onBox,photo_notes:['外箱 4L 120レシピ 別冊。']}),/献立/);
assert.doesNotMatch(lead(potName,{...onBox,photo_notes:['外箱 調理容量4L。']}),/4L/);
assert.doesNotMatch(lead('電気圧力鍋用パーツ',onBox),/まとめて|献立/);
assert.match(lead('扇風機',{photo_notes:['外箱 風量3段階。'],title_keywords:['風量3段階']}),/風の強さは3段階/);
assert.match(lead('スーツケース',{photo_notes:['タグに35Lの表記。'],title_keywords:['35L']}),/容量は35L/);
const recipeLine='120種類のレシピを内蔵しています。';
assert.equal(lead(potName,{...onBox,visual_intro:recipeLine}).split('120').length,2);
assert.match(lead('扇風機 ABC-01',{research:withFeatures('風量を3段階に切り替えられます。'),
  visual_intro:'丸い持ち手が付いています。',reviewed_intro:'丸い持ち手が付いています。'}),/3段階/);
assert.match(lead('トートバッグ',{visual_intro:'内側にはポケットが2つあります。',
  reviewed_intro:'サンプルのトートバッグです。'}),/ポケット/);
console.log('PASS label evidence, conflicts, edited overview and product differences');
