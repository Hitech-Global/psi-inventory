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
  // ★ TikTok 数据覆盖 / 新鲜度缓存（按店铺与筛选区间刷新，非阻塞展示）。
  tiktokFreshness: null,
  tiktokFreshnessAt: 0,
};

// ★ TikTok 的五个页签。
//   顶部的「店铺」下拉框在这五个页签里要显示 TikTok 店铺 ——
//   那份下拉框默认装的是 Shopee 店铺（按国家/品牌分组），
//   两套 ID 体系互不相通，拿它去查 TikTok 数据只会选到不相干的店铺。
const TIKTOK_VIEWS = Object.freeze([
  'tiktok', 'tiktok-orders', 'tiktok-products', 'tiktok-store', 'tiktok-ads', 'tiktok-health', 'tiktok-creators', 'tiktok-promotions', 'tiktok-funnel', 'tiktok-content', 'tiktok-openapi',
]);

// ★ TikTok 各页签各自的店铺下拉框。
const TIKTOK_SHOP_PICKERS = Object.freeze([
  'tiktokShopSelect', 'tiktokOrdersSelect', 'tiktokProductsSelect', 'tiktokStoreSelect', 'tiktokAdsDiagnosisSelect',
  'tiktokHealthSelect', 'tiktokCreatorsSelect', 'tiktokFunnelSelect', 'tiktokContentShopSelect', 'tiktokOpenApiSelect',
]);

function isTikTokView(view) {
  return TIKTOK_VIEWS.includes(view);
}

// ★ 大模块按需加载（性能优化）：
//   非首屏的 UI 模块（平台接入、TikTok 页签等）不再随页面静态加载，
//   而是在切到对应视图时才动态注入，降低首屏 JS 下载与解析体积。
//   所有对 window.* 模块的调用都已用可选链保护，模块未就绪时静默跳过，
//   加载完成后由 loadCurrentView 重新渲染。
const lazyModulePromises = new Map();
function currentAssetRevision() {
  try {
    const meta = document.querySelector('meta[name="app-script-revision"]');
    return meta ? String(meta.getAttribute('content') || '') : '';
  } catch (error) { return ''; }
}
/** 给懒加载脚本统一带上服务端的资源版本号，替换掉调用处写死的旧 ?v=，避免长缓存拿旧模块。 */
function versionedScriptSrc(src) {
  const revision = currentAssetRevision();
  if (!revision) return src;
  const [base, query = ''] = String(src).split('?');
  const params = query ? query.split('&').filter(part => part && !/^v=/.test(part)) : [];
  params.push('v=' + encodeURIComponent(revision));
  return base + '?' + params.join('&');
}
function lazyLoadScript(src) {
  const url = versionedScriptSrc(src);
  if (lazyModulePromises.has(url)) return lazyModulePromises.get(url);
  const p = new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = url;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false); // 失败也继续，避免卡住整页
    document.head.appendChild(s);
  });
  lazyModulePromises.set(url, p);
  return p;
}
// 视图 → 需要按需加载的模块（仅在进入对应视图时加载）。
const VIEW_MODULES = Object.freeze({
  tiktok: ['/tiktok-ui-v1.js?v=20270102-sku-product-promo-fallback-v1'],
  'tiktok-orders': ['/tiktok-ui-v1.js?v=20270102-sku-product-promo-fallback-v1'],
  'tiktok-products': ['/tiktok-ui-v1.js?v=20270102-sku-product-promo-fallback-v1'],
  'tiktok-store': ['/tiktok-ui-v1.js?v=20270102-sku-product-promo-fallback-v1'],
  // 改 tiktok-marketing-extras-ui-v1.js 时必须同步 bump 这里的 ?v=（懒加载不吃 versionLocalAssets）
  'tiktok-ads': ['/tiktok-ui-v1.js?v=20270102-sku-product-promo-fallback-v1', '/tiktok-marketing-extras-ui-v1.js?v=20261228-marketing-extras-v1'],
  'tiktok-health': ['/tiktok-ui-v1.js?v=20270102-sku-product-promo-fallback-v1'],
  'tiktok-creators': ['/tiktok-ui-v1.js?v=20270102-sku-product-promo-fallback-v1'],
  'tiktok-funnel': ['/tiktok-ui-v1.js?v=20270102-sku-product-promo-fallback-v1'],
  'tiktok-content': ['/tiktok-content-ui-v1.js?v=20261229-tiktok-content-v5'],
  'tiktok-promotions': ['/tiktok-promotions-ui-v1.js?v=20261229-tiktok-promo-flat-cols-v1'],
  'tiktok-openapi': ['/tiktok-openapi-ui-v1.js'],
});
async function ensureViewModules(view) {
  const mods = VIEW_MODULES[view];
  if (!mods) return;
  await Promise.all(mods.map(lazyLoadScript));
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

/**
 * 商品缩略图（全系统所有商品列共用）。
 * 图片来自 shopee_products.image_urls 第一张；没有图时显示灰底占位，不出现破图。
 * 有 productUrl 时点图在新标签打开商品页。
 */
function productThumbHtml(item, options) {
  const opts = options || {};
  const cls = opts.cls || 'product-thumb';
  const rawUrl = item
    ? String(item.imageUrl || item.coverImageUrl || item.coverUrl || item.thumbnail || '').trim()
    : '';
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : '';
  const rawLink = item && typeof item.productUrl === 'string' ? item.productUrl.trim() : '';
  const productUrl = /^https?:\/\//i.test(rawLink) ? rawLink : '';
  const body = url
    ? `<img class="${cls}" src="${escapeHtml(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.classList.add('is-broken')">`
    : `<span class="${cls} is-empty" aria-hidden="true"></span>`;
  if (!productUrl) return body;
  return `<a class="product-thumb-link" href="${escapeHtml(productUrl)}" target="_blank" rel="noopener noreferrer" tabindex="-1" title="打开商品页">${body}</a>`;
}

/** 商品列单元格内容：缩略图 + 原文字（nameHtml 已转义）。 */
function productCellHtml(item, nameHtml, options) {
  return `<span class="product-cell">${productThumbHtml(item, options)}<span class="product-cell-text">${nameHtml}</span></span>`;
}

window.productThumbHtml = productThumbHtml;
window.productCellHtml = productCellHtml;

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
  return d.toLocaleString(window.ShopeeI18n?.intlLocale?.() || (window.ShopeeI18n?.isEnglish?.() ? 'en-US' : 'zh-CN'), {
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

async function json(url, options = {}) {
  const attempts = Math.max(1, Math.floor(Number(options.attempts) || 1));
  const retryDelays = Array.isArray(options.retryDelaysMs) ? options.retryDelaysMs : [400, 1000, 2000];
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { accept: 'application/json' } });
      // ★ 隧道抖动时响应可能在半路断掉：response.json() 失败以前被吞成 {}，
      //   页面于是把「没收到数据」渲染成 0 / 空态，看起来像数据丢了。
      //   这里读到完整文本后再解析，截断的响应明确当作瞬时错误重试。
      const text = await response.text();
      let payload = {};
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch (parseError) {
          const error = new Error(`响应不完整（已收到 ${text.length} 字符）`);
          error.code = 'TRANSIENT_RESPONSE';
          throw error;
        }
      }
      if (!payload || typeof payload !== 'object') payload = {};
      if (response.status === 401 && payload.error === 'AUTH_REQUIRED') {
        location.href = `/login?return=${encodeURIComponent(location.pathname + location.search + location.hash)}`;
        throw new Error('AUTH_REQUIRED');
      }
      if (!response.ok) {
        const error = new Error(payload.message || `HTTP ${response.status}`);
        error.status = response.status;
        throw error;
      }
      return window.ShopeeCurrency?.hydrate(payload) || payload;
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isTransientGatewayError(error)) throw error;
      const delay = retryDelays[Math.min(attempt - 1, retryDelays.length - 1)] || 500;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}

/**
 * 高延迟公网链路提速：请求级去重 + 短 TTL 缓存。
 * 仅缓存只读分析 GET 接口；同步任务、健康检查、鉴权、导入预览类接口一律不缓存。
 * 同一 URL 的并发请求合并为一次网络往返，避免多个视图函数重复取同一份数据。
 */
const JSON_CACHE_TTL_MS = 20000;
const jsonResultCache = new Map();
const inflightJsonRequests = new Map();
const NON_CACHEABLE_JSON = /\/data\/sync-jobs|\/health|auth|login|oauth|token|preview|confirm|import|refresh|force/i;
function cacheableJsonUrl(url) {
  return typeof url === 'string'
    && url.startsWith('/api/shopee-analytics/')
    && !NON_CACHEABLE_JSON.test(url);
}
function cloneCachedJson(value) {
  if (value === null || typeof value !== 'object') return value;
  try {
    return typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value));
  } catch { return value; }
}
async function jsonCached(url, options = {}) {
  if (!cacheableJsonUrl(url) || options.cache === false) return json(url, options);
  const hit = jsonResultCache.get(url);
  if (hit && Date.now() - hit.at < JSON_CACHE_TTL_MS) return cloneCachedJson(hit.value);
  if (inflightJsonRequests.has(url)) return cloneCachedJson(await inflightJsonRequests.get(url));
  const task = json(url, options).then(value => {
    jsonResultCache.set(url, { at: Date.now(), value });
    return value;
  }).finally(() => inflightJsonRequests.delete(url));
  inflightJsonRequests.set(url, task);
  return cloneCachedJson(await task);
}

/**
 * 视图级短时缓存：导航切回 45 秒内的同一视图（且筛选 / 店铺未变）时直接复用已渲染内容，
 * 实现 0 网络往返秒切；刷新按钮、筛选变化、数据同步仍会强制重新取数并更新缓存。
 */
const VIEW_CACHE_TTL_MS = 45000;
const viewDataCache = new Map();
function viewCacheKey(view) {
  const relevant = {};
  for (const [k, v] of Object.entries(state)) {
    if (['view', 'loading', 'shops', 'tiktokShops', 'lastErpData', 'dataSources'].includes(k)) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') relevant[k] = v;
  }
  relevant.startDate = $('#startDate')?.value || '';
  relevant.endDate = $('#endDate')?.value || '';
  relevant.countryFilter = $('#countryFilter')?.value || '';
  relevant.brandFilter = $('#brandFilter')?.value || '';
  relevant.shopSelect = $('#shopSelect')?.value || '';
  return JSON.stringify([view, relevant]);
}
function viewCacheValid(view) {
  const hit = viewDataCache.get(viewCacheKey(view));
  return Boolean(hit && Date.now() - hit.at < VIEW_CACHE_TTL_MS);
}
function viewCacheRemember(key, ok) {
  if (ok) viewDataCache.set(key, { at: Date.now() });
  else viewDataCache.delete(key);
}
function viewCacheHitOrClear(allowCache) {
  if (allowCache && viewCacheValid(state.view)) return true;
  if (!allowCache) jsonResultCache.clear();
  return false;
}

/**
 * 网关瞬时错误判定 —— 公网隧道抖动（Cloudflare 几秒断连）时的 502/503/504、
 * 以及浏览器报告的网络错误。这类错误过一会儿就能恢复，不是业务失败。
 */
function isTransientGatewayError(error) {
  if (error && error.code === 'TRANSIENT_RESPONSE') return true;
  const status = Number(error && error.status);
  if (status === 502 || status === 503 || status === 504) return true;
  const message = String((error && error.message) || '');
  if (/^(HTTP )?50[234]$/i.test(message)) return true;
  if (/UPSTREAM_UNAVAILABLE|Bad Gateway|Service Unavailable|Gateway Time-?out/i.test(message)) return true;
  // fetch 本身的网络错误与读流的截断错误：
  // Chrome "Failed to fetch"、Safari "Load failed"、Firefox "NetworkError"、undici "terminated"
  if (/Failed to fetch|Load failed|NetworkError|network error|network connection was lost|terminated|ERR_CONTENT_LENGTH_MISMATCH|body stream/i.test(message)) return true;
  return false;
}

async function postJson(url, body, options = {}) {
  const attempts = Math.max(1, Math.floor(Number(options.attempts) || 1));
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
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
      if (!response.ok) {
        const error = new Error(payload.message || payload.error || `HTTP ${response.status}`);
        error.status = response.status;
        throw error;
      }
      return window.ShopeeCurrency?.hydrate(payload) || payload;
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isTransientGatewayError(error)) throw error;
      // 只对网关瞬时错误重试（同一请求体，调用方需保证幂等，例如带 request_id）
      await new Promise(resolve => setTimeout(resolve, Math.min(2000, 500 * (2 ** (attempt - 1)))));
    }
  }
  throw lastError;
}

let healthRetryTimer = null;

