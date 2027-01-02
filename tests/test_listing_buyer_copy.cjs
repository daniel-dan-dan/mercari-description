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
let cases=0;
function display(item, values={}, seller={}, audience='other') {
  const result=h.sanitizeAiDataForSeason({
    item, title_keywords:[], tag_size:'---', color:'---', brand:'', brand_en:'',
    mercari_condition:'やや傷や汚れあり', condition:'状態は写真をご確認ください。',
    ...values
  },audience);
  const data=ctx.MercariPrepVoice.apply(result,seller,audience);
  const title=fields['title-text'].value=h.buildMercariTitle(data);
  const body=fields['result-text'].value=h.buildDescription(data,'',title,audience);
  assert.ok(title && [...title].length<=40,title);
  assert.ok([...body].length<=1000 && body.includes('【状態】'),body);
  assert.equal(ctx.missingTitleWordsInDescription_().length,0,title);
  assert.doesNotMatch(body,/要確認：|photo_[0-9]|undefined|[。！]。/);
  cases++;
  return {title,body,lead:body.split('ありがとうございます✨').at(-1).split('【商品名】')[0].trim()};
}

const gear={
  brand:'サンプル', color:'ブラック（黒）', title_keywords:['高さ調整','三本脚'],
  photo_notes:['本体は黒。伸縮支柱にノブが2か所。','3本の脚に目立つ傷なし。'],
  visual_intro:'ノブを回して高さを調整し、撮影時の照明の位置を合わせます。脚は低く広がっています。'
};
const lamp=display('照明スタンド',gear);
assert.match(lamp.title,/^✨高さ調節✨ サンプル 照明スタンド/);
assert.match(lamp.title,/3本脚/);
assert.match(lamp.lead,/被写体/);
assert.doesNotMatch(lamp.title,/脚セット|✨サンプル✨|高さ調整/);
assert.match(display('譜面台',{photo_notes:['3本脚。']}).title,/^✨3本脚✨/);
for(const problem of ['高さ固定式','伸縮するかは不明','脚に欠損あり','高さ調節はできません',
                      '外箱の写真に高さ調整の図示','高さ調整式ではない','別商品の写真が混在']) {
  const r=display('マイクスタンド',{title_keywords:['高さ調節','伸縮式'],photo_notes:[problem]});
  assert.doesNotMatch(r.title,/伸縮|高さ/,problem);
}
assert.doesNotMatch(display('ライトスタンド専用ケース',gear).title,/高さ|3本脚/);
assert.doesNotMatch(display('照明スタンド',{...gear,photo_count:3}).title,/高さ|3本脚|ブラック/);
const luggage={
  title_keywords:['キャスター付き','長さ調節ベルト','L字形'],
  condition:'引き手の塗装が一部剥がれています。',
  photo_notes:['本体はL字型。上部に取っ手。底面に車輪。調節金具付きベルト。要確認：メーカー・型番・仕様を判読できる表示がありません。'],
  visual_intro:'上部に段差のあるL字型で、横にポケットがあります。キャスターで転がして運べます。'
};
const travel=display('スーツケース',luggage);
assert.match(travel.title,/^✨L字型✨/);
assert.match(travel.lead,/段差のあるL字型のスーツケースです。/);
assert.match(travel.lead,/横にポケット/);
assert.match(travel.lead,/階段/);
assert.doesNotMatch(travel.lead,/キャスターで転がして運べます/);
assert.match(travel.body,/【状態】\n引き手の塗装が一部剥がれています。\n詳細は写真をご確認ください\n\n/);
assert.doesNotMatch(travel.body.split('【状態】')[1],/目印|旅行先/);
assert.doesNotMatch(travel.body,/安心|問題なく|綺麗|動作確認済/);
for (const intro of ['L字型の本体に沿ってファスナーがあります。','上の部分が一段低くなったL字型です。',
  '本体はL字型で、前側にポケットが付いています。','キャリーケースです。片側が一段低くなっています。']) {
  const d=display('キャリーケース',{...luggage,visual_intro:intro+'側面のベルトは青色です。'});
  assert.doesNotMatch(d.lead,/^キャリーケースです。/);
  assert.match(d.lead,/側面のベルトは青色です。/);
}
const unsafe=display('スーツケース',{...luggage,visual_intro:'子供を乗せて移動できます。機内持込可能です。上部には取っ手が付いています。'});
assert.doesNotMatch(unsafe.body,/乗せて|機内持込/);
const blocked=display('キャリーバッグ',{...luggage,condition:'本体に破損があります。キャスターに傷があります。'});
assert.match(blocked.body,/破損/);
assert.doesNotMatch(blocked.body,/目印|階段/);
assert.doesNotMatch(display('キャリーケース',{...luggage,photo_notes:['L字型のファスナー。']}).title,/L字/);
assert.doesNotMatch(display('キャリーケース',{...luggage,photo_notes:['L字型。要確認：車輪に亀裂の疑い。']}).body,/目印/);
const seat={
  color:'ブラック（黒）・ナチュラル（木目）',
  title_keywords:['黒','ブラック','肘掛け付き'],
  photo_notes:['黒い座面。肘掛けと背がひと続き。','脚に木目。'],
  visual_intro:'丸い背もたれから肘掛けが続き、両腕を添えて座れます。脚の先は細くなっています。',
  condition:'肘掛けにスレがあります。座面の張地は張りを保っています。'
};
const chair=display('椅子',seat);
assert.match(chair.title,/ブラック/);
assert.equal(chair.title.match(/ブラック|黒/g).length,1);
assert.match(chair.lead,/ひと続きになった椅子/);
assert.match(chair.lead,/脚の先/);
assert.match(chair.body,/肘掛けにスレがありますが、座面には張りがあります。/);
const edited=display('椅子',{...seat,condition:seat.condition.replace('ます。座','ますが、座')},{condition:'座面にたるみがあります。'});
assert.match(edited.body,/肘掛けにスレ/);
assert.match(edited.body,/座面にたるみ/);
assert.doesNotMatch(edited.body,/張りがあり|張りが残って|張りを保って|テーブル/);
// Automatic condition text should answer what matters. Only complete
// shape-only clauses can go; preserve every caution and the seller's edits.
{
  const sample=(condition,notes=[],seller={},item='サンプル品',audience='other')=>{
    const section=display(item,{condition,photo_notes:notes,photo_count:notes.length},seller,audience)
      .body.split('【状態】')[1].trim().split('\n\n')[0];
    const facts = section.split('\n');
    assert.equal(facts.pop(), '詳細は写真をご確認ください');
    return facts.join('\n');
  };
  const mark='引き手に約3cmの擦れ傷が2か所あります。';
  const filler='ケース側面の形は保たれています。';
  const atSeat='座面には張りがあり、背もたれの形も保たれています。';
  for (const end of [filler,'本体の形は維持されています。','外装は形を保っています。']) {
    for (const join of ['が、','。','。\n']) {
      assert.equal(sample(mark.slice(0,-1)+join+end,[end]),mark);
    }
  }
  assert.equal(sample('背もたれの形が保たれており、左側にひびがあります。'), '背もたれの左側にひびがあります。');
  assert.equal(sample('背もたれの形は保たれていますが、約2cmの傷があります。'),'背もたれに約2cmの傷があります。');
  assert.equal(sample('側面の形は保たれていますが、引き手に傷があります。'),'引き手に傷があります。');
  assert.equal(sample('背もたれの形は保たれていますが、補修が必要です。'),'背もたれの形は保たれていますが、補修が必要です。');
  assert.equal(sample(atSeat,['背もたれの形も保たれています。']), '座面には張りがあります。');
  assert.equal(sample('2脚とも座面の張りが保たれています。'),'2脚とも座面に張りがあります。');
  assert.equal(sample('支柱と脚の塗装は、おおむねきれいに残っています。'),'支柱と脚の塗装はおおむねきれいです。');
  assert.equal(sample(filler,[filler]),'');
  assert.equal(sample('片方のつま先に傷があります。',['奥の履き口の形が保たれています。']),'片方のつま先に傷があります。');
  for (const audience of ['men','women']) {
    assert.equal(sample('裾にシミがありますが、袖口の形は保たれています。',['袖口の形は保たれています。'],{},'コート',audience),'裾にシミがあります。');
  }
  for (const line of ['ケース側面の形は保たれていません。','背もたれが曲がっています。','襟元の形が崩れています。',
                      '座面の張りが一部失われています。','背もたれの形はかろうじて保たれています。',
                      '塗装がほとんど残っていません。','左側に約2cmのへこみがあります。','右の靴はかかとに補修跡があります。']) {
    assert.equal(sample(line),line);
  }
  assert.equal(sample(atSeat,[],{condition:'座面にたるみがあります。'}),'座面にたるみがあります。');
  assert.equal(sample('肘掛けに傷が見られますが、座面には張りがあります。',[],{condition:'座面に破れあり'}),
               '肘掛けに傷が見られます。座面に破れがあります。');
  assert.equal(sample('支柱と脚の塗装は、おおむねきれいに残っています。',[],{condition:'支柱に深い傷があります。'}),
               '支柱に深い傷があります。');
  assert.ok(sample(mark,[],{condition:filler}).includes(filler));
  const grain=display('チェア',{...seat,condition:'肘掛けにスレがあります。'});
  assert.doesNotMatch(grain.body.split('【状態】')[1],/木のテーブル|木目|よく合います/);
}
for (const note of ['座面は白。','本体は黒か紺か不明。','黒い脚と白い本体。','背景に黒い布。','別商品が混在。']) {
  assert.doesNotMatch(display('チェア',{...seat,photo_notes:[note]}).title,/ブラック|黒/,note);
}
for(const color of ['ブラック（黒）／ライトブラウン（薄茶）','黒色','ブラック 黒色']) {
  const x=display('チェア',{...seat,color});
  assert.match(x.title,/ブラック/);
}
const knit=display('ニットカーディガン',{
  color:'ネイビー 紺色', photo_notes:['無地、前面はファスナー。襟と袖にリブ編み。'],
  appeal:'首元に沿う襟がポイントです。袖口と裾にもリブが入り、無地の身頃に編み地の変化があります。シャツを中に合わせ、デニムと組み合わせる着こなしも楽しめます。'
},{},'men');
assert.match(knit.body,/首元に沿う襟/);
assert.match(knit.body,/袖口と裾/);
assert.match(knit.body,/デニム/);
assert.doesNotMatch(knit.body,/組み合わせる着こなし|プチプチ|動作確認/);
console.log('PASS product highlights, grounded introductions, practical detail, condition and colour',cases);

