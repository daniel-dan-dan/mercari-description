'use strict';

// The model predicts a mask only. Product pixels always come from the source photo.
(function (root) {
  const MODEL_EDGE = 320;
  const scriptUrl = root.document?.currentScript?.src || root.location?.href;
  function normalizedMask(data) {
    if (!data || data.length !== MODEL_EDGE * MODEL_EDGE) throw Error('切り抜き結果のサイズが不正です');
    let min = Infinity, max = -Infinity;
    for (const value of data) {
      if (!Number.isFinite(value)) throw Error('切り抜き結果を読み取れませんでした');
      min = Math.min(min, value); max = Math.max(max, value);
    }
    if (max - min < 0.001) throw Error('商品の輪郭を見つけられませんでした');
    const mask = Uint8ClampedArray.from(data, value => 255 * (value - min) / (max - min));
    let count = 0;
    for (const value of mask) if (value > 127) count++;
    if (count < mask.length * 0.01 || count > mask.length * 0.98) throw Error('商品の輪郭を確認できませんでした。別の写真をお試しください');
    return mask;
  }
  function restoreConnectedFabric(mask, pixels) {
    const n = MODEL_EDGE * MODEL_EDGE;
    if (mask.length !== n || pixels.length !== n * 4) throw Error('輪郭補正の写真サイズが不正です');
    // A neutral bright border is evidence of the user's white-carpet setup.
    // Other backgrounds retain the model result rather than guessing a fabric color.
    const luminance = new Float32Array(n), border = [];
    const visible = [0, 0, 0, 0], bright = [0, 0, 0, 0];
    let borderCount = 0, foregroundCount = 0;
    for (let y = 0; y < MODEL_EDGE; y++) for (let x = 0; x < MODEL_EDGE; x++) {
      const i = y * MODEL_EDGE + x, k = i * 4;
      const r = pixels[k], g = pixels[k + 1], b = pixels[k + 2];
      luminance[i] = r * 0.2126 + g * 0.7152 + b * 0.0722;
      if (mask[i] >= 128) foregroundCount++;
      if (x < 12 || x >= MODEL_EDGE - 12 || y < 12 || y >= MODEL_EDGE - 12) {
        borderCount++;
        if (mask[i] >= 32) continue;
        const neutral = Math.min(r, g, b) > 170 && Math.max(r, g, b) - Math.min(r, g, b) < 55;
        if (neutral) border.push(luminance[i]);
        // A light wall above a dark floor can pass the overall white-carpet test.
        // Require support on each visible edge so the floor cannot grow into feet or wheels.
        const side = y < 12 ? 0 : y >= MODEL_EDGE - 12 ? 1 : x < 12 ? 2 : 3;
        visible[side]++;
        if (neutral && luminance[i] >= 205) bright[side]++;
      }
    }
    if (border.length < borderCount * 0.6 || !foregroundCount ||
        visible.some((count, side) => count > MODEL_EDGE && bright[side] < count * 0.6)) return mask.slice();
    border.sort((a, b) => a - b);
    const backgroundLow = border[Math.floor(border.length * 0.1)];
    if (backgroundLow < 205) return mask.slice();
    const limit = backgroundLow - 14;
    const distance = new Uint8Array(n).fill(255), queue = new Int32Array(n);
    let head = 0, tail = 0;
    for (let i = 0; i < n; i++) if (mask[i] >= 160) { distance[i] = 0; queue[tail++] = i; }
    function neighbours(i, visit) {
      if (i % MODEL_EDGE) visit(i - 1);
      if (i % MODEL_EDGE < MODEL_EDGE - 1) visit(i + 1);
      if (i >= MODEL_EDGE) visit(i - MODEL_EDGE);
      if (i < n - MODEL_EDGE) visit(i + MODEL_EDGE);
    }
    // Bound reconstruction to a small neighbourhood of existing garment pixels.
    while (head < tail) {
      const i = queue[head++];
      if (distance[i] >= 32) continue;
      neighbours(i, j => { if (distance[j] === 255) { distance[j] = distance[i] + 1; queue[tail++] = j; } });
    }
    const result = mask.slice(), reached = new Uint8Array(n);
    head = 0; tail = 0;
    for (let i = 0; i < n; i++) if (mask[i] >= 128) { reached[i] = 1; queue[tail++] = i; }
    let added = 0;
    while (head < tail) {
      const i = queue[head++];
      neighbours(i, j => {
        if (reached[j] || distance[j] > 32 || luminance[j] >= limit) return;
        reached[j] = 1; queue[tail++] = j; result[j] = 255; added++;
      });
    }
    // Reject broad changes caused by a dark shadow or ambiguous background.
    if (added > n * 0.18 || added > foregroundCount * 0.45) return mask.slice();
    return result;
  }
  function bounds(mask, width = MODEL_EDGE, height = MODEL_EDGE) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || mask?.length !== width * height) throw Error('輪郭のサイズが不正です');
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (mask[y * width + x] < 128) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (right < left) throw Error('商品の輪郭が空です');
    return { left, top, right, bottom };
  }

  function samplePixels(image) {
    const sample = document.createElement('canvas');
    sample.width = sample.height = MODEL_EDGE;
    try {
      const ctx = sample.getContext('2d');
      if (!ctx) throw Error('写真を処理するための空き容量が不足しています');
      ctx.drawImage(image, 0, 0, MODEL_EDGE, MODEL_EDGE);
      return ctx.getImageData(0, 0, MODEL_EDGE, MODEL_EDGE).data;
    } finally {
      sample.width = sample.height = 0;
    }
  }

  function cutout(image, onProgress, signal) {
    return new Promise((resolve, reject) => {
      const cancelled = () => new DOMException('操作をキャンセルしました', 'AbortError');
      if (signal?.aborted) return reject(cancelled());
      const pixels = samplePixels(image);
      const url = new URL('background-worker.js', scriptUrl);
      const version = root.MercariPublicConfig?.version;
      if (!version) throw Error('アプリの版を確認できません。アプリを開き直してください');
      url.searchParams.set('v', version.slice(1));
      const worker = new Worker(url.href);
      let settled = false;
      function finish(error, value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate();
        if (error) reject(error);
        else resolve(value);
      }
      const abort = () => finish(cancelled());
      const timer = setTimeout(() => finish(Error('切り抜きが時間内に終わりませんでした。もう一度お試しください')), 120000);
      signal?.addEventListener('abort', abort, { once: true });
      worker.onerror = worker.onmessageerror = () => finish(Error('切り抜き機能を準備できませんでした。通信と空き容量を確認してください'));
      worker.onmessage = ({ data }) => {
        if (settled) return;
        try {
          if (data?.progress) { onProgress?.(data.progress); return; }
          if (data?.error) throw Error(data.error);
          const mask = normalizedMask(new Float32Array(data?.mask));
          finish(null, restoreConnectedFabric(mask, pixels));
        } catch (error) { finish(error); }
      };
      try {
        // Retain the 320px sample to repair edges without reading the source again.
        worker.postMessage({ pixels: pixels.buffer });
      } catch (error) { finish(error); }
    });
  }

  function paintMask(mask, x, y, radius, value) {
    if (mask?.length !== MODEL_EDGE * MODEL_EDGE || ![x, y, radius].every(Number.isFinite) || radius <= 0) return;
    if (value !== 0 && value !== 255) return;
    for (let py = Math.max(0, Math.floor(y - radius)); py <= Math.min(MODEL_EDGE - 1, Math.ceil(y + radius)); py++) {
      for (let px = Math.max(0, Math.floor(x - radius)); px <= Math.min(MODEL_EDGE - 1, Math.ceil(x + radius)); px++) {
        if ((px - x) ** 2 + (py - y) ** 2 <= radius ** 2) mask[py * MODEL_EDGE + px] = value;
      }
    }
  }

  // A single tap can clear a continuous patch between spokes or legs. Compare
  // each pixel to the seed as well as its neighbour to avoid leaking over edges.
  function clearPatch(mask, pixels, x, y) {
    const side = MODEL_EDGE, n = side * side;
    x = Math.floor(x); y = Math.floor(y);
    if (mask.length !== n || pixels.length !== n*4 || !(x>=0 && y>=0 && x<side && y<side)) return false;
    const seed = y*side+x;
    if (mask[seed] < 32) return false;
    let foreground = 0;
    for (const opacity of mask) if (opacity >= 128) foreground++;
    // A wheel gap or a small patch must not clear a large part of the product.
    const limit = Math.min(n * .052, foreground * .18);
    const seen = new Uint8Array(n), queue = new Int32Array(n);
    let head = 0, tail = 1;
    queue[0] = seed; seen[seed] = 1;
    function visit(i,j) {
      if (seen[j] || mask[j] < 32) return;
      for (let c=0; c<3; c++) {
        const value = pixels[4*j+c];
        if (Math.abs(value-pixels[4*seed+c])>30 || Math.abs(value-pixels[4*i+c])>15) return;
      }
      seen[j] = 1;
      queue[tail++] = j;
    }
    while (head < tail) {
      if (tail > limit) return false;
      const i = queue[head++];
      if (i%side) visit(i,i-1);
      if (i%side < side-1) visit(i,i+1);
      if (i>=side) visit(i,i-side);
      if (i<n-side) visit(i,i+side);
    }
    for (let i=0; i<tail; i++) mask[queue[i]] = 0;
    return true;
  }

  const api = { clearPatch, normalizedMask, restoreConnectedFabric, bounds, cutout, paintMask };
  root.MercariBackgroundEngine = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
