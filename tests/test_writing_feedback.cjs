const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync(require.resolve('../app.js'), 'utf8');
const ctx = vm.createContext({});
vm.runInContext(code.slice(code.indexOf('function writingIntro_('),code.indexOf('function currentDraftPayload_(')), ctx);
const body = 'ご覧いただきありがとうございます✨\n\n背もたれに丸みがあります。\n\n【商品名】椅子\n\n【状態】\n小傷があります。';
const item = {product_gender:'other', category:'other', writingBaseline:ctx.writingIntro_(body)};
assert.equal(item.writingBaseline,'背もたれに丸みがあります。');
const edited = body.replace('丸みがあります','丸みのある椅子です');
assert.equal(ctx.draftWritingEdit_(item, edited), null);
item.description = edited;
ctx.noteWritingEdit_(item);
assert.deepEqual({...ctx.draftWritingEdit_(JSON.parse(JSON.stringify(item)),edited)},
                 {before:item.writingBaseline,audience:'other',category:'other'});
assert.equal(ctx.draftWritingEdit_(item, body),null);
assert.equal(ctx.draftWritingEdit_({...item,modelEdited:true}, edited),null);
item.description=body.replace('小傷','汚れ');
ctx.noteWritingEdit_(item);
assert.equal(ctx.draftWritingEdit_(item,item.description),null);
assert.equal(ctx.writingIntro_('割引の例\n\n'+body),item.writingBaseline);
assert.equal(ctx.writingIntro_('自由記入のみ'), '');
assert.equal(ctx.writingIntro_(body.replace('背もたれ','長'.repeat(510))), '');
assert.ok(code.includes('writingBaseline: writingIntro_(description)') && code.includes('noteWritingEdit_(lastAiData)'));
assert.ok(code.includes("estimatePhotoPayloadBytes_(extra, 'photos') <= MAX_DRAFT_PAYLOAD_BYTES"));
console.log('PASS corrected wording only, restored form, unchanged body, bound and receipt');

// Exercise both upload formats. The normal save flow prebuilds an upload
// before startDraftJob_, so it must use the same builder as fallback saves.
const prep=fs.readFileSync(require.resolve('../prep-flow.js'),'utf8');
assert.ok(prep.includes('const writingEdit=draftWritingEdit_(lastAiData,payload.description)'));
assert.ok(prep.includes('buildDraftUpload_(url,payload,writingEdit)'));
assert.ok(code.includes('options.upload || buildDraftUpload_(tunnelUrl, payload, options.writingEdit)'));
const t=vm.createContext({__MERCARI_TEST__:true,console,Blob,FormData,TextEncoder,atob,URL,localStorage:{getItem:()=>null}});
t.window=t;
vm.runInContext(fs.readFileSync(require.resolve('../catalog-data.js'),'utf8')+'\n'+code,t);
const url='https://example.invalid',hint={before:'座面は丸みのある形状です。',audience:'other',category:'other'};
const base={description:edited,photos:[{mediaType:'image/jpeg',base64:'AQID'}]};
const hash=t.draftPayloadFingerprint_(base);
const encoded=t.buildDraftUpload_(url,base,hint);
assert.deepEqual(JSON.parse(encoded.body).writingEdit,hint);
assert.ok(!JSON.parse(t.buildDraftUpload_(url,base,null).body).writingEdit);
vm.runInContext('multipartListingUrl="https://example.invalid"',t);
const multipart=t.buildDraftUpload_(url,base,hint);
assert.deepEqual(JSON.parse(multipart.body.get('metadata')).writingEdit,hint);
assert.equal(multipart.body.get('photo_0').size,3);
assert.equal(t.draftPayloadFingerprint_(base),hash);
assert.ok(!Object.hasOwn(base,'writingEdit'));
console.log('PASS prebuilt submit and fallback share one draft upload without changing receipt');
