'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Browser-free recognition and UI fixture. No microphone, network or account.
const nodes = new Map();
const get = id => nodes.get(id);
function createElement(type) {
  return {
    type, value:'', children:[], isConnected:true, handlers:{}, classList:{ add(){}, remove(){} },
    set id(v){ this._id = v; nodes.set(v,this); }, get id(){ return this._id; },
    appendChild(child){ this.children.push(child); child.parentNode = this; },
    addEventListener(name, callback){ this.handlers[name] = callback; },
    dispatchEvent(event){ this.handlers[event.type]?.(event); },
    closest(){ return null; },
  };
}
const document = { getElementById:get, createElement };
const ctx = {console, URL, __MERCARI_TEST__:true, document, localStorage:{ getItem:()=>null },
  Event, setTimeout:()=>1, clearTimeout(){}, SpeechRecognition:class {
    start(){ctx.rec=this;} stop(){} abort(){}
  }
};
ctx.window=ctx;
vm.createContext(ctx);
const run = code => vm.runInContext(code,ctx);
run(['catalog-data.js','prep-voice.js','app.js'].map(file=>fs.readFileSync(file,'utf8')).join('\n'));
const v = ctx.MercariPrepVoice;
const dict = ctx.getMeasurementDict('other');
const read = text => v.parse(text,dict);
const source = '縦４２.５センチ 横30 高さ20 リモコン付き。電源が入ることだけ確認。右側に目立つ傷あり。';
const parsed = read(source);
assert.equal(parsed.accessories,'リモコン付き');
assert.equal(parsed.operation,'電源が入ることだけ確認');
assert.equal(parsed.condition,'右側に目立つ傷あり');
assert.equal(read('右横に2センチの傷').measurementText,'');
assert.equal(read('横に傷が2箇所').measurementText,'');
assert.equal(read('付属品はリモコン、説明書、ケース').accessories,'リモコン、説明書、ケース');
assert.equal(read('リモコンは付属しません。').accessories,'リモコンは付属しません');
assert.equal(read('リモコンがあるかどうか不明。').accessories,undefined);
assert.equal(read('リモコン付き通電のみ右側に傷あり').operation,'通電のみ');
assert.equal(read('動作確認していません').operation,'動作未確認');
assert.equal(read('動作確認済みではありません').operation,'動作確認済みではありません');
assert.equal(read('電源が入りません').operation,'電源が入りません');
assert.equal(read('付属品なし').accessories,'なし');
assert.equal(read('通電のみ').operation,'通電のみ');
assert.equal(read('動作未確認').operation,'動作未確認');
assert.equal(read('動作確認済み').operation,'動作確認済み');
assert.equal(read('梱包したら倉庫へ').review,'梱包したら倉庫へ');

