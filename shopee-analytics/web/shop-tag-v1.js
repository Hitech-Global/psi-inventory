'use strict';

/**
 * 店铺选项上的「国家 / 店铺类型」小字标记 —— 所有店铺下拉共用的一套口径。
 *
 * ★ 为什么要单独一份：
 *   店铺下拉散在好几个地方（顶部筛选、TikTok 各页签、广告导入、访客导入、
 *   卖家中心广告导入……）。每处各自拼一遍，写着写着就会出现
 *   「ID」「印尼」「本土店」「本土」「跨境店-3PF」好几种说法并排。
 *   这里只做两件事：从店铺对象里取出国家名与类型标签，
 *   再序列化成 <option> 上的 data-* 属性，交给下拉组件去画小字。
 *
 * ★ 口径：
 *   国家 —— 代码是权威（ID/MY/TH…），中文名由 CountryNames 表补；
 *   类型 —— 只认后端 shopType（Shopee 看平台闲 is_cb，TikTok 看 seller_type），
 *           读不到就显示「类型未同步」，不拿店名反推。
 *
 * ★ 不再显示 ROW（TikTok 的 region_group）——
 *   它只是内部按 region_group 分区的键，只有「ROW」一个取值，
 *   对读者没有信息量，所有下拉与页面都不再出现。
 */
(function () {
  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function countryOf(shop) {
    if (!shop) return '';
    const code = shop.countryCode || shop.region || '';
    const fallback = shop.countryName || '';
    if (window.CountryNames && typeof window.CountryNames.countryLabel === 'function') {
      return window.CountryNames.countryLabel(code, fallback);
    }
    return String(fallback || code || '').trim();
  }

  function typeOf(shop) {
    const type = (shop && shop.shopType) || null;
    const label = type && type.label ? String(type.label) : '';
    if (!label) return { label: '', tone: '' };
    const code = String(type.code || '');
    const tone = code === 'local' ? 'local' : code === 'cross_border' ? 'cross' : 'unknown';
    return { label, tone };
  }

  /** 序列化成 <option> 上的 data-* 属性（值已经过转义）。 */
  function dataAttrs(shop) {
    const country = countryOf(shop);
    const type = typeOf(shop);
    let attrs = '';
    if (country) attrs += ` data-country="${esc(country)}"`;
    if (type.label) attrs += ` data-type="${esc(type.label)}" data-tone="${esc(type.tone)}"`;
    return attrs;
  }

  /** 纯文本形式（给 title / 无障碍文案用）：`印尼 · 本土店`。 */
  function metaText(shop) {
    return [countryOf(shop), typeOf(shop).label].filter(Boolean).join(' · ');
  }

  window.ShopTags = { esc, countryOf, typeOf, dataAttrs, metaText };
})();
