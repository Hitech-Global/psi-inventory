'use strict';

/**
 * 抓一笔订单的结算明细（ERP 应用）。
 *
 * ★ 只有 ERP 应用能调 /api/v2/payment/get_escrow_detail ——
 *   ADS 应用调它会被拒（"This app type has no permission to this API"）。
 * ★ 抓不到就返回原因，不返回替代值：
 *   订单总额不是费用，费率反推出来的佣金不是佣金。
 */

const ESCROW_PATH = '/api/v2/payment/get_escrow_detail';

function unwrap(payload) {
  return payload && payload.response ? payload.response : (payload || {});
}

/** 平台答「还没算到 / 无权限 / 令牌过期」—— 各自给一句人能读懂的话。 */
function reasonFor(error) {
  const raw = String((error && error.message) || error || '未知错误');
  if (/no permission|not authorized|forbidden/i.test(raw)) {
    return `ERP 应用无该接口权限（${raw.slice(0, 140)}）`;
  }
  if (/token|expired|refresh|auth/i.test(raw)) {
    return `ERP 令牌不可用或已过期（${raw.slice(0, 140)}）`;
  }
  return `平台接口未返回费用明细（${raw.slice(0, 140)}）`;
}

/**
 * 抓一笔。
 *
 * @returns {{escrow: object|null, reason: string|null}}
 *   escrow 为 null 时 reason 一定非空 —— 调用方要把它原样带给读者。
 */
async function fetchEscrow({ client, shopId, accessToken, orderSn }) {
  try {
    const payload = await client.shopRequest({
      path: ESCROW_PATH,
      shopId: Number(shopId),
      accessToken,
      method: 'GET',
      query: { order_sn: orderSn },
    });
    const response = unwrap(payload);
    if (response.error) {
      return {
        escrow: null,
        reason: `平台返回错误 ${response.error}：${String(response.message || '').slice(0, 120)}`,
      };
    }
    if (!response.order_income) {
      return { escrow: null, reason: '平台未返回 order_income' };
    }
    return { escrow: response, reason: null };
  } catch (error) {
    return { escrow: null, reason: reasonFor(error) };
  }
}

module.exports = { ESCROW_PATH, unwrap, reasonFor, fetchEscrow };
