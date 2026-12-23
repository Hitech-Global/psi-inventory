'use strict';

const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));
const fmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const pct = value => Number.isFinite(Number(value)) ? `${(Number(value) * 100).toFixed(1)}%` : '—';
const roas = value => Number.isFinite(Number(value)) ? Number(value).toFixed(2) : '—';
const num = value => fmt.format(Number(value || 0));
const sl = key => window.ShopeeMetricLabels?.label(key) || key;

const STATE_LABELS = Object.freeze({
  TARGET_MET: '目标达成',
  PROFITABLE_BUT_BELOW_TARGET: '盈利但低于目标',
  BELOW_BREAK_EVEN: '低于保本',
  ABOVE_BREAK_EVEN_BUT_OVER_SPEND_LIMIT: '盈利但广告占比超限',
  TARGET_UNKNOWN: '目标未设置',
  WITHIN_SPEND_LIMIT: '广告占比正常',
  OVER_SPEND_LIMIT: '广告占比超限',
  NO_ATTRIBUTED_GMV: '暂无归因GMV',
  VOLUME_REFERENCE_MET: '订单参考量达标',
  LOW_VOLUME_SIGNAL: '订单量不足',
  CORE_CANDIDATE: '主力候选',
  EXPLORATION_KEEP: '保留探索',
  INSUFFICIENT_EXPLORATION: '探索样本不足',
  HIGH_RISK_ZERO_ORDER: '高风险空烧',
  PRODUCT_OPTIMIZATION_CANDIDATE: '商品优化候选',
  ZERO_ORDER_STILL_TESTING: '零订单继续测试',
  NO_ORDER_NEEDS_AOV_CONTEXT: '零订单 / 缺少AOV',
  OBSERVE: '继续观察',
  LEARNING: '学习期',
  CONVERGING: '收敛观察期',
  STABLE: '稳定期',
  UNSTABLE: '长期未稳定',
});

const state = {
  view: 'overview',
  shops: [],
  countries: [],
  brands: [],
  selectedCampaignId: null,
  adsType: 'manual',
  adGroupPreview: null,
  adGroupBatch: [],
  adGroupFiles: [],
  shopScopes: [],
  // TikTok 页当前看的店铺。它的 ID 是字符串，与 Shopee 的数字 shopId 不是一回事，
  // 所以单独记一份，不与 state.shops 混用。
  tiktokShopId: null,
  // ★ TikTok **已接入**的店铺列表（后端返回的，ID 是字符串）。
  tiktokShops: [],
};

// ★ TikTok 的五个页签。
//   顶部的「店铺」下拉框在这五个页签里要显示 TikTok 店铺 ——
//   那份下拉框默认装的是 Shopee 店铺（按国家/品牌分组），
//   两套 ID 体系互不相通，拿它去查 TikTok 数据只会选到不相干的店铺。
const TIKTOK_VIEWS = Object.freeze([
  'tiktok', 'tiktok-orders', 'tiktok-products', 'tiktok-store', 'tiktok-ads', 'tiktok-health', 'tiktok-creators', 'tiktok-funnel',
]);

// ★ TikTok 各页签各自的店铺下拉框。
const TIKTOK_SHOP_PICKERS = Object.freeze([
  'tiktokShopSelect', 'tiktokOrdersSelect', 'tiktokProductsSelect', 'tiktokStoreSelect', 'tiktokAdsDiagnosisSelect',
  'tiktokHealthSelect', 'tiktokCreatorsSelect', 'tiktokFunnelSelect',
]);

function isTikTokView(view) {
  return TIKTOK_VIEWS.includes(view);
}

function moneyCompact(value) {
  const n = Number(value || 0);
  if (Math.abs(n) >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return num(n);
}

function formatMoney(value, currency) {
  if (window.ShopeeCurrency) return window.ShopeeCurrency.format(value, { currency });
  return currency ? `${currency} ${moneyCompact(value)}` : moneyCompact(value);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function stateLabel(value) {
  return STATE_LABELS[value] || value || '—';
}

function changePct(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  const sign = n > 0 ? '+' : '';
  return `${sign}${(n * 100).toFixed(1)}%`;
}

function changeClass(value, invert = false) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '';
  const n = Number(value);
  if (Math.abs(n) < 0.001) return '';
  const positive = invert ? n < 0 : n > 0;
  return positive ? 'positive' : 'negative';
}

function signalClass(signal) {
  if (!signal) return 'neutral';
  if (signal.severity === 'high') return 'bad';
  if (signal.severity === 'medium') return 'warn';
  if (signal.severity === 'positive') return 'good';
  return 'neutral';
}

function stateClass(value) {
  if (/TARGET_MET|WITHIN_SPEND|CORE_CANDIDATE|STABLE/.test(value || '') && value !== 'UNSTABLE') return 'good';
  if (/BELOW_BREAK|OVER_SPEND|HIGH_RISK|UNSTABLE/.test(value || '')) return 'bad';
  if (/LOW_VOLUME|BELOW_TARGET|OPTIMIZATION|ZERO_ORDER|LEARNING|CONVERGING/.test(value || '')) return 'warn';
  return 'neutral';
}

function itemStateClass(value) {
  if (value === 'CORE_CANDIDATE') return 'core';
  if (value === 'EXPLORATION_KEEP' || value === 'INSUFFICIENT_EXPLORATION') return 'explore';
  if (value === 'HIGH_RISK_ZERO_ORDER') return 'risk';
  if (value === 'PRODUCT_OPTIMIZATION_CANDIDATE' || value === 'ZERO_ORDER_STILL_TESTING') return 'optimize';
  return '';
}

function dateDaysAgo(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

function formatDateTime(value) {
  if (!value) return '从未';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '未知';
  return d.toLocaleString(window.ShopeeI18n?.isEnglish?.() ? 'en-US' : 'zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function freshnessClass(lastSyncedAt) {
  if (!lastSyncedAt) return 'missing';
  const hours = (Date.now() - new Date(lastSyncedAt).getTime()) / 3600000;
  if (!Number.isFinite(hours)) return 'missing';
  if (hours <= 6) return 'fresh';
  if (hours <= 30) return 'aging';
  return 'stale';
}

function freshnessLabel(lastSyncedAt) {
  return ({
    fresh: '最新',
    aging: '待刷新',
    stale: '已过期',
    missing: '无数据',
  })[freshnessClass(lastSyncedAt)];
}

function backupStatusCard(backup) {
  if (!backup) {
    return `<div class="source-card missing">
      <div class="source-card-top"><strong>PostgreSQL备份</strong><span class="source-state missing">未配置</span></div>
      <div class="source-date">尚未读取到备份状态</div>
      <div class="source-sync">台式机部署后由本机→NAS备份任务更新</div>
    </div>`;
  }
  const cls = backup.ok ? 'fresh' : 'stale';
  const label = backup.ok ? '正常' : '失败';
  const sizeMb = backup.sizeBytes ? (Number(backup.sizeBytes) / 1024 / 1024).toFixed(1) : '—';
  return `<div class="source-card ${cls}">
    <div class="source-card-top"><strong>PostgreSQL备份</strong><span class="source-state ${cls}">${label}</span></div>
    <div class="source-date">NAS：${backup.nasCopiedAt ? formatDateTime(backup.nasCopiedAt) : '未确认'}</div>
    <div class="source-sync">最近成功：${formatDateTime(backup.completedAt)} · ${sizeMb} MB${backup.error ? ' · 最近失败：' + escapeHtml(backup.error) : ''}</div>
  </div>`;
}

function initDates() {
  $('#endDate').value = dateDaysAgo(1);
  $('#startDate').value = dateDaysAgo(7);
}

async function json(url) {
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401 && payload.error === 'AUTH_REQUIRED') {
    location.href = `/login?return=${encodeURIComponent(location.pathname + location.search + location.hash)}`;
    throw new Error('AUTH_REQUIRED');
  }
  if (!response.ok) throw new Error(payload.message || `HTTP ${response.status}`);
  return window.ShopeeCurrency?.hydrate(payload) || payload;
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401 && payload.error === 'AUTH_REQUIRED') {
    location.href = `/login?return=${encodeURIComponent(location.pathname + location.search + location.hash)}`;
    throw new Error('AUTH_REQUIRED');
  }
  if (!response.ok) throw new Error(payload.message || payload.error || `HTTP ${response.status}`);
  return window.ShopeeCurrency?.hydrate(payload) || payload;
}

async function checkHealth() {
  const badge = $('#healthBadge');
  try {
    const health = await json('/api/shopee-analytics/health');
    badge.textContent = '只读分析服务正常';
    badge.className = 'health ok';
    // 服务器说了它这一版是哪一版，页面拿它跟自己比 ——
    // 对不上就说明浏览器给的是缓存里的旧脚本。
    warnIfPageIsStale(health && health.scriptRevision);
  } catch {
    badge.textContent = '分析服务不可用';
    badge.className = 'health bad';
  }
}

function currentFilters() {
  return {
    country: $('#countryFilter').value,
    brand: $('#brandFilter').value,
    shopId: $('#shopSelect').value ? Number($('#shopSelect').value) : null,
    startDate: $('#startDate').value,
    endDate: $('#endDate').value,
  };
}

function filteredShops() {
  const { country, brand } = currentFilters();
  return state.shops.filter(shop =>
    (!country || shop.countryCode === country) &&
    (!brand || shop.brandCode === brand)
  );
}

function selectedShop() {
  const id = currentFilters().shopId;
  return id ? state.shops.find(shop => shop.shopId === id) || null : null;
}

function renderDimensionOptions() {
  const countrySelect = $('#countryFilter');
  const brandSelect = $('#brandFilter');
  const existingCountry = countrySelect.value;
  const existingBrand = brandSelect.value;

  countrySelect.innerHTML = '<option value="">全部国家</option>' +
    state.countries.map(row =>
      `<option value="${escapeHtml(row.code)}">${escapeHtml(row.name || row.code)}</option>`
    ).join('');

  if (state.countries.some(row => row.code === existingCountry)) countrySelect.value = existingCountry;
  else countrySelect.value = '';

  // ★ 品牌只能从当前国家里挑：下拉里只列「这个国家确实有店」的品牌 ——
  //   否则会出现「马来西亚 + Netac」这种平台上根本不存在的组合，
  //   选完读出来一片空，看起来像筛选坏了。
  const country = countrySelect.value;
  const brandsInCountry = country
    ? state.brands.filter(row => state.shops.some(shop => shop.countryCode === country && shop.brandCode === row.code))
    : state.brands;

  brandSelect.innerHTML = '<option value="">全部品牌</option>' +
    brandsInCountry.map(row =>
      `<option value="${escapeHtml(row.code)}">${escapeHtml(row.name || row.code)}</option>`
    ).join('');

  // ★ 原来选的品牌不在这个国家里，就退回「全部品牌」，不保留一个选不中的值。
  if (existingBrand && brandsInCountry.some(row => row.code === existingBrand)) brandSelect.value = existingBrand;
  else brandSelect.value = '';
}

function renderShopOptions({ preserve = true } = {}) {
  // ★ TikTok 页签里，顶部这个「店铺」框装的是 TikTok 店铺 ——
  //   别让 Shopee 那份覆盖掉它。两套 ID 体系互不相通，
  //   在 TikTok 板块里选 Shopee 店铺，选中的是查不到数据的那一家。
  if (isTikTokView(state.view)) { renderTikTokTopShopOptions({ preserve }); return; }
  const select = $('#shopSelect');
  const previous = preserve ? select.value : '';
  const shops = filteredShops();

  // ★ 分组按「国家 · 品牌 · 店铺类型」拆 ——
  //   国家与店铺类型的小字标在分组标题上（例如「ID · JOYPEER [印度尼西亚][本土店]」），
  //   同一组里的每一家店因此一定是同一个国家、同一种类型，标题不会说错话。
  //   同一个品牌下混着本土店和 3PF 的（比如 MY · REDRAGON）会拆成两组展示。
  const groups = new Map();
  for (const shop of shops) {
    const brand = shop.brandName || shop.brandCode || '';
    const typeCode = (shop.shopType && shop.shopType.code) || 'none';
    const key = `${shop.countryCode} · ${brand} · ${typeCode}`;
    if (!groups.has(key)) {
      groups.set(key, { label: `${shop.countryCode} · ${brand}`, tagsShop: shop, shops: [] });
    }
    groups.get(key).shops.push(shop);
  }

  const tagsApi = window.ShopTags;
  let html = '<option value="">全部店铺</option>';
  for (const group of groups.values()) {
    const groupTags = tagsApi ? tagsApi.dataAttrs(group.tagsShop) : '';
    html += `<optgroup label="${escapeHtml(group.label)}"${groupTags}>`;
    html += group.shops.map(shop => {
      // ★ 店铺类型（本土店 / 跨境店-3PF）依据是平台返回的 shop_info 原始字段（is_cb 等），
      //   读不到就标「类型未同步」，不拿店名里的 "3PF" 字样反推。
      //   小字标记画在分组标题上；选项行的 data-* 仍保留，选中后触发按钮仍能看到
      //   这家店的国家与类型；悬停时能看到平台履约方式的原话。
      const type = shop.shopType || {};
      const typeNote = type.code === 'unknown'
        ? (type.reason || '平台未返回这家店的类型字段')
        : (type.platformFulfillment ? `平台履约方式：${type.platformFulfillment}` : '');
      const tip = [tagsApi ? tagsApi.metaText(shop) : '', typeNote].filter(Boolean).join(' · ');
      const title = tip ? ` title="${escapeHtml(tip)}"` : '';
      const name = shop.operatorLabel
        ? `${shop.operatorLabel} · Shop ${shop.shopId}`
        : shop.displayName;
      return `<option value="${shop.shopId}"${title}${tagsApi ? tagsApi.dataAttrs(shop) : ''}>[Shopee] ${escapeHtml(name)}</option>`;
    }).join('');
    html += '</optgroup>';
  }
  select.innerHTML = html;

  if (previous && shops.some(shop => String(shop.shopId) === previous)) select.value = previous;
  else select.value = '';
}

/**
 * 顶部「店铺」下拉框的 TikTok 形态 —— 只列**已接入的 TikTok 店铺**。
 *
 * ★ 没有已接入的店铺时，选项要写清楚是「没接入」而不是留空 ——
 *   留空看起来像控件坏了，读者会以为页面出错。
 */
function renderTikTokTopShopOptions({ preserve = true } = {}) {
  const select = $('#shopSelect');
  if (!select) return;
  const shops = state.tiktokShops || [];
  if (!shops.length) {
    select.innerHTML = '<option value="">尚未接入 TikTok 店铺</option>';
    select.value = '';
    return;
  }
  const previous = preserve ? select.value : '';
  select.innerHTML = shops.map(shop => {
    // ★ 不再带 regionGroup（ROW）—— 它只有一个取值，对读者没有信息量；
    //   国家与店铺类型改用小字标记（/tiktok/shops 已带 countryCode / shopType）。
    const tagsApi = window.ShopTags;
    const selectedAttr = String(shop.shopId) === String(state.tiktokShopId) ? ' selected' : '';
    // ★ 标出平台 —— 这个下拉框和 Shopee 那个长得一样，不标的话
    //   看到「Shop 1200242732」分不清它是哪个平台的店。
    return `<option value="${escapeHtml(shop.shopId)}"${selectedAttr}${tagsApi ? tagsApi.dataAttrs(shop) : ''}>[TikTok] Shop ${escapeHtml(shop.shopId)}</option>`;
  }).join('');
  if (previous && shops.some(shop => String(shop.shopId) === previous)) select.value = previous;
  else select.value = state.tiktokShopId ?? '';
}

async function loadShopDirectory() {
  const data = await json('/api/shopee-analytics/shops');
  state.shops = data.shops || [];
  state.countries = data.countries || [];
  state.brands = data.brands || [];
  renderDimensionOptions();
  renderShopOptions({ preserve: false });

  if (!state.shops.length) {
    $('#portfolioRows').innerHTML =
      '<tr><td colspan="15" class="empty">尚未配置店铺档案。先配置国家 / 品牌 / 店铺后即可使用多店总览。</td></tr>';
  }
}

function switchView(view) {
  state.view = view;
  $$('.side-item[data-view]').forEach(button =>
    button.classList.toggle('active', button.dataset.view === view)
  );
  $$('.view-section').forEach(section => section.classList.add('hidden'));
  $(`#view-${view}`).classList.remove('hidden');
  // ★ 顶部「店铺」框的内容跟着页签换 ——
  //   Shopee 页签是 Shopee 店铺，TikTok 页签是已接入的 TikTok 店铺。
  renderShopOptions();
  updateSingleShopPrompts();
  loadCurrentView();
  // ★ 告诉别的模块「切页了」——
  //   有些表是按页读的（访客数据的导入历史就在数据状态页里），
  //   它们自己决定要不要跟着读一次。
  window.dispatchEvent(new CustomEvent('shopee:view-changed', { detail: { view } }));
}

function updateSingleShopPrompts() {
  const shop = selectedShop();

  $('#storeShopPrompt').classList.toggle('hidden', Boolean(shop));
  $('#storeDetail').classList.toggle('hidden', !shop);

  // 广告诊断在“全部店铺”时展示跨店汇总；单店明细仍由用户明确选择店铺后显示。
  $('#adsShopPrompt').classList.add('hidden');
  $('#adsGrid').classList.remove('hidden');

  $('#funnelShopPrompt').classList.toggle('hidden', Boolean(shop));
  $('#funnelPanel').classList.toggle('hidden', !shop);

  if (shop) {
    $('#statusPortfolioPanel').classList.add('hidden');
    $('#statusPortfolioSummary').classList.add('hidden');
  } else {
    $('#statusPortfolioPanel').classList.remove('hidden');
    $('#systemStatus').classList.add('hidden');
  }
}

/**
 * 一个数从哪来的，标在它旁边。
 *
 * ★ 读者看着一个数，要能知道它是实时取的还是某天导进来的 ——
 *   不然「这周比上周涨了 20%」可能只是因为
 *   两边覆盖的天数不一样，或者其中一边是导入的。
 */
function metricSourceTag(kind = 'none', labels = {}) {
  const text = labels[kind] || kind;
  const hint = labels[`${kind}_hint`] || '';
  return `<span class="metric-source ${kind}" title="${escapeHtml(hint)}">${escapeHtml(text)}</span>`;
}

function portfolioKpi(label, value, sub = '', source = null, labels = {}) {
  const tag = source ? metricSourceTag(source, labels) : '';
  return `<div class="kpi"><div class="label">${label}</div><div class="value">${value}</div>${sub ? `<div class="kpi-sub">${escapeHtml(sub)}</div>` : ''}${tag ? `<div class="kpi-source">${tag}</div>` : ''}</div>`;
}

/**
 * 一家店的数是从哪来的。
 *
 * ★ 这张表把不同来源的数字并排放着 ——
 *   销售额与访客来自店铺报表，
 *   广告费与 ROAS 来自广告接口，
 *   退货来自 ERP。
 *   ★ 而店铺报表那几列，
 *   有些店是应用同步来的，有些店是导出导入的 ——
 *   导出导入的只到导入那天为止，
 *   拿它跟同步来的数字比大小，比的是两个长度不一样的窗口。
 */
function portfolioSourceCell(shop) {
  const sources = shop.metricSources || {};
  const summary = shop.metricSourceSummary || null;
  const label = (kind) => ({
    api: 'API 同步',
    import: '导出导入',
    mixed: '部分导出',
    none: '没有数据',
  }[kind] || kind);
  const hint = (kind) => ({
    api: '由应用同步取得，会自己更新',
    import: '由卖家中心导出后导入，只到导入那天为止',
    mixed: '一部分来自导出，一部分来自同步',
    none: '这一项现在没有数',
  }[kind] || '');
  const kind = summary ? summary.kind : (sources.sales || 'none');
  return `<span class="metric-source ${escapeHtml(kind)}" title="${escapeHtml(hint(kind))}">`
    + `${escapeHtml(label(kind))}</span>`;
}

function renderPortfolio(data) {
  const totals = data.totals || {};
  const dimensions = data.dimensions || {};
  const shops = data.shops || [];
  // ★ 后台的应用名到了 —— 用它换掉兜底的那份。
  const portfolioFirst = shops[0] || null;
  if (portfolioFirst) {
    applyApplicationNames(portfolioFirst.applicationNames, portfolioFirst.applicationCategories);
  }
  const comparison = data.comparison || { shops: [], businessGroups: [] };
  const shopDiagnosisMap = new Map(
    (comparison.shops || []).map(row => [String(row.shopId), row.diagnosis])
  );
  const groupDiagnosisMap = new Map(
    (comparison.businessGroups || []).map(row => [row.key, row.diagnosis])
  );

  $('#portfolioShopCount').textContent = `${num(totals.shopCount)} 店`;
  $('#portfolioSubtitle').textContent = dimensions.multiCurrency
    ? '当前包含多个币种：金额按币种分别汇总，不直接做跨币种 GMV / ROAS 合计。'
    : '当前为单一币种，可直接比较金额与广告效率。';

  $('#portfolioSummary').innerHTML = [
    portfolioKpi('店铺数', num(totals.shopCount)),
    portfolioKpi('总订单', num(totals.orders), '来自 Shop BI'),
    portfolioKpi('总销量', num(totals.unitsSold)),
    portfolioKpi(sl('conversions'), num(totals.broadOrders), '广告归因'),
    portfolioKpi('退货/退款单', num(totals.returnCount)),
  ].join('');
  $('#portfolioSummary').classList.remove('hidden');

  const currencyGroups = data.currencyGroups || [];
  $('#currencyGroups').innerHTML = currencyGroups.length
    ? currencyGroups.map(group => `
      <article class="currency-card">
        <div class="currency-card-head">
          <strong>${escapeHtml(group.currency)}</strong>
          <span>${num(group.shopCount)} 店</span>
        </div>
        <div class="currency-money">${formatMoney(group.sales, group.currency)}</div>
        <div class="currency-label">销售额</div>
        <div class="currency-metrics">
          <div><span>${sl('expense')}</span><strong>${formatMoney(group.adExpense, group.currency)}</strong></div>
          <div><span>广告占比</span><strong>${group.adSpendRatioToBiSales == null ? '—' : pct(group.adSpendRatioToBiSales)}</strong></div>
          <div><span>${sl('roas')}</span><strong>${roas(group.broadRoas)}</strong></div>
          <div><span>销售金额占比</span><strong>${group.adGmvShareOfBiSales == null ? '—' : pct(group.adGmvShareOfBiSales)}</strong></div>
          <div><span>估算非广告归因销售</span><strong>${formatMoney(group.estimatedNaturalSales, group.currency)}</strong></div>
          <div><span>退款</span><strong>${formatMoney(group.refundAmount, group.currency)}</strong></div>
        </div>
      </article>`).join('')
    : '<div class="empty-inline">所选范围没有金额数据。</div>';
  $('#currencyGroups').classList.remove('hidden');

  const portfolioContext = data.comparisonContext || {};
  $('#portfolioCompareSubtitle').textContent =
    `当前 ${data.startDate} → ${data.endDate}，对比上一等长周期 ${data.previousStartDate} → ${data.previousEndDate}。经营信号用于定位下钻方向，不直接视为因果结论。` +
    (portfolioContext.warning ? ` ⚠ ${portfolioContext.warning}` : '');

  const diagnosisRows = shops.map(shop => ({
    shop,
    diagnosis: shopDiagnosisMap.get(String(shop.shopId)) || null,
  }));
  const attentionCount = diagnosisRows.filter(row =>
    row.diagnosis && row.diagnosis.primarySignal &&
    ['high', 'medium'].includes(row.diagnosis.primarySignal.severity)
  ).length;
  $('#portfolioIssueCount').textContent = `${attentionCount} 需关注`;
  $('#portfolioIssueCount').className = `pill ${attentionCount ? 'warn' : 'good'}`;

  $('#portfolioDiagnosisRows').innerHTML = diagnosisRows.length
    ? diagnosisRows
      .sort((a, b) => {
        const ac = a.diagnosis && a.diagnosis.changes && a.diagnosis.changes.sales;
        const bc = b.diagnosis && b.diagnosis.changes && b.diagnosis.changes.sales;
        if (ac === null || ac === undefined) return 1;
        if (bc === null || bc === undefined) return -1;
        return ac - bc;
      })
      .map(({ shop, diagnosis }) => {
        const changes = diagnosis && diagnosis.changes || {};
        const signal = diagnosis && diagnosis.primarySignal;
        return `<tr data-diagnosis-shop="${shop.shopId}">
          <td><div class="shop-cell"><strong>${escapeHtml(shop.displayName)}</strong><small>${escapeHtml(shop.countryCode)} · ${escapeHtml(shop.brandName || shop.brandCode)}</small></div></td>
          <td class="${changeClass(changes.sales)}">${changePct(changes.sales)}</td>
          <td class="metric-secondary ${changeClass(changes.productClicks)}">${changePct(changes.productClicks)}</td>
          <td class="${changeClass(changes.clickToOrder)}">${changePct(changes.clickToOrder)}</td>
          <td class="metric-secondary ${changeClass(changes.aov)}">${changePct(changes.aov)}</td>
          <td class="metric-secondary ${changeClass(changes.estimatedNaturalSales)}">${changePct(changes.estimatedNaturalSales)}</td>
          <td class="${changeClass(changes.broadGmv)}">${changePct(changes.broadGmv)}</td>
          <td title="${escapeHtml(signal && signal.detail || '')}"><span class="pill ${signalClass(signal)}">${escapeHtml(signal && signal.title || '等待数据')}</span></td>
        </tr>`;
      }).join('')
    : `<tr><td colspan="${secondaryMetricsVisible() ? 8 : 5}" class="empty">当前筛选没有店铺诊断数据。</td></tr>`;

  $$('[data-diagnosis-shop]').forEach(row => {
    row.addEventListener('click', () => {
      $('#shopSelect').value = row.dataset.diagnosisShop;
      switchView('store');
    });
  });

  const businessGroups = data.businessGroups || [];
  $('#businessGroupCount').textContent = `${num(businessGroups.length)} 组`;
  $('#businessGroupRows').innerHTML = businessGroups.length
    ? businessGroups.map(group => {
        const key = [group.countryCode, group.brandCode, group.currency].join('|');
        const diagnosis = groupDiagnosisMap.get(key);
        const salesChange = diagnosis && diagnosis.changes && diagnosis.changes.sales;
        const signal = diagnosis && diagnosis.primarySignal;
        return `<tr data-business-country="${escapeHtml(group.countryCode)}" data-business-brand="${escapeHtml(group.brandCode)}">
          <td>${escapeHtml(countryLabel(group.countryCode, group.countryName))}</td>
          <td>${escapeHtml(group.brandName || group.brandCode)}</td>
          <td>${num(group.shopCount)}</td>
          <td>${escapeHtml(group.currency)}</td>
          <td>${formatMoney(group.sales, group.currency)}</td>
          <td class="${changeClass(salesChange)}">${changePct(salesChange)}</td>
          <td>${num(group.orders)}</td>
          <td>${formatMoney(group.estimatedNaturalSales, group.currency)}</td>
          <td>${formatMoney(group.adExpense, group.currency)}</td>
          <td class="${group.adSpendRatioLimit != null && group.adSpendRatioToBiSales > group.adSpendRatioLimit ? 'negative' : ''}" title="${group.mixedAdSpendRatioLimits ? '组内店铺广告花费占比约束不同，不用统一15%判断' : (group.adSpendRatioLimit == null ? '' : '当前组约束 ≤ ' + pct(group.adSpendRatioLimit))}">${group.adSpendRatioToBiSales == null ? '—' : pct(group.adSpendRatioToBiSales)}</td>
          <td>${group.adGmvShareOfBiSales == null ? '—' : pct(group.adGmvShareOfBiSales)}</td>
          <td>${roas(group.broadRoas)}</td>
          <td title="${escapeHtml(signal && signal.detail || '')}"><span class="pill ${signalClass(signal)}">${escapeHtml(signal && signal.title || '—')}</span></td>
          <td>${formatMoney(group.refundAmount, group.currency)}</td>
        </tr>`;
      }).join('')
    : '<tr><td colspan="14" class="empty">当前筛选没有国家 × 品牌汇总数据。</td></tr>';

  $$('[data-business-country]').forEach(row => {
    row.addEventListener('click', () => {
      $('#countryFilter').value = row.dataset.businessCountry;
      $('#brandFilter').value = row.dataset.businessBrand;
      renderShopOptions({ preserve: false });
      loadCurrentView();
    });
  });

  $('#portfolioRows').innerHTML = shops.length
    ? shops.map(shop => `<tr data-portfolio-shop="${shop.shopId}">
        <td>${escapeHtml(countryLabel(shop.countryCode, shop.countryName))}</td>
        <td>${escapeHtml(shop.brandName || shop.brandCode)}</td>
        <td><div class="shop-cell"><strong>${escapeHtml(shop.displayName)}</strong><small>#${shop.shopId}</small></div></td>
        <td>${escapeHtml(shop.currency)}</td>
        <td>${formatMoney(shop.sales, shop.currency)}</td>
        <td>${num(shop.orders)}</td>
        <td>${formatMoney(shop.adExpense, shop.currency)}</td>
        <td class="${shop.adSpendRatioToBiSales > shop.adSpendRatioLimit ? 'negative' : ''}" title="经营约束 ≤ ${pct(shop.adSpendRatioLimit)}">${shop.adSpendRatioToBiSales == null ? '—' : pct(shop.adSpendRatioToBiSales)}</td>
        <td>${shop.adGmvShareOfBiSales == null ? '—' : pct(shop.adGmvShareOfBiSales)}</td>
        <td>${formatMoney(shop.estimatedNaturalSales, shop.currency)}</td>
        <td>${roas(shop.broadRoas)}</td>
        <td>${num(shop.directOrders)}</td>
        <td>${formatMoney(shop.refundAmount, shop.currency)}</td>
        <td>${num(shop.returnCount)}</td>
        <td>${portfolioSourceCell(shop)}</td>
      </tr>`).join('')
    : '<tr><td colspan="15" class="empty">当前筛选没有店铺数据。</td></tr>';

  $$('[data-portfolio-shop]').forEach(row => {
    row.addEventListener('click', () => {
      $('#shopSelect').value = row.dataset.portfolioShop;
      switchView('store');
    });
  });
}

async function loadPortfolio() {
  const filters = currentFilters();
  const params = new URLSearchParams({
    start_date: filters.startDate,
    end_date: filters.endDate,
  });
  if (filters.country) params.set('country', filters.country);
  if (filters.brand) params.set('brand', filters.brand);
  if (filters.shopId) params.set('shop_ids', String(filters.shopId));

  const data = await json(`/api/shopee-analytics/overview?${params}`);
  renderPortfolio(data);
}

function hasMetric(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

function moneyOrDash(value, currency) {
  return hasMetric(value) ? formatMoney(value, currency) : '—';
}

function numOrDash(value) {
  return hasMetric(value) ? num(value) : '—';
}

function pctOrDash(value) {
  return hasMetric(value) ? pct(value) : '—';
}

function driverState(change) {
  if (!hasMetric(change)) return { label:'数据不足', cls:'neutral' };
  const n = Number(change);
  if (n >= 0.10) return { label:'增长', cls:'good' };
  if (n <= -0.10) return { label:'拖累', cls:'bad' };
  return { label:'稳定', cls:'neutral' };
}

function driverCard(label, value, change, explanation) {
  const state = driverState(change);
  return `<article class="store-driver-card"><div class="store-driver-card-head"><span>${escapeHtml(label)}</span><span class="pill ${state.cls}">${state.label}</span></div><strong>${value}</strong><div class="store-driver-change ${changeClass(change)}">较上期 ${changePct(change)}</div><p>${escapeHtml(explanation)}</p></article>`;
}

function contributionList(title, rows, currency, tone) {
  if (!rows.length) return `<article class="store-contribution-card ${tone}"><h3>${title}</h3><div class="empty-inline">当前没有对应 SKU。</div></article>`;
  return `<article class="store-contribution-card ${tone}"><h3>${title}</h3><div class="store-contribution-list">${rows.slice(0,3).map(item => `<div><span><strong>${escapeHtml(item.itemSku || ('#' + item.itemId))}</strong><small>${escapeHtml(item.itemName || '')}</small></span><b class="${Number(item.salesDelta) >= 0 ? 'positive' : 'negative'}">${Number(item.salesDelta) >= 0 ? '+' : ''}${formatMoney(item.salesDelta, currency)}</b></div>`).join('')}</div></article>`;
}

function renderStoreDetail(data) {
  const shop = data.shop;
  const current = data.current || {};
  const diagnosis = data.diagnosis || {};
  const metrics = diagnosis.current || {};
  const changes = diagnosis.changes || {};
  const availability = data.dataAvailability || {};
  const primarySignal = diagnosis.primarySignal || null;

  $('#storeTitle').textContent = `${countryLabel(shop.countryCode, shop.countryName)} · ${shop.brandName || shop.brandCode} · ${shop.displayName}`;
  const storeContext = data.comparisonContext || {};
  $('#storeCompareSubtitle').textContent =
    `当前 ${data.startDate} → ${data.endDate}，对比上一等长周期 ${data.previousStartDate} → ${data.previousEndDate}。` +
    (storeContext.warning ? ` ⚠ ${storeContext.warning}` : '');

  const biStatus = $('#storeBiStatus');
  if (biStatus) {
    biStatus.textContent = availability.shopBi ? `BI 已覆盖 ${num(availability.shopBiDays)} 天` : '店铺 BI 未同步';
    biStatus.className = `pill ${availability.shopBi ? 'good' : 'warn'}`;
    // The label says the shop's figures are incomplete. Clicking it takes
    // the reader to where that can be put right, rather than leaving them
    // to look for it.
    biStatus.classList.add('is-actionable');
    biStatus.setAttribute('role', 'button');
    biStatus.setAttribute('tabindex', '0');
    biStatus.title = '打开平台接入设置';
    biStatus.onclick = () => goToPlatformConnections();
    biStatus.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        goToPlatformConnections();
      }
    };
  }
  $('#storePrimarySignal').textContent = primarySignal ? primarySignal.title : '等待诊断';
  $('#storePrimarySignal').className = `pill ${signalClass(primarySignal)}`;

  // ★ 数据是导进来的，要说清楚覆盖到哪天 ——
  //   读者拿它跟昨天比，比的是两个不同长度的窗口。
  const biFacts = data.biImportFacts || null;
  const sourceNote = document.querySelector('#storeSourceNote');
  if (sourceNote) {
    if (biFacts && biFacts.imported) {
      const until = biFacts.lastDataDate || '—';
      sourceNote.innerHTML = `<strong>这些数是导进来的</strong> —— 数据到 <strong>${escapeHtml(until)}</strong> 为止，`
        + `之后没有新的。导进来的数不会自己更新，`
        + `拿它跟同步来的数字比大小，结论会站不住。`
        + (biFacts.rows ? `（共 ${escapeHtml(String(biFacts.rows))} 行）` : '');
      sourceNote.className = 'store-data-note';
      sourceNote.classList.remove('hidden');
    } else {
      sourceNote.classList.add('hidden');
      sourceNote.innerHTML = '';
    }
  }

  // ★ 每个数标出来源 ——
  //   「API 同步」与「导出导入」的覆盖面不一样，
  //   拿它们比大小，结论会站不住。
  const srcLabels = data.metricSourceLabels || {};
  const srcHints = data.metricSourceHints || {};
  const labelWithHint = { ...srcLabels };
  for (const key of Object.keys(srcLabels)) labelWithHint[`${key}_hint`] = srcHints[key];
  const metricSrc = data.metricSources || {};
  const src = key => metricSrc[key] || 'none';

  $('#storeSummary').innerHTML = [
    portfolioKpi('销售额', moneyOrDash(metrics.sales, shop.currency), `较上期 ${changePct(changes.sales)}`, src('sales'), labelWithHint),
    portfolioKpi('订单', numOrDash(metrics.orders), `较上期 ${changePct(changes.orders)}`, src('orders'), labelWithHint),
    portfolioKpi('流量 · 商品点击', numOrDash(metrics.productClicks), `较上期 ${changePct(changes.productClicks)}`, src('productClicks'), labelWithHint),
    portfolioKpi('点击→订单', pctOrDash(metrics.clickToOrder), `较上期 ${changePct(changes.clickToOrder)}`, src('clickToOrder'), labelWithHint),
    portfolioKpi('客单价', moneyOrDash(metrics.aov, shop.currency), `较上期 ${changePct(changes.aov)}`, src('aov'), labelWithHint),
  ].join('');

  const driverRows = [
    { label:'流量 · 商品点击', value:numOrDash(metrics.productClicks), change:changes.productClicks, explanation:'判断是否先发生在进店/进商品流量端。' },
    { label:'转化 · 点击→订单', value:pctOrDash(metrics.clickToOrder), change:changes.clickToOrder, explanation:'有流量后，判断商品是否能把点击转成订单。' },
    { label:'价值 · 客单价', value:moneyOrDash(metrics.aov, shop.currency), change:changes.aov, explanation:'判断 GMV 变化是否来自产品结构、价格或优惠变化。' },
  ];
  $('#storeGrowthDrivers').innerHTML = driverRows.map(row => driverCard(row.label,row.value,row.change,row.explanation)).join('');
  const finiteDrivers = driverRows.filter(row => hasMetric(row.change)).sort((a,b) => Math.abs(Number(b.change)) - Math.abs(Number(a.change)));
  const growthVerdict = $('#storeGrowthVerdict');
  if (growthVerdict) {
    growthVerdict.textContent = finiteDrivers.length ? `同步变化最大：${finiteDrivers[0].label} ${changePct(finiteDrivers[0].change)}` : '缺少经营数据';
    growthVerdict.className = `pill ${finiteDrivers.length ? driverState(finiteDrivers[0].change).cls : 'warn'}`;
  }

  $('#storeAdMix').innerHTML = [
    portfolioKpi('广告花费', moneyOrDash(metrics.adExpense, shop.currency), `较上期 ${changePct(changes.adExpense)}`),
    portfolioKpi('广告 GMV', moneyOrDash(metrics.broadGmv, shop.currency), `较上期 ${changePct(changes.broadGmv)}`),
    portfolioKpi('广告 ROAS', hasMetric(metrics.adExpense) && Number(metrics.adExpense) > 0 ? roas(Number(metrics.broadGmv || 0) / Number(metrics.adExpense)) : '—'),
    portfolioKpi('广告花费占比', pctOrDash(metrics.adSpendRatio), hasMetric(current.adSpendRatioLimit) ? `经营约束 ≤ ${pct(current.adSpendRatioLimit)}` : ''),
    portfolioKpi('广告归因销售占比', pctOrDash(metrics.adGmvShare)),
    portfolioKpi('估算非广告归因销售', moneyOrDash(metrics.estimatedNaturalSales, shop.currency), `较上期 ${changePct(changes.estimatedNaturalSales)}`),
  ].join('');
  const mixStatus = $('#storeAdMixStatus');
  const mixNote = $('#storeAdMixNote');
  if (!availability.shopBi) {
    mixStatus.textContent = '缺少 BI，暂停拆分';
    mixStatus.className = 'pill warn';
    mixNote.textContent = '广告花费、广告 GMV 和 ROAS 可用；但总销售额缺失，因此不计算广告占比和非广告销售。';
    mixNote.classList.remove('hidden');
  } else if (metrics.adAttributionExceedsSales === true) {
    mixStatus.textContent = '口径不一致';
    mixStatus.className = 'pill warn';
    mixNote.textContent = '广告归因 GMV 高于 BI 销售额，暂不将差额解释为非广告销售。需先核对时区、日期和 Shopee 归因口径。';
    mixNote.classList.remove('hidden');
  } else {
    mixStatus.textContent = '可比较';
    mixStatus.className = 'pill good';
    mixNote.classList.add('hidden');
  }

  const contribution = data.skuContribution || { available:false,growth:[],drag:[] };
  const contributionHost = $('#storeSkuContribution');
  if (contribution.available && data.productCardExactPeriod && data.previousProductCardExactPeriod) {
    contributionHost.innerHTML = contributionList('增长贡献 TOP', contribution.growth || [], shop.currency, 'positive') + contributionList('拖累 TOP', contribution.drag || [], shop.currency, 'negative');
  } else {
    contributionHost.innerHTML = '<div class="store-contribution-unavailable">需要当前周期和上一等长周期的 Product Card 数据，才能计算 SKU 对店铺销售增长/下降的真实贡献。</div>';
  }

  const skus = data.skus || [];
  $('#storeSkuCount').textContent = `${num(skus.length)} SKU`;
  const skuDiagnosis = data.skuDiagnosis || {};
  $('#storeSkuSubtitle').textContent = data.productCardExactPeriod
    ? `本期 Product Card 已匹配；店铺 CVR 中位数 ${skuDiagnosis.cvrMedian == null ? '—' : pct(skuDiagnosis.cvrMedian)}，${num(skuDiagnosis.attentionCount)} 个商品需要优先关注。`
    : `当前周期没有精确 Product Card；先使用广告信号定位异常，不做 SKU 销售贡献结论。`;
  $('#storeSkuRows').innerHTML = skus.length
    ? skus.map(item => `<tr data-store-item="${item.itemId}"><td><div class="item-name"><strong>${escapeHtml(item.itemSku || ('#' + item.itemId))}</strong><small>${escapeHtml(item.itemName || '')}</small></div></td><td>${moneyOrDash(item.totalSales, shop.currency)}</td><td class="${hasMetric(item.salesDelta) ? (Number(item.salesDelta) >= 0 ? 'positive' : 'negative') : ''}">${hasMetric(item.salesDelta) ? ((Number(item.salesDelta) >= 0 ? '+' : '') + formatMoney(item.salesDelta, shop.currency)) : '—'}</td><td>${pctOrDash(item.totalConversionRate)}</td><td>${moneyOrDash(item.adExpense, shop.currency)}</td><td>${moneyOrDash(item.broadGmv, shop.currency)}</td><td>${hasMetric(item.broadRoas) ? roas(item.broadRoas) : '—'}</td><td title="${escapeHtml([item.primarySignal && item.primarySignal.detail,item.primarySignal && item.primarySignal.action].filter(Boolean).join(' '))}"><span class="pill ${signalClass(item.primarySignal)}">${escapeHtml(item.primarySignal && item.primarySignal.title || '—')}</span></td></tr>`).join('')
    : '<tr><td colspan="8" class="empty">当前周期没有商品层数据。</td></tr>';

  const signals = diagnosis.signals || [];
  $('#storeSignalList').innerHTML = signals.map((signal,index) => `<article class="store-signal ${signal.severity || 'neutral'}"><div class="store-signal-rank">${String(index + 1).padStart(2,'0')}</div><div><span class="pill ${signalClass(signal)}">${escapeHtml(signal.title)}</span><p>${escapeHtml(signal.detail || '')}</p>${signal.action ? `<div class="signal-action"><strong>下一步</strong> ${escapeHtml(signal.action)}</div>` : ''}</div></article>`).join('') || '<div class="empty-inline">暂无可用诊断信号。</div>';

  $('#storeTrendRows').innerHTML = (data.daily || []).length
    ? data.daily.map(row => {
        const eventText = row.event ? (row.event.eventType === 'DOUBLE_DAY' ? '双日' : row.event.eventType === 'PAYDAY_25' ? '25日' : row.event.eventType) : '普通日';
        return `<tr><td>${escapeHtml(row.eventDate)}</td><td><span class="event-tag ${row.event ? 'special' : ''}">${escapeHtml(eventText)}</span></td><td>${moneyOrDash(row.sales, shop.currency)}</td><td>${numOrDash(row.orders)}</td><td>${numOrDash(row.productClicks)}</td><td>${pctOrDash(row.clickToOrder)}</td><td>${moneyOrDash(row.aov, shop.currency)}</td><td>${moneyOrDash(row.adExpense, shop.currency)}</td><td>${moneyOrDash(row.broadGmv, shop.currency)}</td><td>${hasMetric(row.broadRoas) && Number(row.adExpense) > 0 ? roas(row.broadRoas) : '—'}</td></tr>`;
      }).join('')
    : '<tr><td colspan="10" class="empty">当前周期没有每日数据。</td></tr>';

  $$('[data-store-item]').forEach(row => {
    row.addEventListener('click', () => {
      const itemId = Number(row.dataset.storeItem);
      switchView('ads');
      setTimeout(() => {
        const target = document.querySelector(`[data-item="${itemId}"]`);
        if (target) target.scrollIntoView({ block: 'center' });
      }, 0);
    });
  });
}

