'use strict';
const assert = require('node:assert/strict');
const {paintMask, bounds} = require('../background-engine.js');
const {prepareCover, coverAlpha, render} = require('../background-scene.js');

const side=320, n=side*side;
const photo={width:640,height:480}, plate={width:1024,height:1024};
const empty=()=>new Uint8ClampedArray(n);
const at=(x,y)=>y*side+x;
const pixels=new Uint8ClampedArray(n*4).fill(255);
function rect(mask,left,top,w,h,opacity=255,rgb) {
  for (let y=top; y<top+h; y++) {
    mask.fill(opacity,at(left,y),at(left+w,y));
    if (rgb) for (let x=left; x<left+w; x++) pixels.set(rgb,at(x,y)*4);
  }
}

// Stub only PNG decoding + canvas. All masks and photo pixels are synthetic.
function header(width=640,height=480) {
  const bytes=Buffer.alloc(40);
  Buffer.from('89504e470d0a1a0a0000000d49484452','hex').copy(bytes);
  bytes.writeUInt32BE(width,16);
  bytes.writeUInt32BE(height,20);
  bytes[24]=8;
  return bytes.toString('base64');
}
const secondary=empty();
let decoded=0;
global.Image=class {
  async decode() {
    assert.ok(this.src.startsWith('data:image/png;base64,'));
    this.naturalWidth=640;
    this.naturalHeight=480;
    decoded++;
  }
};
function canvas() {
  const c={draws:[],shadows:[],getContext:()=>ctx};
  const ctx={
    canvas:c,save(){},restore(){},scale(){},fillRect(){},translate(x,y){c.shadows.push([x,y]);},
    createRadialGradient(){return {addColorStop(){}};},
    createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
    drawImage(image,...args){
      c.draws.push([image,...args]);
      c.image=image;
    },
    putImageData(d){c.values=d.data;c.drawnWidth=c.width;},
    getImageData(x,y,w,h) {
      if (c.image===photo) return {data:pixels};
      const data=new Uint8ClampedArray(w*h*4);
      for (let i=0; i<w*h; i++) {
        const j=at(Math.floor((i%w)*side/w),Math.floor(Math.floor(i/w)*side/h));
        if (c.image instanceof Image) data[i*4]=secondary[j];
        else if (c.image?.values) { data[i*4]=c.image.values[j*4]; data[i*4+1]=c.image.values[j*4+1]; }
      }
      return {data};
    },
  };
  return c;
}
global.document={createElement:canvas};
const guide={outline:header(),pitch:25,support:'床置き',genre:'stroller',light:'左光',slope:'水平'};
function preview(source,opts={}) {
  const target=canvas();
  render(target,source,{scene:'generated',mode:'preview',size:86,maxEdge:640,plate,...opts});
  return target;
}

(async()=>{
  const local=empty();
  rect(local,65,42,175,180,255,[35,35,40]);
  rect(local,75,222,26,21,255,[40,42,46]);
  secondary.set(local);
  rect(local,75,243,26,12,81,[41,40,43]);
  rect(secondary,75,243,26,12);
  rect(secondary,150,100,10,12,0);
  const before=local.slice();
  const source=await prepareCover(photo,local,guide);
  assert.equal(source.uncertain,false);
  assert.deepEqual(local,before);
  assert.equal(source.mask[at(80,253)],255,'restore faded wheel');
  assert.equal(source.mask[at(154,102)],255,'local detector restores missing inner detail');
  assert.deepEqual(bounds(source.mask),{left:65,top:42,right:239,bottom:254});
  assert.equal(source.mask.length,n);
  const alphaAt=(c,x,y)=>c.values[4*(Math.ceil(y*1.5)*c.drawnWidth+2*x)+3];
  const alpha=coverAlpha(source);
  assert.deepEqual([alpha.width,alpha.height],[640,480]);
  assert.equal(alphaAt(alpha,80,253),255);
  assert.equal(alphaAt(alpha,154,102),255);
  const box=bounds(source.mask);
  const wire=110*640+36;
  source.detail.fine[wire]=255;
  const withWire=coverAlpha(source,box);
  assert.equal(withWire.values[4*wire+3],255);
  assert.equal(box.left,18,'a thin cable remains inside the photo');
  source.detail.fine[wire]=0;
  paintMask(source.mask,80,253,3,0);
  paintMask(source.mask,44,100,4,255);
  const after=coverAlpha(source);
  assert.equal(alphaAt(after,80,253),0,'manual removal overrides native mask');
  assert.equal(alphaAt(after,44,100),255,'manual restoration overrides native mask');
  assert.equal(alphaAt(after,50,100),0);
  assert.deepEqual(local,before);

  const result=preview(source);
  assert.deepEqual([result.width,result.height],[640,480]);
  assert.equal(result.draws[0][0],plate);
  assert.equal(result.draws.at(-1)[0].draws[0][0],photo,'foreground always comes from photo');
  const fg=result.draws.at(-1)[0].draws;
  assert.deepEqual(fg[0].slice(5),fg[1].slice(5));
  assert.equal(alphaAt(fg[1][0],44,100),255,'render incorporates brush strokes');
  source.guide.light='右光';
  assert.ok(result.shadows.length>1);
  assert.ok(preview(source).shadows[0][0]<result.shadows[0][0]);
  for (const support of ['吊り下げ','壁掛け','平置き']) {
    source.guide.support=support;
    assert.deepEqual(preview(source).shadows,[]);
  }
  assert.equal(preview(source,{mode:'repair'}).draws[0][0],photo);

  assert.equal((await prepareCover(photo,null,guide)).uncertain,true);
  assert.equal((await prepareCover(photo,local,{...guide,genre:'glass'})).uncertain,true);
  const count=decoded;
  for (const outline of ['not a PNG',header(480,640),header(64000,48000),'a'.repeat(500000)]) {
    const result=await prepareCover(photo,local,{outline});
    assert.equal(result.uncertain,true);
    assert.ok(result.mask[at(80,253)]>128,'rescue connected tyre without Mac');
    await assert.rejects(prepareCover(photo,null,{outline}),/輪郭/);
  }
  assert.equal(decoded,count,'invalid outlines rejected before decoding');
  secondary.fill(0);
  await assert.rejects(prepareCover(photo,null,guide),/輪郭/);
  rect(secondary,250,20,40,140);
  const unrelated=await prepareCover(photo,local,guide);
  assert.equal(unrelated.uncertain,true);
  assert.equal(unrelated.mask[at(270,105)],0,'never combine disjoint subjects');
  const shoe=empty();
  rect(shoe,50,100,200,160,255,[15,12,16]);
  rect(shoe,50,260,100,11,255,[255,250,234]);
  rect(shoe,150,260,100,11,0,[255,250,234]);
  rect(shoe,50,271,200,29,0,[250,210,144]);
  const recovered=await prepareCover(photo,shoe,{genre:'snow'});
  assert.equal(recovered.uncertain,true,'a sole restored by colour alone needs review');
  assert.ok(recovered.mask[at(195,266)]>128);
  assert.equal(recovered.mask[at(195,276)],0);
  assert.equal(shoe[at(195,266)],0);
  console.log('PASS cover detail, original pixels, wheel, heel, alignment, confidence, contact light and manual corrections');
})().catch(error=>{console.error(error);process.exitCode=1;});
