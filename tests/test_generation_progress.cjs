'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { webcrypto } = require('node:crypto');
const context = {console, URL, AbortController, TextEncoder, crypto:webcrypto, __MERCARI_TEST__:true};
context.window=context; vm.createContext(context);
vm.runInContext(['catalog-data.js', 'app.js'].map(f=>fs.readFileSync(f,'utf8')).join('\n'),context);
const storage = new Map(), timers = new Map(), events = new Map();
const hint = {textContent:'元の案内'}, field = {value:'',placeholder:''};
let clock = 0;
Object.assign(context,{
  Date:{now:()=>clock}, localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
  setInterval(fn,ms){timers.set(ms,fn);return ms;}, clearInterval(ms){timers.delete(ms);},
  document:{getElementById:id=>id==='listing-action-hint'?hint:null,
    addEventListener:(k,v)=>events.set(k,v),removeEventListener:(k,v)=>{if(events.get(k)===v)events.delete(k);}},
  getSelectedProductGender:()=>'other', buildDescriptionSystemPrompt:()=>'test',
  getMercariServiceUrl:async cb=>{cb?.('前回のMac接続先を確認中...');return 'https://test.invalid';},
  generationStyle_:async()=>'',
});
const photos = Array.from({length:15},(_,i)=>({base64:'fixture-'+i,mediaType:'image/jpeg'}));
const response = body => ({ok:true,status:200,text:async()=>JSON.stringify(body)});
const sent=[];
let reads=0, id, ready, finishSignal;
const started = new Promise(resolve=>{ready=resolve;});
context.fetchWithTimeout = async (url,opts={})=>{
  if(opts.method==='POST'){
    const body=JSON.parse(opts.body);
    sent.push(body.photoCheckMode);
    id=opts.headers['X-Operation-Id'];
    assert.equal(field.value,'');
    if(body.photoCheckMode==='observe'){
      assert.match(hint.textContent,/13〜15枚目を確認中/);
      return response({clientRequestId:id,text:JSON.stringify({photo_1:'a',photo_2:'b',photo_3:'c'})});
    }
    finishSignal=opts.signal;
    ready();
    return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(Error('stopped'))));
  }
  assert.equal(new URL(url).searchParams.get('operationId'),id);
  reads++;
  if(reads===1) throw Error('offline');
  if(reads===2) return response({operationId:id,status:'processing'});
  const clientRequestId=reads===3?'wrong':id;
  const photo_checks=Object.fromEntries(photos.slice(0,12).map((p,i)=>['photo_'+(i+1),p.base64]));
  return response({operationId:id,status:'success',result:{clientRequestId,text:JSON.stringify({photo_checks})}});
};
(async()=>{
  const task=context.generateWithProgress_(photos,field);
  await started;
  clock=12000;
  timers.get(1000)();
  assert.match(field.placeholder,/写真15枚.*説明文を作成中.*経過 12秒/);
  assert.equal(hint.textContent,field.placeholder);
  assert.equal(field.value,'');
  context.document.hidden=true;
  await events.get('visibilitychange')();
  assert.equal(reads,0);
  context.document.hidden=false;
  for(let n=0;n<3;n++) await timers.get(10000)();
  assert.equal(finishSignal.aborted,false);
  await events.get('visibilitychange')();
  assert.equal(JSON.parse(await task).photo_notes.length,15);
  assert.deepEqual(sent,['observe','finish']);
  assert.equal(finishSignal.aborted,true);
  assert.equal(events.size+timers.size,0);
  assert.equal(hint.textContent,'元の案内');
  assert.equal(field.placeholder,'');
  assert.equal(context.readDescriptionOperations_().length,0);
  context.getMercariServiceUrl=async()=>{throw Error('offline');};
  await assert.rejects(context.generateWithProgress_(photos,field),/offline/);
  assert.equal(field.placeholder,'');
  assert.equal(timers.size,0);
  console.log('PASS progress, clock, visibility resume, ignored wrong ID and no duplicate POST');
})().catch(e=>{console.error(e);process.exitCode=1;});
process.on('beforeExit',()=>{assert.ok(reads>=4 && !timers.size,'recovery must settle');});
