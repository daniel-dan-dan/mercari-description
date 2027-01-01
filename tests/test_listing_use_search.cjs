'use strict';
// Synthetic offline examples, including an older response without a source.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const link={hidden:true,removeAttribute(k){delete this[k];}};
const fields={'title-text':{},'result-text':{},'use-source':link};
const c=vm.createContext({console,URL,__MERCARI_TEST__:true,localStorage:{getItem:()=>null},
  document:{getElementById:id=>fields[id]||null}});
c.window=c;
vm.runInContext(['catalog-data.js','prep-voice.js','app.js'].map(k=>fs.readFileSync(k,'utf8')).join('\n'),c);
const example='https://guide.example.org/ideas/topic';
const cases=[
  ['other','読書用チェア','背もたれが丸く、左右に肘掛けがあります。','肘掛け','本を読むときには肘掛けに腕を預けられます。'],
  ['other','ボストンバッグ','両側にポケットが付いています。','ポケット','電車の切符をポケットに分けておくと、改札で取り出せます。'],
  ['other','ブックスタンド','手前に本を支えるバーがあります。','バー','料理中、レシピ本のページをバーで押さえておけます。'],
  ['women','前開きブラウス','襟元に小さなリボンがあります。','リボン','ジャケットの襟からリボンをのぞかせても素敵です。'],
  ['men','ジップアップニット','前身頃にファスナーがあります。','ファスナー','ファスナーを開けて、シャツに重ねて羽織れます。']
];
function base(row) {
  const [gender,item,fact,detail,text]=row;
  return {item,visual_intro:fact,appeal:fact,brand:'---',title_keywords:[detail],tag_size:'---',
    condition:'目立った汚れはありません。',mercari_condition:'目立った傷や汚れなし',
    photo_notes:[fact+'要確認：メーカー・品番の表示は読み取れません。'],
    use_guide:{status:'sourced',item,detail,text,url:example}};
}
function render(data,gender='other',notes={}) {
  const val=c.MercariPrepVoice.apply(c.sanitizeAiDataForSeason(data,gender),notes,gender);
  const title=c.buildMercariTitle(val),body=c.buildDescription(val,'',title,gender);
  assert.ok([...title].length<=40 && [...body].length<=1000);
  assert.doesNotMatch(title+body,/https?:|出典|要確認：|undefined/);
  return {title,body};
}
for (const row of cases) {
  const data=base(row), text=row[4], {body,title}=render(data,row[0]);
  const old=render({...data,use_guide:undefined},row[0]);
  assert.equal(title,old.title);
  assert.equal(body.split('【商品名】')[1],old.body.split('【商品名】')[1]);
  assert.equal(body.split(text).length,2,body);
  assert.ok(body.indexOf(text)<body.indexOf('【商品名】'));
  assert.ok(!old.body.includes(text));
  assert.doesNotMatch(render({...data,modelEdited:true},row[0]).body,new RegExp(text));
}
const data=base(cases[0]),use=data.use_guide;
for (const bad of [
  {url:'javascript:alert(2)'},{url:'https://user:pass@maker.example.org/docs'},
  {url:'https://localhost/bad'},{url:'https://127.0.0.1/bad'},{url:'https://other.local/bad'},
  {text:'肘掛けがあるので、お子様を乗せられます。'},{text:'肘掛けは耐荷重５０kgです。'},
  {text:'肘掛けは本革です。'},{text:'肘掛けが付属します。'}, {text:'【状態】肘掛けです。'},
  {item:'別商品'},{detail:'背もたれ'},{detail:''},{status:'not_checked'},{text:[]},{url:{}}
]) assert.equal(c.sourcedUse_({...data,use_guide:{...use,...bad}}),'',JSON.stringify(bad));
for (const change of [
  {condition:'肘掛けに破損があります。'},{voiceConflict:true},{voiceCaution:true},
  {research:{features:[{text:'品番の資料'}]}},{mercari_condition:'全体的に状態が悪い'}
]) assert.ok(!render({...data,...change}).body.includes(use.text));
for (const note of [{condition:'肘掛けが破損しています。'},{operation:'故障しています。'},{accessories:'肘掛けが欠品です。'}])
  assert.ok(!render(data,'other',note).body.includes(use.text),JSON.stringify(note));
