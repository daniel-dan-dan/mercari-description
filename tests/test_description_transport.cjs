'use strict';
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const source = ['catalog-data.js', 'app.js'].map(name => fs.readFileSync(name, 'utf8')).join('\n');
const first = 'https://first.trycloudflare.com', second = 'https://second.trycloudflare.com';
const upload = 'multipart-v1';
const sentHeaders = { 'X-Description-Max-Images': '30', 'X-Description-Upload': upload };
const photos = Array.from({ length:16 }, (_,i) => ({
  mediaType: i % 2 ? 'image/jpeg' : 'image/png',
  base64: Buffer.alloc(150000 + i, 240 + i).toString('base64'),
  base64HQ: 'not-in-request',
}));

function fixture() {
  const storage = new Map([['mercari_device_auth_v1', 'fixture-only']]);
  const state = { time:100, calls:[], headers:sentHeaders, reads:0, posts:[], saved:null };
  const c = {
    URL, Headers, Response, TextEncoder, AbortController, atob, Blob, FormData, crypto:webcrypto,
    Date:{now:()=>state.time}, console, __MERCARI_TEST__:true, setTimeout, clearTimeout,
    location:{href:'https://test.invalid/'},
    localStorage: {
      getItem:k=>storage.get(k)??null,
      setItem:(k,v)=>storage.set(k,v),
      removeItem:k=>storage.delete(k),
    },
  };
  c.window = c;
  vm.createContext(c);
  vm.runInContext(source, c);
  c.cacheMacServiceUrl_(first);
  c.getSelectedProductGender = ()=>'men';
  c.buildDescriptionSystemPrompt = ()=>'テスト\n指示';
  c.waitForPoll_ = async()=>{};
  c.fetch = async (url, opts) => {
    state.calls.push(url);
    const {pathname,searchParams} = new URL(url);
    if (pathname === '/ping') {
      assert.equal(opts.headers.has('Authorization'), false);
      assert.equal(opts.body, undefined);
      if (state.pending) await state.pending;
      return Response.json({ok:true,authRequired:true}, {headers:state.headers});
    }
    assert.equal(opts.headers.get('Authorization'), 'Bearer fixture-only');
    if (pathname === '/describe/result') {
      state.reads++;
      const operationId = searchParams.get('operationId');
      assert.equal(operationId,state.saved.clientRequestId);
      return Response.json({operationId,status:'success',result:state.saved});
    }
    assert.equal(pathname, '/describe');
    assert.equal(opts.method, 'POST');
    const id = opts.headers.get('X-Operation-Id');
    assert.ok(c.readDescriptionOperations_().some(r=>r.operationId===id));
    const binary = opts.body instanceof FormData;
    const req = new Request(url, opts);
    const wire = await req.arrayBuffer();
    const payload = binary ? JSON.parse(opts.body.get('metadata')) : JSON.parse(opts.body);
    assert.equal(payload.copyEditor, payload.photoCheckMode==='finish' ? 'seller-v1' : undefined);
    assert.equal(payload.copyReview,payload.photoCheckMode==='finish'?'buyer-v1':undefined);
    assert.equal(payload.useResearch, payload.photoCheckMode==='finish' ? 'visible-v1' : undefined);
    const images = [];
    if (binary) {
      assert.match(req.headers.get('content-type'), /^multipart\/form-data; boundary=/);
      assert.equal(opts.headers.has('Content-Type'),false);
      assert.ok(!opts.body.get('metadata').includes('base64'));
      for (let i=0;i<payload.images.length;i++) {
        const photo = opts.body.get('photo_'+i);
        assert.deepEqual(payload.images[i], {size:photo.size,mediaType:photo.type});
        images.push({mediaType:photo.type,base64:Buffer.from(await photo.arrayBuffer()).toString('base64')});
      }
    } else {
      assert.equal(opts.headers.get('Content-Type'),'application/json');
      images.push(...payload.images);
    }
    assert.ok(!JSON.stringify(payload).includes('not-in-request'));
    const jsonSize = Buffer.byteLength(JSON.stringify({...payload,images}));
    state.posts.push({binary,images,mode:payload.photoCheckMode,wire:wire.byteLength,jsonSize});
    const notes = Object.fromEntries(images.map((_,i)=>['photo_'+(i+1),'picture '+i]));
    const output = payload.photoCheckMode === 'observe' ? notes : {photo_checks:notes};
    state.saved = {clientRequestId:id,text:JSON.stringify(output)};
    if (state.lose) throw new Error('Load failed');
    return Response.json(state.saved);
  };
  state.select = async () => {
    for (const key of ['showStatus','hideStatus','setPhotoProcessingLock_','renderPreviews',
      'invalidateGeneratedResultAfterInputChange_','updateGenerateButton','scheduleSave','updateDraftChecklist']) {
      c[key] = ()=>{};
    }
    c.processImage = async photo=>photo;
    await c.handlePhotoSelect({target:{files:[photos[0]]}});
  };
  state.generate = (count=16)=>c.callDescriptionAi(photos.slice(0,count));
  state.c = c;
  return state;
}

