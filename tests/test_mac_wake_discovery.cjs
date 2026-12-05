'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const gas = 'https://script.google.com/macros/s/fixture/exec';
const stale = 'https://stale.trycloudflare.com';
const ready = 'https://ready.trycloudflare.com';
const source = ['catalog-data.js', 'app.js'].map(f => fs.readFileSync(f, 'utf8')).join('\n');

function harness() {
  const storage = new Map([['mercari_device_auth_v1', 'fixture'], ['gasUrl', gas]]);
  const ctx = {
    URL, Response, Headers, AbortController, console, setTimeout, clearTimeout,
    location: { href: 'https://example.org/' },
    MercariPublicConfig: { gasUrl: gas }, __MERCARI_TEST__: true,
    localStorage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v),
      removeItem: k => storage.delete(k),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return ctx;
}

async function discover(addresses, ping) {
  const ctx = harness();
  const calls = [];
  ctx.setTimeout = fn => setTimeout(fn, 0);
  ctx.transport = async (url, options) => {
    calls.push(url);
    if (url === gas) {
      assert.equal(JSON.parse(options.body).action, 'getTunnelUrl');
      assert.ok(addresses.length, 'unexpected directory request');
      return Response.json(addresses.shift());
    }
    assert.equal(new URL(url).pathname, '/ping');
    return ping(url);
  };
  vm.runInContext('fetchWithTimeout = transport', ctx);
  return { calls, result: ctx.MercariAppTestHooks.getMercariServiceUrl() };
}

const directory = url => ({ success: true, data: { url } });
(async () => {
  const waking = await discover([directory(''), directory(stale), directory(ready)], url =>
    url.startsWith(ready) ? Response.json({ ok: true, authRequired: true })
      : new Response('offline', { status: 503 }));
  assert.equal(await waking.result, ready);
  assert.deepEqual(waking.calls, [gas, gas, stale + '/ping', gas, ready + '/ping']);

  const asleep = await discover(Array(4).fill(directory('')), () => assert.fail());
  await assert.rejects(asleep.result, /Macの画面を開いて/);
  assert.deepEqual(asleep.calls, Array(4).fill(gas));
  const unpaired = await discover([{ success: false, error: 'UNAUTHORIZED' }], () => assert.fail());
  await assert.rejects(unpaired.result, /UNAUTHORIZED/);
  assert.deepEqual(unpaired.calls, [gas]);

  const ctx = harness();
  ctx.fetch = async (_url, opts) => {
    assert.equal(opts.headers.has('Authorization'), false);
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.cache, 'no-store');
    return Response.json({ ok: true, authRequired: true });
  };
  assert.equal(await vm.runInContext('pingMacService("https://ready.trycloudflare.com")', ctx), true);
  ctx.fetch = async () => Response.json({ ok: true });
  assert.equal(await vm.runInContext('pingMacService("https://stale.trycloudflare.com")', ctx), false);
  console.log('PASS Mac wake discovery, timeout, authorization and fresh public ping');
})().catch(err => { console.error(err); process.exitCode = 1; });
