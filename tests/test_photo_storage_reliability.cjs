'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const source = fs.readFileSync('catalog-data.js', 'utf8') + '\n' + fs.readFileSync(process.env.MERCARI_STORAGE_TEST_SOURCE || 'app.js', 'utf8');
const fixtureError = name => Object.assign(new Error(name), { name });
function harness() {
  const values = new Map(), connections = [];
  const control = { failure: '', connections, values, commits: 0 };
  function open() {
    const db = { closed: false, close() { this.closed = true; }, transaction(names) {
      if (control.failure === 'create') { control.failure = ''; throw fixtureError('InvalidStateError'); }
      const failure = control.failure; control.failure = '';
      names = Array.isArray(names) ? names : [names];
      names.forEach(name => { if (!values.has(name)) values.set(name, new Map()); });
      const draft = new Map(names.map(name => [name, structuredClone(values.get(name))]));
      const queue = []; let aborted = false;
      const tx = { error: null, abort() { aborted = true; }, commit() { control.commits++; } };
      const request = operation => {
        const req = {};
        queue.push(() => { req.result = operation(); req.onsuccess?.({ target: req }); }); return req;
      };
      tx.objectStore = name => ({
        get: id => request(() => structuredClone(draft.get(name).get(id))),
        getAll: () => request(() => [...draft.get(name).values()].map(value => structuredClone(value))),
        put(value) {
          const copy = structuredClone(value);
          if (failure === 'summary' && name === control.summaryName) throw fixtureError('QuotaExceededError');
          return request(() => draft.get(name).set(copy.id, copy));
        },
        delete: id => request(() => draft.get(name).delete(id)),
      });
      setImmediate(() => {
        try {
          if (failure === 'abort') aborted = true;
          while (queue.length && !aborted) queue.shift()();
          if (failure === 'readAbort') aborted = true;
        } catch (error) {
          aborted = true; tx.error = error; tx.onerror?.({ target: { error } });
        }
        setImmediate(() => {
          if (aborted) tx.onabort?.({ target: tx });
          else { for (const [name, data] of draft) values.set(name, data); tx.oncomplete?.({ target: tx }); }
        });
      });
      return tx;
    } };
    connections.push(db); return db;
  }
  const context = vm.createContext({ console, URL, setTimeout, clearTimeout, crypto: webcrypto,
    __MERCARI_TEST__: true, __fixtureOpen: open,
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
  });
  context.window = context; context.globalThis = context;
  vm.runInContext(source + '\nopenDb = async () => __fixtureOpen();', context);
  control.summaryName = vm.runInContext('DB_TEMPORARY_DRAFT_SUMMARY_STORE', context);
  return { context, control };
}
const record = (id = 'fixture') => ({ id, createdAt: Date.now(), updatedAt: Date.now(), status: 'saved',
  snapshot: { photos: [{ base64: 'Zml4dHVyZQ==', mediaType: 'image/jpeg' }], measurements: { shoulder: '40' }, category: 'tops' } });

