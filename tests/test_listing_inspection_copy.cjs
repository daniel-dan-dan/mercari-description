'use strict';
// Pure fixtures. No microphone, network, Mac service or account.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const nodes=new Map();
const get=id=>{
  if (!nodes.has(id)) nodes.set(id,{id,value:'',dataset:{},hidden:false,innerHTML:'',classList:{toggle(){},add(){},remove(){}},
    querySelector:()=>({textContent:''}),querySelectorAll:()=>[]});
  return nodes.get(id);
};
const ctx={__MERCARI_TEST__:true,crypto:webcrypto,console,URL,localStorage:{getItem:()=>null,setItem(){}},
  document:{getElementById:get,querySelectorAll:()=>[],querySelector:()=>null}};
ctx.window=ctx;vm.createContext(ctx);
const run=code=>vm.runInContext(code,ctx);
run(['catalog-data.js','prep-voice.js','app.js'].map(f=>fs.readFileSync(f,'utf8')).join('\n'));
run("let testGender='other'; getSelectedProductGender=()=>testGender; setSelectedProductGender=v=>{testGender=v;};"+
    "renderMeasurements=updateSizeSuggestion=renderPreviews=renderFinalSize=scheduleSave=updateGenerateButton="+
    "updatePhotoSummary=renderTemporaryDrafts_=positionListingPrice_=setInventoryReference_=updateMercariSizeNote=()=>{}; "+
    "setSelectedMercariCategoryKey=v=>{el('m-category').value=v;}; updateDraftChecklist=()=>{};");
const v=ctx.MercariPrepVoice,dict=ctx.getMeasurementDict('other');
const text=get('result-text'),title=get('title-text'),state=get('m-condition');
const url='https://example.invalid/fan';
const sample={brand:'テスト',brand_en:'TEST',item:'扇風機 FAN-102 リモコン付き',condition:'目立った傷や汚れはありません。',
  material:'---',tag_size:'---',color:'白',appeal:'---',mercari_condition:'目立った傷や汚れなし',mercari_category_key:'unknown',
  title_keywords:['リモコン付き','卓上'],photo_notes:['全体','銘板'],visual_intro:'白い扇風機です。',
  research:{status:'verified',manufacturer:'テスト',model:'FAN-102',sources:[{url}],
    features:[{text:'風量を3段階で切り替えられます。',source_url:url},{text:'リモコンで操作できます。',source_url:url}],
    standard_accessories:['リモコン','取扱説明書'].map((name,i)=>({name,source_url:url,observation:i?'unknown':'pictured'}))}};
