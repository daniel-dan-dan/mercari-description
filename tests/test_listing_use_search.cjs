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
console.log('PASS sourced use, matching product, inspection override, app-only links and unchanged titles');