async function checkHealth() {
  const badge = $('#healthBadge');
  try {
    // ★ 公网隧道偶发 502 / 响应截断时，不能因为一次失败就把徽章永久标红：
    //   先做瞬时错误重试，成功后自动清掉后台自愈轮询。
    const health = await jsonCached('/api/shopee-analytics/health', {
      attempts: 4,
      retryDelaysMs: [300, 800, 1500],
    });
    if (badge) {
      badge.textContent = '只读分析服务正常';
      badge.className = 'health ok';
    }
    if (healthRetryTimer) {
      clearInterval(healthRetryTimer);
      healthRetryTimer = null;
    }
    // 服务器说了它这一版是哪一版，页面拿它跟自己比 ——
    // 对不上就说明浏览器给的是缓存里的旧脚本。
    warnIfPageIsStale(health && health.scriptRevision);
    return true;
  } catch {
    if (badge) {
      badge.textContent = '分析服务不可用';
      badge.className = 'health bad';
    }
    // ★ 保底自愈：服务恢复后无需手动刷新页面，徽章会自动变回正常。
    if (!healthRetryTimer) {
      healthRetryTimer = setInterval(() => { checkHealth(); }, 8000);
      if (typeof healthRetryTimer.unref === 'function') healthRetryTimer.unref();
    }
    return false;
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
  // ★ 「全部店铺」：空值代表跨店汇总，放在第一项（与各 TikTok 页签自己的店铺下拉一致）。
  const allSelected = !state.tiktokShopId ? ' selected' : '';
  const allOption = `<option value=""${allSelected}>全部店铺（${shops.length} 家）</option>`;
  select.innerHTML = allOption + shops.map(shop => {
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
  const data = await jsonCached('/api/shopee-analytics/shops');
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

function releaseHiddenHeavyViews(nextView, prevView) {
  // 命中视图短时缓存时保留隐藏表格的 DOM，切回即可秒显；缓存过期再释放内存。
  const keepAds = prevView === 'ads' && viewCacheValid('ads');
  const keepErp = prevView === 'erp' && viewCacheValid('erp');
  if (!keepAds && (nextView !== 'ads' || $('#view-ads')?.classList.contains('hidden'))) {
    const manual = $('#manualAdRows'); if (manual) manual.innerHTML = '';
    const auto = $('#autoAdRows'); if (auto) auto.innerHTML = '';
  }
  if (!keepErp && (nextView !== 'erp' || $('#view-erp')?.classList.contains('hidden'))) {
    const discounts = $('#erpDiscountRows'); if (discounts) discounts.innerHTML = '';
    const vouchers = $('#erpVoucherRows'); if (vouchers) vouchers.innerHTML = '';
  }
}

function switchView(view) {
  // ★ 侧边栏「流量诊断」是「广告诊断 / 流量漏斗 / 店铺诊断」三个页签的入口。
  //   点击它默认打开「广告诊断」页签；真正的 state.view 仍是 ads / funnel / store。
  if (view === 'traffic') view = 'ads';
  const prevView = state.view;
  releaseHiddenHeavyViews(view, prevView);
  state.view = view;
  document.body.dataset.view = view;
  const globalFilter = document.querySelector('.app-main > .filter-card.multi-filter');
  if (globalFilter) globalFilter.hidden = view === 'tiktok-orders';
  // ★ 侧边栏「流量诊断」在这三个页签下都要保持高亮。
  $$('.side-item[data-view]').forEach(button =>
    button.classList.toggle('active',
      button.dataset.view === view || (button.dataset.view === 'traffic' && isTrafficView(view)))
  );
  $$('.view-section').forEach(section => section.classList.add('hidden'));
  $(`#view-${view}`).classList.remove('hidden');
  // ★ 流量诊断页签栏：只在这三个页签下显示，并高亮当前页签。
  syncTrafficTabs(view);
  // ★ 从别的长页面切进 ERP 时回到顶部，避免停在原页面的滚动位置。
  if (view === 'erp' && window.scrollY > 0) window.scrollTo({ top: 0 });
  // ★ 健康大盘的快捷周期在切视图时写回顶部日期，保证筛选条件不丢。
  if (view === 'health') {
    const healthState = window.ShopeeHealthDashboard?.getState?.();
    if (healthState && healthState.quickDays) {
      const end = new Date();
      const start = new Date(end.getTime() - (Number(healthState.quickDays) - 1) * 86400000);
      $('#startDate').value = start.toISOString().slice(0, 10);
      $('#endDate').value = end.toISOString().slice(0, 10);
    }
  }
  // ★ 顶部「店铺」框的内容跟着页签换 ——
  //   Shopee 页签是 Shopee 店铺，TikTok 页签是已接入的 TikTok 店铺。
  renderShopOptions();
  updateSingleShopPrompts();
  // ★ 设置页默认打开「平台接入」页签：首次进入设置页时按需加载并挂载平台接入模块，
  //   否则默认面板会是空的。open() 内部会回调 switchView('settings')，
  //   用 modal 是否已挂载作守卫，避免递归。
  if (view === 'settings' && !document.querySelector('#platformConnectionsModal')) {
    const openPlatform = () => {
      if (!document.querySelector('.settings-tab[data-settings-tab="platform"]')?.classList.contains('is-active')) return;
      window.ShopeePlatformConnections?.open?.();
    };
    if (window.ShopeePlatformConnections?.open) openPlatform();
    else lazyLoadScript('/platform-connections-ui-v1.js?v=20261225-platform-connections-v23').then(openPlatform);
  }
  loadCurrentView({ allowCache: true });
  if (!isTikTokView(view)) document.querySelector('#tiktokFreshnessBar')?.classList.add('hidden');
  // ★ 告诉别的模块「切页了」——
  //   有些表是按页读的（访客数据的导入历史就在数据状态页里），
  //   它们自己决定要不要跟着读一次。
  window.dispatchEvent(new CustomEvent('shopee:view-changed', { detail: { view } }));
}

/** 流量诊断下三个页签共用的视图名：广告诊断 / 流量漏斗 / 店铺诊断。 */
const TRAFFIC_TAB_VIEWS = ['ads', 'funnel', 'store'];
function isTrafficView(view) {
  return TRAFFIC_TAB_VIEWS.includes(view);
}

/**
 * 流量诊断页签栏（广告诊断 / 流量漏斗 / 店铺诊断）的显隐与高亮。
 * 只有在这三个页签下才显示，高亮跟着 state.view 走。
 */
function syncTrafficTabs(view) {
  const tabs = document.querySelector('#trafficTabs');
  if (!tabs) return;
  const shown = isTrafficView(view);
  tabs.classList.toggle('hidden', !shown);
  if (!shown) return;
  tabs.querySelectorAll('[data-traffic-tab]').forEach(button => {
    const on = button.dataset.trafficTab === view;
    button.classList.toggle('active', on);
    button.setAttribute('aria-selected', on ? 'true' : 'false');
    button.setAttribute('tabindex', on ? '0' : '-1');
  });
}

function updateSingleShopPrompts() {
  const shop = selectedShop();

  $('#storeShopPrompt').classList.toggle('hidden', Boolean(shop));
  $('#storeDetail').classList.toggle('hidden', !shop);

  // 广告诊断在“全部店铺”时展示跨店汇总；单店明细仍由用户明确选择店铺后显示。
  $('#adsShopPrompt').classList.add('hidden');
  $('#adsGrid').classList.remove('hidden');

  // 流量漏斗与广告诊断一样，未选单店时展示筛选范围内所有店铺的汇总。
  const funnelHasTargets = Boolean(shop) || filteredShops().length > 0;
  $('#funnelShopPrompt').classList.toggle('hidden', funnelHasTargets);
  $('#funnelPanel').classList.toggle('hidden', !funnelHasTargets);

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

  const data = await jsonCached(`/api/shopee-analytics/overview?${params}`);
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
  return `<article class="store-contribution-card ${tone}"><h3>${title}</h3><div class="store-contribution-list">${rows.slice(0,3).map(item => `<div><span class="store-contribution-item">${productThumbHtml(item)}<span><strong>${escapeHtml(item.itemSku || ('#' + item.itemId))}</strong><small>${escapeHtml(item.itemName || '')}</small></span></span><b class="${Number(item.salesDelta) >= 0 ? 'positive' : 'negative'}">${Number(item.salesDelta) >= 0 ? '+' : ''}${formatMoney(item.salesDelta, currency)}</b></div>`).join('')}</div></article>`;
}

/**
 * 补经营结果那五项的入口 —— 卖家中心「店铺数据」报表导入。
 *
 * ★ 原来这个徽标点进「平台接入」的 OAuth 授权，
 *   但缺的不是授权，是那份导出的报表。点下去要能真的把数补上。
 */
function openShopTrafficImport() {
  const opener = window.ShopeeTrafficImport?.open;
  if (opener) {
    opener(state.shops);
    return;
  }
  // 模块按 defer 加载；万一没就绪，带读者去数据状态页，那里有同一个入口。
  switchView('status');
  $('#openShopTrafficImportBtn')?.focus();
}

/** 已导入但周期对不上的 Product Card 区间，摆出来给读者核对。 */
function productCardPeriodText(periods) {
  const list = Array.isArray(periods) ? periods.slice(0, 4) : [];
  if (!list.length) return '库里暂无该店已导入的 Product Card 周期。';
  return `库里已导入的周期：${list.map(p => `${p.startDate} → ${p.endDate}（${num(p.rows)} 行）`).join('、')}。`;
}

function renderStoreDetail(data) {
  const shop = data.shop;
  const current = data.current || {};
  const diagnosis = data.diagnosis || {};
  const metrics = diagnosis.current || {};
  const changes = diagnosis.changes || {};
  const availability = data.dataAvailability || {};
  const primarySignal = diagnosis.primarySignal || null;
  const biMissing = !availability.shopBi;
  const pcMissing = !data.productCardExactPeriod;
  // 后端若还没升级到会返回 expectedDays 的版本，前端按所选周期自己算，
  // 否则会显示「缺 0 天 / 已覆盖 0/0 天」这种比不显示更糟的结论。
  const expectedDays = Number(availability.expectedDays || 0)
    || Math.round((Date.parse(`${data.endDate}T00:00:00Z`) - Date.parse(`${data.startDate}T00:00:00Z`)) / 86400000) + 1;
  const biDays = Number(availability.shopBiDays || 0);
  const periods = Array.isArray(data.productCardPeriods) ? data.productCardPeriods : [];
  const storeDetail = $('#storeDetail');
  if (storeDetail) {
    // 空列收起而不是铺满「—」：缺哪份报表由引导块说清，不占屏。
    storeDetail.classList.toggle('bi-missing', biMissing);
    storeDetail.classList.toggle('pc-missing', pcMissing);
  }

  $('#storeTitle').textContent = `${countryLabel(shop.countryCode, shop.countryName)} · ${shop.brandName || shop.brandCode} · ${shop.displayName}`;
  const storeContext = data.comparisonContext || {};
  $('#storeCompareSubtitle').textContent =
    `当前 ${data.startDate} → ${data.endDate}，对比上一等长周期 ${data.previousStartDate} → ${data.previousEndDate}。` +
    (storeContext.warning ? ` ⚠ ${storeContext.warning}` : '');

  const biStatus = $('#storeBiStatus');
  if (biStatus) {
    biStatus.textContent = availability.shopBi
      ? `店铺 BI 已覆盖 ${num(biDays)}/${num(expectedDays)} 天`
      : '店铺 BI 未同步';
    // 只有 1 天 BI 也算「已覆盖」，但拿它跟整周期广告比会低估，标成提醒色。
    const partialBi = availability.shopBi && expectedDays > 0 && biDays < expectedDays;
    biStatus.className = `pill ${availability.shopBi ? (partialBi ? 'warn' : 'good') : 'warn'}`;
    biStatus.classList.add('is-actionable');
    biStatus.setAttribute('role', 'button');
    biStatus.setAttribute('tabindex', '0');
    biStatus.title = partialBi
      ? `店铺 BI 只覆盖 ${num(biDays)}/${num(expectedDays)} 天 · 点击导入店铺数据报表`
      : '打开卖家中心店铺数据报表导入';
    biStatus.onclick = () => openShopTrafficImport();
    biStatus.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openShopTrafficImport();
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

  const summaryHost = $('#storeSummary');
  if (biMissing) {
    // 五项都来自同一份报表，整份没导入时不铺五个「—」，改由引导块说明怎么补。
    summaryHost.innerHTML = '';
    summaryHost.classList.add('hidden');
  } else {
    summaryHost.classList.remove('hidden');
    summaryHost.innerHTML = [
      portfolioKpi('销售额', moneyOrDash(metrics.sales, shop.currency), `较上期 ${changePct(changes.sales)}`, src('sales'), labelWithHint),
      portfolioKpi('订单', numOrDash(metrics.orders), `较上期 ${changePct(changes.orders)}`, src('orders'), labelWithHint),
      portfolioKpi('流量 · 商品点击', numOrDash(metrics.productClicks), `较上期 ${changePct(changes.productClicks)}`, src('productClicks'), labelWithHint),
      portfolioKpi('点击→订单', pctOrDash(metrics.clickToOrder), `较上期 ${changePct(changes.clickToOrder)}`, src('clickToOrder'), labelWithHint),
      portfolioKpi('客单价', moneyOrDash(metrics.aov, shop.currency), `较上期 ${changePct(changes.aov)}`, src('aov'), labelWithHint),
    ].join('');
  }

  // ★ 缺数时要给的是可执行的下一步，不是一个静态的「导出导入」标签。
  const guide = $('#storeDataGuide');
  if (guide) {
    if (biMissing) {
      const pcNote = pcMissing
        ? `<div class="store-guide-sub"><strong>SKU 贡献还缺精确周期</strong> —— 需要 ${escapeHtml(data.startDate)} → ${escapeHtml(data.endDate)} 与 ${escapeHtml(data.previousStartDate)} → ${escapeHtml(data.previousEndDate)} 两份起止日完全一致的 Product Card 报表。${escapeHtml(productCardPeriodText(periods))}</div>`
        : '';
      guide.innerHTML = `<div class="store-guide-head"><strong>经营结果待补数</strong><span class="metric-source pending" title="${escapeHtml(srcHints.pending || '')}">${escapeHtml(srcLabels.pending || '待导入')}</span><span class="pill warn">5 项指标待导入</span></div>'`
        + `<p>销售额、订单、流量 · 商品点击、点击→订单、客单价这 5 项来自<b>卖家中心「店铺数据（Shop Statistics）」报表</b>，开放平台接口取不到；当前周期 ${escapeHtml(data.startDate)} → ${escapeHtml(data.endDate)} 缺 ${escapeHtml(String(expectedDays))} 天。导入后这 5 项、「增长来源」与「广告 vs 非广告」拆分会自动补齐。</p>`
        + '<div class="store-guide-actions"><button type="button" class="primary" id="storeGuideImportBtn">导入店铺数据报表</button><span>支持 XLSX / CSV，可一次选多份；文件名需含店铺名以便自动认店</span></div>'
        + pcNote;
      guide.classList.remove('hidden');
      $('#storeGuideImportBtn')?.addEventListener('click', openShopTrafficImport);
    } else {
      guide.classList.add('hidden');
      guide.innerHTML = '';
    }
  }

  const driverRows = [
    { label:'流量 · 商品点击', value:numOrDash(metrics.productClicks), change:changes.productClicks, explanation:'判断是否先发生在进店/进商品流量端。' },
    { label:'转化 · 点击→订单', value:pctOrDash(metrics.clickToOrder), change:changes.clickToOrder, explanation:'有流量后，判断商品是否能把点击转成订单。' },
    { label:'价值 · 客单价', value:moneyOrDash(metrics.aov, shop.currency), change:changes.aov, explanation:'判断 GMV 变化是否来自产品结构、价格或优惠变化。' },
  ];
  const growthHost = $('#storeGrowthDrivers');
  if (biMissing) {
    // 三张「数据不足」卡压成一行，不再占掉半屏。
    growthHost.classList.add('is-inline-note');
    growthHost.innerHTML = '<div class="store-inline-note">经营数据未同步，暂无法判断增长来源；导入店铺数据报表后这里会自动恢复三项拆分。</div>';
  } else {
    growthHost.classList.remove('is-inline-note');
    growthHost.innerHTML = driverRows.map(row => driverCard(row.label,row.value,row.change,row.explanation)).join('');
  }
  const finiteDrivers = driverRows.filter(row => hasMetric(row.change)).sort((a,b) => Math.abs(Number(b.change)) - Math.abs(Number(a.change)));
  const growthVerdict = $('#storeGrowthVerdict');
  if (growthVerdict) {
    growthVerdict.textContent = finiteDrivers.length ? `同步变化最大：${finiteDrivers[0].label} ${changePct(finiteDrivers[0].change)}` : '经营数据未同步';
    growthVerdict.className = `pill ${finiteDrivers.length ? driverState(finiteDrivers[0].change).cls : 'warn'}`;
  }

  $('#storeAdMix').innerHTML = [
    portfolioKpi('广告花费', moneyOrDash(metrics.adExpense, shop.currency), `较上期 ${changePct(changes.adExpense)}`),
    portfolioKpi('广告 GMV', moneyOrDash(metrics.broadGmv, shop.currency), `较上期 ${changePct(changes.broadGmv)}`),
    portfolioKpi('广告 ROAS', hasMetric(metrics.adExpense) && Number(metrics.adExpense) > 0 ? roas(Number(metrics.broadGmv || 0) / Number(metrics.adExpense)) : '—'),
    // 这三项依赖总销售额，BI 缺失时整列不可用：收起而不是显示三个「—」。
    ...(biMissing ? [] : [
      portfolioKpi('广告花费占比', pctOrDash(metrics.adSpendRatio), hasMetric(current.adSpendRatioLimit) ? `经营约束 ≤ ${pct(current.adSpendRatioLimit)}` : ''),
      portfolioKpi('广告归因销售占比', pctOrDash(metrics.adGmvShare)),
      portfolioKpi('估算非广告归因销售', moneyOrDash(metrics.estimatedNaturalSales, shop.currency), `较上期 ${changePct(changes.estimatedNaturalSales)}`),
    ]),
  ].join('');
  const mixStatus = $('#storeAdMixStatus');
  const mixNote = $('#storeAdMixNote');
  if (!availability.shopBi) {
    mixStatus.textContent = '缺少 BI，暂停拆分';
    mixStatus.className = 'pill warn';
    mixNote.textContent = '广告花费、广告 GMV 和 ROAS 可用；但总销售额缺失，因此不计算广告占比和非广告销售。导入卖家中心店铺数据报表后自动补齐这三项。';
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
    contributionHost.innerHTML = `<div class="store-contribution-unavailable">需要当前周期（${escapeHtml(data.startDate)} → ${escapeHtml(data.endDate)}）和上一等长周期（${escapeHtml(data.previousStartDate)} → ${escapeHtml(data.previousEndDate)}）的 Product Card 数据，起止日必须与所选周期完全一致，才能计算 SKU 对店铺销售增长/下降的真实贡献。${escapeHtml(productCardPeriodText(periods))}</div>`;
  }

  const skus = data.skus || [];
  // ★ 没有精确 Product Card 时，这里列的是本期有广告数据的商品，不是全店 SKU 数。
  $('#storeSkuCount').textContent = pcMissing
    ? `${num(skus.length)} 个有广告数据的商品`
    : `${num(skus.length)} SKU`;
  const skuDiagnosis = data.skuDiagnosis || {};
  $('#storeSkuSubtitle').textContent = data.productCardExactPeriod
    ? `本期 Product Card 已匹配；店铺 CVR 中位数 ${skuDiagnosis.cvrMedian == null ? '—' : pct(skuDiagnosis.cvrMedian)}，${num(skuDiagnosis.attentionCount)} 个商品需要优先关注。`
    : `以下 ${num(skus.length)} 个商品来自本周期广告数据，不等于全店 SKU 数；当前周期没有精确 Product Card，先使用广告信号定位异常，不做 SKU 销售贡献结论。${productCardPeriodText(periods)}`;
  $('#storeSkuRows').innerHTML = skus.length
    ? skus.map(item => `<tr data-store-item="${item.itemId}"><td>${productCellHtml(item, `<div class="item-name"><strong>${escapeHtml(item.itemSku || ('#' + item.itemId))}</strong><small>${escapeHtml(item.itemName || '')}</small></div>`)}</td><td data-store-pc-col>${moneyOrDash(item.totalSales, shop.currency)}</td><td data-store-pc-col class="${hasMetric(item.salesDelta) ? (Number(item.salesDelta) >= 0 ? 'positive' : 'negative') : ''}">${hasMetric(item.salesDelta) ? ((Number(item.salesDelta) >= 0 ? '+' : '') + formatMoney(item.salesDelta, shop.currency)) : '—'}</td><td data-store-pc-col>${pctOrDash(item.totalConversionRate)}</td><td>${moneyOrDash(item.adExpense, shop.currency)}</td><td>${moneyOrDash(item.broadGmv, shop.currency)}</td><td>${hasMetric(item.broadRoas) ? roas(item.broadRoas) : '—'}</td><td title="${escapeHtml([item.primarySignal && item.primarySignal.detail,item.primarySignal && item.primarySignal.action].filter(Boolean).join(' '))}"><span class="pill ${signalClass(item.primarySignal)}">${escapeHtml(item.primarySignal && item.primarySignal.title || '—')}</span></td></tr>`).join('')
    : `<tr><td colspan="${pcMissing ? 5 : 8}" class="empty">当前周期没有商品层数据。</td></tr>`;

  const signals = diagnosis.signals || [];
  $('#storeSignalList').innerHTML = signals.map((signal,index) => `<article class="store-signal ${signal.severity || 'neutral'}"><div class="store-signal-rank">${String(index + 1).padStart(2,'0')}</div><div><span class="pill ${signalClass(signal)}">${escapeHtml(signal.title)}</span><p>${escapeHtml(signal.detail || '')}</p>${signal.action ? `<div class="signal-action"><strong>下一步</strong> ${escapeHtml(signal.action)}</div>` : ''}</div></article>`).join('') || '<div class="empty-inline">暂无可用诊断信号。</div>';

  $('#storeTrendRows').innerHTML = (data.daily || []).length
    ? data.daily.map(row => {
        const eventText = row.event ? (row.event.eventType === 'DOUBLE_DAY' ? '双日' : row.event.eventType === 'PAYDAY_25' ? '25日' : row.event.eventType) : '普通日';
        return `<tr><td>${escapeHtml(row.eventDate)}</td><td><span class="event-tag ${row.event ? 'special' : ''}">${escapeHtml(eventText)}</span></td><td data-store-bi-col>${moneyOrDash(row.sales, shop.currency)}</td><td data-store-bi-col>${numOrDash(row.orders)}</td><td data-store-bi-col>${numOrDash(row.productClicks)}</td><td data-store-bi-col>${pctOrDash(row.clickToOrder)}</td><td data-store-bi-col>${moneyOrDash(row.aov, shop.currency)}</td><td>${moneyOrDash(row.adExpense, shop.currency)}</td><td>${moneyOrDash(row.broadGmv, shop.currency)}</td><td>${hasMetric(row.broadRoas) && Number(row.adExpense) > 0 ? roas(row.broadRoas) : '—'}</td></tr>`;
      }).join('')
    : `<tr><td colspan="${biMissing ? 5 : 10}" class="empty">当前周期没有每日数据。</td></tr>`;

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
  const data = await jsonCached(`/api/shopee-analytics/shops/${shop.shopId}/detail?${params}`);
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
  const data = await jsonCached(`/api/shopee-analytics/campaigns?${params}`);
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
  const data = await jsonCached(`/api/shopee-analytics/funnel?${params}`);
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
    const products = await jsonCached(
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
  const data = await jsonCached(`/api/shopee-analytics/orders/summary?${params}`);
  window.ShopeeOrders?.render(data);
  await window.ShopeeOrders?.loadList();
  // 趋势 KPI 与地区分布是另外两个接口 —— 失败各自提示，不拖垮订单表。
  window.OrdersInsights?.load();
}

let shopContentRequestSeq = 0;
// ★ 内容页按页签 / 联盟子页签分片取数：整包近 10MB，隧道一抖就被截断，
//   页面于是把「没收到数据」渲染成 0 / 空态。这里按可见区域拆开请求，
//   每片成功就增量合并渲染；某片失败不清空别的片，并给出明确重试入口。
const SHOP_CONTENT_SECTIONS = [
  'video', 'live',
  'affiliate:overview', 'affiliate:partners', 'affiliate:contents', 'affiliate:conversions',
  'affiliate:open', 'affiliate:targeted', 'affiliate:optimization', 'affiliate:bills',
];
let shopContentCache = null;
let shopContentLoadedSections = new Set();
let shopContentErrors = {};

function mergeShopContent(base, patch) {
  if (!patch || typeof patch !== 'object') return base;
  // ★ 只把本次分片**声明**要返回的字段合并进来。
  //   旧实现先把 patch 的所有键整体盖到 base（全量浅拷贝）——
  //   分片响应里未请求的字段也是空数组（如 affiliate:bills 分片的 affiliateDaily=[]），
  //   于是后台补齐轻量分片时，把已加载的 affiliateDaily（联盟 GMV 等）抹成空。
  //   「联盟 GMV / 订单 / 销量全空、结算账单却有数」正是这个时序竞态。
  const fields = Array.isArray(patch.includedFields) && patch.includedFields.length
    ? patch.includedFields : Object.keys(patch);
  const merged = Object.assign({}, base || {});
  // totals 由后端按 includedFields 过滤过（每个分片只带自己那张表的条数），
  // 合并是安全的；键名不在声明里的 totals 不会出现。
  merged.totals = Object.assign({}, (base && base.totals) || {}, patch.totals || {});
  for (const key of fields) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) merged[key] = patch[key];
  }
  return merged;
}

function setShopContentLoading(loading) {
  const btn = $('#contentRefreshBtn');
  if (!btn) return;
  btn.disabled = Boolean(loading);
  btn.classList.toggle('is-loading', Boolean(loading));
  if (loading) btn.setAttribute('aria-busy', 'true');
  else btn.removeAttribute('aria-busy');
}

function updateShopContentErrorBanner() {
  const view = $('#view-content');
  if (!view || typeof document.createElement !== 'function') return;
  let banner = view.querySelector('#shopContentErrorBanner');
  const failed = Object.keys(shopContentErrors);
  if (!failed.length) {
    if (banner) banner.remove();
    return;
  }
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'shopContentErrorBanner';
    banner.className = 'shop-content-error-banner';
    banner.setAttribute('role', 'alert');
    banner.setAttribute('data-i18n-skip', '');
    view.insertBefore(banner, view.firstChild);
  }
  banner.textContent = '';
  const label = document.createElement('span');
  const labelMap = { video: '短视频', live: '直播', affiliate: '联盟营销' };
  const names = failed.map(key => labelMap[key.split(':')[0]] || key.split(':')[0]);
  label.textContent = `${names.join('、')}：`;
  const message = document.createElement('span');
  message.textContent = '数据读取失败（网络波动），已显示的内容不受影响。';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'ghost';
  retry.textContent = '重试读取';
  retry.addEventListener('click', () => loadShopContent({ sections: [...failed] }));
  banner.appendChild(label);
  banner.appendChild(message);
  banner.appendChild(retry);
}

async function loadShopContent(options = {}) {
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
  const seq = ++shopContentRequestSeq;
  if (options.reset !== false) {
    shopContentCache = null;
    shopContentLoadedSections = new Set();
    shopContentErrors = {};
  }
  const tab = window.ShopeeShopContent?.currentTab?.() || 'video';
  const activeSection = Array.isArray(options.sections) && options.sections.length ? null
    : (tab === 'affiliate'
      ? `affiliate:${window.ShopeeShopContent?.currentAffiliateSubtab?.() || 'overview'}`
      : tab);
  const targets = Array.isArray(options.sections) && options.sections.length
    ? [...options.sections]
    : [activeSection, ...SHOP_CONTENT_SECTIONS.filter(s => s !== activeSection)];
  const urlFor = section => {
    const scoped = new URLSearchParams(params);
    if (section) scoped.set('section', section);
    const scopedQuery = scoped.toString();
    return `/api/shopee-analytics/shop-content${scopedQuery ? `?${scopedQuery}` : ''}`;
  };
  const primaryOptions = { attempts: 5, retryDelaysMs: [300, 800, 2000, 4000] };
  const backgroundOptions = { attempts: 3, retryDelaysMs: [300, 1000] };
  const fetchSection = async (section, requestOptions) => {
    const data = await jsonCached(urlFor(section), requestOptions);
    if (seq !== shopContentRequestSeq) return false;
    shopContentCache = mergeShopContent(shopContentCache, data);
    shopContentLoadedSections.add(section);
    delete shopContentErrors[section];
    window.ShopeeShopContent?.render(shopContentCache);
    updateShopContentErrorBanner();
    return true;
  };

  setShopContentLoading(true);
  try {
    // ★ 当前可见页签先落地：只请求这一小片，渲染成功后立刻解除「读取中」。
    const first = targets.shift();
    if (first) {
      try {
        await fetchSection(first, primaryOptions);
      } catch (error) {
        if (seq === shopContentRequestSeq) {
          shopContentErrors[first] = error && error.message ? error.message : String(error);
          updateShopContentErrorBanner();
          // ★ 首屏分片失败时放回后台队列再试一次；隧道恢复后当前页签能自动补出数据，
          //   不必让用户点「重试读取」或整页刷新。
          targets.push(first);
        }
      }
    }
  } finally {
    if (seq === shopContentRequestSeq) setShopContentLoading(false);
  }
  // ★ 其余页签在后台逐片补齐；失败只记错误，不影响已显示的页签。
  (async () => {
    for (const section of targets) {
      if (seq !== shopContentRequestSeq) return;
      if (shopContentLoadedSections.has(section)) continue;
      try {
        await fetchSection(section, backgroundOptions);
      } catch (error) {
        if (seq === shopContentRequestSeq) {
          shopContentErrors[section] = error && error.message ? error.message : String(error);
          updateShopContentErrorBanner();
        }
      }
    }
  })();
}

// 切换联盟子页签时按需补拉该子页签；已经加载过的不再重复请求。
window.addEventListener('shopcontent:subtabchange', event => {
  if (state.view !== 'content') return;
  const subtab = event && event.detail && event.detail.subtab;
  if (!subtab) return;
  const section = `affiliate:${subtab}`;
  if (!shopContentLoadedSections.has(section)) {
    loadShopContent({ sections: [section], reset: false });
  }
});

async function loadShopHealth() {
  const filters = currentFilters();
  const params = new URLSearchParams();
  if (filters.country) params.set('country', filters.country);
  if (filters.brand) params.set('brand', filters.brand);
  if (filters.shopId) params.set('shop_id', filters.shopId);
  const query = params.toString();
  try {
    window.ShopeeHealthDashboard?.setLoading?.(true);
    const data = await jsonCached(`/api/shopee-analytics/shop-health${query ? `?${query}` : ''}`);
    lastHealthData = data;
    window.ShopeeHealthDashboard?.render(data);
    // 从 ERP 跳过来时弹窗可能先于健康数据打开，到了就补一次类型计数 / 店名。
    const modal = document.querySelector('#healthEventsModal');
    if (modal && !modal.classList.contains('hidden')) renderErpEventModal();
  } finally {
    window.ShopeeHealthDashboard?.setLoading?.(false);
  }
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
/**
 * 读 ERP 那一套能拿到的数据。
 *
 * ★ 概览与四张明细表分两个接口读：
 *   · /erp-capability          —— 能力清单、各店现状、合计（后端全量 SQL 聚合，不搬明细行）
 *   · /erp-capability/details  —— 退货 / 优惠券 / 折扣活动 / 绩效事件按需分页
 *   · /erp-capability/items    —— 单张券 / 单个活动的完整适用商品（点开时再取）
 * ★ 合计来自全表聚合，不再从被截断的明细里加 ——
 *   以前超过 500 单的店，单量是全量、退款金额只加了前 500 条。
 * ★ 日期区间 / 店铺筛选同时作用于合计与明细；能力覆盖（已拿到多少）仍是累计口径。
 */

// 日期按「店铺当地时区」显示：接口给了时区就用，没有按国家兜底。
const ERP_COUNTRY_TIMEZONES = {
  ID: 'Asia/Jakarta', MY: 'Asia/Kuala_Lumpur', TH: 'Asia/Bangkok', PH: 'Asia/Manila',
  SG: 'Asia/Singapore', VN: 'Asia/Ho_Chi_Minh', TW: 'Asia/Taipei', BR: 'America/Sao_Paulo',
  MX: 'America/Mexico_City',
};
const erpDateFormatters = new Map();

function erpTimeZone(value) {
  const text = String(value || '').trim();
  const candidate = text || 'UTC';
  if (erpDateFormatters.has(`tz:${candidate}`)) return candidate;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: candidate }).format(new Date());
  } catch (error) {
    return 'UTC';
  }
  return candidate;
}

/**
 * unix 秒 → YYYY-MM-DD（按店铺当地时区）。
 * ★ 以前按 UTC 截断：印尼 / 马来当地 00:00–07:00 的记录会显示成前一天。
 */
function erpDate(seconds, timeZone) {
  if (seconds === null || seconds === undefined || seconds === '') return '—';
  const date = new Date(Number(seconds) * 1000);
  if (Number.isNaN(date.getTime())) return '—';
  const tz = erpTimeZone(timeZone);
  let formatter = erpDateFormatters.get(tz);
  if (formatter === undefined) {
    try {
      formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      });
    } catch (error) {
      formatter = null;
    }
    erpDateFormatters.set(tz, formatter);
  }
  return formatter ? formatter.format(date) : date.toISOString().slice(0, 10);
}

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

/**
 * 店铺经营 BI 字段全集 —— 后端 /erp-capability 的 shop.bi 已返回 13 项，
 * 主表只放营业额 / 访客 / 下单转化率三项，其余十项在这里集中展开，
 * 避免把已经压过好多轮宽度的主表再撑开。
 * kind: money=原币金额 / pct=百分比 / count=计数。
 * ★ 这批数来自品牌主体（Brand Portal）的 principal 接口，不是 ERP 应用本身给的，
 *   展示时标注来源，免得读者误以为是 ERP 应用提供的。
 */
const ERP_BI_FIELDS = [
  { key: 'sales', label: '营业额', kind: 'money' },
  { key: 'orders', label: '订单数', kind: 'count' },
  { key: 'unitsSold', label: '销量', kind: 'count' },
  { key: 'productClicks', label: '商品点击', kind: 'count' },
  { key: 'productViews', label: '商品浏览', kind: 'count' },
  { key: 'uniqueVisitors', label: '访客数', kind: 'count' },
  { key: 'itemConversionRate', label: '商品转化率', kind: 'pct' },
  { key: 'orderConversionRate', label: '下单转化率', kind: 'pct' },
  { key: 'voucherSales', label: '优惠券销售额', kind: 'money' },
  { key: 'voucherBuyers', label: '用券买家数', kind: 'count' },
  { key: 'voucherUsageRate', label: '用券率', kind: 'pct' },
  { key: 'voucherCir', label: '券折扣率', kind: 'pct' },
  { key: 'voucherCost', label: '券成本', kind: 'money' },
];

/** 单个 BI 值按口径格式化：金额带原币、百分比、计数。 */
function erpBiValue(bi, field, currency) {
  const value = bi ? bi[field.key] : null;
  if (value === null || value === undefined || value === '') return '—';
  if (field.kind === 'money') return erpOriginalMoney(value, currency);
  if (field.kind === 'pct') return pctOrDash(value);
  return numOrDash(value);
}

/**
 * 卖家中心「店铺数据（Shop Statistics）」报表导入的 10 项扩展经营指标 ——
 * 后端已落库在 shopee_shop_bi_daily，之前仓储没有读出、前端也就没有展示。
 */
const ERP_BI_EXPORT_FIELDS = [
  { key: 'salesPerOrder', label: '客单价', kind: 'money' },
  { key: 'cancelledOrders', label: '取消订单数', kind: 'count' },
  { key: 'cancelledSales', label: '取消金额', kind: 'money' },
  { key: 'returnedOrders', label: '退货订单数', kind: 'count' },
  { key: 'returnedSales', label: '退货金额', kind: 'money' },
  { key: 'buyers', label: '买家数', kind: 'count' },
  { key: 'newBuyers', label: '新买家数', kind: 'count' },
  { key: 'existingBuyers', label: '老买家数', kind: 'count' },
  { key: 'potentialBuyers', label: '潜在买家数', kind: 'count' },
  { key: 'repeatPurchaseRate', label: '复购率', kind: 'pct' },
];

function erpBiGroupHtml(bi, currency, fields) {
  return fields.filter(field => {
    const value = bi[field.key];
    return value !== null && value !== undefined && value !== '';
  }).map(field => `<div class="erp-bi-row"><span>${escapeHtml(field.label)}</span><strong>${erpBiValue(bi, field, currency)}</strong></div>`).join('');
}

/** 一张「经营明细」展开面板：品牌主体 13 项 + 卖家中心导出 10 项，分别标注来源。 */
function erpBiDetailHtml(bi, currency) {
  if (!bi) return '<span class="apps-note-detail">这家店还没有经营数据</span>';
  const portalCells = erpBiGroupHtml(bi, currency, ERP_BI_FIELDS);
  const exportCells = erpBiGroupHtml(bi, currency, ERP_BI_EXPORT_FIELDS);
  if (!portalCells && !exportCells) return '<span class="apps-note-detail">这家店还没有经营数据</span>';
  return `<div class="erp-bi-panel">`
    + (portalCells
      ? `<div class="erp-bi-grid">${portalCells}</div><small class="erp-bi-source">数据来源：品牌主体（Brand Portal）经营接口，非 ERP 应用提供</small>`
      : '')
    + (exportCells
      ? `<div class="erp-bi-grid">${exportCells}</div><small class="erp-bi-source">数据来源：卖家中心「店铺数据（Shop Statistics）」报表导入</small>`
      : '')
    + `</div>`;
}

/** 优惠券按当前时间落在哪个阶段（start_time / end_time 是 unix 秒）。 */
function erpVoucherState(voucher, nowSeconds) {
  const start = Number(voucher.startTime);
  const end = Number(voucher.endTime);
  if (Number.isFinite(end) && end > 0 && nowSeconds > end) return 'ended';
  if (Number.isFinite(start) && start > 0 && nowSeconds < start) return 'upcoming';
  return 'ongoing';
}

// ── 文案表：平台返回的原值只做翻译，认不出的照原样显示 ─────────────
const ERP_EVENT_LABELS = {
  metric_source: '指标来源',
  penalty_point: '罚分',
  punishment: '处罚',
  listing_issue: '商品问题',
  late_order: '迟发订单',
};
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
const ERP_CAPABILITY_GOTO = {
  // ★ 退货明细已并入订单页（订单统计「只看退货退款」+ 订单卡片退货弹窗），
  //   ERP 能力项点「退货说明明细」直接跳到订单页并开启该筛选。
  returns: { view: 'orders', returnsOnly: true },
  vouchers: { section: 'vouchers' },
  discounts: { section: 'discounts' },
  // ★ 绩效与违规事件统一收敛到「店铺健康」页的弹窗 —— 能力项直接打开并带上类型。
  penalty: { view: 'health', openEvents: true, eventKind: 'penalty_point' },
  punishment: { view: 'health', openEvents: true, eventKind: 'punishment' },
  'listings-with-issues': { view: 'health', openEvents: true, eventKind: 'listing_issue' },
  'late-orders': { view: 'health', openEvents: true, eventKind: 'late_order' },
  'metric-source': { view: 'health', openEvents: true, eventKind: 'metric_source' },
  'account-health': { view: 'health' },
  'shop-traffic': { view: 'overview' },
  'product-traffic': { view: 'funnel' },
};

// ── 状态 ───────────────────────────────────────────────────────
let lastErpData = null;
// 店铺健康页最近一次 /shop-health 的返回 —— 事件弹窗要用它取店名 / 时区 / 类型计数。
let lastHealthData = null;
const erpFilterState = { voucher: 'all', discount: 'all', event: 'all' };
// ★ ERP 页只读优惠券与折扣两张明细；退货明细已并入订单页、事件表已并入店铺健康页
//   （ERP_SECTION_IDS.returns / events 仍保留给订单页与店铺健康页复用渲染函数）。
const ERP_DETAIL_SECTIONS = ['vouchers', 'discounts'];
const ERP_SECTION_IDS = {
  returns: {
    rows: 'erpReturnRows', count: 'erpReturnCount', search: 'erpReturnSearch',
    exportBtn: 'erpReturnExportBtn', pageSize: 'erpReturnPageSize',
    prev: 'erpReturnPrev', next: 'erpReturnNext', pager: 'erpReturnPagerInfo',
    panel: null, colspan: 8, empty: '当前筛选没有退货记录。',
  },
  vouchers: {
    rows: 'erpVoucherRows', count: 'erpVoucherCount', search: 'erpVoucherSearch',
    exportBtn: 'erpVoucherExportBtn', pageSize: 'erpVoucherPageSize',
    prev: 'erpVoucherPrev', next: 'erpVoucherNext', pager: 'erpVoucherPagerInfo',
    panel: 'erpVouchersPanel', colspan: 9, empty: '当前筛选没有优惠券。',
  },
  discounts: {
    rows: 'erpDiscountRows', count: 'erpDiscountCount', search: 'erpDiscountSearch',
    exportBtn: 'erpDiscountExportBtn', pageSize: 'erpDiscountPageSize',
    prev: 'erpDiscountPrev', next: 'erpDiscountNext', pager: 'erpDiscountPagerInfo',
    panel: 'erpDiscountsPanel', colspan: 17, empty: '当前筛选没有折扣活动。',
  },
  events: {
    rows: 'erpEventRows', count: 'erpEventCount', search: 'erpEventSearch',
    exportBtn: 'erpEventExportBtn', pageSize: 'erpEventPageSize',
    prev: 'erpEventPrev', next: 'erpEventNext', pager: 'erpEventPagerInfo',
    panel: null, colspan: 7, empty: '当前筛选没有绩效或违规事件。',
  },
};
const erpDetailState = {
  returns: { page: 0, size: 20, q: '', sort: 'createTime', order: 'desc', rows: [], total: 0, loading: false, error: null },
  vouchers: { page: 0, size: 20, q: '', sort: 'endTime', order: 'desc', rows: [], total: 0, loading: false, error: null },
  discounts: { page: 0, size: 20, q: '', sort: 'endTime', order: 'desc', rows: [], total: 0, loading: false, error: null },
  events: { page: 0, size: 20, q: '', sort: 'eventDate', order: 'desc', rows: [], total: 0, loading: false, error: null },
};
const erpSearchTimers = {};

/**
 * 从别处打开绩效与违规事件弹窗：
 *   · ERP 能力清单点「罚分 / 处罚 / 问题商品 / 迟发 / 指标明细」→ 带类型预筛；
 *   · ERP 页迁移说明按钮 → 不带类型；
 *   · 不修改顶部店铺 / 日期筛选，关闭弹窗后健康总览原样不动。
 */
function openHealthEvents({ kind = undefined, shopId = null } = {}) {
  const nextKind = kind === undefined ? 'all' : (kind || 'all');
  const nextShopId = shopId === null || shopId === undefined ? null : String(shopId);
  if (state.view !== 'health') switchView('health');
  openHealthEventsModal(nextShopId, { kind: nextKind });
}

