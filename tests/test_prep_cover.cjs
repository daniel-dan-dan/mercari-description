'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const bytes = s => Buffer.from(s).toString('base64');
const tick = () => new Promise(resolve => setImmediate(resolve));

class Element {
  constructor(tag) {
    this.tag = tag;
    this.classList = {add(){}, remove(){}, toggle(){}};
    this.children = [];
    this.handlers = {};
    this.attrs = {};
    this.draws = [];
  }
  append(...children) { for (const child of children) { child.parentNode = this; this.children.push(child); } }
  replaceChildren(...children) {
    this.children.forEach(child => { child.parentNode = null; });
    this.children = [];
    this.append(...children);
  }
  addEventListener(type, callback) {
    const prev = this.handlers[type];
    this.handlers[type] = prev ? e=>{ prev(e); return callback(e); } : callback;
  }
  getBoundingClientRect() { return {left:8,top:12,width:240,height:320}; }
  setPointerCapture(id) { this.capture = id; }
  hasPointerCapture(id) { return this.capture === id; }
  releasePointerCapture() { this.capture = null; }
  setAttribute(name, value) { this.attrs[name] = value; }
  click() { if (!this.disabled) return this.handlers.click(); }
  getContext() {
    return {
      canvas:this, save(){}, restore(){}, translate(){}, scale(){}, fillRect(){},
      clearRect:()=>{ this.text = ''; this.draws = []; },
      drawImage:(image,...args)=>{ this.draws.push({image,args}); this.text = image.text; },
      measureText:line=>({width:line.length*10}),
      strokeText(){ this.canvas.inkEdge = this.strokeStyle; },
      fillText(line){ this.canvas.ink = this.fillStyle; this.canvas.text = (this.canvas.text || '') + line; },
      createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}), putImageData(){},
      getImageData:()=>({data:new Uint8ClampedArray(320*320*4)}),
      createRadialGradient:()=>({addColorStop(){}}),
    };
  }
  toDataURL() { return 'data:image/jpeg;base64,' + bytes([this.width,this.height,this.text].join(',')); }
}

class ImageMock {
  set src(value) {
    this.url = value;
    const plate = value.startsWith('blob:');
    this.width = this.naturalWidth = plate ? 1024 : 750;
    this.height = this.naturalHeight = plate ? 1024 : 1000;
    setImmediate(() => this.onload?.());
  }
}
const ctx = {
  console, URL, Blob, AbortController, DOMException, Image:ImageMock, Intl,
  setTimeout, clearTimeout, requestAnimationFrame:setImmediate, cancelAnimationFrame:clearImmediate, __MERCARI_TEST__:true,
  localStorage:{getItem:()=>null},
  fetch(){ throw Error('No network'); },
  document:{createElement:tag=>new Element(tag),getElementById:()=>null,querySelectorAll:()=>[],querySelector:()=>null},
};
ctx.window = ctx;
vm.createContext(ctx);
const run = code => vm.runInContext(code,ctx);
for (const file of ['catalog-data','photo-adjust','photo-text','photo-text-editor','background-engine',
    'background-scene','prep-cover','app']) run(fs.readFileSync(file+'.js','utf8'));
const {mount,original,label} = ctx.MercariPrepCover;
const {hydrateTemporaryDraftPhoto_:hydrate,compactTemporaryDraftPhoto_:compact,buildDraftPayload_:payload} = ctx.MercariAppTestHooks;
const photo = hydrate({mediaType:'image/jpeg',base64:bytes('plain'),base64HQ:bytes('HQ'),
  originalBase64HQ:bytes('before adjustment'),adjustSourceVersion:1,adjust:{brightness:4}});
