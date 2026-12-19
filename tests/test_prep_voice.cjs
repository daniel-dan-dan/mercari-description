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
assert.equal(v.apply(ai,undefined,'other').other_review.operation,'動作未確認です。');
console.log('PASS combined measurement and inspection voice entry, edit, restore, item isolation, evidence and denials');