/** 健康页「刷新」：重读概览；弹窗开着时顺带刷新其类型计数。 */
async function refreshHealthView() {
  const btn = document.querySelector('#healthRefreshBtn');
  if (btn) btn.disabled = true;
  try {
    await loadShopHealth();
    const modal = document.querySelector('#healthEventsModal');
    if (modal && !modal.classList.contains('hidden')) renderErpEventModal();
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    const notice = document.querySelector('#healthNotice');
    if (notice) {
      notice.classList.remove('hidden');
      notice.innerHTML = `<div class="health-source-note">读取失败：${escapeHtml(message)}</div>`;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

/** 原因列超过 3 行才显示「展开」按钮；按实际渲染高度判断，不按字符数猜。 */
function syncErpEventReasonToggles(root) {
  const scope = root || document;
  const details = scope.querySelectorAll?.('[data-erp-event-reason="1"]') || [];
  for (const detail of details) {
    const btn = detail.parentElement?.querySelector?.('[data-erp-event-reason-toggle]');
    if (!btn) continue;
    if (btn.getAttribute('aria-expanded') === 'true') {
      btn.classList.remove('hidden');
      continue;
    }
    const overflows = detail.scrollHeight > detail.clientHeight + 1;
    detail.classList.toggle('is-clamped', overflows);
    btn.classList.toggle('hidden', !overflows);
  }
}

/** 事件原因列的长文本默认折叠 3 行，可展开/收起，全文也可悬浮查看。 */
function toggleErpEventReason(target) {
  const btn = target && typeof target.closest === 'function'
    ? target.closest('[data-erp-event-reason-toggle]') : null;
  if (!btn) return false;
  const detail = btn.closest('td')?.querySelector('[data-erp-event-reason="1"]');
  const expanded = btn.getAttribute('aria-expanded') === 'true';
  btn.setAttribute('aria-expanded', String(!expanded));
  btn.textContent = expanded ? '展开' : '收起';
  detail?.classList.toggle('is-clamped', expanded);
  syncErpEventReasonToggles(btn.closest('td'));
  return true;
}

/** 事件表的店铺上下文（店名 / 国家 / 时区）—— 健康页取自 /shop-health 的 rows。 */
function healthEventShops() {
  if (lastHealthData && Array.isArray(lastHealthData.rows) && lastHealthData.rows.length) return lastHealthData.rows;
  return (lastErpData && lastErpData.shops) || [];
}

/** 事件类型下拉：累计各类型条数 —— 健康页取自 /shop-health 的 detailSummary。 */
function healthEventKinds() {
  if (lastHealthData && Array.isArray(lastHealthData.detailSummary) && lastHealthData.detailSummary.length) {
    return lastHealthData.detailSummary;
  }
  return (lastErpData && lastErpData.eventKinds) || [];
}

/** 当前顶部筛选 → 事件表的区间说明（表格标题用）。 */
function healthEventRange() {
  const filters = currentFilters();
  return { startDate: filters.startDate || null, endDate: filters.endDate || null, shopId: filters.shopId || null };
}

/** 店铺上下文：名称、国家标签、币种、时区 —— 四张明细表共用。 */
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
    timezone(shopId) {
      const shop = byId.get(Number(shopId));
      if (shop && shop.timezone) return shop.timezone;
      const code = shop && shop.countryCode ? String(shop.countryCode).toUpperCase() : '';
      return ERP_COUNTRY_TIMEZONES[code] || 'UTC';
    },
    /** 纯文本版本（导出 CSV 用，不带 HTML 标签）。 */
    text(shopId) {
      const shop = byId.get(Number(shopId));
      return {
        name: shop ? (shop.operatorLabel || shop.displayName || String(shopId)) : String(shopId),
        country: shop && shop.countryCode ? String(shop.countryCode) : '',
      };
    },
  };
}

/** 顶部筛选 → 查询参数（概览与明细共用同一套：国家、品牌、店铺、日期区间）。 */
function erpFilterParams() {
  const filters = currentFilters();
  const params = new URLSearchParams();
  if (filters.country) params.set('country', filters.country);
  if (filters.brand) params.set('brand', filters.brand);
  if (filters.shopId) params.set('shop_id', String(filters.shopId));
  if (filters.startDate) params.set('start_date', filters.startDate);
  if (filters.endDate) params.set('end_date', filters.endDate);
  return params;
}

/** 明细查询参数：在顶部筛选上叠加该表的搜索 / 排序 / 状态 / 分页。 */
function erpDetailParams(section) {
  const detail = erpDetailState[section];
  const params = erpFilterParams();
  params.set('section', section);
  params.set('limit', String(detail.size));
  params.set('offset', String(detail.page * detail.size));
  if (detail.q) params.set('q', detail.q);
  if (detail.sort) params.set('sort', detail.sort);
  if (detail.order) params.set('order', detail.order);
  if (section === 'vouchers' && erpFilterState.voucher !== 'all') params.set('state', erpFilterState.voucher);
  if (section === 'discounts' && erpFilterState.discount !== 'all') params.set('status', erpFilterState.discount);
  if (section === 'events' && erpFilterState.event !== 'all') params.set('kind', erpFilterState.event);
  return params;
}

function erpShowNotice(message, tone = 'info', selector = '#erpNotice') {
  const host = document.querySelector(selector);
  if (!host) return;
  host.textContent = message;
  host.className = `erp-notice ${tone}`;
}

function erpClearNotice(selector = '#erpNotice') {
  const host = document.querySelector(selector);
  if (!host) return;
  host.textContent = '';
  host.className = 'erp-notice hidden';
}

/** 当前区间文字 —— 概览卡片、表头、页头共用。 */
function erpRangeLabel(applied) {
  const start = applied && applied.startDate;
  const end = applied && applied.endDate;
  const shopId = applied && applied.shopId;
  const bits = [];
  if (start || end) bits.push(`${start || '最早'} ~ ${end || '最新'}`);
  if (shopId) bits.push(`店铺 #${shopId}`);
  return bits.length ? bits.join(' · ') : '全部时间';
}

/** 明细空态 / 加载中 / 失败：三种分开说，别都写「没有数据」。 */
function erpSectionPlaceholder(state, colspan, emptyText) {
  if (state.error) return `<tr><td class="empty" colspan="${colspan}">加载失败：${escapeHtml(state.error)}</td></tr>`;
  if (state.loading && !(state.rows || []).length) return `<tr><td class="empty" colspan="${colspan}">读取中…</td></tr>`;
  return `<tr><td class="empty" colspan="${colspan}">${escapeHtml(emptyText)}</td></tr>`;
}

/** 分页条 + 每页条数 + 上一页 / 下一页的显隐与事件。 */
function erpApplyPager(section, state) {
  const ids = ERP_SECTION_IDS[section];
  const total = Number(state.total) || 0;
  const size = Number(state.size) || 20;
  const start = total ? Math.min(state.page * size + 1, total) : 0;
  const end = Math.min(total, (state.page + 1) * size);
  const info = document.querySelector(`#${ids.pager}`);
  if (info) {
    info.textContent = state.loading
      ? '读取中…'
      : (total
        ? `第 ${erpNumber(start, 0)}–${erpNumber(end, 0)} 条 · 共 ${erpNumber(total, 0)} 条`
        : '共 0 条');
  }
  const prev = document.querySelector(`#${ids.prev}`);
  const next = document.querySelector(`#${ids.next}`);
  if (prev) prev.disabled = state.loading || state.page <= 0;
  if (next) next.disabled = state.loading || (state.page + 1) * size >= total;
  window.PageSize?.mount(`#${ids.pageSize}`, size, value => {
    state.size = value;
    state.page = 0;
    loadErpDetail(section);
  });
}

/** 表头排序箭头 —— 当前排序列显示 ↑ / ↓，其余 ↕。 */
function erpSyncSortHeaders(section) {
  const state = erpDetailState[section];
  // ★ 事件表在「店铺健康」页、其余三张在「ERP 数据」页 —— 按各自面板范围找表头。
  const ids = ERP_SECTION_IDS[section];
  const scope = document.querySelector(`#${ids.panel}`) || document;
  scope.querySelectorAll(`.erp-sort-btn[data-erp-section="${section}"]`).forEach(btn => {
    const active = btn.getAttribute('data-erp-sort') === state.sort;
    const arrow = btn.querySelector('.erp-sort-arrow');
    if (arrow) arrow.textContent = active ? (state.order === 'asc' ? '↑' : '↓') : '↕';
    const th = btn.closest('th');
    if (th) th.setAttribute('aria-sort', active ? (state.order === 'asc' ? 'ascending' : 'descending') : 'none');
  });
}

/** 搜索框 / 导出按钮 / 状态筛选的事件绑定 —— 每次渲染后重绑，幂等。 */
function erpBindSectionControls(section) {
  const ids = ERP_SECTION_IDS[section];
  const state = erpDetailState[section];
  const search = document.querySelector(`#${ids.search}`);
  if (search) {
    if (document.activeElement !== search) search.value = state.q;
    search.oninput = () => {
      clearTimeout(erpSearchTimers[section]);
      erpSearchTimers[section] = setTimeout(() => {
        const next = search.value.trim();
        if (next === state.q) return;
        state.q = next;
        state.page = 0;
        loadErpDetail(section);
      }, 300);
    };
  }
  const prev = document.querySelector(`#${ids.prev}`);
  if (prev) prev.onclick = () => {
    if (state.page > 0 && !state.loading) { state.page -= 1; loadErpDetail(section); }
  };
  const next = document.querySelector(`#${ids.next}`);
  if (next) next.onclick = () => {
    if (!state.loading && (state.page + 1) * state.size < state.total) { state.page += 1; loadErpDetail(section); }
  };
  const exportBtn = document.querySelector(`#${ids.exportBtn}`);
  if (exportBtn) exportBtn.onclick = () => erpExportSection(section);
}

/** 取一页明细并重画该表。 */
async function loadErpDetail(section) {
  const state = erpDetailState[section];
  // 每张表各记各的请求序号 —— 四张表并行加载，不能被彼此的最新序号顶掉。
  const requestId = (state.requestId || 0) + 1;
  state.requestId = requestId;
  state.loading = true;
  state.error = null;
  renderErpSection(section);
  try {
    const data = await jsonCached(`/api/shopee-analytics/erp-capability/details?${erpDetailParams(section).toString()}`);
    if (state.requestId !== requestId) return;
    state.rows = Array.isArray(data.rows) ? data.rows : [];
    state.total = Number(data.total) || 0;
    // 页码越界（删了筛选后页码还在后面）→ 退回最后一页重取。
    const maxPage = Math.max(0, Math.ceil(state.total / state.size) - 1);
    if (state.page > maxPage) {
      state.page = maxPage;
      state.loading = false;
      return loadErpDetail(section);
    }
  } catch (error) {
    if (state.requestId !== requestId) return;
    state.error = error && error.message ? error.message : String(error);
    state.rows = [];
    state.total = 0;
  } finally {
    if (state.requestId === requestId) {
      state.loading = false;
      renderErpSection(section);
    }
  }
}

function renderErpSection(section) {
  const state = erpDetailState[section];
  if (section === 'returns') renderErpReturns(state);
  else if (section === 'vouchers') renderErpVouchers(state);
  else if (section === 'discounts') renderErpDiscounts(state);
  else if (section === 'events') renderErpEvents(state);
}

/**
 * 读 ERP 概览 + 四张明细的第一页。
 * 刷新按钮与切到本页都走这里；国家 / 品牌 / 店铺 / 日期变化时也会重读。
 */
async function loadErpCapability({ details = true } = {}) {
  const buttons = document.querySelectorAll('#erpRefreshBtn, #shopeeErpRefreshBtn');
  buttons.forEach(button => {
    button.disabled = true;
    button.textContent = '刷新中…';
  });
  erpClearNotice();
  erpClearNotice('#shopeeErpNotice');
  // 刷新后旧的展开明细不能再用（数据可能已经变了）。
  erpItemsCache.clear();
  try {
    const query = erpFilterParams().toString();
    const data = await jsonCached(`/api/shopee-analytics/erp-capability${query ? `?${query}` : ''}`);
    renderErpCapability(data);
    // 概览到了再按同一套筛选读两张明细；设置页只读概览，不生成隐藏的重型表格。
    if (details) await Promise.all(ERP_DETAIL_SECTIONS.map(section => loadErpDetail(section)));
  } catch (error) {
    const message = `店铺活动读取失败：${error && error.message ? error.message : error}`;
    erpShowNotice(message, 'bad');
    erpShowNotice(message, 'bad', '#shopeeErpNotice');
  } finally {
    buttons.forEach(button => {
      button.disabled = false;
      button.textContent = '刷新';
    });
  }
}

// 平台接入 → Shopee 子页签切入时按需加载 ERP 数据概览（已加载过则直接复用）。
async function loadShopeeErpOverview() {
  if (!lastErpData) await loadErpCapability({ details: false });
  else renderErpCapability(lastErpData);
}
window.loadShopeeErpOverview = loadShopeeErpOverview;

// ── 应用类别的能力边界（平台接入 → Shopee 页签） ────────────────
// 这块说明材料只依赖 /erp-capability 的返回，不依赖 ERP 视图是否打开，
// 所以独立成函数：进平台接入的 Shopee 页签时也能单独渲染。
function renderShopeeApplicationLimits(data, capabilities) {
  const limitsHost = document.querySelector('#erpApplicationLimits');
  if (!limitsHost) return;
  const scopes = data.applicationCategoryScopes || [];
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

// 只读能力边界表，不触发 ERP 明细的分页请求。
async function loadShopeeCapabilityLimits() {
  const host = document.querySelector('#erpApplicationLimits');
  if (!host || host.querySelector('table')) return;
  try {
    const data = await jsonCached('/api/shopee-analytics/erp-capability');
    renderShopeeApplicationLimits(data, data.capabilities || []);
  } catch (error) {
    host.innerHTML = `<div class="apps-note">应用类别读取失败：${escapeHtml(error && error.message ? error.message : error)}</div>`;
  }
}
// 平台接入模块的 Shopee 子页签在切到该页时调用（已加载过则幂等跳过）。
window.loadShopeeCapabilityLimits = loadShopeeCapabilityLimits;

function renderErpCapability(data) {
  const capabilities = data.capabilities || [];
  const shops = data.shops || [];
  const totals = data.totals || {};
  lastErpData = data;
  const firstShop = shops[0] || null;
  if (firstShop) {
    applyApplicationNames(firstShop.applicationNames, firstShop.applicationCategories);
  }
  const rangeText = erpRangeLabel(data.appliedFilters || {});

  // ── 页头区间说明（ERP 明细页与平台接入 Shopee 概览各有一处） ───
  const hasRange = data.appliedFilters && (data.appliedFilters.startDate || data.appliedFilters.endDate || data.appliedFilters.shopId);
  const rangeCopy = hasRange
    ? `当前筛选：${rangeText}（合计与明细按筛选；能力覆盖为累计）`
    : '当前为全部时间（可用顶部日期区间筛选合计与明细；能力覆盖为累计）';
  document.querySelectorAll('#erpRangeNote, #shopeeErpRangeNote').forEach(note => {
    note.textContent = rangeCopy;
  });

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
      portfolioKpi('能力项', `${got} / ${capabilities.length}`, '已拿到 / 能拿到（累计）'),
      portfolioKpi('退货单', num(totals.returnCount || 0), rangeText),
      portfolioKpi('退货退款（折人民币）', refundCny,
        fxMissing.length ? `未配置汇率：${fxMissing.join('、')}` : `${rangeText} · 按当前汇率折算`),
      portfolioKpi('优惠券', num(totals.voucherCount || 0), `${rangeText} · 已用 ${num(totals.voucherUsed || 0)} 次`),
      portfolioKpi('折扣活动', num(totals.discountCount || 0), `${rangeText} · 进行中 ${num(totals.discountOngoing || 0)} 个`),
      portfolioKpi('绩效事件', num(totals.eventCount || 0), rangeText),
    ].join('');
    summary.classList.remove('hidden');
  }

  // ── 能力清单 ──────────────────────────────────────────────
  const capabilityRows = document.querySelector('#erpCapabilityRows');
  if (capabilityRows) {
    capabilityRows.innerHTML = capabilities.map(item => {
      const has = Number(item.totalDays) > 0;
      const amount = item.coverageLabel || `${item.shopsWithData || 0} 家 · ${erpNumber(item.totalDays || 0, 0)} 条`;
      const application = item.application || null;
      const label = application
        ? (APPLICATION_CATEGORY_LABELS[application] || item.applicationCategory || application)
        : '';
      // ★ 「缺了怎么办」要分清三件事：
      //   平台没这个端点（勾了也没有）/ 要勾接口权限 / 已同步。
      //   以前有数据的项也写着「要勾接口权限」—— 读者会照着去改一个根本没问题的配置。
      const info = item.endpointInfo || null;
      let remedy = '<span class="apps-note-detail">—</span>';
      if (info && info.unavailable) {
        remedy = `<span class="bound-tag manual">平台上没有这个端点</span>`
          + (info.note ? `<br /><span class="apps-note-detail">${escapeHtml(info.note)}</span>` : '');
        if (has) remedy = `<span class="bound-tag api">已同步</span><br />` + remedy;
      } else if (has) {
        remedy = '<span class="bound-tag api">已同步</span>';
      } else if (info && info.permissionPool && info.permissionPool.toLowerCase()) {
        remedy = `<span class="bound-tag manual">要勾接口权限</span>`
          + `<br /><span class="apps-note-detail">后台勾上 <code>${escapeHtml(info.permissionPool.toLowerCase())}</code></span>`;
      }
      const target = ERP_CAPABILITY_GOTO[item.key] || null;
      const nameHtml = target
        ? `<button type="button" class="erp-link-btn" data-erp-goto="${target.section ? 'section' : 'view'}" data-erp-target="${target.section || target.view}"${target.eventKind ? ` data-erp-event-kind="${target.eventKind}"` : ''}${target.openEvents ? ' data-erp-open-events="1"' : ''}${target.returnsOnly ? ' data-erp-returns-only="1"' : ''} title="查看对应数据">${escapeHtml(item.name)}</button>`
        : escapeHtml(item.name);
      return `<tr>
        <td class="apps-app">${nameHtml}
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

  // ── 应用类别的能力边界（系统设置 → Shopee 页签） ──────────
  renderShopeeApplicationLimits(data, capabilities);

  // ── 各店现在有的数 ────────────────────────────────────────
  const shopRows = document.querySelector('#erpShopRows');
  if (shopRows) {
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
        { key: 'biDetail', label: '经营明细' },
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
      const connected = Object.entries(apps)
        .filter(([, appState]) => appState === 'authorized' || appState === 'reauth_required')
        .map(([role]) => APPLICATION_DISPLAY_NAMES[role] || role);
      // ★ 空值语义要分得清：未接入 ERP 的店，ERP 那几列显示「—」而不是 0 ——
      //   「0 张券」与「没授权、根本没读到」是两件事。
      const erpReady = apps.ERP === 'authorized' || apps.ERP === 'reauth_required';
      const erpDash = '<span class="apps-note-detail" title="这家店未接入 ERP 应用">—</span>';
      const returns = shop.returns || null;
      const vouchers = shop.vouchers || { count: 0, used: 0 };
      const discounts = shop.discounts || { count: 0, ongoing: 0 };
      const cells = {
        country: escapeHtml(shop.countryCode || ''),
        brand: escapeHtml(shop.brandName || shop.brandCode || '—'),
        shop: `<span class="apps-app"><button type="button" class="erp-link-btn erp-shop-link" data-erp-shop-id="${escapeHtml(shop.shopId)}" title="只看这家店">${escapeHtml(name)}</button><small>#${escapeHtml(shop.shopId)}</small></span>`,
        apps: connected.length
          ? connected.map(role => `<span class="bound-tag api">${escapeHtml(role)}</span>`).join(' ')
          : '<span class="bound-tag manual">未接</span>',
        sales: bi && bi.sales !== null && bi.sales !== undefined
          ? `<span class="erp-cell-stack"><strong>${escapeHtml(erpNumber(bi.sales))}</strong><small>${escapeHtml(shop.currency || '')}</small></span>`
          : '—',
        visitors: bi ? numOrDash(bi.uniqueVisitors) : '—',
        conversion: bi ? pctOrDash(bi.orderConversionRate) : '—',
        // 经营明细：主表已放 3 项，这里用原生 details 展开品牌主体与卖家中心导出的全部有值字段，不撑宽主表。
        biDetail: bi
          ? `<details class="erp-bi-details"><summary title="品牌主体经营接口与卖家中心「店铺数据」报表导入的全部经营数据">展开 ${ERP_BI_FIELDS.length + ERP_BI_EXPORT_FIELDS.length} 项</summary>${erpBiDetailHtml(bi, shop.currency)}</details>`
          : '—',
        rating: erpReady ? (health ? numOrDash(health.shopRating) : '—') : erpDash,
        late: erpReady ? (health ? pctOrDash(health.lateShipmentRate) : '—') : erpDash,
        returns: erpReady
          ? (returns ? num(returns.returnCount || 0) : '0')
          : erpDash,
        refund: erpReady && returns && returns.refundTotalCny !== null && returns.refundTotalCny !== undefined
          ? `¥${erpNumber(returns.refundTotalCny)}`
          : (erpReady ? '—' : erpDash),
        vouchers: erpReady
          ? (vouchers.count
            ? `<span class="erp-cell-stack">${num(vouchers.count)} 张${vouchers.used ? `<small>已用 ${num(vouchers.used)} 次</small>` : ''}</span>`
            : '0')
          : erpDash,
        discounts: erpReady
          ? (discounts.count
            ? `<span class="erp-cell-stack">${num(discounts.count)} 个${discounts.ongoing ? `<small>进行中 ${num(discounts.ongoing)} 个</small>` : ''}</span>`
            : '0')
          : erpDash,
        events: erpReady
          ? (shop.eventCount ? num(shop.eventCount) : '0')
          : erpDash,
        date: date ? escapeHtml(String(date).slice(0, 10)) : '—',
      };
      return `<tr data-erp-shop="${escapeHtml(shop.shopId)}">${
        columns.map(column => `<td>${cells[column.key]}</td>`).join('')
      }</tr>`;
    }).join('') || `<tr><td class="empty" colspan="${columns.length}">当前筛选没有店铺。</td></tr>`;

    const head = document.querySelector('#erpShopHead');
    if (head) {
      head.innerHTML = `<tr>${columns.map(column =>
        `<th scope="col">${escapeHtml(column.label)}</th>`).join('')}</tr>`;
    }
  }
}

// ── 退货退款明细 ────────────────────────────────────────────
function renderErpReturns(data) {
  return renderErpReturnsInto(data, {});
}

// options.standalone=true 时给「订单页 · 退货退款」页签单独渲染一份：
// 用它自己的表体 / 计数节点，且不触碰 ERP 页的分页、排序与控件绑定。
function renderErpReturnsInto(data, options = {}) {
  const standalone = options.standalone === true;
  const host = document.querySelector(options.rowsSelector || '#erpReturnRows');
  if (!host) return;
  const ids = ERP_SECTION_IDS.returns;
  const ctx = erpShopContext(standalone ? (data.shops || []) : ((lastErpData && lastErpData.shops) || []));
  const rows = data.rows || data.returns || [];
  const count = document.querySelector(options.countSelector || '#erpReturnCount');
  if (count) {
    if (standalone) {
      const fx = (data.totals && data.totals.fx) || data.fx || {};
      const missing = fx.missingCurrencies || [];
      count.textContent = `共 ${erpNumber(data.total || rows.length, 0)} 单`
        + (missing.length ? ` · 未配置汇率：${missing.join('、')}（这些币种只显示原币）` : '');
    } else {
      const applied = (lastErpData && lastErpData.appliedFilters) || {};
      const missing = ((lastErpData && lastErpData.totals && lastErpData.totals.fx) || {}).missingCurrencies || [];
      count.textContent = `${erpRangeLabel(applied)} · 当前筛选 ${erpNumber(data.total || rows.length, 0)} 单`
        + (missing.length ? ` · 未配置汇率：${missing.join('、')}（这些币种只显示原币）` : '');
    }
  }
  host.innerHTML = rows.map(row => {
    const timezone = ctx.timezone(row.shopId);
    const currency = row.currency || ctx.currency(row.shopId);
    const statusLabel = ERP_RETURN_STATUS_LABELS[row.status] || row.status || '—';
    const statusTone = /ACCEPT|COMPLETED/.test(row.status || '') ? 'good'
      : /CANCEL|CLOSED|JUDGING/.test(row.status || '') ? 'muted' : '';
    const reasonLabel = row.reason ? (ERP_RETURN_REASON_LABELS[row.reason] || row.reason) : '—';
    const rawReason = row.reason && ERP_RETURN_REASON_LABELS[row.reason]
      ? `<small>${escapeHtml(row.reason)}</small>` : '';
    const textReason = String(row.textReason || '').trim();
    const note = textReason ? erpReasonCell(textReason) : '';
    const items = Array.isArray(row.items) ? row.items : [];
    const itemsHtml = items.length
      ? `<div class="erp-return-items">${items.map(item => {
        const name = item.name || (item.itemId ? `#${item.itemId}` : '—');
        const sku = item.variationSku || item.itemSku || '';
        const qty = item.quantity === null || item.quantity === undefined ? '—' : `${item.quantity} 件`;
        const price = item.itemPrice !== null && item.itemPrice !== undefined
          ? `<span class="erp-item-price">单价 ${escapeHtml(erpOriginalMoney(item.itemPrice, currency))}</span>` : '';
        const amount = item.refundAmount !== null && item.refundAmount !== undefined
          ? `<em>${erpOriginalMoney(item.refundAmount, currency)}</em>` : '';
        const imageUrl = typeof item.imageUrl === 'string' && /^https?:\/\//i.test(item.imageUrl.trim())
          ? item.imageUrl.trim() : '';
        const thumb = imageUrl
          ? `<img class="erp-return-thumb" src="${escapeHtml(imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.classList.add('is-broken')">`
          : '<span class="erp-return-thumb is-empty" aria-hidden="true"></span>';
        return `<div class="erp-return-item">${thumb}<div class="erp-return-item-main"><strong>${escapeHtml(name)}</strong>${sku ? `<small>${escapeHtml(sku)}</small>` : ''}<span>× ${escapeHtml(qty)}</span>${price}${amount}</div></div>`;
      }).join('')}</div>`
      : '<span class="apps-note-detail">没有商品行</span>';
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
      <td><span class="erp-cell-stack"><span>${escapeHtml(erpDate(row.createTime, timezone))}</span><small>更新 ${escapeHtml(erpDate(row.updateTime, timezone))}</small></span></td>
    </tr>`;
  }).join('') || erpSectionPlaceholder(data, ids.colspan, ids.empty);
  if (standalone) return;
  erpApplyPager('returns', data);
  erpSyncSortHeaders('returns');
  erpBindSectionControls('returns');
}

/** 原因说明：超过 90 字截断，点一下展开全文（不必靠悬停 —— 触屏也能看）。 */
function erpReasonCell(text) {
  if (text.length <= 90) return `<span class="erp-note-clamp">${escapeHtml(text)}</span>`;
  return `<button type="button" class="erp-note-toggle" data-erp-reason-toggle="1" aria-expanded="false" data-erp-reason-full="${escapeHtml(text)}" title="${escapeHtml(text)}">${escapeHtml(text.slice(0, 90))}… <span class="erp-note-more">展开</span></button>`;
}

// ── 券 / 折扣的完整适用商品清单（点开时按需取，一次全拉太重） ──────────
const erpItemsCache = new Map();

async function erpFetchItems(kind, shopId, targetId) {
  const key = `${kind}|${shopId}|${targetId}`;
  if (erpItemsCache.has(key)) return erpItemsCache.get(key);
  const params = new URLSearchParams({ kind, shop_id: String(shopId), id: String(targetId) });
  const data = await jsonCached(`/api/shopee-analytics/erp-capability/items?${params.toString()}`);
  const items = Array.isArray(data.items) ? data.items : [];
  erpItemsCache.set(key, items);
  return items;
}

