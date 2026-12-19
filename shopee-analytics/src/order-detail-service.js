'use strict';

/**
 * 订单明细的「取数层」。
 *
 * ★ 费用先从**库里每日抓存的那份**读，读不到才现抓一次：
 *   订单头与商品行来自日常同步（get_order_detail，库里已有真值）；
 *   费用拆分来自 ERP 的 payment/get_escrow_detail（实测可用，
 *   待出货 / 待付款的订单也返回完整 order_income）。
 *   2026-12-07 起这份费用每日自动抓取入库（shopee_order_fees），
 *   所以绝大多数订单点开是直接读库 —— 快，而且历史单也能查。
 *   ★ 不插值、不用订单总额估费用。
 *     抓不到就把原因原样带回去，由页面显示「未同步」。
 */

const { loadAppCredential } = require('./config');
const { ShopeeTokenManager } = require('./token-manager');
const { createRoleClient } = require('./client-factory');
const { buildOrderDetail, buildFeeGroups } = require('./order-detail');
const { fetchEscrow, reasonFor } = require('./order-escrow');
const { coreAmounts } = require('./order-fee-service');

const ESCROW_PATH = '/api/v2/payment/get_escrow_detail';
const ORDER_DETAIL_PATH = '/api/v2/order/get_order_detail';
// ★ 只要金额、商品与支付/运费这几个字段。
//   recipient_address 是收货地址，属于个人资料，这里不取也不展示。
// ★ 物流与买家留言是订单的业务信息，后台详情页也显示它们 ——
//   拿不到就显示「未同步」，而不是空着让读者以为平台没这回事。
const DETAIL_FIELDS = [
  'total_amount', 'item_list', 'payment_method',
  'actual_shipping_fee', 'estimated_shipping_fee',
  // 物流：承运商、包裹与轨迹、取件完成时间、履约方式
  'shipping_carrier', 'package_list', 'pickup_done_time', 'fulfillment_flag',
  // 买家留言与留言更新时间
  'note', 'note_update_time',
  // 支付与取消：付款时间、取消原因与取消方
  'pay_time', 'cancel_reason', 'cancel_by', 'buyer_cancel_reason',
  'buyer_username',
  // 业务补充字段：实际运费是否确认、申报商品信息、拆单、代发货、买家用户 ID
  'actual_shipping_fee_confirmed', 'goods_to_declare', 'split_up',
  'dropshipper', 'buyer_user_id',
  // ★ recipient_address（收货地址）**仍然不取** ——
  //   那是个人资料，不是订单的业务信息。页面上会写明为什么没有这一栏。
].join(',');

function unwrap(payload) {
  return payload && payload.response ? payload.response : (payload || {});
}

class ShopeeOrderDetailService {
  constructor({
    pool,
    tokenRepository,
    feeRepository = null,
    credentialLoader = role => loadAppCredential(role, { requireToken: false }),
    createClient = createRoleClient,
    tokenManagerFactory = null,
    now = () => new Date(),
  }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool is required');
    if (!tokenRepository) throw new Error('tokenRepository is required');
    this.pool = pool;
    // ★ 每日抓存的那份费用。缺了也不影响 —— 只是退回「每次现抓」。
    this.feeRepository = feeRepository;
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

    let fetchedAt = this.now().toISOString();
    let escrow = null;
    let feeReason = null;
    let detail = null;
    let fromCache = false;
    // ★ accessToken 必须留在函数作用域：费用命中库缓存时也要用它去取
    //   订单详情扩展字段（付款时间 / 履约方式 / 运费 / 物流 / 留言）。
    //   之前它只声明在「现抓费用」的分支里，缓存命中时这里引用不到，
    //   抛出的 ReferenceError 又被下面的 catch 静默吞掉 → 页面上这些字段全是「— / 未同步」。
    let accessToken = null;
    const ensureAccessToken = async () => {
      if (!accessToken) accessToken = await this.erpClient().getAccessToken(Number(shopId));
      return accessToken;
    };

    // ★ 先读库：每日抓存的那份（2026-12-07 起）。
    //   命中就直接用，不再花一次 API 调用。
    if (this.feeRepository && typeof this.feeRepository.getFee === 'function') {
      const stored = await this.feeRepository.getFee({ shopId, orderSn });
      if (stored && stored.rawJson && stored.rawJson.order_income) {
        escrow = stored.rawJson;
        fromCache = true;
        fetchedAt = stored.fetchedAt ? new Date(stored.fetchedAt).toISOString() : fetchedAt;
      }
    }

    // 库里没有 → 现抓一次（并顺手存进库，下次就是直接读）。
    if (!escrow) {
      try {
        await ensureAccessToken();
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

      const live = await fetchEscrow({
        client: this.erpClient().client,
        shopId,
        accessToken,
        orderSn,
      });
      escrow = live.escrow;
      feeReason = live.reason;

      if (escrow && this.feeRepository && typeof this.feeRepository.upsertFee === 'function') {
        // ★ 顺手存下：抓到的就是平台真值，存起来下次直接读。
        try {
          const income = escrow.order_income || {};
          await this.feeRepository.upsertFee({
            shopId,
            orderSn,
            orderStatus: order.order_status,
            currency: order.currency,
            rawJson: escrow,
            feeGroups: buildFeeGroups(income, escrow.buyer_payment_info || null),
            itemFees: Array.isArray(income.items) ? income.items : [],
            core: coreAmounts(income, escrow.buyer_payment_info || null),
            orderStatusAtFetch: order.order_status,
            fetchedAt: this.now().toISOString(),
          });
        } catch {
          // 存不进去不影响这一次展示 —— 费用已经拿到手上了。
        }
      }
    }

    // 订单详情的扩展字段是补充信息，取不到不影响费用与商品明细的展示。
    try {
      const payload = await this.erpClient().client.shopRequest({
        path: ORDER_DETAIL_PATH,
        shopId: Number(shopId),
        method: 'GET',
        accessToken: await ensureAccessToken(),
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
      fromCache,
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
