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
function fixture({lost=false}={}){
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.options=[];this.scrollTop=0;}
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(...nodes){this.children=nodes;}
    addEventListener(type,fn){this['on'+type]=fn;}
    setAttribute(){}
    cloneNode(){return new Element(this.tag);}
    add(option){this.options.push(option);}
    showModal(){this.open=true;}
    close(){this.open=false;}
    focus(){}
    all(){return [this,...this.children.flatMap(child=>child.all())];}
    querySelector(tag){return this.all().find(e=>e.tag===tag);}
  }
  const elements=new Map(),timers=new Map(),store=new Map([['device','test']]);
  const el=id=>{if(!elements.has(id))elements.set(id,new Element(id));return elements.get(id);};
  const document=new Element('document'),window=new Element('window');
  document.visibilityState='visible';document.createElement=tag=>new Element(tag);
  let timer=0,reads=0,posts=0;
  const queue=[doc], op='relist-fixture', key='relist-v1:test';
  const ctx={el,document,window,Blob,confirm:()=>true,Option:class{},MERCARI_CATEGORY_OPTIONS:[],
    MERCARI_DEVICE_ID_KEY:'device',hasMercariDeviceCredential_:()=>true,
    localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    location:{hash:'#relist='+row.id},history:{replaceState(){}},
    setTimeout:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer;},clearTimeout:id=>timers.delete(id),
    createOperationId_:()=>op,getMercariServiceUrl:async()=>'https://fixture.invalid',
    readJsonResponse:async response=>response,
    fetchWithTimeout:async(url,opts)=>{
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
  return {el,window,document,store,key,timers,state,queue,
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
recovery().catch(error=>{console.error(error);process.exitCode=1;});