const bytes='A'.repeat(100)+'x'+'B'.repeat(100);
function generate(data=sample,gender='other',notes={}) {
  ctx.photos=[{mediaType:'image/jpeg',base64:bytes},{mediaType:'image/jpeg',base64:'Qw=='}];
  run("currentProductWorkflowId='fixture';uploadedImages=photos;");
  ctx.setSelectedProductGender(gender);
  get('category').value=gender==='other'?'other':'tops';
  v.restore(notes);
  ctx.applyDescriptionResult_(JSON.stringify(data),ctx.photos,ctx.collectMeasurements(),gender);
}
const update=notes=>{v.restore(notes);return ctx.syncInspectionNotes_();};
const editedFan={...sample,reviewed_intro:'リモコンで風量を3段階に切り替えられるので、席を立たずに調節できます。'};
generate(editedFan);
assert.deepEqual(text.value.split('\n\n【商品名】')[0],'ご覧いただきありがとうございます✨\n\nテストの扇風機「FAN-102」です。\n\n'+editedFan.reviewed_intro);
assert.match(text.value,/【付属品】\n・リモコン/);
assert.equal(update({operation:'電源が入りません',accessories:'本体のみ'}),true);
assert.doesNotMatch(text.value,/席を立たずに|リモコン|動作確認済/);
assert.match(text.value,/電源が入りません/);
assert.equal(update({}),true);
assert.match(text.value,/席を立たずに/);
ctx.restoreState(JSON.parse(JSON.stringify(ctx.collectState())));
text.value=text.value.replace(editedFan.reviewed_intro,'自分の紹介です。');
assert.equal(update({operation:'通電のみ'}),true);
assert.match(text.value,/自分の紹介です/);
assert.doesNotMatch(text.value,/席を立たずに|動作確認済/);
generate(editedFan);
title.value='テスト 扇風機 FAN-103';
ctx.finalizeMercariTitleEditing_();
assert.doesNotMatch(text.value,/席を立たずに|FAN-102|3段階/);
assert.equal(update({operation:'動作確認済み'}),true);
assert.doesNotMatch(text.value,/席を立たずに|FAN-102|3段階/);
assert.equal(run('lastAiData.copyBasis.fields.reviewed_intro'),undefined);
const spoken=s=>v.parse(s,dict);
for(const [input,missing] of [['電源は入りますが、ボタンが反応しません。','ボタンが反応しません'],
  ['通電のみ確認。音が出ません。','音が出ません'],['通電のみです。ボタンが効きません。','ボタンが効きません'],
  ['動作確認済みですが、画面が映らない','画面が映らない']]) {
  const notes=spoken(input);
  assert.ok(notes.operation.includes(missing));
  generate(sample,'other',notes);
  assert.ok(text.value.includes(missing));
  assert.doesNotMatch(text.value,/動作確認済|入りますが。/);
}
for(const input of ['本体のみです。','本体だけです','本体のみになります','付属品はございません']) {
  generate(sample,'other',spoken(input));
  assert.match(text.value,/・本体のみ/);
  assert.doesNotMatch(title.value+text.value,/リモコン|取扱説明書/);
}
for (const input of ['リモコンなし、リモコンあり','本体のみ。リモコン付き。','付属品は未確認']) {
  generate(sample,'other',spoken(input));
  assert.equal(run('lastAiData.voiceConflict'),true);
  assert.doesNotMatch(title.value+text.value,/リモコン付き|・リモコン|・未確認|・本体のみ/);
}
generate(sample,'other',{operation:'通電のみ確認\n動作確認済み'});
assert.doesNotMatch(text.value,/動作確認済/);
assert.match(text.value,/通電のみ確認しました/);
assert.equal(spoken('たぶん電源が入りません').operation,undefined);
generate();
assert.match(text.value,/【動作確認】\n動作確認済です。\n\n/);
assert.equal(run('lastAiData.other_review.operation'),'');
assert.equal(run('lastAiData.other_review.sellerOperation'),undefined);
assert.equal(update({operation:'動作未確認'}),true);
assert.doesNotMatch(text.value,/動作確認済/);
assert.match(text.value,/【動作確認】\n動作未確認です。/);
assert.equal(update({}),true);
assert.match(text.value,/【動作確認】\n動作確認済です。\n\n/);
assert.equal(update({review:'たぶん電源が入りません'}),true);
assert.doesNotMatch(text.value,/動作確認済|たぶん/);
assert.equal(update({}),true);
assert.equal(update({condition:'電源が入りません'}),true);
assert.doesNotMatch(text.value,/動作確認済/);
assert.match(text.value,/電源が入りません/);
generate();
const prior=JSON.parse(JSON.stringify(ctx.collectState()));
delete prior.lastAiData.generatedNotice;
prior.result=prior.lastAiData.description=text.value.replace('動作確認済です。','動作確認済');
ctx.restoreState(prior);
assert.match(text.value,/【動作確認】\n動作確認済\n\n/);
assert.equal(update({operation:'通電のみ'}),true);
assert.match(text.value,/【動作確認】\n通電のみ確認しました。/);
assert.doesNotMatch(text.value,/動作確認済/);
generate();
const legacy=JSON.parse(JSON.stringify(ctx.collectState()));
legacy.lastAiData.other_review.operation='動作未確認です。';
legacy.result=legacy.lastAiData.description=text.value.replace('動作確認済です。','動作未確認です。');
ctx.restoreState(legacy);
assert.equal(update({accessories:'リモコンあり'}),true);
assert.match(text.value,/【動作確認】\n動作未確認です。/);
assert.doesNotMatch(text.value,/動作確認済/);
for(const [t,d] of [['AB-1','AB-10'],['1.5L','15L'],['15L','1.5L'],['XL','XXL'],['M','SAMPLE'],['2脚','12脚'],['12','12.5'],['FAN-102','FAN-102A']]){
  title.value=t;text.value='【商品名】\n'+d+'\n\n【状態】'+t;
  assert.deepEqual([...ctx.missingTitleWordsInDescription_()],[t]);
}
title.value='ABC-10 1.5L 2脚 XL';text.value='【商品名】\nＡＢＣ－１０ １．５Ｌ 椅子２脚 ＸＬサイズ';
assert.deepEqual([...ctx.missingTitleWordsInDescription_()],[]);
generate();
const updated={condition:'右脚にひび割れあり',operation:'通電のみ',accessories:'本体のみです'};
assert.equal(update(updated),true);
assert.match(text.value,/右脚にひび割れがあります/);
assert.doesNotMatch(text.value+title.value,/リモコン|取扱説明書|目立った傷や汚れはありません/);
assert.match(text.value,/通電のみ確認しました/);
assert.match(text.value,/【購入元】\n大手リサイクルショップ$/);
assert.equal(update(updated),true);
assert.equal(text.value.match(/通電のみ/g).length,1);
const stored=JSON.parse(JSON.stringify(ctx.collectState()));
assert.ok(!JSON.stringify(stored.lastAiData).includes(bytes));
generate();
ctx.restoreState(stored);
assert.equal(update({...updated,operation:'動作確認済み'}),true);
assert.match(text.value,/動作確認済みです/);
assert.doesNotMatch(text.value,/通電のみ/);
assert.equal(update({}),true);
assert.match(text.value,/リモコン付き/);
assert.doesNotMatch(text.value,/ひび割れ/);
text.value=text.value.replace('目立った傷や汚れはありません。','自分で書いた状態です。');
title.value='自分で編集したタイトル';
assert.equal(update(updated),true);
assert.match(text.value,/自分で書いた状態です/);
assert.match(text.value,/通電のみ/);
assert.equal(title.value,'自分で編集したタイトル');
generate(sample,'other',{accessories:'リモコンなし'});
run('lastAiData.other_review.manualAccessories=true');
// Editing the description directly takes precedence over later voice notes.
text.value=text.value.replace('動作確認済です。','音量ボタンの反応が悪いです。');
assert.equal(update({operation:'動作確認済み',condition:'右側に傷あり',accessories:'リモコンあり'}),true);
assert.match(text.value,/音量ボタンの反応が悪いです/);
assert.match(text.value,/欠品：リモコン/);
assert.doesNotMatch(text.value+title.value,/リモコン付き|動作確認済/);
assert.match(text.value,/右側に傷があります/);
generate();
const original=text.value;
run("currentProductWorkflowId='different'");
assert.equal(update(updated),false);
run("currentProductWorkflowId='fixture';uploadedImages[0].base64=uploadedImages[0].base64.replace('x','y');");
assert.equal(update(updated),false);
assert.equal(text.value,original);
generate();
get('inventory-uuid-input').value='inv_' + require('node:crypto').randomUUID();
assert.equal(update(updated),true);
get('inventory-uuid-input').value='inv_' + require('node:crypto').randomUUID();
assert.equal(update({operation:'動作確認済み'}),false);
get('inventory-uuid-input').value='';
generate();
text.value=text.value.replace(/【商品名】\n[^\n]+/,'【商品名】\nテスト 扇風機 FAN-103 2台セット 白');
title.value='テスト 扇風機 FAN-103 白';
ctx.finalizeMercariTitleEditing_();
ctx.syncDescriptionProductNameFromTitle_();
assert.match(text.value,/FAN-103 2台セット 白/);
assert.doesNotMatch(text.value,/FAN-102|3段階|リモコンで/);
assert.equal(run('lastAiData.research.status'),'needs_review');
assert.deepEqual([...ctx.missingTitleWordsInDescription_()],[]);
assert.equal(update({operation:'通電のみ'}),true);
assert.doesNotMatch(text.value,/FAN-102|3段階|リモコンで/);
generate();
title.value='テスト 扇風機 FAN-103';
ctx.finalizeMercariTitleEditing_();
assert.match(text.value,/【商品名】\nテスト 扇風機 FAN-103/);
assert.doesNotMatch(text.value,/FAN-102|3段階/);
generate({...sample,item:'扇風機'});
assert.doesNotMatch(title.value,/FAN-102/);
title.value+=' FAN-103';
ctx.finalizeMercariTitleEditing_();
assert.match(text.value,/FAN-103/);
assert.doesNotMatch(text.value,/FAN-102|3段階/);
generate();
title.value+=' 2台';
ctx.finalizeMercariTitleEditing_();
assert.match(text.value,/3段階/);
assert.equal(run('lastAiData.research.status'),'verified');
generate();
assert.match(text.value,/テストの扇風機「FAN-102」です。\n\n色は白です。/);
text.value=text.value.replace('色は白です。','自分の紹介文です。');
title.value='テスト 扇風機 XF-987';
ctx.finalizeMercariTitleEditing_();
assert.doesNotMatch(text.value,/3段階|FAN-102/);
assert.match(text.value,/自分の紹介文です/);
const garment={...sample,item:'コート',research:undefined,title_keywords:['ウール'],material:'ウール',
  tag_size:'L',mercari_condition:'新品、未使用',mercari_category_key:'men_shirt',appeal:'着心地のよい一着です。'};
