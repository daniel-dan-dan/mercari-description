'use strict';
// Offline: no profile, real uploads or orders.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const ctx={__MERCARI_TEST__:true,console,Blob,FormData,TextEncoder,atob,Response,crypto:webcrypto,
  URL:class extends URL {},localStorage:{getItem:()=>null}};
ctx.window=ctx;
vm.createContext(ctx);
const run=expression=>vm.runInContext(expression,ctx);
run(['catalog-data.js','app.js'].map(file=>fs.readFileSync(file,'utf8')).join('\n'));
async function photographed(field,count) {
  const url='https://fixture.invalid';
  const photos=Array.from({length:count},(_,i)=>({
    mediaType:['image/jpeg','image/png','image/webp'][i%3],
    base64:Buffer.alloc(100000+i,i).toString('base64')
  }));
  const payload={productId:'id1',operationId:'immutable-receipt',title:'テスト🎁\n改行',"測定":'横幅：３４',[field]:photos};
  const json=JSON.stringify(payload);
  assert.equal(ctx.estimatePhotoPayloadBytes_(payload,field),Buffer.byteLength(json));
  const weird={...payload,[field]:[{base64:'bad"データ'}]};
  assert.equal(ctx.estimatePhotoPayloadBytes_(weird,field),Buffer.byteLength(JSON.stringify(weird)));
  const old=ctx.buildPhotoUpload_(url,payload,field);
  assert.equal(old.body,json);
  assert.equal(old.headers['Content-Type'],'application/json');
  run('multipartListingUrl="'+url+'"');
  assert.equal(ctx.buildPhotoUpload_(url+'2',payload,field).body,json);
  assert.equal(ctx.buildDescriptionUpload_(url,payload).body,json,'capabilities must remain independent');
  const {body,headers}=ctx.buildPhotoUpload_(url,payload,field);
  assert.equal(Object.keys(headers).length,0);
  const data=JSON.parse(body.get('metadata'));
  assert.equal(data.operationId,payload.operationId);
  assert.equal(data.title,payload.title);
  assert.equal(data[field].length,count);
  assert.equal(Array.from(body.keys()).length,count+1);
  for(let i=0;i<count;i++){
    const item=body.get('photo_'+i);
    assert.equal(data[field][i].size,item.size);
    assert.equal(item.type,photos[i].mediaType);
    assert.equal(Buffer.from(await item.arrayBuffer()).toString('base64'),photos[i].base64);
  }
  assert.equal(JSON.stringify(payload),json,'the job and the original photo bytes must never change');
  const request=new Request(url,{method:'POST',body,headers});
  const bytes=(await request.arrayBuffer()).byteLength;
  assert.ok(bytes<Buffer.byteLength(json)*.76);
  console.log('PASS',field,count,'actual bytes',Buffer.byteLength(json),'to',bytes);
  assert.throws(()=>ctx.buildPhotoUpload_(url,{[field]:[photos[0],{...photos[1],base64:'***'}]},field),/2枚目/);
  run('multipartListingUrl=""');
}
async function photoUse() {
  const history=[];
  ctx.URL.createObjectURL=()=>{history.push('URL');return 'blob:temp'};
  ctx.URL.revokeObjectURL=url=>{history.push('revoke '+url)};
  ctx.FileReader=class {readAsDataURL(){history.push('reader');this.result='fallback';this.onload();}};
  ctx.loadImage=async url=>url;
  assert.equal(await ctx.loadLocalPhoto_(new Blob(['photo'])),'blob:temp');
  assert.deepEqual(history,['URL','revoke blob:temp']);
  history.length=0;
  ctx.loadImage=async url=>{if(url==='blob:temp')throw Error('fixture');return url};
  assert.equal(await ctx.loadLocalPhoto_(new Blob(['photo'])),'fallback');
  assert.deepEqual(history,['URL','revoke blob:temp','reader']);
  assert.equal(ctx.listingThumbnailUrl_({listingDataUrl:'edited',thumbnailBase64:'AAAA'}),'edited');
  assert.equal(ctx.listingThumbnailUrl_({listingBase64:'BBBB',thumbnailBase64:'AAAA',listingThumbnailBase64:'CCCC'}),'data:image/jpeg;base64,CCCC');
}
async function cachedRuntime() {
  const worker=fs.readFileSync('sw.js','utf8'), previous='mercari-description-v20260101a';
  let reads=0, match, names=['other-app-v20251201a',previous,'mercari-description-unsafe'];
  const w={console,URL,crypto:webcrypto, self:{location:new URL('https://fixture.invalid/app/sw.js'),addEventListener(){}},
    caches:{keys:async()=>names,match:async(path,options)=>{
      reads++;
      assert.equal(options.cacheName,previous);
      return match;
    }}};
  vm.createContext(w);vm.runInContext(worker,w);
  for (const path of ['./models/u2netp.onnx','./vendor/onnxruntime/ort-wasm-simd-threaded.wasm']) {
    const content=fs.readFileSync(path),headers={'Content-Type':'application/octet-stream'};
    match=new Response(content,{headers});
    assert.equal(await w.previousRuntime_(path),match);
    assert.equal(match.bodyUsed,false);
    match=new Response(content,{headers:{'Content-Type':'text/html'}});
    assert.equal(await w.previousRuntime_(path),null);
    content[content.length-1]^=1;
    match=new Response(content,{headers});
    assert.equal(await w.previousRuntime_(path),null);
  }
  assert.equal(reads,6);
  assert.equal(await w.previousRuntime_('./app.js'),null);
  names=['mercari-description-not-a-release','unrelated'];
  assert.equal(await w.previousRuntime_('./models/u2netp.onnx'),null);
  assert.equal(reads,6);
}
(async()=>{await photographed('images',30);await photographed('photos',20);await photoUse();await cachedRuntime();
  console.log('PASS compact previews, camera URL cleanup, browser fallback, exact runtime reuse, corrupted and unrelated cache rejection');
})().catch(e=>{console.error(e);process.exitCode=1});