assert.equal(c.withSourcedUse_(data,use.text,{},'other'),use.text);
const lamp=base(['other','照明スタンド','支柱にノブがあります。','支柱','物撮りのときには、支柱のノブでライトの高さを調節できます。']);
assert.equal(c.withSourcedUse_(lamp,'支柱のノブを回して、撮影時の高さを調節します。',{},'other'),lamp.use_guide.text);
assert.match(c.withSourcedUse_(lamp,'支柱の高さを50cmまで調節します。',{},'other'),/50cm/);
const knit=base(cases.at(-1));
assert.equal(c.withSourcedUse_(knit,'シャツに重ねてデニムに合わせても素敵です。',{},'men'),knit.use_guide.text);
assert.doesNotThrow(()=>c.productOverview_({...data,item:'チェア'},'チェアです。\n左右に肘掛けがあります。'));
c.stagedData=data;
fields['result-text'].value=render(data).body;
vm.runInContext('lastAiData=stagedData;updateUseSource_()',c);
assert.equal(link.hidden,false);
assert.equal(link.href,example);
fields['result-text'].value=fields['result-text'].value.replace(use.text,'ここは自分で書き直した文です。');
c.updateUseSource_();
assert.ok(link.hidden && !link.href);
// Automatically filled copy only. With a photographed shape the label
// must not appear twice in any of the three independently generated fields.
for (const noun of ['スーツケース','キャリーケース','キャリーバッグ']) {
  const luggage=base(['other','Ｌ字形の'+noun,'上部がくぼんだL字型です。輪郭に沿って開きます。','持ち手','階段では、上部の持ち手を使って運べます。']);
  luggage.photo_notes=['本体はミントグリーン、全体はL字形。上部に持ち手。'];
  luggage.color='ミントグリーン（薄緑）・グレー';
  assert.ok(render(luggage).title.startsWith('✨美品✨ L字型 '+noun));
  luggage.condition='底に擦れがあります。';
  luggage.mercari_condition='やや傷や汚れあり';
  luggage.title_keywords=['L字型','ファスナー'];
  const {body,title}=render(luggage);
  assert.ok(title.startsWith('✨L字型✨ '+noun+' ミントグリーン'),title);
  for (const fragment of [title,body.split('【商品名】')[0],body.split('【商品名】')[1].split('【')[0]])
    assert.equal((fragment.match(/[LＬ]字/g)||[]).length,1,fragment);
  assert.ok(body.includes(luggage.use_guide.text));
  assert.ok(body.includes('上部がくぼんだL字型の'+noun+'です。'),body);
  assert.equal(c.mainListingColor_({...luggage,photo_notes:['背景はミントグリーン。本体の色は不明。']}),undefined);
  assert.equal(c.mainListingColor_({...luggage,photo_notes:['本体は黒。']}),undefined);
  assert.equal(c.titleFeatureWords_('L字型'+noun,{...luggage,research:{model:'XY-12'}}),'L字型'+noun);
  assert.equal(c.titleFeatureWords_('L字型'+noun,{...luggage,photo_notes:['金具がL字型。']}),'L字型'+noun);
}
const fixture=base(['other','ライトスタンド','支柱の大きな固定ノブで、照明の高さを調節します。','固定ノブ','撮影時は、固定ノブでライトの高さを調節できます。']);
fixture.photo_notes=['支柱の上部に固定ノブが2個。支柱は高さ調節式。'];
const merged=c.withSourcedUse_(fixture,fixture.visual_intro,{},'other');
assert.equal(merged.split('高さ').length,2);
assert.ok(merged.includes('固定ノブが2つ') && merged.includes(fixture.use_guide.text));
for(const bad of ['固定ノブが3個。','固定ノブは破損。','固定ノブの個数は不明。','説明書に固定ノブ。'])
  assert.ok(!c.withSourcedUse_({...fixture,photo_notes:[...fixture.photo_notes,bad]},fixture.visual_intro,{},'other').includes('2つ'));
