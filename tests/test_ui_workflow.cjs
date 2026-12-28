'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const nodes = new Map();
function node(id, props = {}) {
  const classes = new Set();
  const result = { id, hidden: false, disabled: false, value: '', dataset: {}, attrs: {}, innerHTML: '', textContent: '',
    classList: { toggle: (k, v) => v ? classes.add(k) : classes.delete(k), contains: k => classes.has(k) },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    querySelector: () => null, matches: () => false,
    focus() { document.activeElement = this; this.focused = true; },
    scrollIntoView() { this.scrolled = true; }, ...props };
  nodes.set(id, result); return result;
}
const progress = [node('p1', { dataset: { listingTarget: 'product-input-stage' } }),
  node('p2', { dataset: { listingTarget: 'title-text' } })];
const document = { getElementById: id => nodes.get(id) || null,
  querySelectorAll: selector => selector === '#listing-progress button' ? progress : [], querySelector: () => null };
const ctx = { console, URL, setTimeout, clearTimeout, document, __MERCARI_TEST__: true,
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } };
ctx.window = ctx; ctx.globalThis = ctx; ctx.matchMedia = () => ({ matches: false });
vm.createContext(ctx);
vm.runInContext(['catalog-data.js', 'app.js'].map(f => fs.readFileSync(f, 'utf8')).join('\n'), ctx);
const hooks = ctx.MercariAppTestHooks;
// An older completion timer must not hide a subsequent error or confirmation.
const notice = node('temporary-draft-status');
const timers = [];
const nativeTimeout = ctx.setTimeout;
ctx.setTimeout = (fn,ms)=>{timers.push({fn,ms});return timers.length;};
ctx.showStatus(notice.id,'保存完了','success');
assert.equal(timers[0].ms,4000);
ctx.showStatus(notice.id,'入力を確認してください','warn');
timers[0].fn();
assert.equal(notice.hidden,false);
ctx.showStatus(notice.id,'保存完了','success');
timers[1].fn();
assert.equal(notice.hidden,true);
ctx.showStatus(notice.id,'失敗','error');
assert.equal(notice.hidden,false);
assert.equal(timers.length,2);
ctx.setTimeout=nativeTimeout;
const folds=fs.readFileSync('index.html','utf8');
assert.doesNotMatch(folds,/詳細設定|save-details|draft-checklist|phone-review-open|official-draft-export|result-meta/);
const nav = folds.match(/<nav id="listing-progress"[\s\S]*?<\/nav>/)[0];
assert.equal((nav.match(/<button\b/g) || []).length, 2);
assert.deepEqual([...nav.matchAll(/<span>\d<\/span>([^<]+)<\/button>/g)].map(m => m[1]),
  ['写真・採寸', '確認・編集']);
assert.deepEqual([...nav.matchAll(/data-listing-target="([^"]+)"/g)].map(m => m[1]),
  progress.map(button => button.dataset.listingTarget));
