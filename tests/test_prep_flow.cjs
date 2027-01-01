'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');

const context = {__MERCARI_TEST__:true, console:{warn(){}, log(){}}, crypto:webcrypto,
  URL, Blob, TextEncoder, localStorage:{getItem:()=>null}, setTimeout, clearTimeout, AbortController};
context.window=context;
vm.createContext(context);
const run=source=>vm.runInContext(source,context);
run(['catalog-data.js','prep-flow.js','app.js'].map(file=>fs.readFileSync(file,'utf8')).join('\n'));
const p=context.MercariPrep.test;
const j={operationId:'prep-1',productId:'input-draft-a',status:'queued',count:30,remoteAt:12};
const notes=Array.from({length:30},(_,i)=>'写真'+(i+1));
const result = {brand:'---',brand_en:'---',item:'シャツ',tag_size:'---',color:'白',material:'---',
  appeal:'試験文です。',condition:'良好です。',mercari_condition:'目立った傷や汚れなし',
  mercari_category_key:'men_shirt', title_keywords:['シャツ'],photo_notes:notes};
const response={...j,ok:true,status:'completed',backgroundStatus:'queued',updatedAt:15,text:JSON.stringify(result)};
const complete={...j,...p.resultPatch(j,response)};
const guide={direct:true,match:'matched',source:'a'.repeat(64)};
const direct={...j,expectedDirect:true};
const delivered={...response,backgroundStatus:'completed',coverGuide:guide};
assert.equal(p.resultPatch(direct,delivered).guide,guide);
assert.equal(p.resultPatch(j,delivered).backgroundStatus,'failed');
for(const invalid of [null,{...guide,match:'reject'},{...guide,source:''},{...guide,direct:false}]) {
  const row=p.resultPatch(direct,{...delivered,coverGuide:invalid});
  assert.equal(row.status,'completed');
  assert.equal(row.text,response.text);
  assert.equal(row.backgroundStatus,'failed');
  assert.equal(row.imageId,'');
}
assert.equal(complete.status,'completed');
assert.equal(p.needsPoll(complete),true);
assert.equal(p.parseResult(complete.text,30).photo_notes[29],'写真30');
for (const patch of [{operationId:'prep-2'},{productId:'input-draft-b'},{ok:'true'},{ok:false},
  {status:'ready'},{backgroundStatus:'done'}]) {
  assert.throws(()=>p.resultPatch(j,{...response,...patch}),/一致/);
}
assert.equal(p.resultPatch(complete,{...response,updatedAt:14}),null);
assert.equal(p.resultPatch(complete,{...response,status:'processing',updatedAt:16}),null);
for (const photo_notes of [undefined,notes.slice(1),[...notes,'extra'],[...notes.slice(1),' ']]) {
  const bad=p.resultPatch(j,{...response,text:JSON.stringify({...result,photo_notes})});
  assert.equal(bad.status,'failed');
  assert.ok(!bad.text);
}
const finished={...complete,...p.resultPatch(complete,{...response,backgroundStatus:'completed'})};
assert.equal(finished.imageId,j.operationId);
assert.equal(p.needsPoll(finished),false);
assert.equal(p.needsPoll({...finished,draftStatus:'unknown'}),true);
assert.equal(p.needsPoll({...finished,draftStatus:'needs_review'}),false);
assert.equal(p.needsPoll({...j,status:'unknown',accepted:false,misses:5}),false);
assert.equal(p.needsPoll({...j,status:'unknown',accepted:true}),false);
assert.equal(p.needsPoll({...j,status:'unknown',accepted:false,misses:2}),true);
assert.equal(p.resultPatch({...j,dismissed:true},response).text,undefined);
assert.throws(()=>p.requireSameItem(j.productId,'input-draft-b'),/別画面/);
const row={id:j.productId};
for (const [patch,ready] of [[{},true],[{conflict:'編集'},false],[{draftStatus:'pending'},false],
  [{draftStatus:'done'},false],[{draftStatus:'needs_review'},false],[{status:'unknown'},false]]) {
  p.jobs.set(row.id,{...finished,...patch});
  assert.equal(p.ready(row),ready);
}
const saved=p.draftPatch({inventoryLink:{status:'needs_review'}},finished);
assert.ok(saved.attention);
const states=['pending','running','sending','unknown','needs_review','error','failed'];
context.fixtures=[row,{id:'plain'},{id:'unfinished'},...states.map(id=>({id}))];
run('temporaryDrafts=fixtures');
p.jobs.set(row.id,{...finished,...saved});
p.jobs.set('plain',p.draftPatch({},{}));
for (const id of states) p.jobs.set(id,{draftStatus:id});
const prep=context.MercariPrep;
assert.deepEqual(Array.from(prep.ordered(),r=>r.id),['unfinished',...states]);
assert.equal(prep.savedCopies().length,2);
assert.equal(prep.savedCopies().find(c=>c.record.id==='plain').note,'');
assert.match(prep.savedCopies().find(c=>c.record.id===row.id).note,/在庫/);
p.jobs.set(row.id,p.draftPatch({manualReviewFields:['brand']},{manualCategory:true}));
assert.match(prep.savedCopies().find(c=>c.record.id===row.id).note,/カテゴリ.*ブランド/);
run('temporaryDrafts=fixtures.slice(0,2)');
assert.equal(prep.ordered().length,0);
assert.equal(prep.savedCopies().length,2);
assert.ok(p.review(saved));
assert.equal(p.progress({status:'completed'}),'生成完了');
assert.equal(p.progress({status:'completed',backgroundStatus:'processing'}),'背景作成中');
assert.equal(p.progress({status:'completed',backgroundStatus:'failed'}),'要確認');
assert.equal(p.progress(saved),'メルカリに保存済み');
assert.deepEqual([...p.activitySummary([{status:'processing',backgroundStatus:'processing'}])],['説明文生成中 1件']);
assert.deepEqual([...p.activitySummary([
  {status:'processing'},{status:'queued'},{status:'completed',backgroundStatus:'processing'},
  {draftStatus:'pending',backgroundStatus:'processing'},{draftStatus:'unknown'},{draftStatus:'needs_review'},
])],['説明文生成中 2件','背景作成中 1件','メルカリに保存中 1件']);
for (const draftStatus of ['pending','running','sending']) {
  assert.equal(p.progress({...finished,draftStatus}),'メルカリに保存中');
}
for (const draftStatus of ['unknown','needs_review']) {
  assert.equal(p.progress({...finished,draftStatus}),'保存要確認');
}
const state={productWorkflowId:'workflow-1',productGender:'other',category:'other',inventoryUuid:'a',photos:[
  {mediaType:'image/jpeg',base64:'edited',prepOriginal:{mediaType:'image/jpeg',base64:'original'}},
  {mediaType:'image/jpeg',base64:'second',skipDraft:true}
]};
const photos=p.photosOf(state);
for (const audience of ['men','women','other']) {
  for (const prepBackground of [true,false]) {
    const input=p.prepInput({...state,category:audience==='other'?'other':'tops',prepBackground},photos,audience,false);
    assert.equal(input.copyEditor,'seller-v1');
    assert.equal(input.copyReview,'buyer-v1');
    assert.equal(input.useResearch,'visible-v1');
    assert.equal(input.background,prepBackground);
    assert.equal(input.descriptionPlan,audience==='other'?'sourced-v2':undefined);
    assert.equal(input.images.length,2);
    assert.match(input.systemPrompt,/紹介文全体を読み直し/);
  }
}
assert.deepEqual({...p.prepInput(state,photos,'other',true,{descriptionId:'prep-1'})},{backgroundFor:'prep-1'});
const reviewed={...result,item:'木製チェア',visual_intro:'丸い背もたれです。',reviewed_intro:'木目と丸い背もたれが目を引きます。'};
const edited=p.resultPatch(j,{...response,text:JSON.stringify(reviewed)});
assert.equal(p.parseResult(edited.text,30).reviewed_intro,reviewed.reviewed_intro);
assert.equal(photos.length,2);
assert.equal(photos[0].base64,'original');
assert.equal(p.copyOf(state),p.copyOf({...state,price:4000}));
assert.notEqual(p.copyOf(state),p.copyOf({...state,result:'手入力'}));
const design=['index.html','app.js','prep-flow.js','prep-cover.js','prep-voice.js'].map(file=>fs.readFileSync(file,'utf8')).join('\n');
const prepSource=fs.readFileSync('prep-flow.js','utf8');
assert.match(prepSource,/次の商品を準備する/);
assert.match(prepSource,/商品を開く/);
assert.match(prepSource,/画面を閉じても生成は続きます/);
assert.doesNotMatch(prepSource,/生成中・次の商品へ|結果を開く|受付済み。画面を閉じられます/);
assert.match(prepSource,/saveCurrentAsTemporaryDraft_\(\{\s*resetAfter:\s*true,\s*quietSuccess:\s*true/);
assert.doesNotMatch(design,/有料|概算額|概算料金|推定料金|API料金|prep-estimate|約\s*[\d.]+円/);
assert.match(design,/1枚目にAI背景<\/label>/);
(async()=>{
  const source=await p.sourceOf(state,photos);
  assert.equal(await p.sourceOf({...state,measurements:{height:100}},photos),source);
  assert.notEqual(await p.sourceOf({...state,inventoryUuid:'b'},photos),source);
  assert.notEqual(await p.sourceOf(state,[...photos].reverse()),source);
  const url='https://fixture.trycloudflare.com';
  for(const mode of ['network','wrong','malformed','accepted']) {
    const requests=[];
    context.testFetch=async (address,options)=>{
      requests.push(options.method);
      if(mode==='network')throw new TypeError('Failed to fetch');
      const data={ok:mode==='malformed'?'yes':true,job_id:'fixture',operationId:mode==='wrong'?'wrong':'draft-start-fixture'};
      return {ok:true,status:200,text:async()=>JSON.stringify(data)};
    };
    run('fetchWithTimeout=testFetch');
    const start=context.startDraftJob_(url,{price:'4000'},{operationId:'draft-start-fixture',
      useOperationResult:true,receiptOnly:true,retryDelayMs:0});
    if (mode==='accepted') assert.equal((await start).operationId,'draft-start-fixture');
    else await assert.rejects(start);
    assert.deepEqual(requests,['POST']);
  }
  console.log('PASS preparation: per-product receipts, 30 photos, no resend, manual edits, unknowns, no estimates');
})().catch(error=>{console.error(error);process.exitCode=1;});

{
  const measurements={'m-chest':'48.5','m-yuki':'50',token:'owner note'};
  const submit=m=>p.prepInput({...state,category:'tops',measurements:m,raglanChecked:false},
    photos,'women',false);
  assert.equal(submit(measurements).reviewSizes,'身幅：48.5cm');
  assert.equal(submit({'m-chest':'48 私用メモ'}).reviewSizes,undefined);
  assert.equal(submit({'m-chest':'48\n宛先：00'}).reviewSizes,undefined);
}