assert.ok(c.withSourcedUse_(fixture,'支柱の高さは固定ノブで調節しますが、途中で止まります。',{},'other').includes('止まります'));
const room=base(['other','肘掛け付き椅子','丸い背もたれから肘掛けまで、なだらかにつながっています。','肘掛け','読書のときに肘掛けに腕を預けられます。']);
assert.match(render(room).body,/背もたれから肘掛けまでなだらかにつながった椅子です。/);
assert.ok(!render(room).body.includes('肘掛け付き椅子の丸い背もたれから肘掛け'));
const travel=base(['other','キャリーバッグ','引き手は側面に収納できます。','持ち手','階段では、上部の持ち手を握って運べます。']);
travel.photo_notes=['上部に持ち手。側面のくぼみに引き手。長さ調節金具付きベルト。'];
const storage='上部の持ち手とは別に、引き手が側面のくぼみに収まっています。';
assert.equal(c.withSourcedUse_(travel,storage,{},'other'),'引き手は側面のくぼみに収まります。\n'+travel.use_guide.text);
assert.match(c.withSourcedUse_(travel,'上部の持ち手には擦れがあります。',{},'other'),/擦れ/);
const top=base(['men','前開きニット','無地の編み地に、首元に高さのあるリブ編みの襟と、前面の金色のファスナーが目を引きます。袖口と裾もリブで切り替えられています。','金色のフルジップ','金色のフルジップを開けて、シャツをのぞかせても素敵です。']);
top.photo_notes=['金色のフルジップ。スタンドカラー。襟・袖口・裾はリブ。'];
assert.match(c.withSourcedUse_(top,top.appeal,{},'men'),/立ち襟と袖口、裾はリブ/);
assert.match(c.withSourcedUse_(top,top.appeal.replace('袖口と裾','袖口の裏と裾'),{},'men'),/袖口の裏/);
// A use stays independent from the maker, model, quantity and condition.
// The linked sentence is not paraphrased and a warning cannot be moved.
for (const values of [
  ['撮影用照明スタンド','支柱に固定ノブが2つあります。','固定ノブ',
    '商品撮影では、固定ノブで照明の高さを被写体に合わせられます。'],
  ['アームチェア','座面は黒で、脚が外側へ開いています。','座面',
    '明るい色のテーブルに合わせると、黒い座面が映えます。'],
  ['キャリーケース','側面に持ち手があり、下部にはキャスターがあります。','キャスター',
    '駅ではキャスターで転がし、階段では持ち手に持ち替えて運べます。']
]) {
  const entry=base(['other',...values]);
  const [name,visible,part,tip]=values;
  const lead=name+'です。';
  const raw=lead+'\n\n'+visible+'\n'+tip;
  const ordered=c.prioritizeBuyerScene_(entry,raw,{});
  assert.equal(ordered,lead+'\n\n'+tip+'\n'+visible);
  assert.equal(c.prioritizeBuyerScene_(entry,ordered,{}),ordered);
  const listing=render(entry).body;
  assert.equal(listing.split(tip).length,2,listing);
  assert.ok(listing.indexOf(tip)<listing.indexOf('【商品名】'));
  for (const variation of [{modelEdited:true},{voiceConflict:true},{photo_count:2},{use_guide:null}])
    assert.equal(c.prioritizeBuyerScene_({...entry,...variation},raw,{}),raw);
  for (const warning of ['注意が必要です。','そのうち1つは固定できません。','ただし、色が違います。'])
    assert.equal(c.prioritizeBuyerScene_(entry,raw+warning,{}),raw+warning);
  assert.equal(c.prioritizeBuyerScene_(entry,raw.replace(tip,'手書きの内容です。'),{}),raw.replace(tip,'手書きの内容です。'));
}
const moveTrip=base(['other','キャリーケース','底にキャスター、上部に持ち手。','持ち手',
    '駅の構内ではキャスターで転がし、階段では上部の持ち手で運べます。']);
