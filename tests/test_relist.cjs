'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {idsFromHash,priceFor,newDraft,problem,blocked,validList,stale}=require('../relist.js');
const row={id:'m12345678900',title:'テスト',description:'テストの商品説明',price:2300,initial:4059,revision:'abc',
  status:'on_sale',photos:2,mercari_category:['ファッション','メンズ'],mercari_condition:'目立った傷や汚れなし',
  mercari_shipping:'らくらくメルカリ便',mercari_shipping_area:'宮城県',auto:true,linked:true,likes:6};
const ids=Array.from({length:21},(_,i)=>'m'+(10000000+i));
assert.deepEqual(idsFromHash('#relist='+ids.slice(0,20)),ids.slice(0,20));
for(const hash of ['#relist='+ids,'#relist=m12345678,m12345678','#relist=','?relist=m12345678','#relist=m12345678,','##relist=m12345678','#relist=m12345678#evil','#relist=http://bad'])assert.deepEqual(idsFromHash(hash),[]);
for(const [mode,value,expected] of [['initial',null,4059],['current',null,2300],['discount',null,3653],['plus','600',2900],['custom','300',300],['custom','9999999',9999999],['plus',0,null],['plus',-1,null],['custom',299,null],['custom','3e3',null],['custom',10000000,null],['invalid',0,null]])assert.equal(priceFor(row,mode,value),expected);
for(const mode of ['initial','discount'])assert.equal(priceFor({...row,initial:undefined},mode),null);
const body=newDraft(row);
assert.deepEqual(body.order,[0,1]);
assert.deepEqual(newDraft({...row,mercari_category:['シャツ']}).mercari_category,[]);
assert.ok(problem({...body,mercari_category:['シャツ']},row));
assert.ok(problem({...body,mercari_shipping_area:'存在無県'},row));
assert.equal(problem({...body,mercari_shipping_area:'未定'},row),'');
for(const key of ['auto','initial','linked','photos','likes'])assert.ok(!(key in body));
assert.equal(problem(body,row),'');
for(const patch of [{title:' '.repeat(3)},{title:'ア'.repeat(41)},{description:'あ'.repeat(1001)},{description:''},{price:0},{price:301.2},
  {order:[0,0]},{order:[2]},{order:[-1]},{order:[{base64:'file://bad'}]},{order:[]},{mercari_shipping:''},{mercari_condition:'中古'},{mercari_shipping_area:'仙台市'},{revision:'old'}])assert.ok(problem({...body,...patch},row));
assert.ok(problem(newDraft({...row,photos:21}),row));
assert.equal(problem({...body,order:[1,0]},row),'');
assert.equal(blocked(row,[],false),'');
assert.ok(blocked(row,[],true));
for(const status of ['sold_out','trading','admin_cancel','out',''])assert.ok(blocked({...row,status},[],false));
for(const state of ['queued','running','saved','unknown','corrupt'])assert.ok(blocked(row,[{id:row.id,state}],false));
for(const state of ['failed','paused'])assert.equal(blocked(row,[{id:row.id,state}],false),'');
const doc={ok:true,items:[row],jobs:[],at:new Date().toISOString(),stale:false};
assert.ok(validList(doc));
assert.equal(stale(doc),false);
for(const t of ['bad',new Date(Date.now()-27*3600*1000).toISOString(),new Date(Date.now()+7*60000).toISOString()])assert.ok(stale({...doc,at:t}));
for(const patch of [{ok:false},{items:[row,row]},{items:[{id:'evil'}]},{stale:'false'},{jobs:[{id:row.id,state:'unknown-code'}]}])assert.ok(!validList({...doc,...patch}));
assert.ok(!/innerHTML|publish_draft|resume_listing|suspend_listing|delete_drafts/.test(fs.readFileSync('relist.js','utf8')));
for(const name of ['relist.js','relist.css'])for(const page of ['index.html','sw.js'])assert.ok(fs.readFileSync(page,'utf8').includes(name+'?v='+require('fs').readFileSync('public-config.js','utf8').match(/version:\s*'v(\d{8}[a-z]+)'/)[1]));
console.log('再出品候補・価格・下書き・重複抑止・キャッシュの試験 成功');

