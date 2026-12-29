'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ctx = vm.createContext({ URL, __MERCARI_TEST__: true, setTimeout, clearTimeout });
vm.runInContext(fs.readFileSync('inventory-hub.js', 'utf8'), ctx);
const hub = ctx.MercariInventoryHub;
const uid = i => 'inv_550e8400-e29b-41d4-a716-44665544000' + i;
const product = (i, extra = {}) => ({ inventoryUuid: uid(i), asin: 'なし', sku: 'SKU-' + i,
  productName: '架空商品' + i, purchaseCost: 1250, purchaseDate: '2025/01/01', listingState: 'unlisted',
  listingChecked: false, inspected: true, delivered: false, canList: true, ...extra });
const listing = { itemId: 'm12345678901', title: '架空商品', price: 2345, canConfirm: true };
const fixture = () => ({
  ok: true, deliveryVersion: 2, schemaReady: true, inventoryComplete: true, snapshotFresh: true,
  snapshotExpiresAt: new Date(Date.now() + 3600000).toISOString(), lastCheckedAt: new Date().toISOString(),
  items: [product(1), product(2, { purchaseDate: '2024-12-31', purchaseCost: null, inspected: false, canInspect: true }),
    product(3, { listingState: 'review', reviewKind: 'inspection', listing, listingItemId: listing.itemId, inspected: false, canInspect: true }),
    product(4, { listingState: 'review', reviewKind: 'sales', salesConflict: true }),
    product(5, { listingState: 'review', reviewKind: 'relist', delivered: true }),
    product(6, { listingState: 'review', reviewKind: 'candidate', candidates: [listing] }),
    product(7, { listingState: 'listed', delivered: true })],
});
const now = Date.parse('2026-12-17T15:00:00Z');
assert.equal(hub.purchaseAge('2026/11/18', now), 30);
assert.equal(hub.purchaseAge('2026-12-04', now), 14);
assert.equal(hub.purchaseAge('2026/12/4', now), 14);
assert.equal(hub.purchaseAge('2026-12-04', now - 1), 13);
for (const value of ['', '2026/11/31', '2026/12/19', '不明']) assert.equal(hub.purchaseAge(value, now), null);
const normalized = hub.normalizeHub(fixture());
const manual = { ...listing, itemId: 'm10000000001', title:'架空 キッチンミトン M', imageUrl:'https://static.mercdn.net/example.jpg' };
const blocked = { ...listing, itemId: 'm10000000002' };
const expired = { ...listing, itemId: 'm10000000003', canConfirm:false };
const finder = () => {
  const data = fixture();
  Object.assign(data.items[0], { canFindListing:true, rejectedIds:[blocked.itemId] });
  data.unassignedListings = [manual, blocked, expired, listing];
  return data;
};
const searchable = hub.normalizeHub(finder());
const selected = searchable.items.find(i => i.inventoryUuid === uid(1));
assert.equal(hub.findListings(searchable, selected).length, 2, 'hide rejected IDs and assigned IDs');
assert.equal(hub.findListings(searchable, selected, 'ｍ１０００００００００１')[0].title, manual.title);
assert.equal(hub.findListings(searchable, selected, 'ミトン Ｍ')[0].itemId, manual.itemId);
assert.equal(hub.findListings(searchable, selected, blocked.itemId).length, 0);
assert.equal(hub.findListings(searchable, searchable.items.find(i => i.reviewKind === 'sales')).length, 0);
assert.equal(normalized.items[0].inventoryUuid, uid(2));
assert.equal(normalized.items[0].canList, false);
assert.equal(normalized.items.filter(i => i.canList).length, 1);
assert.deepEqual({ ...normalized.counts }, { unlisted: 2, listed: 1, review: 4, waiting: 0, sold: 0, held: 0 });
assert.deepEqual({ ...hub.purchaseSummary(normalized.items) }, { total: 2, checked: 1, cost: 1250, unknown: 1 });
assert.throws(() => hub.normalizeHub({ ...fixture(), items: [product(1), product(1)] }), /管理番号/);
for (const extra of [{ inventoryComplete: false }, { snapshotFresh: false }, { snapshotExpiresAt:'2000-01-01' }, { schemaReady: false }]) {
  const stale = hub.normalizeHub({ ...fixture(), ...extra });
  assert.equal(hub.totalsCurrent(stale), false);
  assert.equal(stale.items.some(i => i.canList || i.listingState === 'unlisted'), false);
}
const heldReason = '公開を停止しています。商品は手元にあります。';
const separated = () => {
  const data = fixture();
  const passive = { canInspect:true, inspected:false, canFindListing:true, canAutoDeliver:true, rejectedIds:[], reviewKind:'candidate', candidates:[listing] };
  data.items.push(product(8, { ...passive, listingState:'waiting' }), product(9, { ...passive, listingState:'sold' }));
  data.items.push(product(0, { ...passive, listingState:'held', reviewKind:'relist', reason:heldReason }));
  data.officialCheckedAt = '2026-12-17T22:00:00Z';
  data.lastCheckedAt = '2026-12-25T12:02:00Z';
  data.unassignedListings = [manual];
  return data;
};
const passiveRows = hub.normalizeHub(separated());
assert.deepEqual({ ...passiveRows.counts }, { unlisted:2, listed:1, review:4, waiting:1, sold:1, held:1 });
assert.deepEqual({ ...hub.purchaseSummary(passiveRows.items) }, { ...hub.purchaseSummary(normalized.items) });
for (const state of ['sold','waiting','held']) {
  const [row] = hub.filterItems(passiveRows.items, state, 'SKU');
  assert.equal(row.listingState, state);
  assert.equal(row.canInspect || row.canFindListing || row.canList || row.canAutoDeliver, false);
  assert.equal(row.candidates.length, 0);
  for (const invalid of [{holdReason:'番号が重複'}, {salesConflict:true}, {delivered:null}]) {
    const guarded = hub.normalizeHub({ ...separated(), items:[{ ...row, ...invalid }] });
    assert.equal(guarded.counts.review,1);
  }
}
assert.equal(hub.normalizeHub({ ...separated(), snapshotFresh:false }).counts.waiting, 3);
const awaitingReturn = hub.normalizeHub({ ...finder(), snapshotFresh:false,
  items:[product(0, { listingState:'held', reviewKind:'unknown', canFindListing:true, rejectedIds:[],
    reason:'返品を受け取りました。仕入先にはまだ返していません。' })] });
