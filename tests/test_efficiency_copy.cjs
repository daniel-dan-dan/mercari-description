'use strict';
// Generated fields are corrected. A seller's edits and real defects must survive.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const nodes=new Map();
const title={value:''}, text={value:''};
nodes.set('result-section',{hidden:false});
nodes.set('title-text',title);nodes.set('result-text',text);
const ctx={__MERCARI_TEST__:true,console,URL,localStorage:{getItem:()=>null},document:{getElementById:id=>nodes.get(id)||null}};
ctx.window=ctx;vm.createContext(ctx);
const run=code=>vm.runInContext(code,ctx);
run(['catalog-data.js','prep-voice.js','app.js'].map(file=>fs.readFileSync(file,'utf8')).join('\n'));
run('getSelectedProductGender=()=>"other";isProductInputLocked_=()=>false;scheduleSave=()=>{};updateDraftChecklist=()=>{};');
const h=ctx.MercariAppTestHooks, v=ctx.MercariPrepVoice;
const url='https://fixture.invalid/model';
const data={
  brand:'テスト',item:'扇風機 AB-102 リモコン付き',condition:'前面に目立つ傷や汚れはありません。\nまだまだ十分にご利用いただけるお品です。',
  mercari_condition:'目立った傷や汚れなし',title_keywords:['リモコン付き','美品','オーバーサイズ','大きいサイズ','扇風機'],
  visual_intro:'青いボディです。\n横に丸いダイヤルがあります。動作確認済みです。',other_template_version:1,
  research:{status:'verified',manufacturer:'テスト',model:'AB-102',sources:[{url}],
    features:['青いボディです。','首振りができます。','リモコンで風量を変えられます。','詳しくは取扱説明書をご覧ください。','ローラー付きです。','軸を回転できます。'].map(text=>({text,source_url:url})),
    standard_accessories:['リモコン','取扱説明書','組立部品 120035','ローラー'].map((name,i)=>({name,source_url:url,observation:i===0?'pictured':'unknown'}))}
};
const render=info=>{title.value=h.buildMercariTitle(info); text.value=h.buildDescription(info,'',title.value,'other');return text.value};
let ai=v.apply(data,{},'other');
const first=render(ai);
assert.match(title.value,/AB-102 リモコン付き/);
assert.doesNotMatch(title.value,/オーバーサイズ|大きいサイズ|美品/);
assert.doesNotMatch(first,/組立部品|120035|詳しくは|動作確認済み|ローラー付き/);
assert.equal(first.match(/青いボディです。/g).length,1);
assert.ok(first.includes('青いボディです。\n横に丸いダイヤルがあります。'));
assert.match(first,/リモコンで風量/);
assert.doesNotMatch(first,/要確認：|取扱説明書|ローラー/);
assert.match(first,/【付属品】\n・リモコン\n\n/);
assert.ok(first.endsWith('【購入元】\n大手リサイクルショップ'));
assert.equal(ctx.missingTitleWordsInDescription_().length,0);
function show(info) {
  render(info);
  info.generatedTitle=info.title=title.value;
  info.generatedName=h.buildDescriptionProductName(info,title.value);
  info.description=text.value;
  ctx.fixture=info;
  run('lastAiData=fixture');
  h.restoreOtherReview_(info);
}
// Reopen a previously checked item with its old accessory selections.
const change=(i,value)=>{ctx.fixture.other_review.choices[i]=value;show(ctx.fixture)};
const roundTripDraft=()=>{
  const payload=h.buildDraftPayload_({title:title.value,description:text.value,photos:[]});
  assert.equal(payload.description,text.value);
  return payload.description;
};
show(ai);
change(0,'missing');
assert.doesNotMatch(text.value+title.value,/リモコンで|リモコン付き/);
assert.match(text.value,/欠品：リモコン/);
assert.match(title.value,/扇風機 AB-102/);
assert.equal(ctx.missingTitleWordsInDescription_().length,0);
change(2,'missing');
assert.match(text.value,/欠品：リモコン、組立部品 120035/);
show(v.apply(data,{},'other'));
title.value='私が編集した商品名';
text.value=text.value.replace('青いボディです。','私が入力した紹介です。').replace(/【商品名】\n[^\n]+/,'【商品名】\n本人の記録');
text.value=roundTripDraft();
assert.match(text.value,/私が入力した紹介です。/);
assert.match(text.value,/【商品名】\n本人の記録/);
assert.equal(title.value,'私が編集した商品名');
const spoken=v.apply({...data,condition:data.condition+'\n右側に傷が見られます。底部にヒビがあります。'},{
  condition:'右側に傷あり。左側に傷あり。',accessories:'リモコンなし、説明書付き、取扱説明書あり',operation:'動作確認していません'},'other');
