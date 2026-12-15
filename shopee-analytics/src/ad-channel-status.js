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
    availability: 'available',
    owner: 'ADS',
    source: '/api/v2/ads/get_all_cpc_ads_daily_performance（店铺级 CPC 广告每日合计）',
    confirmedAt: '2026-12-05',
    detail: '店铺整体的广告数据有接口：花费、曝光、点击、订单、GMV、ROAS 按天一行，'
      + '而且已经在同步（415 天 × 3 店）。',
    // ★ 口径要说清楚 ——
    //   平台**不按广告格式拆分**：活动的类型只有 PRODUCT_AD 与 GMS 两种，
    //   而「店铺广告 / 品牌广告 / 直播广告」作为独立格式没有端点。
    // ★ 所以这一页给的是「这家店的广告合计」，
    //   不是「某一种广告格式」。
    caveat: '口径是这家店的广告合计 —— 平台不按广告格式拆分（活动的类型只有 PRODUCT_AD 与 GMS），'
      + 'Live Ads 与品牌广告作为独立格式没有端点。',
  },
  {
    key: 'brand',
    label: 'Brand Ads',
    // ★ 2026-12-07 改判：从 needs_authorization 改成 no_endpoint。
    //   之前写「需先授权 Brand Portal」，那会让人以为
    //   授权之后就能拿到品牌广告的花费与曝光 —— **拿不到**。
    //
    //   实测（生产 ADS 真令牌，Redragon Indonesia OS）：
    //     · 21 条品牌广告候选路径全部 error_not_found ——
    //       路径压根不存在，不是「没勾权限」，所以勾权限也没用；
    //     · 官方《API permission list for Ads Service App Type》
    //       （2026-05-27）列的 24 个 Ads 端点全是商品级与店铺级，
    //       没有任何品牌级广告端点；
    //     · principal 命名空间下 5 条品牌广告候选路径同样全部不存在。
    //   品牌级表现（销售、访客、联盟、直播、视频）在 Brand Portal 应用里，
    //   但那是**品牌主体的经营表现**，不是广告投放数据。
    availability: 'no_endpoint',
    owner: 'BRAND_PORTAL',
    source: '品牌广告投放数据：无端点；品牌主体级表现：/api/v2/principal/get_shop_sales_performance_detail',
    confirmedAt: '2026-12-07',
    detail: '品牌广告的投放数据（花费、曝光、点击、ROAS）平台没有开放给任何应用 —— '
      + '2026-12-07 用 ADS 真令牌逐条实测 21 条候选路径，全部 error_not_found（路径不存在，不是没勾权限）；'
      + '官方 Ads 类权限清单（2026-05-27）的 24 个端点也全是商品级与店铺级，没有品牌级。'
      + '品牌级表现（销售、访客、联盟、直播、视频）在 Brand Portal 应用里。',
    // ★ 后台页签 ≠ 平台接口 —— 这一条最容易被误读：
    //   卖家中心 Shopee Ads 下面有 Product Ads / Shop Ads / Brand Ads / Live Ads
    //   四个页签，那是**卖家中心的投放界面分类**，不是开放平台的应用权限。
    //   而 Search Brand Ads 只对**白名单 Mall 卖家**开放：
    //   普通卖家在后台看得见这个页签，但不具备投放资格，指标恒为 0。
    caveat: '卖家中心后台的 Brand Ads 页签是投放界面，不是开放平台接口 —— '
      + 'Search Brand Ads 仅对白名单 Mall 卖家开放，普通卖家能看见页签但没有投放，指标恒为 0。',
    // ★ 授权 Brand Portal 之后**能得到什么、不能得到什么**要说清，
    //   否则「已授权 · 可接入」这个说法会让人以为投放数据也在里面。
    ownerNote: '授权 Brand Portal 后能拿到的是品牌主体的销售、访客、联盟、直播与视频表现，'
      + '仍然拿不到品牌广告的花费、曝光与点击 —— 那部分只能从卖家中心导出。',
  },
  {
    key: 'live',
    label: 'Live Ads',
    // ★ 2026-12-15 改判：从 needs_authorization 改成 no_endpoint。
    //   ONLINE（Livestream）应用虽然已授权，但它没有「列出店铺播过哪几场」的端点
    //   （get_session_list 等 10 条候选路径全部 error_not_found），
    //   只能按已知 session_id 查单场；店铺直播总览要走 Brand Portal 的
    //   get_shop_livestream_performance，而那也不是投放数据。
    //   写 needs_authorization 会让徽章显示「已授权 · 可接入」——假承诺。
    availability: 'no_endpoint',
    owner: 'ONLINE',
    source: '直播广告投放数据：无端点；单场指标：/api/v2/livestream/get_session_metric（需已知 session_id）；店铺直播总览：Brand Portal /api/v2/principal/get_shop_livestream_performance',
    confirmedAt: '2026-12-05',
    detail: '直播广告的投放数据（花费、曝光、点击）没有端点，平台没有开放给任何应用 —— '
      + '2026-12-05/06 用 Livestream 真令牌把 10 条「列出店铺场次」的候选路径逐个问过，全部 error_not_found（路径不存在，不是没勾权限）。'
      + '单场指标端点在，但必须先知道 session_id；店铺直播总览要走 Brand Portal。',
    caveat: '直播广告的花费与曝光仍然拿不到 —— 只能从卖家中心导出后导入。',
    ownerNote: 'Livestream 应用即使已授权，也只能按已知 session_id 查单场的观看、互动；'
      + '店铺直播总览需要 Brand Portal，而那是表现数据，不是直播广告的投放数据。',
    ownerBadge: '投放数据无接口 · 单场表现可查',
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
    caveat: channel.caveat || null,
    source: channel.source,
    owner: channel.owner,
    ownerLabel: channel.owner ? (AD_CHANNEL_OWNER_LABELS[channel.owner] || channel.owner) : null,
    ownerAuthorized: channel.owner ? authorizedApps.has(channel.owner) : false,
    ownerNote: channel.ownerNote || null,
  };
  if (channel.availability === 'available') {
    return { ...base, badge: '接口可用', tone: 'good', nextStep: '这一类已经在同步，数据随时可以看。' };
  }
  if (channel.availability === 'no_endpoint') {
    // ★ 「平台压根没有这个端点」与「这个应用没勾权限」是两回事：
    //   前者去后台勾权限也没用，只能导出。
    // ★ 而如果这一类还有**另一个应用能提供的那部分**（比如品牌级表现），
    //   要把边界说清楚 ——
    //   「已授权 · 可接入」会让人以为投放数据也在里面，那就成了假承诺。
    const ownerPart = base.ownerNote
      ? ` ${base.ownerNote}`
      : (base.ownerAuthorized
        ? ` ${base.ownerLabel || channel.owner} 已经授权，但这一类的投放数据仍不在其中。`
        : '');
    return {
      ...base,
      badge: base.ownerAuthorized
        ? (channel.ownerBadge || '投放数据无接口 · 品牌表现可接入')
        : '平台无此接口',
      tone: base.ownerAuthorized ? 'warn' : 'bad',
      nextStep: '这一类的投放数据只能从卖家中心导出后导入 —— 平台没有可调的端点。' + ownerPart,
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