for (const id of ['multi-voice-btn','multi-voice-status','category','measurement-fields','m-other_height','m-other_width','m-other_depth']) {
  createElement('input').id = id;
}
get('category').value = 'other';
const inputs = ['m-other_height','m-other_width','m-other_depth'].map(get);
get('measurement-fields').querySelectorAll=()=>inputs;
let saves = 0;
function mount(){ v.mount(createElement('div'),()=>saves++); }
function speak(rec, ...sentences) {
  const results = sentences.map(text => Object.assign([{transcript:text}], {isFinal:true}));
  rec.onresult({resultIndex:0, results});
}
mount();
ctx.startMultiVoiceInput(get('multi-voice-btn'));
const oldRec=ctx.rec;
// All dimensions may arrive before the inspection notes, including in
// consecutive final results of the same recognition event.
speak(oldRec,'縦４２.５センチ 横30 高さ20','リモコン付き。電源が入ることだけ確認。右側に目立つ傷あり。');
assert.deepEqual(inputs.map(i=>i.value),['42.5','30','20']);
assert.equal(get('prep-voice-operation').value,parsed.operation);
assert.equal(get('prep-voice-condition').value,parsed.condition);
assert.equal(get('prep-voice-accessories').value,parsed.accessories);
const oldField=get('prep-voice-condition');
oldField.value='右側に大きな傷があります。';
oldField.dispatchEvent(new Event('input'));
const productA=v.collect();
assert.equal(productA.condition,oldField.value);
assert.ok(saves>=2);
ctx.stopActiveMultiVoiceInput({clearStatus:true});
v.restore();
mount();
ctx.startMultiVoiceInput(get('multi-voice-btn'));
speak(oldRec,'付属品は説明書');
oldField.value='別の商品';
oldField.dispatchEvent(new Event('input'));
assert.equal(v.hasNotes(),false);
speak(ctx.rec,'状態','右脚に亀裂あり。','動作未確認。','リモコンなし');
assert.equal(v.collect().condition,'右脚に亀裂あり');
assert.equal(v.collect().operation,'動作未確認');
assert.equal(v.collect().accessories,'リモコンなし');
const app=ctx.MercariAppTestHooks;
const url='https://example.com/manual';
const ai={brand:'テスト',item:'本体',condition:'目立った傷や汚れはありません。\nまだまだ十分にご利用いただけるお品です。',mercari_condition:'目立った傷や汚れなし',
  title_keywords:['美品','22型'],research:{status:'verified',model:'MODEL',manufacturer:'テスト',
    sources:[{url}],standard_accessories:[{name:'リモコン',source_url:url,observation:'pictured'},{name:'説明書',source_url:url}]}
};
const form = (a,notes,audience='other')=>app.buildDescription(v.apply(a,notes,audience),'','',audience);
const outA=form(ai,productA);
assert.match(outA,/右側に大きな傷があります。/);
assert.match(outA,/【付属品】\n・リモコン\n\n【動作確認】\n通電のみ確認しました。/);
assert.doesNotMatch(outA,/動作確認済み|汚れはありません|十分にご利用|要確認|別の商品/);
assert.doesNotMatch(app.buildMercariTitle(v.apply(ai,productA,'other')),/美品/);
assert.ok(outA.endsWith('【購入元】\n大手リサイクルショップ'));
assert.equal(ai.other_review,undefined);
assert.match(ai.condition,/汚れはありません/);
const outB=form(ai,v.collect());
assert.match(outB,/欠品：リモコン/);
assert.match(outB,/動作未確認です/);
assert.doesNotMatch(outB,/・リモコン|通電のみ|動作確認済み/);
assert.doesNotMatch(form(ai,read('付属品なし')),/・リモコン/);
assert.doesNotMatch(form(ai,read('個人用メモです。たぶん動作確認済み')),/個人用メモ|動作確認済み/);
assert.match(form({...ai,condition:'右下に破損があります。'},productA),/右下に破損があります。/);
const garment=form({...ai,item:'コート'},read('付属品ベルトなし。状態は袖口に傷があります。'),'women');
assert.match(garment,/【付属品】\nベルトなし/);
assert.match(garment,/フォロー割/);
assert.doesNotMatch(garment,/動作確認/);
assert.doesNotMatch(form(ai,{},'men'),/【付属品】|【動作確認】/);
v.restore(JSON.parse(JSON.stringify(productA)));
mount();
assert.equal(get('prep-voice-condition').value,productA.condition);
assert.equal(get('prep-voice-accessories').value,productA.accessories);
assert.equal(v.apply(ai,undefined,'other').other_review.operation,'');
const machine={...ai,item:'扇風機'};
assert.match(form(machine,{}),/【動作確認】\n動作確認済です。\n\n/);
assert.doesNotMatch(form(machine,read('たぶん動作確認済み')),/動作確認済/);
assert.doesNotMatch(form(machine,read('通電のみ確認')),/動作確認済/);
assert.doesNotMatch(form(machine,read('動作未確認')),/動作確認済/);
const usageLine='ちょっとした空き時間の運動に、ぜひお役立てください。';
const stepper={...ai,item:'ステッパー',condition:'本体に目立つ傷はありません。\n'+usageLine};
assert.equal(v.apply(stepper,{},'other').condition,'本体に目立つ傷はありません。');
assert.equal(v.apply(stepper,{condition:'ペダルに傷なし'},'other').condition,'ペダルに傷なし。');
const grip='持ち手に目立つ破れはありません。';
assert.equal(v.apply({...stepper,condition:grip+'\n'+usageLine},{},'other').condition,grip);
for (const memo of [{condition:'ペダルに亀裂あり'}, {operation:'通電のみ'}, {operation:'動作未確認'},
                    {operation:'ペダルが動きません'}, {accessories:'ハンドル欠品'}]) {
  const updated = v.apply(stepper,memo,'other');
  assert.ok(!updated.condition.includes(usageLine));
  if (['通電のみ','動作未確認'].includes(memo.operation)) {
    assert.equal(updated.condition,'本体に目立つ傷はありません。');
    assert.doesNotMatch(form(stepper,memo),/動作確認済|ぜひお役立て/);
  } else {
    assert.doesNotMatch(updated.condition,/お譲り|ぜひお役立て/);
  }
  if (memo.condition) assert.match(updated.condition,/ペダルに亀裂があります。/);
}
assert.doesNotMatch(v.apply({...stepper,mercari_condition:'全体的に状態が悪い'},{},'other').condition,/雨の日/);
assert.match(v.apply({...stepper,condition:'右側にひびがあります。\n'+usageLine},{operation:'通電のみ'},'other').condition,/右側にひびがあります。/);
console.log('PASS combined measurement and inspection voice entry, edit, restore, item isolation, evidence and denials');