const actual=render(spoken);
assert.match(actual,/右側に傷があります。左側に傷があります。/);
assert.equal(actual.match(/右側に傷/g).length,1);
assert.equal(actual.match(/・取扱説明書/g).length,1);
assert.match(actual,/底部にヒビがあります。/);
assert.match(actual,/欠品：リモコン/);
assert.match(actual,/【動作確認】\n動作未確認です。/);
assert.doesNotMatch(actual+title.value,/美品|リモコン付き|リモコンで|傷や汚れはありません|まだまだ十分|動作確認済み|要確認/);
for (const issue of ['右脚に亀裂','ふちに欠け','天板にヒビ','脚にがたつき']) {
  const notes=v.parse(issue+'あり。',ctx.getMeasurementDict('other'));
  assert.equal(notes.condition,issue+'あり');
  const correction=v.apply({...data,brand:'無印良品',item:'【美品】木製チェア',condition:'目立った傷や汚れのない美品です。'},
                          {...notes,operation:'通電のみ\n通電のみ確認済み'},'other');
  const result=render(correction);
  assert.equal(correction.voiceCaution,true);
  assert.ok(result.includes(issue+'があります。'));
  assert.equal(result.match(/通電のみ確認しました。/g)?.length,1);
  assert.match(title.value,/無印良品/);
  assert.doesNotMatch(result+title.value,/美品|目立った傷や汚れのない/);
}
assert.equal(v.apply(data,{condition:'亀裂なし'},'other').voiceCaution,false);
const only=render(v.apply(data,{accessories:'本体のみ',operation:'通電のみ確認'},'other'));
assert.match(only,/本体のみ/);
assert.match(only,/通電のみ確認しました。/);
assert.doesNotMatch(only+title.value,/リモコン|ローラー|動作確認済み|欠品/);
assert.match(data.item,/リモコン付き/);
const collaboration=v.apply({brand:'テスト',item:'ベビーカー 長い名前のシリーズ 小回りタイプ JA×かわいいブランド ロングネーム',
  title_keywords:['両対面式','ベビーカー'],condition:'状態は写真をご確認ください。'}, {},'other');
render(collaboration);
assert.ok(Array.from(title.value).length<=40);
assert.doesNotMatch(title.value,/×|JA JA/);
assert.match(text.value,/JA×かわいいブランド ロングネーム/);
assert.equal(text.value.match(/JA/g).length,1);
assert.equal(ctx.missingTitleWordsInDescription_().length,0);
const noList={...data,item:'スキーブーツ',title_keywords:[],research:{},photo_notes:['全体','側面'],photo_count:2};
const setExtras=value=>{ctx.fixture.other_review.extras=value;show(ctx.fixture)};
show(v.apply({...data,photo_notes:['全体','付属品']},{},'other'));
assert.doesNotMatch(text.value,/取扱説明書|ローラー|の有無は未確認/);
assert.doesNotMatch(text.value,/要確認|欠品：|組立部品/);
change(1,'missing');
assert.match(text.value,/欠品：取扱説明書/);
assert.doesNotMatch(text.value,/ローラー|の有無は未確認/);
change(3,'included');
assert.doesNotMatch(text.value,/の有無は未確認です。/);
assert.match(text.value,/・ローラー/);
show(v.apply(noList,{},'other'));
assert.doesNotMatch(text.value,/付属品|動作未確認/);
assert.doesNotMatch(text.value,/付属品はありません|確認中|欠品/);
setExtras('持ち運び用ケース');
assert.match(text.value,/【付属品】\n・持ち運び用ケース/);
setExtras('');
assert.doesNotMatch(text.value,/付属品|動作未確認/);
text.value=text.value.replace('✅即購入','【付属品】\n純正のケースが1点付属します。\n\n✅即購入');
text.value=roundTripDraft();
assert.match(text.value,/純正のケースが1点付属します。/);
for (const partial of [{photo_count:3},{photo_notes:['正面',' ']},{photo_notes:[]},{photo_notes:null}]) {
  assert.doesNotMatch(render(v.apply({...noList,...partial},{},'other')),/付属品|動作未確認/);
}
const old=v.apply(noList,{},'other');
delete old.other_review.checkedPhotos;
show(old);
assert.doesNotMatch(text.value,/付属品|動作未確認/);
setExtras('ケース');
assert.match(text.value,/【付属品】\n・ケース/);
const checked=v.apply(noList,{},'other');
checked.other_review.confirmed=true;
assert.doesNotMatch(render(checked),/付属品|動作未確認/);
assert.match(render(v.apply(noList,{accessories:'本体のみ'},'other')),/【付属品】\n・本体のみ/);
const camera=ctx.fitGeneratedTitle_('メーカー カメラ 非常に長い商品名のレンズ交換式コンパクトデジタル一眼レフ CAMERA-098A');
assert.ok(camera.endsWith('CAMERA-098A'));
assert.equal(ctx.confirmedItemName_({...ai,item:'リモコン AB-102'}),'リモコン AB-102');
console.log('PASS seller voice, body only, explicit defects, manual edits, parts list, title length, verified model and source boundaries');