function erpItemsPanelHtml(kind, items, currency) {
  if (!items.length) return '<span class="apps-note-detail">没有明细</span>';
  if (kind === 'voucher') {
    return `<div class="erp-item-list">${items.map(item => `<div class="erp-item-row">${productThumbHtml(item)}
      <strong>${escapeHtml(item.itemName || `#${item.itemId}`)}</strong>
      ${item.itemSku ? `<small>SKU ${escapeHtml(item.itemSku)}</small>` : ''}
      ${item.itemStatus ? `<small>${escapeHtml(item.itemStatus)}</small>` : ''}
    </div>`).join('')}</div>`;
  }
  return `<div class="erp-item-list">${items.map(item => `<div class="erp-item-row">${productThumbHtml(item)}
      <strong>${escapeHtml(item.itemName || `#${item.itemId}`)}</strong>
      ${item.modelName || (item.modelId && Number(item.modelId) !== 0) ? `<small>${escapeHtml(item.modelName || `规格 #${item.modelId}`)}</small>` : ''}
      ${item.itemSku ? `<small>SKU ${escapeHtml(item.itemSku)}</small>` : ''}
      <span>${erpOriginalMoney(item.originalPrice, currency)} → ${erpOriginalMoney(item.promotionPrice, currency)}</span>
      <small>促销库存 ${item.promotionStock === null || item.promotionStock === undefined ? '—' : escapeHtml(erpNumber(item.promotionStock))} · 常规库存 ${item.normalStock === null || item.normalStock === undefined ? '—' : escapeHtml(erpNumber(item.normalStock))}${item.purchaseLimit !== null && item.purchaseLimit !== undefined ? ` · 限购 ${escapeHtml(erpNumber(item.purchaseLimit, 0))}` : ''}</small>
    </div>`).join('')}</div>`;
}

let erpDiscountTableToken = 0;
const ERP_DISCOUNT_PREVIEW_ITEMS = 20;

function erpDiscountMergedRowHtml(discount, item, ctx, groupIndex, showDetailButton = false, hiddenItemCount = 0) {
  const timezone = ctx.timezone(discount.shopId);
  const currency = ctx.currency(discount.shopId);
  const statusLabel = ERP_DISCOUNT_STATUS_LABELS[discount.status] || discount.status || '—';
  const tone = discount.status === 'ongoing' ? 'good' : discount.status === 'expired' ? 'muted' : '';
  const stockText = value => (value === null || value === undefined ? '—' : erpNumber(value, 0));
  const productCell = item
    ? `<div class="erp-discount-item-cell">${productThumbHtml(item)}<div class="erp-discount-item-text"><strong>${escapeHtml(item.itemName || `#${item.itemId}`)}</strong>${item.modelName ? `<small>${escapeHtml(item.modelName)}</small>` : ''}${item.itemSku ? `<small>SKU ${escapeHtml(item.itemSku)}</small>` : ''}</div></div>`
    : '<span class="apps-note-detail">没有商品行</span>';
  return `<tr class="erp-discount-merged-row${groupIndex % 2 ? ' erp-discount-group-alt' : ''}">
    <td>${ctx.country(discount.shopId)}</td>
    <td><span class="apps-app">${escapeHtml(ctx.name(discount.shopId))}<small>#${escapeHtml(discount.shopId)}</small></span></td>
    <td><span class="erp-cell-stack"><strong>${escapeHtml(discount.name || '（未命名）')}</strong><small>#${escapeHtml(discount.discountId)}</small></span></td>
    <td><span class="erp-pill ${tone}">${escapeHtml(statusLabel)}</span></td>
    <td><span class="erp-cell-stack"><span>${escapeHtml(erpDate(discount.startTime, timezone))} ~</span><span>${escapeHtml(erpDate(discount.endTime, timezone))}</span></span></td>
    <td class="num"><span>${escapeHtml(erpNumber(discount.itemCount || 0, 0))} / ${escapeHtml(erpNumber(discount.skuCount || 0, 0))}</span>${showDetailButton ? `<button type="button" class="erp-expand-btn" data-erp-discount-open="1" data-erp-shop="${escapeHtml(discount.shopId)}" data-erp-id="${escapeHtml(discount.discountId)}">查看全部${hiddenItemCount > 0 ? `（另 ${escapeHtml(erpNumber(hiddenItemCount, 0))} 条）` : ''}</button>` : ''}</td>
    <td>${item ? escapeHtml(item.itemId) : '—'}</td>
    <td>${productCell}</td>
    <td>${item && item.modelId !== null && item.modelId !== undefined ? escapeHtml(item.modelId) : '—'}</td>
    <td>${item && item.modelName ? escapeHtml(item.modelName) : '—'}</td>
    <td>${item && item.itemSku ? escapeHtml(item.itemSku) : '—'}</td>
    <td class="num">${item ? erpOriginalMoney(item.originalPrice, currency) : '—'}</td>
    <td class="num">${item ? `<strong>${erpOriginalMoney(item.promotionPrice, currency)}</strong>` : '—'}</td>
    <td class="num">${item ? erpDiscountDetailOffText(item) : '—'}</td>
    <td class="num">${item ? stockText(item.promotionStock) : '—'}</td>
    <td class="num">${item ? stockText(item.normalStock) : '—'}</td>
    <td class="num">${item && item.purchaseLimit !== null && item.purchaseLimit !== undefined ? escapeHtml(erpNumber(item.purchaseLimit, 0)) : '—'}</td>
  </tr>`;
}

/** 收起所有已展开的适用商品浮层，并还原触发按钮文案与展开状态。 */
function erpCloseAllItemsPanels() {
  if (!document.querySelector('.erp-items-panel:not([hidden])')) return;
  document.querySelectorAll('.erp-expand-btn[data-erp-kind]').forEach((btn) => {
    const panel = btn.nextElementSibling;
    if (!panel || !panel.classList || !panel.classList.contains('erp-items-panel') || panel.hidden) return;
    panel.hidden = true;
    const label = btn.getAttribute('data-erp-label')
      || (btn.getAttribute('data-erp-kind') === 'voucher' ? '展开商品' : '展开全部明细');
    btn.textContent = label;
    btn.setAttribute('aria-expanded', 'false');
  });
}

/** 按触发按钮在视口中的位置摆放 fixed 浮层，尽量完整显示全部明细，超长时卡片内滚动。 */
function erpPositionItemsPanel(btn, panel) {
  const rect = btn.getBoundingClientRect();
  const margin = 12;
  const width = Math.min(440, Math.max(280, window.innerWidth - margin * 2));
  const spaceBelow = window.innerHeight - rect.bottom - margin;
  const spaceAbove = rect.top - margin;
  const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
  const maxHeight = Math.max(180, Math.min(560, openUp ? spaceAbove : spaceBelow));
  panel.style.width = `${width}px`;
  panel.style.maxHeight = `${maxHeight}px`;
  panel.style.left = `${Math.max(margin, Math.min(rect.right - width, window.innerWidth - width - margin))}px`;
  if (openUp) {
    panel.style.top = 'auto';
    panel.style.bottom = `${window.innerHeight - rect.top + 6}px`;
  } else {
    panel.style.bottom = 'auto';
    panel.style.top = `${rect.bottom + 6}px`;
  }
}

// 点击触发按钮 / 浮层以外的任意位置、滚动或缩放窗口、按 Esc，自动收起展开的商品清单。
// 用 capture 阶段的 pointerdown：即使某个外层容器阻止 click 冒泡也能可靠收起，
// 且在按钮自身 pointerdown 时不关闭，保证随后的 click 切换逻辑正常。
document.addEventListener('pointerdown', (event) => {
  const target = event.target;
  if (target && typeof target.closest === 'function' && target.closest('.erp-expand-wrap')) return;
  erpCloseAllItemsPanels();
}, true);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') erpCloseAllItemsPanels();
});
window.addEventListener('scroll', erpCloseAllItemsPanels, true);
window.addEventListener('resize', erpCloseAllItemsPanels);

async function erpItemsToggle(event) {
  const btn = event.target && typeof event.target.closest === 'function'
    ? event.target.closest('[data-erp-kind]') : null;
  if (!btn) return;
  const panel = btn.nextElementSibling;
  if (!panel || !panel.classList || !panel.classList.contains('erp-items-panel')) return;
  const kind = btn.getAttribute('data-erp-kind');
  const shopId = btn.getAttribute('data-erp-shop');
  const targetId = btn.getAttribute('data-erp-id');
  const label = btn.getAttribute('data-erp-label') || (kind === 'voucher' ? '展开商品' : '展开全部明细');
  if (!panel.hidden) {
    panel.hidden = true;
    btn.textContent = label;
    btn.setAttribute('aria-expanded', 'false');
    return;
  }
  // 同一时刻只保留一个浮层，避免多行商品清单互相覆盖
  erpCloseAllItemsPanels();
  btn.disabled = true;
  btn.setAttribute('aria-expanded', 'true');
  btn.textContent = '加载中…';
  try {
    const items = await erpFetchItems(kind, shopId, targetId);
    const ctx = erpShopContext((lastErpData && lastErpData.shops) || []);
    panel.innerHTML = erpItemsPanelHtml(kind, items, ctx.currency(shopId));
    erpPositionItemsPanel(btn, panel);
    panel.hidden = false;
    btn.textContent = `收起（${erpNumber(items.length, 0)} 条）`;
  } catch (error) {
    panel.innerHTML = '<span class="apps-note-detail">明细加载失败，请重试。</span>';
    erpPositionItemsPanel(btn, panel);
    panel.hidden = false;
    btn.textContent = label;
    btn.setAttribute('aria-expanded', 'false');
  } finally {
    btn.disabled = false;
  }
}

// ── 折扣活动「展开全部明细」弹窗 ──────────────────────────────
// 所有适用规格（原价 → 促销价、折扣、库存、限购）在弹窗里用固定列宽表格展示，
// 支持弹窗内搜索，不再把活动表的行内「示例」列撑高。
const erpDiscountDetailState = {
  items: [], currency: '', token: 0, trigger: null, shopId: '', discountId: '',
};

function erpDiscountDetailOffText(item) {
  const original = Number(item.originalPrice);
  const promo = Number(item.promotionPrice);
  if (!Number.isFinite(original) || original <= 0) return '—';
  if (item.promotionPrice === null || item.promotionPrice === undefined || !Number.isFinite(promo)) return '—';
  const off = (1 - promo / original) * 100;
  if (!Number.isFinite(off) || off <= 0.05) return '—';
  return `-${erpNumber(off, 1)}%`;
}

function erpDiscountDetailMetaHtml(row) {
  if (!row) return '';
  const ctx = erpShopContext((lastErpData && lastErpData.shops) || []);
  const timezone = ctx.timezone(row.shopId);
  const statusLabel = ERP_DISCOUNT_STATUS_LABELS[row.status] || row.status || '—';
  const tone = row.status === 'ongoing' ? 'good' : row.status === 'expired' ? 'muted' : '';
  return `<span class="erp-discount-detail-name">${escapeHtml(row.name || '（未命名）')}</span>
    <span class="erp-discount-detail-chip">${escapeHtml(ctx.name(row.shopId))} <small>#${escapeHtml(row.shopId)}</small></span>
    <span class="erp-discount-detail-chip">${escapeHtml(erpDate(row.startTime, timezone))} ~ ${escapeHtml(erpDate(row.endTime, timezone))}</span>
    <span class="erp-pill ${tone}">${escapeHtml(statusLabel)}</span>`;
}

function erpDiscountDetailRowHtml(item, currency) {
  const name = item.itemName || `#${item.itemId}`;
  const model = item.modelName || (item.modelId && Number(item.modelId) !== 0 ? `#${item.modelId}` : '');
  const sku = item.itemSku ? `SKU ${item.itemSku}` : '';
  const stockText = value => (value === null || value === undefined ? '—' : erpNumber(value, 0));
  return `<tr>
    <td class="erp-discount-detail-item"><div class="erp-discount-item-cell">${productThumbHtml(item)}<div class="erp-discount-item-text"><strong>${escapeHtml(name)}</strong>${model ? `<small>${escapeHtml(model)}</small>` : ''}${sku ? `<small class="erp-discount-item-sku">${escapeHtml(sku)}</small>` : ''}</div></div></td>
    <td class="num">${erpOriginalMoney(item.originalPrice, currency)}</td>
    <td class="num"><strong>${erpOriginalMoney(item.promotionPrice, currency)}</strong></td>
    <td class="num">${erpDiscountDetailOffText(item)}</td>
    <td class="num">${stockText(item.promotionStock)}</td>
    <td class="num">${stockText(item.normalStock)}</td>
    <td class="num">${item.purchaseLimit === null || item.purchaseLimit === undefined ? '—' : escapeHtml(erpNumber(item.purchaseLimit, 0))}</td>
  </tr>`;
}

function erpDiscountDetailMatches(item, query) {
  if (!query) return true;
  return [item.itemName, item.modelName, item.itemSku, item.itemId, item.modelId]
    .some(value => value !== null && value !== undefined && String(value).toLowerCase().includes(query));
}

function erpDiscountItemsTableHtml(items, currency, emptyText = '没有明细') {
  const rows = items.length
    ? items.map(item => erpDiscountDetailRowHtml(item, currency)).join('')
    : `<tr><td colspan="7" class="erp-discount-detail-empty">${escapeHtml(emptyText)}</td></tr>`;
  return `<div class="erp-discount-detail-wrap"><table class="erp-discount-detail-table">
    <colgroup><col class="col-item"><col class="col-price"><col class="col-price"><col class="col-off"><col class="col-stock"><col class="col-stock"><col class="col-limit"></colgroup>
    <thead><tr>
      <th scope="col" data-no-sort>商品 / 规格</th>
      <th scope="col" class="num" data-no-sort>原价</th>
      <th scope="col" class="num" data-no-sort>促销价</th>
      <th scope="col" class="num" data-no-sort>折扣</th>
      <th scope="col" class="num" data-no-sort>促销库存</th>
      <th scope="col" class="num" data-no-sort>常规库存</th>
      <th scope="col" class="num" data-no-sort>限购</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function erpRenderDiscountDetail() {
  const body = document.querySelector('#erpDiscountDetailBody');
  if (!body) return;
  const sub = document.querySelector('#erpDiscountDetailSub');
  const search = document.querySelector('#erpDiscountDetailSearch');
  const items = erpDiscountDetailState.items;
  const query = String((search && search.value) || '').trim().toLowerCase();
  const visible = query ? items.filter(item => erpDiscountDetailMatches(item, query)) : items;
  if (sub) sub.textContent = `显示 ${erpNumber(visible.length, 0)} / ${erpNumber(items.length, 0)} 条明细`;
  body.innerHTML = erpDiscountItemsTableHtml(
    visible,
    erpDiscountDetailState.currency,
    query ? '没有匹配的明细' : '没有明细',
  );
}

async function erpLoadDiscountDetail() {
  const modal = document.querySelector('#erpDiscountDetailModal');
  const body = document.querySelector('#erpDiscountDetailBody');
  const sub = document.querySelector('#erpDiscountDetailSub');
  const search = document.querySelector('#erpDiscountDetailSearch');
  if (!modal || !body) return;
  const token = ++erpDiscountDetailState.token;
  const { shopId, discountId } = erpDiscountDetailState;
  if (sub) sub.textContent = '正在读取明细…';
  if (search) search.disabled = true;
  body.innerHTML = '<div class="erp-discount-detail-state">加载中…</div>';
  try {
    const items = await erpFetchItems('discount', shopId, discountId);
    if (token !== erpDiscountDetailState.token) return;
    erpDiscountDetailState.items = items;
    if (search) search.disabled = false;
    erpRenderDiscountDetail();
  } catch (error) {
    if (token !== erpDiscountDetailState.token) return;
    if (sub) sub.textContent = '明细加载失败，请重试。';
    body.innerHTML = '<div class="erp-discount-detail-state"><p>明细加载失败，请重试。</p><button type="button" class="ghost" data-erp-discount-retry="1">重试</button></div>';
  }
}

function erpOpenDiscountDetail(btn) {
  const modal = document.querySelector('#erpDiscountDetailModal');
  if (!modal) return;
  const shopId = btn.getAttribute('data-erp-shop') || '';
  const discountId = btn.getAttribute('data-erp-id') || '';
  const row = (erpDetailState.discounts.rows || []).find(item =>
    String(item.shopId) === String(shopId) && String(item.discountId) === String(discountId)) || null;
  const ctx = erpShopContext((lastErpData && lastErpData.shops) || []);
  erpDiscountDetailState.trigger = btn;
  erpDiscountDetailState.shopId = shopId;
  erpDiscountDetailState.discountId = discountId;
  erpDiscountDetailState.currency = ctx.currency(Number(shopId));
  erpDiscountDetailState.items = [];
  const meta = document.querySelector('#erpDiscountDetailMeta');
  if (meta) meta.innerHTML = erpDiscountDetailMetaHtml(row);
  const search = document.querySelector('#erpDiscountDetailSearch');
  if (search) search.value = '';
  modal.classList.remove('hidden');
  const closeBtn = document.querySelector('#closeErpDiscountDetailBtn');
  if (closeBtn && typeof closeBtn.focus === 'function') closeBtn.focus({ preventScroll: true });
  erpLoadDiscountDetail();
}

function erpCloseDiscountDetail() {
  const modal = document.querySelector('#erpDiscountDetailModal');
  if (!modal || modal.classList.contains('hidden')) return;
  erpDiscountDetailState.token += 1;
  modal.classList.add('hidden');
  const trigger = erpDiscountDetailState.trigger;
  erpDiscountDetailState.trigger = null;
  if (trigger && document.contains(trigger) && typeof trigger.focus === 'function') trigger.focus({ preventScroll: true });
}

function initErpDiscountDetailModal() {
  const modal = document.querySelector('#erpDiscountDetailModal');
  if (!modal) return;
  const closeBtn = document.querySelector('#closeErpDiscountDetailBtn');
  if (closeBtn) closeBtn.addEventListener('click', erpCloseDiscountDetail);
  modal.addEventListener('click', event => {
    if (event.target === modal) { erpCloseDiscountDetail(); return; }
    const retry = event.target.closest && event.target.closest('[data-erp-discount-retry]');
    if (retry) erpLoadDiscountDetail();
  });
  const search = document.querySelector('#erpDiscountDetailSearch');
  if (search) {
    search.addEventListener('input', () => {
      if (!erpDiscountDetailState.items.length && search.value.trim()) return;
      erpRenderDiscountDetail();
    });
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !modal.classList.contains('hidden')) erpCloseDiscountDetail();
  });
}

// ── 优惠券 ──────────────────────────────────────────────────
function renderErpVouchers(data) {
  const host = document.querySelector('#erpVoucherRows');
  if (!host) return;
  const ids = ERP_SECTION_IDS.vouchers;
  const ctx = erpShopContext((lastErpData && lastErpData.shops) || []);
  const rows = data.rows || [];
  const select = document.querySelector('#erpVoucherFilter');
  if (select) {
    select.value = erpFilterState.voucher;
    select.onchange = () => {
      erpFilterState.voucher = select.value;
      erpDetailState.vouchers.page = 0;
      loadErpDetail('vouchers');
    };
  }
  const count = document.querySelector('#erpVoucherCount');
  if (count) {
    const scope = ((lastErpData && lastErpData.details) || {}).vouchers || null;
    const breakdown = scope && scope.byState
      ? ` · 区间整体：进行中 ${num(scope.byState.ongoing || 0)} · 未开始 ${num(scope.byState.upcoming || 0)} · 已结束 ${num(scope.byState.ended || 0)}`
      : '';
    count.textContent = `${erpRangeLabel((lastErpData && lastErpData.appliedFilters) || {})} · 当前筛选 ${erpNumber(data.total || 0, 0)} 张${breakdown}`;
  }
  const now = Math.floor(Date.now() / 1000);
  host.innerHTML = rows.map(voucher => {
    const timezone = ctx.timezone(voucher.shopId);
    const currency = ctx.currency(voucher.shopId);
    const typeLabel = ERP_VOUCHER_TYPE_LABELS[voucher.voucherType]
      || (voucher.voucherType ? `类型 ${voucher.voucherType}` : '—');
    const rewardLabel = ERP_REWARD_TYPE_LABELS[voucher.rewardType]
      || (voucher.rewardType ? `奖励 ${voucher.rewardType}` : '—');
    // 平台券（管理员创建）与卖家自建券要分开 —— 后端 isAdmin 已带出。
    const adminTag = voucher.isAdmin === true
      ? '<span class="bound-tag api" title="平台/管理员创建的券">平台券</span>' : '';
    let face;
    if (voucher.rewardType === 1) face = `立减 ${erpOriginalMoney(voucher.discountAmount, currency)}`;
    else if (voucher.percentage !== null && voucher.percentage !== undefined) face = `${erpNumber(voucher.percentage)}% 折扣`;
    else face = '—';
    const minBasket = voucher.minBasketPrice ? `满 ${erpOriginalMoney(voucher.minBasketPrice, currency)}` : '无门槛';
    const cap = voucher.maxPrice ? `上限 ${erpOriginalMoney(voucher.maxPrice, currency)}` : '';
    // ★ 阶段以服务端判定为准（与筛选同一把尺）；旧数据没带时再按本地时间算。
    const rowState = voucher.state || erpVoucherState(voucher, now);
    const stateLabel = { ongoing: '进行中', upcoming: '未开始', ended: '已结束' }[rowState] || rowState;
    const tone = rowState === 'ongoing' ? 'good' : rowState === 'ended' ? 'muted' : '';
    const validityStart = erpDate(voucher.startTime, timezone);
    const validityEnd = erpDate(voucher.endTime, timezone);
    const quota = voucher.usageQuantity === null || voucher.usageQuantity === undefined
      ? '不限量' : erpNumber(voucher.usageQuantity, 0);
    // ★ 有效期拆成「开始 ~ / 结束」两行 + 状态独立一行：
    //   单行日期在固定列宽下会溢出到「发放 / 已用」列，和发放数字叠在一起。
    return `<tr>
      <td>${ctx.country(voucher.shopId)}</td>
      <td><span class="apps-app">${escapeHtml(ctx.name(voucher.shopId))}<small>#${escapeHtml(voucher.shopId)}</small></span></td>
      <td><span class="erp-cell-stack erp-voucher-type"><span>${escapeHtml(typeLabel)}</span><small>${escapeHtml(rewardLabel)}</small>${adminTag}</span></td>
      <td><span class="erp-cell-stack"><strong>${escapeHtml(voucher.voucherName || '（未命名）')}</strong><small class="erp-voucher-code">${escapeHtml(voucher.voucherCode || `#${voucher.voucherId}`)}</small></span></td>
      <td><span class="erp-cell-stack"><strong>${face}</strong></span></td>
      <td><span class="erp-cell-stack"><span>${escapeHtml(minBasket)}</span>${cap ? `<small>${escapeHtml(cap)}</small>` : ''}</span></td>
      <td><span class="erp-cell-stack erp-period"><span>${escapeHtml(validityStart)} ~</span><span>${escapeHtml(validityEnd)}</span><span class="erp-pill ${tone}">${escapeHtml(stateLabel)}</span></span></td>
      <td><span class="erp-cell-stack"><span>发放 ${escapeHtml(quota)}</span><small>已用 ${escapeHtml(erpNumber(voucher.currentUsage || 0, 0))}</small></span></td>
      <td>${voucher.itemCount
        ? `<span class="erp-expand-wrap"><button type="button" class="erp-expand-btn" aria-expanded="false" data-erp-kind="voucher" data-erp-shop="${escapeHtml(voucher.shopId)}" data-erp-id="${escapeHtml(voucher.voucherId)}" data-erp-label="展开 ${escapeHtml(erpNumber(voucher.itemCount, 0))} 个商品">展开 ${escapeHtml(erpNumber(voucher.itemCount, 0))} 个商品</button><div class="erp-items-panel" hidden></div></span>`
        : '<span class="apps-note-detail">全店通用</span>'}</td>
    </tr>`;
  }).join('') || erpSectionPlaceholder(data, ids.colspan, ids.empty);
  host.onclick = erpItemsToggle;
  erpApplyPager('vouchers', data);
  erpSyncSortHeaders('vouchers');
  erpBindSectionControls('vouchers');
}

// ── 折扣活动 ────────────────────────────────────────────────
function renderErpDiscounts(data) {
  const host = document.querySelector('#erpDiscountRows');
  if (!host) return;
  const ids = ERP_SECTION_IDS.discounts;
  const ctx = erpShopContext((lastErpData && lastErpData.shops) || []);
  const rows = data.rows || [];
  const select = document.querySelector('#erpDiscountFilter');
  if (select) {
    select.value = erpFilterState.discount;
    select.onchange = () => {
      erpFilterState.discount = select.value;
      erpDetailState.discounts.page = 0;
      loadErpDetail('discounts');
    };
  }
  const count = document.querySelector('#erpDiscountCount');
  if (count) {
    const scope = ((lastErpData && lastErpData.details) || {}).discounts || null;
    const breakdown = scope && scope.byStatus
      ? ` · 区间整体：进行中 ${num(scope.byStatus.ongoing || 0)} · 已结束 ${num(scope.byStatus.expired || 0)}`
      : '';
    count.textContent = `${erpRangeLabel((lastErpData && lastErpData.appliedFilters) || {})} · 当前筛选 ${erpNumber(data.total || 0, 0)} 个${breakdown}`;
  }
  const token = ++erpDiscountTableToken;
  const sectionEmpty = `<tr><td colspan="${ids.colspan}" class="erp-discount-detail-empty">${escapeHtml(ids.empty)}</td></tr>`;
  host.innerHTML = rows.length
    ? `<tr><td colspan="${ids.colspan}" class="erp-discount-detail-state">正在加载商品规格明细…</td></tr>`
    : erpSectionPlaceholder(data, ids.colspan, ids.empty);
  erpApplyPager('discounts', data);
  erpSyncSortHeaders('discounts');
  erpBindSectionControls('discounts');
  if (!rows.length) return;
  Promise.all(rows.map(async discount => {
    try {
      return { discount, items: discount.itemCount ? await erpFetchItems('discount', discount.shopId, discount.discountId) : [] };
    } catch (error) {
      return { discount, error: true, items: [] };
    }
  })).then(groups => {
    if (token !== erpDiscountTableToken) return;
    const merged = [];
    let detailCount = 0;
    groups.forEach((group, groupIndex) => {
      if (group.items.length) {
        detailCount += group.items.length;
        const previewItems = group.items.slice(0, ERP_DISCOUNT_PREVIEW_ITEMS);
        previewItems.forEach((item, itemIndex) => merged.push(erpDiscountMergedRowHtml(
          group.discount, item, ctx, groupIndex, itemIndex === 0,
          Math.max(0, group.items.length - ERP_DISCOUNT_PREVIEW_ITEMS),
        )));
      } else {
        const row = erpDiscountMergedRowHtml(group.discount, null, ctx, groupIndex)
          .replace('<span class="apps-note-detail">没有商品行</span>', `<span class="apps-note-detail">${group.error ? '明细加载失败，请刷新重试' : '没有商品行'}</span>`);
        merged.push(row);
      }
    });
    host.innerHTML = merged.join('') || sectionEmpty;
    host.onclick = event => {
      const button = event.target.closest && event.target.closest('[data-erp-discount-open]');
      if (button) erpOpenDiscountDetail(button);
    };
    host.setAttribute('aria-busy', 'false');
    const detailInfo = document.querySelector('#erpDiscountDetailTotal');
    if (detailInfo) detailInfo.textContent = ` · 当前页 ${erpNumber(detailCount, 0)} 条规格明细`;
  }).finally(() => {
    if (token === erpDiscountTableToken) host.setAttribute('aria-busy', 'false');
  });
  host.setAttribute('aria-busy', 'true');
}

// ── 绩效与违规事件 ──────────────────────────────────────────
function renderErpEvents(data) {
  const host = document.querySelector('#erpEventRows');
  if (!host) return;
  const ids = ERP_SECTION_IDS.events;
  // ★ 事件表在店铺健康页 —— 店名 / 时区 / 类型计数取自健康页刚读到的数据。
  const ctx = erpShopContext(healthEventShops());
  const rows = data.rows || [];
  const select = document.querySelector('#erpEventFilter');
  if (select) {
    // 类型下拉来自累计汇总（有哪几类、各多少条）。
    const kinds = healthEventKinds().slice();
    kinds.sort((a, b) => Number(b.count) - Number(a.count));
    if (erpFilterState.event !== 'all' && !kinds.some(entry => entry.kind === erpFilterState.event)) {
      erpFilterState.event = 'all';
    }
    const totalAll = kinds.reduce((sum, entry) => sum + (Number(entry.count) || 0), 0);
    select.innerHTML = [`<option value="all">全部类型（${erpNumber(totalAll, 0)}）</option>`]
      .concat(kinds.map(entry => `<option value="${escapeHtml(entry.kind)}">${escapeHtml(ERP_EVENT_LABELS[entry.kind] || entry.kind)}（${escapeHtml(erpNumber(entry.count, 0))}）</option>`))
      .join('');
    select.value = erpFilterState.event;
    select.onchange = () => {
      erpFilterState.event = select.value;
      erpDetailState.events.page = 0;
      loadErpDetail('events');
    };
  }
  const count = document.querySelector('#erpEventCount');
  if (count) {
    count.textContent = `${erpRangeLabel(healthEventRange())} · 当前筛选 ${erpNumber(data.total || 0, 0)} 条`;
  }
  host.innerHTML = rows.map(event => erpEventRowHtml(event, ctx, true)).join('')
    || erpSectionPlaceholder(data, ids.colspan, ids.empty);
  erpApplyPager('events', data);
  erpSyncSortHeaders('events');
  erpBindSectionControls('events');
}

/** 单条事件 → 表格行。列 class 与弹窗表头对齐，保证横向滚动时列宽稳定。 */
function erpEventRowHtml(event, ctx, showShop = true) {
  const cells = [];
  if (showShop) cells.push(`<td class="hev-col-shop">${escapeHtml(ctx.name(event.shopId))}</td>`);
  const reason = [];
  if (event.reasonCode) reason.push(`<span>原因码 ${escapeHtml(event.reasonCode)}</span>`);
  if (event.detail) {
    const detail = String(event.detail);
    reason.push(`<small class="erp-event-reason is-clamped" title="${escapeHtml(detail)}" data-erp-event-reason="1">${escapeHtml(detail)}</small>`);
    reason.push('<button type="button" class="erp-event-reason-toggle hidden" data-erp-event-reason-toggle="1" aria-expanded="false">展开</button>');
  }
  cells.push(
    `<td class="hev-col-date">${escapeHtml(String(event.eventDate || '').slice(0, 10))}</td>`,
    `<td class="hev-col-kind">${escapeHtml(ERP_EVENT_LABELS[event.kind] || event.kind)}</td>`,
    `<td class="hev-col-metric">${event.title
      ? `<span class="erp-cell-stack"><span>${escapeHtml(event.metricKey || '—')}</span><small>${escapeHtml(event.title)}</small></span>`
      : escapeHtml(event.metricKey || '—')}</td>`,
    `<td class="hev-col-reason">${reason.length ? `<span class="erp-cell-stack">${reason.join('')}</span>` : '—'}</td>`,
    `<td class="hev-col-order">${event.itemId
      ? productCellHtml(event, escapeHtml(event.orderSn || `#${event.itemId}`))
      : escapeHtml(event.orderSn || '—')}</td>`,
    `<td class="hev-col-severity">${escapeHtml(event.severity || '—')}</td>`,
  );
  return `<tr>${cells.join('')}</tr>`;
}

// ── 绩效与违规事件弹窗（健康表「事件 N 条 →」） ────────────────
// ★ 点健康表里某家店的「事件 N 条」不再跳到「绩效与违规事件」页签 ——
//   以前跳页签会顺手把顶部店铺筛选也换掉，看一眼事件却把整页上下文改了。
//   现在弹窗按这家店 + 当前顶部日期区间 / 国家 / 品牌去读，关闭后健康总览原样不动。
const erpEventModal = {
  shopId: null,
  page: 0, size: 20, q: '', kind: 'all',
  sort: 'eventDate', order: 'desc',
  rows: [], total: 0, loading: false, error: null, requestId: 0,
};

/** 弹窗查询参数：顶部筛选（国家 / 品牌 / 日期）之上叠加 clicked 店铺与该弹窗自己的搜索 / 类型 / 排序 / 分页。 */
function erpEventModalParams() {
  const params = erpFilterParams();
  params.set('section', 'events');
  // 「全部店铺」模式要显式清掉顶部店铺筛选，否则顶部选了单店就看不到全局事件。
  if (erpEventModal.shopId === null || erpEventModal.shopId === undefined || erpEventModal.shopId === '') {
    params.delete('shop_id');
  } else {
    params.set('shop_id', String(erpEventModal.shopId));
  }
  params.set('limit', String(erpEventModal.size));
  params.set('offset', String(erpEventModal.page * erpEventModal.size));
  if (erpEventModal.q) params.set('q', erpEventModal.q);
  if (erpEventModal.kind && erpEventModal.kind !== 'all') params.set('kind', erpEventModal.kind);
  if (erpEventModal.sort) params.set('sort', erpEventModal.sort);
  if (erpEventModal.order) params.set('order', erpEventModal.order);
  return params;
}

/** 这家店各类型事件的条数（取自 /shop-health 已读到的 events，不额外发请求）。 */
function erpEventModalKinds(shopId) {
  const events = lastHealthData && Array.isArray(lastHealthData.events) ? lastHealthData.events : [];
  const allShops = shopId === null || shopId === undefined || shopId === '';
  const counts = new Map();
  for (const event of events) {
    if (!allShops && String(event.shopId) !== String(shopId)) continue;
    const kind = event.kind || 'other';
    counts.set(kind, (counts.get(kind) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count);
}

/** 弹窗表格横向溢出时显示「左右滚动」提示，列宽超出视口时用户一眼能看到。 */
function syncHealthEventsScrollHint() {
  const wrap = document.querySelector('.health-events-modal-table');
  const hint = document.querySelector('#healthEventsModalScrollHint');
  if (!wrap || !hint) return;
  hint.classList.toggle('hidden', !(wrap.scrollWidth > wrap.clientWidth + 2));
}

/** 画弹窗当前状态（表头说明 / 筛选下拉 / 表格 / 分页条），不负责取数。 */
function renderErpEventModal() {
  const state = erpEventModal;
  const title = document.querySelector('#healthEventsModalTitle');
  const source = document.querySelector('#healthEventsModalSource');
  const host = document.querySelector('#healthEventsModalRows');
  if (!host) return;
  const ctx = erpShopContext(healthEventShops());
  const shops = healthEventShops();
  const showShop = state.shopId === null || state.shopId === undefined || state.shopId === '';
  const shop = showShop ? null : (shops || []).find(row => String(row.shopId) === String(state.shopId));
  const shopName = shop ? (shop.operatorLabel || shop.displayName || `Shop ${shop.shopId}`) : `店铺 #${state.shopId}`;
  if (title) title.textContent = `绩效与违规事件 · ${showShop ? '全部店铺' : shopName}`;
  if (source) {
    const filters = currentFilters();
    const range = erpRangeLabel({
      startDate: filters.startDate || null,
      endDate: filters.endDate || null,
      shopId: showShop ? null : state.shopId,
    });
    const countText = state.loading && !state.rows.length ? '读取中…' : `共 ${erpNumber(state.total, 0)} 条`;
    source.textContent = `${range} · ${countText}`;
  }
  const shopHead = document.querySelector('#healthEventsModalShopHead');
  if (shopHead) shopHead.classList.toggle('hidden', !showShop);
  document.querySelector('.health-events-table')?.classList.toggle('has-shop', showShop);
  const select = document.querySelector('#healthEventsModalFilter');
  if (select) {
    const kinds = erpEventModalKinds(state.shopId);
    // 健康数据还没到时 kinds 为空，别把跳转带入的类型预筛冲掉。
    if (kinds.length && state.kind !== 'all' && !kinds.some(entry => entry.kind === state.kind)) state.kind = 'all';
    const total = kinds.reduce((sum, entry) => sum + entry.count, 0);
    select.innerHTML = [`<option value="all">全部类型（${erpNumber(total, 0)}）</option>`]
      .concat(kinds.map(entry => `<option value="${escapeHtml(entry.kind)}">${escapeHtml(ERP_EVENT_LABELS[entry.kind] || entry.kind)}（${erpNumber(entry.count, 0)}）</option>`))
      .join('');
    select.value = state.kind;
    select.onchange = () => {
      state.kind = select.value;
      state.page = 0;
      loadErpEventModal();
    };
  }
  host.innerHTML = (state.rows || []).map(event => erpEventRowHtml(event, ctx, showShop)).join('')
    || erpSectionPlaceholder(state, showShop ? 7 : 6, showShop ? '当前筛选没有绩效或违规事件。' : '这家店当前筛选没有绩效或违规事件。');
  erpSyncHealthModalSortHeaders();
  syncHealthEventsScrollHint();
  syncErpEventReasonToggles(host);
  const size = Number(state.size) || 20;
  const total = Number(state.total) || 0;
  const start = total ? Math.min(state.page * size + 1, total) : 0;
  const end = Math.min(total, (state.page + 1) * size);
  const info = document.querySelector('#healthEventsModalPagerInfo');
  if (info) {
    info.textContent = state.loading
      ? '读取中…'
      : (total ? `第 ${erpNumber(start, 0)}–${erpNumber(end, 0)} 条 · 共 ${erpNumber(total, 0)} 条` : '共 0 条');
  }
  const prev = document.querySelector('#healthEventsModalPrev');
  const next = document.querySelector('#healthEventsModalNext');
  if (prev) prev.disabled = state.loading || state.page <= 0;
  if (next) next.disabled = state.loading || (state.page + 1) * size >= total;
  window.PageSize?.mount('#healthEventsModalPageSize', size, value => {
    if (state.size === value) return;
    state.size = value;
    state.page = 0;
    loadErpEventModal();
  });
}

