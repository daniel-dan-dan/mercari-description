'use strict';

const assert = require('node:assert/strict');
const {audit} = require('../phone-photos.js');
assert.equal(globalThis.MercariPhonePhotos.audit, audit);

// 架空のJPEGヘッダーと展開後の明暗パターンだけでテストする。
const fixtures = new Map();
function photo(shade, width = 1080, height = 1080) {
  const bytes = Buffer.alloc(128, fixtures.size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8]);
  bytes.writeUInt16BE(height, 13);
  bytes.writeUInt16BE(width, 15);
  bytes.set([0xff, 0xd9], 126);
  const url = 'data:image/jpeg;base64,' + bytes.toString('base64');
  fixtures.set(url, {width, height, shade});
  return url;
}

let active = 0, maxActive = 0;
const loads = [], canvases = [];
globalThis.Image = class {
  set src(url) {
    loads.push(url);
    maxActive = Math.max(maxActive, ++active);
    const {width, height, shade} = fixtures.get(url);
    Object.assign(this, {naturalWidth: width, naturalHeight: height, shade});
    if (shade === 'wait') return;
    setImmediate(() => {
      if (shade === 'broken') this.onerror?.();
      else this.onload?.();
    });
  }
  removeAttribute(key) {
    assert.equal(key, 'src');
    active--;
  }
};
globalThis.document = {
  createElement(tag) {
    assert.equal(tag, 'canvas');
    const canvas = {
      getContext() {
        return {
          drawImage(image) { this.shade = image.shade; },
          getImageData(left, top, w, h) {
            assert.ok(w <= 320 && h <= 320);
            const data = new Uint8ClampedArray(w * h * 4);
            for (let i = 0; i < w * h; i++) {
              const value = this.shade((i % w) / w, Math.floor(i / w) / h);
              data.fill(value, 4 * i, 4 * i + 3);
              data[4 * i + 3] = 255;
            }
            return {data};
          },
        };
      },
    };
    canvases.push(canvas);
    return canvas;
  },
};

(async () => {
  const dark = photo(() => 0);
  const bright = photo(() => 255);
  const centered = (x, y) => x > .25 && x < .75 && y > .2 && y < .8 ? 70 : 220;
  const good = photo(centered);
  const near = photo((x, y) => centered(x, y) + 1);
  const input = Object.freeze([dark, good, good, near, bright, photo(() => 254), photo(centered, 720, 1080)]);
  const progress = [];
  const report = await audit(input, {onProgress: (done, total) => progress.push([done, total])});
  assert.deepEqual(progress, input.map((_, i) => [i + 1, input.length]));
  assert.equal(report.写真枚数, input.length);
  assert.equal(report['1枚目の候補'], 2);
  assert.match(report.並びの提案, /2枚目.*重複/);
  assert.deepEqual(report.重複候補, [
    {比較する写真: '2枚目と3枚目', 理由: '同一ファイル'},
    {比較する写真: '2枚目と4枚目', 理由: '縮小時の色と配置が酷似'},
  ]);
  assert.deepEqual(report.未確認の写真番号, []);
  const rows = report.写真ごとの確認;
  assert.equal(rows[0].明るさ, '暗め');
  assert.match(rows[0].左上の文字入れ, /白い縁取り/);
  assert.equal(rows[0].輪郭, '濃淡が少なく判定困難');
  assert.equal(rows[1].輪郭, '濃淡の境界あり');
  assert.equal(rows[1].構図の目安, '外周と異なる色は中央寄り');
  assert.match(rows[1].左上の文字入れ, /明暗差/);
  assert.equal(rows[4].明るさ, '明るめ');
  assert.match(rows[4].左上の文字入れ, /濃い縁取り/);
  assert.equal(rows[6].解像度, '720×1080');
  assert.doesNotMatch(JSON.stringify(report), /base64|data:image/);

  const issues = await audit([
    photo(x => 40 + x * 180),
    photo((x, y) => x > .36 && x < .64 && y > .36 && y < .64 ? 60 : 200),
    photo((x, y) => x > .1 && x < .42 && y > .2 && y < .8 ? 60 : 200),
    photo((x, y) => x > .32 && x < .68 && y < .75 ? 60 : 200),
    photo(centered, 319, 320),
  ]);
  const flagged = issues.写真ごとの確認;
  assert.equal(flagged[0].輪郭, '弱め');
  assert.match(flagged[1].構図の目安, /小さい/);
  assert.match(flagged[2].構図の目安, /片側/);
  assert.match(flagged[3].構図の目安, /端まで到達/);
  assert.match(flagged[4].確認点[0], /短辺/);
  assert.equal(issues['1枚目の候補'], null);

  for (const bad of [[], Array(31).fill(good), '']) await assert.rejects(audit(bad), /1〜30/);
  const count = loads.length;
  const broken = photo('broken');
  const partial = await audit([
    'https://example.invalid/image.jpg', photo(centered, 4097), good, photo(centered, 10), broken,
    near.slice(0, -8) + 'AAAAAAAA', near.replace('image/jpeg', 'image/png'), good,
  ]);
  assert.deepEqual(loads.slice(count), [good, broken, good]);
  assert.deepEqual(partial.未確認の写真番号, [1, 2, 4, 5, 6, 7]);
  assert.equal(partial['1枚目の候補'], null);
  assert.match(partial.並びの提案, /保留/);
  assert.equal(partial.重複候補[0].比較する写真, '3枚目と8枚目');
  assert.doesNotMatch(JSON.stringify(partial), /https|base64|data:image/);

  const abort = new AbortController();
  const waiting = photo('wait');
  const request = audit([waiting, good], {signal: abort.signal});
  abort.abort();
  await assert.rejects(request, {name: 'AbortError'});
  await assert.rejects(audit([good], {signal: abort.signal}), {name: 'AbortError'});
  assert.equal(loads.at(-1), waiting);
  const timeout = globalThis.setTimeout;
  try {
    globalThis.setTimeout = callback => timeout(callback, 1);
    assert.deepEqual((await audit([waiting])).未確認の写真番号, [1]);
  } finally {
    globalThis.setTimeout = timeout;
  }
  const many = await audit(Array(30).fill(good));
  assert.equal(many['1枚目の候補'], 1);
  assert.equal(many.重複候補.length, 29);
  assert.equal(active, 0);
  assert.equal(maxActive, 1);
  assert.ok(canvases.every(canvas => !canvas.width && !canvas.height));
  console.log('PASS mobile photo checks, duplicates, framing, read failures, cancellation, sequential cleanup');
})().catch(error => { console.error(error); process.exitCode = 1; });
