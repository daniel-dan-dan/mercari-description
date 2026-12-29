/* 再出品は本人の選択と確認で開始。Macは保存確認が取れた間だけ次へ進み、
   全件保存または最初の異常で停止する。ここから公開・削除・再送は行わない。 */
(() => {
  'use strict';
  const endpoint = '/inventory/relist';
  const idOK = v => typeof v === 'string' && /^m[0-9]{8,20}$/.test(v);
  const money = n => Number.isSafeInteger(n) && n >= 300 && n <= 9999999;
  const yen = n => money(n) ? n.toLocaleString('ja-JP') + '円' : '未確認';
  const states = {queued:'順番待ち',running:'保存中',saved:'下書き保存済み',failed:'保存できませんでした',unknown:'結果を確認してください',paused:'停止中'};
  const modes = {current:'現在価格',initial:'初回記録額',plus:'現在価格に上乗せ',discount:'初回記録額の90％',custom:'金額を指定'};
  const editable = ['title','description','mercari_size','mercari_brand','mercari_condition','mercari_shipping','mercari_shipping_area'];
  const choices = ['新品、未使用','未使用に近い','目立った傷や汚れなし','やや傷や汚れあり','傷や汚れあり','全体的に状態が悪い'];
  const shippingMethods = ['らくらくメルカリ便','ゆうゆうメルカリ便'];
  const areas = '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県 未定'.split(' ');
  const text = v => typeof v === 'string' ? v.trim() : '';
  const size = s => Array.from(s).length;
  const fmtTime = t => !isNaN(Date.parse(t)) ? new Date(t).toLocaleString('ja-JP', {timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '未確認';
  function idsFromHash(hash) {
    if (!hash.startsWith('#relist=') || hash.length>480) return [];
    const ids=hash.slice(8).split(',');
    return ids.length<=20 && ids.every(idOK) && new Set(ids).size===ids.length ? ids : [];
  }
  function priceFor(row, mode, amount) {
    const n = /^\d{1,7}$/.test(String(amount)) ? Number(amount) : NaN;
    if (mode==='plus' && (!money(row.price) || !(n>0))) return null;
    if ((mode==='discount' || mode==='initial') && !money(row.initial)) return null;
    const value = {current:row.price,initial:row.initial,discount:Math.floor(row.initial*9/10),plus:row.price+n,custom:n}[mode];
    return money(value) ? value : null;
  }
  function newDraft(row) {
    const draft = {id:row.id,revision:row.revision,price:row.price,
      mercari_category:Array.isArray(row.mercari_category) ? row.mercari_category.filter(text).map(text) : [],
      order:Array.from({length:Number.isInteger(row.photos)&&row.photos>0&&row.photos<=100 ? row.photos : 0},(_,i)=>i)};
    // A leaf label alone cannot identify the Mercari category, especially across genders.
    if (draft.mercari_category.length<2) draft.mercari_category=[];
    for (const name of editable) draft[name]=text(row[name]);
    return draft;
  }
  function blocked(row, jobs, stale) {
    if(stale) return '照合結果を更新してからお試しください。';
    if (!idOK(row.id)||!text(row.revision)||!money(row.price)) return '元の商品情報が不足しています。';
    if (!['on_sale','stop','cancel'].includes(row.status)) return 'この出品状態では保存できません。';
    if (row.blocked) return text(row.blocked)||'在庫または出品状況の確認が必要です。';
    const job = jobs.find(j=>j.id===row.id && !['failed','paused'].includes(j.state));
    if (job) return states[job.state]||'前回の結果を確認してください。';
    return '';
  }
  function problem(d,row) {
    if (!row || !idOK(row.id) || row.id!==d.id || row.revision!==d.revision) return '元の商品を再確認してください。';
    if (!money(d.price)) return '価格を300〜9,999,999円で指定してください。';
    if (!text(d.title)||size(d.title)>40) return '商品名は1〜40文字です。';
    if (!text(d.description)||size(d.description)>1000) return '説明文は1〜1,000文字です。';
    if (!choices.includes(d.mercari_condition)) return '商品の状態を選択してください。';
    if (!text(d.mercari_shipping)||size(d.mercari_shipping)>90||!areas.includes(d.mercari_shipping_area))
      return '配送方法と発送元の都道府県を指定してください。';
    if (d.mercari_category.length===1) return 'カテゴリーの階層を選ぶか、空欄のまま下書き保存してください。';
    if (d.mercari_category.length>12||d.mercari_category.some(path=>size(path)>140)||size(d.mercari_brand)>120||size(d.mercari_size)>120)
      return 'カテゴリー・ブランド・サイズの文字数が多すぎます。';
    if (!Array.isArray(d.order)||d.order.length<1||d.order.length>20) return '写真を1〜20枚にしてください。';
    const originals = new Set();
    for(const entry of d.order) {
      if (Number.isInteger(entry)&&entry>=0&&entry<row.photos&&!originals.has(entry)) {originals.add(entry);continue;}
      if (entry && typeof entry.base64==='string' && entry.base64.startsWith('/9j/') &&
          entry.base64.length<=Math.ceil(10*1024*1024/3)*4) continue;
      return '写真の重複・形式・容量をご確認ください。';
    }
    return '';
  }
  function validList(data) {
    if(!data||data.ok!==true||typeof data.stale!=='boolean'||!Array.isArray(data.items)||
      !Array.isArray(data.jobs)||!data.items.every(r=>r&&idOK(r.id))||
      new Set(data.items.map(r=>r.id)).size!==data.items.length||
      !data.jobs.every(j=>j&&idOK(j.id)&&Object.hasOwn(states,j.state))) return false;
    return true;
  }
  const stale = data => !data||data.stale||!Number.isFinite(Date.parse(data.at))||
    Date.now()-Date.parse(data.at)>26*3600000||Date.parse(data.at)>Date.now()+180000;
  const api={idsFromHash,priceFor,newDraft,blocked,problem,validList,stale};
  if(typeof module==='object'&&module.exports) module.exports=api;
  if(!globalThis.document||globalThis.__MERCARI_TEST__) return;
  const dialog=el('relist'), body=el('relist-body'), bar=el('relist-actions'), nav=el('relist-nav');
  const node=(tag,content,cls)=>{
    const e=document.createElement(tag);
    if(cls)e.className=cls;
    if(content!=null)e.textContent=content;
    return e;
  };
  const note=t=>node('p',t,'rl-note');
  const box=(cls='')=>node('div',null,'rl-box '+cls);
  const action=(label,onClick,cls='small')=>{
    const b=node('button',label,'btn '+cls);b.type='button';b.addEventListener('click',onClick);return b;
  };
  const field=(title,control)=>{
    const group=node('label',null,'rl-field');group.append(node('span',title),control);return group;
  };
  const input=(val='')=>{const x=node('input'); x.value=val; x.autocomplete='off'; return x;};
  const priceInput=val=>{const x=input(val);x.inputMode='numeric';x.placeholder='円';return x;};
  const select=(opts,val)=>{
    const s=node('select');
    for(const [key,label] of Object.entries(opts))s.add(new Option(label,key));
    s.value=val;return s;
  };
  const status=message=>{
    const e=el('relist-msg'); e.hidden=!message;e.textContent=message||'';
  };
  const savedIDs=()=>Array.from(selected);
  let snapshot=null, session=0, page='list', pending=null, polling=0, saving=false, filter='all', query='', busy=false, user='';
  let counter=0, reading=null, misses=0, watching=null;
  const methods=new WeakMap();
  const shippingTouched=new WeakSet();
  const selected=new Set(), drafts=new Map(), approved=new Set(), disposers=new Set();
  let deferred=[];
  const stateKey=()=> 'relist-v1:'+user;
  function connectedId(){
    try{return hasMercariDeviceCredential_()?localStorage.getItem(MERCARI_DEVICE_ID_KEY)||'':'';}
    catch(_){return '';}
  }
  const sameDevice=()=>!!user&&connectedId()===user;
  const current=(key)=>session===key&&dialog.open&&sameDevice();
  const rowBy=id=>snapshot?.items.find(row=>row.id===id);
  const getDraft=row=>{
    if(!drafts.has(row.id)) drafts.set(row.id,newDraft(row));
    return drafts.get(row.id);
  };
  function uncheck(id){selected.delete(id);approved.delete(id);}
  function pick(row){
    const old=drafts.get(row.id);
    if(old&&old.revision!==row.revision){
      if(!confirm('元の出品情報が変わりました。\n'+row.title+'\nこの商品の編集を破棄して最新の情報を使いますか？'))return false;
      drafts.delete(row.id);approved.delete(row.id);
    }
    selected.add(row.id);getDraft(row);return true;
  }
  const guard=row=>!row?'元の出品を確認できません。':
    pending?.ids.includes(row.id)?'Macの受付結果を確認中です。':blocked(row,snapshot.jobs,stale(snapshot));
  function remember(receipt) {
    if(!sameDevice())throw Error('接続端末を確認してください。');
    if(receipt) {
      const raw=JSON.stringify(receipt);
      if(localStorage.getItem(stateKey())!==null)throw Error('別の画面の受付を確認してください。');
      localStorage.setItem(stateKey(),raw);
      if(localStorage.getItem(stateKey())!==raw)throw Error('受付を記録できません。');
    } else if(pending&&localStorage.getItem(stateKey())===JSON.stringify(pending)) localStorage.removeItem(stateKey());
    pending=receipt;
  }
  function release() {
    ++counter;
    watching?.abort();
    watching=null;
    for(const stop of disposers)stop();
    disposers.clear();
  }
  const active=()=>snapshot?.jobs.some(j=>['queued','running'].includes(j.state));
  // 受付照合から開始。処理中だけMacの状態変化を待ち、確定・画面終了・連続失敗で停止。
  // 待機はGETだけ。手動照会・復帰時は古い待機を破棄し、保存は再送しない。
  const maxMisses=5;
  function schedule(immediate=false) {
    clearTimeout(polling);
    if(!dialog.open||page!=='history'||saving||busy||!sameDevice()||(!active()&&!pending))return;
    if(immediate) {
      if(document.visibilityState==='visible')void refresh({silent:true,now:true});
      return;
    }
    if(reading===counter||misses>=maxMisses)return;
    const seq=counter;
    const watch=active()&&!pending&&!misses&&/^[0-9a-f]{32}$/.test(snapshot.watch||'')?snapshot.watch:'';
    if(watch) {
      // Timers in background tabs can be suspended. Keep a single bounded read in flight.
      Promise.resolve().then(()=>{if(seq===counter)void refresh({silent:true,watch});});
    } else if(document.visibilityState==='visible'){
      polling=setTimeout(()=>seq===counter&&refresh({silent:true}),misses?5500:2200);
    }
  }
  const wake=()=>{
    if(document.visibilityState==='visible'){
      if(waiting)resumeSelection();
      else schedule(true);
    }else clearTimeout(polling);
  };
  function navigate(next) {
    release();page=next;body.replaceChildren();body.scrollTop=0;
    nav.replaceChildren();bar.replaceChildren();bar.hidden=true;
    for(const [key,label] of [['list','商品選択'],['edit','内容の確認'],['history','保存・販売履歴']]){
      const b=action(label,()=>{render(key);if(key==='history')wake();},'');
      b.setAttribute('aria-pressed',String(next===key));
      b.disabled=busy||saving||(key==='edit'&&!selected.size);
      nav.append(b);
    }
    schedule();
  }
  function footer(...entries){bar.hidden=false;bar.replaceChildren(...entries);}
  function render(next=page) {
    if(!snapshot||saving||busy)return;
    if(next==='edit'&&!selected.size)next='list';
    navigate(next);status('');
    if(next==='history')historyPage();
    else if(next==='edit')editPage();
    else listPage();
  }
  async function request(data,{suffix='',signal,beforeSend}={}) {
    const url=await getMercariServiceUrl(undefined,{signal});
    if(signal?.aborted||!sameDevice())throw Error('接続を確認してください。');
    const options={cache:'no-store',redirect:'error',signal};
    if(data)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json',
      'X-Operation-Id':data.operationId||createOperationId_('relist')},body:JSON.stringify(data)});
    const send=()=>{
      if(!sameDevice()||signal?.aborted)throw Error();
      beforeSend?.();
      return fetchWithTimeout(url+endpoint+suffix,options,data?90000:30000);
    };
    // Resolve the service before reserving. Never queue another tab's write.
    const locks=globalThis.navigator?.locks;
    const r=await (data&&locks?.request?locks.request('mercari-relist-write',{ifAvailable:true},lock=>{
      if(!lock)throw Error();
      return send();
    }):send());
    const reply=await readJsonResponse(r,'再出品');
    if(!r.ok||reply?.ok!==true) {
      const reasons={
        RELIST_BUSY:'ほかの処理の終了と端末の接続を確認してください。',
        RELIST_PRICE:'価格の変更結果を先にご確認ください。',
        RELIST_STOCK:'在庫の対応が重なっています。在庫表をご確認ください。',
        RELIST_DUPLICATE:'同名の下書き、または商品名と価格が同じ選択があります。下書きと選択内容をご確認ください。',
        RELIST_CONFLICT:'元の出品情報や保存履歴を読み直してください。'
      };
      const e=Error('受付を確認できません。');
      if(reply?.ok===false&&([400,401,403,413,422,429].includes(r.status)||
          r.status===409&&(data?.action==='save'&&Object.hasOwn(reasons,reply.code)||
            data?.action==='confirm'&&reply.code==='RELIST_CONFLICT'))){
        e.rejected=true;
        if(Object.hasOwn(reasons,reply.code))e.reason=reasons[reply.code];
      }
      throw e;
    }
    return reply;
  }
  async function refresh({ids, silent=false, watch='', now=false}={}) {
    if((now||!silent)&&watching){
      ++counter;watching.abort();watching=null;
    }
    if(reading===counter||saving||busy)return;
    clearTimeout(polling);
    if(!sameDevice()) {status('設定でこの端末とMacを接続してください。'); return;}
    const key=session,seq=++counter,old=page,started=Date.now();
    const wait=watch?new AbortController():null;
    watching=wait;
    reading=seq;
    if(!silent)misses=0;
    if(!silent)status('Macから元の出品情報を読み込んでいます…');
    try {
      const data=await request(null,wait?{suffix:'?watch='+watch,signal:wait.signal}:{});
      if(!current(key)||seq!==counter||saving||busy)return;
      if(!validList(data))throw Error();
      // Old or non-waiting servers should never get a tight loop of identical GET requests.
      if(wait&&data.watch===watch&&Date.now()-started<1000)delete data.watch;
      snapshot=data;
      if(pending&&pending.ids.every(id=>data.jobs.some(job=>job.operationId===pending.op&&job.id===id)))remember(null);
      misses=pending?misses+1:0;
      for(const id of selected) {
        const row=rowBy(id);
        if(guard(row)||drafts.get(id)?.revision!==row.revision) {
          uncheck(id);
        }
      }
      if(ids?.length&&pending)deferred=ids;
      if(!pending&&deferred.length){ids=deferred;deferred=[];}
      if(!pending&&ids?.length)for(const id of ids) {
        const row=rowBy(id);if(!guard(row)&&selected.size<20)pick(row);
      }
      const y=body.scrollTop;
      render(pending?'history':ids?.length&&selected.size?'edit':old);
      if(silent)body.scrollTop=y;
      if(pending&&deferred.length)status('前回の受付を確認後に、今回の選択を読み込みます。');
      else if(ids?.length&&ids.some(id=>!selected.has(id)))status('一覧にない商品や確認待ちの商品は選択から外しました。');
      if(stale(data))status('公式照合が古いか、取得時刻を確認できません。保存は停止中です。');
    } catch(_) {
      if(!current(key)||seq!==counter)return;
      ++misses;
      status(page==='history'&&(active()||pending)&&misses<maxMisses?
        '接続を確認中です。再送せず、保存結果を自動で読み直します。':
        '照合結果を取得できません。Macの接続を確認して読み直してください。');
      if(!snapshot)body.replaceChildren(action('再読込み',()=>refresh({ids})));
    } finally {
      if(watching===wait)watching=null;
      if(reading===seq)reading=null;
      // 成功時は render → navigate で次回を予約済み。古い画面からの応答は破棄。
      if(seq===counter&&current(key))schedule();
    }
  }

  // Only accept a Price Desk selection. Never pass credentials, arbitrary links,
  // draft fields or prior approvals between a web view and a home-screen app.
  function pasteSelection(){
    const group=node('div'), fallback=input(), help=field('長押しして選択を貼り付け',fallback);
    fallback.id='rl-paste-input';fallback.spellcheck=false;help.hidden=true;
    const key=session,seq=counter;
    const live=()=>current(key)&&seq===counter&&page==='list'&&!busy&&!saving;
    const receive=value=>{
      fallback.value='';
      if(!live())return;
      const ids=idsFromHash(text(value));
      if(!ids.length){
        status('価格改定から開いた画面で「選択をコピー」を押して、もう一度貼り付けてください。');
        return;
      }
      if(selected.size||pending){
        status('編集中の内容や受付結果を確認してから、再出品の準備を開き直してください。');
        return;
      }
      // Reopen through the regular account, receipt and eligibility checks.
      close();open(ids);
    };
    fallback.oninput=()=>{if(fallback.value)receive(fallback.value);};
    const paste=action('選択を貼り付け',async()=>{
      if(!live())return;
      let value;
      try{value=await navigator.clipboard.readText();}
      catch(_){
        if(live()){help.hidden=false;fallback.focus();}
        return;
      }
      receive(value);
    });
    paste.id='rl-paste';
    group.append(paste,help);
    return group;
  }
  function listPage() {
    const header=node('div',null,'rl-tools');
    const filters=select({all:'すべて',30:'30日以上',60:'60日以上',90:'90日以上',low:'最低価格に到達',quiet:'7日間でいいね増加なし',popular:'7日間でいいね増加',sale:'セール後も販売中',stop:'公開停止中'},filter);
    filters.setAttribute('aria-label','候補を絞り込む');
    const search=input(query); search.type='search'; search.placeholder='商品名で検索';search.setAttribute('aria-label','商品名で検索');
    const cards=node('div',null,'rl-stack');
    const summary=note(''),bulk=action('全選択',()=>toggle()),next=action('内容を確認',()=>render('edit'),'primary');
    const rows=()=>snapshot.items.filter(r=>{
      if(!text(r.title).normalize('NFKC').toLowerCase().includes(query.normalize('NFKC').toLowerCase()))return false;
      if(filter==='all')return true;
      if(filter==='low')return money(r.min)&&r.price<=r.min;
      if(filter==='quiet')return Number.isInteger(r.delta)&&r.delta<=0;
      if(filter==='popular')return Number.isInteger(r.delta)&&r.delta>0;
      if(filter==='sale')return r.unsold===true;
      if(filter==='stop')return r.status==='stop';
      return Number.isInteger(r.days)&&r.days>=Number(filter);
    });
    const allowed=()=>rows().filter(r=>!guard(r));
    const clearVisible=visible=>visible.length>0&&(visible.every(r=>selected.has(r.id))||
      selected.size>=20&&visible.some(r=>selected.has(r.id)));
    function update() {
      const visible=allowed();
      bulk.disabled=!visible.length;
      bulk.textContent=clearVisible(visible)?'選択解除':'全選択';
      next.disabled=!selected.size;
      next.textContent=selected.size+'件の内容を確認';
      nav.children[1].disabled=!selected.size;
      summary.textContent=rows().length+'件表示 ・ '+selected.size+'件選択 ／ 20件まで';
    }
    function toggle(){
      const shown=allowed(),clear=clearVisible(shown);
      for(const row of shown) {
        if(clear)uncheck(row.id);
        else if(selected.size<20)pick(row);
      }
      paint();
      status(!clear&&selected.size>=20&&shown.some(r=>!selected.has(r.id))?'一度に準備できるのは20件までです。':'');
    }
    function paint(){
      cards.replaceChildren();update();
      if(!rows().length)cards.append(note('該当する商品がありません。'));
      for(const row of rows()){
        const label=node('label',null,'rl-box rl-select');
        const check=node('input');check.type='checkbox';check.checked=selected.has(row.id);
        const reason=guard(row);check.disabled=!!reason;
        check.addEventListener('change',()=>{
          status('');
          if(check.checked) {
            if(guard(row)||selected.size>=20){check.checked=false;status('選択上限または照合状態をご確認ください。');return;}
            if(!pick(row))check.checked=false;
          } else uncheck(row.id);
          update();
        });
        const facts=node('div');
        facts.append(node('strong',row.title),node('p',yen(row.price)+'　'+(row.initialVerified?'初回出品 ':'初回記録 ')+yen(row.initial),'rl-price'));
        const info=[row.status==='stop'?'公開停止中':row.status==='cancel'?'キャンセル':'販売中',
          Number.isInteger(row.days)?row.days+'日':'経過日数不明',
          '最低 '+yen(row.min),
          'いいね '+(Number.isInteger(row.likes)?row.likes:'—'),
          '7日間 '+(Number.isInteger(row.delta)?(row.delta>0?'+':'')+row.delta:'未集計')];
        facts.append(note(info.join(' ・ ')));
        if(row.unsold)facts.append(note('セール後も販売中'));
        if(reason)facts.append(node('p',reason,'rl-alert'));
        label.append(check,facts);cards.append(label);
      }
    }
    filters.onchange=()=>{filter=filters.value;paint();};
    search.oninput=()=>{query=search.value.trim();paint();};
    header.append(search,filters);
    body.append(note('公式照合 '+fmtTime(snapshot.at)+'。商品を選んでも出品中のページは変わりません。'),pasteSelection(),header,summary,cards);
    footer(bulk,next);paint();
  }
  function picker(row, run) {
    const group=node('div',null,'rl-tools'), whole=!row, options={...modes};
    if(row) {
      options.initial=(row.initialVerified?'初回出品':'初回記録')+' '+yen(row.initial);
      options.current='現在 '+yen(row.price);
      options.discount='初回の90％ '+yen(priceFor(row,'discount'));
    }
    const mode=select(options,'current'), amount=priceInput('');
    amount.hidden=true;
    amount.setAttribute('aria-label','上乗せ額または指定価格');
    mode.setAttribute('aria-label',whole?'選択した商品に一括指定':'この商品の価格');
    if(row&&!money(row.initial)) {
      Array.from(mode.options).forEach(o=>{if(['initial','discount'].includes(o.value))o.disabled=true;});
    }
    mode.onchange=()=>{amount.hidden=!['plus','custom'].includes(mode.value);amount.placeholder=mode.value==='plus'?'上乗せ額（円）':'指定価格（円）';};
    const apply=action(whole?'一括適用':'適用',()=>run(mode.value,amount.value));
    group.append(mode,amount,apply);return group;
  }
  function shippingPicker(value,run,whole=false) {
    const group=node('div',null,'rl-tools');
    const mode=select({'':'配送方法を選択',...Object.fromEntries(shippingMethods.map(v=>[v,v])),custom:'その他（入力）'},
      !value||shippingMethods.includes(value)?value:'custom');
    mode.setAttribute('aria-label',whole?'配送方法をまとめて指定':'配送方法');
    const other=input(mode.value==='custom'?value:'');
    other.placeholder='配送方法を入力';other.setAttribute('aria-label',other.placeholder);
    other.hidden=mode.value!=='custom';
    const current=()=>mode.value==='custom'?text(other.value):mode.value;
    const apply=action('配送を一括適用',()=>{
      if(!current()||size(current())>90){status('配送方法を選ぶか入力してください。');return;}
      run(current());
    });
    mode.onchange=()=>{
      other.hidden=mode.value!=='custom';
      if(!whole)run(current());
    };
    other.oninput=()=>{if(!whole)run(current());};
    group.append(mode,other);
    if(whole)group.append(apply);
    return group;
  }
  function categoryPicker(row,d,change) {
    const leaf=Array.isArray(row.mercari_category)?text(row.mercari_category.at(-1)):'';
    const group=node('div');
    const paths=MERCARI_CATEGORY_OPTIONS.filter(o=>o.path.length&&o.path.at(-1)===leaf);
    if(leaf)group.append(note('元のカテゴリー　'+leaf));
    const path=input(d.mercari_category.join(' > '));
    path.placeholder='未設定なら下書き保存後に選択';
    if(paths.length){
      const match=paths.find(o=>o.path.join(' > ')===path.value);
      const options=select({'':'候補から選択',...Object.fromEntries(paths.map(o=>[o.key,o.label]))},match?.key||'');
      options.onchange=()=>{
        d.mercari_category=[...(paths.find(o=>o.key===options.value)?.path||[])];
        path.value=d.mercari_category.join(' > ');change();
      };
      group.append(field('元の名前と一致する候補',options));
      path.addEventListener('input',()=>{options.value='';});
    }
    path.oninput=()=>{d.mercari_category=path.value.split(/[>＞]/).map(text).filter(Boolean);change();};
    group.append(field('カテゴリー（階層を > で区切る）',path));
    return group;
  }
  // Only selected, active items need a lookup. Process them one at a time and stop on
  // navigation. An edit (including choosing a blank/custom option) always takes priority.
  async function fillShipping(entries) {
    if(!entries.length)return;
    const key=session,seq=counter,ctrl=new AbortController();
    disposers.add(()=>ctrl.abort());
    const live=()=>!ctrl.signal.aborted&&current(key)&&counter===seq&&page==='edit'&&!saving;
    for(const {row,d,mode,change} of entries){
      if(!live())return;
      const eligible=()=>drafts.get(row.id)===d&&selected.has(row.id)&&!guard(row)&&
        d.revision===row.revision&&!methods.has(d)&&!shippingTouched.has(d)&&!d.mercari_shipping;
      if(!eligible())continue;
      const original=mode.options[0].textContent;
      mode.options[0].textContent='配送方法を確認中…';
      try{
        const suffix='/shipping?'+new URLSearchParams({id:row.id,revision:row.revision});
        const result=await request(null,{suffix,signal:ctrl.signal});
        if(!live())return;
        if(!eligible()||mode.value!==''||result.id!==row.id||result.revision!==row.revision||
            !shippingMethods.includes(result.method))continue;
        mode.value=result.method;
        d.mercari_shipping=result.method;
        change();
      }catch(_){
        // Keep manual selection available. Do not infer a method from the fee payer.
      }finally{mode.options[0].textContent=original;}
    }
  }
  function editPage() {
    const lookups=[];
    body.append(note('元の出品は変わりません。実物・価格・配送を確認した商品だけ、Macで下書きに保存します。'));
    if(selected.size>1){
      const batch=box();batch.append(node('strong','選択した商品の価格をまとめて変更'),picker(null,(mode,n)=>{
        const pairs=savedIDs().map(id=>[id,priceFor(rowBy(id),mode,n)]);
        if(pairs.some(([,v])=>!v)){status('初回記録がない商品、または指定できない価格があります。個別に指定してください。');return;}
        for(const [id,v] of pairs){drafts.get(id).price=v;approved.delete(id);}
        render('edit');
      }),note('初回記録額は初めて確認した金額です。90％は1円未満切り捨てです。'));
      batch.append(node('strong','配送方法をまとめて指定'),shippingPicker('',value=>{
        for(const id of selected){const d=drafts.get(id);shippingTouched.add(d);d.mercari_shipping=value;approved.delete(id);}
        render('edit');status(selected.size+'件の配送を「'+value+'」に設定しました。');
      },true));
      body.append(batch);
    }
    const send=action('保存内容を確認',submit,'primary');
    function count(){
      const manual=savedIDs().some(id=>methods.get(drafts.get(id)));
      const ready=savedIDs().filter(id=>approved.has(id)&&!guard(rowBy(id))&&!problem(drafts.get(id),rowBy(id))).length;
      send.disabled=ready!==selected.size||!!pending||busy||saving;
      send.textContent=pending?'先に保存・販売履歴をご確認ください':manual?'元の出品をメルカリで操作':ready===selected.size?ready+'件を下書き保存':ready+' / '+selected.size+'件 確認済み';
    }
    for(const id of selected)body.append(editorCard(rowBy(id),count,lookups));
    body.append(note('個別に購入・取引中でないことを確かめてから公開してください。二重出品や検索順位を上げるための繰り返し再出品は避けてください。'));
    footer(action('商品選択',()=>render('list')),send);count();
    if(selected.size===1)body.querySelector('details').open=true;
    void fillShipping(lookups);
  }
  function editorCard(row,count,lookups) {
    const d=getDraft(row), card=node('details',null,'rl-box rl-card');
    const top=node('summary'), name=node('strong'), price=node('span',null,'rl-price');
    top.append(name,price);card.append(top);
    const content=node('div',null,'rl-inner');card.append(content);
    const warning=node('p',null,'rl-alert'), approvedBox=node('label',null,'rl-check');
    const check=node('input');check.type='checkbox';check.checked=approved.has(row.id);
    approvedBox.append(check,node('span','実物・写真・価格・配送を確認しました'));
    const refreshApproval=()=>{
      const issue=methods.get(d)?'元の出品はご自身で操作してください。ほかの商品を下書き保存する場合は、この商品の選択を外してください。':guard(row)||problem(d,row);
      check.disabled=!!issue;
      if(issue){check.checked=false;approved.delete(row.id);}
      warning.textContent=issue;
      name.textContent=(check.checked?'確認済み　':'')+d.title;
      price.textContent=methods.get(d)?yen(row.price)+' ・ '+(methods.get(d)==='restart'?'元の出品を再開':'元の出品を改善'):yen(row.price)+' → '+yen(d.price);
      count();
    };
    const change=()=>{approved.delete(row.id);check.checked=false;refreshApproval();};
    check.onchange=()=>{if(check.checked)approved.add(row.id);else approved.delete(row.id);refreshApproval();};
    const old=node('details',null,'rl-compare');
    old.append(node('summary','元の出品情報を見る'),node('strong',row.title),note(row.description),
      note([row.mercari_category?.join(' > '),row.mercari_brand,row.mercari_size,row.mercari_condition,row.mercari_shipping,row.mercari_shipping_area].filter(Boolean).join(' ／ ')));
    const link=node('a','元の出品をメルカリで確認');link.href='https://jp.mercari.com/item/'+row.id;link.target='_blank';link.rel='noopener noreferrer';old.append(link);
    const routes={draft:'新しい下書きを作る'};
    if(row.status!=='cancel')routes.improve='今の出品を改善する';
    if(row.status==='stop')routes.restart='停止している出品を再開する';
    const method=select(routes,methods.get(d)||'draft'), manual=node('div'),guide=note('');
    const original=link.cloneNode(true);
    const copy=(label,key)=>action(label,async()=>{
      try {await navigator.clipboard.writeText(d[key]);status(label+'しました。');}
      catch(_){status('下の商品情報で長押ししてコピーしてください。');}
    });
    manual.append(guide,copy('商品名をコピー','title'),copy('説明文をコピー','description'),original);
    content.append(field('この商品の準備方法',method),manual,old,note((row.linked?'在庫番号あり':'在庫番号は未確認')+' ・ 自動値下げ '+(row.auto?'ON':'OFF')+' ・ 元の最低価格 '+yen(row.min)));
    const pricing=node('div'),shipping=node('div');content.append(pricing);
    if(row.history)content.append(note(row.history));
    const number=priceInput(d.price), low=node('p',null,'rl-alert');
    function priceChanged(){
      low.textContent=money(row.min)&&money(d.price)&&d.price<row.min?'元の最低価格を下回っています。金額を確認してください。':'';
    }
    number.oninput=()=>{d.price=priceFor(row,'custom',number.value);priceChanged();change();};
    pricing.append(node('h3','下書きの価格'),picker(row,(mode,n)=>{
      const p=priceFor(row,mode,n);
      if(!p){status('価格と初回の記録をご確認ください。');return;}
      d.price=p;number.value=p;status('');priceChanged();change();
    }),field('販売価格（円）',number),low);
    priceChanged();
    const title=input(d.title),desc=node('textarea');desc.rows=7;desc.value=d.description;
    const counts=note('');
    const updateCopy=()=>{d.title=title.value;d.description=desc.value;counts.textContent='商品名 '+size(d.title)+'/40字 ・ 説明文 '+size(d.description)+'/1,000字';};
    title.oninput=desc.oninput=()=>{updateCopy();change();};
    updateCopy();
    content.append(node('h3','商品情報'),field('商品名',title),field('説明文',desc),counts);
    if(text(row.suggestion)&&row.suggestion!==row.title)content.append(note('商品名案　'+row.suggestion),action('この商品名にする',()=>{title.value=row.suggestion;title.oninput();}));
    const pics=photoEditor(row,d,change,async result=>{
      title.value=result.title;desc.value=result.description;title.oninput();
    });
    card.ontoggle=()=>{if(card.open)pics.start();else pics.stop();};
    content.append(pics.area,shipping);
    shipping.append(node('h3','カテゴリー・配送'),categoryPicker(row,d,change));
    for(const [k,label] of [['mercari_brand','ブランド'],['mercari_size','サイズ'],['mercari_condition','商品の状態'],['mercari_shipping','配送方法'],['mercari_shipping_area','発送元の都道府県']]) {
      if(k==='mercari_shipping'){
        const picker=shippingPicker(d[k],value=>{shippingTouched.add(d);d[k]=value;change();});
        shipping.append(node('span',label,'rl-field'),picker);
        if(!d[k]&&row.status==='on_sale'&&/^[0-9a-f]{64}$/.test(row.revision)){
          lookups.push({row,d,mode:picker.querySelector('select'),change});
        }
        continue;
      }
      const options=k==='mercari_condition'?choices:k==='mercari_shipping_area'?areas:null;
      const x=options?select({'':'選択してください',...Object.fromEntries(options.map(v=>[v,v]))},options.includes(d[k])?d[k]:''):input(d[k]);
      x.oninput=()=>{d[k]=text(x.value);change();};
      shipping.append(field(label,x));
    }
    shipping.append(note('カテゴリーが空欄の場合、ブランドとサイズも保存後にメルカリで設定してください。送料の負担と発送日数は公開前に要確認です。'),warning,approvedBox);
    const setMode=()=>{
      const isDraft=method.value==='draft';
      pricing.hidden=shipping.hidden=!isDraft;
      manual.hidden=isDraft;
      if(isDraft)methods.delete(d);else methods.set(d,method.value);
      guide.textContent=method.value==='restart'
        ?'内容を確認し、メルカリの元の商品から出品を再開してください。自動で再開しません。'
        :'下の商品情報で文章を整え、コピーしてメルカリで編集してください。新しい下書きは作りません。';
      if(selected.size>1)guide.textContent+=' ほかの商品を下書き保存する場合は、この商品の選択を外してください。';
    };
    method.onchange=()=>{setMode();change();};
    setMode();refreshApproval();
    return card;
  }

  async function readProposalReceipt(url,operationId){
    const response=await fetchWithTimeout(url+'/prep/results?operationId='+encodeURIComponent(operationId),{cache:'no-store',redirect:'error'},18000);
    const data=await readJsonResponse(response,'改善案の結果');
    if(!response.ok||data?.ok!==true||!Array.isArray(data.results)||data.results.length!==1)throw Error();
    return data.results[0];
  }
  // Only an explicit request sends product photos to the existing preparation queue.
  // Retain the operation ID, not the pictures. Reopening checks the same receipt.
  async function aiProposal(row, draft, photos, audience, background, report, valid) {
    const prep=MercariPrep.relist;
    const images=photos.map(({base64,mediaType})=>({base64,mediaType}));
    const key='relist-prep-v1:'+user+':'+row.id;
    const digest=await prep.digestString(JSON.stringify([row.revision,images,audience,background]));
    const url=await prep.service();
    if(!valid())throw Error();
    const stored=localStorage.getItem(key),prev=JSON.parse(stored||'null'),productId='relist-'+row.id;
    if(stored!==null&&(!prev||typeof prev.operationId!=='string'||!/^prep-[A-Za-z0-9._:-]{1,155}$/.test(prev.operationId)||
        typeof prev.digest!=='string'||!/^[a-f0-9]{64}$/.test(prev.digest)))throw Error();
    if(prev&&prev.digest!==digest) {
      // A daily price change can also change row.revision. Check only the prior
      // operation and never process its text or background as the current proposal.
      const prior=await readProposalReceipt(url,prev.operationId);
      const unchanged=()=>valid()&&localStorage.getItem(key)===stored;
      if(!unchanged())return;
      if(prior?.ok!==true||prior.operationId!==prev.operationId||prior.productId!==productId)throw Error();
      const done=prior.status==='completed'?['none','completed','failed'].includes(prior.backgroundStatus)
        :['failed','expired'].includes(prior.status)&&prior.backgroundStatus==='none';
      if(!done){
        report('前回のAI処理が終わったか確認できません。再送せず、時間をおいて結果を確認してください。');return;
      }
      const label={completed:'完了',failed:'失敗',expired:'保管期限切れ'}[prior.status];
      if(!confirm('商品情報・写真・設定のいずれかが変わっています。\n前回のAI処理は「'+label+'」です。\n前の案を使わず、この端末の受付記録を消しますか？\n今の入力や写真は残ります。新たな生成は行いません。')){
        report('前回の受付記録を残しました。今の入力には反映していません。');return;
      }
      if(!unchanged())return;
      localStorage.removeItem(key);
      report('前回の受付記録を消しました。新しい案が必要な場合は「AIで改善案を作る」を押してください。');return;
    }
    const operationId=prev?.operationId||createOperationId_('prep');
    const job={operationId,productId,count:images.length,expectedDirect:background};
    let receipt;
    if(!prev) {
      if(!confirm('選択した写真で商品名と説明文'+(background?'、背景':'')+'の案を作成します。AI利用料が発生します。続けますか？')) {report('生成を取りやめました。');return;}
      if(await prep.legacyPending(images,audience)||!valid()||background&&!prep.canEdit(url))throw Error();
      const input=prep.prepInput({category:draft.mercari_category.at(-1)||'その他',prepBackground:background},images,audience);
      const payload={operationId,productId,...input,...(background?{coverMode:'edit-v1',coverPrompt:''}:{})};
      if(estimatePhotoPayloadBytes_(payload,'images')>30*1024*1024)throw Error();
      const {body,headers}=buildPhotoUpload_(url,payload,'images');
      if(!valid()||localStorage.getItem(key))throw Error();
      localStorage.setItem(key,JSON.stringify({digest,operationId}));
      const r=await fetchWithTimeout(url+'/prep',{method:'POST',redirect:'error',body,
        headers:{...headers,'X-Operation-Id':operationId}},120000);
      receipt=await readJsonResponse(r,'再出品の改善案');
      if(!r.ok){
        if(receipt?.ok===false&&[400,401,403,413,429].includes(r.status))localStorage.removeItem(key);
        throw Error();
      }
    }
    for(let n=0;n<60&&valid();n++){
      if(!receipt)receipt=await readProposalReceipt(url,operationId);
      const result=prep.resultPatch(job,receipt);
      if(!valid())return;
      if(result.status==='failed'){
        localStorage.removeItem(key);report('改善案を作成できませんでした。元の内容を保持しています。');return;
      }
      if(result.status==='unknown'||result.backgroundStatus==='unknown')throw Error();
      if(result.status==='completed'&&!['queued','processing'].includes(result.backgroundStatus)){
        const ai=sanitizeAiDataForSeason(prep.parseResult(result.text,photos.length),audience);
        const title=buildMercariTitle(ai),description=buildDescription(ai,'',title,audience);
        let backgroundBlob;
        if(background&&result.backgroundStatus==='completed'&&result.guide?.source===await prep.digestString(images[0].base64)) {
          const response=await fetchWithTimeout(url+'/prep/background?operationId='+encodeURIComponent(operationId)+'&format=edit-v1',{cache:'no-store',redirect:'error'},30000);
          if(response.ok&&response.headers.get('X-Cover-Mode')==='edit-v1'){
            const blob=await response.blob();
            if(blob.type==='image/png'&&blob.size>0&&blob.size<=12*1024*1024)backgroundBlob=blob;
          }
        }
        if(!valid())return;
        localStorage.removeItem(key);
        return {title,description,backgroundBlob,guide:result.guide,operationId};
      }
      report(result.status==='completed'?'背景を準備しています…':'写真から商品名と説明文を作成しています…');
      await new Promise(resolve=>setTimeout(resolve,4000));receipt=null;
    }
    if(valid())throw Error();
  }
  function photoEditor(row,d,change,replaceCopy){
    const area=node('div',null,'rl-images'), strip=node('div',null,'rl-strip');
    const title=node('h3'), info=note(''), tools=node('div',null,'rl-tools');
    const preview=node('div'), edits=node('div'), results=node('div');
    const add=input();add.type='file';add.multiple=true;add.accept='image/*';add.hidden=true;
    const file=action('写真を追加',()=>add.click()), reset=action('元の順に戻す',()=>{
      if(!confirm('追加や編集した写真も取り消し、元の写真に戻しますか？'))return;
      d.order=newDraft(row).order;changed();
    });
    const group=select({men:'メンズ',women:'レディース',other:'その他'},d.mercari_category.includes('レディース')?'women':d.mercari_category.includes('メンズ')?'men':'other');
    group.setAttribute('aria-label','AI用の分類');
    const generateBg=node('label',null,'rl-check'), bg=node('input');bg.type='checkbox';
    generateBg.append(bg,node('span','1枚目の背景も作成'));
    const aiButton=action('AIで改善案を作る',()=>work(true)),manual=action('1枚目の文字を編集',()=>work(false));
    const key='relist-prep-v1:'+user+':'+row.id;
    if(localStorage.getItem(key))aiButton.textContent='AIの結果を確認';
    const options=node('div',null,'rl-tools');options.append(group,generateBg);
    tools.append(add,file,reset,manual);
    area.append(title,strip,tools,options,aiButton,info,edits,preview,results);
    let mounted=false,gen=0,cover=null,abort=null,observer=null;
    const fetched=new Map(),handles=new Set();
    const live=()=>area.isConnected&&mounted&&sameDevice()&&dialog.open;
    const report=t=>{info.textContent=t;};
    function stop(){
      mounted=false;++gen;abort?.abort();observer?.disconnect();cover?.destroy();cover=null;
      for(const u of handles)URL.revokeObjectURL(u);
      handles.clear();fetched.clear();strip.replaceChildren();preview.replaceChildren();edits.replaceChildren();
    }
    disposers.add(stop);
    function changed(){stop();results.replaceChildren();change();start();}
    async function get(entry){
      if(typeof entry==='object')return new Blob([Uint8Array.from(atob(entry.base64),v=>v.charCodeAt(0))],{type:'image/jpeg'});
      if(!fetched.has(entry)) {
        const signal=abort.signal;
        fetched.set(entry,(async()=>{
          const url=await getMercariServiceUrl();
          if(!live()||signal.aborted)throw Error();
          const q=new URLSearchParams({id:row.id,revision:row.revision,n:String(entry)});
          const response=await fetchWithTimeout(url+endpoint+'/photo?'+q,{cache:'no-store',redirect:'error',signal},35000);
          if(!response.ok)throw Error();
          const blob=await response.blob();
          if(blob.type!=='image/jpeg'||!blob.size||blob.size>10485760)throw Error();
          return blob;
        })());
      }
      return fetched.get(entry);
    }
    function start(){
      if(mounted||!area.isConnected)return;
      mounted=true;abort=new AbortController();
      const ticket=gen, valid=()=>ticket===gen&&live();
      const load=async img=>{
        try{
          const blob=await get(d.order[Number(img.dataset.order)]);
          if(!valid())return;
          const url=URL.createObjectURL(blob);handles.add(url);img.src=url;
        }catch(_){if(valid())img.alt='写真を再確認';}
      };
      if(globalThis.IntersectionObserver)observer=new IntersectionObserver(entries=>{
        for(const e of entries)if(e.isIntersecting){observer.unobserve(e.target);load(e.target);}
      },{root:strip,rootMargin:'0px 90px'});
      title.textContent='出品写真　'+d.order.length+' / 20枚';
      report('左右にスクロールして写真を確認できます。');
      file.disabled=d.order.length>=20;
      for(const [idx,entry] of d.order.entries()){
        const tile=node('div',null,'rl-tile'),img=node('img');
        img.alt=(idx+1)+'枚目';img.dataset.order=idx;
        const move=target=>{const [value]=d.order.splice(idx,1);d.order.splice(target,0,value);changed();};
        const first=action('先頭へ',()=>move(0)),back=action('←',()=>move(idx-1)),forward=action('→',()=>move(idx+1));
        first.disabled=back.disabled=idx===0;forward.disabled=idx===d.order.length-1;
        back.setAttribute('aria-label',(idx+1)+'枚目を前へ');forward.setAttribute('aria-label',(idx+1)+'枚目を後ろへ');
        tile.append(img,node('span',idx+1+'枚目'),back,forward,first,action('外す',()=>{d.order.splice(idx,1);changed();}));
        strip.append(tile);if(observer)observer.observe(img);else load(img);
      }
    }
    add.onchange=async()=>{
      const files=[...add.files];add.value='';if(!files.length)return;
      if(files.length+d.order.length>20){report('写真は合計20枚までです。');return;}
      await locked(async valid=>{
        const additions=[];
        for(const f of files){
          if(!valid())return;
          const p=await processImage(f);additions.push({base64:p.base64HQ||p.base64});
        }
        if(valid()){d.order.push(...additions);changed();}
      },'写真を読み込めませんでした。');
    };
    async function locked(fn,failure){
      if(busy||saving||!live())return;
      const ticket=gen,owner=session;
      busy=true;body.inert=true;bar.inert=true;nav.inert=true;
      try{await fn(()=>live()&&ticket===gen);}
      catch(_){report(failure);}
      finally{
        if(owner!==session)return;
        busy=false;body.inert=false;bar.inert=false;nav.inert=false;
        if(localStorage.getItem(key))aiButton.textContent='AIの結果を確認';
        else aiButton.textContent='AIで改善案を作る';
      }
    }
    async function work(ai){
      if(!d.order.length||d.order.length>20){report('1〜20枚の写真を選んでください。');return;}
      await locked(async valid=>{
        const photos=[];const source=ai?d.order:d.order.slice(0,1);
        for(const entry of source){
          report('写真を読み込み中　'+(photos.length+1)+' / '+source.length);
          photos.push(await processImage(await get(entry)));
          if(!valid())return;
        }
        const result=ai?await aiProposal(row,d,photos,group.value,bg.checked,report,valid):null;
        if(!valid()||ai&&!result)return;
        if(result){
          const panel=box('rl-compare');panel.append(node('strong','AIの提案'),note(result.title),note(result.description),
            note('採寸・状態・動作確認・欠品の記載は元の情報と照合してください。'),
            action('商品名だけ反映',()=>replaceCopy({title:result.title,description:d.description})),
            action('説明文を反映',()=>{if(confirm('元の採寸や欠品の記載も置き換わります。反映後に実物と照合してください。'))replaceCopy({title:d.title,description:result.description});}));
          results.replaceChildren(panel);
          report(bg.checked&&!result.backgroundBlob?'背景は未確認です。元写真で文字を編集できます。':'提案を確認して必要な部分だけ反映してください。');
          if(!bg.checked)return;
        }else report('編集後に1枚目へ反映してください。');
        cover?.destroy();edits.replaceChildren();
        cover=MercariPrepCover.mount(edits,{photo:photos[0],productId:'relist-'+row.id,coverId:result?.operationId||'',
          manufacturer:d.mercari_brand,model:'',backgroundBlob:result?.backgroundBlob,guide:result?.guide,isCurrent:valid,
          onApply:async(replacement,okay)=>{
            if(!valid()||!okay()||busy||saving)return false;
            const base64=replacement.listingBase64HQ||replacement.base64HQ||replacement.listingBase64||replacement.base64;
            if(!base64)return false;
            d.order[0]={base64};
            const copyPreview=[...results.childNodes];changed();results.append(...copyPreview);report('1枚目に反映しました。');return true;
          }});
        await cover.ready;
      },ai?'改善案の受付または写真を確認できません。自動で再送していません。':'写真を開けませんでした。');
    }
    return {area,start,stop};
  }

  function historyPage(){
    const history=node('div',null,'rl-stack');
    body.append(note('最後の出品操作はご自身で行ってください。価格や自動値下げ、元の出品は変更されません。'),history);
    if(pending)history.append(node('p',misses<maxMisses?
      'Macの受付を確認中です。保存の再送は行いません。':
      'Macでの受付を確認できない商品があります。再送せず、保存状態を読み直してください。','rl-alert'));
    for(const j of snapshot.jobs){
      const card=box();
      card.append(node('strong',j.title||j.id),node('p',states[j.state],'rl-price'),note(fmtTime(j.at)));
      if(j.note)card.append(note(j.note));
      if(j.state==='saved')card.append(note('公開前に元の出品の取り下げ、送料・発送日数、写真を確認してください。'));
      history.append(card);
    }
    if(!snapshot.jobs.length&&!pending)history.append(note('再出品の下書き履歴はまだありません。'));
    body.append(node('h3','公開後の確認'));
    const links=Array.isArray(snapshot.links)?snapshot.links:[];
    if(!links.length)body.append(note('同一の現物か確認できる新しい出品はありません。'));
    for(const link of links) {
      if(!idOK(link?.id)||!idOK(link.newId)||link.id===link.newId||!text(link.revision)||!money(link.price))continue;
      const card=box();
      const hint='在庫表の切替はCodexで「再出品の在庫を引き継いで」と依頼してください。';
      const key='relist-confirm-v1:'+user+':'+link.id+':'+link.newId;
      const newest=node('a','新しい出品 '+link.newId);
      newest.href='https://jp.mercari.com/item/'+link.newId;newest.target='_blank';newest.rel='noopener noreferrer';
      card.append(node('strong',link.title),note(yen(link.price)+' ・ 元の出品 '+link.id),newest,
        note(link.linked?hint:'この確認で在庫表は変更されません。'));
      const confirmButton=action('同じ現物として記録する',async()=>{
        if(!sameDevice()||busy||saving||stale(snapshot)||localStorage.getItem(key))return;
        if(!confirm('元の出品と新しい出品は同じ現物ですか？\n'+link.title+'\n'+link.id+' → '+link.newId+'\n再出品履歴と販売結果だけを関連付けます。'))return;
        saving=true;confirmButton.disabled=true;
        let reserved=false;
        try{
          await request({action:'confirm',id:link.id,newId:link.newId,revision:link.revision},{beforeSend(){
            if(stale(snapshot)||localStorage.getItem(key)!==null)throw Error();
            localStorage.setItem(key,'pending');
            if(localStorage.getItem(key)!=='pending')throw Error();
            reserved=true;
          }});
          localStorage.setItem(key,'saved');
          saving=false;
          await refresh();
          status('履歴に記録しました。'+(link.linked?hint:''));
        }catch(e){
          if(!reserved||e.rejected){
            try{
              if(reserved&&localStorage.getItem(key)==='pending')localStorage.removeItem(key);
              confirmButton.disabled=!sameDevice()||stale(snapshot)||localStorage.getItem(key)!==null;
            }catch(_){}
            status(e.rejected?'記録できませんでした。履歴を読み直してください。':'記録の依頼は送信していません。接続とほかの画面の履歴をご確認ください。');
          }else status('結果を確認できません。再送せず、履歴を読み直してください。');
        }finally{saving=false;schedule();}
      });
      confirmButton.disabled=stale(snapshot)||!!localStorage.getItem(key);
      card.append(confirmButton);body.append(card);
    }
    body.append(node('h3','再出品の効果'));
    const effects=Array.isArray(snapshot.effects)?snapshot.effects:[];
    if(!effects.length)body.append(note('公開後の照合が終わると、ここに結果が表示されます。'));
    for(const effect of effects){
      const card=box();card.append(node('strong',effect.title),note(effect.summary));body.append(card);
    }
    footer(action('結果を読み直す',()=>refresh(),'primary'));
  }
  async function submit(){
    if(!sameDevice()||busy||saving||pending||!selected.size||selected.size>20)return;
    if(localStorage.getItem(stateKey())){status('別の画面の受付履歴を確認してください。');return;}
    const ids=savedIDs(),items=[];
    for(const id of ids) {
      const row=rowBy(id),draft=drafts.get(id);
      if(methods.get(draft)||!approved.has(id)||guard(row)||problem(draft,row)){status('元の出品と保存内容を再確認してください。');return;}
      items.push(draft);
    }
    const op=createOperationId_('relist'),payload={action:'save',operationId:op,items};
    if(new Blob([JSON.stringify(payload)]).size>30*1024*1024){status('追加した写真の合計容量が大きいため、商品を分けて保存してください。');return;}
    const below=items.filter(d=>money(rowBy(d.id).min)&&d.price<rowBy(d.id).min);
    const lines=items.map((d,i)=>[i+1+'. '+d.title,yen(d.price)+' ・ '+d.order.length+'枚 ・ '+d.mercari_shipping].join('\n'));
    if(!confirm(items.length+'件をメルカリの下書きに保存しますか？\n\n'+lines.join('\n')+
      (below.length?'\n元の最低価格を下回る商品が'+below.length+'件あります。':'')+
      '\n\n公開も元の出品の停止・削除も行いません。'))return;
    saving=true;nav.inert=true;body.inert=true;bar.inert=true;
    status('Macに下書き保存を依頼しています…');
    let acknowledged=false,reserved=false;
    try{
      const result=await request(payload,{beforeSend(){
        if(stale(snapshot))throw Error();
        remember({op,ids});reserved=true;
      }});
      acknowledged=result.operationId===op;
    }catch(e){
      if(!reserved){
        status('保存依頼は送信していません。入力と写真は残っています。接続とほかの画面の受付履歴をご確認ください。');return;
      }
      if(e.rejected){
        try{remember(null);}catch(_){status('受付記録を更新できません。履歴を読み直してください。');return;}
        status('保存を開始できませんでした。'+(e.reason||'履歴を読み直し、元の出品情報とMacへの接続を確認してください。'));return;
      }
    }finally{
      saving=false;nav.inert=false;body.inert=false;bar.inert=false;
    }
    selected.clear();drafts.clear();approved.clear();
    misses=0;
    render('history');status(acknowledged?'Macで受け付けました。保存結果を確認しています。':'結果が不明です。再送せず、保存状態だけ確認しています。');
    await refresh({silent:true});
  }
  // Keep only validated IDs in this tab while the existing connection flow runs.
  // Consume once on connection. A close, expiry or new handoff cancels the old one.
  const transferKey='relist-connect-v1', lifetime=30*60*1000;
  let waiting=null,connectionObserver=null,expiry=0;
  function forgetSelection(){
    clearTimeout(expiry);expiry=0;
    waiting=null;
    connectionObserver?.disconnect();connectionObserver=null;
    try{sessionStorage.removeItem(transferKey);}catch(_){}
    el('rl-setup-note')?.remove?.();
  }
  function waitingIDs(record){
    const age=Date.now()-record?.at;
    return Number.isSafeInteger(record?.at)&&age>=0&&age<lifetime&&typeof record.hash==='string'
      ?idsFromHash(record.hash):[];
  }
  function resumeSelection(){
    if(!waiting)return;
    const ids=waitingIDs(waiting);
    if(waiting.hash&&!ids.length){
      forgetSelection();
      if(dialog.open){
        body.replaceChildren();connectPage([]);
        status('選択の保持期限が過ぎました。価格改定から商品を選び直してください。');
      }
      return;
    }
    if(!connectedId())return;
    forgetSelection();
    if(dialog.open){++session;release();body.replaceChildren();dialog.close();}
    if(el('setup-screen')?.hidden===false)showScreen('main-screen');
    open(ids.length?ids:undefined);
  }
  function connectPage(ids,record){
    forgetSelection();
    const hash=ids?.length?'#relist='+ids.join(','):'';
    waiting={hash,at:record?.at??Date.now()};
    if(hash)try{sessionStorage.setItem(transferKey,JSON.stringify(waiting));}catch(_){}
    const held=waiting;
    if(globalThis.MutationObserver){
      connectionObserver=new MutationObserver(()=>{
        if(!el('main-screen').hidden)resumeSelection();
      });
      connectionObserver.observe(el('main-screen'),{attributes:true,attributeFilter:['hidden']});
    }
    const title=hash?'選択した'+ids.length+'件を引き継ぐ':'この画面をMacに接続';
    body.append(node('h3',title),note('この画面では出品AIの接続情報が見つかりません。'));
    if(hash){
      expiry=setTimeout(()=>{if(held===waiting)resumeSelection();},Math.max(1,lifetime+held.at-Date.now()));
      const panel=box(), result=note(''), fallback=input(hash);
      result.setAttribute('role','status');
      fallback.id='rl-copy-input';fallback.readOnly=true;
      const help=field('長押ししてすべてコピー',fallback);help.hidden=true;
      const copy=action('選択をコピー',async()=>{
        if(held!==waiting)return;
        if(!waitingIDs(held).length){resumeSelection();return;}
        try{await navigator.clipboard.writeText(hash);}
        catch(_){
          if(held===waiting){help.hidden=false;fallback.focus();fallback.select();}
          return;
        }
        if(held===waiting)result.textContent=ids.length+'件をコピーしました。接続済みの出品AIを開いてください。';
      },'primary');
      copy.id='rl-copy';
      panel.append(node('strong','いつもの出品AIで続ける'),note('① 選択をコピーします。商品IDだけがコピーされます。'),
        copy,help,result,note('② ホーム画面などから接続済みの「メルカリAI出品」を開きます。'),
        note('③ 「在庫」→「再出品の準備・履歴」→「選択を貼り付け」を押します。'));
      body.append(panel);
    }
    const setup=box(), connect=action('この画面で接続する',()=>{
      if(held!==waiting)return;
      if(hash&&!waitingIDs(held).length){resumeSelection();return;}
      if(connectedId()){resumeSelection();return;}
      dialog.close();body.replaceChildren();openSettings();
      if(hash&&waiting===held){
        const hint=node('p','再出品の'+ids.length+'件を選択中です。接続後、自動で内容の確認に戻ります。','note');
        hint.id='rl-setup-note';el('setup-note').after(hint);
      }
      el('auth-token-input').focus();
    });
    connect.id='rl-connect';
    setup.append(node('strong','端末接続コードをお持ちの場合'),
      note(hash?'この画面で接続すると、選んだ商品に自動で戻ります。選択はこのタブで30分間保持します。':'出品AIの設定でMacに接続すると、再出品に戻ります。'),connect);
    body.append(setup);
    resumeSelection();
  }
  function close(){
    if(saving){status('送信の結果が返るまでお待ちください。');return;}
    if((busy||drafts.size)&&!confirm('この画面の編集内容は破棄されます。Macで受け付けた処理は継続します。閉じますか？'))return;
    forgetSelection();
    ++session;clearTimeout(polling);release();
    busy=false;body.inert=false;bar.inert=false;nav.inert=false;
    body.replaceChildren();nav.replaceChildren();bar.replaceChildren();dialog.close();
    selected.clear();drafts.clear();approved.clear();snapshot=null;pending=null;deferred=[];user='';
  }
  function open(ids,record){
    if(dialog.open)return;
    ++session;user=connectedId();
    page='list';query='';filter='all';misses=0;
    status('');
    dialog.showModal();el('relist-heading').focus();
    if(!sameDevice()) {connectPage(ids,record);return;}
    forgetSelection();
    try {
      pending=JSON.parse(localStorage.getItem(stateKey())||'null');
      if(pending&&(!Array.isArray(pending.ids)||!pending.ids.length||pending.ids.length>20||
          new Set(pending.ids).size!==pending.ids.length||!pending.ids.every(idOK)||!text(pending.op)))throw Error();
    }catch(_){status('前回の受付を確認できません。重複を避けるため停止しました。');return;}
    if(pending)page='history';
    refresh({ids});
  }
  dialog.oncancel=e=>{e.preventDefault();close();};
  el('relist-open').addEventListener('click',()=>open(waitingIDs(waiting),waiting));
  el('relist-close').addEventListener('click',close);
  function fromDesk(){
    if(!location.hash.startsWith('#relist='))return;
    const ids=idsFromHash(location.hash);
    history.replaceState(history.state,'',location.pathname+location.search);
    if(waiting&&dialog.open)close();
    if(ids.length)open(ids);
    else forgetSelection();
  }
  window.addEventListener('hashchange',fromDesk);
  document.addEventListener('visibilitychange',wake);
  for(const event of ['pageshow','online','focus'])window.addEventListener(event,wake);
  window.addEventListener('storage',resumeSelection);
  if(location.hash.startsWith('#relist='))fromDesk();
  else if(!location.hash){
    let record;
    try{record=JSON.parse(sessionStorage.getItem(transferKey)||'null');}catch(_){}
    const ids=waitingIDs(record);
    if(ids.length)open(ids,record);
    else if(record)forgetSelection();
  }
})();