// Exercise the real dialog and transport callbacks with a fake clock, no network.
const vm=require('node:vm');
const settled=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({lost=false,initial=doc,shipping,pick=[row.id],unpaired=false,clipboard={}}={}){
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.options=[];this.scrollTop=0;this.dataset={};}
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(...nodes){this.children=nodes;}
    addEventListener(type,fn){this['on'+type]=fn;}
    setAttribute(k,v){this[k]=v;}
    cloneNode(){return new Element(this.tag);}
    add(option){this.options.push(option);}
    showModal(){this.open=true;}
    close(){this.open=false;}
    focus(){}
    after(){}
    select(){}
    all(){return [this,...this.children.flatMap(child=>child.all())];}
    querySelector(tag){return this.all().find(e=>e.tag===tag);}
  }
  const elements=new Map(),timers=new Map(),store=new Map(unpaired?[]:[['device','test']]),tab=new Map();
  const el=id=>{if(!elements.has(id))elements.set(id,new Element(id));return elements.get(id);};
  const document=new Element('document'),window=new Element('window');
  document.visibilityState='visible';document.createElement=tag=>new Element(tag);
  let timer=0,reads=0,posts=0;
  const queue=[initial], op='relist-fixture', key='relist-v1:test', calls=[];
  const ctx={el,document,window,Blob,AbortController,URLSearchParams,confirm:()=>true,Option:class{},MERCARI_CATEGORY_OPTIONS:[],
    MERCARI_DEVICE_ID_KEY:'device',hasMercariDeviceCredential_:()=>store.has('device'),
    navigator:{clipboard},openSettings:()=>{el('main-screen').hidden=true;},
    sessionStorage:{getItem:k=>tab.get(k)||null,setItem:(k,v)=>tab.set(k,v),removeItem:k=>tab.delete(k)},
    localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    location:{hash:'#relist='+pick.join(',')},history:{replaceState(){}},
    setTimeout:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer;},clearTimeout:id=>timers.delete(id),
    createOperationId_:()=>op,getMercariServiceUrl:async()=>'https://fixture.invalid',
    readJsonResponse:async response=>response,
    fetchWithTimeout:async(url,opts)=>{
      calls.push({url,opts});
      if(url.includes('/shipping?'))return shipping(url,opts);
      if(opts.method==='POST'){
        posts++;
        if(lost)throw Error('ack lost');
        return {ok:true,operationId:op};
      }
      reads++;
      const result=await queue.shift();
      if(result instanceof Error)throw result;
      return result;
    }};
  vm.runInNewContext(fs.readFileSync('relist.js','utf8'),ctx);
  const nodes=()=>el('relist-body').all();
  const state=(state,operationId=op)=>({...doc,jobs:[{id:row.id,operationId,state}]});
  return {ctx,el,window,document,store,tab,key,timers,state,queue,calls,nodes,
    text:()=>nodes().map(x=>x.textContent).join(' '),counts:()=>[reads,posts],
    async submit(){
      await settled();
      const check=nodes().find(x=>x.className==='rl-check'&&x.children[1]?.textContent?.startsWith('実物')).children[0];
      check.checked=true;check.onchange();
      const save=el('relist-actions').children.at(-1);
      assert.equal(save.textContent,'1件を下書き保存');
      assert.equal(save.disabled,false);
      await save.onclick();
    },
    async tick(){
      assert.equal(timers.size,1);
      const [[id,{fn,ms}]]=[...timers];
      assert.ok(ms>0);timers.delete(id);await fn();await settled();
    }};
}
async function recovery(){
  const a=fixture();
  a.queue.push(a.state('queued'),a.state('running'),new Error('network'),a.state('saved'));
  await a.submit();assert.match(a.text(),/順番待ち/);
  await a.tick();assert.match(a.text(),/保存中/);
  await a.tick();assert.match(a.el('relist-msg').textContent,/自動で読み直し/);
  await a.tick();assert.match(a.text(),/下書き保存済み/);
  assert.deepEqual(a.counts(),[5,1]);assert.equal(a.timers.size,0);
  a.window.onfocus();a.window.onpageshow();await settled();assert.deepEqual(a.counts(),[5,1]);

  const b=fixture();
  let release;
  b.queue.push(b.state('running'),new Promise(resolve=>{release=resolve;}));
  await b.submit();
  b.document.visibilityState='hidden';b.document.onvisibilitychange();assert.equal(b.timers.size,0);
  b.document.visibilityState='visible';b.document.onvisibilitychange();
  b.window.onfocus();b.window.onpageshow();b.window.ononline();await settled();
  assert.deepEqual(b.counts(),[3,1],'resume reads immediately and coalesces simultaneous events');
  release(b.state('saved'));await settled();assert.match(b.text(),/下書き保存済み/);
  assert.equal(b.timers.size,0);

  const c=fixture({lost:true});
  c.queue.push(new Error('offline'),doc,c.state('saved','different'),c.state('running'),c.state('unknown'));
  await c.submit();assert.ok(c.store.has(c.key));
  c.window.ononline();await settled();assert.deepEqual(c.counts(),[3,1]);
  await c.tick();assert.ok(c.store.has(c.key),'other operation must not clear the receipt');
  await c.tick();assert.ok(!c.store.has(c.key));assert.match(c.text(),/保存中/);
  await c.tick();assert.match(c.text(),/結果を確認してください/);
  assert.deepEqual(c.counts(),[6,1]);assert.equal(c.timers.size,0);

  const d=fixture({lost:true});
  d.queue.push(doc,doc,doc,doc,doc,d.state('saved'));
  await d.submit();
  for(let n=0;n<4;n++)await d.tick();
  assert.equal(d.timers.size,0);assert.ok(d.store.has(d.key));
  d.el('relist-close').onclick();d.el('relist-open').onclick();await settled();
  assert.match(d.text(),/下書き保存済み/);assert.ok(!d.store.has(d.key));
  assert.deepEqual(d.counts(),[7,1]);

  const e=fixture();
  e.queue.push(e.state('running'),e.state('saved'));
  await e.submit();
  e.el('relist-nav').children[0].onclick();e.window.onpageshow();await settled();
  assert.equal(e.timers.size,0);assert.deepEqual(e.counts(),[2,1]);
  e.el('relist-nav').children[2].onclick();await settled();
  assert.match(e.text(),/下書き保存済み/);assert.deepEqual(e.counts(),[3,1]);

  const f=fixture();
  f.queue.push(f.state('running'),...Array(5).fill(new Error('offline')),f.state('saved'));
  await f.submit();
  for(let n=0;n<5;n++)await f.tick();
  assert.equal(f.timers.size,0);
  f.window.ononline();await settled();
  assert.match(f.text(),/下書き保存済み/);assert.deepEqual(f.counts(),[8,1]);

  const g=fixture();
  g.queue.push(g.state('running'),new Promise(resolve=>{release=resolve;}));
  await g.submit();
  g.window.onpageshow();await settled();
  g.el('relist-close').onclick();release(g.state('saved'));await settled();
  assert.equal(g.text(),'');assert.equal(g.timers.size,0);assert.deepEqual(g.counts(),[3,1]);
  console.log('再出品履歴の自動読取・画面復帰・一時障害・受付未確認・再送なしの試験 成功');
}
async function shippingAndWatch(){
  const blank={...row,mercari_shipping:'',revision:'a'.repeat(64)};
  const initial={...doc,items:[blank]};
  const result={ok:true,id:row.id,revision:blank.revision,method:'ゆうゆうメルカリ便'};
  const pick=x=>x.nodes().find(n=>n['aria-label']==='配送方法');
  const check=x=>x.nodes().find(n=>n.className==='rl-check'&&n.children[1]?.textContent?.startsWith('実物')).children[0];
  const one=fixture({initial,shipping:async()=>result});
  await settled();
  assert.equal(pick(one).value,result.method);
  assert.equal(check(one).disabled,false);
  assert.equal(check(one).checked,false);
  assert.equal(one.calls[1].url,'https://fixture.invalid/inventory/relist/shipping?id='+row.id+'&revision='+blank.revision);
  one.queue.push(one.state('saved'));
  await one.submit();
  const sent=JSON.parse(one.calls.find(c=>c.opts.method==='POST').opts.body).items;
  assert.deepEqual(sent,[{...newDraft(blank),mercari_shipping:result.method}]);
  for(const patch of [{id:ids[3]},{revision:'old'},{method:''},{method:'未確認'},{ok:false}]){
    const skipped=fixture({initial,shipping:async()=>({...result,...patch})});
    await settled();
    assert.equal(pick(skipped).value,'');
    assert.equal(check(skipped).disabled,true);
    assert.equal(skipped.counts()[1],0);
  }
  for(const value of ['らくらくメルカリ便','custom','']){
    let resolve;
    const edit=fixture({initial,shipping:()=>new Promise(r=>{resolve=r;})});
    await settled();const control=pick(edit);
    control.value=value;control.onchange();resolve(result);await settled();
    assert.equal(control.value,value,'late result cannot replace manual selection');
  }
  const other={...blank,id:ids[0]};
  let resolveFirst;
  const both=fixture({initial:{...doc,items:[blank,other]},pick:[row.id,other.id],
    shipping:()=>new Promise(r=>{resolveFirst=r;})});
  await settled();
  assert.equal(both.calls.length,2,'only one shipping request at a time');
  const bulk=both.nodes().find(n=>n['aria-label']==='配送方法をまとめて指定');
  bulk.value='らくらくメルカリ便';bulk.onchange();
  both.nodes().find(n=>n.textContent==='配送を一括適用').onclick();
  assert.ok(both.calls[1].opts.signal.aborted);
  resolveFirst(result);await settled();
  const individual=both.nodes().filter(n=>n['aria-label']==='配送方法');
  assert.deepEqual(individual.map(n=>n.value),['らくらくメルカリ便','らくらくメルカリ便']);
  assert.equal(both.calls.length,2);
  const token='c'.repeat(32);
  const watch=x=>({...x.state('running'),watch:token});
  let finish;
  const a=fixture();
  a.queue.push(watch(a),new Promise(ok=>{finish=ok;}));
  await a.submit();await settled();
  assert.equal(a.timers.size,0);
  assert.equal(a.calls.at(-1).url,'https://fixture.invalid/inventory/relist?watch='+token);
  a.document.visibilityState='hidden';a.document.onvisibilitychange();
  finish({...a.state('saved'),effects:[{id:row.id,title:row.title,summary:'完了した履歴'}]});
  await settled();assert.match(a.text(),/下書き保存済み/);assert.match(a.text(),/完了した履歴/);
  assert.deepEqual(a.counts(),[3,1]);assert.equal(a.timers.size,0);
  for(const event of ['manual','focus','close']){
    const b=fixture();
    b.queue.push(watch(b),new Promise(ok=>{finish=ok;}),b.state('saved'));
    await b.submit();await settled();
    const waiting=b.calls.at(-1).opts.signal;
    if(event==='manual')await b.el('relist-actions').children[0].onclick();
    else if(event==='focus')b.window.onfocus();
    else b.el('relist-close').onclick();
    await settled();assert.ok(waiting.aborted);
    finish(b.state('running'));await settled();
    if(event==='close')assert.equal(b.text(),'');
    else assert.match(b.text(),/下書き保存済み/);
    assert.equal(b.counts()[1],1);assert.equal(b.timers.size,0);
  }
  const c=fixture();
  c.queue.push(watch(c),watch(c),c.state('saved'));
  await c.submit();await settled();assert.equal(c.timers.size,1);
  await c.tick();assert.match(c.text(),/下書き保存済み/);
  assert.deepEqual(c.counts(),[4,1]);
  console.log('元の配送方法・手動優先・複数選択・保存完了通知・遅延応答破棄の試験 成功');
}
async function disconnectedDesk(){
  const find=(f,id)=>f.nodes().find(n=>n.id===id);
  let copied='',reads=0;
  const clipboard={writeText:async s=>{copied=s;},readText:async()=>{reads++;return copied;}};
  const a=fixture({unpaired:true,clipboard});
  assert.deepEqual(a.counts(),[0,0]);
  assert.equal(a.tab.size,1);
  assert.match(a.text(),/選択した1件/);
  assert.equal(copied,'');
  await find(a,'rl-copy').onclick();
  assert.equal(copied,'#relist='+row.id);
  find(a,'rl-connect').onclick();
  assert.equal(a.el('relist').open,false);
  a.window.onfocus();
  assert.deepEqual(a.counts(),[0,0]);
  a.store.set('device','test');
  a.window.onstorage();a.window.onfocus();a.window.onpageshow();
  await settled();
  assert.equal(a.tab.size,0);
  assert.equal(a.el('relist').open,true);
  assert.deepEqual(a.counts(),[1,0]);
  assert.equal(a.el('relist-actions').children.at(-1).disabled,true);
  assert.ok(a.nodes().some(e=>e.className?.includes('rl-card')));
  const cancelled=fixture({unpaired:true});
  cancelled.el('relist-close').onclick();
  cancelled.store.set('device','test');cancelled.window.onstorage();
  assert.equal(cancelled.tab.size,0);assert.deepEqual(cancelled.counts(),[0,0]);
  const receiver=fixture({pick:[],clipboard});
  receiver.el('relist-open').onclick();await settled();
  assert.equal(reads,0);
  copied='#relist='+row.id+','+row.id;
  await find(receiver,'rl-paste').onclick();
  assert.deepEqual(receiver.counts(),[1,0]);
  copied='#relist='+row.id;
  receiver.queue.push({...doc,jobs:[{id:row.id,state:'saved'}]});
  await find(receiver,'rl-paste').onclick();await settled();
  assert.deepEqual(receiver.counts(),[2,0]);
  assert.equal(receiver.el('relist-actions').children.at(-1).disabled,true);
  assert.equal(receiver.nodes().some(e=>e.className?.includes('rl-card')),false);
  assert.equal(reads,2);
  console.log('再出品の未接続・選択保持・一度だけ復帰・貼り付け時の重複除外 成功');
}
async function oldProposal(){
  const key='relist-prep-v1:test:'+row.id,operationId='prep-test-relist';
  const original=JSON.stringify({operationId,digest:'b'.repeat(64)});
  const newer=JSON.stringify({operationId:'prep-next',digest:'c'.repeat(64)});
  for(const [status,backgroundStatus,scenario,canDiscard] of [
    ['completed','none','accept',true],['completed','failed','accept',true],['completed','completed','accept',true],
    ['failed','none','accept',true],['expired','none','accept',true],['completed','none','cancel',true],
    ['expired','none','changed',true],['completed','unknown'],['completed','processing'],['completed','queued'],
    ['unknown','none'],['processing','queued'],['queued','none'],['failed','unknown'],['expired','unknown'],
    ['completed','none','wrong-item'],['completed','none','wrong-id'],['completed','none','missing'],
    ['completed','none','error'],['completed','none','other-tab']
  ]){
    const f=fixture(),calls=[],questions=[];
    f.store.set(key,original);await settled();
    const receipt={ok:true,status,backgroundStatus,operationId,productId:'relist-'+row.id,text:'古い提案'};
    if(scenario==='wrong-item')receipt.productId='relist-m99999999';
    if(scenario==='wrong-id')receipt.operationId='prep-other';
    Object.assign(f.ctx,{
      IntersectionObserver:class{observe(){}disconnect(){}},
      processImage:async()=>({base64:'image',mediaType:'image/jpeg'}),
      MercariPrep:{relist:{service:async()=>'https://fixture.invalid',digestString:async()=>'a'.repeat(64)}},
      confirm:question=>{
        questions.push(question);
        if(scenario==='changed')f.store.set(key,newer);
        return scenario!=='cancel';
      },
      fetchWithTimeout:async(url,opts)=>{
        calls.push([url,opts.method||'GET']);
        if(url.includes('/photo?'))return {ok:true,blob:async()=>new Blob(['photo'],{type:'image/jpeg'})};
        if(scenario==='other-tab')f.store.set(key,newer);
        if(scenario==='error')throw Error('offline');
        return {ok:true,results:scenario==='missing'?[]:[receipt]};
      }
    });
    const title=f.nodes().find(e=>e.value===row.title);
    title.value='手入力';title.oninput();
    f.nodes().find(n=>n.className==='rl-images').isConnected=true;
    f.nodes().find(n=>n.className?.includes('rl-card')).ontoggle();
    const button=f.nodes().find(n=>n.textContent==='AIの結果を確認');
    await button.onclick();
    const cleared=canDiscard&&scenario==='accept';
    assert.equal(questions.length,canDiscard?1:0);
    assert.equal(f.store.get(key),cleared?undefined:['changed','other-tab'].includes(scenario)?newer:original);
    assert.equal(button.textContent,cleared?'AIで改善案を作る':'AIの結果を確認');
    assert.equal(title.value,'手入力');assert.doesNotMatch(f.text(),/古い提案/);
    assert.ok(calls.every(([,method])=>method==='GET'));
    assert.deepEqual(calls.filter(([u])=>!u.includes('/photo?')),[['https://fixture.invalid/prep/results?operationId='+operationId,'GET']]);
  }
  console.log('再出品の旧AI受付を照会・確定分だけ本人確認で破棄・再送なし 成功');
}
async function writeSafety(){
  const go=(a,n)=>a.el('relist-nav').children[n].onclick();
  const footer=a=>a.el('relist-actions').children;
  const rows=a=>a.nodes().filter(e=>e.className==='rl-box rl-select');
  const change=(e,v)=>{e.checked=v;e.onchange();};
  const approval=a=>a.nodes().find(e=>e.className==='rl-check'&&e.children[1]?.textContent?.startsWith('実物')).children[0];
  const offline=async()=>{throw Error('offline before POST');};
  const a=fixture();await settled();
  a.ctx.getMercariServiceUrl=offline;
  const title=a.nodes().find(n=>n.value===row.title);
  title.value='手入力のタイトル';title.oninput();
  await a.submit();
  assert.deepEqual(a.counts(),[1,0]);assert.equal(a.store.has(a.key),false);
  assert.ok(a.nodes().includes(title));assert.equal(title.value,'手入力のタイトル');
  assert.match(a.el('relist-msg').textContent,/送信していません/);
  go(a,0);
  const toggle=rows(a)[0].children[0];
  change(toggle,false);change(toggle,true);go(a,1);
  assert.equal(approval(a).checked,false);assert.equal(footer(a).at(-1).disabled,true);
  change(approval(a),true);go(a,0);footer(a)[0].onclick();footer(a)[0].onclick();go(a,1);
  assert.equal(approval(a).checked,false);
  const items=Array.from({length:21},(_,n)=>({...row,id:'m'+(12345678900+n)}));
  const c=fixture({initial:{...doc,items},pick:[]});c.el('relist-open').onclick();await settled();
  footer(c)[0].onclick();assert.equal(rows(c).filter(n=>n.children[0].checked).length,20);
  assert.equal(footer(c)[0].textContent,'選択解除');
  footer(c)[0].onclick();assert.equal(rows(c).filter(n=>n.children[0].checked).length,0);
  const other=items[1].id,prior=JSON.stringify({op:'lost',ids:[other]});
  const d=fixture({pick:[]});d.store.set(d.key,prior);
  d.ctx.location.hash='#relist='+row.id;d.window.onhashchange();await settled();
  assert.match(d.text(),/受付を確認中/);assert.equal(d.timers.size,1);
  d.queue.push({...doc,jobs:[{id:other,state:'saved',operationId:'lost'}]});await d.tick();
  assert.equal(approval(d).checked,false);assert.equal(d.store.has(d.key),false);
  assert.deepEqual(d.counts(),[2,0]);
  const e=fixture();await settled();
  go(e,0);change(rows(e)[0].children[0],false);go(e,2);
  e.queue.push({...doc,items:[{...row,title:'更新済み',revision:'abc123'}]});
  await footer(e)[0].onclick();await settled();go(e,0);
  e.ctx.confirm=()=>false;change(rows(e)[0].children[0],true);
  assert.equal(rows(e)[0].children[0].checked,false);
  e.ctx.confirm=()=>true;change(rows(e)[0].children[0],true);go(e,1);
  assert.ok(e.nodes().some(n=>n.value==='更新済み'));assert.equal(approval(e).disabled,false);
  const link={id:row.id,newId:other,revision:'x',title:row.title,price:row.price};
  for(const type of ['offline','conflict','unknown']){
    const f=fixture({initial:{...doc,links:[link]}});await settled();go(f,2);
    const button=f.nodes().find(n=>n.textContent==='同じ現物として記録する');
    if(type==='offline')f.ctx.getMercariServiceUrl=offline;
    else f.ctx.fetchWithTimeout=async()=>type==='conflict'?{ok:false,code:'RELIST_CONFLICT',status:409}:{ok:false,code:'RELIST_UNKNOWN',status:503};
    await button.onclick();
    assert.equal([...f.store.keys()].some(k=>k.startsWith('relist-confirm')),type==='unknown');
    assert.equal(button.disabled,type==='unknown');
  }
  for(const type of ['other','locks','switch','quota','duplicate']){
    const h=fixture();await settled();
    if(type==='other')h.ctx.confirm=()=>{h.store.set(h.key,prior);return true;};
    if(type==='locks')h.ctx.navigator.locks={request:(k,o,fn)=>fn(null)};
    if(type==='switch')h.ctx.getMercariServiceUrl=async()=>{h.store.set('device','other');return 'https://fixture.invalid';};
    if(type==='quota')h.ctx.localStorage.setItem=()=>{throw Error('quota');};
    if(type==='duplicate'){
      h.ctx.navigator.locks={request:(k,o,fn)=>fn({})};
      h.ctx.fetchWithTimeout=async()=>({ok:false,code:'RELIST_DUPLICATE',status:409});
    }
    await h.submit();assert.deepEqual(h.counts(),[1,0]);
    assert.equal(h.store.get(h.key),type==='other'?prior:undefined);
    assert.match(h.el('relist-msg').textContent,type==='duplicate'?/同名の下書き/:/送信していません/);
  }
  let copies=0;
  const j=fixture({unpaired:true,clipboard:{writeText:async()=>{copies++;}}});
  j.ctx.Date={now:()=>Date.now()+31*60*1000};
  await j.nodes().find(n=>n.id==='rl-copy').onclick();
  assert.equal(j.tab.size,0);assert.equal(copies,0);assert.match(j.el('relist-msg').textContent,/期限/);
  console.log('再出品の送信前失敗・端末切替・選択上限・履歴確認・重複・期限の試験 成功');
}
recovery().then(shippingAndWatch).then(disconnectedDesk).then(oldProposal).then(writeSafety).catch(error=>{console.error(error);process.exitCode=1;});