const seat={item:'ダイニングチェア 2脚セット',mercari_condition:'やや傷や汚れあり',
  condition:'左側の椅子は、背もたれの右端に表面の傷みがあります。\n毎日の食卓に迎えていただけたら嬉しいです。'};
const other='それ以外に目立った傷や汚れはありません。';
const confirmedSeat=v.apply(seat,{condition:other+'使用に問題ありません。'},'other');
assert.equal(confirmedSeat.condition,'左側の椅子は、背もたれの右端に表面の傷みがありますが、それ以外に目立った傷や汚れはなく、まだまだ十分にご使用いただけるお品です。');
assert.doesNotMatch(app.buildMercariTitle(confirmedSeat),/美品/);
assert.equal(v.apply(seat,{},'other').condition,seat.condition.split('\n')[0]);
const pair={...seat,condition:'左の椅子は座面の右手前に傷みがあります。\nお揃いでお探しの方はぜひご検討ください。'};
assert.equal(v.apply(pair,{},'other').condition,pair.condition.split('\n')[0]);
assert.equal(v.apply(pair,{condition:other},'other').condition,'左の椅子は座面の右手前に傷みがありますが、それ以外に目立った傷や汚れはありません。');
assert.doesNotMatch(v.apply(pair,{accessories:'ネジ欠品'},'other').condition,/お揃い/);
assert.match(v.apply(pair,{condition:'使用可能です。'},'other').condition,/傷みがありますが、まだまだ十分にご使用/);
const own='左側の椅子の座面前縁の中央に2箇所の色あせがあります。';
assert.ok(v.apply(pair,{condition:own},'other').condition.includes(own));
const boots={item:'ブーツ',condition:'つま先に擦り傷があります。\nサイズの合う方に、ぜひ履いていただきたい一足です。'};
assert.equal(v.apply(boots,{},'other').condition,boots.condition.split('\n')[0]);
for (const trace of ['擦れ跡','スレ跡']) {
  const spot='片方のつま先に白い'+trace;
  const marked={item:'スキーブーツ',condition:spot+'があります。'};
  assert.equal(v.apply(marked,{},'other').condition,marked.condition);
  assert.equal(v.apply(marked,{condition:other},'other').condition,spot+'がありますが、'+other);
  const confirmed=spot+'がありますが、それ以外に目立った傷や汚れはなく、まだまだ十分にご使用いただけるお品です。';
  const seller={condition:other+'使用に問題ありません。'};
  assert.equal(v.apply(marked,seller,'other').condition,confirmed);
  assert.equal(v.apply(marked,read(spot+'あり。'+seller.condition),'other').condition,confirmed);
  assert.doesNotMatch(v.apply(marked,{...seller,operation:'動作未確認'},'other').condition,/まだまだ/);
}
assert.doesNotMatch(v.apply(seat,{},'other').condition,/それ以外に|ご使用いただける/);
assert.doesNotMatch(v.apply(seat,{condition:other},'other').condition,/ご使用いただける/);
for(const notes of [{operation:'通電のみ'},{operation:'動作未確認'},{operation:'電源が入りません'},{accessories:'部品欠品'},
          {condition:'脚に亀裂があります。'},{condition:'がたつきあり。'},{review:'不明です。'}]){
  const data=v.apply(seat,{...notes,condition:other+'使用に問題ありません。'+(notes.condition||'')},'other');
  assert.doesNotMatch(data.condition,/十分にご使用|長くご愛用/);
  assert.match(data.condition,/表面の傷み/);
}
const device={item:'扇風機',condition:'本体に傷があります。\n気に入ってくださる方にお譲りできれば嬉しいです。'};
assert.doesNotMatch(form(device,{}),/十分にご使用/);
assert.match(form(device,{operation:'動作確認済',condition:other}),/傷がありますが、それ以外に目立った傷や汚れはなく、まだまだ十分にご使用/);
console.log('PASS buyer-friendly endings with seller evidence only, never from a default operation label');
assert.equal(v.apply(seat,read('それ以外に目立った傷や汚れはありません。使用に問題ありません。'),'other').condition,confirmedSeat.condition);

