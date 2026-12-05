'use strict';

/**
 * 广告的四种投放格式，各自的数据来源在平台上的确定状态。
 * ============================================================================================
 * 背景：广告诊断页有四个页签 —— Product Card / Shop+ Ads / Brand Ads / Live Ads。
 *   只有第一个是真接了数据的（它读的是商品级广告那几个端点），
 *   另外三个当时只是**页面结构**，徽章上写着一句「接口状态待确认」。
 *
 * ★ 那句话是假的 ——
 *   「待确认」的意思是还没查，而下面这些是查过的：
 *   2026-12-05 用 ADS 应用（Live 2045578）的真令牌，
 *   拿店 1520133690 逐个问过 29 条候选路径，
 *   把平台自己的回答记了下来。
 *
 * ★ 判定标准（与 src/shopee-permission.js 一致）：
 *   · 端点存在、这个应用没勾它 → 平台答 error_api_permission；
 *   · 路径压根没有             → 平台答 error_not_found。
 *   两者要分开 —— 前者去后台勾权限就有，后者勾了也没有。
 *
 * ★ 官方依据：开放平台《API permission list for Ads Service App Type》
 *   （open.shopee.com/faq/648，最后更新 2026-05-27）
 *   列了 Ads 类应用可调的 24 个端点 ——
 *   **全是商品级（product_level / gms / cpc）**，
 *   没有一个店铺级、品牌级或直播级的广告端点。
 *
 * @typedef {'available'|'no_endpoint'|'needs_authorization'} AdChannelAvailability
 */

/**
 * 四个页签各自的确定状态。
 *
 * ★ owner 是「谁持有这个数据」——
 *   三个待确认的格式里，数据分别落在**不同的应用**上，
 *   而其中两个应用现在还没授权。
 */
const AD_CHANNELS = Object.freeze([
  {
    key: 'product-card',
    label: 'Product Card',
    availability: 'available',
    owner: 'ADS',
    source: '/api/v2/ads/get_product_level_campaign_id_list 等商品级广告端点',
    confirmedAt: '2026-12-05',
    detail: '商品级广告（关键词 / 手动 / GMS·GMV Max）已有接口并在同步，2026-12-05 实测通过。',
  },
  {
    key: 'shop-plus',
    label: 'Shop+ Ads',
    availability: 'no_endpoint',
    owner: null,
    source: null,
    confirmedAt: '2026-12-05',
    detail: '平台 Ads 模块没有店铺级广告端点，官方 Ads 权限清单里也没有；'
      + '实测 25 条候选路径全部 error_not_found。只能从卖家中心导出后导入。',
  },
  {
    key: 'brand',
    label: 'Brand Ads',
    availability: 'needs_authorization',
    owner: 'BRAND_PORTAL',
    source: '/api/v2/principal/get_shop_sales_performance_detail（品牌级销售表现）',
    confirmedAt: '2026-12-05',
    detail: '广告投放数据本身没有端点（实测候选路径全部 error_not_found）；'
      + '品牌级**表现**在 Brand Portal 应用里。',
  },
  {
    key: 'live',
    label: 'Live Ads',
    availability: 'needs_authorization',
    owner: 'ONLINE',
    source: '/api/v2/livestream/get_session_list、get_session_metric（直播场次与指标）',
    confirmedAt: '2026-12-05',
    detail: '广告投放数据本身没有端点（实测候选路径全部 error_not_found）；'
      + '直播**表现**在 Livestream 应用里。',
  },
]);

/**
 * 应用角色 → 页面上怎么称呼它。
 * ★ 照后台 App List 上的原样写 ——
 *   读者要能在自己的后台里对上号。
 */
const AD_CHANNEL_OWNER_LABELS = Object.freeze({
  ADS: 'Shopee Ads',
  BRAND_PORTAL: 'Shopee Brand Portal',
  ONLINE: 'Livestream',
  VIDEO: 'Video',
});

/**
 * 一个页签现在的确定状态。
 *
 * @param {object} channel AD_CHANNELS 里的一项
 * @param {Set<string>} authorizedApps 已经授权的应用角色
 * @returns {object}
 */
function describeAdChannel(channel, authorizedApps = new Set()) {
  const base = {
    key: channel.key,
    label: channel.label,
    availability: channel.availability,
    confirmedAt: channel.confirmedAt,
    detail: channel.detail,
    source: channel.source,
    owner: channel.owner,
    ownerLabel: channel.owner ? (AD_CHANNEL_OWNER_LABELS[channel.owner] || channel.owner) : null,
    ownerAuthorized: channel.owner ? authorizedApps.has(channel.owner) : false,
  };
  if (channel.availability === 'available') {
    return { ...base, badge: '接口可用', tone: 'good', nextStep: '这一类已经在同步，数据随时可以看。' };
  }
  if (channel.availability === 'no_endpoint') {
    return {
      ...base,
      badge: '平台无此接口',
      tone: 'bad',
      nextStep: '这一类只能从卖家中心导出后导入 —— 平台没有可调的端点。',
    };
  }
  // ★ 需要另一个应用，而那个应用现在授权了没有 ——
  //   这两件事对读者意味着完全不同的下一步。
  if (base.ownerAuthorized) {
    return {
      ...base,
      badge: '已授权 · 可接入',
      tone: 'good',
      nextStep: `${base.ownerLabel || channel.owner} 已经授权，这一类可以接入它的数据了。`,
    };
  }
  return {
    ...base,
    badge: `需先授权 ${base.ownerLabel || channel.owner}`,
    tone: 'warn',
    nextStep: `到「平台接入」里给 ${base.ownerLabel || channel.owner} 点一次「连接」，授权后这一类才能取到数。`,
  };
}

module.exports = {
  AD_CHANNELS,
  AD_CHANNEL_OWNER_LABELS,
  describeAdChannel,
};