assert.equal(awaitingReturn.counts.held, 1);
assert.equal(awaitingReturn.items[0].canList, false);
assert.equal(hub.findListings(awaitingReturn, awaitingReturn.items[0]).length, 0);
const inspection = { action: 'inspect', inventoryUuid: uid(1), itemId: listing.itemId };
const receipt = { ...inspection, inspected: true, delivered: true, listingChecked: true, readbackVerified: true };
for (const change of [{ inventoryUuid: uid(2) }, { itemId: '' }, { readbackVerified: false }, { listingChecked: false },
  { delivered: false }, { inspected: false }, { action: 'match' }]) {
  assert.equal(hub.verifiedReceipt(inspection, { ...receipt, ...change }), false);
}
assert.equal(hub.verifiedReceipt(inspection, receipt), true);
assert.equal(hub.verifiedReceipt({ ...inspection, itemId: '' }, { ...receipt, itemId: '' }), false);
assert.equal(hub.verifiedReceipt({ ...inspection, action: 'match', inspected: false, listingChecked: false },
  { ...receipt, action: 'match', inspected: false, delivered: false, listingChecked: false }), true);
assert.equal(hub.verifiedReceipt({ ...inspection, action: 'match', inspected: false, listingChecked: false },
  { ...receipt, action: 'match' }), false, 'match must not silently complete a pending inspection');

