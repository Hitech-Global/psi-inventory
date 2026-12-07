'use strict';

/**
 * 订单费用明细的「每日抓取」层。
 *
 * ★ 为什么每天抓：
 *   订单的费用不是下单那一刻就定的 —— 待发货、待收货时的佣金与服务费
 *   会随平台结算变化，订单走完流程才是终值。
 *   所以规则是：**还没抓到过的抓一次；抓过但订单还没到终态的再抓一次**；
 *   已经终态的不再抓（那时的费用不会再变，抓太勤只是白耗 API 配额）。
 *
 * ★ 抓不到就**不写那一行**：宁可这一格空着并写明原因，
 *   也不能写一个凑出来的数 —— 费用是这个系统里最容易被看错的一类数。
 */

const { loadAppCredential } = require('./config');
const { ShopeeTokenManager } = require('./token-manager');
const { createRoleClient } = require('./client-factory');
const { fetchEscrow, reasonFor } = require('./order-escrow');
const { buildFeeGroups, buildItemRows } = require('./order-detail');

/** 订单走到这些状态就不再变了 —— 费用从此定稿。 */
const TERMINAL_ORDER_STATUSES = Object.freeze([
  'COMPLETED', 'CANCELLED', 'IN_CANCEL', 'PROCESSED', 'TO_RETURN', 'FULFILLED', 'DELIVERED',
]);

/** 常用金额：全部照抄平台原值，一个都不算。 */
function coreAmounts(income, buyerInfo) {
  const num = value => (value === null || value === undefined || value === ''
    ? null : Number(value));
  return {
    buyerTotalAmount: num(income?.buyer_total_amount),
    escrowAmount: num(income?.escrow_amount),
    commissionFee: num(income?.commission_fee),
    serviceFee: num(income?.service_fee),
    sellerTransactionFee: num(income?.seller_transaction_fee),
    orderAmsCommissionFee: num(income?.order_ams_commission_fee),
    buyerPaidShippingFee: num(buyerInfo?.buyer_paid_shipping_fee),
    actualShippingFee: num(income?.actual_shipping_fee),
  };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

class ShopeeOrderFeeService {
  constructor({
    pool,
    tokenRepository,
    feeRepository,
    credentialLoader = role => loadAppCredential(role, { requireToken: false }),
    createClient = createRoleClient,
    tokenManagerFactory = null,
    now = () => new Date(),
    wait = sleep,
  }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    if (!tokenRepository) throw new Error('tokenRepository is required');
    if (!feeRepository) throw new Error('feeRepository is required');
    this.pool = pool;
    this.feeRepository = feeRepository;
    this.now = now;
    this.wait = wait;
    this.tokenManager = tokenManagerFactory
      ? tokenManagerFactory({ tokenRepository, credentialLoader })
      : new ShopeeTokenManager({ tokenRepository, credentialLoader });
    this.createClient = createClient;
    this.erp = null;
  }

  /** 延迟到第一次真的要用时才建客户端 —— 启动时不因缺凭据而失败。 */
  erpClient() {
    if (!this.erp) this.erp = this.createClient('ERP', { tokenManager: this.tokenManager });
    return this.erp;
  }

  /**
   * 抓一笔并落库。
   *
   * @returns {{ok: boolean, reason: string|null, written: boolean}}
   */
  async fetchAndStore({ shopId, orderSn, orderStatus = null, currency = null }) {
    let accessToken;
    try {
      accessToken = await this.erpClient().getAccessToken(Number(shopId));
    } catch (error) {
      return { ok: false, reason: reasonFor(error), written: false };
    }

    const { escrow, reason } = await fetchEscrow({
      client: this.erpClient().client,
      shopId,
      accessToken,
      orderSn,
    });
    if (!escrow) return { ok: false, reason, written: false };

    const income = escrow.order_income || {};
    const buyerInfo = escrow.buyer_payment_info || null;
    const feeGroups = buildFeeGroups(income, buyerInfo);
    const itemFees = Array.isArray(income.items) ? income.items : [];

    await this.feeRepository.upsertFee({
      shopId,
      orderSn,
      orderStatus,
      currency,
      rawJson: escrow,
      feeGroups,
      itemFees,
      core: coreAmounts(income, buyerInfo),
      orderStatusAtFetch: orderStatus,
      fetchedAt: this.now().toISOString(),
    });
    return { ok: true, reason: null, written: true };
  }

  /**
   * 把这家店该抓的订单都抓一遍。
   *
   * @returns {{scanned:number, fetched:number, written:number, failed:number, reasons:object}}
   */
  async syncOrderFees({
    shopId,
    lookbackDays = 30,
    limit = 500,
    intervalMs = 80,
    terminalStatuses = TERMINAL_ORDER_STATUSES,
  } = {}) {
    const candidates = await this.feeRepository.listCandidates({
      shopId,
      lookbackDays,
      terminalStatuses,
      limit,
    });
    const summary = {
      scanned: candidates.length,
      fetched: 0,
      written: 0,
      failed: 0,
      reasons: {},
    };
    if (!candidates.length) return summary;

    for (const candidate of candidates) {
      const result = await this.fetchAndStore({
        shopId,
        orderSn: candidate.orderSn,
        orderStatus: candidate.orderStatus,
      });
      if (result.ok) {
        summary.fetched += 1;
        if (result.written) summary.written += 1;
      } else {
        summary.failed += 1;
        const key = String(result.reason || '未知原因').slice(0, 120);
        summary.reasons[key] = (summary.reasons[key] || 0) + 1;
      }
      // ★ 平台限流：一次别太快。
      if (intervalMs > 0) await this.wait(intervalMs);
    }
    return summary;
  }
}

module.exports = {
  ShopeeOrderFeeService,
  TERMINAL_ORDER_STATUSES,
  coreAmounts,
};
