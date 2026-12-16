'use strict';
const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');

const source = ['catalog-data.js', 'app.js'].map(f => fs.readFileSync(f,'utf8')).join('\n');
const endpoint = 'https://fixture.trycloudflare.com';
const photos = n => Array.from({ length:n }, (_,i) => ({
  mediaType:'image/jpeg', base64:'photo-' + (i+1), base64HQ:'never send the HQ copy'
}));
const key = 'mercari_pending_description_operations_v1';
const notes = images => images.map(p => p.base64.slice(0,16));
const reply = (data, headers = {}) => Response.json(data, {headers});

// Recreate a new tab with the same client receipts and fake Mac history.
function app({ header='30', storage=new Map(), saved=new Map(), approve=false } = {}) {
  const record = {storage, saved, header, posts:[], reads:[], pings:0, lost:'', unknown:new Set()};
  const c = { console, URL, TextEncoder, crypto:webcrypto, __MERCARI_TEST__:true,
    confirm:()=>approve,
    localStorage:{ getItem:k=>storage.get(k)??null, setItem:(k,v)=>storage.set(k,v) } };
  c.window = c;
  vm.createContext(c);
  vm.runInContext(source, c);
  c.cacheMacServiceUrl_(endpoint);
  c.getSelectedProductGender = ()=>'other';
  c.buildDescriptionSystemPrompt = ()=>'fixture';
  c.fetchListingStyleFromMac = async ()=>'';
  c.waitForPoll_ = async ()=>{};
  c.fetchWithTimeout = async (url, options={})=>{
    const {pathname,searchParams} = new URL(url);
    if (pathname === '/ping') {
      record.pings++;
      return reply({ok:true,authRequired:true},record.header ? {'X-Description-Max-Images':record.header} : {});
    }
    if (pathname === '/describe/health') return reply({});
    if (pathname === '/describe/result') {
      const operationId = searchParams.get('operationId');
      record.reads.push(operationId);
      if (record.interruptRead) {
        record.interruptRead = false;
        throw new Error('Load failed');
      }
      if (record.unknown.has(operationId) || !saved.has(operationId)) return reply({operationId,status:'unknown'});
      return reply({operationId,status:'success',result:saved.get(operationId)});
    }
    assert.equal(pathname, '/describe');
    const id = options.headers['X-Operation-Id'];
    const body = JSON.parse(options.body);
    const mode = body.photoCheckMode;
    record.posts.push([mode,body.images.length]);
    assert.ok(JSON.parse(storage.get(key)).some(entry => entry.operationId===id));
    assert.ok(body.images.every(img => !Object.hasOwn(img,'base64HQ')));
    const checks = Object.fromEntries(notes(body.images).map((note,i)=>['photo_'+(i+1),note]));
    const output = mode === 'observe' ? checks : {photo_checks:checks};
    if (record.damage) record.damage(output);
    const result = {clientRequestId:id, text:JSON.stringify(output)};
    saved.set(id,result);
    if (mode === record.lost) {
      record.unknown.add(id);
      throw new Error('Load failed');
    }
    return reply(result);
  };
  record.generate = images => c.callDescriptionAi(images).then(text => JSON.parse(text).photo_notes);
  record.receipts = () => JSON.parse(storage.get(key)||'[]');
  return record;
}

