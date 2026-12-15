'use strict';

/**
 * 从文件名认出这是哪一家店。
 *
 * ★ 为什么只能靠文件名 ——
 *   卖家中心的「店铺数据」报表里**没有店铺 ID**，
 *   只有店名，而且店名只出现在文件名里。
 *   （广告报表不一样，它表格里自带 Shop ID，
 *   所以那条路一直是直的。）
 *
 * ★ 文件名长什么样 ——
 *   卖家中心把店名写成小写、不带空格的样子：
 *     redragonindonesiaofficialstore.shopee-shop-stats.20261001-20261031.xlsx
 *   店名在第一段，后面是报表类型与日期范围。
 *
 * ★ 但第一段**不一定**是店名 ——
 *     parentskudetail.20261001_20261031.xlsx
 *   第一段是报表类型（「商品详情」）。
 *   认错了就会把一家的数写进另一家 ——
 *   所以报表类型的名字要先排除掉。
 *
 * ★ 认不出的时候不能瞎猜 ——
 *   猜错了比不猜更坏：不猜他还会选一下，猜错他就不知道了。
 *   所以认不出就**把候选摆出来让他选**，
 *   候选按像不像排，第一个是最像的。
 */

/**
 * 卖家中心那些报表类型的名字。
 *
 * ★ 这些词出现在文件名的第一段时，它说的不是店名。
 */
const REPORT_TYPE_WORDS = Object.freeze([
  'parentskudetail',
  'parentsku',
  'productdetail',
  'product',
  'shopstats',
  'shopstatistic',
  'shopstatistics',
  'shopstatisticsreport',
  'shopeestats',
  'businessinsights',
  'order',
  'orders',
  'sales',
  'ads',
  'adsreport',
  'keyword',
  'keywordreport',
  'promotion',
  'promotions',
  'campaign',
  'campaignreport',
  'performance',
  'affiliate',
  'affiliateperformance',
  'live',
  'livestream',
  'video',
  'shopgrowth',
  'overview',
  'dashboard',
  'report',
]);

/**
 * 把店名写成比的样子 —— 卖家中心那套写法。
 *
 * ★ 卖家中心把店名里的空格和标点去掉，写成小写 ——
 *   「Redragon Indonesia Official Store」
 *   → 「redragonindonesiaofficialstore」
 *   两边都这样处理，才比得上。
 */
function normalizeShopName(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .toLowerCase()
    // 去掉所有不是字母数字的字符 —— 空格、点、横线、斜杠、括号都算
    .replace(/[^a-z0-9]/g, '');
}

/**
 * 文件名第一段是不是报表类型而不是店名。
 */
function isReportTypeWord(token) {
  const key = normalizeShopName(token);
  if (!key) return true;
  return REPORT_TYPE_WORDS.some(word => key === word || key.startsWith(word));
}

/**
 * 文件名里说的店名。
 *
 * @param {string} fileName
 * @returns {string|null} 规范化后的店名，认不出就 null
 */
function shopTokenFromFileName(fileName) {
  const raw = String(fileName || '').trim();
  if (!raw) return null;
  const withoutExtension = raw.replace(/\.(xlsx|xls|csv)$/i, '');
  // ★ 文件名可能是「店名.报表类型.日期」，
  //   也可能只有一段（那它自己就是店名）。
  const parts = withoutExtension.split('.').filter(Boolean);
  for (const part of parts) {
    if (isReportTypeWord(part)) continue;
    // ★ 日期那一段也排除掉
    if (/^\d+$/.test(part)) continue;
    if (/^\d{6,8}[-_]?\d{0,8}$/.test(part)) continue;
    return normalizeShopName(part);
  }
  return null;
}

/**
 * 两个名字像不像。
 *
 * ★ 分数从 0 到 1：
 *   1   完全一样
 *   0.9 一个是另一个的前缀（卖家中心有时会省掉国家）
 *   0.7 一半一样
 *   0   毫无关系
 */
function nameSimilarity(left, right) {
  const a = normalizeShopName(left);
  const b = normalizeShopName(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return 0.9;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) return 0.85;

  // ★ 一半一样 ——
  //   「redragonindonesiaofficialstore」与「redragonofficialstore」
  //   前半截（redragon）一样，后半不一样。
  const shortest = a.length <= b.length ? a : b;
  const longest = a.length <= b.length ? b : a;
  let shared = 0;
  for (const ch of shortest) if (longest.includes(ch)) shared += 1;
  const ratio = shortest.length ? shared / shortest.length : 0;
  return ratio >= 0.6 ? 0.5 + ratio * 0.2 : 0;
}

/**
 * 一家店所有可能的名字。
 *
 * ★ 三个来源 ——
 *   import_source_shop_name：注册店铺时填的，
 *     那就是卖家中心里的店名，**最准**。
 *   display_name：给人看的名字，通常也带店名。
 *   operator_label：内部显示名。
 */
function namesOfShop(shop) {
  const names = [];
  for (const field of ['importSourceShopName', 'displayName', 'operatorLabel']) {
    const value = shop && shop[field];
    if (value && String(value).trim()) names.push(String(value).trim());
  }
  return names;
}

/**
 * 这个文件名是关于哪一家店的。
 *
 * @param {string} fileName
 * @param {Array} shops 店列表
 * @returns {{shopId: number|null, confidence: number, matchedBy: string|null,
 *            candidates: Array}}
 */
function identifyShopFromFileName(fileName, shops) {
  const token = shopTokenFromFileName(fileName);
  const candidates = [];
  for (const shop of shops || []) {
    const names = namesOfShop(shop);
    let best = { score: 0, by: null, name: null };
    for (const name of names) {
      // ★ 源店名最准 —— 它就是卖家中心里的那个名字
      const weight = name === shop.importSourceShopName ? 1 : 0.96;
      const score = nameSimilarity(token, name) * weight;
      if (score > best.score) best = { score, by: name, name };
    }
    if (best.score > 0) {
      candidates.push({
        shopId: shop.shopId,
        score: Number(best.score.toFixed(3)),
        matchedBy: best.name,
        displayName: shop.displayName || String(shop.shopId),
        // ★ 候选店铺也要带上国家与店铺类型 —— 下拉里要跟别的店铺框一样标出来。
        countryCode: shop.countryCode || null,
        countryName: shop.countryName || null,
        shopType: shop.shopType || null,
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.shopId - b.shopId);

  if (!token) {
    return { shopId: null, confidence: 0, matchedBy: null, candidates: candidates.slice(0, 8), token: null };
  }

  // ★ 只有足够像才认 ——
  //   0.9 以上（一样，或者一个是另一个的前缀）才自动认。
  //   0.85（包含关系）也认 —— 卖家中心有时会在店名后面加东西。
  //   再往下就让人选 —— 猜错了比不猜更坏。
  const best = candidates[0];
  if (best && best.score >= 0.85) {
    return {
      shopId: best.shopId,
      confidence: best.score,
      matchedBy: best.matchedBy,
      candidates: candidates.slice(0, 8),
      token,
    };
  }
  return { shopId: null, confidence: best ? best.score : 0, matchedBy: null, candidates: candidates.slice(0, 8), token };
}

module.exports = {
  REPORT_TYPE_WORDS,
  normalizeShopName,
  isReportTypeWord,
  shopTokenFromFileName,
  nameSimilarity,
  namesOfShop,
  identifyShopFromFileName,
};