(async () => {
  const { context: app, control } = harness();
  // Every storage entry point must release a DB if transaction creation fails.
  const methods = [
    ['saveSession', [{}]], ['loadSession', []], ['clearSessionDb', []],
    ['putTemporaryDraft_', [record()]], ['claimTemporaryDraftGeneration_', ['fixture', {}]],
    ['touchTemporaryDraftGeneration_', ['fixture', 'token']], ['finalizeTemporaryDraftGeneration_', ['fixture', 'token', {}]],
    ['getTemporaryDraft_', ['fixture']], ['listTemporaryDrafts_', []], ['pruneExpiredTemporaryDrafts_', []],
    ['deleteTemporaryDraft_', ['fixture']], ['recoverInterruptedTemporaryDraft_', ['fixture', Date.now()]],
  ];
  for (const [name, args] of methods) {
    control.failure = 'create';
    await assert.rejects(app[name](...args), { name: 'InvalidStateError' });
    assert.equal(control.connections.at(-1).closed, true, `${name} releases failed DB connection`);
  }
  const small = 'YQ==', high = 'Yg==', url = 'data:image/jpeg;base64,' + small;
  const photo = { mediaType: 'image/jpeg', base64: small, base64HQ: high, dataUrl: url,
    originalDataUrl: url, originalBase64HQ: high, adjustSourceVersion: 1 };
  await app.saveSession({ title: 'original', photos: [photo] });
  const rawPhoto = (await app.loadSession()).photos[0];
  assert.equal(rawPhoto.dataUrl, undefined);
  assert.equal(rawPhoto.originalDataUrl, undefined);
  assert.equal(rawPhoto.originalBase64HQ, '');
  assert.deepEqual(structuredClone(app.hydrateTemporaryDraftPhoto_(rawPhoto)),
    structuredClone(app.hydrateTemporaryDraftPhoto_(photo)));
  await assert.rejects(app.saveSession({ title: 'bad', invalid: () => {} }), { name: 'DataCloneError' });
  assert.equal(control.connections.at(-1).closed, true);
  assert.equal((await app.loadSession()).title, 'original');
  control.failure = 'abort';
  await assert.rejects(app.saveSession({ title: 'not committed' }));
  assert.equal((await app.loadSession()).title, 'original');

  // Suspend all timers as a mobile browser can, then hide the page twice.
  // Only a pending edit is persisted; simply leaving a clean/idle tab must not overwrite another tab.
  let pendingTimer;
  app.setTimeout = callback => { pendingTimer = callback; return 1; };
  app.clearTimeout = () => { pendingTimer = null; };
  app.__edited = { title: 'latest', photos: [photo] };
  app.document = { getElementById() { return null; } };
  vm.runInContext('collectState = () => __edited;', app);
  app.scheduleSave();
  const writer = await app.prepareSessionWriter_();
  const before = control.commits;
  assert.equal(typeof pendingTimer, 'function');
  app.handleSessionBackground_();
  app.handleSessionBackground_();
  assert.equal(control.commits, before + 1, 'issue one commit synchronously before page suspension');
  await vm.runInContext('_sessionWriteChain', app);
  assert.equal(pendingTimer, null);
  const resumed = await app.loadSession();
  assert.equal(resumed.title, 'latest');
  assert.equal(app.hydrateTemporaryDraftPhoto_(resumed.photos[0]).originalBase64HQ, high);
  // Field-only edits must not rewrite the large record or carry over images
  // from another product or window. A failed delta must preserve both halves.
  const stored = () => control.values.get('session');
  const full = () => stored().get('current');
  const initialKey = full()._photosKey;
  assert.ok(initialKey);
  await app.saveSession({...app.__edited, price:'3200', result:'更新済み'},writer);
  assert.equal(full()._photosKey,initialKey);
  assert.equal(stored().get('current-fields').fields.photos,undefined);
  assert.equal((await app.loadSession()).result,'更新済み');
  control.failure = 'abort';
  await assert.rejects(app.saveSession({...app.__edited, price:'3300'},writer));
  assert.equal((await app.loadSession()).price,'3200');
  const other = {title:'second', photos:[{...photo,base64HQ:'Yw=='}]};
  await app.saveSession(other,writer);
  assert.notEqual(full()._photosKey,initialKey);
  assert.equal((await app.loadSession()).photos[0].base64HQ,'Yw==');
  // A different tab replaces the base. The original tab writes its full
  // same-length image again rather than reusing that unrelated record.
  await app.saveSession(app.__edited);
  const foreignKey = full()._photosKey;
  await app.saveSession({...other,title:'second edited'},writer);
  assert.notEqual(full()._photosKey,foreignKey);
  assert.equal((await app.loadSession()).photos[0].base64HQ,'Yw==');
  await app.saveSession({...other,title:'newer'},writer);
  full()._savedAt = Date.now()-31*86400000;
  assert.equal((await app.loadSession()).title,'newer');
  stored().get('current-fields').savedAt = Date.now()-31*86400000;
  assert.equal(await app.loadSession(),null);
  assert.equal(stored().has('current-fields'),false);
  await app.saveSession(other,writer);
  assert.equal((await app.loadSession()).title,'second');
  await app.clearSessionDb();
  assert.equal(stored().size,0);
  stored().set('current',{id:'current',_savedAt:Date.now(),photos:[photo],title:'legacy'});
  assert.equal((await app.loadSession()).title,'legacy');
  writer.onversionchange();
  assert.equal(writer.closed, true);
  const reopened = await app.prepareSessionWriter_();
  assert.notEqual(reopened, writer);
  reopened.onversionchange();

  const original = record();
  assert.equal((await app.putTemporaryDraft_(original)).saved, true);
  for (const [name, args] of [['getTemporaryDraft_', ['fixture']], ['listTemporaryDrafts_', []]]) {
    control.failure = 'readAbort';
    await assert.rejects(app[name](...args), undefined, `${name} cannot resolve before abort`);
    assert.equal(control.connections.at(-1).closed, true);
  }
  control.failure = 'summary';
  await assert.rejects(app.putTemporaryDraft_({ ...original, displayName: 'must roll back' }), { name: 'QuotaExceededError' });
  assert.equal((await app.getTemporaryDraft_('fixture')).displayName, undefined);
  assert.notEqual((await app.listTemporaryDrafts_())[0].displayName, 'must roll back');

  // Existing generation ownership and cross-store consistency stay intact.
  const claimed = await app.claimTemporaryDraftGeneration_('fixture', original.snapshot);
  assert.equal(claimed.claimed, true);
  assert.equal((await app.claimTemporaryDraftGeneration_('fixture', {})).claimed, false);
  assert.equal(await app.finalizeTemporaryDraftGeneration_('fixture', 'wrong', { status: 'ready' }), false);
  assert.equal(await app.finalizeTemporaryDraftGeneration_('fixture', claimed.token, { status: 'ready' }), true);
  assert.equal((await app.getTemporaryDraft_('fixture')).status, 'ready');
  assert.equal((await app.listTemporaryDrafts_())[0].status, 'ready');
  assert.equal(control.connections.every(db => db.closed), true);
  console.log('PASS photo storage: 12 creation-failure paths release DBs; abort, clone/quota rollback, read completion and generation ownership verified');
})().catch(error => { console.error(error); process.exitCode = 1; });
