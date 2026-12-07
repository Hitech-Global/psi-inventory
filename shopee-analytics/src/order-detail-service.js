'use strict';

/**
 * 订单明细的「取数层」。
 *
 * ★ 点开一笔订单时**实时**问平台，而不是拿库里的旧数凑：
 *   订单头与商品行来自日常同步（get_order_detail，库里已有真值）；
 *   费用拆分来自 ERP 的 payment/get_escrow_detail（实测可用，
 *   待出货 / 待付款的订单也返回完整 order_income）。
 *   ★ 只做 SELECT 与 GET，不写库、不缓存、不插值。
 *     抓不到就把原因原样带回去，由页面显示「未同步」。
 */

const { loadAppCredential } = require('./config');
const { ShopeeTokenManager } = require('./token-manager');
const { createRoleClient } = require('./client-factory');
const { buildOrderDetail } = require('./order-detail');

const ESCROW_PATH = '/api/v2/payment/get_escrow_detail';
const ORDER_DETAIL_PATH = '/api/v2/order/get_order_detail';
// ★ 只要金额、商品与支付/运费这几个字段。
//   recipient_address 是收货地址，属于个人资料，这里不取也不展示。
const DETAIL_FIELDS = [
  'total_amount', 'item_list', 'payment_method',
  'actual_shipping_fee', 'estimated_shipping_fee',
].join(',');

function unwrap(payload) {
  return payload && payload.response ? payload.response : (payload || {});
}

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

class ShopeeOrderDetailService {
  constructor({
    pool,
    tokenRepository,
    credentialLoader = role => loadAppCredential(role, { requireToken: false }),
    createClient = createRoleClient,
    tokenManagerFactory = null,
    now = () => new Date(),
  }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool is required');
    if (!tokenRepository) throw new Error('tokenRepository is required');
    this.pool = pool;
    this.tokenManager = tokenManagerFactory
      ? tokenManagerFactory({ tokenRepository, credentialLoader })
      : new ShopeeTokenManager({ tokenRepository, credentialLoader });
    this.createClient = createClient;
    this.now = now;
    this.erp = null;
  }

  /** 延迟到第一次真的要点单时才建客户端 —— 启动时不因缺凭据而失败。 */
  erpClient() {
    if (!this.erp) {
      this.erp = this.createClient('ERP', { tokenManager: this.tokenManager });
    }
    return this.erp;
  }

  async loadOrder({ shopId, orderSn }) {
    const orderResult = await this.pool.query(
      `SELECT shop_id, order_sn, order_status, create_time, update_time,
              currency, total_amount, raw_json, synced_at
       FROM shopee_orders
       WHERE shop_id=$1 AND order_sn=$2`,
      [shopId, orderSn],
    );
    const order = orderResult.rows[0];
    if (!order) return null;

    const itemsResult = await this.pool.query(
      `SELECT item_id, model_id, item_sku, model_sku, quantity,
              original_price, unit_price, promotion_type, promotion_id, raw_json
       FROM shopee_order_items
       WHERE shop_id=$1 AND order_sn=$2
       ORDER BY item_id, model_id`,
      [shopId, orderSn],
    );

    const fetchedAt = this.now().toISOString();
    let escrow = null;
    let feeReason = null;
    let detail = null;

    let accessToken;
    try {
      accessToken = await this.erpClient().getAccessToken(Number(shopId));
    } catch (error) {
      return buildOrderDetail({
        order,
        dbItems: itemsResult.rows,
        escrow: null,
        detail: null,
        fetchedAt,
        feeReason: reasonFor(error),
      });
    }

    try {
      const payload = await this.erpClient().client.shopRequest({
        path: ESCROW_PATH,
        shopId: Number(shopId),
        accessToken,
        method: 'GET',
        query: { order_sn: orderSn },
      });
      const response = unwrap(payload);
      if (response.error) feeReason = `平台返回错误 ${response.error}：${String(response.message || '').slice(0, 120)}`;
      else escrow = response.order_income ? response : null;
      if (!escrow && !feeReason) feeReason = '平台未返回 order_income';
    } catch (error) {
      feeReason = reasonFor(error);
    }

    // 订单详情的扩展字段是补充信息，取不到不影响费用与商品明细的展示。
    try {
      const payload = await this.erpClient().client.shopRequest({
        path: ORDER_DETAIL_PATH,
        shopId: Number(shopId),
        accessToken,
        method: 'GET',
        query: {
          order_sn_list: orderSn,
          response_optional_fields: DETAIL_FIELDS,
        },
      });
      const response = unwrap(payload);
      detail = (Array.isArray(response.order_list) ? response.order_list : [])[0] || null;
    } catch {
      detail = null;
    }

    return buildOrderDetail({
      order,
      dbItems: itemsResult.rows,
      escrow,
      detail,
      fetchedAt,
      feeReason,
    });
  }
}

module.exports = {
  ShopeeOrderDetailService,
  ESCROW_PATH,
  ORDER_DETAIL_PATH,
  DETAIL_FIELDS,
  reasonFor,
};