async function loadStoreDetail() {
  const shop = selectedShop();
  if (!shop) return;
  const filters = currentFilters();
  const params = new URLSearchParams({
    start_date: filters.startDate,
    end_date: filters.endDate,
  });
  const data = await json(`/api/shopee-analytics/shops/${shop.shopId}/detail?${params}`);
  renderStoreDetail(data);
}

function renderCampaignSummary(campaigns, shop) {
  const sum = campaigns.reduce((acc, row) => {
    const p = row.performance || {};
    acc.expense += Number(p.expense || 0);
    acc.gmv += Number(p.broadGmv || 0);
    acc.orders += Number(p.broadOrders || 0);
    acc.clicks += Number(p.clicks || 0);
    acc.impressions += Number(p.impressions || 0);
    return acc;
  }, { expense: 0, gmv: 0, orders: 0, clicks: 0, impressions: 0 });
  const ratio = sum.gmv ? sum.expense / sum.gmv : null;
  const totalRoas = sum.expense ? sum.gmv / sum.expense : 0;

  $('#summary').innerHTML = [
    [sl('expense'), formatMoney(sum.expense, shop.currency), ''],
    [sl('gmv'), formatMoney(sum.gmv, shop.currency), ''],
    [sl('conversions'), num(sum.orders), ''],
    [sl('roas'), roas(totalRoas), ''],
    [sl('acos'), ratio == null ? '—' : pct(ratio), ratio > .15 ? 'negative' : 'positive'],
  ].map(([label, value, cls]) =>
    `<div class="kpi"><div class="label">${label}</div><div class="value ${cls}">${value}</div></div>`
  ).join('');
  $('#summary').classList.remove('hidden');
}

function renderCampaigns(data, shop) {
  const rows = data.campaigns || [];
  $('#campaignCount').textContent = rows.length;
  $('#campaignSubtitle').textContent =
    `${countryLabel(shop.countryCode, shop.countryName)} · ${shop.brandName || shop.brandCode} · ${shop.displayName}`;
  renderCampaignSummary(rows, shop);

  if (!rows.length) {
    $('#campaignRows').innerHTML = '<tr><td colspan="6" class="empty">这个区间没有 Campaign 数据。</td></tr>';
    return;
  }

  $('#campaignRows').innerHTML = rows.map(row => {
    const p = row.performance || {};
    const spendRatio = p.broadGmv ? p.expense / p.broadGmv : null;
    const status = row.status || row.campaignTypeRaw || 'unknown';
    return `<tr data-campaign="${row.campaignId}">
      <td><div class="campaign-name"><strong>#${row.campaignId}</strong><small>${escapeHtml(row.biddingMethod || row.adType || '')}</small></div></td>
      <td>${num(p.broadOrders)}</td>
      <td>${roas(p.broadRoas)}</td>
      <td class="${spendRatio > .15 ? 'negative' : ''}">${spendRatio == null ? '—' : pct(spendRatio)}</td>
      <td>${row.targetRoas == null ? '—' : roas(row.targetRoas)}</td>
      <td><span class="pill neutral">${escapeHtml(status)}</span></td>
    </tr>`;
  }).join('');

  $$('[data-campaign]').forEach(row => {
    row.addEventListener('click', () => loadAnalysis(Number(row.dataset.campaign)));
  });
}

async function loadGmvMaxCampaigns() {
  const shop = selectedShop();
  if (!shop) return;
  const filters = currentFilters();
  const params = new URLSearchParams({
    shop_id: String(shop.shopId),
    start_date: filters.startDate,
    end_date: filters.endDate,
  });
  const data = await json(`/api/shopee-analytics/campaigns?${params}`);
  renderCampaigns(data, shop);
}

// Whether the products are read one at a time or gathered under the parent
// they share.
let productGroupMode = 'item';

async function loadFunnel() {
  const shop = selectedShop();
  const filters = currentFilters();
  // With no shop chosen the funnel reads every shop the filters pick out,
  // which is what the reader is asking for by leaving the shop alone. One
  // shop is read exactly as it was before.
  const params = new URLSearchParams({
    start_date: filters.startDate,
    end_date: filters.endDate,
  });
  if (shop) params.set('shop_id', String(shop.shopId));
  else {
    if (filters.country) params.set('country', filters.country);
    if (filters.brand) params.set('brand', filters.brand);
  }
  const data = await json(`/api/shopee-analytics/funnel?${params}`);
  window.ShopeeFunnel?.render(data);

  // What the products drew is asked for separately, and asked for
  // afterwards: the shop's own figures are worth showing even when the
  // products' are not, and the other way round.
  try {
    const shopIds = shop
      ? String(shop.shopId)
      : (data.shops || []).map(row => String(row.shopId)).join(',');
    if (!shopIds) {
      window.ShopeeFunnel?.renderProducts(null);
      return;
    }
    const products = await json(
      `/api/shopee-analytics/product-traffic?shop_ids=${encodeURIComponent(shopIds)}&limit=300`
      + `${productGroupMode === 'parent' ? '&by_parent=1' : ''}`,
    );
    window.ShopeeFunnel?.renderProducts({
      ...products, currency: shop ? shop.currency : null, byParent: productGroupMode === 'parent',
    });
  } catch (error) {
    window.ShopeeFunnel?.renderProducts(null);
  }
}

/**
 * How each shop is being run.
 *
 * The page shows every shop the reader may see, not one shop at a time:
 * the point of it is to see which shop needs attention, which only shows
 * if they are all beside each other.
 */
/**
 * The videos and the livestreams of the shops.
 */
/**
 * 订单。
 *
 * ★ 概览与明细分开问 ——
 *   明细有自己的筛选（按状态）和翻页，
 *   而概览每次都要重算。
 * ★ 没选店时读筛选出来的那些店 ——
 *   跟漏斗一样：读者留下空店就是想问这些店。
 */
async function loadOrders() {
  const shop = selectedShop();
  const filters = currentFilters();
  const params = new URLSearchParams({
    start_date: filters.startDate,
    end_date: filters.endDate,
  });
  if (shop) params.set('shop_id', String(shop.shopId));
  else {
    if (filters.country) params.set('country', filters.country);
    if (filters.brand) params.set('brand', filters.brand);
  }
  const data = await json(`/api/shopee-analytics/orders/summary?${params}`);
  window.ShopeeOrders?.render(data);
  await window.ShopeeOrders?.loadList();
  // 趋势 KPI 与地区分布是另外两个接口 —— 失败各自提示，不拖垮订单表。
  window.OrdersInsights?.load();
}

let shopContentRequestSeq = 0;
async function loadShopContent() {
  const filters = currentFilters();
  const params = new URLSearchParams();
  if (filters.country) params.set('country', filters.country);
  if (filters.brand) params.set('brand', filters.brand);
  // ★ 顶部「店铺」框选了某一家时，这一页也只读那一家 ——
  //   接口早就认 shop_id，是这里没把它带上。
  if (filters.shopId) params.set('shop_id', filters.shopId);
  // ★ 顶部日期范围也要带上 —— 以前这一页完全无视日期选择，总是读全部历史。
  if (filters.startDate) params.set('start_date', filters.startDate);
  if (filters.endDate) params.set('end_date', filters.endDate);
  const query = params.toString();
  const seq = ++shopContentRequestSeq;
  const refreshBtn = $('#contentRefreshBtn');
  if (refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.classList.add('is-loading');
    refreshBtn.setAttribute('aria-busy', 'true');
  }
  try {
    const data = await json(`/api/shopee-analytics/shop-content${query ? `?${query}` : ''}`);
    // 连点刷新时只让最后一次请求的结果落地，旧响应不能盖掉新数据。
    if (seq !== shopContentRequestSeq) return;
    window.ShopeeShopContent?.render(data);
  } finally {
    if (seq === shopContentRequestSeq && refreshBtn) {
      refreshBtn.disabled = false;
      refreshBtn.classList.remove('is-loading');
      refreshBtn.removeAttribute('aria-busy');
    }
  }
}

async function loadShopHealth() {
  const filters = currentFilters();
  const params = new URLSearchParams();
  if (filters.country) params.set('country', filters.country);
  if (filters.brand) params.set('brand', filters.brand);
  const query = params.toString();
  const data = await json(`/api/shopee-analytics/shop-health${query ? `?${query}` : ''}`);
  window.ShopeeShopHealth?.render(data);
}

/**
 * 读 ERP 那一套能拿到的数据。
 *
 * ★ 读的是「能力清单 + 各店现在有的数」两样 ——
 *   前者说 Shopee 给得出什么，后者说我们实际拿到了多少。
 *   两者分开摆着，缺的是授权还是同步才看得出来。
 */
