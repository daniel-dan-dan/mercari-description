// Seller's inspection notes stay with a single product on this device. A
// recognition result is never sent to a separate transcription or AI service.
(() => {
  'use strict';
  const labels = { condition: '状態', accessories: '付属品', operation: '動作確認', review: '振り分け待ち（説明文には入りません）' };
  const examples = { condition: '右側に目立つ傷あり', accessories: 'リモコン付き、説明書なし', operation: '通電のみ確認', review: '必要な内容を上の欄に移してください' };
  const limit = 500;
  function clean(value) {
    return typeof value === 'string' ? value.trim().slice(0, limit) : '';
  }
  function normalize(notes) {
    return Object.fromEntries(Object.keys(labels).map(k => [k, clean(notes?.[k])]));
  }

  let current = normalize();
  let controls = null;
  function collect() { return normalize(current); }
  function hasNotes() { return Object.values(collect()).some(Boolean); }
  function restore(notes) {
    controls = null;
    current = normalize(notes);
  }
  function mount(bar, onChange) {
    const box = document.createElement('details');
    box.className = 'other-review-panel';
    const summary = document.createElement('summary');
    const fields = {};
    box.appendChild(summary);
    const refresh = () => {
      summary.textContent = '状態・付属品・動作確認' + (current.review ? '（要確認）' : hasNotes() ? ' ✓' : '');
      fields.review.parentNode.hidden = !current.review;
    };
    controls = {box, fields, onChange, refresh};
    for (const [key, label] of Object.entries(labels)) {
      const row = document.createElement('label');
      row.textContent = label;
      const field = fields[key] = document.createElement('textarea');
      field.id = 'prep-voice-' + key;
      field.rows = 2;
      field.placeholder = examples[key];
      field.maxLength = limit;
      field.value = current[key];
      field.addEventListener('input', () => {
        if (controls?.box !== box || !box.isConnected) return;
        current[key] = field.value;
        refresh();
        onChange();
      });
      row.appendChild(field);
      box.appendChild(row);
    }
    box.open = Boolean(current.review);
    refresh();
    bar.appendChild(box);
  }

  // Keep all negations. Only remove a heading, never a meaningful predicate
  // such as 「動作確認していない」. Unclassified words stay out of buyer copy.
  const heading = /^(状態|コンディション|付属品|同梱品|動作確認|動作は)[\s:：、]*/;
  const operation = /通電|動作|起動|作動|稼働|電源(?:は|が|を)?(?:入|つ|付|確|オン|ON|のみ|だけ)|動きます|動きました/i;
  const damage = /傷|キズ|きず|汚れ|破[れ損]|ひび(?:割れ)?|ヒビ|亀裂|割れ|欠け|欠損|裂け|がたつき|ガタつき|変形|シミ|しみ|擦れ|スレ|色褪せ|色あせ|ほつれ|剥がれ|へこみ|毛玉|使用感/;
  const missing = /(?:欠品(?:してい(?:ます|る))?|紛失(?:しました)?|別売(?:り)?|なし|無し|ありません(?:でした)?|ございません|(?:付属|同梱)(?:せず|し(?:ません|ない|て(?:いません|おりません|い?ない)))|含まれ(?:ない|ません)|[付つ]きません|[付つ]いて(?:いません|い?ない|おりません)|ない)(?:です)?$/;
  const missingPrefix = /^(?:欠品|紛失|付属なし|付属品なし|別売り?)[:：]\s*/;
  const onlyBody = /^(?:なし|無し|ありません|ございません|付属品(?:は)?(?:なし|無し|ありません)|本体(?:のみ|だけ))(?:です|になります)?[。]?$|^本体しかありません[。]?$/;
  const accessory = /(?:付き|つき|付属|あります|あり|同梱|付いています|ついています|含みます|のみ|だけ)(?:です)?$/;
  const accessoryName = /リモコン|アダプタ|ベルト|ケース|説明書|ケーブル|カバー|フード|ライナー|コード|箱|袋|充電器|保証書|電池|パーツ|付属|ストラップ|バッテリー|レンズキャップ|ノズル|取説|スタンド/;
  const uncertain = /[?？]|かもしれ|多分|たぶん|おそらく|と思|わから|分から|不明|記憶|かどうか|でしょう|ようです|たしか|訂正/;
  const confirmedUsable = /^(?:使用(?:するの)?に(?:は)?問題(?:は|が)?(?:なし|ありません|ございません)|問題なく(?:使用|利用)できます|正常に(?:使用|利用)できます|使用可能)(?:です)?$/;
  function classify(fragment, pending) {
    const cue = fragment.match(heading)?.[1] || pending;
    let text = fragment.replace(heading, '').trim();
    if (!text) return {nextField:cue};
    text = text.replace(/^は(?=.)/, '');
    if (cue === '付属品' || cue === '同梱品') return {key:'accessories', text};
    if (cue === '状態' || cue === 'コンディション') return {key:'condition', text};
    if (cue === '動作確認' || cue === '動作は') {
      if (/^(未確認|していない|していません|してません|なし|無し)(です)?$/.test(text)) {
        text = '動作未確認';
      } else if (!operation.test(text) && !hasOperationProblem_(text) && !/^(?:正常|確認済|良好)/.test(text)) {
        text = cue + text;
      }
      return {key:'operation', text};
    }
    if (operation.test(text) || hasOperationProblem_(text) ||
        (hasLimitedOperation_(text) && /動作|作動|通電|電源|起動|音出し|液晶表示|画面表示|充電|テスト|試し|試せ|チェック|検証|検品|操作|点灯|動く/.test(text))) return {key:'operation', text};
    if (damage.test(text) || overallGoodCondition_(text) || confirmedUsable.test(text) || /未使用|美品/.test(text)) return {key:'condition', text};
    if ((/^本体/.test(text) && onlyBody.test(text)) || (accessoryName.test(text)
        && (missing.test(text) || missingPrefix.test(text) || accessory.test(text)))) return {key:'accessories', text};
    return {key:'review', text:fragment};
  }

  function parse(transcript, dictionary, pending = '') {
    const chunks = [];
    // Only a number next to a measurement label is eligible. In particular
    // 「右横に傷が2箇所」 is not the width. Keep decimal points and full names.
    const keys = (dictionary || []).flatMap(x => x.keys).filter(Boolean).sort((a,b) => b.length - a.length);
    const number = '[0-9〇零一二三四五六七八九十百]+(?:(?:[.点・]|てん)[0-9〇零一二三四五六七八九]+)?';
    // Do not backtrack to the integer part of a rejected value such as
    // 12.5ミリ, or silently take the first endpoint of a range.
    const unit = '(?:センチ(?:メートル)?|cm)?(?![0-9〇零一二三四五六七八九十百.点~〜]|[・ー−-](?=[0-9〇零一二三四五六七八九十百])|てん|から|センチ|cm|ミリ|メートル|mm?|インチ|箇所|[ヵケヶかカ]所|本|個|枚|列|重|つ|段|脚|点セット|足組|回|か月|年)';
    const name = keys.length ? '(?:' + keys.join('|') + ')' : '(?!)';
    const labelNumber = new RegExp(name + '(?:は|が|:)?(?:約)?' + number + unit, 'gi');
    let text = String(transcript || '').normalize('NFKC').replace(/\s+/g, '')
      .replace(/(\d)(?:点|てん|・)(?=\d)/g,'$1.').replace(labelNumber, (part, index, full) => {
        // A mark's length and a count of handles or rows are not the
        // dimensions of the item. Keep the full observation in its sentence.
        const after = full.slice(index + part.length);
        if (/^(?:程|ほど|くらい|ぐらい|程度|大|弱|強)?(?:の|ほどある|程度ある)(?:小さな|大きな|目立つ|目立った|深い|薄い)?(?:傷|キズ|きず|スレ|擦れ|汚れ|シミ|しみ|破れ|穴|跡|線|ひび|ヒビ|割れ|ほつれ|欠け|へこみ|凹み|剥がれ)/.test(after)) return part;
        chunks.push(part); return '。';
      });
    if (!chunks.length && new RegExp('^' + number + unit + name + '[。]?$','i').test(text)) {
      chunks.push(text); text = '';
    }
    const notes = {measurementText:chunks.join(' '), nextField:pending};
    function append(key, value) {
      notes[key] = [notes[key], value].filter(Boolean).join('、');
    }
    for (const sentence of text.split(/[。！!;\n]+/).filter(Boolean)) {
      // Check for a qualifier before splitting 「たぶん動作確認済み」.
      if (uncertain.test(sentence)) {
        append('review',sentence);
        notes.nextField = '';
        continue;
      }
      // Japanese recognition may omit punctuation between labelled phrases.
      const fragments = sentence
        .replace(/(付き|付属|なし|あり|(?<!弱|強|低速|高速|片方|片側|片耳|CD|DVD|BD|[左右]側)のみ|だけ確認|確認済み|未確認|ません|ました)(?=リモコン|説明書|取扱説明書|ケース|コード|通電|電源|動作|[右左両]側|背面|表面|天面|[左右]袖|目立つ)/g, '$1。')
        .replace(/(?:付属品|同梱品|コンディション|状態|動作確認|動作は)/g, (marker,index,all) => {
          if (!index || /[。！、,]$/.test(all.slice(0,index))) return marker;
          if (/^(付属品|状態)$/.test(marker) && /[いなの]$/.test(all.slice(0,index))) return marker;
          if (/^(動作確認|動作は)$/.test(marker) && /(?:の|のみ|だけ|しか|未|は|が|に)$/.test(all.slice(0,index))) return marker;
          return '。' + marker;
        });
      let accessoryList = false;
      for (const part of fragments.split(/[、,。]/).filter(Boolean)) {
        const parsed = classify(part, notes.nextField);
        if (accessoryList && parsed.key === 'review' && accessoryName.test(part)) {
          parsed.key = 'accessories';
        }
        accessoryList = parsed.key === 'accessories';
        notes.nextField = parsed.nextField || '';
        if (parsed.key) append(parsed.key,parsed.text);
      }
    }
    return notes;
  }

  function record(spoken) {
    const c = controls;
    if (!c?.box.isConnected) return '';
    const added = [], overflow = [];
    for (const key of Object.keys(labels)) {
      const value = spoken[key];
      if (!value) continue;
      c.box.open = true;
      if (current[key].split('\n').includes(value)) continue;
      const next = [current[key].trim(),value].filter(Boolean).join('\n');
      if (next.length > limit) { overflow.push(labels[key]); continue; }
      c.fields[key].value = current[key] = next;
      added.push(labels[key]);
    }
    if (added.length) { c.refresh(); c.onChange(); }
    if (overflow.length) return overflow.join('・') + 'は文字数の上限です。追記できませんでした。';
    if (spoken.nextField) return spoken.nextField + 'の内容を続けて話してください';
    return added.length ? '聞き取り：' + added.join('・') : '';
  }

  // Exact generated lines only. A seller's own facts may share the same
  // ending, so never strip an arbitrary sentence by suffix.
  const occasionLines = new Set([
    '気に入ってくださる方にお譲りできれば嬉しいです',
    'まだまだ十分に着ていただけるお品です',
    'まだまだ十分にご利用いただけるお品です',
    'まだまだ十分にご使用いただけるお品です',
    'まだまだ十分にご愛用いただけるお品です',
    'サイズの合う方に、ぜひゲレンデで履いていただきたい一足です',
    '毎日の食卓に迎えていただけたら嬉しいです',
    'お揃いでお探しの方はぜひご検討ください',
    'これからも長くご愛用いただけたら嬉しいです',
    'ちょっとした空き時間の運動に、ぜひお役立てください',
    'お子さまの毎日の勉強のお供になれば嬉しいです',
    'ご自宅でのコーヒータイムにいかがでしょうか',
    'お部屋の雰囲気を変えたい方に、ぜひご検討いただきたいお品です',
    'サイズの合う方に、ぜひ履いていただきたい一足です',
    'お出かけのお供に選んでいただけたら嬉しいです',
    'お気に入りの食器に加えていただけたら嬉しいです',
  ]);
  const end = text => /[。！？!?]$/.test(text) ? text : text + '。';
  function observedCondition(value) {
    // Strip legacy generated wishes before merging notes. Neither the seller's
    // own text nor an edited description goes through this step.
    return plainGeneratedCondition_(value).split(/(?<=[。！？!])|(?=\n)/).map(chunk => {
      const sentence = chunk.trim().replace(/[。！？!]$/, '');
      if (occasionLines.has(sentence)) return '';
      // Polish the generated observation before, and only before, the
      // seller's own text is merged. Preserve all qualifiers and positions.
      if (/^(?:上部の|側面の)?(?:取っ手|持ち手|引き手)の銀色部分に、塗装の(?:剥がれ|はがれ)があります$/.test(sentence))
        return chunk.replace('銀色部分に、塗装','銀色の部分に塗装');
      const joined = sentence.match(/^(.*(?:ます|です))が[、,]?(?:それ以外に目立った傷や汚れはなく[、,]?)?(.+)$/s);
      if (joined && occasionLines.has(joined[2])) return chunk.slice(0,chunk.indexOf(sentence)) + end(joined[1]);
      return chunk;
    }).join('').trim();
  }

  // Local observations never count as an assessment of the entire item.
  const goodPart = /^(?:[^。！？\n、,]{1,24}(?:に[はも]?|は|も)[、,]?)(?:(?:とても|大変)?(?:きれい|綺麗|キレイ)(?:な状態)?です|(?:状態[はが])?良好です|(?:目立(?:った|つ)|大きな)?(?:傷|キズ|きず|破れ|シミ|汚れ|ダメージ|傷み|使用感)(?:[や・](?:大きな)?(?:傷|汚れ|破れ))?(?:が|は)?(?:ありません|ございません|見当たりません|見られません|なし|無し))$/;
  const tautPart = /^(?:(?:[2２二両]脚|両方|どちら)とも|(?:[左右]|手前|奥)側?の(?:椅子|チェア)の)?(?:座面(?:上部)?|背もたれ|クッション)には?張りがあります$/;
  const cleanPaint = /^(?:(?:本体|支柱|脚|フレーム|外装)(?:[とや]脚)?の)?塗装[はも][、,]?(?:おおむね|概ね)?(?:綺麗|きれい)です$/;
  function conditionCopy(text, facts) {
    const original = String(text || '').split(/[。\n]/).map(s => s.trim()).filter(Boolean).flatMap(s => {
      // A seller can correct a positive detail even when the model joined it
      // to a defect in the same sentence. Never discard the defect.
      const pair = s.match(/^(.+(?:ます|です|ません))が[、,](.+)$/);
      return pair && (goodPart.test(pair[2]) || tautPart.test(pair[2]) || cleanPaint.test(pair[2])) ? [pair[1],pair[2]] : [s];
    });
    // Voice recognition joins separate condition statements with a comma.
    // Compare the mark by itself, before the seller's confirmation.
    const additions = facts.split(/[。\n]|(?<=あり|あります|ございます|見られます|みられます)[、,](?=それ以外|その他|ほか|他|使用に|問題なく|正常に|使用可能)/).map(s => s.trim()).filter(Boolean)
      .map(s=>s.replace(/(傷|キズ|汚れ|シミ|破れ|破損|亀裂|ヒビ|ひび割れ|割れ|欠け|がたつき|ガタつき|変形|へこみ|剥がれ|ほつれ|色あせ|使用感|毛玉|擦れ跡?|スレ跡?|傷み)あり$/, '$1があります'));
    // A seller's specific fact wins over the same fact in a different ending.
    // Keep location, number and qualifiers: never merge similar but distinct damage.
    const sameFact=s=>s.normalize('NFKC').replace(/[\s、,]/g,'')
      .replace(/(?:が|は)?(?:あり|あります|ございます|見られます|みられます)$/, '');
    const factsSet=new Set(additions.map(sameFact));
    const genericGood=s=>/^(?:[ぁ-んァ-ヶ一-龠ー]{1,14}(?:に|には|は)[、,]?)?(?:目立(?:つ|った)|大きな)(?:傷|破れ|シミ|汚れ|傷や汚れ|破れや大きな汚れ|ダメージ)(?:は|が)?(?:ありません|見当たりません|見られません|ございません)$/.test(s)
      && !/(?:あり(?!ません)|ですが|一方|以外|除き|ものの|欠品|破損|故障|不良)/.test(s);
    const keep = original.filter(s =>
      s !== '---' && !(facts && (tautPart.test(s) || cleanPaint.test(s))) && !factsSet.has(sameFact(s)) && !genericGood(s) && !overallGoodCondition_(s) &&
      !(facts && /^(?:[左右]の)?(?:[一-龠ァ-ヶー]{1,9}|かかと|持ち手|背もたれ)(?:は|も)(?:とても|大変)?(?:きれい|綺麗|キレイ)(?:な状態)?です$/.test(s)) &&
      !/^(?:全体的に|全体に)?(?:状態は写真をご確認ください|目立(?:った|つ)(?:傷|汚れ|傷や汚れ|ダメージ)(?:は|が|の)?(?:ない美品です|ありません|なし|見当たりません|見られません)|状態は良好です|綺麗な状態です|美品です|良好です)$/.test(s));
    return [...new Set([...keep,...additions].map(end))].join('');
  }

  const confirmed = /^(?:動作(?:確認)?(?:済み?|良好|正常)|正常に動作します|動作品|完動品|正常動作|問題なく動作します)(?:です)?(?:が?[、,]|が?$)/;
  function operationCopy(value, conflicting = false) {
    const failed = conflicting || hasOperationProblem_(value) || hasLimitedOperation_(value);
    return value.split(/[。\n]/).map(line => {
      let t = line.trim().replace(/。$/, '');
      // Speech recognition can deliver two clauses as separate final results.
      if (failed) {
        t = t.replace(confirmed,'');
        t = t.split(/[、,]/).filter(part=>!confirmed.test(part)).join('、');
      }
      t = t.replace(/(ます|です|ました)が$/, '$1').replace(/だけで$/, 'だけです');
      if (!t) return '';
      if (/^(?:電源が?入る(?:こと)?だけ確認|通電(?:のみ|だけ)(?:確認)?(?:済み?)?)(?:です)?$/.test(t)) return '通電のみ確認しました。';
      if (/^(?:動作(?:確認)?)?(?:未確認|していません|しておりません|してません|していない)(?:です)?$/.test(t)) return '動作未確認です。';
      if (/^動作確認済み?$/.test(t)) return '動作確認済みです。';
      return end(t);
    }).filter((line,i,all) => line && all.indexOf(line)===i).join('');
  }

  // A seller can describe the result of a check in the condition field.
  // Move only a first-hand result, verbatim. The description formatter
  // suppresses the matching sentence in the condition section. Keep labels,
  // uncertain reports and general condition notes separate from a real test.
  function inspectionFromCondition(condition, data) {
    if (!condition || !otherItemProfile_(data).functional || isSealedItem_(data)) return '';
    if (/札|ラベル|記載|シール|表記|説明書|と言われ|によると|とのこと|らしい|ようです|かもしれ|そうです|不明|未確認|未検証|未テスト|確認していません|[?？「」]/.test(condition)) return '';
    const observations=condition.split(/[。\n]/).map(line=>line.trim()).filter(line=>{
      if (!line || damage.test(line) || /おそらく|恐らく|多分|たぶん|可能性|場合|かどうか|付属|欠品|梱包/.test(line)) return false;
      if (!/(?:ます|ません|ました|できない|動かない|聞こえない|入らない)$/.test(line)) return false;
      return hasOperationProblem_(line) ||
        (hasLimitedOperation_(line) && /(?:通電|起動|電源|音出し|再生|点灯|印刷|充電).*(?:のみ|だけ|まで)(?:を)?確認し(?:ました|ています)$/.test(line));
    });
    return [...new Set(observations)].map(end).join('');
  }

  function accessoryLabel(part) {
    return part.replace(missing.test(part) ? missing : accessory, '').replace(/[はが]$/, '').replace(/^・/, '').trim();
  }

  function accessoryFacts(value, pending) {
    const facts=new Map(), conflicts=new Set();
    let bodyOnly=false;
    // An uncertain voice memo stays private and must not let a photo-based
    // guess about the same item reappear in the description.
    if (accessoryName.test(pending) && (uncertain.test(pending) || /未確認|有無/.test(pending))) conflicts.add('');
    for (let part of value.split(/[、,。\n]+/).map(s=>s.trim()).filter(Boolean)) {
      if (onlyBody.test(part)) { bodyOnly=true; continue; }
      if (missingPrefix.test(part)) part=part.replace(missingPrefix,'')+(/^別売/.test(part) ? '別売' : 'なし');
      const {key,count}=accessoryIdentity_(accessoryLabel(part));
      if (!key || count==='0' || uncertain.test(part) || /未確認|要確認|有無|不詳|不確か|確認でき|見当たら|写っていな|判別|未検品|かも$/.test(part)) {
        conflicts.add(key);
        continue;
      }
      const previous=facts.get(key);
      if (previous) {
        const prev=accessoryIdentity_(accessoryLabel(previous));
        if (missing.test(part)!==missing.test(previous) || (count && prev.count && count!==prev.count)) conflicts.add(key);
        if (prev.count && !count) continue;
      }
      facts.set(key,part);
    }
    // Never publish both 'only the unit' and extra contents, or decide a
    // contradiction by speech order. The original words stay in the memo.
    const positive=[...facts.values()].some(part=>!missing.test(part));
    if (bodyOnly && positive) {
      for (const [key,part] of facts) if (!missing.test(part)) conflicts.add(key);
    }
    for (const key of conflicts) facts.delete(key);
    const parts=[...facts.values()];
    if (bodyOnly && !positive) parts.unshift('本体のみ');
    return {parts, bodyOnly, conflict:!!conflicts.size};
  }

  function accessoryAliases(labels) {
    const result = new Set(labels);
    for (const group of [['取扱説明書','取扱い説明書','説明書','取説'],['ACアダプタ','ACアダプター'],['アダプタ','アダプター'],['電源コード','電源ケーブル']]) {
      if (group.some(x=>result.has(x))) group.forEach(x=>result.add(x));
    }
    return result;
  }

  // Accept only explicit statements about the contents. 「箱に傷がありません」
  // and 「1枚目は本体のみが写っています」 are not accessory corrections.
  function contentsInCondition(ai, condition, parts) {
    const names = new Set([...bundledParts_(), 'ベルト','フード','ライナー','カバー','ポット',
      ...normalizeOtherResearch_(ai.research).standard_accessories.map(x=>x.name)].map(accessoryKey_));
    const included = new Set([...accessoryAliases(parts.filter(x=>!missing.test(x) && !onlyBody.test(x)).map(accessoryLabel))].map(accessoryKey_));
    let alone = false;
    const absent = [];
    const inspect = (chunk, fromAI)=>{
      const line=chunk.trim().replace(/[。！]$/,'');
      if (!line || uncertain.test(line)) return true;
      if (/^(?:本体(?:だけ|のみ)|付属品|本体しか)/.test(line) &&
          (onlyBody.test(line) || /^本体(?:のみ|だけ)の(?:出品|販売)(?:です)?$/.test(line))) {
        if (fromAI && included.size) return false;
        alone=true;
      } else if (missing.test(line)) {
        const label=accessoryLabel(line), key=accessoryKey_(label);
        if (!names.has(key)) return true;
        if (fromAI && included.has(key)) return false;
        absent.push(label);
      }
      return true;
    };
    const generated = String(ai.condition||'').split(/(?<=[。！\n])/).filter(x=>inspect(x,true)).join('').trim();
    for (const line of condition.split(/[、,。！\n]/)) inspect(line,false);
    return {generated,alone,absent};
  }

  function accessoryReview(review, research, parts) {
    // A seller's declaration of the actual contents has priority over
    // photo guesses. Unmentioned standard items remain unknown in the UI.
    const standard = normalizeOtherResearch_(research).standard_accessories;
    review.choices = standard.map(() => 'unknown');
    review.sellerAccessories = true;
    const extras = [];
    for (const part of parts) {
      if (onlyBody.test(part)) {
        extras.push('本体のみ');
        continue;
      }
      const negative = missing.test(part);
      const name = accessoryLabel(part);
      const indices = standard.map((entry,i) => accessoryKey_(entry.name) === accessoryKey_(name) ? i : -1).filter(i=>i>=0);
      if (indices.length === 1 && !/別売り?(?:です)?$/.test(part)) {
        review.choices[indices[0]] = negative ? 'missing' : 'included';
      } else {
        extras.push(part);
      }
    }
    review.extras = [...new Set(extras)].join('\n');
  }

  // Finish after merging the seller's inspection notes. Neither the default
  // operation text nor the lack of a second defect in an image is evidence.
  function finishCondition(data, seller, audience) {
    const raw = String(data.condition || '');
    const facts = raw.trim();
    if (!facts || overallGoodCondition_(facts)) return facts;
    // Join a visible cosmetic issue only to an actual, localized observation.
    // This does not claim that the rest is clean or that operation was tested.
    if (!seller.condition) {
      const sentences = facts.split(/[。\n]/).map(s=>s.trim()).filter(Boolean);
      const [mark, detail] = sentences;
      // Separate items have separate observations. Connecting them with が
      // can make a positive note sound as if it describes the damaged one.
      if (sentences.length===2 && /^(?:右|左)側?の/.test(mark) && /^(?:右|左)側?の/.test(detail)
          && mark[0]!==detail[0]) return raw;
      if (sentences.length===2 && /(?:傷|キズ|シミ|汚れ|色あせ|擦れ|スレ|傷み|剥がれ)(?:が|は)?あります$/.test(mark) &&
          !/^(?:それ以外|その他|ほか|他|全体)/.test(detail) && (goodPart.test(detail) || tautPart.test(detail))) {
        return mark + 'が、' + end(detail);
      }
    }
    const evidence = [facts, data.item, seller.operation, seller.accessories, ...getAiTitleKeywordList(data)].join('\n');
    const observations = (Array.isArray(data.photo_notes) ? data.photo_notes : []).join('\n');
    if (seller.review || data.voiceConflict || data.other_review?.operationCaution ||
        hasOperationProblem_(observations) || /ジャンク|破損|ひび割れ|亀裂|要修理|要交換|使用不可|ぐらつき|動作未確認|通電のみ/.test(observations) ||
        data.other_review?.choices?.includes('missing') || hasOperationProblem_(evidence) ||
        hasLimitedOperation_(evidence) || uncertain.test(evidence) ||
        /難あり|訳あり|ジャンク|欠品|欠損|破損|破れ|亀裂|ひび|ヒビ|割れ|裂け|欠け|剥がれ|はがれ|腐食|変形|劣化|ぐらつ|がたつ|ガタつ|要修理|要交換|使用不可|使えません|不安定|支障|異音|危険|大きな|ひどい|激しい|使用に問題(?:が|は)?(?:あります|あり(?!ません))|使用でき(?:ない|ません)|使用困難|使用を控え/.test(evidence) ||
        ['傷や汚れあり','全体的に状態が悪い'].includes(data.mercari_condition)) return raw;

    const cleanRest = /^(?:それ以外|その他|ほか|他)(?:の部分)?(?:に|は|には)?[、,]?(?:目立つ|目立った)(?:傷|キズ|きず)(?:や|・)汚れ(?:は|が)?(?:ありません|ございません|なし|無し|見当たりません|見られません)$/;
    const separate = s => s.split(/[。\n]|[、,](?=それ以外|その他|使用に|問題なく|正常に|使用可能)/).map(x=>x.trim()).filter(Boolean);
    const confirmedFacts = separate(seller.condition);
    const otherClean = confirmedFacts.some(x=>cleanRest.test(x));
    const works = confirmedFacts.some(x=>confirmedUsable.test(x)) ||
      /^(?:動作確認済み?|動作良好|正常に動作します|正常動作確認済み?)(?:です)?。?$/.test(seller.operation);
    const parts = separate(facts).filter(x =>
      !(otherClean && cleanRest.test(x)) && !(works && confirmedUsable.test(x)));
    const last = parts.at(-1) || '';
    if (!/(?:傷み|傷|キズ|汚れ|シミ|色あせ|色褪せ|擦れ跡?|スレ跡?|毛玉|使用感)(?:が|は)?(?:あります|ございます|見られます|みられます|あり)$/.test(last)) return raw;
    if (parts.some(x => /[？！!?]|状態は写真をご確認ください/.test(x))) return raw;
    const intro = parts.join('。').replace(/([がは])あり$/, '$1あります').replace(/あり$/, 'があります');
    // A clean remainder is not confirmation that the item works.
    if (!works) {
      if (otherClean) return intro + 'が、それ以外に目立った傷や汚れはありません。';
      return raw;
    }
    const rest = otherClean ? 'それ以外に目立った傷や汚れはなく、' : '';
    const close = audience === 'other' ? 'まだまだ十分にご使用いただけるお品です。' :
      'まだまだ十分にご愛用いただけるお品です。';
    return intro + 'が、' + rest + close;
  }

  function apply(ai, notes, audience) {
    // Pure merge. Never borrow voice inputs from the active phone screen.
    const data = {...ai};
    delete data.voiceSections;
    delete data.other_review;
    const { condition, accessories, operation:testing, review:pending } = normalize(notes);
    const {parts,bodyOnly:declaredOnly,conflict} = accessoryFacts(accessories,pending);
    const contents = contentsInCondition(ai,condition,parts);
    const bodyOnly = declaredOnly || contents.alone;
    data.voiceConflict = conflict;
    if (condition) data.sellerCondition = true;
    const absent = [...contents.absent, ...parts.filter(x=>missing.test(x)).map(accessoryLabel).filter(Boolean)];
    const damageReported = !overallGoodCondition_(condition) && condition.split(/[、。\n]/).some(line =>
      damage.test(line) && !/(?:傷|汚れ|キズ|使用感|シミ|ヒビ|ひび割れ|割れ|欠け|亀裂|破損|がたつき|ガタつき|変形)(?:は|が)?(?:なし|無し|ありません|のない|見られません)(?:です)?$/.test(line));
    // A new concrete check can replace an earlier "not checked". A plain
    // positive label cannot resolve a specific fault recorded on another input.
    const observedFault = hasOperationProblem_(ai.condition) ||
      photoUsageNotes_(ai.photo_notes).some(hasOperationProblem_);
    const malfunction = observedFault || hasOperationProblem_(testing) || hasOperationProblem_(condition);
    // A negative can arrive in a separate utterance, or in the condition
    // field. Keep the concrete issue, and suppress an unrelated positive.
    const restricted = malfunction || hasLimitedOperation_(condition) || hasLimitedOperation_(testing);
    if (restricted) {
      const positive = /(?:^|\s|【)(?:動作確認済み?|動作良好|正常動作|動作品|完動品)(?:】|(?=\s|$))/g;
      data.title_keywords = getAiTitleKeywordList(data).filter(word=>!String(word).match(positive));
      data.item = String(data.item||'').replace(positive,' ').trim();
      if (testing.split(/[。、,\n]/).some(part=>confirmed.test(part))) data.voiceConflict=true;
    }
    if (ai.condition) data.condition = observedCondition(contents.generated);
    if (condition || malfunction) data.condition = conditionCopy(data.condition, condition);
    // Negative statements override decorative claims. The seller still chooses the listing grade.
    data.voiceCaution = damageReported || malfunction;
    if (damageReported || malfunction) {
      data.title_keywords = getAiTitleKeywordList(data).filter(word => !/美品|良品|新品|未使用/.test(String(word).replace(/無印良品/g,'')));
      data.item = String(data.item || '').replace(/^(?:✨|【)?(?:タグ付き?未使用|極美品|超美品|美品|良品|新品同様|新品|未使用(?:に近い|級|品)?)(?:✨|】)?\s*/, '');
    }
    if (bodyOnly || conflict || absent.length) {
      const labels = accessoryAliases(absent);
      if (bodyOnly || conflict) {
        for (const name of bundledParts_()) labels.add(name);
        for (const entry of normalizeOtherResearch_(ai.research).standard_accessories) labels.add(entry.name);
      }
      const claims = [...labels].sort((a,b)=>b.length-a.length)
        .flatMap(label => ['付き','つき','付属','が付属','も付属','を同梱','がセット','あり','も付いて','が付いて','もついて','がついて','付'].map(suffix => label + suffix));
      const unsupported = s => claims.some(claim => s.includes(claim));
      data.title_keywords = getAiTitleKeywordList(data).filter(word => !unsupported(word));
      // A compound product name (ストラップ付きポーチ) can be the item
      // itself. Remove a separate bundle qualifier, not part of a longer noun.
      data.item = claims.reduce((item,word)=>item.replaceAll(word, (match,index,full)=>{
        const next=full.slice(index+match.length);
        return /^(?:[ァ-ヶ一-龠]|き[ァ-ヶ一-龠])/.test(next) ? match : '';
      }),data.item || '').replace(/\s+/g,' ').trim();
      for (const field of ['appeal','visual_intro','reviewed_intro']) {
        if (data[field]) data[field] = String(data[field]).split(/(?<=。)|\n/).filter(s=>!unsupported(s)).join('\n');
      }
    }
    if (audience === 'other') {
      const review = data.other_review = initialOtherReview_(ai.research, ai);
      const explicit = testing ? operationCopy(testing, restricted) : '';
      const inspection = explicit || pending ? '' : inspectionFromCondition(condition, data);
      if (testing || inspection) {
        review.operation = explicit || inspection || '動作未確認です。';
        if (inspection) review.fromCondition = true;
        review.sellerOperation = true;
      } else if (operation.test(pending) || hasOperationProblem_(pending) || hasLimitedOperation_(pending)) {
        review.operationCaution = true;
      }
      if (accessories || conflict) accessoryReview(review, ai.research, parts);
      if (contents.alone || contents.absent.length) {
        const blocked = new Set([...accessoryAliases(contents.absent)].map(accessoryKey_));
        const withheld = part=>contents.alone || blocked.has(accessoryIdentity_(part).key);
        if (review.pictured) review.pictured=review.pictured.filter(x=>!withheld(x));
        const standard=normalizeOtherResearch_(ai.research).standard_accessories;
        review.choices = review.choices.map((choice,i)=>
          choice==='included' && withheld(standard[i].name) ? 'unknown' : choice);
      }
    } else {
      data.voiceSections = (parts.length ? '\n\n【付属品】\n' + parts.join('、') : '') +
        (testing ? '\n\n【動作確認】\n' + operationCopy(testing) : '');
    }
    if (condition || accessories) removeConflictingClaims_(data,[condition,accessories].join('\n'));
    if (!bodyOnly && !absent.length && data.condition) {
      data.condition = finishCondition(data, {condition, operation:testing, accessories, review:pending}, audience);
    }
    return data;
  }

  // Use the same negation parser for a missing accessory and for an
  // operating claim that needs it. Do not add anything to saved records.
  function missingLabels(extras) {
    return String(extras || '').split(/\n/).map(s=>s.trim().replace(/[。！]$/,''))
      .filter(s=>missing.test(s)).map(s=>accessoryIdentity_(accessoryLabel(s)).key)
      .filter(key=>key.length>=2);
  }

  globalThis.MercariPrepVoice = Object.freeze({ missingLabels, collect, restore, hasNotes, mount, parse, record, apply });
})();
