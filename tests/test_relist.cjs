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
