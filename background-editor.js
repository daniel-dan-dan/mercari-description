'use strict';

(() => {
  const id = name => document.getElementById('background-' + name);
  const engine = globalThis.MercariBackgroundEngine, scene = globalThis.MercariBackgroundScene;
  const dialog = id('dialog'), preview = id('preview'), stage = id('stage');
  const scenes = [...dialog.querySelectorAll('[data-scene]')];
  const brushes = [...dialog.querySelectorAll('[data-brush]')];
  const pressed = (node, yes) => node.setAttribute('aria-pressed', String(!!yes));
  let session = null;

  function status(text) { id('status').textContent = text; }

  function imageFrom(url, signal) {
    return new Promise((resolve, reject) => {
      const photo = new Image();
      const finish = error => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', abort);
        photo.onload = photo.onerror = null;
        if (error) reject(error); else resolve(photo);
      };
      const abort = () => finish(new DOMException('中止しました', 'AbortError'));
      const timeout = setTimeout(() => finish(Error('読み込みに時間がかかっています。再試行してください。')), 20000);
      photo.onerror = () => finish(Error('画像を読み込めませんでした。もう一度お試しください。'));
      photo.onload = () => finish();
      signal.addEventListener('abort', abort, {once:true});
      photo.src = url;
    });
  }

  function controls(s) {
    const ready = !!s.source, repair = s.mode === 'repair', original = s.mode === 'original';
    const photoScene = !!s.tile.querySelector('img');
    for (const tile of scenes) {
      pressed(tile, tile === s.tile);
      tile.disabled = !ready;
    }
    id('photo').disabled = s.photos.length < 2;
    id('original').disabled = id('repair').disabled = id('size').disabled = !ready;
    id('choices').hidden = repair;
    id('tools').hidden = !repair;
    id('angle-row').hidden = !photoScene;
    id('color-note').hidden = s.tile.dataset.scene !== 'auto';
    id('undo').disabled = !s.history.length;
    id('brush-note').textContent = s.brush === 'patch'
      ? '脚のすき間などをタップすると、つながった近い色が消えます。'
      : '赤い部分が消えます。指でなぞって調整できます。';
    id('pen').parentElement.hidden = s.brush === 'patch';
    id('apply').disabled = !ready || repair || original || s.photos.length >= s.limit || !!s.invalid;
    id('apply').textContent = s.photos.length >= s.limit ? '写真が上限です' : '1枚目に追加';
    id('repair').textContent = repair ? '仕上がりを確認' : '輪郭を調整';
    id('original').textContent = original ? '仕上がりに戻る' : '元写真を見る';
    pressed(id('repair'), repair);
    pressed(id('original'), original);
    for (const button of brushes) pressed(button, s.brush === button.dataset.brush && !s.panning);
    pressed(id('zoom'), s.zoom);
    pressed(id('pan'), s.panning);
    id('pan').hidden = id('zoom-note').hidden = !s.zoom;
    stage.classList.toggle('adjusting', repair);
    stage.classList.toggle('enlarged', s.zoom);
    stage.classList.toggle('moving', s.panning);
  }

  function draw(s, canvas, size) {
    const plate = s.tile.querySelector('img');
    if (s.mode === 'preview' && plate && !plate.naturalWidth) throw Error('背景を読み込めません。別の背景を選ぶか、再試行してください。');
    scene.render(canvas,s.source,{
      scene:s.tile.dataset.scene, plate, angle:id('angle').value,
      size:id('size').value, mode:s.mode, maxEdge:size,
    });
  }

  function refresh(s) {
    if (!s || s !== session || !s.source) return;
    id('retry').hidden = true;
    s.invalid = false;
    try {
      if (!s.current()) throw Error('商品か写真が変わりました。閉じて選び直してください。');
      draw(s, preview, s.mode === 'repair' ? s.maxEdge : 720);
      if (s.mode === 'preview' && s.photo.textOverlay) MercariPhotoText.draw(preview, s.photo.textOverlay);
      status(s.mode === 'repair' ? '輪郭を直したら「仕上がりを確認」を押してください。'
        : s.mode === 'original' ? '背景変更前の写真です。元写真も残ります。'
        : s.photos.length >= s.limit ? '追加するには写真を1枚減らしてください。'
        : s.photos.length >= s.draftLimit ? '追加後、下書き保存には' + s.draftLimit + '枚以下に整理してください。'
        : '輪郭と足元をご確認ください。元写真も残ります。');
    } catch (error) {
      s.invalid = true;
      status(error.message || 'プレビューを表示できませんでした。');
      const plate = s.tile.querySelector('img');
      id('retry').hidden = !plate || !!plate.naturalWidth;
      preview.getContext('2d').clearRect(0,0,preview.width,preview.height);
    }
    controls(s);
  }

  function changeMode(s, next) {
    s.mode = next;
    s.stroke = null;
    s.panning = s.zoom = false;
    preview.style.transformOrigin = '';
    id('scroll').scrollTop = 0;
    refresh(s);
  }

  async function prepare(s) {
    s.abort?.abort();
    const controller = new AbortController();
    s.abort = controller;
    const active = () => s === session && !controller.signal.aborted && s.abort === controller;
    if (s.source) s.masks.set(s.photo, {mask:s.source.mask, initial:s.initial});
    s.source = null;
    s.photo = s.photos[Number(id('photo').value)];
    s.history = [];
    s.brush = 'restore';
    changeMode(s, 'preview');
    id('size').value = 86;
    id('angle').value = 'auto';
    id('retry').hidden = true;
    preview.width = preview.height = 640;
    controls(s);
    status('写真を読み込んでいます…');
    try {
      const image = await imageFrom(s.photo.base64HQ ? 'data:image/jpeg;base64,' + s.photo.base64HQ : s.photo.dataUrl, controller.signal);
      if (!active()) return;
      const cached = s.masks.get(s.photo);
      const mask = cached?.mask || await engine.cutout(image, message => { if (active()) status(message); }, controller.signal);
      if (!active()) return;
      s.initial = cached?.initial || mask.slice();
      s.source = scene.prepare(image,mask);
      refresh(s);
    } catch (error) {
      if (!active()) return;
      status(error.message || '切り抜きを準備できませんでした。');
      id('retry').hidden = false;
      controls(s);
    }
  }

  function close() {
    const s = session;
    if (!s) return;
    session = null;
    s.abort?.abort();
    if (s.frame) cancelAnimationFrame(s.frame);
    preview.width = preview.height = 1;
    if (dialog.open) dialog.close();
    s.release();
  }

  function open(options) {
    if (session || !engine || !scene || !options.photos.length) throw Error('背景編集を開始できません。');
    const s = session = {...options, masks:new Map(), tile:scenes[0]};
    try {
      id('photo').replaceChildren(...s.photos.map((_,i) => new Option((i+1) + '枚目', String(i))));
      id('pen').value = 6;
      dialog.showModal();
      prepare(s);
    } catch (error) { close(); throw error; }
  }
  id('photo').addEventListener('change', () => prepare(session));
  id('close').addEventListener('click', close);
  dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
  dialog.addEventListener('close', () => { if (!dialog.open) close(); });
  id('retry').addEventListener('click', () => {
    const s = session;
    const plate = s.tile.querySelector('img');
    if (!s.source || !plate) { prepare(s); return; }
    id('retry').hidden = true;
    status('背景を読み込んでいます…');
    plate.src = plate.src;
  });
  for (const tile of scenes) {
    tile.addEventListener('click', () => {
      session.tile = tile;
      session.mode = 'preview';
      refresh(session);
    });
    for (const event of ['load', 'error']) tile.querySelector('img')?.addEventListener(event, () => {
      if (session?.tile === tile && session.mode === 'preview') refresh(session);
    });
  }
  id('angle').addEventListener('change', () => changeMode(session, 'preview'));
  id('size').addEventListener('input', () => {
    session.mode = 'preview';
    refresh(session);
  });
  for (const mode of ['original','repair']) id(mode).addEventListener('click', () => {
    changeMode(session, session.mode === mode ? 'preview' : mode);
  });
  id('apply').addEventListener('click', () => {
    const s = session;
    if (!s?.source || s.invalid || s.mode !== 'preview' || id('apply').disabled) return;
    id('apply').disabled = true;
    const result = document.createElement('canvas');
    try {
      draw(s,result,s.maxEdge);
      s.add(s.photo,result);
    } catch (error) {
      status(error.message || '追加できませんでした。元写真は変更していません。');
      controls(s);
      return;
    } finally { result.width = 0; }
    close();
  });

  function remember(s, mask) {
    s.history.push(mask);
    if (s.history.length > 16) s.history.shift();
  }
  id('reset').addEventListener('click', () => {
    remember(session, session.source.mask.slice());
    session.source.mask.set(session.initial);
    refresh(session);
  });
  id('undo').addEventListener('click', () => {
    if (!session.history.length) return;
    session.source.mask.set(session.history.pop());
    refresh(session);
  });
  for (const button of brushes) button.addEventListener('click', () => {
    session.brush = button.dataset.brush;
    session.panning = false;
    controls(session);
  });
  id('zoom').addEventListener('click', () => {
    session.zoom = !session.zoom;
    session.panning = false;
    session.center = [.5,.5];
    preview.style.transformOrigin = '';
    controls(session);
  });
  id('pan').addEventListener('click', () => {
    session.panning = !session.panning;
    controls(session);
  });
  function paint(event) {
    const s = session, stroke = s?.stroke;
    if (!stroke || stroke.id !== event.pointerId) return;
    const rect = preview.getBoundingClientRect();
    if (s.panning) {
      const dx = event.clientX-stroke.x, dy = event.clientY-stroke.y;
      s.center = [s.center[0]-dx*2/rect.width,s.center[1]-dy*2/rect.height].map(v=>Math.max(0,Math.min(1,v)));
      preview.style.transformOrigin = s.center.map(n => n*100+'%').join(' ');
      stroke.x = event.clientX; stroke.y = event.clientY;
      return;
    }
    const x = (event.clientX-rect.left)*320/rect.width, y = (event.clientY-rect.top)*320/rect.height;
    const r = Number(id('pen').value), value = s.brush === 'erase' ? 0 : 255;
    const dx = x - (stroke.x ?? x), dy = y - (stroke.y ?? y);
    const steps = Math.max(1,Math.ceil(Math.hypot(dx,dy)/r));
    for (let i=0; i<steps; i++) engine.paintMask(s.source.mask,x-dx*i/steps,y-dy*i/steps,r,value);
    stroke.x=x; stroke.y=y;
    if (!s.frame) s.frame = requestAnimationFrame(() => {
      s.frame = null;
      if (s === session && s.mode === 'repair') refresh(s);
    });
  }
  preview.addEventListener('pointerdown', event => {
    const s = session;
    if (s?.mode !== 'repair' || !s.source || s.stroke || !event.isPrimary) return;
    if (s.brush === 'patch' && !s.panning) {
      const rect = preview.getBoundingClientRect(), before = s.source.mask.slice();
      if (!engine.clearPatch(s.source.mask, s.source.pixels,
          (event.clientX-rect.left)*320/rect.width, (event.clientY-rect.top)*320/rect.height)) {
        status('この範囲は変更していません。「消す」でなぞってください。');
        return;
      }
      remember(s, before);
      refresh(s);
      return;
    }
    preview.setPointerCapture(event.pointerId);
    s.stroke = {id:event.pointerId};
    if (s.panning) { s.stroke.x=event.clientX; s.stroke.y=event.clientY; return; }
    remember(s, s.source.mask.slice());
    paint(event);
  });
  preview.addEventListener('pointermove', paint);
  for (const name of ['pointerup','pointercancel','lostpointercapture']) preview.addEventListener(name,event => {
    if (session?.stroke?.id === event.pointerId) session.stroke = null;
  });

  globalThis.MercariBackgroundEditor = {open};
})();