generate();
assert.match(title.value,/^✨美品✨/);
state.value='未使用に近い';ctx.syncConditionNotice_();
assert.match(title.value,/^✨未使用級✨/);
assert.doesNotMatch(text.value,/未使用級/);
state.value='やや傷や汚れあり';ctx.syncConditionNotice_();
assert.doesNotMatch(title.value,/美品|未使用級/);
assert.equal(update({operation:'通電のみ'}),true);
assert.doesNotMatch(title.value,/美品|未使用級/);
title.value='私のタイトル';
state.value='未使用に近い';ctx.syncConditionNotice_();
assert.equal(title.value,'私のタイトル');
generate();
assert.match(text.value,/梱包して発送いたします。\n※あくまで自宅保管の中古品/);
state.value='新品、未使用';ctx.syncConditionNotice_();
assert.match(text.value,/梱包して発送いたします。\n※自宅保管品にご理解/);
assert.doesNotMatch(text.value,/中古品/);
state.value='やや傷や汚れあり';ctx.syncConditionNotice_();
assert.match(text.value,/自宅保管の中古品/);
text.value=text.value.replace('自宅保管の中古品','私の手入力');
state.value='新品、未使用';ctx.syncConditionNotice_();
assert.match(text.value,/私の手入力/);
for (const audience of ['women','men']) {
  generate(garment,audience);
  assert.doesNotMatch(text.value,/梱包|自宅保管/);
  assert.match(text.value,/✅即購入OKです！\n\n【購入元】/);
  state.value='やや傷や汚れあり';ctx.syncConditionNotice_();
  assert.doesNotMatch(text.value,/梱包|自宅保管/);
}
generate(garment,'men');
assert.deepEqual([...ctx.getCurrentListingAdvice_()],[]);
text.value=text.value.replace('✅即購入OKです！','✅即購入OKです！\n私の手入力');
state.value='やや傷や汚れあり';ctx.syncConditionNotice_();
assert.match(text.value,/私の手入力/);
assert.equal(update({condition:'右袖に傷あり',accessories:'ベルトなし',operation:'動作未確認'}),true);
assert.match(text.value,/右袖に傷があります/);
assert.match(text.value,/【付属品】\nベルトなし\n\n【動作確認】\n動作未確認です/);
assert.equal(update({condition:'右袖に傷あり'}),true);
assert.doesNotMatch(text.value,/【付属品】|【動作確認】/);
assert.match(text.value,/私の手入力/);
console.log('PASS negated operation, body-only, accessory conflicts, title and model protection, quantities, live memo edits, reload and condition notices');

