#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = {
  console,
  URL,
  globalThis: null,
  localStorage: {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  },
};
context.globalThis = context;
context.__MERCARI_TEST__ = true;
vm.createContext(context);

const source = [
  fs.readFileSync('catalog-data.js', 'utf8'),
  fs.readFileSync('app.js', 'utf8'),
].join('\n');
vm.runInContext(source, context, { filename: 'app.js' });

const hooks = context.MercariAppTestHooks;

assert.equal(
  hooks.polishAppealText_(
    '滑らかな肌触りが魅力\nまた幅広い装いに自然となじみます',
  ),
  '滑らかな肌触りが魅力。\nまた、幅広い装いに自然となじみます。',
);
assert.equal(
  hooks.polishAppealText_(
    '軽やかな着心地のため長い季節に活躍します。端正なシルエットです。',
  ),
  '軽やかな着心地のため、長い季節に活躍します。端正なシルエットです。',
);
assert.equal(
  hooks.polishAppealText_(
    '型番3.5のモデルです。また、付属品は写真をご確認ください。',
  ),
  '型番3.5のモデルです。また、付属品は写真をご確認ください。',
);
assert.equal(
  hooks.polishAppealText_('  ・落ち着いた配色です。。  '),
  '・落ち着いた配色です。',
);
assert.equal(hooks.polishAppealText_(''), '');
assert.equal(
  hooks.polishAppealText_('また、幅広く活躍します。'),
  'また、幅広く活躍します。',
);
assert.equal(
  hooks.polishAppealText_('-20℃対応のモデルです。S.H.Figuartsにも使用できます。'),
  '-20℃対応のモデルです。S.H.Figuartsにも使用できます。',
);
assert.equal(
  hooks.polishAppealText_('「魅力です。」'),
  '「魅力です。」',
);
assert.equal(
  hooks.polishAppealText_('またぎ切断に対応します。'),
  'またぎ切断に対応します。',
);
assert.equal(
  hooks.polishAppealText_('またたび入りの猫用おもちゃです。'),
  'またたび入りの猫用おもちゃです。',
);
assert.equal(
  hooks.polishAppealText_('またすぐに使えます。さらにお手入れも簡単です。'),
  'また、すぐに使えます。さらに、お手入れも簡単です。',
);
assert.equal(
  hooks.polishAppealText_('使いやすいです. また便利です.'),
  '使いやすいです。また、便利です。',
);
const idempotentAppeal = '上質な風合いが魅力。また、幅広く活躍します。';
assert.equal(
  hooks.polishAppealText_(hooks.polishAppealText_(idempotentAppeal)),
  idempotentAppeal,
);

assert.equal(
  hooks.cleanSeasonMarketingSentences(
    '冬向けの厚手素材です。端正なシルエットです。上質な風合い。軽やかです！',
    { disallowedPatterns: [/冬向け/g] },
  ),
  '端正なシルエットです。上質な風合い。軽やかです！',
);

const sanitized = hooks.sanitizeAiDataForSeason({
  appeal: '上質な風合いが魅力\nさらに端正な装いにまとまります',
  condition: '目立った傷や汚れなし',
  title_keywords: ['上質'],
}, 'men');
assert.equal(
  sanitized.appeal,
  '上質な風合いが魅力。\nさらに、端正な装いにまとまります。',
);
assert.equal(
  hooks.sanitizeAiDataForSeason({
    appeal: '上質な素材です。軽く羽織れます。',
  }, 'men').appeal,
  '上質な素材です。軽く羽織れます。',
);
assert.equal(
  hooks.sanitizeAiDataForSeason({
    appeal: 'また幅広い用途に使えます',
  }, 'other').appeal,
  'また、幅広い用途に使えます。',
);
assert.equal(
  hooks.sanitizeAiDataForSeason({
    appeal: '-20℃の環境に対応します。型番3.5のモデルです。',
  }, 'men').appeal,
  '-20℃の環境に対応します。型番3.5のモデルです。',
);

const prompt = hooks.buildDescriptionSystemPrompt(
  '過去の説明文では「です。」を連続して使います。',
  'men',
);
assert.match(prompt, /自然な段落は段落のまま/);
assert.match(prompt, /タイトルは語順と強調/);
assert.match(prompt, /例の商品名・数字・状態・付属品/);
assert.doesNotMatch(prompt, /過去出品例より優先|2〜5項目の箇条書き/);