async function loadErpCapability() {
  const filters = currentFilters();
  const params = new URLSearchParams();
  if (filters.country) params.set('country', filters.country);
  if (filters.brand) params.set('brand', filters.brand);
  const query = params.toString();
  const data = await json(`/api/shopee-analytics/erp-capability${query ? `?${query}` : ''}`);
  renderErpCapability(data);
}

// Shopee 官方的应用类别名 —— 页面上照平台的说法写，
// 读者才能在自己的后台里对上号。
//
// ★ 这里是按**后台类别**写的，不是按系统角色 ——
//   系统角色 MARKETING 用的是后台的 Affiliate 应用（联盟类），
//   STORE_OPS_BRAIN 用的才是后台的 Marketing（营销类）。
//   两边的名字挨着像，读的人很容易搞反。
// ★ 名字照后台 App List 写 ——
//   读者要能在自己的后台里对上号。
//   后台 App List 上：
//     Marketing            Live 2041936  App Category: Marketing
//     Affiliate Marketing  Live 2045585  App Category: Affiliate Marketing Solution Management
//   系统里的 MARKETING 用的是 2045585（Affiliate），
//   STORE_OPS_BRAIN 用的是 2041936（Marketing，能拿店铺流量）。
/**
 * 应用的名字只有一处 —— 后端 `src/backend-applications.js`。
 *
 * ★ 以前名字在三个地方各写一遍 ——
 *   改一处就漏一处，
 *   而读者要在自己的后台里对上号，
 *   名字对不上他就去错的应用里改了。
 *   后台把应用改了名（2026-12-03 那个「运营大脑」改成了 Marketing），
 *   这里就跟着变，不用改三处。
 *
 * ★ 这两份是**兜底** ——
 *   接口回来之前页面先渲染一次，用的是这份；
 *   回来之后就被接口里的替换掉。
 */
let APPLICATION_DISPLAY_NAMES = {
  MARKETING: 'Affiliate Marketing',
  STORE_OPS_BRAIN: 'Marketing',
  VIDEO: 'Video',
  ONLINE: 'Livestream',
  ORDER_ANALYSIS: 'Order Analysis',
  PRODUCT: 'Product Management',
  ADS: 'Shopee Ads',
  ERP: 'Shopee ERP',
  BRAND_PORTAL: 'Shopee Brand Portal',
};

let APPLICATION_CATEGORY_LABELS = {
  ERP: 'ERP System',
  MARKETING: 'Affiliate Marketing Solution Management',
  STORE_OPS_BRAIN: 'Marketing',
  ADS: 'Ads Service',
  BRAND_PORTAL: 'Brand Portal Service',
  VIDEO: 'Shopee Video Management',
  ONLINE: 'Livestream Management',
  ORDER_ANALYSIS: 'Order Management',
  PRODUCT: 'Product Management',
};

/**
 * 接口把后台的名字带回来了 —— 用它换掉兜底的那份。
 */
function applyApplicationNames(names, categories) {
  if (names && typeof names === 'object') {
    APPLICATION_DISPLAY_NAMES = { ...APPLICATION_DISPLAY_NAMES, ...names };
  }
  if (categories && typeof categories === 'object') {
    APPLICATION_CATEGORY_LABELS = { ...APPLICATION_CATEGORY_LABELS, ...categories };
  }
}

const ERP_EVENT_LABELS = {
  metric_source: '指标来源',
  penalty_point: '罚分',
  punishment: '处罚',
  listing_issue: '商品问题',
  late_order: '迟发订单',
};

// ── ERP 数据页：券 / 折扣 / 退货明细的文案与格式化 ────────────────
// ★ 这些表里的字段全是平台返回的原值 —— 页面只做翻译与排版，
//   不补、不猜：认不出的值照原样显示。
const ERP_VOUCHER_TYPE_LABELS = { 1: '店铺券', 2: '商品券' };
const ERP_REWARD_TYPE_LABELS = { 1: '固定金额', 2: '百分比折扣', 3: '百分比折扣（带上限）' };
const ERP_DISCOUNT_STATUS_LABELS = { ongoing: '进行中', expired: '已结束', upcoming: '未开始' };
const ERP_RETURN_STATUS_LABELS = {
  ACCEPTED: '已接受', CANCELLED: '已取消', PROCESSING: '处理中',
  CLOSED: '已关闭', JUDGING: '判定中', REQUESTED: '已申请',
  RETURN_SHIPPING: '退货寄送中', DISPUTE: '争议中', COMPLETED: '已完成',
};
const ERP_RETURN_LOGISTICS_LABELS = {
  LOGISTICS_DELIVERY_DONE: '已送达',
  LOGISTICS_REQUEST_CANCELED: '物流已取消',
  LOGISTICS_PENDING_ARRANGE: '待安排物流',
  LOGISTICS_PICKUP_DONE: '已揽收',
  LOGISTICS_REQUEST_CREATED: '已创建物流单',
  LOGISTICS_READY: '待取件',
};
const ERP_RETURN_REASON_LABELS = {
  FUNCTIONAL_DMG: '功能损坏', CHANGE_MIND: '改变主意', CHANGE_OF_MIND: '改变主意',
  NOT_RECEIPT: '未收到货', SLIGHT_SCRATCH_DENTS: '轻微划痕/凹陷', WRONG_ITEM: '发错商品',
  ITEM_MISSING: '少件', DIFFERENT_DESCRIPTION: '与描述不符', BROKEN_PRODUCTS: '商品破损',
  DAMAGED_OTHERS: '其它损坏', LATE_DELIVERY: '延迟发货', SEALED_PACKAGE: '包装完好',
};

let lastErpData = null;
const erpFilterState = { voucher: 'all', discount: 'all', event: 'all' };

/** 数字：千分位，最多两位小数（去掉无意义的 .00）。 */
function erpNumber(value, digits = 2) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN', { maximumFractionDigits: digits });
}

/** 金额（原币 + 可选折人民币）：口径跟随右上角的汇率开关。 */
function erpMoney(value, currency, cny) {
  if (value === null || value === undefined || value === '') return '—';
  const fx = window.FxUi;
  if (fx && typeof fx.money === 'function') return fx.money(value, currency, cny, { digits: 2 });
  return `${escapeHtml(erpNumber(value))}${currency ? ` ${escapeHtml(currency)}` : ''}`;
}

/** 原币金额（不分口径）—— 券面额、折扣示例价用。 */
function erpOriginalMoney(value, currency) {
  if (value === null || value === undefined || value === '') return '—';
  return `${escapeHtml(erpNumber(value))}${currency ? ` ${escapeHtml(currency)}` : ''}`;
}

/** unix 秒 → YYYY-MM-DD（UTC）。 */
function erpDate(seconds) {
  if (seconds === null || seconds === undefined || seconds === '') return '—';
  const date = new Date(Number(seconds) * 1000);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toISOString().slice(0, 10);
}

/** 优惠券按当前时间落在哪个阶段（start_time / end_time 是 unix 秒）。 */
function erpVoucherState(voucher, nowSeconds) {
  const start = Number(voucher.startTime);
  const end = Number(voucher.endTime);
  if (Number.isFinite(end) && end > 0 && nowSeconds > end) return 'ended';
  if (Number.isFinite(start) && start > 0 && nowSeconds < start) return 'upcoming';
  return 'ongoing';
}

function renderErpCapability(data) {
  const capabilities = data.capabilities || [];
  const shops = data.shops || [];
  const totals = data.totals || {};
  // 切换汇率口径时按缓存重绘（不重新请求接口）。
  lastErpData = data;
  // ★ 后台的应用名到了 —— 用它换掉兜底的那份。
  //   名字只有一处，后台改了名这里就跟着变。
  const firstShop = shops[0] || null;
  if (firstShop) {
    applyApplicationNames(firstShop.applicationNames, firstShop.applicationCategories);
  }

  // ── 概览 ──────────────────────────────────────────────────
  const summary = document.querySelector('#erpSummary');
  if (summary) {
    const got = capabilities.filter(item => Number(item.totalDays) > 0).length;
    const refundCny = totals.returnRefundCny === null || totals.returnRefundCny === undefined
      ? '—'
      : `¥${erpNumber(totals.returnRefundCny)}`;
    const fxMissing = (totals.fx && totals.fx.missingCurrencies) || [];
    summary.innerHTML = [
      portfolioKpi('店铺', num(totals.shops)),
      portfolioKpi('有经营数据', num(totals.shopsWithBi)),
      portfolioKpi('能力项', `${got} / ${capabilities.length}`, '已拿到 / 能拿到'),
      portfolioKpi('退货单', num(totals.returnCount)),
      portfolioKpi('退货退款（折人民币）', refundCny,
        fxMissing.length ? `未配置汇率：${fxMissing.join('、')}` : '按当前汇率折算'),
      portfolioKpi('优惠券', num(totals.voucherCount || 0),
        `已用 ${num(totals.voucherUsed || 0)} 次`),
      portfolioKpi('折扣活动', num(totals.discountCount || 0),
        `进行中 ${num(totals.discountOngoing || 0)} 个`),
      portfolioKpi('绩效事件', num(totals.eventCount)),
    ].join('');
    summary.classList.remove('hidden');
  }

  // ── 能力清单 ──────────────────────────────────────────────
  // ★ 每一项都要说清「归哪个应用」——
  //   Shopee 的授权是按应用类别给的。
  //   「这一项归 Marketing 类，ERP System 类拿不到」是平台的事实，
  //   与有没有授权无关；「实际拿到了多少」才是我们的同步状况。
  //   以前这两件事混在一起，读者只看到满屏横杠，
  //   分不清缺的是授权、缺的是同步，还是这个类别本来就没有。
  const capabilityRows = document.querySelector('#erpCapabilityRows');
  if (capabilityRows) {
    capabilityRows.innerHTML = capabilities.map(item => {
      const has = Number(item.totalDays) > 0;
      const amount = item.key === 'shop-traffic' ? `${item.shopsWithData} 家 · ${item.totalDays} 天`
        : item.key === 'account-health' ? `${item.shopsWithData} 家 · ${item.totalDays} 天`
        : item.key === 'returns' ? `${item.shopsWithData} 家 · ${item.totalDays} 单`
        : item.key === 'vouchers' ? `${item.shopsWithData} 家 · ${item.totalDays} 张`
        : item.key === 'discounts' ? `${item.shopsWithData} 家 · ${item.totalDays} 个`
        : `${item.shopsWithData} 家 · ${item.totalDays} 条`;
      const application = item.application || null;
      const label = application
        ? (APPLICATION_CATEGORY_LABELS[application] || item.applicationCategory || application)
        : '';
      // ★ 「还没有数」的时候，读者要能分得出三种 ——
      //   缺接口权限（去后台勾上就有）、
      //   平台上压根没这个端点（勾了也没有）、
      //   或者只是还没同步（等一天就好）。
      //   不分清楚，读者只能一次次去后台试。
      const info = item.endpointInfo || null;
      let remedy = '—';
      if (info && info.unavailable) {
        remedy = `<span class="bound-tag manual">平台上没有这个端点</span>`
          + `<br /><span class="apps-note-detail">${escapeHtml(info.note || '')}</span>`;
      } else if (info && info.permissionPool) {
        remedy = `<span class="bound-tag manual">要勾接口权限</span>`
          + `<br /><span class="apps-note-detail">后台勾上 <code>${escapeHtml(info.permissionPool.toLowerCase())}</code></span>`;
      }
      return `<tr>
        <td class="apps-app">${escapeHtml(item.name)}
          <small>${escapeHtml(item.source)}</small></td>
        <td class="apps-note">${label
          ? `<span class="bound-tag api">${escapeHtml(label)} 类</span>`
          : '<span class="apps-note-detail">—</span>'}</td>
        <td class="apps-note"><code>${escapeHtml(item.endpoint)}</code></td>
        <td class="apps-note">${escapeHtml((item.fields || []).join('、'))}</td>
        <td>${has ? `<span class="bound-tag api">${escapeHtml(amount)}</span>` : '<span class="bound-tag manual">还没有</span>'}</td>
        <td>${item.lastDate ? escapeHtml(item.lastDate) : '—'}</td>
        <td class="apps-note">${remedy}</td>
      </tr>`;
    }).join('') || '<tr><td class="empty" colspan="7">没有可显示的能力项。</td></tr>';
  }

  // ── 应用类别的能力边界 ────────────────────────────────────
  // ★ 写出来，是为了让人知道「这一栏拿不到」是平台定的事 ——
  //   ERP System 类就是拿不到 Business Insights 流量，
  //   Marketing 类就是拿不到 AMS 联盟佣金。
  //   不写出来，读者只看到横杠，会以为是自己哪里没配好。
  //
  // ★★ 现在列的是官方对照表上的**全部 12 个**类别 ——
  //   以前只列我们后台有的那 8 个，
  //   读者在后台看到「Accounting And Finance」，
  //   到页面上却查不到它是什么、能不能拿。
  // ★★ 而「能拿什么」这一列是**新增**的 ——
  //   以前只写「不能拿什么」，读者就只知道边界在哪，
  //   不知道授权这个类别能得到什么。
  const limitsHost = document.querySelector('#erpApplicationLimits');
  if (limitsHost) {
    const scopes = data.applicationCategoryScopes || [];
    // 官方对照表没下发时，退回旧的 applicationLimits ——
    // 那一份只有 8 个角色、只有「不能拿什么」，
    // 但形状对得上，页面不至于空着。
    const rows = scopes.length
      ? scopes.map(scope => ({
        category: scope.category,
        purpose: scope.purpose,
        canGet: scope.canGet || [],
        cannotGet: scope.cannotGet || [],
        integrated: scope.integrated !== false,
        used: scope.usedCapabilities || [],
        backendName: scope.backendName,
      }))
      : Object.entries(data.applicationLimits || {}).map(([application, info]) => ({
        category: info.category || application,
        purpose: '',
        canGet: [],
        cannotGet: info.cannotGet || [],
        integrated: true,
        used: capabilities.filter(item => item.application === application).map(item => item.name),
        backendName: info.backendName,
      }));

    limitsHost.innerHTML = rows.length
      ? `<table class="apps-table apps-cat-table">
          <thead><tr>
            <th scope="col">应用类别</th>
            <th scope="col">核心用途</th>
            <th scope="col">这个类别能拿到</th>
            <th scope="col">这个类别拿不到</th>
            <th scope="col">本系统用它取</th>
          </tr></thead>
          <tbody>${rows.map(row => {
            // ★ 官方类别的名字就是英文的（ERP System、Marketing）——
            //   而 APPLICATION_CATEGORY_LABELS 是按**系统角色**建的键
            //   （ERP、STORE_OPS_BRAIN），两套键对不上，
            //   拿它去查官方类别名会全部落空。
            //   → 这里直接用官方类别名，一个字都不改 ——
            //     读者在自己的后台里看到的就是它。
            const label = row.category;
            return `<tr${row.integrated ? '' : ' class="is-not-integrated"'}>
              <td class="apps-app">${escapeHtml(label)}
                ${row.backendName ? `<small>后台应用：${escapeHtml(row.backendName)}</small>` : '<small class="apps-app-warn">本系统未接入这个类别</small>'}</td>
              <td class="apps-note">${escapeHtml(row.purpose || '—')}</td>
              <td class="apps-note">${escapeHtml(row.canGet.join('、') || '—')}</td>
              <td class="apps-note">${escapeHtml(row.cannotGet.join('、') || '—')}</td>
              <td class="apps-note">${escapeHtml(row.used.join('、') || '—')}</td>
            </tr>`;
          }).join('')}</tbody>
        </table>`
      : '<div class="apps-note">没有可显示的应用类别。</div>';
  }

  // ── 各店现在有的数 ────────────────────────────────────────
  const shopRows = document.querySelector('#erpShopRows');
  if (shopRows) {
    // ★ 授权状态单独一列 ——
    //   不然「全是横杠」这一眼看去像是没接上，
    //   而其实多数是接好了、只是数还没取回来。
    const ERP_STATE_TEXT = {
      valid: { label: '已授权', tag: 'api' },
      expired: { label: '授权过期', tag: 'manual' },
      none: { label: '未授权', tag: 'manual' },
      unknown: { label: '未知', tag: 'manual' },
    };
    // ★ 列按这家店接了哪些应用来决定 ——
    //   营业额与访客归后台的 Marketing 类应用，店铺评分与退货归 ERP System 类。
    //   两类授权是分开的：接了 ERP 的店未必接了 Marketing。
    //   所以一栏一栏地看这家店有没有那个应用 ——
    //   没有就不显示那一栏，而不是显示一个永远的空格子。
    //   （横杠的意思本来该是「没数」，不该是「这个类别拿不到」。）
    //
    // ★ 看的是 STORE_OPS_BRAIN，不是 MARKETING ——
    //   后台 App List 上：
    //     Marketing            Live 2041936  ← 能拿店铺流量
    //     Affiliate Marketing  Live 2045585  ← 联盟类，拿不到
    //   系统里的 MARKETING 用的是 2045585，
    //   STORE_OPS_BRAIN 用的才是 2041936。
    const hasMarketing = shops.some(shop => {
      const apps = shop.applications || {};
      return apps.STORE_OPS_BRAIN && apps.STORE_OPS_BRAIN !== 'none';
    });
    const hasErp = shops.some(shop => {
      const apps = shop.applications || {};
      return apps.ERP && apps.ERP !== 'none';
    });
    const columns = [
      { key: 'country', label: '国家' },
      { key: 'brand', label: '品牌' },
      { key: 'shop', label: '店铺' },
      { key: 'apps', label: '已接应用' },
      ...(hasMarketing ? [
        { key: 'sales', label: '营业额' },
        { key: 'visitors', label: '访客' },
        { key: 'conversion', label: '下单转化率' },
      ] : []),
      ...(hasErp ? [
        { key: 'rating', label: '店铺评分' },
        { key: 'late', label: '迟发率' },
        { key: 'returns', label: '退货单' },
        { key: 'refund', label: '退款金额' },
        { key: 'vouchers', label: '优惠券' },
        { key: 'discounts', label: '折扣活动' },
        { key: 'events', label: '绩效事件' },
      ] : []),
      { key: 'date', label: '数据日期' },
    ];

    shopRows.innerHTML = shops.map(shop => {
      const bi = shop.bi || null;
      const health = shop.health || null;
      const name = shop.operatorLabel || shop.displayName || shop.shopId;
      const date = (bi && bi.eventDate) || (health && health.eventDate) || null;
      const apps = shop.applications || {};
      // 显示后台的应用名 —— 读者要能在自己的后台里对上号。
      const connected = Object.entries(apps)
        .filter(([, state]) => state === 'valid' || state === 'expired')
        .map(([role]) => APPLICATION_DISPLAY_NAMES[role] || role);
      const cells = {
        country: escapeHtml(shop.countryCode || ''),
        brand: escapeHtml(shop.brandName || shop.brandCode || '—'),
        shop: `<span class="apps-app">${escapeHtml(name)}<small>#${escapeHtml(shop.shopId)}</small></span>`,
        apps: connected.length
          ? connected.map(role => `<span class="bound-tag api">${escapeHtml(role)}</span>`).join(' ')
          : '<span class="bound-tag manual">未接</span>',
        sales: bi && bi.sales !== null ? escapeHtml(String(bi.sales)) : '—',
        visitors: bi ? numOrDash(bi.uniqueVisitors) : '—',
        conversion: bi ? pctOrDash(bi.orderConversionRate) : '—',
        rating: health ? numOrDash(health.shopRating) : '—',
        late: health ? pctOrDash(health.lateShipmentRate) : '—',
        returns: shop.returns ? num(shop.returns.returnCount) : '—',
        refund: shop.returns && shop.returns.refundTotalCny !== null && shop.returns.refundTotalCny !== undefined
          ? `¥${erpNumber(shop.returns.refundTotalCny)}` : '—',
        vouchers: shop.vouchers && shop.vouchers.count
          ? `<span class="erp-cell-stack">${num(shop.vouchers.count)} 张${shop.vouchers.used ? `<small>已用 ${num(shop.vouchers.used)} 次</small>` : ''}</span>`
          : '0',
        discounts: shop.discounts && shop.discounts.count
          ? `<span class="erp-cell-stack">${num(shop.discounts.count)} 个${shop.discounts.ongoing ? `<small>进行中 ${num(shop.discounts.ongoing)} 个</small>` : ''}</span>`
          : '0',
        events: num(shop.eventCount || 0),
        date: date ? escapeHtml(String(date).slice(0, 10)) : '—',
      };
      return `<tr data-erp-shop="${escapeHtml(shop.shopId)}">${
        columns.map(column => `<td>${cells[column.key]}</td>`).join('')
      }</tr>`;
    }).join('') || `<tr><td class="empty" colspan="${columns.length}">当前筛选没有店铺。</td></tr>`;

    // 表头跟着列走 —— 少了哪一栏，标题也少一栏。
    const head = document.querySelector('#erpShopHead');
    if (head) {
      head.innerHTML = `<tr>${columns.map(column =>
        `<th scope="col">${escapeHtml(column.label)}</th>`).join('')}</tr>`;
    }
  }

  // ── 退货退款明细 / 优惠券 / 折扣活动 / 绩效事件 ─────────────
  // ★ 这四块是「ERP 能拿到、库里已有、以前页面没展示」的那部分数据。
  renderErpReturns(data);
  renderErpVouchers(data);
  renderErpDiscounts(data);
  renderErpEvents(data);
}

/** 店铺上下文：名称、国家标签、币种 —— 四张明细表共用。 */
function erpShopContext(shops) {
  const byId = new Map((shops || []).map(shop => [Number(shop.shopId), shop]));
  return {
    name(shopId) {
      const shop = byId.get(Number(shopId));
      return shop ? (shop.operatorLabel || shop.displayName || String(shopId)) : String(shopId);
    },
    country(shopId) {
      const shop = byId.get(Number(shopId));
      const code = shop && shop.countryCode ? String(shop.countryCode) : '';
      if (!code) return '—';
      return `<span class="orders-country-tag"><b>${escapeHtml(code)}</b> ${escapeHtml(shop.countryName || '')}</span>`;
    },
    currency(shopId) {
      const shop = byId.get(Number(shopId));
      return (shop && shop.currency) || '';
    },
  };
}

