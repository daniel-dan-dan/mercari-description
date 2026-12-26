'use strict';

(() => {
  if (window.lucide) window.lucide.createIcons();
  if (!('serviceWorker' in navigator)) return;
  const version = globalThis.MercariPublicConfig?.version || 'v20261226d';
  function releaseNumber(value) {
    const match = /^v(\d{8})([a-z]+)$/.exec(String(value || ''));
    return match ? [Number(match[1]), [...match[2]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 96, 0)] : null;
  }
  function isNewer(target) {
    const a = releaseNumber(target), b = releaseNumber(version);
    return !!(a && b && (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])));
  }
  function hideUpdate() {
    document.getElementById('app-update-note')?.remove();
  }
  let updateInProgress = false;
  async function readPublishedVersion(destination) {
    // The response can stall after the headers. Keep the deadline through
    // body reading, but never cancel the subsequent local save.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(destination, { cache: 'no-store', redirect: 'error', signal: controller.signal });
      if (!response.ok) return null;
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      return controller.signal.aborted ? null : html.querySelector('.app-version')?.textContent.trim();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  async function openNewVersion(target, button, hint) {
    if (updateInProgress) return;
    updateInProgress = button.disabled = true;
    hint.textContent = '更新を準備しています…';
    let unlock;
    try {
      const destination = new URL('./', location.href);
      destination.searchParams.set('appVersion', target);
      const nextVersion = await readPublishedVersion(destination);
      if (!isNewer(nextVersion)) throw new Error('最新版に接続できません。通信を確認してからお試しください。');
      unlock = await saveBeforeAppUpdate_();
      location.replace(destination.href);
    } catch (error) {
      unlock?.();
      hint.textContent = error?.message || '更新できませんでした。もう一度お試しください。';
      updateInProgress = button.disabled = false;
    }
  }
  function showWaitingUpdate(target) {
    let note = document.getElementById('app-update-note');
    if (!note) {
      note = document.createElement('div');
      note.id = 'app-update-note';
      note.className = 'app-update-note';
      document.getElementById('app')?.prepend(note);
    }
    if (note.dataset.version === target) return;
    note.dataset.version = target;
    const hint = document.createElement('span');
    hint.setAttribute('role', 'status');
    hint.textContent = 'アプリを更新できます。';
    const button = document.createElement('button');
    button.className = 'btn small';
    button.type = 'button';
    button.textContent = '入力を保存して更新';
    button.addEventListener('click', () => openNewVersion(target, button, hint));
    note.replaceChildren(hint, button);
  }
  function workerVersion(worker) {
    return new Promise(resolve => {
      const channel = new MessageChannel();
      const finish = value => {
        clearTimeout(timer);
        channel.port1.close();
        channel.port2.close();
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), 2000);
      channel.port1.onmessage = event => finish(event.data?.type === 'APP_VERSION' ? event.data.version : null);
      try { worker.postMessage({ type: 'GET_APP_VERSION' }, [channel.port2]); }
      catch (_) { finish(null); }
    });
  }
  let revision = 0;
  // A fixed worker URL avoids reinstalling identical code when old/new pages coexist.
  // Never reload a page or activate a waiting worker while product input is open.
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then(registration => {
      async function refreshNotice() {
        const currentRevision = ++revision;
        const candidate = registration.waiting || navigator.serviceWorker.controller;
        if (!candidate) { hideUpdate(); return; }
        const target = await workerVersion(candidate);
        if (currentRevision !== revision) return;
        if ((registration.waiting || navigator.serviceWorker.controller) === candidate
            && ['installed', 'activated'].includes(candidate.state) && isNewer(target)) showWaitingUpdate(target);
        else hideUpdate();
      }
      let lastUpdateCheck = 0;
      function checkForUpdate() {
        refreshNotice();
        if (Date.now() - lastUpdateCheck < 30000) return;
        lastUpdateCheck = Date.now();
        registration.update().then(refreshNotice).catch(error => console.warn('アプリ更新確認に失敗しました:', error));
      }
      const observed = new WeakSet();
      function observe(worker) {
        if (!worker || observed.has(worker)) return;
        observed.add(worker);
        worker.addEventListener('statechange', refreshNotice);
      }
      observe(registration.waiting);
      observe(registration.installing);
      refreshNotice();
      registration.addEventListener('updatefound', () => {
        observe(registration.installing);
        refreshNotice();
      });
      navigator.serviceWorker.addEventListener('controllerchange', refreshNotice);
      window.addEventListener('pageshow', checkForUpdate);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkForUpdate();
      });
      checkForUpdate();
    })
    .catch(error => console.warn('アプリ更新確認に失敗しました:', error));
})();