const nonApparelPrompt = hooks.buildDescriptionSystemPrompt('', 'other');
assert.match(nonApparelPrompt, /同型番の資料、型番がない場合はメーカーと固有商品名が一致する公式資料の共通情報だけ/);
assert.doesNotMatch(nonApparelPrompt, /滑らかな肌触り|軽やかな着心地|幅広い装い/);

const description = hooks.buildDescription(
  {
    brand: 'バーバリー',
    item: 'シャツ',
    tag_size: 'M',
    color: 'ブルー 青色',
    material: '綿100%',
    condition: '目立った傷や汚れなし',
    appeal: '滑らかな肌触りが魅力\nまた長く活躍します',
  },
  '肩幅：45cm',
  'バーバリー シャツ',
  'men',
);
assert.match(
  description,
  /ご覧いただきありがとうございます✨\n\nバーバリーのシャツです。\n\n滑らかな肌触りが魅力。\nまた、長く活躍します。\n\n【商品名】/,
);

console.log(JSON.stringify({
  ok: true,
  punctuationFallback: true,
  sampleStyle: 'paragraph-or-bullets',
  version: 'v20261231b',
}));

const bulletInput = '・素材が特徴です。軽く羽織れます。\n・型番3.5です。';
assert.equal(hooks.polishAppealText_(bulletInput), bulletInput);
assert.equal(hooks.polishAppealText_(hooks.polishAppealText_(bulletInput)), bulletInput);
assert.equal(hooks.sanitizeAiDataForSeason({appeal:bulletInput}, 'other').appeal, bulletInput);
assert.equal(hooks.polishAppealText_('-20℃対応です。型番3.5です。'), '-20℃対応です。型番3.5です。');
assert.equal(hooks.cleanSeasonMarketingSentences('・夏向けです。\n・付属品があります。', {disallowedPatterns:[/夏向け/g]}), '・付属品があります。');
const paragraphs = '柄が映えるデザイン。\n\n肩にゆとりがあります。';
assert.equal(hooks.sanitizeAiDataForSeason({appeal:paragraphs}, 'men').appeal, paragraphs);
assert.ok(hooks.buildDescription({item:'上着', appeal:paragraphs}, '', '', 'men').includes(paragraphs));

for (const audience of ['men','women','other']) {
  const rule=hooks.buildDescriptionSystemPrompt('',audience);
  assert.match(rule,/目の前の一人/);
  assert.match(rule,/仕様と品名を一文に詰め込まない/);
  assert.match(rule,/単位・対象サイズ・適用条件を残す/);
  if (audience!=='other') {
    const data = {brand:'サンプル',item:'シャツ サイズ M',tag_size:'M',appeal:'胸にポケットが付いたシャツです。袖口を折り返すと、裏のチェック柄が見えます。'};
    const copy=hooks.buildDescription(data,'','',audience);
    assert.match(copy,/サンプルのシャツです。\n\n胸にポケットが付いています。\n袖口を折り返すと、裏のチェック柄が見えます。/);
  }
  assert.match(rule,/使用歴を創作しない/);
  assert.match(rule,/新しい情報のない一文は省く/);
  assert.doesNotMatch(rule,/高品質の証|着心地にも触れる|目立った傷や汚れのない美品です/);
}
const intro = appeal => hooks.buildDescription({item:'ジャケット',appeal},'','','men')
  .split('ご覧いただきありがとうございます✨')[1].split('【商品名】')[0].trim();