/** 退货退款明细：逐单 + 商品行 + 原因原文 + 折人民币金额。 */
function renderErpReturns(data) {
  const host = document.querySelector('#erpReturnRows');
  if (!host) return;
  const ctx = erpShopContext(data.shops || []);
  const rows = data.returns || [];
  const count = document.querySelector('#erpReturnCount');
  if (count) {
    const missing = ((data.totals || {}).fx || {}).missingCurrencies || [];
    count.textContent = `共 ${rows.length} 单`
      + (missing.length ? ` · 未配置汇率：${missing.join('、')}（这些币种只显示原币）` : '');
  }
  host.innerHTML = rows.map(row => {
    const currency = row.currency || ctx.currency(row.shopId);
    const statusLabel = ERP_RETURN_STATUS_LABELS[row.status] || row.status || '—';
    const statusTone = /ACCEPT|COMPLETED/.test(row.status || '') ? 'good'
      : /CANCEL|CLOSED|JUDGING/.test(row.status || '') ? 'muted' : '';
    const reasonLabel = row.reason ? (ERP_RETURN_REASON_LABELS[row.reason] || row.reason) : '—';
    const rawReason = row.reason && ERP_RETURN_REASON_LABELS[row.reason]
      ? `<small>${escapeHtml(row.reason)}</small>` : '';
    const textReason = String(row.textReason || '').trim();
    const note = textReason
      ? `<span class="erp-note-clamp" title="${escapeHtml(textReason)}">${escapeHtml(textReason.length > 90 ? `${textReason.slice(0, 90)}…` : textReason)}</span>`
      : '';
    const items = Array.isArray(row.items) ? row.items : [];
    const itemsHtml = items.length
      ? `<div class="erp-return-items">${items.map(item => {
        const name = item.name || (item.itemId ? `#${item.itemId}` : '—');
        const sku = item.variationSku || item.itemSku || '';
        const qty = item.quantity === null || item.quantity === undefined ? '—' : `${item.quantity} 件`;
        const amount = item.refundAmount !== null && item.refundAmount !== undefined
          ? `<em>${erpOriginalMoney(item.refundAmount, currency)}</em>` : '';
        return `<div class="erp-return-item"><strong>${escapeHtml(name)}</strong>${sku ? `<small>${escapeHtml(sku)}</small>` : ''}<span>× ${escapeHtml(qty)}</span>${amount}</div>`;
      }).join('')}</div>`
      : '<span class="apps-note-detail">没有商品行</span>';
    // 退货方案 / 退款类型 / 物流状态 —— 接口已经返回，这里一并摆出来；
    // 认不出的值照原样显示代码，不编造含义。
    const logisticsBits = [
      row.trackingNumber ? `退货物流 ${escapeHtml(row.trackingNumber)}` : '',
      row.logisticsStatus
        ? `物流 ${escapeHtml(ERP_RETURN_LOGISTICS_LABELS[row.logisticsStatus] || row.logisticsStatus)}` : '',
      row.needsLogistics === true ? '需寄回' : row.needsLogistics === false ? '无需寄回' : '',
      row.returnSolution !== null && row.returnSolution !== undefined && row.returnSolution !== ''
        ? `方案 ${escapeHtml(String(row.returnSolution))}` : '',
      row.returnRefundType ? escapeHtml(String(row.returnRefundType)) : '',
    ].filter(Boolean);
    const tracking = logisticsBits.length
      ? `<small>${logisticsBits.join(' · ')}</small>` : '';
    return `<tr>
      <td>${ctx.country(row.shopId)}</td>
      <td><span class="apps-app">${escapeHtml(ctx.name(row.shopId))}<small>#${escapeHtml(row.shopId)}</small></span></td>
      <td><span class="erp-cell-stack"><strong>${escapeHtml(row.returnSn || '—')}</strong><small>订单 ${escapeHtml(row.orderSn || '—')}</small>${tracking}</span></td>
      <td><span class="erp-pill ${statusTone}">${escapeHtml(statusLabel)}</span></td>
      <td><span class="erp-cell-stack">${escapeHtml(reasonLabel)}${rawReason}${note}</span></td>
      <td>${erpMoney(row.refundAmount, currency, row.refundCny)}</td>
      <td>${itemsHtml}</td>
      <td><span class="erp-cell-stack"><span>${escapeHtml(erpDate(row.createTime))}</span><small>更新 ${escapeHtml(erpDate(row.updateTime))}</small></span></td>
    </tr>`;
  }).join('') || '<tr><td class="empty" colspan="8">当前筛选没有退货记录。</td></tr>';
}

// ── 券 / 折扣的完整适用商品清单（点开时按需取，一次全拉太重） ──────────
const erpItemsCache = new Map();

async function erpFetchItems(kind, shopId, targetId) {
  const key = `${kind}|${shopId}|${targetId}`;
  if (erpItemsCache.has(key)) return erpItemsCache.get(key);
  const params = new URLSearchParams({ kind, shop_id: String(shopId), id: String(targetId) });
  const data = await json(`/api/shopee-analytics/erp-capability/items?${params.toString()}`);
  const items = Array.isArray(data.items) ? data.items : [];
  erpItemsCache.set(key, items);
  return items;
}

function erpItemsPanelHtml(kind, items, currency) {
  if (!items.length) return '<span class="apps-note-detail">没有明细</span>';
  if (kind === 'voucher') {
    return `<div class="erp-item-list">${items.map(item => `<div class="erp-item-row">
      <strong>${escapeHtml(item.itemName || `#${item.itemId}`)}</strong>
      ${item.itemSku ? `<small>SKU ${escapeHtml(item.itemSku)}</small>` : ''}
      ${item.itemStatus ? `<small>${escapeHtml(item.itemStatus)}</small>` : ''}
    </div>`).join('')}</div>`;
  }
  return `<div class="erp-item-list">${items.map(item => `<div class="erp-item-row">
      <strong>${escapeHtml(item.itemName || `#${item.itemId}`)}</strong>
      ${item.modelName || (item.modelId && Number(item.modelId) !== 0) ? `<small>${escapeHtml(item.modelName || `规格 #${item.modelId}`)}</small>` : ''}
      ${item.itemSku ? `<small>SKU ${escapeHtml(item.itemSku)}</small>` : ''}
      <span>${erpOriginalMoney(item.originalPrice, currency)} → ${erpOriginalMoney(item.promotionPrice, currency)}</span>
      <small>促销库存 ${item.promotionStock === null || item.promotionStock === undefined ? '—' : escapeHtml(erpNumber(item.promotionStock))} · 常规库存 ${item.normalStock === null || item.normalStock === undefined ? '—' : escapeHtml(erpNumber(item.normalStock))}</small>
    </div>`).join('')}</div>`;
}

async function erpItemsToggle(event) {
  const btn = event.target && typeof event.target.closest === 'function'
    ? event.target.closest('[data-erp-kind]') : null;
  if (!btn) return;
  const panel = btn.nextElementSibling;
  if (!panel || !panel.classList || !panel.classList.contains('erp-items-panel')) return;
  const kind = btn.getAttribute('data-erp-kind');
  const shopId = btn.getAttribute('data-erp-shop');
  const targetId = btn.getAttribute('data-erp-id');
  if (!panel.hidden) {
    panel.hidden = true;
    btn.textContent = btn.getAttribute('data-erp-label') || (kind === 'voucher' ? '展开商品' : '展开全部明细');
    return;
  }
  const original = btn.getAttribute('data-erp-label') || btn.textContent;
  btn.disabled = true;
  btn.textContent = '加载中…';
  try {
    const items = await erpFetchItems(kind, shopId, targetId);
    const ctx = erpShopContext((lastErpData && lastErpData.shops) || []);
    panel.innerHTML = erpItemsPanelHtml(kind, items, ctx.currency(shopId));
    panel.hidden = false;
    btn.textContent = `收起（${items.length} 条）`;
  } catch (error) {
    panel.innerHTML = '<span class="apps-note-detail">明细加载失败，请重试。</span>';
    panel.hidden = false;
    btn.textContent = original;
  } finally {
    btn.disabled = false;
  }
}

/** 优惠券：店铺券 / 商品券，面额或折扣、门槛与上限、有效期、发放与已用。 */
function renderErpVouchers(data) {
  const host = document.querySelector('#erpVoucherRows');
  if (!host) return;
  const ctx = erpShopContext(data.shops || []);
  const all = data.vouchers || [];
  const select = document.querySelector('#erpVoucherFilter');
  if (select) {
    select.value = erpFilterState.voucher;
    select.onchange = () => {
      erpFilterState.voucher = select.value;
      if (lastErpData) renderErpVouchers(lastErpData);
    };
  }
  const now = Math.floor(Date.now() / 1000);
  const decorated = all.map(voucher => ({ ...voucher, state: erpVoucherState(voucher, now) }));
  const tally = { ongoing: 0, upcoming: 0, ended: 0 };
  for (const row of decorated) tally[row.state] = (tally[row.state] || 0) + 1;
  const filter = erpFilterState.voucher;
  const rows = filter === 'all' ? decorated : decorated.filter(row => row.state === filter);
  const count = document.querySelector('#erpVoucherCount');
  if (count) {
    count.textContent = `共 ${all.length} 张（进行中 ${tally.ongoing} · 未开始 ${tally.upcoming} · 已结束 ${tally.ended}）`
      + (filter !== 'all' ? ` · 当前显示 ${rows.length} 张` : '');
  }
  host.innerHTML = rows.map(voucher => {
    const currency = ctx.currency(voucher.shopId);
    const typeLabel = ERP_VOUCHER_TYPE_LABELS[voucher.voucherType]
      || (voucher.voucherType ? `类型 ${voucher.voucherType}` : '—');
    const rewardLabel = ERP_REWARD_TYPE_LABELS[voucher.rewardType]
      || (voucher.rewardType ? `奖励 ${voucher.rewardType}` : '—');
    let face;
    if (voucher.rewardType === 1) face = `立减 ${erpOriginalMoney(voucher.discountAmount, currency)}`;
    else if (voucher.percentage !== null && voucher.percentage !== undefined) face = `${erpNumber(voucher.percentage)}% 折扣`;
    else face = '—';
    const minBasket = voucher.minBasketPrice ? `满 ${erpOriginalMoney(voucher.minBasketPrice, currency)}` : '无门槛';
    const cap = voucher.maxPrice ? `上限 ${erpOriginalMoney(voucher.maxPrice, currency)}` : '';
    const stateLabel = { ongoing: '进行中', upcoming: '未开始', ended: '已结束' }[voucher.state];
    const tone = voucher.state === 'ongoing' ? 'good' : voucher.state === 'ended' ? 'muted' : '';
    const validity = `${erpDate(voucher.startTime)} ~ ${erpDate(voucher.endTime)}`;
    const quota = voucher.usageQuantity === null || voucher.usageQuantity === undefined
      ? '不限量' : erpNumber(voucher.usageQuantity);
    return `<tr>
      <td>${ctx.country(voucher.shopId)}</td>
      <td><span class="apps-app">${escapeHtml(ctx.name(voucher.shopId))}<small>#${escapeHtml(voucher.shopId)}</small></span></td>
      <td><span class="erp-cell-stack">${escapeHtml(typeLabel)}<small>${escapeHtml(rewardLabel)}</small></span></td>
      <td><span class="erp-cell-stack"><strong>${escapeHtml(voucher.voucherName || '（未命名）')}</strong><small>${escapeHtml(voucher.voucherCode || `#${voucher.voucherId}`)}</small></span></td>
      <td><span class="erp-cell-stack"><strong>${face}</strong></span></td>
      <td><span class="erp-cell-stack"><span>${escapeHtml(minBasket)}</span>${cap ? `<small>${escapeHtml(cap)}</small>` : ''}</span></td>
      <td><span class="erp-cell-stack"><span>${escapeHtml(validity)}</span><span class="erp-pill ${tone}">${stateLabel}</span></span></td>
      <td><span class="erp-cell-stack"><span>发放 ${escapeHtml(quota)}</span><small>已用 ${escapeHtml(erpNumber(voucher.currentUsage || 0))}</small></span></td>
      <td>${voucher.itemCount
        ? `<button type="button" class="erp-expand-btn" data-erp-kind="voucher" data-erp-shop="${escapeHtml(voucher.shopId)}" data-erp-id="${escapeHtml(voucher.voucherId)}" data-erp-label="展开 ${escapeHtml(erpNumber(voucher.itemCount))} 个商品">展开 ${escapeHtml(erpNumber(voucher.itemCount))} 个商品</button><div class="erp-items-panel" hidden></div>`
        : '<span class="apps-note-detail">全店通用</span>'}</td>
    </tr>`;
  }).join('') || '<tr><td class="empty" colspan="9">当前筛选没有优惠券。</td></tr>';
  host.onclick = erpItemsToggle;
}

/** 折扣活动：状态、起止、覆盖商品与规格、原价 → 促销价示例。 */
function renderErpDiscounts(data) {
  const host = document.querySelector('#erpDiscountRows');
  if (!host) return;
  const ctx = erpShopContext(data.shops || []);
  const all = data.discounts || [];
  const select = document.querySelector('#erpDiscountFilter');
  if (select) {
    select.value = erpFilterState.discount;
    select.onchange = () => {
      erpFilterState.discount = select.value;
      if (lastErpData) renderErpDiscounts(lastErpData);
    };
  }
  const ongoing = all.filter(row => row.status === 'ongoing').length;
  const expired = all.filter(row => row.status === 'expired').length;
  const filter = erpFilterState.discount;
  const rows = filter === 'all' ? all : all.filter(row => row.status === filter);
  const count = document.querySelector('#erpDiscountCount');
  if (count) {
    count.textContent = `共 ${all.length} 个（进行中 ${ongoing} · 已结束 ${expired}）`
      + (filter !== 'all' ? ` · 当前显示 ${rows.length} 个` : '');
  }
  host.innerHTML = rows.map(discount => {
    const currency = ctx.currency(discount.shopId);
    const statusLabel = ERP_DISCOUNT_STATUS_LABELS[discount.status] || discount.status || '—';
    const tone = discount.status === 'ongoing' ? 'good' : discount.status === 'expired' ? 'muted' : '';
    const sample = Array.isArray(discount.sample) ? discount.sample : [];
    const sampleHtml = sample.length
      ? `<div class="erp-return-items">${sample.map(item => `<div class="erp-return-item"><strong>${escapeHtml(item.name || item.modelName || `#${item.itemId}`)}</strong>${item.name && item.modelName ? `<small>${escapeHtml(item.modelName)}</small>` : ''}<span>${erpOriginalMoney(item.originalPrice, currency)} → ${erpOriginalMoney(item.promotionPrice, currency)}</span></div>`).join('')}</div>`
      : '<span class="apps-note-detail">没有商品行</span>';
    return `<tr>
      <td>${ctx.country(discount.shopId)}</td>
      <td><span class="apps-app">${escapeHtml(ctx.name(discount.shopId))}<small>#${escapeHtml(discount.shopId)}</small></span></td>
      <td><span class="erp-cell-stack"><strong>${escapeHtml(discount.name || '（未命名）')}</strong><small>#${escapeHtml(discount.discountId)}</small></span></td>
      <td><span class="erp-pill ${tone}">${escapeHtml(statusLabel)}</span></td>
      <td><span class="erp-cell-stack"><span>${escapeHtml(erpDate(discount.startTime))} ~</span><span>${escapeHtml(erpDate(discount.endTime))}</span></span></td>
      <td><span class="erp-cell-stack"><span>${escapeHtml(erpNumber(discount.itemCount || 0))} 行</span><small>${escapeHtml(erpNumber(discount.skuCount || 0))} 个商品</small>${discount.itemCount
        ? `<button type="button" class="erp-expand-btn" data-erp-kind="discount" data-erp-shop="${escapeHtml(discount.shopId)}" data-erp-id="${escapeHtml(discount.discountId)}" data-erp-label="展开全部明细">展开全部明细</button><div class="erp-items-panel" hidden></div>`
        : ''}</span></td>
      <td>${sampleHtml}</td>
    </tr>`;
  }).join('') || '<tr><td class="empty" colspan="7">当前筛选没有折扣活动。</td></tr>';
  host.onclick = erpItemsToggle;
}

/** 绩效与违规事件：全部列出，可按类型筛选。 */
function renderErpEvents(data) {
  const host = document.querySelector('#erpEventRows');
  if (!host) return;
  const ctx = erpShopContext(data.shops || []);
  const events = (data.events || []).slice().sort((a, b) => {
    const da = String(a.eventDate || '').slice(0, 10);
    const db = String(b.eventDate || '').slice(0, 10);
    if (da !== db) return da < db ? 1 : -1;
    return Number(a.shopId) - Number(b.shopId);
  });
  const select = document.querySelector('#erpEventFilter');
  if (select) {
    const kinds = data.eventKinds && data.eventKinds.length
      ? data.eventKinds.slice()
      : Array.from(new Set(events.map(event => event.kind)))
        .map(kind => ({ kind, count: events.filter(event => event.kind === kind).length }));
    kinds.sort((a, b) => Number(b.count) - Number(a.count));
    if (erpFilterState.event !== 'all' && !kinds.some(entry => entry.kind === erpFilterState.event)) {
      erpFilterState.event = 'all';
    }
    select.innerHTML = [`<option value="all">全部类型（${events.length}）</option>`]
      .concat(kinds.map(entry => `<option value="${escapeHtml(entry.kind)}">${escapeHtml(ERP_EVENT_LABELS[entry.kind] || entry.kind)}（${entry.count}）</option>`))
      .join('');
    select.value = erpFilterState.event;
    select.onchange = () => {
      erpFilterState.event = select.value;
      if (lastErpData) renderErpEvents(lastErpData);
    };
  }
  const filtered = erpFilterState.event === 'all'
    ? events : events.filter(event => event.kind === erpFilterState.event);
  const count = document.querySelector('#erpEventCount');
  if (count) {
    count.textContent = `共 ${events.length} 条`
      + (erpFilterState.event === 'all' ? '' : ` · 当前显示 ${filtered.length} 条`);
  }
  host.innerHTML = filtered.map(event => `<tr>
      <td>${escapeHtml(ctx.name(event.shopId))}</td>
      <td>${escapeHtml(String(event.eventDate).slice(0, 10))}</td>
      <td>${escapeHtml(ERP_EVENT_LABELS[event.kind] || event.kind)}</td>
      <td>${event.title
        ? `<span class="erp-cell-stack"><span>${escapeHtml(event.metricKey || '—')}</span><small>${escapeHtml(event.title)}</small></span>`
        : escapeHtml(event.metricKey || '—')}</td>
      <td>${escapeHtml(event.reasonCode || event.detail || '—')}</td>
      <td>${escapeHtml(event.orderSn || (event.itemId ? `#${event.itemId}` : event.title || '—'))}</td>
      <td>${escapeHtml(event.severity || '—')}</td>
    </tr>`).join('') || '<tr><td class="empty" colspan="7">还没有记下绩效或违规事件。</td></tr>';
}

/**
 * 载入 TikTok **已接入**的店铺列表，并填进五个页签各自的店铺下拉框。
 *
 * ★ 五个 TikTok 页签都要这份列表 ——
 *   之前只有「经营数据」会调它，「店铺诊断」「广告诊断」这些页签
 *   从来不去读列表，下拉框一直停在初始文案「尚未接入店铺」，
 *   看着像没接入店铺，其实是压根没去读。
 */
async function loadTikTokShopList({ force = false } = {}) {
  if (!force && state.tiktokShops.length) return state.tiktokShops;
  const list = await json('/api/shopee-analytics/tiktok/shops');
  const shops = list.shops || [];
  state.tiktokShops = shops;

  // 记住上次看的店铺；没有就取第一家。
  const previous = state.tiktokShopId;
  const selected = shops.find(shop => String(shop.shopId) === String(previous)) || shops[0];
  state.tiktokShopId = selected ? selected.shopId : null;

  const shopOptions = shops.map(shop => {
    // ★ 不再拼 regionGroup（ROW）—— 国家与店铺类型交给小字标记。
    const tagsApi = window.ShopTags;
    const selectedAttr = String(shop.shopId) === String(state.tiktokShopId) ? ' selected' : '';
    // ★ 标出平台 —— 跟顶部的「店铺」框保持一致的说法。
    return `<option value="${escapeHtml(shop.shopId)}"${selectedAttr}${tagsApi ? tagsApi.dataAttrs(shop) : ''}>[TikTok] Shop ${escapeHtml(shop.shopId)}</option>`;
  }).join('');
  for (const id of TIKTOK_SHOP_PICKERS) {
    const picker = document.querySelector('#' + id);
    if (picker) picker.innerHTML = shopOptions || '<option value="">尚未接入店铺</option>';
  }
  // 顶部那个「店铺」框在 TikTok 页签里也跟着换 —— 它默认装的是 Shopee 店铺。
  renderShopOptions();
  return shops;
}

/**
 * 加载 TikTok 经营数据。
 *
 * 与 Shopee 侧不同：TikTok 的店铺是**另一批店铺**，有自己的 ID 体系
 * （字符串，不是数字），所以不能复用顶部的店铺下拉框。
 * 这里先取 TikTok 已接入的店铺列表，再取选中店铺的数据。
 */
async function loadTikTokData() {
  const shopsHost = document.querySelector('#tiktokSummary');
  const shops = await loadTikTokShopList();

  if (!shops.length) {
    // 一家店都没接入 —— 页面要说清原因和下一步，而不是给一张空表。
    const notice = document.querySelector('#tiktokNotice');
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有接入任何 TikTok 店铺。</strong>'
        + '<span>请先在「平台接入」里完成 TikTok Shop 授权，再回到这里查看数据。</span></div>';
      notice.classList.remove('hidden');
    }
    if (shopsHost) {
      shopsHost.innerHTML = '';
      shopsHost.classList.add('hidden');
    }
    ['tiktokDailyBody', 'tiktokProductBody', 'tiktokOrderBody'].forEach(id => {
      const body = document.querySelector(`#${id}`);
      if (body) body.innerHTML = '<tr><td class="empty">尚未接入 TikTok 店铺。</td></tr>';
    });
    const liveBody = document.querySelector('#tiktokLiveBody');
    if (liveBody) liveBody.innerHTML = '<tr><td class="empty">尚未接入 TikTok 店铺。</td></tr>';
    return;
  }

  const filters = currentFilters();
  const params = new URLSearchParams();
  if (filters.startDate) params.set('start_date', filters.startDate);
  if (filters.endDate) params.set('end_date', filters.endDate);

  const [overview, products, orders, live] = await Promise.all([
    json(`/api/shopee-analytics/tiktok/shops/${encodeURIComponent(selected.shopId)}/overview?${params}`),
    json(`/api/shopee-analytics/tiktok/shops/${encodeURIComponent(selected.shopId)}/products?${params}`),
    json(`/api/shopee-analytics/tiktok/shops/${encodeURIComponent(selected.shopId)}/orders?${params}`),
    json(`/api/shopee-analytics/tiktok/shops/${encodeURIComponent(selected.shopId)}/live?${params}`),
  ]);

  window.TikTokUI?.render({
    ...overview,
    products: products.products || [],
    orders: orders.orders || [],
  });
  window.TikTokUI?.renderLive(live);
}

/**
 * 加载 TikTok 商品基础信息（商品库当前快照）。
 *
 * 与经营数据页里的「TikTok 商品」表格不是一回事：那张表是区间内的成交排行，
 * 这张是商品档案 —— 名称、状态、价格区间、SKU 与库存快照，与日期无关。
 * 一次取全（limit=500），页内筛选不再请求后端。
 */
async function loadTikTokProductCatalog() {
  const notice = document.querySelector('#tiktokProductsNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  try {
    const data = await json(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/products/catalog?limit=500`,
    );
    window.TikTokUI?.renderProductCatalog(data);
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>读取商品基础信息失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  }
}

/**
 * 加载 TikTok 广告数据。
 *
 * 广告数据与经营数据分开取 —— 它们的口径不同，混在一个请求里
 * 容易让人把平台归因的 GMV 与纯付费的花费当成一组数看。
 */
async function loadTikTokAds() {
  const notice = document.querySelector('#tiktokAdsNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    params.set('shop_id', String(state.tiktokShopId));
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const data = await json(`/api/shopee-analytics/tiktok/marketing/daily?${params}`);
    window.TikTokUI?.renderAds(data);
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>读取广告数据失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  }
}

/**
 * 手动触发广告数据同步。
 *
 * 只有 super admin 能跑 —— 它会用应用的广告账户凭据去拉平台数据。
 */
async function syncTikTokAds() {
  const button = document.querySelector('#tiktokAdsSyncBtn');
  const notice = document.querySelector('#tiktokAdsNotice');
  if (button) {
    button.disabled = true;
    button.textContent = '同步中…';
  }
  try {
    const filters = currentFilters();
    const body = {};
    if (filters.startDate) body.start_date = filters.startDate;
    if (filters.endDate) body.end_date = filters.endDate;
    const result = await fetch('/api/shopee-analytics/tiktok/marketing/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = await result.json().catch(() => ({}));
    if (!result.ok) {
      throw new Error(payload.message || `同步失败（HTTP ${result.status}）`);
    }
    if (notice) {
      const failed = payload.failedCount || 0;
      notice.innerHTML = failed
        ? `<div class="tiktok-notice warn"><strong>同步完成，但有 ${failed} 个广告主失败。</strong>`
          + `<span>成功写入 ${payload.written || 0} 行。失败原因见同步结果。</span></div>`
        : `<div class="tiktok-notice"><strong>同步完成。</strong>`
          + `<span>成功写入 ${payload.written || 0} 行，广告主 ${payload.advertiserCount || 0} 个。</span></div>`;
      notice.classList.remove('hidden');
    }
    await loadTikTokAds();
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>广告同步失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = '同步广告数据';
    }
  }
}


/**
 * 加载 TikTok 店铺诊断（独立页签）。
 *
 * 与经营数据页签里的诊断是同一套结论，只是换了个位置显示 ——
 * 经营数据页签看的是数，诊断页签看的是结论。
 */
async function loadTikTokStoreDiagnosis() {
  const button = document.querySelector('#tiktokStoreDiagnosisBtn');
  const notice = document.querySelector('#tiktokStoreNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = '诊断中…';
  }
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const diagnosis = await json(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/diagnosis?${params}`,
    );
    window.TikTokUI?.renderDiagnosis(diagnosis, {
      prefix: {
        notice: 'tiktokStoreNotice',
        signals: 'tiktokStoreSignals',
        unavailable: 'tiktokStoreUnavailable',
      },
    });
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>诊断失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = '运行诊断';
    }
  }
}

/**
 * 加载 TikTok 广告诊断。
 */
async function loadTikTokAdsDiagnosis() {
  const button = document.querySelector('#tiktokAdsDiagnosisBtn');
  const notice = document.querySelector('#tiktokAdsDiagnosisNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = '诊断中…';
  }
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const diagnosis = await json(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/ads-diagnosis?${params}`,
    );
    window.TikTokUI?.renderAdsDiagnosis(diagnosis);
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>广告诊断失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = '运行诊断';
    }
  }
}

/**
 * 读取 TikTok 店铺健康（SPS）。
 *
 * 健康数据是平台的实时评估，所以进页签就拉一次，不做缓存。
 */
async function loadTikTokHealth() {
  const notice = document.querySelector('#tiktokHealthNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  try {
    const health = await json(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/health`,
    );
    window.TikTokUI?.renderHealth(health);
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>读取店铺健康失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  }
}

/**
 * 加载 TikTok 达人概览。
 */
async function loadTikTokCreators() {
  const notice = document.querySelector('#tiktokCreatorsNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const data = await json(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/creators?${params}`,
    );
    window.TikTokUI?.renderCreators(data);
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>读取达人数据失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  }
}

/**
 * TikTok 订单页的筛选状态。
 *
 * ★ 订单页用自己的一套筛选条件，不跟全局日期栏联动 ——
 *   订单是明细，区间一长就几万行；全局日期栏是给看板用的，
 *   两边绑在一起会让「看板的 7 天」变成「订单的 7 天」，
 *   看板那边还以为自己筛的是 30 天。
 */
const tiktokOrdersState = {
  page: 1,
  pageSize: 50,
  statuses: [],
  canSync: false,
  lastPage: 1,
};

/** 订单页默认区间：近 30 天。 */
function tiktokOrdersDefaultRange() {
  const end = new Date();
  const start = new Date(Date.now() - 29 * 86400000);
  const iso = (date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };
  return { startDate: iso(start), endDate: iso(end) };
}

/**
 * 加载 TikTok 订单列表。
 */
async function loadTikTokOrders() {
  const notice = document.querySelector('#tiktokOrdersNotice');
  const shopId = state.tiktokShopId;
  if (!shopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  const startInput = $('#tiktokOrdersStartDate');
  const endInput = $('#tiktokOrdersEndDate');
  // 首次进来给默认区间（近 30 天）；之后保留用户自己改过的值。
  if (startInput && !startInput.value) {
    const range = tiktokOrdersDefaultRange();
    startInput.value = range.startDate;
    if (endInput && !endInput.value) endInput.value = range.endDate;
    // ★ 默认区间是直接写进输入框的 —— 通知一下日期选择器，让按钮上的文字跟着变，
    //   不然第一次进来按钮还写着「选择日期」。
    window.dispatchEvent(new CustomEvent('shopee-date-range-sync'));
  }
  try {
    const params = new URLSearchParams();
    if (startInput?.value) params.set('start_date', startInput.value);
    if (endInput?.value) params.set('end_date', endInput.value);
    const status = $('#tiktokOrdersStatus')?.value || '';
    if (status) params.set('status', status);
    const search = ($('#tiktokOrdersSearch')?.value || '').trim();
    if (search) params.set('q', search);
    params.set('page', String(tiktokOrdersState.page));
    params.set('page_size', String(tiktokOrdersState.pageSize));

    const data = await json(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(shopId)}/orders/query?${params}`,
    );
    tiktokOrdersState.page = Number(data.page || 1);
    // 后端会回显 page_size；只在它是合法选项时才采纳，避免异常响应改掉用户选择。
    const returnedSize = Number(data.pageSize);
    if (window.PageSize?.isAllowed(returnedSize)) tiktokOrdersState.pageSize = returnedSize;
    tiktokOrdersState.canSync = Boolean(data.canSync);
    // 状态选项来自后端（平台上真实出现过的状态），不写死在前端。
    const statusSelect = $('#tiktokOrdersStatus');
    if (statusSelect) {
      const chosen = statusSelect.value;
      const statuses = Array.isArray(data.statuses) ? data.statuses : [];
      statusSelect.innerHTML = '<option value="">全部</option>'
        + statuses.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('');
      statusSelect.value = statuses.includes(chosen) ? chosen : '';
    }
    // 同步按钮只对超管显示 —— 后端在 canSync 里给了答案。
    const syncBtn = $('#tiktokOrdersSyncBtn');
    if (syncBtn) syncBtn.hidden = !tiktokOrdersState.canSync;
    window.TikTokUI?.renderOrders(data);
    if (notice) {
      notice.innerHTML = '';
      notice.classList.add('hidden');
    }
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>读取订单失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  }
}

/**
 * 手动同步 TikTok 订单（仅超级管理员）。
 */
async function syncTikTokOrders() {
  const button = $('#tiktokOrdersSyncBtn');
  const notice = document.querySelector('#tiktokOrdersNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  const startDate = $('#tiktokOrdersStartDate')?.value || '';
  const endDate = $('#tiktokOrdersEndDate')?.value || '';
  if (button) {
    button.disabled = true;
    button.textContent = '同步中…';
  }
  try {
    const result = await fetch(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/orders/sync`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ start_date: startDate, end_date: endDate }),
      },
    );
    const payload = await result.json().catch(() => ({}));
    if (!result.ok) {
      throw new Error(payload.message || `同步失败（HTTP ${result.status}）`);
    }
    if (notice) {
      const errors = Array.isArray(payload.errors) ? payload.errors : [];
      notice.innerHTML = errors.length
        ? `<div class="tiktok-notice warn"><strong>同步完成，但有 ${errors.length} 项失败。</strong>`
          + `<span>${escapeHtml(errors.map((item) => `${item.step}: ${item.message}`).join('；'))}</span></div>`
        : `<div class="tiktok-notice"><strong>同步完成。</strong>`
          + `<span>写入 ${payload.ordersWritten || 0} 条订单（${payload.startDate || ''} 至 ${payload.endDate || ''}）。</span></div>`;
      notice.classList.remove('hidden');
    }
    await loadTikTokOrders();
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>订单同步失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = '同步订单';
    }
  }
}