/** 弹窗排序箭头 —— 当前排序列显示 ↑ / ↓，其余 ↕。 */
function erpSyncHealthModalSortHeaders() {
  const modal = document.querySelector('#healthEventsModal');
  if (!modal || typeof modal.querySelectorAll !== 'function') return;
  modal.querySelectorAll('.erp-sort-btn[data-health-modal-sort]').forEach(btn => {
    const active = btn.getAttribute('data-health-modal-sort') === erpEventModal.sort;
    const arrow = btn.querySelector('.erp-sort-arrow');
    if (arrow) arrow.textContent = active ? (erpEventModal.order === 'asc' ? '↑' : '↓') : '↕';
    const th = btn.closest('th');
    if (th) th.setAttribute('aria-sort', active ? (erpEventModal.order === 'asc' ? 'ascending' : 'descending') : 'none');
  });
}

/** 取弹窗当前页；requestId 防并发（连点分页 / 切筛选时丢弃过期响应）。 */
async function loadErpEventModal() {
  const state = erpEventModal;
  const requestId = (state.requestId || 0) + 1;
  state.requestId = requestId;
  state.loading = true;
  state.error = null;
  renderErpEventModal();
  try {
    const data = await jsonCached(`/api/shopee-analytics/erp-capability/details?${erpEventModalParams().toString()}`);
    if (state.requestId !== requestId) return;
    state.rows = Array.isArray(data.rows) ? data.rows : [];
    state.total = Number(data.total) || 0;
    const maxPage = Math.max(0, Math.ceil(state.total / state.size) - 1);
    if (state.page > maxPage) {
      state.page = maxPage;
      state.loading = false;
      return loadErpEventModal();
    }
  } catch (error) {
    if (state.requestId !== requestId) return;
    state.error = error && error.message ? error.message : String(error);
    state.rows = [];
    state.total = 0;
  } finally {
    if (state.requestId === requestId) {
      state.loading = false;
      renderErpEventModal();
    }
  }
}

/** 打开弹窗：只看这家店，筛选 / 搜索 / 页码重置。 */
function openHealthEventsModal(shopId, { kind = 'all' } = {}) {
  const modal = document.querySelector('#healthEventsModal');
  if (!modal) return;
  erpEventModal.shopId = shopId === null || shopId === undefined || shopId === '' ? null : String(shopId);
  erpEventModal.page = 0;
  erpEventModal.size = 20;
  erpEventModal.q = '';
  erpEventModal.kind = kind || 'all';
  erpEventModal.sort = 'eventDate';
  erpEventModal.order = 'desc';
  erpEventModal.rows = [];
  erpEventModal.total = 0;
  erpEventModal.error = null;
  erpEventModal.loading = true;
  modal.classList.remove('hidden');
  const search = document.querySelector('#healthEventsModalSearch');
  if (search) search.value = '';
  erpClearNotice('#healthEventsModalNotice');
  renderErpEventModal();
  loadErpEventModal().catch(() => {});
}

/** 关闭弹窗：隐藏并作废在途响应（避免关闭后回调又画回旧数据）。 */
function closeHealthEventsModal() {
  const modal = document.querySelector('#healthEventsModal');
  if (!modal) return;
  modal.classList.add('hidden');
  erpEventModal.requestId = (erpEventModal.requestId || 0) + 1;
  erpEventModal.loading = false;
}

/** 弹窗导出 CSV：按弹窗当前店铺 + 搜索 + 类型筛选分页取完。 */
async function erpExportEventModal() {
  const btn = document.querySelector('#healthEventsModalExportBtn');
  const noticeHost = '#healthEventsModalNotice';
  if (btn) { btn.disabled = true; btn.textContent = '导出中…'; }
  erpClearNotice(noticeHost);
  try {
    const pageSize = 500;
    const maxRows = 5000;
    const rows = [];
    let offset = 0;
    let total = 0;
    while (rows.length < maxRows) {
      const params = erpEventModalParams();
      params.set('limit', String(pageSize));
      params.set('offset', String(offset));
      const data = await jsonCached(`/api/shopee-analytics/erp-capability/details?${params.toString()}`);
      const batch = Array.isArray(data.rows) ? data.rows : [];
      total = Number(data.total) || 0;
      rows.push(...batch);
      offset += batch.length;
      if (!batch.length || offset >= total) break;
    }
    const capped = total > maxRows;
    const table = erpExportTable('events', rows.slice(0, maxRows));
    const stamp = new Date().toISOString().slice(0, 10);
    const scopeLabel = erpEventModal.shopId ? `店铺${erpEventModal.shopId}` : '全部店铺';
    erpDownloadCsv(`ERP-绩效事件-${scopeLabel}-${stamp}.csv`, table.head, table.body);
    if (capped) {
      erpShowNotice(`导出已截断：本次导出前 ${erpNumber(rows.length, 0)} 条，筛选内共 ${erpNumber(total, 0)} 条。请缩小日期区间或加搜索词后再导出。`, 'warn', noticeHost);
    } else {
      erpShowNotice(`已导出 ${erpNumber(rows.length, 0)} 条（ERP-绩效事件）。`, 'ok', noticeHost);
    }
  } catch (error) {
    erpShowNotice(`导出失败：${error && error.message ? error.message : error}`, 'bad', noticeHost);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '导出 CSV'; }
  }
}

/** 弹窗内控件（关闭 / 遮罩点击 / ESC / 搜索 / 分页 / 导出）—— 初始化时绑一次。 */
function bindHealthEventsModal() {
  const modal = document.querySelector('#healthEventsModal');
  if (!modal) return;
  const closeBtn = document.querySelector('#closeHealthEventsModalBtn');
  if (closeBtn) closeBtn.onclick = () => closeHealthEventsModal();
  modal.addEventListener('click', event => {
    if (toggleErpEventReason(event.target)) { event.stopPropagation(); return; }
    if (event.target === modal) closeHealthEventsModal();
  });
  const search = document.querySelector('#healthEventsModalSearch');
  if (search) {
    let timer = null;
    search.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const next = search.value.trim();
        if (next === erpEventModal.q) return;
        erpEventModal.q = next;
        erpEventModal.page = 0;
        loadErpEventModal();
      }, 300);
    };
  }
  const prev = document.querySelector('#healthEventsModalPrev');
  if (prev) prev.onclick = () => {
    if (erpEventModal.page > 0 && !erpEventModal.loading) {
      erpEventModal.page -= 1;
      loadErpEventModal();
    }
  };
  const next = document.querySelector('#healthEventsModalNext');
  if (next) next.onclick = () => {
    if (!erpEventModal.loading && (erpEventModal.page + 1) * erpEventModal.size < erpEventModal.total) {
      erpEventModal.page += 1;
      loadErpEventModal();
    }
  };
  const exportBtn = document.querySelector('#healthEventsModalExportBtn');
  if (exportBtn) exportBtn.onclick = () => erpExportEventModal();
  modal.querySelectorAll('.erp-sort-btn[data-health-modal-sort]').forEach(btn => {
    btn.onclick = () => {
      const key = btn.getAttribute('data-health-modal-sort');
      if (erpEventModal.sort === key) erpEventModal.order = erpEventModal.order === 'desc' ? 'asc' : 'desc';
      else { erpEventModal.sort = key; erpEventModal.order = 'desc'; }
      erpEventModal.page = 0;
      loadErpEventModal();
    };
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !modal.classList.contains('hidden')) closeHealthEventsModal();
  });
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', () => {
      syncHealthEventsScrollHint();
      syncErpEventReasonToggles();
    });
  }
}

// ── 导出 CSV（跟随当前筛选：搜索 / 状态 / 排序 / 日期区间） ──────────
function erpCsvCell(value) {
  return `"${String(value === null || value === undefined ? '' : value).replaceAll('"', '""')}"`;
}