(async()=>{
  for (const n of [1,12,13,20,30]) {
    const a = app(), images = photos(n);
    assert.deepEqual(await a.generate(images),notes(images));
    assert.deepEqual(a.posts,[['finish',n]]);
    assert.equal(a.pings,1);
    assert.deepEqual(a.receipts(),[]);
  }
  const legacy = app();
  await legacy.generate(photos(15));
  // Capability cannot leak across a downgrade, partial header or mixed version.
  for (const value of ['', '12','30x','30, 30']) {
    legacy.header = value;
    assert.deepEqual(await legacy.generate(photos(15)),notes(photos(15)));
    assert.deepEqual(legacy.posts.slice(-2),[['observe',3],['finish',12]]);
  }
  assert.equal(legacy.pings,5);
  const maxBytes = 12*1024*1024-256000;
  for (const excess of [0,4]) {
    const a = app(), images = photos(13);
    images[12].base64 = 'Q'.repeat(maxBytes + excess - images.slice(0,12).reduce((s,p)=>s+p.base64.length,0));
    assert.deepEqual(await a.generate(images),notes(images));
    assert.deepEqual(a.posts,excess ? [['observe',1],['finish',12]] : [['finish',13]]);
    assert.equal(a.pings,1);
  }
  const invalid = app();
  await assert.rejects(invalid.generate(photos(31)),/1〜30/);
  await assert.rejects(invalid.generate([...photos(14),{base64:'   '}]),/15枚目/);
  assert.equal(invalid.pings,0);
  assert.deepEqual(invalid.posts,[]);

  for (const damage of [
    out=>delete out.photo_checks,
    out=>delete out.photo_checks.photo_15,
    out=>{out.photo_checks.photo_9='  ';},
  ]) {
    const a = app();
    a.damage = damage;
    await assert.rejects(a.generate(photos(15)),/確認結果に不足/);
    assert.equal(a.receipts().length,1);
    await assert.rejects(a.generate(photos(15)),/確認結果に不足/);
    assert.deepEqual(a.posts,[['finish',15]]);
    assert.deepEqual(a.reads,[a.receipts()[0].operationId]);
  }

  const small = app();
  small.damage = out=>delete out.photo_checks;
  await assert.rejects(small.generate(photos(1)),/確認結果に不足/);
  const smallRetry = app({header:'',storage:small.storage,saved:small.saved});
  await assert.rejects(smallRetry.generate(photos(1)),/確認結果に不足/);
  assert.deepEqual(smallRetry.posts,[]);

  // Unknown after upload, then resume with the opposite capability.
  for (const [header,next] of [['30',''],['','30']]) {
    const a = app({header});
    a.lost='finish';
    await assert.rejects(a.generate(photos(15)),e=>e.ambiguousDescriptionResult);
    const {storage,saved}=a;
    const b = app({header:next,storage,saved});
    assert.deepEqual(await b.generate(photos(15)),notes(photos(15)));
    assert.deepEqual(b.posts,[]);
    assert.deepEqual(b.reads,[...saved.keys()]);
    assert.deepEqual(b.receipts(),[]);
  }

  // A pre-upgrade partial batch must be read first, not hidden by a new full upload.
  const images = photos(30);
  const oldFingerprint = createHash('sha256').update(JSON.stringify({
    images:images.slice(24).map(({mediaType,base64})=>({mediaType,base64})),
    audience:'other',mode:'observe',evidence:'',
  })).digest('hex');
  const oldId = 'describe-before-upgrade';
  const partial = app();
  partial.storage.set(key,JSON.stringify([{operationId:oldId,fingerprint:oldFingerprint,createdAt:1}]));
  await assert.rejects(partial.generate(images),e=>e.ambiguousDescriptionResult);
  assert.deepEqual(partial.posts,[]);
  assert.deepEqual(partial.reads,[oldId]);
  partial.saved.set(oldId,{clientRequestId:oldId,text:JSON.stringify(
    Object.fromEntries(notes(images.slice(24)).map((s,i)=>['photo_'+(i+1),s])))});
  assert.deepEqual(await partial.generate(images),notes(images));
  assert.deepEqual(partial.posts,[['observe',12],['finish',12]]);
  assert.deepEqual(partial.receipts(),[]);

  // A result lookup may refresh the address, never the paid POST.
  const lost = app();
  lost.lost = 'finish';
  await assert.rejects(lost.generate(photos(15)),e=>e.ambiguousDescriptionResult);
  const recover = app({storage:lost.storage,saved:lost.saved});
  recover.interruptRead=true;
  assert.deepEqual(await recover.generate(photos(15)),notes(photos(15)));
  assert.equal(recover.pings,2);
  assert.deepEqual(recover.posts,[]);

  // Only explicit approval after an unknown receipt may start a fresh split.
  const missing = app();
  missing.lost = 'finish';
  await assert.rejects(missing.generate(photos(15)),e=>e.ambiguousDescriptionResult);
  const decline = app({header:'',storage:missing.storage});
  await assert.rejects(decline.generate(photos(15)),e=>e.ambiguousDescriptionResult);
  assert.deepEqual(decline.posts,[]);
  const approved = app({header:'',storage:missing.storage,approve:true});
  assert.deepEqual(await approved.generate(photos(15)),notes(photos(15)));
  assert.deepEqual(approved.posts,[['observe',3],['finish',12]]);
  console.log('PASS one-pass images, byte limits, receipt recovery across upgrades/downgrades and missing evidence');
})().catch(error=>{console.error(error);process.exitCode=1;});