/**
 * 同步 TikTok 达人数据。
 */
async function syncTikTokCreators() {
  const button = document.querySelector('#tiktokCreatorsSyncBtn');
  const notice = document.querySelector('#tiktokCreatorsNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = '同步中…';
  }
  try {
    const result = await fetch(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/creators/sync`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    const payload = await result.json().catch(() => ({}));
    if (!result.ok) {
      throw new Error(payload.message || `同步失败（HTTP ${result.status}）`);
    }
    if (notice) {
      const failed = (payload.errors || []).length;
      const detail = (payload.errors || [])
        .slice(0, 2)
        .map(item => item && item.message ? String(item.message) : '')
        .filter(Boolean)
        .join('；');
      notice.innerHTML = failed
        ? `<div class="tiktok-notice warn"><strong>同步完成，但有 ${failed} 项失败。</strong>`
          + `<span>${escapeHtml(detail || `写入 ${payload.written || 0} 行，搜到 ${payload.searched || 0} 个达人。`)}</span></div>`
        : `<div class="tiktok-notice"><strong>同步完成。</strong>`
          + `<span>写入 ${payload.written || 0} 行，搜到 ${payload.searched || 0} 个达人。</span></div>`;
      notice.classList.remove('hidden');
    }
    await loadTikTokCreators();
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>达人同步失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = '同步达人';
    }
  }
}

/**
 * 加载 TikTok 直播与视频成交（店铺表现）。
 */
async function loadTikTokLive() {
  const notice = document.querySelector('#tiktokLiveNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const data = await json(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/live?${params}`,
    );
    window.TikTokUI?.renderLive(data);
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>读取直播数据失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  }
}

/**
 * 手动同步 TikTok 直播与视频成交（仅超级管理员）。
 */
async function syncTikTokLive() {
  const button = document.querySelector('#tiktokLiveSyncBtn');
  const notice = document.querySelector('#tiktokLiveNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  const filters = currentFilters();
  if (button) {
    button.disabled = true;
    button.textContent = '同步中…';
  }
  try {
    const result = await fetch(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/live/sync`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ start_date: filters.startDate || '', end_date: filters.endDate || '' }),
      },
    );
    const payload = await result.json().catch(() => ({}));
    if (!result.ok) {
      throw new Error(payload.message || `同步失败（HTTP ${result.status}）`);
    }
    if (notice) {
      const errors = Array.isArray(payload.errors) ? payload.errors : [];
      notice.innerHTML = errors.length
        ? `<div class="tiktok-notice warn"><strong>同步完成，但有 ${errors.length} 天失败。</strong>`
          + `<span>${escapeHtml(errors.slice(0, 2).map(item => `${item.date || ''} ${item.message || ''}`.trim()).join('；'))}</span></div>`
        : `<div class="tiktok-notice"><strong>同步完成。</strong>`
          + `<span>写入 ${payload.written || 0} 天（${payload.startDate || ''} 至 ${payload.endDate || ''}）。</span></div>`;
      notice.classList.remove('hidden');
    }
    await Promise.all([loadTikTokLive(), loadTikTokCreators()]);
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>直播数据同步失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = '同步直播数据';
    }
  }
}

/**
 * 加载 TikTok 流量漏斗。
 *
 * 流量字段（访客 / 浏览 / 曝光 / 点击 / 订单 / GMV）与直播成交来自同一个
 * 店铺表现快照，读的是 /live 接口，只是换成「指标为行、日期为列」的漏斗看法。
 * 不新增接口、不新增表 —— 这样自动部署的 schema 守卫也不会拦。
 */
async function loadTikTokFunnel() {
  const notice = document.querySelector('#tiktokFunnelNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const data = await json(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/live?${params}`,
    );
    window.TikTokUI?.renderFunnel(data);
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>读取流量漏斗失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  }
}

/**
 * 手动同步 TikTok 流量数据（仅超级管理员）—— 与直播数据共用同一个同步入口。
 */
async function syncTikTokFunnel() {
  const button = document.querySelector('#tiktokFunnelSyncBtn');
  const notice = document.querySelector('#tiktokFunnelNotice');
  if (!state.tiktokShopId) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + '<strong>还没有选中的 TikTok 店铺。</strong><span>先选一家已接入的店铺。</span></div>';
      notice.classList.remove('hidden');
    }
    return;
  }
  const filters = currentFilters();
  if (button) {
    button.disabled = true;
    button.textContent = '同步中…';
  }
  try {
    const result = await fetch(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/live/sync`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ start_date: filters.startDate || '', end_date: filters.endDate || '' }),
      },
    );
    const payload = await result.json().catch(() => ({}));
    if (!result.ok) {
      throw new Error(payload.message || `同步失败（HTTP ${result.status}）`);
    }
    if (notice) {
      const errors = Array.isArray(payload.errors) ? payload.errors : [];
      notice.innerHTML = errors.length
        ? `<div class="tiktok-notice warn"><strong>同步完成，但有 ${errors.length} 天失败。</strong>`
          + `<span>${escapeHtml(errors.slice(0, 2).map(item => `${item.date || ''} ${item.message || ''}`.trim()).join('；'))}</span></div>`
        : `<div class="tiktok-notice"><strong>同步完成。</strong>`
          + `<span>写入 ${payload.written || 0} 天（${payload.startDate || ''} 至 ${payload.endDate || ''}）。</span></div>`;
      notice.classList.remove('hidden');
    }
    await loadTikTokFunnel();
  } catch (error) {
    if (notice) {
      notice.innerHTML = '<div class="tiktok-notice warn">'
        + `<strong>流量数据同步失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
      notice.classList.remove('hidden');
    }
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = '同步流量数据';
    }
  }
}

function loadCampaigns() {
  return loadGmvMaxCampaigns();
}

function switchAdsType(type) {
  if (!['manual', 'auto', 'groups'].includes(type)) return;
  state.adsType = type;
  // ★ 只动带 data-ads-type 的广告类型页签 ——
  //   订单页的「按日 / 按周 / 按月」也共用 .ads-type-tab 样式，
  //   但它们没有 data-ads-type，不能跟着被摘掉 active。
  $$('.ads-type-tab[data-ads-type]').forEach(button =>
    button.classList.toggle('active', button.dataset.adsType === type)
  );
  $('#adsGmsPanel')?.classList.remove('hidden');
  $('#adsGmvMaxPanel')?.classList.add('hidden');
  $('#adsManualPanel').classList.toggle('hidden', type !== 'manual');
  $('#adsAutoPanel').classList.toggle('hidden', type !== 'auto');
  $('#adsGroupImportPanel').classList.toggle('hidden', type !== 'groups');
  loadCurrentView();
}

async function loadShopScopes() {
  const data = await json('/api/shopee-analytics/shop-scopes');
  state.shopScopes = data.shopScopes || [];
}

function adGroupQuery() { const shop = selectedShop(); const filters = currentFilters(); return shop ? new URLSearchParams({ shop_id: shop.shopId, start_date: filters.startDate, end_date: filters.endDate, promotion_type: 'AD_GROUP', data_source: 'MANUAL_IMPORT' }) : null; }
async function loadAdGroups() {
  const query = adGroupQuery(); if (!query) return;
  const data = await json(`/api/shopee-analytics/ad-promotions?${query}`); const rows = data.promotions || [];
  $('#adGroupRows').innerHTML = rows.length ? rows.map(row => `<tr><td>${escapeHtml(String(row.event_date).slice(0, 10))}</td><td>${escapeHtml(row.campaign_name)}</td><td>${escapeHtml(row.campaign_status || '—')}</td><td>${num(row.item_count)}</td><td>${num(row.impressions)}</td><td>${num(row.clicks)}</td><td>${pct(row.ctr)}</td><td>${num(row.orders)}</td><td>${formatMoney(row.gmv, selectedShop().currency)}</td><td>${formatMoney(row.expense, selectedShop().currency)}</td><td>${roas(row.source_roas)}</td><td>${formatMoney(row.direct_gmv, selectedShop().currency)}</td><td>${roas(row.direct_roas)}</td><td><span class="pill neutral">${escapeHtml(row.data_quality_status || 'COMPLETE')}</span></td></tr>`).join('') : '<tr><td colspan="14" class="empty">当前周期暂无广告组数据。</td></tr>';
  $('#adGroupEmptyState').classList.toggle('hidden', Boolean(rows.length));
}
function fileContentType(file) { return file.type || (file.name.toLowerCase().endsWith('.xlsx') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv'); }
async function previewAdGroupFile(file, targetShopId) {
  const query = new URLSearchParams({ filename: file.name, target_shop_id: String(targetShopId), preview_only: 'YES' });
  const response = await fetch(`/api/shopee-analytics/ad-groups/import?${query}`, { method: 'POST', headers: { 'content-type': fileContentType(file) }, body: file });
  const payload = await response.json().catch(() => ({}));
  return { response, payload };
}
function overlapGuard(entries) {
  const ranges = entries.filter(x => x.preview && x.preview.granularity === 'RANGE'); const days = entries.filter(x => x.preview && x.preview.granularity === 'DAY');
  for (const range of ranges) for (const day of days) if (range.shopId === day.shopId && day.preview.periodStart >= range.preview.periodStart && day.preview.periodStart <= range.preview.periodEnd) range.overlap = day.overlap = true;
}
function renderAdGroupBatch() {
  const entries = state.adGroupBatch; overlapGuard(entries);
  $('#adGroupBatchRows').innerHTML = entries.length ? entries.map(entry => { const p = entry.preview || {}; const status = entry.error ? entry.error : entry.done ? '已导入' : entry.overlap ? 'OVERLAPPING_DAY_RANGE' : entry.registered ? (entry.existing ? '已存在 · 将更新' : '✓ Ready') : '需要注册店铺'; return `<div class="ad-group-batch-row"><strong>${escapeHtml(entry.file.name)}</strong><span>${escapeHtml(String(p.sourceShopId || '—'))} · ${escapeHtml(p.sourceShopName || '—')}</span><span>${escapeHtml(p.periodStart || '—')} · ${escapeHtml(p.granularity || '—')}</span><span>${num(p.adGroupCount)} groups · ${num(p.itemRowCount)} products</span><span>${(p.warnings || []).length ? `⚠ ${p.warnings.length} warnings` : '正常'}</span><b>${escapeHtml(status)}</b></div>`; }).join('') : '尚未选择文件。Preview 不会写入数据。';
  const ready = entries.length && entries.every(x => x.preview && !x.error && x.registered && !x.overlap && !x.done);
  $('#adGroupImportBtn').disabled = !ready;
  const unknown = entries.find(x => x.preview && !x.registered); $('#adGroupOnboarding').classList.toggle('hidden', !unknown); if (unknown) $('#adGroupScopeNotice').textContent = `${unknown.preview.sourceShopName || 'Shopee Shop'} · ${unknown.shopId}，未授权 · Manual Import Only`;
}
async function detectExistingAdGroupData(entry) {
  if (!entry.registered || !entry.preview || entry.preview.granularity !== 'DAY') return false;
  const params = new URLSearchParams({ shop_id: entry.shopId, start_date: entry.preview.periodStart, end_date: entry.preview.periodEnd, promotion_type: 'AD_GROUP', data_source: 'MANUAL_IMPORT' });
  const data = await json(`/api/shopee-analytics/ad-promotions?${params}`); return Boolean((data.promotions || []).length);
}
async function previewAdGroupBatch() {
  const files = state.adGroupFiles.length ? state.adGroupFiles : Array.from($('#adGroupFile').files || []); if (!files.length) throw new Error('请选择一个或多个 CSV / XLSX 文件');
  state.adGroupBatch = [];
  for (const file of files) {
    const target = selectedShop() ? selectedShop().shopId : 1; const { response, payload } = await previewAdGroupFile(file, target);
    const shopId = Number(payload.sourceShopId ?? payload.shopId); const scope = state.shopScopes.find(x => x.shopId === shopId); const entry = { file, preview: payload, shopId, registered: Boolean(scope), error: response.ok && payload.shopScope === 'MATCH' ? null : `${payload.error || 'PREVIEW_FAILED'}: ${payload.message || 'shop scope validation failed'}` };
    if (scope && shopId !== target) { const retry = await previewAdGroupFile(file, shopId); entry.preview = retry.payload; entry.error = retry.response.ok && retry.payload.shopScope === 'MATCH' ? null : `${retry.payload.error || 'PREVIEW_FAILED'}: ${retry.payload.message || 'failed'}`; }
    entry.existing = await detectExistingAdGroupData(entry); state.adGroupBatch.push(entry);
  }
  renderAdGroupBatch();
}
async function registerImportOnlyScope() {
  const entry = state.adGroupBatch.find(x => x.preview && !x.registered); if (!entry) return;
  const countryCode = $('#adGroupCountry').value.trim(), brandCode = $('#adGroupBrand').value.trim(); if (!countryCode || !brandCode) throw new Error('国家和品牌为必填项');
  const response = await fetch('/api/shopee-analytics/shop-scopes/import-only', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shopId: entry.shopId, importSourceShopName: entry.preview.sourceShopName, countryCode, brandCode, operatorLabel: $('#adGroupOperatorLabel').value.trim() || null }) });
  const payload = await response.json().catch(() => ({})); if (!response.ok) throw new Error(`${payload.error || 'REQUEST_FAILED'}: ${payload.message || `HTTP ${response.status}`}`);
  await loadShopScopes(); await loadShopDirectory(); entry.registered = true; entry.error = null; const retry = await previewAdGroupFile(entry.file, entry.shopId); entry.preview = retry.payload; renderAdGroupBatch();
}
async function confirmAdGroupBatch({ resume = false } = {}) {
  for (const entry of state.adGroupBatch) { if (entry.done) continue; if (entry.error && !resume) break; if (!entry.registered || entry.overlap) break;
    entry.error = null;
    const query = new URLSearchParams({ filename: entry.file.name, target_shop_id: String(entry.shopId), confirm: 'YES' }); const response = await fetch(`/api/shopee-analytics/ad-groups/import?${query}`, { method: 'POST', headers: { 'content-type': fileContentType(entry.file) }, body: entry.file }); const payload = await response.json().catch(() => ({}));
    if (!response.ok) { entry.error = `${payload.error || 'IMPORT_FAILED'}: ${payload.message || `HTTP ${response.status}`}`; $('#adGroupResumeBtn').classList.remove('hidden'); break; } entry.done = true;
  }
  renderAdGroupBatch(); await loadAdGroups();
}

function productAdDiagnosis(row) {
  const p = row.performance || {};
  if (!p.broadOrders && p.expense > 0) return '有花费无订单';
  if (row.targetRoas && p.broadRoas < row.targetRoas) return '低于Target';
  if (p.broadOrders >= 25) return '订单样本较充分';
  return '继续积累样本';
}

function renderProductAds(data, shop) {
  const type = data.adType;
  const rows = data.campaigns || [];
  const targetId = type === 'manual' ? '#manualAdRows' : '#autoAdRows';
  const countId = type === 'manual' ? '#manualAdCount' : '#autoAdCount';
  $(countId).textContent = `${num(rows.length)} 个`;

  $(targetId).innerHTML = rows.length
    ? rows.map(row => {
        const p = row.performance || {};
        const diagnosis = productAdDiagnosis(row);
        return `<tr data-product-ad-campaign="${row.campaignId}" data-product-ad-type="${type}">
          <td><div class="campaign-name"><strong>#${row.campaignId}</strong><small>${escapeHtml(row.biddingMethod || row.adType || '')}</small></div></td>
          <td><span class="pill neutral" title="${escapeHtml(diagnosis)}">${escapeHtml(row.status || diagnosis)}</span></td>
          <td>${row.campaignBudget == null ? '—' : formatMoney(row.campaignBudget, shop.currency)}</td>
          <td>${num(p.broadOrders)}</td>
          <td>${num(p.directOrders)}</td>
          <td>${roas(p.broadRoas)}</td>
          <td>${roas(p.directRoas)}</td>
          <td>${pct(p.ctr)}</td>
          <td>${pct(p.broadCvr)}</td>
          <td>${formatMoney(p.expense, shop.currency)}</td>
          <td>${row.targetRoas == null ? '—' : roas(row.targetRoas)}</td>
        </tr>`;
      }).join('')
    : `<tr><td colspan="11" class="empty">当前周期没有${type === 'manual' ? '单品广告' : '全店广告'}数据。</td></tr>`;

  $$('[data-product-ad-campaign]').forEach(row => {
    if (row.dataset.productAdType !== type) return;
    row.addEventListener('click', () => loadProductAdDetail(type, Number(row.dataset.productAdCampaign)));
  });
}

async function loadProductAds(type) {
  const shop = selectedShop();
  if (!shop) return;
  const filters = currentFilters();
  const params = new URLSearchParams({
    shop_id: String(shop.shopId),
    start_date: filters.startDate,
    end_date: filters.endDate,
    ad_type: type,
  });
  const data = await json(`/api/shopee-analytics/product-ads?${params}`);
  renderProductAds(data, shop);
}

function renderProductAdDetail(data) {
  const d = data.diagnosis || {};
  const p = d.performance || {};
  const setting = data.latestSetting || {};
  const detailId = data.adType === 'manual' ? '#manualAdDetail' : '#autoAdDetail';
  const itemLabel = data.adType === 'manual' ? '关联商品' : '当前自动选品';

  $(detailId).innerHTML = `
    <div class="product-ad-detail-head">
      <div>
        <div class="section-label">${data.adType === 'manual' ? 'MANUAL PRODUCT AD' : 'AUTO PRODUCT AD'}</div>
        <h3>${escapeHtml(setting.adName || data.campaign.adName || ('Campaign #' + data.campaignId))}</h3>
        <p>${escapeHtml(setting.campaignPlacement || data.campaign.campaignPlacement || 'placement 未返回')} · ${escapeHtml(setting.biddingMethod || data.campaign.biddingMethod || 'bidding 未返回')}</p>
      </div>
      <span class="pill neutral">${escapeHtml(d.primarySignal || '等待数据')}</span>
    </div>
    <div class="product-ad-detail-metrics">
      ${metric('周等效订单', Number(d.weeklyEquivalentOrders || 0).toFixed(1), `门槛 ${num(d.weeklyOrderReference || 25)}`)}
      ${metric(sl('roas'), roas(p.broadRoas), d.targetRoas ? `Target ${roas(d.targetRoas)}` : '无Target')}
      ${metric(sl('ctr'), pct(p.ctr), `${num(p.clicks)} ${sl('clicks')}`)}
      ${metric(sl('conversionRate'), pct(p.broadCvr), `${num(p.broadOrders)} ${sl('conversions')}`)}
      ${metric(sl('expense'), formatMoney(p.expense, selectedShop().currency), `${data.startDate} → ${data.endDate}`)}
      ${metric(itemLabel, num(data.items.length), data.adType === 'auto' ? '仅真实Membership' : '不假设永远只有1个')}
    </div>
    <div class="product-ad-action"><strong>下一步</strong><span>${escapeHtml(d.action || '继续观察。')}</span></div>
  `;

  const items = data.items || [];
  if (data.adType === 'auto') {
    $('#autoAdItems').innerHTML = items.length
      ? `<strong>当前自动选品范围 · ${num(items.length)} 个商品</strong>
         <div class="product-ad-item-list">${items.map(item =>
           `<span><b>${escapeHtml(item.itemName || ('Item #' + item.itemId))}</b><small>${escapeHtml(item.itemSku || String(item.itemId))} · ${escapeHtml(item.autoProductStatus || item.membershipState || 'ACTIVE')}</small></span>`
         ).join('')}</div>
         <div class="product-ad-note">${escapeHtml(data.itemPerformanceNote || '')}</div>`
      : '<div class="empty-inline">当前没有可用的真实 Membership 快照；系统不会用广告表现反推自动选品。</div>';
  }
}

async function loadProductAdDetail(type, campaignId) {
  const shop = selectedShop();
  if (!shop) return;
  const filters = currentFilters();
  const params = new URLSearchParams({
    shop_id: String(shop.shopId),
    start_date: filters.startDate,
    end_date: filters.endDate,
    ad_type: type,
  });
  const data = await json(`/api/shopee-analytics/product-ads/${campaignId}/detail?${params}`);
  renderProductAdDetail(data);
}

function metric(label, value, sub = '', cls = '') {
  return `<div class="metric"><div class="label">${label}</div><div class="value ${cls}">${value}</div><div class="sub">${escapeHtml(sub)}</div></div>`;
}

function miniMetrics(p, currency) {
  return [
    `<div><strong>${num(p.broadOrders)}</strong><span>${sl('conversions')}</span></div>`,
    `<div><strong>${roas(p.broadRoas)}</strong><span>${sl('roas')}</span></div>`,
    `<div><strong>${formatMoney(p.expense, currency)}</strong><span>${sl('expense')}</span></div>`,
  ].join('');
}