function erpDownloadCsv(filename, head, rows) {
  const lines = [head.map(erpCsvCell).join(',')]
    .concat(rows.map(cells => cells.map(erpCsvCell).join(',')));
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

/** 分页取完当前筛选下的全部明细（每页 500，上限 5000 条并提示截断）。 */
async function erpFetchAllForExport(section) {
  const pageSize = 500;
  const maxRows = 5000;
  const rows = [];
  let offset = 0;
  let total = 0;
  while (rows.length < maxRows) {
    const params = erpDetailParams(section);
    params.set('limit', String(pageSize));
    params.set('offset', String(offset));
    const data = await jsonCached(`/api/shopee-analytics/erp-capability/details?${params.toString()}`);
    const batch = Array.isArray(data.rows) ? data.rows : [];
    total = Number(data.total) || 0;
    rows.push(...batch);
    offset += batch.length;
    if (!batch.length || offset >= total) break;
  }
  return { rows: rows.slice(0, maxRows), total, capped: total > maxRows };
}

function erpExportTable(section, rows) {
  const ctx = erpShopContext(section === 'events' ? healthEventShops() : ((lastErpData && lastErpData.shops) || []));
  if (section === 'returns') {
    return {
      head: ['国家', '店铺', '店铺ID', '退货单号', '订单号', '状态', '原因', '退款金额', '币种', '退款折人民币', '原因说明', '商品', '商品单价', '申请时间', '更新时间', '物流单号'],
      body: rows.map(row => {
        const tz = ctx.timezone(row.shopId);
        return [
          ctx.text(row.shopId).country, ctx.text(row.shopId).name, row.shopId,
          row.returnSn, row.orderSn,
          ERP_RETURN_STATUS_LABELS[row.status] || row.status,
          ERP_RETURN_REASON_LABELS[row.reason] || row.reason,
          row.refundAmount, row.currency,
          row.refundCny === null || row.refundCny === undefined ? '' : Number(row.refundCny).toFixed(2),
          row.textReason || '',
          (row.items || []).map(item => `${item.name || `#${item.itemId}`} × ${item.quantity === null ? '-' : item.quantity}`).join('；'),
          (row.items || []).map(item => item.itemPrice === null || item.itemPrice === undefined ? '' : item.itemPrice).join('；'),
          erpDate(row.createTime, tz), erpDate(row.updateTime, tz), row.trackingNumber || '',
        ];
      }),
    };
  }
  if (section === 'vouchers') {
    const now = Math.floor(Date.now() / 1000);
    return {
      head: ['国家', '店铺', '店铺ID', '券名', '券码', '类型', '奖励类型', '平台券', '面额/折扣', '最低消费', '上限', '生效日期', '失效日期', '状态', '发放量', '已用', '适用商品数'],
      body: rows.map(v => {
        const tz = ctx.timezone(v.shopId);
        const rowState = v.state || erpVoucherState(v, now);
        return [
          ctx.text(v.shopId).country, ctx.text(v.shopId).name, v.shopId,
          v.voucherName || '', v.voucherCode || '',
          ERP_VOUCHER_TYPE_LABELS[v.voucherType] || v.voucherType || '',
          ERP_REWARD_TYPE_LABELS[v.rewardType] || v.rewardType || '',
          v.isAdmin === true ? '平台券' : '',
          v.rewardType === 1 ? v.discountAmount : (v.percentage === null || v.percentage === undefined ? '' : `${v.percentage}%`),
          v.minBasketPrice, v.maxPrice,
          erpDate(v.startTime, tz), erpDate(v.endTime, tz),
          { ongoing: '进行中', upcoming: '未开始', ended: '已结束' }[rowState] || rowState,
          v.usageQuantity === null || v.usageQuantity === undefined ? '不限量' : v.usageQuantity,
          v.currentUsage || 0, v.itemCount || 0,
        ];
      }),
    };
  }
  if (section === 'discounts') {
    return {
      head: ['国家', '店铺', '店铺ID', '活动名', '活动ID', '状态', '开始日期', '结束日期', '商品行数', '商品数', '示例'],
      body: rows.map(d => {
        const tz = ctx.timezone(d.shopId);
        return [
          ctx.text(d.shopId).country, ctx.text(d.shopId).name, d.shopId,
          d.name || '', d.discountId,
          ERP_DISCOUNT_STATUS_LABELS[d.status] || d.status || '',
          erpDate(d.startTime, tz), erpDate(d.endTime, tz),
          d.itemCount || 0, d.skuCount || 0,
          (d.sample || []).map(item => `${item.name || item.modelName || ''} ${item.originalPrice ?? ''}→${item.promotionPrice ?? ''}`).join('；'),
        ];
      }),
    };
  }
  return {
    head: ['店铺', '店铺ID', '日期', '类型', '指标', '标题', '原因码', '详情', '订单号/商品', '严重程度'],
    body: rows.map(event => [
      ctx.text(event.shopId).name, event.shopId,
      String(event.eventDate || '').slice(0, 10),
      ERP_EVENT_LABELS[event.kind] || event.kind,
      event.metricKey || '', event.title || '',
      event.reasonCode || '', event.detail || '',
      event.orderSn || (event.itemId ? `#${event.itemId}` : ''),
      event.severity || '',
    ]),
  };
}

async function erpExportSection(section) {
  const ids = ERP_SECTION_IDS[section];
  const btn = document.querySelector(`#${ids.exportBtn}`);
  const noticeHost = '#erpNotice';
  if (btn) { btn.disabled = true; btn.textContent = '导出中…'; }
  erpClearNotice(noticeHost);
  try {
    const { rows, total, capped } = await erpFetchAllForExport(section);
    const table = erpExportTable(section, rows);
    const stamp = new Date().toISOString().slice(0, 10);
    const names = { returns: 'ERP-退货退款明细', vouchers: 'ERP-优惠券', discounts: 'ERP-折扣活动', events: 'ERP-绩效事件' };
    erpDownloadCsv(`${names[section]}-${stamp}.csv`, table.head, table.body);
    if (capped) {
      erpShowNotice(`导出已截断：本次导出前 ${erpNumber(rows.length, 0)} 条，筛选内共 ${erpNumber(total, 0)} 条。请缩小日期区间或加搜索词后再导出。`, 'warn', noticeHost);
    } else {
      erpShowNotice(`已导出 ${erpNumber(rows.length, 0)} 条（${names[section]}）。`, 'ok', noticeHost);
    }
  } catch (error) {
    erpShowNotice(`导出失败：${error && error.message ? error.message : error}`, 'bad', noticeHost);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '导出 CSV'; }
  }
}

// ── ERP 页内的点击联动（页签 / 排序 / 跳转 / 按店铺筛选 / 展开原因） ───
const ERP_TABS = {
  vouchers: 'erpPaneVouchers',
  discounts: 'erpPaneDiscounts',
};
const ERP_PANEL_TAB = {
  erpVouchersPanel: 'vouchers',
  erpDiscountsPanel: 'discounts',
};
let currentErpTab = 'vouchers';

function setErpTab(tab) {
  if (!Object.prototype.hasOwnProperty.call(ERP_TABS, tab)) return;
  if (tab !== 'discounts') { const rows = $('#erpDiscountRows'); if (rows) rows.innerHTML = ''; }
  if (tab !== 'vouchers') { const rows = $('#erpVoucherRows'); if (rows) rows.innerHTML = ''; }
  currentErpTab = tab;
  for (const [key, paneId] of Object.entries(ERP_TABS)) {
    const pane = document.getElementById(paneId);
    if (pane) pane.classList.toggle('hidden', key !== tab);
    const btn = document.querySelector(`#view-erp [data-erp-tab="${key}"]`);
    if (btn) {
      btn.classList.toggle('active', key === tab);
      btn.setAttribute('aria-selected', String(key === tab));
    }
  }
  const rows = document.querySelector(tab === 'discounts' ? '#erpDiscountRows' : '#erpVoucherRows');
  if (rows && !rows.children.length && lastErpData) loadErpDetail(tab).catch(() => {});
}

function erpScrollToPanel(panelId) {
  if (!panelId) return;
  const panel = document.querySelector(`#${panelId}`);
  if (!panel) return;
  // ★ 能力清单里的链接可能指向别的页签，先切过去再滚动高亮。
  const tab = ERP_PANEL_TAB[panelId];
  if (tab && tab !== currentErpTab) setErpTab(tab);
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  panel.classList.remove('erp-panel-flash');
  void panel.offsetWidth;
  panel.classList.add('erp-panel-flash');
}

function erpViewClick(event) {
  const target = event.target;
  if (!target || typeof target.closest !== 'function') return;
  if (toggleErpEventReason(target)) return;

  // ERP 页签切换（优惠券 / 商品折扣）。
  const erpTabBtn = target.closest('[data-erp-tab]');
  if (erpTabBtn) {
    setErpTab(erpTabBtn.getAttribute('data-erp-tab'));
    return;
  }

  // 健康表某店的「事件 N 条」→ 弹窗看这家店的事件（不改顶部筛选）。
  const shopEventsBtn = target.closest('[data-health-events-shop]');
  if (shopEventsBtn) {
    openHealthEventsModal(shopEventsBtn.getAttribute('data-health-events-shop'));
    return;
  }

  // 健康总览「查看全部事件」→ 弹窗带大盘当前店铺与日期上下文（多选店铺时退回全部）。
  const allEventsBtn = target.closest('[data-health-events-all]');
  if (allEventsBtn) {
    const hs = typeof window !== 'undefined' ? window.ShopeeHealthDashboard?.getState?.() : null;
    const shopId = hs && hs.shopIds && hs.shopIds.length === 1 ? hs.shopIds[0] : null;
    openHealthEventsModal(shopId);
    return;
  }

  // ERP 迁移说明按钮 → 直接打开事件弹窗。
  const openEventsBtn = target.closest('[data-erp-open-events]');
  if (openEventsBtn) {
    openHealthEvents({ kind: openEventsBtn.getAttribute('data-erp-event-kind') || null });
    return;
  }

  // 排序表头：同列再点切换升降序，换列从降序开始。
  const sortBtn = target.closest('[data-erp-sort]');
  if (sortBtn) {
    const section = sortBtn.getAttribute('data-erp-section');
    const key = sortBtn.getAttribute('data-erp-sort');
    const state = erpDetailState[section];
    if (state) {
      if (state.sort === key) state.order = state.order === 'asc' ? 'desc' : 'asc';
      else { state.sort = key; state.order = 'desc'; }
      state.page = 0;
      loadErpDetail(section);
    }
    return;
  }

  // 原因说明：点一下展开全文 / 收起。
  const reasonBtn = target.closest('[data-erp-reason-toggle]');
  if (reasonBtn) {
    const full = reasonBtn.getAttribute('data-erp-reason-full') || '';
    const expanded = reasonBtn.getAttribute('aria-expanded') === 'true';
    reasonBtn.setAttribute('aria-expanded', String(!expanded));
    if (expanded) {
      reasonBtn.innerHTML = `${escapeHtml(full.slice(0, 90))}… <span class="erp-note-more">展开</span>`;
    } else {
      reasonBtn.textContent = full;
    }
    return;
  }

  // 能力项 → 跳到对应明细表或对应页签。
  const gotoBtn = target.closest('[data-erp-goto]');
  if (gotoBtn) {
    const kind = gotoBtn.getAttribute('data-erp-goto');
    const panelOrView = gotoBtn.getAttribute('data-erp-target');
    if (kind === 'section') {
      const eventKind = gotoBtn.getAttribute('data-erp-event-kind');
      if (panelOrView === 'events') {
        // ★ 事件表已并入店铺健康页弹窗 —— 直接打开并带上类型。
        openHealthEvents({ kind: eventKind || null });
        return;
      }
      // 能力清单现在挂在「平台接入 → Shopee」，点明细链接要先回到 ERP 页再滚动。
      if (state.view !== 'erp') switchView('erp');
      erpScrollToPanel(ERP_SECTION_IDS[panelOrView].panel);
    } else if (panelOrView) {
      if (gotoBtn.hasAttribute('data-erp-open-events')) {
        openHealthEvents({ kind: gotoBtn.getAttribute('data-erp-event-kind') || null });
        return;
      }
      switchView(panelOrView);
      // ★ 从 ERP 能力清单「退货说明明细」跳到订单页时，顺手打开「只看退货退款」筛选。
      if (panelOrView === 'orders' && gotoBtn.getAttribute('data-erp-returns-only') === '1') {
        const returnsBtn = document.querySelector('#ordersReturnsOnlyBtn');
        if (returnsBtn && returnsBtn.getAttribute('aria-pressed') !== 'true') returnsBtn.click();
      }
    }
    return;
  }

  // 店铺名 → 顶部「店铺」筛选切到这家店（整页按它重读）。
  const shopBtn = target.closest('[data-erp-shop-id]');
  if (shopBtn) {
    const shopId = shopBtn.getAttribute('data-erp-shop-id');
    const select = document.querySelector('#shopSelect');
    if (select && shopId) {
      select.value = shopId;
      if (select.value === shopId) onShopChanged();
    }
  }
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
  const list = await jsonCached('/api/shopee-analytics/tiktok/shops');
  const shops = list.shops || [];
  state.tiktokShops = shops;

  // 记住上次看的店铺；主动选过「全部店铺」（空字符串）就保留跨店模式，
  // 只有初始未选（null）时才默认取第一家。
  const previous = state.tiktokShopId;
  if (previous === '' && shops.length) {
    state.tiktokShopId = '';
  } else {
    const selected = shops.find(shop => String(shop.shopId) === String(previous)) || shops[0];
    state.tiktokShopId = selected ? selected.shopId : null;
  }

  // ★ 「全部店铺」：空值代表跨店汇总，放在列表第一项；单店明细仍选具体店铺。
  const allSelected = !state.tiktokShopId ? ' selected' : '';
  const allOption = `<option value=""${allSelected}>全部店铺（${shops.length} 家）</option>`;
  const shopOptions = shops.map(shop => {
    // ★ 不再拼 regionGroup（ROW）—— 国家与店铺类型交给小字标记。
    const tagsApi = window.ShopTags;
    const selectedAttr = String(shop.shopId) === String(state.tiktokShopId) ? ' selected' : '';
    // ★ 标出平台 —— 跟顶部的「店铺」框保持一致的说法。
    return `<option value="${escapeHtml(shop.shopId)}"${selectedAttr}${tagsApi ? tagsApi.dataAttrs(shop) : ''}>[TikTok] Shop ${escapeHtml(shop.shopId)}</option>`;
  }).join('');
  const combinedOptions = shops.length ? (allOption + shopOptions) : '<option value="">尚未接入店铺</option>';
  for (const id of TIKTOK_SHOP_PICKERS) {
    const picker = document.querySelector('#' + id);
    if (picker) picker.innerHTML = combinedOptions;
  }
  // 顶部那个「店铺」框在 TikTok 页签里也跟着换 —— 它默认装的是 Shopee 店铺。
  renderShopOptions();
  return shops;
}

/** 授权 / 令牌类错误：给「去平台接入重新授权」的内联入口，而不是只报一句读取失败。 */
function isTikTokAuthError(error) {
  const text = String((error && (error.code || error.message)) || '').toUpperCase();
  return /AUTH|TOKEN|SCOPE|40130|UNAUTHORIZED|FORBIDDEN|EXPIRED|REAUTHORIZE/.test(text);
}

function tiktokNoticeHtml(title, detail, { reauth = false, retry = false } = {}) {
  return '<div class="tiktok-notice warn">'
    + `<strong>${escapeHtml(title)}</strong><span>${escapeHtml(detail || '')}</span>`
    + (reauth ? '<div class="tk-reauth-inline"><button class="ghost tk-reauth-btn" type="button" data-tiktok-reauth>去平台接入重新授权</button></div>' : '')
    + (retry ? '<div class="tk-reauth-inline"><button class="ghost tk-reauth-btn" type="button" data-tiktok-retry>重试</button></div>' : '')
    + '</div>';
}

function bindTiktokNoticeActions(notice, retryFn) {
  if (!notice) return;
  notice.querySelectorAll('[data-tiktok-reauth]').forEach(btn =>
    btn.addEventListener('click', goToPlatformConnections));
  if (typeof retryFn === 'function') {
    notice.querySelectorAll('[data-tiktok-retry]').forEach(btn =>
      btn.addEventListener('click', retryFn));
  }
}

/** 顶部统一新鲜度条：用已落库报表的覆盖天数与最新订单日说明数据新旧。 */
function renderTikTokFreshness(coverage, filters) {
  const bar = document.querySelector('#tiktokFreshnessBar');
  if (!bar) return;
  if (!isTikTokView(state.view) || !coverage || !state.tiktokShopId) {
    bar.classList.add('hidden');
    return;
  }
  const start = filters && filters.startDate;
  const end = filters && filters.endDate;
  const span = (start && end)
    ? Math.max(1, Math.round((new Date(`${end}T00:00:00Z`) - new Date(`${start}T00:00:00Z`)) / 86400000) + 1)
    : null;
  const covered = Number(coverage.coveredDayCount || 0);
  const missing = Array.isArray(coverage.missingDates) ? coverage.missingDates : [];
  const missingCount = Number(coverage.missingDayCount ?? missing.length) || missing.length;
  const complete = span ? covered >= span && !missingCount : !missingCount;
  const lastDate = coverage.lastOrderDate || coverage.firstOrderDate || '';
  const syncedThrough = coverage.syncedThrough || '';
  // 缺口直接点名日期（最多列 3 天，其余用「等 N 天」），悬停看完整清单。
  const missingText = missing.length
    ? (missing.length <= 3 ? missing.join('、') : `${missing.slice(0, 3).join('、')} 等 ${missing.length} 天`)
    : '';
  const badge = complete
    ? '<span class="tk-fresh-badge">数据完整</span>'
    : `<span class="tk-fresh-badge warn" title="${escapeHtml(missing.join('、'))}">${missingText ? '缺 ' + escapeHtml(missingText) : '存在缺口'}</span>`;
  bar.innerHTML = [
    `<span class="tk-fresh-title">TikTok · Shop ${escapeHtml(state.tiktokShopId)}</span>`,
    span ? `<span class="tk-fresh-item">区间 ${escapeHtml(start)} ~ ${escapeHtml(end)}（${span} 天）</span>` : '',
    `<span class="tk-fresh-item">已覆盖 ${covered}${span ? ` / ${span}` : ''} 天</span>`,
    lastDate ? `<span class="tk-fresh-item">最新订单日 ${escapeHtml(lastDate)}</span>` : '',
    syncedThrough ? `<span class="tk-fresh-item">订单同步至 ${escapeHtml(syncedThrough)}</span>` : '',
    badge,
    `<span class="tk-fresh-help">${complete ? '数据来自已落库报表' : '数据来自已落库报表；缺口可点页面内的「同步」补录'}</span>`,
  ].filter(Boolean).join('');
  bar.classList.remove('hidden');
}

/** 非经营数据页进入时，复用缓存或异步补一次覆盖度；不阻塞页面加载。 */
async function refreshTikTokFreshness() {
  if (!isTikTokView(state.view) || !state.tiktokShopId) {
    document.querySelector('#tiktokFreshnessBar')?.classList.add('hidden');
    return;
  }
  const filters = currentFilters();
  const cached = state.tiktokFreshness;
  if (cached && cached.shopId === String(state.tiktokShopId)
      && cached.startDate === filters.startDate && cached.endDate === filters.endDate
      && Date.now() - state.tiktokFreshnessAt < 60000) {
    renderTikTokFreshness(cached.coverage, filters);
    return;
  }
  // 经营数据页随 overview 一起拿 coverage，避免重复请求。
  if (state.view === 'tiktok') return;
  const params = new URLSearchParams();
  if (filters.startDate) params.set('start_date', filters.startDate);
  if (filters.endDate) params.set('end_date', filters.endDate);
  try {
    const data = await jsonCached(`/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/overview?${params}`);
    state.tiktokFreshness = {
      shopId: String(state.tiktokShopId),
      startDate: filters.startDate,
      endDate: filters.endDate,
      coverage: data.coverage || {},
    };
    state.tiktokFreshnessAt = Date.now();
    renderTikTokFreshness(data.coverage, filters);
  } catch {
    document.querySelector('#tiktokFreshnessBar')?.classList.add('hidden');
  }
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

  // ★ 选中的店铺：按 state.tiktokShopId 找回那一项；找不到就退回第一家。
  //   之前这里直接用了 selected.shopId，但 selected 是 loadTikTokShopList 里的局部变量 ——
  //   这个函数里根本没有它，打开「经营数据」页会报 selected is not defined，
  //   概览、经营数据、商品、最近订单几块一起变成「读取失败」。
  const selected = shops.find(shop => String(shop.shopId) === String(state.tiktokShopId)) || shops[0];

  // ★ 「全部店铺」：shopId 为空时走跨店接口（/tiktok/...），否则走单店接口。
  const allShops = !state.tiktokShopId;
  const basePath = allShops
    ? '/api/shopee-analytics/tiktok'
    : `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}`;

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

  const tableIds = ['tiktokDailyBody', 'tiktokProductBody', 'tiktokOrderBody', 'tiktokLiveBody'];
  tableIds.forEach(id => window.TikTokUI?.setTableState(id, 'loading', '读取中…'));
  try {
    const [overview, products, orders, live] = await Promise.all([
      jsonCached(`${basePath}/overview?${params}`),
      jsonCached(`${basePath}/products?${params}`),
      jsonCached(`${basePath}/orders?${params}`),
      jsonCached(`${basePath}/live?${params}`),
    ]);

    state.tiktokFreshness = {
      shopId: state.tiktokShopId ? String(state.tiktokShopId) : null,
      startDate: filters.startDate,
      endDate: filters.endDate,
      coverage: overview.coverage || {},
    };
    state.tiktokFreshnessAt = Date.now();
    renderTikTokFreshness(overview.coverage, filters);

    window.TikTokUI?.render({
      ...overview,
      products: products.products || [],
      orders: orders.orders || [],
    });
    window.TikTokUI?.renderLive(live);
  } catch (error) {
    tableIds.forEach(id => window.TikTokUI?.setTableState(id, 'error', '读取失败，可重试或检查授权。', () => loadTikTokData()));
    const notice = document.querySelector('#tiktokNotice');
    if (notice) {
      notice.innerHTML = tiktokNoticeHtml('读取 TikTok 经营数据失败。', error.message, { reauth: isTikTokAuthError(error), retry: true });
      notice.classList.remove('hidden');
      bindTiktokNoticeActions(notice, () => loadTikTokData());
    }
  }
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
  // ★ 「全部店铺」（shopId 为空）走跨店接口；单店走 /shops/:shopId 接口。
  const url = state.tiktokShopId
    ? `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/products/catalog?limit=500`
    : `/api/shopee-analytics/tiktok/products/catalog?limit=500`;
  window.TikTokUI?.setTableState('tkPmBody', 'loading', '读取中…');
  try {
    const data = await jsonCached(url);
    window.TikTokUI?.renderProductCatalog(data);
  } catch (error) {
    window.TikTokUI?.setTableState('tkPmBody', 'error', '读取失败，可重试或检查授权。', () => loadTikTokProductCatalog());
    if (notice) {
      notice.innerHTML = tiktokNoticeHtml('读取商品基础信息失败。', error.message, { reauth: isTikTokAuthError(error), retry: true });
      notice.classList.remove('hidden');
      bindTiktokNoticeActions(notice, () => loadTikTokProductCatalog());
    }
  }
}

/**
 * TikTok 产品管理「按店铺看」页签：遍历所有已接入店铺，聚合各家商品统计。
 * 每个店铺一次 catalog 请求（limit=500），前端聚合；店铺数少，成本可控。
 */
async function loadTikTokShopSummary() {
  const body = document.querySelector('#tkPmShopBody');
  if (body) body.innerHTML = '<tr><td colspan="8" class="empty">读取中…</td></tr>';
  try {
    const shops = state.tiktokShops && state.tiktokShops.length
      ? state.tiktokShops
      : await loadTikTokShopList();
    // 4 路并发拉取各店 catalog，避免逐店 await 把公网 RTT 线性叠加
    const rows = new Array(shops.length);
    let cursor = 0;
    const laneCount = Math.min(4, Math.max(1, shops.length));
    await Promise.all(Array.from({ length: laneCount }, async () => {
      while (cursor < shops.length) {
        const idx = cursor++;
        const shop = shops[idx];
        const typeObj = shop.shopType && typeof shop.shopType === 'object' ? shop.shopType : {};
        const base = {
          shopId: shop.shopId,
          countryCode: shop.countryCode || shop.region,
          countryName: shop.countryName,
          shopTypeLabel: typeObj.label || typeObj.code || '',
          shopTypeReason: typeObj.reason || '',
        };
        try {
          const data = await jsonCached(
            `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(shop.shopId)}/products/catalog?limit=500`,
          );
          const items = (data && data.rows) || [];
          const summary = (data && data.summary) || {};
          rows[idx] = {
            ...base,
            total: items.length,
            active: items.filter(r => String(r.status || '').toUpperCase() === 'ACTIVATE').length,
            draft: items.filter(r => String(r.status || '').toUpperCase() === 'DRAFT' || r.hasDraft).length,
            outOfStock: items.filter(r => (r.stockTotal === null || r.stockTotal === undefined || r.stockTotal === '') || Number(r.stockTotal) === 0).length,
            skuTotal: summary.skuTotal,
            stockTotal: summary.stockTotal,
            lastSyncedAt: summary.lastSyncedAt,
          };
        } catch (error) {
          rows[idx] = { ...base, total: 0, active: 0, draft: 0, outOfStock: 0, skuTotal: null, stockTotal: null, lastSyncedAt: null };
        }
      }
    }));
    window.TikTokUI?.renderTkShopSummary(rows);
  } catch (error) {
    if (body) body.innerHTML = '<tr><td colspan="8" class="empty">读取店铺列表失败，可刷新重试。</td></tr>';
  }
}
window.loadTikTokShopSummary = loadTikTokShopSummary;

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
  window.TikTokUI?.setTableState('tiktokAdsBody', 'loading', '读取中…');
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    params.set('shop_id', String(state.tiktokShopId));
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const data = await jsonCached(`/api/shopee-analytics/tiktok/marketing/daily?${params}`);
    window.TikTokUI?.renderAds(data);
  } catch (error) {
    window.TikTokUI?.setTableState('tiktokAdsBody', 'error', '读取失败，可重试或检查授权。', () => loadTikTokAds());
    if (notice) {
      notice.innerHTML = tiktokNoticeHtml('读取广告数据失败。', error.message, { reauth: isTikTokAuthError(error), retry: true });
      notice.classList.remove('hidden');
      bindTiktokNoticeActions(notice, () => loadTikTokAds());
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
  // ★ 「全部店铺」：shopId 为空走跨店诊断 /tiktok/diagnosis。
  const basePath = state.tiktokShopId
    ? `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}`
    : '/api/shopee-analytics/tiktok';
  if (button) {
    button.disabled = true;
    button.textContent = '诊断中…';
  }
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const diagnosis = await jsonCached(
      `${basePath}/diagnosis?${params}`,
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
      notice.innerHTML = tiktokNoticeHtml('诊断失败。', error.message, { reauth: isTikTokAuthError(error), retry: true });
      notice.classList.remove('hidden');
      bindTiktokNoticeActions(notice, () => loadTikTokStoreDiagnosis());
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
  // ★ 「全部店铺」：shopId 为空走跨店广告诊断 /tiktok/ads-diagnosis。
  const basePath = state.tiktokShopId
    ? `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}`
    : '/api/shopee-analytics/tiktok';
  if (button) {
    button.disabled = true;
    button.textContent = '诊断中…';
  }
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const diagnosis = await jsonCached(
      `${basePath}/ads-diagnosis?${params}`,
    );
    window.TikTokUI?.renderAdsDiagnosis(diagnosis);
  } catch (error) {
    if (notice) {
      notice.innerHTML = tiktokNoticeHtml('广告诊断失败。', error.message, { reauth: isTikTokAuthError(error), retry: true });
      notice.classList.remove('hidden');
      bindTiktokNoticeActions(notice, () => loadTikTokAdsDiagnosis());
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
  window.TikTokUI?.setTableState('tiktokHealthBody', 'loading', '读取中…');
  try {
    const health = await jsonCached(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/health`,
    );
    window.TikTokUI?.renderHealth(health);
  } catch (error) {
    window.TikTokUI?.setTableState('tiktokHealthBody', 'error', '读取失败，可重试或检查授权。', () => loadTikTokHealth());
    if (notice) {
      notice.innerHTML = tiktokNoticeHtml('读取店铺健康失败。', error.message, { reauth: isTikTokAuthError(error), retry: true });
      notice.classList.remove('hidden');
      bindTiktokNoticeActions(notice, () => loadTikTokHealth());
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
  window.TikTokUI?.setTableState('tiktokCreatorsBody', 'loading', '读取中…');
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const data = await jsonCached(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/creators?${params}`,
    );
    window.TikTokUI?.renderCreators(data);
  } catch (error) {
    window.TikTokUI?.setTableState('tiktokCreatorsBody', 'error', '读取失败，可重试或检查授权。', () => loadTikTokCreators());
    if (notice) {
      notice.innerHTML = tiktokNoticeHtml('读取达人数据失败。', error.message, { reauth: isTikTokAuthError(error), retry: true });
      notice.classList.remove('hidden');
      bindTiktokNoticeActions(notice, () => loadTikTokCreators());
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
  tab: 'stats',
  status: '',
  granularity: 'day',
  stats: null,
  fullHistoryStats: null,
  fullHistoryKey: '',
  regions: null,
  requestSeq: 0,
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
  // ★ 「全部店铺」：shopId 为空走跨店接口 /tiktok/orders/query，否则单店。
  const basePath = shopId
    ? `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(shopId)}`
    : '/api/shopee-analytics/tiktok';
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
  window.TikTokUI?.setTableState('tiktokOrdersManageList', 'loading', '读取中…');
  try {
    const params = new URLSearchParams();
    if (startInput?.value) params.set('start_date', startInput.value);
    if (endInput?.value) params.set('end_date', endInput.value);
    if (tiktokOrdersState.status) params.set('status', tiktokOrdersState.status);
    const searchInput = tiktokOrdersState.tab === 'stats'
      ? $('#tiktokOrdersListSearch')
      : $('#tiktokOrdersSearch');
    const search = (searchInput?.value || '').trim();
    if (search) params.set('q', search);
    params.set('page', String(tiktokOrdersState.page));
    params.set('page_size', String(tiktokOrdersState.pageSize));

    const data = await jsonCached(
      `${basePath}/orders/query?${params}`,
    );
    tiktokOrdersState.page = Number(data.page || 1);
    // 后端会回显 page_size；只在它是合法选项时才采纳，避免异常响应改掉用户选择。
    const returnedSize = Number(data.pageSize);
    if (window.PageSize?.isAllowed(returnedSize)) tiktokOrdersState.pageSize = returnedSize;
    tiktokOrdersState.canSync = Boolean(data.canSync);
    // 状态选项来自后端（平台上真实出现过的状态），不写死在前端。
    tiktokOrdersState.statuses = Array.isArray(data.statuses) ? data.statuses : [];
    if (tiktokOrdersState.status && !tiktokOrdersState.statuses.includes(tiktokOrdersState.status)) {
      tiktokOrdersState.status = '';
    }
    const shopNames = new Map((state.tiktokShops || []).map(shop => [String(shop.shopId), shop.shopName || shop.name || `[TikTok] Shop ${shop.shopId}`]));
    for (const row of Array.isArray(data.rows) ? data.rows : []) {
      row.shopName = shopNames.get(String(row.shopId)) || row.shopName || '';
    }
    // 同步按钮只对超管显示 —— 后端在 canSync 里给了答案。
    const syncBtn = $('#tiktokOrdersSyncBtn');
    if (syncBtn) syncBtn.hidden = !tiktokOrdersState.canSync;
    window.TikTokUI?.renderOrders(data);
    // 与 Shopee 订单页共用全量 KPI 渲染器，保持卡片结构、金额口径和副说明一致。
    window.ShopeeOrders?.renderSummary?.(data, '#tiktokOrdersSummary');
    if (notice) {
      notice.innerHTML = '';
      notice.classList.add('hidden');
    }
  } catch (error) {
    window.TikTokUI?.setTableState('tiktokOrdersManageList', 'error', '读取失败，可重试或检查授权。', () => loadTikTokOrders());
    if (notice) {
      notice.innerHTML = tiktokNoticeHtml('读取订单失败。', error.message, { reauth: isTikTokAuthError(error), retry: true });
      notice.classList.remove('hidden');
      bindTiktokNoticeActions(notice, () => loadTikTokOrders());
    }
  }
}

function tiktokOrdersDateRange() {
  const startDate = $('#tiktokOrdersStartDate')?.value || '';
  const endDate = $('#tiktokOrdersEndDate')?.value || '';
  return { startDate, endDate };
}

function tiktokOrdersShopContext() {
  const shop = (state.tiktokShops || []).find(row => String(row.shopId) === String(state.tiktokShopId));
  return { shopId: String(state.tiktokShopId || ''), regionGroup: shop?.regionGroup || 'ROW' };
}

async function loadTikTokOrderStats({ fullHistory = false } = {}) {
  const { shopId, regionGroup } = tiktokOrdersShopContext();
  const range = tiktokOrdersDateRange();
  const startDate = fullHistory ? '2000-01-01' : range.startDate;
  const endDate = fullHistory ? new Date().toISOString().slice(0, 10) : range.endDate;
  if (!startDate || !endDate) return;
  const params = new URLSearchParams({ region_group: regionGroup, start_date: startDate, end_date: endDate });
  const basePath = shopId
    ? `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(shopId)}`
    : '/api/shopee-analytics/tiktok';
  const response = await fetch(`${basePath}/orders/stats?${params}`, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  if (fullHistory) {
    tiktokOrdersState.fullHistoryStats = data;
    tiktokOrdersState.fullHistoryKey = `${shopId}|${regionGroup}|${startDate}|${endDate}`;
  } else {
    tiktokOrdersState.stats = data;
  }
  const insights = window.OrdersInsights;
  insights?.setTikTokGranularity(tiktokOrdersState.granularity);
  if (!fullHistory) insights?.renderKpis(data, 'tiktok');
  const trendData = tiktokOrdersState.granularity === 'month' ? (tiktokOrdersState.fullHistoryStats || data) : data;
  insights?.renderTrend(trendData, 'tiktok');
  insights?.renderMonthlyTable(trendData, 'tiktok');
}

async function loadTikTokOrderRegions() {
  const { shopId, regionGroup } = tiktokOrdersShopContext();
  const range = tiktokOrdersDateRange();
  if (!range.startDate || !range.endDate) return;
  const params = new URLSearchParams({ region_group: regionGroup, start_date: range.startDate, end_date: range.endDate });
  const basePath = shopId
    ? `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(shopId)}`
    : '/api/shopee-analytics/tiktok';
  const response = await fetch(`${basePath}/orders/regions?${params}`, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  tiktokOrdersState.regions = data;
  window.OrdersInsights?.renderRegions(data, 'tiktok');
}

async function refreshTikTokOrders() {
  const seq = ++tiktokOrdersState.requestSeq;
  const jobs = [loadTikTokOrders()];
  if (tiktokOrdersState.tab === 'stats') {
    jobs.push(loadTikTokOrderStats().catch(error => {
      const notice = $('#tiktokOrdersNotice');
      if (notice) { notice.textContent = `订单统计未取到：${error.message}`; notice.className = 'data-sync-notice warn'; }
    }));
    if (tiktokOrdersState.granularity === 'month') {
      jobs.push(loadTikTokOrderStats({ fullHistory: true }).catch(() => {}));
    }
  }
  if (tiktokOrdersState.tab === 'regions') {
    jobs.push(loadTikTokOrderRegions().catch(error => {
      const notice = $('#tiktokOrdersRegionNotice');
      if (notice) { notice.textContent = `订单地区分布未取到：${error.message}`; notice.className = 'data-sync-notice warn'; }
    }));
  }
  await Promise.all(jobs);
  return seq === tiktokOrdersState.requestSeq;
}

function switchTikTokOrdersTab(tab) {
  if (!['stats', 'regions', 'manage'].includes(tab)) return;
  const previousTab = tiktokOrdersState.tab;
  tiktokOrdersState.tab = tab;
  if (previousTab !== tab && (previousTab === 'stats' || previousTab === 'manage') && (tab === 'stats' || tab === 'manage')) {
    const source = previousTab === 'stats' ? $('#tiktokOrdersListSearch') : $('#tiktokOrdersSearch');
    const target = tab === 'stats' ? $('#tiktokOrdersListSearch') : $('#tiktokOrdersSearch');
    if (source && target) target.value = source.value || '';
  }
  $$('#tiktokOrdersTabs [data-tiktok-orders-tab]').forEach(button => {
    const active = button.dataset.tiktokOrdersTab === tab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  $$('[data-tiktok-orders-panel]').forEach(panel => {
    panel.classList.toggle('hidden', panel.dataset.tiktokOrdersPanel !== tab);
  });
  if (tab === 'stats' && !tiktokOrdersState.stats) loadTikTokOrderStats().catch(() => {});
  if (tab === 'regions' && !tiktokOrdersState.regions) loadTikTokOrderRegions().catch(() => {});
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
  window.TikTokUI?.setTableState('tiktokLiveBody', 'loading', '读取中…');
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const data = await jsonCached(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/live?${params}`,
    );
    window.TikTokUI?.renderLive(data);
  } catch (error) {
    window.TikTokUI?.setTableState('tiktokLiveBody', 'error', '读取失败，可重试或检查授权。', () => loadTikTokLive());
    if (notice) {
      notice.innerHTML = tiktokNoticeHtml('读取直播数据失败。', error.message, { reauth: isTikTokAuthError(error), retry: true });
      notice.classList.remove('hidden');
      bindTiktokNoticeActions(notice, () => loadTikTokLive());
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
/**
 * TikTok Open API 明细补齐页：读取目录覆盖状态、当前数据集明细与自有账号表现。
 */
async function loadTikTokOpenApi() {
  if (!window.TikTokOpenApiUI) return;
  await window.TikTokOpenApiUI.render({ shopId: state.tiktokShopId });
}

/** TikTok「店铺活动」页：读取已补全的促销活动与优惠券。 */
async function loadTikTokPromotions() {
  if (!window.TikTokPromotionsUI) return;
  await window.TikTokPromotionsUI.render({ shopId: state.tiktokShopId });
}

// ── TikTok 内容营销（短视频 / 直播 / 联盟营销）──────────────────────────
// 与 Shopee 内容营销一致：按当前页签分片请求，先渲染当前页签，其余在后台补齐。
const TIKTOK_CONTENT_SECTIONS = Object.freeze([
  'video', 'live', 'affiliate:overview', 'affiliate:partners', 'affiliate:contents', 'affiliate:conversions',
]);
let tiktokContentCache = null;
let tiktokContentLoadedSections = new Set();
let tiktokContentErrors = {};
let tiktokContentSeq = 0;

function currentTikTokContentSection() {
  return (window.TikTokContentUI && window.TikTokContentUI.currentSection)
    ? window.TikTokContentUI.currentSection() : 'video';
}

function mergeTikTokContent(previous, incoming) {
  const base = previous && typeof previous === 'object' ? { ...previous } : {};
  const data = incoming && typeof incoming === 'object' ? incoming : {};
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      // 空数组不覆盖已加载的同名表（分片响应里没带该字段时会省略，不会传空数组）
      if (value.length || !Array.isArray(base[key])) base[key] = value;
    } else if (value && typeof value === 'object' && base[key] && typeof base[key] === 'object' && !Array.isArray(base[key])) {
      base[key] = { ...base[key], ...value };
    } else if (value !== undefined) {
      base[key] = value;
    }
  }
  if (Array.isArray(data.notices)) base.notices = data.notices;
  return base;
}

function renderTikTokContentError() {
  const view = document.querySelector('#view-tiktok-content');
  if (!view || typeof document.createElement !== 'function') return;
  let banner = view.querySelector('#tiktokContentErrorBanner');
  const failed = Object.keys(tiktokContentErrors);
  if (!failed.length) {
    if (banner) banner.remove();
    return;
  }
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'tiktokContentErrorBanner';
    banner.className = 'shop-content-error-banner';
    banner.setAttribute('role', 'alert');
    banner.setAttribute('data-i18n-skip', '');
    view.insertBefore(banner, view.firstChild);
  }
  banner.textContent = `读取失败（${failed.join('、')}）：${tiktokContentErrors[failed[0]]}。已显示的内容不受影响。`;
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'ghost';
  retry.textContent = '重试读取';
  retry.addEventListener('click', () => loadTikTokContent({ sections: [...failed] }));
  banner.appendChild(retry);
}

async function loadTikTokContent(options = {}) {
  const seq = ++tiktokContentSeq;
  if (options.reset) {
    tiktokContentCache = null;
    tiktokContentLoadedSections = new Set();
    tiktokContentErrors = {};
  }
  const activeSection = options.section || currentTikTokContentSection();
  const targets = Array.isArray(options.sections) && options.sections.length
    ? [...options.sections]
    : [activeSection, ...TIKTOK_CONTENT_SECTIONS.filter(section => section !== activeSection)];
  const filters = currentFilters();
  const shopSelect = document.querySelector('#tiktokContentShopSelect');
  const shopId = shopSelect ? String(shopSelect.value || '') : '';
  const urlFor = section => {
    const params = new URLSearchParams();
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    if (shopId) params.set('shop_id', shopId);
    if (section) params.set('section', section);
    if (options.liveApi) params.set('live_api', '1');
    return `/api/shopee-analytics/tiktok-content?${params.toString()}`;
  };
  const requestOptions = { attempts: 3, retryDelaysMs: [300, 1000] };
  const paint = () => {
    if (seq !== tiktokContentSeq) return;
    if (window.TikTokContentUI) window.TikTokContentUI.render(tiktokContentCache || {});
    renderTikTokContentError();
  };
  const fetchSection = async section => {
    const data = await jsonCached(urlFor(section), requestOptions);
    if (seq !== tiktokContentSeq) return false;
    tiktokContentCache = mergeTikTokContent(tiktokContentCache, data);
    tiktokContentLoadedSections.add(section);
    delete tiktokContentErrors[section];
    paint();
    return true;
  };
  const refreshBtn = $('#tiktokContentRefreshBtn');
  if (refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.classList.add('is-loading');
  }
  try {
    const first = targets.shift();
    if (first) {
      try {
        await fetchSection(first);
      } catch (error) {
        if (seq === tiktokContentSeq) {
          tiktokContentErrors[first] = error && error.message ? error.message : String(error);
          paint();
        }
      }
    }
  } finally {
    if (refreshBtn) {
      refreshBtn.disabled = false;
      refreshBtn.classList.remove('is-loading');
    }
  }
  // 其余页签在后台逐片补齐；失败只记错误，不影响已显示的页签。
  Promise.resolve().then(async () => {
    for (const section of targets) {
      if (seq !== tiktokContentSeq) return;
      if (tiktokContentLoadedSections.has(section)) continue;
      try {
        await fetchSection(section);
      } catch (error) {
        if (seq === tiktokContentSeq) {
          tiktokContentErrors[section] = error && error.message ? error.message : String(error);
          renderTikTokContentError();
        }
      }
    }
  });
}

// 切换页签 / 子页签时按需补拉该分片；已经加载过的不再重复请求。
window.addEventListener('tiktokcontent:sectionchange', event => {
  if (state.view !== 'tiktok-content') return;
  const section = event && event.detail && event.detail.section;
  if (!section || tiktokContentLoadedSections.has(section)) return;
  loadTikTokContent({ sections: [section] });
});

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
  window.TikTokUI?.setTableState('tiktokFunnelBody', 'loading', '读取中…');
  try {
    const filters = currentFilters();
    const params = new URLSearchParams();
    if (filters.startDate) params.set('start_date', filters.startDate);
    if (filters.endDate) params.set('end_date', filters.endDate);
    const data = await jsonCached(
      `/api/shopee-analytics/tiktok/shops/${encodeURIComponent(state.tiktokShopId)}/live?${params}`,
    );
    window.TikTokUI?.renderFunnel(data);
  } catch (error) {
    window.TikTokUI?.setTableState('tiktokFunnelBody', 'error', '读取失败，可重试或检查授权。', () => loadTikTokFunnel());
    if (notice) {
      notice.innerHTML = tiktokNoticeHtml('读取流量漏斗失败。', error.message, { reauth: isTikTokAuthError(error), retry: true });
      notice.classList.remove('hidden');
      bindTiktokNoticeActions(notice, () => loadTikTokFunnel());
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
  if (type !== 'manual') { const rows = $('#manualAdRows'); if (rows) rows.innerHTML = ''; }
  if (type !== 'auto') { const rows = $('#autoAdRows'); if (rows) rows.innerHTML = ''; }
  loadCurrentView();
}

async function loadShopScopes() {
  const data = await jsonCached('/api/shopee-analytics/shop-scopes');
  state.shopScopes = data.shopScopes || [];
}

function adGroupQuery() { const shop = selectedShop(); const filters = currentFilters(); return shop ? new URLSearchParams({ shop_id: shop.shopId, start_date: filters.startDate, end_date: filters.endDate, promotion_type: 'AD_GROUP', data_source: 'MANUAL_IMPORT' }) : null; }
async function loadAdGroups() {
  const query = adGroupQuery(); if (!query) return;
  const data = await jsonCached(`/api/shopee-analytics/ad-promotions?${query}`); const rows = data.promotions || [];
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
  const data = await jsonCached(`/api/shopee-analytics/ad-promotions?${params}`); return Boolean((data.promotions || []).length);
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
  const data = await jsonCached(`/api/shopee-analytics/product-ads?${params}`);
  if (state.view !== 'ads' || state.adsType !== type) return;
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
           `<span class="product-ad-item">${productThumbHtml(item)}<span class="product-ad-item-main"><b>${escapeHtml(item.itemName || ('Item #' + item.itemId))}</b><small>${escapeHtml(item.itemSku || String(item.itemId))} · ${escapeHtml(item.autoProductStatus || item.membershipState || 'ACTIVE')}</small></span></span>`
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
  const data = await jsonCached(`/api/shopee-analytics/product-ads/${campaignId}/detail?${params}`);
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
      <td>${productCellHtml(item, `<div class="item-name"><strong>${escapeHtml(item.itemSku || ('#' + item.itemId))}</strong><small>${escapeHtml(item.itemName || '')}</small></div>`)}</td>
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
    const data = await jsonCached(`/api/shopee-analytics/items/${itemId}/timeline?${params}`);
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
    const data = await jsonCached(`/api/shopee-analytics/campaigns/${campaignId}/analysis?${params}`);
    renderAnalysis(data);
  } catch (error) {
    $('#diagnosisBody').innerHTML =
      `<div class="empty-state"><strong>读取失败</strong><span>${escapeHtml(error.message)}</span></div>`;
    $('#diagnosisState').textContent = '错误';
    $('#diagnosisState').className = 'pill bad';
  }
}

// ── 数据新鲜度并入店铺主表 ─────────────────────────────────────
// 原来独立的「数据新鲜度监控」表已合并到这里：
//   顶部一行全局域摘要（覆盖店铺 / 需关注域数），
//   每家店行内 8 个域的状态圆点，点击可展开该店逐域明细与原因操作。
const STATUS_DOMAIN_STATE = Object.freeze({
  fresh: { label: '新鲜', tone: 'good' },
  stale: { label: '陈旧', tone: 'warn' },
  old: { label: '过期', tone: 'warn' },
  never: { label: '从未同步', tone: 'bad' },
  unavailable: { label: '不可查', tone: 'bad' },
});

function statusDomainMeta(state) {
  return STATUS_DOMAIN_STATE[state] || STATUS_DOMAIN_STATE.never;
}

function statusDomainSyncText(item) {
  return item.hoursAgo === null || item.hoursAgo === undefined
    ? '—'
    : `${item.hoursAgo} 小时前`;
}

function statusDomainSummaryHtml(summary) {
  if (!summary || !Array.isArray(summary.items) || !summary.items.length) return '';
  const attention = Number(summary.attentionCount) || 0;
  const stale = Number(summary.staleCount) || 0;
  const never = Number(summary.neverCount) || 0;
  const text = attention
    ? `${attention} 个域需关注（${stale} 陈旧/过期${never ? ` · ${never} 从未同步` : ''}）`
    : '全部数据域新鲜';
  const dots = summary.items.map(item => {
    const meta = statusDomainMeta(item.state);
    const coverage = summary.shopsTotal ? `${item.shopsCovered}/${summary.shopsTotal}` : (item.shopsCovered || '—');
    const title = `${item.label} · ${meta.label} · 覆盖 ${coverage} 家店 · 最近同步 ${statusDomainSyncText(item)}`;
    return `<span class="status-dot-text tone-${meta.tone}" title="${escapeHtml(title)}"><i class="status-dot" aria-hidden="true"></i>${escapeHtml(item.label)} <em>${escapeHtml(coverage)}</em></span>`;
  }).join('');
  return `<span class="domain-summary-grade">来源等级 <b>${escapeHtml(summary.grade || 'A')}</b> · ${escapeHtml(text)}</span>`
    + `<div class="domain-summary-items">${dots}</div>`;
}

function statusDomainDotsHtml(items) {
  return (items || []).map(item => {
    const meta = statusDomainMeta(item.state);
    const title = `${item.label} · ${meta.label} · 最近同步 ${statusDomainSyncText(item)}`
      + (item.lastDate ? ` · 截至 ${item.lastDate}` : '')
      + (item.reason ? ` · ${item.reason}` : '');
    return `<span class="status-domain-chip tone-${meta.tone}" title="${escapeHtml(title)}"><i class="status-dot" aria-hidden="true"></i>${escapeHtml(item.short || item.label.slice(0, 2))}</span>`;
  }).join('');
}

function statusDomainDetailHtml(name, items, withShopName = true) {
  const cards = (items || []).map(item => {
    const meta = statusDomainMeta(item.state);
    const dateLine = item.lastDate ? `<small class="opt-fresh-sub">截至 ${escapeHtml(item.lastDate)}</small>` : '';
    const actionBtn = item.action === 'import_traffic'
      ? '<button class="opt-import-btn" type="button" data-import-btn="openShopTrafficImportBtn">导入访客数据</button>'
      : item.action === 'import_livestream'
        ? '<button class="opt-import-btn" type="button" data-import-btn="openShopLivestreamImportBtn">导入直播报表</button>'
        : '';
    const authLink = item.needs === 'brand_portal'
      ? '<a class="opt-fresh-link" href="/connections.html" target="_blank" rel="noopener">去授权 →</a>'
      : '';
    const links = actionBtn || authLink
      ? `<div class="status-domain-detail-links">${actionBtn}${authLink}</div>`
      : '';
    const reason = item.reason
      ? `<div class="status-domain-detail-reason">${escapeHtml(item.reason)}</div>${links}`
      : links;
    return `<div class="status-domain-detail-item">
      <div class="status-domain-detail-title"><span class="status-dot-text tone-${meta.tone}"><i class="status-dot" aria-hidden="true"></i>${escapeHtml(item.label)}</span></div>
      <div class="status-domain-detail-time"><strong>${escapeHtml(statusDomainSyncText(item))}</strong>${dateLine}</div>
      ${reason}
    </div>`;
  }).join('');
  return `<div class="status-domain-detail">
    <div class="status-domain-detail-head">${withShopName ? `${escapeHtml(name)} · ` : ''}各数据域同步明细（≤36h 新鲜 · 36–96h 陈旧 · >96h 过期）</div>
    <div class="status-domain-detail-grid">${cards}</div>
  </div>`;
}

function renderStatusPortfolio(data) {
  // 单店明细弹窗按 shopId 直接取这一份快照，不必再请求一次接口。
  if (typeof window !== 'undefined') window.__statusPortfolioData = data;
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
  const domainSummaryHost = $('#statusDomainSummary');
  if (domainSummaryHost) {
    domainSummaryHost.innerHTML = statusDomainSummaryHtml(data.domainFreshness?.summary);
  }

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
      // 单店数据状态：按该店所有数据源里最久未同步的一项保守判定，
      // 与新鲜度监控同阈值（≤36h 新鲜 / 36–96h 陈旧 / >96h 过期 / 无记录 从未同步）。
      const nowMs = Date.now();
      const dated = (row.sources || [])
        .map(source => ({ source: source.source, at: source.lastSyncedAt }))
        .filter(item => item.at && !Number.isNaN(new Date(item.at).getTime()))
        .map(item => ({ source: item.source, hours: Math.max(0, (nowMs - new Date(item.at).getTime()) / 3600000) }));
      const maxHours = dated.length ? Math.max(...dated.map(item => item.hours)) : null;
      const state = maxHours === null ? 'never' : (maxHours <= 36 ? 'fresh' : (maxHours <= 96 ? 'stale' : 'old'));
      const tone = state === 'fresh' ? 'good' : (state === 'never' ? 'bad' : 'warn');
      const stateLabel = { fresh: '新鲜', stale: '陈旧', old: '过期', never: '从未同步' }[state];
      const stateDetail = dated.length
        ? dated.map(item => `${item.source} ${Math.round(item.hours)} 小时前`).join(' · ')
        : '暂无同步记录';
      const lastAny = row.lastAnySyncAt && !Number.isNaN(new Date(row.lastAnySyncAt).getTime())
        ? `${Math.max(0, Math.round((nowMs - new Date(row.lastAnySyncAt).getTime()) / 3600000))} 小时前`
          + `<small class="opt-fresh-sub">${escapeHtml(formatDateTime(row.lastAnySyncAt))}</small>`
        : '—';
      const domainItems = (data.domainFreshness && data.domainFreshness.byShop
        && data.domainFreshness.byShop[shopId]) || [];
      return `<tr data-status-shop="${escapeHtml(shopId)}">
        <td>${escapeHtml(countryLabel(shop.countryCode, shop.countryName))}</td>
        <td>${escapeHtml(shop.brandName || shop.brandCode || '—')}</td>
        <td><div class="shop-cell"><strong>${escapeHtml(name)}</strong><small>#${escapeHtml(shopId)}</small></div></td>
        <td><span class="bound-tag ${manual ? 'manual' : 'api'}">${escapeHtml(type)}</span></td>
        <td><span class="bound-tag ${authorized ? 'api' : 'manual'}">${escapeHtml(authorized ? '已授权' : '未授权')}</span>${
          authorized ? '' : `<button type="button" class="ghost status-authorize" data-authorize-shop="${escapeHtml(shopId)}">去授权</button>`
        }</td>
        <td><div class="status-fresh-cell">
          <span class="status-dot-text tone-${tone}" title="${escapeHtml(stateDetail)}"><i class="status-dot" aria-hidden="true"></i>${stateLabel}</span>
          <button type="button" class="status-domain-dots" data-domain-toggle="${escapeHtml(shopId)}" aria-expanded="false" title="展开各数据域同步明细">
            ${statusDomainDotsHtml(domainItems)}<i class="status-domain-caret" aria-hidden="true"></i>
          </button>
        </div></td>
        <td>${lastAny}</td>
        <td class="status-actions">
          <button type="button" class="ghost status-import" data-import-shop="${escapeHtml(shopId)}" data-import-shop-name="${escapeHtml(name)}">数据导入</button>
          <button type="button" class="ghost status-history" data-history-shop="${escapeHtml(shopId)}" data-history-shop-name="${escapeHtml(name)}">导入历史</button>
        </td>
      </tr>
      <tr class="status-domain-detail-row hidden" data-domain-detail="${escapeHtml(shopId)}">
        <td colspan="8">${statusDomainDetailHtml(name, domainItems)}</td>
      </tr>`;
    }).join('')
    : '<tr><td colspan="8" class="empty">当前筛选没有店铺。</td></tr>';

  $$('[data-domain-toggle]').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation();
      const detail = $(`[data-domain-detail="${button.dataset.domainToggle}"]`);
      if (!detail) return;
      const expanded = detail.classList.toggle('hidden') === false;
      button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    });
  });
  $$('[data-import-btn]').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation();
      const target = document.getElementById(button.dataset.importBtn);
      if (target) target.click();
    });
  });

  $$('[data-status-shop]').forEach(row => {
    row.addEventListener('click', event => {
      // 「去授权」「数据导入」「导入历史」「域明细展开」都不是打开单店明细。
      if (event.target.closest('[data-authorize-shop],[data-import-shop],[data-history-shop],[data-domain-toggle],[data-import-btn],.opt-fresh-link')) return;
      openStatusShopDetail(row.dataset.statusShop);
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
  // 「导入历史」：按这家店打开历史窗口（访客数据 + 直播报表）。
  $$('[data-history-shop]').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation();
      openStatusImportHistory(button.dataset.historyShop, button.dataset.historyShopName || '');
    });
  });
}

/**
 * 打开某家店的导入历史。
 * 原来这两张历史表排在数据状态页最下方，页面被拉得很长；
 * 现在收进操作列的「导入历史」，按店铺只看这一家的记录。
 */
function openStatusImportHistory(shopId, shopName) {
  const modal = document.getElementById('statusHistoryModal');
  if (!modal) return;
  const sub = document.getElementById('statusHistorySub');
  if (sub) {
    sub.textContent = `${shopName || `#${shopId}`} · 访客数据与直播报表的每一次导入都在这里 —— 哪个文件、盖掉了多少天。`;
  }
  modal.classList.remove('hidden');
  const trafficLoader = window.ShopeeTrafficImport && window.ShopeeTrafficImport.loadHistory;
  if (typeof trafficLoader === 'function') trafficLoader(shopId);
  const livestreamLoader = window.ShopeeLivestreamImport && window.ShopeeLivestreamImport.loadHistory;
  if (typeof livestreamLoader === 'function') livestreamLoader(shopId);
}

/**
 * 点击店铺行弹出的单店明细：基本信息、数据状态、8 域同步明细与快捷操作。
 * 用 renderStatusPortfolio 留下的快照直接渲染，不额外请求接口。
 */
function openStatusShopDetail(shopId) {
  const modal = document.getElementById('statusShopDetailModal');
  if (!modal) return;
  const data = (typeof window !== 'undefined' && window.__statusPortfolioData) || {};
  const row = (data.statuses || []).find(item => String(item.shop && item.shop.shopId) === String(shopId));
  if (!row) return;
  const shop = row.shop || {};
  const name = shop.operatorLabel || shop.displayName || String(shopId);
  const manual = shop.dataSourceCapability === 'MANUAL_IMPORT';
  const authorized = shop.oauthAuthorized !== false;
  const nowMs = Date.now();
  const dated = (row.sources || [])
    .map(source => ({ source: source.source, at: source.lastSyncedAt }))
    .filter(item => item.at && !Number.isNaN(new Date(item.at).getTime()))
    .map(item => ({ source: item.source, hours: Math.max(0, (nowMs - new Date(item.at).getTime()) / 3600000) }));
  const maxHours = dated.length ? Math.max(...dated.map(item => item.hours)) : null;
  const state = maxHours === null ? 'never' : (maxHours <= 36 ? 'fresh' : (maxHours <= 96 ? 'stale' : 'old'));
  const tone = state === 'fresh' ? 'good' : (state === 'never' ? 'bad' : 'warn');
  const stateLabel = { fresh: '新鲜', stale: '陈旧', old: '过期', never: '从未同步' }[state];
  const stateDetail = dated.length
    ? dated.map(item => `${item.source} ${Math.round(item.hours)} 小时前`).join(' · ')
    : '暂无同步记录';
  const lastAny = row.lastAnySyncAt && !Number.isNaN(new Date(row.lastAnySyncAt).getTime())
    ? `${Math.max(0, Math.round((nowMs - new Date(row.lastAnySyncAt).getTime()) / 3600000))} 小时前 · ${formatDateTime(row.lastAnySyncAt)}`
    : '—';
  const domainItems = (data.domainFreshness && data.domainFreshness.byShop
    && data.domainFreshness.byShop[shopId]) || [];

  const title = document.getElementById('statusShopDetailTitle');
  const sub = document.getElementById('statusShopDetailSub');
  const meta = document.getElementById('statusShopDetailMeta');
  const body = document.getElementById('statusShopDetailBody');
  const actions = document.getElementById('statusShopDetailActions');
  if (title) title.textContent = name;
  if (sub) {
    sub.textContent = `#${shopId} · ${countryLabel(shop.countryCode, shop.countryName)} · ${shop.brandName || shop.brandCode || '—'} · ${manual ? '只能手工导入' : 'API + 手工导入'} · ${authorized ? '已授权' : '未授权'}`;
  }
  if (meta) {
    meta.innerHTML = [
      `<span class="status-shop-detail-chip"><span class="status-dot-text tone-${tone}" title="${escapeHtml(stateDetail)}"><i class="status-dot" aria-hidden="true"></i>数据状态：${stateLabel}</span></span>`,
      `<span class="status-shop-detail-chip">最近同步：${escapeHtml(lastAny)}</span>`,
      `<span class="status-shop-detail-chip">提醒数量：${num(row.warningCount || 0)}</span>`,
      `<span class="status-shop-detail-chip">来源等级：${escapeHtml((data.domainFreshness && data.domainFreshness.summary && data.domainFreshness.summary.grade) || 'A')}</span>`,
    ].join('');
  }
  if (body) body.innerHTML = statusDomainDetailHtml(name, domainItems, false);
  if (actions) {
    actions.innerHTML = [
      '<button type="button" class="ghost" data-detail-action="import">数据导入</button>',
      '<button type="button" class="ghost" data-detail-action="history">导入历史</button>',
      authorized ? '' : '<button type="button" class="ghost" data-detail-action="authorize">去授权</button>',
    ].join('');
    actions.querySelectorAll('[data-detail-action]').forEach(button => {
      button.addEventListener('click', () => {
        const kind = button.dataset.detailAction;
        if (kind === 'import') {
          window.ShopeeAdGroupImport?.openForShop?.(Number(shopId), name);
        } else if (kind === 'history') {
          modal.classList.add('hidden');
          openStatusImportHistory(shopId, name);
        } else if (kind === 'authorize') {
          window.ShopeePlatformConnections?.open?.(Number(shopId));
        }
      });
    });
  }
  modal.classList.remove('hidden');
}

async function loadStatusPortfolio() {
  const filters = currentFilters();
  const params = new URLSearchParams();
  if (filters.country) params.set('country', filters.country);
  if (filters.brand) params.set('brand', filters.brand);

  const button = $('#refreshStatusPortfolioBtn');
  if (button) button.disabled = true;
  try {
    const data = await jsonCached(`/api/shopee-analytics/status/portfolio?${params}`);
    renderStatusPortfolio(data);
  } catch (error) {
    // ★ 出错要把话说出来。
    //   原来这里只有 finally —— 异常往外一冒，表格就永远停在
    //   「读取店铺状态中…」，读者看到的是一直读不完，而不是读错了。
    $('#statusPortfolioRows').innerHTML =
      `<tr><td colspan="8" class="empty negative">读取店铺状态失败：${escapeHtml(error.message)}</td></tr>`;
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
      <div class="source-date">访问令牌到期：${escapeHtml(token ? formatDateTime(token.expiresAt) : '—')}</div>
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
    const data = await jsonCached(`/api/shopee-analytics/status?shop_id=${shop.shopId}`);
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
  // ★ 网关瞬时不可用（公网隧道几秒断连时的 502/503/504）——
  //   说明这是网络抖动，不是店铺/授权/数据本身的问题。
  if (/^(HTTP )?50[234]$/i.test(text) || /UPSTREAM_UNAVAILABLE|Bad Gateway|Service Unavailable|Gateway Time-?out/i.test(text)) {
    return '服务网关瞬时不可用（多为网络切换时的短暂断连），请稍后重试。';
  }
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

// 轮询任务进度遇到网关瞬时错误（隧道断连的 502）时，最多重新坚持这么久再报错。
// 任务本身在服务端后台跑，几秒的断连只是读不到进度，不代表任务失败。
const SYNC_JOB_POLL_RETRY_WINDOW_MS = 60000;

async function waitForDataSyncJob(jobId, button) {
  let transientFailures = 0;
  let transientSince = 0;
  for (;;) {
    let job;
    try {
      job = await jsonCached(`/api/shopee-analytics/data/sync-jobs/${encodeURIComponent(jobId)}`);
      transientFailures = 0;
      transientSince = 0;
    } catch (error) {
      // ★ 隧道/网关瞬时 502：继续轮询，等它恢复 —— 任务还在服务端跑着。
      if (isTransientGatewayError(error)) {
        transientFailures += 1;
        if (!transientSince) transientSince = Date.now();
        if (Date.now() - transientSince < SYNC_JOB_POLL_RETRY_WINDOW_MS) {
          button.textContent = `读取中（网络波动，重试 ${transientFailures}）`;
          await sleep(Math.min(3000, 700 * transientFailures));
          continue;
        }
      }
      // 任务记录在服务端内存里，服务重启/过期就查不到了 —— 不当作抓取失败。
      if (Number(error && error.status) === 404) return { status: 'LOST', progress: {} };
      throw error;
    }
    showDataSyncProgress(job.progress || {});
    button.textContent = `读取中 ${Math.max(0, Math.min(100, Number(job.progress?.percent || 0)))}%`;
    if (job.status === 'COMPLETED' || job.status === 'FAILED') return job;
    await sleep(650);
  }
}

async function loadCurrentView({ manageButton = true, allowCache = false } = {}) {
  // 导航切页命中短时缓存即秒切；刷新 / 筛选 / 数据同步强制重取
  if (viewCacheHitOrClear(allowCache)) return;
  const cacheKey = viewCacheKey(state.view);
  updateSingleShopPrompts();
  // 模块脚本与 loadTikTokShopList() 并行发起，且不受日期门禁挡住
  const modulesReady = ensureViewModules(state.view);
  if (isTikTokView(state.view)) {
    await loadTikTokShopList().catch(error => console.warn('TikTok 店铺列表读取失败', error));
    refreshTikTokFreshness().catch(() => {});
  }
  await modulesReady;
  if (state.view === 'settings') { window.FxSettings?.load(); return; }
  // 状态页与产品管理看当前状态，不受日期门禁限制
  if (!['status', 'products'].includes(state.view) && (!$('#startDate').value || !$('#endDate').value)) return;

  const button = $('#loadBtn');
  if (manageButton) {
    button.disabled = true;
    button.textContent = '读取中…';
  }
  try {
    if (state.view === 'overview') {
      await Promise.all([
        loadPortfolio(),
        window.OverviewDashboard?.load?.().catch(() => {}),
      ]);
    }
    else if (state.view === 'store' && selectedShop()) await loadStoreDetail();
    else if (state.view === 'ads' && state.adsType === 'groups' && selectedShop()) await loadAdGroups();
    else if (state.view === 'ads') {
      await Promise.all([
        window.loadCampaigns?.(),
        selectedShop() && state.adsType !== 'groups'
          ? (window.loadProductAds || loadProductAds)(state.adsType)
          : Promise.resolve(),
      ]);
    }
    else if (state.view === 'funnel') {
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
    else if (state.view === 'settings' && document.querySelector('#shopeeErpOverview')) {
      // 日期 / 店铺筛选变化时，同步刷新合并进平台接入 Shopee 的 ERP 概览。
      await loadErpCapability({ details: false });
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
      await loadTikTokShopList();
      // 经营总览驾驶舱与下方官方口径明细表并行取数，互不阻塞；
      // 订单口径 / 平台归因 / 纯付费各自独立呈现，不合并。
      const dashPromise = window.TikTokOverviewDashboard?.load?.().catch(() => {});
      // 经营数据、广告数据、驾驶舱三路并行取数，各自独立渲染，不合并口径。
      await Promise.all([loadTikTokData(), loadTikTokAds(), dashPromise]);
    }
    else if (state.view === 'tiktok-orders') {
      // ★ 店铺列表要先拿到 —— 页面自己的下拉框靠它填充。
      await loadTikTokShopList();
      await refreshTikTokOrders();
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
      window.TikTokMarketingExtrasUI?.load();
    }
    else if (state.view === 'tiktok-health') {
      await loadTikTokShopList();
      await loadTikTokHealth();
    }
    else if (state.view === 'tiktok-creators') {
      await loadTikTokShopList();
      await loadTikTokCreators();
    }
    else if (state.view === 'tiktok-promotions') {
      await loadTikTokShopList();
      await loadTikTokPromotions();
    }
    else if (state.view === 'tiktok-funnel') {
      await loadTikTokShopList();
      await loadTikTokFunnel();
    }
    else if (state.view === 'tiktok-content') {
      await loadTikTokContent({ reset: true });
    }
    else if (state.view === 'tiktok-openapi') {
      await loadTikTokShopList();
      await loadTikTokOpenApi();
    }
    else if (state.view === 'status') {
      if (selectedShop()) await loadSystemStatus();
      else await loadStatusPortfolio();
    }
    viewCacheRemember(cacheKey, true);
  } catch (error) {
    viewCacheRemember(cacheKey, false);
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
    releaseHiddenHeavyViews(state.view);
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
    // ★ 幂等键：创建任务的 POST 遇到瞬时 502 会自动重试，
    //   服务端按同一个 request_id 返回同一个任务，一次读取不会变成两次。
    const requestId = (window.crypto && typeof window.crypto.randomUUID === 'function')
      ? window.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const started = await postJson('/api/shopee-analytics/data/sync-jobs', {
      shop_id: shop.shopId,
      start_date: filters.startDate,
      end_date: filters.endDate,
      sources,
      request_id: requestId,
    }, { attempts: 5 });
    const job = await waitForDataSyncJob(started.jobId, button);
    await loadCurrentView({ manageButton: false });
    window.dispatchEvent(new CustomEvent('shopee-data-refreshed'));
    if (job.status === 'LOST') {
      showDataSyncNotice('服务刚刚重启，读取进度已丢失；已刷新现有数据，请核对后重试。', 'warn');
    } else if (job.status === 'FAILED') {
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
    state.tiktokShopId = value;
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
  tiktokOrdersState.status = '';
  const search = $('#tiktokOrdersSearch');
  if (search) search.value = '';
  tiktokOrdersState.page = 1;
  tiktokOrdersState.stats = null;
  tiktokOrdersState.regions = null;
  tiktokOrdersState.fullHistoryStats = null;
  refreshTikTokOrders().catch(() => {});
}

/** TikTok 商品页的重置：状态回全部、搜索清空、店铺回默认，然后重新过滤。 */
function resetTikTokProductsFilters() {
  resetTikTokShopToDefault();
  const search = $('#tiktokProductsSearch');
  if (search) search.value = '';
  const status = $('#tiktokProductsStatusFilter');
  if (status) status.value = '';
  const cat = $('#tiktokProductsCategoryFilter');
  if (cat) cat.value = '';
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

  const view = ['overview', 'store', 'ads', 'funnel', 'orders', 'erp', 'health', 'content', 'products', 'status', 'tiktok', 'tiktok-orders', 'tiktok-products', 'tiktok-store', 'tiktok-ads', 'tiktok-health', 'tiktok-creators', 'tiktok-funnel', 'tiktok-content', 'tiktok-openapi'].includes(saved.view) ? saved.view : 'overview';
  const adsType = ['manual', 'auto', 'groups'].includes(saved.adsType) ? saved.adsType : 'manual';
  const adStatus = ['all', 'ongoing', 'paused', 'ended', 'deleted'].includes(saved.adStatus) ? saved.adStatus : 'all';
  state.view = view;
  document.body.dataset.view = view;
  const globalFilter = document.querySelector('.app-main > .filter-card.multi-filter');
  if (globalFilter) globalFilter.hidden = view === 'tiktok-orders';
  state.adsType = adsType;
  const adStatusHost = $('#adStatusFilter');
  if (adStatusHost) adStatusHost.dataset.adStatusValue = adStatus;
  $$('.ad-status-option').forEach(button => button.classList.toggle('active', button.dataset.adStatus === adStatus));
  $$('.side-item[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view || (button.dataset.view === 'traffic' && isTrafficView(view))));
  $$('.view-section').forEach(section => section.classList.toggle('hidden', section.id !== `view-${view}`));
  syncTrafficTabs(view);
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
    // ---- TikTok（营销广告 / 自有账号）----
    TIKTOK_MARKETING_AUTH_CODE_MISSING: 'TikTok 没有把授权码送回来，请重新点一次授权',
    TIKTOK_ACCOUNT_AUTH_CODE_MISSING: 'TikTok 没有把授权码送回来，请重新点一次授权',
    TIKTOK_MARKETING_STATE_INVALID: '授权链接已过期或已使用，请重新点一次授权',
    TIKTOK_ACCOUNT_STATE_INVALID: '授权链接已过期或已使用，请重新点一次授权',
    TIKTOK_MARKETING_PROVIDER_ERROR: 'TikTok 拒绝了这次授权',
    TIKTOK_ACCOUNT_PROVIDER_ERROR: 'TikTok 拒绝了这次授权',
    TIKTOK_MARKETING_TOKEN_ENDPOINT_FAILED: '用授权码换取令牌时失败，请重新点一次授权',
    TIKTOK_ACCOUNT_TOKEN_FAILED: '用授权码换取令牌时失败，请重新点一次授权',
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
  // ★ TikTok 营销广告 / 自有账号：OAuth 回调成功后跳回来带这两个标记。
  //   以前回调跳的是 /connections?...，而 /connections 会把人送到 /?panel=connections，
  //   参数在半路丢了 —— 授权成功也看不到一句话。
  if (params.get('tiktok_marketing') === 'connected') {
    notices.push({ tone: 'good', text: 'TikTok 广告账户已连接' });
    const advertisers = params.get('advertisers');
    if (advertisers) notices.push({ tone: 'good', text: `已授权广告账户数 ${advertisers}` });
  }
  if (params.get('tiktok_account') === 'connected') {
    notices.push({ tone: 'good', text: 'TikTok 账号已连接' });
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
  for (const key of ['erp', 'brand_portal', 'tiktok', 'app', 'app_connected', 'shop', 'shop_id', 'shops', 'reason', 'expected', 'oauth_error', 'tiktok_marketing', 'tiktok_account', 'accounts', 'advertisers']) {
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
  // ★ 平台接入模块按需加载：先动态加载，就绪后直接开窗口；
  //   只有脚本真的加载失败（老版本构建等）才退到独立页。
  const openAfterLoad = () => {
    const ready = window.ShopeePlatformConnections?.open;
    if (ready) {
      ready();
      return;
    }
    try {
      sessionStorage.setItem('platformConnectionsReturn', window.location.pathname + window.location.search);
    } catch (error) { /* a browser that will not remember still gets there */ }
    location.href = '/connections.html?legacy=1';
  };
  lazyLoadScript('/platform-connections-ui-v1.js?v=20261225-platform-connections-v23').then(openAfterLoad);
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
  // 全局消息提醒常驻系统页面右上角：只启动铃铛 / 任务中心这一层，
  // 与平台接入弹窗的 ensureConsole 共用同一份脚本缓存，弹窗打开时再补齐完整增强层。
  lazyLoadScript('/platform-connections-console-ui-v1.js?v=20261225-discount-merged-v8')
    .then(() => { try { window.PlatformConnectionsConsoleBellInit?.(); } catch (error) { /* 增强层失败不影响主站 */ } });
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
  // 悬停 / 键盘聚焦时提前预取目标视图的懒加载模块，首次进入不再等脚本下载
  const prefetch = () => ensureViewModules(button.dataset.view === 'traffic' ? 'ads' : button.dataset.view).catch(() => {});
  button.addEventListener('mouseenter', prefetch, { passive: true });
  button.addEventListener('focus', prefetch, { passive: true });
});
// 流量诊断页签栏：广告诊断 / 流量漏斗 / 店铺诊断 三个页签互相切换。
$$('#trafficTabs [data-traffic-tab]').forEach(button => {
  button.addEventListener('click', () => switchView(button.dataset.trafficTab));
});
// 「店铺接口」与「平台接入」开的是同一个窗口 —— Shopee 与 TikTok 各占一页签。
$$('.side-item[data-side-action="shop-connections"]').forEach(button => {
  button.addEventListener('click', () => goToPlatformConnections());
});

// ★ 设置页的四个页签 ——
//   平台接入 / 用户管理 / 角色管理 / 汇率设置 合成一个设置页，
//   默认打开「平台接入」，点页签切换；原一级 Shopee 页签的内容已合并进「平台接入 → Shopee」。
//   用户管理、角色管理只有超级管理员看得到（auth-ui 控制显示）。
function showSettingsTab(name) {
  const tab = ['platform', 'users', 'roles', 'system'].includes(name) ? name : 'platform';
  $$('.settings-tab[data-settings-tab]').forEach(button => {
    const on = button.dataset.settingsTab === tab;
    button.classList.toggle('is-active', on);
    button.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $$('.settings-panel[data-settings-panel]').forEach(panel => {
    panel.classList.toggle('hidden', panel.dataset.settingsPanel !== tab);
  });
  // 切到哪个页签就读哪个 —— 别一进设置页就把三个面板全读一遍。
  if (tab === 'platform') {
    // 平台接入模块按需加载：未就绪时先加载再打开窗口。
    if (window.ShopeePlatformConnections?.open) window.ShopeePlatformConnections.open();
    lazyLoadScript('/platform-connections-ui-v1.js?v=20261225-platform-connections-v23').then(() => window.ShopeePlatformConnections?.open?.());
  }
  else if (tab === 'users') window.ShopeeAuth?.openUsers();
  else if (tab === 'roles') window.ShopeeAuth?.openRoles();
  else if (tab === 'system') window.FxSettings?.load?.();
}
window.showSettingsTab = showSettingsTab;

// 设置页签的点击切换。
$$('.settings-tab[data-settings-tab]').forEach(button => {
  button.addEventListener('click', () => showSettingsTab(button.dataset.settingsTab));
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
  // 平台接入模块按需加载：就绪后打开；脚本加载失败则放弃（不跳旧页）。
  lazyLoadScript('/platform-connections-ui-v1.js?v=20261225-platform-connections-v23').then(tryOpen);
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
  $('#healthExportBtn')?.addEventListener('click', () =>
    (window.ShopeeHealthDashboard?.getState?.().viewMode === 'detail'
      ? window.ShopeeShopHealth?.exportCsv()
      : window.ShopeeHealthDashboard?.exportCsv?.() || window.ShopeeShopHealth?.exportCsv()));
  $('#healthRefreshBtn')?.addEventListener('click', () => refreshHealthView());
  $('#erpRefreshBtn')?.addEventListener('click', () => loadErpCapability());
  // 平台接入弹窗是按需创建的，刷新按钮用 document 委托。
  document.addEventListener('click', event => {
    if (event.target?.closest?.('#shopeeErpRefreshBtn')) loadErpCapability({ details: false });
  });
  // ERP 页 / 健康页 / 平台接入 Shopee 内的点击联动（排序 / 页签 / 跳转 / 按店铺筛选 / 展开原因）—— 一处委托。
  document.querySelector('#view-erp')?.addEventListener('click', erpViewClick);
  document.querySelector('#view-health')?.addEventListener('click', erpViewClick);
  document.querySelector('#view-settings')?.addEventListener('click', erpViewClick);
  // 健康表「事件 N 条」弹窗：关闭 / 遮罩 / ESC / 搜索 / 分页 / 导出。
  bindHealthEventsModal();
  // ERP 折扣活动「展开全部明细」弹窗：关闭 / 遮罩 / ESC / 搜索 / 重试。
  initErpDiscountDetailModal();
  $('#contentRefreshBtn')?.addEventListener('click', () => loadShopContent());
  $('#contentExportBtn')?.addEventListener('click', () => window.ShopeeShopContent?.exportCsv());
  $('#tiktokExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportCsv());
  $('#tiktokRefreshBtn')?.addEventListener('click', () => loadTikTokData());
  $('#tiktokAdsExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportAdsCsv());
  $('#tiktokLiveExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportLiveCsv());
  $('#tiktokStoreDiagnosisExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportStoreDiagnosisCsv());
  $('#tiktokAdsDiagnosisExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportAdsDiagnosisCsv());
  $('#tiktokAdsDetailsExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportAdsDetailsCsv());
  $('#tiktokHealthExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportHealthCsv());
  $('#tiktokCreatorsExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportCreatorsCsv());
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
  $('#tiktokPromotionsRefreshBtn')?.addEventListener('click', () => loadTikTokPromotions());
  $('#tiktokPromotionsExportBtn')?.addEventListener('click', () => window.TikTokPromotionsUI?.exportCsv());
  $('#tiktokContentRefreshBtn')?.addEventListener('click', () => loadTikTokContent({ reset: true }));
  $('#tiktokContentExportBtn')?.addEventListener('click', () => window.TikTokContentUI?.exportCsv());
  $('#tiktokContentLiveApiBtn')?.addEventListener('click', () => {
    // 实时拉取 TikTok Accounts API 自有账号视频（仅超管；失败原因由接口 notices 如实返回）。
    loadTikTokContent({ reset: true, section: 'video', liveApi: true });
  });
  $('#tiktokOpenApiRefreshBtn')?.addEventListener('click', () => loadTikTokOpenApi());
  $('#tiktokOpenApiSyncBtn')?.addEventListener('click', () => window.TikTokOpenApiUI?.syncAll());
  $('#tiktokOpenApiCheckBtn')?.addEventListener('click', () => window.TikTokOpenApiUI?.syncAll({ force: true }));
  $('#tiktokOpenApiExportBtn')?.addEventListener('click', () => window.TikTokOpenApiUI?.exportCsv());
  $('#tiktokProductsRefreshBtn')?.addEventListener('click', () => loadTikTokProductCatalog());
  $('#tiktokProductsExportBtn')?.addEventListener('click', () => window.TikTokUI?.exportProductCatalogCsv());
  $('#tiktokProductsSearch')?.addEventListener('input', () => window.TikTokUI?.applyProductCatalogFilter());
  // ★ TikTok 产品管理四页签切换（商品明细 / 按店铺看 / 折扣活动 / 风险诊断）。
  document.querySelectorAll('[data-tk-pm-tab]').forEach(tab => {
    tab.addEventListener('click', () => window.TikTokUI?.setTkPmTab(tab.dataset.tkPmTab));
  });
  // ★ 状态筛选（下拉）。
  $('#tiktokProductsStatusFilter')?.addEventListener('change', e => window.TikTokUI?.setTkStatusFilter(e.target.value));
  // ★ 类目筛选（下拉）。
  $('#tiktokProductsCategoryFilter')?.addEventListener('change', e => window.TikTokUI?.setTkCategoryFilter(e.target.value));
  // ★ 快捷筛选。
  document.querySelectorAll('[data-tk-quick]').forEach(chip => {
    chip.addEventListener('click', () => window.TikTokUI?.setTkQuick(chip.dataset.tkQuick));
  });
  // ★ 分页。
  $('#tkPmPrevBtn')?.addEventListener('click', () => window.TikTokUI?.tkPmPrev());
  $('#tkPmNextBtn')?.addEventListener('click', () => window.TikTokUI?.tkPmNext());
  $('#tkPmPageSize')?.addEventListener('change', e => window.TikTokUI?.setTkPmPageSize(e.target.value));
  // ★ 批量操作。
  $('#tkPmHeadCheckAll')?.addEventListener('change', e => window.TikTokUI?.toggleTkSelectAll(e.target.checked));
  document.addEventListener('change', e => {
    if (e.target && e.target.classList && e.target.classList.contains('tk-pm-row-check')) {
      const id = e.target.dataset.tkItem;
      if (e.target.checked) window.TikTokUI?.tkSelectedAdd(id); else window.TikTokUI?.tkSelectedDel(id);
      window.TikTokUI?.syncTkSelection();
    }
  });
  $('#tkPmBulkRun')?.addEventListener('click', () => {
    const action = $('#tkPmBulkAction')?.value;
    if (action) window.TikTokUI?.runTkBulk(action);
  });
  // ★ TikTok 商品列表/卡片视图切换。
  $('#tkPmViewListBtn')?.addEventListener('click', () => window.TikTokUI?.setTkViewMode('list'));
  $('#tkPmViewGridBtn')?.addEventListener('click', () => window.TikTokUI?.setTkViewMode('grid'));
  // ★ 按店铺看：点击店铺行下钻该店商品明细（切店铺 + 回商品明细页签）。
  $('#tkPmShopBody')?.addEventListener('click', (event) => {
    const row = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('.tk-shop-row[data-tk-shop]') : null;
    if (!row) return;
    const shopId = row.dataset.tkShop;
    if (!shopId) return;
    state.tiktokShopId = shopId;
    const picker = document.querySelector('#tiktokProductsSelect');
    if (picker) picker.value = shopId;
    window.TikTokUI?.setTkPmTab('items');
    loadTikTokProductCatalog().catch(() => {});
  });
  // ★ 风险诊断：重新诊断（当前商品快照已加载，直接重渲染）。
  $('#tkPmRiskRefreshBtn')?.addEventListener('click', () => window.TikTokUI?.renderTkRisk());
  // ★ 商品明细「详情」按钮：打开 TikTok 商品详情弹窗。
  document.addEventListener('click', (event) => {
    const btn = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('[data-tk-product-detail]') : null;
    if (btn) window.TikTokUI?.openTkProductDetail(btn.dataset.tkProductDetail);
  });
  // ★ 商品详情弹窗关闭。
  $('#tkProductDetailCloseBtn')?.addEventListener('click', () => window.TikTokUI?.closeTkProductDetail());
  const tkProductDetailModal = $('#tkProductDetailModal');
  tkProductDetailModal?.addEventListener('click', (event) => {
    if (event.target === tkProductDetailModal) window.TikTokUI?.closeTkProductDetail();
  });
  // ★ SKU 列「查看 SKU 明细」：打开 SKU 弹窗。
  document.addEventListener('click', (event) => {
    const btn = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('[data-tk-sku-detail]') : null;
    if (btn) window.TikTokUI?.openTkSkuDetail(btn.dataset.tkSkuDetail);
  });
  // ★ 操作列「复制 ID」：对齐 Shopee 商品明细的多操作列。
  document.addEventListener('click', (event) => {
    const btn = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('[data-tk-copy-id]') : null;
    if (!btn) return;
    const id = btn.dataset.tkCopyId || '';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(id).catch(() => {});
    }
  });
  // ★ SKU 明细弹窗关闭。
  $('#tkSkuDetailCloseBtn')?.addEventListener('click', () => window.TikTokUI?.closeTkSkuDetail());
  const tkSkuDetailModal = $('#tkSkuDetailModal');
  tkSkuDetailModal?.addEventListener('click', (event) => {
    if (event.target === tkSkuDetailModal) window.TikTokUI?.closeTkSkuDetail();
  });
  // TikTok「经营总览」的二级页签（经营总览 / 直播与视频 / 商品与订单）：
  // 与 Shopee 订单页同一套 .view-tabs 交互，只切面板显隐，各块数据由自己的刷新按钮重读。
  $('#tiktokTabs')?.addEventListener('click', (event) => {
    const button = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('.view-tab[data-tiktok-tab]')
      : null;
    if (!button) return;
    const tab = button.dataset.tiktokTab;
    const host = document.querySelector('#view-tiktok');
    if (!host) return;
    host.querySelectorAll('#tiktokTabs .view-tab').forEach((btn) => {
      const active = btn.dataset.tiktokTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    host.querySelectorAll('[data-tiktok-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.dataset.tiktokPanel !== tab);
    });
  });
  $('#tiktokOrdersTabs')?.addEventListener('click', (event) => {
    const button = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('[data-tiktok-orders-tab]') : null;
    if (button) switchTikTokOrdersTab(button.dataset.tiktokOrdersTab);
  });
  $('#tiktokOrdersQueryBtn')?.addEventListener('click', () => {
    tiktokOrdersState.page = 1;
    tiktokOrdersState.stats = null;
    tiktokOrdersState.regions = null;
    tiktokOrdersState.fullHistoryStats = null;
    refreshTikTokOrders().catch(() => {});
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
  $('#tiktokOrdersListPrevBtn')?.addEventListener('click', () => {
    if (tiktokOrdersState.page <= 1) return;
    tiktokOrdersState.page -= 1;
    loadTikTokOrders().catch(() => {});
  });
  $('#tiktokOrdersListNextBtn')?.addEventListener('click', () => {
    tiktokOrdersState.page += 1;
    loadTikTokOrders().catch(() => {});
  });
  // 按状态表：点一个状态后筛选下方订单明细。
  $('#tiktokOrdersStatusTable')?.addEventListener('click', (event) => {
    const button = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('.orders-status-filter') : null;
    if (!button) return;
    const status = button.dataset.status || '';
    tiktokOrdersState.status = tiktokOrdersState.status === status ? '' : status;
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
    $('#tiktokOrdersListPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#tiktokOrdersManageStatusTabs')?.addEventListener('click', (event) => {
    const button = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('[data-tiktok-manage-status]') : null;
    if (!button) return;
    tiktokOrdersState.status = button.dataset.tiktokManageStatus || '';
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  });
  $('#tiktokOrdersManageQueryBtn')?.addEventListener('click', () => {
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  });
  $('#tiktokOrdersManageResetBtn')?.addEventListener('click', () => {
    tiktokOrdersState.status = '';
    tiktokOrdersState.page = 1;
    for (const id of ['tiktokOrdersSearch', 'tiktokOrdersListSearch']) {
      const search = $('#' + id);
      if (search) search.value = '';
    }
    loadTikTokOrders().catch(() => {});
  });
  $('#tiktokOrdersListQueryBtn')?.addEventListener('click', () => {
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  });
  $('#tiktokOrdersListResetBtn')?.addEventListener('click', () => {
    tiktokOrdersState.status = '';
    tiktokOrdersState.page = 1;
    for (const id of ['tiktokOrdersSearch', 'tiktokOrdersListSearch']) {
      const search = $('#' + id);
      if (search) search.value = '';
    }
    loadTikTokOrders().catch(() => {});
  });
  $('#tiktokOrdersListStatus')?.addEventListener('change', (event) => {
    tiktokOrdersState.status = event.target.value || '';
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  });
  $('#tiktokOrdersListSearch')?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  });
  // 订单号 / 查看详情点击 → 订单详情弹窗。
  $('#tiktokOrdersListPanel')?.addEventListener('click', (event) => {
    const button = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('.tiktok-order-link') : null;
    if (!button) return;
    window.TikTokUI?.openTikTokOrderDetail(button.dataset.orderId || '');
  });
  $('#tiktokOrdersManageList')?.addEventListener('click', (event) => {
    const button = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('.tiktok-order-link') : null;
    if (!button) return;
    window.TikTokUI?.openTikTokOrderDetail(button.dataset.orderId || '');
  });
  $('#tiktokOrdersSearch')?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  });
  $('#tiktokOrdersGranularity')?.addEventListener('click', (event) => {
    const button = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('[data-tiktok-orders-granularity]') : null;
    if (!button) return;
    tiktokOrdersState.granularity = button.dataset.tiktokOrdersGranularity || 'day';
    $('#tiktokOrdersGranularity').querySelectorAll('[data-tiktok-orders-granularity]').forEach(el => {
      el.classList.toggle('active', el === button);
    });
    window.OrdersInsights?.setTikTokGranularity(tiktokOrdersState.granularity);
    if (tiktokOrdersState.granularity === 'month') {
      loadTikTokOrderStats({ fullHistory: true }).catch(() => {});
    } else if (tiktokOrdersState.stats) {
      window.OrdersInsights?.renderTrend(tiktokOrdersState.stats, 'tiktok');
      window.OrdersInsights?.renderMonthlyTable(tiktokOrdersState.stats, 'tiktok');
    }
  });
  $('#tiktokOrdersRegionQueryBtn')?.addEventListener('click', () => {
    if (tiktokOrdersState.regions) window.OrdersInsights?.renderRegions(tiktokOrdersState.regions, 'tiktok');
    else loadTikTokOrderRegions().catch(() => {});
  });
  $('#tiktokOrdersRegionResetBtn')?.addEventListener('click', () => {
    const level = $('#tiktokOrdersRegionLevel'); if (level) level.value = 'country';
    const metric = $('#tiktokOrdersRegionMetric'); if (metric) metric.value = 'orders';
    const search = $('#tiktokOrdersRegionSearch'); if (search) search.value = '';
    if (tiktokOrdersState.regions) window.OrdersInsights?.renderRegions(tiktokOrdersState.regions, 'tiktok');
    else loadTikTokOrderRegions().catch(() => {});
  });
  $('#tiktokOrdersRegionSearch')?.addEventListener('input', () => {
    if (tiktokOrdersState.regions) window.OrdersInsights?.renderRank(tiktokOrdersState.regions, 'tiktok');
  });
  $('#tiktokOrdersRegionLevel')?.addEventListener('change', () => {
    if (tiktokOrdersState.regions) window.OrdersInsights?.renderRegions(tiktokOrdersState.regions, 'tiktok');
    else loadTikTokOrderRegions().catch(() => {});
  });
  $('#tiktokOrdersRegionRankBody')?.addEventListener('click', (event) => {
    const row = event.target && typeof event.target.closest === 'function'
      ? event.target.closest('tr[data-country-code]') : null;
    if (row) window.OrdersInsights?.selectCountry?.(row.dataset.countryCode);
  });
  // 四个新页签的店铺选择器：换了店就重新读该页签的数据。
  for (const [id, loader] of [
    ['tiktokStoreSelect', loadTikTokStoreDiagnosis],
    ['tiktokAdsDiagnosisSelect', loadTikTokAdsDiagnosis],
    ['tiktokHealthSelect', loadTikTokHealth],
    ['tiktokCreatorsSelect', loadTikTokCreators],
    ['tiktokOrdersSelect', () => {
      tiktokOrdersState.page = 1;
      tiktokOrdersState.stats = null;
      tiktokOrdersState.regions = null;
      tiktokOrdersState.fullHistoryStats = null;
      return refreshTikTokOrders();
    }],
    ['tiktokProductsSelect', loadTikTokProductCatalog],
    ['tiktokFunnelSelect', loadTikTokFunnel],
    ['tiktokContentShopSelect', () => loadTikTokContent({ reset: true })],
    ['tiktokOpenApiSelect', loadTikTokOpenApi],
  ]) {
    $('#' + id)?.addEventListener('change', (event) => {
      state.tiktokShopId = event.target.value;
      // ★ 顶部「店铺」框跟页签内下拉是同一份 state.tiktokShopId，选「全部店铺」也要同步。
      const top = $('#shopSelect');
      if (top) top.value = state.tiktokShopId;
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
  tiktokOrdersState.stats = null;
  tiktokOrdersState.regions = null;
  tiktokOrdersState.fullHistoryStats = null;
  refreshTikTokOrders().catch(() => {});
});
$('#refreshStatusBtn').addEventListener('click', loadSystemStatus);
$('#refreshStatusPortfolioBtn').addEventListener('click', loadStatusPortfolio);
$('#openAdGroupImportBtn').addEventListener('click', () => $('#adGroupImportModal').classList.remove('hidden'));
$('#closeAdGroupImportBtn').addEventListener('click', () => $('#adGroupImportModal').classList.add('hidden'));
(() => {
  const modal = document.getElementById('statusHistoryModal');
  if (!modal) return;
  const close = document.getElementById('closeStatusHistoryBtn');
  if (close) close.addEventListener('click', () => modal.classList.add('hidden'));
  modal.addEventListener('click', event => {
    if (event.target === modal) modal.classList.add('hidden');
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !modal.classList.contains('hidden')) modal.classList.add('hidden');
  });
})();
(() => {
  const modal = document.getElementById('statusShopDetailModal');
  if (!modal) return;
  const close = document.getElementById('closeStatusShopDetailBtn');
  if (close) close.addEventListener('click', () => modal.classList.add('hidden'));
  modal.addEventListener('click', event => {
    if (event.target === modal) modal.classList.add('hidden');
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !modal.classList.contains('hidden')) modal.classList.add('hidden');
  });
})();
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
  const mountTikTokOrdersPageSize = (next) => {
    if (!window.PageSize?.isAllowed(next) || Number(next) === tiktokOrdersState.pageSize) return;
    tiktokOrdersState.pageSize = Number(next);
    tiktokOrdersState.page = 1;
    loadTikTokOrders().catch(() => {});
  };
  window.PageSize?.mount('#tiktokOrdersPageSize', tiktokOrdersState.pageSize, mountTikTokOrdersPageSize);
  window.PageSize?.mount('#tiktokOrdersListPageSize', tiktokOrdersState.pageSize, mountTikTokOrdersPageSize);
  window.FxUi?.mountSwitcher();
  window.FxUi?.mountSwitcher('#fxSettingsMode');
  window.FxUi?.mountSwitcher('#fxModeSwitchTikTok', '#fxModeHintTikTok');
});

/** 切换金额口径后，按当前 TikTok 视图重新拉取并渲染（换算值由后端给）。 */
function reloadTikTokViewForFx() {
  if (state.view === 'tiktok') {
    loadTikTokData().catch(() => {});
    loadTikTokAds().catch(() => {});
    window.TikTokOverviewDashboard?.load?.().catch(() => {});
  } else if (state.view === 'tiktok-orders') {
    refreshTikTokOrders().catch(() => {});
  } else if (state.view === 'tiktok-products') {
    loadTikTokProductCatalog().catch(() => {});
  } else if (state.view === 'tiktok-store') {
    loadTikTokStoreDiagnosis().catch(() => {});
  } else if (state.view === 'tiktok-ads') {
    loadTikTokAdsDiagnosis().catch(() => {});
    window.TikTokMarketingExtrasUI?.load();
  } else if (state.view === 'tiktok-health') {
    loadTikTokHealth().catch(() => {});
  } else if (state.view === 'tiktok-creators') {
    loadTikTokCreators().catch(() => {});
  } else if (state.view === 'tiktok-promotions') {
    loadTikTokPromotions().catch(() => {});
  } else if (state.view === 'tiktok-funnel') {
    loadTikTokFunnel().catch(() => {});
  } else if (state.view === 'tiktok-openapi') {
    loadTikTokOpenApi().catch(() => {});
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
