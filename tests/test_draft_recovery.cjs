'use strict';
// Exercise the actual prep submission path with in-memory stores and a fake
// transport. No real requests, timers, service credentials or listing data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = ['catalog-data.js', 'app.js', 'prep-flow.js'].map(f => fs.readFileSync(f, 'utf8')).join('\n');
const origin = 'https://fixture.trycloudflare.com';
function fixture() {
  const record = {id:'a',status:'generated',updatedAt:10,snapshot:{title:'送信時',price:'4200'}};
  const stores = {
    session:new Map(), inputDrafts:new Map([['a',record]]), inputDraftSummaries:new Map([['a',record]]),
  };
  const storage = new Map(), calls = [];
  const open = async () => ({close(){},transaction(names) {
    const tx = {abort(){tx.onabort();},objectStore(name) {
      assert.ok(names.includes(name));
      const rows=stores[name];
      const request = value => {
        const req = {result:structuredClone(value)};
        queueMicrotask(() => req.onsuccess?.());
        return req;
      };
      return {get:id=>request(rows.get(id)),getAll:()=>request([...rows.values()]),
        put:row=>rows.set(row.id,structuredClone(row)),delete:id=>rows.delete(id)};
    }};
    setImmediate(()=>tx.oncomplete?.());
    return tx;
  }});
  return {record,stores,storage,calls,open};
}
async function load(data=fixture()) {
  const {record,storage,calls,open}=data;
  const nodes=new Map();
  const get=id=>{
    if (!nodes.has(id)) nodes.set(id,{dataset:{},value:'',querySelector:name=>get(id+name)});
    return nodes.get(id);
  };
  let count=0;
  const ctx=vm.createContext({console,URL,Blob,TextEncoder,FormData,atob,__MERCARI_TEST__:true,
    crypto:{randomUUID:()=> 'test-'+(++count)},setTimeout:()=>1,clearTimeout(){},addEventListener(){},
    document:{hidden:false,getElementById:get,addEventListener(name,fn){this[name]=fn;}},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    IDBKeyRange:{bound(){}},origin,open,record,messages:[],saves:0,reviews:0,
    payload:{title:'送信時',price:'4200',mercari_category:[],photos:[{base64:'QQ==',mediaType:'image/jpeg'}]},
    post:()=>{throw Error('Failed to fetch');},next:'not_found',
    transport:async (url,options)=>{
      const method=options.method||'GET';
      calls.push(method);
      if (method==='POST') {
        assert.equal(url,origin+'/draft');
        assert.ok(options.body instanceof FormData);
        return ctx.post(options.headers['X-Operation-Id']);
      }
      assert.equal(options.body,undefined);
      const op=ctx.readDraftOperations_()[0].operationId;
      assert.equal(url,origin+'/draft/result?operationId='+encodeURIComponent(op));
      return response(200,{ok:true,operationId:op,status:ctx.next});
    }});
  ctx.window=ctx;
  const run=code=>vm.runInContext(code,ctx);
  run(source);
  run(`
    activeTemporaryDraftId='a'; activeDraftRevision=10; temporaryDrafts=[record];
    currentProductWorkflowId='workflow'; multipartListingUrl=origin;
    openDb=open; fetchWithTimeout=transport; getApiAuthToken=()=>'fixture';
    getMercariServiceUrl=async()=>origin; draftFormSignature_=()=>'same';
    updateDraftChecklist=()=>({ok:true}); currentDraftPayload_=()=>({payload});
    saveCurrentAsTemporaryDraft_=async()=>{saves++;return record;};
    updateListingWorkflow_=()=>MercariPrep.buttons();
    setDraftSubmissionLock_=positionListingPrice_=renderTemporaryDrafts_=hideStatus=()=>{};
    showStatus=(_,message)=>messages.push(message);
    globalThis.MercariReviewDraft=()=>reviews++;
    clearCurrentProduct_=async()=>{activeTemporaryDraftId=null;};
  `);
  const prep=ctx.MercariPrep;
  await prep.init();
  return {ctx,data,calls,prep,get,run,job:()=>prep.test.jobs.get('a')};
}
function response(status,body) {
  return {ok:status===200,status,text:async()=>JSON.stringify(body)};
}

