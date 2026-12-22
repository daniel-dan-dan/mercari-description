/* 公式の取得はMacの既存の朝の照合で行う。ここでは端末内の点検と本人用の表示だけ。 */
(() => {
  'use strict';
  const tabs = {today:'先に確認', stock:'在庫候補', titles:'商品名・分類', comments:'コメント',
    style:'文体', sales:'販売実績', watch:'仕入れ条件'};
  const messages = {
    UNAUTHORIZED:'設定からこの端末とMacの接続をご確認ください。',
    INPUT:'入力した内容をご確認ください。',
    RULE:'型番は英字と数字を含む公開型番です。サイズや重複、上限額もご確認ください。',
    CONFLICT:'ほかの端末で変更されています。再読込してご確認ください。',
    STALE:'照合から26時間を過ぎました。次の公式照合後にご確認ください。',
    NOT_OWNED:'直近の通常照合で本人の商品と確認できたIDを指定してください。',
    UNAVAILABLE:'Macの照合結果を読み込めません。照合中の場合は少し待ってから再読込してください。',
  };
  const isMap = value => !!value && typeof value === 'object' && !Array.isArray(value);
  const listing = id => /^m[0-9]{8,20}$/.test(id) ? 'https://jp.mercari.com/item/' + id : '';
  function compareFields(item) {
    const out = {};
    for (const name of ['title','description','mercari_brand','mercari_size','mercari_category','mercari_condition']) {
      out[name] = String(item[name] ?? '');
    }
    return out;
  }
  function contains(value, query) {
    if (!query) return true;
    if (value && typeof value === 'object') return Object.values(value).some(x => contains(x,query));
    return String(value).normalize('NFKC').toLowerCase().includes(query);
  }
  function display(key,value) {
    if (typeof value !== 'number') return String(value ?? '未確認');
    const label = value.toLocaleString('ja-JP');
    if (/^(1枚目の候補|番号)$/.test(key)) return label + '枚目';
    if (/価格$|売価中央値|仕入れ上限|差額$|円）$|利益中央値|過去の最安$/.test(key)) return label + '円';
    return label;
  }
  async function request(body, signal, io) {
    const timeout = new AbortController();
    const cancel = () => timeout.abort();
    const timer = setTimeout(cancel, 26000);
    signal.addEventListener('abort', cancel, {once:true});
    try {
      if (signal.aborted) throw Error();
      const url = await io.getUrl(undefined, {signal:timeout.signal});
      if (timeout.signal.aborted) throw Error();
      const opts = {signal:timeout.signal, cache:'no-store', redirect:'error'};
      if (body) Object.assign(opts,{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
      const response = await io.fetch(url + '/inventory/phone',opts,15000);
      const value = await io.json(response,'照合結果');
      if (!response.ok || value?.ok !== true) {
        const code = Object.hasOwn(messages,value?.code) ? value.code : 'UNAVAILABLE';
        throw Object.assign(Error(), {code});
      }
      return value;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort',cancel);
    }
  }
  const api = {compareFields, contains, listing, display, request};
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!globalThis.document || globalThis.__MERCARI_TEST__) return;
  const dialog = el('phone-assist');
  const info = el('phone-info'), nav = el('phone-tabs'), panel = el('phone-panel');
  const status = el('phone-notice'), close = el('phone-close');
  const scroller = dialog.querySelector('.pa-scroll');
  const io = {getUrl:getMercariServiceUrl, fetch:fetchWithTimeout, json:readJsonResponse};
  let session, state, tab, writing = false, uncertain = false;
  const node = (tag,text,cls) => {
    const element=document.createElement(tag);
    if (cls) element.className=cls;
    if (text !== undefined) element.textContent=text;
    return element;
  };
  const button = (text,fn,cls='') => {
    const b=node('button',text,'btn ' + cls);
    b.type='button';
    b.addEventListener('click',fn);
    return b;
  };
  const note = text => node('p',text,'pa-note');
  const notice = text => { status.hidden=!text; status.textContent=text || ''; };
  const reason = error => messages[error?.code] || 'Macへの接続を確認して、再度お試しください。';
  const time = stamp => new Date(stamp).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const live = controller => session===controller && !controller.signal.aborted && dialog.open;
  function reset() {
    session?.abort();
    session = null;
    state = null;
    writing = uncertain = false;
    info.replaceChildren();
    nav.replaceChildren();
    panel.replaceChildren();
    notice('');
  }
  function open(title) {
    reset();
    session=new AbortController();
    el('phone-heading').textContent=title;
    if (!dialog.open) dialog.showModal();
    close.disabled=false;
    scroller.scrollTop=0;
    return session;
  }
  function end() {
    if (writing) return;
    dialog.close();
    reset();
  }
  close.addEventListener('click',end);
  dialog.addEventListener('cancel',e => { e.preventDefault(); end(); });
  window.addEventListener('pagehide',() => {
    if (dialog.open) { writing=false; end(); }
  });

  function copy(text) {
    return button('コピー',async event => {
      const b=event.currentTarget;
      try { await navigator.clipboard.writeText(text); b.textContent='コピー済み'; }
      catch { b.textContent='長押しでコピー'; }
    },'small');
  }
  function valueLine(key,value) {
    const row=node('div',undefined,'pa-line');
    const content=node('span',display(key,value));
    row.append(node('span',key),content);
    if (key==='商品ID' && listing(value)) {
      const link=node('a',value);
      link.href=listing(value);
      link.target='_blank';
      link.rel='noopener noreferrer';
      content.replaceChildren(link);
    }
    if (['商品名案','返信案（未送信）'].includes(key) && value) {
      row.classList.add('pa-highlight');
      content.append(copy(value));
    }
    return row;
  }
  function details(key,rows,query,depth) {
    const group=node('details',undefined,'pa-group');
    const list=Array.isArray(rows);
    const shown=list ? rows.filter(row=>contains(row,query)) : rows;
    group.append(node('summary',key + (list ? '（'+shown.length+'）' : '')));
    const inside=node('div',undefined,'pa-inside');
    group.append(inside);
    let ready=false;
    const fill=()=>{
      if (ready || !group.open) return;
      ready=true;
      if (list) {
        if (!shown.length) inside.append(note(query ? '該当する項目はありません。':'該当なし'));
        for (const item of shown) {
          const entry=node('article',undefined,'pa-entry');
          if (isMap(item)) render(entry,item,'',depth+1);
          else entry.textContent=String(item);
          inside.append(entry);
        }
      } else render(inside,rows,query,depth+1);
    };
    group.addEventListener('toggle',fill);
    group.open=!!query || (depth===0 && list && shown.length>0 && shown.length<=3);
    fill();
    return group;
  }
  function render(target,data,query='',depth=0) {
    if (!isMap(data) || !Object.keys(data).length) { target.append(note('確認できる情報はありません。')); return; }
    for (const [key,value] of Object.entries(data)) {
      if (Array.isArray(value) && value.length && value.every(x=>typeof x!=='object')) {
        target.append(valueLine(key,value.join('、')));
      } else if (Array.isArray(value) || isMap(value)) target.append(details(key,value,query,depth));
      else target.append(valueLine(key,value));
    }
  }
  function field(parent,label,options,initial='',hint='') {
    const wrap=node('label',label,'pa-field');
    const control=node(options?'select':'input');
    if (options) {
      control.append(new Option('選択してください',''));
      options.forEach(v=>control.append(new Option(v,v)));
    } else {
      control.placeholder=hint;
      control.maxLength=32;
      control.autocomplete='off';
    }
    control.value=initial;
    wrap.append(control);
    parent.append(wrap);
    return control;
  }
  function checkbox(parent,label,checked) {
    const wrap=node('label',undefined,'pa-check'),control=node('input');
    control.type='checkbox';
    control.checked=!!checked;
    wrap.append(control,document.createTextNode(label));
    parent.append(wrap);
    return control;
  }
  function lock(locked) {
    writing=locked;
    close.disabled=locked;
    for (const x of dialog.querySelectorAll('button:not(#phone-close),input,select')) x.disabled=locked;
  }
  async function record(body,success) {
    if (writing || uncertain) return;
    const controller=session;
    lock(true);
    notice('Macに記録しています…');
    scroller.scrollTop=0;
    try {
      const reply=await request(body,controller.signal,io);
      if (!live(controller)) return;
      if (body.action==='watch') {
        if (!Array.isArray(reply.rules) || !reply.revision) throw Error();
        state.rules=reply.rules;
        state.revision=reply.revision;
      } else {
        if (!isMap(reply.covers) || !reply.coverVersion) throw Error();
        state.covers=reply.covers;
        state.coverVersion=reply.coverVersion;
      }
      lock(false);
      showTab(tab);
      notice(success);
    } catch (error) {
      if (!live(controller)) return;
      lock(false);
      uncertain=!['RULE','NOT_OWNED','INPUT'].includes(error?.code);
      if (uncertain) {
        panel.replaceChildren();
        nav.replaceChildren();
        notice(error?.code==='CONFLICT' ? reason(error) : '記録結果が未確認です。再送せず、再読込して内容をご確認ください。');
      } else notice(reason(error));
    }
  }
  function watchEditor(target) {
    const box=node('div',undefined,'pa-box');
    const rules=state.rules;
    box.append(node('h3','登録中の条件　'+rules.length+' / 5'),
      note('型番、またはブランドと種類を指定します。朝の照合で公開商品を検索し、候補だけを表示します。購入は行いません。'));
    const editor=node('div');
    function change(index) {
      editor.replaceChildren();
      const old=rules[index] || {};
      const model=field(editor,'型番',null,old.model,'英字と数字を含む型番');
      const brand=field(editor,'ブランド',state.options.brand,old.brand);
      const kind=field(editor,'種類',state.options.kind,old.kind);
      const size=field(editor,'サイズ（任意）',null,old.size,'例　M');
      const condition=field(editor,'状態（任意）',state.options.condition,old.condition);
      const price=field(editor,'仕入れ上限（円）',null,old.max_price || '','300〜9,999,999');
      price.inputMode='numeric';
      const working=checkbox(editor,'動作確認の記載があるもの',old.working);
      const full=checkbox(editor,'付属品完備の記載があるもの',old.completeness);
      editor.append(button('この条件を保存',()=>{
        const next={max_price:Number(price.value.normalize('NFKC').trim())};
        if (!Number.isInteger(next.max_price) || next.max_price<300 || next.max_price>9999999) {
          price.focus(); price.setCustomValidity('300〜9,999,999円で指定してください'); price.reportValidity(); return;
        }
        for (const [k,c] of Object.entries({model,brand,kind,size,condition})) {
          if (c.value.trim()) next[k]=c.value.trim();
        }
        if (!next.model && !(next.brand && next.kind)) {
          model.focus(); model.setCustomValidity('型番か、ブランドと種類を指定してください'); model.reportValidity(); return;
        }
        if (working.checked) next.working=true;
        if (full.checked) next.completeness='完備記載';
        const updated=rules.slice();
        updated[index]=next;
        record({action:'watch',revision:state.revision,rules:updated},'仕入れ条件を保存しました。次の朝の照合から反映されます。');
      },'primary'),button('キャンセル',()=>editor.replaceChildren()));
      for (const x of [price,model]) x.addEventListener('input',()=>x.setCustomValidity(''));
      model.focus();
    }
    rules.forEach((r,i)=>{
      const card=node('div',undefined,'pa-rule');
      const title=[r.model,r.brand,r.kind,r.size,r.condition,r.working && '動作確認',r.completeness].filter(Boolean).join(' ');
      card.append(node('strong',title),node('p','上限 '+r.max_price.toLocaleString('ja-JP')+'円'),
        button('編集',()=>change(i),'small'),button('解除',()=>{
          if (confirm('「'+title+'」の仕入れ条件を解除しますか？')) {
            record({action:'watch',revision:state.revision,rules:rules.filter((_,j)=>i!==j)},'この条件を解除しました。');
          }
        },'small'));
      box.append(card);
    });
    if (rules.length<5) box.append(button('条件を追加',()=>change(rules.length)));
    box.append(editor);
    target.append(box,node('h3','前回の照合時点の候補'));
  }
  function coverEditor(target) {
    const box=node('details',undefined,'pa-group');
    box.append(node('summary','1枚目の背景・文字を記録'));
    const inside=node('div',undefined,'pa-inside');
    box.append(inside);
    inside.append(note('ご自身の商品IDを指定してください。写真は送信しません。実績の集計には次の通常照合で反映されます。'));
    const id=field(inside,'メルカリの商品ID',null,'','mで始まる商品ID');
    const existing=note('');
    inside.append(existing);
    const text=field(inside,'文字入れ',['あり','なし']);
    const background=field(inside,'背景',state.options.background);
    const feedback=note('');
    id.addEventListener('input',()=>{
      const value=state.covers[id.value.trim()];
      existing.textContent=listing(id.value.trim()) ? (value ? '登録済み　'+value : '登録なし') : '';
    });
    inside.append(button('写真の種類を記録',()=>{
      const mid=id.value.trim();
      if (!listing(mid) || !text.value || !background.value) { feedback.textContent='商品ID、文字入れ、背景を指定してください。'; return; }
      if (state.covers[mid] && !confirm('登録済みの「'+state.covers[mid]+'」を変更しますか？')) return;
      record({action:'photo',coverVersion:state.coverVersion,id:mid,text:text.value,background:background.value},'1枚目の種類を記録しました。');
    }),feedback);
    if (Object.keys(state.covers).length) inside.append(details('記録済み',Object.entries(state.covers).map(([商品ID,種類])=>({商品ID,種類})),'',1));
    target.append(box);
  }
  function showTab(key) {
    tab=key;
    panel.replaceChildren();
    notice('');
    for (const b of nav.children) b.setAttribute('aria-pressed',String(b.dataset.key===key));
    if (key==='watch') watchEditor(panel);
    if (key==='sales') coverEditor(panel);
    const source=state.report.sections[key];
    const rows=node('div');
    if (Object.values(source).some(x=>Array.isArray(x) && x.some(isMap))) {
      const search=node('input',undefined,'pa-search');
      search.type='search';
      search.placeholder='一覧を絞り込む';
      search.setAttribute('aria-label',search.placeholder);
      search.autocomplete='off';
      search.addEventListener('input',()=>{
        rows.replaceChildren();
        render(rows,source,search.value.normalize('NFKC').toLowerCase().trim());
      });
      panel.append(search);
    }
    render(rows,source);
    panel.append(rows);
    scroller.scrollTop=0;
  }
  async function dashboard(next='today') {
    if (writing) return;
    const controller=open('公式照合・販売分析');
    const reload=button('再読込',()=>dashboard(tab || 'today'),'small');
    const stamp=node('strong','Macに接続中…');
    const line=node('div',undefined,'pa-line');
    line.append(stamp,reload);
    info.append(line,note('毎朝の照合結果をMacから読み込みます。再読込ではメルカリの再取得は行いません。'));
    reload.disabled=true;
    try {
      const data=await request(null,controller.signal,io);
      if (!live(controller)) return;
      if (!isMap(data.report) || !Number.isFinite(Date.parse(data.report.at)) ||
          !Object.keys(tabs).every(k=>isMap(data.report.sections?.[k])) || !Array.isArray(data.rules) ||
          !isMap(data.options) || !isMap(data.covers) || !data.revision || !data.coverVersion) throw Error();
      state=data;
      stamp.textContent='照合　'+time(data.report.at);
      if (data.stale) info.append(node('p','26時間以上前の記録です。最新の状況をご確認ください。','pa-warning'));
      for (const [key,label] of Object.entries(tabs)) {
        const b=button(label,()=>showTab(key));
        b.dataset.key=key;
        nav.append(b);
      }
      showTab(next);
    } catch (error) {
      if (!live(controller)) return;
      stamp.textContent='照合結果は未取得';
      notice(reason(error));
    } finally {
      if (live(controller)) reload.disabled=false;
    }
  }
  async function review() {
    const controller=open('出品前の点検');
    const source=phoneReviewSource_();
    if (!source) { notice('処理が終わってから、もう一度お試しください。'); return; }
    info.append(note('写真はこの端末内で点検します。商品名などの入力内容はご自身のMacの照合結果と比較します。下書き保存や出品は行いません。'));
    const text=node('section',undefined,'pa-box'),photo=node('section',undefined,'pa-box');
    const progress=note('写真を確認しています…'),compare=note('商品名を確認しています…');
    text.append(node('h3','商品名・カテゴリ'),compare);
    photo.append(node('h3','写真の点検'),progress);
    panel.append(text,photo);
    async function suggest() {
      if (!source.item.title) { compare.textContent='商品名を入力すると比較できます。'; return; }
      try {
        const data=await request({action:'suggest',item:compareFields(source.item)},controller.signal,io);
        if (!live(controller)) return;
        compare.textContent=time(data.at)+' の照合結果を使用';
        const title=positiveTitleText_(data.advice.商品名案);
        if (title && title!==source.item.title && normalizeMercariTitle(title)===title) {
          text.append(node('p',title,'pa-title'),button('この商品名を使う',()=>{
            if (source.applyTitle(title)) end();
            else { notice('編集中の商品が変わりました。もう一度点検してください。'); scroller.scrollTop=0; }
          },'primary'));
        }
        const advice={...data.advice};
        if (title) advice.商品名案=title;
        else delete advice.商品名案;
        render(text,advice);
      } catch (error) {
        if (live(controller)) compare.textContent=reason(error);
      }
    }
    async function photos() {
      try {
        const images=source.images();
        if (!images.length) { progress.textContent='写真を追加すると点検できます。'; return; }
        const result=await MercariPhonePhotos.audit(images,{signal:controller.signal,onProgress:(n,total)=>{
          if (live(controller)) progress.textContent='写真を点検中　'+n+' / '+total;
        }});
        if (!live(controller)) return;
        progress.textContent='写真の順番は変えていません。'+(images.length>20?'下書き保存は20枚までです。':'');
        render(photo,result);
      } catch {
        if (live(controller)) progress.textContent='写真を読み込めません。元の写真や文字入れをご確認ください。';
      }
    }
    await Promise.all([photos(),suggest()]);
  }
  el('phone-assist-open').addEventListener('click',()=>dashboard());
  el('phone-review-open')?.addEventListener('click',review);
})();
