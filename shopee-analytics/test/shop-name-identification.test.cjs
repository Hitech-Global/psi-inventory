'use strict';

/**
 * 从文件名认出是哪一家店。
 *
 * ★ 为什么只能靠文件名 ——
 *   卖家中心的「店铺数据」报表里**没有店铺 ID**，
 *   店名只出现在文件名里，而且是卖家中心那套写法：
 *   小写、不带空格、不带标点。
 *
 * ★ 认错了比不猜更坏 ——
 *   不猜他还会看一眼，
 *   猜错他就根本不知道那家的数跑去了别处。
 *   所以：
 *     —— 报表类型的名字要先排除（认成店名就完了）
 *     —— 不够像就不认，把候选摆出来让他选
 */

const assert = require('assert');
const path = require('path');

const {
  normalizeShopName,
  isReportTypeWord,
  shopTokenFromFileName,
  nameSimilarity,
  identifyShopFromFileName,
} = require('../src/shop-name-identification');

// ★ 生产库里的七家店（照着查出来的值抄的）
const SHOPS = [
  {
    shopId: 1101364305,
    displayName: 'REDRAGON Indonesia Official Store',
    importSourceShopName: 'REDRAGON Indonesia Official Store',
    operatorLabel: 'Redragon Indonesia Official',
  },
  { shopId: 1326456001, displayName: 'Shop 1326456001', importSourceShopName: null, operatorLabel: 'Netac Official Store' },
  { shopId: 1520133690, displayName: 'Redragon Indonesia OS', importSourceShopName: 'Redragon Official Store', operatorLabel: null },
  { shopId: 1691523559, displayName: 'Redragon Global Store', importSourceShopName: null, operatorLabel: null },
  { shopId: 1760289140, displayName: 'Redragon Malaysia Local', importSourceShopName: 'Redragon Malaysia Store', operatorLabel: null },
  { shopId: 1763801092, displayName: 'Redragon Thailand OS', importSourceShopName: null, operatorLabel: null },
  { shopId: 1770037299, displayName: 'Shop 1770037299', importSourceShopName: null, operatorLabel: 'Netac Malaysia' },
];

// ── 店名的写法 ──
// ★ 期望值用拼接写出来 ——
//   手打那串小写字母很容易少一个字母，
//   而少一个字母会让「本来认得出的」变成「认不出」，
//   测试还照样过 —— 那是假绿。
assert.equal(normalizeShopName('Redragon Global Store'),
  'redragon' + 'global' + 'store',
  'the name is written the way the seller centre writes it');
assert.equal(normalizeShopName('REDRAGON Indonesia Official Store'),
  'redragon' + 'indonesia' + 'official' + 'store',
  'and it does not care about spaces or case');

// ── 报表类型的名字不算店名 ──
for (const word of ['parentskudetail', 'shop-stats', 'shopstats', 'ads', 'keyword', 'performance']) {
  assert(isReportTypeWord(word), `${word} is a report type, not a shop`);
}
assert(!isReportTypeWord('reddragonglobalstore'), 'a shop name is not a report type');

// ── 文件名里第一段是店名 ──
assert.equal(
  shopTokenFromFileName('reddragonglobalstore.shop-stats.20261001-20261031.xlsx'),
  'reddragon' + 'global' + 'store',
  'the shop name comes first',
);
assert.equal(
  shopTokenFromFileName('parentskudetail.20261001_20261031.xlsx'),
  null,
  'a file that only says what it is does not name a shop',
);

// ── 每一家都要认得出 ──
for (const shop of SHOPS) {
  const source = shop.importSourceShopName || shop.operatorLabel || shop.displayName;
  const fileName = `${normalizeShopName(source)}.shop-stats.20261001-20261031.xlsx`;
  const found = identifyShopFromFileName(fileName, SHOPS);
  assert.equal(found.shopId, shop.shopId,
    `${fileName} must be recognised as ${shop.shopId}`);
  assert(found.confidence >= 0.85, `and be sure of it`);
}

// ── 报表类型的文件不能被认成店 ──
for (const fileName of [
  'parentskudetail.20261001_20261031.xlsx',
  'Shopee-Ads-Overall-Data-01_10_2026-31_10_2026.csv',
  'shop-stats.20261001-20261031.xlsx',
  'keyword-report.20261001-20261031.csv',
]) {
  const found = identifyShopFromFileName(fileName, SHOPS);
  assert.equal(found.shopId, null,
    `${fileName} is not about a shop and must not be attributed to one`);
}

// ── 不够像就不认，把候选摆出来 ──
const unsure = identifyShopFromFileName('someothershop.shop-stats.20261001-20261031.xlsx', SHOPS);
assert.equal(unsure.shopId, null, 'an unfamiliar name must not be guessed at');
assert(Array.isArray(unsure.candidates), 'and the candidates must be there to choose from');

// ── 候选按像不像排 ──
const candidates = identifyShopFromFileName(
  'redragonmalaysiastore.shop-stats.20261001-20261031.xlsx', SHOPS).candidates;
assert(candidates.length >= 2, 'more than one candidate');
for (let i = 1; i < candidates.length; i += 1) {
  assert(candidates[i - 1].score >= candidates[i].score, 'the closest comes first');
}

// ── 两家名字像的时候不能认错 ──
// ★ 「Redragon Indonesia Official Store」与「Redragon Official Store」——
//   前一个规范化后是后者加上 indonesia，
//   所以包含关系成立，但**不是同一家**。
const ambiguous = identifyShopFromFileName(
  'redragonindonesiaofficialstore.shop-stats.20261001-20261031.xlsx', SHOPS);
assert.equal(ambiguous.shopId, 1101364305, 'the longer name is the Indonesian one');
assert.notEqual(ambiguous.shopId, 1520133690, 'and not the shorter one');

console.log('The shop is found in the file name: ok');
