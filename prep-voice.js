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
  const problems = /故障|不良|電源[がは]?入(?:ら|りません)|通電し(?:な|ませ)|動か(?:な|ず)|動きません|(?:作動|起動|反応|充電|点灯|接続|印刷|再生|回転)し(?:な|ませ|づら|にく)|(?:ボタン|スイッチ|リモコン|ブレーキ)[がは]?[効利](?:かない|きません|きづらい)|(?:音|映像|画面|風|水|お湯)[がは]?(?:出|鳴ら|映ら|つか|付か)(?:ない|ず|ません)|異音|ジャンク|水漏れ/;
  const operation = /通電|動作|起動|作動|稼働|電源(?:は|が|を)?(?:入|つ|付|確|オン|ON|のみ|だけ)|動きます|動きました/i;
  const damage = /傷|キズ|きず|汚れ|破[れ損]|ひび(?:割れ)?|ヒビ|亀裂|割れ|欠け|欠損|裂け|がたつき|ガタつき|変形|シミ|しみ|擦れ|スレ|色褪せ|色あせ|ほつれ|剥がれ|へこみ|毛玉|使用感/;
  const missing = /(?:欠品(?:してい(?:ます|る))?|なし|無し|ない|ありません(?:でした)?|ございません|付属し(?:ません|ない|てい(?:ません|ない))|[付つ]きません|[付つ]いて(?:いません|い?ない|おりません))(?:です)?$/;
  const onlyBody = /^(?:なし|無し|ありません|ございません|付属品(?:は)?(?:なし|無し|ありません)|本体(?:のみ|だけ))(?:です|になります)?[。]?$|^本体しかありません[。]?$/;
  const accessory = /(?:付き|つき|付属|あります|あり|同梱|付いています|ついています|含みます|のみ|だけ)(?:です)?$/;
  const accessoryName = /リモコン|アダプタ|ベルト|ケース|説明書|ケーブル|カバー|フード|ライナー|コード|箱|袋|充電器|保証書|電池|パーツ|付属/;
  const uncertain = /[?？]|かもしれ|多分|たぶん|おそらく|と思|わから|分から|不明|記憶|かどうか|でしょう|ようです|たしか|訂正/;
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
      } else if (!operation.test(text) && !problems.test(text) && !/^(?:正常|確認済|良好)/.test(text)) {
        text = cue + text;
      }
      return {key:'operation', text};
    }
    if (operation.test(text) || problems.test(text)) return {key:'operation', text};
    if (damage.test(text) || /未使用|美品/.test(text)) return {key:'condition', text};
    if ((/^本体/.test(text) && onlyBody.test(text)) || (accessoryName.test(text)
        && (missing.test(text) || accessory.test(text)))) return {key:'accessories', text};
    return {key:'review', text:fragment};
  }

  function parse(transcript, dictionary, pending = '') {
    const chunks = [];
    // Only a number next to a measurement label is eligible. In particular
    // 「右横に傷が2箇所」 is not the width. Keep decimal points and full names.
    const keys = dictionary.flatMap(x => x.keys).sort((a,b) => b.length - a.length);
    const number = '(?:[0-9〇零一二三四五六七八九十百]+(?:[.点・][0-9〇零一二三四五六七八九]+)?)';
    const unit = '(?:センチ(?:メートル)?|cm|㎝)?(?![0-9〇零一二三四五六七八九十百]|ミリ|メートル|mm?|インチ|箇所|か所|本|個|枚)';
    const name = '(?:' + keys.join('|') + ')';
    const labelNumber = new RegExp(name + '(?:は|が|:)?(?:約)?' + number + unit, 'gi');
    let text = String(transcript || '').normalize('NFKC').replace(/\s+/g, '')
      .replace(/(\d)(?:点|てん|・)(?=\d)/g,'$1.').replace(labelNumber, part => {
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
        .replace(/(付き|付属|なし|あり|のみ|だけ確認|確認済み|未確認|ません|ました)(?=リモコン|説明書|取扱説明書|ケース|コード|通電|電源|動作|[右左両]側|背面|表面|天面|[左右]袖|目立つ)/g, '$1。')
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

  const friendly = '気に入ってくださる方にお譲りできれば嬉しいです。';
  const end = text => /[。！？!?]$/.test(text) ? text : text + '。';
  function conditionCopy(text, facts) {
    const original = String(text || '').split(/[。\n]/).map(s => s.trim()).filter(Boolean);
    const additions = facts.split(/[。\n]/).map(s => s.trim()).filter(Boolean)
      .map(s=>s.replace(/(傷|キズ|汚れ|シミ|破れ|破損|亀裂|ヒビ|ひび割れ|割れ|欠け|がたつき|ガタつき|変形|へこみ|剥がれ|ほつれ|色あせ|使用感|毛玉|擦れ|スレ)あり$/, '$1があります'));
    // A seller's specific fact wins over the same fact in a different ending.
    // Keep location, number and qualifiers: never merge similar but distinct damage.
    const sameFact=s=>s.normalize('NFKC').replace(/[\s、,]/g,'')
      .replace(/(?:が|は)?(?:あり|あります|ございます|見られます|みられます)$/, '');
    const factsSet=new Set(additions.map(sameFact));
    const genericGood=s=>/^(?:[ぁ-んァ-ヶ一-龠ー]{1,14}(?:に|には|は)[、,]?)?(?:目立(?:つ|った)|大きな)(?:傷|破れ|シミ|汚れ|傷や汚れ|破れや大きな汚れ|ダメージ)(?:は|が)?(?:ありません|見当たりません|見られません|ございません)$/.test(s)
      && !/(?:あり(?!ません)|ですが|一方|以外|除き|ものの|欠品|破損|故障|不良)/.test(s);
    const keep = original.filter(s =>
      !factsSet.has(sameFact(s)) && !genericGood(s) &&
      !/^(?:---|気に入ってくださる方にお譲りできれば嬉しいです|まだまだ十分に(?:着て|ご利用)いただけるお品です)$/.test(s) &&
      !/^(?:全体的に|全体に)?(?:状態は写真をご確認ください|目立(?:った|つ)(?:傷|汚れ|傷や汚れ|ダメージ)(?:は|が|の)?(?:ない美品です|ありません|なし|見当たりません|見られません)|状態は良好です|綺麗な状態です|美品です|良好です)$/.test(s));
    const body = [...new Set([...keep,...additions].map(end))].join('');
    return [body,friendly].filter(Boolean).join('\n');
  }

  const limited = /未確認|未チェック|確認(?:は|を)?して(?:ない|いない|いません|おりません|ません)|(?:通電|電源)[^。、\n]{0,10}(?:だけ|のみ|しか)/;
  const confirmed = /^(?:動作(?:確認)?(?:済み?|良好|正常)|正常に動作します)(?:です)?(?:が?[、,]|が?$)/;
  function operationCopy(value) {
    const failed = problems.test(value) || limited.test(value);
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

  function accessoryLabel(part) {
    return part.replace(missing.test(part) ? missing : accessory, '').replace(/[はが]$/, '').replace(/^・/, '').trim();
  }

  function accessoryFacts(value) {
    const facts=new Map(), conflicts=new Set();
    let bodyOnly=false;
    for (const part of value.split(/[、,。\n]+/).map(s=>s.trim()).filter(Boolean)) {
      if (onlyBody.test(part)) { bodyOnly=true; continue; }
      const key=accessoryKey_(accessoryLabel(part));
      if (!key || uncertain.test(part) || /未確認/.test(part)) { conflicts.add(key); continue; }
      if (facts.has(key) && missing.test(part)!==missing.test(facts.get(key))) conflicts.add(key);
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
      if (indices.length === 1) {
        review.choices[indices[0]] = negative ? 'missing' : 'included';
      } else {
        extras.push(part);
      }
    }
    review.extras = [...new Set(extras)].join('\n');
  }

  function apply(ai, notes, audience) {
    // Pure merge. Never borrow voice inputs from the active phone screen.
    const data = {...ai};
    delete data.voiceSections;
    delete data.other_review;
    const { condition, accessories, operation:testing } = normalize(notes);
    const {parts,bodyOnly,conflict} = accessoryFacts(accessories);
    data.voiceConflict = conflict;
    const absent = parts.filter(x=>missing.test(x)).map(accessoryLabel).filter(Boolean);
    const damageReported = condition.split(/[、。\n]/).some(line =>
      damage.test(line) && !/(?:傷|汚れ|キズ|使用感|シミ|ヒビ|ひび割れ|割れ|欠け|亀裂|破損|がたつき|ガタつき|変形)(?:は|が)?(?:なし|無し|ありません|のない|見られません)(?:です)?$/.test(line));
    const malfunction = problems.test(testing) || problems.test(condition);
    if (testing && (malfunction || limited.test(testing))) {
      const positive = /(?:^|\s|【)(?:動作確認済み?|動作良好|正常動作|動作品|完動品)(?:】|(?=\s|$))/g;
      data.title_keywords = getAiTitleKeywordList(data).filter(word=>!String(word).match(positive));
      data.item = String(data.item||'').replace(positive,' ').trim();
      if (testing.split(/[。、,\n]/).some(part=>confirmed.test(part))) data.voiceConflict=true;
    }
    if (condition || malfunction) data.condition = conditionCopy(ai.condition, condition);
    // Negative statements override decorative claims. The seller still chooses the listing grade.
    data.voiceCaution = damageReported || malfunction;
    if (damageReported || malfunction) {
      data.title_keywords = getAiTitleKeywordList(data).filter(word => !/美品|良品|新品|未使用/.test(String(word).replace(/無印良品/g,'')));
      data.item = String(data.item || '').replace(/^(?:✨|【)?(?:タグ付き?未使用|極美品|超美品|美品|良品|新品|未使用)(?:✨|】)?\s*/, '');
    }
    if (bodyOnly || conflict || absent.length) {
      const labels = new Set(absent);
      if (labels.has('説明書')) labels.add('取扱説明書');
      if (labels.has('取扱説明書')) labels.add('説明書');
      if (bodyOnly || conflict) {
        for (const name of ['リモコン','説明書','取扱説明書','ケース','ケーブル','アダプター','充電器','箱','保証書']) labels.add(name);
        for (const entry of normalizeOtherResearch_(ai.research).standard_accessories) labels.add(entry.name);
      }
      const claims = [...labels].sort((a,b)=>b.length-a.length)
        .flatMap(label => ['付き','つき','付属','が付属','を同梱','がセット','付'].map(suffix => label + suffix));
      const unsupported = s => claims.some(claim => s.includes(claim));
      data.title_keywords = getAiTitleKeywordList(data).filter(word => !unsupported(word));
      data.item = claims.reduce((item,word)=>item.replaceAll(word,''), data.item || '').trim();
      for (const field of ['appeal','visual_intro']) {
        if (data[field]) data[field] = String(data[field]).split(/(?<=。)|\n/).filter(s=>!unsupported(s)).join('\n');
      }
    }
    if (audience === 'other') {
      const review = data.other_review = initialOtherReview_(ai.research, ai);
      if (testing) {
        review.operation = operationCopy(testing) || '動作未確認です。';
        review.sellerOperation = true;
      }
      if (accessories) accessoryReview(review, ai.research, parts);
    } else {
      data.voiceSections = (parts.length ? '\n\n【付属品】\n' + parts.join('、') : '') +
        (testing ? '\n\n【動作確認】\n' + operationCopy(testing) : '');
    }
    return data;
  }

  globalThis.MercariPrepVoice = Object.freeze({ collect, restore, hasNotes, mount, parse, record, apply });
})();
