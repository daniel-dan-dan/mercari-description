'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const storage = new Map();
const ctx = {console, TextEncoder, URL, crypto:webcrypto, __MERCARI_TEST__:true, localStorage:{
  getItem:key => storage.get(key) ?? null, setItem:(k,v) => storage.set(k,v),
  removeItem:key => storage.delete(key)
}};
ctx.globalThis = ctx; ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(['catalog-data.js','app.js'].map(p=>fs.readFileSync(p,'utf8')).join('\n'),ctx);
const prompt = ctx.buildDescriptionSystemPrompt;
for (const audience of ['women','men','other']) {
  const input = prompt('文体を維持', audience);
  assert.match(input,/文体を維持/);
  assert.doesNotMatch(input,/@@CATEGORY/);
  const options = vm.runInContext('MERCARI_CATEGORY_OPTIONS',ctx);
  for(const {key} of options) {
    assert.equal(input.includes('- '+key+': '),audience!=='other' && (key==='unknown'||key.startsWith(audience+'_')),key);
  }
}
let active=0, peak=0, failed=false, styleCalls=0, finish=0, posts=0, restored=0;
const responses=new Map();
const photos=Array.from({length:30},(_,i)=>({base64:'test-'+(i+1),mediaType:'image/jpeg'}));
const reply = data=>({ok:true,status:200,text:async()=>JSON.stringify(data)});
ctx.mock = async(url, opts={})=>{
  if (url.endsWith('/listing-style')) {
    styleCalls++;
    return reply({hasStyle:true,itemCount:10,prompt:'文体を維持'});
  }
  if(url.includes('/describe/result?')) {
    restored++;
    const id = new URL(url).searchParams.get('operationId');
    assert.ok(responses.has(id));
    return reply({operationId:id,status:'success',result:responses.get(id)});
  }
  assert.ok(url.endsWith('/describe'));
  posts++;
  const body=JSON.parse(opts.body), id=opts.headers['X-Operation-Id'];
  const checks=Object.fromEntries(body.images.map(({base64},i)=>['photo_'+(i+1),base64]));
  let text;
  if(body.photoCheckMode==='observe') {
    active++; peak=Math.max(peak,active);
    const first=body.images[0].base64==='test-13';
    await new Promise(resolve=>setTimeout(resolve,first?35:2));
    active--;
    if(!first && failed) return {ok:false,status:400,text:async()=>JSON.stringify({ok:false,requestId:'bad',error:'rejected'})};
    text=JSON.stringify(checks);
  } else {
    assert.equal(active,0); finish++;
    if (body.observationIds) {
      assert.equal(body.observationIds.length,2);
      assert.ok(body.observationIds.every(op=>responses.has(op)));
      assert.ok(body.systemPrompt.indexOf('test-13')<body.systemPrompt.indexOf('test-25'));
    }
    if (ctx.generationStyle_) assert.match(body.systemPrompt,/文体を維持/);
    text=JSON.stringify({photo_checks:checks});
  }
  const result={clientRequestId:id,text};
  responses.set(id,result);
  return reply(result);
};
vm.runInContext(`
  getSelectedProductGender=()=>'men';
  getMercariServiceUrl=async()=>'https://test.invalid';
  renderListingStyleStatus=()=>{};
  fetchWithTimeout=mock;
  waitForPoll_=async()=>{};
`,ctx);
(async()=>{
  failed=true;
  await assert.rejects(ctx.callDescriptionAi(photos));
  assert.equal(active,0,'wait for slower sibling');
  assert.equal(finish,0);
  assert.equal(peak,2);
  failed=false;
  const data=JSON.parse(await ctx.callDescriptionAi(photos));
  assert.equal(restored,1);
  assert.equal(posts,4);
  assert.equal(finish,1);
  assert.deepEqual(data.photo_notes,photos.map(p=>p.base64));
  assert.equal(vm.runInContext('readDescriptionOperations_().length',ctx),0);
  if(ctx.generationStyle_) assert.equal(styleCalls,1);
  console.log('PASS category scope, ordered parallel photo checks, error drain, recovery without resubmission');
})().catch(e=>{console.error(e); process.exitCode=1;});
