'use strict';

const assert = require('node:assert/strict');
const {ctx, open, cutout, container, committed, photo, tick} = require('./test_prep_cover.cjs');

function controls(options) {
  const session = open(options);
  const part = name => container.children[0].children.find(node => node.className==='prep-cover-'+name);
  const header = part('header'), tools = part('tools');
  const [,repair] = header.children;
  const [brush,,finish] = tools.children;
  const [restore,erase,undo] = brush.children;
  const pointer = (type,x,y,pointerId=1)=>session.canvas.handlers[type]({
    type, clientX:x*.75+8, clientY:y+12, isPrimary:pointerId===1, button:0, pointerId, preventDefault(){},
  });
  return {...session,repair,restore,erase,undo,finish,tools,pointer};
}

(async () => {
  const scene = ctx.MercariBackgroundScene;
  const engine = ctx.MercariBackgroundEngine;
  const prepare = scene.prepareCover;
  const render = scene.render;
  let source, renders = 0, preparations = 0, segments = 0, previews = 0;
  const guide = {direct:true};
  const original = JSON.stringify(photo);
  engine.cutout = async image=>{ segments++; return cutout(image); };
  scene.prepareCover = async (image,mask,options)=>{
    preparations++;
    source = await prepare(image,mask,options);
    return source;
  };
  scene.render = (canvas,src,opts)=>{
    if (opts.mode === 'preview') previews++;
    return render(canvas,src,opts);
  };
  const match = {
    render(canvas,src,opts) {
      assert.equal(src,source);
      assert.equal(opts.guide,guide);
      assert.equal(opts.maxEdge,1000);
      assert.ok(opts.plate.url.startsWith('blob:'));
      canvas.width=750; canvas.height=1000;
      canvas.text='composite-'+(++renders);
      return {uncertain:renders===1};
    },
  };
  ctx.MercariPhotoMatch = match;
  const ui = controls({guide});
  await ui.ready;
  assert.equal(ui.repair.hidden,false);
  assert.equal(ui.background.attrs['aria-pressed'],'false');
  assert.equal(ui.text.attrs['aria-pressed'],'false');
  assert.match(ui.status.textContent,/元写真/);
  assert.equal(ui.title.textContent,'1枚目の写真');
  ui.background.click();
  assert.equal(ui.title.textContent,'1枚目の候補');
  assert.equal(ui.canvas.text,'composite-1');
  assert.match(ui.status.textContent,/確認/);
  ui.reset.click();
  assert.ok(!ui.canvas.text);
  ui.text.click();
  ui.background.click();
  assert.equal(ui.canvas.text,'composite-1MakerAB-123');

  const mask=source.mask, at=(x,y)=>mask[y*320+x], first=mask.slice();
  ui.repair.click();
  assert.equal(ui.title.textContent,'輪郭を直す');
  assert.equal(ui.apply.hidden,true);
  assert.equal(ui.styles.hidden,true);
  assert.ok(ui.apply.disabled && ui.undo.disabled && !ui.tools.hidden);
  assert.equal(await ui.applyForDraft(()=>true),false,'do not send an old photo while repairing');
  assert.match(ui.status.textContent,/輪郭の修正/);
  ui.pointer('pointerdown',30,100);
  ui.pointer('pointermove',62,100);
  ui.pointer('pointerdown',250,160,2);
  ui.pointer('pointerup',250,160,2);
  assert.equal(at(250,160),0,'second finger does not alter the mask');
  assert.ok(ui.finish.disabled);
  ui.pointer('pointerup',62,100);
  for (let x=30;x<=62;x++) assert.equal(at(x,100),255,'continuous brush');
  ui.erase.click();
  ui.pointer('pointerdown',140,125);
  ui.pointer('pointercancel',140,125);
  assert.equal(at(140,125),255,'cancelled pointer is rolled back');
  ui.pointer('pointerdown',140,125);
  ui.pointer('pointerup',140,125);
  assert.equal(at(140,125),0);
  ui.undo.click();
  assert.equal(at(140,125),255);
  assert.equal(at(30,100),255,'undo one stroke');
  ui.repair.click();
  assert.deepEqual(mask,first,'cancel entire edit');
  assert.equal(ui.canvas.text,'composite-1MakerAB-123');
  ui.repair.click();
  ui.pointer('pointerdown',60,100);
  ui.pointer('pointerup',65,101);
  assert.equal(at(62,101),255);
  ui.finish.click();
  assert.equal(ui.title.textContent,'1枚目の候補');
  assert.equal(ui.canvas.text,'composite-2MakerAB-123');
  assert.ok(!ui.apply.disabled && ui.tools.hidden);
  assert.equal(ui.styles.hidden,false);
  ui.background.click();
  ui.background.click();
  assert.equal(ui.canvas.text,'composite-2MakerAB-123');
  assert.deepEqual([segments,preparations,renders,previews],[1,1,2,0]);
  await ui.apply.click();
  assert.equal(ui.title.textContent,'1枚目の写真');
  assert.equal(committed.length,1);
  const chosen=committed.at(-1);
  assert.equal(chosen.textOverlay.text,'Maker\nAB-123');
  assert.equal(chosen.textOverlay.x,.04);
  assert.equal(chosen.prepOriginal,photo);
  assert.equal(JSON.stringify(photo),original);

  for (const broken of [undefined, {render:()=>({})}, {render:()=>{ throw Error('mismatch'); }}]) {
    ctx.MercariPhotoMatch=broken;
    const brokenUI=controls({guide});
    await brokenUI.ready;
    assert.ok(brokenUI.background.disabled && brokenUI.repair.hidden);
    assert.match(brokenUI.status.textContent,/元写真/);
    assert.ok(!brokenUI.apply.disabled);
  }
  assert.equal(previews,0,'a direct edit must never be used as an empty room');
  ctx.MercariPhotoMatch=match;
  const regular=controls({guide});
  await regular.ready;
  assert.equal(regular.background.attrs['aria-pressed'],'true');
  regular.repair.click();
  regular.pointer('pointerdown',60,60);
  const next=controls({backgroundBlob:null});
  await next.ready;
  assert.ok(next.repair.hidden && next.background.disabled);
  assert.equal(next.canvas.text,'MakerAB-123');
  await regular.apply.click();
  assert.equal(committed.length,1);

  const legacy=controls();
  await legacy.ready;
  assert.equal(legacy.background.attrs['aria-pressed'],'true');
  legacy.repair.click();
  legacy.pointer('pointerdown',60,100);
  assert.equal(await legacy.applyForDraft(()=>true),false);
  legacy.pointer('pointerup',62,100);
  legacy.finish.click();
  assert.equal(previews,2,'room previews still support manual edits');
  assert.equal(await legacy.applyForDraft(()=>true),true);
  assert.equal(committed.length,2,'a finished repair is an explicit change');
  assert.ok(committed.at(-1).backgroundSource);
  const valid = await cutout(source.image);
  engine.cutout = async()=>{throw Error('worker off');};
  const withOutline={outline:'stub'};
  scene.prepareCover=async(image,mask,options)=>{
    assert.equal(mask,null);
    assert.equal(options,withOutline);
    return {...scene.prepare(image,valid),uncertain:true};
  };
  const fallback=controls({guide:withOutline});
  await fallback.ready;
  assert.equal(fallback.background.attrs['aria-pressed'],'false');
  assert.equal(fallback.repair.hidden,false);
  fallback.repair.click();
  fallback.finish.click();
  assert.equal(fallback.background.attrs['aria-pressed'],'true');
  assert.match(fallback.status.textContent,/確認/);

  let settle;
  scene.prepareCover=(image)=>new Promise(resolve=>{settle=()=>resolve(scene.prepare(image,valid));});
  const obsolete=controls({guide:withOutline});
  await tick(); await tick();
  const latest=controls({backgroundBlob:null});
  settle();
  await latest.ready;
  assert.equal(await obsolete.ready,false);
  assert.equal(latest.canvas.text,'MakerAB-123');
  assert.equal(previews,4,'obsolete result was discarded');
  latest.destroy();
  console.log('PASS cover repair gestures, undo, safe direct editing, text, offline outline, stale jobs');
})().catch(e=>{console.error(e);process.exitCode=1;});