// Noun variants must share the same evidence gate. A computer stand or a
// separated bag part must not inherit properties of the supported equipment.
for (const name of ['Cスタンド','撮影用Ｃスタンド','撮影用 Cスタンド','C-stand','センチュリースタンド']) {
  const example=display(name,{...gear,title_keywords:['高さ調節式','段違いの3本脚','三本脚']});
  assert.match(example.title,/^✨高さ調節✨/);
  assert.equal(example.title.match(/3本脚/g).length,1);
  assert.ok(ctx.otherItemProfile_({item:name}).measured);
}
for (const item of ['PCスタンド','Ｃスタンド収納袋','撮影用Cスタンド専用ケース']) {
  const result=display(item,gear);
  assert.doesNotMatch(result.title,/高さ調節|3本脚/);
}
for (const style of ['L字型ボディ','Ｌ字形の本体','L字型のシルエット']) {
  const example=display('キャリーバッグ',{...luggage,title_keywords:[style,'L字型'],
    visual_intro:'上部がくぼんだブルーのL字型で、ベルトは白です。底面に車輪があります。'});
  assert.equal(example.title.match(/[LＬ]字/g).length,1);
  assert.match(example.lead,/L字型のキャリーバッグです。/);
  assert.match(example.lead,/本体はブルーで、ベルトは白です。/);
  assert.match(example.lead,/底面に車輪/);
}
const curved=display('アームチェア',{color:'ブラック（黒）・ブラウン（茶）',
  title_keywords:['木目の脚'],photo_notes:['黒い座面。脚2本はブラウンの木目。背もたれと肘掛け。'],
  visual_intro:'丸い背もたれが両側の肘掛けへつながり、腕を預けられます。木目の脚が付いています。',
  reviewed_intro:'丸い背もたれが、両側の肘掛けへつながっています。木目の脚です。'});
assert.match(curved.title,/^✨木目の脚✨ アームチェア ブラック/);
assert.doesNotMatch(curved.body,/無垢|天然木|本革/);
for (const note of ['脚は金属。座面が木目。','背景の椅子に木目の脚。','木目の脚かは不明。','脚は銀色で、木目は天板。']) {
  assert.doesNotMatch(display('チェア',{title_keywords:['木目の脚'],photo_notes:[note]}).title,/木目/,note);
}
console.log('PASS alternative names, finishes and duplicate features',cases);
