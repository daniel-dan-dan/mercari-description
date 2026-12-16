/* 出品用JPEGを端末内だけで点検。判定基準と表示項目は mercari_ops/photo_audit.py に合わせる。 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MercariPhonePhotos = api;
})(globalThis, function () {
  'use strict';

  const PREFIX = 'data:image/jpeg;base64,';
  const SIDE = 32;
  const validSize = (w, h) => Math.min(w, h) >= 16 && Math.max(w, h) <= 4096;

  // アプリが生成した JPEG のみ。巨大な展開を避け、全画像のバイナリを保持しない。
  function isListingImage(url) {
    if (typeof url !== 'string' || !url.startsWith(PREFIX)) return false;
    const length = url.length - PREFIX.length;
    if (length % 4 || length > 13981016) return false;
    const pad = url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0;
    const bytes = length / 4 * 3 - pad;
    if (bytes < 100 || bytes > 10 * 1024 * 1024 ||
        /[^A-Za-z0-9+/]/.test(url.slice(PREFIX.length, url.length - pad))) return false;
    const header = atob(url.slice(PREFIX.length, PREFIX.length + 131072));
    if (!header.startsWith('\xff\xd8\xff') || !atob(url.slice(-8)).endsWith('\xff\xd9')) return false;
    const read16 = offset => header.charCodeAt(offset) * 256 + header.charCodeAt(offset + 1);
    let pos = 2;
    while (pos + 8 < header.length && header.charCodeAt(pos) === 0xff) {
      while (header.charCodeAt(pos) === 0xff) pos++;
      const marker = header.charCodeAt(pos++);
      const size = read16(pos);
      if (size < 2 || marker === 0xda || marker === 0xd9) return false;
      // SOF0 / SOF1 / SOF2
      if (marker >= 0xc0 && marker <= 0xc2) {
        return size >= 8 && validSize(read16(pos + 5), read16(pos + 3));
      }
      pos += size;
    }
    return false;
  }

  function checkAbort(signal) {
    if (signal?.aborted) throw new DOMException('写真の確認を中止しました', 'AbortError');
  }

  function load(image, url, signal) {
    return new Promise((resolve, reject) => {
      function finish(ok) {
        clearTimeout(timeout);
        image.onload = image.onerror = null;
        signal?.removeEventListener('abort', fail);
        if (ok) resolve();
        else reject(new Error('写真を読み込めませんでした'));
      }
      const fail = () => finish(false);
      const timeout = setTimeout(fail, 5000);
      signal?.addEventListener('abort', fail, {once: true});
      image.onload = () => finish(true);
      image.onerror = fail;
      try { image.src = url; } catch { fail(); }
    });
  }

  async function preview(url, signal) {
    if (!isListingImage(url)) throw new Error('出品用JPEGを確認してください');
    const image = new Image();
    const canvas = document.createElement('canvas');
    try {
      await load(image, url, signal);
      checkAbort(signal);
      const width = image.naturalWidth, height = image.naturalHeight;
      if (!validSize(width, height)) throw new Error('写真の大きさを確認してください');
      const scale = Math.min(1, 320 / Math.max(width, height));
      const w = canvas.width = Math.max(1, Math.round(width * scale));
      const h = canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, w, h);
      return {width, height, w, h, pixels: ctx.getImageData(0, 0, w, h).data};
    } finally {
      image.removeAttribute('src');
      canvas.width = canvas.height = 0;
    }
  }

  function tones({pixels, w}, x, y, width, height) {
    const gray = new Uint8Array(width * height);
    let sum = 0, square = 0, dark = 0, bright = 0;
    for (let i = 0; i < gray.length; i++) {
      const offset = 4 * ((y + Math.floor(i / width)) * w + x + i % width);
      const value = Math.round(.299 * pixels[offset] + .587 * pixels[offset + 1] + .114 * pixels[offset + 2]);
      gray[i] = value;
      sum += value;
      square += value * value;
      if (value < 12) dark++;
      if (value >= 250) bright++;
    }
    const n = gray.length;
    const mean = sum / n;
    const spread = Math.sqrt(Math.max(0, square / n - mean * mean));
    return {gray, width, height, mean, spread, dark: dark / n, bright: bright / n};
  }

  // 標準偏差1.1pxのガウスぼかしとの差を中央の濃淡で正規化する。
  const kernel = Array.from({length: 7}, (_, i) => Math.exp(-((i - 3) ** 2) / (2 * 1.1 ** 2)));
  const weight = kernel.reduce((total, value) => total + value, 0);
  function detail({gray, width, height, spread}) {
    const horizontal = new Float32Array(gray.length);
    let square = 0;
    for (let i = 0; i < gray.length; i++) {
      const x = i % width;
      let sum = 0;
      for (let dx = -3; dx <= 3; dx++) {
        sum += kernel[dx + 3] * gray[i - x + Math.max(0, Math.min(width - 1, x + dx))];
      }
      horizontal[i] = sum / weight;
    }
    for (let i = 0; i < gray.length; i++) {
      const x = i % width, y = Math.floor(i / width);
      let sum = 0;
      for (let dy = -3; dy <= 3; dy++) {
        sum += kernel[dy + 3] * horizontal[x + width * Math.max(0, Math.min(height - 1, y + dy))];
      }
      square += (gray[i] - sum / weight) ** 2;
    }
    return Math.sqrt(square / gray.length) / Math.max(1, spread);
  }

  // 構図と類似判定用の32×32画素。次の写真まで持ち越すのはこの標本だけ。
  function sampleColors({pixels, w, h}) {
    const channels = [0, 1, 2].map(() => new Uint8Array(SIDE * SIDE));
    for (let index = 0; index < SIDE * SIDE; index++) {
      const x = index % SIDE, y = Math.floor(index / SIDE);
      const left = Math.floor(x * w / SIDE), top = Math.floor(y * h / SIDE);
      const right = Math.max(left + 1, Math.floor((x + 1) * w / SIDE));
      const bottom = Math.max(top + 1, Math.floor((y + 1) * h / SIDE));
      const totals = [0, 0, 0];
      for (let j = top; j < bottom; j++) {
        for (let i = left; i < right; i++) {
          const offset = 4 * (i + j * w);
          for (let k = 0; k < 3; k++) totals[k] += pixels[offset + k];
        }
      }
      const count = (right - left) * (bottom - top);
      for (let k = 0; k < 3; k++) channels[k][index] = Math.round(totals[k] / count);
    }
    return channels;
  }

  function edge(index) {
    return index < SIDE || index >= SIDE * (SIDE - 1) || index % SIDE === 0 || index % SIDE === SIDE - 1;
  }

  function layout(sample) {
    const n = SIDE * SIDE;
    const frame = Array.from({length: n}, (_, i) => i).filter(edge);
    const reference = sample.map(channel => {
      const sorted = frame.map(i => channel[i]).sort((a, b) => a - b);
      const mid = sorted.length / 2;
      return (sorted[mid - 1] + sorted[mid]) / 2;
    });
    const distance = i => Math.max(...sample.map((channel, k) => Math.abs(channel[i] - reference[k])));
    if (frame.filter(i => distance(i) <= 25).length < frame.length * .88) {
      return ['外周に色の変化あり', '全体が収まっているか目視で確認'];
    }
    let count = 0, sx = 0, sy = 0, clipped = false;
    for (let i = 0; i < n; i++) {
      if (distance(i) < 38) continue;
      count++;
      sx += i % SIDE;
      sy += Math.floor(i / SIDE);
      if (edge(i)) clipped = true;
    }
    const bg = '外周はほぼ単色';
    if (count < n * .01) return [bg, '輪郭と背景の区別が困難'];
    if (count < n * .13) return [bg, '中央付近の写りが小さい可能性', '商品をもう少し大きく写せるか確認'];
    const mid = (SIDE - 1) / 2;
    if (Math.max(Math.abs(sx / count - mid), Math.abs(sy / count - mid)) > 5) {
      return [bg, '外周と異なる色が片側に集中', '左右・上下の余白を確認'];
    }
    if (clipped) return [bg, '外周と異なる色が端まで到達', '商品の端が切れていないか確認'];
    return [bg, '外周と異なる色は中央寄り'];
  }

  function measure(photo, number) {
    const {width, height, w, h} = photo;
    const x = Math.floor(w / 6), y = Math.floor(h / 6);
    const centre = tones(photo, x, y, w - 2 * x, h - 2 * y);
    const {mean, spread, dark, bright} = centre;
    const notes = [];
    if (Math.min(width, height) < 320) notes.push('短辺が320px未満。拡大時の見え方を確認');
    let exposure = '中間', focus = '濃淡の境界あり';
    if (mean < 46 || dark >= .45) {
      exposure = '暗め';
      notes.push('暗い部分の質感や傷が見えるか確認');
    } else if (mean > 230 || bright >= .55) {
      exposure = '明るめ';
      notes.push('白飛びで模様や輪郭が消えていないか確認');
    }
    if (spread < 14) {
      focus = '濃淡が少なく判定困難';
      notes.push('写真中央の細部が見えるか確認');
    } else if (detail(centre) < .035) {
      focus = '弱め';
      notes.push('ぼやけの可能性。拡大してピントを確認');
    }
    const corner = tones(photo, 0, 0, Math.max(1, Math.floor(w * 2 / 5)), Math.max(1, Math.floor(h / 4)));
    const lettering = corner.spread >= 35 ? '明暗差あり。縁取りや位置を確認' :
      corner.mean >= 150 ? '明るい部分には濃い文字か濃い縁取り' : '暗い部分には明るい文字か白い縁取り';
    const sample = sampleColors(photo);
    const [background, framing, advice] = layout(sample);
    if (advice) notes.push(advice);
    const row = {
      '番号': number, '解像度': width + '×' + height, '明るさ': exposure,
      '中央の平均輝度（0〜255）': Math.round(mean), '中央の白に近い割合': Math.round(bright * 100) + '%',
      '中央の黒に近い割合': Math.round(dark * 100) + '%', '輪郭': focus,
      '背景の目安': background, '構図の目安': framing, '左上の文字入れ': lettering, '確認点': notes,
    };
    return {row, signature: {number, ratio: width / height, sample}};
  }

  function duplicateOf({number, ratio, sample}, previous, urls) {
    const match = (prior, reason) => ({'比較する写真': prior.number + '枚目と' + number + '枚目', '理由': reason});
    const sameFile = previous.find(p => urls[p.number - 1] === urls[number - 1]);
    if (sameFile) return match(sameFile, '同一ファイル');
    const varied = sample.some(channel => {
      const mean = channel.reduce((sum, value) => sum + value, 0) / channel.length;
      return channel.reduce((sum, value) => sum + (value - mean) ** 2, 0) >= 12 ** 2 * channel.length;
    });
    if (!varied) return null;
    for (const prior of previous) {
      if (Math.abs(prior.ratio / ratio - 1) > .01) continue;
      const similar = sample.every((channel, k) => {
        let total = 0, square = 0;
        for (let i = 0; i < channel.length; i++) {
          const diff = Math.abs(channel[i] - prior.sample[k][i]);
          total += diff;
          square += diff * diff;
        }
        return total < 3 * channel.length && square < 25 * channel.length;
      });
      if (similar) return match(prior, '縮小時の色と配置が酷似');
    }
    return null;
  }

  // 1〜30枚で開始し、中止されない限り順番に1枚ずつ確認し、全件の点検または中止で終了する。
  async function audit(images, {signal, onProgress} = {}) {
    if (!Array.isArray(images) || images.length < 1 || images.length > 30) {
      throw new RangeError('写真は1〜30枚にしてください');
    }
    const urls = images.slice();
    const rows = [], previous = [], duplicates = [], failed = [];
    let cover = null;
    for (let number = 1; number <= urls.length; number++) {
      checkAbort(signal);
      let result;
      try {
        result = measure(await preview(urls[number - 1], signal), number);
      } catch {
        checkAbort(signal);
        failed.push(number);
        rows.push({'番号': number, '確認点': ['未確認。出品アプリの元写真を確認']});
      }
      if (result) {
        const {row, signature} = result;
        const duplicate = duplicateOf(signature, previous, urls);
        if (duplicate) duplicates.push(duplicate);
        else if (!cover && !row.確認点.length) cover = number;
        rows.push(row);
        previous.push(signature);
      }
      onProgress?.(number, urls.length);
    }
    checkAbort(signal);
    if (failed.length) cover = null;
    let instruction;
    if (failed.length) instruction = '読めない写真があります。並び順の提案を保留します。';
    else if (!cover) instruction = '写真ごとの確認点を見て、商品全体が分かる写真を先頭に選んでください。';
    else if (cover === 1) instruction = '現在の1枚目で商品全体が分かれば、そのまま使えます。';
    else instruction = cover + '枚目で商品全体が分かれば、1枚目と見比べてください。';
    if (duplicates.length) instruction += ' 重複候補は傷や角度の違いを確認してください。';
    return {
      '写真枚数': urls.length, '未確認の写真番号': failed, '1枚目の候補': cover,
      '並びの提案': instruction, '重複候補': duplicates, '写真ごとの確認': rows,
      '確認範囲': '縮小時の見え方の目安です。色の正しさ、実物の状態や文字の有無は目視で確認してください。',
    };
  }

  return {audit};
});
