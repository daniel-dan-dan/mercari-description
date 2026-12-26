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
  const field = part('field'), input = field.children[0], feedback = part('feedback');
  const type = value => { input.value = value; input.handlers.input(); };
  const toggle = part('toggle'), title = part('header').children[0];
  const ready = controller.ready.then(ok=>{
    if (ok && !options.collapsed && toggle.attrs['aria-expanded']==='false') toggle.click();
    return ok;
  });
  return {...controller,ready,title,toggle,canvas,background,text,reset,status,apply,styles,swatches,field,input,feedback,type};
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

  const folded = open({collapsed:true,backgroundBlob:null});
  await folded.ready;
  assert.equal(folded.toggle.attrs['aria-expanded'],'false');
  assert.ok(folded.field.hidden && folded.styles.hidden && !folded.canvas.hidden);
  assert.ok(!folded.apply.hidden,'unaccepted preview still has a manual action');
  assert.equal(folded.title.textContent,'1枚目の候補');
  assert.equal(folded.apply.textContent,'この画像を使う');
  folded.toggle.click();
  folded.type('修正した型番');
  folded.toggle.click();
  assert.ok(folded.field.hidden && folded.apply.hidden && folded.needsTextReview());
  assert.equal(folded.input.value,'修正した型番');
  assert.equal(folded.toggle.attrs['aria-expanded'],'true');
  const session = open();
  assert.equal(session.apply.disabled,true);
  await session.ready;
  assert.equal(committed.length,0,'preview never commits');
  assert.equal(masks,1);
  assert.equal(session.canvas.text,'MakerAB-123');
  assert.equal(session.input.value,'Maker\nAB-123');
  assert.equal(session.field.hidden,false);
  assert.equal(session.needsTextReview(),false);
  assert.equal(session.swatches['white-gold'].attrs['aria-pressed'],'true');
  assert.deepEqual([session.canvas.ink,session.canvas.inkEdge],['#ffffff','#a87927']);
  const backgroundCanvas = session.canvas.draws[0].image;
  assert.deepEqual([backgroundCanvas.width,backgroundCanvas.height],[750,1000]);
  assert.deepEqual(backgroundCanvas.draws[0].args,[-125,0,1000,1000],'plate keeps its aspect ratio');
  await Promise.all([session.apply.click(),session.apply.click()]);
  assert.equal(session.title.textContent,'1枚目の写真');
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
  const accepted = open({collapsed:true,photo:restored,backgroundBlob:null});
  await accepted.ready;
  assert.ok(accepted.apply.hidden && accepted.field.hidden);
  assert.equal(accepted.title.textContent,'1枚目の写真');
  accepted.toggle.click();
  assert.equal(accepted.input.value,chosen.textOverlay.text);
  accepted.type('手直し');
  assert.equal(accepted.title.textContent,'1枚目の候補');
  accepted.type(chosen.textOverlay.text);
  assert.equal(accepted.title.textContent,'1枚目の写真');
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
  assert.equal(plain.title.textContent,'1枚目の候補');
  assert.equal(plain.apply.textContent,'元写真を使う');
  assert.equal(plain.canvas.text || '','');
  assert.equal(committed.length,1);
  await plain.apply.click();
  assert.equal(plain.title.textContent,'1枚目の写真');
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

  // The same background is available for re-selection after an explicit
  // rejection. Remounting or correcting a model must not switch it back on.
  const coverId = 'prep-choice-1';
  const adopted = open({coverId});
  await adopted.ready;
  adopted.background.click();
  await adopted.apply.click();
  const textOnly = hydrate(compact(committed.at(-1)));
  assert.equal(textOnly.prepCoverId,coverId);
  assert.ok(!textOnly.backgroundSource);
  const legacy = open({photo:{...textOnly,prepCoverId:undefined},coverId});
  await legacy.ready;
  assert.equal(legacy.background.attrs['aria-pressed'],'false');
  async function saveChoice(input,change,options={}) {
    const writes=[];
    const ui = open({photo:input,coverId,...options,onApply:(output,isCurrent,forDraft)=>{
      assert.ok(isCurrent() && forDraft);
      writes.push(output);
    }});
    await ui.ready;
    assert.equal(await ui.applyForDraft(()=>true),true);
    assert.equal(writes.length,0,'opening the editor does not adopt a suggestion');
    change(ui);
    ui.toggle.click();
    assert.equal(await ui.applyForDraft(()=>true),true);
    assert.equal(writes.length,1);
    const result=hydrate(compact(writes[0]));
    assert.equal(result.prepCoverId,coverId);
    return result;
  }
  const corrected = await saveChoice(textOnly,ui=>{
    assert.equal(ui.title.textContent,'1枚目の写真');
    assert.equal(ui.background.attrs['aria-pressed'],'false');
    assert.equal(ui.background.disabled,false);
    ui.type('型番を訂正');
  });
  assert.ok(!corrected.backgroundSource);
  assert.equal(corrected.textOverlay.text,'型番を訂正');
  assert.equal(payload({photos:[corrected]}).photos[0].base64,bytes('750,1000,型番を訂正'));
  const colour = await saveChoice(corrected,ui=>ui.swatches['red-white'].click());
  assert.equal(colour.textOverlay.style,'red-white');
  assert.ok(!colour.backgroundSource);
  // A brightness edit made after adopting text changes the listing image,
  // not the original photo already submitted for analysis and AI editing.
  const brighter = hydrate(compact({...corrected, base64:bytes('bright'),
    base64HQ:bytes('bright HQ'),adjust:{...corrected.adjust,brightness:20}}));
  for (const plate of [null,backgroundBlob]) {
    const relabelled = await saveChoice(brighter,ui=>{
      assert.equal(ui.canvas.draws[0].image.url,'data:image/jpeg;base64,'+brighter.base64HQ);
      ui.type('訂正した型番');
    },{backgroundBlob:plate});
    assert.equal(relabelled.adjust.brightness,20);
    assert.equal(relabelled.base64,brighter.base64);
    assert.equal(relabelled.base64HQ,brighter.base64HQ);
    assert.equal(relabelled.textOverlay.text,'訂正した型番');
    assert.equal(original(relabelled).base64HQ,photo.base64HQ);
    assert.equal(original(relabelled).prepOriginal,undefined);
    const noText=await saveChoice(relabelled,ui=>ui.text.click(),{backgroundBlob:plate});
    assert.equal(noText.adjust.brightness,20);
    assert.equal(payload({photos:[noText]}).photos[0].base64,brighter.base64HQ);
    assert.equal(original(noText).base64HQ,photo.base64HQ);
  }
  const positioned = await saveChoice(colour,ui=>{
    for (const [type,x] of [['pointerdown',24],['pointermove',58],['pointerup',58]]) {
      ui.canvas.handlers[type]({type,clientX:x,clientY:30,pointerId:1,button:0,preventDefault(){}});
    }
  });
  assert.ok(positioned.textOverlay.x>colour.textOverlay.x);
  const withBackground = await saveChoice(positioned,ui=>ui.background.click());
  assert.ok(withBackground.backgroundSource);
  assert.equal(withBackground.textOverlay.style,'red-white');
  const withoutBackground = await saveChoice(withBackground,ui=>ui.background.click(),{backgroundBlob:null});
  assert.ok(!withoutBackground.backgroundSource);
  assert.equal(withoutBackground.base64HQ,photo.base64HQ);
  const withoutText = await saveChoice(withBackground,ui=>ui.text.click(),{backgroundBlob:null});
  assert.ok(withoutText.backgroundSource && !withoutText.textOverlay);
  assert.equal(payload({photos:[withoutText]}).photos[0].base64,withBackground.base64HQ);
  const asOriginal = await saveChoice(withBackground,ui=>ui.reset.click(),{backgroundBlob:null});
  assert.ok(!asOriginal.prepOriginal && !asOriginal.backgroundSource && !asOriginal.textOverlay);
  assert.equal(payload({photos:[asOriginal]}).photos[0].base64,photo.base64HQ);
  const reopened = open({photo:asOriginal,coverId});
  await reopened.ready;
  assert.equal(reopened.title.textContent,'1枚目の写真');
  assert.equal(reopened.reset.attrs['aria-pressed'],'true');
  assert.ok(!reopened.background.disabled && !reopened.text.disabled);
  const fresh = open({photo:asOriginal,coverId:'prep-choice-2'});
  await fresh.ready;
  assert.equal(fresh.title.textContent,'1枚目の候補');
  assert.equal(fresh.background.attrs['aria-pressed'],'true');
  const freshCount = committed.length;
  assert.equal(await fresh.applyForDraft(()=>true),true);
  assert.equal(committed.length,freshCount);

  const custom = {...chosen.textOverlay,style:'black-white',text:'My label',x:.17,y:.23,fontSize:.08,italic:false};
  const edit = open({photo:{...restored,textOverlay:{...custom}},backgroundBlob:null});
  await edit.ready;
  assert.equal(edit.swatches['black-white'].attrs['aria-pressed'],'true');
  assert.equal(edit.canvas.ink,'#161616');
  assert.deepEqual(Object.keys(edit.swatches).sort(),Object.keys(ctx.MercariPhotoText.STYLES).sort());
  for (const name of ['white-gold','white-black','red-white']) {
    edit.swatches[name].click();
    assert.equal(edit.title.textContent,'1枚目の候補');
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

  // A seller can correct the first preview, clear it, and re-edit after adoption.
  const correction = open();
  await correction.ready;
  correction.input.handlers.compositionstart();
  correction.type('にほ');
  assert.ok(correction.apply.disabled && correction.needsTextReview());
  assert.equal(await correction.applyForDraft(()=>true),false);
  assert.equal(correction.canvas.text,'MakerAB-123');
  correction.input.value='日本製\nAB-456';
  correction.input.handlers.compositionend();
  assert.equal(correction.canvas.text,'日本製AB-456');
  assert.ok(correction.needsTextReview());
  assert.match(correction.feedback.textContent,/「この画像を使う」/);
  for (const invalid of ['  ', '1\n2\n3\n4\n5', '品'.repeat(101)]) {
    correction.type(invalid);
    assert.equal(correction.input.value,invalid);
    assert.ok(!correction.canvas.hidden && !correction.input.disabled && !correction.field.hidden);
    assert.ok(correction.apply.disabled && correction.needsTextReview());
    assert.ok(!correction.canvas.text);
    assert.equal(correction.input.attrs['aria-invalid'],'true');
    assert.equal(await correction.applyForDraft(()=>true),false);
  }
  correction.type('日本製\nAB-456\n');
  assert.equal(correction.input.value,'日本製\nAB-456\n');
  assert.equal(correction.input.attrs['aria-invalid'],'false');
  correction.text.click();
  assert.ok(correction.field.hidden && !correction.needsTextReview());
  correction.text.click();
  assert.equal(correction.canvas.text,'日本製AB-456');
  await correction.apply.click();
  const revised = hydrate(compact(committed.at(-1)));
  assert.equal(revised.textOverlay.text,'日本製\nAB-456');
  assert.equal(revised.textOverlay.style,'white-gold');
  assert.equal(revised.base64HQ,chosen.base64HQ);
  assert.equal(payload({photos:[revised]}).photos[0].base64,bytes('750,1000,日本製AB-456'));
  assert.equal(original(revised).base64HQ,photo.base64HQ);
  const again = open({photo:revised,backgroundBlob:null});
  await again.ready;
  assert.equal(again.input.value,'日本製\nAB-456');
  assert.equal(again.needsTextReview(),false);
  again.swatches['red-white'].click();
  again.type('新型\nXY-5');
  await again.apply.click();
  assert.equal(revised.textOverlay.text,'日本製\nAB-456');
  assert.equal(committed.at(-1).textOverlay.text,'新型\nXY-5');
  assert.equal(committed.at(-1).textOverlay.style,'red-white');
  assert.equal(JSON.stringify(photo),originalCopy);

  // Saving without edits must not adopt an untouched suggestion. After a
  // correction, both background modes export the same text as manual adoption.
  for (const plate of [null,backgroundBlob]) {
    const applied=[];
    const auto=open({backgroundBlob:plate,onApply:(p,current,draft)=>{
      assert.ok(current() && draft);
      applied.push(p);
    }});
    await auto.ready;
    assert.equal(await auto.applyForDraft(()=>true),true);
    assert.equal(applied.length,0);
    auto.type('日本製\nAB-456');
    auto.toggle.click();
    assert.equal(auto.field.hidden,true);
    assert.equal(await auto.applyForDraft(()=>false),false,'input changed during rendering');
    assert.equal(auto.title.textContent,'1枚目の候補');
    assert.equal(applied.length,0);
    const first=auto.applyForDraft(()=>true);
    assert.equal(await auto.applyForDraft(()=>true),false,'busy editor');
    assert.equal(await first,true);
    assert.equal(auto.title.textContent,'1枚目の写真');
    assert.equal(applied.length,1);
    assert.equal(applied[0].textOverlay.text,'日本製\nAB-456');
    assert.equal(!!applied[0].backgroundSource,!!plate);
    assert.equal(original(applied[0]).base64HQ,photo.base64HQ);
    assert.equal(payload({photos:applied}).photos[0].base64,bytes('750,1000,日本製AB-456'));
  }
  const broken=open({backgroundBlob:null,onApply:()=>false});
  await broken.ready;
  broken.type('未反映');
  assert.equal(await broken.applyForDraft(()=>true),false);
  assert.ok(broken.needsTextReview());
  const stale=open({backgroundBlob:null});
  await stale.ready;
  stale.type('別商品');
  const staleWrite=stale.applyForDraft(()=>true);
  stale.destroy();
  assert.equal(await staleWrite,false);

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
  assert.equal(latest.text.attrs['aria-pressed'],'false');
  assert.equal(latest.title.textContent,'1枚目の写真');
  assert.equal(latest.styles.hidden,true);
  latest.text.click();
  assert.equal(latest.input.value,'');
  latest.type('手入力');
  assert.equal(latest.canvas.text,'手入力');
  obsolete.type('別の商品');
  assert.equal(latest.canvas.text,'手入力');
  assert.equal(committed.length,count);
  const scene = ctx.MercariBackgroundScene, prepareCover = scene.prepareCover;
  let resolving;
  scene.prepareCover = (image,mask) => new Promise(resolve=>{
    resolving = () => resolve({...scene.prepare(image,mask),uncertain:true});
  });
  const delayed = open();
  for (let i=0; i<10 && !resolving; i++) await tick();
  assert.ok(resolving);
  delayed.toggle.click();
  delayed.type('修正中');
  const delayedSave=delayed.applyForDraft(()=>true);
  resolving();
  await delayed.ready;
  assert.equal(await delayedSave,false,'uncertain background requires review');
  scene.prepareCover = prepareCover;
  assert.equal(delayed.background.attrs['aria-pressed'],'false');
  assert.equal(delayed.field.hidden,false);
  assert.equal(delayed.canvas.text,'修正中');
  assert.ok(delayed.needsTextReview());
  // If a newer visual edit overtakes a save while the cutout loads, do not
  // send either the old photo or a choice made after the save button tap.
  scene.prepareCover = (image,mask) => new Promise(resolve=>{
    resolving = () => resolve(scene.prepare(image,mask));
  });
  for (const changeLater of [true,false]) {
    resolving=null;
    const writes=[];
    const waitForBackground=open({onApply:output=>{writes.push(output);}});
    for (let i=0; i<10 && !resolving; i++) await tick();
    assert.ok(resolving);
    waitForBackground.toggle.click();
    waitForBackground.text.click();
    const pendingSave=waitForBackground.applyForDraft(()=>true);
    if(changeLater)waitForBackground.reset.click();
    resolving();
    await waitForBackground.ready;
    assert.equal(await pendingSave,!changeLater);
    assert.equal(writes.length,changeLater?0:1);
    if(!changeLater)assert.ok(writes[0].backgroundSource && !writes[0].textOverlay);
  }
  scene.prepareCover = prepareCover;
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