(async()=>{
  for(const retry of [false,true]) {
    const {ctx,calls,prep,get}=await load();
    ctx.payload.photos[0].base64='!!!';
    if(retry) {
      const prior=ctx.getOrCreateDraftOperation_(ctx.payload,1,'workflow');
      ctx.markDraftOperationResolved_(prior.operationId,'not_saved');
    }
    await prep.submitDraft();
    assert.match(ctx.messages.at(-1),/写真を読み込めません/);
    assert.equal(prep.frozenItem('a'),false);
    assert.equal(get('draft-btn').disabled,false);
    assert.deepEqual(calls,[]);
    if(retry) assert.equal(ctx.readDraftOperations_()[0].notSaved,true);
    else assert.equal(ctx.readDraftOperations_().length,0);
    ctx.payload.photos[0].base64='QQ==';
    ctx.post=op=>response(200,{ok:true,operationId:op,status:'done'});
    await prep.submitDraft();
    assert.deepEqual(calls,['POST']);
    assert.equal(prep.savedCopies().length,1);
  }
  for (const [body,definite] of [
    [{ok:false,code:'RATE_LIMITED'},true],
    [{ok:false,code:'RATE_LIMITED',job_id:'accepted'},false],
    [{ok:false,code:'RATE_LIMITED',operationId:'other'},false],
    [{ok:false,code:'RATE_LIMITED',status:'needs_review'},false],
    [{error:'proxy limit'},false],
  ]) {
    const {ctx,prep,calls,job}=await load();
    ctx.post=()=>response(429,body);
    await prep.submitDraft();
    assert.equal(job().draftStatus,definite?'error':'unknown');
    assert.equal(prep.frozenItem('a'),!definite);
    assert.equal(ctx.readDraftOperations_().length,definite?0:1);
    if(definite) await prep.test.poll('a');
    assert.deepEqual(calls,['POST']);
  }

  // A previous receipt can identify the same workflow even when its price
  // is different. Acknowledging that old request must not archive this edit.
  for (const status of ['local','done','pending','same']) {
    const tab=await load();
    const {ctx,prep,calls,job,run}=tab;
    const older={...ctx.payload,price:status==='same'?'4200':'3500'};
    const prior=ctx.getOrCreateDraftOperation_(older,1,'workflow');
    if (status==='local'||status==='same') ctx.markDraftOperationResolved_(prior.operationId,'saved');
    ctx.next=status;
    await prep.submitDraft();
    if (status==='same') {
      assert.equal(prep.savedCopies().length,1);
      assert.deepEqual(calls,[]);
      continue;
    }
    assert.equal(run('activeTemporaryDraftId'),'a','keep unsent edits open');
    if (status==='pending') {
      assert.equal(job().draftStatus,'pending');
      const resumed=await load(tab.data);
      resumed.ctx.next='done';
      await resumed.prep.test.poll();
      tab.job=resumed.job;
      tab.prep=resumed.prep;
    }
    assert.equal(tab.prep.savedCopies().length,0);
    assert.equal(tab.prep.ordered().length,1);
    assert.match(tab.job().draftNote,/未送信/);
    assert.equal(calls.includes('POST'),false);
    assert.equal(ctx.readDraftOperations_()[0].completed,true);
  }

  const first=await load();
  await first.prep.submitDraft();
  await first.prep.test.poll();
  assert.equal(first.job().draftStatus,'unknown');
  assert.equal(first.job().draftMisses,1);
  await first.prep.submitDraft();
  assert.deepEqual(first.calls,['POST','GET']);
  const {ctx,data,calls,prep,get,run,job}=await load(first.data);
  ctx.next='running';
  await ctx.document.visibilitychange();
  assert.equal(job().draftStatus,'running');
  assert.equal(job().draftMisses,0);
  ctx.next='done';
  await prep.test.poll();
  assert.equal(job().draftStatus,'done');
  assert.deepEqual(calls,['POST','GET','GET','GET']);
  assert.equal(get('price-input').readOnly,true);
  assert.equal(get('title-text').readOnly,true);
  assert.equal(get('product-input-stage.workflow-stage-body').inert,true);
  get('price-input').value='9900';
  await ctx.saveInputBeforeProductSwitch_();
  assert.equal(ctx.saves,0,'switching away must not overwrite history');
  await prep.submitDraft();
  assert.equal(calls.length,4);
  // Simulate a stale tab that never observed the receipt.
  prep.test.jobs.clear();
  const update={...data.record,updatedAt:11,snapshot:{price:'9900',title:'上書き禁止'}};
  assert.equal((await ctx.putTemporaryDraft_(update,10)).reason,'submitted');
  assert.equal(data.stores.inputDrafts.get('a').snapshot.price,'4200');
  assert.equal(data.stores.inputDraftSummaries.get('a').updatedAt,10);
  assert.equal(await ctx.deleteTemporaryDraft_('a',10),false,'another tab has just saved the draft');
  assert.equal(data.stores.inputDrafts.has('a'),true);
  assert.equal(data.stores.inputDraftSummaries.has('a'),true);
  await ctx.document.visibilitychange();
  assert.equal(job().draftStatus,'done');
  assert.equal(await ctx.deleteTemporaryDraft_('a',10),true,'explicit removal of a known saved copy is allowed');
  for (const state of [{status:'processing'},{status:'unknown'},{backgroundStatus:'queued'},
    {draftStatus:'pending'},{draftStatus:'unknown'},{draftStatus:'needs_review'}]) {
    const tab=await load();
    const key=tab.prep.receiptKey('a');
    const receipt={productId:'a',id:key,touched:11,...state};
    tab.data.stores.session.set(key,receipt);
    assert.equal(await tab.ctx.deleteTemporaryDraft_('a',10),false,'stale tab cannot erase a newer receipt');
    tab.prep.test.jobs.set('a',receipt);
    assert.equal(await tab.ctx.deleteTemporaryDraft_('a',10),false,'a pending operation remains protected');
    assert.equal(tab.data.stores.inputDrafts.has('a'),true);
    assert.equal(tab.data.stores.inputDraftSummaries.has('a'),true);
    assert.equal(tab.calls.length,0);
  }
  run("activeTemporaryDraftId='other'");
  prep.buttons();
  assert.equal(get('price-input').readOnly,false);
  assert.equal(get('product-input-stage.workflow-stage-body').inert,false);

  const limited=await load();
  await limited.prep.submitDraft();
  for(let i=0;i<7;i++) await limited.prep.test.poll();
  assert.equal(limited.job().draftMisses,5);
  assert.equal(limited.calls.length,6);
  assert.equal(limited.get('prep-check').hidden,false);
  assert.equal(limited.get('draft-btn').disabled,true);
  limited.ctx.next='done';
  await limited.get('prep-check').onclick();
  assert.equal(limited.job().draftStatus,'done');
  assert.equal(limited.calls.filter(c=>c==='POST').length,1);

  const review=await load();
  await review.prep.submitDraft();
  review.ctx.next='needs_review';
  await review.prep.test.poll();
  await review.get('prep-check').onclick();
  assert.equal(review.ctx.reviews,1);
  review.ctx.next='done';
  await review.get('prep-check').onclick();
  assert.equal(review.ctx.reviews,1);
  assert.equal(review.job().draftStatus,'done');
  assert.equal(review.calls.filter(c=>c==='POST').length,1);
  console.log('PASS draft preflight, definitive 429, GET-only reload and review, protected history and stale-tab writes');
})().catch(error=>{console.error(error);process.exitCode=1;});
