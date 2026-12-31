const CACHE_PREFIX = 'mercari-description-';
const CACHE_NAME = 'mercari-description-v20261231f';
const ASSETS = [
  './',
  './index.html',
  './pair.html',
  './styles.css?v=20261231f',
  './public-config.js?v=20261231f',
  './catalog-data.js?v=20261231f',
  './photo-adjust.js?v=20261231f',
  './photo-text.js?v=20261231f',
  './photo-text-editor.js?v=20261231f',
  './background-engine.js?v=20261231f',
  './background-scene.js?v=20261231f',
  './background-editor.js?v=20261231f',
  './background-worker.js?v=20261231f',
  './assets/scenes/kids.jpg?v=20261231f',
  './assets/scenes/terrace.jpg?v=20261231f',
  './assets/scenes/room.jpg?v=20261231f',
  './models/u2netp.onnx',
  './models/LICENSE',
  './vendor/onnxruntime/ort.wasm.min.js',
  './vendor/onnxruntime/ort-wasm-simd-threaded.mjs',
  './vendor/onnxruntime/ort-wasm-simd-threaded.wasm',
  './vendor/onnxruntime/LICENSE',
  './relist.css?v=20261231f',
  './relist.js?v=20261231f',
  './prep.css?v=20261231f',
  './prep-cover.css?v=20261231f',
  './prep-voice.js?v=20261231f',
  './photo-match.js?v=20261231f',
  './prep-cover.js?v=20261231f',
  './prep-flow.js?v=20261231f',
  './app.js?v=20261231f',
  './inventory-hub.js?v=20261231f',
  './review.js?v=20261231f',
  './phone-photos.js?v=20261231f',
  './phone-assist.js?v=20261231f',
  './bootstrap.js?v=20261231f',
  './pair.js?v=20261231f',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './vendor/lucide/lucide.min.js?v=1.24.0',
  './vendor/lucide/LICENSE',
];

function validAssetResponse_(asset, response) {
  if (!response || !response.ok || response.type === 'opaque') return false;
  if (response.url && new URL(response.url).origin !== self.location.origin) return false;
  const path = new URL(asset, self.location.href).pathname;
  const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (/\.(?:js|mjs)$/.test(path)) return ['text/javascript', 'application/javascript'].includes(mime);
  if (/\.wasm$/.test(path)) return ['application/wasm', 'application/octet-stream'].includes(mime);
  if (/\.onnx$/.test(path)) return mime === 'application/octet-stream';
  if (/\.css$/.test(path)) return mime === 'text/css';
  if (/\.jpg$/.test(path)) return mime === 'image/jpeg';
  if (/\.png$/.test(path)) return mime === 'image/png';
  if (/\.json$/.test(path)) return ['application/json', 'application/manifest+json'].includes(mime);
  if (/\/LICENSE$/.test(path)) return ['text/plain', 'application/octet-stream'].includes(mime);
  return mime === 'text/html';
}

async function releaseCacheComplete_() {
  const cache = await caches.open(CACHE_NAME);
  const entries = await Promise.all(ASSETS.map(asset => cache.match(asset)));
  return entries.every((entry, index) => validAssetResponse_(ASSETS[index], entry));
}

// Only these large, unversioned runtime files can be reused, and only
// after checking every byte against this release. App code always refreshes.
const RUNTIME_DIGESTS = new Map([
  ['./models/u2netp.onnx', '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'],
  ['./vendor/onnxruntime/ort-wasm-simd-threaded.wasm', '3398c10d07d229bd91b364548e130e0e51a8e5704b88c7c083ebbeb78842dee2'],
]);

async function previousRuntime_(asset) {
  const expected = RUNTIME_DIGESTS.get(asset);
  if (!expected || !globalThis.crypto?.subtle || typeof caches.match !== 'function') return null;
  try {
    const previous = (await caches.keys()).reverse().find(name =>
      name !== CACHE_NAME && name.startsWith(CACHE_PREFIX) && /^v[0-9]{8}[a-z]*$/.test(name.slice(CACHE_PREFIX.length)));
    if (!previous) return null;
    const saved = await caches.match(asset, { cacheName: previous });
    if (!validAssetResponse_(asset, saved)) return null;
    const digest = await crypto.subtle.digest('SHA-256', await saved.clone().arrayBuffer());
    const hex = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
    return hex === expected ? saved : null;
  } catch (_) {
    return null;
  }
}

async function installRelease_() {
  // Start with validated files; continue while every cache write succeeds;
  // finish only after read-back, or discard this incomplete new release.
  const responses = await Promise.all(ASSETS.map(async asset => {
    const response = await previousRuntime_(asset) || await fetch(asset, { cache: 'reload' });
    if (!validAssetResponse_(asset, response)) throw new Error(`invalid app asset: ${asset}`);
    return response;
  }));
  try {
    const cache = await caches.open(CACHE_NAME);
    for (let index = 0; index < ASSETS.length; index++) await cache.put(ASSETS[index], responses[index]);
    if (!await releaseCacheComplete_()) throw new Error('app cache verification failed');
  } catch (error) {
    await caches.delete(CACHE_NAME);
    throw error;
  }
}

self.addEventListener('install', event => {
  event.waitUntil(installRelease_());
  // Updates wait until all current app windows close; never interrupt active input.
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    if (!await releaseCacheComplete_()) throw new Error('incomplete app cache cannot activate');
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const knownAsset = ASSETS.find(asset => new URL(asset, self.location.href).href === event.request.url);
  const request = new Request(event.request, { cache: 'no-cache' });
  event.respondWith((async () => {
    // Keep the active release coherent while the next worker is waiting.
    // Reloading one file from a newer deployment must not mix two app versions.
    // Cache storage can be unavailable even with a working network connection.
    const cache = await caches.open(CACHE_NAME).catch(() => null);
    if (knownAsset && cache) {
      const saved = await cache.match(event.request).catch(() => null);
      if (validAssetResponse_(knownAsset, saved)) return saved;
    }
    return fetch(request).then(response => {
      if (knownAsset && !validAssetResponse_(knownAsset, response)) throw new Error('invalid app response; using saved release');
      if (knownAsset && cache) {
        event.waitUntil(cache.put(event.request, response.clone()).catch(() => {}));
      }
      return response;
    }).catch(async () => {
      const cached = cache && await cache.match(event.request).catch(() => null);
      if (cached && (!knownAsset || validAssetResponse_(knownAsset, cached))) return cached;
      if (cache && event.request.mode === 'navigate') {
        const index = await cache.match('./index.html').catch(() => null);
        if (validAssetResponse_('./index.html', index)) return index;
      }
      throw new Error('offline asset unavailable');
    });
  })());
});

// Report the code's release, not the registration URL (which older pages versioned).
self.addEventListener('message', event => {
  if (event.data?.type === 'GET_APP_VERSION') {
    event.ports?.[0]?.postMessage({ type: 'APP_VERSION', version: CACHE_NAME.slice(CACHE_PREFIX.length) });
  }
});