const movingTip=moveTrip.use_guide.text;
const leadCase='キャリーケースです。';
const withDup=leadCase+'\n\nキャスターで転がして運べます。\n'+movingTip;
assert.equal(c.prioritizeBuyerScene_(moveTrip,withDup,{}),leadCase+'\n\n'+movingTip);
const withFeature=withDup.replace('キャスターで','底にある4輪のキャスターで');
assert.match(c.prioritizeBuyerScene_(moveTrip,withFeature,{}),/底にある4輪のキャスターで/);


// Synthetic variants only. A concrete source is still required; preserve free text.
const lightCase=base(['other','撮影用Ｃスタンド',
  '支柱のノブで高さを調節し、撮影時の照明位置に合わせられます。','高さ',
  '脚の高さが違うので、複数のスタンドを使うときに隣の脚と重ねて並べられます。']);
lightCase.photo_notes=['伸縮式支柱にノブ。高さが異なるカーブした3本脚。'];
lightCase.title_keywords=['カーブした3本脚','3本脚'];
const lightCopy=render(lightCase);
assert.equal((lightCopy.title.match(/3本脚/g)||[]).length,1);
assert.match(lightCopy.body,/商品撮影や人物撮影/);
assert.equal(lightCopy.body.split(lightCase.use_guide.text).length,2);
assert.equal(c.titleFeatureWords_('13本脚 3本脚用 取付部品',lightCase),'13本脚 3本脚用 取付部品');
for (const edit of [{use_guide:null},{photo_notes:['3本脚のみ。']},{condition:'支柱が破損しています。'}])
  assert.doesNotMatch(render({...lightCase,...edit}).body,/商品撮影や人物撮影/);
const luggage=base(['other','スーツケース',
  '持ち手と、くぼみに収まる引き手を、運び方に合わせて使い分けられます。','持ち手',
  '階段では、本体の持ち手に持ち替えて運べます。']);
luggage.photo_notes=['上部に持ち手と引き手。下側にキャスター。'];
const tripCopy=render(luggage).body;
assert.match(tripCopy,/平らな道/);
assert.match(tripCopy,/くぼみに収まり/);
assert.ok(tripCopy.indexOf('平らな道')<tripCopy.indexOf(luggage.use_guide.text));
for (const note of ['上部に持ち手と引き手。','上部に持ち手と引き手。キャスターが回らない。'])
  assert.doesNotMatch(render({...luggage,photo_notes:[note]}).body,/平らな道/);
const hands={...luggage,use_guide:{...luggage.use_guide,text:'階段や段差では本体の持ち手で運べます。'}};
const joined=render(hands).body;
assert.match(joined,/平らな道では引き手を使って転がし、階段や段差では本体の持ち手で運べます。/);
assert.equal(joined.split(hands.use_guide.text).length,2);
assert.doesNotMatch(render({...hands,condition:'車輪が回りません。'}).body,/平らな道/);
assert.doesNotMatch(render({...hands,photo_notes:['引き手のみ。']}).body,/平らな道/);
const readingChair=base(['other','アームチェア','丸みのある背もたれから、左右の肘掛けがつながっています。',
  '木目','明るい木目のテーブルに合わせると、黒い座面が映えます。']);
readingChair.photo_notes=['黒い座面、左右に肘掛け。脚はライトブラウンの木目。'];
const seatCopy=render(readingChair);
assert.match(seatCopy.body,/ひと続きのアームチェアです。/);
assert.ok(seatCopy.body.includes(readingChair.use_guide.text));
assert.match(seatCopy.title,/木目の脚/);
assert.doesNotMatch(render({...readingChair,photo_notes:['座面は黒。肘掛け。背景は木目の机。']}).title,/木目の脚/);

console.log('PASS sourced use, matching product, inspection override, app-only links and unchanged titles');