const originalCopy = JSON.stringify(photo);
const container = new Element('div');
const backgroundBlob = new Blob(['empty room'],{type:'image/jpeg'});
let current = true, committed = [], masks = 0;
const cutout = async (image) => {
  assert.equal(image.url,'data:image/jpeg;base64,'+photo.base64HQ);
  masks++;
  const mask = new Uint8ClampedArray(320*320);
  for (let y=30; y<290; y++) mask.fill(255,y*320+80,y*320+240);
  return mask;
};
ctx.MercariBackgroundEngine.cutout = cutout;
function open(options={}) {
  const controller = mount(container, {photo, backgroundBlob, manufacturer:'Maker', model:'AB-123',
    isCurrent:()=>current, onApply:p=>{ committed.push(p); }, ...options});
  const part = name => container.children[0].children.find(node => node.className==='prep-cover-'+name);
  const [canvas,choices,styles,status,apply] = ['preview','choices','styles','status','apply'].map(part);
  const swatches = Object.fromEntries(styles.children.filter(x=>x.tag==='button').map(x=>[x.attrs['data-cover-style'],x]));
  const [background,text,reset] = choices.children;
  return {...controller,canvas,background,text,reset,status,apply,styles,swatches};
}
module.exports = {ctx, open, cutout, container, committed, photo, tick};
if (require.main === module) (async () => {
  assert.equal(label('Maker','AB-123'),'Maker\nAB-123');
  assert.equal(label('Maker', 'ＭＡＫＥＲ'),'Maker');
  assert.equal(label('メーカー不明','---'),'');
  assert.equal(label('要確認','ABC?'),'');
  assert.equal(label('Maker','X'.repeat(100)),'');
  assert.equal(label(null,'AB-123'),'AB-123');
  assert.equal(original(photo),photo);

  const session = open();
  assert.equal(session.apply.disabled,true);
  await session.ready;
  assert.equal(committed.length,0,'preview never commits');
  assert.equal(masks,1);
  assert.equal(session.canvas.text,'MakerAB-123');
  assert.equal(session.swatches['white-gold'].attrs['aria-pressed'],'true');
  assert.deepEqual([session.canvas.ink,session.canvas.inkEdge],['#ffffff','#a87927']);
  const backgroundCanvas = session.canvas.draws[0].image;
  assert.deepEqual([backgroundCanvas.width,backgroundCanvas.height],[750,1000]);
  assert.deepEqual(backgroundCanvas.draws[0].args,[-125,0,1000,1000],'plate keeps its aspect ratio');
  await Promise.all([session.apply.click(),session.apply.click()]);
  assert.equal(committed.length,1);
  const chosen = committed[0];
  assert.equal(chosen.textOverlay.text,'Maker\nAB-123');
  assert.equal(chosen.textOverlay.style,'white-gold');
  assert.equal(chosen.textOverlay.x,.04);
  assert.equal(chosen.listingBase64HQ,bytes('750,1000,MakerAB-123'));
  assert.equal(chosen.base64HQ,bytes('750,1000,'));
  assert.equal(original(chosen),photo);
  assert.equal(JSON.stringify(photo),originalCopy);
  const restored = hydrate(compact(chosen));
  assert.equal(original(restored).originalBase64HQ,photo.originalBase64HQ);
  assert.equal(original(restored).base64HQ,photo.base64HQ);
  assert.equal(restored.textOverlay.text,chosen.textOverlay.text);
  const others = Array.from({length:19}, (_,i)=> hydrate({base64:bytes('other-'+i)}));
  ctx.photos = [photo,...others];
  run('uploadedImages = photos.slice()');
  const fingerprint = run('generationSourceFingerprint_()');
  ctx.photos[0] = restored;
  run('uploadedImages = photos.slice()');
  assert.equal(run('generationSourceFingerprint_()'),fingerprint);
  assert.deepEqual(Array.from(run('descriptionPhotos_()'),p=>p.base64),[photo,...others].map(p=>p.base64));
  const draft = payload({photos:ctx.photos}).photos;
  assert.equal(draft.length,20);
  assert.equal(draft[0].base64,chosen.listingBase64HQ);
  assert.deepEqual(Array.from(draft.slice(1),p=>p.base64),others.map(p=>p.base64));

  const plain = open({photo:restored,backgroundBlob:null});
  await plain.ready;
  plain.reset.click();
  assert.equal(plain.canvas.text || '','');
  assert.equal(committed.length,1);
  await plain.apply.click();
  assert.equal(committed.at(-1).base64HQ,photo.base64HQ);
  assert.equal(committed.at(-1).prepOriginal,undefined);
  assert.equal(committed.at(-1).listingBase64HQ,'');

  const bg = open({photo:{...restored,skipDraft:true}});
  await bg.ready;
  bg.text.click();
  await bg.apply.click();
  assert.equal(committed.at(-1).textOverlay,undefined);
  assert.equal(committed.at(-1).skipDraft,true);
  assert.ok(committed.at(-1).backgroundSource);
  assert.equal(original(committed.at(-1)).prepOriginal,undefined,'no chain of previous covers');
  const lettering = open();
  await lettering.ready;
  lettering.background.click();
  await lettering.apply.click();
  assert.equal(committed.at(-1).base64HQ,photo.base64HQ);
  assert.equal(committed.at(-1).listingBase64HQ,chosen.listingBase64HQ);
  assert.equal(committed.at(-1).backgroundSource,undefined);

  const custom = {...chosen.textOverlay,style:'black-white',text:'My label',x:.17,y:.23,fontSize:.08,italic:false};
  const edit = open({photo:{...restored,textOverlay:{...custom}},backgroundBlob:null});
  await edit.ready;
  assert.equal(edit.swatches['black-white'].attrs['aria-pressed'],'true');
  assert.equal(edit.canvas.ink,'#161616');
  assert.deepEqual(Object.keys(edit.swatches).sort(),Object.keys(ctx.MercariPhotoText.STYLES).sort());
  for (const name of ['white-gold','white-black','red-white']) {
    edit.swatches[name].click();
    assert.equal(edit.swatches[name].attrs['aria-pressed'],'true');
    assert.equal(Object.values(edit.swatches).filter(b=>b.attrs['aria-pressed']==='true').length,1);
    assert.equal(edit.canvas.ink,ctx.MercariPhotoText.STYLES[name].fill);
    assert.equal(edit.canvas.inkEdge,ctx.MercariPhotoText.STYLES[name].stroke);
  }
  edit.text.click();
  assert.equal(edit.styles.hidden,true);
  edit.text.click();
  assert.equal(edit.styles.hidden,false);
  assert.equal(edit.canvas.ink,'#ed2639');
  await edit.apply.click();
  const saved = hydrate(compact(committed.at(-1)));
  const {x,y,...savedStyle} = saved.textOverlay;
  assert.ok(Math.abs(x-custom.x)<1e-12 && Math.abs(y-custom.y)<1e-12);
  assert.deepEqual({...savedStyle,x:custom.x,y:custom.y},{...custom,style:'red-white'});
  assert.equal(saved.base64HQ,chosen.base64HQ);
  const remake = open({photo:saved});
  await remake.ready;
  assert.equal(remake.swatches['red-white'].attrs['aria-pressed'],'true');
  assert.equal(remake.canvas.text,'My label');
  assert.equal(ctx.MercariPhotoText.normalizeOverlay({text:'manual'}).style,'white-black');

  const count = committed.length;
  const inactive = open({backgroundBlob:null});
  await inactive.ready;
  const pending = inactive.apply.click();
  current = false;
  await pending;
  current = true;
  assert.equal(committed.length,count,'switch during export cancels commit');
  const obsolete = open();
  const latest = open({backgroundBlob:null,manufacturer:'不明',model:'---'});
  assert.equal(await obsolete.ready,false);
  await latest.ready;
  assert.equal(latest.background.disabled,true);
  assert.equal(latest.text.disabled,true);
  assert.equal(latest.styles.hidden,true);
  assert.equal(committed.length,count);
  ctx.MercariBackgroundEngine.cutout = async()=>{throw Error('mask failed');};
  const failed = open();
  await failed.ready;
  assert.equal(failed.background.disabled,true);
  assert.match(failed.status.textContent,/背景を用意できません/);
  assert.equal(failed.apply.disabled,false,'text-only remains available');
  const retry = open({backgroundBlob:null,onApply:async()=>{throw Error('容量不足');}});
  await retry.ready;
  await retry.apply.click();
  assert.match(retry.status.textContent,/容量不足/);
  assert.equal(retry.apply.disabled,false);
  retry.destroy();
  assert.equal(committed.length,count);
  assert.equal(container.children.length,0);
  console.log('PASS cover preview, original AI bytes, editable lettering, 20-photo draft, reset and stale results');
})().catch(e=>{ console.error(e); process.exitCode=1; });