assert.match(folds, /id="mercari-settings"/);
assert.match(folds, /id="listing-missing-link"/);
assert.match(folds,/id="inventory-details"[^>]*>\s*<summary>在庫連携[\s\S]*?id="inventory-search-input"/);
assert.match(folds,/id="official-draft-advice"[\s\S]*?id="title-text"/);
assert.equal((folds.match(/class="app-version"/g)||[]).length,1);
assert.match(folds,/id="settings-version">[^<]*<span class="app-version">/);
assert.doesNotMatch(folds,/ver-tag|① 写真をアップロード|② カテゴリと採寸を入力|>対象</);
assert.match(folds,/aria-label="対象"/);
assert.match(folds,/id="prep-next"[^>]*>次の商品を開く</);
assert.match(folds,/id="retry-btn"[^>]*>商品名・説明文を再生成</);
assert.match(folds,/過去の出品文を再取得/);
assert.match(folds,/保存履歴（30日間）/);
assert.match(fs.readFileSync('styles.css','utf8'),/\.temporary-draft-stage\[open\] #temporary-draft-summary\s*\{\s*display:\s*none/);
const missing = [{ ok: false, label: '価格を入力', shortLabel: '価格', target: 'price-input' },
  { ok: false, label: 'サイズを確認', shortLabel: 'サイズ', target: 'm-size' },
  { ok: true, label: '写真1枚' }, { ok: true, kind: 'neutral', label: '在庫選択は任意' }];
assert.equal(hooks.draftMissingSummary_(missing), 'あと2項目：価格・サイズ');
for (const id of ['listing-action-bar', 'main-screen', 'description-panel', 'result-section', 'generate-btn', 'draft-btn', 'generate-note', 'listing-missing-link', 'listing-action-hint']) node(id);
vm.runInContext('lastAiData = null; updateListingWorkflow_()', ctx);
assert.equal(nodes.get('generate-btn').hidden, false); assert.equal(nodes.get('draft-btn').hidden, true);
assert.equal(progress[0].attrs['aria-current'], 'step');
assert.equal(progress[1].disabled, true);
ctx.testItems = missing;
vm.runInContext('lastAiData = {}; listingValidation = { ok: false, items: testItems }; updateListingWorkflow_()', ctx);
assert.equal(nodes.get('generate-btn').hidden, true); assert.equal(nodes.get('draft-btn').hidden, false);
assert.equal(nodes.get('draft-btn').textContent,'メルカリに保存');
assert.equal(nodes.get('listing-missing-link').dataset.listingTarget, 'price-input');
assert.equal(progress[1].attrs['aria-current'], 'step');
assert.equal(progress[1].disabled, false);
assert.equal(progress[1].dataset.listingTarget, 'title-text');
assert.equal(progress[0].classList.contains('complete'), true);
vm.runInContext('listingValidation.items = [testItems[1]]; updateListingWorkflow_()', ctx);
assert.equal(progress[1].dataset.listingTarget, 'title-text');
assert.equal(nodes.get('listing-missing-link').dataset.listingTarget,'m-size');
vm.runInContext('listingValidation.items = testItems; updateListingWorkflow_()', ctx);
assert.equal(nodes.get('listing-missing-link').textContent,'あと2項目：価格・サイズ');
vm.runInContext('listingValidation.items = [testItems[0]]; updateListingWorkflow_()', ctx);
assert.equal(nodes.get('listing-missing-link').textContent,'販売価格を入力する →');
assert.equal(nodes.get('listing-missing-link').dataset.listingTarget,'price-input');
vm.runInContext('listingValidation = { ok: true, items: [] }; updateListingWorkflow_()', ctx);
assert.equal(progress[1].attrs['aria-current'], 'step');
assert.equal(progress[1].classList.contains('complete'), false);
assert.equal(progress[1].dataset.listingTarget, 'title-text');
assert.equal(nodes.get('draft-btn').disabled, false);
assert.equal(nodes.get('listing-missing-link').hidden,true);
assert.doesNotMatch(nodes.get('listing-action-hint').textContent, /保存済み|保存が完了/);
vm.runInContext('descriptionGenerationInProgress = true; updateListingWorkflow_()', ctx);
assert.equal(nodes.get('draft-btn').hidden, true); assert.equal(nodes.get('draft-btn').disabled, true);
assert.ok(progress.every(n => n.disabled));
vm.runInContext('descriptionGenerationInProgress = false; draftSaveInProgress = true; updateListingWorkflow_()', ctx);
assert.equal(nodes.get('draft-btn').disabled, true); assert.match(nodes.get('draft-btn').textContent, /保存中/);
vm.runInContext('draftSaveInProgress = false', ctx);
nodes.get('description-panel').hidden = true; hooks.updateListingWorkflow_();
assert.equal(nodes.get('listing-action-bar').hidden, true);
nodes.get('description-panel').hidden = false;

const outer = node('outer', { tagName: 'DETAILS', open: false });
const inner = node('inner', { tagName: 'DETAILS', open: false, parentElement: outer });
const field = node('price-input', { tagName: 'INPUT', parentElement: inner, matches: () => true });
assert.equal(hooks.focusListingTarget_('price-input'), true);
assert.equal(outer.open, true); assert.equal(inner.open, true); assert.equal(field.focused, true); assert.equal(field.scrolled, true);
assert.equal(hooks.focusListingTarget_('missing-field'), false);
const heading = node('settings-heading', { tagName: 'H3' });
node('mercari-settings',{querySelector:selector=>selector.includes('.mercari-settings-title') ? heading : field});
assert.equal(hooks.focusListingTarget_('mercari-settings'),true);
assert.equal(document.activeElement,heading);
assert.equal(heading.attrs.tabindex,'-1');
assert.equal(heading.scrolled,true);
field.focus();
ctx.matchMedia = () => ({ matches: true }); hooks.updateListingKeyboard_();
assert.equal(nodes.get('listing-action-bar').classList.contains('keyboard-open'), true);
document.activeElement = null; hooks.updateListingKeyboard_();
assert.equal(nodes.get('listing-action-bar').classList.contains('keyboard-open'), false);


// The soft keyboard can still occupy the bottom after the field loses focus.
{
  const bar = nodes.get('listing-action-bar'), panel = nodes.get('description-panel');
  const waiting = new Map(), values = {};
  let seq = 0, observer;
  ctx.setTimeout = (fn, delay) => { waiting.set(++seq, {fn, delay}); return seq; };
  ctx.clearTimeout = id => waiting.delete(id);
  ctx.visualViewport = {height:454, scale:1};
  ctx.innerHeight = 844;
  ctx.ResizeObserver = class { constructor(cb) { observer=cb; } observe(target) {assert.equal(target,bar);} };
  ctx.addEventListener = () => {};
  panel.style = {setProperty:(key,value)=>{values[key]=value;}};
  panel.clientWidth=338;
  bar.offsetHeight=132;
  ctx.observeListingActions_();
  assert.equal(values['--listing-action-height'],'132px');
  assert.equal(values['--listing-action-width'],'338px');
  function dismiss() {
    field.focus();
    hooks.updateListingKeyboard_();
    bar.offsetHeight=0; observer();
    assert.equal(values['--listing-action-height'],'132px');
    document.activeElement=null;
    ctx.restoreListingActions_();
    for(const [id,job] of waiting) if(!job.delay){waiting.delete(id);job.fn();}
    assert.ok(bar.classList.contains('keyboard-open'));
  }
  dismiss();
  ctx.visualViewport.height=844;
  hooks.updateListingKeyboard_();
  assert.ok(!bar.classList.contains('keyboard-open'));
  assert.equal(waiting.size,0);
  ctx.visualViewport.height=454;
  dismiss();
  for(const {fn} of waiting.values()) fn();
  assert.ok(!bar.classList.contains('keyboard-open'), 'recover even when the final resize is missed');
  bar.offsetHeight=79; panel.clientWidth=375; observer();
  assert.equal(values['--listing-action-height'],'79px');
  assert.equal(values['--listing-action-width'],'375px');
  ctx.setTimeout = nativeTimeout;
  ctx.clearTimeout = clearTimeout;
  delete ctx.visualViewport;
}

// The visible fixed status always wins over a generic ready-to-save hint.
node('draft-status', { hidden: false, textContent: 'メルカリに保存しました。' });
vm.runInContext('listingValidation = { ok: true, items: [] }; updateListingWorkflow_()', ctx);
assert.equal(nodes.get('listing-action-hint').hidden, true);

// Validate actual field boundaries and photo counts, with ancillary inventory/freshness
// lookups isolated (their safety contracts have separate regression suites).
for (const [id, value] of [['title-text', 'サンプル'], ['result-text', 'サンプルの説明'], ['m-condition', '目立った傷や汚れなし'], ['m-category', 'men_shirt'], ['m-brand', ''], ['m-size', '']]) node(id, { value });
node('mercari-settings');
vm.runInContext(`
  updateInventoryLinkNote_ = () => ({ empty: true, valid: true });
  isGeneratedResultCurrent_ = () => true;
  missingTitleWordsInDescription_ = () => [];
  uploadedImages = [{}];
`, ctx);
nodes.get('price-input').value = '';
let validation = vm.runInContext('updateDraftChecklist()', ctx);
assert.deepEqual([...validation.items.filter(i => !i.ok).map(i => i.shortLabel)], ['価格', 'サイズ']);
nodes.get('m-size').value = 'M';
for (const price of ['299', '300.5', '10000000']) {
  nodes.get('price-input').value = price;
  assert.equal(vm.runInContext('updateDraftChecklist().ok', ctx), false);
}
for (const price of ['300', '9999999']) {
  nodes.get('price-input').value = price;
  assert.equal(vm.runInContext('updateDraftChecklist().ok', ctx), true);
}
vm.runInContext('uploadedImages = Array.from({ length: 21 }, () => ({}))', ctx);
validation = vm.runInContext('updateDraftChecklist()', ctx);
assert.equal(validation.ok, false);
assert.equal(validation.items.find(i => !i.ok).target, 'photo-preview');
const note = node('photo-limit-note');
const pill = node('photo-count-pill');
const upload = node('photo-input-label');
const choice = node('choice', { matches: () => true });
node('photo-preview', {parentElement: outer});
const panel = node('prep-photo-choice', {querySelector: () => choice});
document.querySelector = selector => selector === 'label[for="photo-input"]' ? upload : null;
outer.open=false;
ctx.updatePhotoSummary();
assert.equal(note.hidden, false);
assert.equal(pill.classList.contains('over-limit'), true);
assert.ok(hooks.focusListingTarget_('photo-preview'));
assert.ok(outer.open && choice.scrolled && document.activeElement===choice);
vm.runInContext('uploadedImages[0].skipDraft=true; updatePhotoSummary()', ctx);
assert.equal(note.hidden,true);
assert.equal(pill.classList.contains('over-limit'), false);
assert.equal(pill.textContent,'21枚');
assert.ok(vm.runInContext('updateDraftChecklist().ok',ctx));
vm.runInContext('uploadedImages.forEach(p=>p.skipDraft=true); updatePhotoSummary()',ctx);
assert.match(note.textContent,/1枚以上/);
assert.equal(vm.runInContext('updateDraftChecklist().ok',ctx),false);
panel.hidden=true;
vm.runInContext('uploadedImages=[]; updatePhotoSummary()',ctx);
assert.ok(note.hidden && hooks.focusListingTarget_('photo-preview') && document.activeElement===upload);

const html = fs.readFileSync('index.html', 'utf8');
const styles = fs.readFileSync('styles.css','utf8');
const actionRules=[...styles.matchAll(/(?:^|\n)[ \t]*[.#]listing-action-bar\s*\{([^}]*)\}/g)].map(m=>m[1]).join('\n');
assert.match(actionRules,/position:\s*fixed;/);
assert.match(actionRules,/bottom:\s*0;/);
assert.doesNotMatch(actionRules,/position:\s*(?:sticky|absolute|relative|static)/);
assert.match(styles,/#description-panel\s*\{[^}]*padding-bottom:\s*calc\(var\(--listing-action-height/);
assert.match(styles, /#title-text,\s*#result-text\s*\{\s*font-size:\s*16px/);
// A mobile keyboard may pan the page after the tap. Correct only a hidden
// field during opening, never a user's scroll, selection or conversion.
{
  const title = nodes.get('title-text'), viewport = new EventTarget(), doc = new EventTarget();
  node('title-character-count');
  let y = 145, frame, height = '80px';
  title.value = '編集中';
  title.clientWidth = 310;
  title.clientHeight = title.scrollHeight = 76;
  title.selectionStart = 1;
  title.style = {set height(h) { assert.notEqual(h, 'auto'); height = h; }};
  title.getBoundingClientRect = () => ({top:y, height:80, bottom:y+80});
  const events = new EventTarget();
  title.addEventListener = events.addEventListener.bind(events);
  document.addEventListener = doc.addEventListener.bind(doc);
  document.querySelector = () => ({getBoundingClientRect:()=>({bottom:64})});
  Object.assign(viewport, {height:400, scale:1, offsetTop:15});
  Object.assign(ctx, {AbortController, visualViewport:viewport,
    requestAnimationFrame:cb=>{ frame=cb; return 1; }, cancelAnimationFrame:()=>{frame=null;},
    scrollBy:opt=>{ assert.equal(opt.behavior,'instant'); y-=opt.top; }});
  function flush() { const cb=frame; frame=null; cb?.(); }
  title.focus();
  ctx.keepTitleVisibleOnFocus_({target:title});
  flush();
  assert.equal(y,145);
  hooks.updateTitleFieldDisplay_();
  assert.equal(height,'80px');
  title.scrollHeight = 100;
  hooks.updateTitleFieldDisplay_();
  assert.equal(height,'104px');
  y = -780;
  viewport.dispatchEvent(new Event('scroll')); flush();
  assert.ok(y >= 64 && y+80 <= 415);
  y = 500;
  viewport.dispatchEvent(new Event('resize')); flush();
  assert.ok(y >= 64 && y+80 <= 415);
  assert.equal(title.value,'編集中');
  assert.equal(title.selectionStart,1);
  y = -300;
  viewport.dispatchEvent(new Event('resize'));
  doc.dispatchEvent(new Event('touchmove')); flush();
  assert.equal(y,-300);
  ctx.keepTitleVisibleOnFocus_({target:title});
  events.dispatchEvent(new Event('blur')); flush();
  assert.equal(y,-300);
}
// iOS looks at the field before focus. A focus-only rule cannot fix a
// small search input or a more specific rule on the photo selector.
assert.match(styles, /input\[type="search"\]\s*\{[^}]*font-size:\s*16px/);
assert.match(styles, /select,\s*textarea\s*\{[^}]*font-size:\s*16px/);
for (const [,selectors,body] of styles.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  if (!/(?:^|[\s,>])(?:input|select|textarea|#photo-text-photo-select|#inventory-search-input)(?:\[type="(?:text|password|number|url|search)"\]|\.streaming|:focus)?\s*(?:,|$)/.test(selectors)) continue;
  const size = body.match(/\bfont-size:\s*([\d.]+)px/);
  if (size) assert.ok(Number(size[1]) >= 16, 'Small input may cause focus zoom: '+selectors.trim());
}
assert.doesNotMatch(html, /<meta name="viewport"[^>]*(maximum-scale|user-scalable=no)/);
assert.equal((html.match(/id="draft-btn"/g) || []).length, 1);
assert.equal((html.match(/id="generate-btn"/g) || []).length, 1);
assert.match(html, /id="listing-action-bar"[\s\S]*id="draft-status"[\s\S]*id="draft-btn"/);
assert.match(html, /<details class="listing-style-box">/);
assert.doesNotMatch(html, /__fixture|fixture-init/);
assert.match(fs.readFileSync('.gitignore', 'utf8'), /^tests\/ui\/$/m);
console.log('PASS UI workflow: missing fields without details panel, focused navigation, generation/draft locks, keyboard');
