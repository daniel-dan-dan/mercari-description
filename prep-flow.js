'use strict';

// The editable snapshot and the Mac receipt have separate revisions. Polling
// never rewrites an open product's snapshot. Only opening its own result does.
globalThis.MercariPrep = (() => {
  const prefix = 'prep-v1:', cachePrefix = 'prep-img:';
  const jobs = new Map(), versions = new Map();
  const editUrls = new Set();
  const mode = 'edit-v1';
  const activeUploads = new Set();
  function restorePrompt(value) {
    for (const name of ['prep-prompt','prep-remark']) {
      const field=el(name);
      if (field) field.value=typeof value==='string' ? value.slice(0,120) : '';
    }
    if(el('prep-prompt')) el('prep-prompt').hidden=!el('prep-background')?.checked;
  }
  const running = s => ['sending','queued','processing'].includes(s);
  const unresolved = s => running(s) || s === 'unknown';
  const saved = j => j?.draftStatus === 'done';
  const drafting = j => ['sending','pending','running','unknown','needs_review'].includes(j?.draftStatus);
  const pending = () => running(jobs.get(activeTemporaryDraftId)?.status);
  const protectedReceipt = j => !!j && (unresolved(j.status) || unresolved(j.backgroundStatus) || drafting(j));
  const protectedItem = id => protectedReceipt(jobs.get(id));
  // Photo timestamps do not change when a second tab receives a Mac result.
  // Only a settled receipt that was already visible can be removed.
  function deletionGuard(id) {
    const seen = jobs.get(id);
    return current => {
      if (!current || !seen) return !current && !seen;
      return current.productId===id && !protectedReceipt(current) && !protectedReceipt(seen) &&
        ['operationId','status','backgroundStatus','draftId','draftStatus','touched'].every(k=>current[k]===seen[k]);
    };
  }
  async function refreshReceipt(id) {
    // Read the existing receipt without touching the full photo record.
    const current=await modify(id,()=>null);
    if (current) {paint();resume();schedulePoll(100);}
  }
  const review = j => !!j && (['unknown','failed'].includes(j.status) ||
    ['unknown','needs_review','error'].includes(j.draftStatus) || j.conflict ||
    (!saved(j) && ['unknown','failed'].includes(j.backgroundStatus)) || j.attention);
  const ready = r => {
    const j = jobs.get(r.id);
    return (j?.status === 'completed' || r.status === 'generated') && !j?.conflict &&
      !drafting(j) && !saved(j) && !unresolved(j?.status) && j?.status !== 'failed';
  };
  const canGenerateItem = r => r.canGenerate && r.category !== 'legacyUpper' && !protectedItem(r.id) &&
    !ready(r) && r.status !== 'generating' && !saved(jobs.get(r.id));
  let initialized = false, loading = true, uploading = false, onlyReview = false;
  let scheduled = false, applying = false, preparingDraft = false, lastUrl = '', draftCursor = 0;
  const resultPoll = {}, draftPoll = {};
  let editor, coverKey = '', mountedOn, mountedPhoto, mountedSource, renderingKey = '', coverEpoch = 0;
  const report = (msg, kind = 'warn') => showStatus('prep-report', msg, kind);
  const fail = e => report(e?.name === 'QuotaExceededError' ? '端末の空き容量が不足しています。入力は画面に残しました。' : (e?.message || '処理を確認できませんでした。'), 'error');
  const handle = fn => (...args) => Promise.resolve().then(() => fn(...args)).catch(fail);
  const byId = id => jobs.get(id);
  const displayed = () => jobs.get(activeTemporaryDraftId);
  const getWorkflow = s => s.productWorkflowId || s.temporaryDraftId;
  function requireSameItem(previous, current) {
    if(previous && previous!==current) throw Error('別画面の更新があるため、入力を別に保存しました。送信前に商品を確認してください。');
  }
  function ordered() {
    return temporaryDrafts.filter(r=>!saved(byId(r.id))).sort((a,b) =>
      (byId(b.id)?.batch || 0) - (byId(a.id)?.batch || 0) ||
      (byId(a.id)?.position || 0) - (byId(b.id)?.position || 0));
  }
  // Keep the photo records and receipts intact. Only confirmed Mercari saves
  // leave the work queue, including saves restored from a previous version.
  function savedCopies() {
    return temporaryDrafts.filter(r=>saved(byId(r.id))).map(record=>{
      const j=byId(record.id);
      return {record,at:j.finishedAt || record.updatedAt,
        note:j.attention ? (j.draftNote || '').replace(/^メルカリに保存済み。/,'') : ''};
    }).sort((a,b)=>b.at-a.at);
  }
  // The record is also the local copy of the submitted payload. Keep it
  // readable while status checks run, without locking the tray or reset.
  const frozenDraft = job => saved(job) || drafting(job);
  function lockDraftCopy(locked) {
    for (const name of ['title-text','result-text','price-input','m-brand']) {
      const field=el(name);
      if (field) field.readOnly=locked;
    }
    const inputs=el('product-input-stage')?.querySelector?.('.workflow-stage-body');
    if (inputs) inputs.inert=locked;
    for (const name of ['m-category-levels','m-size-field','m-condition','inventory-details','prep-preview']) {
      const group=el(name);
      if (group) group.inert=locked;
    }
  }
  // The session store has a single "current" key in older versions. A bounded
  // range avoids reading either those photos or the separate cover blobs.
  async function transaction(mode, work) {
    const db = await openDb();
    try {
      return await new Promise((resolve,reject) => {
        let value, failure;
        const tx = db.transaction([DB_STORE, DB_TEMPORARY_DRAFT_SUMMARY_STORE],mode);
        tx.oncomplete = () => resolve(value);
        tx.onabort = () => reject(failure || tx.error || Error('受付の記録に失敗しました。'));
        const request = (req,fn) => {
          req.onsuccess = () => {
            try { fn(req.result); } catch (e) { failure=e; tx.abort(); }
          };
        };
        work(tx.objectStore(DB_STORE), request, v=>{value=v;}, tx.objectStore(DB_TEMPORARY_DRAFT_SUMMARY_STORE));
      });
    } finally { db.close(); }
  }
  function unchanged(old,patch) {
    return !!old && Object.keys(patch).every(k=>old[k]===patch[k] ||
      (k==='guide' && JSON.stringify(old[k])===JSON.stringify(patch[k])));
  }
  async function modify(id, change, revision = null) {
    const key = prefix+id;
    const result = await transaction('readwrite',(store,request,done,summaries) => {
      request(summaries.get(id), summary => {
        if (!summary || (revision !== null && revision !== summary.updatedAt)) {
          if (revision !== null) throw Error('このアプリに保存した商品が別の画面で変更されました。開き直してください。');
          return;
        }
        request(store.get(key), old => {
          const patch = change(old);
          if (!patch || unchanged(old,patch)) { done(old); return; }
          const row = {...old,...patch,id:key,productId:id,touched:Date.now()};
          if (old && old.imageId !== row.imageId) store.delete(cachePrefix+id);
          store.put(row);
          done(row);
        });
      });
    });
    if (result) jobs.set(id,result);
    return result;
  }
  async function forget(id) {
    if (ahead?.job.productId===id) dropAhead();
    await transaction('readwrite',(store) => {
      store.delete(prefix+id);
      store.delete(cachePrefix+id);
    });
    jobs.delete(id);
  }
  async function loadJobs() {
    const rows = await transaction('readonly',(store,request,done) =>
      request(store.getAll(IDBKeyRange.bound(prefix,prefix+'\uffff')), done));
    const roster = new Set(temporaryDrafts.map(r=>r.id));
    for (const row of rows) {
      if (isStoredPhotoRecordExpired_(row.touched) && !roster.has(row.productId)) {
        await forget(row.productId);
      } else if (roster.has(row.productId)) jobs.set(row.productId,row);
    }
  }
  const generatedLabel = '生成完了';
  function progress(j) {
    if (!j) return '';
    if (saved(j)) return 'メルカリに保存済み';
    if (j.draftStatus === 'needs_review' || j.draftStatus === 'unknown') return '保存要確認';
    if (drafting(j)) return 'メルカリに保存中';
    if (review(j)) return '要確認';
    if (j.status === 'completed') return running(j.backgroundStatus) ? '背景作成中' : generatedLabel;
    if (j.status === 'sending') return '送信中';
    if (j.status === 'queued') return '受付済み';
    if (j.status === 'processing') return '生成中';
    return '';
  }
  function detail(j) {
    if (!j) return '';
    if (j.unsentChanges && drafting(j)) return '前回の保存を確認中です。今回の変更は未送信です。';
    if (j.draftStatus) return j.draftNote || progress(j);
    if (j.conflict || j.message) return j.conflict || j.message;
    if (j.status === 'sending') return 'Macへ送信中…';
    if (running(j.status)) return '';
    if (j.status === 'unknown') return '受付を確認できません。写真は再送していません。';
    return '';
  }
  function buttons() {
    if (!initialized) return;
    const j = displayed(), busy = isProductInputLocked_();
    lockDraftCopy(frozenDraft(j) || (loading && !!activeTemporaryDraftId));
    const g = el('generate-btn'), d = el('draft-btn'), retry = el('retry-btn');
    const note = el('prep-current'), check = el('prep-check');
    const locked = loading || activeUploads.has(activeTemporaryDraftId) || pending() ||
      drafting(j) || saved(j) || j?.status === 'unknown';
    if (locked || busy || uploading) g.disabled=true;
    else g.disabled = !(uploadedImages.length && el('category').value && el('category').value !== 'legacyUpper');
    if (retry) retry.disabled = !!(busy || uploading || locked || unresolved(j?.backgroundStatus));
    d.disabled = !!(preparingDraft || busy || locked || j?.conflict);
    d.textContent = preparingDraft || draftSaveInProgress ? 'メルカリに保存中…' : saved(j) ? 'メルカリに保存済み' :
      drafting(j) ? progress(j) : 'メルカリに保存';
    note.textContent = detail(j);
    note.dataset.warn = String(!!review(j));
    note.hidden = !note.textContent || (saved(j) && !j.attention) || (drafting(j) && !review(j) && !j.unsentChanges);
    check.hidden = !(j && !saved(j) && (j.conflict || j.status==='unknown'||j.backgroundStatus==='unknown'||['unknown','needs_review'].includes(j.draftStatus)));
    check.disabled=busy;
    check.textContent = j?.conflict ? '編集内容を残す' : j?.draftStatus==='needs_review' ? '下書きを確認' : '受付状況を確認';
    if (pending()) {
      g.hidden=false;d.hidden=true;
      g.textContent = '次の商品を準備する';
      g.disabled=busy;
      el('generate-note').hidden=true;
    }
    el('prep-background').disabled = busy || !!locked;
    if(el('prep-again')) el('prep-again').disabled=!!(busy || locked || uploading || unresolved(j?.backgroundStatus));
    for(const name of ['prep-prompt','prep-remark']) if(el(name))el(name).disabled=busy || !!locked;
  }
  function activitySummary(jobs) {
    let descriptions=0, backgrounds=0, saves=0;
    for (const j of jobs) {
      if (drafting(j) && !review(j)) saves++;
      else if (running(j.status)) descriptions++;
      else if (running(j.backgroundStatus)) backgrounds++;
    }
    return [
      descriptions?'説明文生成中 '+descriptions+'件':'',
      backgrounds?'背景作成中 '+backgrounds+'件':'',
      saves?'メルカリに保存中 '+saves+'件':'',
    ].filter(Boolean);
  }
  const decorated = new WeakMap();
  function decorate() {
    if (!initialized) return;
    const rows=ordered();
    const summaries=new Map(rows.map(row=>[row.id,row]));
    const toReview=rows.filter(r=>review(byId(r.id)));
    if (!toReview.length) onlyReview=false;
    el('prep-review').setAttribute('aria-pressed',String(onlyReview));
    el('prep-review').textContent=onlyReview?'すべて表示':'要確認 '+toReview.length+'件';
    el('prep-review').hidden=!toReview.length;
    const readyRows=rows.filter(ready);
    const active=rows.map(r=>byId(r.id)).filter(Boolean);

    el('prep-progress').hidden=!active.length || !readyRows.some(r=>r.id!==activeTemporaryDraftId);
    el('prep-next').hidden=!readyRows.some(r=>r.id!==activeTemporaryDraftId);
    const generatedCount=generatedLabel+' '+readyRows.length+'件';
    const counts=el('prep-counts');
    if (counts.textContent!==generatedCount) counts.textContent=generatedCount;
    el('temporary-draft-summary').hidden=!active.length;
    if (active.length) el('temporary-draft-summary').textContent=[
      ...activitySummary(active),
      toReview.length?'要確認 '+toReview.length+'件':'',
    ].filter(Boolean).map(part=>part.replace(' ', '\u00a0')).join('　') || generatedCount;
    for (const card of el('temporary-draft-list').querySelectorAll('[data-temporary-draft-id]')) {
      const id=card.dataset.temporaryDraftId, r=summaries.get(id);
      if (!r) continue;
      const j=byId(id);
      const previous=decorated.get(card);
      const flags=[uploading,onlyReview,canGenerateItem(r),ready(r),protectedItem(id)].join(':');
      if(previous && previous.job===j && previous.flags===flags) continue;
      const body=card.querySelector('.temporary-draft-card-body');
      const actions=body.querySelector('.temporary-draft-actions');
      if(previous) {
        for(const node of body.querySelectorAll('.prep-check-note,.prep-dynamic-check')) node.remove();
        body.querySelector('h3').textContent=previous.title;
        const badge=card.querySelector('.temporary-draft-badge');
        badge.textContent=previous.badge;
        badge.className=previous.badgeClass;
        card.querySelector('[data-temporary-action="open"]').textContent=previous.open;
      }
      decorated.set(card,{job:j,flags,title:body.querySelector('h3').textContent,
        badge:card.querySelector('.temporary-draft-badge').textContent,
        badgeClass:card.querySelector('.temporary-draft-badge').className,
        open:card.querySelector('[data-temporary-action="open"]').textContent});
      card.hidden=onlyReview&&!review(j);
      const gen=card.querySelector('[data-temporary-action="generate"]');
      if (gen) gen.hidden=uploading || !canGenerateItem(r);
      const open=card.querySelector('[data-temporary-action="open"]');
      if (ready(r) && !open.disabled) open.textContent='商品を開く';
      card.querySelector('[data-temporary-action="delete"]').disabled=protectedItem(id);
      if (!j) continue;
      const badge=card.querySelector('.temporary-draft-badge');
      if(progress(j)) {
        badge.textContent=progress(j);
        badge.className='temporary-draft-badge '+(review(j)?'failed':saved(j)||ready(r)?'generated':'generating');
      }
      const heading=body.querySelector('h3');
      heading.textContent=(j.total>1?(j.position+1)+' / '+j.total+'　':'')+(j.name && r.status!=='generated'?j.name:heading.textContent);
      if (detail(j) && review(j)) {
        const desc=document.createElement('p');desc.className='prep-check-note';desc.textContent=detail(j);actions.before(desc);
      }
      if (review(j) || drafting(j)) {
        const check=document.createElement('button');
        check.type='button'; check.textContent='状況確認';check.className='btn small prep-dynamic-check';
        check.addEventListener('click',handle(()=>checkOne(id)));
        actions.append(check);
      }
    }
  }
  function paint() {
    if (!initialized) return;
    renderTemporaryDrafts_();
    if (!temporaryDrafts.length) el('prep-progress').hidden=true;
    positionListingPrice_();
    updateListingWorkflow_();
  }
  function photoSelection() {
    const panel=el('prep-photo-choice');
    if (!panel) return;
    panel.replaceChildren();
    panel.hidden=uploadedImages.length<=MAX_DRAFT_PHOTOS && !uploadedImages.some(p=>p.skipDraft);
    if (!panel.hidden) {
      const legend=document.createElement('legend'),grid=document.createElement('div');
      panel.append(legend,grid);
      const count=()=>{
        const first=uploadedImages.findIndex(p=>!p.skipDraft);
        legend.textContent='メルカリに保存する写真 '+uploadedImages.filter(p=>!p.skipDraft).length+' / '+MAX_DRAFT_PHOTOS+'枚'
          +(first>0?'（先頭は写真'+(first+1)+'）':'');
      };
      count();
      uploadedImages.forEach((photo,i)=>{
        const label=document.createElement('label'),img=document.createElement('img'),box=document.createElement('input');
        img.src=listingThumbnailUrl_(photo);img.alt=(i+1)+'枚目';
        box.type='checkbox';box.checked=!photo.skipDraft;
        box.addEventListener('change',()=>{
          if (isProductInputLocked_() || productSwitchInProgress_ || uploadedImages[i]!==photo) {box.checked=!photo.skipDraft;return;}
          photo.skipDraft=!box.checked;
          // Generated cover pixels always belong to the original first photo.
          // Never apply them to a different first photo in the saved selection.
          if (i===0) {
            if (photo.skipDraft && mountedPhoto) releaseEditor();
            resume();
          }
          count();updatePhotoSummary();updateDraftChecklist();scheduleSave();
        });
        label.append(img,box);grid.append(label);
      });
    }
    resume();
  }

  const digest = value => digestString(JSON.stringify(value));
  async function digestString(value) {
    const bytes = new TextEncoder().encode(value);
    const sum = await crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(sum), n=>n.toString(16).padStart(2,'0')).join('');
  }
  const photosOf = s => descriptionPhotos_(s.photos).map(({mediaType,base64})=>({mediaType,base64}));
  const sourceOf = (s,images) => digest([getWorkflow(s),s.productGender,s.category,s.inventoryUuid||'',images]);
  // Only an explicitly cleared size needs a new value. Keep existing receipts
  // compatible for automatic sizes and manually selected labels.
  const copyOf = s => draftPayloadFingerprint_([s.title||'',s.result||'',s.mercariCategoryKey,s.mercariBrand,s.mercariCondition,
    s.mercariSizeUserEdited ? (s.mercariSize || null) : '']);
  function parseResult(text, count) {
    const item = validateAiResponseData_(parseAiJson(text));
    if (!Array.isArray(item.photo_notes) || item.photo_notes.length!==count ||
        item.photo_notes.some(n=>typeof n!=='string'||!n.trim())) throw Error('写真の確認結果が不足しています。');
    return item;
  }
  function resultPatch(j,data) {
    if (data?.ok!==true || data.operationId!==j.operationId || data.productId!==j.productId ||
      !['queued','processing','completed','failed','unknown','expired'].includes(data.status) ||
      !['none','queued','processing','completed','failed','unknown'].includes(data.backgroundStatus)) {
      throw Error('商品の受付番号か結果が一致しません。再送していません。');
    }
    if (data.updatedAt && j.remoteAt>data.updatedAt) return null;
    if (data.status==='expired') return {status:j.text?'completed':'failed',backgroundStatus:'none',message:'Macでの保管期間が過ぎました。'};
    if (j.text && data.status!=='completed') return null;
    if (j.dismissed) return {backgroundStatus:data.backgroundStatus,accepted:true,message:''};
    const patch = {status:data.status,backgroundStatus:data.backgroundStatus,remoteAt:data.updatedAt||Date.now(),
      ...(data.backgroundStatus==='completed'?{imageId:data.operationId}:{}),
      message:String(data.message||'').slice(0,160),accepted:true, misses:0};
    if (data.backgroundStatus==='completed') {
      const guide=data.coverGuide;
      if (j.expectedDirect ? (guide?.direct!==true || !['matched','review'].includes(guide.match) ||
          !/^[a-f0-9]{64}$/.test(guide.source||'')) : guide?.direct===true) {
        Object.assign(patch,{backgroundStatus:'failed',guide:null,imageId:'',
          message:'背景と元写真を照合できません。元写真を残しました。'});
      } else patch.guide=guide||null;
    }
    if (data.status==='completed'&&!j.text) {
      try {
        const ai=parseResult(data.text,j.count);
        patch.name=[cleanAiText(ai.brand),cleanAiText(ai.item)].map(positiveTitleText_).filter(Boolean).join(' ').slice(0,64);
        patch.text=data.text;
        patch.generatedAt=Date.now();
      } catch (e) {
        console.warn('[prep] incomplete result', j.operationId,e.name);
        patch.status='failed';
        patch.message='確認結果に不足があります。内容を確認してから再生成してください。';
      }
    }
    return patch;
  }
  const receipt = (id,op,change) => modify(id,j=>j?.operationId===op ? change(j) : null);
  async function service() {
    const url=await descriptionServiceUrl_();
    if (versions.get(url)!=='1') throw Error('Macの出品準備機能に接続できません。写真は送信していません。');
    lastUrl=url;
    return url;
  }
  // Existing /describe observations can be paid and still pending on an older
  // app. A new prep ID must not silently bypass a matching old receipt.
  async function legacyPending(images,audience) {
    const records=readDescriptionOperations_();
    if (!records.length) return false;
    const hashes=new Set(records.map(r=>r.fingerprint));
    const groups=[];let group=[],bytes=0;
    for(const img of images) {
      if(group.length>=MAX_AI_PHOTOS||bytes+img.base64.length>AI_PHOTO_BYTES) {
        groups.push(group);group=[];bytes=0;
      }
      group.push(img);bytes+=img.base64.length;
    }
    groups.push(group);
    if(hashes.has(await digest({images,audience})))return true;
    for (const batch of groups.slice(1)) {
      if(hashes.has(await digest({images:batch,audience,mode:'observe',evidence:''}))) return true;
    }
    return false;
  }
  function prepInput(s,images,productAudience,refresh,prev) {
    // Background retries reuse the existing result, including any seller edits.
    if (refresh) return {backgroundFor:prev.descriptionId};
    return {images,productAudience,systemPrompt:buildDescriptionSystemPrompt('',productAudience),
      sellerStyle:{category:s.category,notes:''},copyEditor:'seller-v1',useResearch:'visible-v1',...buyerReviewRequest_(s),background:s.prepBackground!==false,
      ...(productAudience==='other'?{descriptionPlan:'sourced-v2'}:{})};
  }
  // Each tap sends one saved product. Keep the ordering fields for earlier receipts.
  async function sendOne(url, record, batch, position, total, refresh=false) {
    const {id}=record, prev=byId(id);
    const s=hydrateTemporaryDraftState_(record.snapshot);
    const images=photosOf(s), productAudience=resolveRestoredProductGender_(s);
    if (!images.length || images.length>MAX_SELECT_PHOTOS || !s.category || s.category==='legacyUpper' ||
      images.some(p=>!p.base64||p.base64.length>AI_PHOTO_BYTES)) throw Error('写真とカテゴリを確認してください。');
    if (record.status==='generating' || protectedItem(id) || saved(prev)) throw Error('先に受付状況を確認してください。');
    const operationId=createOperationId_('prep'), productId=id;
    const source=await sourceOf(s,images);
    if (refresh && (!prev?.text || prev.source!==source)) throw Error('写真が変わったため背景の再作成を中止しました。');
    if (!refresh && await legacyPending(images,productAudience)) throw Error('旧版の受付が残っています。商品を開いて個別に生成してください。');
    const payload={operationId,productId,...prepInput(s,images,productAudience,refresh,prev)};
    const expectedDirect=refresh || payload.background;
    if (expectedDirect) {
      if(!editUrls.has(url)) throw Error('Macの背景編集に接続できません。写真は送信していません。');
      payload.coverMode=mode;
      payload.coverPrompt=String(s.prepPrompt||'').trim().slice(0,120);
      if(refresh)payload.coverPhoto=images[0];
    }
    if (estimatePhotoPayloadBytes_(payload,'images')>30*1024*1024) throw Error('写真の容量が大きく、この商品は送信できません。');
    const {body,headers}=buildPhotoUpload_(url,payload,'images');
    const submitted = Date.now();
    await modify(id, old=>{
      if (old?.operationId!==prev?.operationId || unresolved(old?.status)||unresolved(old?.backgroundStatus) ||
        saved(old)||drafting(old)) throw Error('別の画面の受付があります。');
      return {operationId,productId,workflow:getWorkflow(s),source,submitted,remoteAt:0,misses:0,accepted:false,
        draftStatus:'',draftId:'',draftNote:'',attention:false,conflict:'',message:'',dismissed:false,
        expectedDirect,guide:null,imageId:refresh?prev.imageId:operationId,
        ...(refresh?{backgroundStatus:'sending'}:{
          status:'sending',backgroundStatus:payload.background?'queued':'none',copy:copyOf(s),count:images.length,
          first: draftPayloadFingerprint_(images[0]),text:'',name:s.inventoryLabel||'',position,batch,total,
          descriptionId:operationId,startedAt:s.prepStartedAt||record.createdAt,generatedAt:null,finishedAt:null
        })};
    },record.updatedAt);
    activeUploads.add(id);paint();
    try {
      const response=await fetchWithTimeout(url+'/prep',{method:'POST',redirect:'error',body,
        headers:{...headers,'X-Operation-Id':operationId}},120000);
      const data=await readJsonResponse(response,'Mac受付');
      if (!response.ok && data.ok===false && ['PREP_INPUT','PREP_BUSY','PREP_UNAVAILABLE','PREP_NOT_READY','PREP_SOURCE_MISSING','RATE_LIMITED','UNAUTHORIZED','AUTH_NOT_CONFIGURED','PREP_SIZE'].includes(data.code)) {
        await receipt(id,operationId,j=>({...(refresh?{...prev}:{status:'failed',backgroundStatus:'none'}),message:String(data.message||data.error||'Macに受け付けられませんでした。').slice(0,140)}));
        return false;
      }
      if(!response.ok) throw Error('受付が不明です。');
      const updated=await receipt(id,operationId,j=>resultPatch(j,data));
      return updated?.operationId===operationId && updated.accepted;
    } catch (err) {
      await receipt(id,operationId,()=>({status:refresh?'completed':'unknown',backgroundStatus:refresh?'unknown':'none',
        message:'受付を確認中です。再送していません。'}));
      return false;
    } finally { activeUploads.delete(id); }
  }
  async function begin({refresh=false}={}) {
    if (loading || uploading || isProductInputLocked_() || productSwitchInProgress_) return;
    uploading=true;
    const batch=Date.now();
    try {
      const previous=activeTemporaryDraftId;
      const savedRecord=await saveCurrentAsTemporaryDraft_({resetAfter:false,announce:false});
      if (!savedRecord) return;
      requireSameItem(previous,savedRecord.id);
      if (!refresh && readDescriptionOperations_().length) {
        const snapshot=savedRecord.snapshot, photos=photosOf(snapshot);
        if (await legacyPending(photos,resolveRestoredProductGender_(snapshot))) {
          const now=collectState();
          if (activeTemporaryDraftId!==savedRecord.id || getWorkflow(now)!==getWorkflow(snapshot) ||
              now.productGender!==snapshot.productGender || now.category!==snapshot.category ||
              JSON.stringify(photos)!==JSON.stringify(photosOf(now))) throw Error('入力が変わりました。写真を確認してください。');
          return await generateDescription(RECOVER_PREP_LEGACY);
        }
      }
      const {id,updatedAt}=savedRecord;
      if (temporaryDrafts.find(r=>r.id===id)?.updatedAt!==updatedAt) throw Error('変更された商品は送信していません。');
      activeUploads.add(id);
      paint();
      report('Macに接続中…','loading');
      const url=await service();
      report('送信中です。画面を閉じないでください。','loading');
      if (await sendOne(url,savedRecord,batch,0,1,refresh)) {
        report('画面を閉じても生成は続きます','success');
      } else {
        report(byId(id)?.message || '受付状況を確認してください。');
      }
    } catch(e) { fail(e); }
    finally {
      activeUploads.clear();uploading=false;
      paint();resume();schedulePoll(1200);
    }
  }
  async function generate() {
    if (loading || isProductInputLocked_() || productSwitchInProgress_)return;
    if (pending()) return saveCurrentAsTemporaryDraft_({resetAfter:true,quietSuccess:true}).catch(fail);
    if (protectedItem(activeTemporaryDraftId) || saved(displayed())) return checkOne(activeTemporaryDraftId).catch(fail);
    return begin();
  }
  function schedulePoll(ms=5000, lane) {
    if (!lane) {
      schedulePoll(ms,resultPoll);
      schedulePoll(ms,draftPoll);
      return;
    }
    if (lane.busy || document.hidden || !pollRows(lane).length) return;
    if (lane.timer && lane.backoff) return;
    // A new upload should not postpone a check that was already due.
    const due = Date.now()+ms;
    if (lane.timer && lane.due<=due) return;
    clearTimeout(lane.timer);
    lane.due=due;
    lane.timer=setTimeout(()=>{
      lane.timer=null;
      return pollLane(lane);
    },ms);
  }
  // After an interrupted upload the receipt may not be visible immediately.
  // Check it up to five times, then leave the same read available on demand.
  const waitingDraft=j=>['sending','pending','running'].includes(j.draftStatus) ||
    (j.draftStatus==='unknown' && (j.draftMisses||0)<5);
  function needsPoll(j) {
    return !!j && !activeUploads.has(j.productId) && (running(j.status) || running(j.backgroundStatus) ||
      ((j.status==='unknown'||j.backgroundStatus==='unknown') &&
        (!j.accepted || j.misses>0) && (j.misses||0)<5) ||
      waitingDraft(j));
  }
  async function queryJobs(url,rows) {
    const query=rows.map(j=>'operationId='+encodeURIComponent(j.operationId)).join('&');
    const r=await fetchWithTimeout(url+'/prep/results?'+query,{cache:'no-store',redirect:'error'},18000);
    const data=await readJsonResponse(r,'処理状況');
    if(!r.ok||data.ok!==true||!Array.isArray(data.results)) throw Error('処理状況を確認できません。');
    // Read all receipts under one transaction. Never load or rewrite the pictures,
    // and never let an old response replace another tab's newer operation.
    const updates=[], entries=new Map();
    let problem;
    for(const row of data.results) {
      if(!row?.operationId || entries.has(row.operationId))
        throw Error('受付番号を確認できません。');
      entries.set(row.operationId,row);
    }
    await transaction('readwrite',(store,request,done,summaries)=>{
      for(const {productId:id,operationId:op} of rows) {
        request(summaries.get(id),summary=>{
          if(!summary) return;
          request(store.get(prefix+id),old=>{
            if(!old || old.operationId!==op || old.productId!==id) return;
            const entry=entries.get(op);
            // An omitted receipt is a failed read, not a provider outcome.
            // A late partial response must not erase another tab's completion.
            if (!entry && !(running(old.status)||running(old.backgroundStatus)||
                ((old.status==='unknown'||old.backgroundStatus==='unknown')&&(!old.accepted||old.misses>0)))) {
              updates.push(old);
              return;
            }
            let patch;
            try {
              patch=entry ? resultPatch(old,entry) : {
                status:old.text?'completed':'unknown',backgroundStatus:old.text?'unknown':'none',
                misses:(old.misses||0)+1,message:'受付を確認できません。再送せず確認を続けてください。'};
            } catch(e) {problem=e;return;}
            let row=old;
            if(patch && !unchanged(old,patch)) {
              row={...old,...patch,id:prefix+id,productId:id,touched:Date.now()};
              if(old.imageId!==row.imageId) store.delete(cachePrefix+id);
              store.put(row);
            }
            updates.push(row);
          });
        });
      }
    });
    // Nothing is visible until COMMIT. A failed commit leaves the old state intact.
    for(const row of updates) {
      const local=byId(row.productId);
      if(local?.operationId===row.operationId &&
          !(local.touched>row.touched) && !unchanged(local,row)) jobs.set(row.productId,row);
    }
    if(problem) throw problem;
  }
  function pollRows(lane, onlyId) {
    const rows=onlyId ? [byId(onlyId)].filter(Boolean) : [...jobs.values()].filter(needsPoll);
    if (lane===draftPoll) {
      return rows.filter(j=>j.draftId && !saved(j) && (onlyId || waitingDraft(j)) &&
        !(draftSaveInProgress && j.productId===activeTemporaryDraftId && j.draftStatus==='sending'));
    }
    return rows.filter(j=>j.operationId && (!j.draftStatus || running(j.backgroundStatus)));
  }
  // Both lanes only read existing receipts. Start on acceptance or wake, continue
  // for outstanding receipts and stop when the lane is empty or the app is hidden.
  function poll(onlyId) {
    return Promise.all([pollLane(resultPoll,onlyId),pollLane(draftPoll,onlyId)]);
  }
  async function pollLane(lane, onlyId) {
    if (lane.busy || !initialized || !getApiAuthToken() || document.hidden) return;
    const rows=pollRows(lane,onlyId);
    if(!rows.length) return;
    clearTimeout(lane.timer);lane.timer=null;
    lane.busy=true;
    const active=rows.find(j=>j.productId===activeTemporaryDraftId);
    let delay=lane===resultPoll && active && (running(active.status)||running(active.backgroundStatus)) &&
      rows.length<=30 && !rows.some(j=>!j.accepted || j.misses) ? 2000 : 5000;
    let url;
    try {
      url=(!lane.backoff && lastUrl) || await getMercariServiceUrl();
      lastUrl=url;
      if (lane===resultPoll) {
        for(let i=0;i<rows.length;i+=30) await queryJobs(url,rows.slice(i,i+30));
      } else {
        // Keep the draft endpoint at its prior cadence, independently of the
        // open product's two-second checks. Do not replay a write here.
        for (let i=0;i<Math.min(4,rows.length);i++) {
          const j=rows[onlyId ? 0 : draftCursor++ % rows.length];
          if (byId(j.productId)?.draftId===j.draftId && !saved(byId(j.productId))) await readDraft(url,j);
        }
      }
      lane.backoff=false;
      if (onlyId) report(detail(byId(onlyId)) || progress(byId(onlyId)),'warn');
      else if (![...jobs.values()].some(needsPoll)) hideStatus('prep-report');
    } catch(e) {
      delay=16000;
      lane.backoff=true;
      report('Macの状態を確認できません。入力は保持し、送信済みの依頼は再送しません。');
    } finally {
      lane.busy=false;
      if(onlyId || rows.some(j=>byId(j.productId)!==j)) paint();
      resume();schedulePoll(delay,lane);
    }
  }
  async function checkOne(id) {
    if(!id) return;
    if (byId(id)?.conflict && id===activeTemporaryDraftId) {
      if(!confirm('今の編集内容を残して、今回の生成候補を閉じますか？'))return;
      await receipt(id,byId(id).operationId,()=>({conflict:'',dismissed:true,text:'',status:'dismissed',message:''}));
      paint();resume();return;
    }
    if (byId(id)?.draftStatus==='needs_review' && globalThis.MercariReviewDraft) {
      const op=byId(id).draftId;
      // Older versions also stored a temporary not_found as needs_review.
      // Check the original receipt before opening the manual review panel.
      lastUrl='';
      await poll(id);
      if (byId(id)?.draftId!==op || byId(id)?.draftStatus!=='needs_review') return;
      const local=readDraftOperations_().find(r=>r.operationId===op);
      if (!local?.completed && !local?.notSaved) return MercariReviewDraft(op);
      return;
    }
    lastUrl='';return poll(id);
  }


  function releaseEditor() {
    coverEpoch++;
    editor?.destroy();editor=null;
    mountedSource=mountedPhoto=mountedOn=null;coverKey=renderingKey='';
    el('prep-preview').hidden=true;
    el('prep-cover-note').textContent='';
    el('prep-again').hidden=true;
    if(el('prep-remark'))el('prep-remark').hidden=true;
  }
  // Hold one PNG in memory, only for the same product openNext() would pick.
  // Do not load any of that product's original photos or write to its record.
  let ahead;
  const sameCover=(a,b)=>a && b && a.productId===b.productId && a.operationId===b.operationId &&
    a.imageId===b.imageId && a.expectedDirect===b.expectedDirect && a.guide?.source===b.guide?.source &&
    a.backgroundStatus==='completed' && b.backgroundStatus==='completed';
  function dropAhead() {
    ahead?.controller.abort();
    ahead=null;
  }
  function canPrepare() {
    return !document.hidden && !navigator.connection?.saveData &&
      !(navigator.deviceMemory && navigator.deviceMemory<=2);
  }
  function prepareNext() {
    if (uploading || productSwitchInProgress_ || isProductInputLocked_()) return;
    // Leave an arriving, requested image for preview(), even during its editor load.
    const current=displayed();
    if (sameCover(ahead?.job,current) && ahead.owner===getApiAuthToken()) return;
    const next=current?.text && !current.conflict && lastAiData?.prepId===current.descriptionId &&
      ordered().find(r=>r.id!==activeTemporaryDraftId && ready(r));
    const job=next && byId(next.id);
    if (!job?.text || job.dismissed || !job.expectedDirect || !job.imageId || job.imageId!==job.operationId ||
        job.backgroundStatus!=='completed' || !job.guide?.direct || !canPrepare() ||
        navigator.onLine===false || !getApiAuthToken() || !lastUrl || lastUrl!==getCachedMacServiceUrl_()) {
      dropAhead();return;
    }
    if (sameCover(ahead?.job,job) && ahead.owner===getApiAuthToken()) return;
    dropAhead();
    const ticket=ahead={job,owner:getApiAuthToken(),controller:new AbortController()};
    ticket.result=(async()=>{
      if (navigator.storage?.estimate) {
        const {quota,usage}=await navigator.storage.estimate();
        if (quota-usage < 24*1024*1024) return null;
      }
      if (ahead!==ticket) return null;
      ticket.started=true;
      return readImage(job,ticket);
    })().catch(()=>null); // Fail silently. Only the requested preview may report an error.
  }
  async function readImage(j,ticket) {
    const key=cachePrefix+j.productId;
    const cached=await transaction('readonly',(store,request,done)=>request(store.get(key),done));
    const direct=j.guide?.direct===true;
    if (direct!==!!j.expectedDirect)throw Error('背景の形式を確認できません。');
    if (cached?.imageId===j.imageId && !!cached.direct===direct && cached.blob) return {blob:cached.blob,cached:true};
    if (ticket && (ticket.controller.signal.aborted || !canPrepare() || !sameCover(byId(j.productId),j) ||
        ticket.owner!==getApiAuthToken() || !lastUrl || lastUrl!==getCachedMacServiceUrl_())) return null;
    const url=lastUrl||await getMercariServiceUrl();
    if (!ticket) lastUrl=url;
    const r=await fetchWithTimeout(url+'/prep/background?operationId='+encodeURIComponent(j.imageId)+(direct?'&format='+mode:''),
      {cache:'no-store',redirect:'error',signal:ticket?.controller.signal},30000);
    if(!r.ok || direct!==(r.headers?.get?.('X-Cover-Mode')===mode)) {
      if (!ticket && lastUrl===url) lastUrl='';
      throw Error('背景を取得できません。元の写真で続けられます。');
    }
    const blob=await r.blob();
    if (blob.type!=='image/png'||!blob.size || blob.size>12*1024*1024) throw Error('背景の画像形式を確認できません。');
    return {blob};
  }
  async function imageFor(j) {
    const ticket=ahead;
    let result;
    if (sameCover(ticket?.job,j)) {
      // Take ownership of an in-flight read, but never delay an explicit open
      // just because the optional storage estimate has not resolved.
      ahead=null;
      if (ticket.started) result=await ticket.result;
      if (ticket.owner!==getApiAuthToken() || !sameCover(byId(j.productId),j)) throw Error('受付が変わりました。');
    }
    if (!result) result=await readImage(j);
    const {blob,cached}=result;
    if (cached) return blob;
    await transaction('readwrite',(store,request)=>{
      request(store.get(j.id),row=>{
        if(sameCover(row,j))store.put({id:cachePrefix+j.productId,imageId:j.imageId,blob,direct:!!j.expectedDirect});
      });
    }).catch(()=>report('端末の空き容量が不足し、背景を保存できませんでした。'));
    return blob;
  }
  async function preview(j) {
    const id=activeTemporaryDraftId,photo=uploadedImages[0];
    if(!photo || photo.skipDraft || !lastAiData || !id || !j?.text || j.descriptionId!==lastAiData.prepId ||
       saved(j)||drafting(j)||j.conflict||!globalThis.MercariPrepCover) {
      if(mountedPhoto)releaseEditor();
      return;
    }
    const original=photo.prepOriginal||photo;
    const key=j.operationId+'|'+j.backgroundStatus+'|'+draftPayloadFingerprint_(photo.textOverlay||null);
    // The photo object can be edited in place. Reuse a verified fingerprint only
    // while the original bytes, type and the expected receipt are still identical.
    if(mountedPhoto===photo && mountedOn===id && mountedSource?.first===j.first &&
       mountedSource?.base64===original.base64 && mountedSource?.hq===original.base64HQ && mountedSource?.mediaType===original.mediaType &&
       (coverKey===key||renderingKey===key))return;
    if (j.first!==draftPayloadFingerprint_({mediaType:original.mediaType,base64:original.base64})) {
      releaseEditor();return;
    }
    releaseEditor();
    const epoch=coverEpoch;
    renderingKey=key;mountedPhoto=photo;mountedOn=id;
    const source=mountedSource={base64:original.base64,hq:original.base64HQ,mediaType:original.mediaType,first:j.first};
    const valid=()=>epoch===coverEpoch && activeTemporaryDraftId===id && uploadedImages[0]===photo &&
        (photo.prepOriginal||photo).base64HQ===source.hq &&
        (photo.prepOriginal||photo).base64===source.base64 && (photo.prepOriginal||photo).mediaType===source.mediaType &&
        displayed()?.operationId===j.operationId && displayed()?.guide?.source===j.guide?.source &&
        !drafting(displayed()) && !saved(displayed()) && !displayed()?.conflict;
    const section=el('prep-preview'),note=el('prep-cover-note');
    const r=lastAiData.research;
    const verified=r?.status==='verified';
    const manufacturer=verified?r.manufacturer:cleanAiText(lastAiData.brand_en)||cleanAiText(lastAiData.brand);
    const model=verified?r.model:'';
    section.hidden=false;
    if (running(j.backgroundStatus)) { note.textContent='背景を作成中…';return; }
    let blob=null;
    if (j.backgroundStatus==='completed' && !(photo.prepOriginal && photo.backgroundSource && photo.prepCoverId===j.imageId)) {
      note.textContent='背景を読み込み中…';
      try {
        if (j.expectedDirect && j.guide?.source!==await digestString(original.base64))
          throw Error('元写真が変わりました。');
        if (!valid()) return;
        blob=await imageFor(j);
      }
      catch(e) {
        if (!valid()) return;
        note.textContent='背景を取得できません。';
        const again=document.createElement('button');again.type='button';again.className='btn small';
        again.textContent='再読み込み';again.onclick=()=>{releaseEditor();resume();};
        note.append(again);
      }
    }
    if(!valid())return;
    if (blob) note.textContent='';
    if (j.backgroundStatus==='failed') note.textContent=j.message||'背景を作成できませんでした。元写真を使用できます。';
    if (j.backgroundStatus==='unknown') note.textContent='背景の結果を確認中です。自動で作り直しません。';
    el('prep-again').hidden=unresolved(j.backgroundStatus);
    buttons();
    if(el('prep-remark')) el('prep-remark').hidden=el('prep-again').hidden;
    if(!blob && !manufacturer && !model && !photo.prepOriginal && !photo.textOverlay && j.backgroundStatus==='none') {
      section.hidden=true;return;
    }
    coverKey=key;renderingKey='';
    editor=MercariPrepCover.mount(el('prep-cover'),{
      photo,productId:id,coverId:j.imageId||j.operationId,manufacturer,model,backgroundBlob:blob,guide:j.guide,isCurrent:valid,
      onApply:async(replacement,current,forDraft)=>{
        if(!current()||!valid()||isProductInputLocked_()||productSwitchInProgress_)return false;
        uploadedImages[0]=replacement;
        lastAiData.images=uploadedImages;
        renderPreviews();updateDraftChecklist();scheduleSave();
        // submitDraft persists this exact photo with the form in one write.
        if(forDraft)return true;
        try {
          const stored=await saveCurrentAsTemporaryDraft_({resetAfter:false,announce:false});
          if (!stored) throw Error('写真の変更を保存できませんでした。');
          if (activeTemporaryDraftId===id) showStatus('status',replacement.prepOriginal?'1枚目に反映しました。':'元写真に戻しました。','success');
        } catch(e) {fail(e);}
        finally {resume();}
        return true;
      },
    });
    await editor.ready;
  }
  async function applyCurrent() {
    const id=activeTemporaryDraftId, j=displayed();
    if(loading||applying||isProductInputLocked_()||productSwitchInProgress_)return;
    if(!j?.text || j.conflict || j.dismissed || j.status!=='completed' || saved(j)||drafting(j)||
       lastAiData?.prepId===j.descriptionId) return preview(j);
    applying=true;
    try {
      const state=collectState(), images=photosOf(state);
      const hash=await sourceOf(state,images);
      if (isProductInputLocked_() || productSwitchInProgress_ || id!==activeTemporaryDraftId ||
          j.operationId!==displayed()?.operationId || lastAiData?.prepId===j.descriptionId) return;
      const now=collectState(),current=photosOf(now);
      if (getWorkflow(state)!==getWorkflow(now)||state.inventoryUuid!==now.inventoryUuid ||
        state.productGender!==now.productGender||state.category!==now.category||
        images.length!==current.length||images.some((p,i)=>p.base64!==current[i].base64)) {resume();return;}
      if (hash!==j.source || j.copy!==copyOf(now)) {
        await receipt(id,j.operationId,()=>({conflict:'生成後に商品情報が変わりました。今の入力を残しています。'}));
        paint();return;
      }
      const previous=captureGenerationUiState_();
      try {
        applyDescriptionResult_(j.text,descriptionPhotos_(),collectMeasurements(),getSelectedProductGender());
        lastAiData.prepId=j.descriptionId;
        positionListingPrice_();
      } catch(e) {
        restoreGenerationUiState_(previous);
        await receipt(id,j.operationId,()=>({conflict:'生成結果を反映できません。今の入力を残しています。'}));
        console.warn('[prep] result',j.operationId,e.name);
        paint();return;
      }
      hideStatus('status');
      scheduleSave();
      const stage=el('product-input-stage');
      if (!activeMultiVoiceSession&&!stage.contains(document.activeElement)) {
        stage.open=false;
        if (!el('temporary-draft-stage').open) el('result-section').scrollIntoView({block:'start'});
      }
      // Persist before switching; if storage fills, the Mac receipt and the
      // last saved snapshot stay available. Never clear the open form.
      if (!activeMultiVoiceSession && !stage.contains(document.activeElement)) {
        await saveCurrentAsTemporaryDraft_({resetAfter:false,announce:false});
      }
    } finally {
      applying=false;
      // A switch can finish during sourceOf(), while resume() is blocked.
      // Recheck the displayed result only when the product or operation changed.
      if (id!==activeTemporaryDraftId || j.operationId!==displayed()?.operationId) resume();
    }
    return preview(displayed());
  }
  function resume() {
    if (!initialized||scheduled)return;
    scheduled=true;
    setTimeout(()=>{
      scheduled=false;
      if (mountedPhoto && (mountedPhoto!==uploadedImages[0]||mountedOn!==activeTemporaryDraftId)) releaseEditor();
      if (loading || applying || productSwitchInProgress_||isProductInputLocked_()) return;
      const j=displayed();
      const active=canPrepare() && j?.accepted && j.expectedDirect && !j.conflict && !j.dismissed &&
        !saved(j) && !drafting(j) && (running(j.backgroundStatus) || j.backgroundStatus==='completed');
      globalThis.MercariPrepCover?.primeMask?.(active ? activeTemporaryDraftId : '',uploadedImages[0],
        !!active && running(j.backgroundStatus));
      applyCurrent().then(prepareNext).catch(fail);
    },0);
  }
  function draftPatch(data,j) {
    // A workflow ID prevents duplicate submissions. Only the payload that
    // actually went to the Mac can be archived as a successful save.
    if (j.unsentChanges) return {draftStatus:'error',attention:false,
      draftNote:'前回の内容はメルカリに保存済みです。今回の変更は未送信です。メルカリの下書きで編集してください。'};
    const note=[];
    if (data.inventoryLink?.status==='needs_review') note.push('在庫との対応を確認してください。');
    if(j.manualCategory)note.push('カテゴリなどをメルカリで選択してください。');
    if(data.manualReviewFields?.includes('brand'))note.push('ブランドを確認してください。');
    return {draftStatus:'done',finishedAt:Date.now(),attention:note.length>0,draftNote:'メルカリに保存済み。'+note.join('')};
  }
  async function readDraft(url,j) {
    const id=j.productId,op=j.draftId;
    const update=patch=>modify(id,old=>old?.draftId===op&&!saved(old)?patch:null);
    const local=readDraftOperations_().find(r=>r.operationId===op);
    if (local?.completed) return update(draftPatch(local.completedResult||{},j));
    if (local?.notSaved) return update({draftStatus:'error',draftNote:'メルカリには未保存です。内容を確認してください。'});
    const data=await fetchDraftOperationResult_(url,op);
    if(data.status==='done') {
      markDraftOperationResolved_(op,'saved',data);
      return update(draftPatch(data,j));
    }
    if(data.status==='pending'||data.status==='running')return update({draftStatus:data.status,draftMisses:0,draftNote:'メルカリに保存中'});
    if(data.status==='not_found') {
      const draftMisses=Math.min(5,(j.draftMisses||0)+1);
      return update({draftStatus:'unknown',draftMisses,draftNote:draftMisses<5 ?
        '受付を確認中です。写真は再送しません。' :
        '受付が見つかりません。再送せず、時間をおいて受付状況を確認してください。'});
    }
    if(data.status==='error') {
      markDraftOperationResolved_(op,'not_saved');
      return update({draftStatus:'error',draftNote:'メルカリに保存できませんでした。内容を確認してください。'});
    }
    return update({draftStatus:'needs_review',draftNote:'メルカリへの保存結果が不明です。設定の「要確認」で確認してください。'});
  }
  async function resolved(operationId) {
    const j=[...jobs.values()].find(j=>j.draftId===operationId);
    const local=readDraftOperations_().find(row=>row.operationId===operationId);
    if (j && (local?.completed || local?.notSaved)) {
      await readDraft(null,j).catch(fail);
      paint();resume();
    }
  }
  async function openNext(afterSubmit=false) {
    if (isProductInputLocked_()||productSwitchInProgress_) return;
    const next=ordered().find(r=>r.id!==activeTemporaryDraftId&&ready(r));
    setProductSwitchLock_(true);
    try {
      if (next) await openTemporaryDraft_(next.id);
      else if (afterSubmit) await clearCurrentProduct_({clearSession:true,scroll:true});
      if(next && lastAiData) el('result-section').scrollIntoView({block:'start'});
    } finally {setProductSwitchLock_(false);paint();resume();}
  }
  async function submitDraft() {
    if(preparingDraft||loading||isProductInputLocked_()||productSwitchInProgress_)return;
    if (drafting(displayed())||saved(displayed())||pending()||displayed()?.conflict) return;
    let row,op,accepted=false,created=false,retry=false,started=false;
    const workflow=getCurrentProductWorkflowId_(), previous=activeTemporaryDraftId;
    let signature=draftFormSignature_();
    if (editor) {
      const unchanged=()=>previous===activeTemporaryDraftId && workflow===getCurrentProductWorkflowId_() &&
        !productSwitchInProgress_ && !isProductInputLocked_() && !pending() && signature===draftFormSignature_();
      const result=editor.applyForDraft(unchanged);
      if (result===false) return;
      if (result!==true) {
        preparingDraft=true;
        buttons();
        try {
          if (!await result || previous!==activeTemporaryDraftId || workflow!==getCurrentProductWorkflowId_() ||
              productSwitchInProgress_ || isProductInputLocked_() || pending()) return;
          // The edited overlay is now part of the signature used for every
          // subsequent check, including the automatic move to the next item.
          signature=draftFormSignature_();
        } catch(e) {fail(e);return;}
        finally {preparingDraft=false;buttons();}
      }
    }
    try {
      row=await saveCurrentAsTemporaryDraft_({resetAfter:false,announce:false});
      if(!row) return;
      requireSameItem(previous,row.id);
      if (signature!==draftFormSignature_() || workflow!==getCurrentProductWorkflowId_() || !updateDraftChecklist()?.ok)
        throw Error('入力が変わりました。もう一度ご確認ください。');
      draftSaveInProgress=true;
      setDraftSubmissionLock_(true);
      const payload=currentDraftPayload_().payload;
      const writingEdit=draftWritingEdit_(lastAiData,payload.description);
      const url=await getMercariServiceUrl();
      lastUrl=url;
      const previousReceipts=readDraftOperations_();
      const entry=getOrCreateDraftOperation_(payload,Date.now(),workflow);
      op=entry.operationId;
      created=!entry.reused;
      retry=entry.reused && previousReceipts.some(r=>r.operationId===op && r.notSaved);
      // Convert photos before marking this product as sending. If conversion
      // fails there was no request, and the user can still replace the photo.
      const upload=!entry.completed && (created || retry) ? buildDraftUpload_(url,payload,writingEdit) : null;
      const j=await modify(row.id,old=>{
        if(saved(old)||drafting(old)||unresolved(old?.status))throw Error('この商品は処理済みか確認待ちです。');
        return {draftId:op,workflow,unsentChanges:!!entry.changedPayload,draftStatus:'sending',draftMisses:0,draftNote:'メルカリに保存中',attention:false,
          manualCategory:!payload.mercari_category.length,draftStarted:Date.now()};
      },row.updatedAt);
      if(entry.completed) {
        await modify(row.id,()=>draftPatch(entry.completedResult||{},j));
        accepted=!entry.changedPayload;
      } else if(entry.reused && !retry) {
        await readDraft(url,j);
        accepted=!entry.changedPayload && ['pending','running','done'].includes(byId(row.id)?.draftStatus);
      } else {
        started=true;
        const result=await startDraftJob_(url,payload,{
          operationId:op,useOperationResult:true,receiptOnly:true,reused:false,
          changedPayload:entry.changedPayload,upload,
        });
        if(result.completed)markDraftOperationResolved_(op,'saved',result.data);
        await modify(row.id,old=>old?.draftId!==op||saved(old)?null:result.completed?
          draftPatch(result.data,j):{draftStatus:'pending',draftNote:'メルカリに保存中'});
        accepted=true;
      }
    } catch(e) {
      const rejected=started && !e.ambiguousDraftStart &&
        ([400,401,403,413].includes(e.httpStatus) || e.draftRateLimitRejected===true);
      if (op && (!started || rejected)) {
        if (created) clearDraftOperation_(op);
        // getOrCreateDraftOperation_ consumes the prior confirmed failure.
        // Restore it if this retry could not reach the Mac.
        else if (retry && !readDraftOperations_().find(r=>r.operationId===op)?.completed)
          markDraftOperationResolved_(op,'not_saved');
      }
      if (row&&op&&started) {
        await modify(row.id,old=>old?.draftId!==op||saved(old)?null:{
          ...(rejected ? {draftId:''} : {}),
          draftStatus:rejected?'error':'unknown',draftNote:rejected?'Macで受け付けられませんでした。':'メルカリへの保存状況を確認しています。再送しません。'
        }).catch(fail);
      }
      fail(e);
    } finally {
      draftSaveInProgress=false;setDraftSubmissionLock_(false);
      paint();schedulePoll(1500);resume();
    }
    if (accepted && activeTemporaryDraftId===row.id && workflow===getCurrentProductWorkflowId_() && signature===draftFormSignature_()) {
      await openNext(true).catch(fail);
    }
  }
  async function init() {
    if(initialized)return;
    initialized=true;
    buttons();
    el('prep-review').onclick=()=>{onlyReview=!onlyReview;paint();};
    el('prep-next').onclick=handle(()=>openNext(false));
    el('prep-check').onclick=handle(()=>checkOne(activeTemporaryDraftId));
    el('prep-background').onchange=()=>{
      if(el('prep-prompt'))el('prep-prompt').hidden=!el('prep-background').checked;
      scheduleSave();
    };
    for(const name of ['prep-prompt','prep-remark']) {
      const field=el(name);
      if(field)field.oninput=()=>{
        const other=el(name==='prep-prompt'?'prep-remark':'prep-prompt');
        if(other)other.value=field.value;
        scheduleSave();
      };
    }
    el('prep-again').onclick=handle(()=>{
      if(el('prep-cover')?.querySelector?.('.prep-cover-tools:not([hidden])'))return;
      if (editor?.needsTextReview()) return;
      if (!confirm('背景を作り直しますか？'))return;
      return begin({refresh:true});
    });
    const wake=handle(async()=>{
      if(document.hidden) {
        dropAhead();
        globalThis.MercariPrepCover?.primeMask?.();
        return;
      }
      if(uploading)return;
      await loadJobs();loading=false;paint();resume();await poll();
    });
    document.addEventListener('visibilitychange',wake);
    window.addEventListener('online',wake);
    window.addEventListener('pageshow',wake);
    try {
      await loadJobs();
      loading=false;paint();resume();
      schedulePoll(100);
    } catch(e) {fail(e);}
  }
  // Reuse photo validation and AI receipts without changing the active input or its draft.
  const relist = Object.freeze({service, legacyPending, prepInput, parseResult, resultPatch, digestString, canEdit:url=>editUrls.has(url)});
  return {relist,init,generate,submitDraft,decorate,ordered,resume,protectedItem,deletionGuard,refreshReceipt,forget,buttons,photoSelection,pending,resolved,
    restorePrompt,savedCopies,receiptKey:id=>prefix+id,frozenDraft,frozenItem:id=>frozenDraft(byId(id)),
    ping:(url,version,coverMode)=>{
      versions.set(url,version);
      if (coverMode===mode) editUrls.add(url);
      else editUrls.delete(url);
    },
    ...(globalThis.__MERCARI_TEST__?{test:{resultPatch,parseResult,jobs,progress,activitySummary,sourceOf,copyOf,review,ready,photosOf,draftPatch,requireSameItem,needsPoll,queryJobs,poll,prepareNext,imageFor,prepInput}}:{})};
})();
