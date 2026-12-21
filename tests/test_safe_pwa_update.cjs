'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const sw = fs.readFileSync('sw.js', 'utf8');
const bootstrap = fs.readFileSync('bootstrap.js', 'utf8');
assert.doesNotMatch(sw, /self\.skipWaiting\s*\(/);
assert.doesNotMatch(bootstrap, /location\.reload\s*\(/);
function fixture(waitingVersion) {
  let note, inserted=0, updates=0;
  let saveError, publishedVersion = 'v20260921a';
  const operations = [];
  const events={}, registrationEvents={}, windowEvents={}, deferred=[];
  const worker = version => ({state:'installed',listeners:{},addEventListener(name,fn){this.listeners[name]=fn;},
    postMessage(data,ports){assert.equal(data.type,'GET_APP_VERSION');if(version==='deferred')deferred.push(ports[0]);else ports[0].postMessage({type:'APP_VERSION',version});}});
  const registration={waiting: waitingVersion ? worker(waitingVersion) : null,installing:null,
    addEventListener(name,fn){registrationEvents[name]=fn;},update:async()=>{updates++;}};
  const ctx={console,WeakSet,setTimeout,clearTimeout,URL,AbortController,
    DOMParser:class {parseFromString(version){return {querySelector:()=>({textContent:version})};}},
    location:{href:'https://test.invalid/app/',replace:url=>operations.push(url)},
    fetch:async()=>({ok:true,text:async()=>publishedVersion}),
    saveBeforeAppUpdate_:async()=>{operations.push('save');if(saveError) throw saveError;},
    MessageChannel:class {constructor(){this.port1={close(){}};this.port2={close(){},postMessage:data=>queueMicrotask(()=>this.port1.onmessage?.({data}))};}},
    MercariPublicConfig:{version:'v20260920m'},
    addEventListener:(name,fn)=>windowEvents[name]=fn,
    document:{visibilityState:'visible',addEventListener:(name,fn)=>events[name]=fn,
      getElementById:id=>id==='app-update-note'?note:id==='app'?{prepend:element=>{inserted++;note=element;}}:null,
      createElement:()=>({dataset:{},setAttribute(){},remove(){note=undefined;},
        replaceChildren(...children){this.children=children;},
        addEventListener(name,fn){this[name]=fn;}})},
    navigator:{serviceWorker:{controller:null,addEventListener:(name,fn)=>events[name]=fn,
      register:async(url,options)=>{assert.equal(url,'sw.js');assert.equal(options.updateViaCache,'none');return registration;}}}};
  ctx.window=ctx;ctx.globalThis=ctx;vm.createContext(ctx);vm.runInContext(bootstrap,ctx);
  return {registration,worker,events,registrationEvents,windowEvents,deferred,operations,
    ctx,
    control:ctx.navigator.serviceWorker,
    setSaveError:value=>{saveError=value;},setPublishedVersion:value=>{publishedVersion=value;},
    get note(){return note;},get inserted(){return inserted;},get updates(){return updates;}};
}
const tick=()=>new Promise(setImmediate);
(async()=>{
 for(const version of [null,'v20260920m','v20260920l','unknown']) {
  const h=fixture(version);await tick();assert.equal(h.note,undefined,`no false update for ${version}`);assert.equal(h.updates,1);
 }
 const h=fixture('v20260920r');await tick();assert.equal(h.note.dataset.version,'v20260920r');assert.equal(h.note.children[0].textContent,'アプリを更新できます。');assert.equal(h.inserted,1);
 for(const stalled of ['headers','body']) {
  const f=fixture('v20260921a');await tick();
  const [hint,retry]=f.note.children, normalFetch=f.ctx.fetch;
  let timeout;
  f.ctx.setTimeout=fn=>{timeout=fn;return 1;};
  f.ctx.fetch=async(url,{signal})=>{
    const hang=()=>new Promise((_,reject)=>signal?.addEventListener('abort',()=>reject(new Error('aborted'))));
    return stalled==='headers' ? hang() : {ok:true,text:hang};
  };
  const first=retry.click();
  await tick();
  assert.ok(retry.disabled);
  assert.equal(typeof timeout,'function','a stalled update must have a deadline');
  timeout();await tick();
  assert.equal(retry.disabled,false);
  await first;
  assert.match(hint.textContent,/最新版に接続できません/);
  assert.deepEqual(f.operations,[]);
  f.ctx.fetch=normalFetch;f.ctx.setTimeout=setTimeout;
  await retry.click();
  assert.deepEqual(f.operations,['save','https://test.invalid/app/?appVersion=v20260921a']);
 }
 h.windowEvents.pageshow();await tick();assert.equal(h.inserted,1);
 h.registration.waiting=null;h.events.controllerchange();await tick();assert.equal(h.note,undefined,'notice clears after activation');
 h.registration.installing=h.worker('v20260921a');h.registration.installing.state='installing';h.registrationEvents.updatefound();
 h.registration.waiting=h.registration.installing;h.registration.waiting.state='installed';h.registration.waiting.listeners.statechange();
 await tick();assert.equal(h.note.dataset.version,'v20260921a');assert.equal(h.note.children[0].textContent,'アプリを更新できます。');
 const [hint,button]=h.note.children;
 h.setPublishedVersion('v20260920m');
 await button.click();
 assert.deepEqual(h.operations,[]);
 assert.match(hint.textContent,/最新版に接続できません/);
 h.setPublishedVersion('v20260921a');
 h.setSaveError(new Error('保存できません'));
 await button.click();
 assert.deepEqual(h.operations,['save']);
 assert.equal(hint.textContent,'保存できません');
 assert.equal(button.disabled,false);
 h.setSaveError(null);
 await button.click();
 assert.deepEqual(h.operations,['save','save','https://test.invalid/app/?appVersion=v20260921a']);
 h.registration.waiting.state='redundant';h.registration.waiting.listeners.statechange();await tick();assert.equal(h.note,undefined);
 const stale=fixture('deferred');await tick();stale.registration.waiting=null;stale.events.controllerchange();
 stale.deferred.forEach(port=>port.postMessage({type:'APP_VERSION',version:'v20260921a'}));await tick();assert.equal(stale.note,undefined,'late response cannot resurrect notice');
 const active=fixture(null);await tick();
 active.control.controller=active.worker('v20260921a');
 active.control.controller.state='activated';
 active.events.controllerchange();await tick();
 assert.equal(active.note.dataset.version,'v20260921a');assert.equal(active.note.children[0].textContent,'アプリを更新できます。');
 const listeners={};vm.runInNewContext(sw,{self:{addEventListener:(name,fn)=>listeners[name]=fn}});
 let reply;listeners.message({data:{type:'GET_APP_VERSION'},ports:[{postMessage:data=>reply=data}]});assert.equal(reply.version,fs.readFileSync('public-config.js','utf8').match(/version: '([^']+)'/)[1]);
 console.log('PASS update notice: fixed URL, release handshake, same/older/new release, activation, redundant worker and stale response; no forced reload');
})().catch(error=>{console.error(error);process.exitCode=1;});