// Simulate the signed-in phone with no real requests, credentials or user data.
class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.value = ''; }
  setAttribute(key, value) { this[key] = value; }
  addEventListener(name, callback) { this[name] = callback; }
  append(...elements) { for (const child of elements) child.parent = this; this.children.push(...elements); }
  replaceChildren() { this.children = []; }
  focus() {}
  showModal() {}
  remove() { this.parent.children = this.parent.children.filter(child => child !== this); }
  findTag(tag) {
    if (this.tag === tag) return this;
    for (const child of this.children) { const match = child.findTag(tag); if (match) return match; }
  }
  find(label) {
    if (this.tag === 'button' && this.textContent === label) return this;
    for (const child of this.children) { const match = child.find(label); if (match) return match; }
  }
}
(async () => {
  const oldMac = hub.createRequest({ requireDelivery: true, getServiceUrl: async () => 'https://fixture.invalid',
    fetchWithTimeout: async () => ({ status: 200 }), readJsonResponse: async () => ({ ok:true, items: [] }) });
  await assert.rejects(oldMac('/inventory/hub'), /旧版/);
  const elements = new Map(), values = new Map(), calls = [], posts = [], starts = [];
  const get = id => { if (!elements.has(id)) elements.set(id, new Element('div')); return elements.get(id); };
  const field = name => get('inventory-hub-' + name);
  const filters = ['unlisted','listed','review','waiting','sold','held'].map(name => { const el = new Element('button'); el.dataset.inventoryHubFilter = name; return el; });
  const document = { body: new Element('body'), visibilityState: 'visible', createElement: tag => new Element(tag),
    getElementById: get, querySelector: selector => filters.find(el => selector.includes('"' + el.dataset.inventoryHubFilter + '"')),
    querySelectorAll: () => filters };
  field('screen').hidden = true;
  let device = '', data = fixture();
  const controller = hub.mount({ document, window: { scrollTo() {} },
    storage: { getItem: k => values.get(k) || null, setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k) },
    ready: () => true, locked: () => false, deviceId: () => device, hasInput: () => false,
    showScreen: id => { field('screen').hidden = id !== 'inventory-hub-screen'; },
    operationId: () => 'delivery-test-' + posts.length, startListing: async row => { starts.push(row.inventoryUuid); },
    request: async (path, options) => {
      calls.push(path);
      if (path === '/inventory/hub') return structuredClone(data);
      assert.equal(path, '/inventory/hub/confirm');
      const body = options.body; posts.push(body);
      return { status:'done', ok:true, operationId:body.operationId, receipt: { ...body, readbackVerified:true,
        rejected: body.action === 'reject', inspected:true, delivered: !!body.itemId, listingChecked: !!body.itemId } };
    } });
  assert.equal(calls.length, 0);
  device = 'mock'; await controller.refreshBadge(); await controller.refreshBadge();
  assert.equal(field('badge').textContent,'2');
  assert.equal(field('list').children.length, 0);
  await field('open').click();
  assert.equal(calls.length, 1);
  assert.equal(field('amount').textContent, '1,250円');
  assert.match(field('unknown-cost').textContent, /1件/);
  field('options').find('未検品 1').click(); assert.equal(field('list').children.length, 1);
  await field('list').find('検品済みにする').click();
  assert.deepEqual(Object.keys(posts[0]).sort(), ['action','inventoryUuid','operationId']);
  assert.equal(posts[0].inventoryUuid, uid(2));
  filters[2].click(); field('options').find('売上記録あり 1').click();
  assert.equal(field('list').children.length, 1);
  assert.equal(field('list').find('出品準備を始める'), undefined);
  field('options').find('すべて 4').click();
  await field('list').find('検品済みとして納品を完了する').click();
  assert.equal(posts[1].itemId, listing.itemId);
  assert.equal(posts[1].action, 'inspect');
  await field('list').find('違います').click();
  assert.equal(posts[2].action, 'reject');
  await field('list').find('同じ商品か確認').click();
  assert.equal(posts.length, 3);
  await document.body.find('同じ商品です').click();
  assert.equal(posts[3].action, 'match'); assert.equal(posts[3].expectedTitle, listing.title);
  assert.equal(controller.state.pending, null); assert.equal(controller.state.kind, 'success');
  filters[0].click();
  data.items[1].inspected = true;
  await field('list').find('検品済みにする').click();
  assert.equal(posts.length, 4, 'a stale inspection never starts a write');
  data = { ...fixture(), snapshotFresh:false };
  await field('refresh').click();
  assert.equal(field('badge').hidden, true); assert.equal(field('count-unlisted').textContent, '—');
  assert.equal(field('total').hidden, true);
  assert.match(field('last-checked').textContent, /確認待ち/);
  filters[2].click();
  assert.equal(field('list').find('検品済みとして納品を完了する').disabled, false, 'verified positive can still be acted on');
  data = finder(); await field('refresh').click(); filters[0].click();
  const list = field('list');
  assert.equal(list.findTag('img'), undefined, 'manual search does not fetch all photos when closed');
  assert.ok(list.find('出品準備を始める'));
  list.find('出品済みの商品を探す').click();
  assert.equal(list.findTag('img').src, manual.imageUrl);
  const query = list.findTag('input');
  for (const id of [blocked.itemId, expired.itemId, listing.itemId]) {
    query.value = id; query.input();
    assert.equal(list.find('この商品と比較'), undefined);
  }
  query.value = 'キッチン'; query.input();
  list.find('この商品と比較').click();
  assert.equal(posts.length, 4, 'comparison is read only');
  data.items[0].rejectedIds.push(manual.itemId);
  await document.body.children.at(-1).find('同じ商品です').click();
  assert.equal(posts.length, 4, 'a rejected pair is rechecked before POST');
  data = finder(); await field('refresh').click();
  list.find('出品済みの商品を探す').click();
  list.find('この商品と比較').click();
  await document.body.children.at(-1).find('同じ商品です').click();
  assert.equal(posts.length, 5);
  assert.equal(posts[4].action, 'match');
  assert.equal(posts[4].inventoryUuid, uid(1));
  assert.equal(posts[4].itemId, manual.itemId);
  assert.equal(posts[4].expectedTitle, manual.title);
  assert.equal(controller.state.pending, null);
  data = separated();
  const heldItem = data.items.pop();
  await field('refresh').click();
  assert.equal(field('secondary').hidden, false);
  assert.equal(filters[5].hidden, true, 'previous Mac without held rows keeps the two existing buttons');
  data.items.push(heldItem);
  await field('refresh').click();
  assert.equal(field('secondary').hidden,false);
  assert.equal(field('count-review').textContent,'4');
  assert.equal(field('count-sold').textContent,'1');
  assert.equal(field('count-waiting').textContent,'1');
  assert.equal(filters[5].hidden, false);
  assert.equal(field('count-held').textContent,'1');
  assert.match(field('last-checked').textContent,/全件照合.*12\/18.*販売中.*12\/25/);
  for (const [index, number] of [[3,8],[4,9],[5,0]]) {
    filters[index].click();
    assert.equal(field('options').hidden,true);
    assert.equal(list.children.length,1);
    assert.equal(list.findTag('button'),undefined);
    if (index === 5) {
      assert.match(field('result-count').textContent, /停止・取消・返品 1件/);
      assert.ok(list.children[0].children.some(node => node.textContent === heldReason));
      for (const action of ['match','reject']) {
        assert.equal(await controller.start('confirm', { action,inventoryUuid:uid(number),itemId:listing.itemId }),false);
      }
    }
    assert.equal(await controller.start('confirm', { action:'inspect',inventoryUuid:uid(number) }),false);
    assert.equal(posts.length,5);
    field('search').value='他の商品'; field('search').input();
    assert.match(field('result-count').textContent,/0件を表示/);
    field('search').value='SKU-' + number; field('search').input();
    assert.match(field('result-count').textContent,/1件を表示/);
    field('search').value=''; field('search').input();
  }
  data = fixture(); await field('refresh').click();
  assert.equal(filters[5].hidden, false);
  assert.match(field('result-count').textContent, /停止・取消・返品 0件/);
  assert.equal(list.findTag('button'), undefined);
  filters[0].click();
  assert.equal(field('secondary').hidden,true);
  for (const change of [{purchaseDate:'2025/03/14'}, {purchaseCost:9876}]) {
    data = fixture(); await field('refresh').click();
    Object.assign(data.items[0], change);
    field('list').find('出品準備を始める').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(starts.length,0,'changed purchase details cannot silently replace the selected stock');
    assert.match(controller.state.message,/状態が変わりました/);
  }
  data = fixture(); await field('refresh').click();
  data.items[1].purchaseDate = '2025/03/14';
  await field('list').find('検品済みにする').click();
  assert.equal(posts.length,5,'changed purchase date requires another inspection review');
  filters[2].click();
  data.items[2].listing = { ...listing, title:'架空 別商品' };
  await field('list').find('検品済みとして納品を完了する').click();
  assert.equal(posts.length,5,'a changed listing must be reviewed before completing delivery');
  filters[0].click();
  data.items = []; await field('refresh').click();
  assert.equal(field('badge').textContent,'0');
  assert.equal(field('badge').hidden,false);
  data = fixture(); await field('refresh').click();
  device = ''; controller.refreshBadge(); assert.equal(field('badge').hidden,true);
  assert.equal(field('list').find('同じ商品か確認'), undefined);
  assert.equal(starts.length, 0);
  console.log('PASS delivery: age, costs, states, filters, badge throttle, old Mac, inspection, rejection, match, manual search, stale data and receipts');
})().catch(error => { console.error(error); process.exitCode = 1; });
