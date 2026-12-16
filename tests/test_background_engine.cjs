'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const engine = require('../background-engine.js');
const { restoreConnectedFabric } = engine;
const n = 320 * 320;
function fixture(background = [250, 240, 230]) {
  const mask = new Uint8ClampedArray(n), pixels = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) pixels.set([...background, 255], i * 4);
  function rect(x1, y1, x2, y2, rgb, alpha) {
    for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) {
      const i = y * 320 + x; pixels.set([...rgb, 255], i * 4); mask[i] = alpha;
    }
  }
  rect(90, 100, 230, 280, [110, 105, 100], 255);
  rect(125, 30, 195, 60, [110, 105, 100], 255);
  // Model misses the whole fur band, splitting the cap from the jacket.
  rect(105, 60, 215, 102, [197, 167, 154], 2);
  return { mask, pixels, rect };
}
let f = fixture();
f.rect(20, 20, 27, 27, [197, 167, 154], 0);
const beforeMask = f.mask.slice(), beforePixels = f.pixels.slice();
let fixed = restoreConnectedFabric(f.mask, f.pixels);
for (const [x, y] of [[150, 60], [150, 80], [110, 85], [180, 98]]) assert.equal(fixed[y * 320 + x], 255, 'connected missing fabric restored');
assert.equal(fixed[20 * 320 + 20], 0, 'disconnected similarly coloured background stays removed');
assert.equal(fixed[80 * 320 + 60], 0, 'bright carpet stays removed');
for (let i = 0; i < n; i++) assert.ok(fixed[i] >= f.mask[i], 'never removes previously retained garment pixels');
assert.deepEqual(f.mask, beforeMask, 'input mask retained');
assert.deepEqual(f.pixels, beforePixels, 'original garment colours and pattern untouched');
for (const bg of [[70, 70, 70], [110, 130, 180], [250, 180, 140]]) {
  f = fixture(bg); assert.deepEqual(restoreConnectedFabric(f.mask, f.pixels), f.mask, 'uncertain/non-white background is not guessed');
}
f = fixture(); f.rect(105, 60, 215, 102, [249, 240, 232], 2);
assert.equal(restoreConnectedFabric(f.mask, f.pixels)[80 * 320 + 150], 2, 'fabric indistinguishable from background is not guessed');
f = fixture(); f.rect(12, 12, 308, 308, [150, 150, 150], 0); f.rect(130, 140, 190, 190, [90, 90, 90], 255);
assert.deepEqual(restoreConnectedFabric(f.mask, f.pixels), f.mask, 'broad shadow-like growth rejected');
assert.throws(() => restoreConnectedFabric(new Uint8Array(2), new Uint8Array(8)));
assert.deepEqual(restoreConnectedFabric(new Uint8ClampedArray(n), new Uint8ClampedArray(n * 4)), new Uint8ClampedArray(n));

const chair = fixture([240, 240, 240]);
chair.rect(0, 0, 320, 320, [240, 240, 240], 0);
for (const rect of [[66,21,255,100], [66,141,255,177], [69,21,88,288], [233,21,252,288]]) {
  chair.rect(...rect, [25, 25, 25], 255);
}
assert.deepEqual(engine.bounds(chair.mask), { left:66, top:21, right:254, bottom:287 });
assert.deepEqual(engine.bounds(Uint8Array.of(0, 128, 127, 0), 2, 2), { left:1, top:0, right:1, bottom:0 });
assert.throws(() => engine.bounds(new Uint8Array(n)), /空/);
assert.throws(() => engine.bounds(chair.mask, 5, 10), /サイズ/);
for (const bad of [new Float32Array(42), new Float32Array(n), new Float32Array(n).fill(NaN), new Float32Array(n).fill(1, 1)]) {
  assert.throws(() => engine.normalizedMask(bad));
}
const edited = chair.mask.slice();
engine.paintMask(edited, 0, 0, 6, 255);
assert.equal(edited[0], 255);
assert.equal(edited[319], 0);
engine.paintMask(edited, 0, 0, 6, 0);
engine.paintMask(edited, NaN, 0, 6, 255);
engine.paintMask(edited, 0, 0, 6, undefined);
assert.deepEqual(edited, chair.mask);
const floor = chair.pixels.slice();
for (let i = 260 * 320; i < n; i++) if (!chair.mask[i]) floor.set([150, 115, 95, 255], i * 4);
assert.deepEqual(restoreConnectedFabric(chair.mask, floor), chair.mask, 'light wall does not pull wood floor into chair legs');

