'use strict';

/**
 * TikTok 店铺健康服务。
 * ============================================================================================
 * 调平台官方的 SPS 端点，把结果整理成可展示的健康结论。
 *
 * ★ 与 Shopee 的健康评估路线不同
 * ---------------------------------
 * Shopee 那边是我们自己定度量、自己比达标线；
 * TikTok 这边平台直接给了：
 *   overview → 总分、层级、同层级百分位、各维度得分、待改进问题
 *   metrics  → 每个指标的 benchmarks（优秀线/较差线）、score、status、原因
 *
 * 所以本服务**不做任何自己的阈值判断**，只负责：
 *   1. 调两个端点；
 *   2. 整理成统一结构；
 *   3. 交给评估模块生成结论。
 *
 * ★ 平台没给的指标就是没有
 *   不拿别的指标顶替，不自己算一个 —— 那是编造。
 */

const {
  buildSignals,
  normalizeMetrics,
  normalizeOverview,
  overallStatus,
} = require('./tiktok-health-evaluation');

/** 达人的健康端点需要 shop_cipher。 */

/**
 * 平台明确表示「这个区域没有 SPS」的错误码。
 *
 * 2026-12-14 实测：印尼（ID）店铺调两个 SPS 端点都返回
 *   Operation Not Allowed. Cannot retrieve shop performance for region 'ID':
 *   shop performance is not supported in this region.   code = 38011502
 * 官方文档写明 SPS 诊断域仅 US 区域店铺可用。这不是「没数据」，也不是代码能绕过的。
 */
const SPS_REGION_UNSUPPORTED_CODE = 38011502;

/**
 * 判断一个失败是不是「区域不支持 SPS」。
 *
 * @param {*} error
 * @returns {boolean}
 */
function isRegionUnsupported(error) {
  if (!error) return false;
  if (Number(error.code) === SPS_REGION_UNSUPPORTED_CODE) return true;
  return /shop performance is not supported in (this )?region/i.test(String(error.message || ''));
}

/**
 * 从错误文案里取出平台说的区域代码（例如 region 'ID'）。
 *
 * @param {*} error
 * @returns {string|null}
 */
function extractRegion(error) {
  const match = /region ['"]([A-Za-z]{2})['"]/i.exec(String((error && error.message) || ''));
  return match ? match[1].toUpperCase() : null;
}

/**
 * TikTok 店铺健康服务。
 */
class TikTokHealthService {
  /**
   * @param {object} options
   * @param {object} options.client Shop Open API 客户端（要签名的那种）
   * @param {object} options.tokenRepository
   * @param {object} [options.env]
   * @param {string} [options.appKey]
   */
  constructor({ client, tokenRepository, env = process.env, appKey = '' }) {
    if (!client) throw new Error('client is required');
    if (!tokenRepository) throw new Error('tokenRepository is required');
    this.client = client;
    this.tokenRepository = tokenRepository;
    this.env = env;
    // ★ token 表的主键含 app_key —— load() 不传 appKey 就永远查不到那行，
    //   结果是有凭据也报 TIKTOK_CREDENTIAL_MISSING。
    this.appKey = String(appKey || env.TIKTOK_APP_KEY || '').trim();
  }

  /**
   * 读一个店铺的健康状况。
   *
   * @param {object} options
   * @param {string} options.regionGroup
   * @param {string} options.shopId
   * @param {string} options.shopCipher
   * @returns {Promise<object>}
   */
  async getShopHealth({ regionGroup = 'ROW', shopId, shopCipher }) {
    if (!shopId) throw new Error('shopId is required');
    if (!shopCipher) throw new Error('shopCipher is required: cipher and shop id are a pair');

    const credential = await this.tokenRepository.load({ appKey: this.appKey, regionGroup, shopId });
    if (!credential) {
      const error = new Error(`No TikTok Shop credential for shop ${shopId}`);
      error.code = 'TIKTOK_CREDENTIAL_MISSING';
      throw error;
    }

    // 两个端点都要 —— overview 给总分与问题，metrics 给各项指标与达标线。
    // 只有一个拿到也不算失败：能显示的部分照常显示。
    const [overviewResult, metricsResult] = await Promise.allSettled([
      this._fetchOverview({ accessToken: credential.accessToken, shopCipher }),
      this._fetchMetrics({ accessToken: credential.accessToken, shopCipher }),
    ]);

    const overview = overviewResult.status === 'fulfilled' ? overviewResult.value : null;
    const rawMetrics = metricsResult.status === 'fulfilled' ? metricsResult.value : [];

    const errors = [];
    if (overviewResult.status === 'rejected') {
      errors.push({
        endpoint: 'overview',
        code: overviewResult.reason && overviewResult.reason.code !== undefined ? overviewResult.reason.code : null,
        message: overviewResult.reason?.message || String(overviewResult.reason),
      });
    }
    if (metricsResult.status === 'rejected') {
      errors.push({
        endpoint: 'metrics',
        code: metricsResult.reason && metricsResult.reason.code !== undefined ? metricsResult.reason.code : null,
        message: metricsResult.reason?.message || String(metricsResult.reason),
      });
    }

    const normalizedOverview = normalizeOverview(overview || {});
    const normalizedMetrics = normalizeMetrics(rawMetrics);
    const status = overallStatus(normalizedMetrics);

    // ★ 区域不支持 SPS（目前只对 US 开放）时，平台给的是明确的拒绝，
    //   不是「暂无数据」。把这件事原样说清楚，而不是让页面显示成「没拉到数据」。
    const overviewError = overviewResult.status === 'rejected' ? overviewResult.reason : null;
    const metricsError = metricsResult.status === 'rejected' ? metricsResult.reason : null;
    if (isRegionUnsupported(overviewError) || isRegionUnsupported(metricsError)) {
      const region = extractRegion(overviewError) || extractRegion(metricsError) || null;
      return {
        shopId,
        regionGroup,
        supported: false,
        reason: 'SPS_REGION_UNSUPPORTED',
        region,
        message: `TikTok 官方 SPS 店铺健康分目前只对 US 区域店铺开放，当前店铺所在区域${region ? `（${region}）` : ''}不支持该接口（平台返回 38011502）。`,
        overview: normalizedOverview,
        metrics: normalizedMetrics,
        status,
        signals: [],
        errors,
      };
    }

    return {
      shopId,
      regionGroup,
      supported: true,
      overview: normalizedOverview,
      metrics: normalizedMetrics,
      status,
      signals: buildSignals({ overview: normalizedOverview, metrics: normalizedMetrics }),
      errors,
    };
  }

  /**
   * 读 SPS 总览。
   *
   * @param {object} options
   * @returns {Promise<object>}
   */
  async _fetchOverview({ accessToken, shopCipher }) {
    const data = await this.client.request({
      path: '/analytics/202606/shop_performances/overview',
      accessToken,
      method: 'GET',
      requiresShopCipher: true,
      shopCipher,
    });
    return data || {};
  }

  /**
   * 读 SPS 指标明细。
   *
   * @param {object} options
   * @returns {Promise<Array<object>>}
   */
  async _fetchMetrics({ accessToken, shopCipher }) {
    const data = await this.client.request({
      path: '/analytics/202606/shop_performances/metrics',
      accessToken,
      method: 'GET',
      requiresShopCipher: true,
      shopCipher,
    });
    const metrics = (data && data.metrics) || [];
    return Array.isArray(metrics) ? metrics : [];
  }
}

module.exports = {
  TikTokHealthService,
  SPS_REGION_UNSUPPORTED_CODE,
  isRegionUnsupported,
  extractRegion,
};