// Only the generated introduction is eligible for local buyer-copy checks.
{
  const read=(s,item,extras={})=>c.buyerReading_(s,{item,photo_notes:['正面'],...extras});
  const sample='角度は調節可能です。\n角度を調整できます。';
  assert.equal(read(sample,'読書灯'),'角度は調節可能です。');
  for(const flags of [{modelEdited:true},{voiceCaution:true},{voiceConflict:true},{photo_notes:[]}]){
    assert.equal(read(sample,'読書灯',flags),sample);
  }
  for(const text of [
     '上段の角度を調整できます。\n下段の角度を調整できます。',
     '前脚の高さを調整できます。後脚の高さを調整できます。',
     '高さを調整できます。高さを調整できます。ただし別売の部品が必要です。',
     'ハンドルを取り外せます。ハンドルを取り外せません。',
     '高さを3段階で調節できます。高さを5段階で調節できます。',
     '高さを調整できます。幅を調整できます。',
     '高さを調整できます。高さを調整できます。その際には取扱書に従います。']){
    assert.equal(read(text,'撮影機材'),text);
  }
  const name='ワークチェアです。',generic='座面に腰掛けられます。';
  assert.equal(read(name+generic,'ワークチェア'),name);
  assert.equal(read(name+generic,'ワークチェア',{research:{features:[{text:generic}]}}),name+generic);
  const example='人物撮影では、被写体に合わせてライトの高さを調整できます。';
  const newStand=read('撮影用ライトスタンドです。\n'+example+'\n各段に固定ノブのある支柱を伸縮させ、照明の高さを調整できます。','撮影用ライトスタンド',{use_guide:{status:'sourced',text:example}});
  assert.equal(newStand.split('高さ').length,2);
  assert.ok(newStand.includes(example)&&newStand.includes('各段に固定ノブ')&&newStand.includes('伸縮'));
  const input='背もたれから左右の肘掛けが続き、腕を添えられます。';
  const chair=read(input,'アームチェア');
  assert.ok(chair.includes('左右の肘掛け')&&!chair.includes('添えられ'));
  assert.equal(read(chair,'アームチェア'),chair);
  const restricted='ケース側面に大きな傷があります。荷物を出し入れできます。';
  assert.equal(read(restricted,'キャリーケース'),restricted);
  console.log('PASS buyer copy preserves source, position, counts, model edits, warnings and manual input');
}

{
  const bare='ご覧いただきありがとうございます✨\n\n';
  const end='\n\n【商品名】\n品名\n\n【状態】\n目立つ傷があります。';
  const finish=(text,item,opts={})=>c.finishBuyerOpening_(bare+text+end,{item,photo_notes:[text],...opts});
  const first='肘掛け付き椅子の背もたれは上端が広く、左右の肘掛けになだらかにつながっています。';
  const clean='上端が広い背もたれから、左右の肘掛けになだらかにつながる椅子です。';
  assert.equal(finish(first,'肘掛け付き椅子'),bare+clean+end);
  assert.equal(finish(clean,'肘掛け付き椅子'),bare+clean+end);
  for(const opts of [{use_guide:{text:first}},{research:{features:[{text:first}]}},{modelEdited:true},{voiceCaution:true},{photo_notes:[]}]){
    assert.equal(finish(first,'肘掛け付き椅子',opts),bare+first+end);
  }
  const limited=first+'左の肘掛けは外れません。';
  assert.equal(finish(limited,'肘掛け付き椅子'),bare+limited+end);
  const profile='ポーチです。\n\n半月型で、内側にポケットが2つあります。';
  assert.equal(finish(profile,'ポーチ'),bare+'半月型のポーチです。\n\n内側にポケットが2つあります。'+end);
  assert.equal(finish(profile,'ポーチ',{use_guide:{text:'半月型で、内側にポケットが2つあります。'}}),bare+profile+end);
  const info='ニットです。\n襟はリブで、前中央に銀色のジップが付いています。白の無地で、袖口と裾もリブに切り替えています。';
  assert.equal(finish(info,'ニット'),bare+'白無地のニットです。\n\n襟、袖口と裾はリブです。前身頃の中央には銀色のジップが付いています。'+end);
  assert.equal(finish(info,'ニット',{modelEdited:true}),bare+info+end);
  console.log('PASS buyer copy display keeps sides, cut, colour, evidence, restrictions, faults and original form');
}
