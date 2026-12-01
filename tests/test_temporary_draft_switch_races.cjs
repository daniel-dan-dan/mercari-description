'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = ['catalog-data.js', 'app.js'].map(file => fs.readFileSync(file, 'utf8')).join('\n');
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness() {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { value: '', hidden: false, dataset: {} });
    return nodes.get(id);
  };
  const context = { URL, structuredClone, __MERCARI_TEST__: true, console: { ...console, error() {} },
    document: { getElementById: get, querySelector: () => ({ value: 'other' }), querySelectorAll: () => [] },
    window: { scrollTo() {} }, localStorage: { getItem: () => null } };
  vm.createContext(context);
  const run = script => vm.runInContext(script, context);
  run(source);
  context.snap = { photos: [], title: '元の商品', temporaryDraftId: null };
  context.record = { id: 'two', status: 'saved', updatedAt: 3, snapshot: { photos: [], title: '次の商品' } };
  context.reads = []; context.saved = []; context.opened = []; context.errors = [];
  run(`
    getTemporaryDraft_ = () => new Promise(resolve => reads.push(resolve));
    collectState = () => structuredClone(snap);
    saveCurrentAsTemporaryDraft_ = async options => {
      saved.push(structuredClone(snap));
      if (globalThis.changeWhileSaving) snap.title = '最後の編集';
      return { id:'saved' };
    };
    clearCurrentProduct_ = async () => { snap = { photos: [] }; };
    restoreState = state => { opened.push(state.temporaryDraftId); snap = state; };
    scheduleSave = renderTemporaryDrafts_ = showStatus = () => {};
    showTemporaryDraftError_ = e => errors.push(e.message);
  `);
  get('category').value = 'other';
  get('title-text').value = '元の商品';
  function click(action, id = 'two') {
    const button = { dataset: { temporaryAction: action }, closest: () => ({ dataset: { temporaryDraftId: id } }) };
    return context.handleTemporaryDraftAction_({ target: { closest: () => button } });
  }
  async function finishReads() {
    context.reads[0](context.record); await tick();
    context.reads[1](context.record); await tick();
  }
  return { context, run, get, click, finishReads };
}

(async () => {
  const flow = harness();
  const opening = flow.click('open');
  assert.equal(flow.get('main-screen').inert, true);
  await flow.context.generateDescription(); // Must return before examining measurements or calling the AI.
  await flow.context.saveDraft();
  await flow.context.resetAll();
  const picker = { target: { value: 'queued' } };
  await flow.context.handlePhotoSelect(picker);
  assert.equal(picker.target.value, '');
  await flow.click('generate', 'three');
  await flow.click('delete', 'three');
  assert.equal(flow.context.reads.length, 1);
  await flow.finishReads(); await opening;
  assert.equal(flow.get('main-screen').inert, false);
  assert.equal(flow.context.saved[0].title, '元の商品');
  assert.deepEqual(flow.context.opened, ['two']);

  const late = harness();
  late.context.changeWhileSaving = true;
  const lateOpen = late.click('open'); await late.finishReads(); await lateOpen;
  assert.deepEqual(late.context.opened, []);
  assert.equal(late.context.snap.title, '最後の編集');
  assert.match(late.context.errors[0], /入力が変わった/);
  assert.equal(late.get('main-screen').inert, false);

  const empty = harness();
  empty.get('title-text').value = '';
  assert.equal(empty.context.hasMeaningfulCurrentInput_(), false);
  empty.context.generated = [];
  empty.run('generateDescription = async () => generated.push([activeTemporaryDraftId, productSwitchInProgress_])');
  const generating = empty.click('generate'); await empty.finishReads(); await generating;
  assert.equal(empty.context.saved.length, 0);
  assert.deepEqual(Array.from(empty.context.generated[0]), ['two', false]);
  empty.get('inventory-uuid-input').value = 'selected';
  assert.equal(empty.context.hasMeaningfulCurrentInput_(), true);

  // Revalidate the exact row inside the write transaction when deletion was confirmed in a different tab.
  for (const [storedRevision, expectedRevision, shouldDelete] of [[5, 4, false], [5, 5, true]]) {
    const db = harness();
    let tx;
    const read = {}; const removed = [];
    db.context.openDb = async () => ({ close() {}, transaction() {
      tx = { objectStore: name => ({ get: () => read, delete: id => removed.push([name, id]) }) };
      return tx;
    } });
    const deleting = db.context.deleteTemporaryDraft_('two', expectedRevision);
    await tick(); read.result = { status:'saved', updatedAt:storedRevision }; read.onsuccess(); tx.oncomplete();
    assert.equal(await deleting, shouldDelete);
    assert.equal(removed.length, shouldDelete ? 2 : 0);
  }
  console.log('PASS draft switching: concurrent actions, late edits, correct item generation, empty non-apparel and delete revision');
})().catch(error => { console.error(error); process.exitCode = 1; });
