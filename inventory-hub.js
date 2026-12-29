'use strict';

// Inventory stays outside the listing form. Opening/closing this screen never
// collects, resets, or replaces a product's photos and measurements.
(() => {
  const OPERATION_KEY = 'mercari_inventory_hub_pending_v1';
  const MAIN_STATES = ['unlisted', 'listed', 'review'];
  const READ_ONLY = ['waiting', 'sold', 'held'];
  const STATES = [...MAIN_STATES, ...READ_ONLY];
  const STATE_LABELS = { unlisted: '未納品', listed: '納品済み', review: '要確認',
    waiting: '照合待ち', sold: '取引中・売却済み', held: '停止・取消・返品' };
  const REVIEW_LABELS = {
    inspection: '出品済み・検品待ち', candidate: '出品の候補', relist: '再出品の確認',
    sales: '売上記録あり', unknown: 'その他の確認',
  };
  const MS_DAY = 86400000;
  // Read the calendar date in Japan, even if the device uses another time zone.
  function purchaseAge(value, now = Date.now()) {
    const parts = text(value).match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:$|[ T])/);
    if (!parts) return null;
    const [, y, m, d] = parts.map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
    const age = Math.floor((now + 32400000 - date.getTime()) / MS_DAY);
    return age < 0 ? null : age;
  }
  const yen = n => n.toLocaleString('ja-JP') + '円';
  const knownCost = value => Number.isFinite(value) && value >= 0;
  function purchaseSummary(items) {
    const summary = { total: 0, checked: 0, cost: 0, unknown: 0 };
    for (const row of items) {
      if (row.listingState !== 'unlisted') continue;
      summary.total++;
      if (row.inspected) summary.checked++;
      if (knownCost(row.purchaseCost)) summary.cost += row.purchaseCost;
      else summary.unknown++;
    }
    return summary;
  }
  function totalsCurrent(data, now = Date.now()) {
    return data?.deliveryVersion === 2 && data.schemaReady === true && data.inventoryComplete === true
      && data.snapshotFresh === true && Date.parse(data.snapshotExpiresAt) > now;
  }
  const UUID = /^inv_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const ITEM_ID = /^m\d+$/;
  const text = value => String(value == null ? '' : value).trim();

  function safeListingUrl(item) {
    const id = text(item?.itemId);
    return ITEM_ID.test(id) ? `https://jp.mercari.com/item/${id}` : '';
  }

  function canStartReviewItem(item) {
    return item?.canList === true && item.listingState === 'review' && item.listingChecked === false
      && !text(item.listingItemId) && !item.listing && !item.holdReason
      && Array.isArray(item.candidates) && item.candidates.length > 0;
  }

  function normalizeHub(data) {
    if (data?.ok !== true || !Array.isArray(data.items)) throw new Error(text(data?.error) || '在庫一覧を取得できませんでした。');
    const delivery = data.deliveryVersion === 2;
    const current = totalsCurrent(data);
    const states = delivery ? STATES : MAIN_STATES;
    const seen = new Set();
    const items = data.items.filter(item => {
      const uuid = text(item.inventoryUuid);
      const key = uuid || text(item.itemKey);
      const held = !uuid && /^held:/.test(key);
      if ((!UUID.test(uuid) && !held) || seen.has(key) || text(item.asin) !== 'なし') return false;
      seen.add(key);
      return true;
    }).map(item => {
      const validIdentity = UUID.test(text(item.inventoryUuid)) && !item.holdReason;
      const validFlags = !delivery || (typeof item.inspected === 'boolean' && typeof item.delivered === 'boolean'
        && typeof item.listingChecked === 'boolean' && !item.salesConflict);
      const validRow = validIdentity && validFlags && states.includes(item.listingState);
      let state = validRow ? item.listingState : 'review';
      if (delivery && ((state === 'unlisted' && (item.delivered || item.listingChecked || item.listingItemId
            || item.listing || item.candidates?.length || (item.reviewKind && item.reviewKind !== 'unknown')))
          || (state === 'listed' && !item.delivered))) state = 'review';
      if (delivery && state === 'unlisted' && !current) state = 'waiting';
      // A malformed or read-only row cannot gain actions from stale flags.
      const actionable = validRow && state === item.listingState && !READ_ONLY.includes(state);
      const reviewKind = Object.hasOwn(REVIEW_LABELS, item.reviewKind) ? item.reviewKind : 'unknown';
      const rejectedIds = Array.isArray(item.rejectedIds) ? item.rejectedIds.filter(id => ITEM_ID.test(text(id))) : [];
      const candidates = actionable && state === 'review' && (!delivery || reviewKind === 'candidate')
        ? (Array.isArray(item.candidates) ? item.candidates : []).filter(candidate =>
          ITEM_ID.test(text(candidate?.itemId)) && !rejectedIds.includes(candidate.itemId)) : [];
      return { ...item, productName: text(item.productName) || '商品名未登録', listingState: state,
        reviewKind, age: purchaseAge(item.purchaseDate), rejectedIds,
        canAutoDeliver: actionable && item.canAutoDeliver === true,
        canFindListing: delivery && actionable && item.canFindListing === true
          && !item.listingItemId && !item.listing && !['sales', 'relist', 'inspection'].includes(reviewKind)
          && Array.isArray(item.rejectedIds) && Array.isArray(data.unassignedListings),
        canInspect: delivery && actionable && item.canInspect === true && item.inspected === false && item.delivered === false
          && (state === 'unlisted' || (state === 'review' && reviewKind === 'inspection'
            && ITEM_ID.test(text(item.listingItemId)) && item.listing?.itemId === item.listingItemId)),
        candidates, canList: actionable && item.canList === true && data.inventoryComplete === true
          && (delivery ? state === 'unlisted' && current && item.inspected && !candidates.length
            : state === 'unlisted' || canStartReviewItem({ ...item, candidates })) };
    });
    if (delivery && (items.length !== data.items.length ||
      (Number.isInteger(data.totalEligible) && data.totalEligible !== items.length))) {
      throw new Error('在庫の件数や管理番号が一致しません。再度「更新」を押してください。');
    }
    items.sort((a,b) => (b.age ?? -1) - (a.age ?? -1));
    // Counts are the displayed eligible inventory, not a possibly partial source total.
    const counts = Object.fromEntries(states.map(state => [state, items.filter(item => item.listingState === state).length]));
    const unassigned = new Map();
    const unavailable = new Set(items.map(row => row.listingItemId).filter(Boolean));
    for (const listing of Array.isArray(data.unassignedListings) ? data.unassignedListings : []) {
      if (!ITEM_ID.test(text(listing?.itemId)) || !text(listing?.title) || unavailable.has(listing.itemId)) continue;
      if (unassigned.has(listing.itemId)) {
        unassigned.delete(listing.itemId);
        unavailable.add(listing.itemId);
      } else unassigned.set(listing.itemId, listing);
    }
    return { ...data, items, counts, unassignedListings: [...unassigned.values()], inventoryComplete: data.inventoryComplete === true };
  }

  function findListings(data, item, query = '') {
    if (!item.canFindListing) return [];
    const terms = text(query).normalize('NFKC').toLowerCase().split(/\s+/);
    return data.unassignedListings.filter(listing => {
      if (item.rejectedIds.includes(listing.itemId)) return false;
      const haystack = (listing.itemId + ' ' + listing.title).normalize('NFKC').toLowerCase();
      return terms.every(term => haystack.includes(term));
    });
  }

  function filterItems(items, state, query) {
    const normalized = text(query).normalize('NFKC').toLowerCase();
    return items.filter(item => item.listingState === state && [item.productName, item.sku, item.inventoryUuid, item.listingItemId,
      item.listing?.title, ...(item.candidates || []).map(candidate => candidate.title)].join(' ').normalize('NFKC').toLowerCase().includes(normalized));
  }

  function verifiedReceipt(pending, receipt) {
    if (!receipt || receipt.readbackVerified !== true || receipt.inventoryUuid !== pending.inventoryUuid
      || text(receipt.itemId) !== text(pending.itemId)) return false;
    // Older operations stored before the upgrade can still be recovered, never replayed.
    if (!pending.action) return receipt.listingChecked === true;
    if (receipt.action !== pending.action) return false;
    if (pending.action === 'reject') return receipt.rejected === true;
    if (pending.action === 'inspect' && !pending.itemId) {
      return receipt.inspected === true && receipt.listingChecked === false && receipt.delivered === false;
    }
    if (pending.action === 'match' && pending.inspected === false) {
      return receipt.inspected === false && receipt.delivered === false && receipt.listingChecked === pending.listingChecked;
    }
    return ['match','inspect'].includes(pending.action)
      && receipt.inspected === true && receipt.listingChecked === true && receipt.delivered === true;
  }

  function createController({ request, storage, operationId, onChange = () => {}, isVisible = () => true,
    wait = ms => new Promise(resolve => setTimeout(resolve, ms)), now = () => Date.now() }) {
    const state = { data: null, pending: null, loading: false, working: false, stale: false, message: '', kind: '', loadError: '', storageError: false };
    let refreshVersion = 0;
    function readPending() {
      const saved = JSON.parse(storage.getItem(OPERATION_KEY) || 'null');
      if (saved !== null && (!/^[a-zA-Z0-9_-]{10,120}$/.test(text(saved?.operationId))
        || !['reconcile', 'confirm'].includes(saved?.kind))) throw new Error('端末の照合の受付情報を確認できません。');
      return saved;
    }
    try {
      state.pending = readPending();
    } catch (_) {
      state.storageError = true;
      state.message = '端末に照合の受付情報を保存できません。端末の保存設定を確認してください。';
      state.kind = 'error';
    }
    const emit = () => onChange(state);
    function updatePending(value) {
      // A second tab may have claimed this slot since we opened or sent a POST.
      const saved = readPending();
      if (saved && (value || saved.operationId !== state.pending?.operationId)) {
        state.pending = saved;
        throw new Error('別の画面の受付があります。「結果を再確認」で確認してください。');
      }
      if (value) {
        const serialized = JSON.stringify(value);
        storage.setItem(OPERATION_KEY, serialized);
        if (storage.getItem(OPERATION_KEY) !== serialized) throw new Error('照合の受付情報を保存できませんでした。処理は送信していません。');
      } else if (saved) {
        storage.removeItem(OPERATION_KEY);
        if (storage.getItem(OPERATION_KEY) != null) throw new Error('照合の結果を端末に保存できませんでした。「結果を再確認」で確認してください。');
      }
      state.pending = value;
    }
    // Only serialize storage access. An offline request must never hold the lock.
    function remember(value) {
      const locks = globalThis.navigator?.locks;
      return locks?.request ? locks.request(OPERATION_KEY, () => updatePending(value)) : updatePending(value);
    }
    function notice(message, kind = '') { state.message = text(message); state.kind = kind; emit(); }
    async function refresh() {
      const version = ++refreshVersion;
      state.loading = true;
      // Clear only the previous list-read error. Operation/hold notices survive.
      state.loadError = '';
      emit();
      try {
        const data = normalizeHub(await request('/inventory/hub'));
        if (version === refreshVersion) {
          state.data = data; state.stale = false;
        }
        return data;
      } catch (error) {
        if (version === refreshVersion) {
          state.stale = true;
          state.loadError = `${state.data ? '前回の一覧を表示しています。' : ''}${text(error.message) || '在庫を取得できませんでした。'}「更新」で再確認できます。`;
          emit();
        }
        throw error;
      } finally { if (version === refreshVersion) { state.loading = false; emit(); } }
    }
    async function accept(result) {
      const pending = state.pending;
      if (!pending) return false;
      if (result?.ok === false && result.requestAccepted === false && result.code === 'OPERATION_NOT_FOUND') {
        // A result GET can race the original POST's durable admission (or reach
        // a restarting service). Missing is not proof that no write can happen.
        notice('受付状況をまだ確認できません。受付情報は残しています。「結果を再確認」で確認してください。', 'warn');
        return false;
      }
      if (result?.operationId !== pending.operationId) return false;
      if (result.status === 'needs_review' && result.serverStoredHold === true) {
        await remember(null);
        notice('反映を確認できない商品を「要確認」に残しました。他の商品の確認・出品を続けられます。', 'warn');
        return true;
      }
      if (result.status === 'done' && result.ok === true) {
        if (pending.kind === 'confirm') {
          const receipt = result.receipt;
          if (!verifiedReceipt(pending, receipt)) {
            notice('チェックの反映をまだ確認できません。「結果を再確認」で確認してください。', 'warn');
            return false;
          }
        }
        await remember(null);
        if (result.interruptedBatch) {
          const count = result.summary?.updated;
          const verified = Number.isSafeInteger(count) && count >= 0 ? count + '件のチェックを反映済みです。' : '';
          notice('照合が途中で中断しました。' + verified + '残りの商品はもう一度照合してください。', 'warn');
          return true;
        }
        const { observed, updated } = result.summary || {};
        const message = pending.action === 'reject' ? 'この候補を外しました。在庫シートは変更していません。'
          : pending.action === 'inspect' && !pending.itemId ? '検品済みにしました。出品の確認後に納品のチェックが入ります。'
          : pending.action === 'match' && result.receipt?.inspected === false ? '出品と在庫を対応付けました。検品後に納品を完了してください。'
          : pending.action ? '在庫シートの検品・販売開始・納品を確認しました。' : '在庫シートへのチェックを確認しました。';
        if (pending.kind === 'confirm') notice(message, 'success');
        else {
          const count = Number.isSafeInteger(observed) && observed >= 0 ? observed + '件' : 'の商品';
          const checked = Number.isSafeInteger(updated) && updated > 0 ? `${updated}件のチェックを反映しました。` : '';
          notice(`販売中${count}を照合しました。${checked}`);
        }
        return true;
      }
      if (result.status === 'error') {
        await remember(null);
        notice(text(result.message || result.error) || '照合を完了できませんでした。内容を確認してからもう一度お試しください。', 'error');
        return true;
      }
      const summary = result.summary;
      const hasProgress = result.status === 'running' && Number.isSafeInteger(summary?.observed) && summary.observed >= 0
        && Number.isSafeInteger(summary?.updated) && summary.updated >= 0;
      const progress = hasProgress ? `出品${summary.observed}件を確認、${summary.updated}件のチェックを反映済みです。照合を続けています…` : '';
      notice(progress || text(result.message || result.error) || (result.status === 'needs_review'
        ? '反映状況の確認が必要です。「結果を再確認」で確認してください。'
        : 'メルカリの商品と在庫を確認しています…'), result.status === 'needs_review' ? 'warn' : '');
      return false;
    }
    async function poll() {
      // Start with one persisted operation; continue only while visible/pending;
      // stop at a verified terminal result, failure, 150 reads, or ten minutes.
      const deadline = now() + 10 * 60 * 1000;
      for (let attempt = 0; attempt < 150 && state.pending && isVisible() && now() < deadline; attempt++) {
        const id = state.pending.operationId;
        let result;
        try { result = await request(`/inventory/hub/result?operationId=${encodeURIComponent(id)}`); }
        catch (_) {
          notice('通信が途切れました。受付情報は残っています。「結果を再確認」で続きの結果を確認できます。', 'warn');
          return;
        }
        if (state.pending?.operationId !== id) return;
        if (await accept(result)) { await refresh().catch(() => {}); return; }
        if (result?.status === 'needs_review' || result?.ok === false) return;
        if (attempt < 149 && isVisible() && now() < deadline) await wait(Math.min(4000, deadline - now()));
      }
      if (state.pending && isVisible()) notice('処理の結果をまだ確認できません。「結果を再確認」で続きの結果を確認できます。', 'warn');
    }
    async function resume() {
      if (!state.pending || state.working) return;
      state.working = true;
      emit();
      try { await poll(); }
      catch (error) { notice(text(error.message) || '照合結果を確認できませんでした。', 'error'); }
      finally { state.working = false; emit(); }
    }
    async function start(kind, payload = {}) {
      if (state.pending || state.working || state.loading || state.storageError) return false;
      const id = operationId();
      state.working = true;
      try {
        const source = kind === 'confirm' ? state.data?.items.find(value => value.inventoryUuid === payload.inventoryUuid) : null;
        if (source && READ_ONLY.includes(source.listingState)) return false;
        await remember({ operationId: id, kind, startedAt: new Date().toISOString(),
          ...(kind === 'confirm' ? { inventoryUuid: payload.inventoryUuid, itemId: payload.itemId,
            action: payload.action, inspected: source?.inspected, listingChecked: source?.listingChecked } : {}) });
        notice(payload.action === 'reject' ? 'この候補を外しています…'
          : kind === 'confirm' ? '選んだ商品を在庫シートに反映しています…' : 'メルカリと照合しています…');
        let result;
        try {
          result = await request(`/inventory/hub/${kind}`, { method: 'POST', body: { ...payload, operationId: id } });
        } catch (error) {
          if (error.beforeSend) { await remember(null); notice(error.message, 'error'); return false; }
          notice('受付結果を確認しています。同じ処理は再送しません。', 'warn');
        }
        const rejected = result?.ok === false && (result.requestAccepted === false
          || (result.httpStatus === 401 && result.code === 'UNAUTHORIZED')
          || (result.httpStatus === 503 && result.code === 'AUTH_NOT_CONFIGURED')
          || (result.httpStatus === 429 && result.code === 'RATE_LIMITED'));
        if (rejected) {
          await remember(null);
          notice(text(result.error) || '処理は受け付けられていません。接続と入力内容を確認してください。', 'error');
          return false;
        }
        if (await accept(result)) await refresh().catch(() => {});
        else await poll();
        return true;
      } catch (error) {
        notice(text(error.message) || '照合の受付情報を保存できませんでした。', 'error');
        return false;
      } finally { state.working = false; emit(); }
    }
    return { state, refresh, start, resume, notice };
  }

  function mount({ document: doc, window: win, request, storage, operationId, showScreen, ready, deviceId,
    locked, hasInput, selectedUuid, startListing }) {
    const get = id => doc.getElementById(id);
    let filter = 'unlisted';
    let section = 'all';
    let returnScroll = 0;
    let switching = false;
    let readAt = 0;
    let badgeRequest;
    let expiryTimer;
    let owner = deviceId?.();
    const node = (tag, className, content) => {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (content != null) element.textContent = String(content);
      return element;
    };
    const button = (label, className, action) => {
      const element = node('button', className, label);
      element.type = 'button';
      element.addEventListener('click', action);
      return element;
    };
    const controller = createController({ storage, operationId,
      request: async (path, options) => {
        if (deviceId && (!owner || deviceId() !== owner)) {
          throw Object.assign(new Error('接続設定を確認してください。'), { beforeSend: true });
        }
        const currentOwner = owner;
        const response = await request(path, options);
        if (deviceId && currentOwner !== deviceId()) throw Error('端末の接続が変更されました。');
        if (path === '/inventory/hub') readAt = Date.now();
        return response;
      },
      isVisible: () => !get('inventory-hub-screen').hidden && doc.visibilityState !== 'hidden', onChange: render });
    const disabled = () => switching || controller.state.loading || controller.state.working || !!controller.state.pending
      || controller.state.stale || win.navigator?.onLine === false;
    const canUpdate = () => !disabled() && !locked() && !controller.state.storageError && controller.state.data?.deliveryVersion === 2
      && controller.state.data.schemaReady === true && controller.state.data.inventoryComplete;

    function renderBadge() {
      const { data, stale, pending, working } = controller.state;
      const fresh = totalsCurrent(data) && !stale && !pending && !working && win.navigator?.onLine !== false && (!deviceId || !!owner);
      const badge = get('inventory-hub-badge');
      const count = fresh ? data.counts.unlisted : null;
      badge.hidden = !fresh;
      badge.textContent = fresh ? String(count) : '';
      get('inventory-hub-open').setAttribute('aria-label', fresh ? `在庫　未納品候補${count}件` : '在庫');
      if (expiryTimer) win.clearTimeout(expiryTimer);
      if (fresh && win.setTimeout) {
        expiryTimer = win.setTimeout(render, Math.min(2147483647, Math.max(0, Date.parse(data.snapshotExpiresAt) - Date.now() + 5)));
      }
    }
    // Authenticated, read-only, and shared with the first tap. No timer or focus
    // event ever starts a reconciliation, repeats a write, or fetches product photos.
    function refreshBadge() {
      if (!deviceId) return;
      const id = deviceId();
      const state = controller.state;
      if (id !== owner) {
        owner = id;
        readAt = 0;
        state.data = null;
        state.stale = true;
        get('inventory-hub-list').replaceChildren();
      }
      if (get('inventory-hub-screen').hidden || doc.visibilityState === 'hidden') renderBadge();
      else render();
      if (!id || !ready() || locked() || doc.visibilityState === 'hidden' || win.navigator?.onLine === false
          || state.pending || state.working || state.loading || switching || (readAt && Date.now() - readAt < 60000)) return;
      readAt = Date.now();
      badgeRequest = controller.refresh().catch(() => {}).finally(() => { badgeRequest = null; });
      return badgeRequest;
    }
    controller.refreshBadge = refreshBadge;

    function dateLabel(value) {
      const date = new Date(value);
      return value && !Number.isNaN(date.getTime()) ? date.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '未確認';
    }
    function appendMeta(source, item) {
      const parts = [item.purchaseDate ? `仕入日 ${text(item.purchaseDate).slice(0,10)}` : '仕入日不明',
        knownCost(item.purchaseCost) ? `仕入額 ${yen(item.purchaseCost)}` : '仕入額不明'];
      const id = item.sku || (item.inventoryUuid && item.inventoryUuid.slice(-8));
      if (id) parts.push(`${item.sku ? '管理番号' : '在庫番号末尾'} ${id}`);
      source.append(node('p', 'inventory-hub-meta', parts.join('　')));
    }
    function appendListing(parent, listing) {
      const row = node('div', 'inventory-hub-match-product');
      try {
        const url = new URL(listing.imageUrl);
        if (url.protocol === 'https:' && url.hostname === 'static.mercdn.net' && !url.username && !url.password) {
          const img = node('img'); img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; img.src = url.href; row.append(img);
        }
      } catch (_) {}
      const copy = node('div');
      copy.append(node('strong', '', text(listing.title) || '商品名を確認してください'));
      if (Number.isFinite(Number(listing.price)) && Number(listing.price) > 0) copy.append(node('p', 'inventory-hub-meta', `${Number(listing.price).toLocaleString('ja-JP')}円`));
      const url = safeListingUrl(listing);
      if (url) {
        const link = node('a', 'inventory-hub-link', 'メルカリで確認');
        link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; copy.append(link);
      }
      row.append(copy); parent.append(row);
    }
    function ask({ title, message, item, candidate, label, action }) {
      const dialog = node('dialog', 'inventory-hub-dialog');
      const heading = node('h2', '', title); heading.id = 'inventory-hub-dialog-title';
      dialog.setAttribute('aria-labelledby', heading.id);
      dialog.append(heading, node('p', 'note', message));
      if (item) {
        const source = node('div', 'inventory-hub-identity');
        source.append(node('small', '', '在庫管理シート'), node('strong', '', item.productName));
        appendMeta(source, item);
        dialog.append(source);
      }
      if (candidate) {
        const target = node('div', 'inventory-hub-identity');
        target.append(node('small', '', 'メルカリの出品　' + candidate.itemId)); appendListing(target, candidate); dialog.append(target);
      }
      const error = node('p', 'status error'); error.hidden = true; error.setAttribute('role', 'alert'); dialog.append(error);
      const actions = node('div', 'inventory-hub-dialog-actions');
      let submitting = false;
      const cancel = button('キャンセル', 'btn', () => dialog.close());
      const confirm = button(label, 'btn primary', async () => {
        if (submitting) return;
        submitting = true; confirm.disabled = true; cancel.disabled = true; error.hidden = true;
        try { await action(); dialog.close(); }
        catch (err) { error.textContent = text(err.message) || '操作できませんでした。'; error.hidden = false; }
        finally { submitting = false; confirm.disabled = false; cancel.disabled = false; }
      });
      dialog.addEventListener('cancel', event => { if (submitting) event.preventDefault(); });
      dialog.addEventListener('close', () => dialog.remove(), { once: true });
      actions.append(cancel, confirm); dialog.append(actions); doc.body.append(dialog); dialog.showModal(); cancel.focus();
    }
    function sameStock(item, fresh) {
      // Matching names alone do not distinguish two purchases of the same item.
      return !!fresh && fresh.inventoryUuid === item.inventoryUuid && fresh.productName === item.productName
        && fresh.sku === item.sku && fresh.purchaseDate === item.purchaseDate && fresh.purchaseCost === item.purchaseCost;
    }
    async function choose(item, saveCurrent, differentProductConfirmed = false) {
      switching = true; render();
      try {
        const data = await controller.refresh();
        const fresh = data.items.find(value => value.inventoryUuid === item.inventoryUuid);
        const reviewAllowed = differentProductConfirmed && canStartReviewItem(fresh);
        if (!fresh?.canList || !sameStock(item, fresh)
            || (fresh.listingState !== 'unlisted' && !reviewAllowed)) throw new Error('この商品の状態が変わりました。一覧を確認してください。');
        const candidateKey = value => JSON.stringify((value.candidates || []).map(candidate => [candidate.itemId, candidate.title]));
        if (reviewAllowed && candidateKey(item) !== candidateKey(fresh)) throw new Error('候補が変わりました。一覧でもう一度確認してください。');
        await startListing(fresh, { saveCurrent, differentProductConfirmed });
        showScreen('main-screen');
        win.scrollTo({ top: 0, behavior: 'instant' });
        const banner = get('inventory-started-note');
        if (banner) { banner.textContent = `在庫「${fresh.productName}」を選択しました。写真・採寸を入力してください。`; banner.hidden = false; }
      } finally { switching = false; render(); }
    }
    function select(item) {
      if (disabled() || locked()) return;
      const saveCurrent = hasInput() && selectedUuid() !== item.inventoryUuid;
      if (item.listingState === 'review') {
        if (!canStartReviewItem(item)) return;
        ask({ title: '候補にない商品を出品する',
          message: '表示された候補とは別の商品として、出品の準備を始めます。' + (saveCurrent ? '入力中の写真・採寸・説明文はこのアプリに保存します。' : ''), item,
          label: saveCurrent ? 'このアプリに保存して出品準備へ' : '出品準備を始める', action: () => choose(item, saveCurrent, true) });
        return;
      }
      if (saveCurrent) {
        ask({ title: '入力中の商品をこのアプリに保存', message: '今の写真・採寸・説明文をこのアプリに保存して、選んだ商品の出品準備を始めます。', item,
          label: 'このアプリに保存して切り替える', action: () => choose(item, true) });
      } else choose(item, false).catch(error => controller.notice(error.message, 'error'));
    }
    async function updateItem(item, action, candidate, manual = false) {
      if (!canUpdate()) throw Error('在庫を更新してからもう一度確認してください。');
      const data = await controller.refresh();
      const fresh = data.items.find(value => value.inventoryUuid === item.inventoryUuid);
      if (!canUpdate() || !sameStock(item, fresh) || fresh.holdReason || fresh.listingChecked !== item.listingChecked
        || fresh.listing?.title !== item.listing?.title || fresh.listing?.price !== item.listing?.price
        || fresh.listingState !== item.listingState || fresh.reviewKind !== item.reviewKind
        || fresh.listingItemId !== item.listingItemId || fresh.inspected !== item.inspected || fresh.delivered !== item.delivered) {
        throw Error('在庫の状態が変わりました。一覧をもう一度確認してください。');
      }
      const payload = { action, inventoryUuid: fresh.inventoryUuid };
      if (action === 'inspect') {
        if (!fresh.canInspect) throw Error('この商品の検品を更新できません。メルカリと照合してください。');
        if (fresh.reviewKind === 'inspection') payload.itemId = fresh.listingItemId;
      } else {
        const available = manual && action === 'match' ? findListings(data, fresh) : fresh.candidates;
        const match = available.find(value => value.itemId === candidate.itemId && value.title === candidate.title
            && value.price === candidate.price);
        if ((!manual && fresh.listingState !== 'review') || !match || (action === 'match' && match.canConfirm !== true)) {
          throw Error('候補が変わったか、確認期限を過ぎました。メルカリと照合してください。');
        }
        payload.itemId = match.itemId;
        payload.expectedTitle = match.title;
      }
      if (!await controller.start('confirm', payload)) throw Error(controller.state.message || '操作を受け付けられませんでした。');
    }
    function review(item, candidate, manual = false) {
      if (!canUpdate()) return;
      ask({ title: 'この商品と同じですか？', message: item.inspected
        ? '一致を確定すると販売開始と納品にチェックが入ります。'
        : '出品と在庫を対応付けます。納品のチェックは検品後に入ります。', item, candidate,
        label: '同じ商品です', action: () => updateItem(item, 'match', candidate, manual) });
    }
    function appendListingSearch(article, item) {
      const panel = node('div', 'inventory-hub-finder');
      panel.hidden = true;
      const toggle = button('出品済みの商品を探す', 'inventory-hub-find', () => {
        if (!canUpdate()) return;
        panel.hidden = !panel.hidden;
        toggle.setAttribute('aria-expanded', String(!panel.hidden));
        toggle.textContent = panel.hidden ? '出品済みの商品を探す' : '出品済み商品の検索を閉じる';
        panel.replaceChildren();
        if (panel.hidden) return;
        // Create thumbnails only while this individual inventory card is expanded.
        const search = node('input', 'inventory-hub-search');
        search.type = 'search'; search.autocomplete = 'off';
        search.placeholder = '商品名・商品IDで検索';
        search.setAttribute('aria-label', '出品済みの商品名・商品IDで検索');
        const summary = node('p', 'inventory-hub-meta');
        summary.setAttribute('role', 'status');
        const results = node('div', 'inventory-hub-find-results');
        panel.append(search, summary, results);
        function showMatches() {
          const matches = findListings(controller.state.data, item, search.value);
          summary.textContent = matches.length ? `在庫との対応が未登録の出品　${matches.length}件`
            : text(search.value) ? '一致する出品がありません。' : '対応付けできる出品がありません。「メルカリと照合」で再確認してください。';
          results.replaceChildren();
          results.scrollTop = 0;
          for (const listing of matches) {
            const row = node('div', 'inventory-hub-candidate');
            appendListing(row, listing);
            row.append(node('small', 'inventory-hub-meta', '商品ID ' + listing.itemId));
            if (listing.canConfirm === true) {
              row.append(button('この商品と比較', 'btn', () => review(item, listing, true)));
            } else {
              row.append(node('p', 'inventory-hub-reason', '確定するには「メルカリと照合」を押してください。'));
            }
            results.append(row);
          }
        }
        search.addEventListener('input', showMatches);
        showMatches();
        search.scrollIntoView?.({ block: 'center', behavior: 'instant' });
      });
      toggle.disabled = !canUpdate();
      toggle.setAttribute('aria-expanded', 'false');
      article.append(toggle, panel);
    }
    function card(item) {
      const article = node('article', 'inventory-hub-card');
      const delivery = controller.state.data.deliveryVersion === 2;
      if (delivery) {
        const tags = node('div', 'inventory-hub-tags');
        if (item.listingState === 'review') {
          tags.append(node('span', 'inventory-hub-tag is-attention', REVIEW_LABELS[item.reviewKind]));
        } else if (READ_ONLY.includes(item.listingState)) {
          tags.append(node('span', 'inventory-hub-tag', STATE_LABELS[item.listingState]));
        } else if (item.listingState === 'unlisted' && item.age !== null) {
          const ageClass = item.age >= 30 ? ' is-overdue' : item.age >= 14 ? ' is-attention' : '';
          tags.append(node('span', 'inventory-hub-tag' + ageClass, item.age === 0 ? '本日仕入れ' : `仕入れから${item.age}日経過`));
        }
        if (typeof item.inspected === 'boolean' && item.reviewKind !== 'inspection') {
          tags.append(node('span', 'inventory-hub-tag' + (item.inspected ? ' is-checked' : ''), item.inspected ? '検品済み' : '未検品'));
        }
        if (item.delivered && item.listingState === 'review') tags.append(node('span', 'inventory-hub-tag', '納品済み'));
        article.append(tags);
      }
      article.append(node('h2', '', item.productName));
      appendMeta(article, item);
      const reason = item.listingState === 'review' && item.reviewKind === 'inspection' && !item.canInspect && !item.holdReason
        ? '「メルカリと照合」で現在の出品を確認してから、検品を完了してください。'
        : item.reason;
      if (reason && !(delivery && item.listingState === 'unlisted') && reason !== REVIEW_LABELS[item.reviewKind]) {
        article.append(node('p', 'inventory-hub-reason', reason));
      }
      if (READ_ONLY.includes(item.listingState)) return article;
      if (item.listingState === 'listed' && item.listing) appendListing(article, item.listing);
      if (item.listingState === 'review') {
        for (const candidate of item.candidates) {
          const match = node('div', 'inventory-hub-candidate');
          match.append(node('small', 'inventory-hub-candidate-label', '一致しそうな出品'));
          appendListing(match, candidate);
          if (candidate.reason) match.append(node('p', 'inventory-hub-meta', candidate.reason));
          if (delivery) {
            const actions = node('div', 'inventory-hub-review-actions');
            const confirm = button('同じ商品か確認', 'btn primary', () => review(item, candidate));
            confirm.disabled = !canUpdate() || candidate.canConfirm !== true;
            const reject = button('違います', 'btn', () => updateItem(item, 'reject', candidate)
              .catch(e => controller.notice(e.message, 'error')));
            reject.disabled = !canUpdate();
            if (candidate.canConfirm !== true) match.append(node('p','inventory-hub-reason','確定するには「メルカリと照合」を押してください。'));
            actions.append(confirm, reject);
            match.append(actions);
          }
          article.append(match);
        }
        if (!item.candidates.length && item.listing) appendListing(article, item.listing);
      }
      if (item.canInspect) {
        const inspect = button(item.reviewKind === 'inspection' ? '検品済みとして納品を完了する' : '検品済みにする',
          'btn inventory-hub-inspect', () => updateItem(item, 'inspect').catch(e => controller.notice(e.message,'error')));
        inspect.disabled = !canUpdate();
        article.append(inspect);
      }
      if (item.canList && (!delivery || totalsCurrent(controller.state.data))) {
        const start = button(item.listingState === 'review' ? '候補にない商品を出品する' : '出品準備を始める', 'btn inventory-hub-start', () => select(item)); start.disabled = disabled() || locked(); article.append(start);
      }
      if (item.canFindListing) appendListingSearch(article, item);
      return article;
    }
    function renderSections(items, active) {
      const bar = get('inventory-hub-options');
      bar.replaceChildren();
      bar.hidden = !active || !['unlisted', 'review'].includes(filter);
      if (bar.hidden) return items;
      const groups = filter === 'review' ? REVIEW_LABELS : { checked: '検品済み', unchecked: '未検品' };
      const groupOf = row => filter === 'review' ? row.reviewKind : row.inspected ? 'checked' : 'unchecked';
      if (filter === 'review' && !items.some(row => groupOf(row) === section)) section = 'all';
      for (const [id, label] of Object.entries({ all: 'すべて', ...groups })) {
        const count = id === 'all' ? items.length : items.filter(row => groupOf(row) === id).length;
        if (filter === 'review' && id !== 'all' && !count) continue;
        const option = button(label + ' ' + count, '', () => { section = id; render(); });
        option.setAttribute('aria-pressed', String(section === id));
        bar.append(option);
      }
      return section === 'all' ? items : items.filter(row => groupOf(row) === section);
    }
    function render() {
      renderBadge();
      if (get('inventory-hub-screen').hidden) return;
      const state = controller.state;
      const data = state.data;
      const current = totalsCurrent(data) && !state.stale && !state.pending && !state.working && win.navigator?.onLine !== false;
      const awaiting = data?.deliveryVersion === 2 && !current;
      const statusMessage = [state.message, state.loadError].filter(Boolean).join('\n');
      get('inventory-hub-status').hidden = !statusMessage;
      get('inventory-hub-status').textContent = statusMessage;
      get('inventory-hub-status').className = `status ${state.loadError ? 'error' : state.kind}`;
      get('inventory-hub-back').disabled = switching;
      get('inventory-hub-reconcile').disabled = !canUpdate();
      get('inventory-hub-reconcile').textContent = state.working ? '確認中…' : 'メルカリと照合';
      get('inventory-hub-refresh').disabled = state.loading || state.working || switching;
      get('inventory-hub-resume').hidden = !state.pending;
      get('inventory-hub-resume').disabled = state.working || switching;
      get('inventory-hub-resume').textContent = '結果を再確認';
      const official = data?.officialCheckedAt;
      const latest = data?.lastCheckedAt;
      const manualNewer = Date.parse(latest) > (Date.parse(official) || 0);
      const full = `全件照合　${dateLabel(official)}${awaiting ? '（確認待ち）' : ''}`;
      get('inventory-hub-last-checked').textContent = manualNewer ? `${full}　販売中　${dateLabel(latest)}` : full;
      const notice = state.stale || win.navigator?.onLine === false ? '接続を確認して「更新」を押してください。'
        : awaiting ? '全件照合が済むまで、未納品の件数は確定しません。'
          : data?.notice || '';
      get('inventory-hub-notice').textContent = state.data && !state.data.inventoryComplete
        ? '在庫の取得が途中です。更新が完了するまで出品を始められません。'
        : state.data && state.data.schemaReady !== true
          ? '在庫シートのチェック欄を確認できません。「更新」で、もう一度確認してください。'
          : notice;
      const secondary = data?.deliveryVersion === 2 && READ_ONLY.some(key => data.counts[key] || filter === key);
      get('inventory-hub-secondary').hidden = !secondary;
      for (const key of secondary ? STATES : MAIN_STATES) {
        get(`inventory-hub-count-${key}`).textContent = data && data.inventoryComplete && !(key === 'unlisted' && awaiting) ? String(data.counts[key]) : '—';
        const control = doc.querySelector(`[data-inventory-hub-filter="${key}"]`);
        // Keep the selected tab visible if the last held item just left it.
        if (key === 'held') control.hidden = !data.counts.held && filter !== key;
        control.setAttribute('aria-pressed', String(filter === key));
      }
      get('inventory-hub-total').hidden = !current || filter !== 'unlisted';
      if (!get('inventory-hub-total').hidden) {
        const { cost, total, unknown } = purchaseSummary(data.items);
        get('inventory-hub-amount').textContent = unknown && total === unknown ? '金額不明' : yen(cost);
        get('inventory-hub-unknown-cost').hidden = !unknown || total === unknown;
        get('inventory-hub-unknown-cost').textContent = unknown ? `仕入額が不明な${unknown}件を除く` : '';
      }
      const list = get('inventory-hub-list'); list.replaceChildren(); list.setAttribute('aria-busy', String(state.loading));
      get('inventory-hub-options').hidden = true;
      if (!state.data) {
        list.append(node('p', 'inventory-hub-empty', state.loading ? '在庫を読み込んでいます…' : '「更新」で在庫を読み込めます。'));
        get('inventory-hub-result-count').textContent = '';
        return;
      }
      if (filter === 'unlisted' && awaiting) {
        get('inventory-hub-result-count').textContent = '未納品　確認待ち';
        const action = state.pending ? '「結果を再確認」で処理状況を確認できます。'
          : state.stale || !data.inventoryComplete || win.navigator?.onLine === false ? '「更新」で在庫を再取得してください。'
          : '「メルカリと照合」では販売中の商品だけを確認できます。';
        list.append(node('p', 'inventory-hub-empty', state.working ? '確認中です…' : action));
        return;
      }
      const visible = renderSections(filterItems(data.items, filter, get('inventory-hub-search').value), data.deliveryVersion === 2);
      const filtered = section !== 'all' || !!text(get('inventory-hub-search').value);
      const count = filtered ? `${data.counts[filter]}件中 ${visible.length}件を表示` : `${visible.length}件`;
      get('inventory-hub-result-count').textContent = `${STATE_LABELS[filter]} ${count}${state.stale ? '（前回の一覧）' : ''}`;
      if (visible.length) visible.forEach(item => list.append(card(item)));
      else list.append(node('p', 'inventory-hub-empty', filtered ? '条件に一致する商品はありません。' : `${STATE_LABELS[filter]}の商品はありません。`));
    }
    get('inventory-hub-open').addEventListener('click', async () => {
      if (!ready() || locked()) return;
      if (deviceId && owner !== deviceId()) refreshBadge();
      returnScroll = win.scrollY;
      section = 'all'; filter = 'unlisted'; get('inventory-hub-search').value = '';
      showScreen('inventory-hub-screen'); win.scrollTo({ top: 0, behavior: 'instant' }); get('inventory-hub-title').focus({ preventScroll: true });
      render();
      if (badgeRequest) await badgeRequest;
      else if (!controller.state.data || controller.state.stale || Date.now() - readAt >= 60000) await controller.refresh().catch(() => {});
      if (controller.state.pending) controller.resume();
    });
    get('inventory-hub-back').addEventListener('click', () => {
      if (switching) return;
      showScreen('main-screen'); win.scrollTo({ top: returnScroll, behavior: 'instant' }); get('inventory-hub-open').focus({ preventScroll: true });
    });
    get('inventory-hub-refresh').addEventListener('click', () => controller.refresh().catch(() => {}));
    get('inventory-hub-reconcile').addEventListener('click', () => canUpdate() && controller.start('reconcile'));
    get('inventory-hub-resume').addEventListener('click', () => controller.resume());
    get('inventory-hub-search').addEventListener('input', () => { section = 'all'; render(); });
    doc.querySelectorAll('[data-inventory-hub-filter]').forEach(control => control.addEventListener('click', () => { filter = control.dataset.inventoryHubFilter; section = 'all'; render(); }));
    doc.addEventListener?.('visibilitychange', refreshBadge);
    win.addEventListener?.('pageshow', refreshBadge);
    win.addEventListener?.('storage', () => { if (deviceId && deviceId() !== owner) refreshBadge(); });
    win.addEventListener?.('offline', render);
    win.addEventListener?.('online', refreshBadge);
    render();
    refreshBadge();
    return controller;
  }

  function createRequest({ getServiceUrl, fetchWithTimeout, readJsonResponse, requireDelivery = false }) {
    return async (path, options = {}) => {
      let service;
      try { service = await getServiceUrl(); }
      catch (error) { throw Object.assign(new Error('Macに接続できません。接続を確認して再試行してください。'), { beforeSend: true }); }
      const write = options.method === 'POST';
      const requestOptions = write ? { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Operation-Id': options.body.operationId }, body: JSON.stringify(options.body) }
        : { cache: 'no-store' };
      // Full inventory reads may take up to the backend's 60-second deadline.
      // Writes and result recovery retain their short, durable-operation timeout.
      const timeout = !write && path === '/inventory/hub' ? 75000 : 30000;
      const response = await fetchWithTimeout(`${service}${path}`, requestOptions, timeout);
      const data = await readJsonResponse(response, '在庫照合');
      if (requireDelivery && path === '/inventory/hub' && data?.ok && data.deliveryVersion !== 2) {
        throw Error('Macの在庫管理機能が旧版です。Mac側の更新後にもう一度お試しください。');
      }
      return { ...data, httpStatus: response.status };
    };
  }

  let mounted;
  globalThis.MercariInventoryHub = Object.freeze({ normalizeHub, filterItems, safeListingUrl, canStartReviewItem, createController, createRequest, mount, OPERATION_KEY,
    totalsCurrent, purchaseSummary, purchaseAge, verifiedReceipt, findListings, refreshBadge: () => mounted?.refreshBadge() });
  if (!globalThis.__MERCARI_TEST__) mounted = mount({ document, window, storage: localStorage,
    deviceId: () => hasMercariDeviceCredential_() ? localStorage.getItem(MERCARI_DEVICE_ID_KEY) : '',
    ready: () => inventoryHubReady_, locked: () => isProductInputLocked_() || productSwitchInProgress_,
    operationId: () => createOperationId_('inventory-hub'), showScreen,
    hasInput: hasMeaningfulCurrentInput_, selectedUuid: () => normalizeInventoryUuid_(el('inventory-uuid-input')?.value), startListing: startListingFromInventory_,
    request: createRequest({ getServiceUrl: getMercariServiceUrl, fetchWithTimeout, readJsonResponse, requireDelivery: true }),
  });
})();
