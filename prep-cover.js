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

  // This is only the local detector's unedited mask. The Mac outline,
  // geometry/colour checks and the seller's repair strokes run on every edit.
  let warm;
  function matchesMask(productId, source) {
    return !!warm && !!productId && warm.id===productId && !!source &&
      warm.version===root.MercariPublicConfig?.version &&
      warm.mediaType===source.mediaType && warm.base64===source.base64 &&
      warm.hq===source.base64HQ;
  }
  function primeMask(productId, photo, start=false) {
    const source=original(photo);
    if (matchesMask(productId,source)) return;
    warm?.abort.abort();
    warm=null;
    if (!start || !productId || !source?.base64 || !root.MercariBackgroundEngine?.cutout) return;
    const entry=warm={id:productId, version:root.MercariPublicConfig?.version,
      mediaType:source.mediaType,base64:source.base64,hq:source.base64HQ,abort:new AbortController()};
    const {signal}=entry.abort;
    entry.result=(async()=>{
      const image=await load(sourceUrl(source),signal);
      if (signal.aborted) return null;
      const mask=await root.MercariBackgroundEngine.cutout(image,null,signal);
      return signal.aborted || mask?.length!==320*320 ? null : mask;
    })().catch(()=>null); // Optional warm-up. Normal preview can still run the detector.
  }

  function mount(container, {photo, productId, coverId, manufacturer, model, backgroundBlob, guide, isCurrent, onApply}) {
    if (!container || !photo || typeof isCurrent !== 'function' || typeof onApply !== 'function') {
      throw Error('商品と1枚目の写真を選び直してください。');
    }
    sessions.get(container)?.destroy();
    const abort = new AbortController();
    const source = original(photo);
    const text = root.MercariPhotoText;
    const autoText = label(manufacturer, model);
    const overlay = text.normalizeOverlay(photo.textOverlay?.text ? photo.textOverlay : {text:autoText, style:'white-gold'});
    const initialText = overlay.text;
    const state = {image:null, pointers:new Map(), overlay, busy:false, layout:null};
    let composing = false, textError = '', expanded = false;
    const savedOverlay = photo.textOverlay?.text ? {...overlay} : null;
    const hasSavedBackground = !!(photo.prepOriginal && photo.backgroundSource);
    // After accepting lettering alone the seller can still adjust brightness.
    // Its clean listing pixels differ from the source used to verify the AI edit.
    const listingBase = photo.prepOriginal && !hasSavedBackground &&
      (photo.base64HQ !== source.base64HQ || photo.base64 !== source.base64) ? photo : source;
    // A downloaded candidate can still be selected later. Its presence does
    // not undo a previous choice of text only or the unmodified original.
    // Earlier text-only edits have a prepOriginal but no cover receipt.
    const savedChoice = (coverId && photo.prepCoverId === coverId) ||
      (!photo.prepCoverId && !!photo.prepOriginal && !hasSavedBackground);
    let useText = !!savedOverlay || (!!overlay.text && !photo.prepOriginal && !savedChoice);
    let useBackground = hasSavedBackground || (!!backgroundBlob && !savedChoice);
    let background = null, pending = !!backgroundBlob || hasSavedBackground, warning = '', committed = false;
    let choiceRevision = 0;
    let cutout = null, plate = null, editing = null, uncertain = false;

    const panel = element('section', 'panel');
    const header = element('div', 'header');
    const title = element('h3', 'title');
    const repair = element('button', 'repair', '輪郭を直す');
    repair.hidden = true;
    header.append(title, repair);
    const canvas = element('canvas', 'preview');
    const toggle = element('button', 'toggle', '文字・背景を編集');
    const choices = element('div', 'choices');
    const bg = element('button', 'background', '背景');
    const lettering = element('button', 'text', '文字');
    const reset = element('button', 'reset', '元写真');
    const field = element('label', 'field', '文字を編集');
    const input = element('textarea', 'input');
    input.value = initialText;
    input.rows = 2;
    input.placeholder = 'メーカー名\n型番・商品名';
    input.spellcheck = false;
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocomplete', 'off');
    field.append(input);
    const feedback = element('p', 'feedback');
    feedback.setAttribute('role', 'status');
    const styles = element('div', 'styles');
    styles.setAttribute('role', 'group');
    styles.setAttribute('aria-label', '文字色');
    styles.append(element('span', 'styles-label', '文字色'));
    const swatches = [
      ['white-gold', '白＋金ふち'], ['white-black', '白＋黒ふち'],
      ['black-white', '黒＋白ふち'], ['red-white', '赤＋白ふち'],
    ].map(([style, caption]) => {
      const button = element('button', 'style');
      button.setAttribute('data-cover-style', style);
      button.setAttribute('aria-label', caption);
      button.title = caption;
      const sample = element('span', 'sample', 'あ');
      sample.className = 'photo-text-style-sample ' + style;
      sample.setAttribute('aria-hidden', 'true');
      button.append(sample);
      styles.append(button);
      return {style,button};
    });
    const note = element('p', 'note');
    const useImageLabel = 'この画像を使う';
    const apply = element('button', 'apply');
    const status = element('p', 'status');
    const tools = element('div', 'tools');
    const brush = element('div', 'choices');
    const restore = element('button', 'restore', '戻す');
    const erase = element('button', 'erase', '消す');
    const undo = element('button', 'undo', '取り消す');
    const thickness = element('label', 'thickness', '太さ');
    const size = element('input', 'size');
    size.type = 'range';
    size.min = '1';
    size.max = '16';
    size.value = '5';
    thickness.append(size);
    const finish = element('button', 'finish', '仕上がりを見る');
    brush.append(restore, erase, undo);
    tools.append(brush, thickness, finish);
    tools.hidden = true;
    note.textContent = '赤い部分が消えます。指でなぞってください。';
    status.setAttribute('role', 'status');
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', '1枚目に使う内容');
    canvas.setAttribute('role', 'img');
    canvas.hidden = true;
    choices.append(bg, lettering, reset);
    panel.append(header, canvas, status, toggle, choices, field, feedback, styles, note, apply, tools);
    container.replaceChildren(panel);

    function current() {
      return !abort.signal.aborted && !committed && panel.parentNode === container && isCurrent();
    }
    function isCandidate() {
      if (committed) return false;
      if (hasTextEdits()) return true;
      if (useBackground !== hasSavedBackground || (useBackground && backgroundBlob)) return true;
      if (!!savedOverlay !== useText) return true;
      if (!useText) return false;
      return ['style','italic','fontSize','x','y'].some(key =>
        typeof savedOverlay[key] === 'number'
          ? Math.abs(savedOverlay[key] - state.overlay[key]) > 1e-6
          : savedOverlay[key] !== state.overlay[key]);
    }
    function controls() {
      const locked = state.busy || !state.image || !current();
      const candidate = isCandidate();
      // Keep the explicit adoption button for suggestions and visual choices.
      const manualChoice = candidate && !hasTextEdits() && !canvas.hidden;
      toggle.hidden = !!editing;
      toggle.disabled = locked || composing;
      toggle.setAttribute('aria-expanded', String(expanded));
      panel.classList.toggle('compact', !expanded);
      panel.classList.toggle('has-choice', !expanded && manualChoice);
      bg.disabled = locked || !!editing || (!background && !pending);
      lettering.disabled = locked || !!editing;
      reset.disabled = locked || !!editing || !(useBackground || useText);
      bg.setAttribute('aria-pressed', String(useBackground));
      lettering.setAttribute('aria-pressed', String(useText));
      reset.setAttribute('aria-pressed', String(!useBackground && !useText));
      apply.disabled = locked || !!editing || canvas.hidden || (useBackground && !background)
        || (useText && (composing || !!textError || !state.layout));
      apply.textContent = committed ? '反映しました' : state.busy ? '反映中…'
        : useText || useBackground ? useImageLabel : '元写真を使う';
      repair.hidden = !expanded || !cutout || !plate || pending;
      repair.disabled = locked;
      repair.textContent = editing ? 'キャンセル' : '輪郭を直す';
      title.textContent = editing ? '輪郭を直す' : candidate ? '1枚目の候補' : '1枚目の写真';
      choices.hidden = !expanded || !!editing;
      apply.hidden = !!editing || (!expanded && !manualChoice);
      field.hidden = styles.hidden = !expanded || !!editing || !useText;
      feedback.hidden = !!editing || !useText;
      input.disabled = locked || field.hidden;
      input.setAttribute('aria-invalid', String(!!textError));
      for (const {style,button} of swatches) {
        button.disabled = locked || styles.hidden;
        button.setAttribute('aria-pressed', String(state.overlay.style === style));
      }
      note.hidden = tools.hidden = !editing;
      undo.disabled = locked || !editing?.history.length || !!editing?.stroke;
      restore.disabled = erase.disabled = finish.disabled = size.disabled = locked || !!editing?.stroke;
      restore.setAttribute('aria-pressed', String(editing?.value === 255));
      erase.setAttribute('aria-pressed', String(editing?.value === 0));
      canvas.classList.toggle('repairing', !!editing);
      canvas.title = editing ? '指で輪郭を修正' : expanded && useText ? 'ドラッグで移動、ピンチで拡大縮小' : '1枚目のプレビュー';
      canvas.classList.toggle('with-text', expanded && !locked && !!state.layout);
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
        if (editing) {
          root.MercariBackgroundScene.render(canvas, cutout, {
            scene:'generated', mode:'repair', maxEdge:Math.max(canvas.width,canvas.height),
          });
          canvas.setAttribute('aria-label', '輪郭の修正。元写真の赤い部分が消えます。');
          status.textContent = '';
          return;
        }
        state.layout = paint(canvas);
        if (state.layout) {
          state.overlay.x = state.layout.x / canvas.width;
          state.overlay.y = state.layout.y / canvas.height;
        } else if (useText && state.overlay.text) throw Error('文字を表示できませんでした。文字をオフにできます。');
        canvas.hidden = false;
        canvas.setAttribute('aria-label', (useBackground && background ? '背景つきの1枚目' : '元の1枚目')
          + (useText ? '　' + state.overlay.text : ''));
        if (!pending) status.textContent = uncertain
          ? (useBackground ? '商品に欠けや変更がないか確認してください。' : '元写真を表示中です。商品と輪郭を確認してください。')
          : warning;
      } catch (error) {
        canvas.hidden = true;
        status.textContent = error.message;
      }
      finally { controls(); }
    }
    const clearGestures = root.MercariPhotoTextEditor.bindGestures(canvas, () => state, () => expanded && !editing && current(), () => {
      choiceRevision++;
      render();
    });
    toggle.addEventListener('click', () => {
      if (toggle.disabled || editing || !current()) return;
      clearGestures(state);
      expanded = !expanded;
      controls();
    });
    // Keep the live value and selection in the textarea, including IME conversions
    // and trailing newlines. Only the preview uses the normalized overlay.
    function editText() {
      if (composing || input.disabled || !current() || !useText || editing || state.busy) return;
      clearGestures(state);
      const value = input.value.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/\t/g, ' ').trim();
      const next = text.normalizeOverlay({...state.overlay, text:value});
      textError = !value ? '文字を入力するか、「文字」をオフにしてください。'
        : next.text !== value ? `文字は${text.MAX_TEXT_LENGTH}文字・${text.MAX_LINES}行以内で入力してください。` : '';
      feedback.textContent = textError;
      // Never preview or export a silently shortened model number.
      if (textError) next.text = '';
      state.overlay = next;
      render();
    }
    input.addEventListener('compositionstart', () => { composing = true; controls(); });
    input.addEventListener('compositionend', () => { composing = false; editText(); });
    input.addEventListener('input', editText);
    function hasTextEdits() {
      return useText && (composing || !!textError || state.overlay.text !== initialText);
    }
    function needsTextReview() {
      if (!current()) return false;
      if (state.busy) return true;
      if (!hasTextEdits()) return false;
      expanded = true;
      controls();
      const target = editing ? finish : textError || composing ? input : apply;
      if (!editing && !textError) feedback.textContent = `修正した文字は「${useImageLabel}」で反映できます。`;
      target.scrollIntoView?.({block:'center'});
      return true;
    }
    function choose(withBackground, withText) {
      if (state.busy || !current() || editing) return;
      clearGestures(state);
      choiceRevision++;
      useBackground = withBackground;
      useText = withText;
      render();
    }
    bg.addEventListener('click', () => choose(!useBackground, useText));
    lettering.addEventListener('click', () => choose(useBackground, !useText));
    reset.addEventListener('click', () => choose(false, false));
    for (const {style,button} of swatches) {
      button.addEventListener('click', () => {
        if (button.disabled || !current() || state.busy || editing || !useText || state.overlay.style === style) return;
        clearGestures(state);
        choiceRevision++;
        state.overlay.style = style;
        render();
      });
    }

    // A brush stroke edits only the mask on the original photo. Render the
    // full-size composite once when leaving the editor, never per touch.
    function compose() {
      const next = document.createElement('canvas');
      const maxEdge = Math.min(MAX_MERCARI_EDGE, Math.max(state.image.naturalWidth, state.image.naturalHeight));
      if (guide?.direct === true) {
        const result = root.MercariPhotoMatch?.render(next,cutout,{plate,guide,maxEdge});
        if (typeof result?.uncertain !== 'boolean') throw Error('商品を確認できませんでした。');
        uncertain = result.uncertain || !!cutout.uncertain;
      } else {
        root.MercariBackgroundScene.render(next, cutout, {
          scene:'generated', plate, size:86, mode:'preview', maxEdge,
        });
        uncertain = !!cutout.uncertain;
      }
      if (background?.getContext) background.width = 0;
      background = next;
    }
    function endRepair() {
      if (!editing) return;
      const {frame,stroke} = editing;
      editing = null;
      if (frame) cancelAnimationFrame(frame);
      if (stroke && canvas.hasPointerCapture(stroke.id)) canvas.releasePointerCapture(stroke.id);
    }
    function editable() {
      return current() && !state.busy && !pending && cutout && plate && !repair.disabled;
    }
    repair.addEventListener('click', () => {
      if (!editable()) return;
      clearGestures(state);
      if (editing) {
        cutout.mask.set(editing.before);
        endRepair();
      } else {
        editing = {before:cutout.mask.slice(), history:[], stroke:null, frame:0, value:255};
      }
      render();
    });
    for (const [button,value] of [[restore,255],[erase,0]]) {
      button.addEventListener('click', () => {
        if (!editing || editing.stroke || !editable()) return;
        editing.value = value;
        controls();
      });
    }
    undo.addEventListener('click', () => {
      if (!editing?.history.length || editing.stroke || !editable()) return;
      cutout.mask.set(editing.history.pop());
      render();
    });
    finish.addEventListener('click', () => {
      if (!editing || editing.stroke || !editable()) return;
      try {
        root.MercariBackgroundEngine.bounds(cutout.mask);
        compose();
      } catch (_) {
        status.textContent = '輪郭を確認できません。取り消すか、キャンセルしてください。';
        return;
      }
      endRepair();
      // A finished repair is a deliberate choice. An open brush session is not.
      choiceRevision++;
      useBackground = true;
      warning = '';
      render();
    });
    function paintStroke(e) {
      const stroke = editing?.stroke;
      if (!stroke || stroke.id !== e.pointerId || !editable()) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = (e.clientX - rect.left) * 320 / rect.width;
      const y = (e.clientY - rect.top) * 320 / rect.height;
      if (!(x >= 0 && x < 320 && y >= 0 && y < 320)) {
        stroke.x = stroke.y = null;
        return;
      }
      e.preventDefault();
      const dx = x - (stroke.x ?? x), dy = y - (stroke.y ?? y);
      const steps = Math.max(1,Math.ceil(Math.hypot(dx,dy)/stroke.radius));
      for (let i=0; i<steps; i++) {
        root.MercariBackgroundEngine.paintMask(cutout.mask,x-dx*i/steps,y-dy*i/steps,stroke.radius,editing.value);
      }
      stroke.x = x;
      stroke.y = y;
      const session = editing;
      if (!session.frame) session.frame = requestAnimationFrame(() => {
        session.frame = 0;
        if (editing === session) render();
      });
    }
    canvas.addEventListener('pointerdown', e => {
      if (!editing || editing.stroke || !editable() || !e.isPrimary || e.button > 0) return;
      canvas.setPointerCapture(e.pointerId);
      editing.stroke = {id:e.pointerId, radius:Math.min(16,Math.max(1,Number(size.value)||5))};
      editing.history.push(cutout.mask.slice());
      if (editing.history.length > 12) editing.history.shift();
      controls();
      paintStroke(e);
    });
    canvas.addEventListener('pointermove', paintStroke);
    for (const event of ['pointerup','pointercancel','lostpointercapture']) {
      canvas.addEventListener(event, e => {
        if (!editing?.stroke || editing.stroke.id !== e.pointerId) return;
        if (event === 'pointerup') paintStroke(e);
        else cutout.mask.set(editing.history.pop());
        editing.stroke = null;
        if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
        if (editing.frame) cancelAnimationFrame(editing.frame);
        editing.frame = 0;
        render();
      });
    }

    async function prepare() {
      status.textContent = '元写真を読み込んでいます…';
      controls();
      try {
        state.image = await load(sourceUrl(listingBase), abort.signal);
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
          try { plate = await load(url, abort.signal); }
          finally { URL.revokeObjectURL(url); }
          if (!current()) return false;
          const scene = root.MercariBackgroundScene;
          // The guide, cached mask and generated background all refer to the
          // original upload. Never compare them with the adjusted preview.
          const maskImage = listingBase === source ? state.image : await load(sourceUrl(source), abort.signal);
          if (!current()) return false;
          let mask = null;
          try {
            if (matchesMask(productId,source)) {
              const entry=warm, cached=await entry.result;
              if (!current()) return false;
              if (cached && entry===warm && matchesMask(productId,source)) mask=cached.slice();
            }
            if (!mask) mask = await root.MercariBackgroundEngine.cutout(maskImage,
              message => { if (current() && !state.busy) status.textContent = message; }, abort.signal);
          } catch (error) {
            if (!guide?.outline || !scene.prepareCover || abort.signal.aborted) throw error;
          }
          if (!current()) return false;
          const prepared = scene.prepareCover ? await scene.prepareCover(maskImage, mask, guide)
            : scene.prepare(maskImage, mask);
          if (!current()) return false;
          cutout = prepared;
          compose();
          if (uncertain) {
            useBackground = false;
            // The user may already be correcting the label while the mask loads.
            if (!savedOverlay && !choiceRevision && !hasTextEdits()) useText = false;
          }
        } else {
          background = await load(sourceUrl(photo), abort.signal);
        }
      } catch (error) {
        if (!current()) return false;
        if (!state.image) {
          status.textContent = '元写真を読み込めませんでした。商品を開き直してください。';
          return false;
        }
        cutout = plate = null;
        useBackground = false;
        warning = '背景を用意できませんでした。元写真や文字だけで進められます。';
      }
      pending = false;
      if (!current()) return false;
      if (!state.busy) render();
      return true;
    }

    // Keep manual adoption and draft submission on the same full-resolution
    // export path. A failed export must never fall through to the old JPEG.
    async function applyPhoto(beforeDraft) {
      if (apply.disabled || editing || state.busy || !current() || canvas.hidden) return false;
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
          const base = useBackground ? photo : listingBase;
          replacement = await renderPhotoTextOutput_(base, chosenText);
        }
        if (useText && (!replacement.listingBase64 || !replacement.listingBase64HQ)) {
          throw Error('文字入りの写真を保存できませんでした。');
        }
        if (useText || useBackground) replacement.prepOriginal = source;
        // Also persist an explicit reset. Reusing an older saved background
        // after a failed download must not label it as the new candidate.
        if (coverId && (!useBackground || backgroundBlob)) replacement.prepCoverId = coverId;
        if (photo.skipDraft) replacement.skipDraft = true;
        else delete replacement.skipDraft;
        if (!current()) return false;
        if (beforeDraft && !beforeDraft()) throw Error('入力が変わりました。内容を確認してもう一度保存してください。');
        if (await onApply(replacement, current, !!beforeDraft) === false) throw Error('写真を反映できませんでした。');
        committed = true;
        if (!abort.signal.aborted) status.textContent = '出品写真の1枚目に反映しました。';
        return true;
      } catch (error) {
        if (current()) {
          status.textContent = error.message || '写真を反映できませんでした。';
          status.scrollIntoView?.({block:'center'});
        }
        return false;
      } finally {
        state.busy = false;
        if (!abort.signal.aborted) controls();
      }
    }
    apply.addEventListener('click', () => applyPhoto());

    function applyForDraft(beforeDraft) {
      if (state.busy) return false;
      if (committed) return true;
      if (editing) {
        status.textContent = '輪郭の修正を終えるか、キャンセルしてから保存してください。';
        finish.scrollIntoView?.({block:'center'});
        return false;
      }
      // Rendering an automatic suggestion alone is never consent to use it.
      if (!choiceRevision && !hasTextEdits()) return true;
      if (!current() || typeof beforeDraft !== 'function') return false;
      if (canvas.hidden || (useText && (composing || textError || !state.layout))) {
        expanded = true;
        controls();
        if (composing) feedback.textContent = '文字の変換を確定してください。';
        else if (useText && !state.overlay.text && !textError) feedback.textContent = '文字を入力するか、「文字」をオフにしてください。';
        (canvas.hidden ? status : input).scrollIntoView?.({block:'center'});
        return false;
      }
      if (pending && useBackground) {
        const requested = state.overlay.text, revision = choiceRevision;
        return ready.then(() => {
          if (!current() || !useBackground || choiceRevision !== revision || state.overlay.text !== requested) {
            if (current()) status.scrollIntoView?.({block:'center'});
            return false;
          }
          return applyPhoto(beforeDraft);
        });
      }
      return applyPhoto(beforeDraft);
    }

    function destroy() {
      if (abort.signal.aborted) return;
      abort.abort();
      clearGestures(state);
      endRepair();
      if (panel.parentNode === container) container.replaceChildren();
      canvas.width = 0;
      if (background?.getContext) background.width = 0;
      cutout = plate = background = state.image = null;
      sessions.delete(container);
    }
    const ready = prepare();
    const controller = Object.freeze({destroy, ready, needsTextReview, applyForDraft});
    sessions.set(container, controller);
    return controller;
  }

  const api = Object.freeze({original, label, mount, primeMask});
  root.MercariPrepCover = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
