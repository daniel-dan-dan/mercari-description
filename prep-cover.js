'use strict';

// The tray owns the photos and Mac requests. This preview only works with the
// supplied photo and local background bytes; the parent commits one replacement.
(function (root) {
  const sessions = new WeakMap();

  function original(photo) {
    return photo?.prepOriginal || photo;
  }

  function label(manufacturer, model) {
    const lines = [];
    for (const part of [manufacturer, model]) {
      if (typeof part !== 'string') continue;
      const value = part.replace(/\s+/g, ' ').trim();
      if (!value || /不明|未確認|要確認|確認中|推定|[?？]|^(?:なし|その他|ノーブランド|unknown|null|undefined|n\/a|[-ー―－]+)$/i.test(value)) continue;
      if (!lines.some(line => line.normalize('NFKC').toLowerCase() === value.normalize('NFKC').toLowerCase())) lines.push(value);
    }
    const text = lines.join('\n');
    // Never cut a model number short to fit the editor.
    return text && root.MercariPhotoText.normalizeOverlay({text}).text === text ? text : '';
  }

  function sourceUrl(photo) {
    const bytes = photo.base64HQ || photo.base64;
    const url = bytes ? 'data:' + (photo.mediaType || 'image/jpeg') + ';base64,' + bytes : photo.dataUrl;
    if (!/^data:image\/(?:jpeg|png|webp);base64,/i.test(url)) throw Error('元写真を読み込めませんでした。');
    return url;
  }

  function load(src, signal) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      function finish(error) {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        image.onload = image.onerror = null;
        if (error) reject(error);
        else resolve(image);
      }
      const cancel = () => finish(new DOMException('中止しました', 'AbortError'));
      const timeout = () => finish(Error('写真の読み込みに時間がかかっています。開き直してください。'));
      const timer = setTimeout(timeout, 20000);
      if (signal.aborted) return cancel();
      signal.addEventListener('abort', cancel, {once:true});
      image.onerror = () => finish(Error('写真を読み込めませんでした。'));
      image.onload = () => image.naturalWidth && image.naturalHeight ? finish() : image.onerror();
      image.src = src;
    });
  }

  function element(tag, name, caption = '') {
    const node = document.createElement(tag);
    node.className = 'prep-cover-' + name;
    if (tag === 'button') node.type = 'button';
    if (caption) node.textContent = caption;
    return node;
  }

  function mount(container, {photo, manufacturer, model, backgroundBlob, isCurrent, onApply}) {
    if (!container || !photo || typeof isCurrent !== 'function' || typeof onApply !== 'function') {
      throw Error('商品と1枚目の写真を選び直してください。');
    }
    sessions.get(container)?.destroy();
    const abort = new AbortController();
    const source = original(photo);
    const text = root.MercariPhotoText;
    const autoText = label(manufacturer, model);
    const overlay = text.normalizeOverlay(photo.textOverlay?.text ? photo.textOverlay : {text:autoText});
    const state = {image:null, pointers:new Map(), overlay, busy:false, layout:null};
    const hasSavedBackground = !!(photo.prepOriginal && photo.backgroundSource);
    let useText = !!overlay.text && (!photo.prepOriginal || !!photo.textOverlay);
    let useBackground = !!(backgroundBlob || hasSavedBackground);
    let background = null, pending = useBackground, warning = '', committed = false;

    const panel = element('section', 'panel');
    const title = element('h3', 'title', '1枚目の仕上がり');
    const canvas = element('canvas', 'preview');
    const choices = element('div', 'choices');
    const bg = element('button', 'background', '背景');
    const lettering = element('button', 'text', '文字');
    const reset = element('button', 'reset', '元写真');
    const note = element('p', 'note');
    const apply = element('button', 'apply', '1枚目に採用');
    const status = element('p', 'status');
    status.setAttribute('role', 'status');
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', '1枚目に使う内容');
    canvas.setAttribute('role', 'img');
    canvas.hidden = true;
    choices.append(bg, lettering, reset);
    panel.append(title, canvas, choices, note, status, apply);
    container.replaceChildren(panel);

    function current() {
      return !abort.signal.aborted && !committed && panel.parentNode === container && isCurrent();
    }
    function controls() {
      const locked = state.busy || !state.image || !current();
      bg.disabled = locked || (!background && !pending);
      lettering.disabled = locked || !overlay.text;
      reset.disabled = locked || !(useBackground || useText);
      bg.setAttribute('aria-pressed', String(useBackground));
      lettering.setAttribute('aria-pressed', String(useText));
      reset.setAttribute('aria-pressed', String(!useBackground && !useText));
      apply.disabled = locked || canvas.hidden || (useBackground && !background) || (useText && !state.layout);
      apply.textContent = committed ? '反映しました' : state.busy ? '反映中…'
        : useText || useBackground ? '1枚目に採用' : '元写真を使う';
      note.hidden = true;
      canvas.title = useText ? 'ドラッグで移動、ピンチで拡大縮小' : '1枚目のプレビュー';
      canvas.classList.toggle('with-text', !locked && !!state.layout);
    }
    function paint(target) {
      const ctx = target.getContext('2d');
      ctx.clearRect(0, 0, target.width, target.height);
      ctx.drawImage(useBackground && background ? background : state.image, 0, 0, target.width, target.height);
      return useText ? text.draw(target, state.overlay) : null;
    }
    function render() {
      if (!current() || !state.image) return;
      state.layout = null;
      try {
        state.layout = paint(canvas);
        if (state.layout) {
          state.overlay.x = state.layout.x / canvas.width;
          state.overlay.y = state.layout.y / canvas.height;
        } else if (useText) throw Error('文字を表示できませんでした。文字をオフにできます。');
        canvas.hidden = false;
        canvas.setAttribute('aria-label', (useBackground && background ? '背景つきの1枚目' : '元の1枚目')
          + (useText ? '　' + state.overlay.text : ''));
        if (!pending) status.textContent = warning;
      } catch (error) {
        canvas.hidden = true;
        status.textContent = error.message;
      }
      controls();
    }
    const clearGestures = root.MercariPhotoTextEditor.bindGestures(canvas, () => state, current, render);
    function choose(withBackground, withText) {
      if (state.busy || !current()) return;
      clearGestures(state);
      useBackground = withBackground;
      useText = withText;
      render();
    }
    bg.addEventListener('click', () => choose(!useBackground, useText));
    lettering.addEventListener('click', () => choose(useBackground, !useText));
    reset.addEventListener('click', () => choose(false, false));

    async function prepare() {
      status.textContent = '元写真を読み込んでいます…';
      controls();
      try {
        state.image = await load(sourceUrl(source), abort.signal);
        if (document.fonts?.ready) await document.fonts.ready;
        if (!current()) return false;
        const scale = Math.min(1, 720 / Math.max(state.image.naturalWidth, state.image.naturalHeight));
        canvas.width = Math.max(1, Math.round(state.image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(state.image.naturalHeight * scale));
        render();
        if (!pending) return true;
        status.textContent = '背景を準備しています…';
        if (backgroundBlob) {
          if (!(backgroundBlob instanceof Blob) || !backgroundBlob.size ||
              !/^image\/(?:png|webp|jpeg)$/i.test(backgroundBlob.type)) throw Error('背景を読み込めませんでした。');
          const url = URL.createObjectURL(backgroundBlob);
          let plate;
          try { plate = await load(url, abort.signal); }
          finally { URL.revokeObjectURL(url); }
          if (!current()) return false;
          const mask = await root.MercariBackgroundEngine.cutout(state.image,
            message => { if (current() && !state.busy) status.textContent = message; }, abort.signal);
          if (!current()) return false;
          const scene = root.MercariBackgroundScene;
          const result = document.createElement('canvas');
          const maxEdge = Math.min(MAX_MERCARI_EDGE, Math.max(state.image.naturalWidth, state.image.naturalHeight));
          scene.render(result, scene.prepare(state.image, mask), {
            scene:'generated', plate, size:86, mode:'preview', maxEdge,
          });
          background = result;
        } else {
          background = await load(sourceUrl(photo), abort.signal);
        }
      } catch (error) {
        if (!current()) return false;
        if (!state.image) {
          status.textContent = '元写真を読み込めませんでした。商品を開き直してください。';
          return false;
        }
        useBackground = false;
        warning = '背景を用意できませんでした。元写真や文字だけで進められます。';
      }
      pending = false;
      if (!current()) return false;
      if (!state.busy) render();
      return true;
    }

    apply.addEventListener('click', async () => {
      if (apply.disabled || state.busy || !current() || canvas.hidden) return;
      state.busy = true;
      clearGestures(state);
      controls();
      status.textContent = '1枚目に反映しています…';
      try {
        const chosenText = useText ? text.normalizeOverlay(state.overlay) : null;
        let replacement;
        if (useBackground && backgroundBlob) {
          // backgroundPhoto_ draws the text after exporting its clean base.
          // Keep the preview's base canvas clean for retries and later edits.
          const copy = photoCanvas_(background, MAX_MERCARI_EDGE);
          try { replacement = backgroundPhoto_(copy, {...source, textOverlay:chosenText}); }
          finally { copy.width = 0; }
        } else {
          const base = useBackground ? photo : source;
          replacement = await renderPhotoTextOutput_(base, chosenText);
        }
        if (useText && (!replacement.listingBase64 || !replacement.listingBase64HQ)) {
          throw Error('文字入りの写真を保存できませんでした。');
        }
        if (useText || useBackground) replacement.prepOriginal = source;
        if (photo.skipDraft) replacement.skipDraft = true;
        else delete replacement.skipDraft;
        if (!current()) return;
        if (await onApply(replacement, current) === false) throw Error('写真を反映できませんでした。');
        committed = true;
        if (!abort.signal.aborted) status.textContent = '出品写真の1枚目に反映しました。';
      } catch (error) {
        if (current()) status.textContent = error.message || '写真を反映できませんでした。';
      } finally {
        state.busy = false;
        if (!abort.signal.aborted) controls();
      }
    });

    function destroy() {
      if (abort.signal.aborted) return;
      abort.abort();
      clearGestures(state);
      if (panel.parentNode === container) container.replaceChildren();
      canvas.width = 0;
      if (background?.getContext) background.width = 0;
      background = state.image = null;
      sessions.delete(container);
    }
    const controller = Object.freeze({destroy, ready:prepare()});
    sessions.set(container, controller);
    return controller;
  }

  const api = Object.freeze({original, label, mount});
  root.MercariPrepCover = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