function renderAnalysis(data) {
  const shop = selectedShop();
  const d = data.diagnosis;
  const c = d.campaign;

  $('#diagnosisTitle').textContent = `Campaign #${data.campaignId}`;
  $('#diagnosisSubtitle').textContent =
    `${shop.displayName} · ${data.startDate} → ${data.endDate} · ${c.days} 个数据日`;
  $('#diagnosisState').textContent = stateLabel(c.maturityStatus || c.roasState);
  $('#diagnosisState').className = `pill ${stateClass(c.maturityStatus || c.roasState)}`;

  const template = $('#diagnosisTemplate').content.cloneNode(true);
  $('#diagnosisBody').replaceChildren(template);

  $('#campaignMetrics').innerHTML = [
    metric(sl('conversions'), num(c.broadOrders), `周等效 ${Number(c.weeklyEquivalentOrders || 0).toFixed(1)} · ${stateLabel(c.volumeState)}`),
    metric(sl('roas'), roas(c.broadRoas), `Target ${roas(c.targetRoas)}`, c.broadRoas >= c.targetRoas && c.targetRoas ? 'positive' : ''),
    metric(sl('acos'), pct(c.adCostRatio), `硬约束 ≤ ${pct(c.adSpendRatioLimit)} / 对应ROAS ≥ ${roas(c.spendLimitRoas)}`, c.spendLimitState === 'OVER_SPEND_LIMIT' ? 'negative' : 'positive'),
    metric(sl('ctr'), pct(c.ctr), `${num(c.clicks)} ${sl('clicks')} / ${num(c.impressions)} ${sl('impressions')}`),
    metric(sl('conversionRate'), pct(c.broadCvr), `${sl('conversions')} / ${sl('clicks')}`),
    metric(sl('directRoas'), roas(c.directRoas), '用于观察广告商品自身'),
    metric(sl('directConversions'), num(c.directOrders), `${sl('conversions')} ${num(c.broadOrders)}`),
    metric('CPC（系统计算）', formatMoney(c.cpc, shop.currency), c.targetVsRecommended || ''),
    metric('预算利用率', c.budgetUtilization == null ? '—' : pct(c.budgetUtilization), c.dailyBudget ? `日预算 ${formatMoney(c.dailyBudget, shop.currency)} / 日均花费 ${formatMoney(c.avgDailySpend, shop.currency)}` : '未读取日预算'),
  ].join('');

  const maturity = c.maturity || {};
  const maturityEvidence = maturity.evidence || {};
  const maturityDiagnostics = maturity.diagnostics || {};
  const evidenceLabel = (key, label) => {
    const value = maturityEvidence[key];
    const cls = value === true ? 'good' : value === false ? 'bad' : 'neutral';
    const text = value === true ? '已满足' : value === false ? '未满足' : '待更多数据';
    return `<div><span>${escapeHtml(label)}</span><strong class="${cls}">${text}</strong></div>`;
  };
  $('#maturityBox').innerHTML = `
    <div class="section-label">MATURITY · 成熟度判断</div>
    <div class="quality-summary">
      <div><span>当前阶段</span><strong>${escapeHtml(stateLabel(c.maturityStatus || 'UNKNOWN'))}</strong></div>
      <div><span>Confidence</span><strong>${escapeHtml(maturity.confidence || '—')}</strong></div>
      <div><span>稳定证据</span><strong>${num(maturity.evidencePassed)} / ${num(maturity.evidenceEvaluated)}</strong></div>
      <div><span>SKU花费日均变动</span><strong>${maturityDiagnostics.allocationMeanAbsDelta == null ? '—' : pct(maturityDiagnostics.allocationMeanAbsDelta)}</strong></div>
    </div>
    <div class="quality-summary maturity-evidence">
      ${evidenceLabel('sample', '直接转化样本')}
      ${evidenceLabel('allocation', 'SKU花费分配')}
      ${evidenceLabel('orderSource', '订单来源持续性')}
      ${evidenceLabel('cvr', 'CVR稳定性')}
      ${evidenceLabel('roas', 'ROAS稳定性')}
      ${evidenceLabel('scale', '扩量承接')}
    </div>
    <div class="quality-ok">7天仅为最低观察窗口；25 Direct Orders 为内部成熟度参考，不是 Shopee 官方“学习完成”规则。</div>
  `;

  const explanation = maturity.explanation || {};
  const leader = maturityDiagnostics.leader || {};
  const scale = maturityDiagnostics.scale || {};
  $('#maturityBox').innerHTML += `
    <div class="maturity-explanation">
      <strong>${escapeHtml(explanation.headline || '')}</strong>
      <div class="maturity-columns">
        <div><span>当前卡点</span>${(explanation.blockers || []).length
          ? (explanation.blockers || []).map(x => `<p>• ${escapeHtml(x)}</p>`).join('')
          : '<p>• 暂无主要稳定性卡点</p>'}</div>
        <div><span>已形成证据</span>${(explanation.positives || []).length
          ? (explanation.positives || []).map(x => `<p>• ${escapeHtml(x)}</p>`).join('')
          : '<p>• 继续累计数据</p>'}</div>
      </div>
      <div class="quality-summary">
        <div><span>连续主力 SKU</span><strong>${leader.leaderItemId ? '#' + escapeHtml(leader.leaderItemId) : '—'}</strong></div>
        <div><span>主力连续率</span><strong>${leader.continuity == null ? '—' : pct(leader.continuity)}</strong></div>
        <div><span>扩量 CVR 保持</span><strong>${scale.cvrRetention == null ? '—' : pct(scale.cvrRetention)}</strong></div>
        <div><span>扩量 ROAS 保持</span><strong>${scale.roasRetention == null ? '—' : pct(scale.roasRetention)}</strong></div>
      </div>
    </div>
  `;

  const quality = data.dataQuality || {};
  const qualityWarnings = quality.warnings || [];
  $('#dataQualityBox').innerHTML = `
    <div class="quality-summary">
      <div><span>商品层花费覆盖</span><strong>${quality.spendCoverage == null ? '—' : pct(quality.spendCoverage)}</strong></div>
      <div><span>成员 Performance 覆盖</span><strong>${quality.itemCoverage == null ? '—' : pct(quality.itemCoverage)}</strong></div>
      <div><span>广告组成员</span><strong>${num(quality.membershipCount)}</strong></div>
      <div><span>有表现商品</span><strong>${num(quality.performanceItemCount)}</strong></div>
    </div>
    ${qualityWarnings.length
      ? `<div class="quality-warnings">${qualityWarnings.map(warning => `<div>⚠ ${escapeHtml(warning.message)}</div>`).join('')}</div>`
      : '<div class="quality-ok">数据覆盖未发现明显异常。</div>'}
  `;

  $('#actionList').innerHTML = (d.actions || []).length
    ? d.actions.map(action => `<div class="action-card">
        <div class="action-code">${escapeHtml(action.code)}</div>
        <strong>${escapeHtml(action.title)}</strong>
        <p>${escapeHtml(action.reason || '')}</p>
        <div class="action-do">${escapeHtml(action.action || '')}</div>
      </div>`).join('')
    : '<div class="empty-inline">当前没有结构性动作，继续观察完整周期。</div>';

  const operationGuard = d.operationGuard || {};
  const operationGuardHtml = operationGuard.blocked
    ? `<div class="quality-warnings"><div>⚠ 操作观察期：${escapeHtml(operationGuard.reason || '')}</div></div>`
    : '<div class="quality-ok">最近结构性操作未触发冷却阻断。</div>';

  $('#actionGateList').innerHTML = operationGuardHtml + ((d.actionGates || []).length
    ? `<div class="section-label">STRUCTURAL ACTION GATES · 结构性动作前置条件</div>` +
      d.actionGates.map(gate => `<div class="action-card ${gate.allowed ? 'gate-allowed' : 'gate-blocked'}">
        <div class="action-code">${escapeHtml(gate.code)}</div>
        <strong>${escapeHtml(gate.title)} · ${gate.allowed ? '允许受控验证' : '当前阻断'}</strong>
        <p>${escapeHtml(gate.reason || '')}</p>
      </div>`).join('')
    : '');

  $('#ordinaryMetrics').innerHTML = miniMetrics(data.baseline.ordinary || {}, shop.currency);
  $('#eventMetrics').innerHTML = miniMetrics(data.baseline.event || {}, shop.currency);

  const items = d.items || [];
  $('#itemRows').innerHTML = items.length ? items.map(item => {
    const rec = item.recommendedRoi && item.recommendedRoi.exact
      ? roas(item.recommendedRoi.exact.value)
      : '—';
    return `<tr data-item="${item.itemId}">
      <td><div class="item-name"><strong>${escapeHtml(item.itemSku || ('#' + item.itemId))}</strong><small>${escapeHtml(item.itemName || '')}</small></div></td>
      <td title="${escapeHtml(item.action && item.action.action || '')}"><span class="state ${itemStateClass(item.state)}">${escapeHtml(stateLabel(item.state))}</span></td>
      <td title="Signal 与 Confidence 分开；高ROAS小样本不会自动成为主力">${escapeHtml(item.signalConfidence && item.signalConfidence.confidence || '—')}</td>
      <td title="内部分析模型，不是 Shopee 官方字段"><span class="state">${escapeHtml(item.trafficStage || '—')}</span></td>
      <td title="${escapeHtml(item.scaleEligibility && item.scaleEligibility.reason || '')}">${item.scaleEligibility && item.scaleEligibility.eligible ? '可受控验证' : '暂不放大'}</td>
      <td>${num(item.directOrders)}</td>
      <td>${roas(item.directRoas)}</td>
      <td title="商品自身保本ROAS；0表示尚未配置">${item.itemBreakEvenRoas ? roas(item.itemBreakEvenRoas) : '未配置'}</td>
      <td title="max(商品保本ROAS, 店铺广告花费占比约束对应ROAS)">${roas(item.viabilityRoas)}</td>
      <td>${roas(item.broadRoas)}</td>
      <td>${pct(item.spendShare)}</td>
      <td>${pct(item.directGmvShare)}</td>
      <td>${pct(item.ctr)}</td>
      <td>${pct(item.directCvr)}</td>
      <td>${item.productCard ? pct(item.productCard.conversionRate) : '—'}</td>
      <td>${item.productCard ? pct(item.productCard.addToCartRate) : '—'}</td>
      <td>${rec}</td>
    </tr>`;
  }).join('') : '<tr><td colspan="17" class="empty">没有商品层数据。</td></tr>';

  $('#diagnosisNotes').innerHTML =
    (d.notes || []).map(note => `<div>• ${escapeHtml(note)}</div>`).join('');

  $$('[data-item]').forEach(row => {
    row.addEventListener('click', event => {
      event.stopPropagation();
      loadItemTimeline(Number(row.dataset.item), row);
    });
  });
}

function timelineDetail(event) {
  const d = event.detail || {};
  const shop = selectedShop();

  if (event.type === 'VOUCHER_START') {
    return [
      d.percentage == null ? null : `折扣 ${(Number(d.percentage) <= 1 ? Number(d.percentage) * 100 : Number(d.percentage)).toFixed(1)}%`,
      d.discountAmount == null ? null : `固定减免 ${formatMoney(d.discountAmount, shop && shop.currency)}`,
      d.minBasketPrice == null ? null : `门槛 ${formatMoney(d.minBasketPrice, shop && shop.currency)}`,
    ].filter(Boolean).join(' · ');
  }
  if (event.type === 'DISCOUNT_START') {
    return [
      d.originalPrice == null ? null : `原价 ${formatMoney(d.originalPrice, shop && shop.currency)}`,
      d.promotionPrice == null ? null : `活动价 ${formatMoney(d.promotionPrice, shop && shop.currency)}`,
      d.modelId ? `Model #${d.modelId}` : null,
    ].filter(Boolean).join(' · ');
  }
  if (event.type === 'RETURN') {
    return [
      d.status || null,
      d.quantity == null ? null : `${d.quantity} 件`,
      d.refundAmount == null ? null : `退款 ${formatMoney(d.refundAmount, d.currency || (shop && shop.currency))}`,
    ].filter(Boolean).join(' · ');
  }
  if (event.type === 'RECOMMENDED_ROAS') {
    return `预估范围 ${roas(d.lower)} / ${roas(d.exact)} / ${roas(d.upper)}`;
  }
  if (event.type === 'PRICE_CHANGE') {
    const before = d.before || {};
    const after = d.after || {};
    return [
      after.modelSku || after.modelName || (after.modelId ? `Model #${after.modelId}` : null),
      before.currentPrice == null || after.currentPrice == null
        ? null
        : `${formatMoney(before.currentPrice, shop && shop.currency)} → ${formatMoney(after.currentPrice, shop && shop.currency)}`,
      before.originalPrice == null || after.originalPrice == null ||
        Number(before.originalPrice) === Number(after.originalPrice)
        ? null
        : `原价 ${formatMoney(before.originalPrice, shop && shop.currency)} → ${formatMoney(after.originalPrice, shop && shop.currency)}`,
    ].filter(Boolean).join(' · ');
  }
  if (event.type === 'CAMPAIGN_SETTING_CHANGE') {
    const before = d.before || {};
    const after = d.after || {};
    const changes = [];
    if (String(before.targetRoas ?? '') !== String(after.targetRoas ?? '')) {
      changes.push(`Target ROAS ${roas(before.targetRoas)} → ${roas(after.targetRoas)}`);
    }
    if (String(before.campaignBudget ?? '') !== String(after.campaignBudget ?? '')) {
      changes.push(`预算 ${formatMoney(before.campaignBudget, shop && shop.currency)} → ${formatMoney(after.campaignBudget, shop && shop.currency)}`);
    }
    if (String(before.status ?? '') !== String(after.status ?? '')) {
      changes.push(`状态 ${before.status || '—'} → ${after.status || '—'}`);
    }
    if (String(before.biddingMethod ?? '') !== String(after.biddingMethod ?? '')) {
      changes.push(`出价方式 ${before.biddingMethod || '—'} → ${after.biddingMethod || '—'}`);
    }
    return changes.join(' · ');
  }
  if (event.type === 'VOUCHER_CHANGE') {
    const before = d.before || {};
    const after = d.after || {};
    const changes = [];
    if (String(before.percentage ?? '') !== String(after.percentage ?? '')) {
      changes.push(`折扣 ${before.percentage ?? '—'} → ${after.percentage ?? '—'}`);
    }
    if (String(before.discountAmount ?? '') !== String(after.discountAmount ?? '')) {
      changes.push(`固定减免 ${formatMoney(before.discountAmount, shop && shop.currency)} → ${formatMoney(after.discountAmount, shop && shop.currency)}`);
    }
    if (String(before.minBasketPrice ?? '') !== String(after.minBasketPrice ?? '')) {
      changes.push(`门槛 ${formatMoney(before.minBasketPrice, shop && shop.currency)} → ${formatMoney(after.minBasketPrice, shop && shop.currency)}`);
    }
    if (JSON.stringify(before.itemIds || []) !== JSON.stringify(after.itemIds || [])) {
      changes.push('适用商品变化');
    }
    return changes.join(' · ') || 'Voucher配置变化';
  }
  if (event.type === 'DISCOUNT_CHANGE') {
    const beforeRows = Array.isArray(d.before && d.before.itemRows) ? d.before.itemRows : [];
    const afterRows = Array.isArray(d.after && d.after.itemRows) ? d.after.itemRows : [];
    const beforePrice = beforeRows[0] && beforeRows[0].promotionPrice;
    const afterPrice = afterRows[0] && afterRows[0].promotionPrice;
    const parts = [];
    if (beforePrice != null || afterPrice != null) {
      parts.push(`活动价 ${formatMoney(beforePrice, shop && shop.currency)} → ${formatMoney(afterPrice, shop && shop.currency)}`);
    }
    if (String(d.before && d.before.endTime || '') !== String(d.after && d.after.endTime || '')) {
      parts.push('活动结束时间变化');
    }
    return parts.join(' · ') || 'Discount配置变化';
  }
  if (event.type === 'SKU_ADDED_TO_CAMPAIGN') return '加入广告组';
  if (event.type === 'SKU_REMOVED_FROM_CAMPAIGN') return '移出广告组';
  return d.after ? JSON.stringify(d.after) : '';
}

async function loadItemTimeline(itemId, rowEl) {
  const shop = selectedShop();
  if (!shop) return;

  $$('[data-item]').forEach(row => row.classList.toggle('selected', row === rowEl));
  $('#timelineTitle').textContent = `SKU 时间线 · #${itemId}`;
  $('#timeline').innerHTML = '<div class="empty-inline">读取中…</div>';

  try {
    const filters = currentFilters();
    const params = new URLSearchParams({
      shop_id: String(shop.shopId),
      start_date: filters.startDate,
      end_date: filters.endDate,
    });
    const data = await json(`/api/shopee-analytics/items/${itemId}/timeline?${params}`);
    const events = data.events || [];
    $('#timeline').innerHTML = events.length ? events.map(event => `
      <div class="timeline-event">
        <div class="timeline-dot"></div>
        <div class="timeline-main">
          <div class="timeline-meta"><span>${escapeHtml(String(event.at).slice(0, 16).replace('T', ' '))}</span><b>${escapeHtml(event.type)}</b></div>
          <strong>${escapeHtml(event.title || event.type)}</strong>
          <p>${escapeHtml(timelineDetail(event))}</p>
        </div>
      </div>`).join('') : '<div class="empty-inline">这个周期没有已记录的运营事件。</div>';
  } catch (error) {
    $('#timeline').innerHTML = `<div class="empty-inline">${escapeHtml(error.message)}</div>`;
  }
}

async function loadAnalysis(campaignId) {
  const shop = selectedShop();
  if (!shop) return;

  state.selectedCampaignId = campaignId;
  $$('[data-campaign]').forEach(row => {
    row.classList.toggle('selected', Number(row.dataset.campaign) === campaignId);
  });
  $('#diagnosisState').textContent = '读取中';
  $('#diagnosisState').className = 'pill neutral';

  try {
    const filters = currentFilters();
    const params = new URLSearchParams({
      shop_id: String(shop.shopId),
      start_date: filters.startDate,
      end_date: filters.endDate,
    });
    const data = await json(`/api/shopee-analytics/campaigns/${campaignId}/analysis?${params}`);
    renderAnalysis(data);
  } catch (error) {
    $('#diagnosisBody').innerHTML =
      `<div class="empty-state"><strong>读取失败</strong><span>${escapeHtml(error.message)}</span></div>`;
    $('#diagnosisState').textContent = '错误';
    $('#diagnosisState').className = 'pill bad';
  }
}

function renderStatusPortfolio(data) {
  const statuses = data.statuses || [];
  const warningTotal = statuses.reduce(
    (sum, status) => sum + Number(status.warningCount || 0),
    0,
  );

  $('#statusPortfolioSummary').innerHTML = [
    portfolioKpi('店铺数', num(data.shopCount)),
    portfolioKpi('正常店铺', num(data.okShopCount)),
    portfolioKpi('异常店铺', num(data.errorShopCount)),
    portfolioKpi('提醒数量', num(warningTotal)),
    portfolioKpi('覆盖国家', num(new Set(statuses.map(row => row.shop.countryCode)).size)),
    portfolioKpi(
      '最近NAS备份',
      data.backup && data.backup.ok ? formatDateTime(data.backup.nasCopiedAt || data.backup.completedAt) : '未确认',
      data.backup && data.backup.restoreVerifiedAt
        ? `恢复验证 ${formatDateTime(data.backup.restoreVerifiedAt)}`
        : '恢复验证尚未记录',
    ),
  ].join('');
  $('#statusPortfolioSummary').classList.remove('hidden');

  // ★ 一行一家店，说清楚它是谁、数据从哪来、授权建起来没有，
  //   以及要补数据时按哪个键。
  $('#statusPortfolioRows').innerHTML = statuses.length
    ? statuses.map(row => {
      const shop = row.shop || {};
      const shopId = shop.shopId;
      const name = shop.operatorLabel || shop.displayName || shopId;
      const manual = shop.dataSourceCapability === 'MANUAL_IMPORT';
      const type = manual ? '只能手工导入' : 'API + 手工导入';
      const authorized = shop.oauthAuthorized !== false;
      return `<tr data-status-shop="${escapeHtml(shopId)}">
        <td>${escapeHtml(countryLabel(shop.countryCode, shop.countryName))}</td>
        <td>${escapeHtml(shop.brandName || shop.brandCode || '—')}</td>
        <td><div class="shop-cell"><strong>${escapeHtml(name)}</strong><small>#${escapeHtml(shopId)}</small></div></td>
        <td><span class="bound-tag ${manual ? 'manual' : 'api'}">${escapeHtml(type)}</span></td>
        <td><span class="bound-tag ${authorized ? 'api' : 'manual'}">${escapeHtml(authorized ? '已授权' : '未授权')}</span>${
          authorized ? '' : `<button type="button" class="ghost status-authorize" data-authorize-shop="${escapeHtml(shopId)}">去授权</button>`
        }</td>
        <td class="status-actions">
          <button type="button" class="ghost status-import" data-import-shop="${escapeHtml(shopId)}" data-import-shop-name="${escapeHtml(name)}">数据导入</button>
        </td>
      </tr>`;
    }).join('')
    : '<tr><td colspan="6" class="empty">当前筛选没有店铺。</td></tr>';

  $$('[data-status-shop]').forEach(row => {
    row.addEventListener('click', event => {
      // 「去授权」这一下不是下钻，是去把授权补上 —— 别让它顺带改了筛选。
      if (event.target.closest('[data-authorize-shop]')) return;
      $('#shopSelect').value = row.dataset.statusShop;
      updateSingleShopPrompts();
      loadSystemStatus();
    });
  });
  // 「去授权」：打开平台接入的窗口，并指着那一家 —— 读者不必自己在一张
  // 几十行的表里找是哪几行。
  $$('[data-authorize-shop]').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation();
      const opener = window.ShopeePlatformConnections?.open;
      if (opener) opener(Number(button.dataset.authorizeShop));
    });
  });
  // 「数据导入」：打开导入的窗口，并把这家店预选上。
  // ★ 从这家店的行上点进来，导的就是这家店 —— 不用再在窗口里选一遍。
  $$('[data-import-shop]').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation();
      window.ShopeeAdGroupImport?.openForShop?.(
        Number(button.dataset.importShop),
        button.dataset.importShopName || '',
      );
    });
  });
}

async function loadStatusPortfolio() {
  const filters = currentFilters();
  const params = new URLSearchParams();
  if (filters.country) params.set('country', filters.country);
  if (filters.brand) params.set('brand', filters.brand);

  const button = $('#refreshStatusPortfolioBtn');
  if (button) button.disabled = true;
  try {
    const data = await json(`/api/shopee-analytics/status/portfolio?${params}`);
    renderStatusPortfolio(data);
  } catch (error) {
    // ★ 出错要把话说出来。
    //   原来这里只有 finally —— 异常往外一冒，表格就永远停在
    //   「读取店铺状态中…」，读者看到的是一直读不完，而不是读错了。
    $('#statusPortfolioRows').innerHTML =
      `<tr><td colspan="7" class="empty negative">读取店铺状态失败：${escapeHtml(error.message)}</td></tr>`;
  } finally {
    if (button) button.disabled = false;
  }
}

/**
 * 自动刷新计划：只展示后端下发的配置摘要，不假装知道 worker 此刻是否活着。
 */
function renderScheduleInfo(data) {
  const host = $('#scheduleInfo');
  if (!host) return;
  const text = data && data.schedule && data.schedule.text ? data.schedule.text : '';
  host.textContent = text;
  if (text) host.classList.remove('hidden');
  else host.classList.add('hidden');
}

/**
 * 店铺时区从哪来 —— 档案里填的、按 country_code 推断的，还是连国家都没
 * 有只能 UTC 兜底。只展示后端下发的事实，不在这里猜时区。
 */
function renderTimezoneInfo(data) {
  const host = $('#timezoneInfo');
  if (!host) return;
  const tz = data && data.timezone ? data.timezone : null;
  if (!tz || !tz.value) {
    host.textContent = '';
    host.classList.add('hidden');
    host.classList.remove('is-warning');
    return;
  }
  let sourceText;
  if (tz.source === 'country_code') {
    sourceText = `按 country_code 推断（${tz.countryCode || '—'}）`;
  } else if (tz.source === 'profile') {
    sourceText = '店铺档案已配置';
  } else {
    sourceText = 'country_code 缺失，按 UTC 兜底（可能与当地日历差一天）';
  }
  const region = tz.marketplaceRegion ? ` · 档案标注 ${tz.marketplaceRegion}` : '';
  host.textContent = `店铺时区 · ${tz.value} · ${sourceText}${region}`;
  host.classList.toggle('is-warning', tz.source === 'unresolved');
  host.classList.remove('hidden');
}

function renderSystemStatus(data) {
  const shop = selectedShop();
  const sources = data.sources || [];
  const tokens = data.tokens || [];
  const tokenByRole = new Map(tokens.map(token => [token.appRole, token]));
  const warnings = data.warnings || [];

  $('#statusTitle').textContent = `数据状态 · ${shop ? shop.displayName : ''}`;
  $('#statusSubtitle').textContent = data.ok
    ? '同步链路无严重错误；仍请关注单个数据源的新鲜度。'
    : '发现需要处理的数据连接问题，诊断结论可能不完整。';

  renderScheduleInfo(data);
  renderTimezoneInfo(data);

  $('#sourceStatusGrid').innerHTML = sources.map(source => {
    const cls = freshnessClass(source.lastSyncedAt);
    return `<div class="source-card ${cls}">
      <div class="source-card-top">
        <strong>${escapeHtml(source.source)}</strong>
        <span class="source-state ${cls}">${freshnessLabel(source.lastSyncedAt)}</span>
      </div>
      <div class="source-date">最新数据：${escapeHtml(source.latestDataDate || '—')}</div>
      <div class="source-sync">同步：${escapeHtml(formatDateTime(source.lastSyncedAt))}</div>
    </div>`;
  }).join('');

  // ★ 令牌卡片只列**后台真实存在的应用**。
  //   以前这里写着 STORE_OPS —— 而 Shopee 后台里根本没有这个应用：
  //   没有 partner、没有令牌、不在 ROLE_TO_BACKEND 里。
  //   于是页面上永远挂着一张「STORE_OPS Token 未配置」的卡片，
  //   读者以为要去配置点什么，其实那个角色压根不存在。
  //   促销（优惠券 / 折扣）现在走 ERP 应用（后台 ERP System，2045604），
  //   它的令牌状态由下面这张 ERP Token 卡片如实呈现。
  const requiredRoles = ['ADS', 'ERP', 'BRAND_PORTAL'];
  $('#sourceStatusGrid').insertAdjacentHTML('beforeend', backupStatusCard(data.backup));

  $('#sourceStatusGrid').insertAdjacentHTML('beforeend', requiredRoles.map(role => {
    const token = tokenByRole.get(role);
    const expires = token && token.expiresAt ? new Date(token.expiresAt) : null;
    const remainingHours = expires && !Number.isNaN(expires.getTime())
      ? (expires.getTime() - Date.now()) / 3600000
      : null;

    let cls = 'fresh';
    let label = '正常';
    if (!token) { cls = 'missing'; label = '未配置'; }
    else if (token.refreshError) { cls = 'stale'; label = '刷新失败'; }
    else if (remainingHours !== null && remainingHours <= 0) { cls = 'aging'; label = '待自动刷新'; }

    return `<div class="source-card token-card ${cls}">
      <div class="source-card-top">
        <strong>${role} Token</strong>
        <span class="source-state ${cls}">${label}</span>
      </div>
      <div class="source-date">过期：${escapeHtml(token ? formatDateTime(token.expiresAt) : '—')}</div>
      <div class="source-sync">上次刷新：${escapeHtml(token ? formatDateTime(token.lastRefreshAt) : '—')}</div>
    </div>`;
  }).join(''));

  const history = data.historyCoverage;
  const historyGrid = $('#historyCoverageGrid');
  const historyRange = $('#historyCoverageRange');
  const historyNote = $('#historyCoverageNote');

  if (history) {
    historyRange.textContent = `${history.startDate} → ${history.endDate}`;
    historyRange.className = 'pill neutral';
    historyGrid.innerHTML = [
      ['GMS日覆盖', history.gmsCampaignDayCoverage == null ? '—' : pct(history.gmsCampaignDayCoverage),
        history.campaignCount ? `${num(history.campaignDayRows)} / ${num(history.expectedGmsCampaignDayRows)} campaign-days` : '暂无已识别GMS Campaign'],
      ['Shop BI日覆盖', pct(history.shopBiDayCoverage),
        `${num(history.shopBiDays)} / ${num(history.expectedDays)} days`],
      ['订单记录', num(history.orders), '事件型数据，不计算每日覆盖率'],
      ['退货/退款记录', num(history.returns), '事件型数据，不计算每日覆盖率'],
      ['商品主数据', num(history.products), '当前商品 / Model 状态'],
      ['Voucher / Discount', `${num(history.vouchers)} / ${num(history.discounts)}`, '平台仍可返回的活动记录'],
      ['Product Card', num(history.productCardPeriodRows), '与完整历史区间精确匹配的导入行'],
      ['Membership快照日', num(history.membershipSnapshotDays), '只信任真实成员快照，不由广告表现反推'],
    ].map(([label,value,sub]) => `
      <div class="history-card">
        <span>${escapeHtml(label)}</span>
        <strong>${escapeHtml(value)}</strong>
        <small>${escapeHtml(sub)}</small>
      </div>`).join('');

    const notes = [
      ...(history.limitations || []),
      history.backfillErrorCount
        ? `有 ${history.backfillErrorCount} 个历史回填状态仍记录错误。`
        : null,
    ].filter(Boolean);
    historyNote.innerHTML = notes.map(note => `<div>• ${escapeHtml(note)}</div>`).join('');
    historyNote.classList.toggle('hidden', notes.length === 0);
  } else {
    historyRange.textContent = '未配置起始日期';
    historyRange.className = 'pill warn';
    historyGrid.innerHTML =
      '<div class="empty-inline">这个店铺还没有 analyticsStartDate，暂时无法判断历史数据完整度。</div>';
    historyNote.innerHTML = '';
    historyNote.classList.add('hidden');
  }

  const warningBox = $('#systemWarnings');
  if (warnings.length) {
    warningBox.innerHTML = warnings.map(warning => `
      <div class="warning-row ${warning.severity || 'warning'}">
        <span>${escapeHtml(warning.code)}</span>
        <strong>${escapeHtml(warning.message)}</strong>
      </div>`).join('');
    warningBox.classList.remove('hidden');
  } else {
    warningBox.innerHTML = '';
    warningBox.classList.add('hidden');
  }
  $('#systemStatus').classList.remove('hidden');
}

async function loadSystemStatus() {
  const shop = selectedShop();
  if (!shop) return;
  const button = $('#refreshStatusBtn');
  if (button) button.disabled = true;

  try {
    const data = await json(`/api/shopee-analytics/status?shop_id=${shop.shopId}`);
    renderSystemStatus(data);
  } catch (error) {
    $('#systemStatus').classList.remove('hidden');
    $('#statusSubtitle').textContent = `数据状态读取失败：${error.message}`;
    $('#sourceStatusGrid').innerHTML = '';
  } finally {
    if (button) button.disabled = false;
  }
}