for (const [text, expected] of [
  ['---',''], ['---。',''],
  ['襟元にボタンが付いております。','襟元にボタンが付いています。'],
  ['前は上下から開けることができます。','前は上下から開けられます。'],
  ['裏地を取り外すことが可能となっております。','裏地を取り外せます。'],
  ['前を開けて羽織ることができます。','前を開けて羽織れます。'],
  ['袖口は2段階で調節が可能です。','袖口は2段階で調節できます。'],
  ['フードは取り外しが可能となっております。','フードは取り外せます。'],
  ['フードの取り外しが可能です。','フードの取り外しが可能です。'],
  ['袖口の調節が可能です。','袖口の調節が可能です。'],
  ['着丈を比較の目安とすることができます。','着丈を比較の目安とすることができます。'],
  ['フードは専用ボタンが必要な場合のみ取り外し可能です。','フードは専用ボタンが必要な場合のみ取り外し可能です。'],
  ['長さを調節できる仕様となっております。','長さを調節できます。'],
  ['内側にポケットを備えた仕様です。','内側にポケットを備えています。'],
  ['ご覧いただきありがとうございます✨\nまた、フードは取り外せます。ぜひご検討ください。','フードは取り外せます。'],
  ['・肩ひもの長さを調節することが可能です。\n・肩ひもの長さを調節できます。','・肩ひもの長さを調節できます。'],
  ['私はよく愛用していました。襟を立てても着られます。幅広いシーンで活躍します。','襟を立てても着られます。'],
  ['条件を満たす場合のみ、交換することができます。','条件を満たす場合のみ、交換することができます。'],
  ['付属のボタンは別売品と交換することができます。','付属のボタンは別売品と交換することができます。'],
  ['袖は外すことができません。外側に破れがあります。','袖は外すことができません。外側に破れがあります。'],
  ['右は1.5cmです。左は15cmです。','右は1.5cmです。左は15cmです。'],
  ['「取り外すことができます」と記載されています。','「取り外すことができます」と記載されています。'],
]) {
  assert.equal(intro(text),expected,text);
  assert.equal(intro(expected),expected,'stable: '+text);
}
const longA='前を閉じるとボタンが隠れて、襟元まですっきりと見えるデザインです。';
const longB='袖をひと折りすると、裏地のストライプが手元から少しのぞきます。';
assert.equal(intro(longA+longB),longA+'\n'+longB);
assert.equal(intro('・'+longA+longB),'・'+longA+longB);
console.log('PASS seller voice, natural endings, dimensions, paragraph breaks and disclosure protection');

// Regression cases for generated introductions. No edit to a seller's own text.
for (const unbroken of [
  'フードをしまうためのポケットが襟元に付いています。',
  '小さく折りたためるデザインで家の中でも場所を取りません。',
  'すっきりとした見た目ながらも内側に大きなポケットが付いています。',
  '昔ながらのデザインで落ち着いた印象の一着です。',
  'または白いシャツに合わせると襟の柄がよく映えます。',
  '裏地の柄が見えるのですが表側は無地になっています。',
  'フードは別売のパーツを使用することで取り付けることができます。',
  '「袖を折り返すと内側のラインが見えるのが特徴です」と記載されています。',
  '革靴と合わせて、雨の日も足がぬれないようにしたい方におすすめです。',
  '右側は幅1.5cmです。左側は幅15cmです。',
]) assert.equal(intro(unbroken),unbroken);
for (const [source, wanted] of [
  ['使わないときは小さく折りたためるので旅行にも便利です。','使わないときは小さく折りたためるので、旅行にも便利です。'],
  ['こちらの商品は、袖を折り返すと裏地の柄がのぞくのが特徴です。','袖を折り返すと、裏地の柄がのぞきます。'],
  ['中にシャツを着ることができるので肌寒い日の重ね着にも使えます。','中にシャツを着られるので、肌寒い日の重ね着にも使えます。'],
  ['ベルトで長さの調節をすることができます。','ベルトで長さを調節できます。'],
  ['本製品は、ファスナーを開けることで内側の柄が見えます。','ファスナーを開けると、内側の柄が見えます。'],
  ['大きめのポケットが付いているのが特徴です。スマホも収納することが可能です。','大きめのポケットが付いています。スマホも収納できます。'],
  ['黒のパンツと合わせて、上品な装いにまとめたい方にもおすすめです。','黒のパンツと合わせると、装いが上品な印象にまとまります。'],
  ['シャツの上からでも羽織れます。普段使いにおすすめの一枚です。ぜひご検討くださいませ。','シャツの上からでも羽織れます。'],
  ['小さく折りたためます。さらに、コンパクトに折りたたむことができます。','小さく折りたためます。'],
  ['内側にポケットが付いています。また、内側にポケットが付いています。','内側にポケットが付いています。'],
  ['また,胸元の刺繍がアクセントです。胸元の刺繍がポイントです。','胸元の刺繍がアクセントです。'],
]) {
  assert.equal(intro(source),wanted,source);
  assert.equal(intro(wanted),wanted,'stable: '+source);
  assert.ok(hooks.buildDescription({item:'トップス',appeal:source},'','','women').includes(wanted),source);
}
assert.equal(hooks.cleanSeasonMarketingSentences('夏向けにぴったりな一枚です。', {disallowedPatterns:[/夏向け/g]}), '');
console.log('PASS intact words, actual use, concise details and stable seller introductions');