const clean='目立った傷や汚れはなく、全体的に綺麗な状態です。';
const good={...ai,item:'シャツ',condition:clean,mercari_condition:'目立った傷や汚れなし'};
for (const notes of [{},{condition:clean},read(clean)]) {
  const edited=v.apply({...good,condition:clean+'\nまだまだ十分に着ていただけるお品です。'},notes,'men');
  assert.equal(edited.condition,clean);
  assert.equal(edited.voiceCaution,false);
  assert.match(app.buildMercariTitle(edited),/^✨美品✨/);
}
const amended=v.apply(good,{condition:'右袖に傷あり'},'men');
assert.doesNotMatch(amended.condition,/全体的に綺麗/);
assert.match(amended.condition,/右袖に傷があります/);
const worn=v.apply({...good,condition:'右袖に傷があります。\n気に入ってくださる方にお譲りできれば嬉しいです。'},{condition:other+'使用に問題ありません。'},'men');
assert.match(worn.condition,/右袖に傷がありますが、それ以外に目立った傷や汚れはなく、まだまだ十分にご愛用いただけるお品です。/);
console.log('PASS clean condition ends once, damage and seller-confirmed closing preserved');

const mark='持ち手に擦り傷があります。';
const detail='内側に目立つ汚れはありません。';
const observed={item:'トートバッグ',condition:mark+'\n'+detail,mercari_condition:'やや傷や汚れあり'};
assert.equal(v.apply(observed,{},'other').condition,'持ち手に擦り傷がありますが、'+detail);
const separatePair='左の椅子は背もたれに傷があります。右の椅子の座面には目立つ汚れはありません。';
assert.equal(v.apply({...observed,item:'チェア',condition:separatePair},{},'other').condition,separatePair);
const newEvidence={condition:other+'使用に問題ありません。'};
const noCanned={...observed,condition:mark};
assert.equal(v.apply(noCanned,newEvidence,'other').condition,'持ち手に擦り傷がありますが、それ以外に目立った傷や汚れはなく、まだまだ十分にご使用いただけるお品です。');
assert.equal(v.apply(noCanned,{},'other').condition,mark);
assert.equal(v.apply({...noCanned,condition:'持ち手に擦り傷がありますが、気に入ってくださる方にお譲りできれば嬉しいです。'}, {},'other').condition,mark);
assert.equal(v.apply(noCanned,{condition:other},'other').condition,'持ち手に擦り傷がありますが、'+other);
assert.doesNotMatch(v.apply(observed,{condition:'内側にシミあり'},'other').condition,/目立つ汚れはありません/);
assert.doesNotMatch(v.apply(noCanned,{operation:'未確認'},'other').condition,/十分|嬉しい/);
const joined={...observed,condition:'持ち手に擦り傷がありますが、内側は綺麗な状態です。'};
const corrected=v.apply(joined,{condition:'内側にシミあり'},'other').condition;
assert.doesNotMatch(corrected,/内側は綺麗/);
assert.match(corrected,/持ち手に擦り傷があります。内側にシミがあります/);
assert.equal(v.apply(joined,newEvidence,'other').condition,v.apply(noCanned,newEvidence,'other').condition);
assert.doesNotMatch(v.apply({...noCanned,photo_notes:['要修理']},newEvidence,'other').condition,/まだまだ/);
console.log('PASS localized observations, no canned wishes and no invented usage claims');