// A subsequent inspection can contradict a positive close-up. Refresh
// only the untouched generated block, including after a restored result.
{
  const mark='裾に汚れがあります。';
  const detail='襟元はきれいです。';
  for (const condition of [mark,mark+'\n'+detail]) {
    const photoData={...garment,condition,photo_notes:['裾に汚れあり。',detail],mercari_condition:'やや傷や汚れあり'};
    generate(photoData,'women');
    assert.equal(text.value.split(detail).length,2);
    ctx.restoreState(JSON.parse(JSON.stringify(ctx.collectState())));
    assert.equal(update({condition:'襟元に傷あり'}),true);
    assert.ok(!text.value.includes(detail));
    assert.ok(text.value.includes(mark+'襟元に傷があります。'));
    assert.equal(update({}),true);
    assert.equal(text.value.split(detail).length,2);
    text.value=text.value.replace(detail,'襟元の状態は最後の写真をご覧ください。');
    assert.equal(update({condition:'襟元に傷あり'}),true);
    assert.match(text.value,/襟元の状態は最後の写真をご覧ください。/);
  }
}
console.log('PASS revised observations preserve manual corrections and recover across reload');

// The photo reminder belongs to the condition block, not to the last
// accessory, test note or the purchase-source footer. No network or saves.
{
  const line='詳細は写真をご確認ください';
  const stateOf=body=>body.split('【状態】')[1].trim().split('\n\n')[0];
  function check(body){
    assert.equal(body.split(line).length,2);
    assert.equal(stateOf(body).split('\n').at(-1),line);
    assert.match(body,/詳細は写真をご確認ください\n\n(?:【付属品】|【動作確認】|✅即購入)/);
    assert.doesNotMatch(body,/状態は写真をご確認ください/);
  }
  for(const gender of ['men','women','other']){
    const data=gender==='other'?sample:garment;
    const damage='右端に破れがあります。';
    for(const [condition,expected] of [
      ['状態は写真をご確認ください。',line],
      ['写真で状態をご確認ください。',line],
      [line+'。\n'+damage+'詳細は画像をご確認下さい。',damage+'\n'+line],
      ['右端に破れがありますが、詳細は写真をご確認ください。',damage+'\n'+line],
      ['右端に破れがあります　詳細は写真をご確認ください',damage+'\n'+line],
      ['左側に傷　右端に破れがあり、 詳細は写真をご確認ください。','左側に傷　'+damage+'\n'+line],
      ['右端に破れがあります。状態は写真をご覧ください。',damage+'\n'+line],
      ['未開封です。','未開封です。\n'+line],
      [damage+'写真3枚目をご確認ください。',damage+'写真3枚目をご確認ください。\n'+line],
    ]){
      const raw={...data,condition};
      for(const phase of ['display','review']){
        const body=ctx.buildDescription(raw,'','',gender,phase);
        check(body);
        assert.equal(stateOf(body),expected);
        assert.equal(raw.condition,condition);
      }
    }
    generate(data,gender,{accessories:'ベルト付き',operation:'通電のみ'});
    check(text.value);
    assert.equal(ctx.buildDraftPayload_({description:text.value}).description,text.value);
    ctx.restoreState(JSON.parse(JSON.stringify(ctx.collectState())));
    check(text.value);
    assert.ok(update({condition:'右端に破れあり'}));
    check(text.value);
    assert.match(stateOf(text.value),/右端に破れ/);
    const manual=text.value.replace(stateOf(text.value),'手書きの状態説明です。');
    text.value=manual;
    assert.ok(update({condition:'左端に破れあり'}));
    assert.equal(stateOf(text.value),'手書きの状態説明です。');

    // Pre-update drafts are untouched on open. Only a later inspection
    // can refresh an exact, unedited machine-generated section.
    generate(data,gender);
    const old=JSON.parse(JSON.stringify(ctx.collectState()));
    delete old.lastAiData.copyBasis.conditionPhotoNote;
    old.result=old.lastAiData.description=text.value.replace('\n'+line,'');
    ctx.restoreState(old);
    assert.equal(text.value,old.result);
    assert.ok(update({condition:'持ち手に破れあり'}));
    assert.match(stateOf(text.value),/持ち手に破れ/);
    check(text.value);

    const make=condition=>ctx.buildDescription({...data,condition},'','',gender);
    const exact='あ'.repeat(1000-make(damage).length)+damage;
    for (const content of [exact,exact+'底に傷があります。']){
      const long=make(content);
      check(long);
      assert.ok(long.length<=1000 && long.includes(content));
    }
  }
}
console.log('PASS one condition reminder, review, voice, restoration, older results, manual edits and draft payload');
