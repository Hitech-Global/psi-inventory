'use strict';

/**
 * 订单统计页的「趋势 + 地区分布」两块。
 *
 * ★ 所有数字都来自 /orders/stats 与 /orders/regions，
 *   它们只读订单表并如实聚合。广告花费 / 广告销售额 / ROAS 不在这里，
 *   本模块不画、不估、不编 —— 页面顶部已写明。
 * ★ 地图用高德底图 + 国家区域着色（World 行政区划面图层）：
 *   · Key 是**占位符**，需要你到高德开放平台申请后替换（见 README / 交付说明）；
 *   · 国家区域按订单量色阶着色（浅蓝 → 黄 → 橙红），行政边界与地名都来自高德官方图层，
 *     不自行绘制国界；省不够分时退回中心点圆形标记；
 *   · 没有 Key 时地图区显示「待配置」，排名表照常可用。
 */

(function () {
  // ★ 占位符 —— 申请地址 https://console.amap.com → 应用管理 → 创建应用 → Web端(JS API)
  //   Key 用运行时注入（见 docs/amap-key-setup.md），不写死在仓库里。
  const AMAP_KEY_PLACEHOLDER = 'AMAP_KEY_PLACEHOLDER';
  // ★ 不在模块顶层读 window.__AMAP_KEY__ —— 全局探测测试要求延迟到函数调用时再读，
  //   避免 defer 顺序下别的脚本全局尚未就绪。
  function amapKey() {
    return (typeof window !== 'undefined' && window.__AMAP_KEY__) || AMAP_KEY_PLACEHOLDER;
  }
  // ★ 2021-12 之后申请的 Web端(JS API) Key 是「Key + 安全密钥」成对使用：
  //   安全密钥必须在 SDK 加载前写入 window._AMapSecurityConfig，否则底图会被拒。
  function amapSecurityCode() {
    return (typeof window !== 'undefined' && window.__AMAP_SECURITY_CODE__) || '';
  }
  // ★ 底图语言跟随界面语言：高德 JS API 2.0 用 languageCode 控制图面标注语言（默认 zh 简体中文）。
  //   多语言地图属「高级地图能力」，Key 须在高德控制台提工单开通后才会生效；
  //   未开通时该参数被忽略、图面仍为中文，不影响底图与标记。
  const AMAP_LANGUAGE_BY_LOCALE = { zh: 'zh', ja: 'ja', en: 'en', id: 'id', th: 'th', vi: 'vi', pt: 'pt', es: 'es' };
  function currentLocale() {
    try {
      const i18n = window.ShopeeI18n;
      return (i18n && typeof i18n.locale === 'function' && i18n.locale()) || 'zh';
    } catch (error) { return 'zh'; }
  }
  function amapLanguageCode() {
    return AMAP_LANGUAGE_BY_LOCALE[currentLocale()] || 'en';
  }
  /** 地图里动态拼的文案：中文 / 日文环境用中文（由 i18n 引擎翻成日文），其余语言回落英文。 */
  function mapText(zh, en) {
    const locale = currentLocale();
    return locale === 'zh' || locale === 'ja' ? zh : en;
  }
  // ★ 日文语境下地图气泡不能出现 Indonesia / Thailand / Malaysia 等英文国名。
  const COUNTRY_LABEL_JA = Object.freeze({
    ID: 'インドネシア', MY: 'マレーシア', TH: 'タイ', SG: 'シンガポール', PH: 'フィリピン',
    VN: 'ベトナム', BR: 'ブラジル', MX: 'メキシコ', RU: 'ロシア',
  });
  function mapCountryLabel(code, zh, en) {
    if (currentLocale() === 'ja') return COUNTRY_LABEL_JA[String(code || '').toUpperCase()] || zh;
    return mapText(zh, en);
  }

  // 国家标签落点（GCJ-02，高德坐标），只用于地图标记，不是国界数据。
  // ★ 东南亚国家在 zoom=4 下距离很近，落点略作错开避免药丸标签互相压盖。
  const COUNTRY_CENTERS = {
    ID: [111.5, -3.6], MY: [101.8, 4.8], TH: [99.0, 15.6],
    SG: [106.3, 0.0], PH: [123.2, 12.6], VN: [108.8, 16.2],
    BR: [-51.9, -14.2], MX: [-102.5, 23.6], RU: [95.0, 61.0],
  };
  // 国家标签：与 shop-orders-ui-v1.js 同一套口径。
  // ★ 币种→国家是 Shopee 东南亚站点的真实一一对应；认不出就显示「—」，不编造。
  const CURRENCY_COUNTRY = Object.freeze({
    IDR: 'ID', MYR: 'MY', THB: 'TH', SGD: 'SG', PHP: 'PH', VND: 'VN',
    CNY: 'CN', BRL: 'BR', MXN: 'MX', RUB: 'RU', TWD: 'TW',
  });
  const COUNTRY_LABEL = Object.freeze({
    ID: '印度尼西亚', MY: '马来西亚', TH: '泰国', SG: '新加坡', PH: '菲律宾',
    VN: '越南', CN: '中国', BR: '巴西', MX: '墨西哥', RU: '俄罗斯', TW: '中国台湾',
  });
  // ISO2 → ISO3：高德 DistrictLayer.World 的 SOC 字段用 ISO3 国家代码。
  const AMAP_SOC = Object.freeze({
    ID: 'IDN', MY: 'MYS', TH: 'THA', SG: 'SGP', PH: 'PHL', VN: 'VNM',
    CN: 'CHN', BR: 'BRA', MX: 'MEX', RU: 'RUS', TW: 'TWN',
  });
  // ISO3 → ISO2：鼠标悬停 / 点击国家面时用 getDistrictByContainerPos 拾取 SOC 后反查订单数据。
  const AMAP_SOC_TO_ISO2 = Object.freeze(Object.fromEntries(
    Object.entries(AMAP_SOC).map(([iso2, soc]) => [soc, iso2]),
  ));
  // 地图上的国家英文名（英文界面用；中文界面用 COUNTRY_LABEL）。
  const COUNTRY_LABEL_EN = Object.freeze({
    ID: 'Indonesia', MY: 'Malaysia', TH: 'Thailand', SG: 'Singapore', PH: 'Philippines',
    VN: 'Vietnam', CN: 'China', BR: 'Brazil', MX: 'Mexico', RU: 'Russia', TW: 'Taiwan, China',
  });
  // 订单量色阶：低 → 浅蓝，中 → 黄，高 → 橙红（与左侧图例同一组色）。
  const HEAT_STOPS = [
    [0, [126, 200, 227]],
    [0.35, [246, 214, 82]],
    [0.7, [245, 138, 46]],
    [1, [232, 62, 28]],
  ];
  /** 0~1 比例 → 色阶颜色。 */
  function heatColor(ratio) {
    const r = Math.max(0, Math.min(1, Number(ratio) || 0));
    for (let i = 1; i < HEAT_STOPS.length; i += 1) {
      const [r1, c1] = HEAT_STOPS[i];
      if (r <= r1) {
        const [r0, c0] = HEAT_STOPS[i - 1];
        const t = (r - r0) / ((r1 - r0) || 1);
        const mix = c0.map((v, idx) => Math.round(v + (c1[idx] - v) * t));
        return `rgb(${mix[0]},${mix[1]},${mix[2]})`;
      }
    }
    const last = HEAT_STOPS[HEAT_STOPS.length - 1][1];
    return `rgb(${last[0]},${last[1]},${last[2]})`;
  }

  /** 单个国家代码 → 标签 HTML（code 徽标 + 中文名）。 */
  function countryTag(code) {
    const c = String(code || '').trim().toUpperCase();
    // ★ 没回填国家 / 地区的订单（Shopee 缺 region、TikTok 缺省 / 市）会归到
    //   「未标注地区」行，countryCode 为 null —— 以前输出一个破折号，在地区榜
    //   里看着就是「国家列空白」。这里显式标成「? 未标注」并给出原因提示。
    if (!c || !COUNTRY_LABEL[c]) {
      return '<span class="orders-country-tag is-unknown" title="订单未回填国家 / 地区（Shopee 缺 region、TikTok 缺省 / 市），已归入「未标注地区」">'
        + '<b>?</b> 未标注</span>';
    }
    return `<span class="orders-country-tag" title="${esc(COUNTRY_LABEL[c])}"><b>${esc(c)}</b> ${esc(COUNTRY_LABEL[c])}</span>`;
  }

  /** 单个币种 → 国家标签。 */
  function countryOfCurrency(currency) {
    const code = CURRENCY_COUNTRY[String(currency || '').trim().toUpperCase()];
    return code ? countryTag(code) : '—';
  }

  /** 一组币种（按月聚合的多币种 map）→ 去重后的国家标签集合。 */
  function countrySetOfCurrencies(currencyMap) {
    const codes = [...new Set(Object.keys(currencyMap || {})
      .map(c => CURRENCY_COUNTRY[String(c).trim().toUpperCase()]).filter(Boolean))].sort();
    if (!codes.length) return '—';
    return `<span class="orders-country-set">${codes.map(countryTag).join('')}</span>`;
  }

  let currentStats = null;
  let currentRegions = null;
  let granularity = 'day';
  let tiktokGranularity = 'day';
  // TikTok 订单页复用同一套趋势 / 地区组件，但使用独立的 DOM ID 前缀。
  let activePrefix = '';
  let mapPrefix = '';
  function withPrefix(prefix, fn) {
    const previous = activePrefix;
    activePrefix = prefix || '';
    try { return fn(); } finally { activePrefix = previous; }
  }
  // ★ 全历史数据缓存：默认区间只有近 7 天，"按月"要展示库里所有月份，
  //   所以按月时单独拉一份全历史（start=固定早日期, end=今天），与当前区间数据分开缓存。
  //   key 为筛选签名，筛选变化时缓存自动失效重新拉。
  let fullHistoryStats = null;
  let fullHistoryKey = '';
  let mapInstance = null;
  let mapMarkers = [];
  let mapLabels = [];
  let mapLayer = null;
  let mapHeat = new Map();
  let mapLabelRefs = [];
  let currentMapRows = [];
  let selectedCountry = null;
  let hoveredCountry = null;
  let hoveredSoc = null;
  let mapInteractionsBound = false;
  let lastSelectClick = { code: null, at: 0 };
  let choroplethLoading = false;
  let choroplethUnavailable = false;
  let sdkRequested = false;
  // ★ 关闭底图文字标注（showLabel:false）后，国家名只用我们自己的高对比药丸标签，
  //   避免底图小字与覆盖物文字重叠、发虚；国界与审图号仍由高德官方图层提供。
  const MAP_LABEL_STYLE = {
    'background-color': 'rgba(255,255,255,.96)',
    border: '1px solid rgba(15,23,42,.14)',
    'padding': '3px 8px',
    'border-radius': '999px',
    'box-shadow': '0 2px 6px rgba(15,23,42,.14)',
    'font-size': '12.5px',
    'font-weight': '700',
    'line-height': '1.3',
    'color': '#111827',
    'white-space': 'nowrap',
    'text-shadow': 'none',
    'cursor': 'pointer',
  };
  const MAP_LABEL_STYLE_HOVER = Object.assign({}, MAP_LABEL_STYLE, {
    'background-color': '#fff7ed',
    border: '1px solid #f97316',
    'box-shadow': '0 3px 10px rgba(249,115,22,.26)',
    'color': '#9a3412',
  });
  const MAP_LABEL_STYLE_ACTIVE = {
    'background-color': '#101828',
    border: '1px solid #101828',
    'padding': '3px 8px',
    'border-radius': '999px',
    'box-shadow': '0 3px 10px rgba(15,23,42,.28)',
    'font-size': '12.5px',
    'font-weight': '700',
    'line-height': '1.3',
    'color': '#ffffff',
    'white-space': 'nowrap',
    'text-shadow': 'none',
    'cursor': 'pointer',
  };

  /** 有 Key 时才动态加载高德 SDK —— 占位符阶段不发任何外部请求。 */
  function ensureAmapSdk(onReady) {
    const key = amapKey();
    if (key === AMAP_KEY_PLACEHOLDER) return;
    if (window.AMap) { onReady(); return; }
    if (sdkRequested) return;
    sdkRequested = true;
    const securityCode = amapSecurityCode();
    if (securityCode) {
      window._AMapSecurityConfig = Object.assign({}, window._AMapSecurityConfig, { securityJsCode: securityCode });
    }
    const script = document.createElement('script');
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(key)}`;
    script.async = true;
    script.onload = () => { if (window.AMap) onReady(); };
    script.onerror = () => {
      setMapUnavailable(true);
      const host = $('#ordersRegionMap');
      if (host) host.innerHTML = `<div class="orders-map-placeholder"><strong>${mapText('高德 SDK 加载失败', 'Failed to load Amap SDK')}</strong>`
        + `<span>${mapText('请检查 Key 是否有效、域名白名单是否包含本站。',
          'Check that the Key is valid and the domain whitelist includes this site.')}</span></div>`;
    };
    document.head.appendChild(script);
  }

  function $(selector) {
    if (activePrefix && typeof selector === 'string' && selector.startsWith('#')) {
      const id = selector.slice(1);
      return document.querySelector(`#${activePrefix}${id.charAt(0).toUpperCase()}${id.slice(1)}`);
    }
    return document.querySelector(selector);
  }
  function isMissing(value) { return value === null || value === undefined || value === ''; }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtNumber(value) {
    if (isMissing(value)) return '—';
    const n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString('zh-CN') : '—';
  }

  function fmtMoneyMap(map) {
    if (!map || !Object.keys(map).length) return '—';
    return Object.entries(map)
      .map(([currency, amount]) => `${fmtNumber(amount)} ${currency}`)
      .join(' · ');
  }

  /** KPI 卡里的金额单独成行 —— 四种币种挤一行读不出来。 */
  function fmtMoneyMapHtml(map) {
    if (!map || !Object.keys(map).length) return '—';
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .map(([currency, amount]) => `<span class="orders-money-line">${esc(fmtNumber(amount))} <small>${esc(currency)}</small></span>`)
      .join('');
  }

  /**
   * KPI 卡专用：每个币种一块小方格（金额在上、币种在下）。
   * ★ 有效销售额 / 客单价是两张宽卡，原币明细若竖排在左侧，
   *   卡片右侧会空出一大截。改成方格后横向铺满卡片宽度。
   */
  function fmtMoneyTilesHtml(map) {
    if (!map || !Object.keys(map).length) return '—';
    return '<span class="orders-money-tiles">' + Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .map(([currency, amount]) => `<span class="orders-money-tile"><b>${esc(fmtNumber(amount))}</b><small>${esc(currency)}</small></span>`)
      .join('') + '</span>';
  }

  /** 与 fxTotal 同口径，但原币明细用方格铺满。 */
  function fxTotalKpi(moneyMap, cnyAmount) {
    const fx = window.FxUi;
    if (!fx || fx.mode() === 'original') return fmtMoneyTilesHtml(moneyMap);
    if (cnyAmount === null || cnyAmount === undefined || !Number.isFinite(Number(cnyAmount))) {
      return '<span class="fx-missing">— <small>未配置汇率</small></span>'
        + `<span class="fx-original">${fmtMoneyTilesHtml(moneyMap)}</span>`;
    }
    const cny = `<span class="fx-cny">¥${esc(fmtNumber(cnyAmount))}</span>`;
    if (fx.mode() === 'both') return `${cny}<span class="fx-original">${fmtMoneyTilesHtml(moneyMap)}</span>`;
    return cny;
  }

  /**
   * 金额合计的显示口径。
   * ★ 换算值由后端给（gmvCny / moneyCny），前端不自己乘汇率。
   *   没汇率时显示「未配置汇率」，原币金额在双显示里仍然保留。
   */
  function fxTotal(moneyMap, cnyAmount) {
    const fx = window.FxUi;
    if (!fx || fx.mode() === 'original') return fmtMoneyMapHtml(moneyMap);
    if (cnyAmount === null || cnyAmount === undefined || !Number.isFinite(Number(cnyAmount))) {
      return '<span class="fx-missing">— <small>未配置汇率</small></span>'
        + `<span class="fx-original">${fmtMoneyMapHtml(moneyMap)}</span>`;
    }
    const cny = `<span class="fx-cny">¥${esc(fmtNumber(cnyAmount))}</span>`;
    if (fx.mode() === 'both') return `${cny}<span class="fx-original">${fmtMoneyMapHtml(moneyMap)}</span>`;
    return cny;
  }

  // ── KPI 卡 ──────────────────────────────────────────────
  function renderKpisInner(data) {
    // ★ 渲染到独立容器，不再覆盖 #ordersSummary（那组是全量口径，
    //   由 ShopeeOrders 渲染）。两组口径不同，各自标注、并列显示。
    const host = $('#ordersInsightsSummary');
    if (!host) return;
    const summary = (data && data.summary) || {};
    // 数字卡：一行 4 列，铺满。
    const countCards = [
      { label: '有效订单量', value: fmtNumber(summary.revenueOrders), sub: `全部订单 ${fmtNumber(summary.orders)}` },
      { label: '有效销量', value: fmtNumber(summary.revenueUnits), sub: `全部销量 ${fmtNumber(summary.units)}` },
      { label: '退款订单量', value: fmtNumber(summary.refundOrders), sub: `退款率 ${isMissing(summary.refundRate) ? '—' : summary.refundRate + '%'}` },
      { label: '取消订单量', value: fmtNumber(summary.cancelOrders), sub: `取消率 ${isMissing(summary.cancelRate) ? '—' : summary.cancelRate + '%'}` },
    ];
    // 金额卡：按币种分开，一行自适应铺满；金额含 HTML（多币种分行 / 换算口径）。
    const moneyCards = [
      { label: '有效销售额', value: fxTotalKpi(summary.gmvByCurrency, summary.gmvCny), sub: '按币种分开；人民币按当前汇率换算' },
      { label: '客单价', value: fxTotalKpi(summary.aovByCurrency, summary.aovCny), sub: '销售额 ÷ 有效订单量' },
    ];
    const cardHtml = card => (
      `<div class="kpi"><span class="label">${esc(card.label)}</span>`
      + `<div class="value">${card.value}</div>`
      + `<div class="kpi-sub">${esc(card.sub)}</div></div>`
    );
    host.innerHTML = `<div class="kpi-count-row">${countCards.map(cardHtml).join('')}</div>`
      + `<div class="kpi-revenue-row">${moneyCards.map(cardHtml).join('')}</div>`;
    host.classList.remove('hidden');
  }

  // ── 按日 / 周 / 月聚合 ───────────────────────────────────
  function bucketKey(date, granularityMode) {
    if (!date) return '';
    if (granularityMode === 'day') return date;
    const d = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return date;
    if (granularityMode === 'month') return date.slice(0, 7);
    // 周：以周一为起点
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() - day + 1);
    return d.toISOString().slice(0, 10);
  }

  function aggregateByGranularity(days, granularityMode) {
    const out = new Map();
    for (const day of days || []) {
      const key = bucketKey(day.date, granularityMode);
      if (!key) continue;
      const row = out.get(key) || {
        key, orders: 0, revenueOrders: 0, cancelOrders: 0, refundOrders: 0,
        units: 0, revenueUnits: 0, gmvByCurrency: {}, gmvCny: null,
      };
      row.orders += Number(day.orders) || 0;
      row.revenueOrders += Number(day.revenueOrders) || 0;
      row.cancelOrders += Number(day.cancelOrders) || 0;
      if (activePrefix && day.refundOrders === null) row.refundOrders = null;
      else if (row.refundOrders !== null) row.refundOrders += Number(day.refundOrders) || 0;
      row.units += Number(day.units) || 0;
      row.revenueUnits += Number(day.revenueUnits) || 0;
      for (const [currency, amount] of Object.entries(day.gmvByCurrency || {})) {
        row.gmvByCurrency[currency] = Number.isFinite(row.gmvByCurrency[currency])
          ? row.gmvByCurrency[currency] + Number(amount) : Number(amount);
      }
      // gmvCny 是后端按当前汇率折算好的值：有一天有值就累加，全缺则保持 null。
      if (day.gmvCny !== null && day.gmvCny !== undefined && Number.isFinite(Number(day.gmvCny))) {
        row.gmvCny = (row.gmvCny || 0) + Number(day.gmvCny);
      }
      out.set(key, row);
    }
    const rows = [...out.values()].sort((a, b) => String(a.key).localeCompare(String(b.key)));
    for (const row of rows) {
      row.cancelRate = row.orders ? Number(((row.cancelOrders / row.orders) * 100).toFixed(2)) : 0;
      row.refundRate = activePrefix && row.refundOrders === null
        ? null
        : (row.orders ? Number(((row.refundOrders / row.orders) * 100).toFixed(2)) : 0);
      // 客单价 = 桶内该币种营收额 ÷ 有效订单数（与 /orders/stats 的逐日口径一致）。
      row.aovByCurrency = {};
      for (const [currency, amount] of Object.entries(row.gmvByCurrency)) {
        row.aovByCurrency[currency] = row.revenueOrders
          ? Number((Number(amount) / row.revenueOrders).toFixed(2)) : null;
      }
    }
    return rows;
  }

  /**
   * ★ 月度明细聚合（与 aggregateByGranularity 同源，字段更全，供明细表用）。
   *   · 按 YYYY-MM 归组；金额按币种分开累加，不跨币种相加；
   *   · gmvCny 是后端已换算好的人民币值，同样按月累加（口径与后端一致，前端不乘汇率）；
   *   · 客单价 = 当月营收额 ÷ 当月有效订单量，按币种分别算。
   */
  function aggregateMonthly(days) {
    const out = new Map();
    for (const day of days || []) {
      if (!day || !day.date) continue;
      const key = day.date.slice(0, 7); // YYYY-MM
      const row = out.get(key) || {
        key, orders: 0, revenueOrders: 0, cancelOrders: 0, refundOrders: 0,
        units: 0, revenueUnits: 0, gmvByCurrency: {}, gmvCny: null,
      };
      row.orders += Number(day.orders) || 0;
      row.revenueOrders += Number(day.revenueOrders) || 0;
      row.cancelOrders += Number(day.cancelOrders) || 0;
      if (activePrefix && day.refundOrders === null) row.refundOrders = null;
      else if (row.refundOrders !== null) row.refundOrders += Number(day.refundOrders) || 0;
      row.units += Number(day.units) || 0;
      row.revenueUnits += Number(day.revenueUnits) || 0;
      for (const [currency, amount] of Object.entries(day.gmvByCurrency || {})) {
        row.gmvByCurrency[currency] = Number.isFinite(row.gmvByCurrency[currency])
          ? row.gmvByCurrency[currency] + Number(amount) : Number(amount);
      }
      // gmvCny：后端逐日换算好；只要当月有一天有值就累加，全部缺汇率则保持 null。
      const cny = Number(day.gmvCny);
      if (Number.isFinite(cny)) row.gmvCny = (row.gmvCny || 0) + cny;
      out.set(key, row);
    }
    const rows = [...out.values()].sort((a, b) => String(a.key).localeCompare(String(b.key)));
    for (const row of rows) {
      row.aovByCurrency = {};
      for (const [currency, amount] of Object.entries(row.gmvByCurrency)) {
        row.aovByCurrency[currency] = row.revenueOrders
          ? Number((amount / row.revenueOrders).toFixed(2)) : null;
      }
      row.aovCny = row.gmvCny !== null && row.revenueOrders
        ? row.gmvCny / row.revenueOrders : null;
    }
    return rows;
  }

  /** 纯 SVG 折线图 —— 不引第三方图表库，离线也能画。 */
  function renderTrendInner(data) {
    const host = $('#ordersTrend');
    const legend = $('#ordersTrendLegend');
    if (!host) return;
    const mode = activePrefix ? tiktokGranularity : granularity;
    // ★ 按月用全历史数据，按日/周用当前筛选区间数据。TikTok 由调用方传入全历史数据。
    const source = mode === 'month' ? (activePrefix ? data : (fullHistoryStats || data)) : data;
    const rows = aggregateByGranularity((source && source.byDay) || [], mode);
    // ★ 销售额折线按用户当前的汇率口径：
    //   · 人民币 / 双显口径且后端已给 gmvCny → 画折人民币金额（各币种先折算后相加）；
    //   · 原文口径或区间内没有任何换算值 → 退回「当日最大币种」并如实标注，不冒充人民币。
    const fx = window.FxUi;
    const fxMode = fx && typeof fx.mode === 'function' ? fx.mode() : 'original';
    const useCny = fxMode !== 'original'
      && rows.some(row => row.gmvCny !== null && Number.isFinite(Number(row.gmvCny)));
    const gmvOf = row => {
      if (useCny) return Number.isFinite(Number(row.gmvCny)) ? Number(row.gmvCny) : 0;
      const values = Object.values(row.gmvByCurrency || {});
      return values.length ? Math.max(...values) : 0;
    };
    const gmvLabel = useCny ? '销售额（折人民币）' : '销售额（原币口径，仅当日最大币种示意）';
    // 口径提示：按月明确标注"全历史"，与上方近 7 天 KPI 卡区分，避免误读。
    const hint = $('#ordersTrendHint');
    if (hint) {
      if (mode === 'month') {
        const span = rows.length ? `${rows[0].key} ~ ${rows[rows.length - 1].key}` : '';
        hint.textContent = `按月汇总 · 全历史订单（${span}）；与上方近 7 天 KPI 口径不同，请勿混读。`
          + (useCny ? '销售额折线按当前汇率折人民币（各币种先折算后相加）。' : '当前为原币口径，销售额折线仅示意的当日最大币种，不跨币种相加。');
      } else if (useCny) {
        hint.textContent = '有效订单量按所选粒度汇总；销售额折线按当前汇率折人民币（各币种先折算后相加）；切换日 / 周 / 月只改变横轴聚合，不改数据口径。';
      } else {
        hint.textContent = '有效订单量按所选粒度汇总；当前为原币口径，销售额折线仅示意的当日最大币种；切换日 / 周 / 月只改变横轴聚合，不改数据口径。';
      }
    }
    // ★ 指标明细表：/orders/stats 按日返回的销量 / 取消 / 退款 / 取消率 / 退款率 /
    //   每日客单价，以前除了折线只画了有效订单量以外都没用上；
    //   这里按当前粒度逐行摆出来，数据与折线同源（同一份 rows）。
    const dailyHost = $('#ordersDailyMetricsBody');
    if (dailyHost) {
      dailyHost.innerHTML = !rows.length
        ? '<tr><td class="empty" colspan="10">这个区间没有订单数据。</td></tr>'
        : rows.map(row => {
          const aovCny = row.gmvCny !== null && row.revenueOrders
            ? row.gmvCny / row.revenueOrders : null;
          return `<tr>
            <td class="num">${esc(String(row.key))}</td>
            <td class="num">${fmtNumber(row.orders)}</td>
            <td class="num">${fmtNumber(row.revenueOrders)}</td>
            <td class="num">${fmtNumber(row.revenueUnits)} / ${fmtNumber(row.units)}</td>
            <td class="num">${fmtNumber(row.cancelOrders)}</td>
            <td class="num">${fmtNumber(row.refundOrders)}</td>
            <td class="num">${isMissing(row.cancelRate) ? '—' : row.cancelRate + '%'}</td>
            <td class="num">${isMissing(row.refundRate) ? '—' : row.refundRate + '%'}</td>
            <td>${fxTotal(row.gmvByCurrency, row.gmvCny)}</td>
            <td>${fxTotal(row.aovByCurrency, aovCny)}</td>
          </tr>`;
        }).join('');
    }
    if (!rows.length) {
      host.innerHTML = '<div class="orders-trend-empty">这个区间没有订单数据。</div>';
      if (legend) legend.innerHTML = '';
      return;
    }
    const width = 900, height = 280, padL = 52, padR = 18, padT = 18, padB = 42;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;
    const maxOrders = Math.max(1, ...rows.map(row => row.revenueOrders));
    const maxGmv = Math.max(1, ...rows.map(gmvOf));
    const x = i => padL + (rows.length === 1 ? innerW / 2 : (i / (rows.length - 1)) * innerW);
    const yOrders = v => padT + innerH - (v / maxOrders) * innerH;
    const yGmv = v => padT + innerH - (v / maxGmv) * innerH;

    const gridLines = [0, 0.25, 0.5, 0.75, 1].map(ratio => {
      const gy = padT + innerH - ratio * innerH;
      const label = Math.round(maxOrders * ratio);
      return `<line x1="${padL}" y1="${gy}" x2="${width - padR}" y2="${gy}" stroke="#eceef2"/>`
        + `<text x="${padL - 8}" y="${gy + 4}" text-anchor="end" fill="#9aa0a6" font-size="11">${label}</text>`;
    }).join('');

    const orderPts = rows.map((row, i) => `${x(i)},${yOrders(row.revenueOrders)}`).join(' ');
    const gmvPts = rows.map((row, i) => `${x(i)},${yGmv(gmvOf(row))}`).join(' ');

    const xLabels = rows.map((row, i) => {
      if (rows.length > 12 && i % Math.ceil(rows.length / 10) !== 0 && i !== rows.length - 1) return '';
      const label = mode === 'month' ? row.key.slice(2) : row.key.slice(5);
      return `<text x="${x(i)}" y="${height - 16}" text-anchor="middle" fill="#9aa0a6" font-size="10">${esc(label)}</text>`;
    }).join('');

    // 悬停提示：把 /orders/stats 按日返回的全部指标都摆出来（订单/销量/取消/退款/销售额/率）。
    const tooltipOf = row => {
      const gmvText = useCny
        ? (row.gmvCny !== null && Number.isFinite(Number(row.gmvCny)) ? `¥${fmtNumber(row.gmvCny)}` : '未配置汇率')
        : fmtMoneyMap(row.gmvByCurrency);
      const cancelRate = row.orders ? ((row.cancelOrders / row.orders) * 100).toFixed(2) : '0.00';
      const refundRate = row.refundOrders === null ? '—' : (row.orders ? ((row.refundOrders / row.orders) * 100).toFixed(2) : '0.00');
      return `${row.key} · 订单 ${fmtNumber(row.orders)} 单（有效 ${fmtNumber(row.revenueOrders)}）`
        + ` · 销量 ${fmtNumber(row.revenueUnits)} / ${fmtNumber(row.units)} 件`
        + ` · 取消 ${fmtNumber(row.cancelOrders)} 单（${cancelRate}%）`
        + ` · 退款 ${fmtNumber(row.refundOrders)} 单（${refundRate === '—' ? '—' : refundRate + '%'}）`
        + ` · 销售额 ${gmvText}`
        + ` · 客单价 ${fmtMoneyMap(row.aovByCurrency)}`;
    };

    host.innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="订单趋势折线图">
      ${gridLines}
      <polyline points="${orderPts}" fill="none" stroke="#2f6fed" stroke-width="2.5" stroke-linejoin="round"/>
      <polyline points="${gmvPts}" fill="none" stroke="#e8833a" stroke-width="2" stroke-dasharray="5 4" stroke-linejoin="round"/>
      ${rows.map((row, i) => `<circle cx="${x(i)}" cy="${yOrders(row.revenueOrders)}" r="3" fill="#2f6fed"><title>${esc(tooltipOf(row))}</title></circle>`).join('')}
      ${rows.map((row, i) => `<circle cx="${x(i)}" cy="${yOrders(row.revenueOrders)}" r="10" fill="transparent"><title>${esc(tooltipOf(row))}</title></circle>`).join('')}
      ${xLabels}
    </svg>`;
    if (legend) {
      legend.innerHTML = '<span class="orders-trend-legend-item"><i class="dot blue"></i>有效订单量</span>'
        + `<span class="orders-trend-legend-item"><i class="dot orange"></i>${esc(gmvLabel)}</span>`;
    }
  }

  /**
   * ★ 月度明细表 —— 每月一行，纯展示全历史真实数据，不估算、不编造。
   *   列：月份 / 订单量 / 有效订单 / 销售额(按币种分开) / 客单价 / 取消率。
   *   金额沿用 FxUi 三态口径：金额按币种分行，人民币作副行（与 KPI 卡一致）。
   */
  function renderMonthlyTableInner(data) {
    const panel = $('#ordersMonthlyPanel');
    const host = $('#ordersMonthlyTableBody');
    const info = $('#ordersMonthlyInfo');
    if (!panel || !host) return;
    const mode = activePrefix ? tiktokGranularity : granularity;
    // 只有"按月"才显示这张表；按日/周隐藏，避免与主区间口径混淆。
    if (mode !== 'month') {
      panel.classList.add('hidden');
      return;
    }
    panel.classList.remove('hidden');
    const rows = aggregateMonthly((data && data.byDay) || []);
    if (!rows.length) {
      host.innerHTML = '<tr><td class="empty" colspan="9">全历史没有订单数据。</td></tr>';
      if (info) info.textContent = '共 0 个月';
      return;
    }
    host.innerHTML = rows.map(row => {
      const moneyCell = fxTotal(row.gmvByCurrency, row.gmvCny);
      const aovCell = fxTotal(row.aovByCurrency, row.aovCny);
      const cancelRate = row.orders ? ((row.cancelOrders / row.orders) * 100).toFixed(2) : '0.00';
      const refundRate = row.refundOrders === null ? '—' : (row.orders ? ((row.refundOrders / row.orders) * 100).toFixed(2) : '0.00');
      // ★ 一行=一个月，聚合了多国金额 —— 首列展示该月涉及的国家标签集合（按真实币种推断）。
      // ★ 销量列：有效销量 / 全部销量；退款率 = 退款单 ÷ 全部订单，与 KPI 卡同口径。
      return `<tr>
        <td>${countrySetOfCurrencies(row.gmvByCurrency)}</td>
        <td class="num">${esc(row.key)}</td>
        <td class="num">${fmtNumber(row.orders)}</td>
        <td class="num">${fmtNumber(row.revenueOrders)}</td>
        <td class="num">${fmtNumber(row.revenueUnits)} / ${fmtNumber(row.units)}</td>
        <td>${moneyCell}</td>
        <td>${aovCell}</td>
        <td class="num">${esc(cancelRate)}%</td>
        <td class="num">${refundRate === '—' ? '—' : esc(refundRate) + '%'}</td>
      </tr>`;
    }).join('');
    if (info) {
      info.textContent = `共 ${rows.length} 个月 · ${rows[0].key} ~ ${rows[rows.length - 1].key} · 全历史口径`;
    }
  }

  // ── 地区分布 ────────────────────────────────────────────
  function moneySummaryText(row) {
    return fxTotal(row.moneyByCurrency, row.moneyCny);
  }
  /** 纯文本版（alert 与 title 用）：去掉 fxTotal 返回的 span 标签。 */
  function moneySummaryTextPlain(row) {
    return moneySummaryText(row).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /** 口径切换后按缓存重绘 —— 不用重新问接口。 */
  function refresh() {
    if (currentStats) { renderKpis(currentStats); renderTrend(currentStats); }
    if (granularity === 'month') {
      // 筛选可能变了：按月时强制重拉全历史，保证表格/趋势与当前店铺筛选一致。
      fullHistoryKey = '';
      loadFullHistory();
    } else if (currentStats) {
      renderMonthlyTable(currentStats); // 隐藏月度表面板
    }
    if (currentRegions) renderRegions(currentRegions);
  }

  function renderRankInner(data) {
    const host = $('#ordersRegionRankBody');
    const info = $('#ordersRegionRankInfo');
    if (!host) return;
    const level = $('#ordersRegionLevel')?.value || 'country';
    const metric = $('#ordersRegionMetric')?.value || 'orders';
    const metricLabels = { orders: '订单量', units: '销量', revenueOrders: '有效订单' };
    const metricLabel = metricLabels[metric] || metricLabels.orders;
    const metricValue = row => Number(row[metric]) || 0;
    const query = ($('#ordersRegionSearch')?.value || '').trim().toLowerCase();
    let rows = level === 'province' ? ((data && data.provinces) || []) : ((data && data.countries) || []);
    if (query) rows = rows.filter(row => String(row.label).toLowerCase().includes(query));
    rows = rows.slice().sort((a, b) => metricValue(b) - metricValue(a));
    const rankMetric = $('#ordersRegionRankMetric');
    if (rankMetric) rankMetric.textContent = `按${metricLabel}排序`;

    if (!rows.length) {
      host.innerHTML = `<tr><td class="empty" colspan="8">${level === 'province' ? '省份数据只有 TikTok 订单提供，当前区间没有。' : '这个区间没有订单地区数据。'}</td></tr>`;
      if (info) info.textContent = '共 0 条';
      return rows;
    }

    const maxMetric = Math.max(1, ...rows.map(metricValue));
    const metricCell = (row, key) => {
      const value = `<span class="orders-region-value">${fmtNumber(row[key])}</span>`;
      if (key !== metric) return value;
      const share = Math.max(0, Math.min(100, (metricValue(row) / maxMetric) * 100));
      return value + `<span class="orders-region-bar" aria-hidden="true"><i style="width:${share.toFixed(1)}%"></i></span>`;
    };
    // 国家名独占主行，代码标签放进次级 meta 行开头，避免代码标签挤压国名导致截断。
    const regionCell = row => {
      const code = String(row.countryCode || '').trim().toUpperCase();
      const label = row.label || (COUNTRY_LABEL[code] || '未标注地区');
      const primary = level === 'province' ? `<span class="orders-region-primary">${esc(label)}</span>` : '';
      return `<span class="orders-region-name">${primary}${esc(code && COUNTRY_LABEL[code] ? COUNTRY_LABEL[code] : label)}</span>`;
    };
    const countryCodeBadge = row => {
      const code = String(row.countryCode || '').trim().toUpperCase();
      const cls = code && COUNTRY_LABEL[code] ? '' : ' is-unknown';
      return `<span class="orders-country-code${cls}">${esc(code && COUNTRY_LABEL[code] ? code : '?')}</span>`;
    };

    host.innerHTML = rows.map((row, index) => {
      const rate = Number(row.cancelRate);
      const cancelClass = !Number.isFinite(rate) ? 'is-na' : (rate >= 20 ? 'is-high' : (rate >= 10 ? 'is-medium' : 'is-low'));
      const rowCode = level === 'province' ? '' : String(row.countryCode || '').toUpperCase();
      // 左右紧凑布局下隐藏「销量 / 有效订单 / 取消订单」三列，把这三项收进地区行的次级meta，数据不丢。
      const compactMeta = `<span class="orders-region-compact-meta">${countryCodeBadge(row)}<span class="orders-region-meta-text">销量 ${esc(fmtNumber(row.units))} · 有效 ${esc(fmtNumber(row.revenueOrders))} · 取消 ${esc(fmtNumber(row.cancelledOrders))}</span></span>`;
      return `<tr class="${index < 3 ? 'is-top-rank' : ''}${rowCode ? ' is-clickable' : ''}"${rowCode ? ` data-country-code="${esc(rowCode)}"` : ''}>
        <td class="num"><span class="orders-rank-badge">${index + 1}</span></td>
        <td>${regionCell(row)}${compactMeta}</td>
        <td class="num">${metricCell(row, 'orders')}</td>
        <td class="num">${metricCell(row, 'units')}</td>
        <td class="num">${metricCell(row, 'revenueOrders')}</td>
        <td class="num">${fmtNumber(row.cancelledOrders)}</td>
        <td class="num">${moneySummaryText(row)}</td>
        <td class="num"><span class="orders-cancel-rate ${cancelClass}">${isMissing(row.cancelRate) ? '—' : esc(row.cancelRate + '%')}</span></td>
      </tr>`;
    }).join('');
    if (info) {
      const cover = (data && data.coverage) || {};
      // ★ 覆盖率：真正没国家的单才归「未标注地区」；TikTok 收货地址被平台清空的取消 /
      //   未付款单已按店铺国家回填，单独说明，避免读者以为这些单没归到具体国家。
      const missingBits = [];
      if (Number(cover.shopeeWithoutRegion) > 0) {
        missingBits.push(`Shopee 未标注地区 ${fmtNumber(cover.shopeeWithoutRegion)} 单`);
      }
      if (Number(cover.tiktokWithoutCountry) > 0) {
        missingBits.push(`TikTok 未标注国家 ${fmtNumber(cover.tiktokWithoutCountry)} 单`);
      }
      const filled = Number(cover.tiktokFilledByShopRegion) || 0;
      info.textContent = `共 ${rows.length} 条 · Shopee ${fmtNumber(cover.shopeeOrders)} 单 / TikTok ${fmtNumber(cover.tiktokOrders)} 单`
        + (missingBits.length ? ` · 未计入具体地区（已归入「未标注地区」）：${missingBits.join('、')}` : ' · 地区字段完整')
        + (filled ? ` · TikTok 收货地址被平台清空、已按店铺国家回填 ${fmtNumber(filled)} 单` : '')
        + (level === 'province' ? ' · 省份榜仅 TikTok' : '');
    }
    updateRankSelection();
    return rows;
  }

  /** 地图不可用时把右侧榜单展开为整行，避免 320px 空地图挤压表格。 */
  function setMapUnavailable(unavailable) {
    $('#ordersRegionMap')?.closest('.orders-region-grid')?.classList.toggle('is-map-unavailable', unavailable);
  }

  function renderMapNote(level, rows) {
    const host = $('#ordersRegionMapNote');
    if (!host) return;
    if (amapKey() === AMAP_KEY_PLACEHOLDER) {
      host.innerHTML = mapText(
        '地图待配置：请到高德开放平台（console.amap.com）申请 Web 端 JS API Key，'
          + '按 <code>docs/amap-key-setup.md</code> 注入 <code>window.__AMAP_KEY__</code> 并绑定本站域名白名单。'
          + '配置前排名表照常可用。',
        'Map not configured: apply for a Web (JS API) Key at Amap Open Platform (console.amap.com), '
          + 'inject <code>window.__AMAP_KEY__</code> as described in <code>docs/amap-key-setup.md</code>, '
          + 'and add this site to the domain whitelist. The ranking table works without it.',
      );
      return;
    }
    host.textContent = level === 'province'
      ? mapText(
        `省份中心点按订单量分级标注；共 ${rows.length} 个标记。`,
        `Province centre markers are scaled by order count; ${rows.length} markers in total.`,
      )
      : mapText(
        `共 ${rows.length} 个国家 / 地区着色 · 颜色越深订单越多 · 悬停看摘要，点击固定详情`,
        `${rows.length} countries / regions shaded · darker = more orders · hover for summary, click to pin details`,
      );
  }

  function renderMap(data, rows) {
    const host = $('#ordersRegionMap');
    if (!host) return;
    if (mapPrefix !== activePrefix && mapInstance) {
      try { mapInstance.destroy(); } catch (error) { /* ignore */ }
      mapInstance = null;
      mapLayer = null;
      mapLabels = [];
      mapMarkers = [];
      mapLabelRefs = [];
      mapInteractionsBound = false;
    }
    mapPrefix = activePrefix;
    if (amapKey() === AMAP_KEY_PLACEHOLDER) {
      setMapUnavailable(true);
      host.innerHTML = `<div class="orders-map-placeholder"><strong>${mapText('地图未启用', 'Map not enabled')}</strong>`
        + `<span>${mapText('配置高德 JS API Key 后显示；地区排名已自动展开，数据不受影响。',
          'Shown once an Amap JS API Key is configured; region ranking is expanded and data is unaffected.')}</span></div>`;
      renderMapNote($('#ordersRegionLevel')?.value || 'country', rows);
      return;
    }
    if (!window.AMap) {
      host.innerHTML = `<div class="orders-map-placeholder"><strong>${mapText('地图加载中…', 'Loading map…')}</strong>`
        + `<span>${mapText('正在加载高德 SDK。', 'Loading Amap SDK.')}</span></div>`;
      const prefix = activePrefix;
      ensureAmapSdk(() => withPrefix(prefix, () => renderMap(data, rows)));
      return;
    }
    try {
      setMapUnavailable(false);
      if (!mapInstance) {
        // ★ 先清掉「地图加载中…」占位节点：AMap.Map 只往容器里追加自己的 DOM，
        //   不清理原有子节点，占位层会一直压在底图上面。
        host.innerHTML = '';
        mapInstance = new window.AMap.Map(host, {
          zoom: 4,
          center: [108, 3],
          viewMode: '2D',
          mapStyle: 'amap://styles/whitesmoke',
          showLabel: false,
          languageCode: amapLanguageCode(),
          logoLanguage: currentLocale() === 'zh' ? 'zh' : 'en',
        });
        mapLayer = null;
        mapLabels = [];
        mapMarkers = [];
        mapInteractionsBound = false;
      }
      ensureMapLegend(host);
      ensureMapPopup(host);
      ensureMapTooltip(host);
      bindMapInteractions(host);
      clearMapOverlays();
      currentMapRows = rows || [];
      if (selectedCountry && !currentMapRows.some(row => String(row.countryCode || '').toUpperCase() === selectedCountry)) {
        selectedCountry = null;
      }
      const level = $('#ordersRegionLevel')?.value || 'country';
      if (level === 'country' && applyChoropleth(rows)) {
        renderMapNote(level, rows);
        applyLabelSelection();
        renderMapPopup();
        return;
      }
      removeChoropleth();
      renderCircleMarkers(level, rows);
      renderMapNote(level, rows);
      renderMapPopup();
    } catch (error) {
      setMapUnavailable(true);
      host.innerHTML = `<div class="orders-map-placeholder"><strong>${mapText('地图加载失败', 'Map failed to load')}</strong><span>${esc(String((error && error.message) || error))}</span></div>`;
    }
  }

  /** 左侧色阶图例：高（橙红）/ 低（浅蓝）。 */
  function ensureMapLegend(host) {
    let legend = host.querySelector('.orders-map-legend');
    if (!legend) {
      legend = document.createElement('div');
      legend.className = 'orders-map-legend';
      legend.setAttribute('aria-hidden', 'true');
      legend.innerHTML = '<span class="orders-map-legend-cap"></span>'
        + '<span class="orders-map-legend-bar"></span>'
        + '<span class="orders-map-legend-cap"></span>';
      host.appendChild(legend);
    }
    const caps = legend.querySelectorAll('.orders-map-legend-cap');
    if (caps[0]) caps[0].textContent = mapText('高', 'High');
    if (caps[1]) caps[1].textContent = mapText('低', 'Low');
  }

  function showRowAlert(row) {
    // eslint-disable-next-line no-alert
    window.alert(mapText(
      `${row.label}\n订单 ${fmtNumber(row.orders)} · 销量 ${fmtNumber(row.units)} · 取消 ${fmtNumber(row.cancelledOrders)} 单\n销售额 ${moneySummaryTextPlain(row)}`,
      `${row.label}\nOrders ${fmtNumber(row.orders)} · Units ${fmtNumber(row.units)} · Cancelled ${fmtNumber(row.cancelledOrders)}\nSales ${moneySummaryTextPlain(row)}`,
    ));
  }

  /** 地图右上角的详情卡（点国家名 / 排名行弹出）。 */
  function ensureMapPopup(host) {
    let popup = host.querySelector('.orders-map-popup');
    if (!popup) {
      popup = document.createElement('div');
      popup.className = 'orders-map-popup';
      popup.hidden = true;
      popup.innerHTML = '<button type="button" class="orders-map-popup-close" aria-label="Close">×</button>'
        + '<div class="orders-map-popup-body"></div>';
      popup.querySelector('.orders-map-popup-close')?.addEventListener('click', () => selectCountry(null));
      host.appendChild(popup);
    }
    return popup;
  }

  /** 鼠标跟随的轻量订单摘要卡（悬停国家面 / 国家名时显示）。 */
  function ensureMapTooltip(host) {
    let tip = host.querySelector('.orders-map-tooltip');
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'orders-map-tooltip';
      tip.hidden = true;
      host.appendChild(tip);
    }
    return tip;
  }

  /** 用高德官方 getDistrictByContainerPos 拾取光标所在国家，返回 ISO2 国家代码。 */
  function pickCountryAtPixel(pixel) {
    if (!mapLayer || typeof mapLayer.getDistrictByContainerPos !== 'function' || !pixel) return null;
    try {
      const props = mapLayer.getDistrictByContainerPos(pixel);
      const soc = String((props && props.SOC) || '').toUpperCase();
      return AMAP_SOC_TO_ISO2[soc] || null;
    } catch (error) { return null; }
  }

  /** 绑定地图面悬停 / 点击：高德世界行政区图层不派发逐国鼠标事件，改用官方坐标拾取。 */
  function bindMapInteractions(host) {
    if (!mapInstance || mapInteractionsBound) return;
    mapInteractionsBound = true;
    mapInstance.on('mousemove', ev => {
      if (!mapLayer) return;
      const code = pickCountryAtPixel(ev.pixel);
      showMapTooltip(code, ev.pixel);
    });
    mapInstance.on('click', ev => {
      if (!mapLayer) return;
      const code = pickCountryAtPixel(ev.pixel);
      if (code) selectCountry(code, 'map');
    });
    host.addEventListener('mouseleave', () => hideMapTooltip());
  }

  function hideMapTooltip() {
    const host = $('#ordersRegionMap');
    const tip = host && host.querySelector('.orders-map-tooltip');
    if (tip) tip.hidden = true;
    const changed = hoveredCountry !== null || hoveredSoc !== null;
    hoveredCountry = null;
    hoveredSoc = null;
    if (changed) {
      applyChoroplethStyles();
      applyLabelSelection();
    }
  }

  function showMapTooltip(code, pixel) {
    const host = $('#ordersRegionMap');
    const tip = host && ensureMapTooltip(host);
    if (!tip) return;
    const next = code ? String(code).toUpperCase() : null;
    const row = next ? (currentMapRows || []).find(r => String(r.countryCode || '').toUpperCase() === next) : null;
    if (!next) { hideMapTooltip(); return; }
    if (!row) {
      tip.innerHTML = `<div class="orders-map-tooltip-head"><strong>${esc(mapCountryLabel(next, COUNTRY_LABEL[next] || next, COUNTRY_LABEL_EN[next] || next))}</strong></div>`
        + `<div class="orders-map-tooltip-empty">${esc(mapText('当前筛选下暂无订单数据', 'No orders in current filter'))}</div>`;
    } else {
      const name = mapCountryLabel(next, COUNTRY_LABEL[next] || row.label || next, COUNTRY_LABEL_EN[next] || next);
      const rate = Number(row.cancelRate);
      tip.innerHTML = `<div class="orders-map-tooltip-head"><strong>${esc(name)}</strong><span>${esc(next)}</span></div>`
        + `<div class="orders-map-tooltip-metrics">`
        + `<span>${esc(mapText('订单', 'Orders'))} <b>${esc(fmtNumber(row.orders))}</b></span>`
        + `<span>${esc(mapText('销售额', 'Sales'))} <b>${esc(moneySummaryTextPlain(row))}</b></span>`
        + `<span>${esc(mapText('销量', 'Units'))} <b>${esc(fmtNumber(row.units))}</b></span>`
        + `<span>${esc(mapText('取消率', 'Cancel'))} <b>${Number.isFinite(rate) ? esc(rate.toFixed(2) + '%') : '—'}</b></span>`
        + `</div>`
        + `<div class="orders-map-tooltip-hint">${esc(mapText('点击固定完整订单详情', 'Click to pin full details'))}</div>`;
    }
    // 定位跟随鼠标，靠边时自动翻转，避免超出地图容器。
    tip.hidden = false;
    const rect = host.getBoundingClientRect();
    const tipW = tip.offsetWidth || 210;
    const tipH = tip.offsetHeight || 90;
    const px = pixel && Number.isFinite(pixel.x) ? pixel.x : rect.width / 2;
    const py = pixel && Number.isFinite(pixel.y) ? pixel.y : rect.height / 2;
    let left = px + 14;
    let top = py + 14;
    if (left + tipW > rect.width - 8) left = px - tipW - 14;
    if (top + tipH > rect.height - 8) top = py - tipH - 14;
    tip.style.left = `${Math.max(8, left)}px`;
    tip.style.top = `${Math.max(8, top)}px`;
    const changed = hoveredCountry !== next || hoveredSoc !== (AMAP_SOC[next] || null);
    hoveredCountry = next;
    hoveredSoc = AMAP_SOC[next] || null;
    if (changed) {
      applyChoroplethStyles();
      applyLabelSelection();
    }
  }

  /** 选中某个国家（传 null 关闭）；再次点同一个国家则取消选中。source='map' 时 suppress 与标签点击的同一次重复事件。 */
  function selectCountry(code, source) {
    return withPrefix(mapPrefix, () => selectCountryInner(code, source));
  }

  function selectCountryInner(code, source) {
    const next = code ? String(code).toUpperCase() : null;
    const now = Date.now();
    if (source === 'map' && next && next === lastSelectClick.code && now - lastSelectClick.at < 300) return;
    lastSelectClick = { code: next, at: now };
    selectedCountry = next && selectedCountry === next ? null : next;
    applyLabelSelection();
    renderMapPopup();
    updateRankSelection();
  }

  function applyLabelSelection() {
    for (const item of mapLabelRefs) {
      if (!item.label || typeof item.label.setStyle !== 'function') continue;
      const on = item.code === selectedCountry;
      const hover = !on && item.code === hoveredCountry;
      try { item.label.setStyle(on ? MAP_LABEL_STYLE_ACTIVE : (hover ? MAP_LABEL_STYLE_HOVER : MAP_LABEL_STYLE)); } catch (error) { /* ignore */ }
      if (typeof item.label.setzIndex === 'function') item.label.setzIndex(on ? 200 : (hover ? 160 : 120));
    }
  }

  function updateRankSelection() {
    document.querySelectorAll('#ordersRegionRankBody tr[data-country-code]').forEach(tr => {
      tr.classList.toggle('is-selected', Boolean(selectedCountry) && tr.dataset.countryCode === selectedCountry);
    });
  }

  function renderMapPopup() {
    const host = $('#ordersRegionMap');
    const popup = host && host.querySelector('.orders-map-popup');
    if (!popup) return;
    if (!selectedCountry) { popup.hidden = true; return; }
    const rows = currentMapRows || [];
    const index = rows.findIndex(row => String(row.countryCode || '').toUpperCase() === selectedCountry);
    if (index < 0) {
      selectedCountry = null;
      popup.hidden = true;
      return;
    }
    const row = rows[index];
    const code = selectedCountry;
    const name = mapCountryLabel(code, COUNTRY_LABEL[code] || row.label || code, COUNTRY_LABEL_EN[code] || code);
    const totalOrders = rows.reduce((sum, item) => sum + (Number(item.orders) || 0), 0);
    const totalSalesCny = rows.reduce((sum, item) => sum + (Number(item.moneyCny) || 0), 0);
    const orderShare = totalOrders ? ((Number(row.orders) || 0) / totalOrders) * 100 : null;
    const salesShare = (totalSalesCny && Number(row.moneyCny)) ? (Number(row.moneyCny) / totalSalesCny) * 100 : null;
    const rate = Number(row.cancelRate);
    const rateClass = !Number.isFinite(rate) ? 'is-na' : (rate >= 20 ? 'is-high' : (rate >= 10 ? 'is-medium' : 'is-low'));
    const aov = Number(row.revenueOrders) && Number(row.moneyCny)
      ? Number(row.moneyCny) / Number(row.revenueOrders)
      : null;
    const cell = (label, value, sub = '') => `<div class="orders-map-popup-cell">`
      + `<span class="orders-map-popup-k">${esc(label)}</span>`
      + `<span class="orders-map-popup-v">${value}${sub ? `<span class="orders-map-popup-sub">${sub}</span>` : ''}</span></div>`;
    popup.querySelector('.orders-map-popup-body').innerHTML = `
      <div class="orders-map-popup-head">
        <span class="orders-map-popup-code">${esc(code)}</span>
        <strong class="orders-map-popup-name">${esc(name)}</strong>
        <span class="orders-map-popup-rank">#${index + 1}</span>
      </div>
      <div class="orders-map-popup-grid">
        ${cell(mapText('订单量', 'Orders'), fmtNumber(row.orders), orderShare !== null ? mapText(` · 占 ${orderShare.toFixed(1)}%`, ` · ${orderShare.toFixed(1)}% of total`) : '')}
        ${cell(mapText('销量', 'Units'), fmtNumber(row.units))}
        ${cell(mapText('有效订单', 'Revenue orders'), fmtNumber(row.revenueOrders))}
        ${cell(mapText('取消订单', 'Cancelled'), fmtNumber(row.cancelledOrders),
          Number.isFinite(rate) ? ` · ${rate.toFixed(2)}%` : '')}
        ${cell(mapText('取消率', 'Cancel rate'), `<span class="orders-cancel-rate ${rateClass}">${isMissing(row.cancelRate) ? '—' : esc(rate.toFixed(2) + '%')}</span>`)}
        ${cell(mapText('销售额', 'Sales'), moneySummaryText(row), salesShare !== null ? mapText(` · 占 ${salesShare.toFixed(1)}%`, ` · ${salesShare.toFixed(1)}%`) : '')}
        ${aov !== null ? cell(mapText('客单价（折人民币）', 'AOV (CNY)'), `¥${aov.toFixed(2)}`) : ''}
      </div>`;
    popup.hidden = false;
  }

  function clearMapOverlays() {
    hideMapTooltip();
    for (const marker of mapMarkers) mapInstance?.remove(marker);
    mapMarkers = [];
    for (const label of mapLabels) mapInstance?.remove(label);
    mapLabels = [];
    mapLabelRefs = [];
  }

  function removeChoropleth() {
    hideMapTooltip();
    if (mapLayer) {
      mapInstance?.remove(mapLayer);
      mapLayer = null;
    }
    for (const label of mapLabels) mapInstance?.remove(label);
    mapLabels = [];
    mapLabelRefs = [];
  }

  /** 省份榜没有省级坐标：退回中心点圆形标记。 */
  function renderCircleMarkers(level, rows) {
    const max = Math.max(1, ...rows.map(row => Number(row.orders) || 0));
    for (const row of rows) {
      // 省份榜没有内置坐标 —— 按国家中心点落点，并在标题里写明是省级聚合。
      const center = COUNTRY_CENTERS[row.countryCode];
      if (!center) continue;
      const ratio = (Number(row.orders) || 0) / max;
      const marker = new window.AMap.CircleMarker({
        map: mapInstance,
        center,
        radius: 8 + ratio * 18,
        strokeColor: '#fff', strokeWeight: 1,
        fillColor: heatColor(ratio),
        fillOpacity: 0.85,
      });
      marker.on('click', () => showRowAlert(row));
      mapMarkers.push(marker);
    }
  }

  /**
   * 国家着色：用高德官方「世界简易行政区图层」按 SOC 填充订单量色阶，
   * 底图与边界都由高德提供，不自行绘制国界。
   * 返回 false 表示图层插件还在加载或不可用 —— 调用方先退回圆形标记。
   */
  function applyChoropleth(rows) {
    const World = window.AMap && window.AMap.DistrictLayer && window.AMap.DistrictLayer.World;
    if (!World) {
      if (!choroplethLoading && !choroplethUnavailable && typeof window.AMap.plugin === 'function') {
        choroplethLoading = true;
        window.AMap.plugin(['AMap.DistrictLayer.World'], () => {
          choroplethLoading = false;
          if (!(window.AMap && window.AMap.DistrictLayer && window.AMap.DistrictLayer.World)) choroplethUnavailable = true;
          if (currentRegions && ($('#ordersRegionLevel')?.value || 'country') === 'country') renderRegions(currentRegions);
        });
      }
      return false;
    }
    const max = Math.max(1, ...rows.map(row => Number(row.orders) || 0));
    const heat = new Map();
    for (const row of rows) {
      const soc = AMAP_SOC[String(row.countryCode || '').toUpperCase()];
      if (soc) heat.set(soc, { row, ratio: (Number(row.orders) || 0) / max });
    }
    mapHeat = heat;
    if (!mapLayer) {
      mapLayer = new World({ zIndex: 10, zooms: [2, 15] });
      mapInstance.add(mapLayer);
    }
    applyChoroplethStyles();
    // 国家名标签：只标有数据的国家，英文 / 中文跟随界面语言；
    // 白底深色药丸 + 订单量，解决底图小字发虚重叠；悬停出摘要、点击固定详情。
    for (const label of mapLabels) mapInstance?.remove(label);
    mapLabels = [];
    mapLabelRefs = [];
    for (const row of rows) {
      const center = COUNTRY_CENTERS[row.countryCode];
      if (!center) continue;
      const code = String(row.countryCode || '').toUpperCase();
      const name = mapCountryLabel(code, COUNTRY_LABEL[code] || row.label || code, COUNTRY_LABEL_EN[code] || code);
      const label = new window.AMap.Text({
        map: mapInstance,
        text: `${name} ${fmtNumber(row.orders)}`,
        position: center,
        anchor: 'center',
        zIndex: 120,
        style: MAP_LABEL_STYLE,
      });
      label.on('click', () => selectCountry(code));
      if (label.dom && typeof label.dom.addEventListener === 'function') {
        const point = () => {
          const host = $('#ordersRegionMap');
          if (!host || !label.dom) return null;
          const hr = host.getBoundingClientRect();
          const lr = label.dom.getBoundingClientRect();
          return { x: lr.left - hr.left + lr.width / 2, y: lr.top - hr.top + lr.height / 2 };
        };
        label.dom.addEventListener('mouseenter', () => showMapTooltip(code, point()));
        label.dom.addEventListener('mousemove', () => showMapTooltip(code, point()));
        // ★ 不在 label 上监听 mouseleave 直接隐藏：标签切到地图面时，
        //   mouseleave 可能晚于地图 mousemove 触发，会把刚显示的新国家摘要关掉；
        //   移到空白处由地图 mousemove 拾取 null 隐藏，移出地图由 host.mouseleave 隐藏。
      }
      mapLabels.push(label);
      mapLabelRefs.push({ code, label });
    }
    return true;
  }

  /** 悬停国家时略微提亮该国填充色，其它国家保持原色阶。 */
  function buildChoroplethStyles() {
    return {
      fill: props => {
        const soc = String((props && props.SOC) || '').toUpperCase();
        const hit = mapHeat.get(soc);
        if (!hit) return '#eef1f5';
        if (hoveredSoc && hoveredSoc === soc) {
          const mix = heatColor(hit.ratio).match(/\d+/g);
          if (mix && mix.length >= 3) {
            const boost = c => Math.round(Number(c) + (255 - Number(c)) * 0.22);
            return `rgb(${boost(mix[0])},${boost(mix[1])},${boost(mix[2])})`;
          }
        }
        return heatColor(hit.ratio);
      },
      'nation-stroke': '#d4dce7',
      'coastline-stroke': '#d4dce7',
    };
  }

  function applyChoroplethStyles() {
    if (mapLayer && typeof mapLayer.setStyles === 'function') mapLayer.setStyles(buildChoroplethStyles());
  }

  function renderRegionsInner(data) {
    currentRegions = data;
    // 布局固定「左地图 + 右排名」两栏（左栏 320px 定宽）。排名表不再横向滚动：
    // 列宽由 index.html 的 colgroup 按内容分配，长文本省略号截断，金额块级分行。
    const rows = renderRankInner(data);
    renderMap(data, rows);
  }

  // ── 可复用渲染入口（prefix 为空时保持 Shopee 原行为）──────────────
  function renderKpis(data, prefix = '') { return withPrefix(prefix, () => renderKpisInner(data)); }
  function renderTrend(data, prefix = '') { return withPrefix(prefix, () => renderTrendInner(data)); }
  function renderMonthlyTable(data, prefix = '') { return withPrefix(prefix, () => renderMonthlyTableInner(data)); }
  function renderRank(data, prefix = '') { return withPrefix(prefix, () => renderRankInner(data)); }
  function renderRegions(data, prefix = '') { return withPrefix(prefix, () => renderRegionsInner(data)); }

  // ── 加载 ────────────────────────────────────────────────
  /**
   * @param {object} [dateOverride] 覆盖日期区间（按月拉全历史时用），如 {startDate,endDate}
   */
  function params(dateOverride) {
    const filters = window.currentFilters ? window.currentFilters() : {
      country: $('#countryFilter')?.value || '',
      brand: $('#brandFilter')?.value || '',
      shopId: $('#shopSelect')?.value ? Number($('#shopSelect').value) : null,
      startDate: $('#startDate')?.value || '',
      endDate: $('#endDate')?.value || '',
    };
    const out = new URLSearchParams({
      start_date: (dateOverride && dateOverride.startDate) || filters.startDate,
      end_date: (dateOverride && dateOverride.endDate) || filters.endDate,
    });
    if (filters.shopId) out.set('shop_id', String(filters.shopId));
    else {
      if (filters.country) out.set('country', filters.country);
      if (filters.brand) out.set('brand', filters.brand);
    }
    return out;
  }

  async function loadStats() {
    const notice = $('#ordersNotice');
    try {
      const response = await fetch(`/api/shopee-analytics/orders/stats?${params()}`, { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      currentStats = data;
      renderKpis(data);
      renderTrend(data);
      if (notice) { notice.className = 'data-sync-notice hidden'; notice.textContent = ''; }
    } catch (error) {
      if (notice) {
        notice.className = 'data-sync-notice warn';
        notice.textContent = `订单统计未取到：${String((error && error.message) || error)}`;
      }
    }
  }

  /**
   * ★ 拉全历史订单统计（按月视图专用）。
   *   · 只覆盖日期为"很早 ~ 今天"，店铺/国家/品牌筛选沿用当前选择，口径与 KPI 卡一致；
   *   · 用筛选签名做缓存，同一筛选下只拉一次；切换店铺/国家/品牌后自动失效重拉。
   */
  async function loadFullHistory() {
    const today = new Date().toISOString().slice(0, 10);
    const override = { startDate: '2000-01-01', endDate: today };
    const key = params(override).toString();
    if (fullHistoryStats && fullHistoryKey === key) {
      renderTrend(fullHistoryStats);
      renderMonthlyTable(fullHistoryStats);
      return;
    }
    try {
      const response = await fetch(`/api/shopee-analytics/orders/stats?${params(override)}`, { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      fullHistoryStats = data;
      fullHistoryKey = key;
      renderTrend(data);
      renderMonthlyTable(data);
    } catch (error) {
      const host = $('#ordersTrend');
      if (host) host.innerHTML = `<div class="orders-trend-empty">全历史趋势未取到：${esc(String((error && error.message) || error))}</div>`;
    }
  }

  async function loadRegions() {
    const notice = $('#ordersRegionNotice');
    try {
      const response = await fetch(`/api/shopee-analytics/orders/regions?${params()}`, { headers: { accept: 'application/json' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      renderRegions(data);
      if (notice) { notice.className = 'data-sync-notice hidden'; notice.textContent = ''; }
    } catch (error) {
      if (notice) {
        notice.className = 'data-sync-notice warn';
        notice.textContent = `订单地区分布未取到：${String((error && error.message) || error)}`;
      }
    }
  }

  function load() {
    loadStats();
    loadRegions();
    // ★ 后台预拉全历史，供"按月"即时切换；与当前区间数据并行，互不影响。
    //   失败也不影响主流程（按月时 loadFullHistory 会再试一次）。
    loadFullHistory();
    // 订单管理卡片与统计同口径，一起按新筛选刷新（模块未加载时跳过）。
    window.OrdersManage?.load();
  }

  // ── 事件 ────────────────────────────────────────────────
  function init() {
    const tabs = $('#ordersTabs');
    tabs?.addEventListener('click', event => {
      const button = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-orders-tab]') : null;
      if (!button) return;
      const key = button.dataset.ordersTab;
      tabs.querySelectorAll('[data-orders-tab]').forEach(el => {
        const active = el === button;
        el.classList.toggle('active', active);
        el.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      document.querySelectorAll('[data-orders-panel]').forEach(panel => {
        panel.classList.toggle('hidden', panel.dataset.ordersPanel !== key);
      });
    });

    $('#ordersGranularity')?.addEventListener('click', event => {
      const button = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-granularity]') : null;
      if (!button) return;
      granularity = button.dataset.granularity;
      $('#ordersGranularity').querySelectorAll('[data-granularity]').forEach(el => {
        el.classList.toggle('active', el === button);
      });
      if (granularity === 'month') {
        // 按月：用全历史数据重绘趋势 + 月度明细表（缓存命中则不重复请求）。
        loadFullHistory();
      } else {
        // 按日/周：用当前区间数据，隐藏月度明细表。
        if (currentStats) renderTrend(currentStats);
        renderMonthlyTable(currentStats);
      }
    });

    $('#ordersRegionQueryBtn')?.addEventListener('click', () => {
      if (currentRegions) renderRegions(currentRegions);
      else loadRegions();
    });
    // 重置地区榜的筛选：地区回国家、指标回订单量、清空搜索。
    $('#ordersRegionResetBtn')?.addEventListener('click', () => {
      const level = $('#ordersRegionLevel');
      if (level) level.value = 'country';
      const metric = $('#ordersRegionMetric');
      if (metric) metric.value = 'orders';
      const search = $('#ordersRegionSearch');
      if (search) search.value = '';
      if (currentRegions) renderRegions(currentRegions);
      else loadRegions();
    });
    $('#ordersRegionSearch')?.addEventListener('input', () => {
      if (currentRegions) {
        renderRank(currentRegions);
        renderMap(currentRegions, $('#ordersRegionLevel')?.value === 'province'
          ? currentRegions.provinces : currentRegions.countries);
      }
    });
    $('#ordersRegionLevel')?.addEventListener('change', () => {
      if (currentRegions) renderRegions(currentRegions);
      else loadRegions();
    });
    // ★ 点击排名行也能选中国家（与点地图上的国家名是同一套选中态 + 详情卡）。
    $('#ordersRegionRankBody')?.addEventListener('click', event => {
      const tr = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('tr[data-country-code]')
        : null;
      if (tr && tr.dataset) selectCountry(tr.dataset.countryCode);
    });
    // ★ 切换界面语言后重建高德实例：languageCode 只在创建地图时生效；
    //   地区数据还在内存里，直接按新语言重绘底图与标记，不用重新请求。
    window.addEventListener('shopee:localechange', () => {
      if (mapInstance) {
        try { mapInstance.destroy(); } catch (error) { /* ignore */ }
        mapInstance = null;
        mapMarkers = [];
        mapLabels = [];
        mapLabelRefs = [];
        mapLayer = null;
        selectedCountry = null;
      }
      if (currentRegions) renderRegions(currentRegions);
      else if ($('#ordersRegionMap')) renderMap(null, []);
    });
  }

  window.addEventListener('load', init);
  window.OrdersInsights = { load, refresh, renderKpis, renderTrend, renderMonthlyTable, renderRank, renderRegions, selectCountry, aggregateByGranularity, aggregateMonthly, loadFullHistory, setTikTokGranularity(value) { tiktokGranularity = ['day', 'week', 'month'].includes(value) ? value : 'day'; }, COUNTRY_CENTERS };
})();