// Synthetic observations. A close-up can justify a good detail about the
// photographed part, not a clean bill of health for the pair or its use.
{
  const scuff='片方のつま先に擦れ跡があります。';
  const shape='奥の履き口はきれいです。';
  const note='手前の靴のつま先に擦れ跡。'+shape+'要確認：サイズ・素材の表示と靴底全体は写っていません。';
  const sample={item:'ブーツ',condition:scuff,photo_count:1,photo_notes:[note],mercari_condition:'やや傷や汚れあり'};
  const extract=(data,notes={})=>{
    const lines=form(data,notes).split('【状態】\n')[1].split('\n\n')[0].split('\n');
    assert.equal(lines.pop(),'詳細は写真をご確認ください');
    return lines.join('\n');
  };
  const added=scuff+'\n'+shape;
  assert.equal(extract(sample),added);
  assert.equal(extract({...sample,condition:added}),added);
  // Naming a detail of the same part is not a second condition assessment.
  // Both the generated sentence and a later seller correction must survive.
  const trim='袖口はきれいです。';
  const sleeve={...sample,item:'ジャケット',condition:'裾にシミがありますが、'+trim,
    photo_notes:['全体、袖口に小さなボタン／裾にシミ。'+trim+'要確認：品番の表記が写っておらず、品番は不明。']};
  assert.equal(extract(sleeve),sleeve.condition);
  assert.equal(extract({...sleeve,condition:'裾にシミがあります。'}),'裾にシミがあります。\n'+trim);
  assert.equal(extract(sleeve,{condition:'袖口に破れあり'}),'裾にシミがあります。袖口に破れがあります。');
  for (const note of ['要確認：品番の表記が写っておらず、動作は不明。','袖口に小さなボタンのほつれ。',
      '袖口に小さなボタン／袖口に変色あり。','袖口が伸びています。','要確認：素材は不明、破損の有無。']) {
    assert.equal(extract({...sleeve,photo_notes:[trim+note]}),'裾にシミがあります。',note);
  }
  assert.equal(extract({...sample,condition:clean}),clean);
  assert.equal(sample.condition,scuff);
  assert.deepEqual(sample.photo_notes,[note]);
  assert.equal(extract({...sample,condition:scuff+'\n奥の履き口の形は保たれています。',photo_notes:['奥の履き口の形は保たれています。']}),scuff);
  for (const unsafe of ['奥の履き口の形は保たれています。','履き口の形は保たれていません。','履き口の形が保たれているようです。',
      '要確認：履き口の形は保たれています。','履き口の形は保たれていますか？','つま先は綺麗です。',
      '内側に目立つ破れはありません。','説明書の見本／履き口の形は保たれています。',
      shape+'履き口の縁に傷あり。',shape+'要確認：破れの有無。',shape+'ベルト欠品。']) {
    assert.equal(extract({...sample,photo_notes:[unsafe]}),scuff,unsafe);
  }
  assert.equal(extract({...sample,photo_count:2}),scuff);
  assert.equal(extract({...sample,photo_count:2,photo_notes:[shape,'別角度の全景']}),scuff);
  assert.equal(extract({...sample,photo_count:2,photo_notes:['印字が薄れています。','印字は鮮明に残っています。']}),scuff);
  for(const condition of [scuff,added]) {
    for(const seller of [{operation:'動作未確認'},{operation:'電源が入りません'},{accessories:'ベルトなし'}]) {
      assert.equal(extract({...sample,condition},seller),scuff);
    }
    const corrected=extract({...sample,condition},{condition:'履き口にシミあり'});
    assert.equal(corrected,scuff+'履き口にシミがあります。');
  }
  const coat={...sample,item:'コート',condition:'裾に汚れがあります。',photo_notes:['胸元の刺繍は鮮明に残っています。']};
  for (const audience of ['men','women']) {
    assert.match(form(coat,{},audience),/【状態】裾に汚れがあります。\n胸元の刺繍は鮮明に残っています。\n詳細は写真をご確認ください\n\n/);
  }
}
console.log('PASS condition uses one localized photo fact and respects subsequent inspection');