function showDataSyncNotice(message, tone = 'warn') {
  const notice = $('#dataSyncNotice');
  if (!notice) return;
  notice.textContent = message || '';
  notice.className = `data-sync-notice ${tone}${message ? '' : ' hidden'}`;
}

/**
 * 这个页面是不是最新的一份。
 *
 * ★ 为什么要有这个 ——
 *   浏览器会缓存 app.js，而页面自己没法知道自己拿的是哪一份。
 *   于是出过这样的事：服务端早就修好了，页面却还在用旧的那份，
 *   读者按按钮看到的是几天前的提示，还以为没改好。
 *
 * ★ 怎么认 ——
 *   服务器在两个地方说了自己这一版是哪一版：
 *   页面里那个标记，和 health 接口。
 *   脚本拿到 health 里的版本，跟页面里的标记比 ——
 *   对不上，就是缓存里的旧脚本，于是直接说「请强制刷新」。
 */
function pageScriptIsCurrent(serverRevision) {
  const meta = document.querySelector('meta[name="app-script-revision"]');
  const pageRevision = meta ? String(meta.getAttribute('content') || '') : '';
  if (!pageRevision || !serverRevision) return true;   // 没有标记就不判断，不拦着读者
  return pageRevision === String(serverRevision);
}

function warnIfPageIsStale(serverRevision) {
  if (pageScriptIsCurrent(serverRevision)) return;
  const notice = $('#dataSyncNotice');
  if (!notice) return;
  notice.textContent = '这个页面用的是浏览器缓存里的旧版本，功能与服务器不一致。请按 Ctrl+Shift+R（Mac 上是 Command+Shift+R）强制刷新。';
  notice.className = 'data-sync-notice warn';
}

/**
 * 把平台那句原文说成一句人话。
 *
 * ★ 「授权」和「权限」是两件事 ——
 *   授权失效了要重新授权（在接入页点一下），
 *   而权限没有是要去找平台开那个接口的权限。
 * ★ 以前它们被合成了同一句「授权失效或接口权限不足」，
 *   读者看完不知道该做什么 ——
 *   而这两个的处理方式完全相反。
 */
function humanizeSyncError(raw) {
  const text = String(raw || '').trim();
  if (!text) return 'Shopee API 没有返回具体失败原因。';
  if (/429|too many|rate.?limit|frequency/i.test(text)) return 'Shopee API 请求频率受限，请稍后再试。';
  if (/timeout|timed out|ETIMEDOUT|AbortError/i.test(text)) return 'Shopee API 请求超时，请稍后重试。';
  // ★ 令牌本身废了 ——
  //   平台不认它了：要么过期，要么被一次新的授权顶掉了。
  //   「重新授权」这个词在平台那边有个说法：
  //   同一个店重新授权一个应用，会让其它应用的旧令牌一起作废。
  if (/refresh token or shop_id is wrong|invalid access_?token|token expired|invalid_grant/i.test(text)) {
    return '这个应用的授权已失效，需要重新授权一次。';
  }
  // ★ 平台说这个应用跟这个店没有关联 ——
  //   那是授权关系没有了，重新授权能解决。
  if (/shop_no_linked|no linked|not linked|partner and shop has no/i.test(text)) {
    return '这个应用与该店铺的授权关系已经断开，需要重新授权一次。';
  }
  // ★ 平台说这个应用没有这个接口的权限 ——
  //   重新授权没有用，得去开放平台申请那个接口。
  if (/permission|access denied|not authorized|error_not_authorized|no permission|not supported/i.test(text)) {
    return '这个应用没有该接口的权限，需要去开放平台为它申请。';
  }
  if (/401|403/i.test(text)) return 'Shopee 拒绝了这次调用，请检查该店铺的授权状态。';
  if (/invalid.*date|date.*range|period/i.test(text)) return 'Shopee API 不接受当前日期范围，请缩短日期范围后重试。';
  return text;
}

function syncFailureImpact(failure) {
  const step = String(failure?.step || '');
  if (/^gms-history-/.test(step)) return '影响：仅 Shop+ Ads / 全店推的这个周期可能不完整；Product Card 和单品广告已经保存。';
  if (step === 'product-ads-overview-history') return '影响：Product Card 总览数据可能不完整。';
  if (step === 'product-ads-campaign-history') return '影响：单品广告历史数据可能不完整。';
  if (/token/.test(step)) return '影响：对应广告 API 数据无法继续抓取，需要先恢复授权。';
  return '影响：该步骤对应的数据可能不完整，其他已成功步骤不会回滚。';
}

function showDataSyncProgress(progress = {}) {
  const notice = $('#dataSyncNotice');
  if (!notice) return;
  const percent = Math.max(0, Math.min(100, Number(progress.percent || 0)));
  notice.className = 'data-sync-notice warn';
  notice.innerHTML = `<div class="data-sync-progress-head"><strong>正在读取数据 ${percent}%</strong><span>${escapeHtml(progress.label || 'Shopee API')}</span></div>
    <div class="data-sync-progress-track"><span style="width:${percent}%"></span></div>
    <div class="data-sync-progress-detail">${escapeHtml(progress.detail || '正在处理…')}</div>`;
}

function showDataSyncFailures(job, filters) {
  const notice = $('#dataSyncNotice');
  if (!notice) return;
  const failures = job?.failures?.length
    ? job.failures
    : (job?.result?.summary?.steps || []).filter(step => step.ok === false).map(step => ({
        step: step.name, label: step.name, error: step.error, chunk: step.chunk,
      }));
  if (!failures.length) {
    showDataSyncNotice(`API 抓取完成：${filters.startDate} 至 ${filters.endDate}。页面已刷新。`, 'good');
    return;
  }
  notice.className = 'data-sync-notice warn';
  notice.innerHTML = `<div class="data-sync-result-title">API 抓取完成，但有 ${failures.length} 个数据步骤失败</div>
    ${failures.map(failure => {
      const range = failure.chunk?.startDate && failure.chunk?.endDate
        ? `<div>失败日期：${escapeHtml(failure.chunk.startDate)} ～ ${escapeHtml(failure.chunk.endDate)}</div>` : '';
      return `<div class="data-sync-failure-item"><strong>${escapeHtml(failure.label || failure.step || '数据步骤')}</strong>${range}<div>原因：${escapeHtml(humanizeSyncError(failure.error))}</div><div>${escapeHtml(syncFailureImpact(failure))}</div></div>`;
    }).join('')}
    <div class="data-sync-progress-detail">页面已按成功落库的数据刷新；失败步骤可以再次点【读取数据】重试。</div>`;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitForDataSyncJob(jobId, button) {
  for (;;) {
    const job = await json(`/api/shopee-analytics/data/sync-jobs/${encodeURIComponent(jobId)}`);
    showDataSyncProgress(job.progress || {});
    button.textContent = `读取中 ${Math.max(0, Math.min(100, Number(job.progress?.percent || 0)))}%`;
    if (job.status === 'COMPLETED' || job.status === 'FAILED') return job;
    await sleep(650);
  }
}

async function loadCurrentView({ manageButton = true } = {}) {
  updateSingleShopPrompts();
  // ★ TikTok 页签的**店铺列表**跟日期无关 —— 不能再被下面的日期门禁挡住。
  //   否则日期没填时列表永远读不出来，下拉框就一直停在「尚未接入店铺」，
  //   看着像没接入店铺，其实是压根没去读。
  if (isTikTokView(state.view)) {
    try {
      await loadTikTokShopList();
    } catch (error) {
      // 列表读不到不该挡住整个页面 —— 后面的诊断自己会说明读不到的原因。
      console.warn('TikTok 店铺列表读取失败', error);
    }
  }
  // ★ 系统设置不读订单数据，也不需要日期 —— 别被下面的日期门禁挡住。
  if (state.view === 'settings') {
    window.FxSettings?.load();
    return;
  }
  // ★ 数据状态查的是「现在怎么样」，不查某个时间段 ——
  //   日期还没填好的时候，别把它一起挡在门外，表格会一直空着。
  // ★ 产品管理也一样 —— 它看的是商品档案的**当前状态**，
  //   不是某个区间的成交，所以不该被日期门禁挡住。
  if (!['status', 'products'].includes(state.view) && (!$('#startDate').value || !$('#endDate').value)) return;

  const button = $('#loadBtn');
  if (manageButton) {
    button.disabled = true;
    button.textContent = '读取中…';
  }
  try {
    if (state.view === 'overview') await loadPortfolio();
    else if (state.view === 'store' && selectedShop()) await loadStoreDetail();
    else if (state.view === 'ads' && state.adsType === 'groups' && selectedShop()) await loadAdGroups();
    else if (state.view === 'ads') {
      await window.loadCampaigns?.();
      if (selectedShop() && state.adsType !== 'groups') await (window.loadProductAds || loadProductAds)(state.adsType);
    }
    else if (state.view === 'funnel' && selectedShop()) {
      await loadFunnel();
    }
    else if (state.view === 'orders') {
      await loadOrders();
    }
    else if (state.view === 'health') {
      await loadShopHealth();
    }
    else if (state.view === 'erp') {
      await loadErpCapability();
    }
    else if (state.view === 'content') {
      await loadShopContent();
    }
    else if (state.view === 'products') {
      // ★ 产品管理页：商品档案的当前状态 —— 不读日期区间。
      window.ShopeeProductManagement?.bind();
      await window.ShopeeProductManagement?.load();
    }
    else if (state.view === 'tiktok') {
      await loadTikTokData();
      // 广告数据与经营数据一起读 —— 但它们是两个独立口径，
      // 渲染时分开呈现，不合并。
      await loadTikTokAds();
    }
    else if (state.view === 'tiktok-orders') {
      // ★ 店铺列表要先拿到 —— 页面自己的下拉框靠它填充。
      await loadTikTokShopList();
      await loadTikTokOrders();
    }
    else if (state.view === 'tiktok-products') {
      await loadTikTokShopList();
      await loadTikTokProductCatalog();
    }
    else if (state.view === 'tiktok-store') {
      // ★ 店铺列表要先拿到 —— 页面自己的下拉框和顶部的「店铺」框都靠它填充。
      await loadTikTokShopList();
      await loadTikTokStoreDiagnosis();
    }
    else if (state.view === 'tiktok-ads') {
      await loadTikTokShopList();
      await loadTikTokAdsDiagnosis();
    }
    else if (state.view === 'tiktok-health') {
      await loadTikTokShopList();
      await loadTikTokHealth();
    }
    else if (state.view === 'tiktok-creators') {
      await loadTikTokShopList();
      await loadTikTokCreators();
    }
    else if (state.view === 'tiktok-funnel') {
      await loadTikTokShopList();
      await loadTikTokFunnel();
    }
    else if (state.view === 'status') {
      if (selectedShop()) await loadSystemStatus();
      else await loadStatusPortfolio();
    }
  } catch (error) {
    if (state.view === 'overview') {
      $('#portfolioRows').innerHTML =
        `<tr><td colspan="15" class="empty">${escapeHtml(error.message)}</td></tr>`;
    } else if (state.view === 'ads' && state.adsType !== 'groups') {
      const target = state.adsType === 'manual' ? '#manualAdRows' : '#autoAdRows';
      $(target).innerHTML = `<tr><td colspan="11" class="empty">${escapeHtml(error.message)}</td></tr>`;
    } else if (state.view === 'status') {
      // 同样：失败要说出来，否则表格一直停在「读取店铺状态中…」，
      // 读者只看到一片空白。
      const rows = $('#statusPortfolioRows');
      if (rows) {
        rows.innerHTML = `<tr><td colspan="7" class="empty negative">读取店铺状态失败：${escapeHtml(error.message)}</td></tr>`;
      }
    } else if (state.view === 'health') {
      // The page must say what went wrong here: otherwise the table keeps
      // saying it is waiting for data, and the reader is left with a blank
      // panel and no idea why.
      const body = $('#healthBody');
      if (body) body.innerHTML = `<tr><td class="empty">读取失败：${escapeHtml(error.message)}</td></tr>`;
    } else if (state.view === 'content') {
      // 失败要说出来 —— 这个页签有 7 张表，每一张都要写明读取失败，
      // 只改两张的话其余表会一直停在「等待加载数据」。
      const message = `<tr><td class="empty">读取失败：${escapeHtml(error.message)}</td></tr>`;
      ['contentVideoBody', 'contentDailyBody', 'contentSessionBody', 'contentLiveBody',
        'contentAffiliateBody', 'contentAffiliatePartnerBody', 'contentAffiliateContentBody']
        .forEach(id => { const body = document.getElementById(id); if (body) body.innerHTML = message; });
    } else if (state.view === 'tiktok') {
      // 同样地，页面必须说清哪里出了问题 —— 否则表格一直显示"等待加载数据"，
      // 用户只看到一片空白，不知道是没数据还是出错了。
      const notice = document.querySelector('#tiktokNotice');
      if (notice) {
        notice.innerHTML = '<div class="tiktok-notice warn">'
          + `<strong>读取 TikTok 数据失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
        notice.classList.remove('hidden');
      }
      ['tiktokDailyBody', 'tiktokProductBody', 'tiktokOrderBody'].forEach(id => {
        const cell = document.querySelector(`#${id}`);
        if (cell) cell.innerHTML = `<tr><td class="empty">读取失败：${escapeHtml(error.message)}</td></tr>`;
      });
    } else {
      $('#statusSubtitle').textContent = error.message;
    }
  } finally {
    if (manageButton) {
      button.disabled = false;
      button.textContent = '读取数据';
    }
  }
}

// ★ 这一页要取哪些数据 ——
//   依据是 Shopee 官方的 App Category 能力表：
//   广告归 Ads Service，退货与店铺评分归 ERP System，
//   店铺经营数据（Business Insights）归 Marketing。
const APPLICATION_NAMES = Object.freeze({
  ADS: 'ADS API',
  ERP: 'ERP API',
  MARKETING: 'Marketing API',
  BRAND_PORTAL: 'Brand Portal',
});

const APPLICATION_FOR_SOURCES = Object.freeze({
  'product-ads': 'ADS',
  gms: 'ADS',
  returns: 'ERP',
  'shop-health': 'ERP',
  // ★ 店铺的访客/浏览/点击/转化率来自**品牌主体**那一类应用 ——
  //   v2.principal.get_shop_sales_performance_detail。
  //   ★ 后台那个叫 Marketing 的应用（STORE_OPS_BRAIN，Live 2041936）
  //     实测取不到 —— 别再把这一组指向它。
  'shop-bi': 'BRAND_PORTAL',
});

/**
 * 在哪一页，就取那一页的数据。
 *
 * ★ ERP 页面只取 **ERP 数据** —— 退货与店铺评分。
 *   经营数据（Business Insights）归 Marketing 类应用，
 *   它在 ERP 页面上是另一列，不是这一列。
 *   ★ 而且不能因为一家店没接 Marketing 就整个不让读 ——
 *   没接的那个来源单独跳过，其余照取。
 */
function dataSourcesForView() {
  if (state.view === 'erp') return ['returns', 'shop-health'];
  if (state.view === 'health') return ['shop-health'];
  // ★ 漏斗这一页有两组要接口同步 ——
  //   「联盟营销」来自 AMS 应用接口；
  //   「访客/浏览/点击/转化率」来自品牌主体（Brand Portal）。
  //   ★ 所以这一页要能触发**两者的**同步。
  if (state.view === 'funnel') return ['affiliate', 'shop-bi'];
  return ['product-ads', 'gms'];
}

/**
 * 这些来源里，哪些这家店接得上。
 *
 * 接不上的那些不是错，是这家店没有那个应用 —— 跳过就好，
 * 不该把整次读取挡在门外。
 */
function availableSourcesFor(sources, shop) {
  // ★ 按角色查，不能靠兜底 ——
  //   shop.marketingAuthorized 查的是 app_role='MARKETING' 的令牌，
  //   那是后台的 Affiliate Marketing（联盟类）。
  //   能拿店铺流量的是后台的 Marketing 应用，
  //   系统里叫 STORE_OPS_BRAIN —— 两者是不同的令牌。
  //   兜底会把联盟的令牌当成流量的令牌，于是「有授权」是假的。
  const authorizedFor = application => {
    if (application === 'ADS') return shop.oauthAuthorized;
    if (application === 'ERP') return shop.erpAuthorized;
    if (application === 'STORE_OPS_BRAIN') return shop.storeOpsBrainAuthorized;
    if (application === 'MARKETING') return shop.marketingAuthorized;
    // ★ Brand Portal 的令牌记在**品牌主体**上（principal_id）——
    //   所以它有自己的标志位，不能拿店铺的任何一个令牌顶替。
    if (application === 'BRAND_PORTAL') return shop.brandPortalAuthorized;
    return false;
  };
  const available = [];
  const missing = [];
  for (const source of sources) {
    const application = APPLICATION_FOR_SOURCES[source];
    if (!application || authorizedFor(application)) available.push(source);
    else missing.push({ source, application });
  }
  return { available, missing };
}

async function readSelectedData() {
  const filters = currentFilters();
  const shop = selectedShop();
  const button = $('#loadBtn');
  if (!filters.startDate || !filters.endDate) return;

  if (!shop) {
    showDataSyncNotice('API 抓取需要先选择一个具体店铺；当前只读取数据库中已有数据。', 'warn');
    await loadCurrentView();
    return;
  }

  // ★ 在哪一页，就取那一页的数据 ——
  //   ERP 页面要的是店铺自己的数（退货、评分），
  //   这些归 ERP 应用，跟广告授权没关系。
  //   以前一刀切地要 ADS 授权，于是 ERP 页面上的「读取数据」
  //   对五家只接了 ERP 的店按不动 —— 它们要取的正是 ERP 的数。
  //
  // ★ 而且是逐个来源看 ——
  //   这家店接了哪个应用，就能取那个应用的数；
  //   没接的那个来源跳过就是，不该把整次读取挡在门外。
  const wanted = dataSourcesForView();
  const { available, missing } = availableSourcesFor(wanted, shop);
  if (!available.length) {
    const names = [...new Set(missing.map(item => item.application))].join('、');
    showDataSyncNotice(
      `这个店铺没有可用的 Shopee ${names} 授权；当前只读取数据库中已有数据。`,
      'warn',
    );
    await loadCurrentView();
    return;
  }
  const sources = available;

  button.disabled = true;
  button.textContent = '读取中 0%';
  showDataSyncProgress({ percent: 0, label: '准备读取数据', detail: `${filters.startDate} 至 ${filters.endDate}` });
  try {
    const started = await postJson('/api/shopee-analytics/data/sync-jobs', {
      shop_id: shop.shopId,
      start_date: filters.startDate,
      end_date: filters.endDate,
      sources,
    });
    const job = await waitForDataSyncJob(started.jobId, button);
    await loadCurrentView({ manageButton: false });
    window.dispatchEvent(new CustomEvent('shopee-data-refreshed'));
    if (job.status === 'FAILED') {
      showDataSyncNotice(`API 抓取失败：${humanizeSyncError(job.error || job.progress?.detail)}`, 'bad');
    } else {
      showDataSyncFailures(job, filters);
    }
  } catch (error) {
    showDataSyncNotice(`API 抓取失败：${humanizeSyncError(error.message)}`, 'bad');
    await loadCurrentView({ manageButton: false });
  } finally {
    button.disabled = false;
    button.textContent = '读取数据';
  }
}

function onDimensionChanged() {
  // ★ 先按新的国家重算品牌选项（品牌跟着国家走），再重算店铺选项
  //   （店铺跟着国家 + 品牌走），三者始终是同一套级联口径。
  renderDimensionOptions();
  renderShopOptions();
  updateSingleShopPrompts();
  // ★ 国家/品牌换了，当前视图的表格还停在旧筛选的数据上 ——
  //   必须按新筛选重读一遍。之前这里只重画了下拉框、没触发读取，
  //   于是「选了印度尼西亚，下面还是原来那些店铺」，筛选像失效了一样。
  //   TikTok 页签的数据跟 Shopee 的国家/品牌无关，不跟着重读；
  //   日期没填时 loadCurrentView 自己会拦住，不会白跑请求。
  if (isTikTokView(state.view)) return;
  state.selectedCampaignId = null;
  loadCurrentView();
}

function onShopChanged() {
  // ★ TikTok 页签里，顶部这个「店铺」框选的是 TikTok 店铺 ——
  //   走 TikTok 那条路：改当前店铺、同步五个页签各自的下拉框、按新店铺重读。
  //   不能走 Shopee 那条（它会按数字店铺 ID 去查，跟 TikTok 无关）。
  if (isTikTokView(state.view)) {
    const value = $('#shopSelect').value;
    state.tiktokShopId = value || null;
    for (const id of TIKTOK_SHOP_PICKERS) {
      const picker = document.querySelector('#' + id);
      if (picker) picker.value = value;
    }
    loadCurrentView();
    return;
  }
  state.selectedCampaignId = null;
  updateSingleShopPrompts();
  if (state.view !== 'overview') loadCurrentView();
}

/**
 * TikTok 各页签共用的店铺选择：回到默认（已接入店铺里的第一家）。
 * ★ 顶部「店铺」框和各页签自己的店铺下拉是同一份 state.tiktokShopId，
 *   所以重置店铺要把它们一起改，不能只改眼前这一个下拉。
 */
function resetTikTokShopToDefault() {
  const shops = state.tiktokShops || [];
  const first = shops.length ? shops[0].shopId : null;
  state.tiktokShopId = first;
  for (const id of TIKTOK_SHOP_PICKERS) {
    const picker = document.querySelector('#' + id);
    if (picker) picker.value = first === null ? '' : String(first);
  }
  renderShopOptions({ preserve: false });
}

/**
 * 顶部筛选条的重置：国家 / 品牌 / 店铺回到「全部」，日期回到默认区间。
 * TikTok 页签里顶部「店铺」装的是 TikTok 店铺，重置为第一家已接入的店。
 * 重置完按当前视图重新取数，而不是只把下拉框改回去。
 */
function resetGlobalFilters() {
  const country = $('#countryFilter');
  const brand = $('#brandFilter');
  if (country) country.value = '';
  if (brand) brand.value = '';
  // ★ 品牌选项是跟着国家级联的：国家清空后要按「全部国家」重建品牌下拉，
  //   否则品牌下拉里还只剩上一个国家的那几个品牌。
  renderDimensionOptions();
  initDates();
  window.dispatchEvent(new CustomEvent('shopee-date-range-sync'));
  if (isTikTokView(state.view)) {
    resetTikTokShopToDefault();
  } else {
    // 先按清空后的国家 / 品牌重建店铺选项（不带旧选中），再把店铺回到「全部」。
    renderShopOptions({ preserve: false });
    const shop = $('#shopSelect');
    if (shop) shop.value = '';
  }
  state.selectedCampaignId = null;
  updateSingleShopPrompts();
  loadCurrentView();
}

/**
 * 广告诊断页的重置：类型回到单品广告、状态回到全部、清空商品链接搜索。
 * 搜索框与状态按钮的筛选逻辑在 product-card-ui-v2.js 里，
 * 这里用真实的 click / input 触发它们，避免把同一套筛选规则再抄一遍。
 */
function resetAdsFilters() {
  const statusHost = $('#adStatusFilter');
  if (statusHost) statusHost.dataset.adStatusValue = 'all';
  $$('.ad-status-option').forEach(button => button.classList.toggle('active', button.dataset.adStatus === 'all'));
  // ★ 商品链接搜索框是 product-card-ui-v2.js 运行时注入的，不在 index.html 里 ——
  //   用 getElementById 取（$('#...') 的静态选择器会被契约测试拿去核对 index.html）。
  const search = document.getElementById('adLinkSearchInput');
  if (search && search.value) {
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
  }
  document.getElementById('adLinkSearchClear')?.classList.add('hidden');
  if (state.adsType !== 'manual') switchAdsType('manual');
  else if (state.view === 'ads') loadCurrentView();
}

/**
 * TikTok 订单页的重置：店铺回默认、日期回近 30 天、状态与搜索清空、回第 1 页。
 * 订单页有自己的日期区间（不跟顶部日期联动），所以这里用它的默认区间。
 */
function resetTikTokOrdersFilters() {
  resetTikTokShopToDefault();
  const range = tiktokOrdersDefaultRange();
  const start = $('#tiktokOrdersStartDate');
  const end = $('#tiktokOrdersEndDate');
  if (start) start.value = range.startDate;
  if (end) end.value = range.endDate;
  window.dispatchEvent(new CustomEvent('shopee-date-range-sync'));
  const status = $('#tiktokOrdersStatus');
  if (status) status.value = '';
  const search = $('#tiktokOrdersSearch');
  if (search) search.value = '';
  tiktokOrdersState.page = 1;
  loadTikTokOrders().catch(() => {});
}

/** TikTok 商品页的重置：状态回全部、搜索清空、店铺回默认，然后重新过滤。 */
function resetTikTokProductsFilters() {
  resetTikTokShopToDefault();
  const search = $('#tiktokProductsSearch');
  if (search) search.value = '';
  const status = $('#tiktokProductsStatus');
  if (status) status.value = '';
  if (state.view === 'tiktok-products') loadTikTokProductCatalog().catch(() => {});
  else window.TikTokUI?.applyProductCatalogFilter();
}