(async()=>{
  const shared = fixture();
  let release;
  shared.pending = new Promise(resolve=>{release=resolve;});
  await shared.select();
  assert.deepEqual(shared.calls, [first+'/ping']);
  const pending = shared.generate();
  assert.deepEqual(shared.calls, [first+'/ping']);
  release();
  assert.equal(JSON.parse(await pending).photo_notes.length,16);
  assert.deepEqual(shared.calls,[first+'/ping',first+'/describe']);
  const sent = shared.posts[0];
  assert.equal(sent.binary,true);
  assert.deepEqual(sent.images,photos.map(({mediaType,base64})=>({mediaType,base64})));
  assert.ok(sent.wire < sent.jsonSize*.76);

  const warm = fixture();
  await warm.c.prepareDescriptionConnection_();
  await warm.c.prepareDescriptionConnection_();
  warm.time += 14999;
  await warm.generate(1);
  await warm.generate(1);
  assert.deepEqual(warm.calls,[first+'/ping',first+'/describe',first+'/ping',first+'/describe']);
  await warm.c.prepareDescriptionConnection_();
  warm.time += 15000;
  warm.headers = {};
  await warm.generate();
  assert.deepEqual(warm.calls.slice(-4),[first+'/ping',first+'/ping',first+'/describe',first+'/describe']);
  assert.deepEqual(warm.posts.slice(-2).map(p=>[p.binary,p.mode,p.images.length]),
    [[false,'observe',4],[false,'finish',12]]);

  const switched = fixture();
  await switched.c.prepareDescriptionConnection_();
  switched.c.cacheMacServiceUrl_(second);
  switched.headers = {...sentHeaders,'X-Description-Upload':'multipart-v1, multipart-v1'};
  await switched.generate(1);
  assert.deepEqual(switched.calls,[first+'/ping',second+'/ping',second+'/describe']);
  assert.equal(switched.posts[0].binary,false);

  const moved = fixture();
  moved.pending = new Promise(resolve=>{release=resolve;});
  await moved.select();
  const generation = moved.generate(1);
  moved.c.cacheMacServiceUrl_(second);
  release();
  await generation;
  assert.deepEqual(moved.calls,[first+'/ping',second+'/ping',second+'/describe']);

  const offline = fixture();
  offline.c.navigator = {onLine:false};
  await offline.select();
  offline.c.navigator.onLine = true;
  offline.c.localStorage.removeItem('mercari_device_auth_v1');
  await offline.select();
  assert.deepEqual(offline.calls,[]);

  const failed = fixture();
  const discover = failed.c.getMercariServiceUrl;
  failed.c.getMercariServiceUrl = async () => { throw new Error('offline'); };
  await failed.select();
  failed.c.getMercariServiceUrl = discover;
  await failed.generate(1);
  assert.deepEqual(failed.calls,[first+'/ping',first+'/describe']);
  const damaged = fixture();
  await assert.rejects(damaged.c.callDescriptionAi([{base64:'x?',mediaType:'image/jpeg'}]), /1枚目/);
  assert.equal(damaged.c.readDescriptionOperations_().length,0);
  assert.deepEqual(damaged.calls,[first+'/ping']);

  const lost = fixture();
  lost.lose=true;
  assert.equal(JSON.parse(await lost.generate()).photo_notes.length,16);
  assert.equal(lost.posts.length,1);
  assert.equal(lost.posts[0].binary,true);
  assert.equal(lost.reads,1);
  assert.equal(lost.c.readDescriptionOperations_().length,0);
  console.log('PASS description multipart, warm-up, legacy fallback and recovery', sent.jsonSize, '->', sent.wire);
})().catch(error=>{console.error(error);process.exitCode=1;});