// Measurements must be a single unambiguous centimetre value.
for (const sample of ['高さ5.5インチ','縦12.5ミリ','横2.5mm','横30〜32センチ','横30cmから32cm','横2.5箇所','横二十点五ミリ']) {
  const entry=read(sample);
  assert.equal(entry.measurementText,'',sample);
  assert.ok(entry.review, sample);
}
for (const [sample,expected] of [['縦二十・五センチ',20.5],['縦四二点五',42.5],['縦二十点5',20.5],['縦20点五',20.5],
  ['横百二十点五',120.5],['縦一〇五センチ',105],['横30.5cm',30.5],['高さ四十てん五',40.5]]) {
  assert.equal(ctx.parseMeasurementUtterances(read(sample).measurementText)[0]?.value,expected,sample);
}
assert.equal(read('横30.5ミリ 高さ50センチ').measurementText,'高さ50センチ');
for (const note of ['充電ができません','電源がつきません','使用できません','点灯しない','ボタンが効かず','確認はできていません','動作の確認ができず','使えません']) {
  const text=form(machine,read(note));
  assert.doesNotMatch(text,/動作確認済|動作良好/,note);
  assert.ok(text.includes(note) || text.includes('動作未確認です。'),note);
  const fromCondition=form(machine,{condition:note});
  assert.doesNotMatch(fromCondition,/動作確認済/,note);
}
const contradictory=v.apply({...machine, title_keywords:['動作確認済み','完動品']},
  {condition:'充電ができません。',operation:'動作確認済み'},'other');
assert.equal(contradictory.voiceConflict,true);
assert.doesNotMatch(app.buildMercariTitle(contradictory),/完動品|動作確認済/);
assert.doesNotMatch(app.buildDescription(contradictory,'','','other'),/動作確認済/);
assert.match(app.buildDescription(contradictory,'','','other'),/充電ができません/);
assert.match(form(machine,read('動作確認済み、充電ができません')),/充電ができません/);
assert.doesNotMatch(form(machine,read('動作確認済み、充電ができません')),/動作確認済/);
assert.match(form(machine,{},'other'),/動作確認済です。/);
assert.match(form(machine,{condition:'異音はありません。'}),/動作確認済です。/);
for (const note of ['充電不可','充電が出来ません','作動せず','電源が点きません','電源が入りづらい',
  '電源が入ったり入らなかったりします','モーターが回りません','バッテリーが膨らんでいます',
  '動作は確認しておらず現状品です','動作チェックが出来ていません','動作確認が取れていません',
  '通電に関しては未実施']) {
  for (const text of [form({...machine,condition:note},{}),form(machine,read(note)),
    form(machine,{condition:note,operation:'動作確認済み'})]) {
    assert.doesNotMatch(text,/動作確認済|動作良好|まだまだ十分/,note);
    assert.ok(text.includes(note) || text.includes('動作未確認です。'),note);
  }
}
for (const note of ['電池の膨らみはありません','バッテリーの膨らみがありません','モーターが回ります']) {
  assert.match(form(machine,{condition:note}),/動作確認済です。/,note);
}
assert.doesNotMatch(form({item:'スニーカー'},{}),/動作確認/);
console.log('PASS voice measurements and operation exceptions');