function restoreLocaleUiState() {
  const key = 'shopee-analytics-locale-ui-state';
  const raw = sessionStorage.getItem(key);
  if (!raw) return false;
  sessionStorage.removeItem(key);
  let saved;
  try { saved = JSON.parse(raw); } catch { return false; }

  if (saved.country && state.countries.some(row => row.code === saved.country)) $('#countryFilter').value = saved.country;
  if (saved.brand && state.brands.some(row => row.code === saved.brand)) $('#brandFilter').value = saved.brand;
  renderShopOptions({ preserve: false });
  if (saved.shopId && filteredShops().some(shop => String(shop.shopId) === String(saved.shopId))) $('#shopSelect').value = String(saved.shopId);
  if (saved.startDate) $('#startDate').value = saved.startDate;
  if (saved.endDate) $('#endDate').value = saved.endDate;
  window.dispatchEvent(new CustomEvent('shopee-date-range-sync'));

  const view = ['overview', 'store', 'ads', 'funnel', 'orders', 'erp', 'health', 'content', 'products', 'status', 'tiktok', 'tiktok-orders', 'tiktok-products', 'tiktok-store', 'tiktok-ads', 'tiktok-health', 'tiktok-creators', 'tiktok-funnel'].includes(saved.view) ? saved.view : 'overview';
  const adsType = ['manual', 'auto', 'groups'].includes(saved.adsType) ? saved.adsType : 'manual';
  const adStatus = ['all', 'ongoing', 'paused', 'ended', 'deleted'].includes(saved.adStatus) ? saved.adStatus : 'all';
  state.view = view;
  state.adsType = adsType;
  const adStatusHost = $('#adStatusFilter');
  if (adStatusHost) adStatusHost.dataset.adStatusValue = adStatus;
  $$('.ad-status-option').forEach(button => button.classList.toggle('active', button.dataset.adStatus === adStatus));
  $$('.side-item[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  $$('.view-section').forEach(section => section.classList.toggle('hidden', section.id !== `view-${view}`));
  $$('.ads-type-tab[data-ads-type]').forEach(button => button.classList.toggle('active', button.dataset.adsType === adsType));
  $('#adsGmsPanel')?.classList.remove('hidden');
  $('#adsGmvMaxPanel')?.classList.add('hidden');
  $('#adsManualPanel')?.classList.toggle('hidden', adsType !== 'manual');
  $('#adsAutoPanel')?.classList.toggle('hidden', adsType !== 'auto');
  $('#adsGroupImportPanel')?.classList.toggle('hidden', adsType !== 'groups');
  $('#adStatusFilter')?.classList.toggle('hidden', adsType === 'auto');
  if (saved.adGroupImportOpen) $('#adGroupImportModal')?.classList.remove('hidden');
  updateSingleShopPrompts();
  return true;
}

// 各应用在界面上叫什么 —— 授权回调用它说「谁连上了」，
// 与「平台接入」页上的名字保持一致，免得两处叫法不一样。
/**
 * 展示 OAuth 回调结果。
 *
 * 三个平台的授权回调都跳回首页并带上查询参数（erp / brand_portal / tiktok）。
 * 在此之前这些参数从未被读取，回调后的成功或失败提示会直接丢失，
 * 用户只能靠观察数据是否刷新来猜测授权有没有生效。
 */
/**
 * 把一个授权错误码说成一句人话。
 *
 * ★ 码的形状是 `{前缀}_OAUTH_{原因}`，
 *   所以认**原因**就够了 ——
 *   视频直播、ERP、品牌门户、应用授权用的是同几个原因，
 *   而每个前缀各写一遍的话，
 *   哪天多了一种应用，那句话就没人写了。
 *
 * @param {string} code
 * @returns {string} 空字符串表示「这种错误我们没准备过一句话」。
 */
function oauthErrorSpoken(code) {
  // ★ 先按整码找 —— 有些错误只属于一个应用，说法不一样。
  const exact = {
    SUPER_ADMIN_REQUIRED: '你的登录状态已过期，请重新登录后再授权',
    SHOP_OAUTH_CREDENTIALS_NOT_CONFIGURED: '这个应用还没有配置 partner id / partner key',
    SHOP_OAUTH_UNKNOWN_APPLICATION: '不知道这个应用',
    APP_REDIRECT_DOMAIN_MISMATCH: '这个应用在后台登记的回调域名不是我们的',
    OAUTH_DISABLED: '这个应用的授权被停用了',
  };
  if (exact[code]) return exact[code];
  // ★ 再按原因找 ——
  const reasons = {
    INVALID_OR_EXPIRED_STATE: '授权链接已过期，请重新点一次「连接」',
    INVALID_OR_REPLAYED_STATE: '这个授权链接已经用过了，请重新点一次「连接」',
    INVALID_STATE: '这个授权链接对不上，请重新点一次「连接」',
    MISSING_CODE: '平台没有把授权码送回来',
    PROVIDER_ERROR: 'Shopee 拒绝了这次授权',
    INVALID_TOKEN_RESPONSE: 'Shopee 返回的授权结果无法识别',
    TOKEN_EXCHANGE_FAILED: '用授权码换取令牌时失败',
    SHOP_NOT_ALLOWED: '授权的店铺与本系统已配置的店铺不一致',
  };
  const reason = String(code).split('_').slice(-3).join('_');
  return reasons[reason] || reasons[String(code).split('_').pop()] || '';
}

function showOauthCallbackNotice() {
  const params = new URLSearchParams(window.location.search);
  if (![...params.keys()].length) return;

  const notices = [];
  if (params.get('erp') === 'connected') {
    notices.push({ tone: 'good', text: 'ERP 已连接' });
    // 店铺数单独一行：i18n 的翻译表是整串精确匹配，
    // 拼在同一个文本节点里的后缀不会被翻译。
    const erpShops = params.get('shops');
    if (erpShops) notices.push({ tone: 'good', text: `已连接店铺数 ${erpShops}` });
  }
  if (params.get('brand_portal') === 'connected') {
    notices.push({ tone: 'good', text: 'Brand Portal 已连接' });
  }
  // ★ 应用授权（Affiliate Marketing / Marketing / Video / Livestream / Order Analysis）——
  //   照应用的名字说，读者才知道自己刚连上了哪一个。
  if (params.get('app_connected')) {
    const role = String(params.get('app') || '').toUpperCase();
    const label = APPLICATION_DISPLAY_NAMES[role] || role || '应用';
    notices.push({ tone: 'good', text: `${label} 已连接` });
    const shops = params.get('shops');
    if (shops) notices.push({ tone: 'good', text: `已授权店铺数 ${shops}` });
  }
  if (params.get('tiktok') === 'connected') {
    // 店铺数单独一行：i18n 的翻译表是整串精确匹配，
    // 拼在同一个文本节点里的后缀不会被翻译。
    notices.push({ tone: 'good', text: 'TikTok Shop 已连接' });
    const shops = params.get('shops');
    if (shops) notices.push({ tone: 'good', text: `已授权店铺数 ${shops}` });
  }
  const reason = params.get('reason');
  if (reason) {
    notices.push({ tone: 'bad', text: '授权未完成' });
    notices.push({ tone: 'bad', text: reason });
  }
  // ★ 授权这一步出错了 ——
  //   后端把**错误码**带回来，不带原文：
  //   原文是英文的，而这句话是要给读者看的，
  //   说给他听的那一句得由我们自己说。
  // ★ 每一条单独一行 ——
  //   i18n 的对照表是整串精确匹配，
  //   拼在同一个文本节点里的后缀不会被翻译。
  const oauthError = params.get('oauth_error');
  if (oauthError) {
    notices.push({ tone: 'bad', text: '授权未完成' });
    const spoken = oauthErrorSpoken(String(oauthError).toUpperCase());
    if (spoken) notices.push({ tone: 'bad', text: spoken });
  }
  if (!notices.length) return;

  const notice = $('#dataSyncNotice');
  if (!notice) return;
  // 只用一个 tone：样式表里 good / warn / bad 会互相覆盖，
  // 同时挂两个类时由 CSS 顺序决定，看起来像随机。
  // 有失败就用 bad，否则用 good。
  const hasFailure = notices.some(item => item.tone === 'bad');
  notice.className = `data-sync-notice ${hasFailure ? 'bad' : 'good'}`;
  notice.innerHTML = notices
    .map(item => `<div>${escapeHtml(item.text)}</div>`)
    .join('');

  // 参数消费掉后从地址栏移除，避免刷新时重复提示。
  // ★ 但「平台接入」那个参数要留着 ——
  //   面板是靠它在 URL 里开的，去了它，读者就被送回首页，
  //   刚授权完却看不见自己刚连上了哪一个。
  const cleanUrl = new URL(window.location.href);
  for (const key of ['erp', 'brand_portal', 'tiktok', 'app', 'app_connected', 'shop', 'shop_id', 'shops', 'reason', 'expected', 'oauth_error']) {
    cleanUrl.searchParams.delete(key);
  }
  window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
}

/**
 * Where every platform is connected.
 *
 * It opens over the application rather than sending the reader away:
 * the point of it is to connect something and then carry on working,
 * and a page they have to come back from breaks that.
 */
function goToPlatformConnections() {
  const opener = window.ShopeePlatformConnections?.open;
  if (opener) {
    opener();
    return;
  }
  // ★ 全局还没就绪 —— 不要再跳走。
  //   index.html 里 app.js 的 defer 标签排在 platform-connections-ui-v1.js 之前，
  //   页面刚解析完的那一瞬它确实还不存在。以前这里直接跳 /connections.html?legacy=1，
  //   而那个页面只加载 shop-connections-ui-v1.js，平台接入的窗口根本不在里面 ——
  //   于是「点击平台接入」表现为没反应。
  //   现在等全局就绪再开；DOMContentLoaded 之后 defer 脚本必然都跑完了。
  const waitForOpener = () => {
    const ready = window.ShopeePlatformConnections?.open;
    if (ready) {
      ready();
      return;
    }
    // 真的不在（老版本构建、脚本没加载）—— 那才退到独立页。
    try {
      sessionStorage.setItem('platformConnectionsReturn', window.location.pathname + window.location.search);
    } catch (error) { /* a browser that will not remember still gets there */ }
    location.href = '/connections.html?legacy=1';
  };
  document.addEventListener('DOMContentLoaded', waitForOpener, { once: true });
  window.addEventListener('load', waitForOpener, { once: true });
}

function reopenConnectionsAfterAuthorization() {
  const params = new URLSearchParams(window.location.search);
  const connected = params.get('erp') === 'connected'
    || params.get('brand_portal') === 'connected'
    || params.get('app') === 'connected';
  if (!connected) return;
  // 授权是从 Shopee 的页面跳回来的，读者看到的是首页而不是他刚才离开的
  // 那个地方。带他回平台接入页，他刚建立的那条连接就在那里等着他。
  goToPlatformConnections();
}

/**
 * ★ 那张诊断表有八列，
 *   而常见宽度下放不下 ——
 *   得横着拖才看得全，
 *   而拖表格是最容易让人放弃看数据的动作。
 * ★ 所以次要的三列（商品点击、客单价、非广告归因销售）
 *   收起来，只留：店铺、销售额、转化、广告GMV、主要信号。
 * ★ 它们没有丢 ——
 *   点一下「显示全部指标」就出来，
 *   而且**记住这个选择**：
 *   看过一遍全的，下回就还是全的。
 */
const SECONDARY_METRICS_KEY = 'shopee-analytics-secondary-metrics';

function secondaryMetricsVisible() {
  try {
    return localStorage.getItem(SECONDARY_METRICS_KEY) === 'show';
  } catch {
    return false;
  }
}

function applySecondaryMetrics(show) {
  try { localStorage.setItem(SECONDARY_METRICS_KEY, show ? 'show' : 'hide'); } catch {}
  const table = document.getElementById('portfolioDiagnosisTable');
  if (table) table.classList.toggle('show-secondary', show);
  const button = document.getElementById('portfolioMetricsToggle');
  if (button) {
    button.setAttribute('aria-expanded', show ? 'true' : 'false');
    button.textContent = show ? '收起次要指标' : '显示全部指标';
  }
}

function initSecondaryMetrics() {
  // ★ 次要列默认收起，但记住上次的选择 ——
  applySecondaryMetrics(secondaryMetricsVisible());
  $('#portfolioMetricsToggle')?.addEventListener('click', () => {
    applySecondaryMetrics(!secondaryMetricsVisible());
    // ★ 展开/收起之后行数没变，
    //   但空状态那行的 colspan 得跟着改 ——
    const empty = document.querySelector('#portfolioDiagnosisRows .empty');
    if (empty) empty.setAttribute('colspan', secondaryMetricsVisible() ? '8' : '5');
  });
}

async function init() {
  initDates();
  showOauthCallbackNotice();
  initSecondaryMetrics();
  // checkHealth 顺带核对页面是不是最新的一份 ——
  // 浏览器可能给的是缓存里的旧脚本，那时要说的是「请刷新」，
  // 而不是让人对着几句早已改掉的提示猜是不是没改好。
  // 健康检查不挡首屏：它只是一个角标，却要跨公网多走一个来回。
  // 以前 await 它，后面「店铺目录 → 当前视图」两个请求只能排队等，
  // 于是读者盯着空表多等一整个 RTT（实测公网约 0.9–1.3 秒）。
  // checkHealth 内部已经 try/catch，失败只会把角标标红，不会抛到外面。
  void checkHealth();
  // 授权是从 Shopee 的页面跳回来的，读者看到的是首页而不是他刚才离开的面板。
  // 把面板重新打开并重新读取，读者才会看到刚建立的那条连接，而不是
  // 授权之前就已经在屏幕上的那份旧数据。
  reopenConnectionsAfterAuthorization();
  try {
    await loadShopDirectory();
    restoreLocaleUiState();
    await loadCurrentView();
  } catch (error) {
    $('#portfolioRows').innerHTML =
      `<tr><td colspan="15" class="empty">${escapeHtml(error.message)}</td></tr>`;
  }
}

$$('.side-item[data-view]').forEach(button => {
  button.addEventListener('click', () => switchView(button.dataset.view));
});
// 「店铺接口」与「平台接入」开的是同一个窗口 —— Shopee 与 TikTok 各占一页签。
$$('.side-item[data-side-action="shop-connections"]').forEach(button => {
  button.addEventListener('click', () => goToPlatformConnections());
});

// 从 /connections 过来的人 —— 那个地址现在把人送回首页并打开这个窗口。
// 打开之后就把地址改回干净的那个，免得再刷新一次又弹一遍。
//
// ★ 为什么不能在这里直接执行
//   index.html 里 app.js 的 defer 标签排在 platform-connections-ui-v1.js **之前**
//   （defer 按顺序执行），所以本段代码跑的时候 window.ShopeePlatformConnections
//   还没有挂上去。以前这里直接 `if (!opener) return;` —— 于是从 /connections
//   跳过来的人看到的是「点了没反应」：地址变了，窗口没弹出来。
//   现在改成等全局就绪再开，并且带一次兜底重试。
(function openConnectionsPanelFromUrl() {
  if (!new URLSearchParams(location.search).get('panel')) return;

  const tryOpen = () => {
    const opener = window.ShopeePlatformConnections?.open;
    if (!opener) return false;
    opener();
    const url = new URL(location.href);
    url.searchParams.delete('panel');
    history.replaceState({}, '', url.pathname + url.search + url.hash);
    return true;
  };

  if (tryOpen()) return;
  // 全局还没就绪 —— 等它。DOMContentLoaded 之后 defer 脚本必然都已执行完，
  // 所以那时再试一次一定成功；这里只是提前一搏，不成功就交给那一刻。
  document.addEventListener('DOMContentLoaded', () => { tryOpen(); }, { once: true });
  window.addEventListener('load', () => { tryOpen(); }, { once: true });
})();
// 「导入数据」在数据状态页里 —— 那是读者查完同步状态后，
// 最可能想到要补一份数据的地方。对话框盖在状态表之上，
// 导完就能接着看这张表。
const openImportDialog = () => {
  const modal = document.getElementById('adGroupImportModal');
  if (!modal) return;
  modal.classList.remove('hidden');
  document.getElementById('adGroupFile')?.focus();
};
$('#openStatusImportBtn')?.addEventListener('click', openImportDialog);
// ★ 访客数据的导入 ——
//   平台的接口取不到它（实测过两个应用类别），
//   所以只能从卖家中心的导出进来。
$('#openShopTrafficImportBtn')?.addEventListener('click', () => {
  window.ShopeeTrafficImport?.open(state.shops);
});
// ★ 直播报表的导入 ——
//   店铺级直播日报只有 Brand Portal（品牌主体）能给，普通店拿不到；
//   只能从卖家中心后台导出后导进来。
$('#openShopLivestreamImportBtn')?.addEventListener('click', () => {
  window.ShopeeLivestreamImport?.open(state.shops);
});
// ★ 广告报告的导入 ——
//   「加入购物车」与「加入购物车车频率」只有卖家中心导出的那份报告里有，
//   而开放平台的 Ads 接口不给这两个字段。
$('#openSellerCentreAdImportBtn')?.addEventListener('click', () => {
  window.ShopeeSellerCentreAdImport?.open(state.shops);
});
$$('.ads-type-tab').forEach(button => {
  button.addEventListener('click', () => switchAdsType(button.dataset.adsType));
});
$('#countryFilter').addEventListener('change', onDimensionChanged);
$('#brandFilter').addEventListener('change', onDimensionChanged);
$('#shopSelect').addEventListener('change', onShopChanged);
$('#loadBtn').addEventListener('click', readSelectedData);
// 各筛选区的「重置」—— 顶部筛选条 / 广告诊断 / TikTok 订单 / TikTok 商品。
$('#resetFiltersBtn')?.addEventListener('click', resetGlobalFilters);
$('#adsFilterResetBtn')?.addEventListener('click', resetAdsFilters);
$('#tiktokOrdersResetBtn')?.addEventListener('click', resetTikTokOrdersFilters);
$('#tiktokProductsResetBtn')?.addEventListener('click', resetTikTokProductsFilters);
$('#funnelExportBtn')?.addEventListener('click', () => window.ShopeeFunnel?.exportCsv());
$('#funnelProductsExportBtn')?.addEventListener('click', () => window.ShopeeFunnel?.exportProductsCsv());
$('#funnelProductsGroupToggle')?.addEventListener('click', () => {
  productGroupMode = productGroupMode === 'parent' ? 'item' : 'parent';
  loadFunnel();
});
  $('#healthExportBtn')?.addEventListener('click', () => window.ShopeeShopHealth?.exportCsv());
  $('#healthRefreshBtn')?.addEventListener('click', () => loadShopHealth());
  $('#erpRefreshBtn')?.addEventListener('click', () => loadErpCapability());
  $('#contentRefreshBtn')?.addEventListener('click', () => loadShopContent());
  $('#contentExportBtn')?.addEventListener('click', () => window.ShopeeShopContent?.exportCsv());
  $('#tiktokExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportCsv());
  $('#tiktokRefreshBtn')?.addEventListener('click', () => loadTikTokData());
  $('#tiktokStoreDiagnosisBtn')?.addEventListener('click', () => loadTikTokStoreDiagnosis());
  $('#tiktokAdsDiagnosisBtn')?.addEventListener('click', () => loadTikTokAdsDiagnosis());
  $('#tiktokHealthRefreshBtn')?.addEventListener('click', () => loadTikTokHealth());
  $('#tiktokCreatorsRefreshBtn')?.addEventListener('click', () => loadTikTokCreators());
  $('#tiktokCreatorsSyncBtn')?.addEventListener('click', () => syncTikTokCreators());
  $('#tiktokLiveRefreshBtn')?.addEventListener('click', () => loadTikTokLive());
  $('#tiktokLiveSyncBtn')?.addEventListener('click', () => syncTikTokLive());
  $('#tiktokFunnelRefreshBtn')?.addEventListener('click', () => loadTikTokFunnel());
  $('#tiktokFunnelSyncBtn')?.addEventListener('click', () => syncTikTokFunnel());
  $('#tiktokFunnelExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportFunnelCsv());
  $('#tiktokProductsRefreshBtn')?.addEventListener('click', () => loadTikTokProductCatalog());
  $('#tiktokProductsExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportProductCatalogCsv());
  $('#tiktokProductsSearch')?.addEventListener('input', () => window.TikTokUI?.applyProductCatalogFilter());
  $('#tiktokProductsStatus')?.addEventListener('change', () => window.TikTokUI?.applyProductCatalogFilter());
  $('#tiktokOrdersQueryBtn')?.addEventListener('click', () => {
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  });
  $('#tiktokOrdersSyncBtn')?.addEventListener('click', () => syncTikTokOrders());
  $('#tiktokOrdersExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportOrdersCsv());
  $('#tiktokOrdersPrevBtn')?.addEventListener('click', () => {
    if (tiktokOrdersState.page <= 1) return;
    tiktokOrdersState.page -= 1;
    loadTikTokOrders().catch(() => {});
  });
  $('#tiktokOrdersNextBtn')?.addEventListener('click', () => {
    tiktokOrdersState.page += 1;
    loadTikTokOrders().catch(() => {});
  });
  $('#tiktokOrdersStatus')?.addEventListener('change', () => {
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  });
  // 按状态表：点一行筛选订单明细（再点一次取消）—— 和 Shopee 订单页一致。
  $('#tiktokOrdersStatusTable')?.addEventListener('click', (event) => {
    const button = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('.orders-status-filter')
      : null;
    if (!button) return;
    const select = $('#tiktokOrdersStatus');
    if (!select) return;
    const status = button.dataset.status || '';
    select.value = select.value === status ? '' : status;
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  });
  // 订单号点击 → 订单详情弹窗。
  $('#tiktokOrdersBody')?.addEventListener('click', (event) => {
    const button = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('.tiktok-order-link')
      : null;
    if (!button) return;
    window.TikTokUI?.openTikTokOrderDetail(button.dataset.orderId || '');
  });
  $('#tiktokOrdersSearch')?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  });
  // 四个新页签的店铺选择器：换了店就重新读该页签的数据。
  for (const [id, loader] of [
    ['tiktokStoreSelect', loadTikTokStoreDiagnosis],
    ['tiktokAdsDiagnosisSelect', loadTikTokAdsDiagnosis],
    ['tiktokHealthSelect', loadTikTokHealth],
    ['tiktokCreatorsSelect', loadTikTokCreators],
    ['tiktokOrdersSelect', loadTikTokOrders],
    ['tiktokProductsSelect', loadTikTokProductCatalog],
    ['tiktokFunnelSelect', loadTikTokFunnel],
  ]) {
    $('#' + id)?.addEventListener('change', (event) => {
      state.tiktokShopId = event.target.value;
      loader().catch(() => {});
    });
  }
  $('#tiktokAdsRefreshBtn')?.addEventListener('click', () => loadTikTokAds());
  $('#tiktokAdsSyncBtn')?.addEventListener('click', () => syncTikTokAds());
  // 切换 TikTok 店铺：记住选择并重新读数据。
  $('#tiktokShopSelect')?.addEventListener('change', (event) => {
    state.tiktokShopId = event.target.value;
    loadTikTokData().catch((error) => {
      const notice = document.querySelector('#tiktokNotice');
      if (notice) {
        notice.innerHTML = '<div class="tiktok-notice warn">'
          + `<strong>读取 TikTok 数据失败。</strong><span>${escapeHtml(error.message)}</span></div>`;
        notice.classList.remove('hidden');
      }
    });
  });
window.addEventListener('shopee-date-range-changed', () => {
  if (state.view !== 'ads') loadCurrentView();
});
// ★ TikTok 订单页有自己的日期范围 —— 应用后回到第一页重新读订单。
window.addEventListener('tiktok-orders-date-range-changed', () => {
  if (state.view !== 'tiktok-orders') return;
  tiktokOrdersState.page = 1;
  loadTikTokOrders().catch(() => {});
});
$('#refreshStatusBtn').addEventListener('click', loadSystemStatus);
$('#refreshStatusPortfolioBtn').addEventListener('click', loadStatusPortfolio);
$('#openAdGroupImportBtn').addEventListener('click', () => $('#adGroupImportModal').classList.remove('hidden'));
$('#closeAdGroupImportBtn').addEventListener('click', () => $('#adGroupImportModal').classList.add('hidden'));
$('#adGroupPreviewBtn').addEventListener('click', () => previewAdGroupBatch().catch(error => { $('#adGroupImportResult').textContent = error.message; }));
$('#adGroupImportBtn').addEventListener('click', () => confirmAdGroupBatch().catch(error => { $('#adGroupImportResult').textContent = error.message; }));
$('#adGroupResumeBtn').addEventListener('click', () => confirmAdGroupBatch({ resume: true }).catch(error => { $('#adGroupImportResult').textContent = error.message; }));
$('#adGroupRegisterImportOnlyBtn').addEventListener('click', () => registerImportOnlyScope().catch(error => { $('#adGroupImportResult').textContent = error.message; }));
$('#adGroupFile').addEventListener('change', event => { state.adGroupFiles = Array.from(event.target.files || []); });
['dragenter', 'dragover'].forEach(type => $('#adGroupDropzone').addEventListener(type, event => { event.preventDefault(); $('#adGroupDropzone').classList.add('dragging'); }));
['dragleave', 'drop'].forEach(type => $('#adGroupDropzone').addEventListener(type, event => { event.preventDefault(); $('#adGroupDropzone').classList.remove('dragging'); }));
$('#adGroupDropzone').addEventListener('drop', event => { state.adGroupFiles = Array.from(event.dataTransfer.files || []).filter(file => /\.(csv|xlsx)$/i.test(file.name)); });

// ★ 金额口径切换器由 FxUi 渲染 —— 它排在 app.js 后面加载，
//   所以要等 load 事件（所有 defer 脚本都跑完）再挂，避免读到还不存在的全局。
window.addEventListener('load', () => {
  window.FxUi?.mountAll?.();
  // PageSize 脚本排在 app.js 后面，等 load 之后再读，避免 defer 顺序陷阱。
  window.PageSize?.mount('#tiktokOrdersPageSize', tiktokOrdersState.pageSize, (next) => {
    if (!window.PageSize?.isAllowed(next) || Number(next) === tiktokOrdersState.pageSize) return;
    tiktokOrdersState.pageSize = Number(next);
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  });
  window.FxUi?.mountSwitcher();
  window.FxUi?.mountSwitcher('#fxSettingsMode');
  window.FxUi?.mountSwitcher('#fxModeSwitchTikTok', '#fxModeHintTikTok');
});

/** 切换金额口径后，按当前 TikTok 视图重新拉取并渲染（换算值由后端给）。 */
function reloadTikTokViewForFx() {
  if (state.view === 'tiktok') {
    loadTikTokData().catch(() => {});
    loadTikTokAds().catch(() => {});
  } else if (state.view === 'tiktok-orders') {
    loadTikTokOrders().catch(() => {});
  } else if (state.view === 'tiktok-products') {
    loadTikTokProductCatalog().catch(() => {});
  } else if (state.view === 'tiktok-store') {
    loadTikTokStoreDiagnosis().catch(() => {});
  } else if (state.view === 'tiktok-ads') {
    loadTikTokAdsDiagnosis().catch(() => {});
  } else if (state.view === 'tiktok-health') {
    loadTikTokHealth().catch(() => {});
  } else if (state.view === 'tiktok-creators') {
    loadTikTokCreators().catch(() => {});
  } else if (state.view === 'tiktok-funnel') {
    loadTikTokFunnel().catch(() => {});
  }
}

// 换算金额由后端随数据一起返回 —— 切换口径时按缓存重绘，不必重新请求平台。
window.addEventListener('fx:modechange', () => {
  window.ShopeeOrders?.rerender?.();
  window.OrdersInsights?.refresh?.();
  window.OrdersManage?.refresh?.();
  window.OrderReturns?.rerender?.();
  reloadTikTokViewForFx();
  // ERP 页的退款金额也按口径显示 —— 用缓存重绘，不重新请求接口。
  if (lastErpData) renderErpCapability(lastErpData);
});

init();
