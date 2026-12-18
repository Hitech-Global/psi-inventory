'use strict';

/**
 * ERP 数据页四张明细表（退货退款 / 优惠券 / 折扣活动 / 绩效事件）共用的查询小工具。
 *
 * ★ 以前这四张表都在一个接口里整表下发、在前端全量排版：
 *   查询没有筛选、没有分页，读者只能在一屏里找。
 *   现在筛选 / 排序 / 分页都落到 SQL，这里放共用的参数规整逻辑 ——
 *   放在一处，四张表的口径才不会各写各的。
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 只认 YYYY-MM-DD；别的写法当没传（不猜日期）。 */
function erpDateOnly(value) {
  const text = value === null || value === undefined ? '' : String(value).trim();
  return DATE_PATTERN.test(text) ? text : null;
}

/** 搜索词 → ILIKE 模式；转义通配符，空串当没传。 */
function erpLikePattern(value) {
  const text = value === null || value === undefined ? '' : String(value).trim();
  if (!text) return null;
  return `%${text.replace(/[\\%_]/g, ch => `\\${ch}`)}%`;
}

/** 排序：只接受白名单里的列，方向只认 asc / desc，其余落回默认。 */
function erpSortClause(sort, order, allowed, fallbackKey) {
  // ★ 只认对象自身的键：`sort=__proto__` / `constructor` 不能顺着原型链拿到函数当列名。
  const own = key => typeof key === 'string' && Object.hasOwn(allowed, key) ? key : null;
  const key = own(sort) || own(fallbackKey) || Object.keys(allowed)[0];
  const column = allowed[key];
  const direction = String(order || '').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  return `${column} ${direction}`;
}

/** 每页条数：1–500，认不出用默认值。 */
function erpLimit(value, fallback = 20) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), 500);
}

/** 偏移量：≥0 的整数，认不出当 0。 */
function erpOffset(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

/** 细看一页时用的错误：带 HTTP 状态码，路由里直接转成响应。 */
function erpBadRequest(code, message) {
  const error = new Error(message);
  error.status = 400;
  error.code = code;
  return error;
}

module.exports = {
  erpDateOnly,
  erpLikePattern,
  erpSortClause,
  erpLimit,
  erpOffset,
  erpBadRequest,
};
