'use strict';

/**
 * 第三方商品评价服务的「容错」解析器。
 *
 * ★ 为什么需要容错：官方 Shopee Seller API 不提供商品级评价数/评分，
 *   只能接第三方聚合/爬虫服务（JustOneAPI、TMAPI、EveryInfra …），
 *   这些服务的返回结构各不相同，且可能随版本变化。
 *   所以这里不绑定某一家，而是尝试多个常见路径提取：
 *     · 平均评分 rating_star / rating / average_rating / item_rating.rating_star
 *     · 评价总数 rating_count / rcount / total / review_count / cmt_count
 *     · 各星级分布 rating_1..rating_5 / rcount[1..5]
 *   拉不到就返回 null —— 上层显示「—」，绝不编造。
 */

/** 把各种「数字」形态安全转成有限数，否则 null。 */
function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 从一个对象里按候选键名取第一个有效数字。 */
function firstNumber(obj, keys) {
  if (!obj || typeof obj !== 'object') return null;
  for (const key of keys) {
    const n = toNumber(obj[key]);
    if (n !== null) return n;
  }
  return null;
}

/**
 * 尝试从 rcount / rating_count 数组里取 1~5 星数量。
 * 平台常见形态： rcoun[0]=1星 … [4]=5星；或对象 {1:..,2:..}；或 rating_1..rating_5。
 */
function extractBreakdown(obj) {
  if (!obj || typeof obj !== 'object') return [null, null, null, null, null];
  const out = [null, null, null, null, null];
  const arrKeys = ['rcount', 'rating_count', 'rating_count_list', 'star_count', 'ratings'];
  for (const key of arrKeys) {
    const v = obj[key];
    if (Array.isArray(v) && v.length >= 5) {
      for (let i = 0; i < 5; i += 1) {
        const n = toNumber(v[i]);
        if (n !== null) out[i] = n;
      }
      if (out.some(n => n !== null)) return out;
    }
  }
  for (let i = 1; i <= 5; i += 1) {
    const n = firstNumber(obj, [`rating_${i}`, `star_${i}`, `count_${i}`, `${i}_star`]);
    if (n !== null) out[i - 1] = n;
  }
  return out;
}

/** 从各星级分布反推总数（若没直接给 rating_count）。 */
function sumBreakdown(breakdown) {
  const present = breakdown.filter(n => n !== null);
  if (!present.length) return null;
  return present.reduce((a, b) => a + b, 0);
}

/** 从各星级分布反推平均分（若没直接给 rating_star）。 */
function weightedStar(breakdown) {
  let num = 0;
  let den = 0;
  for (let i = 0; i < 5; i += 1) {
    if (breakdown[i] !== null) {
      num += breakdown[i] * (i + 1);
      den += breakdown[i];
    }
  }
  if (!den) return null;
  return Math.round((num / den) * 100) / 100;
}

/** 递归找第一个长得像「评分对象」的节点，限制深度避免遍历整个大响应。 */
function findRatingNode(root, depth = 0) {
  if (!root || typeof root !== 'object' || depth > 4) return null;
  const starKeys = ['rating_star', 'average_rating', 'avg_rating', 'rating', 'score'];
  const countKeys = ['rating_count', 'rcount', 'review_count', 'comment_count', 'cmt_count', 'total'];
  const hasStar = starKeys.some(k => toNumber(root[k]) !== null);
  const hasCount = countKeys.some(k => toNumber(root[k]) !== null || Array.isArray(root[k]));
  if (hasStar || hasCount) return root;
  const candidates = ['item_rating', 'rating', 'reviews', 'review', 'data', 'item', 'product', 'result', 'stats', 'summary'];
  for (const key of candidates) {
    if (root[key] !== null && typeof root[key] === 'object') {
      const found = findRatingNode(root[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * 归一化一个商品评分响应。
 * @param {object} payload 第三方服务返回的完整 JSON（已 parse；code=0 的外层）
 * @returns {{ratingStar:number|null, ratingCount:number|null, breakdown:number[]}|null}
 */
function normalizeRating(payload) {
  if (!payload || typeof payload !== 'object') return null;
  // 业务失败码：JustOneAPI 用 code=0 表示成功；TMAPI 等用 code=200 / success。
  if (payload.code !== undefined && ![0, 200, '0', '200'].includes(payload.code)) return null;
  if (payload.success === false) return null;

  const data = payload.data !== undefined ? payload.data : payload;
  const node = findRatingNode(data) || (typeof data === 'object' ? data : null);
  if (!node) return null;

  const breakdown = extractBreakdown(node);
  let ratingStar = firstNumber(node, ['rating_star', 'average_rating', 'avg_rating', 'rating', 'score']);
  let ratingCount = firstNumber(node, ['rating_count', 'review_count', 'comment_count', 'cmt_count', 'total', 'count']);

  // rating_count 可能是数组（=分布），此时 firstNumber 已跳过数组，用分布求和补上。
  if (ratingCount === null) {
    for (const key of ['rcount', 'rating_count']) {
      if (Array.isArray(node[key])) {
        const arr = [];
        for (let i = 0; i < 5; i += 1) arr[i] = toNumber(node[key][i]);
        ratingCount = sumBreakdown(arr);
        for (let i = 0; i < 5; i += 1) if (breakdown[i] === null) breakdown[i] = arr[i];
        if (ratingCount !== null) break;
      }
    }
  }
  if (ratingCount === null) ratingCount = sumBreakdown(breakdown);
  if (ratingStar === null) ratingStar = weightedStar(breakdown);

  if (ratingStar === null && ratingCount === null) return null;
  // 合理性裁剪：评分应落在 1~5，评价数非负。
  if (ratingStar !== null && (ratingStar < 1 || ratingStar > 5)) ratingStar = null;
  if (ratingCount !== null && ratingCount < 0) ratingCount = null;

  return { ratingStar, ratingCount, breakdown };
}

module.exports = { normalizeRating, toNumber };
