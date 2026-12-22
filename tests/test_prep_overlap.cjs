'use strict';
// Simulated receipts and one deliberate unresolved draft GET. No real requests.
const assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const {webcrypto}=require('node:crypto');
const tick=()=>new Promise(done=>setImmediate(done));
function pause() {
  let release;
  return {promise:new Promise(ok=>{release=ok;}),release};
}
const origin='https://fixture.invalid';
const row=(id,extra={})=>({
  id:'prep-v1:'+id,productId:id,operationId:'prep-'+id,accepted:true,
  descriptionId:'prep-'+id,backgroundStatus:'none',status:'queued',count:1,...extra
});
const finished=(id,extra={})=>row(id,{
  backgroundStatus:'completed',status:'completed',imageId:'prep-'+id,
  expectedDirect:true,guide:{direct:true,match:'matched',source:'a'.repeat(64)},text:'{}',...extra
});
async function setup(rows) {
  const store=new Map(rows.map(r=>[r.id,r])), calls=[], timers=new Set();
  const dom={hidden:false,addEventListener(type,fn){this[type]=fn;}};
  const s={console,URL,Blob,TextEncoder,crypto:webcrypto,AbortController,__MERCARI_TEST__:true,
    document:dom,el:()=>({dataset:{},value:'other',contains:()=>true,scrollIntoView(){}}),
    navigator:{storage:{estimate:async()=>({quota:100000000,usage:100})},connection:{}},
    setTimeout:(fn,ms)=>{const task={fn,ms};timers.add(task);return task;}, clearTimeout:t=>timers.delete(t),
    DB_STORE:'receipts',DB_TEMPORARY_DRAFT_SUMMARY_STORE:'summary',IDBKeyRange:{bound(){}},
    openDb:async()=>({close(){},transaction(){
      const request=result=>{
        const r={result:structuredClone(result)};
        queueMicrotask(()=>r.onsuccess());
        return r;
      };
      const tx={abort:()=>tx.onabort(),objectStore:key=>({
        getAll:()=>request([...store.values()].filter(r=>r.productId)),
        get:k=>request(key==='summary'?{id:k}:store.get(k)),
        put:r=>store.set(r.id,r),delete:k=>store.delete(k)
      })};
      setImmediate(()=>tx.oncomplete());
      return tx;
    }}),
    addEventListener(){},getApiAuthToken:()=>s.auth,auth:'device-one',
    isStoredPhotoRecordExpired_:()=>false,isProductInputLocked_:()=>false,
    temporaryDrafts:rows.map(j=>({id:j.productId})),activeTemporaryDraftId:rows[0].productId,
    draftSaveInProgress:false,productSwitchInProgress_:false,activeMultiVoiceSession:false,
    lastAiData:null,uploadedImages:[],renderTemporaryDrafts_(){},positionListingPrice_(){},updateListingWorkflow_(){},
    showStatus(){},hideStatus(){},scheduleSave(){},collectMeasurements(){},getSelectedProductGender:()=> 'other',
    collectState:()=>({productWorkflowId:'w',productGender:'other',category:'other',photos:[]}),
    descriptionPhotos_:()=>[],draftPayloadFingerprint_:()=> 'proof',captureGenerationUiState_:()=>({}),
    applyDescriptionResult_(){s.lastAiData={};},
    readDraftOperations_:()=>[],getMercariServiceUrl:async()=>origin,getCachedMacServiceUrl_:()=>origin,
    readJsonResponse:async r=>r.data,validateAiResponseData_:a=>a,parseAiJson:JSON.parse,cleanAiText:s=>s,positiveTitleText_:s=>s,
    fetchWithTimeout:async (url,opts)=>{
      assert.equal(opts.method,undefined);assert.equal(opts.body,undefined);
      const path=new URL(url);calls.push(path.pathname);
      if(path.pathname==='/prep/background')return s.image(path.searchParams.get('operationId'),opts.signal);
      assert.equal(path.pathname,'/prep/results');
      const results=path.searchParams.getAll('operationId').map(op=>s.result(store.get('prep-v1:'+op.slice(5))));
      return {ok:true,data:{ok:true,results}};
    },
    result:j=>({...j,ok:true,updatedAt:5,status:'completed',text:'{"photo_notes":["1"]}'}),
    fetchDraftOperationResult_:async(_url,op)=>{calls.push(op);return s.draft(op);},
    draft:()=>({status:'running'}),
    image:async id=>({ok:true,headers:{get:()=> 'edit-v1'},blob:async()=>new Blob([id],{type:'image/png'})})
  };
  s.window=s; vm.createContext(s);
  vm.runInContext(fs.readFileSync('prep-flow.js','utf8'),s);
  const p=s.MercariPrep.test;
  rows[0].source=await p.sourceOf(s.collectState(),[]); rows[0].copy='proof';
  await s.MercariPrep.init();
  const fire=async ms=>{
    const timer=[...timers].find(t=>t.ms===ms);assert.ok(timer,'timer '+ms);
    timers.delete(timer);await timer.fn();
  };
  return {p,s,store,calls,timers,fire};
}
async function waitFor(check,message) {
  const deadline=Date.now()+2000;
  while(!check() && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,5));
  assert.ok(check(),message);
}
async function switchDuringApply() {
  const {s,p,timers,fire,calls}=await setup([finished('a',{text:'first'}),finished('b',{text:'second'})]);
  const gate=pause(), applied=[];
  const state=id=>({productWorkflowId:id,productGender:'men',category:'outer',photos:[]});
  s.collectState=()=>state(s.activeTemporaryDraftId);
  for(const id of ['a','b']) {
    Object.assign(p.jobs.get(id),{source:await p.sourceOf(state(id),[]),copy:'proof'});
  }
  s.applyDescriptionResult_=text=>{applied.push(text);s.lastAiData={};};
  let digests=0;
  s.crypto={subtle:{digest:async(...args)=>{
    digests++;
    await gate.promise;
    return webcrypto.subtle.digest(...args);
  }}};
  await fire(0);
  assert.equal(digests,1);
  s.activeTemporaryDraftId='b';
  s.MercariPrep.resume();
  await fire(0);
  gate.release();
  await waitFor(()=>timers.size,'switch while checking A should resume the open product');
  assert.equal(timers.size,1);
  await fire(0);
  await waitFor(()=>s.lastAiData?.prepId==='prep-b','B should display without another user action');
  assert.deepEqual(applied,['second']);
  assert.equal(digests,2);
  assert.equal(timers.size,0,'no recurring retries after applying B');
  assert.deepEqual(calls,[],'switching between completed products needs no network');
}
async function clearSizeDuringApply() {
  const {s,p,fire,calls,timers}=await setup([finished('a')]);
  const state={productWorkflowId:'a',productGender:'men',category:'outer',photos:[],
    mercariSize:'M',mercariSizeUserEdited:false};
  s.collectState=()=>({...state});
  s.draftPayloadFingerprint_=JSON.stringify;
  const job=p.jobs.get('a');
  Object.assign(job,{source:await p.sourceOf(state,[]),copy:p.copyOf(state)});
  assert.equal(job.copy,p.copyOf({...state,mercariSize:'L'}),'an automatic size is not a manual edit');
  const gate=pause();
  s.crypto={subtle:{digest:async(...args)=>{await gate.promise;return webcrypto.subtle.digest(...args);}}};
  await fire(0);
  Object.assign(state,{mercariSize:'',mercariSizeUserEdited:true});
  gate.release();
  await waitFor(()=>p.jobs.get('a').conflict || s.lastAiData,'review the result after a manual change');
  assert.ok(p.jobs.get('a').conflict,'explicitly clearing an automatic size is an edit');
  assert.equal(s.lastAiData,null,'do not apply AI settings over a manual edit');
  assert.equal(timers.size,0);
  assert.deepEqual(calls,[]);
}
async function independent() {
  const gate=pause();
  const {p,s,calls,fire,timers}=await setup([row('a'),...Array.from({length:6},(_,n)=>
    row('b'+n,{draftId:'draft'+n,draftStatus:'pending',status:'completed'}))]);
  s.draft=()=>gate.promise;
  s.result=j=>({...j,ok:true,status:'processing',updatedAt:3});
  const all=p.poll();
  await tick();await tick();
  assert.equal(calls.filter(c=>c.startsWith('draft')).length,1);
  assert.ok([...timers].some(t=>t.ms===2000),'fast generation timer scheduled while drafts pending');
  s.result=j=>({...j,ok:true,status:'completed',text:'{"photo_notes":["1"]}',updatedAt:4});
  await fire(2000);
  assert.equal(p.jobs.get('a').status,'completed');
  await fire(0);
  // applyCurrent awaits a native digest. Two event-loop turns don't guarantee
  // its completion. Keep the simulated draft blocked until the UI is updated.
  await waitFor(()=>s.lastAiData?.prepId,'show completed generation');
  assert.equal(s.lastAiData?.prepId,'prep-a','display the description before releasing the draft');
  assert.equal(calls.filter(c=>c.startsWith('draft')).length,1,'generation polls did not trigger draft reads');
  gate.release({status:'running'});
  await all;
  assert.deepEqual(calls.filter(c=>c.startsWith('draft')),['draft0','draft1','draft2','draft3']);
  assert.ok([...timers].some(t=>t.ms===5000));
  s.draft=()=>{ throw Error('fixture outage'); };
  await fire(5000);
  assert.ok([...timers].some(t=>t.ms===16000));
  const previous=calls.length;
  s.document.hidden=true;
  await fire(16000);assert.equal(calls.length,previous);
}
async function prefetch() {
  const {p,s,calls,store}=await setup([row('a'),finished('b'),finished('c')]);
  await p.poll();s.lastAiData={prepId:'prep-a'};
  const gate=pause(),image=s.image;
  s.image=(id,signal)=>{assert.equal(id,'prep-b');assert.ok(signal);return gate.promise;};
  s.navigator.storage.estimate=async()=>({quota:100,usage:99});
  p.prepareNext(); await tick(); await tick();assert.equal(calls.length,1);
  s.navigator.connection.saveData=true; p.prepareNext();delete s.navigator.storage.estimate;
  s.navigator.connection.saveData=false;
  p.prepareNext();p.prepareNext();await tick();await tick();
  assert.deepEqual(calls,['/prep/results','/prep/background']);
  assert.equal(store.has('prep-img:b'),false);
  s.activeTemporaryDraftId='b';
  const waiting=p.imageFor(p.jobs.get('b'));
  gate.release(await image('prep-b'));
  assert.equal(await (await waiting).text(),'prep-b');
  assert.ok(store.get('prep-img:b').blob);
  assert.equal(calls.length,2,'open reused a pending GET for the same receipt');
  s.activeTemporaryDraftId='a';
  store.delete('prep-img:b');
  const end=pause();
  s.image=()=>end.promise;
  p.prepareNext();await tick();await tick();
  const arriving=p.imageFor(p.jobs.get('b'));
  p.jobs.set('b',finished('b',{imageId:'new',operationId:'new'}));
  end.release(await image('prep-b'));
  await assert.rejects(arriving,/受付/);
  assert.equal(store.has('prep-img:b'),false,'obsolete image never saved');
}
async function availability() {
  const {p,s,calls,store}=await setup([row('a'),finished('b'),finished('c')]);
  await p.poll();s.lastAiData={prepId:'prep-a'};
  const storage=pause();
  s.navigator.storage.estimate=()=>storage.promise;
  p.prepareNext();
  s.activeTemporaryDraftId='b';
  const visible=await p.imageFor(p.jobs.get('b'));
  assert.equal(await visible.text(),'prep-b');
  storage.release({quota:100000000,usage:0});
  await tick();await tick();
  assert.equal(calls.length,2,'delayed quota estimate cannot cause another read');
  store.delete('prep-img:b');
  s.activeTemporaryDraftId='a';
  const gate=pause();
  let pending;
  s.image=async(id,signal)=>{pending=signal;return gate.promise;};
  p.prepareNext();await tick();await tick();
  assert.ok(pending);
  s.document.hidden=true;
  await s.document.visibilitychange();
  assert.ok(pending.aborted);
  gate.release({ok:false});
  await tick();
  assert.equal(store.has('prep-img:b'),false);
}
(async()=>{
  await switchDuringApply();
  await clearSizeDuringApply();
  await independent();
  await prefetch();
  await availability();
  console.log('PASS switching, manual size edits, independent receipt clocks, draft rate limit, one-cover prefetch and stale checks');
})().catch(e=>{console.error(e);process.exitCode=1;});