for (const [file, sha256] of Object.entries({
  'models/u2netp.onnx': '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
  'vendor/onnxruntime/ort.wasm.min.js': 'faece07e84faa9001f5104bbe4e5c70861d06cb2376a0dea1fa0ad33a67adc81',
  'vendor/onnxruntime/ort-wasm-simd-threaded.mjs': 'e13f7f94fc51b4ca72b12faeb1ee95f4ace6dfbc8939bc718aabdc0a27c4299b',
  'vendor/onnxruntime/ort-wasm-simd-threaded.wasm': '3398c10d07d229bd91b364548e130e0e51a8e5704b88c7c083ebbeb78842dee2',
})) assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'), sha256, file);

// Exercise the deployed worker and model using local files only.
async function predict() {
  const ort = require('../vendor/onnxruntime/ort.wasm.min.js');
  const messages = [];
  const self = { location: { href: pathToFileURL('background-worker.js').href }, postMessage: data => messages.push(data) };
  const context = vm.createContext({
    self, URL, console, Float32Array,
    importScripts(file) { assert.equal(file, 'vendor/onnxruntime/ort.wasm.min.js'); },
    ort: {
      env: ort.env, Tensor: ort.Tensor,
      InferenceSession: { create(url, options) {
        assert.equal(url, pathToFileURL('models/u2netp.onnx').href);
        return ort.InferenceSession.create(fs.readFileSync(new URL(url)), options);
      } },
    },
  });
  vm.runInContext(fs.readFileSync('background-worker.js', 'utf8'), context);
  await self.onmessage({ data: { pixels: chair.pixels.buffer } });
  assert.equal(ort.env.wasm.wasmPaths, pathToFileURL('vendor/onnxruntime/').href);
  assert.match(messages[1].progress, /商品/);
  assert.equal(messages.at(-1).error, undefined);
  return messages.at(-1).mask;
}

(async () => {
  const prediction = await predict();
  let worker, timer, failSend = false;
  const context = vm.createContext({
    URL, DOMException, Uint8ClampedArray,
    document: {
      currentScript: { src: 'https://fixture.invalid/app/background-engine.js' },
      createElement() {
        return { getContext: () => ({ drawImage() {}, getImageData: () => ({ data: chair.pixels }) }) };
      },
    },
    Worker: class {
      constructor(url) { worker = this; this.url = url; this.terminations = 0; }
      postMessage({ pixels }) { assert.equal(pixels.byteLength, n * 4); if (failSend) throw Error('send'); }
      terminate() { this.terminations++; }
    },
    setTimeout(callback) { timer = callback; return callback; },
    clearTimeout(id) { assert.equal(timer, id); timer = undefined; },
  });
  vm.runInContext(fs.readFileSync('public-config.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('background-engine.js', 'utf8'), context);
  const { cutout } = context.MercariBackgroundEngine;
  await assert.rejects(cutout({}, null, AbortSignal.abort()), { name:'AbortError' });
  assert.equal(worker, undefined);
  const progress = [];
  const result = cutout({}, value => progress.push(value));
  assert.equal(worker.url, 'https://fixture.invalid/app/background-worker.js?v=' + context.MercariPublicConfig.version.slice(1));
  worker.onmessage({ data: { progress: '準備中' } });
  worker.onmessage({ data: { mask: prediction } });
  const mask = await result;
  assert.ok(mask instanceof Uint8ClampedArray && mask.length === n);
  assert.ok(mask[150 * 320 + 160] > 220 && mask[250 * 320 + 77] > 220, 'seat and leg retained');
  assert.ok(mask[15] < 32, 'background removed');
  assert.deepEqual(progress, ['準備中']);
  assert.equal(worker.terminations, 1);
  assert.equal(timer, undefined);
  for (const scenario of ['abort', 'timeout', 'load', 'decode', 'send', 'empty', 'failure']) {
    const controller = new AbortController();
    failSend = scenario === 'send';
    const work = cutout({}, null, controller.signal);
    if (scenario === 'abort') controller.abort();
    if (scenario === 'timeout') timer();
    if (scenario === 'load') worker.onerror();
    if (scenario === 'decode') worker.onmessageerror();
    if (scenario === 'empty') worker.onmessage({ data: {} });
    if (scenario === 'failure') worker.onmessage({ data: { error:'failure' } });
    await assert.rejects(work, scenario === 'abort' ? { name:'AbortError' } : /.+/);
    controller.abort();
    assert.equal(worker.terminations, 1, scenario);
    assert.equal(worker.onmessage, null);
    assert.equal(timer, undefined);
  }
  console.log('PASS local background detection, fabric repair, editable mask and worker cleanup');
})().catch(error => { console.error(error); process.exitCode = 1; });
