'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ctx={__MERCARI_TEST__:true};
vm.runInNewContext(fs.readFileSync('photo-match.js','utf8'),ctx);
const api=ctx.MercariPhotoMatch;
for (const [w,h,x,y] of [[1280,1280,1024,1024],[900,1200,864,1152],[1200,900,1152,864],[1440,810,1360,768]]) {
  const actual=api.geometry({width:w,height:h},{width:x,height:y},1600);
  assert.deepEqual([...actual],[w,h]);
}
assert.throws(()=>api.geometry({width:400,height:700},{width:1024,height:1024},1600));
const rgba=(n,a=255)=>[n,n,n,a];
const src=[...rgba(20),...rgba(100),...rgba(99)];
const mask=[...rgba(0),...rgba(0,0),...rgba(0)];
assert.equal(api.compare(src,[...rgba(24),...rgba(240),...rgba(88)],mask),false);
assert.equal(api.compare(src,[...rgba(250),...rgba(240),...rgba(88)],mask),true);
assert.throws(()=>api.compare(src,[...rgba(250),...rgba(240),...rgba(250)],mask));
assert.throws(()=>api.compare(src,[...rgba(25),...rgba(0,0),...rgba(100)],mask));
assert.throws(()=>api.compare(src,src,new Uint8ClampedArray(src.length)));
for(const guide of [{},{direct:true},{direct:true,match:'reject'}]){
  assert.throws(()=>api.render({}, {}, {guide}),/元写真/);
}
console.log('PASS photo match: aspect, unverifiable input, changed product, transparency, original background replacement');
