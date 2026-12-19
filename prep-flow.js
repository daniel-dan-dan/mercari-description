'use strict';

// The editable snapshot and the Mac receipt have separate revisions. Polling
// never rewrites an open product's snapshot. Only opening its own result does.
globalThis.MercariPrep = (() => {
  const prefix = 'prep-v1:', cachePrefix = 'prep-img:';
  const jobs = new Map(), selected = new Set(), versions = new Map();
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
  const protectedItem = id => {
    const j = jobs.get(id);
    return !!j && (unresolved(j.status) || unresolved(j.backgroundStatus) || drafting(j));
  };
  const review = j => !!j && (['unknown','failed'].includes(j.status) ||
    ['unknown','needs_review','error'].includes(j.draftStatus) || j.conflict ||
    (!saved(j) && ['unknown','failed'].includes(j.backgroundStatus)) || j.attention);
  const ready = r => {
    const j = jobs.get(r.id);
    return (j?.status === 'completed' || r.status === 'generated') && !j?.conflict &&
      !drafting(j) && !saved(j) && !unresolved(j?.status) && j?.status !== 'failed';
  };
  const canPick = r => r.canGenerate && r.category !== 'legacyUpper' && !protectedItem(r.id) &&
    !ready(r) && r.status !== 'generating' && !saved(jobs.get(r.id));
  let initialized = false, loading = true, uploading = false, onlyReview = false;
  let polling = false, scheduled = false, timer, applying = false, lastUrl = '', draftCursor = 0;
  let editor, coverKey = '', mountedOn, mountedPhoto, renderingKey = '', coverEpoch = 0;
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
    return [...temporaryDrafts].sort((a,b) =>
      (byId(b.id)?.batch || 0) - (byId(a.id)?.batch || 0) ||
      (byId(a.id)?.position || 0) - (byId(b.id)?.position || 0));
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
  async function modify(id, change, revision = null) {
    const key = prefix+id;
    const result = await transaction('readwrite',(store,request,done,summaries) => {
      request(summaries.get(id), summary => {
        if (!summary || (revision !== null && revision !== summary.updatedAt)) {
          if (revision !== null) throw Error('一時保存が別の画面で変更されました。開き直してください。');
          return;
        }
        request(store.get(key), old => {
          const patch = change(old);
          if (!patch) { done(old); return; }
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
    await transaction('readwrite',(store) => {
      store.delete(prefix+id);
      store.delete(cachePrefix+id);
    });
    jobs.delete(id); selected.delete(id);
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
  function progress(j) {
    if (!j) return '';
    if (saved(j)) return '下書き保存済み';
    if (j.draftStatus === 'needs_review' || j.draftStatus === 'unknown') return '保存要確認';
    if (drafting(j)) return '下書き保存中';
    if (review(j)) return '要確認';
    if (j.status === 'completed') return running(j.backgroundStatus) ? '背景作成中' : '確認できます';
    if (j.status === 'sending') return '送信中';
    if (j.status === 'queued') return '受付済み';
    if (j.status === 'processing') return '生成中';
    return '';
  }
  function detail(j) {
    if (!j) return '';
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
    const g = el('generate-btn'), d = el('draft-btn'), retry = el('retry-btn');
    const note = el('prep-current'), check = el('prep-check');
    const locked = loading || activeUploads.has(activeTemporaryDraftId) || pending() ||
      drafting(j) || saved(j) || j?.status === 'unknown';
    if (locked || busy || uploading) g.disabled=true;
    else g.disabled = !(uploadedImages.length && el('category').value && el('category').value !== 'legacyUpper');
    if (retry) retry.disabled = !!(busy || uploading || locked || unresolved(j?.backgroundStatus));
    d.disabled = !!(busy || locked || j?.conflict);
    d.textContent = draftSaveInProgress ? '下書きを送信中…' : saved(j) ? '下書き保存済み' :
      drafting(j) ? progress(j) : '下書き保存して次へ';
    note.textContent = detail(j);
    note.dataset.warn = String(!!review(j));
    note.hidden = !note.textContent || (saved(j) && !j.attention) || (drafting(j) && !review(j));
    check.hidden = !(j && !saved(j) && (j.conflict || j.status==='unknown'||j.backgroundStatus==='unknown'||['unknown','needs_review'].includes(j.draftStatus)));
    check.disabled=busy;
    check.textContent = j?.conflict ? '編集内容を残す' : j?.draftStatus==='needs_review' ? '下書きを確認' : '受付状況を確認';
    if (pending()) {
      g.hidden=false;d.hidden=true;
      g.textContent = '生成中・次の商品へ';
      g.disabled=busy;
      el('generate-note').hidden=true;
    }
    el('prep-background').disabled = busy || !!locked;
    if(el('prep-again')) el('prep-again').disabled=!!(busy || locked || uploading || unresolved(j?.backgroundStatus));
    for(const name of ['prep-prompt','prep-remark']) if(el(name))el(name).disabled=busy || !!locked;
  }
  function updatePick() {
    const eligible = temporaryDrafts.filter(canPick);
    const picked = eligible.filter(r=>selected.has(r.id));
    for (const id of selected) if (!picked.some(r=>r.id===id)) selected.delete(id);
    const all = el('prep-select'), batch=el('prep-batch');
    all.hidden=!eligible.length || onlyReview;
    batch.hidden=!picked.length || onlyReview;
    for (const node of el('temporary-draft-list').querySelectorAll('[data-temporary-action="generate"]')) {
      const id=node.closest('[data-temporary-draft-id]').dataset.temporaryDraftId;
      const row=temporaryDrafts.find(r=>r.id===id);
      node.hidden=uploading || !row || !canPick(row) || !!picked.length;
    }
    all.disabled=uploading || !eligible.length;
    all.textContent=eligible.length && picked.length===eligible.length ? '選択を解除' : 'すべて選択';
    batch.disabled = !picked.length || uploading || loading;
    batch.textContent = picked.length ? picked.length+'件を生成' : 'まとめて生成';

  }
  function decorate() {
    if (!initialized) return;
    const rows=ordered();
    const tools=el('prep-tools');
    tools.hidden=!rows.some(canPick) && !rows.some(r=>review(byId(r.id)));
    const toReview=rows.filter(r=>review(byId(r.id)));
    if (!toReview.length) onlyReview=false;
    el('prep-review').setAttribute('aria-pressed',String(onlyReview));
    el('prep-review').textContent=onlyReview?'すべて表示':'要確認 '+toReview.length+'件';
    el('prep-review').hidden=!toReview.length;
    const readyRows=rows.filter(ready);
    const active=rows.map(r=>byId(r.id)).filter(Boolean);
    const processing=active.filter(j=>running(j.status)||running(j.backgroundStatus)||drafting(j)&&!review(j)).length;
    const done=active.filter(saved).length;

    el('prep-progress').hidden=!active.length || !readyRows.some(r=>r.id!==activeTemporaryDraftId);
    el('prep-next').hidden=!readyRows.some(r=>r.id!==activeTemporaryDraftId);
    el('prep-counts').textContent='確認待ち '+readyRows.length+'件';
    el('temporary-draft-summary').hidden=!active.length;
    if (active.length) el('temporary-draft-summary').textContent=[
      processing?'処理中 '+processing+'件':'',
      toReview.length?'要確認 '+toReview.length+'件':'',
      done?'下書き済み '+done+'件':'',
    ].filter(Boolean).join('　') || '確認待ち '+readyRows.length+'件';
    for (const card of el('temporary-draft-list').querySelectorAll('[data-temporary-draft-id]')) {
      const id=card.dataset.temporaryDraftId, r=rows.find(x=>x.id===id);
      if (!r) continue;
      const j=byId(id), body=card.querySelector('.temporary-draft-card-body');
      const actions=body.querySelector('.temporary-draft-actions');
      card.hidden=onlyReview&&!review(j);
      const gen=card.querySelector('[data-temporary-action="generate"]');
      if (gen) gen.hidden=!canPick(r) || selected.size>0;
      const open=card.querySelector('[data-temporary-action="open"]');
      if (ready(r) && !open.disabled) open.textContent='結果を開く';
      card.querySelector('[data-temporary-action="delete"]').disabled=protectedItem(id);
      if (canPick(r) && !onlyReview) {
        const label=document.createElement('label'), box=document.createElement('input');
        label.className='prep-pick';
        box.type='checkbox'; box.checked=selected.has(id);box.disabled=uploading;
        box.addEventListener('change',()=>{if(box.checked) selected.add(id);else selected.delete(id);updatePick();});
        label.append(box,'選択');
        actions.before(label);
      } else if (!canPick(r)) selected.delete(id);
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
        check.type='button'; check.textContent='状況確認';check.className='btn small';
        check.addEventListener('click',handle(()=>checkOne(id)));
        actions.append(check);
      }
    }
    updatePick();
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
      const count=()=>legend.textContent='下書き用 '+uploadedImages.filter(p=>!p.skipDraft).length+' / 20枚';
      count();
      uploadedImages.forEach((photo,i)=>{
        const label=document.createElement('label'),img=document.createElement('img'),box=document.createElement('input');
        img.src=listingPhotoDataUrl_(photo);img.alt=(i+1)+'枚目';
        box.type='checkbox';box.checked=!photo.skipDraft;
        box.addEventListener('change',()=>{
          if (isProductInputLocked_()) {box.checked=!photo.skipDraft;return;}
          photo.skipDraft=!box.checked;count();updateDraftChecklist();scheduleSave();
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
  const copyOf = s => draftPayloadFingerprint_([s.title||'',s.result||'',s.mercariCategoryKey,s.mercariBrand,s.mercariCondition,
    s.mercariSizeUserEdited ? s.mercariSize : '']);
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
        patch.name=[cleanAiText(ai.brand),cleanAiText(ai.item)].filter(Boolean).join(' ').slice(0,64);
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
    if (versions.get(url)!=='1') throw Error('Macが一括生成に未対応です。写真は送信していません。');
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
  // One explicit selection starts the batch. Send one frozen snapshot at a
  // time and stop when every member has an ACK, a rejection or an unknown result.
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
    const payload=refresh ? {operationId,productId,backgroundFor:prev.descriptionId} :
      {operationId,productId,images,productAudience,systemPrompt:buildDescriptionSystemPrompt('',productAudience),
       sellerStyle:{category:s.category,notes:''},background:s.prepBackground!==false,
       ...(productAudience==='other'?{descriptionPlan:'sourced-v2'}:{})};
    const expectedDirect=refresh || payload.background;
    if (expectedDirect) {
      if(!editUrls.has(url)) throw Error('Macの背景編集に接続できません。写真は送信していません。');
      payload.coverMode=mode;
      payload.coverPrompt=String(s.prepPrompt||'').trim().slice(0,120);
      if(refresh)payload.coverPhoto=images[0];
    }
    const body=JSON.stringify(payload);
    if (new Blob([body]).size>30*1024*1024) throw Error('写真の容量が大きく、この商品は送信できません。');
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
        headers:{'Content-Type':'application/json','X-Operation-Id':operationId}},120000);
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
  async function begin(ids,{single=false,refresh=false}={}) {
    if (loading || uploading || isProductInputLocked_() || productSwitchInProgress_) return;
    uploading=true;
    const batch=Date.now();
    let n=0,problem='';
    try {
      if (single || ids.includes(activeTemporaryDraftId)) {
        const previous=activeTemporaryDraftId;
        const savedRecord=await saveCurrentAsTemporaryDraft_({resetAfter:false,announce:false});
        if (!savedRecord) return;
        requireSameItem(previous,savedRecord.id);
        if (single) {
          ids=[savedRecord.id];
          // Only an explicit single-item action may enter the old receipt recovery path.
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
        }
      }
      const plan=ids.map(id=>({id,revision:temporaryDrafts.find(r=>r.id===id)?.updatedAt}));
      if (!plan.length) return;
      for (const item of plan) activeUploads.add(item.id);
      paint();
      report('Macに接続中…','loading');
      const url=await service();
      for (let i=0;i<plan.length;i++) {
        const {id,revision}=plan[i];
        report('送信中 '+(i+1)+' / '+plan.length+'　画面を閉じないでください','loading');
        try {
          const row=await getTemporaryDraft_(id);
          if(!row || row.updatedAt!==revision) throw Error('変更された商品は送信していません。');
          if (await sendOne(url,row,batch,i,plan.length,refresh)) { n++;selected.delete(id); }
        } catch(e) { problem=e.message||'受付に失敗しました。'; }
        finally { activeUploads.delete(id); }
        paint();
        if (navigator.onLine===false) {problem='オフラインのため残りは未送信です。';break;}
      }
      if (n===plan.length) report(n+'件受付済み。画面を閉じられます。','success');
      else report('受付済み '+n+' / '+plan.length+'件。'+(problem||'残りは一時保存トレイで確認してください。'));
    } catch(e) { fail(e); }
    finally {
      activeUploads.clear();uploading=false;
      paint();resume();schedulePoll(1200);
    }
  }
  async function generate() {
    if (loading || isProductInputLocked_() || productSwitchInProgress_)return;
    if (pending()) return saveCurrentAsTemporaryDraft_({resetAfter:true}).catch(fail);
    if (protectedItem(activeTemporaryDraftId) || saved(displayed())) return checkOne(activeTemporaryDraftId).catch(fail);
    return begin([],{single:true});
  }
  function schedulePoll(ms=5000) {
    clearTimeout(timer);
    if (document.hidden) return;
    if ([...jobs.values()].some(j=>needsPoll(j))) timer=setTimeout(()=>poll(),ms);
  }
  function needsPoll(j) {
    return !!j && !activeUploads.has(j.productId) && (running(j.status) || running(j.backgroundStatus) ||
      ((j.status==='unknown'||j.backgroundStatus==='unknown') && !j.accepted && (j.misses||0)<5) ||
      (['sending','pending','running','unknown'].includes(j.draftStatus)));
  }
  async function queryJobs(url,rows) {
    const query=rows.map(j=>'operationId='+encodeURIComponent(j.operationId)).join('&');
    const r=await fetchWithTimeout(url+'/prep/results?'+query,{cache:'no-store',redirect:'error'},18000);
    const data=await readJsonResponse(r,'処理状況');
    if(!r.ok||data.ok!==true||!Array.isArray(data.results)) throw Error('処理状況を確認できません。');
    await Promise.all(rows.map(j=>receipt(j.productId,j.operationId,old=>{
      const entry=data.results.find(d=>d.operationId===j.operationId&&d.productId===j.productId);
      if(entry) return resultPatch(old,entry);
      return {status:old.text?'completed':'unknown',backgroundStatus:old.text?'unknown':'none',
        misses:(old.misses||0)+1,message:'受付を確認できません。再送せず確認を続けてください。'};
    })));
  }
  async function poll(onlyId) {
    if (polling || !initialized || !getApiAuthToken()) return;
    const rows=[...jobs.values()].filter(j=>onlyId ? j.productId===onlyId : needsPoll(j));
    if(!rows.length) return;
    polling=true;
    let delay=5000;
    try {
      const url=lastUrl || await getMercariServiceUrl();
      lastUrl=url;
      const generations=rows.filter(j=>j.operationId && (!j.draftStatus || running(j.backgroundStatus)));
      for(let i=0;i<generations.length;i+=30) await queryJobs(url,generations.slice(i,i+30));
      // Keep receipt reads under the Mac's per-route rate limit for a full tray.
      const drafts=rows.filter(x=>x.draftId && !saved(x));
      if (onlyId && drafts.length) await readDraft(url,drafts[0]);
      else for (let i=0;i<Math.min(4,drafts.length);i++) {
        const j=drafts[draftCursor++ % drafts.length];
        await readDraft(url,j);
      }
      if (onlyId) report(detail(byId(onlyId)) || progress(byId(onlyId)),'warn');
      else if (![...jobs.values()].some(needsPoll)) hideStatus('prep-report');
    } catch(e) {
      delay=16000;lastUrl='';
      report('Macの状態を確認できません。入力は保持し、送信済みの依頼は再送しません。');
    } finally {
      polling=false;paint();resume();schedulePoll(delay);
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
      const local=readDraftOperations_().find(r=>r.operationId===op);
      if (!local?.completed && !local?.notSaved) return MercariReviewDraft(op);
    }
    lastUrl='';return poll(id);
  }


  function releaseEditor() {
    coverEpoch++;
    editor?.destroy();editor=null;
    mountedPhoto=mountedOn=null;coverKey=renderingKey='';
    el('prep-preview').hidden=true;
    el('prep-cover-note').textContent='';
    el('prep-again').hidden=true;
    if(el('prep-remark'))el('prep-remark').hidden=true;
  }
  async function imageFor(j) {
    const key=cachePrefix+j.productId;
    const cached=await transaction('readonly',(store,request,done)=>request(store.get(key),done));
    const direct=j.guide?.direct===true;
    if (direct!==!!j.expectedDirect)throw Error('背景の形式を確認できません。');
    if (cached?.imageId===j.imageId && !!cached.direct===direct && cached.blob) return cached.blob;
    const url=lastUrl||await getMercariServiceUrl();
    const r=await fetchWithTimeout(url+'/prep/background?operationId='+encodeURIComponent(j.imageId)+(direct?'&format='+mode:''),
      {cache:'no-store',redirect:'error'},30000);
    if(!r.ok || direct!==(r.headers?.get?.('X-Cover-Mode')===mode)) {lastUrl='';throw Error('背景を取得できません。元の写真で続けられます。');}
    const blob=await r.blob();
    if (blob.type!=='image/png'||!blob.size) throw Error('背景の画像形式を確認できません。');
    await transaction('readwrite',(store,request)=>{
      request(store.get(j.id),row=>{
        if(row?.imageId===j.imageId)store.put({id:key,imageId:j.imageId,blob,direct});
      });
    }).catch(()=>report('端末の空き容量が不足し、背景を保存できませんでした。'));
    return blob;
  }
  async function preview(j) {
    const id=activeTemporaryDraftId,photo=uploadedImages[0];
    if(!photo || !lastAiData || !id || !j?.text || j.descriptionId!==lastAiData.prepId ||
       saved(j)||drafting(j)||j.conflict||!globalThis.MercariPrepCover) {
      if(mountedPhoto)releaseEditor();
      return;
    }
    const original=photo.prepOriginal||photo;
    if (j.first!==draftPayloadFingerprint_({mediaType:original.mediaType,base64:original.base64})) {
      releaseEditor();return;
    }
    const key=j.operationId+'|'+j.backgroundStatus+'|'+draftPayloadFingerprint_(photo.textOverlay||null);
    if(mountedPhoto===photo && mountedOn===id && (coverKey===key||renderingKey===key))return;
    releaseEditor();
    const epoch=coverEpoch;
    renderingKey=key;mountedPhoto=photo;mountedOn=id;
    const valid=()=>epoch===coverEpoch && activeTemporaryDraftId===id && uploadedImages[0]===photo &&
        displayed()?.operationId===j.operationId && !drafting(displayed()) && !saved(displayed());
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
      photo,manufacturer,model,backgroundBlob:blob,guide:j.guide,isCurrent:valid,
      onApply:async(replacement,current)=>{
        if(!current()||!valid()||isProductInputLocked_()||productSwitchInProgress_)return false;
        if (replacement.prepOriginal && replacement.backgroundSource) replacement.prepCoverId=j.imageId;
        uploadedImages[0]=replacement;
        lastAiData.images=uploadedImages;
        renderPreviews();updateDraftChecklist();scheduleSave();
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
    } finally {applying=false;}
    return preview(displayed());
  }
  function resume() {
    if (!initialized||scheduled)return;
    scheduled=true;
    setTimeout(()=>{
      scheduled=false;
      if (mountedPhoto && (mountedPhoto!==uploadedImages[0]||mountedOn!==activeTemporaryDraftId)) releaseEditor();
      if (loading || applying || productSwitchInProgress_||isProductInputLocked_()) return;
      applyCurrent().catch(fail);
    },0);
  }
  function draftPatch(data,j) {
    const note=[];
    if (data.inventoryLink?.status==='needs_review') note.push('在庫との対応を確認してください。');
    if(j.manualCategory)note.push('カテゴリなどをメルカリで選択してください。');
    if(data.manualReviewFields?.includes('brand'))note.push('ブランドを確認してください。');
    return {draftStatus:'done',finishedAt:Date.now(),attention:note.length>0,draftNote:'下書き保存済み。'+note.join('')};
  }
  async function readDraft(url,j) {
    const id=j.productId,op=j.draftId;
    const update=patch=>modify(id,old=>old?.draftId===op&&!saved(old)?patch:null);
    const local=readDraftOperations_().find(r=>r.operationId===op);
    if (local?.completed) return update(draftPatch(local.completedResult||{},j));
    if (local?.notSaved) return update({draftStatus:'error',draftNote:'未保存です。内容を確認してください。'});
    const data=await fetchDraftOperationResult_(url,op);
    if(data.status==='done') {
      markDraftOperationResolved_(op,'saved',data);
      return update(draftPatch(data,j));
    }
    if(data.status==='pending'||data.status==='running')return update({draftStatus:data.status,draftNote:'下書き保存中'});
    if(data.status==='error') {
      markDraftOperationResolved_(op,'not_saved');
      return update({draftStatus:'error',draftNote:'保存できませんでした。内容を確認してください。'});
    }
    return update({draftStatus:'needs_review',draftNote:'保存結果が不明です。設定の「要確認」で確認してください。'});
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
    if(loading||isProductInputLocked_()||productSwitchInProgress_)return;
    if (drafting(displayed())||saved(displayed())||pending()||displayed()?.conflict) return;
    let row,op,accepted=false,created=false,started=false;
    const signature=draftFormSignature_(), workflow=getCurrentProductWorkflowId_(), previous=activeTemporaryDraftId;
    try {
      row=await saveCurrentAsTemporaryDraft_({resetAfter:false,announce:false});
      if(!row) return;
      requireSameItem(previous,row.id);
      if (signature!==draftFormSignature_() || workflow!==getCurrentProductWorkflowId_() || !updateDraftChecklist()?.ok)
        throw Error('入力が変わりました。もう一度ご確認ください。');
      draftSaveInProgress=true;
      setDraftSubmissionLock_(true);
      const payload=currentDraftPayload_().payload;
      const url=await getMercariServiceUrl();
      lastUrl=url;
      const previousReceipts=readDraftOperations_();
      const entry=getOrCreateDraftOperation_(payload,Date.now(),workflow);
      op=entry.operationId;
      created=!entry.reused;
      const j=await modify(row.id,old=>{
        if(saved(old)||drafting(old)||unresolved(old?.status))throw Error('この商品は処理済みか確認待ちです。');
        return {draftId:op,workflow,draftStatus:'sending',draftNote:'下書き送信中',attention:false,
          manualCategory:!payload.mercari_category.length,draftStarted:Date.now()};
      },row.updatedAt);
      if(entry.completed) {
        await modify(row.id,()=>draftPatch(entry.completedResult||{},j));
        accepted=true;
      } else if(entry.reused && !previousReceipts.some(r=>r.operationId===op && r.notSaved)) {
        await readDraft(url,j);
        accepted=['pending','running','done'].includes(byId(row.id)?.draftStatus);
      } else {
        started=true;
        const result=await startDraftJob_(url,payload,{
          operationId:op,useOperationResult:true,receiptOnly:true,reused:false,
          changedPayload:entry.changedPayload,
        });
        if(result.completed)markDraftOperationResolved_(op,'saved',result.data);
        await modify(row.id,old=>old?.draftId!==op||saved(old)?null:result.completed?
          draftPatch(result.data,j):{draftStatus:'pending',draftNote:'下書き保存中'});
        accepted=true;
      }
    } catch(e) {
      if (op && created && !started) clearDraftOperation_(op);
      if (row&&op&&started) {
        const rejected=!e.ambiguousDraftStart && [400,401,403,413,429].includes(e.httpStatus);
        if (rejected && created)clearDraftOperation_(op);
        await modify(row.id,old=>old?.draftId!==op||saved(old)?null:{
          draftStatus:rejected?'error':'unknown',draftNote:rejected?'Macで受け付けられませんでした。':'下書きの受付を確認しています。再送しません。'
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
    el('prep-select').onclick=()=>{
      const eligible=temporaryDrafts.filter(canPick);
      if (eligible.every(r=>selected.has(r.id)))selected.clear();
      else for(const r of eligible)selected.add(r.id);
      paint();
    };
    el('prep-review').onclick=()=>{onlyReview=!onlyReview;paint();};
    el('prep-batch').onclick=handle(()=>begin([...selected].filter(id=>temporaryDrafts.some(r=>r.id===id&&canPick(r)))));
    el('prep-next').onclick=handle(()=>openNext(false));
    el('prep-check').onclick=handle(()=>checkOne(activeTemporaryDraftId));
    el('prep-background').onchange=()=>{
      if(el('prep-prompt'))el('prep-prompt').hidden=!el('prep-background').checked;
      scheduleSave();updatePick();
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
      if (!confirm('背景を作り直しますか？'))return;
      return begin([],{single:true,refresh:true});
    });
    const wake=handle(async()=>{
      if(document.hidden||uploading||polling)return;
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
  return {init,generate,submitDraft,decorate,ordered,resume,protectedItem,forget,buttons,photoSelection,pending,resolved,
    restorePrompt,
    ping:(url,version,coverMode)=>{
      versions.set(url,version);
      if (coverMode===mode) editUrls.add(url);
      else editUrls.delete(url);
    },
    ...(globalThis.__MERCARI_TEST__?{test:{resultPatch,parseResult,jobs,progress,sourceOf,copyOf,review,ready,photosOf,draftPatch,requireSameItem,needsPoll}}:{})};
})();
