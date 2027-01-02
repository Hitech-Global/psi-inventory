'use strict';

const { countryName } = require('./country-names');
const { buildShopDomainFreshness } = require('./optimization-router');
const {
  ACCOUNT_BUSINESS_FIELDS,
  ACCOUNT_COMMENT_ENDPOINTS,
  ACCOUNT_SCOPE_DEFS,
  ACCOUNT_VIDEO_FIELDS,
  describeAccountScopes,
} = require('./tiktok-account-catalog');
const { attachProductMedia, loadProductMediaMap } = require('./shopee-product-media');
const {
  capabilityApplication,
  capabilityCategory,
  limitsForApplication,
} = require('./app-capabilities');
const {
  metricSources,
  sourceSummary,
  sourceLabel,
  sourceHint,
  biIsImported,
} = require('./metric-sources');
const {
  previewTrafficReport,
  writeTrafficReport,
  readTrafficReport,
} = require('./shop-traffic-import');
const { identifyShopFromFileName } = require('./shop-name-identification');
const { recordImport, readImportHistory } = require('./shop-traffic-import');
const livestreamImport = require('./shop-livestream-import');
const {
  BACKEND_APPLICATIONS,
  ROLE_TO_BACKEND,
  BACKEND_TO_ROLE,
  ROLE_CAPABILITIES,
  CAPABILITY_ENDPOINTS,
  backendNameForRole,
  appCategoryForRole,
  endpointForCapability,
  applicationDataAvailability,
  ROLE_LABELS,
  applicationForCategory,
} = require('./backend-applications');
const { allCategoryScopes } = require('./application-category-scope');
const { buildCapabilityPackages, buildCapabilityRisks } = require('./capability-packages');
const { schedulerConfig, describeSchedule } = require('./scheduler-utils');
const express = require('express');
const { analyzeCampaignWindow } = require('./analysis-service');
const { buildShopeeSeaEventCalendar, toEventDateSet } = require('./event-calendar');
const { evaluateItemCoverage, buildSystemWarnings } = require('./data-quality');
const { previousPeriod, diagnosePortfolio, diagnoseRow } = require('./portfolio-diagnosis');
const { diagnoseStoreSkus } = require('./store-sku-diagnosis');
const { localIsoDate, addDays } = require('./sync-cycle-utils');
const { effectiveShopTimezone, timezoneSourceOf } = require('./shop-timezone');
const { daysInclusive, localDateRangeEpoch } = require('./backfill-utils');
const { sumPerformance } = require('./metrics');
const { productAdDiagnosis } = require('./product-ads-diagnosis');
const { normalizeManualPromotion, normalizeManualItem } = require('./manual-ad-group');
const { parseShopeeAdGroupFile } = require('./shopee-ad-group-import');
const { ShopeeOperationHistoryRepository } = require('./operation-history-repository');
const { ROLE_SUPER_ADMIN, authorizedShopIds, assertShopAccess } = require('./feishu-auth');
const { BRAND_PORTAL_COOKIE, stateCookie, clearStateCookie, parseCookie } = require('./brand-portal-oauth-service');
const {
  APP_STATE_COOKIE,
  APP_CALLBACK_PATH,
  SUPPORTED_ROLES,
  resolveAppRedirectUrl,
  stateCookie: appStateCookie,
  clearStateCookie: clearAppStateCookie,
  parseCookie: parseAppCookie,
  AppOAuthService,
} = require('./app-oauth-service');
const { ERP_COOKIE, stateCookie: erpStateCookie, clearStateCookie: clearErpStateCookie, parseCookie: parseErpCookie } = require('./erp-oauth-service');
const {
  SHOP_OAUTH_COOKIE,
  stateCookie: shopStateCookie,
  clearStateCookie: clearShopStateCookie,
  parseCookie: parseShopCookie,
} = require('./shop-oauth-service');
const { TIKTOK_COOKIE, stateCookie: tiktokStateCookie, clearStateCookie: clearTikTokStateCookie, parseCookie: parseTikTokCookie } = require('./tiktok-oauth-service');
const { describeTikTokConfig, shopConfigMissing } = require('./tiktok-config-readiness');
const { ADVERTISER_STORE_MAP_KEY, parseAdvertiserStoreMap } = require('./tiktok-scheduled-sync');
const { resolveDateRange, regionTimeZone } = require('./tiktok-query-repository');
const { TikTokContentService } = require('./tiktok-content-service');
const { TikTokVideoCoverService } = require('./tiktok-video-cover-service');
const { readShopContentTokenStatus } = require('./shop-content-token-status');
const { loadOrderRegions } = require('./order-region-service');
const { buildOverviewDashboard } = require('./overview-dashboard-service');
const { loadOrderStats } = require('./order-stats-service');
const { buildOrderCard } = require('./order-cards-service');
const { ExchangeRateRepository } = require('./exchange-rate-repository');
const { ProductManagementRepository } = require('./product-management-repository');
const {
  listVouchersForErp,
  countVouchersForErp,
  summariseVouchersForErp,
  listDiscountsForErp,
  countDiscountsForErp,
  summariseDiscountsForErp,
  listVoucherItemsForErp,
  listDiscountItemsForErp,
} = require('./promotion-repository');
const {
  erpDateOnly, erpLimit, erpOffset, erpBadRequest,
} = require('./erp-detail-query');
const { resolveShopCurrency } = require('./shop-currency');
const {
  buildRateMap, firstCurrency, convertToCny, fxMeta,
  attachSummaryCny, attachStatsCny, attachRegionsCny,
  attachCardsCny, attachListCny, attachDetailCny, attachTikTokOrdersCny, attachTikTokOrderDetailCny,
  attachTikTokOverviewCny, attachTikTokDailyRowsCny, attachTikTokProductSummaryCny,
  attachTikTokRecentOrdersCny, attachTikTokAdsDiagnosisCny, attachTikTokHealthCny,
  attachTikTokLiveCny, attachTikTokCreatorsCny, attachTikTokProductCatalogCny,
  attachShopContentCny,
} = require('./exchange-rate-service');
const { diagnoseTikTokShop } = require('./platforms/tiktok-diagnosis');
const { diagnoseAds: diagnoseTikTokAds } = require('./platforms/tiktok-ads-diagnosis');
const { TikTokHealthService } = require('./platforms/tiktok-health-service');
const { SkillJobManager, normalizeReportLanguage } = require('./skill-job-manager');
const { buildFunnelRows, missingSources } = require('./shop-funnel');
const { ShopeeShopProfileRepository } = require('./shop-profile-repository');
const { buildDayStatus, STATUS_TEXT } = require('./data-gap-status');
const { AD_CHANNELS, describeAdChannel } = require('./ad-channel-status');
const {
  evaluateMeasures, overallStatus, violationTotal, MEASURES,
  findAddToCartDropoffs, ADD_TO_CART_RULES,
} = require('./shop-health-evaluation');

function positiveInt(value, name) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
  return n;
}

function isoDate(value, name) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) throw new Error(`${name} must be YYYY-MM-DD`);
  return String(value);
}

/** 明细接口支持 shop_id（单店）或 shop_ids（多店 / 全部店铺）；allowAll 时空参代表全部已登记店铺。 */
function resolveShopIdsParam(query, { allowAll = true } = {}) {
  if (query.shop_ids !== undefined && String(query.shop_ids).trim() !== '') {
    const ids = String(query.shop_ids).split(',').map(value => positiveInt(value.trim(), 'shop_ids'));
    const unique = [...new Set(ids)];
    if (unique.length > 100) throw new Error('shop_ids must contain between 1 and 100 shop IDs');
    return { shopIds: unique, shopId: unique.length === 1 ? unique[0] : null };
  }
  if (query.shop_id === undefined || query.shop_id === '') {
    if (allowAll) return { shopIds: null, shopId: null };
    throw new Error('shop_id or shop_ids is required');
  }
  const shopId = positiveInt(query.shop_id, 'shop_id');
  return { shopIds: [shopId], shopId };
}

async function shopIdsForDetail(db, shopIds) {
  if (shopIds) return shopIds;
  const result = await db.query('SELECT shop_id FROM shopee_shops ORDER BY shop_id');
  return result.rows.map(row => Number(row.shop_id)).filter(Number.isSafeInteger);
}

async function collectForShops(shopIds, loader) {
  const settled = await Promise.all(shopIds.map(async shopId => ({ shopId, rows: await loader(shopId) })));
  return settled.flatMap(({ shopId, rows }) => (rows || []).map(row => ({ ...row, shopId })));
}

async function collectSearchItemsForShops(shopIds, loader) {
  const settled = await Promise.all(shopIds.map(async shopId => ({ shopId, map: await loader(shopId) })));
  const merged = new Map();
  for (const { shopId, map } of settled) {
    for (const [campaignId, items] of (map instanceof Map ? map : new Map()).entries()) {
      merged.set(`${shopId}:${Number(campaignId)}`, items || []);
    }
  }
  return merged;
}

/**
 * 哪些订单状态算「收到了钱」。
 *
 * ★ 页面上写着「取消掉的订单不算营业额」——
 *   那么代码就必须真的不算，
 *   不然那一行字就是在骗读者。
 * ★ 还没付钱的（UNPAID）、正在取消的（IN_CANCEL）、
 *   要退的（TO_RETURN / IN_RETURN）也不算 ——
 *   那些钱还没有到手，
 *   甚至可能已经要退回去。
 */
const REVENUE_ORDER_STATUSES = new Set([
  'COMPLETED', 'SHIPPED', 'TO_CONFIRM_RECEIVE',
  'PROCESSED', 'READY_TO_SHIP', 'PAID',
]);

/** 取消掉的（含正在取消的）。 */
const CANCELLED_ORDER_STATUSES = new Set(['CANCELLED', 'IN_CANCEL']);

/** 有退货退款记录的订单 —— 按状态统计时单独归为「退货退款」状态。 */
const RETURN_REFUND_STATUS = 'RETURN_REFUND';

function sourceEvidenceMetric(row, key) {
  const value = row?.raw_json?.sourceMetrics?.[key];
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function aggregateGmsSellerEvidence(rows = [], startDate, endDate) {
  const expectedDays = daysInclusive(startDate, endDate);
  const grouped = new Map();
  for (const row of rows) {
    if (row?.raw_json?.sourceFormat !== 'SHOPEE_GMS_SELLER_CENTRE_EXPORT' || !row.campaign_id) continue;
    const key = row.shop_id === undefined || row.shop_id === null
      ? Number(row.campaign_id)
      : `${row.shop_id}:${Number(row.campaign_id)}`;
    if (!grouped.has(key)) grouped.set(key, { exact: null, days: new Map() });
    const entry = grouped.get(key);
    const periodStart = String(row.period_start).slice(0, 10);
    const periodEnd = String(row.period_end).slice(0, 10);
    if (periodStart === startDate && periodEnd === endDate) entry.exact = row;
    if (periodStart === periodEnd && periodStart >= startDate && periodStart <= endDate && !entry.days.has(periodStart)) entry.days.set(periodStart, row);
  }
  const result = new Map();
  for (const [campaignId, entry] of grouped.entries()) {
    const sourceRows = entry.exact ? [entry.exact] : (entry.days.size === expectedDays ? Array.from(entry.days.values()) : []);
    if (!sourceRows.length) continue;
    const itemMap = new Map();
    for (const row of sourceRows) {
      for (const item of row.items || []) {
        const itemId = Number(item.itemId);
        if (!Number.isSafeInteger(itemId) || itemId <= 0) continue;
        if (!itemMap.has(itemId)) itemMap.set(itemId, { voucherAmount: 0, voucheredSales: 0, evidenceDays: 0 });
        const target = itemMap.get(itemId);
        target.voucherAmount += Number(item.voucherAmount || 0);
        target.voucheredSales += Number(item.voucheredSales || 0);
        target.evidenceDays += 1;
      }
    }
    result.set(campaignId, {
      voucherAmount: sourceRows.reduce((sum, row) => sum + Number(sourceEvidenceMetric(row, 'voucherAmount') || 0), 0),
      voucheredSales: sourceRows.reduce((sum, row) => sum + Number(sourceEvidenceMetric(row, 'voucheredSales') || 0), 0),
      coverage: entry.exact ? 'EXACT_RANGE' : 'DAILY_COMPLETE',
      evidenceRows: sourceRows.length,
      items: Object.fromEntries(Array.from(itemMap.entries()).map(([itemId, metrics]) => [String(itemId), metrics])),
    });
  }
  return result;
}

function optionalCode(value, name) {
  if (value === undefined || value === null || value === '') return null;
  const normalized = String(value).trim().toUpperCase();
  if (!/^[A-Z0-9_-]{1,32}$/.test(normalized)) throw new Error(`${name} contains invalid characters`);
  return normalized;
}

function parseShopIds(value) {
  if (value === undefined || value === null || value === '') return [];
  const ids = String(value)
    .split(',')
    .map(part => Number(part.trim()))
    .filter(Number.isSafeInteger);
  return Array.from(new Set(ids));
}

function eventMixForRange(startDate, endDate) {
  const startYear = Number(startDate.slice(0, 4));
  const endYear = Number(endDate.slice(0, 4));
  const events = [];
  for (let year = startYear; year <= endYear; year += 1) {
    for (const row of buildShopeeSeaEventCalendar(year)) {
      if (row.eventDate >= startDate && row.eventDate <= endDate) events.push(row);
    }
  }
  return {
    totalEventDays: events.length,
    doubleDayCount: events.filter(row => row.eventType === 'DOUBLE_DAY').length,
    payday25Count: events.filter(row => row.eventType === 'PAYDAY_25').length,
    dates: events.map(row => row.eventDate),
  };
}

function comparisonContext(startDate, endDate, previousStartDate, previousEndDate) {
  const currentEventMix = eventMixForRange(startDate, endDate);
  const previousEventMix = eventMixForRange(previousStartDate, previousEndDate);
  const eventMixMismatch =
    currentEventMix.doubleDayCount !== previousEventMix.doubleDayCount ||
    currentEventMix.payday25Count !== previousEventMix.payday25Count;
  return {
    currentEventMix,
    previousEventMix,
    eventMixMismatch,
    warning: eventMixMismatch
      ? '当前周期与上一周期的大促日构成不同，环比只作为经营信号；请结合普通日与活动日明细验证。'
      : null,
  };
}

function eventSetForRange(startDate, endDate) {
  const startYear = Number(startDate.slice(0, 4));
  const endYear = Number(endDate.slice(0, 4));
  const rows = [];
  for (let year = startYear; year <= endYear; year += 1) rows.push(...buildShopeeSeaEventCalendar(year));
  return toEventDateSet(rows.filter(row => row.eventDate >= startDate && row.eventDate <= endDate));
}

function storeDetailMetrics(row) {
  if (!row) return null;
  const shopBiAvailable = Boolean(row.shopBiAvailable);
  const sales = shopBiAvailable ? Number(row.sales || 0) : null;
  const orders = shopBiAvailable ? Number(row.orders || 0) : null;
  const productClicks = shopBiAvailable ? Number(row.productClicks || 0) : null;
  const productViews = shopBiAvailable ? Number(row.productViews || 0) : null;
  const attributionMismatch = shopBiAvailable ? Number(row.broadGmv || 0) > sales : null;
  const estimatedNaturalSales = shopBiAvailable && !attributionMismatch
    ? sales - Number(row.broadGmv || 0)
    : null;
  return {
    ...row,
    sales,
    orders,
    unitsSold: shopBiAvailable ? Number(row.unitsSold || 0) : null,
    productClicks,
    productViews,
    visitorDays: shopBiAvailable ? Number(row.visitorDays || 0) : null,
    avgItemConversionRate: shopBiAvailable ? row.avgItemConversionRate : null,
    avgOrderConversionRate: shopBiAvailable ? row.avgOrderConversionRate : null,
    voucherSales: shopBiAvailable ? Number(row.voucherSales || 0) : null,
    voucherBuyers: shopBiAvailable ? Number(row.voucherBuyers || 0) : null,
    voucherCost: shopBiAvailable ? Number(row.voucherCost || 0) : null,
    adSpendRatioToBiSales: shopBiAvailable && sales > 0 ? Number(row.adExpense || 0) / sales : null,
    adGmvShareOfBiSales: shopBiAvailable && sales > 0 ? Number(row.broadGmv || 0) / sales : null,
    estimatedNaturalSales,
    adAttributionExceedsBiSales: attributionMismatch,
    orderPerProductClick: shopBiAvailable && productClicks > 0 ? orders / productClicks : null,
  };
}

function addSkuPeriodComparison(currentRows, previousRows) {
  const previousMap = new Map((previousRows || []).map(row => [String(row.itemId), row]));
  return (currentRows || []).map(row => {
    const previous = previousMap.get(String(row.itemId)) || null;
    const currentSales = row.totalSales;
    const previousSales = previous ? previous.totalSales : null;
    const comparable = currentSales !== null && currentSales !== undefined && previousSales !== null && previousSales !== undefined;
    const salesDelta = comparable ? Number(currentSales) - Number(previousSales) : null;
    const salesChange = comparable && Number(previousSales) !== 0
      ? salesDelta / Math.abs(Number(previousSales))
      : (comparable && Number(currentSales) === 0 ? 0 : null);
    return {
      ...row,
      previousTotalSales: comparable ? Number(previousSales) : null,
      salesDelta,
      salesChange,
    };
  });
}

function skuContributionSummary(rows) {
  const comparable = (rows || []).filter(row => row.salesDelta !== null && Number.isFinite(Number(row.salesDelta)));
  const growth = comparable.filter(row => Number(row.salesDelta) > 0).sort((a,b) => Number(b.salesDelta) - Number(a.salesDelta)).slice(0,5);
  const drag = comparable.filter(row => Number(row.salesDelta) < 0).sort((a,b) => Number(a.salesDelta) - Number(b.salesDelta)).slice(0,5);
  return {
    available: comparable.length > 0,
    comparableCount: comparable.length,
    growth,
    drag,
  };
}

function escapeHtmlText(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

/**
 * The live partner number of an application.
 *
 * There may be more than one on record — a test one and a live one — and
 * the live one is the larger of the two.
 */
function livePartnerId(value) {
  const ids = String(value || '').split(',').map(part => part.trim()).filter(Boolean);
  if (!ids.length) return null;
  const live = ids.slice().sort((a, b) => Number(b) - Number(a))[0];
  return Number.isFinite(Number(live)) ? live : ids[ids.length - 1];
}

/**
 * 授权发起了，但平台没把浏览器送回来。
 *
 * ★ 读者点完「连接」会被送到开放平台，
 *   平台授权完再把他送回我们的回调地址 ——
 *   **送回哪里，是开放平台后台登记的那个地址说了算**，
 *   不是我们发出去的链接上写的那个说了算。
 * ★ 如果那个应用在后台登记的不是我们的地址，
 *   平台就把他留在自己的页面上，
 *   而我们这边只看到「没有令牌」——
 *   读者于是以为自己没点到，或者以为自己弄错了。
 * ★ 这里把「发起了、但没回来」这件事说出来，
 *   并且把他该去后台填的那一串地址一起给出去。
 *
 * @returns {Promise<Map<string, {attempts: number, lastAttemptAt: string, redirectUri: string}>>}
 *   键是 `${shopId}:${appRole}`。
 */
async function unreturnedAuthorizations(pool) {
  const map = new Map();
  // ★ 老库上还没有 failure_code 那一列 ——
  //   查不动就按老样子查，
  //   别因为一个提示字段把整张表拖垮。
  const where = 'consumed_at IS NULL AND expires_at < now() AND failure_code IS NULL';
  let result;
  try {
    result = await pool.query(
      `SELECT expected_shop_id, app_role,
              count(*)::int AS attempts,
              max(created_at) AS last_attempt_at,
              max(redirect_uri) AS redirect_uri
         FROM shopee_oauth_states
        WHERE ${where}
        GROUP BY expected_shop_id, app_role`,
    );
  } catch (error) {
    result = await pool.query(
      `SELECT expected_shop_id, app_role,
              count(*)::int AS attempts,
              max(created_at) AS last_attempt_at,
              max(redirect_uri) AS redirect_uri
         FROM shopee_oauth_states
        WHERE consumed_at IS NULL AND expires_at < now()
        GROUP BY expected_shop_id, app_role`,
    );
  }
  for (const row of result.rows) {
    map.set(`${row.expected_shop_id}:${row.app_role}`, {
      attempts: Number(row.attempts) || 0,
      lastAttemptAt: row.last_attempt_at,
      redirectUri: row.redirect_uri || null,
    });
  }
  return map;
}

/**
 * 回调回来了，但是败了。
 *
 * ★ 这一类和上面那一类必须分开说 ——
 *   上面是「浏览器没回来」，
 *   这一类是「回来了，我们没接住」，
 *   而后者页面能说出败在哪一步。
 * @returns {Promise<Map<string, {code: string, at: string, role: string}>>}
 */
async function failedAuthorizations(pool) {
  const map = new Map();
  try {
    const result = await pool.query(
      `SELECT DISTINCT ON (expected_shop_id, app_role)
              expected_shop_id, app_role, failure_code, created_at
         FROM shopee_oauth_states
        WHERE failure_code IS NOT NULL
        ORDER BY expected_shop_id, app_role, created_at DESC`,
    );
    for (const row of result.rows) {
      map.set(`${row.expected_shop_id}:${row.app_role}`, {
        role: row.app_role,
        code: row.failure_code,
        at: row.created_at,
      });
    }
  } catch (error) {
    // ★ 这一段是提示，不是主表 ——
    //   老库上还没有那一列，它挂了就让它安静待着，
    //   别把整张表拖垮。
    return map;
  }
  return map;
}

/**
 * 授权这一步出错了 —— 回系统里去说，别把 JSON 摆在那里。
 *
 * ★ 读者是从系统里点「连接」过来的，
 *   授权出问题之后最该看见的是**自己回到了哪里、出了什么事**。
 * ★ 而一坨 JSON 只会让人以为系统坏了 ——
 *   实际上没坏，只是这一步没走通。
 * ★ 错误**码**带回去，不带原文 ——
 *   原文里有英文，页面上要给人看的那句话得由页面自己说。
 *
 * @param {object} options
 * @param {import('express').Response} options.res
 * @param {string} [options.app]  出问题的是哪个应用（video / online / marketing…）。
 * @param {Error & {code?: string}} [options.error]
 */
function redirectOAuthFailure(res, { app = null, error = null } = {}) {
  const code = String((error && error.code) || 'OAUTH_FAILED').slice(0, 60);
  const params = new URLSearchParams({ panel: 'connections', oauth_error: code });
  if (app) params.set('app', String(app).toLowerCase());
  res.redirect(302, `/?${params.toString()}`);
}

/**
 * 平台把授权码送回来时叫的名字，有两个。
 *
 * ★ 老的店铺授权流程回 `code`，
 *   而开放平台后来那套 OAuth2 回的是 `auth_code` ——
 *   两个都收，是因为只收一个的时候，
 *   收到另一个名字的那一半请求会被当成「平台没给码」，
 *   授权链接被消耗不掉，读者在页面上只看到「未授权」，
 *   而真正的理由（参数名对不上）谁也看不见。
 *
 * @param {import('express').Request} req
 * @returns {string}
 */
function authorizationCodeFrom(req) {
  const query = (req && req.query) || {};
  for (const name of ['code', 'auth_code']) {
    const value = query[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/**
 * 授权回调留一行日志。
 *
 * ★ 这一条链路以前完全没有记录，
 *   于是「授权在平台上走完了，我们这儿却没有令牌」只能靠猜：
 *   是平台没把浏览器送回来，还是我们把它挡回去了？
 * ★ 现在每次回调都留下一行：
 *   有没有 state、有没有 code、最后成了还是败了。
 * ★ 只写有没有，不写值 ——
 *   授权码是一次性的凭据，不该进日志。
 */
function logOAuthCallback(kind, { state = null, code = null, result = 'ok' } = {}) {
  const flag = value => (value ? 'yes' : 'no');
  console.log(`[oauth-callback] ${kind} state=${flag(state)} code=${flag(code)} result=${String(result || 'ok').slice(0, 80)}`);
}

/**
 * 日期列只取 YYYY-MM-DD。
 * ★ pg 把 DATE 列读成 Date 对象，直接 String(date).slice(0,10)
 *   会得到 "Thu Dec 17" 这种星期缩写，前端再 slice(0,10) 就显示成星期。
 *   这里统一转成 ISO 日期。
 */
function dateOnly(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  const match = text.match(/^\d{4}-\d{2}-\d{2}/);
  if (match) return match[0];
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return text.slice(0, 10);
}

/** 「已拿到多少」列的计数格式 —— 千分位，非数字当 0。 */
function formatErpCount(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : '0';
}

function createShopeeAnalyticsRouter({
  repository,
  strategyRepository,
  queryRepository,
  // ★ 数据库 ——
  //   有些写入不走 repository，直接落表（访客数据的导入就是）。
  //   没传就从 queryRepository 拿 ——
  //   它本来就是从 pool 建出来的。
  pool = null,
  // ★ 服务器这一版是哪一版 ——
  //   页面拿它跟自己比，对不上就知道自己用的是缓存里的旧脚本。
  scriptRevision = null,
  adPromotionRepository = null,
  operationHistoryRepository = null,
  shopScopeRepository = null,
  backupStatusProvider = async () => null,
  skillReportRepository = null,
  runSkillAnalysis = null,
  runAdGroupSkillAnalysis = null,
  brandPortalOAuthService = null,
  erpOAuthService = null,
  appOAuthService = null,
  shopOAuthService = null,
  tiktokOAuthService = null,
  shopHealthRepository = null,
  shopBiRepository = null,
  // ★ 产品管理页要读的商品档案 ——
  //   没注入就从 pool 建一个（跟汇率仓储一样的做法）。
  productManagementRepository = null,
  returnRepository = null,
  shopeeTokenRepository = null,
  tiktokQueryRepository = null,
  tiktokMarketingOAuthService = null,
  tiktokAccountOAuthService = null,
  tiktokMarketingTokenRepository = null,
  tiktokMarketingSyncRunner = null,
  tiktokMarketingExtrasService = null,
  tiktokCreatorRepository = null,
  tiktokTokenRepository = null,
  tiktokCreatorSyncRunner = null,
  tiktokOrderSyncRunner = null,
  tiktokHealthService = null,
  tiktokPerformanceRepository = null,
  tiktokPerformanceSyncRunner = null,
  // ★ TikTok 平台接入台账服务（连通检测 / 刷新 / 解绑 / 备注 / 操作日志 / cipher）。
  //   没注入时 /tiktok/ledger/* 如实回 503，而不是假装成功。
  tiktokLedgerService = null,
  // ★ TikTok Open API 明细补齐服务（商品详情/库存/促销/退货/结算单/SKU 表现等）。
  tiktokOpenApiDetailsService = null,
  // ★ 订单明细弹窗的取数服务 ——
  //   它只做 SELECT 与「实时问平台」，不写库。
  //   没注入时接口要如实说「未启用」，而不是拿库里的旧值造一份明细。
  orderDetailService = null,
}) {
  const router = express.Router();
  const skillJobManager = new SkillJobManager();
  // ★ TikTok 内容营销（短视频 / 直播 / 联盟营销）：复用已注入的各 TikTok 服务，
  //   只读聚合，与 Shopee /shop-content 一样按页签分片响应。
  const tiktokContentPool = pool || (queryRepository && queryRepository.pool) || null;
  // 短视频广告行缺封面时：读 tiktok_video_covers 缓存；「刷新封面」按作品 ID 去 TikTok 公开页解析。
  const tiktokVideoCoverService = new TikTokVideoCoverService({ pool: tiktokContentPool });
  const tiktokContentService = new TikTokContentService({
    pool: tiktokContentPool,
    performanceRepository: tiktokPerformanceRepository,
    creatorRepository: tiktokCreatorRepository,
    marketingExtrasService: tiktokMarketingExtrasService,
    accountOAuthService: tiktokAccountOAuthService,
    tiktokQueryRepository,
    videoCoverService: tiktokVideoCoverService,
  });
  // ★ 后台 App List 的原样 ——
  //   名字、类别、partner id 都在这儿算一次。
  //   ★ **按后台的应用**给，不是按系统的角色 ——
  //   系统里的 MARKETING 角色对应后台的 Affiliate Marketing，
  //   STORE_OPS_BRAIN 角色对应后台的 Marketing。
  const APPLICATION_CATALOGUE_NAMES = Object.fromEntries(
    Object.entries(BACKEND_APPLICATIONS).map(([backend, application]) => [backend, application.backendName]),
  );
  const APPLICATION_CATALOGUE_CATEGORIES = Object.fromEntries(
    Object.entries(BACKEND_APPLICATIONS).map(([backend, application]) => [backend, application.appCategory]),
  );
  const APPLICATION_CATALOGUE_PARTNER_IDS = Object.fromEntries(
    Object.entries(BACKEND_APPLICATIONS).map(([backend, application]) => [backend, {
      live: application.livePartnerId,
      test: application.testPartnerId,
    }]),
  );

  // ★ 哪些应用授权了也拿不到数 ——
  //   有些能力在平台上压根没有这个端点，
  //   或者这个应用类别没有它的权限。
  //   ★ 那种情况下「已授权」会误导 ——
  //   读者以为是自己哪里配错了，
  //   而实际上授权与不授权拿到的东西一样。
  //   → 所以把这个说清楚。
  // ★ 每个应用的数据从哪来 ——
  //   读者要决定「值不值得去授权它」：
  //   拿到数的值得，平台给的不用去，
  //   而我们还没接的，**那是我们的活**。
  const APPLICATION_CATALOGUE_AVAILABILITY = Object.fromEntries(
    Object.keys(BACKEND_APPLICATIONS).map(backend => [backend, applicationDataAvailability(backend)]),
  );

  // ★ 回调**域名** —— 开放平台里那个框要的就是这个。
  //   ★ 从**配置**里取，不是从「他正在访问的地址」取 ——
  //     他可能通过 IP 或别名访问，
  //     那时候照着显示的填，后台登记的跟实际发出去的就不一致了。
  //   ★ 而这里算出来的，跟我们真正发给 Shopee 的 redirect_uri
  //     是同一个来源 —— 所以它们必然一致。
  const APPLICATION_CATALOGUE_CALLBACK_DOMAIN = (() => {
    const result = {};
    for (const [backend, role] of Object.entries(BACKEND_TO_ROLE)) {
      try {
        const url = new URL(resolveAppRedirectUrl(role));
        result[backend] = url.origin;
      } catch {
        // ★ 没有配就说明这个角色还没准备好 ——
        //   那就不显示，别拿一个猜的地址让人去填。
      }
    }
    return result;
  })();

  const APPLICATION_CATALOGUE_UNAVAILABLE = (() => {
    const result = {};
    for (const [backend, role] of Object.entries(BACKEND_TO_ROLE)) {
      const capabilities = ROLE_CAPABILITIES[role] || [];
      const unusable = capabilities.filter(key => {
        const endpoint = CAPABILITY_ENDPOINTS[key];
        return endpoint && endpoint.unavailable;
      });
      if (!unusable.length) continue;
      result[backend] = {
        count: unusable.length,
        total: capabilities.length,
        capabilities: unusable.map(key => {
          const endpoint = CAPABILITY_ENDPOINTS[key] || {};
          return {
            key,
            // ★ 原因要分清 ——
            //   「平台上没有这个端点」与「这个类别没权限」
            //   不是一回事，读者该知道的也不同。
            reason: endpoint.unavailableReason || endpoint.unavailable || null,
            note: endpoint.note || null,
            // ★ 这一项**有别的路可走**吗 ——
            //   读者要的不只是「拿不到」，而是「那怎么办」。
            //   有替代路径就单独写出来，页面照着说，
            //   免得读者以为只能干等。
            alternative: endpoint.alternative || null,
            endpointPath: endpoint.path || null,
          };
        }),
      };
    }
    return result;
  })();

  // ★ 兜底 ——
  //   没显式传就从 queryRepository 拿。
  //   ★ 不兜底的话，访客数据的导入在生产上就是 500 ——
  //   而生产装配里并没有传 pool。
  const db = pool || (queryRepository && queryRepository.pool) || null;
  // 生产装配只传 queryRepository；老路由仍直接引用 pool。
  // 在这里统一回填，避免“仓储可用但订单接口 503”的分裂状态。
  pool = db;

  /**
   * 订单接口读汇率的唯一入口。
   * ★ 没配表 / 读失败时返回空表 —— 订单照常显示原币，页面给出「未配置汇率」提示，
   *   不让汇率配置的问题把整个订单页打挂。
   */
  async function rateMapForOrders() {
    if (!db) return {};
    try {
      return buildRateMap(await new ExchangeRateRepository({ pool: db }).listRates());
    } catch (error) {
      console.warn('[exchange-rates] 读取汇率失败，订单金额保持原币：', error.message);
      return {};
    }
  }

  const operationRepo = operationHistoryRepository ||
    (adPromotionRepository && adPromotionRepository.pool ? new ShopeeOperationHistoryRepository({ pool: adPromotionRepository.pool }) : null);

  /**
   * 拿来认店的那些店。
   *
   * ★ 认店要三个名字 ——
   *   import_source_shop_name：注册店铺时填的那个，
   *   那就是卖家中心里的店名，**最准**。
   *   display_name：给人看的名字，通常也带店名。
   *   operator_label：内部显示名。
   * ★ 读者能看的店跟他能写的店是一回事 ——
   *   他看不见的店，就不用拿它的报表来认。
   */
  async function listShopsForIdentification(req) {
    if (!queryRepository || typeof queryRepository.listShops !== 'function') return [];
    let shops = await queryRepository.listShops({ activeOnly: true });
    if (req.auth?.enabled && req.auth.role !== ROLE_SUPER_ADMIN) {
      const allowed = new Set(req.auth.shopIds || []);
      shops = shops.filter(shop => allowed.has(shop.shopId));
    }
    return shops;
  }

  function scopeError(code, message, status = 422) {
    const error = new Error(message);
    error.code = code;
    error.status = status;
    return error;
  }

  /**
   * 把查询参数里的日期区间规整成 [startDate, endDate]。
   *
   * TikTok 的报表端点有 30 天跨度上限，所以这里给的默认区间（30 天）
   * 与那个限制对齐 —— 调度脚本与页面看到的口径一致。
   *
   * ★ 时区：TikTok 的店铺档案里没有独立的 timezone 字段（不像 Shopee 的
   *   店铺档案），只有 region_group。所以按区域取时区。
   *   区域缺省是 ROW（东南亚），UTC+8。
   *
   * @param {object} query Express 的 req.query
   * @returns {{startDate: string, endDate: string}}
   */
  function resolveTikTokDateRange(query = {}) {
    const regionGroup = String(query.region_group || 'ROW').trim().toUpperCase();
    const today = localIsoDate(new Date(), regionTimeZone(regionGroup));
    const end = isoDate(query.end_date || today, 'end_date');
    const start = query.start_date ? isoDate(query.start_date, 'start_date') : null;
    if (!start) return resolveDateRange({ startDate: null, endDate: end, today: new Date() });
    if (start > end) throw scopeError('TIKTOK_DATE_RANGE_INVALID', 'start_date must be <= end_date', 400);
    return { startDate: start, endDate: end };
  }

  router.get('/shop-scopes', async (req, res, next) => {
    try {
      if (!shopScopeRepository) throw new Error('Shop scope registry is unavailable');
      let shopScopes = await shopScopeRepository.list();
      if (req.auth?.enabled && req.auth.role !== ROLE_SUPER_ADMIN) {
        const allowed = new Set(req.auth.shopIds || []);
        shopScopes = shopScopes.filter(scope => allowed.has(scope.shopId));
      }
      res.json({ shopScopes });
    } catch (error) { next(error); }
  });

  router.post('/shop-scopes/import-only', express.json({ limit: '32kb' }), async (req, res, next) => {
    try {
      if (req.auth?.enabled && req.auth.role !== ROLE_SUPER_ADMIN) {
        throw scopeError('SUPER_ADMIN_REQUIRED', '只有超级管理员可以注册新店铺。', 403);
      }
      if (!shopScopeRepository) throw new Error('Shop scope registry is unavailable');
      const shopId = positiveInt(req.body && req.body.shopId, 'shopId');
      const scope = await shopScopeRepository.registerImportOnly({
        shopId,
        operatorLabel: req.body && req.body.operatorLabel,
        importSourceShopName: req.body && req.body.importSourceShopName,
        countryCode: optionalCode(req.body && req.body.countryCode, 'countryCode'),
        brandCode: optionalCode(req.body && req.body.brandCode, 'brandCode'),
      });
      res.status(201).json({ ok: true, shopScope: scope });
    } catch (error) { next(error); }
  });

  router.get('/shops', async (req, res, next) => {
    try {
      let shops = await queryRepository.listShops({ activeOnly: req.query.include_inactive !== '1' });
      if (req.auth?.enabled && req.auth.role !== ROLE_SUPER_ADMIN) {
        const allowed = new Set(req.auth.shopIds || []);
        shops = shops.filter(shop => allowed.has(shop.shopId));
      }
      const countries = Array.from(new Map(shops.map(shop => [
        shop.countryCode,
        { code: shop.countryCode, name: countryName(shop.countryCode, shop.countryName) },
      ])).values()).sort((a, b) => String(a.code || '').localeCompare(String(b.code || '')));
      const brands = Array.from(new Map(shops.map(shop => [
        shop.brandCode,
        { code: shop.brandCode, name: shop.brandName || shop.brandCode },
      ])).values()).sort((a, b) => String(a.code || '').localeCompare(String(b.code || '')));
      res.json({ shops, countries, brands });
    } catch (error) {
      next(error);
    }
  });

  /**
   * The state of every shop's connections, for the settings panel.
   *
   * A reader wants one place that says which shop is missing which
   * connection, rather than having to open each shop's page to find out.
   * The counts come from the repository in one pass; the credential and
   * callback state comes from the two services, which hold the settings
   * that live outside the database.
   */
  router.get('/shop-connections', async (req, res, next) => {
    try {
      let shops = await queryRepository.listShops({ activeOnly: false });
      if (req.auth?.enabled && req.auth.role !== ROLE_SUPER_ADMIN) {
        const allowed = new Set(req.auth.shopIds || []);
        shops = shops.filter(shop => allowed.has(shop.shopId));
      }
      const coverage = await queryRepository.getShopConnectionCoverage();
      const coverageByShop = new Map(coverage.map(row => [row.shopId, row]));
      // ★ 授权发起了却没有回来的那些 ——
      //   它们在页面上要单独说一句话，
      //   因为「没有令牌」这件事本身不会告诉读者原因。
      const unreturnedPool = pool || queryRepository.pool || null;
      const unreturned = unreturnedPool
        ? await unreturnedAuthorizations(unreturnedPool)
        : new Map();

      // ★ 卖家账号分组（3PF）——
      //   同一个卖家账号下面挂着好几个不同的 shop_id，
      //   而平台一次授权返回的令牌**覆盖所有被勾选的店**。
      //   所以「这家店属于哪个账号、那个账号下还有谁」不是显示用的装饰：
      //   它决定了重新授权时该勾哪几个店，勾漏一个那家就没令牌。
      const accountGroups = new Map();
      for (const shop of shops) {
        const group = shop.accountGroup || null;
        if (!group) continue;
        if (!accountGroups.has(group)) accountGroups.set(group, []);
        accountGroups.get(group).push({
          shopId: shop.shopId,
          displayName: shop.displayName,
          countryCode: shop.countryCode,
        });
      }

      const rows = [];
      for (const shop of shops) {
        const [erp, brandPortal, video, online] = await Promise.all([
          erpOAuthService
            ? erpOAuthService.status({ shopId: shop.shopId }).catch(() => null)
            : Promise.resolve(null),
          brandPortalOAuthService
            ? brandPortalOAuthService.status({ shopId: shop.shopId }).catch(() => null)
            : Promise.resolve(null),
          shopOAuthService
            ? shopOAuthService.status({ role: 'VIDEO', shopId: shop.shopId }).catch(() => null)
            : Promise.resolve(null),
          shopOAuthService
            ? shopOAuthService.status({ role: 'ONLINE', shopId: shop.shopId }).catch(() => null)
            : Promise.resolve(null),
        ]);
        const cover = coverageByShop.get(shop.shopId) || {};
        rows.push({
          shopId: shop.shopId,
          displayName: shop.displayName,
          countryName: shop.countryName,
          brandName: shop.brandName,
          // ★ 应用的名字与 partner id ——
          //   从权威源（后台 App List 的原样）来，
          //   页面不用自己再写一遍。
          //   ★ 名字**按后台的应用**给，不是按系统的角色 ——
          //   系统里的 MARKETING 角色用的是后台的 Affiliate Marketing，
          //   而 STORE_OPS_BRAIN 角色用的是后台的 Marketing。
          //   ★ 早先这里没带，页面只能退回自己那份按角色写的，
          //   于是两个角色都显示成了「Affiliate Marketing」。
          applicationNames: APPLICATION_CATALOGUE_NAMES,
          applicationCategories: APPLICATION_CATALOGUE_CATEGORIES,
          applicationPartnerIds: APPLICATION_CATALOGUE_PARTNER_IDS,
          // ★ 授权了也拿不到数的那几个 ——
          //   页面要标出来，
          //   否则「已授权」会让人以为是自己配错了。
          applicationUnavailable: APPLICATION_CATALOGUE_UNAVAILABLE,
          // ★ 这个应用的数据从哪来 ——
          //   'usable' 授权后就能拿到数
          //   'platform_unavailable' 平台上实测取不到
          //   'not_integrated' 端点在，我们还没接
          applicationAvailability: APPLICATION_CATALOGUE_AVAILABILITY,
          // ★ 回调域名 ——
          //   从配置里算出来的，跟真正发给平台的那一串同一个来源。
          callbackDomains: APPLICATION_CATALOGUE_CALLBACK_DOMAIN,
          // ★ 角色在界面上的中文名 ——
          //   系统里的角色名是英文缩写，
          //   读者看到一串缩写既不知道那是什么，
          //   也对不上自己在后台看到的东西。
          roleLabels: ROLE_LABELS,
          // Two shops can be registered from the same store under different
          // names, and the name they were registered under is often the only
          // thing that tells them apart.
          importSourceShopName: shop.importSourceShopName || null,
          dataSourceCapability: shop.dataSourceCapability || null,
          // ★ 卖家账号分组（3PF）——
          //   accountGroup 是账号标识，accountGroupShops 是这个账号下的其它店。
          accountGroup: shop.accountGroup || null,
          accountGroupShops: shop.accountGroup
            ? (accountGroups.get(shop.accountGroup) || []).filter(item => item.shopId !== shop.shopId)
            : [],
          accountGroupSize: shop.accountGroup ? (accountGroups.get(shop.accountGroup) || []).length : 0,
          marketplaceRegion: shop.marketplaceRegion || null,
          currency: shop.currency || null,
          shopBi: {
            days: cover.biDays || 0,
            latestDate: cover.biLatest || null,
          },
          livestream: {
            days: cover.livestreamDays || 0,
            latestDate: cover.livestreamLatest || null,
          },
          returns: {
            rows: cover.returnRows || 0,
            latestDate: cover.returnLatest || null,
          },
          erp: erp
            ? {
              credentialConfigured: Boolean(erp.credentialConfigured),
              tokenPresent: Boolean(erp.tokenPresent),
              tokenExpiresAt: erp.tokenExpiresAt || null,
              tokenRefreshError: erp.tokenRefreshError || null,
              tokenNeedsReauthorization: erp.tokenNeedsReauthorization === true,
              redirectUrl: erp.redirectUrl || null,
              // ★ 授权发起了却没回来 ——
              //   读者停在平台自己的页面上，
              //   页面这边得告诉他该去后台改哪一条。
              authorizationUnreturned:
                unreturned.get(`${shop.shopId}:ERP`) || null,
            }
            : null,
          video: video
            ? {
              shopId: shop.shopId,
              credentialConfigured: Boolean(video.credentialConfigured),
              tokenPresent: Boolean(video.tokenPresent),
              tokenExpiresAt: video.tokenExpiresAt || null,
              tokenRefreshError: video.tokenRefreshError || null,
              tokenNeedsReauthorization: video.tokenNeedsReauthorization === true,
              redirectUrl: video.redirectUrl || null,
              authorizationUnreturned:
                unreturned.get(`${shop.shopId}:VIDEO`) || null,
            }
            : null,
          online: online
            ? {
              shopId: shop.shopId,
              credentialConfigured: Boolean(online.credentialConfigured),
              tokenPresent: Boolean(online.tokenPresent),
              tokenExpiresAt: online.tokenExpiresAt || null,
              tokenRefreshError: online.tokenRefreshError || null,
              tokenNeedsReauthorization: online.tokenNeedsReauthorization === true,
              redirectUrl: online.redirectUrl || null,
              authorizationUnreturned:
                unreturned.get(`${shop.shopId}:ONLINE`) || null,
            }
            : null,
          brandPortal: brandPortal
            ? {
              credentialConfigured: Boolean(brandPortal.credentialConfigured),
              tokenPresent: Boolean(brandPortal.tokenPresent),
              principalId: brandPortal.principalId || null,
              timezoneConfigured: Boolean(brandPortal.timezoneConfigured),
              tokenRefreshError: brandPortal.tokenRefreshError || null,
              tokenNeedsReauthorization: brandPortal.tokenNeedsReauthorization === true,
              redirectUrl: brandPortal.redirectUrl || null,
            }
            : null,
        });
      }
      // Which App the reader should open in the console. Knowing the number
      // saves searching for it among the partner's own applications.
      res.json({
        shops: rows,
        apps: {
          ads: String(process.env.SHOPEE_ADS_PARTNER_ID || '').trim() || null,
          erp: String(process.env.SHOPEE_ERP_PARTNER_ID || '').trim() || null,
          brandPortal: String(process.env.SHOPEE_BRAND_PORTAL_PARTNER_ID || '').trim() || null,
          // Where more than one pair of credentials is on record, the live
          // one is the one the reader acts on, so that is the one named.
          video: livePartnerId(process.env.SHOPEE_VIDEO_PARTNER_ID),
          online: livePartnerId(process.env.SHOPEE_ONLINE_PARTNER_ID),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * Add a shop that is not known here yet.
   *
   * The reader says where it trades, which brand it belongs to and what to
   * call it; the shop's own number is not known until the code is
   * exchanged, so it is learned on the way back. The answer is the address
   * to send the reader to.
   */
  /**
   * 改一家店的档案。
   *
   * ★ 为什么要有这个 ——
   *   3PF 场景下同一个卖家账号挂着好几家店，
   *   而显示名、品牌、账号分组这些是我们**自己记的**东西，
   *   记错了只能改数据库。
   *   读者在页面上分不清是哪一家，就没法判断授权配没配对。
   *
   * ★ 改的是档案，不是平台上的设置 ——
   *   令牌、店铺本身都不动。
   */
  router.put('/shop-connections/profile', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      const shopId = positiveInt(req.body && req.body.shopId, 'shopId');
      assertShopAccess(req, shopId);
      // ★ 改档案是**全局**动作 ——
      //   别的同事也在用这张表看数据，
      //   所以要超管才能改，跟「新增店铺」一个级别。
      if (req.auth?.enabled && req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({
          error: 'SUPER_ADMIN_REQUIRED',
          message: 'Only super admins can edit a shop record.',
        });
        return;
      }
      const profileRepository = new ShopeeShopProfileRepository({ pool: queryRepository.pool });
      const updated = await profileRepository.updateProfile(shopId, {
        displayName: req.body && req.body.displayName,
        brandCode: req.body && req.body.brandCode,
        brandName: req.body && req.body.brandName,
        countryCode: req.body && req.body.countryCode,
        accountGroup: req.body && req.body.accountGroup,
        note: req.body && req.body.note,
        active: req.body && req.body.active,
        // ★ 增强编辑字段
        currency: req.body && req.body.currency,
        timezone: req.body && req.body.timezone,
        sortOrder: req.body && req.body.sortOrder,
        operatorLabel: req.body && req.body.operatorLabel,
        importSourceShopName: req.body && req.body.importSourceShopName,
        analyticsStartDate: req.body && req.body.analyticsStartDate,
      });
      if (!updated) {
        res.status(404).json({ error: 'SHOP_NOT_CONFIGURED', message: 'This shop is not on file.' });
        return;
      }
      res.json({ shop: updated });
    } catch (error) { next(error); }
  });

  /**
   * ★ 删除一家店之前先看影响面 ——
   *   页面要拿这个数字去做二次确认，让操作人知道自己会删掉多少数据。
   *   只读，同样限超管。
   */
  router.get('/shop-connections/:shopId/impact', async (req, res, next) => {
    try {
      const shopId = positiveInt(req.params.shopId, 'shopId');
      assertShopAccess(req, shopId);
      if (req.auth?.enabled && req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({
          error: 'SUPER_ADMIN_REQUIRED',
          message: 'Only super admins can view deletion impact.',
        });
        return;
      }
      const profileRepository = new ShopeeShopProfileRepository({ pool: db });
      const impact = await profileRepository.countShopData(shopId);
      res.json(impact);
    } catch (error) { next(error); }
  });

  /**
   * ★ 彻底删除一家店（不可逆）——
   *   1) 超管权限 + 二次确认令牌（confirm=店名，由页面输入，防误触）；
   *   2) 先把这家店所有数据备份到服务端磁盘，备份失败就不删；
   *   3) 事务内按 shop_id 清干净所有 shopee_* 表。
   * ★ 只删 Shopee 的数据 —— TikTok 那套是另一套 id，绝不碰。
   */
  router.delete('/shop-connections/:shopId', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      const shopId = positiveInt(req.params.shopId, 'shopId');
      assertShopAccess(req, shopId);
      if (req.auth?.enabled && req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({
          error: 'SUPER_ADMIN_REQUIRED',
          message: 'Only super admins can delete a shop.',
        });
        return;
      }
      const profileRepository = new ShopeeShopProfileRepository({ pool: db });
      const impact = await profileRepository.countShopData(shopId);
      // ★ 二次确认：必须把店名原样传回来，少一个字都不放行。
      const confirm = String(req.body && req.body.confirm || '').trim();
      if (!confirm || confirm !== impact.displayName) {
        res.status(422).json({
          error: 'CONFIRM_NAME_MISMATCH',
          message: `Please type the shop name exactly: ${impact.displayName}`,
          expected: impact.displayName,
        });
        return;
      }
      // ★ 先备份，备份失败 → 抛错 → 不删。
      const backup = await profileRepository.backupShop(shopId);
      const deleted = await profileRepository.cascadeDeleteShop(shopId);
      // 只回传文件名，不暴露服务端磁盘的绝对路径。
      const backupName = String(backup.file).split(/[\\/]/).pop();
      res.json({ deleted, backup: { file: backupName, bytes: backup.bytes }, impact });
    } catch (error) { next(error); }
  });

  router.post('/shop-connections/register', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can add a shop.' });
        return;
      }
      if (!erpOAuthService) throw Object.assign(new Error('ERP OAuth service is unavailable'), { status: 503 });
      const result = await erpOAuthService.beginAuthorization({
        shopId: 0,
        register: {
          countryCode: req.body && req.body.country_code,
          brandCode: req.body && req.body.brand_code,
          displayName: req.body && req.body.display_name,
        },
      });
      res.setHeader('Set-Cookie', erpStateCookie(result.state, result.ttlSeconds));
      res.json({ authorizationUrl: result.authorizationUrl });
    } catch (error) { next(error); }
  });

  router.get('/erp/status', async (req, res, next) => {
    try {
      if (!erpOAuthService) throw Object.assign(new Error('ERP OAuth service is unavailable'), { status: 503 });
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      assertShopAccess(req, shopId);
      res.json(await erpOAuthService.status({ shopId }));
    } catch (error) { next(error); }
  });

  router.get('/erp/oauth/start', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        redirectOAuthFailure(res, { app: 'erp', error: { code: 'SUPER_ADMIN_REQUIRED' } });
        return;
      }
      if (!erpOAuthService) throw Object.assign(new Error('ERP OAuth service is unavailable'), { status: 503 });
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const result = await erpOAuthService.beginAuthorization({ shopId });
      res.setHeader('Set-Cookie', erpStateCookie(result.state, result.ttlSeconds));
      res.redirect(302, result.authorizationUrl);
    } catch (error) { next(error); }
  });

  // The videos and the livestreams: each is a partner of its own, so each
  // is connected the way the shop connects the returns role — the seller
  // signs in at the platform and ticks the shops.
  router.get('/shop/status', async (req, res, next) => {
    try {
      if (!shopOAuthService) throw Object.assign(new Error('Shop OAuth service is unavailable'), { status: 503 });
      const app = String(req.query.app || '').trim();
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      assertShopAccess(req, shopId);
      res.json(await shopOAuthService.status({ role: app, shopId }));
    } catch (error) { next(error); }
  });

  router.get('/shop/oauth/start', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        // ★ 回系统里去说 —— 这一步是页面上的链接直接进来的，
        //   答一坨 JSON 的话，读者看到的是一屏英文，
        //   而他刚才点的明明是「连接」。
        redirectOAuthFailure(res, { app: req.query.app, error: { code: 'SUPER_ADMIN_REQUIRED' } });
        return;
      }
      if (!shopOAuthService) throw Object.assign(new Error('Shop OAuth service is unavailable'), { status: 503 });
      const app = String(req.query.app || '').trim();
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const result = await shopOAuthService.beginAuthorization({ role: app, shopId });
      res.setHeader('Set-Cookie', shopStateCookie(result.state, result.ttlSeconds));
      res.redirect(302, result.authorizationUrl);
    } catch (error) {
      redirectOAuthFailure(res, { app: req.query.app, error });
    }
  });

  router.get('/shop/oauth/callback', async (req, res, next) => {
    let state = '';
    let code = '';
    try {
      if (!shopOAuthService) throw Object.assign(new Error('Shop OAuth service is unavailable'), { status: 503 });
      // ★ 这条路径在 PUBLIC_API_PATHS 里 ——
      //   卖家被平台送回来的时候，人在 Shopee 的页面上，不在我们这里，
      //   所以中间件对它不解析会话，req.auth 永远是空的。
      // ★ 以前这里还要求「超级管理员」——
      //   于是每一次回调都被自己挡了回去：
      //   授权在平台上走完了，令牌没落地，
      //   我们这边只看见「没走完」，读者只能再点一次，
      //   然后再被挡一次。
      // ★ 现在以 **state** 为准：
      //   它随机、一次性、十分钟就过期 ——
      //   那正是 OAuth 用来防伪造的那一样东西。
      state = parseShopCookie(req.headers.cookie, SHOP_OAUTH_COOKIE)
        || (typeof req.query.state === 'string' ? req.query.state : '');
      code = authorizationCodeFrom(req);
      const result = await shopOAuthService.completeAuthorization({
        state,
        code,
        providerError: req.query.error || null,
      });
      logOAuthCallback('shop', { state, code, result: 'ok' });
      res.setHeader('Set-Cookie', clearShopStateCookie());
      const connected = (result.connectedShopIds || [result.shopId]).length;
      const params = new URLSearchParams({
        app: String(result.appRole || '').toLowerCase(),
        shop: 'connected',
        shop_id: String(result.shopId),
        shops: String(connected),
      });
      if (result.expectedShopConnected === false) {
        params.set('expected', 'not_connected');
      }
      res.redirect(302, `/?${params.toString()}`);
    } catch (error) {
      // ★ 视频与直播的回调以前是回一坨 JSON ——
      //   而 ERP、Brand Portal、应用授权三个都是回一个能读的页面，
      //   于是它成了四个里唯一一个「授权完了但读者只看到一屏代码」的。
      logOAuthCallback('shop', {
        state, code, result: String((error && error.code) || 'error').slice(0, 80),
      });
      respondWithOAuthOutcome(res, error, '视频与直播');
    }
  });

  router.get('/brand-portal/status', async (req, res, next) => {
    try {
      if (!brandPortalOAuthService) throw Object.assign(new Error('Brand Portal OAuth service is unavailable'), { status: 503 });
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      assertShopAccess(req, shopId);
      res.json(await brandPortalOAuthService.status({ shopId }));
    } catch (error) { next(error); }
  });

  router.get('/brand-portal/oauth/start', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        redirectOAuthFailure(res, { app: 'brand_portal', error: { code: 'SUPER_ADMIN_REQUIRED' } });
        return;
      }
      if (!brandPortalOAuthService) throw Object.assign(new Error('Brand Portal OAuth service is unavailable'), { status: 503 });
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const result = await brandPortalOAuthService.beginAuthorization({ shopId });
      res.setHeader('Set-Cookie', stateCookie(result.state, result.ttlSeconds));
      res.redirect(302, result.authorizationUrl);
    } catch (error) { next(error); }
  });

  /**
   * Tell the reader what happened when an authorization did not finish.
   *
   * The reader arrives here from Shopee's own page, having just typed a
   * password. Answering with a code and a stack means nothing to them, and
   * they have no way back to the page they came from. So: a page that says
   * what went wrong, what to do about it, and a way back.
   */
  function respondWithOAuthOutcome(res, error, label) {
    const code = error && error.code ? String(error.code) : 'OAUTH_FAILED';
    const detail = error && error.safe && error.message ? error.message : '';
    const known = {
      ERP_OAUTH_SHOP_NOT_ALLOWED: '授权的店铺与本系统已配置的店铺不一致',
      ERP_OAUTH_INVALID_TOKEN_RESPONSE: 'Shopee 返回的授权结果无法识别',
      ERP_OAUTH_MISSING_CODE: '授权回调缺少 code',
      ERP_OAUTH_INVALID_OR_REPLAYED_STATE: '授权请求已过期或已被使用，请重新发起',
      ERP_OAUTH_PROVIDER_ERROR: 'Shopee 拒绝了这次授权',
      ERP_OAUTH_TOKEN_EXCHANGE_FAILED: '用 code 换取令牌时失败',
      BRAND_PORTAL_OAUTH_MULTIPLE_PRINCIPALS: '这个账号关联了多个品牌主体，无法确定用哪一个',
      BRAND_PORTAL_OAUTH_INVALID_PRINCIPAL_RESPONSE: 'Shopee 没有返回可用的品牌主体',
      BRAND_PORTAL_OAUTH_INVALID_TOKEN_RESPONSE: 'Shopee 返回的授权结果无法识别',
      BRAND_PORTAL_OAUTH_MISSING_CODE: '授权回调缺少 code',
      BRAND_PORTAL_OAUTH_INVALID_OR_REPLAYED_STATE: '授权请求已过期或已被使用，请重新发起',
      BRAND_PORTAL_OAUTH_PROVIDER_ERROR: 'Shopee 拒绝了这次授权',
      BRAND_PORTAL_OAUTH_TOKEN_EXCHANGE_FAILED: '用 code 换取令牌时失败',
      SHOP_OAUTH_INVALID_OR_EXPIRED_STATE: '授权请求已过期，请重新发起',
      SHOP_OAUTH_INVALID_OR_REPLAYED_STATE: '授权请求已过期或已被使用，请重新发起',
      SHOP_OAUTH_MISSING_CODE: '授权回调缺少 code',
      SHOP_OAUTH_PROVIDER_ERROR: 'Shopee 拒绝了这次授权',
      SHOP_OAUTH_INVALID_TOKEN_RESPONSE: 'Shopee 返回的授权结果无法识别',
      SHOP_OAUTH_CREDENTIALS_NOT_CONFIGURED: '这个应用还没有配置 partner id / partner key',
      SHOP_OAUTH_UNKNOWN_APPLICATION: '不知道这个应用',
      SUPER_ADMIN_REQUIRED: '你的登录状态已过期，请重新登录后再授权',
      // ---- TikTok（营销广告 / 自有账号）----
      TIKTOK_MARKETING_AUTH_CODE_MISSING: 'TikTok 没有把授权码送回来',
      TIKTOK_MARKETING_STATE_INVALID: '授权请求已过期或已被使用，请重新发起',
      TIKTOK_MARKETING_PROVIDER_ERROR: 'TikTok 拒绝了这次授权',
      TIKTOK_MARKETING_TOKEN_ENDPOINT_FAILED: '用授权码换取令牌时失败',
      TIKTOK_ACCOUNT_AUTH_CODE_MISSING: 'TikTok 没有把授权码送回来',
      TIKTOK_ACCOUNT_STATE_INVALID: '授权请求已过期或已被使用，请重新发起',
      TIKTOK_ACCOUNT_PROVIDER_ERROR: 'TikTok 拒绝了这次授权',
      TIKTOK_ACCOUNT_TOKEN_FAILED: '用授权码换取令牌时失败',
    };
    const title = known[code] || `${label} 授权未完成`;
    const steps = {
      ERP_OAUTH_SHOP_NOT_ALLOWED: '请回到「店铺接口」页面重新发起连接，在授权页勾选本系统已配置的店铺后确认。',
      BRAND_PORTAL_OAUTH_MULTIPLE_PRINCIPALS: '请在开放平台确认该 App 只关联一个品牌主体后重试。',
      BRAND_PORTAL_OAUTH_INVALID_PRINCIPAL_RESPONSE: 'Brand Portal 仅对官方店 / Mall 卖家开放；普通店铺请改用卖家中心导出的数据。',
      // ★ 视频与直播授权的是「人」而不是店铺 ——
      //   平台要求的是卖家本人，所以选错账号会直接被拒。
      SHOP_OAUTH_PROVIDER_ERROR: '请回到「平台接入」重新发起，并在授权页选择卖家本人的账号。',
    };
    // ★ TikTok 两套授权的入口都在「平台接入」窗口里 ——
    //   给的回退说明也跟着它走，不要把人指去「店铺接口」。
    const action = steps[code]
      || (/^TIKTOK_/.test(code) ? '请回到「平台接入」窗口，在对应的 TikTok 卡片上重新点一次授权。' : '请回到「店铺接口」页面重新发起连接。');
    res.status(error && error.status ? error.status : 400).send(
      `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtmlText(title)}</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;
       background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif;color:#172033}
  .card{width:min(520px,100%);background:#fff;border:1px solid rgba(15,23,42,.08);border-radius:18px;padding:28px;
        box-shadow:0 12px 40px rgba(15,23,42,.08)}
  h1{font-size:19px;margin:0 0 10px}
  p{margin:0 0 12px;font-size:13px;line-height:1.7;color:#475467}
  code{display:block;margin:0 0 14px;padding:9px 11px;border-radius:9px;background:#f5f5f7;
       font-size:11px;color:#6b7280;word-break:break-word}
  a{display:inline-block;margin-top:8px;background:#175cd3;color:#fff;text-decoration:none;
    padding:9px 16px;border-radius:10px;font-size:13px;font-weight:600}
</style></head><body>
<div class="card">
  <h1>${escapeHtmlText(title)}</h1>
  ${detail ? `<p>${escapeHtmlText(detail)}</p>` : ''}
  <code>${escapeHtmlText(code)}</code>
  <p>${escapeHtmlText(action)}</p>
  <a href="/">返回电商运营系统</a>
</div></body></html>`,
    );
  }

  router.get('/erp/oauth/callback', async (req, res, next) => {
    let state = '';
    let code = '';
    try {
      if (!erpOAuthService) throw Object.assign(new Error('ERP OAuth service is unavailable'), { status: 503 });
      // ★ 跟视频直播一样：这条路径不解析会话，
      //   所以不能拿会话当门槛 ——
      //   卖家这时候在 Shopee 的页面上，不在我们这里。
      // ★ 凭 state 认人：随机、一次性、十分钟过期。
      state = parseErpCookie(req.headers.cookie, ERP_COOKIE)
        || (typeof req.query.state === 'string' ? req.query.state : '');
      code = authorizationCodeFrom(req);
      const result = await erpOAuthService.completeAuthorization({
        state,
        code,
        providerError: req.query.error || null,
      });
      logOAuthCallback('erp', { state, code, result: 'ok' });
      res.setHeader('Set-Cookie', clearErpStateCookie());
      const connected = (result.connectedShopIds || [result.shopId]).length;
      const params = new URLSearchParams({
        erp: 'connected',
        shop_id: String(result.shopId),
        shops: String(connected),
      });
      // The reader asked for one shop and the authorization covered
      // another. Say which, or they will read "connected" as "the shop I
      // was looking at is connected".
      if (result.expectedShopConnected === false) {
        params.set('expected', String(result.expectedShopId));
        params.set('reason', `授权的店铺里没有 ${result.expectedShopId}，需要用能访问该店铺的账号重新授权`);
      }
      res.redirect(302, '/?' + params.toString());
    } catch (error) {
      logOAuthCallback('erp', {
        state, code, result: String((error && error.code) || 'error').slice(0, 80),
      });
      res.setHeader('Set-Cookie', clearErpStateCookie());
      respondWithOAuthOutcome(res, error, 'ERP');
    }
  });

  // ── 其它应用的店铺授权（联盟营销 / 视频 / 线上店铺 / 运营大脑 / 订单分析）──
  /**
   * 广告四种格式各自的接口状态。
   *
   * ★ 页面上的徽章以前写着一句「接口状态待确认」——
   *   而这件事**已经查过了**（2026-12-05 用真令牌逐个问过平台）。
   * ★ 「待确认」是最没用的三个字：
   *   读者不知道下一步该做什么。
   * ★ 这里给的是确定状态 +
   *   **下一步**（要授权哪个应用 / 只能导出），
   *   而「哪个应用已经授权了」是**当下**的事 ——
   *   所以每次都现查，不写死在代码里。
   */
  router.get('/ads/channel-status', async (req, res, next) => {
    try {
      const statusPool = pool || queryRepository.pool || null;
      const authorized = new Set();
      if (statusPool) {
        const result = await statusPool.query(
          `SELECT DISTINCT app_role FROM shopee_app_tokens
            WHERE app_role IN ('ADS','BRAND_PORTAL','ONLINE','VIDEO')`,
        );
        for (const row of result.rows) authorized.add(row.app_role);
      }
      const channels = AD_CHANNELS.map(channel => describeAdChannel(channel, authorized));
      res.json({ channels, confirmedAt: AD_CHANNELS[0].confirmedAt });
    } catch (error) {
      next(error);
    }
  });

  /**
   * 每个应用在后台登记的回调域名，我们发的是不是同一个。
   *
   * ★ 后台给每个应用**各自**登记了一个 Redirect URL Domain，
   *   而我们发给平台的回调地址只有一个 ——
   *   有的应用认，有的不认。
   *
   * ★ 不认的时候，平台是在登录页上回一句英文的 JSON。
   *   读者看到一屏英文，不知道该去后台改哪个应用。
   *   所以这里把这件事查出来摆在他面前：
   *   哪个应用对不上、它要的是哪个域名、我们现在发的是哪个。
   */
  router.get('/app/redirect-domains', async (req, res, next) => {
    try {
      if (!appOAuthService) throw Object.assign(new Error('App OAuth service is unavailable'), { status: 503 });
      // ★ 用 SUPPORTED_ROLES，不写死一份名单 ——
      //   写死过一次：新加的应用（Product Management）没被查，
      //   于是密钥写错时平台答「Wrong sign.」，
      //   而页面上那句「回调域名对不上」压根不会显示 ——
      //   读者只看见点「连接」之后没反应。
      //   → 名单跟着支持的应用走，新增的应用自动被查。
      const roles = SUPPORTED_ROLES;
      const checks = [];
      for (const role of roles) {
        try {
          const result = await appOAuthService.checkRedirectDomain(role);
          checks.push({ role, ...result });
        } catch (error) {
          checks.push({ role, ok: true, declaredDomain: null, ourDomain: null, unknown: true });
        }
      }
      res.json({ checks });
    } catch (error) {
      next(error);
    }
  });

  router.get('/app/status', async (req, res, next) => {
    try {
      const role = String(req.query.app || '').trim().toUpperCase();
      if (!SUPPORTED_ROLES.includes(role)) throw Object.assign(new Error('Unsupported app role'), { status: 400 });
      if (!appOAuthService) throw Object.assign(new Error('App OAuth service is unavailable'), { status: 503 });
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      res.json(await appOAuthService.status({ role, shopId }));
    } catch (error) {
      next(error);
    }
  });

  /**
   * Every application, for one shop or for all of them.
   *
   * Without a shop the answer is every shop this reader may see, each
   * with every application — which is what a table needs. An operator
   * sees only the shops assigned to them; a shop they cannot see is
   * not answered for at all.
   */
  router.get('/app/status-all', async (req, res, next) => {
    try {
      if (!appOAuthService) throw Object.assign(new Error('App OAuth service is unavailable'), { status: 503 });
      const shopIds = [];
      if (req.query.shop_id !== undefined && req.query.shop_id !== '') {
        shopIds.push(positiveInt(req.query.shop_id, 'shop_id'));
      } else {
        const shops = await queryRepository.listShops({ activeOnly: true });
        const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
          ? shops
          : shops.filter(shop => new Set(req.auth.shopIds || []).has(shop.shopId));
        for (const shop of visible) shopIds.push(shop.shopId);
      }
      const apps = [];
      // ★ 授权发起了却没有回来的那些 ——
      //   「没有令牌」本身不会告诉读者原因，
      //   所以要单独说一句他该去后台改哪一条。
      const unreturnedPool = pool || queryRepository.pool || null;
      const unreturned = unreturnedPool
        ? await unreturnedAuthorizations(unreturnedPool)
        : new Map();
      // ★ 回来了却没接住的那一些 ——
      //   跟上面那一类不同：上面是浏览器没回来，
      //   这一类是回来了，我们自己没接住。
      const failed = unreturnedPool
        ? await failedAuthorizations(unreturnedPool)
        : new Map();
      for (const shopId of shopIds) {
        for (const role of SUPPORTED_ROLES) {
          try {
            const status = await appOAuthService.status({ role, shopId });
            apps.push({
              ...status,
              authorizationUnreturned: unreturned.get(`${shopId}:${role}`) || null,
              authorizationFailed: failed.get(`${shopId}:${role}`) || null,
            });
          } catch (error) {
            apps.push({
              role, shopId, credentialConfigured: false, tokenPresent: false,
              error: String((error && error.message) || error).slice(0, 200),
              authorizationUnreturned: unreturned.get(`${shopId}:${role}`) || null,
              authorizationFailed: failed.get(`${shopId}:${role}`) || null,
            });
          }
        }
      }
      res.json({ shopIds, apps });
    } catch (error) {
      next(error);
    }
  });

  router.get('/app/oauth/start', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        redirectOAuthFailure(res, { app: req.query.app, error: { code: 'SUPER_ADMIN_REQUIRED' } });
        return;
      }
      if (!appOAuthService) throw Object.assign(new Error('App OAuth service is unavailable'), { status: 503 });
      const role = String(req.query.app || '').trim().toUpperCase();
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const result = await appOAuthService.beginAuthorization({ role, shopId });
      res.setHeader('Set-Cookie', appStateCookie(result.state, result.ttlSeconds));
      res.redirect(302, result.authorizationUrl);
    } catch (error) {
      next(error);
    }
  });

  router.get('/app/oauth/callback', async (req, res, next) => {
    try {
      if (!appOAuthService) throw Object.assign(new Error('App OAuth service is unavailable'), { status: 503 });
      const state = String(req.query.state || '');
      const code = authorizationCodeFrom(req);
      const providerError = req.query.error ? String(req.query.error) : null;
      const stateValue = parseAppCookie(req.headers.cookie, APP_STATE_COOKIE) || state;
      if (!stateValue) {
        res.status(400).send('Missing authorization state.');
        return;
      }
      const result = await appOAuthService.completeAuthorization({ state: stateValue, code, providerError });
      res.setHeader('Set-Cookie', clearAppStateCookie());
      // ★ 跳回页面，而不是把一段 JSON 摆在那里 ——
      //   读者是从系统里点「连接」过来的，
      //   授权完最该看见的是自己回到了哪里、连上了几家店。
      //   别的三个回调（ERP / Brand Portal / 视频直播）都是这么做的，
      //   只有这一个返回 JSON，于是它成了唯一一个
      //   「授权完了但读者不知道自己在哪」的入口。
      const connected = (result.shopIds || [result.shopId]).length;
      const params = new URLSearchParams({
        app: String(result.role || '').toLowerCase(),
        app_connected: '1',
        shop_id: String(result.shopId),
        shops: String(connected),
        // ★ 回到「平台接入」那个面板 ——
        //   授权就是从那里发起的，回调后理应回到那里，
        //   读者一眼就能看见刚连上的那一个显示「已连接」。
        panel: 'connections',
      });
      res.redirect(302, `/?${params.toString()}`);
    } catch (error) {
      res.setHeader('Set-Cookie', clearAppStateCookie());
      respondWithOAuthOutcome(res, error, '应用授权');
    }
  });

  router.get('/brand-portal/oauth/callback', async (req, res, next) => {
    let state = '';
    let code = '';
    try {
      if (!brandPortalOAuthService) throw Object.assign(new Error('Brand Portal OAuth service is unavailable'), { status: 503 });
      // ★ 跟视频直播、ERP 一样：这条路径不解析会话，
      //   所以不能拿会话当门槛 ——
      //   卖家这时候在 Shopee 的页面上，不在我们这里。
      // ★ 凭 state 认人：随机、一次性、十分钟过期。
      state = parseCookie(req.headers.cookie, BRAND_PORTAL_COOKIE)
        || (typeof req.query.state === 'string' ? req.query.state : '');
      code = authorizationCodeFrom(req);
      const result = await brandPortalOAuthService.completeAuthorization({
        state,
        code,
        providerError: req.query.error || null,
      });
      logOAuthCallback('brand-portal', { state, code, result: 'ok' });
      res.setHeader('Set-Cookie', clearStateCookie());
      res.redirect(302, '/?brand_portal=connected&shop_id=' + encodeURIComponent(result.shopId));
    } catch (error) {
      logOAuthCallback('brand-portal', {
        state, code, result: String((error && error.code) || 'error').slice(0, 80),
      });
      res.setHeader('Set-Cookie', clearStateCookie());
      respondWithOAuthOutcome(res, error, 'Brand Portal');
    }
  });

  // ---- TikTok Shop 授权 ----
  // 登录页与「平台接入」页共用这两个端点：状态查询给界面展示，
  // start 发起授权并跳转，callback 接收平台回跳。

  /**
   * TikTok 配置自检。
   *
   * ★ 为什么需要这个
   *   之前点「授权」只会得到一个 TIKTOK_APP_KEY_MISSING 错误码，
   *   读的人不知道还缺哪些、去哪拿。
   *   这里逐项列出：配没配、缺的话去哪里取、填进去会怎样。
   *
   * ★ 只回「配没配」，不回值 —— 密钥绝不能出现在响应里。
   */
  router.get('/tiktok/config', async (req, res, next) => {
    try {
      // 判定逻辑收敛到 tiktok-config-readiness，与 /oauth/start 共用同一份门槛：
      // 回调地址只要能被 resolve 函数算出就算配好，不再要求变量必须显式存在。
      // 这里同样只回布尔与说明文字，密钥不进响应。
      res.json(describeTikTokConfig(process.env));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/status', async (req, res, next) => {
    try {
      if (!tiktokOAuthService) throw Object.assign(new Error('TikTok OAuth service is unavailable'), { status: 503 });
      res.json(await tiktokOAuthService.status());
    } catch (error) { next(error); }
  });

  router.get('/tiktok/oauth/start', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        redirectOAuthFailure(res, { app: 'tiktok', error: { code: 'SUPER_ADMIN_REQUIRED' } });
        return;
      }
      if (!tiktokOAuthService) throw Object.assign(new Error('TikTok OAuth service is unavailable'), { status: 503 });
      // 授权前先看配置齐不齐 —— 缺配置时给出清单，
      // 而不是让用户撞到一个 TIKTOK_APP_KEY_MISSING 错误码。
      // 与 /tiktok/config 共用 shopConfigMissing：回调地址可由 FEISHU_EXTERNAL_BASE_URL
      // 推导出来时不再误报「缺 TIKTOK_REDIRECT_URL」。
      const missing = shopConfigMissing(process.env);
      if (missing.length) {
        res.status(503).json({
          error: 'TIKTOK_CONFIG_INCOMPLETE',
          message: 'TikTok 店铺授权的应用凭据还没配齐。',
          missing,
          hint: '这些值在 TikTok Shop Partner Center 的应用后台取得，填进生产机 runtime/.env 后重启 app 容器；回调地址留空时也会从 FEISHU_EXTERNAL_BASE_URL 自动推导。',
        });
        return;
      }
      const result = await tiktokOAuthService.beginAuthorization();
      res.setHeader('Set-Cookie', tiktokStateCookie(result.state, result.ttlSeconds));
      res.redirect(302, result.authorizationUrl);
    } catch (error) { next(error); }
  });

  router.get('/tiktok/oauth/callback', async (req, res, next) => {
    try {
      // ★ 这条路径不解析会话，所以不能拿会话当门槛 ——
      //   卖家这时候在 TikTok 的页面上，不在我们这里，
      //   他手上未必有我们的会话（而且是跨站跳回来的）。
      // ★ 认人的凭据是 state：随机、一次性、带有效期。
      //   「只有超管能连接」这件事放在**起点** /tiktok/oauth/start 上，
      //   那才是有人点按钮的地方。
      // ★ 2026-12-14 修：这里原来还有一道 SUPER_ADMIN 检查，
      //   而回调走的是免鉴权通道、req.auth 根本没被填，
      //   于是平台侧授权成功了，我们这边 403，台账始终建不出来。
      if (!tiktokOAuthService) throw Object.assign(new Error('TikTok OAuth service is unavailable'), { status: 503 });
      const state = parseTikTokCookie(req.headers.cookie, TIKTOK_COOKIE)
        || (typeof req.query.state === 'string' ? req.query.state : '');
      const result = await tiktokOAuthService.completeAuthorization({
        state,
        code: authorizationCodeFrom(req),
        providerError: req.query.error || null,
      });
      res.setHeader('Set-Cookie', clearTikTokStateCookie());
      // 跳到平台接入页而不是首页：只有该页会读 tiktok 参数并展示连接结果。
      res.redirect(302, '/connections?tiktok=connected&shops=' + encodeURIComponent(result.shopCount));
    } catch (error) { next(error); }
  });

  // ---- TikTok Shop 数据查询 ----
  //
  // 授权只是拿到了凭据，能不能看到数据是另一回事 —— 这一组接口把已落库的
  // TikTok 数据读出来，供「TikTok」页签展示。
  //
  // ★ 权限隔离：TikTok 的 shop_id 是**字符串**，与 Shopee 的数字 shop_id
  //   不是一回事，所以不能用 assertShopAccess（它按数字比），
  //   否则会把不相干的店铺 ID 悄悄当成同一家。这里改用字符串比较，
  //   并且照旧只放行 operator 被分配到的店铺。

  /**
   * 判断当前请求者能否看这家 TikTok 店铺。
   *
   * @param {object} req Express 请求
   * @param {string} shopId TikTok 店铺 ID（字符串）
   * @returns {boolean}
   */
  function canSeeTikTokShop(req, shopId) {
    if (!req.auth || !req.auth.enabled) return true;
    if (req.auth.role === ROLE_SUPER_ADMIN) return true;
    // ★ 授权名单有两处能装 TikTok 店铺 ID：
    //   1) req.auth.shopIds —— 现有约定。TikTok 的 shop_id 是**字符串**
    //      （Shopee 的是数字），所以两边都要字符串化再比；
    //      数字形态的 Shopee ID 不能匹配到 TikTok 店铺（那是串店风险）。
    //   2) req.auth.tiktokShopIds —— 单独一份，专门装 TikTok 店铺 ID。
    //      之所以要这一份：SHOPEE_REVIEW_SHOP_IDS 走的是 parseCsvIds，
    //      会把值转成数字，TikTok 的字符串 ID 会被直接过滤掉 ——
    //      也就是说「授权名单里根本没法表达 TikTok 店铺」。
    // ★ 两处都没有这家 TikTok 店铺 → 看不到。授权名单是按店铺切的，
    //   没分配就是没分配，不能因为"名单里没有 TikTok ID"就全放行。
    const allowed = [
      ...(Array.isArray(req.auth.shopIds) ? req.auth.shopIds : []),
      ...(Array.isArray(req.auth.tiktokShopIds) ? req.auth.tiktokShopIds : []),
    ];
    const target = String(shopId);
    return allowed.some(id => String(id) === target);
  }

  /**
   * 读一个阈值参数。
   *
   * 阈值是给运营调的数字，传进来的可能是 "0.2"，也可能是空或乱写。
   * 解析不出来就用默认值 —— 一个填错的阈值不该让整个诊断失败。
   *
   * @param {*} value
   * @param {number} fallback
   * @returns {number}
   */
  /**
   * 订单同步的日期区间。
   *
   * 默认近 7 天：订单量比报表大得多，一次拉太久既慢又吃接口额度。
   * 最长 90 天：再长就没有实际意义了 —— 真要那么长的区间，
   * 该做的是分段同步，而不是一次拉一大段。
   *
   * @param {object} body
   * @param {string} regionGroup
   * @returns {{startDate: string, endDate: string}}
   */
  function resolveTikTokOrderSyncRange(body = {}, regionGroup = 'ROW') {
    const today = localIsoDate(new Date(), regionTimeZone(regionGroup));
    const end = body.end_date ? isoDate(body.end_date, 'end_date') : today;
    const start = body.start_date
      ? isoDate(body.start_date, 'start_date')
      : localIsoDate(new Date(Date.now() - 6 * 86400000), regionTimeZone(regionGroup));
    if (start > end) throw scopeError('TIKTOK_DATE_RANGE_INVALID', 'start_date must be <= end_date', 400);
    const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
    if (days > 90) {
      throw scopeError('TIKTOK_SYNC_RANGE_TOO_LONG', 'the sync window cannot exceed 90 days', 400);
    }
    return { startDate: start, endDate: end };
  }

  /**
   * TikTok 订单同步执行器。
   *
   * ★ 优先用注入进来的实例；没注入时自己建一个 ——
   *   它只需要 pool，而 pool 能从查询仓储拿到。
   *   这样不必为了一个同步入口去改服务器装配代码。
   *
   * @returns {object} 带 runShop 的执行器
   */
  function resolveTikTokOrderSyncRunner() {
    if (tiktokOrderSyncRunner) return tiktokOrderSyncRunner;
    const pool = tiktokQueryRepository && tiktokQueryRepository.pool;
    if (!pool) throw scopeError('TIKTOK_SYNC_UNAVAILABLE', 'TikTok order sync is unavailable', 503);
    const { TikTokSyncRunner } = require('./tiktok-sync-runner');
    return new TikTokSyncRunner({ pool });
  }

  /**
   * TikTok 广告全量明细仓储。
   *
   * ★ 和订单同步执行器一样：只需要 pool，而 pool 能从查询仓储拿到，
   *   不必为一个读接口改服务器装配代码。
   *
   * @returns {object|null} 拿不到 pool 时返回 null（诊断接口降级，不报错）
   */
  function resolveTikTokAdsRepository() {
    const pool = tiktokQueryRepository && tiktokQueryRepository.pool;
    if (!pool) return null;
    const { TikTokAdsRepository } = require('./tiktok-ads-repository');
    return new TikTokAdsRepository({ pool });
  }

  /**
   * 按 shop_id 查出该店的 shop_cipher。
   *
   * ★ cipher 是凭据的一部分，不该由前端传 ——
   *   前端传的话，参数就可能被篡改成别店的 cipher，读到别的品牌的数据。
   *   所以只认 shop_id，cipher 由后端自己查。
   *
   * @param {object} options
   * @returns {Promise<string>}
   */
  async function resolveTikTokShopCipher({ regionGroup, shopId, tokenRepository }) {
    if (!tokenRepository) {
      throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok token registry is unavailable', 503);
    }
    const credential = await tokenRepository.load({ appKey: readTikTokAppKey(), regionGroup, shopId });
    if (!credential || !credential.shopCipher) {
      throw scopeError('TIKTOK_SHOP_NOT_AUTHORIZED', 'This TikTok shop is not authorized', 404);
    }
    return credential.shopCipher;
  }

  /** TikTok Shop 应用的 app_key（不是 Marketing 的 app_id）。 */
  function readTikTokAppKey() {
    const value = String(process.env.TIKTOK_APP_KEY || '').trim();
    if (!value) throw scopeError('TIKTOK_APP_KEY_MISSING', 'TIKTOK_APP_KEY is not configured', 500);
    return value;
  }

  function readThreshold(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) return fallback;
    return parsed;
  }

  router.get('/tiktok/shops', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shops = await tiktokQueryRepository.listShops();
      // 只列可见的店铺 —— 未授权的店铺不列，页面会单独说明"尚未接入"。
      const visible = shops.filter(shop => canSeeTikTokShop(req, shop.shopId));
      res.json({ shops: visible });
    } catch (error) { next(error); }
  });

  router.get('/tiktok/shops/:shopId/overview', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const [overview, daily, coverage] = await Promise.all([
        tiktokQueryRepository.getShopOverview({ regionGroup, shopId, startDate, endDate }),
        tiktokQueryRepository.listDailySummary({ regionGroup, shopId, startDate, endDate }),
        tiktokQueryRepository.getDataCoverage({ regionGroup, shopId, startDate, endDate }),
      ]);
      res.json(attachTikTokOverviewCny({ ...overview, daily, coverage }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/shops/:shopId/products', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const products = await tiktokQueryRepository.listProductSummary({
        regionGroup, shopId, startDate, endDate, limit: 100,
      });
      res.json(attachTikTokProductSummaryCny({ products, startDate, endDate }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * 全部店铺商品成交排行：不带 shopId，聚合可见店铺的订单侧商品汇总。
   */
  router.get('/tiktok/products', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const products = await tiktokQueryRepository.listProductSummary({
        regionGroup, shopId: null, startDate, endDate, limit: 100,
      });
      res.json(attachTikTokProductSummaryCny({ products, startDate, endDate }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * TikTok 商品基础信息（商品库当前快照）。
   *
   * 与上面的 /products 分开：
   *   - /products 是区间内的商品成交排行（订单侧聚合，按日期区间）；
   *   - /products/catalog 是商品档案（商品接口落库的当前状态：名称、状态、价格、SKU、库存快照），
   *     与日期无关，不传 start_date / end_date。
   */
  router.get('/tiktok/shops/:shopId/products/catalog', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const result = await tiktokQueryRepository.listProductCatalog({
        regionGroup,
        shopId,
        status: req.query.status,
        query: req.query.q || req.query.query,
        limit: req.query.limit,
        offset: req.query.offset,
      });
      res.json(attachTikTokProductCatalogCny({ ...result, shopId, regionGroup }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * 全部店铺商品档案：不带 shopId，聚合当前用户**可见**的所有 TikTok 店铺商品。
   *
   * ★ 与单店 /products/catalog 同一套字段，只是跨店返回、每行带 shopId。
   *   权限口径与 /tiktok/shops 一致：只返回 canSeeTikTokShop 的店铺商品。
   *   前端「全部店铺」选项选中后走这里，单店明细仍走上面的单店接口。
   */
  router.get('/tiktok/products/catalog', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const shops = await tiktokQueryRepository.listShops();
      const visibleShopIds = shops
        .filter(shop => canSeeTikTokShop(req, shop.shopId))
        .map(shop => shop.shopId);
      const result = await tiktokQueryRepository.listProductCatalog({
        regionGroup,
        status: req.query.status,
        query: req.query.q || req.query.query,
        limit: req.query.limit,
        offset: req.query.offset,
      });
      // ★ 跨店查询拿到的可能含不可见店铺，这里按可见名单过滤。
      const rows = (result.rows || []).filter(row => visibleShopIds.includes(String(row.shopId)));
      const summary = result.summary || {};
      res.json(attachTikTokProductCatalogCny({ ...result, rows, summary, shopId: null, regionGroup, shops: visibleShopIds }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * 全部店铺经营数据：不带 shopId，聚合当前用户**可见**的所有 TikTok 店铺的
   * overview / daily / coverage。字段与单店 /tiktok/shops/:shopId/overview 一致。
   */
  router.get('/tiktok/overview', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const [overview, daily, coverage] = await Promise.all([
        tiktokQueryRepository.getShopOverview({ regionGroup, shopId: null, startDate, endDate }),
        tiktokQueryRepository.listDailySummary({ regionGroup, shopId: null, startDate, endDate }),
        tiktokQueryRepository.getDataCoverage({ regionGroup, shopId: null, startDate, endDate }),
      ]);
      res.json(attachTikTokOverviewCny({ ...overview, daily, coverage }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * 全部店铺订单：不带 shopId，聚合当前用户**可见**的所有 TikTok 店铺订单。
   */
  router.get('/tiktok/orders/query', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const page = Math.max(1, Number(req.query.page) || 1);
      const pageSize = Math.max(1, Math.min(Number(req.query.page_size) || 50, 100));
      const status = String(req.query.status || '').trim();
      const q = String(req.query.q || '').trim();
      const result = await tiktokQueryRepository.listOrders({
        regionGroup, shopId: null, startDate, endDate, page, pageSize, status, q,
      });
      const statuses = await tiktokQueryRepository.listOrderStatuses({ regionGroup, shopId: null });
      const canSync = Boolean(req.auth && req.auth.role === ROLE_SUPER_ADMIN);
      const payload = { ...result, statuses, status, canSync, regionGroup, startDate, endDate };
      res.json(attachTikTokOrdersCny(payload, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /** 单笔订单完整详情：包含买家收件信息、费用拆分、退货与结算，必须先校验店铺权限。 */
  router.get('/tiktok/orders/:orderId/detail', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const orderId = String(req.params.orderId || '').trim();
      if (!orderId) throw scopeError('TIKTOK_ORDER_ID_REQUIRED', 'orderId is required', 400);
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const detail = await tiktokQueryRepository.getOrderDetail({ regionGroup, orderId });
      if (!detail) throw scopeError('TIKTOK_ORDER_NOT_FOUND', '没有找到这笔 TikTok 订单', 404);
      if (!canSeeTikTokShop(req, detail.shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      res.json(attachTikTokOrderDetailCny(detail, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/orders/stats', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const result = await tiktokQueryRepository.listOrderStats({ regionGroup, shopId: null, startDate, endDate });
      const payload = { ...result, regionGroup, shopId: null, startDate, endDate };
      res.json(attachStatsCny(payload, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/orders/regions', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const shops = await tiktokQueryRepository.listShops();
      const visible = shops.filter(shop => canSeeTikTokShop(req, shop.shopId));
      const result = await loadOrderRegions({
        pool,
        shopIds: [],
        tiktokShops: visible.map(shop => ({ regionGroup, shopId: shop.shopId, region: shop.region || shop.countryCode || null })),
        startDate,
        endDate,
        timezone: regionTimeZone(regionGroup),
      });
      const payload = { ...result, regionGroup, shopId: null, startDate, endDate };
      res.json(attachRegionsCny(payload, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/shops/:shopId/orders', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const orders = await tiktokQueryRepository.listRecentOrders({
        regionGroup, shopId, startDate, endDate, limit: 50,
      });
      res.json(attachTikTokRecentOrdersCny({ orders, startDate, endDate }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * 全部店铺最近订单：不带 shopId，聚合可见店铺的最近订单快照（经营数据页小表用）。
   */
  router.get('/tiktok/orders', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const orders = await tiktokQueryRepository.listRecentOrders({
        regionGroup, shopId: null, startDate, endDate, limit: 50,
      });
      res.json(attachTikTokRecentOrdersCny({ orders, startDate, endDate }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * 订单列表（分页 + 筛选 + 汇总）。
   *
   * ★ 为什么是新路由，而不改 /tiktok/shops/:shopId/orders
   *   那个端点给「经营数据」页的「最近订单」小表用：
   *   它返回最近 50 笔快照，没有筛选也没有分页。
   *   订单页要的是区间内的完整列表 —— 数量、金额、分页都得对得上。
   *   两个口径各自保留，经营数据页的行为一点不变。
   *
   * @param {object} req
   * @param {object} res
   * @param {Function} next
   */
  router.get('/tiktok/shops/:shopId/orders/stats', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const shops = await tiktokQueryRepository.listShops();
      const shop = shops.find(row => String(row.shopId) === shopId);
      const regionGroup = String(req.query.region_group || shop?.regionGroup || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const result = await tiktokQueryRepository.listOrderStats({ regionGroup, shopId, startDate, endDate });
      const payload = { ...result, regionGroup, shopId, startDate, endDate };
      res.json(attachStatsCny(payload, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/shops/:shopId/orders/regions', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const shops = await tiktokQueryRepository.listShops();
      const shop = shops.find(row => String(row.shopId) === shopId);
      const regionGroup = String(req.query.region_group || shop?.regionGroup || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const result = await loadOrderRegions({
        pool,
        shopIds: [],
        tiktokShops: [{ regionGroup, shopId, region: shop?.region || shop?.countryCode || null }],
        startDate,
        endDate,
        timezone: regionTimeZone(regionGroup),
      });
      const payload = { ...result, regionGroup, shopId, startDate, endDate };
      res.json(attachRegionsCny(payload, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/shops/:shopId/orders/query', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      // 分页上限 100 —— 再大的页会让一次查询把整段订单都拉出来。
      const page = Math.max(1, Number(req.query.page) || 1);
      const pageSize = Math.max(1, Math.min(Number(req.query.page_size) || 50, 100));
      const status = String(req.query.status || '').trim();
      const q = String(req.query.q || '').trim();
      const result = await tiktokQueryRepository.listOrders({
        regionGroup, shopId, startDate, endDate, page, pageSize, status, q,
      });
      const statuses = await tiktokQueryRepository.listOrderStatuses({ regionGroup, shopId });
      // ★ 前端据此决定「同步订单」按钮是否显示 ——
      //   同步会写库并消耗平台额度，只有超管能触发。
      //   角色判断在后端做一次就够了，不必让前端自己猜。
      const canSync = Boolean(req.auth && req.auth.role === ROLE_SUPER_ADMIN);
      const payload = { ...result, statuses, status, canSync, regionGroup, startDate, endDate };
      res.json(attachTikTokOrdersCny(payload, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * 手动同步一家店的 TikTok 订单。
   *
   * ★ 只有超级管理员能跑 —— 同步会写库并消耗平台的接口额度。
   *   权限判断照抄 creators/sync 那一套，不另起一套标准。
   *
   * ★ 只跑 orders 这一步：endpoints 明确写 ['orders']，
   *   不带上 products / statements —— 那个页签有它自己的同步入口，
   *   两种口径各自同步，免得互相覆盖对方的进度。
   *
   * @param {object} req
   * @param {object} res
   * @param {Function} next
   */
  router.post('/tiktok/shops/:shopId/orders/sync', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can run an order sync.' });
        return;
      }
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String((req.body || {}).region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokOrderSyncRange(req.body || {}, regionGroup);

      const runner = resolveTikTokOrderSyncRunner();
      const result = await runner.runShop({
        shopId, startDate, endDate, endpoints: ['orders'],
      });

      const orderStep = (result.steps || []).find((step) => step.name === 'orders');
      // ★ 平台报错如实回传，不吞掉 —— 页面要能说清是「授权没了」
      //   还是「平台限流」还是「区间太长」。
      const errors = (result.steps || [])
        .filter((step) => step.ok === false)
        .map((step) => ({ step: step.name, message: step.error || 'sync failed' }));
      res.json({
        ok: result.ok !== false && errors.length === 0,
        shops: 1,
        ordersWritten: orderStep && orderStep.ok ? Number(orderStep.result?.count || 0) : 0,
        startDate,
        endDate,
        regionGroup,
        errors,
      });
    } catch (error) { next(error); }
  });

  /**
   * TikTok Shop Open API 19 个端点的覆盖目录与授权状态说明。
   */
  router.get('/tiktok/openapi/catalog', async (req, res, next) => {
    try {
      if (!tiktokOpenApiDetailsService) throw scopeError('TIKTOK_OPENAPI_UNAVAILABLE', 'TikTok Open API details service is unavailable', 503);
      res.json(tiktokOpenApiDetailsService.catalog());
    } catch (error) { next(error); }
  });

  /**
   * 某店铺各明细数据集的已同步条数与最近同步错误。
   */
  router.get('/tiktok/shops/:shopId/openapi/meta', async (req, res, next) => {
    try {
      if (!tiktokOpenApiDetailsService) throw scopeError('TIKTOK_OPENAPI_UNAVAILABLE', 'TikTok Open API details service is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      res.json({ shopId, datasets: await tiktokOpenApiDetailsService.loadMeta({ shopId }) });
    } catch (error) { next(error); }
  });

  /**
   * 读取某店铺某个明细数据集的展平行。
   */
  router.get('/tiktok/shops/:shopId/openapi/details', async (req, res, next) => {
    try {
      if (!tiktokOpenApiDetailsService) throw scopeError('TIKTOK_OPENAPI_UNAVAILABLE', 'TikTok Open API details service is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const dataset = String(req.query.dataset || '').trim();
      if (!dataset) throw scopeError('TIKTOK_DATASET_REQUIRED', 'dataset is required', 400);
      res.json(await tiktokOpenApiDetailsService.loadRows({
        shopId,
        dataset,
        limit: req.query.limit ? positiveInt(req.query.limit, 'limit') : 100,
        offset: req.query.offset ? positiveInt(req.query.offset, 'offset') : 0,
      }));
    } catch (error) { next(error); }
  });

  /**
   * 同步某店铺的 Open API 明细（super admin 才可触发外部 API 调用）。
   */
  router.post('/tiktok/shops/:shopId/openapi/sync', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can run an Open API sync.' });
        return;
      }
      if (!tiktokOpenApiDetailsService) throw scopeError('TIKTOK_OPENAPI_UNAVAILABLE', 'TikTok Open API details service is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const body = req.body || {};
      let datasets = body.datasets;
      if (typeof datasets === 'string') {
        try { datasets = JSON.parse(datasets); } catch { datasets = [datasets]; }
      }
      res.json(await tiktokOpenApiDetailsService.syncShop({
        shopId,
        datasets: Array.isArray(datasets) ? datasets : null,
        startDate: body.startDate ? String(body.startDate) : '',
        endDate: body.endDate ? String(body.endDate) : '',
        limit: body.limit ? positiveInt(body.limit, 'limit') : 100,
        force: Boolean(body.force),
      }));
    } catch (error) { next(error); }
  });

  /**
   * TikTok「店铺活动」页：已落库促销活动与优惠券的补全聚合。
   */
  router.get('/tiktok/shops/:shopId/promotions', async (req, res, next) => {
    try {
      if (!tiktokOpenApiDetailsService) throw scopeError('TIKTOK_OPENAPI_UNAVAILABLE', 'TikTok Open API details service is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      res.json(await tiktokOpenApiDetailsService.loadPromotions({ shopId }));
    } catch (error) { next(error); }
  });

  /**
   * 按 activity_id 拉取官方活动详情（商品/SKU 与折扣明细），仅超管可触发外部 API 调用。
   */
  router.get('/tiktok/shops/:shopId/promotions/:activityId/detail', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can fetch live activity details.' });
        return;
      }
      if (!tiktokOpenApiDetailsService) throw scopeError('TIKTOK_OPENAPI_UNAVAILABLE', 'TikTok Open API details service is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      const activityId = String(req.params.activityId || '').trim();
      if (!shopId || !activityId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId and activityId are required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const fresh = ['1', 'true', 'yes'].includes(String(req.query.fresh || '').toLowerCase());
      res.json(await tiktokOpenApiDetailsService.fetchActivityDetail({ shopId, activityId, fresh }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/shops/:shopId/diagnosis', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);

      // 阈值允许调用方覆盖 —— 项目要求阈值可配置。
      // 解析失败就用默认值，不能因为一个非法阈值让整个诊断挂掉。
      const thresholds = {
        adSpendRatioLimit: readThreshold(req.query.ad_spend_ratio_limit, 0.15),
        settledNetRoasLimit: readThreshold(req.query.settled_net_roas_limit, 1),
      };

      const rows = await tiktokQueryRepository.listDailySummary({
        regionGroup, shopId, startDate, endDate,
      });
      const diagnosis = diagnoseTikTokShop({
        rows, thresholds, shopId,
        shopName: req.query.shop_name ? String(req.query.shop_name) : null,
      });
      res.json({ ...diagnosis, startDate, endDate, thresholds });
    } catch (error) { next(error); }
  });

  /**
   * 全部店铺诊断：不带 shopId，聚合当前用户**可见**的所有 TikTok 店铺的
   * 日粒度数据后做一次合并诊断。结论针对「全部店铺」整体。
   */
  router.get('/tiktok/diagnosis', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const thresholds = {
        adSpendRatioLimit: readThreshold(req.query.ad_spend_ratio_limit, 0.15),
        settledNetRoasLimit: readThreshold(req.query.settled_net_roas_limit, 1),
      };
      const rows = await tiktokQueryRepository.listDailySummary({
        regionGroup, shopId: null, startDate, endDate,
      });
      const diagnosis = diagnoseTikTokShop({
        rows, thresholds, shopId: null,
        shopName: req.query.shop_name ? String(req.query.shop_name) : null,
      });
      res.json({ ...diagnosis, startDate, endDate, thresholds });
    } catch (error) { next(error); }
  });

  // ---- TikTok Marketing API（广告线）----
  //
  // ★ 这是与 Shop 侧完全独立的一套授权：广告主授权（advertiser），
  //   凭据是 TikTok for Business 应用的 app_id/secret，
  //   头是 Access-Token 且不签名。详见 src/tiktok-marketing-oauth-service.js 的开头说明。
  //
  // 授权只有 super admin 能做 —— 它给整个应用授予广告账户的访问权。

  // ============================================================================
  // TikTok 平台接入台账（/tiktok/ledger/*）
  // ----------------------------------------------------------------------------
  // 平台接入页 TikTok 页签的增量能力：连通检测、刷新状态、解绑、备注（含广告权限标签）、
  // 查看操作日志、复制 cipher。权限口径与页面一致：
  //   管理员（SUPER_ADMIN）：全部操作；
  //   普通运营（OPERATOR 等）：只读 + 连通检测 + 刷新状态 + 查看日志；
  //   解绑 / 复制 cipher / 保存备注仅管理员。
  // 所有结果都基于真实平台调用：失败时如实回错误码与原因，不编造「成功」。
  // ============================================================================
  const tiktokLedgerActor = (req) => {
    const user = (req.auth && req.auth.user) || null;
    const actor = (user && (user.name || user.email || user.username)) || '未知用户';
    return { actor: String(actor), actorRole: String((req.auth && req.auth.role) || '') };
  };
  const requireTikTokLedger = () => {
    if (!tiktokLedgerService) throw scopeError('TIKTOK_LEDGER_UNAVAILABLE', 'TikTok ledger service is unavailable', 503);
    return tiktokLedgerService;
  };
  const requireSuperAdminForLedger = (req, message) => {
    if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', message || 'Super admin required', 403);
  };

  router.get('/tiktok/ledger/meta', async (req, res, next) => {
    try {
      const payload = await requireTikTokLedger().listMeta();
      // 前端据此隐藏「解绑 / 编辑备注 / 复制 Cipher」（仅管理员可见）；后端路由仍会各自再校验一次。
      const isAdmin = Boolean(req.auth && req.auth.role === ROLE_SUPER_ADMIN);
      res.json({ ...payload, viewer: { isAdmin } });
    } catch (error) { next(error); }
  });

  router.post('/tiktok/ledger/check', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      const service = requireTikTokLedger();
      const body = req.body || {};
      const { actor, actorRole } = tiktokLedgerActor(req);
      res.json(await service.check({ kind: body.kind, id: body.id, actor, actorRole }));
    } catch (error) { next(error); }
  });

  router.post('/tiktok/ledger/refresh', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      const service = requireTikTokLedger();
      const body = req.body || {};
      const { actor, actorRole } = tiktokLedgerActor(req);
      res.json(await service.refresh({ kind: body.kind, id: body.id, actor, actorRole }));
    } catch (error) { next(error); }
  });

  router.post('/tiktok/ledger/remark', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      requireSuperAdminForLedger(req, 'Only super admins can edit ledger remarks.');
      const service = requireTikTokLedger();
      const body = req.body || {};
      const { actor, actorRole } = tiktokLedgerActor(req);
      res.json(await service.saveRemark({
        kind: body.kind, id: body.id, remark: body.remark,
        permissionTag: body.permissionTag, actor, actorRole,
      }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/ledger/logs', async (req, res, next) => {
    try {
      const service = requireTikTokLedger();
      res.json(await service.logs({
        kind: req.query.kind,
        id: req.query.id,
        limit: req.query.limit ? positiveInt(req.query.limit, 'limit') : undefined,
      }));
    } catch (error) { next(error); }
  });

  router.post('/tiktok/ledger/unbind', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      requireSuperAdminForLedger(req, 'Only super admins can unbind a TikTok credential.');
      const service = requireTikTokLedger();
      const body = req.body || {};
      const { actor, actorRole } = tiktokLedgerActor(req);
      res.json(await service.unbind({ kind: body.kind, id: body.id, confirm: body.confirm, actor, actorRole }));
    } catch (error) { next(error); }
  });

  // 管理员手动新增授权店铺：先向平台校验令牌/店铺/cipher 匹配，再加密落库并自动连通检测。
  router.post('/tiktok/ledger/shop', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      requireSuperAdminForLedger(req, 'Only super admins can add an authorized shop.');
      const service = requireTikTokLedger();
      const body = req.body || {};
      const { actor, actorRole } = tiktokLedgerActor(req);
      res.json(await service.addShop({
        shopId: body.shopId,
        region: body.region,
        sellerType: body.sellerType,
        shopCipher: body.shopCipher,
        accessToken: body.accessToken,
        refreshToken: body.refreshToken,
        expiresAt: body.expiresAt,
        actor,
        actorRole,
      }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/ledger/cipher', async (req, res, next) => {
    try {
      requireSuperAdminForLedger(req, 'Only super admins can view the shop cipher.');
      const service = requireTikTokLedger();
      const { actor, actorRole } = tiktokLedgerActor(req);
      res.json(await service.getShopCipher({ shopId: req.query.shop_id, actor, actorRole }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/marketing/status', async (req, res, next) => {
    try {
      if (!tiktokMarketingOAuthService) {
        throw scopeError('TIKTOK_MARKETING_UNAVAILABLE', 'TikTok Marketing service is unavailable', 503);
      }
      res.json(await tiktokMarketingOAuthService.status());
    } catch (error) { next(error); }
  });

  router.get('/tiktok/marketing/advertiser-info', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', 'Super admin required', 403);
      const advertiserId = String(req.query.advertiser_id || '').trim();
      if (!advertiserId) throw scopeError('TIKTOK_ADVERTISER_ID_REQUIRED', 'advertiser_id is required', 400);
      res.json(await tiktokMarketingOAuthService.advertiserInfo({ advertiserId }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/marketing/stores', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', 'Super admin required', 403);
      const advertiserId = String(req.query.advertiser_id || '').trim();
      if (!advertiserId) throw scopeError('TIKTOK_ADVERTISER_ID_REQUIRED', 'advertiser_id is required', 400);
      res.json(await tiktokMarketingOAuthService.gmvMaxStores({ advertiserId }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/marketing/campaigns', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', 'Super admin required', 403);
      const advertiserId = String(req.query.advertiser_id || '').trim();
      if (!advertiserId) throw scopeError('TIKTOK_ADVERTISER_ID_REQUIRED', 'advertiser_id is required', 400);
      res.json(await tiktokMarketingOAuthService.campaigns({ advertiserId }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/marketing/products', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', 'Super admin required', 403);
      const advertiserId = String(req.query.advertiser_id || '').trim();
      const storeId = String(req.query.store_id || '').trim();
      if (!advertiserId || !storeId) throw scopeError('TIKTOK_STORE_ID_REQUIRED', 'advertiser_id and store_id are required', 400);
      // ★ bc_id 是平台必填参数；未显式传入时从 GMV Max 绑定店铺或账户信息自动解析。
      let bcId = String(req.query.bc_id || '').trim();
      if (!bcId) {
        try {
          const stores = await tiktokMarketingOAuthService.gmvMaxStores({ advertiserId });
          const list = stores && (stores.store_list || stores.stores || stores.list || []);
          const matched = list.find(item => String(item.store_id || item.store_code) === storeId) || list[0];
          bcId = String((matched && (matched.store_authorized_bc_id || (matched.store_authorized_bc_info && matched.store_authorized_bc_info.bc_id))) || '');
        } catch { /* 回退到广告账户所属 BC */ }
      }
      if (!bcId) {
        try {
          const info = await tiktokMarketingOAuthService.advertiserInfo({ advertiserId });
          const first = info && Array.isArray(info.list) ? info.list[0] : null;
          bcId = String((first && first.owner_bc_id) || '');
        } catch { /* 让平台返回明确的错误原因 */ }
      }
      res.json(await tiktokMarketingOAuthService.storeProducts({ advertiserId, storeId, bcId: bcId || undefined }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/marketing/videos', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', 'Super admin required', 403);
      const advertiserId = String(req.query.advertiser_id || '').trim();
      if (!advertiserId) throw scopeError('TIKTOK_ADVERTISER_ID_REQUIRED', 'advertiser_id is required', 400);
      res.json(await tiktokMarketingOAuthService.sparkAdsVideos({ advertiserId }));
    } catch (error) { next(error); }
  });

  /**
   * Marketing API 扩展数据查询：返回已落库的全部只读数据集、报表行、同步状态
   * 以及账户/计划表的全量原始字段。只读数据库，不打平台接口。
   */
  router.get('/tiktok/marketing/extras', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', 'Super admin required', 403);
      if (!tiktokMarketingExtrasService) {
        throw scopeError('TIKTOK_MARKETING_EXTRAS_UNAVAILABLE', 'TikTok Marketing extras service is unavailable', 503);
      }
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const advertiserIds = String(req.query.advertiser_ids || '')
        .split(',').map(item => item.trim()).filter(Boolean);
      res.json(await tiktokMarketingExtrasService.query({
        advertiserIds,
        startDate: startDate || null,
        endDate: endDate || null,
      }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/marketing/oauth/start', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can connect a TikTok ad account.' });
        return;
      }
      if (!tiktokMarketingOAuthService) {
        throw scopeError('TIKTOK_MARKETING_UNAVAILABLE', 'TikTok Marketing service is unavailable', 503);
      }
      const result = await tiktokMarketingOAuthService.beginAuthorization();
      // ★ ?format=json 供前端先拿到授权链接再跳转：网络打不开 TikTok 授权页时，
      //   页面还能把带一次性 state 的链接显示出来供复制 / 换浏览器手动打开。
      if (req.query.format === 'json') {
        res.json(result);
        return;
      }
      res.redirect(302, result.authorizationUrl);
    } catch (error) { next(error); }
  });

  router.get('/tiktok/marketing/oauth/callback', async (req, res, next) => {
    try {
      // ★ 同 /tiktok/oauth/callback：这条路径不解析会话，
      //   不能拿会话当门槛 —— 卖家这时候在 TikTok 的页面上。
      //   认人的凭据是 state（一次性、带有效期）。
      //   「只有超管能连接」放在起点 /tiktok/marketing/oauth/start 上。
      if (!tiktokMarketingOAuthService) {
        throw scopeError('TIKTOK_MARKETING_UNAVAILABLE', 'TikTok Marketing service is unavailable', 503);
      }
      const result = await tiktokMarketingOAuthService.completeAuthorization({
        state: typeof req.query.state === 'string' ? req.query.state : '',
        // 与 oauth-server 回调同一规则：code 与 auth_code 两个参数名都收。
        authCode: authorizationCodeFrom(req),
        providerError: req.query.error ? String(req.query.error) : null,
      });
      res.redirect(302, '/?panel=connections&tiktok_marketing=connected&advertisers=' + encodeURIComponent(result.advertiserCount));
    } catch (error) {
      respondWithOAuthOutcome(res, error, 'TikTok 广告');
    }
  });

  // ---- TikTok Accounts API（自有账号）----
  // 与 Marketing、TikTok Shop 是独立凭据域；只读取已授权自有账号。
  router.get('/tiktok/account/status', async (req, res, next) => {
    try {
      if (!tiktokAccountOAuthService) throw scopeError('TIKTOK_ACCOUNT_UNAVAILABLE', 'TikTok Accounts service is unavailable', 503);
      res.json(await tiktokAccountOAuthService.status());
    } catch (error) { next(error); }
  });

  router.get('/tiktok/account/insights', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', 'Super admin required', 403);
      const openId = String(req.query.open_id || '').trim();
      if (!openId) throw scopeError('TIKTOK_OPEN_ID_REQUIRED', 'open_id is required', 400);
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      let fields;
      if (req.query.fields) {
        try { fields = JSON.parse(String(req.query.fields)); }
        catch { throw scopeError('TIKTOK_FIELDS_INVALID', 'fields must be a JSON array', 400); }
        if (!Array.isArray(fields)) throw scopeError('TIKTOK_FIELDS_INVALID', 'fields must be a JSON array', 400);
      }
      res.json(await tiktokAccountOAuthService.getBusinessInsights({ openId, fields, startDate, endDate }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/account/catalog', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', 'Super admin required', 403);
      const status = tiktokAccountOAuthService ? await tiktokAccountOAuthService.status() : { configured: false, accounts: [] };
      const accounts = (status.accounts || []).map(account => ({
        openId: account.openId,
        displayName: account.displayName || null,
        scopes: account.scopes,
        ...describeAccountScopes(account.scopes),
      }));
      res.json({
        scopes: ACCOUNT_SCOPE_DEFS,
        businessFields: ACCOUNT_BUSINESS_FIELDS,
        videoFields: ACCOUNT_VIDEO_FIELDS,
        commentEndpoints: ACCOUNT_COMMENT_ENDPOINTS,
        accounts,
      });
    } catch (error) { next(error); }
  });

  router.get('/tiktok/account/videos', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', 'Super admin required', 403);
      const openId = String(req.query.open_id || '').trim();
      if (!openId) throw scopeError('TIKTOK_OPEN_ID_REQUIRED', 'open_id is required', 400);
      let fields;
      if (req.query.fields) {
        try { fields = JSON.parse(String(req.query.fields)); }
        catch { throw scopeError('TIKTOK_FIELDS_INVALID', 'fields must be a JSON array', 400); }
        if (!Array.isArray(fields)) throw scopeError('TIKTOK_FIELDS_INVALID', 'fields must be a JSON array', 400);
      }
      let videoIds = [];
      if (req.query.video_ids) {
        const raw = String(req.query.video_ids).trim();
        if (raw.startsWith('[')) {
          try { videoIds = JSON.parse(raw); } catch { throw scopeError('TIKTOK_VIDEO_IDS_INVALID', 'video_ids must be an array or comma separated list', 400); }
          if (!Array.isArray(videoIds)) throw scopeError('TIKTOK_VIDEO_IDS_INVALID', 'video_ids must be an array or comma separated list', 400);
        } else {
          videoIds = raw.split(',').map(item => item.trim()).filter(Boolean);
        }
      }
      const requested = req.query.max_count !== undefined && req.query.max_count !== '' ? req.query.max_count : req.query.page_size;
      let maxCount;
      if (requested !== undefined && requested !== '') {
        maxCount = positiveInt(requested, 'max_count');
        if (maxCount > 20) throw scopeError('TIKTOK_MAX_COUNT_INVALID', 'max_count must be <= 20', 400);
      }
      res.json(await tiktokAccountOAuthService.listBusinessVideos({
        openId,
        fields,
        cursor: req.query.cursor ? String(req.query.cursor) : undefined,
        maxCount,
        videoIds: videoIds.map(String),
        adPostOnly: req.query.ad_post_only === '1' || req.query.ad_post_only === 'true',
      }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/account/comments', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', 'Super admin required', 403);
      const openId = String(req.query.open_id || '').trim();
      const videoId = String(req.query.video_id || '').trim();
      if (!openId) throw scopeError('TIKTOK_OPEN_ID_REQUIRED', 'open_id is required', 400);
      if (!videoId) throw scopeError('TIKTOK_VIDEO_ID_REQUIRED', 'video_id is required', 400);
      let maxCount = 20;
      if (req.query.max_count !== undefined && req.query.max_count !== '') {
        maxCount = positiveInt(req.query.max_count, 'max_count');
        if (maxCount > 30) throw scopeError('TIKTOK_MAX_COUNT_INVALID', 'max_count must be <= 30', 400);
      }
      let commentIds = [];
      if (req.query.comment_ids) {
        const raw = String(req.query.comment_ids).trim();
        commentIds = raw.startsWith('[') ? JSON.parse(raw) : raw.split(',').map(item => item.trim()).filter(Boolean);
        if (!Array.isArray(commentIds)) throw scopeError('TIKTOK_COMMENT_IDS_INVALID', 'comment_ids must be an array or comma separated list', 400);
      }
      res.json(await tiktokAccountOAuthService.listBusinessComments({
        openId,
        videoId,
        cursor: req.query.cursor ? String(req.query.cursor) : undefined,
        maxCount,
        includeReplies: req.query.include_replies === '1' || req.query.include_replies === 'true' ? true : undefined,
        status: req.query.status ? String(req.query.status).toUpperCase() : undefined,
        sortField: req.query.sort_field ? String(req.query.sort_field) : undefined,
        commentIds: commentIds.map(String),
      }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/account/comment/replies', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', 'Super admin required', 403);
      const openId = String(req.query.open_id || '').trim();
      const videoId = String(req.query.video_id || '').trim();
      const commentId = String(req.query.comment_id || '').trim();
      if (!openId) throw scopeError('TIKTOK_OPEN_ID_REQUIRED', 'open_id is required', 400);
      if (!videoId) throw scopeError('TIKTOK_VIDEO_ID_REQUIRED', 'video_id is required', 400);
      if (!commentId) throw scopeError('TIKTOK_COMMENT_ID_REQUIRED', 'comment_id is required', 400);
      let maxCount = 20;
      if (req.query.max_count !== undefined && req.query.max_count !== '') {
        maxCount = positiveInt(req.query.max_count, 'max_count');
        if (maxCount > 30) throw scopeError('TIKTOK_MAX_COUNT_INVALID', 'max_count must be <= 30', 400);
      }
      res.json(await tiktokAccountOAuthService.listBusinessCommentReplies({
        openId,
        videoId,
        commentId,
        cursor: req.query.cursor ? String(req.query.cursor) : undefined,
        maxCount,
      }));
    } catch (error) { next(error); }
  });

  router.get('/tiktok/account/oauth/start', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can connect a TikTok account.' });
        return;
      }
      if (!tiktokAccountOAuthService) throw scopeError('TIKTOK_ACCOUNT_UNAVAILABLE', 'TikTok Accounts service is unavailable', 503);
      const result = await tiktokAccountOAuthService.beginAuthorization();
      if (req.query.format === 'json') {
        res.json(result);
        return;
      }
      res.redirect(302, result.authorizationUrl);
    } catch (error) { next(error); }
  });

  router.get('/tiktok/account/oauth/callback', async (req, res, next) => {
    try {
      if (!tiktokAccountOAuthService) throw scopeError('TIKTOK_ACCOUNT_UNAVAILABLE', 'TikTok Accounts service is unavailable', 503);
      await tiktokAccountOAuthService.completeAuthorization({
        state: typeof req.query.state === 'string' ? req.query.state : '',
        // 账号线授权页是 www.tiktok.com/v2/auth/authorize，回调参数叫 code；
        // 这里与 oauth-server 一样两个名字都收。
        authCode: authorizationCodeFrom(req),
        providerError: req.query.error ? String(req.query.error) : null,
      });
      res.redirect(302, '/?panel=connections&tiktok_account=connected&accounts=1');
    } catch (error) {
      respondWithOAuthOutcome(res, error, 'TikTok 账号');
    }
  });

  /**
   * 手动触发广告数据同步。
   *
   * 单个广告主失败不中断整批 —— 一个撤了授权不该让其他广告主也拉不到。
   */
  router.post('/tiktok/marketing/sync', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can run a marketing sync.' });
        return;
      }
      if (!tiktokMarketingSyncRunner) {
        throw scopeError('TIKTOK_MARKETING_UNAVAILABLE', 'TikTok Marketing sync is unavailable', 503);
      }
      const body = req.body || {};
      const { startDate, endDate } = resolveTikTokDateRange(body);
      // 页面上的「同步广告数据」只传日期；advertiserId → (shopId, shopCipher)
      // 是人工配置在 env 里的映射（授权响应里拿不到 shop_cipher）。
      // body 显式带了映射时优先（脚本/联调），否则读 env。
      let storeIdsByAdvertiser = body.storeIdsByAdvertiser;
      if (!storeIdsByAdvertiser || !Object.keys(storeIdsByAdvertiser).length) {
        const parsedMapping = parseAdvertiserStoreMap(process.env[ADVERTISER_STORE_MAP_KEY]);
        storeIdsByAdvertiser = parsedMapping.error ? {} : parsedMapping.map;
      }
      const result = await tiktokMarketingSyncRunner.syncAll({
        storeIdsByAdvertiser,
        startDate,
        endDate,
        regionGroup: String(body.region_group || 'ROW').trim().toUpperCase(),
      });
      res.json({ ...result, startDate, endDate });
    } catch (error) { next(error); }
  });

  /**
   * 广告数据查询 —— 与经营数据分开，因为口径不同。
   *
   * 返回的每行都带 attribution_basis 与 source，调用方按口径分开呈现，
   * 不要把 platform_attributed 的 GMV 与 paid_only 的花费混算。
   */
  router.get('/tiktok/marketing/daily', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shopId = String(req.query.shop_id || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shop_id is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const rows = await tiktokQueryRepository.listDailySummary({
        regionGroup, shopId, startDate, endDate,
      });
      // ★ 只给广告相关的两种口径 —— 订单口径属于经营数据，不在这里混进来。
      const advertising = rows.filter(row =>
        row.attributionBasis === 'platform_attributed' || row.attributionBasis === 'paid_only');
      res.json(attachTikTokDailyRowsCny({ rows: advertising, startDate, endDate }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * TikTok 店铺健康（SPS）。
   *
   * ★ 数据来自平台官方的 SPS 端点，达标线也是平台给的 ——
   *   所以这里不做任何自己的阈值判断，只做整理与展示。
   *   平台没下发的指标一律标为未知。
   */
  router.get('/tiktok/shops/:shopId/health', async (req, res, next) => {
    try {
      if (!tiktokHealthService) throw scopeError('TIKTOK_HEALTH_UNAVAILABLE', 'TikTok health service is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      // 健康数据是平台的实时评估，不落库 —— 所以这里直接调平台。
      // cipher 不从前端收 —— 它是凭据的一部分，由后端按 shop_id 查出来。
      const shopCipher = await resolveTikTokShopCipher({
        regionGroup, shopId, tokenRepository: tiktokTokenRepository,
      });
      const health = await tiktokHealthService.getShopHealth({
        regionGroup, shopId, shopCipher,
      });
      // ★ SPS 只对 US 店铺开放；库里若有该店的经营表现（直播 / 视频 / 成交），
      //   一并带上，让页面在「健康分拿不到」时至少能说明这家店在卖什么 ——
      //   但这份数据是经营表现，不冒充健康分。
      let performance = null;
      if (tiktokPerformanceRepository) {
        try {
          const { startDate, endDate } = resolveTikTokDateRange(req.query);
          performance = await tiktokPerformanceRepository.summarize({
            regionGroup, shopId, startDate, endDate,
          });
        } catch { /* 经营表现只是补充，取不到不影响健康结果 */ }
      }
      res.json(attachTikTokHealthCny({ ...health, performance }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * TikTok 广告诊断。
   *
   * ★ 走的是已落库的两种广告口径，不是实时调平台 ——
   *   诊断要的是区间汇总，实时报表既慢又拿不到区间数据。
   */
  router.get('/tiktok/shops/:shopId/ads-diagnosis', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const rows = await tiktokQueryRepository.listDailySummary({
        regionGroup, shopId, startDate, endDate,
      });
      const thresholds = {
        adSpendRatioLimit: readThreshold(req.query.ad_spend_ratio_limit, 0.15),
        settledNetRoasLimit: readThreshold(req.query.settled_net_roas_limit, 1),
      };
      const diagnosis = diagnoseTikTokAds({ rows, thresholds });
      // 全量广告明细（接口能拿到的全部字段）：账户信息 + 账户级/计划级 21 项整合报表指标
      // + GMV Max 计划级指标 + 计划元数据。读的是已落库的明细表，不实时打平台。
      // ★ 明细取不到时只降级这一段，诊断主体照常返回（detailsError 让页面如实说明）。
      let details = null;
      let detailsError = null;
      try {
        const adsRepository = resolveTikTokAdsRepository();
        if (adsRepository) {
          const [advertiserRows, campaignDailyRows] = await Promise.all([
            adsRepository.listAdvertiserDaily({ regionGroup, shopId, startDate, endDate }),
            adsRepository.listCampaignDaily({ regionGroup, shopId, startDate, endDate }),
          ]);
          const advertiserIds = [...new Set([
            ...advertiserRows.map(row => String(row.advertiserId)),
            ...campaignDailyRows.map(row => String(row.advertiserId)),
          ])];
          const [campaigns, advertisers] = await Promise.all([
            adsRepository.listCampaigns({ advertiserIds }),
            adsRepository.listAdvertisers({ advertiserIds }),
          ]);
          const { buildAdsDetails } = require('./tiktok-ads-details');
          details = buildAdsDetails({
            advertiserRows,
            campaignDailyRows,
            campaigns,
            advertisers,
            startDate,
            endDate,
          });
        }
      } catch (error) {
        details = null;
        detailsError = '全量广告明细暂时读取失败，请先同步 TikTok 广告数据或稍后重试';
        if (typeof console !== 'undefined' && console.error) {
          console.error('[tiktok-ads-diagnosis] details unavailable:', error && error.message ? error.message : error);
        }
      }
      // 诊断里的金额指标按行的币种换算（诊断本身已按区间汇总，这里只补展示值）。
      const payload = {
        ...diagnosis,
        startDate,
        endDate,
        details,
        ...(detailsError ? { detailsError } : {}),
      };
      res.json(attachTikTokAdsDiagnosisCny(
        payload,
        await rateMapForOrders(),
        firstCurrency(rows) || (details && details.currency) || '',
      ));
    } catch (error) { next(error); }
  });

  /**
   * 全部店铺广告诊断：不带 shopId，聚合可见店铺的广告口径 daily 后做合并诊断。
   * ★ 广告明细（details）按店铺存，跨店时降级为空态 —— 诊断主体照常返回。
   */
  router.get('/tiktok/ads-diagnosis', async (req, res, next) => {
    try {
      if (!tiktokQueryRepository) throw scopeError('TIKTOK_DATA_UNAVAILABLE', 'TikTok data registry is unavailable', 503);
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const rows = await tiktokQueryRepository.listDailySummary({
        regionGroup, shopId: null, startDate, endDate,
      });
      const thresholds = {
        adSpendRatioLimit: readThreshold(req.query.ad_spend_ratio_limit, 0.15),
        settledNetRoasLimit: readThreshold(req.query.settled_net_roas_limit, 1),
      };
      const diagnosis = diagnoseTikTokAds({ rows, thresholds });
      const payload = {
        ...diagnosis,
        startDate,
        endDate,
        details: null,
        detailsError: '全部店铺模式下不逐店拉取广告明细；请选择具体店铺查看明细。',
      };
      res.json(attachTikTokAdsDiagnosisCny(
        payload,
        await rateMapForOrders(),
        firstCurrency(rows) || '',
      ));
    } catch (error) { next(error); }
  });

  /**
   * TikTok 达人概览。
   */
  router.get('/tiktok/shops/:shopId/creators', async (req, res, next) => {
    try {
      if (!tiktokCreatorRepository) {
        throw scopeError('TIKTOK_CREATOR_UNAVAILABLE', 'TikTok creator registry is unavailable', 503);
      }
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const limit = Math.min(Number(req.query.limit) || 100, 200);
      const [rows, summary, performance] = await Promise.all([
        tiktokCreatorRepository.listCreators({ regionGroup, shopId, startDate, endDate, limit }),
        tiktokCreatorRepository.getCreatorSummary({ regionGroup, shopId, startDate, endDate }),
        tiktokPerformanceRepository
          ? tiktokPerformanceRepository.summarize({ regionGroup, shopId, startDate, endDate })
          : Promise.resolve(null),
      ]);
      // ★ 逐个达人的列表需要联盟授权（Read Seller Affiliate Collaboration）；
      //   店铺表现接口给出的达人成交汇总（直播 + 视频）不受这个 scope 限制，
      //   所以在拿不到逐个达人时，页面至少能显示平台已有的达人成交口径。
      res.json(attachTikTokCreatorsCny({ rows, summary, performance, startDate, endDate }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * 手动同步达人数据。
   */
  router.post('/tiktok/shops/:shopId/creators/sync', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can run a creator sync.' });
        return;
      }
      if (!tiktokCreatorSyncRunner) {
        throw scopeError('TIKTOK_CREATOR_UNAVAILABLE', 'TikTok creator sync is unavailable', 503);
      }
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String((req.body || {}).region_group || 'ROW').trim().toUpperCase();
      const shopCipher = await resolveTikTokShopCipher({
        regionGroup, shopId, tokenRepository: tiktokTokenRepository,
      });
      const result = await tiktokCreatorSyncRunner.syncShop({
        regionGroup, shopId, shopCipher,
        startDate: (req.body || {}).start_date,
        endDate: (req.body || {}).end_date,
        creatorLimit: Math.min(Number((req.body || {}).creator_limit) || 50, 100),
      });
      res.json(result);
    } catch (error) { next(error); }
  });

  /**
   * TikTok 直播与视频成交（店铺表现）。
   *
   * ★ 数据来自 /analytics/202609/shop/performance，按天存进 tiktok_raw_api_snapshots
   *   （endpoint_key = shopPerformance），读时归一化。
   *   同一条接口给出：直播 GMV、视频 GMV，以及按「达人 / 店铺」拆开的成交。
   *   这是 TikTok 侧唯一能拿到的直播成交来源 —— 平台没有「列出直播场次」的端点。
   */
  router.get('/tiktok/shops/:shopId/live', async (req, res, next) => {
    try {
      if (!tiktokPerformanceRepository) {
        throw scopeError('TIKTOK_PERFORMANCE_UNAVAILABLE', 'TikTok performance registry is unavailable', 503);
      }
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const [rows, summary] = await Promise.all([
        tiktokPerformanceRepository.listDaily({ regionGroup, shopId, startDate, endDate }),
        tiktokPerformanceRepository.summarize({ regionGroup, shopId, startDate, endDate }),
      ]);
      res.json(attachTikTokLiveCny({ rows, summary, startDate, endDate }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * 全部店铺直播与视频成交：不带 shopId，聚合可见店铺的店铺表现。
   */
  router.get('/tiktok/live', async (req, res, next) => {
    try {
      if (!tiktokPerformanceRepository) {
        throw scopeError('TIKTOK_PERFORMANCE_UNAVAILABLE', 'TikTok performance registry is unavailable', 503);
      }
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const [rows, summary] = await Promise.all([
        tiktokPerformanceRepository.listDaily({ regionGroup, shopId: null, startDate, endDate }),
        tiktokPerformanceRepository.summarize({ regionGroup, shopId: null, startDate, endDate }),
      ]);
      res.json(attachTikTokLiveCny({ rows, summary, startDate, endDate }, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * 手动同步 TikTok 直播与视频成交（仅超级管理员）。
   */
  router.post('/tiktok/shops/:shopId/live/sync', async (req, res, next) => {
    try {
      if (!req.auth || req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: 'Only super admins can run a shop performance sync.' });
        return;
      }
      if (!tiktokPerformanceSyncRunner) {
        throw scopeError('TIKTOK_PERFORMANCE_UNAVAILABLE', 'TikTok performance sync is unavailable', 503);
      }
      const shopId = String(req.params.shopId || '').trim();
      if (!shopId) throw scopeError('TIKTOK_SHOP_ID_REQUIRED', 'shopId is required', 400);
      if (!canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const body = req.body || {};
      const regionGroup = String(body.region_group || 'ROW').trim().toUpperCase();
      const today = localIsoDate(new Date(), regionTimeZone(regionGroup));
      const yesterday = new Date(new Date(`${today}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
      const endDate = isoDate(body.end_date || yesterday, 'end_date');
      const defaultStart = new Date(new Date(`${endDate}T00:00:00Z`).getTime() - 29 * 86400000)
        .toISOString().slice(0, 10);
      const startDate = isoDate(body.start_date || defaultStart, 'start_date');
      if (startDate > endDate) throw scopeError('TIKTOK_DATE_RANGE_INVALID', 'start_date must be <= end_date', 400);
      const result = await tiktokPerformanceSyncRunner.syncShop({
        regionGroup, shopId, startDate, endDate,
      });
      res.json(result);
    } catch (error) { next(error); }
  });

  /**
   * TikTok 内容营销（与 Shopee /shop-content 对齐的页签式接口）。
   *
   * section=video | live | affiliate:overview | affiliate:partners | affiliate:contents | affiliate:conversions
   * 与 Shopee 一样按当前页签分片取数，避免一次返回过大；不传 section 时返回全量。
   * live_api=1 时超管可额外实时拉取 TikTok Accounts API 的自有账号视频（失败写 notices，不中断）。
   */
  router.get('/tiktok-content', async (req, res, next) => {
    try {
      const regionGroup = String(req.query.region_group || 'ROW').trim().toUpperCase();
      const { startDate, endDate } = resolveTikTokDateRange(req.query);
      const shopId = String(req.query.shop_id || '').trim() || null;
      if (shopId && !canSeeTikTokShop(req, shopId)) {
        throw scopeError('TIKTOK_SHOP_FORBIDDEN', 'This TikTok shop is not assigned to you', 403);
      }
      const isSuperAdmin = Boolean(req.auth && req.auth.enabled && req.auth.role === ROLE_SUPER_ADMIN);
      const result = await tiktokContentService.build({
        shopId,
        regionGroup,
        startDate,
        endDate,
        section: String(req.query.section || ''),
        liveApi: req.query.live_api === '1' || req.query.live_api === 'true',
        canSeeShop: id => canSeeTikTokShop(req, id),
        isSuperAdmin,
        rateMap: await rateMapForOrders(),
      });
      const country = String(req.query.country || '').trim().toUpperCase();
      if (country) {
        result.shops = (result.shops || []).filter(shop =>
          String(shop.countryCode || shop.region || '').toUpperCase() === country);
      }
      res.json(result);
    } catch (error) { next(error); }
  });

  /**
   * 短视频封面补全：前端发现广告视频行缺封面时调用（body: { ids: [作品ID...] }）。
   * 只解析 TikTok 公开页面并写入 tiktok_video_covers 缓存；失败返回原因，不伪造封面。
   */
  router.post('/tiktok-content/covers', async (req, res, next) => {
    try {
      const raw = req.body && Array.isArray(req.body.ids) ? req.body.ids : [];
      const ids = raw.map(item => String(item == null ? '' : item).trim()).filter(id => /^\d{8,24}$/.test(id));
      const force = Boolean(req.body && (req.body.force === true || req.body.force === '1'));
      const result = await tiktokContentService.refreshVideoCovers(ids, { force });
      res.json(result);
    } catch (error) { next(error); }
  });

  router.get('/shops/:shopId/detail', async (req, res, next) => {
    try {
      const shopId = positiveInt(req.params.shopId, 'shopId');
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');

      const shops = await queryRepository.listShops({ activeOnly: false });
      const shop = shops.find(row => row.shopId === shopId);
      if (!shop) {
        res.status(404).json({ error: 'SHOP_NOT_CONFIGURED', message: `Shop ${shopId} is not configured` });
        return;
      }

      const previous = previousPeriod(startDate, endDate);
      const [currentOverview, previousOverview, daily, skus, previousSkus, productCardPeriods] = await Promise.all([
        queryRepository.getPortfolioOverview({
          startDate,
          endDate,
          shopIds: [shopId],
        }),
        queryRepository.getPortfolioOverview({
          startDate: previous.startDate,
          endDate: previous.endDate,
          shopIds: [shopId],
        }),
        queryRepository.getShopDailyTrend({ shopId, startDate, endDate }),
        queryRepository.getShopSkuOverview({ shopId, startDate, endDate, limit: 200 }),
        queryRepository.getShopSkuOverview({ shopId, startDate: previous.startDate, endDate: previous.endDate, limit: 200 }),
        // 已导入但周期对不上的 Product Card 也要看得见，别让人以为数据凭空消失。
        typeof queryRepository.getShopProductCardPeriods === 'function'
          ? queryRepository.getShopProductCardPeriods({ shopId }).catch(() => [])
          : Promise.resolve([]),
      ]);

      const current = storeDetailMetrics(currentOverview.shops[0] || null);
      const expectedDays = Math.round(
        (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000,
      ) + 1;

      // ★ 这家店的 BI 报表是同步来的，还是导进来的 ——
      //   页面上要标出来：导进来的只到导入那天，
      //   拿它跟同步来的数字比大小，结论会站不住。
      const biFacts = shopBiRepository && typeof shopBiRepository.importFacts === 'function'
        ? await shopBiRepository.importFacts({ shopId, startDate, endDate })
        : null;
      const biImported = biFacts ? biIsImported(biFacts) : false;
      const sources = metricSources(current || {}, {
        biIsImported: biImported,
        // 这五项同属一份卖家中心店铺数据报表：整份没导入时统一标「待导入」，
        // 不再出现两项「导出导入」+ 三项「没有数据」的自相矛盾标注。
        shopBiMissing: !Boolean(current && current.shopBiAvailable),
      });
      const summary = sourceSummary(sources);
      const prior = storeDetailMetrics(previousOverview.shops[0] || null);

      // What the products say — the visits, the basket, what was saved for
      // later. The open platform gives none of it, so it is only here when
      // the seller centre's export has been read.
      let products = [];
      if (shopHealthRepository) {
        try {
          products = await shopHealthRepository.listProductTraffic({ shopIds: [shopId], limit: 300 });
        } catch (error) {
          products = [];
        }
      }
      const diagnosis = current ? diagnoseRow(current, prior, { products }) : null;
      const comparedSkus = addSkuPeriodComparison(skus, previousSkus);
      const skuDiagnosis = diagnoseStoreSkus(comparedSkus, {
        adSpendRatioLimit: current && current.adSpendRatioLimit != null
          ? current.adSpendRatioLimit
          : 0.15,
      });

      const startYear = Number(startDate.slice(0, 4));
      const endYear = Number(endDate.slice(0, 4));
      const eventMap = new Map();
      for (let year = startYear; year <= endYear; year += 1) {
        for (const row of buildShopeeSeaEventCalendar(year)) {
          if (row.eventDate >= startDate && row.eventDate <= endDate) {
            eventMap.set(row.eventDate, {
              eventType: row.eventType,
              intensity: row.intensity,
              note: row.note,
            });
          }
        }
      }

      res.json({
        shop,
        startDate,
        endDate,
        previousStartDate: previous.startDate,
        previousEndDate: previous.endDate,
        comparisonContext: comparisonContext(
          startDate,
          endDate,
          previous.startDate,
          previous.endDate,
        ),
        current,
        previous: prior,
        diagnosis,
        daily: daily.map(row => ({
          ...row,
          event: eventMap.get(row.eventDate) || null,
        })),
        skus: skuDiagnosis.items,
        skuContribution: skuContributionSummary(skuDiagnosis.items),
        skuDiagnosis: {
          cvrMedian: skuDiagnosis.cvrMedian,
          attentionCount: skuDiagnosis.attentionCount,
        },
        productCardExactPeriod: skus.some(row => row.hasProductCard),
        previousProductCardExactPeriod: previousSkus.some(row => row.hasProductCard),
        // 已导入的 Product Card 周期（哪怕与所选周期对不上），用于说明「数据其实在，只是周期不匹配」。
        productCardPeriods: Array.isArray(productCardPeriods) ? productCardPeriods : [],
        dataAvailability: {
          shopBi: Boolean(current && current.shopBiAvailable),
          shopBiDays: Number(current && current.shopBiDays || 0),
          // 只要有 1 天 BI 就拿它跟广告整周期比，会低估：把覆盖天数明写出来。
          expectedDays,
          biCoverage: expectedDays > 0 ? Math.min(1, Number(current && current.shopBiDays || 0) / expectedDays) : 0,
          ads: Boolean(current && current.adDataAvailable),
          adDays: Number(current && current.adDays || 0),
          productCard: skus.some(row => row.hasProductCard),
          previousProductCard: previousSkus.some(row => row.hasProductCard),
        },
        // ★ 每个数是从哪来的 ——
        //   读者看着一个数，要能知道它是实时取的还是某天导进来的。
        //   不然「这周比上周涨了 20%」可能只是因为
        //   两边覆盖的天数不一样。
        metricSources: sources,
        metricSourceSummary: summary,
        biImportFacts: biFacts ? {
          imported: biImported,
          rows: biFacts.rowCount,
          lastDataDate: biFacts.lastDataDate ? String(biFacts.lastDataDate).slice(0, 10) : null,
          latestWriteAt: biFacts.latestWriteAt ? String(biFacts.latestWriteAt) : null,
        } : null,
        metricSourceLabels: {
          api: sourceLabel('api'),
          import: sourceLabel('import'),
          mixed: sourceLabel('mixed'),
          pending: sourceLabel('pending'),
          none: sourceLabel('none'),
        },
        metricSourceHints: {
          api: sourceHint('api'),
          import: sourceHint('import'),
          mixed: sourceHint('mixed'),
          pending: sourceHint('pending'),
          none: sourceHint('none'),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/overview', async (req, res, next) => {
    try {
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      const countryCode = optionalCode(req.query.country, 'country');
      const brandCode = optionalCode(req.query.brand, 'brand');
      const shopIds = authorizedShopIds(req, parseShopIds(req.query.shop_ids));

      const previous = previousPeriod(startDate, endDate);
      const [overview, previousOverview] = await Promise.all([
        queryRepository.getPortfolioOverview({
          startDate,
          endDate,
          countryCode,
          brandCode,
          shopIds,
        }),
        queryRepository.getPortfolioOverview({
          startDate: previous.startDate,
          endDate: previous.endDate,
          countryCode,
          brandCode,
          shopIds,
        }),
      ]);
      const comparison = diagnosePortfolio(overview, previousOverview);

      // ★ 每家店的数是从哪来的 ——
      //   这一张表把不同来源的数字并排放着：
      //   销售额与访客来自店铺报表，
      //   广告费与 ROAS 来自广告接口，
      //   退货来自 ERP。
      //   读者比较两行的时候，
      //   要能知道这两行的「有数」是不是同一个意思。
      const biImportByShop = new Map();
      if (shopBiRepository && typeof shopBiRepository.importFacts === 'function') {
        for (const shop of overview.shops || []) {
          const facts = await shopBiRepository.importFacts({
            shopId: shop.shopId, startDate, endDate,
          });
          biImportByShop.set(shop.shopId, biIsImported(facts));
        }
      }
      for (const shop of overview.shops || []) {
        const imported = biImportByShop.get(shop.shopId);
        const sources = metricSources(
          { shopBiAvailable: shop.shopBiAvailable, sales: shop.sales },
          { biIsImported: imported },
        );
        shop.metricSources = sources;
        shop.biImported = Boolean(imported);
        shop.metricSourceSummary = sourceSummary(sources);
      }

      res.json({
        startDate,
        endDate,
        previousStartDate: previous.startDate,
        previousEndDate: previous.endDate,
        comparisonContext: comparisonContext(
          startDate,
          endDate,
          previous.startDate,
          previous.endDate,
        ),
        filters: { countryCode, brandCode, shopIds },
        ...overview,
        comparison,
        currencyPolicy: overview.dimensions.multiCurrency
          ? 'MONETARY_TOTALS_SPLIT_BY_CURRENCY'
          : 'SINGLE_CURRENCY',
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/overview-dashboard', async (req, res, next) => {
    try {
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      if (!pool) throw scopeError('DATA_UNAVAILABLE', 'Data registry is unavailable', 503);
      const country = optionalCode(req.query.country, 'country');
      const brand = optionalCode(req.query.brand, 'brand');
      const shopIds = authorizedShopIds(req, parseShopIds(req.query.shop_ids));
      const payload = await buildOverviewDashboard({
        pool,
        rateMap: await rateMapForOrders(),
        startDate,
        endDate,
        country,
        brand,
        shopIds,
      });
      res.json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.get('/health', (req, res) => {
    // The revision the server is running. The page compares this with the
    // revision it was given, and says so when they differ — that is how a
    // stale cached script is told apart from a working one.
    res.json({
      ok: true,
      module: 'shopee-analytics',
      mode: 'read-only',
      scriptRevision: typeof scriptRevision === 'string' ? scriptRevision : null,
    });
  });

  router.get('/status/portfolio', async (req, res, next) => {
    try {
      const countryCode = optionalCode(req.query.country, 'country');
      const brandCode = optionalCode(req.query.brand, 'brand');
      const shopIds = new Set(authorizedShopIds(req, parseShopIds(req.query.shop_ids)));

      let shops = await queryRepository.listShops({ activeOnly: true });
      if (countryCode) shops = shops.filter(shop => shop.countryCode === countryCode);
      if (brandCode) shops = shops.filter(shop => shop.brandCode === brandCode);
      if (shopIds.size) shops = shops.filter(shop => shopIds.has(shop.shopId));

      const [statuses, backupStatus, domainFreshness] = await Promise.all([
        Promise.all(shops.map(async shop => {
        const status = await queryRepository.getSystemStatus({ shopId: shop.shopId });
        const warnings = buildSystemWarnings(status);
        const errorCount = warnings.filter(warning => warning.severity === 'error').length;
        const warningCount = warnings.filter(warning => warning.severity !== 'error').length;
        const sourceDates = status.sources
          .map(source => source.lastSyncedAt)
          .filter(Boolean)
          .map(value => new Date(value))
          .filter(value => !Number.isNaN(value.getTime()));
        const lastAnySyncAt = sourceDates.length
          ? new Date(Math.max(...sourceDates.map(value => value.getTime()))).toISOString()
          : null;
        return {
          shop,
          ok: errorCount === 0,
          errorCount,
          warningCount,
          lastAnySyncAt,
          sources: status.sources,
          tokens: status.tokens,
          warnings,
        };
        })),
        backupStatusProvider(),
        buildShopDomainFreshness({ pool: pool || queryRepository?.pool, shopIds: shops.map(shop => shop.shopId) }),
      ]);

      res.json({
        filters: { countryCode, brandCode, shopIds: Array.from(shopIds) },
        backup: backupStatus,
        domainFreshness,
        shopCount: statuses.length,
        okShopCount: statuses.filter(status => status.ok).length,
        errorShopCount: statuses.filter(status => !status.ok).length,
        statuses,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/status', async (req, res, next) => {
    try {
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const [status, shops, backupStatus] = await Promise.all([
        queryRepository.getSystemStatus({ shopId }),
        queryRepository.listShops({ activeOnly: false }),
        backupStatusProvider(),
      ]);
      const shop = shops.find(row => row.shopId === shopId) || null;

      status.warnings = buildSystemWarnings(status);
      status.ok = !status.warnings.some(warning => warning.severity === 'error');

      let historyCoverage = null;
      if (shop && shop.analyticsStartDate) {
        const requestedEndDate = req.query.history_end_date
          ? isoDate(req.query.history_end_date, 'history_end_date')
          : addDays(localIsoDate(new Date(), effectiveShopTimezone(shop)), -1);

        if (shop.analyticsStartDate <= requestedEndDate) {
          const coverage = await queryRepository.getBackfillCoverage({
            shopId,
            startDate: shop.analyticsStartDate,
            endDate: requestedEndDate,
            timezone: effectiveShopTimezone(shop),
          });
          const expectedDays = daysInclusive(shop.analyticsStartDate, requestedEndDate);
          const expectedGmsRows = coverage.campaignCount * expectedDays;
          const backfillStates = (status.syncStates || []).filter(row =>
            String(row.endpointKey || '').startsWith('BACKFILL_')
          );

          historyCoverage = {
            startDate: shop.analyticsStartDate,
            endDate: requestedEndDate,
            expectedDays,
            ...coverage,
            expectedGmsCampaignDayRows: expectedGmsRows,
            gmsCampaignDayCoverage: expectedGmsRows > 0
              ? Math.min(1, coverage.campaignDayRows / expectedGmsRows)
              : null,
            shopBiDayCoverage: Math.min(1, coverage.shopBiDays / expectedDays),
            backfillStateCount: backfillStates.length,
            backfillErrorCount: backfillStates.filter(row => row.lastError).length,
            backfillStates,
            limitations: [
              'Historical campaign membership is only trusted where a real membership snapshot exists.',
              'Orders/returns are event records, so record counts do not have an expected daily coverage percentage.',
              'Product Card exact-period coverage is separate from API backfill.',
            ],
          };
        }
      }

      // 只读地把「自动刷新计划」告诉页面，让定时设置可见、可核对。
      // 配置写错不该让整个状态页 500，所以这里单独兜底。
      let schedule = null;
      try {
        schedule = describeSchedule(schedulerConfig());
      } catch (error) {
        schedule = null;
      }

      res.json({
        shopId,
        shop,
        // ★ 把「今天/昨天」是按哪个时区算的、那个时区从哪来，明说。
        //   推断值不冒充档案已配置；连国家都没有的，source=unresolved
        //   由状态页告警，不静默按 UTC 计日。
        timezone: shop ? {
          value: effectiveShopTimezone(shop),
          source: timezoneSourceOf(shop),
          configured: Boolean(shop.timezoneConfigured),
          countryCode: shop.countryCode || null,
          marketplaceRegion: shop.marketplaceRegion || null,
        } : null,
        historyCoverage,
        backup: backupStatus,
        ...status,
        schedule,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * How each shop is being run.
   *
   * The judgement is the platform's own: it sets a standard for each of
   * these figures and reports the figure beside it, so a shop is said to
   * have met a standard only where the platform's line says it did.
   */
  /**
   * The videos and the livestreams of each shop.
   *
   * Both belong to the person behind the shop rather than to the shop
   * itself, so what is shown here is what those two applications
   * reported for the shops this reader may see.
   */
  router.get('/shop-content', async (req, res, next) => {
    try {
      // ★ 只读启用的店 —— 停用 / 已删除的店不能继续出现在内容页里。
      const shops = await queryRepository.listShops({ activeOnly: true });
      const filtered = shops.filter(row => {
        if (req.query.country && row.countryCode !== req.query.country) return false;
        if (req.query.brand && row.brandCode !== req.query.brand) return false;
        if (req.query.shop_id && Number(row.shopId) !== Number(req.query.shop_id)) return false;
        return true;
      });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(filtered.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = filtered.filter(row => visible.has(row.shopId)).map(row => row.shopId);
      // ★ 顶部日期范围要生效 —— 不传时保持全量，传了按 event_date 过滤。
      const startDate = req.query.start_date ? isoDate(req.query.start_date, 'start_date') : null;
      const endDate = req.query.end_date ? isoDate(req.query.end_date, 'end_date') : null;
      if (startDate && endDate && startDate > endDate) {
        throw new Error('start_date must be <= end_date');
      }
      const requested = Number(req.query.limit) > 0 ? Number(req.query.limit) : 0;
      const limitFor = (fallback, cap) => Math.min(requested || fallback, cap);
      // ★ 整包（联盟营销上万行）近 10MB：隧道一抖，响应在半路被截断，整页就空白。
      //   支持按当前页签 / 联盟子页签精确取数：
      //     section=video | live | affiliate | affiliate:<subtab>
      //   不传或未知值仍返回全量，保持对旧调用方的兼容。
      const AFFILIATE_SUBTAB_FIELDS = {
        overview: ['affiliateDaily', 'affiliateCampaignMetrics', 'affiliateContentSnapshot'],
        partners: ['affiliatePartners', 'affiliateAffiliateProfiles'],
        contents: ['affiliateContent'],
        conversions: ['affiliateConversions'],
        open: ['affiliateOpenCampaignPerformance', 'affiliateOpenCampaignProducts',
          'affiliateOpenCampaignNotAddedProducts', 'affiliateShopSettings'],
        targeted: ['affiliateTargetedCampaigns', 'affiliateTargetedCampaignItems',
          'affiliateTargetedCampaignAffiliates', 'affiliateTargetedCampaignPerformance',
          'affiliateTargetedCampaignAddableProducts'],
        optimization: ['affiliateOptimizationSuggestions', 'affiliateProductSuggestedRates'],
        bills: ['affiliateValidationBills'],
      };
      const ALL_AFFILIATE_FIELDS = Array.from(new Set(
        Object.values(AFFILIATE_SUBTAB_FIELDS).reduce((acc, list) => acc.concat(list), [])
      ));
      const sectionParts = String(req.query.section || '').trim().toLowerCase().split(':');
      const section = ['video', 'live', 'affiliate'].includes(sectionParts[0]) ? sectionParts[0] : '';
      const affiliateSubtab = section === 'affiliate' && AFFILIATE_SUBTAB_FIELDS[sectionParts[1]]
        ? sectionParts[1] : '';
      const videoWanted = !section || section === 'video';
      const liveWanted = !section || section === 'live';
      const affiliateFields = section === 'affiliate'
        ? (affiliateSubtab ? AFFILIATE_SUBTAB_FIELDS[affiliateSubtab] : ALL_AFFILIATE_FIELDS)
        : (!section ? ALL_AFFILIATE_FIELDS : []);
      const wants = field => affiliateFields.includes(field);
      // 本次响应实际载入的字段；前端按它做增量合并，避免空数组抹掉别处已加载的数据。
      const includedFields = [
        'shops', 'coverage', 'affiliateUpdateTimes',
        ...(videoWanted ? ['videos', 'videoDaily'] : []),
        ...(liveWanted ? ['sessions', 'shopLivestreamDaily'] : []),
        ...(videoWanted || liveWanted ? ['tokenStatus', 'tokenWarnings'] : []),
        ...affiliateFields,
      ];
      // ★ Video / Livestream 的 access_token 只有 4 小时，365 天指 refresh_token 授权期；
      //   令牌过期时同步器静默跳过可选步骤，页面必须如实说出授权已断，不能只显示旧日期表格。
      const tokenStatus = videoWanted || liveWanted
        ? await readShopContentTokenStatus(db, {
          profiles: filtered.filter(row => allowed.includes(row.shopId)),
        })
        : null;
      // ★ 每张表的条数上限给足，页面在前端翻页；真不够时接口会带回 total 让页面明说被截断。
      const optionalList = (method, field, args) => (!wants(field) || typeof queryRepository[method] !== 'function'
        ? Promise.resolve([])
        : queryRepository[method](args));
      const [videos, videoDaily, sessions, shopLivestreamDaily, affiliateDaily,
        affiliateContent, affiliatePartners, affiliateConversions, coverage, affiliateContentSnapshot,
        affiliateUpdateTimes, affiliateCampaignMetrics, affiliateOpenCampaignPerformance,
        affiliateTargetedCampaignPerformance, affiliateOpenCampaignProducts, affiliateValidationBills,
        affiliateTargetedCampaigns, affiliateTargetedCampaignItems, affiliateTargetedCampaignAffiliates,
        affiliateShopSettings, affiliateOpenCampaignNotAddedProducts, affiliateTargetedCampaignAddableProducts,
        affiliateAffiliateProfiles, affiliateOptimizationSuggestions, affiliateProductSuggestedRates] = await Promise.all([
        videoWanted ? queryRepository.listVideoPerformance({ shopIds: allowed, limit: limitFor(1000, 3000), startDate, endDate }) : Promise.resolve([]),
        videoWanted ? queryRepository.listVideoDaily({ shopIds: allowed, limit: limitFor(1000, 3000), startDate, endDate }) : Promise.resolve([]),
        liveWanted ? queryRepository.listLivestreamSessions({ shopIds: allowed, limit: limitFor(1000, 3000), startDate, endDate }) : Promise.resolve([]),
        liveWanted ? queryRepository.listShopLivestreamDaily({ shopIds: allowed, limit: limitFor(1000, 3000), startDate, endDate }) : Promise.resolve([]),
        wants('affiliateDaily') ? queryRepository.listAffiliateDaily({ shopIds: allowed, limit: limitFor(2000, 5000), startDate, endDate }) : Promise.resolve([]),
        // ★ 联盟营销的逐条明细：每条内容、每个达人各一张。
        wants('affiliateContent') ? queryRepository.listAffiliateContent({ shopIds: allowed, limit: limitFor(2000, 5000), startDate, endDate }) : Promise.resolve([]),
        wants('affiliatePartners') ? queryRepository.listAffiliatePartners({ shopIds: allowed, limit: limitFor(5000, 10000), startDate, endDate }) : Promise.resolve([]),
        // ★ 联盟营销订单级转化明细：先带第一页（20 笔），更多页 / 搜索走
        //   /shop-content/affiliate-conversions 服务端分页接口。
        !wants('affiliateConversions') ? Promise.resolve({ rows: [], total: 0 })
          : typeof queryRepository.listAffiliateConversions === 'function'
            ? queryRepository.listAffiliateConversions({ shopIds: allowed, startDate, endDate, limit: 20, offset: 0 })
            : Promise.resolve({ rows: [], total: 0 }),
        // ★ 不受日期筛选影响的库内日期覆盖 —— 当前区间为空时用来解释「数据没丢，只是不在这几天」。
        queryRepository.getShopContentCoverage({ shopIds: allowed }),
        // ★ 内容播放的去重口径：同一条内容的 views 跨天是同一个快照，
        //   按天相加会重复计，所以由库里按内容取最新一天再合计。
        wants('affiliateContentSnapshot') && typeof queryRepository.getAffiliateContentSnapshot === 'function'
          ? queryRepository.getAffiliateContentSnapshot({ shopIds: allowed, startDate, endDate })
          : Promise.resolve(null),
        // ★ AMS 其余官方接口的数据：活动表现、开放推广商品、结算账单、平台更新时间。
        typeof queryRepository.listAffiliateUpdateTimes === 'function'
          ? queryRepository.listAffiliateUpdateTimes({ shopIds: allowed }) : Promise.resolve([]),
        optionalList('listAffiliateCampaignKeyMetrics', 'affiliateCampaignMetrics', { shopIds: allowed, startDate, endDate, limit: limitFor(2000, 5000) }),
        optionalList('listAffiliateOpenCampaignPerformance', 'affiliateOpenCampaignPerformance', { shopIds: allowed, startDate, endDate, limit: limitFor(2000, 5000) }),
        optionalList('listAffiliateTargetedCampaignPerformance', 'affiliateTargetedCampaignPerformance', { shopIds: allowed, startDate, endDate, limit: limitFor(2000, 5000) }),
        optionalList('listAffiliateOpenCampaignProducts', 'affiliateOpenCampaignProducts', { shopIds: allowed }),
        optionalList('listAffiliateValidationBills', 'affiliateValidationBills', { shopIds: allowed }),
        // ★ AMS 剩余只读接口：定向活动配置 / 店铺设置 / 商品池 / 达人档案 / 优化建议。
        optionalList('listAffiliateTargetedCampaigns', 'affiliateTargetedCampaigns', { shopIds: allowed }),
        optionalList('listAffiliateTargetedCampaignItems', 'affiliateTargetedCampaignItems', { shopIds: allowed, limit: limitFor(5000, 10000) }),
        optionalList('listAffiliateTargetedCampaignAffiliates', 'affiliateTargetedCampaignAffiliates', { shopIds: allowed, limit: limitFor(2000, 5000) }),
        optionalList('listAffiliateShopSettings', 'affiliateShopSettings', { shopIds: allowed }),
        optionalList('listAffiliateOpenCampaignNotAddedProducts', 'affiliateOpenCampaignNotAddedProducts', { shopIds: allowed, limit: limitFor(1000, 3000) }),
        optionalList('listAffiliateTargetedCampaignAddableProducts', 'affiliateTargetedCampaignAddableProducts', { shopIds: allowed, limit: limitFor(5000, 10000) }),
        optionalList('listAffiliateProfiles', 'affiliateAffiliateProfiles', { shopIds: allowed, limit: limitFor(2000, 5000) }),
        optionalList('listAffiliateOptimizationSuggestions', 'affiliateOptimizationSuggestions', { shopIds: allowed, limit: limitFor(2000, 5000) }),
        optionalList('listAffiliateProductSuggestedRates', 'affiliateProductSuggestedRates', { shopIds: allowed, limit: limitFor(5000, 10000) }),
      ]);
      const byId = new Map(shops.map(row => [Number(row.shopId), row]));
      const totalOf = rows => (rows && Number.isFinite(rows.total) ? rows.total : (rows ? rows.length : 0));
      const withShop = rows => rows.map(row => {
        const shop = byId.get(row.shopId) || {};
        return {
          ...row,
          displayName: shop.displayName || null,
          countryCode: shop.countryCode || null,
          brandCode: shop.brandCode || null,
          // ★ 成交额是这家店自己的币种 —— 把币种跟着行一起带出去，
          //   页面才能写成「1,234 MYR」而不是一个没有单位的数字。
          currency: shop.currency || null,
        };
      });
      // ★ 联盟营销各商品列统一补商品主图 / 商品页链接（来自 shopee_products.image_urls）。
      await Promise.all([
        attachProductMedia(db, affiliateOpenCampaignPerformance),
        attachProductMedia(db, affiliateOpenCampaignProducts),
        attachProductMedia(db, affiliateTargetedCampaignItems),
        attachProductMedia(db, affiliateOpenCampaignNotAddedProducts),
        attachProductMedia(db, affiliateTargetedCampaignAddableProducts),
        attachProductMedia(db, affiliateOptimizationSuggestions),
        attachProductMedia(db, affiliateProductSuggestedRates),
        ...((affiliateConversions && Array.isArray(affiliateConversions.rows) ? affiliateConversions.rows : [])
          .map(row => attachProductMedia(db, row.items || [], { shopId: row.shopId, fillName: true }))),
      ]);
      const payload = {
        shops: filtered.map(row => ({
          shopId: row.shopId,
          displayName: row.displayName,
          countryCode: row.countryCode,
          brandCode: row.brandCode,
          currency: row.currency || null,
          videoConnected: Boolean(row.videoUserId),
          livestreamConnected: Boolean(row.livestreamUserId),
          // ★ 联盟营销走 Admin 的 Affiliate Marketing 应用（MARKETING 角色）——
          //   和视频 / 直播不是同一个授权。
          affiliateConnected: Boolean(row.marketingAuthorized),
        })),
        videos: withShop(videos),
        videoDaily: withShop(videoDaily),
        sessions: withShop(sessions),
        shopLivestreamDaily: withShop(shopLivestreamDaily),
        affiliateDaily: withShop(affiliateDaily),
        affiliateContent: withShop(affiliateContent),
        // ★ 联盟营销订单级转化明细（第一页，含每笔订单的商品明细）。
        affiliateConversions: withShop((affiliateConversions && affiliateConversions.rows) || []),
        // ★ AMS 其余官方接口数据（活动表现 / 开放推广商品 / 结算账单 / 平台更新时间）。
        affiliateUpdateTimes: withShop(affiliateUpdateTimes),
        affiliateCampaignMetrics: withShop(affiliateCampaignMetrics),
        affiliateOpenCampaignPerformance: withShop(affiliateOpenCampaignPerformance),
        affiliateTargetedCampaignPerformance: withShop(affiliateTargetedCampaignPerformance),
        affiliateOpenCampaignProducts: withShop(affiliateOpenCampaignProducts),
        affiliateValidationBills: withShop(affiliateValidationBills),
        // ★ AMS 剩余只读接口（定向活动配置 / 店铺设置 / 商品池 / 达人档案 / 优化建议）。
        affiliateTargetedCampaigns: withShop(affiliateTargetedCampaigns),
        affiliateTargetedCampaignItems: withShop(affiliateTargetedCampaignItems),
        affiliateTargetedCampaignAffiliates: withShop(affiliateTargetedCampaignAffiliates),
        affiliateShopSettings: withShop(affiliateShopSettings),
        affiliateOpenCampaignNotAddedProducts: withShop(affiliateOpenCampaignNotAddedProducts),
        affiliateTargetedCampaignAddableProducts: withShop(affiliateTargetedCampaignAddableProducts),
        affiliateAffiliateProfiles: withShop(affiliateAffiliateProfiles),
        affiliateOptimizationSuggestions: withShop(affiliateOptimizationSuggestions),
        affiliateProductSuggestedRates: withShop(affiliateProductSuggestedRates),
        // ★ 内容播放的快照合计（按内容去重），页面顶部「内容播放」用它，不再拿按天的 content_views 相加。
        affiliateContentSnapshot: affiliateContentSnapshot || null,
        affiliatePartners: withShop(affiliatePartners),
        // ★ 库里的真实总条数；列表条数 < total 就说明这次只载入了最近的一部分，
        //   页面要把它说出来，不能让读者把截断后的条数当成全部。
        section: section || 'all',
        affiliateSubtab: affiliateSubtab || null,
        includedFields,
        totals: {
          videos: totalOf(videos),
          videoDaily: totalOf(videoDaily),
          sessions: totalOf(sessions),
          shopLivestreamDaily: totalOf(shopLivestreamDaily),
          affiliateDaily: totalOf(affiliateDaily),
          affiliateContent: totalOf(affiliateContent),
          affiliatePartners: totalOf(affiliatePartners),
          affiliateConversions: Number(affiliateConversions && affiliateConversions.total) || 0,
          affiliateCampaignMetrics: totalOf(affiliateCampaignMetrics),
          affiliateOpenCampaignPerformance: totalOf(affiliateOpenCampaignPerformance),
          affiliateTargetedCampaignPerformance: totalOf(affiliateTargetedCampaignPerformance),
          affiliateOpenCampaignProducts: totalOf(affiliateOpenCampaignProducts),
          affiliateValidationBills: totalOf(affiliateValidationBills),
          affiliateTargetedCampaigns: totalOf(affiliateTargetedCampaigns),
          affiliateTargetedCampaignItems: totalOf(affiliateTargetedCampaignItems),
          affiliateTargetedCampaignAffiliates: totalOf(affiliateTargetedCampaignAffiliates),
          affiliateShopSettings: totalOf(affiliateShopSettings),
          affiliateOpenCampaignNotAddedProducts: totalOf(affiliateOpenCampaignNotAddedProducts),
          affiliateTargetedCampaignAddableProducts: totalOf(affiliateTargetedCampaignAddableProducts),
          affiliateAffiliateProfiles: totalOf(affiliateAffiliateProfiles),
          affiliateOptimizationSuggestions: totalOf(affiliateOptimizationSuggestions),
          affiliateProductSuggestedRates: totalOf(affiliateProductSuggestedRates),
        },
        dateRange: { startDate, endDate },
        coverage,
        tokenStatus,
        tokenWarnings: (tokenStatus && Array.isArray(tokenStatus.warnings)) ? tokenStatus.warnings : [],
      };
      // 分片响应只带本次实际载入表的 totals，方便前端安全合并。
      if (section) {
        payload.totals = Object.fromEntries(
          Object.entries(payload.totals).filter(([key]) => includedFields.includes(key))
        );
      }
      res.json(attachShopContentCny(payload, await rateMapForOrders()));
    } catch (error) { next(error); }
  });

  /**
   * 联盟营销 · 订单级转化明细（服务端分页 + 搜索）。
   *
   * ★ 页面上的第一页由 /shop-content 带出；翻页与搜索走这里。
   * ★ 权限、日期与 /shop-content 同一套：只能看启用且自己有权看的店铺。
   */
  router.get('/shop-content/affiliate-conversions', async (req, res, next) => {
    try {
      const shops = await queryRepository.listShops({ activeOnly: true });
      const shopIdsQuery = req.query.shop_ids
        ? String(req.query.shop_ids).split(',').map(Number).filter(value => Number.isFinite(value) && value > 0)
        : null;
      const requestedShopIds = shopIdsQuery ? new Set(shopIdsQuery) : null;
      const filtered = shops.filter(row => {
        if (req.query.country && row.countryCode !== req.query.country) return false;
        if (req.query.brand && row.brandCode !== req.query.brand) return false;
        if (req.query.shop_id && Number(row.shopId) !== Number(req.query.shop_id)) return false;
        if (requestedShopIds && !requestedShopIds.has(Number(row.shopId))) return false;
        return true;
      });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(filtered.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = filtered.filter(row => visible.has(row.shopId)).map(row => row.shopId);
      const startDate = req.query.start_date ? isoDate(req.query.start_date, 'start_date') : null;
      const endDate = req.query.end_date ? isoDate(req.query.end_date, 'end_date') : null;
      if (startDate && endDate && startDate > endDate) {
        throw new Error('start_date must be <= end_date');
      }
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      const pageSize = Math.min(Math.max(1, Math.floor(Number(req.query.page_size) || 20)), 100);
      const search = req.query.q ? String(req.query.q).trim().slice(0, 120) : null;
      if (typeof queryRepository.listAffiliateConversions !== 'function') {
        throw scopeError('AFFILIATE_CONVERSIONS_UNAVAILABLE', 'Affiliate conversions are unavailable', 503);
      }
      const result = await queryRepository.listAffiliateConversions({
        shopIds: allowed,
        startDate,
        endDate,
        search,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      });
      const byId = new Map(shops.map(row => [Number(row.shopId), row]));
      const rows = (result.rows || []).map(row => {
        const shop = byId.get(row.shopId) || {};
        return {
          ...row,
          displayName: shop.displayName || null,
          countryCode: shop.countryCode || null,
          brandCode: shop.brandCode || null,
          currency: shop.currency || null,
        };
      });
      // ★ 转化订单里每个商品也带主图（商品列缩略图用）。
      await Promise.all(rows.map(row => attachProductMedia(db, row.items || [], { shopId: row.shopId, fillName: true })));
      // ★ 转化订单的金额（品牌佣金 / 成交 / 退款 / 佣金 / 服务费及商品明细）
      //   也要折人民币 —— 口径与 /shop-content 里同名字段一致。
      const withFx = attachShopContentCny({ affiliateConversions: rows }, await rateMapForOrders());
      res.json({
        rows: withFx.affiliateConversions,
        total: Number(result.total) || 0,
        page,
        pageSize,
        search,
        dateRange: { startDate, endDate },
        fx: withFx.fx,
      });
    } catch (error) { next(error); }
  });

  /**
   * 联盟营销 · 月度结算对账明细（AMS get_validation_report）。
   *
   * ★ 服务端分页 + 搜索：一张账单几百到上千个订单商品行，不能整表塞进页面。
   * ★ 权限与 /shop-content 一致：只能看启用且自己有权看的店铺。
   */
  router.get('/shop-content/affiliate-validation-report', async (req, res, next) => {
    try {
      const shops = await queryRepository.listShops({ activeOnly: true });
      const shopIdsQuery = req.query.shop_ids
        ? String(req.query.shop_ids).split(',').map(Number).filter(value => Number.isFinite(value) && value > 0)
        : null;
      const requestedShopIds = shopIdsQuery ? new Set(shopIdsQuery) : null;
      const filtered = shops.filter(row => {
        if (req.query.country && row.countryCode !== req.query.country) return false;
        if (req.query.brand && row.brandCode !== req.query.brand) return false;
        if (req.query.shop_id && Number(row.shopId) !== Number(req.query.shop_id)) return false;
        if (requestedShopIds && !requestedShopIds.has(Number(row.shopId))) return false;
        return true;
      });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(filtered.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = filtered.filter(row => visible.has(row.shopId)).map(row => row.shopId);
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      const pageSize = Math.min(Math.max(1, Math.floor(Number(req.query.page_size) || 50)), 200);
      const search = req.query.q ? String(req.query.q).trim().slice(0, 120) : null;
      const validationId = req.query.validation_id ? String(req.query.validation_id).trim().slice(0, 64) : null;
      if (typeof queryRepository.listAffiliateValidationReport !== 'function') {
        throw scopeError('AFFILIATE_VALIDATION_REPORT_UNAVAILABLE', 'Affiliate validation report is unavailable', 503);
      }
      const result = await queryRepository.listAffiliateValidationReport({
        shopIds: allowed,
        shopId: null,
        validationId,
        search,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      });
      const byId = new Map(shops.map(row => [Number(row.shopId), row]));
      const rows = (result.rows || []).map(row => {
        const shop = byId.get(Number(row.shopId)) || {};
        return {
          ...row,
          displayName: shop.displayName || null,
          countryCode: shop.countryCode || null,
          brandCode: shop.brandCode || null,
          currency: shop.currency || null,
        };
      });
      await attachProductMedia(db, rows);
      const withFx = attachShopContentCny({ affiliateValidationReport: rows }, await rateMapForOrders());
      res.json({
        rows: withFx.affiliateValidationReport,
        total: Number(result.total) || 0,
        page,
        pageSize,
        search,
        validationId,
        fx: withFx.fx,
      });
    } catch (error) { next(error); }
  });

  /**
   * 联盟营销 · 一个达人的历史合作记录（全文日期，不受页面日期筛选限制）。
   *
   * ★ 页面上的达人明细是「日期范围内逐天」的；点开某个达人时要看的是
   *   他从第一次合作到现在的全部记录，所以这里不带 start_date / end_date。
   * ★ 权限与 /shop-content 一致：只能看启用且自己有权看的店铺。
   */
  router.get('/shop-content/affiliate-partner-history', async (req, res, next) => {
    try {
      const shopId = Number(req.query.shop_id);
      if (!Number.isFinite(shopId) || shopId <= 0) {
        throw scopeError('AFFILIATE_HISTORY_SHOP_REQUIRED', 'shop_id is required', 400);
      }
      const shops = await queryRepository.listShops({ activeOnly: true });
      const shop = shops.find(row => Number(row.shopId) === shopId);
      if (!shop) throw scopeError('SHOP_NOT_FOUND', 'Shop not found or inactive', 404);
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        || (Array.isArray(req.auth.shopIds) && req.auth.shopIds.map(Number).includes(shopId));
      if (!visible) throw scopeError('SHOP_FORBIDDEN', 'This shop is not assigned to you', 403);
      const affiliateUsername = req.query.affiliate_username
        ? String(req.query.affiliate_username).trim().slice(0, 120) : null;
      const affiliateId = req.query.affiliate_id
        ? String(req.query.affiliate_id).trim().slice(0, 64) : null;
      const affiliateName = req.query.affiliate_name
        ? String(req.query.affiliate_name).trim().slice(0, 160) : null;
      if (!affiliateUsername && !affiliateId && !affiliateName) {
        throw scopeError('AFFILIATE_HISTORY_IDENTITY_REQUIRED', 'affiliate identity is required', 400);
      }
      if (typeof queryRepository.getAffiliatePartnerHistory !== 'function') {
        throw scopeError('AFFILIATE_HISTORY_UNAVAILABLE', 'Affiliate history is unavailable', 503);
      }
      const history = await queryRepository.getAffiliatePartnerHistory({
        shopId, affiliateUsername, affiliateId, affiliateName,
      });
      // ★ 成交订单明细里的每个商品也带主图（商品列缩略图用），口径同转化订单列表。
      await Promise.all((history.orders || [])
        .map(row => attachProductMedia(db, row.items || [], { shopId: row.shopId || shopId, fillName: true })));
      res.json({
        ...history,
        shop: {
          shopId,
          displayName: shop.displayName || null,
          countryCode: shop.countryCode || null,
          currency: shop.currency || null,
        },
        currency: shop.currency || null,
      });
    } catch (error) { next(error); }
  });

  /** 产品管理工作台：SKU 粒度列表 + 店铺汇总 + 风险诊断，共享全局筛选。 */
  router.get('/product-management/workspace', async (req, res, next) => {
    try {
      const shops = await queryRepository.listShops({ activeOnly: false });
      const filtered = shops.filter(row => {
        if (req.query.country && row.countryCode !== req.query.country) return false;
        if (req.query.brand && row.brandCode !== req.query.brand) return false;
        if (req.query.shop_id && Number(row.shopId) !== Number(req.query.shop_id)) return false;
        return true;
      });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(filtered.map(row => row.shopId)) : new Set(req.auth.shopIds);
      const allowedShops = filtered.filter(row => visible.has(row.shopId));
      const allowed = allowedShops.map(row => row.shopId);
      const repo = productManagementRepository || (db ? new ProductManagementRepository({ pool: db }) : null);
      if (!repo) throw scopeError('PRODUCT_MANAGEMENT_UNAVAILABLE', 'Product management registry is unavailable', 503);
      const thresholds = {
        staleDays: req.query.stale_days, stagnantDays: req.query.stagnant_days, priceRatio: req.query.price_ratio,
        lowRating: req.query.low_rating, lowRoas: req.query.low_roas, noAdsDays: req.query.no_ads_days,
      };
      const [data, summaries] = await Promise.all([
        repo.listWorkspace({
          shopIds: allowed, status: req.query.status, query: req.query.q || req.query.query,
          categoryId: req.query.category_id, quick: req.query.quick,
          sortBy: req.query.sort_by, sortDir: req.query.sort_dir,
          page: req.query.page, pageSize: req.query.page_size,
          startDate: req.query.start_date, endDate: req.query.end_date, thresholds,
          riskMode: req.query.include_risks === '1' ? 'all' : 'page',
        }),
        repo.shopSummaries({ shopIds: allowed }),
      ]);
      const summaryByShop = new Map(summaries.map(row => [Number(row.shopId), row]));
      const riskByShop = new Map();
      const riskSummaries = data.riskSummaryByShop || {};
      for (const risk of data.risks || []) {
        const key = Number(risk.shopId);
        if (!riskByShop.has(key)) riskByShop.set(key, { outOfStock: 0, stagnant: 0, high: 0, total: 0 });
        const bucket = riskByShop.get(key);
        bucket.total += 1;
        if (risk.code === 'OUT_OF_STOCK') bucket.outOfStock += 1;
        if (risk.code === 'STAGNANT') bucket.stagnant += 1;
        if (risk.severity === 'P0') bucket.high += 1;
      }
      for (const [shopId, summary] of Object.entries(riskSummaries)) {
        riskByShop.set(Number(shopId), summary);
      }
      const appByShop = new Map();
      for (const shop of allowedShops) {
        let status = null;
        if (appOAuthService) {
          try { status = await appOAuthService.status({ role: 'PRODUCT', shopId: shop.shopId }); }
          catch (error) { status = { tokenPresent: false, tokenRefreshError: String(error.message || error) }; }
        }
        appByShop.set(Number(shop.shopId), status);
      }
      const shopRows = allowedShops.map(shop => {
        const summary = summaryByShop.get(Number(shop.shopId)) || {};
        const app = appByShop.get(Number(shop.shopId));
        const ageDays = summary.lastSyncedAt ? Math.floor((Date.now() - Date.parse(summary.lastSyncedAt)) / 86400000) : null;
        const syncStatus = app && app.tokenRefreshError ? 'auth_invalid' : (ageDays !== null && ageDays >= Number(data.thresholds.staleDays)) ? 'delayed' : 'normal';
        return {
          shopId: shop.shopId, displayName: shop.displayName,
          countryCode: shop.countryCode, countryName: countryName(shop.countryCode, shop.countryName),
          brandCode: shop.brandCode, brandName: shop.brandName, currency: shop.currency || null,
          timezone: shop.timezone || null,
          summary, productApp: app, syncStatus,
          risks: riskByShop.get(Number(shop.shopId)) || { outOfStock: 0, stagnant: 0, high: 0, total: 0 },
        };
      });
      const currencyByShop = new Map(allowedShops.map(row => [Number(row.shopId), row.currency || '']));
      res.json({
        ...data,
        rows: (data.rows || []).map(row => ({ ...row, currency: currencyByShop.get(Number(row.shopId)) || '' })),
        shops: shopRows,
        categories: data.categories,
        summary: { ...data.summary, shopCount: shopRows.length, authorizedShopCount: shopRows.filter(row => row.productApp && row.productApp.tokenPresent && !row.productApp.tokenRefreshError).length },
      });
    } catch (error) { next(error); }
  });

  /** 保存 SKU 成本；只有超级管理员可写，权限口径与商品列表一致。 */
  router.post('/product-management/costs', express.json({ limit: '256kb' }), async (req, res, next) => {
    try {
      if (req.auth?.enabled && req.auth.role !== ROLE_SUPER_ADMIN) throw scopeError('SUPER_ADMIN_REQUIRED', '只有超级管理员可以维护商品成本。', 403);
      const rows = Array.isArray(req.body && req.body.rows) ? req.body.rows.slice(0, 500) : [];
      if (!rows.length) throw scopeError('COST_ROWS_REQUIRED', '至少提供一条 SKU 成本。', 400);
      const shops = await queryRepository.listShops({ activeOnly: false });
      const shopMap = new Map(shops.map(row => [Number(row.shopId), row]));
      for (const row of rows) {
        const shopId = Number(row.shopId); const itemId = Number(row.itemId); const modelId = Number(row.modelId || 0);
        if (!Number.isSafeInteger(shopId) || !Number.isSafeInteger(itemId) || !shopMap.has(shopId)) throw scopeError('INVALID_COST_ROW', '商品或店铺无效。', 400);
        assertShopAccess(req, shopId);
        if (row.costPrice !== null && row.costPrice !== undefined && row.costPrice !== '' && (!Number.isFinite(Number(row.costPrice)) || Number(row.costPrice) < 0)) throw scopeError('INVALID_COST_PRICE', '成本必须是非负数字。', 400);
        if (!Number.isSafeInteger(modelId) || modelId < 0) throw scopeError('INVALID_COST_MODEL', '规格 ID 无效。', 400);
      }
      await db.query(
        `INSERT INTO shopee_product_costs (shop_id,item_id,model_id,cost_price,currency,updated_at)
         SELECT (x->>'shopId')::bigint,(x->>'itemId')::bigint,COALESCE(NULLIF(x->>'modelId','')::bigint,0),
                NULLIF(x->>'costPrice','')::numeric,x->>'currency',now()
           FROM jsonb_array_elements($1::jsonb) x
         ON CONFLICT (shop_id,item_id,model_id) DO UPDATE
           SET cost_price=EXCLUDED.cost_price,currency=EXCLUDED.currency,updated_at=now()`,
        [JSON.stringify(rows.map(row => ({ ...row, currency: shopMap.get(Number(row.shopId)).currency || null })))],
      );
      res.json({ ok: true, updated: rows.length });
    } catch (error) { next(error); }
  });

  /**
   * 产品管理：这家店有哪些商品、上没上架、价格与库存是多少。
   *
   * ★ 商品档案来自 Product Management 应用（后台 Product Management · Live 2058445）——
   *   官方那一类管的是商品本身：商品列表、刊登状态、类目、SKU 价格与库存。
   * ★ 没连那个应用也不要紧：库里已经有 ADS 拉来的那部分 item 与 model，
   *   页面照常摆数，同时把「这个应用还没授权」写在页头，
   *   而不是让读者以为这里没有商品。
   * ★ 每家店分开算 —— 同一个商品在不同市场是不同的钱。
   */
  router.get('/product-management', async (req, res, next) => {
    try {
      const shops = await queryRepository.listShops({ activeOnly: false });
      const filtered = shops.filter(row => {
        if (req.query.country && row.countryCode !== req.query.country) return false;
        if (req.query.brand && row.brandCode !== req.query.brand) return false;
        if (req.query.shop_id && Number(row.shopId) !== Number(req.query.shop_id)) return false;
        return true;
      });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(filtered.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = filtered.filter(row => visible.has(row.shopId)).map(row => row.shopId);
      const repo = productManagementRepository
        || (db ? new ProductManagementRepository({ pool: db }) : null);
      if (!repo) throw scopeError('PRODUCT_MANAGEMENT_UNAVAILABLE', 'Product management registry is unavailable', 503);
      const limit = Math.min(Number(req.query.limit) || 50, 200);
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const [items, summaries, categories] = await Promise.all([
        repo.listItems({
          shopIds: allowed,
          status: req.query.status,
          query: req.query.q || req.query.query,
          categoryId: req.query.category_id,
          sortBy: req.query.sort_by,
          sortDir: req.query.sort_dir,
          limit,
          offset,
          startDate: req.query.start_date,
          endDate: req.query.end_date,
        }),
        repo.shopSummaries({ shopIds: allowed }),
        repo.listCategories({ shopIds: allowed, limit: 50 }),
      ]);
      const summaryByShop = new Map(summaries.map(row => [Number(row.shopId), row]));
      // ★ 这个应用每家店连上没有 ——
      //   页面要能说清「为什么这家店一个商品都没有」。
      const appByShop = new Map();
      for (const shop of filtered) {
        let status = null;
        if (appOAuthService) {
          try {
            status = await appOAuthService.status({ role: 'PRODUCT', shopId: shop.shopId });
          } catch (error) {
            status = {
              role: 'PRODUCT',
              shopId: shop.shopId,
              credentialConfigured: false,
              tokenPresent: false,
              error: String((error && error.message) || error).slice(0, 200),
            };
          }
        }
        appByShop.set(Number(shop.shopId), status);
      }
      const emptySummary = {
        itemCount: 0, normalItemCount: 0, skuCount: 0,
        stockTotal: 0, outOfStockSkuCount: 0, lastSyncedAt: null,
      };
      const shopRows = filtered.map(shop => ({
        shopId: shop.shopId,
        displayName: shop.displayName,
        countryCode: shop.countryCode,
        countryName: countryName(shop.countryCode, shop.countryName),
        brandCode: shop.brandCode,
        brandName: shop.brandName,
        currency: shop.currency || null,
        summary: summaryByShop.get(Number(shop.shopId)) || emptySummary,
        productApp: appByShop.get(Number(shop.shopId)) || null,
      }));
      const totals = shopRows.reduce((acc, row) => {
        acc.itemCount += row.summary.itemCount || 0;
        acc.normalItemCount += row.summary.normalItemCount || 0;
        acc.skuCount += row.summary.skuCount || 0;
        // ★ 库存是「不知道」还是「真的是 0」——
        //   平台没报库存的店不算 0，它的数要单独记着，
        //   一家都没报的时候整体也报「不知道」，不报 0。
        if (row.summary.stockTotal === null || row.summary.stockTotal === undefined) {
          acc.stockUnknown += 1;
        } else {
          acc.stockTotal += row.summary.stockTotal;
        }
        if (row.summary.outOfStockSkuCount === null || row.summary.outOfStockSkuCount === undefined) {
          acc.outOfStockUnknown += 1;
        } else {
          acc.outOfStockSkuCount += row.summary.outOfStockSkuCount;
        }
        return acc;
      }, {
        itemCount: 0, normalItemCount: 0, skuCount: 0,
        stockTotal: 0, outOfStockSkuCount: 0, stockUnknown: 0, outOfStockUnknown: 0,
      });
      if (totals.stockUnknown === shopRows.length && shopRows.length) totals.stockTotal = null;
      if (totals.outOfStockUnknown === shopRows.length && shopRows.length) totals.outOfStockSkuCount = null;
      const authorizedShopCount = shopRows.filter(row =>
        row.productApp && row.productApp.tokenPresent && !row.productApp.tokenRefreshError).length;
      res.json({
        shops: shopRows,
        items: items.rows,
        categories,
        total: items.total,
        limit,
        offset,
        summary: {
          ...totals,
          shopCount: shopRows.length,
          authorizedShopCount,
          credentialConfigured: shopRows.some(row => row.productApp && row.productApp.credentialConfigured),
        },
      });
    } catch (error) { next(error); }
  });

  /**
   * 商品清单导出（CSV 数据源）：返回当前筛选下的【全量】商品，交给前端拼 CSV。
   * ★ 权限口径与 /product-management 完全一致 —— 只给可见店铺，越权的店不掺进来。
   * ★ 上限保护：最多 5000 行，超出时截断并回传 truncated=true，避免一次拉爆内存。
   *   前端拿到后自己在浏览器里生成 CSV（和站内其它页 exportCsv 一个套路）。
   */
  router.get('/product-management/export', async (req, res, next) => {
    try {
      const EXPORT_CAP = 5000;
      const shops = await queryRepository.listShops({ activeOnly: false });
      const filtered = shops.filter(row => {
        if (req.query.country && row.countryCode !== req.query.country) return false;
        if (req.query.brand && row.brandCode !== req.query.brand) return false;
        if (req.query.shop_id && Number(row.shopId) !== Number(req.query.shop_id)) return false;
        return true;
      });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(filtered.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = filtered.filter(row => visible.has(row.shopId)).map(row => row.shopId);
      const repo = productManagementRepository
        || (db ? new ProductManagementRepository({ pool: db }) : null);
      if (!repo) throw scopeError('PRODUCT_MANAGEMENT_UNAVAILABLE', 'Product management registry is unavailable', 503);
      const shopCurrency = new Map(shops.map(row => [Number(row.shopId), row.currency || '']));
      const { rows } = await repo.listItems({
        shopIds: allowed,
        status: req.query.status,
        query: req.query.q || req.query.query,
        categoryId: req.query.category_id,
        sortBy: req.query.sort_by,
        sortDir: req.query.sort_dir,
        limit: EXPORT_CAP,
        offset: 0,
        maxLimit: EXPORT_CAP,
        startDate: req.query.start_date,
        endDate: req.query.end_date,
      });
      const total = await repo.listItems({
        shopIds: allowed,
        status: req.query.status,
        query: req.query.q || req.query.query,
        categoryId: req.query.category_id,
        limit: 1, offset: 0,
      });
      res.json({
        rows: rows.map(row => ({ ...row, currency: shopCurrency.get(Number(row.shopId)) || '' })),
        total: Number((total && total.total) || rows.length),
        truncated: rows.length >= EXPORT_CAP,
        exportedAt: new Date().toISOString(),
      });
    } catch (error) { next(error); }
  });

  /**
   * 产品管理「折扣活动」页签：按商品反查 ERP 同步的折扣活动。
   * ★ 与商品列表同一套店铺可见性与筛选口径；只查已入库数据，不调平台接口。
   */
  router.get('/product-management/discounts', async (req, res, next) => {
    try {
      const shops = await queryRepository.listShops({ activeOnly: false });
      const filtered = shops.filter(row => {
        if (req.query.country && row.countryCode !== req.query.country) return false;
        if (req.query.brand && row.brandCode !== req.query.brand) return false;
        if (req.query.shop_id && Number(row.shopId) !== Number(req.query.shop_id)) return false;
        return true;
      });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(filtered.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = filtered.filter(row => visible.has(row.shopId)).map(row => row.shopId);
      const repo = productManagementRepository
        || (db ? new ProductManagementRepository({ pool: db }) : null);
      if (!repo) throw scopeError('PRODUCT_MANAGEMENT_UNAVAILABLE', 'Product management registry is unavailable', 503);
      const limit = Math.min(Number(req.query.limit) || 20, 100);
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const data = await repo.listDiscountedItems({
        shopIds: allowed,
        status: req.query.status,
        query: req.query.q || req.query.query,
        categoryId: req.query.category_id,
        discountState: req.query.discount_state,
        limit,
        offset,
        maxLimit: 5000,
        startDate: req.query.start_date,
        endDate: req.query.end_date,
      });
      res.json({
        ...data,
        limit,
        offset,
        generatedAt: new Date().toISOString(),
        shops: filtered.map(row => ({
          shopId: row.shopId,
          displayName: row.displayName,
          countryCode: row.countryCode,
          countryName: countryName(row.countryCode, row.countryName),
          currency: row.currency || null,
        })),
        discountState: ['ongoing', 'upcoming', 'expired'].includes(String(req.query.discount_state || ''))
          ? String(req.query.discount_state) : 'all',
      });
    } catch (error) { next(error); }
  });

  /**
   * 商品风险清单（诊断数据源）：只返回基于已入库数据的事实，不给结论、不调平台。
   * ★ 权限口径同列表；阈值可用查询参数覆盖，且后端做上下限钳制，防滥用。
   */
  router.get('/product-management/risks', async (req, res, next) => {
    try {
      const shops = await queryRepository.listShops({ activeOnly: false });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(shops.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = shops.filter(row => visible.has(row.shopId)).map(row => row.shopId);
      const repo = productManagementRepository
        || (db ? new ProductManagementRepository({ pool: db }) : null);
      if (!repo) throw scopeError('PRODUCT_MANAGEMENT_UNAVAILABLE', 'Product management registry is unavailable', 503);
      const items = await repo.listRiskItems({
        shopIds: allowed,
        staleDays: req.query.stale_days,
        priceRatio: req.query.price_ratio,
        limit: 200,
      });
      res.json({
        items,
        total: items.length,
        thresholds: {
          staleDays: Math.max(1, Math.min(Number(req.query.stale_days) || 7, 365)),
          priceRatio: Math.max(1, Math.min(Number(req.query.price_ratio) || 5, 1000)),
        },
        generatedAt: new Date().toISOString(),
      });
    } catch (error) { next(error); }
  });

  /**
   * 商品详情：一只商品的完整档案（图片/视频/描述/属性/规格价格与库存）。
   * ★ 只读已入库的数据，权限口径与商品列表一致：
   *   只能看自己可见店铺里的商品，越权当「不存在」处理（不泄露别家商品）。
   */
  router.get('/product-management/item-detail', async (req, res, next) => {
    try {
      const shopId = Number(req.query.shop_id);
      const itemId = Number(req.query.item_id);
      if (!Number.isSafeInteger(shopId) || shopId <= 0 || !Number.isSafeInteger(itemId) || itemId <= 0) {
        throw scopeError('INVALID_ITEM_REF', 'shop_id 与 item_id 必须是正整数', 400);
      }
      const shops = await queryRepository.listShops({ activeOnly: false });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(shops.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = shops.filter(row => visible.has(row.shopId)).map(row => row.shopId);
      const repo = productManagementRepository
        || (db ? new ProductManagementRepository({ pool: db }) : null);
      if (!repo) throw scopeError('PRODUCT_MANAGEMENT_UNAVAILABLE', 'Product management registry is unavailable', 503);
      const item = await repo.getItemDetail({ shopIds: allowed, shopId, itemId });
      if (!item) throw scopeError('ITEM_NOT_FOUND', '商品不存在或当前账号无权查看', 404);
      const shop = shops.find(row => Number(row.shopId) === shopId) || null;
      res.json({
        item,
        shop: shop ? {
          shopId: shop.shopId,
          displayName: shop.displayName,
          countryCode: shop.countryCode,
          currency: shop.currency || null,
        } : null,
      });
    } catch (error) { next(error); }
  });

  /** 商品详情 · 评论分页：只读已入库评论，权限口径与 /product-management/item-detail 一致。 */
  router.get('/product-management/item-comments', async (req, res, next) => {
    try {
      const shopId = Number(req.query.shop_id);
      const itemId = Number(req.query.item_id);
      if (!Number.isSafeInteger(shopId) || shopId <= 0 || !Number.isSafeInteger(itemId) || itemId <= 0) {
        throw scopeError('INVALID_ITEM_REF', 'shop_id 与 item_id 必须是正整数', 400);
      }
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      const pageSize = Math.max(1, Math.min(50, Math.floor(Number(req.query.page_size) || 10)));
      const shops = await queryRepository.listShops({ activeOnly: false });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(shops.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = shops.filter(row => visible.has(row.shopId)).map(row => row.shopId);
      if (!allowed.includes(shopId)) {
        throw scopeError('ITEM_NOT_FOUND', '商品不存在或当前账号无权查看', 404);
      }
      const repo = productManagementRepository
        || (db ? new ProductManagementRepository({ pool: db }) : null);
      if (!repo) throw scopeError('PRODUCT_MANAGEMENT_UNAVAILABLE', 'Product management registry is unavailable', 503);
      const result = await repo.itemCommentsPage(shopId, itemId, { page, pageSize });
      res.json({
        comments: result.rows,
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
      });
    } catch (error) { next(error); }
  });

  /** 订单页「退货退款」：只读明细，日期按申请时间与各店本地时区过滤。 */
  router.get('/order-returns', async (req, res, next) => {
    try {
      if (!returnRepository || typeof returnRepository.listDetailsPage !== 'function') {
        throw scopeError('ORDER_RETURNS_UNAVAILABLE', 'Return repository is unavailable', 503);
      }
      const startDate = req.query.start_date ? String(req.query.start_date) : null;
      const endDate = req.query.end_date ? String(req.query.end_date) : null;
      const validDate = value => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value);
      if (!validDate(startDate) || !validDate(endDate)) {
        throw scopeError('INVALID_RETURN_DATE', 'start_date/end_date must be valid YYYY-MM-DD dates', 400);
      }
      if (startDate && endDate && startDate > endDate) throw scopeError('INVALID_RETURN_DATE_RANGE', 'start_date must not exceed end_date', 400);
      const shops = await queryRepository.listShops({ activeOnly: false });
      const filtered = shops.filter(row => {
        if (req.query.country && row.countryCode !== req.query.country) return false;
        if (req.query.brand && row.brandCode !== req.query.brand) return false;
        if (req.query.shop_id && Number(row.shopId) !== Number(req.query.shop_id)) return false;
        return true;
      });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(filtered.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = filtered.filter(row => visible.has(row.shopId));
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      const pageSize = Math.max(1, Math.min(100, Math.floor(Number(req.query.page_size) || 20)));
      const dateRanges = startDate && endDate ? allowed.map(shop => {
        const range = localDateRangeEpoch(startDate, endDate, effectiveShopTimezone(shop));
        return { shopId: shop.shopId, start: range.timeFrom, end: range.timeTo };
      }) : [];
      const search = String(req.query.search || '').trim().slice(0, 100);
      const status = String(req.query.status || '').trim();
      const result = await returnRepository.listDetailsPage({
        shopIds: allowed.map(row => row.shopId),
        dateRanges, search, status, limit: pageSize, offset: (page - 1) * pageSize,
      });
      const shopById = new Map(allowed.map(row => [row.shopId, row]));
      const rateMap = await rateMapForOrders();
      const fxMissing = new Set();
      const returns = result.rows.map(row => {
        const currency = row.currency || resolveShopCurrency(shopById.get(Number(row.shopId))) || null;
        return { ...row, currency, refundCny: convertToCny(row.refundAmount, currency, rateMap, fxMissing) };
      });
      res.json({
        shops: allowed,
        returns,
        fx: { missingCurrencies: [...fxMissing] },
        pagination: { page, pageSize, total: result.total, totalPages: Math.max(1, Math.ceil(result.total / pageSize)) },
        filters: { startDate, endDate, search, status },
      });
    } catch (error) { next(error); }
  });

  /**
   * ── ERP 数据页 ───────────────────────────────────────────────
   *
   * ★ 这页回答两件事：ERP 这一类应用能拿到什么、我们实际拿到了多少。
   *   概览与明细分两个接口：
   *   · GET /erp-capability            —— 能力清单、各店现状、汇总数字（全走 SQL 聚合，不搬明细行）
   *   · GET /erp-capability/details    —— 四张明细表按需分页（退货 / 券 / 折扣 / 事件），
   *                                       支持日期区间、店铺、关键词、排序
   *   · GET /erp-capability/items      —— 单张券 / 单个折扣活动的完整适用商品（点开时再取）
   *
   * ★ 以前四张明细表整表塞进 /erp-capability（明细 500 条、券 2000 条、事件不限量 5000+），
   *   合计还是从被截断的明细里加出来的 —— 单量是全量、金额只加了前 500 条。
   *   现在：合计走全量聚合，明细单独分页，两者口径各自说清。
   */

  /** 日期 / 店铺参数 —— 概览与明细共用同一套解析与报错。 */
  function parseErpScope(req) {
    const rawStart = req.query.start_date;
    const rawEnd = req.query.end_date;
    const startDate = erpDateOnly(rawStart);
    const endDate = erpDateOnly(rawEnd);
    if ((rawStart && !startDate) || (rawEnd && !endDate)) {
      throw erpBadRequest('ERP_DATE_INVALID', 'start_date / end_date must be YYYY-MM-DD');
    }
    if (startDate && endDate && startDate > endDate) {
      throw erpBadRequest('ERP_DATE_RANGE_INVALID', 'start_date must not be after end_date');
    }
    let shopId = null;
    const rawShop = req.query.shop_id;
    if (rawShop !== undefined && rawShop !== null && String(rawShop).trim() !== '') {
      shopId = Number(rawShop);
      if (!Number.isFinite(shopId) || shopId <= 0 || Math.floor(shopId) !== shopId) {
        throw erpBadRequest('ERP_SHOP_INVALID', 'shop_id must be a positive integer');
      }
    }
    return { startDate, endDate, shopId };
  }

  /** 国家 / 品牌 / 店铺筛选 + 可见性隔离（与其它页同一套口径）。 */
  async function erpScopedShops(req, { shopId = null } = {}) {
    const shops = await queryRepository.listShops({ activeOnly: false });
    const filtered = shops.filter(row => {
      if (req.query.country && row.countryCode !== req.query.country) return false;
      if (req.query.brand && row.brandCode !== req.query.brand) return false;
      if (shopId !== null && Number(row.shopId) !== shopId) return false;
      return true;
    });
    const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
      ? new Set(filtered.map(row => row.shopId))
      : new Set(req.auth.shopIds);
    return {
      filtered,
      allowed: filtered.filter(row => visible.has(row.shopId)).map(row => row.shopId),
    };
  }

  /**
   * 绩效事件汇总（按店铺 × 类型）—— 优先走 SQL 聚合；
   * 仓储没有 summariseEvents 时退回 listEvents 全量取回后在内存里聚合（兼容旧仓储替身）。
   */
  async function erpEventSummary(allowed, filters = {}) {
    if (!shopHealthRepository) return [];
    if (typeof shopHealthRepository.summariseEvents === 'function') {
      return shopHealthRepository.summariseEvents({ shopIds: allowed, ...filters });
    }
    if (typeof shopHealthRepository.listEvents !== 'function') return [];
    const events = await shopHealthRepository.listEvents({ shopIds: allowed, limit: null });
    const byShopKind = new Map();
    for (const event of events || []) {
      const shopId = Number(event.shopId);
      if (filters.shopId && shopId !== Number(filters.shopId)) continue;
      const date = dateOnly(event.eventDate);
      if (filters.startDate && date && date < filters.startDate) continue;
      if (filters.endDate && date && date > filters.endDate) continue;
      const key = `${shopId}|${event.kind}`;
      const entry = byShopKind.get(key) || { shopId, kind: event.kind, count: 0, lastDate: null };
      entry.count += 1;
      if (date && (!entry.lastDate || date > entry.lastDate)) entry.lastDate = date;
      byShopKind.set(key, entry);
    }
    return [...byShopKind.values()];
  }

  /**
   * What the ERP application can give us, and how much of it we have.
   *
   * ★ 「拿到了多少」是累计口径（库里总共同步到多少）；
   *   「这段日期里多少」是筛选口径（顶部日期区间 / 店铺作用在汇总与明细上）。
   *   两套数分开算，不能拿筛选后的合计去回答「同步覆盖了多少」。
   */
  /**
   * 能力边界与 API 权限管理的权威目录（静态，不读令牌）。
   * 店铺维度的实时授权状态由前端与 /app/status-all 的合成结果给出，
   * 这样目录与授权状态不会在缓存里各说各话。
   */
  router.get('/capability-packages', async (req, res, next) => {
    try {
      res.json({
        packages: buildCapabilityPackages(),
        risks: buildCapabilityRisks(),
        categoryScopes: allCategoryScopes(),
      });
    } catch (error) { next(error); }
  });

  router.get('/erp-capability', async (req, res, next) => {
    try {
      if (!shopBiRepository) throw scopeError('ERP_CAPABILITY_UNAVAILABLE', 'Shop business information registry is unavailable', 503);
      const scope = parseErpScope(req);
      const { filtered, allowed } = await erpScopedShops(req, { shopId: scope.shopId });

      // ★ 日期区间只作用于「这一段里的合计」与四张明细表；
      //   能力覆盖（已拿到多少）仍是累计口径。
      const range = { shopId: scope.shopId, startDate: scope.startDate, endDate: scope.endDate };
      const promotionReadable = db && typeof db.query === 'function';
      const canSummariseReturns = returnRepository && typeof returnRepository.summariseByCurrency === 'function';
      const emptyVoucherSummary = { total: 0, used: 0, byState: { ongoing: 0, upcoming: 0, ended: 0 }, byShop: new Map(), shops: 0, lastSyncedAt: null };
      const emptyDiscountSummary = { total: 0, byStatus: { ongoing: 0, expired: 0, upcoming: 0 }, byShop: new Map(), shops: 0, lastSyncedAt: null };

      const [
        biLatest, biCoverage, healthReadings, returnSummary, returnByCurrency,
        voucherKpi, voucherCoverage, discountKpi, discountCoverage,
        eventKpiRows, eventCoverageRows, rateMap,
      ] = await Promise.all([
        shopBiRepository.listLatest({ shopIds: allowed }),
        shopBiRepository.coverage({ shopIds: allowed }),
        shopHealthRepository ? shopHealthRepository.listWithShops({ shopIds: allowed }) : [],
        returnRepository && typeof returnRepository.summarise === 'function'
          ? returnRepository.summarise({ shopIds: allowed }) : [],
        canSummariseReturns ? returnRepository.summariseByCurrency({ shopIds: allowed, ...range }) : [],
        promotionReadable ? summariseVouchersForErp(db, { shopIds: allowed, ...range }) : emptyVoucherSummary,
        promotionReadable ? summariseVouchersForErp(db, { shopIds: allowed }) : emptyVoucherSummary,
        promotionReadable ? summariseDiscountsForErp(db, { shopIds: allowed, ...range }) : emptyDiscountSummary,
        promotionReadable ? summariseDiscountsForErp(db, { shopIds: allowed }) : emptyDiscountSummary,
        erpEventSummary(allowed, range),
        erpEventSummary(allowed),
        rateMapForOrders(),
      ]);

      const biByShop = new Map(biLatest.map(row => [row.shopId, row]));
      const coverageByShop = new Map(biCoverage.map(row => [row.shopId, row]));
      const healthByShop = new Map(healthReadings.map(row => [row.shopId, row]));
      const returnSummaryByShop = new Map(returnSummary.map(row => [Number(row.shopId), row]));
      const shopById = new Map(filtered.map(row => [Number(row.shopId), row]));

      // ── 退货合计（全量口径，不再从被截断的明细里加） ──────────────
      // 仓储没有 summariseByCurrency（旧替身）时：无日期筛选可退回按店铺汇总（币种由店铺档案补）。
      const returnGroups = canSummariseReturns
        ? returnByCurrency
        : (scope.startDate || scope.endDate || scope.shopId
          ? []
          : returnSummary.map(row => ({
            shopId: row.shopId, currency: null, returnCount: row.returnCount, refundTotal: row.refundTotal,
          })));
      const fxMissing = new Set();
      const refundCnyByShop = new Map();
      const returnCountByShop = new Map();
      let refundCnyTotal = 0;
      let refundConverted = 0;
      let returnCountInRange = 0;
      for (const group of returnGroups) {
        const count = Number(group.returnCount) || 0;
        const shopId = Number(group.shopId);
        returnCountInRange += count;
        returnCountByShop.set(shopId, (returnCountByShop.get(shopId) || 0) + count);
        const currency = group.currency || resolveShopCurrency(shopById.get(shopId)) || null;
        const cny = convertToCny(group.refundTotal, currency, rateMap, fxMissing);
        if (cny === null || cny === undefined) continue;
        refundCnyTotal += Number(cny) || 0;
        refundConverted += 1;
        const entry = refundCnyByShop.get(shopId) || { total: 0, converted: 0 };
        entry.total += Number(cny) || 0;
        entry.converted += 1;
        refundCnyByShop.set(shopId, entry);
      }
      const returnRefundCnyTotal = refundConverted ? refundCnyTotal : null;

      // ── 事件：每店条数（筛选后）与按类型覆盖（累计） ──────────────
      const eventByShop = new Map();
      for (const row of eventKpiRows) {
        eventByShop.set(row.shopId, (eventByShop.get(row.shopId) || 0) + row.count);
      }
      const eventCountTotal = [...eventByShop.values()].reduce((sum, value) => sum + value, 0);
      const eventByKind = new Map();
      for (const row of eventCoverageRows) {
        const entry = eventByKind.get(row.kind) || { count: 0, shops: new Set(), lastDate: null };
        entry.count += row.count;
        entry.shops.add(row.shopId);
        const date = dateOnly(row.lastDate);
        if (date && (!entry.lastDate || date > entry.lastDate)) entry.lastDate = date;
        eventByKind.set(row.kind, entry);
      }

      // ★ 能力清单：每一项都是 Shopee 的一个端点。
      const capabilities = [
        {
          key: 'shop-traffic',
          name: '店铺营业额·访客·转化率',
          endpoint: '/api/v2/business_insights/get_marketing_overview',
          source: 'shopee_shop_bi_daily',
          fields: ['营业额', '订单数', '销量', '商品点击', '商品浏览', '访客数', '商品转化率', '下单转化率',
            '优惠券销售额', '用券买家数', '用券率', '券折扣率', '券成本'],
        },
        {
          key: 'account-health',
          name: '店铺评分与履约质量',
          endpoint: '/api/v2/account_health/get_shop_performance',
          source: 'shopee_shop_health_daily',
          fields: ['店铺评分', '客服满意率', '回复率', '迟发率', '未履约率', '备货时长', '取消率',
            '退货退款率', '预订单违规率', '预订单违规金额', '严重商品违规', '其他商品违规', '违禁商品',
            '假货与侵权', '垃圾商品', '履约失败', '商品下架', '客服失败'],
        },
        {
          key: 'returns',
          name: '退货退款明细',
          endpoint: '/api/v2/returns/get_return_list',
          source: 'shopee_returns',
          fields: ['退货单号', '订单号', '状态', '原因', '原因说明', '币种', '退款金额', '申请时间', '更新时间',
            '退货商品编号', '规格', '数量', '商品单价', '商品退款金额', '退货物流单号'],
        },
        {
          key: 'vouchers',
          name: '优惠券',
          endpoint: '/api/v2/voucher/get_voucher_list',
          source: 'shopee_vouchers',
          fields: ['优惠券编号', '券码', '券名', '券类型', '奖励类型', '面额 / 折扣', '最低消费', '折扣上限',
            '发放量', '已使用量', '生效时间', '失效时间', '适用商品'],
        },
        {
          key: 'discounts',
          name: '折扣活动',
          endpoint: '/api/v2/discount/get_discount_list',
          source: 'shopee_discounts',
          fields: ['折扣活动编号', '活动名', '状态', '开始时间', '结束时间', '适用商品数', '适用规格数',
            '原价', '促销价', '促销库存'],
        },
        {
          key: 'penalty',
          name: '罚分记录',
          endpoint: '/api/v2/account_health/get_penalty_point_history',
          source: 'shopee_shop_health_events',
          eventKind: 'penalty_point',
          fields: ['扣分项', '原因码', '严重程度', '发生日期'],
        },
        {
          key: 'punishment',
          name: '处罚记录',
          endpoint: '/api/v2/account_health/get_punishment_history',
          source: 'shopee_shop_health_events',
          eventKind: 'punishment',
          fields: ['处罚项', '原因码', '严重程度', '发生日期'],
        },
        {
          key: 'listings-with-issues',
          name: '有问题的商品',
          endpoint: '/api/v2/account_health/get_listings_with_issues',
          source: 'shopee_shop_health_events',
          eventKind: 'listing_issue',
          fields: ['商品编号', '标题', '问题类型', '严重程度', '发生日期'],
        },
        {
          key: 'late-orders',
          name: '迟发订单',
          endpoint: '/api/v2/account_health/get_late_orders',
          source: 'shopee_shop_health_events',
          eventKind: 'late_order',
          fields: ['订单号', '原因码', '严重程度', '发生日期'],
        },
        {
          key: 'metric-source',
          name: '指标来源明细',
          endpoint: '/api/v2/account_health/get_metric_source_detail',
          source: 'shopee_shop_health_events',
          eventKind: 'metric_source',
          fields: ['指标名', '原因码', '订单明细'],
        },
        {
          key: 'product-traffic',
          name: '商品流量明细',
          endpoint: '/api/v2/business_insights/get_marketing_overview',
          source: 'shopee_product_traffic_daily',
          fields: ['商品编号', '曝光', '点击', '访客', '加购', '下单'],
        },
      ];

      // ★ 每项能力：它归哪个应用、拿得到多少、实际拿到了多少（累计口径）。
      //   coverageLabel 由后端按统一格式拼好 —— 以前「天」在两类能力里含义不一样
      //   （一类是各店天数相加，一类是去重日期数），同一列两种意思。
      const withCoverage = capabilities.map(capability => {
        const application = capabilityApplication(capability.key);
        const endpoint = endpointForCapability(capability.key);
        const base = {
          ...capability,
          application,
          applicationCategory: appCategoryForRole(application) || null,
        };
        const withLabel = coverage => ({
          ...base,
          ...coverage,
          coverageLabel: `${formatErpCount(coverage.shopsWithData)} 家 · ${formatErpCount(coverage.totalDays)} ${coverage.unit}`,
        });
        if (capability.key === 'shop-traffic') {
          const days = biCoverage.reduce((sum, row) => sum + (Number(row.days) || 0), 0);
          const dates = biCoverage.map(row => dateOnly(row.lastDate)).filter(Boolean).sort();
          return withLabel({
            shopsWithData: biCoverage.length,
            totalDays: days,
            unit: '店铺·天',
            lastDate: dates.length ? dates[dates.length - 1] : null,
          });
        }
        if (capability.key === 'account-health') {
          const dates = healthReadings.map(row => dateOnly(row.eventDate)).filter(Boolean).sort();
          return withLabel({
            shopsWithData: new Set(healthReadings.map(row => row.shopId)).size,
            totalDays: new Set(healthReadings.map(row => dateOnly(row.eventDate)).filter(Boolean)).size,
            unit: '天',
            lastDate: dates.length ? dates[dates.length - 1] : null,
          });
        }
        if (capability.key === 'returns') {
          const latest = returnSummary.reduce((max, row) => (row.lastCreate && row.lastCreate > max ? row.lastCreate : max), 0);
          return withLabel({
            shopsWithData: returnSummary.length,
            totalDays: returnSummary.reduce((sum, row) => sum + (Number(row.returnCount) || 0), 0),
            unit: '单',
            lastDate: latest ? new Date(latest * 1000).toISOString().slice(0, 10) : null,
          });
        }
        if (capability.key === 'vouchers') {
          return withLabel({
            shopsWithData: voucherCoverage.shops || 0,
            totalDays: voucherCoverage.total || 0,
            unit: '张',
            lastDate: voucherCoverage.lastSyncedAt
              ? new Date(voucherCoverage.lastSyncedAt).toISOString().slice(0, 10) : null,
          });
        }
        if (capability.key === 'discounts') {
          return withLabel({
            shopsWithData: discountCoverage.shops || 0,
            totalDays: discountCoverage.total || 0,
            unit: '个',
            lastDate: discountCoverage.lastSyncedAt
              ? new Date(discountCoverage.lastSyncedAt).toISOString().slice(0, 10) : null,
          });
        }
        if (capability.source === 'shopee_shop_health_events') {
          const entry = eventByKind.get(capability.eventKind);
          return withLabel({
            shopsWithData: entry ? entry.shops.size : 0,
            totalDays: entry ? entry.count : 0,
            unit: '条',
            lastDate: entry ? entry.lastDate : null,
          });
        }
        return withLabel({ shopsWithData: 0, totalDays: 0, unit: '条', lastDate: null });
      });

      // ★ 每家店接了哪些应用 —— 一次批量问清（一个角色一条 SQL）。
      //   ★ 不再逐店逐个 await（10 家店 × 7 个角色 = 70 次串行查询）。
      const APPLICATION_ROLES = [
        'ERP', 'MARKETING', 'STORE_OPS_BRAIN', 'ADS', 'BRAND_PORTAL', 'VIDEO', 'ONLINE',
      ];
      const applicationCatalogue = {};
      for (const [backend, application] of Object.entries(BACKEND_APPLICATIONS)) {
        applicationCatalogue[backend] = {
          backend,
          name: application.backendName,
          category: application.appCategory,
          livePartnerId: application.livePartnerId,
          testPartnerId: application.testPartnerId,
        };
      }
      const batchStates = new Map();
      await Promise.all(APPLICATION_ROLES.map(async role => {
        if (shopeeTokenRepository && typeof shopeeTokenRepository.states === 'function') {
          try {
            const result = await shopeeTokenRepository.states({ appRole: role, shopIds: allowed });
            if (result instanceof Map) {
              batchStates.set(role, result);
              return;
            }
          } catch (error) {
            // 批量查询失败退回逐店查询 —— 不因为一处优化让整页报错。
          }
        }
        batchStates.set(role, null);
      }));
      const applicationStates = new Map();
      await Promise.all(filtered.map(async row => {
        const states = {};
        for (const role of APPLICATION_ROLES) {
          const batch = batchStates.get(role);
          if (batch) {
            const found = batch.get(Number(row.shopId));
            states[role] = found && found.authorizationState ? found.authorizationState : (found ? 'authorized' : 'none');
            continue;
          }
          if (!shopeeTokenRepository || typeof shopeeTokenRepository.state !== 'function') {
            states[role] = 'unknown';
            continue;
          }
          const token = await shopeeTokenRepository.state({ appRole: role, shopId: row.shopId });
          states[role] = token.authorizationState || (token.state === 'none' ? 'none' : 'authorized');
        }
        applicationStates.set(row.shopId, states);
      }));
      const erpStates = new Map([...applicationStates].map(([shopId, states]) => [shopId, states.ERP]));

      // ★ 把端点信息挂到每一项上 —— 页面要说得出「这一项要勾哪个接口」。
      for (const capability of withCoverage) {
        capability.endpointInfo = endpointForCapability(capability.key);
      }

      const shopRows = filtered.map(row => {
        const bi = biByShop.get(row.shopId) || null;
        const health = healthByShop.get(row.shopId) || null;
        const coverage = coverageByShop.get(row.shopId) || null;
        const returnsSummary = returnSummaryByShop.get(Number(row.shopId)) || null;
        const vouchers = voucherKpi.byShop.get(Number(row.shopId)) || { count: 0, used: 0 };
        const discounts = discountKpi.byShop.get(Number(row.shopId)) || { count: 0, ongoing: 0 };
        const refundEntry = refundCnyByShop.get(Number(row.shopId));
        const returns = returnsSummary || returnCountByShop.has(Number(row.shopId))
          ? {
            returnCount: returnCountByShop.get(Number(row.shopId)) || 0,
            refundTotalCny: refundEntry && refundEntry.converted ? refundEntry.total : null,
            lastUpdate: returnsSummary ? returnsSummary.lastUpdate : null,
          }
          : null;
        return {
          shopId: row.shopId,
          displayName: row.displayName,
          operatorLabel: row.operatorLabel || row.displayName,
          countryCode: row.countryCode,
          countryName: row.countryName,
          brandCode: row.brandCode,
          brandName: row.brandName,
          currency: row.currency,
          // ★ 店铺时区 —— 页面按它把 unix 秒格式化成「店铺当地日期」。
          timezone: row.timezone || null,
          erpState: erpStates.get(row.shopId) || 'unknown',
          applications: applicationStates.get(row.shopId) || {},
          applicationNames: Object.fromEntries(
            Object.entries(applicationCatalogue).map(([backend, application]) => [
              backend, application.name,
            ]),
          ),
          applicationCategories: Object.fromEntries(
            Object.entries(applicationCatalogue).map(([backend, application]) => [
              backend, application.category,
            ]),
          ),
          bi,
          biDays: coverage ? coverage.days : 0,
          biFirstDate: coverage ? String(coverage.firstDate).slice(0, 10) : null,
          health,
          returns,
          // 每家店的券 / 折扣 / 绩效事件数量（按当前日期区间统计）。
          vouchers: { count: vouchers.count || 0, used: vouchers.used || 0 },
          discounts: { count: discounts.count || 0, ongoing: discounts.ongoing || 0 },
          eventCount: eventByShop.get(Number(row.shopId)) || 0,
        };
      });

      res.json({
        capabilities: withCoverage,
        shops: shopRows,
        applicationLimits: Object.fromEntries(
          [...new Set(withCoverage.map(capability => capability.application).filter(Boolean))]
            .map(application => [application, {
              backendName: backendNameForRole(application),
              category: appCategoryForRole(application) || null,
              cannotGet: limitsForApplication(application),
            }]),
        ),
        applicationCategoryScopes: allCategoryScopes().map(scope => {
          const application = applicationForCategory(scope.category);
          return {
            ...scope,
            application: application || null,
            backendName: application ? backendNameForRole(application) : null,
            usedCapabilities: application
              ? capabilities.filter(item => item.application === application).map(item => item.name)
              : [],
            integrated: Boolean(application),
          };
        }),
        // 库里实际有哪几种事件（累计口径）—— 筛选下拉用。
        eventKinds: Array.from(eventByKind.entries()).map(([kind, entry]) => ({
          kind, count: entry.count, shops: entry.shops.size, lastDate: entry.lastDate,
        })),
        // 四张明细表的全量合计（按当前筛选；明细分页从 /details 取）。
        details: {
          returns: { total: returnCountInRange, refundCny: returnRefundCnyTotal },
          vouchers: {
            total: voucherKpi.total,
            used: voucherKpi.used,
            byState: voucherKpi.byState,
          },
          discounts: {
            total: discountKpi.total,
            byStatus: discountKpi.byStatus,
            ongoing: discountKpi.byStatus.ongoing,
          },
          events: { total: eventCountTotal },
        },
        appliedFilters: {
          startDate: scope.startDate,
          endDate: scope.endDate,
          shopId: scope.shopId,
        },
        totals: {
          shops: shopRows.length,
          shopsWithBi: biLatest.length,
          shopsWithHealth: healthReadings.length,
          returnCount: returnCountInRange,
          returnRefundCny: returnRefundCnyTotal,
          voucherCount: voucherKpi.total,
          voucherUsed: voucherKpi.used,
          discountCount: discountKpi.total,
          discountOngoing: discountKpi.byStatus.ongoing,
          eventCount: eventCountTotal,
          fx: fxMeta(rateMap, fxMissing),
        },
      });
    } catch (error) { next(error); }
  });

  /**
   * ERP 明细表分页接口 —— 四张表共用：section=returns|vouchers|discounts|events。
   *
   * 参数：country / brand / shop_id / start_date / end_date（同上）
   *       q（关键词）、sort / order（列白名单排序）、limit（1–500，默认 20）、offset
   *       vouchers 额外认 state=ongoing|upcoming|ended；discounts 认 status；events 认 kind。
   * 返回：{ section, rows, total, limit, offset, appliedFilters, ... }
   */
  router.get('/erp-capability/details', async (req, res, next) => {
    try {
      const section = String(req.query.section || '').trim();
      if (!['returns', 'vouchers', 'discounts', 'events'].includes(section)) {
        throw erpBadRequest('ERP_DETAIL_SECTION_INVALID', 'section must be returns, vouchers, discounts or events');
      }
      const scope = parseErpScope(req);
      const { filtered, allowed } = await erpScopedShops(req, { shopId: scope.shopId });
      const limit = erpLimit(req.query.limit, 20);
      const offset = erpOffset(req.query.offset);
      const q = req.query.q === undefined || req.query.q === null ? null : String(req.query.q).slice(0, 120);
      const sort = req.query.sort ? String(req.query.sort) : undefined;
      const order = req.query.order ? String(req.query.order) : undefined;
      const base = { shopIds: allowed, shopId: scope.shopId, startDate: scope.startDate, endDate: scope.endDate };
      const appliedFilters = {
        startDate: scope.startDate, endDate: scope.endDate, shopId: scope.shopId, q,
        sort: sort || null, order: order || null, limit, offset,
      };

      if (section === 'returns') {
        if (!returnRepository || typeof returnRepository.listDetails !== 'function') {
          throw scopeError('ERP_CAPABILITY_UNAVAILABLE', 'Return registry is unavailable', 503);
        }
        const [rowsRaw, total, rateMap] = await Promise.all([
          returnRepository.listDetails({ ...base, limit, offset, q, sort, order }),
          typeof returnRepository.countDetails === 'function'
            ? returnRepository.countDetails({ ...base, q })
            : Promise.resolve(null),
          rateMapForOrders(),
        ]);
        const shopById = new Map(filtered.map(row => [Number(row.shopId), row]));
        const fxMissing = new Set();
        const rows = (rowsRaw || []).map(row => {
          const currency = row.currency || resolveShopCurrency(shopById.get(Number(row.shopId))) || null;
          const refundCny = convertToCny(row.refundAmount, currency, rateMap, fxMissing);
          return { ...row, currency, refundCny };
        });
        return res.json({
          section,
          rows,
          total: total === null ? rows.length : total,
          limit,
          offset,
          appliedFilters,
          fx: fxMeta(rateMap, fxMissing),
        });
      }

      if (section === 'vouchers') {
        if (!db || typeof db.query !== 'function') {
          throw scopeError('ERP_CAPABILITY_UNAVAILABLE', 'Promotion detail storage is unavailable', 503);
        }
        const state = req.query.state ? String(req.query.state) : null;
        const [rows, total] = await Promise.all([
          listVouchersForErp(db, { ...base, limit, offset, state, q, sort, order }),
          countVouchersForErp(db, { ...base, state, q }),
        ]);
        return res.json({ section, rows, total, limit, offset, appliedFilters });
      }

      if (section === 'discounts') {
        if (!db || typeof db.query !== 'function') {
          throw scopeError('ERP_CAPABILITY_UNAVAILABLE', 'Promotion detail storage is unavailable', 503);
        }
        const status = req.query.status ? String(req.query.status) : null;
        const [rows, total] = await Promise.all([
          listDiscountsForErp(db, { ...base, limit, offset, status, q, sort, order }),
          countDiscountsForErp(db, { ...base, status, q }),
        ]);
        // ★ 折扣表「示例」列的商品也显示缩略图；适用商品全量清单走 /erp-capability/items。
        await Promise.all(rows.map(row => attachProductMedia(db, row.sample || [], { shopId: row.shopId, fillName: true })));
        return res.json({ section, rows, total, limit, offset, appliedFilters });
      }

      // section === 'events'
      if (!shopHealthRepository || typeof shopHealthRepository.listEventsPage !== 'function') {
        throw scopeError('ERP_CAPABILITY_UNAVAILABLE', 'Shop health registry is unavailable', 503);
      }
      const kind = req.query.kind ? String(req.query.kind) : null;
      const [rowsRaw, total] = await Promise.all([
        shopHealthRepository.listEventsPage({ ...base, limit, offset, kind, q, sort, order }),
        shopHealthRepository.countEvents({ ...base, kind, q }),
      ]);
      const rows = await attachProductMedia(db, rowsRaw, { fillName: true });
      return res.json({ section: 'events', rows, total, limit, offset, appliedFilters });
    } catch (error) { next(error); }
  });

  /**
   * 优惠券 / 折扣活动的完整适用商品清单（点开时再取）。
   *
   * ★ 主接口里每张券 / 每个活动只带「多少个商品」计数与示例；
   *   券明细 1,894 行、折扣明细 6,492 行，一次全塞进去太重。
   *   这里按店铺 + 券/活动编号取完整清单，权限口径与 /erp-capability 一致。
   */
  router.get('/erp-capability/items', async (req, res, next) => {
    try {
      if (!db || typeof db.query !== 'function') {
        throw scopeError('ERP_CAPABILITY_UNAVAILABLE', 'Promotion detail storage is unavailable', 503);
      }
      const kind = String(req.query.kind || '');
      if (kind !== 'voucher' && kind !== 'discount') {
        throw scopeError('ERP_ITEM_KIND_INVALID', 'kind must be voucher or discount', 400);
      }
      const shopId = Number(req.query.shop_id);
      const targetId = String(req.query.id || '').trim();
      if (!Number.isFinite(shopId) || !shopId || !targetId) {
        throw scopeError('ERP_ITEM_TARGET_REQUIRED', 'shop_id and id are required', 400);
      }
      const shops = await queryRepository.listShops({ activeOnly: false });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(shops.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = visible.has(shopId) ? [shopId] : [];
      const items = kind === 'voucher'
        ? await listVoucherItemsForErp(db, { shopIds: allowed, shopId, voucherId: targetId })
        : await listDiscountItemsForErp(db, { shopIds: allowed, shopId, discountId: targetId });
      await attachProductMedia(db, items, { shopId, fillName: true });
      res.json({ kind, shopId, id: targetId, items });
    } catch (error) { next(error); }
  });

  router.get('/shop-health', async (req, res, next) => {
    try {
      // ★ 只取启用的店 —— 停用/已删除的店不能继续出现在健康页里。
      //   健康数据是按历史保留的，单看读数表分不出这家店还在不在用。
      const shops = await queryRepository.listShops({ activeOnly: true });
      const filtered = shops.filter(row => {
        if (req.query.country && row.countryCode !== req.query.country) return false;
        if (req.query.brand && row.brandCode !== req.query.brand) return false;
        if (req.query.shop_id && Number(row.shopId) !== Number(req.query.shop_id)) return false;
        return true;
      });
      // An operator only sees the shops assigned to them. The check that
      // refuses a shop throws, so it cannot be used to narrow a list —
      // the visible set is worked out instead.
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(filtered.map(row => row.shopId))
        : new Set(req.auth.shopIds);
      const allowed = filtered
        .filter(row => visible.has(row.shopId))
        .map(row => row.shopId);
      if (!shopHealthRepository) throw scopeError('SHOP_HEALTH_UNAVAILABLE', 'Shop health registry is unavailable', 503);
      const readings = await shopHealthRepository.listWithShops({ shopIds: allowed });
      // ★ 平台最近一次报的扣分 / 处罚条数（存在快照表里）。
      //   没有这一句，页面上的「违规」列就只能显示 get_shop_performance
      //   里那几个恒为 null 的违规计数 —— 永远是「—」。
      const violationSnapshots = shopHealthRepository
        && typeof shopHealthRepository.latestViolationSnapshots === 'function'
        ? await shopHealthRepository.latestViolationSnapshots(allowed)
        : new Map();

      // ★ 每家店到底接没接 ERP，要去令牌表里问，不能拿「有没有读数」当答案。
      //   「没有读数」可能是三件不同的事：
      //     没授权     —— 那家店压根没接这个应用；
      //     接了没跑   —— 授权是好的，但同步没把它取回来；
      //     跑了没数   —— 平台那边今天没有这个数。
      //   三件事要办的事完全不同，所以要分开说。
      const erpStates = new Map();
      // ★ 一次批量问清（一个角色一条 SQL）—— 不再逐店 await。
      //   批量不可用（旧仓储替身）时退回逐店查询，口径不变。
      let erpStateBatch = null;
      if (shopeeTokenRepository && typeof shopeeTokenRepository.states === 'function') {
        try {
          const batch = await shopeeTokenRepository.states({ appRole: 'ERP', shopIds: allowed });
          if (batch instanceof Map) erpStateBatch = batch;
        } catch (error) {
          erpStateBatch = null;
        }
      }
      if (erpStateBatch) {
        for (const shopId of allowed) {
          const entry = erpStateBatch.get(Number(shopId));
          erpStates.set(shopId, entry && entry.authorizationState ? entry.authorizationState : (entry ? 'authorized' : 'none'));
        }
      } else {
        for (const shopId of allowed) {
          let state = 'unknown';
          if (shopeeTokenRepository && typeof shopeeTokenRepository.state === 'function') {
            const token = await shopeeTokenRepository.state({ appRole: 'ERP', shopId });
            state = token.authorizationState || (token.state === 'none' ? 'none' : 'authorized');
          }
          erpStates.set(shopId, state);
        }
      }

      const rows = readings.map(reading => {
        const measures = evaluateMeasures(reading, reading.targets);
        const standing = overallStatus(measures);
        return {
          shopId: reading.shopId,
          displayName: reading.displayName,
          countryCode: reading.countryCode,
          // ★ 国家名一起给 —— 页面上要按国家分列看，
          //   而 country_code 只有一个代码（ID / MY / TH），
          //   读者要的是「印度尼西亚」这种能一眼认出来的名字。
          countryName: countryName(reading.countryCode),
          brandCode: reading.brandCode,
          brandName: reading.brandName,
          currency: reading.currency,
          eventDate: reading.eventDate,
          status: standing.status,
          breachCount: standing.breachCount,
          measureCount: standing.measureCount,
          violationTotal: violationTotal(reading),
          // ★ 平台自己报的扣分与处罚条数（来自最近一次快照）。
          //   violationTotal 是 get_shop_performance 里那几个违规计数，
          //   实测对所有店都是 null —— 拿它算总数永远算不出来。
          violation: (violationSnapshots && violationSnapshots.get(reading.shopId)) || null,
          fulfillmentFailed: reading.fulfillmentFailed,
          listingFailed: reading.listingFailed,
          customServiceFailed: reading.customServiceFailed,
          measures,
          // 平台本次返回的全部指标：本期、上期、达标线、平台指标 ID。
          allMetrics: reading.allMetrics || [],
        };
      });
      rows.sort((a, b) => {
        const order = { poor: 0, watch: 1, unknown: 2, good: 3 };
        const byStatus = order[a.status] - order[b.status];
        if (byStatus) return byStatus;
        return (a.shopRating ?? 99) - (b.shopRating ?? 99);
      });

      // The shops that have no reading yet. They are not unhealthy — they
      // have not been read. And the reason they have not been read is not
      // always the same, so the reason is carried with them:
      //
      //   'none'      — this shop never authorized ERP. Nothing is broken;
      //                  it simply is not connected.
      //   'expired'   — it authorized ERP and the authorization lapsed.
      //                  That is a real thing to fix.
      //   'valid'     — authorized and current, so the figures are simply
      //                  not there yet. The synchronization is what to look
      //                  at, not the authorization.
      //
      // Before this was asked of the token table, every one of them was
      // called "missing an ERP connection" — which was false for five of
      // the seven shops: they were authorized all along.
      const missing = filtered
        .filter(row => visible.has(row.shopId))
        .filter(row => !rows.some(reading => reading.shopId === row.shopId))
        .map(row => {
          const erpState = erpStates.get(row.shopId) || 'unknown';
          return {
            shopId: row.shopId,
            displayName: row.displayName || row.operatorLabel || `Shop ${row.shopId}`,
            countryCode: row.countryCode,
            brandCode: row.brandCode,
            status: 'unconnected',
            erpState,
            // Why there is no reading, said the way a reader can act on it.
            reason: erpState === 'none'
              ? 'NOT_AUTHORIZED'
              : erpState === 'reauth_required'
                ? 'AUTHORIZATION_LAPSED'
                : erpState === 'authorized'
                  ? 'NOT_SYNCED_YET'
                  : 'UNKNOWN',
          };
        });

      // Every shop the reader may see, in one list, whether or not it has
      // been read yet. The page is about the shops; a shop that has not been
      // read yet is part of the answer, not an omission from it.
      const allShops = [
        ...rows.map(row => ({ ...row, connected: true, erpState: erpStates.get(row.shopId) || 'unknown' })),
        ...missing.map(row => ({
          shopId: row.shopId,
          displayName: row.displayName,
          countryCode: row.countryCode,
          brandCode: row.brandCode,
          eventDate: null,
          status: 'unconnected',
          breachCount: 0,
          measureCount: 0,
          violationTotal: null,
          measures: [],
          connected: false,
          erpState: row.erpState,
          reason: row.reason,
        })),
      ];

      // 明细补全后会翻页采集，页面一次拿到足够多的条目才能呈现完整。
      const events = await shopHealthRepository.listEvents({ shopIds: allowed, limit: null });
      // 明细有没有、是哪几种，摆在页面上 —— 「平台这次没给」和
      // 「我们没抓」不能靠读者点开每一格去猜。
      const detailSummary = [
        'metric_source', 'penalty_point', 'punishment', 'listing_issue', 'late_order',
      ].map(kind => ({
        kind,
        count: events.filter(event => event.kind === kind).length,
      }));

      // ★ 这一页摆着两种来源的数 ——
      //   那八个度量是 ERP 接口同步来的，
      //   商品流量明细是卖家中心导出来的，
      //   两者在同一个抽屉里并排出现。
      //   读者看到「转化率」会以为是实时的，
      //   而导出来的数只到导入那天为止。
      const healthFacts = shopHealthRepository && typeof shopHealthRepository.importFacts === 'function'
        ? await shopHealthRepository.importFacts({ table: 'shopee_shop_health_daily', shopIds: allowed })
        : null;
      const productFacts = shopHealthRepository && typeof shopHealthRepository.importFacts === 'function'
        ? await shopHealthRepository.importFacts({ table: 'shopee_product_traffic_daily', shopIds: allowed })
        : null;
      const healthImported = healthFacts ? biIsImported(healthFacts) : false;
      const productImported = productFacts ? biIsImported(productFacts) : false;

      res.json({
        rows: allShops,
        missing,
        events,
        detailSummary,
        // ★ 每组数是从哪来的 ——
        //   度量是接口同步的，商品明细是导出来的。
        sources: {
          measures: {
            fetch: healthImported ? 'import' : 'api',
            rows: healthFacts ? healthFacts.rowCount : 0,
            firstDataDate: healthFacts && healthFacts.firstDataDate
              ? String(healthFacts.firstDataDate).slice(0, 10) : null,
            lastDataDate: healthFacts && healthFacts.lastDataDate
              ? String(healthFacts.lastDataDate).slice(0, 10) : null,
          },
          productTraffic: {
            fetch: productImported ? 'import' : 'api',
            rows: productFacts ? productFacts.rowCount : 0,
            firstDataDate: productFacts && productFacts.firstDataDate
              ? String(productFacts.firstDataDate).slice(0, 10) : null,
            lastDataDate: productFacts && productFacts.lastDataDate
              ? String(productFacts.lastDataDate).slice(0, 10) : null,
          },
        },
        // How many shops are authorized for ERP, and how many of those have
        // a reading yet. The two numbers together say whether the problem
        // is the authorization or the synchronization.
        erpSummary: {
          authorized: [...erpStates.values()].filter(state => state === 'authorized' || state === 'reauth_required').length,
          lapsed: [...erpStates.values()].filter(state => state === 'reauth_required').length,
          notAuthorized: [...erpStates.values()].filter(state => state === 'none').length,
          withReading: rows.length,
        },
        measures: MEASURES.map(spec => ({
          key: spec.key, label: spec.label, labelEn: spec.labelEn, kind: spec.kind, better: spec.better,
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * What the shop's products drew: the visits, the pages, what went into
   * the basket and what was saved for later.
   *
   * The open platform gives none of this — it is the seller centre's
   * export that carries it — so it is kept where the exports are read
   * into, and asked for here.
   */
  router.get('/product-traffic', async (req, res, next) => {
    try {
      const shopId = req.query.shop_id ? positiveInt(req.query.shop_id, 'shop_id') : null;
      // Several shops may be asked for at once: the funnel reads them
      // together when no shop has been chosen.
      const wanted = String(req.query.shop_ids || '').trim();
      const wantedIds = wanted
        ? wanted.split(',').map(value => Number(value.trim())).filter(Boolean)
        : null;
      const rowKind = req.query.row_kind ? String(req.query.row_kind) : 'PRODUCT';
      const shops = await queryRepository.listShops({ activeOnly: false });
      const visible = !req.auth || !req.auth.enabled || req.auth.role === ROLE_SUPER_ADMIN
        ? new Set(shops.map(row => row.shopId))
        : new Set(req.auth.shopIds || []);
      const allowed = shops
        .filter(row => visible.has(row.shopId)
          && (!shopId || row.shopId === shopId)
          && (!wantedIds || wantedIds.includes(row.shopId)))
        .map(row => row.shopId);
      if (!allowed.length) {
        res.json({ rows: [], totals: null });
        return;
      }
      // The products gathered under the parent they share, when asked for:
      // the same figures, read as families rather than one at a time.
      const byParent = String(req.query.by_parent || '') === '1';
      const rows = byParent
        ? await shopHealthRepository.listProductTrafficByParentSku({
          shopIds: allowed, limit: positiveInt(req.query.limit || 300, 'limit'),
        })
        : await shopHealthRepository.listProductTraffic({
          shopIds: allowed, rowKind, limit: positiveInt(req.query.limit || 300, 'limit'),
        });
      // The totals are the shop's own figures for the period, which is
      // what the figures below are parts of.
      // ★ 这些店接没接 Marketing（Business Insights 归它）——
      //   漏斗的数据取不到时，要能说清是没授权还是这个类别拿不到。
      // ★ 这些数是导进来的吗 ——
      //   平台没有取商品流量的接口，
      //   它只能从卖家中心导出后导入。
      const productFacts = shopHealthRepository && typeof shopHealthRepository.importFacts === 'function'
        ? await shopHealthRepository.importFacts({ table: 'shopee_product_traffic_daily', shopIds: allowed })
        : null;
      const productImported = productFacts ? biIsImported(productFacts) : false;

      const marketingStates = {};
      for (const id of allowed) {
        if (!shopeeTokenRepository || typeof shopeeTokenRepository.state !== 'function') {
          marketingStates[id] = 'unknown';
          continue;
        }
        // ★ 查的是能取店铺流量的那个应用 ——
        //   后台的 Marketing（2041936），系统里叫 STORE_OPS_BRAIN。
        //   MARKETING 用的是 Affiliate 类，拿不到流量。
        const token = await shopeeTokenRepository.state({ appRole: 'STORE_OPS_BRAIN', shopId: id });
        marketingStates[id] = token.state;
      }
      const totals = rows.reduce((sum, row) => ({
        productImpression: sum.productImpression + (row.productImpression || 0),
        productClicks: sum.productClicks + (row.productClicks || 0),
        productVisitors: sum.productVisitors + (row.productVisitors || 0),
        productPageViews: sum.productPageViews + (row.productPageViews || 0),
        bounceVisitors: sum.bounceVisitors + (row.bounceVisitors || 0),
        searchClicks: sum.searchClicks + (row.searchClicks || 0),
        likes: sum.likes + (row.likes || 0),
        addToCartVisitors: sum.addToCartVisitors + (row.addToCartVisitors || 0),
        addToCartUnits: sum.addToCartUnits + (row.addToCartUnits || 0),
      }), {
        productImpression: 0, productClicks: 0, productVisitors: 0, productPageViews: 0,
        bounceVisitors: 0, searchClicks: 0, likes: 0, addToCartVisitors: 0, addToCartUnits: 0,
      });
      const rate = (part, whole) => (whole ? part / whole : null);
      // The products that were put in baskets and not bought: a customer
      // who did that was close to buying, and something stood in the way.
      const dropoffs = findAddToCartDropoffs(rows, {
        minAddToCartVisitors: req.query.min_add_to_cart_visitors
          ? Number(req.query.min_add_to_cart_visitors) : undefined,
        maxBuyerRate: req.query.max_buyer_rate
          ? Number(req.query.max_buyer_rate) : undefined,
      });
      res.json({
        rows,
        totals: {
          ...totals,
          bounceRate: rate(totals.bounceVisitors, totals.productVisitors),
          addToCartRate: rate(totals.addToCartVisitors, totals.productVisitors),
        },
        dropoffs,
        rules: ADD_TO_CART_RULES,
        // ★ 这些店接没接能取自然流量的那个应用 ——
        //   Business Insights 归 Marketing 类，ERP System 类拿不到。
        //   取不到时要能说清是缺授权，还是这个类别本来就没有这一项。
        applications: marketingStates,
        // ★ 这些数是导进来的 ———
        //   平台没有取商品流量的接口，
        //   它只能从卖家中心导出后导入，
        //   所以只到导入那天为止。
        source: {
          fetch: productImported ? 'import' : 'api',
          rows: productFacts ? productFacts.rowCount : 0,
          firstDataDate: productFacts && productFacts.firstDataDate
            ? String(productFacts.firstDataDate).slice(0, 10) : null,
          lastDataDate: productFacts && productFacts.lastDataDate
            ? String(productFacts.lastDataDate).slice(0, 10) : null,
        },
        // ★ 后台的类别名 —— 照后台 App List 写，
        //   读者要能在自己的后台里对上号。
        //   而能取店铺流量的是后台的 Marketing 应用，
        //   系统里叫 STORE_OPS_BRAIN；
        //   MARKETING 用的是 Affiliate 类，拿不到。
        applicationCategory: appCategoryForRole('STORE_OPS_BRAIN'),
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * 系统设置 · 汇率表。
   *
   * ★ 只读当前配置，不抓实时汇率 —— 汇率的口径由财务定，系统不替你猜。
   * ★ 写操作要超管：改了汇率会影响所有人看到的订单金额。
   */
  router.get('/settings/exchange-rates', async (req, res, next) => {
    try {
      if (!db) throw scopeError('DATA_UNAVAILABLE', 'Data registry is unavailable', 503);
      const repo = new ExchangeRateRepository({ pool: db });
      res.json({
        rates: await repo.listRates(),
        currencies: await repo.listCurrencies(),
        basis: '1 人民币 = X 外币；历史订单按当前汇率换算，结果仅供展示。',
      });
    } catch (error) { next(error); }
  });

  router.put('/settings/exchange-rates', express.json({ limit: '16kb' }), async (req, res, next) => {
    try {
      if (req.auth?.enabled && req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: '只有超管可以修改汇率' });
        return;
      }
      if (!db) throw scopeError('DATA_UNAVAILABLE', 'Data registry is unavailable', 503);
      const rows = Array.isArray(req.body && req.body.rates) ? req.body.rates : null;
      if (!rows || !rows.length || rows.length > 40) {
        res.status(400).json({ error: 'INVALID_RATES', message: 'rates 必须是 1–40 条汇率' });
        return;
      }
      const clean = [];
      for (const row of rows) {
        const currency = String((row && row.currency) || '').trim().toUpperCase();
        const rawRate = Number(row && (row.ratePerCny !== undefined ? row.ratePerCny : row.rate_per_cny));
        const ratePerCny = Number.isFinite(rawRate) ? Math.round(rawRate * 100) / 100 : NaN;
        if (!/^[A-Z]{3}$/.test(currency) || currency === 'CNY') {
          res.status(400).json({ error: 'INVALID_CURRENCY', message: '币种必须是 3 位代码；CNY 固定为 1，无需配置' });
          return;
        }
        if (!Number.isFinite(ratePerCny) || !(ratePerCny > 0) || ratePerCny > 1e9) {
          res.status(400).json({ error: 'INVALID_RATE', message: `${currency} 汇率必须是大于 0 的数字，保留 2 位小数（1 人民币 = X ${currency}）` });
          return;
        }
        clean.push({ currency, ratePerCny });
      }
      const repo = new ExchangeRateRepository({ pool: db });
      res.json({ rates: await repo.upsertRates(clean) });
    } catch (error) { next(error); }
  });

  router.delete('/settings/exchange-rates/:currency', async (req, res, next) => {
    try {
      if (req.auth?.enabled && req.auth.role !== ROLE_SUPER_ADMIN) {
        res.status(403).json({ error: 'SUPER_ADMIN_REQUIRED', message: '只有超管可以修改汇率' });
        return;
      }
      if (!db) throw scopeError('DATA_UNAVAILABLE', 'Data registry is unavailable', 503);
      const currency = String(req.params.currency || '').trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) {
        res.status(400).json({ error: 'INVALID_CURRENCY', message: '币种格式不正确' });
        return;
      }
      const repo = new ExchangeRateRepository({ pool: db });
      res.json({ rates: await repo.deleteRate(currency) });
    } catch (error) { next(error); }
  });

  /**
   * 订单的概览。
   *
   * ★ 金额**按币种分开** ——
   *   几家店的货币不同，加在一起的那个数什么都不是。
   * ★ 「有多少笔有金额」也报出来 ——
   *   平台只在明确要求时才给金额，
   *   所以「金额 0」有两种可能：
   *   没有订单，或者有订单但没拿到金额。
   *   这两个不能混成一句话。
   */
  router.get('/orders/summary', async (req, res, next) => {
    try {
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');

      const shops = await queryRepository.listShops({ activeOnly: false });
      const wanted = String(req.query.shop_ids || '').trim();
      let targets;
      if (wanted) {
        const ids = wanted.split(',').map(value => Number(value.trim())).filter(Boolean);
        targets = shops.filter(row => ids.includes(row.shopId));
        if (targets.length !== ids.length) {
          res.status(404).json({ error: 'SHOP_NOT_CONFIGURED', message: '有店铺未配置' });
          return;
        }
      } else if (req.query.shop_id) {
        const shopId = positiveInt(req.query.shop_id, 'shop_id');
        targets = shops.filter(row => row.shopId === shopId);
        if (!targets.length) {
          res.status(404).json({ error: 'SHOP_NOT_CONFIGURED', message: `Shop ${shopId} is not configured` });
          return;
        }
      } else {
        const country = String(req.query.country || '');
        const brand = String(req.query.brand || '');
        targets = shops.filter(row =>
          (!country || row.countryCode === country)
          && (!brand || row.brandCode === brand));
      }
      if (!targets.length) {
        res.status(404).json({ error: 'NO_SHOP_MATCHES', message: '没有符合筛选条件的店铺' });
        return;
      }
      for (const target of targets) assertShopAccess(req, target.shopId);

      const timezone = effectiveShopTimezone(targets[0]);
      const rows = await queryRepository.getOrderSummary({
        shopIds: targets.map(row => row.shopId), startDate, endDate, timezone,
      });

      // 合计
      let orders = 0, cancelled = 0, withAmount = 0, revenue = 0;
      const byStatus = new Map();
      const byCurrency = new Map();
      const byDay = new Map();
      for (const row of rows) {
        const count = Number(row.orders) || 0;
        const amount = Number(row.amount) || 0;
        // ★ 有退货退款记录的订单单独归为「退货退款」状态：
        //   从原状态桶里拆出来（按同一 日期/状态/币种 组内拆分），
        //   这样「按状态」既能看见退货退款，组内合计也不会重复计数。
        const returnCount = Math.min(count, Math.max(0, Number(row.return_orders) || 0));
        const returnAmount = Number(row.return_amount) || 0;
        const baseCount = count - returnCount;
        const baseAmount = amount - returnAmount;
        const isBaseRevenue = baseCount > 0 && REVENUE_ORDER_STATUSES.has(row.order_status);
        const isBaseCancelled = baseCount > 0 && CANCELLED_ORDER_STATUSES.has(row.order_status);
        orders += count;
        if (isBaseCancelled) cancelled += baseCount;
        if (isBaseRevenue) revenue += baseCount;
        withAmount += Number(row.with_amount) || 0;

        // ★ 按「状态 + 币种」分 ——
        //   金额**不能跨币种相加**：
        //   一家店的 IDR 加上另一家店的 MYR，
        //   得到的那个数什么都不是。
        const addStatus = (statusCode, partOrders, partAmount) => {
          if (partOrders <= 0) return;
          const statusKey = `${statusCode}|${row.currency}`;
          const status = byStatus.get(statusKey) || {
            status: statusCode, currency: row.currency, orders: 0, amount: 0,
          };
          status.orders += partOrders;
          status.amount += partAmount;
          byStatus.set(statusKey, status);
        };
        addStatus(row.order_status, baseCount, baseAmount);
        addStatus(RETURN_REFUND_STATUS, returnCount, returnAmount);

        // ★ 营业额只算真的收到了钱的那些 ——
        //   取消掉的、没付的、要退的（含退货退款）都不算。
        const currency = byCurrency.get(row.currency) || { currency: row.currency, amount: 0, orders: 0, paidOrders: 0 };
        currency.orders += count;
        if (isBaseRevenue) {
          currency.amount += baseAmount;
          currency.paidOrders += baseCount;
        }
        byCurrency.set(row.currency, currency);

        // ★ 按天也一样 —— 每行带自己的币种。
        const dayKey = `${row.event_date}|${row.currency}`;
        const day = byDay.get(dayKey) || {
          date: row.event_date, currency: row.currency,
          orders: 0, paidOrders: 0, cancelledOrders: 0, returnOrders: 0, gmv: 0,
        };
        day.orders += count;
        if (isBaseCancelled) day.cancelledOrders += baseCount;
        if (returnCount > 0) day.returnOrders += returnCount;
        // ★ 金额这一列是营业额 —— 只算真的收到了钱的那些。
        if (isBaseRevenue) {
          day.paidOrders += baseCount;
          day.gmv += baseAmount;
        }
        byDay.set(dayKey, day);
      }

      const paidOrders = revenue;
      const payload = {
        shops: targets.map(row => ({
          shopId: row.shopId, displayName: row.displayName,
          countryCode: row.countryCode, brandCode: row.brandCode, timezone: effectiveShopTimezone(row),
        })),
        timezone,
        startDate,
        endDate,
        summary: {
          orders,
          paidOrders,
          cancelledOrders: cancelled,
          cancelRate: orders ? Number(((cancelled / orders) * 100).toFixed(2)) : 0,
          // ★ 有多少笔真的拿到了金额 ——
          //   没有金额的那些不参与金额的合计。
          ordersWithAmount: withAmount,
          ordersWithoutAmount: orders - withAmount,
        },
        // ★ 金额按币种分开 —— 加起来没有意义。
        byCurrency: [...byCurrency.values()].map(row => ({
          currency: row.currency,
          amount: row.amount,
          orders: row.orders,
          paidOrders: row.paidOrders,
          // ★ 一单都没有的时候是「没有」，不是「零」——
          //   页面上会显示成「—」。
          averageOrderValue: row.paidOrders ? Number((row.amount / row.paidOrders).toFixed(2)) : null,
        })),
        byStatus: [...byStatus.values()].sort((a, b) => (
          b.orders - a.orders || String(a.currency).localeCompare(String(b.currency))
        )),
        byDay: [...byDay.values()].sort((a, b) => (
          String(a.date).localeCompare(String(b.date)) || String(a.currency).localeCompare(String(b.currency))
        )),
      };
      res.json(attachSummaryCny(payload, await rateMapForOrders()));
    } catch (error) {
      next(error);
    }
  });

  /**
   * 订单统计页的数据（KPI + 按日趋势 + 表格）。
   * ★ 只返回订单表里真实存在的字段；广告花费 / 广告销售额 / ROAS 不在这里。
   */
  router.get('/orders/stats', async (req, res, next) => {
    try {
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      if (!pool) throw scopeError('DATA_UNAVAILABLE', 'Data registry is unavailable', 503);

      const shops = await queryRepository.listShops({ activeOnly: false });
      const wanted = String(req.query.shop_ids || '').trim();
      let targets;
      if (wanted) {
        const ids = wanted.split(',').map(value => Number(value.trim())).filter(Boolean);
        targets = shops.filter(row => ids.includes(row.shopId));
        if (targets.length !== ids.length) {
          res.status(404).json({ error: 'SHOP_NOT_CONFIGURED', message: '有店铺未配置' });
          return;
        }
      } else if (req.query.shop_id) {
        const shopId = positiveInt(req.query.shop_id, 'shop_id');
        targets = shops.filter(row => row.shopId === shopId);
        if (!targets.length) {
          res.status(404).json({ error: 'SHOP_NOT_CONFIGURED', message: `Shop ${shopId} is not configured` });
          return;
        }
      } else {
        const country = String(req.query.country || '');
        const brand = String(req.query.brand || '');
        targets = shops.filter(row =>
          (!country || row.countryCode === country)
          && (!brand || row.brandCode === brand));
      }
      for (const target of targets) assertShopAccess(req, target.shopId);

      const timezone = targets.length ? effectiveShopTimezone(targets[0]) : 'UTC';
      const result = await loadOrderStats({
        pool,
        shopIds: targets.map(row => row.shopId),
        startDate, endDate, timezone,
      });
      const payload = {
        startDate, endDate, timezone,
        shops: targets.map(row => ({ shopId: row.shopId, displayName: row.displayName })),
        ...result,
      };
      res.json(attachStatsCny(payload, await rateMapForOrders()));
    } catch (error) {
      next(error);
    }
  });

  /**
   * 订单地区分布 —— 国家 / 省份两个层级。
   *
   * ★ Shopee 只有国家级地区（raw_json.region），TikTok 有 L0 国家 + L1 省。
   *   所以省份榜只可能来自 TikTok，页面会写明这一点。
   * ★ 金额按币种分开，不跨币种相加；没给地区的订单计入「未标注地区」。
   */
  router.get('/orders/regions', async (req, res, next) => {
    try {
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      if (!pool) throw scopeError('DATA_UNAVAILABLE', 'Data registry is unavailable', 503);

      // Shopee 店铺：与 /orders/summary 同一套筛选与权限。
      const shops = await queryRepository.listShops({ activeOnly: false });
      const wanted = String(req.query.shop_ids || '').trim();
      let targets;
      if (wanted) {
        const ids = wanted.split(',').map(value => Number(value.trim())).filter(Boolean);
        targets = shops.filter(row => ids.includes(row.shopId));
        if (targets.length !== ids.length) {
          res.status(404).json({ error: 'SHOP_NOT_CONFIGURED', message: '有店铺未配置' });
          return;
        }
      } else if (req.query.shop_id) {
        const shopId = positiveInt(req.query.shop_id, 'shop_id');
        targets = shops.filter(row => row.shopId === shopId);
        if (!targets.length) {
          res.status(404).json({ error: 'SHOP_NOT_CONFIGURED', message: `Shop ${shopId} is not configured` });
          return;
        }
      } else {
        const country = String(req.query.country || '');
        const brand = String(req.query.brand || '');
        targets = shops.filter(row =>
          (!country || row.countryCode === country)
          && (!brand || row.brandCode === brand));
      }
      for (const target of targets) assertShopAccess(req, target.shopId);

      // TikTok 店铺：只取可见的授权店；没接 TikTok 就给空数组（不影响 Shopee 部分）。
      let tiktokShops = [];
      if (tiktokQueryRepository) {
        const all = await tiktokQueryRepository.listShops();
        tiktokShops = all
          .filter(shop => canSeeTikTokShop(req, shop.shopId))
          .map(shop => ({
            regionGroup: shop.regionGroup, shopId: shop.shopId,
            region: shop.region || shop.countryCode || null,
          }));
      }

      const timezone = targets.length ? effectiveShopTimezone(targets[0]) : 'UTC';
      const result = await loadOrderRegions({
        pool,
        shopIds: targets.map(row => row.shopId),
        tiktokShops,
        startDate, endDate, timezone,
      });
      const payload = {
        startDate, endDate, timezone,
        shopeeShops: targets.map(row => ({ shopId: row.shopId, displayName: row.displayName })),
        tiktokShops: tiktokShops.map(row => ({ shopId: row.shopId, regionGroup: row.regionGroup })),
        ...result,
      };
      res.json(attachRegionsCny(payload, await rateMapForOrders()));
    } catch (error) {
      next(error);
    }
  });

  /** 一行一笔订单。 */
  router.get('/orders/list', async (req, res, next) => {
    try {
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');

      const shops = await queryRepository.listShops({ activeOnly: false });
      const wanted = String(req.query.shop_ids || '').trim();
      let targets;
      if (wanted) {
        const ids = wanted.split(',').map(value => Number(value.trim())).filter(Boolean);
        targets = shops.filter(row => ids.includes(row.shopId));
      } else if (req.query.shop_id) {
        const shopId = positiveInt(req.query.shop_id, 'shop_id');
        targets = shops.filter(row => row.shopId === shopId);
      } else {
        const country = String(req.query.country || '');
        const brand = String(req.query.brand || '');
        targets = shops.filter(row =>
          (!country || row.countryCode === country)
          && (!brand || row.brandCode === brand));
      }
      if (!targets.length) {
        res.status(404).json({ error: 'NO_SHOP_MATCHES', message: '没有符合筛选条件的店铺' });
        return;
      }
      for (const target of targets) assertShopAccess(req, target.shopId);

      const pageSize = Math.min(200, Math.max(1, Number(req.query.page_size) || 50));
      const page = Math.max(1, Number(req.query.page) || 1);
      const status = String(req.query.status || '').trim().toUpperCase() || null;
      // 「只看退货退款」：订单明细只看有 shopee_returns 记录的订单。
      const returnsOnly = String(req.query.returns || '').trim().toLowerCase() === 'only';

      const result = await queryRepository.listOrders({
        shopIds: targets.map(row => row.shopId), startDate, endDate,
        timezone: effectiveShopTimezone(targets[0]),
        status,
        returnsOnly,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      });
      const names = new Map(targets.map(row => [row.shopId, row.displayName]));
      const payload = {
        shops: targets.map(row => ({
          shopId: row.shopId, displayName: row.displayName,
          countryCode: row.countryCode, brandCode: row.brandCode, timezone: effectiveShopTimezone(row),
        })),
        startDate, endDate, status, page, pageSize,
        total: result.total,
        rows: result.rows.map(row => ({
          // ★ postgres 把 bigint 当字符串送回来 ——
          //   而这张表是按数字建好的，
          //   不转一下就查不到名字，
          //   页面上那一列就变成一串数字。
          shopId: Number(row.shop_id),
          shopName: names.get(Number(row.shop_id)) || row.shop_id,
          orderSn: row.order_sn,
          orderStatus: row.order_status,
          currency: row.currency,
          totalAmount: row.total_amount === null ? null : Number(row.total_amount),
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          itemCount: row.item_count,
          skuCount: row.skus,
          // ★ 该订单关联的退货退款笔数（来自 shopee_returns），供订单明细表打「退货」标记。
          returnCount: Number(row.return_count) || 0,
        })),
      };
      res.json(attachListCny(payload, await rateMapForOrders()));
    } catch (error) {
      next(error);
    }
  });

  /**
   * 订单管理卡片 —— 每单带商品图 / 规格 / SKU / 数量 / 单价，供卡片式列表用。
   *
   * ★ 只读已同步的 shopee_orders；平台这份存档里没有退款金额、运费、支付方式、
   *   物流单号 —— 不编，卡片也不显示这些字段。
   * ★ 筛选与 /orders/list 同口径：店铺 / 日期 / 状态 / 关键词（订单号、商品名、SKU）。
   */
  router.get('/orders/cards', async (req, res, next) => {
    try {
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');

      const shops = await queryRepository.listShops({ activeOnly: false });
      const wanted = String(req.query.shop_ids || '').trim();
      let targets;
      if (wanted) {
        const ids = wanted.split(',').map(value => Number(value.trim())).filter(Boolean);
        targets = shops.filter(row => ids.includes(row.shopId));
      } else if (req.query.shop_id) {
        const shopId = positiveInt(req.query.shop_id, 'shop_id');
        targets = shops.filter(row => row.shopId === shopId);
      } else {
        const country = String(req.query.country || '');
        const brand = String(req.query.brand || '');
        targets = shops.filter(row =>
          (!country || row.countryCode === country)
          && (!brand || row.brandCode === brand));
      }
      if (!targets.length) {
        res.status(404).json({ error: 'NO_SHOP_MATCHES', message: '没有符合筛选条件的店铺' });
        return;
      }
      for (const target of targets) assertShopAccess(req, target.shopId);

      const pageSize = Math.min(50, Math.max(1, Number(req.query.page_size) || 20));
      const page = Math.max(1, Number(req.query.page) || 1);
      const status = String(req.query.status || '').trim().toUpperCase() || null;
      const q = String(req.query.q || '').trim().slice(0, 80) || null;
      const requestedReturnFilter = String(req.query.return_filter || 'all').trim().toLowerCase();
      const returnFilter = ['all', 'with_returns', 'without_returns'].includes(requestedReturnFilter)
        ? requestedReturnFilter : 'all';

      const result = await queryRepository.listOrderCards({
        shopIds: targets.map(row => row.shopId), startDate, endDate,
        timezone: effectiveShopTimezone(targets[0]),
        status, q, returnFilter, limit: pageSize, offset: (page - 1) * pageSize,
      });
      const returnRows = returnRepository && typeof returnRepository.listForOrderCards === 'function'
        ? await returnRepository.listForOrderCards(result.rows.map(row => ({ shopId: Number(row.shop_id), orderSn: row.order_sn })))
        : [];
      const returnsByOrder = new Map();
      for (const row of returnRows) {
        const key = `${row.shopId}:${row.orderSn}`;
        if (!returnsByOrder.has(key)) returnsByOrder.set(key, []);
        returnsByOrder.get(key).push(row);
      }
      const names = new Map(targets.map(row => [row.shopId, row.displayName]));
      const payload = {
        shops: targets.map(row => ({
          shopId: row.shopId, displayName: row.displayName,
          countryCode: row.countryCode, brandCode: row.brandCode, timezone: effectiveShopTimezone(row),
        })),
        startDate, endDate, status, q, returnFilter, page, pageSize,
        total: result.total,
        statusCounts: result.statusCounts,
        returnCounts: result.returnCounts || { all: result.total, withReturns: 0, withoutReturns: result.total },
        rows: result.rows.map(row => {
          const key = `${Number(row.shop_id)}:${row.order_sn}`;
          const linkedReturns = returnsByOrder.get(key) || [];
          const byCurrency = new Map();
          const statuses = [];
          for (const item of linkedReturns) {
            if (item.status && !statuses.includes(item.status)) statuses.push(item.status);
            const currency = item.currency || '';
            if (!byCurrency.has(currency)) byCurrency.set(currency, { currency, amount: 0, hasAmount: false });
            const bucket = byCurrency.get(currency);
            if (item.refundAmount !== null && item.refundAmount !== undefined) {
              bucket.amount += item.refundAmount;
              bucket.hasAmount = true;
            }
          }
          return {
            ...buildOrderCard(row),
            shopName: names.get(Number(row.shop_id)) || String(row.shop_id),
            returnSummary: linkedReturns.length ? {
              count: linkedReturns.length,
              statuses,
              latestReturnSn: linkedReturns[0].returnSn,
              latestStatus: linkedReturns[0].status,
              latestCreateTime: linkedReturns[0].createTime,
              refunds: [...byCurrency.values()],
            } : null,
          };
        }),
      };
      res.json(attachCardsCny(payload, await rateMapForOrders()));
    } catch (error) {
      next(error);
    }
  });

  /**
   * 单笔订单明细。
   *
   * ★ 费用拆分是点开的这一刻用 ERP 令牌实时向平台取的，
   *   不是从别的表算出来的 —— 所以抓不到时只给原因，
   *   不给任何数字，也不返回 500 让页面看起来像「有数据但坏了」。
   */
  router.get('/orders/detail', async (req, res, next) => {
    try {
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const orderSn = String(req.query.order_sn || '').trim();
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(orderSn)) {
        res.status(400).json({ error: 'INVALID_ORDER_SN', message: 'order_sn 格式不正确' });
        return;
      }
      assertShopAccess(req, shopId);
      if (!orderDetailService) {
        res.json(attachDetailCny({
          orderSn,
          items: [],
          feeGroups: [],
          feeStatus: {
            ok: false,
            reason: '订单明细服务未启用（服务端未配置 ERP 取数）',
            source: '/api/v2/payment/get_escrow_detail',
            fetchedAt: null,
          },
        }, await rateMapForOrders()));
        return;
      }
      const detail = await orderDetailService.loadOrder({ shopId, orderSn });
      if (!detail) {
        res.status(404).json({ error: 'ORDER_NOT_FOUND', message: '没有找到这笔订单' });
        return;
      }
      res.json(attachDetailCny(detail, await rateMapForOrders()));
    } catch (error) {
      next(error);
    }
  });

  router.get('/funnel', async (req, res, next) => {
    try {
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');

      const shops = await queryRepository.listShops({ activeOnly: false });
      // One shop, or the shops a filter picks out. The funnel reads a
      // single shop the same way it reads several, so the figures for all
      // of them are the ones already gathered.
      const wanted = String(req.query.shop_ids || '').trim();
      let targets;
      if (wanted) {
        const ids = wanted.split(',').map(value => Number(value.trim())).filter(Boolean);
        targets = shops.filter(row => ids.includes(row.shopId));
        if (targets.length !== ids.length) {
          res.status(404).json({ error: 'SHOP_NOT_CONFIGURED', message: '有店铺未配置' });
          return;
        }
      } else if (req.query.shop_id) {
        const shopId = positiveInt(req.query.shop_id, 'shop_id');
        targets = shops.filter(row => row.shopId === shopId);
        if (!targets.length) {
          res.status(404).json({ error: 'SHOP_NOT_CONFIGURED', message: `Shop ${shopId} is not configured` });
          return;
        }
      } else {
        const country = String(req.query.country || '');
        const brand = String(req.query.brand || '');
        targets = shops.filter(row =>
          (!country || row.countryCode === country)
          && (!brand || row.brandCode === brand));
      }
      if (!targets.length) {
        res.status(404).json({ error: 'NO_SHOP_MATCHES', message: '没有符合筛选条件的店铺' });
        return;
      }
      for (const target of targets) assertShopAccess(req, target.shopId);

      // 多店金额先按每家店币种换成人民币再相加；单店仍保留原币。
      const currencies = [...new Set(targets.map(row => row.currency).filter(Boolean))];
      const mixedCurrency = currencies.length > 1;
      const missingCurrencies = new Set();
      let rates = null;
      if (mixedCurrency) {
        const rateMap = await rateMapForOrders();
        rates = Object.fromEntries(targets.map(row => [row.shopId,
          row.currency === 'CNY' ? 1 : rateMap[row.currency] || null]));
        for (const row of targets) {
          if (!(rates[row.shopId] > 0)) missingCurrencies.add(row.currency || 'UNKNOWN');
        }
      }

      // The shops may sit in different time zones; the days are drawn
      // with the first shop's, and the reader is told which.
      const timezone = effectiveShopTimezone(targets[0]);
      const { days, sources, firstHealthDate, affiliateLatestDate } = await queryRepository.getShopFunnelDaily({
        shopIds: targets.map(row => row.shopId),
        startDate,
        endDate,
        timezone,
        rates,
      });
      const { dates, rows } = buildFunnelRows(days, sources);

      // ★ 空格子不再一律写「—」。
      //   店铺健康端点只给当期读数，过去某天没抓 = 永久缺口；
      //   访客与直播缺数 = 需要授权 Brand Portal。原因只在这里算一次，
      //   页面照着渲染，免得读者把「没有数」当成「那天是 0」。
      const { byDate: dayFlags, healthGaps } = buildDayStatus({
        days,
        today: localIsoDate(new Date(), timezone),
        firstHealthDate,
        affiliateLatestDate,
        // ★ 直播组缺数时要说清是「没接 Brand Portal」还是「当天没开播」——
        //   全都授权了才算接通（多店时只接了一部分，那还是缺数据）。
        brandPortalAuthorized: targets.length > 0
          && targets.every(row => row.brandPortalAuthorized === true),
      });

      // ★ 店铺访客与流量那一组，是同步来的还是导进来的 ——
      //   ★ 表里现在**写着**来源（data_source），
      //   不用再靠「一次导入把一批行在同一瞬间写进去」的痕迹去猜 ——
      //   ★ 以前这里是靠**正则匹配文案**来判断的
      //   （/Business Insights|营业额报表/），
      //   那是把话说在哪当成了判断依据：
      //   改一次文案，判定就失灵了 ——
      //   页面会把导入的数说成接口同步来的。
      //
      // ★ 这里分两件事，别混 ——
      //   · 每一行（那一组数）是从哪儿来的 → 按**天**看
      //   · 这几**家店**整体是导入的还是同步的 → 按**店**看
      //   两者的答案不一定一样。
      const sourceOfDay = day => (day && day.dataSource) || 'UNKNOWN';
      const daysWithSource = days.filter(day => sourceOfDay(day) !== 'UNKNOWN');
      const importedDays = daysWithSource.filter(day => sourceOfDay(day) === 'SELLER_CENTRE_EXPORT');
      const apiDays = daysWithSource.filter(day => sourceOfDay(day) === 'PLATFORM_API');
      const mixedSource = importedDays.length > 0 && apiDays.length > 0;
      const allImportedDays = daysWithSource.length > 0
        && importedDays.length === daysWithSource.length;

      // ★ 按**店**看 —— 每一家自己的来源 ——
      //   靠来源列判定，不是靠写入痕迹：
      //   一次同步碰上网络中断也会写两批，
      //   那种情况痕迹会误判，来源不会。
      const biImportByShop = new Map();
      if (shopBiRepository && typeof shopBiRepository.importFacts === 'function') {
        for (const target of targets) {
          const facts = await shopBiRepository.importFacts({
            shopId: target.shopId, startDate, endDate,
          });
          const imported = Number(facts.rowCount || 0) > 0
            && Number(facts.apiRows || 0) === 0
            && Number(facts.exportedRows || 0) > 0;
          biImportByShop.set(target.shopId, imported);
        }
      }
      const anyImported = targets.some(target => biImportByShop.get(target.shopId));
      const allImported = targets.length > 0
        && targets.every(target => biImportByShop.get(target.shopId));
      for (const row of rows) {
        if (!row.fetch) continue;
        // 只有访客与流量那一组会因导入而改变 ——
        // 别的一直是接口同步来的。
        if (!/店铺访客数据|店铺数据报表/.test(row.source || '')) continue;
        if (mixedSource) row.fetch = 'mixed';
        else if (allImportedDays) row.fetch = 'import';
      }

      // ★ 联盟营销这一组现在也有两个来源 ——
      //   AMS 应用接口同步来的，和卖家中心导出后导入的。
      //   同一张表里都有，所以按行分清：
      //   全是接口同步的 → 「API 同步」，
      //   全是导进来的   → 「导出导入」，
      //   两边都有       → 「部分导出」。
      if (sources.affiliateExported || sources.affiliateApi) {
        const affiliateFetch = sources.affiliateExported && sources.affiliateApi
          ? 'mixed'
          : sources.affiliateExported ? 'import' : 'api';
        for (const row of rows) {
          if (!row.fetch) continue;
          if (!/联盟营销数据/.test(row.source || '')) continue;
          row.fetch = affiliateFetch;
        }
      }

      // 缺少任一店铺汇率时不返回部分金额，避免把不完整合计误当全店合计。
      if (mixedCurrency) {
        for (const row of rows) {
          if (row.format !== 'money') continue;
          if (missingCurrencies.size) {
            row.values = row.values.map(() => null);
            row.currencyNote = `未配置汇率：${[...missingCurrencies].join('、')}`;
          } else {
            row.currencyNote = '已按系统汇率折算为人民币';
          }
        }
      }

      const one = targets.length === 1;
      res.json({
        shop: one ? {
          shopId: targets[0].shopId,
          displayName: targets[0].displayName,
          countryName: targets[0].countryName,
          brandName: targets[0].brandName,
          currency: targets[0].currency,
          timezone: effectiveShopTimezone(targets[0]),
        } : null,
        shops: targets.map(row => ({
          shopId: row.shopId,
          displayName: row.displayName,
          countryName: row.countryName,
          brandName: row.brandName,
          currency: row.currency,
        })),
        shopCount: targets.length,
        currency: one ? targets[0].currency : (mixedCurrency ? 'CNY' : currencies[0] || null),
        currencies,
        mixedCurrency,
        missingCurrencies: [...missingCurrencies],
        fxNote: mixedCurrency ? '各店原币金额按系统汇率折算为人民币后汇总' : null,
        startDate,
        endDate,
        // ★ 漏斗的「今天」按这个时区算；来源写明，避免把按 country_code
        //   推断出来的时区误读成档案里填好的配置。
        timezone,
        timezoneSource: timezoneSourceOf(targets[0]),
        timezoneConfigured: Boolean(targets[0].timezoneConfigured),
        dates,
        rows,
        // 每天每个数据源组的缺口状态，以及店铺健康不可回溯的日期清单。
        dayFlags,
        healthGaps,
        gapStatusText: STATUS_TEXT,
        missingSources: missingSources(rows, sources),
        // ★ 这一组的数是导进来的吗 ——
        //   页面要说出数据到哪天为止。
        biImport: {
          imported: allImported,
          mixed: anyImported && !allImported,
          shops: targets
            .filter(target => biImportByShop.get(target.shopId))
            .map(target => ({ shopId: target.shopId, displayName: target.displayName })),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/campaigns', async (req, res, next) => {
    try {
      const { shopIds, shopId } = resolveShopIdsParam(req.query);
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      const ids = await shopIdsForDetail(db, shopIds);
      const [campaigns, searchItemsByCampaign, sellerEvidenceRows] = await Promise.all([
        collectForShops(ids, shop => queryRepository.listCampaignOverview({ shopId: shop, startDate, endDate, campaignTypeNormalized: 'GMS' })),
        collectSearchItemsForShops(ids, shop => queryRepository.listCampaignSearchItems({ shopId: shop, endDate, campaignTypeNormalized: 'GMS' })),
        adPromotionRepository
          ? collectForShops(ids, shop => adPromotionRepository.list({ shopId: shop, startDate, endDate, promotionType: 'SHOP_GMV_MAX', dataSource: 'MANUAL_IMPORT' }))
          : [],
      ]);
      const sellerEvidence = aggregateGmsSellerEvidence(sellerEvidenceRows, startDate, endDate);
      const searchItems = searchItemsByCampaign;
      const enrichedCampaigns = campaigns.map(campaign => {
        const key = `${campaign.shopId}:${Number(campaign.campaignId)}`;
        const evidence = sellerEvidence.get(key) ?? sellerEvidence.get(Number(campaign.campaignId));
        const items = searchItems.get(key) || [];
        if (!evidence) return { ...campaign, searchItems: items };
        return {
          ...campaign,
          searchItems: items,
          performance: {
            ...campaign.performance,
            voucherAmount: evidence.voucherAmount,
            voucheredSales: evidence.voucheredSales,
          },
          sellerCentreEvidence: evidence,
        };
      }).sort((left, right) => Number(right.performance?.expense || 0) - Number(left.performance?.expense || 0));
      res.json({ shopId, shopIds: ids, startDate, endDate, campaigns: enrichedCampaigns });
    } catch (error) {
      next(error);
    }
  });

  router.get('/ad-promotions', async (req, res, next) => {
    try {
      if (!adPromotionRepository) throw new Error('Unified ad promotions are unavailable');
      const { shopIds, shopId } = resolveShopIdsParam(req.query);
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      const promotionType = req.query.promotion_type || null;
      const dataSource = req.query.data_source || null;
      const campaignStatus = req.query.campaign_status || null;
      const productId = req.query.product_id === undefined ? null : positiveInt(req.query.product_id, 'product_id');
      const ids = await shopIdsForDetail(db, shopIds);
      const promotions = await collectForShops(ids, shop => adPromotionRepository.list({ shopId: shop, startDate, endDate, promotionType, dataSource, campaignStatus, productId }));
      let latestEventDate = null;
      if (!promotions.length && adPromotionRepository && db) {
        const latest = await db.query(
          `SELECT to_char(MAX(event_date), 'YYYY-MM-DD') AS latest_date FROM shopee_ad_promotion_daily
            WHERE shop_id = ANY($1::bigint[]) AND ($2::text IS NULL OR promotion_type=$2) AND ($3::text IS NULL OR data_source=$3)`,
          [ids, promotionType, dataSource],
        );
        latestEventDate = latest.rows[0]?.latest_date || null;
      }
      res.json({ shopId, shopIds: ids, startDate, endDate, latestEventDate, promotions });
    } catch (error) { next(error); }
  });

  router.post('/ad-groups/manual', express.json({ limit: '256kb' }), async (req, res, next) => {
    try {
      if (!adPromotionRepository) throw new Error('Unified ad promotions are unavailable');
      const row = normalizeManualPromotion(req.body, { source: 'MANUAL' });
      assertShopAccess(req, row.shopId);
      if (row.promotionType !== 'AD_GROUP') throw new Error('manual endpoint accepts AD_GROUP only');
      if (!shopScopeRepository) throw new Error('Shop scope registry is unavailable');
      if (!await shopScopeRepository.find(row.shopId)) {
        throw scopeError('TARGET_SHOP_NOT_REGISTERED', `Shop ${row.shopId} must be registered before manual import`);
      }
      const items = Array.isArray(req.body && req.body.items) ? req.body.items.map(normalizeManualItem) : [];
      row.itemCount = items.length;
      const saved = await adPromotionRepository.saveWithItems(row, items);
      res.status(201).json({ ok: true, ...saved, itemCount: items.length, dataQualityStatus: row.dataQualityStatus, qualityFlags: row.qualityFlags });
    } catch (error) { next(error); }
  });

  /**
   * 把卖家中心导出的访客数据读进来。
   *
   * ★ 平台的开放接口取不到访客数据 ——
   *   实测过两个应用类别（2026-12-03）：
   *   后台的 Marketing 类答「这个应用类别没有这个接口的权限」，
   *   ERP System 类答 404（这个接口的适用范围是巴西，
   *   我们的店在印尼与马来西亚）。
   *   而那个本该给店铺营业额与访客的端点，平台上压根不存在。
   *   → 访客数据只存在于卖家中心的导出里，那就从那里读。
   *
   * ★ 导入是**覆盖**那几天的 ——
   *   盖掉的是上一次导进来的数，
   *   所以先预览，把「哪几天会变、哪几天是新的」摆出来，
   *   他确认了才写。
   */
  /**
   * 访客数据的导入历史。
   *
   * ★ 数一旦看着不对，第一个要问的是
   *   「是哪一次导入把它放进去的」——
   *   这一条答的就是那个。
   */
  router.get('/shop-traffic/imports', async (req, res, next) => {
    try {
      const shopId = req.query.shop_id === undefined || req.query.shop_id === ''
        ? null
        : positiveInt(req.query.shop_id, 'shop_id');
      if (shopId) assertShopAccess(req, shopId);
      const limit = req.query.limit === undefined ? 40 : positiveInt(req.query.limit, 'limit');
      const entries = await readImportHistory({ db, shopId, limit });
      res.json({ ok: true, entries });
    } catch (error) {
      next(error);
    }
  });

  router.post('/shop-traffic/import', express.raw({
    type: [
      'text/csv',
      'application/csv',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/octet-stream',
    ],
    limit: '16mb',
  }), async (req, res, next) => {
    try {
      if (!req.body || !Buffer.isBuffer(req.body) || !req.body.length) {
        throw scopeError('REPORT_REQUIRED', '要上传卖家中心导出的店铺数据报表', 400);
      }
      const filename = String(req.query.filename || req.headers['x-filename'] || 'shop-stats.xlsx');

      // ★ 店可以由文件名认出来 ——
      //   卖家中心的店铺数据报表里没有店铺 ID，
      //   店名只在文件名里（而它是小写无空格的样子）。
      //   所以先按名字认；认不出再让他选。
      // ★ 显式指定了店就照他说的走 ——
      //   文件名认错了的时候，他还能自己定。
      if (!db) throw new Error('the database is not available for the traffic import');
      const shopList = await listShopsForIdentification(req);
      let targetShopId = null;
      let identified = null;
      if (req.query.target_shop_id !== undefined && req.query.target_shop_id !== '') {
        targetShopId = positiveInt(req.query.target_shop_id, 'target_shop_id');
        assertShopAccess(req, targetShopId);
      } else {
        identified = identifyShopFromFileName(filename, shopList);
        if (!identified.shopId) {
          // ★ 认不出就把候选摆出来 ——
          //   猜错了比不猜更坏：
          //   不猜他还会看一眼，猜错他根本不知道。
          throw scopeError(
            'SHOP_NOT_RECOGNISED',
            `认不出这份报表是哪家店的（文件名说的是「${identified.token || '没说'}」）`
            + '—— 请在下拉里选一家',
            422,
          );
        }
        targetShopId = identified.shopId;
        assertShopAccess(req, targetShopId);
      }

      // ★ 读不出东西的文件要说清楚，不能安静地返回「零天」。
      let parsed;
      try {
        parsed = readTrafficReport(req.body, filename);
      } catch (error) {
        if (error.code === 'REPORT_NOT_READABLE' || error.code === 'REPORT_HAS_NO_TRAFFIC_SHEET') {
          throw scopeError(error.code, error.message, 422);
        }
        throw error;
      }

      const preview = await previewTrafficReport({
        db, shopId: targetShopId, buffer: req.body, fileName: filename,
      });

      // ★ 一份访客都没有的报表 —— 多半是导错了表。
      if (!preview.looksLikeTraffic) {
        throw scopeError(
          'REPORT_HAS_NO_TRAFFIC',
          '这份报表里没有访客数与商品点击 —— 访客数据在卖家中心的「店铺数据（Shop Statistics）」报表里，'
          + '不是广告报表',
          422,
        );
      }

      const persist = req.query.confirm === 'YES';
      // ★ 认到的店要说清楚 ——
      //   「这是按文件名认的」跟「这是他自己选的」不是一回事，
      //   页面上要让他知道这一份是哪来的判断。
      const recognition = identified
        ? { byFileName: true, confidence: identified.confidence, matchedBy: identified.matchedBy }
        : { byFileName: false, confidence: null, matchedBy: null };
      if (!persist) {
        res.json({
          ok: true, persisted: false, targetShopId, recognition, ...preview,
        });
        return;
      }

      const written = await writeTrafficReport({
        db, shopId: targetShopId, days: preview.days,
      });

      // ★ 记一笔 ——
      //   数一旦看着不对，第一个要问的是
      //   「是哪一次导入把它放进去的」。
      //   这一笔记下了是哪个文件、这家店是按文件名认的还是人手动选的、
      //   盖掉了多少天 —— 那正是他确认之前看到的东西。
      let historyEntry = null;
      try {
        historyEntry = await recordImport({
          db,
          entry: {
            shopId: targetShopId,
            filename,
            sourceShopName: preview.username || null,
            recognisedByFilename: Boolean(identified),
            recognitionConfidence: identified ? identified.confidence : null,
            firstDate: preview.firstDate,
            lastDate: preview.lastDate,
            dayCount: preview.dayCount,
            overwrittenDays: (preview.willOverwrite || []).length,
            addedDays: (preview.willAdd || []).length,
            // ★ 谁导的 ——
            //   数看着不对的时候，得知道是谁导的。
            importedBy: req.auth?.user?.name || req.auth?.user?.email || null,
          },
        });
      } catch (error) {
        // ★ 记历史失败**不能**让导入失败 ——
        //   数已经写进去了，为一个记不下来的记录把它说成失败，
        //   他会以为没导，再导一遍 —— 那就盖了两次。
        console.error('traffic import history could not be written:', error.message);
      }

      res.json({
        ok: true,
        persisted: true,
        targetShopId,
        writtenDays: written.length,
        written: written.slice(0, 40),
        firstDate: preview.firstDate,
        lastDate: preview.lastDate,
        willOverwrite: preview.willOverwrite,
        historyEntry,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * 直播报表的导入历史。
   *
   * ★ 平台把店铺级直播日报只给了 Brand Portal（品牌主体），
   *   普通店拿不到 —— 只能从卖家中心导出直播报表后导入。
   *   数一旦看着不对，第一个要问的是「是哪一次导入把它放进去的」。
   */
  router.get('/shop-livestream/imports', async (req, res, next) => {
    try {
      const shopId = req.query.shop_id === undefined || req.query.shop_id === ''
        ? null
        : positiveInt(req.query.shop_id, 'shop_id');
      if (shopId) assertShopAccess(req, shopId);
      const limit = req.query.limit === undefined ? 40 : positiveInt(req.query.limit, 'limit');
      const entries = await livestreamImport.readImportHistory({ db, shopId, limit });
      res.json({ ok: true, entries });
    } catch (error) {
      next(error);
    }
  });

  /**
   * 上传卖家中心导出的直播报表。
   *
   * ★ 先预览、后写入（confirm=YES）——
   *   导入是**覆盖**那几天的，预览要把「哪几天会变、哪几天是新的」摆出来。
   */
  router.post('/shop-livestream/import', express.raw({
    type: [
      'text/csv',
      'application/csv',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/octet-stream',
    ],
    limit: '16mb',
  }), async (req, res, next) => {
    try {
      if (!req.body || !Buffer.isBuffer(req.body) || !req.body.length) {
        throw scopeError('REPORT_REQUIRED', '要上传卖家中心导出的直播报表', 400);
      }
      const filename = String(req.query.filename || req.headers['x-filename'] || 'shop-livestream.xlsx');
      if (!db) throw new Error('the database is not available for the livestream import');

      const shopList = await listShopsForIdentification(req);
      let targetShopId = null;
      let identified = null;
      if (req.query.target_shop_id !== undefined && req.query.target_shop_id !== '') {
        targetShopId = positiveInt(req.query.target_shop_id, 'target_shop_id');
        assertShopAccess(req, targetShopId);
      } else {
        identified = identifyShopFromFileName(filename, shopList);
        if (!identified.shopId) {
          const error = scopeError(
            'SHOP_NOT_RECOGNISED',
            `认不出这份报表是哪家店的（文件名说的是「${identified.token || '没说'}」）`
            + '—— 请在下拉里选一家',
            422,
          );
          error.candidates = shopList.map(shop => ({
            shopId: shop.shopId,
            displayName: shop.displayName,
            countryCode: shop.countryCode || null,
            brandName: shop.brandName || null,
          }));
          throw error;
        }
        targetShopId = identified.shopId;
        assertShopAccess(req, targetShopId);
      }

      let preview;
      try {
        preview = await livestreamImport.previewLivestreamReport({
          db, shopId: targetShopId, buffer: req.body, fileName: filename,
        });
      } catch (error) {
        if (['REPORT_NOT_READABLE', 'REPORT_HAS_NO_LIVESTREAM_SHEET', 'REPORT_HAS_NO_LIVESTREAM_ROWS'].includes(error.code)) {
          throw scopeError(error.code, error.message, 422);
        }
        throw error;
      }

      // ★ 一个直播指标都没有的报表 —— 多半是导错了表。
      if (!preview.looksLikeLivestream) {
        throw scopeError(
          'REPORT_HAS_NO_LIVESTREAM',
          '这份报表里没有任何直播指标（场次、时长、观看、订单、销售额）—— '
          + '要传卖家中心后台导出的直播报表，不是广告或订单报表',
          422,
        );
      }

      const persist = req.query.confirm === 'YES';
      const recognition = identified
        ? { byFileName: true, confidence: identified.confidence, matchedBy: identified.matchedBy }
        : { byFileName: false, confidence: null, matchedBy: null };
      if (!persist) {
        res.json({ ok: true, persisted: false, targetShopId, recognition, ...preview });
        return;
      }

      const importedBy = req.auth?.user?.name || req.auth?.user?.email || null;
      const written = await livestreamImport.writeLivestreamReport({
        db, shopId: targetShopId, days: preview.days, fileName: filename, importedBy,
      });

      let historyEntry = null;
      try {
        historyEntry = await livestreamImport.recordImport({
          db,
          entry: {
            shopId: targetShopId,
            filename,
            recognisedByFilename: Boolean(identified),
            recognitionConfidence: identified ? identified.confidence : null,
            firstDate: preview.firstDate,
            lastDate: preview.lastDate,
            dayCount: preview.dayCount,
            overwrittenDays: (preview.willOverwrite || []).length,
            addedDays: (preview.willAdd || []).length,
            importedBy,
          },
        });
      } catch (error) {
        // 记历史失败不能让导入失败 —— 数已经写进去了。
        console.error('livestream import history could not be written:', error.message);
      }

      res.json({
        ok: true,
        persisted: true,
        targetShopId,
        writtenDays: written.length,
        written: written.slice(0, 40),
        firstDate: preview.firstDate,
        lastDate: preview.lastDate,
        willOverwrite: preview.willOverwrite,
        historyEntry,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post('/ad-groups/import', express.raw({ type: ['text/csv', 'application/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], limit: '16mb' }), async (req, res, next) => {
    try {
      if (!adPromotionRepository) throw new Error('Unified ad promotions are unavailable');
      if (!req.body || !Buffer.isBuffer(req.body) || !req.body.length) throw new Error('a CSV or XLSX request body is required');
      if (req.query.target_shop_id === undefined || req.query.target_shop_id === '') {
        throw scopeError('TARGET_SHOP_REQUIRED', 'target_shop_id is required for an Ad Group preview or import');
      }
      const targetShopId = positiveInt(req.query.target_shop_id, 'target_shop_id');
      const filename = String(req.query.filename || req.headers['x-filename'] || 'report.csv');
      const { report, preview } = parseShopeeAdGroupFile({ buffer: req.body, filename });
      const persist = req.query.confirm === 'YES';
      if (report.metadata.shopId !== targetShopId) {
        if (!persist && req.query.preview_only === 'YES') {
          res.json({ ok: true, persisted: false, ...preview, targetShopId, shopScope: 'MISMATCH' });
          return;
        }
        throw scopeError(
          'SHOP_SCOPE_MISMATCH',
          `Source shop ${report.metadata.shopId} does not match target shop ${targetShopId}`,
          409,
        );
      }
      const scopedPreview = { ...preview, targetShopId, shopScope: 'MATCH' };
      if (!persist) { res.json({ ok: true, persisted: false, ...scopedPreview }); return; }
      if (!shopScopeRepository) throw new Error('Shop scope registry is unavailable');
      const targetScope = await shopScopeRepository.find(targetShopId);
      if (!targetScope) {
        throw scopeError('TARGET_SHOP_NOT_REGISTERED', `Shop ${targetShopId} must be explicitly registered before import`);
      }
      let persistenceResult = null;
      if (report.reportType === 'OPERATION_LOG') {
        if (!operationRepo) throw new Error('Operation history repository is unavailable');
        persistenceResult = await adPromotionRepository.withTransaction(async queryable =>
          operationRepo.saveImportedOperations({
            shopId: report.metadata.shopId,
            campaignId: report.metadata.campaignId,
            operations: report.operations,
            queryable,
          }));
      } else {
        await adPromotionRepository.withTransaction(async queryable => {
          for (const entry of report.groups) {
            await adPromotionRepository.saveWithItems(entry.group, entry.items, { queryable });
          }
        });
      }
      res.status(201).json({ ok: true, persisted: true, ...scopedPreview, ...(persistenceResult || {}) });
    } catch (error) { next(error); }
  });

  router.get('/product-ads', async (req, res, next) => {
    try {
      const { shopIds, shopId } = resolveShopIdsParam(req.query);
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      const adType = String(req.query.ad_type || '').toLowerCase();
      if (!['manual', 'auto'].includes(adType)) throw new Error('ad_type must be manual or auto');
      const campaignTypeNormalized = adType === 'manual' ? 'MANUAL_PRODUCT_AD' : 'AUTO_PRODUCT_AD';
      const ids = await shopIdsForDetail(db, shopIds);
      const [campaigns, searchItemsByCampaign] = await Promise.all([
        collectForShops(ids, shop => queryRepository.listProductAdsOverview({ shopId: shop, startDate, endDate, adType })),
        collectSearchItemsForShops(ids, shop => queryRepository.listCampaignSearchItems({ shopId: shop, endDate, campaignTypeNormalized })),
      ]);
      const searchItems = searchItemsByCampaign;
      res.json({
        shopId, shopIds: ids, startDate, endDate, adType,
        campaigns: campaigns.map(campaign => ({
          ...campaign,
          searchItems: searchItems.get(`${campaign.shopId}:${Number(campaign.campaignId)}`) || [],
        })).sort((left, right) => Number(right.performance?.expense || 0) - Number(left.performance?.expense || 0)),
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/product-ads/:campaignId/items', async (req, res, next) => {
    try {
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const campaignId = positiveInt(req.params.campaignId, 'campaignId');
      const endDate = isoDate(req.query.end_date, 'end_date');
      const items = await queryRepository.listProductAdItems({ shopId, campaignId, endDate });
      res.json({ shopId, campaignId, endDate, items });
    } catch (error) {
      next(error);
    }
  });

  router.get('/product-ads/:campaignId/detail', async (req, res, next) => {
    try {
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const campaignId = positiveInt(req.params.campaignId, 'campaignId');
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      const adType = String(req.query.ad_type || '').toLowerCase();
      if (!['manual', 'auto'].includes(adType)) throw new Error('ad_type must be manual or auto');

      const campaigns = await queryRepository.listProductAdsOverview({ shopId, startDate, endDate, adType });
      const campaign = campaigns.find(row => row.campaignId === campaignId);
      if (!campaign) {
        res.status(404).json({ error: 'PRODUCT_AD_NOT_FOUND', message: `Campaign ${campaignId} is not a ${adType} Product Ad` });
        return;
      }

      const [latestSetting, items, daily, hourly, settingHistory, shopStrategy, itemPerformance] = await Promise.all([
        queryRepository.getLatestCampaignSetting({ shopId, campaignId }),
        queryRepository.listProductAdItems({ shopId, campaignId, endDate }),
        repository.loadCampaignDaily({ shopId, campaignId, startDate, endDate }),
        typeof repository.loadCampaignHourly === 'function'
          ? repository.loadCampaignHourly({ shopId, campaignId, startDate, endDate })
          : Promise.resolve([]),
        typeof queryRepository.getCampaignSettingHistory === 'function'
          ? queryRepository.getCampaignSettingHistory({ shopId, campaignId })
          : Promise.resolve([]),
        strategyRepository && typeof strategyRepository.getShopStrategy === 'function'
          ? strategyRepository.getShopStrategy(shopId)
          : Promise.resolve({ weeklyOrderReference: 25 }),
        typeof queryRepository.listCampaignItemPerformance === 'function'
          ? queryRepository.listCampaignItemPerformance({ shopId, campaignId, startDate, endDate })
          : Promise.resolve([]),
      ]);
      const recommendedRoiMap = items.length && typeof queryRepository.getLatestRecommendedRoiMap === 'function'
        ? await queryRepository.getLatestRecommendedRoiMap({ shopId, itemIds: items.map(item => item.itemId) })
        : new Map();

      let breakEvenRoas = 0;
      let breakEvenByItem = {};
      if (strategyRepository && typeof strategyRepository.getItemBreakEvenMap === 'function' && items.length) {
        const map = await strategyRepository.getItemBreakEvenMap({
          shopId,
          itemIds: items.map(item => item.itemId),
        });
        breakEvenByItem = Object.fromEntries(
          items.map(item => [String(item.itemId), Number(map.get(String(item.itemId)) || 0)]),
        );
        if (adType === 'manual' && items.length === 1) {
          breakEvenRoas = breakEvenByItem[String(items[0].itemId)] || 0;
        }
      }

      const raw = latestSetting && latestSetting.raw || {};
      const autoInfo = Array.isArray(raw.auto_product_ads_info) ? raw.auto_product_ads_info : [];
      const autoStatusMap = new Map(autoInfo.map(row => [String(row.item_id), row.status || null]));
      const detailedItems = items.map(item => ({
        ...item,
        autoProductStatus: autoStatusMap.get(String(item.itemId)) || null,
        breakEvenRoas: breakEvenByItem[String(item.itemId)] || 0,
        recommendedRoi: recommendedRoiMap.get(String(item.itemId)) || null,
      }));

      const performance = sumPerformance(daily);
      const diagnosis = productAdDiagnosis({
        performance,
        days: daysInclusive(startDate, endDate),
        targetRoas: latestSetting && latestSetting.targetRoas || campaign.targetRoas || 0,
        breakEvenRoas,
        weeklyOrderReference: Number(shopStrategy.weeklyOrderReference || 25),
        adType,
        itemCount: detailedItems.length,
      });

      res.json({
        shopId,
        campaignId,
        adType,
        startDate,
        endDate,
        campaign,
        latestSetting: latestSetting ? {
          status: latestSetting.status,
          biddingMethod: latestSetting.biddingMethod,
          campaignBudget: latestSetting.campaignBudget,
          targetRoas: latestSetting.targetRoas,
          observedAt: latestSetting.observedAt,
          adName: latestSetting.adName || campaign.adName || null,
          campaignPlacement: latestSetting.campaignPlacement || campaign.campaignPlacement || null,
          campaignDuration: latestSetting.campaignDuration || null,
          enhancedCpc: latestSetting.enhancedCpc ?? null,
          selectedKeywordCount: latestSetting.selectedKeywordCount || 0,
          selectedKeywords: latestSetting.selectedKeywords || [],
          discoveryAdLocations: latestSetting.discoveryAdLocations || [],
          itemIds: latestSetting.itemIds || [],
          adType: latestSetting.adType || campaign.adType || null,
          raw: latestSetting.raw || {},
        } : null,
        diagnosis,
        items: detailedItems,
        itemPerformance: Array.isArray(itemPerformance) ? itemPerformance : [],
        itemPerformanceAvailable: Array.isArray(itemPerformance) && itemPerformance.length > 0,
        itemPerformanceNote: Array.isArray(itemPerformance) && itemPerformance.length
          ? '商品级数据来自 Product Ads 日表现接口；Direct GMV 接口未返回，Direct ROAS/ACOS 按来源 ROAS 以花费加权汇总。'
          : '当前区间没有商品级广告表现数据。',
        settingHistory: Array.isArray(settingHistory) ? settingHistory : [],
        daily: daily.map(row => ({
          eventDate: String(row.event_date).slice(0, 10),
          performance: sumPerformance([row]),
        })),
        hourly: (Array.isArray(hourly) ? hourly : []).map(serializeHourlyRow),
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/campaigns/:campaignId/analysis', async (req, res, next) => {
    try {
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const campaignId = positiveInt(req.params.campaignId, 'campaignId');
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');

      const latest = await queryRepository.getLatestCampaignSetting({ shopId, campaignId });
      const targetRoas = req.query.target_roas === undefined
        ? (latest && Number(latest.targetRoas) > 0 ? Number(latest.targetRoas) : null)
        : (Number(req.query.target_roas) > 0 ? Number(req.query.target_roas) : null);
      const breakEvenRoas = Number(req.query.break_even_roas || 0);

      const analysis = await analyzeCampaignWindow({
        repository,
        strategyRepository,
        shopId,
        campaignId,
        startDate,
        endDate,
        targetRoas,
        breakEvenRoas,
        campaignBudget: latest && latest.campaignBudget,
        eventDateSet: eventSetForRange(startDate, endDate),
      });

      const ids = analysis.diagnosis.items.map(item => item.itemId).filter(Boolean);
      const [names, recommended, productCard, coverageContext, sellerEvidenceRows, dailyRows, hourlyRows, settingHistory, deletedItems] = await Promise.all([
        queryRepository.getCampaignItemNames({ shopId, itemIds: ids }),
        queryRepository.getLatestRecommendedRoiMap({ shopId, itemIds: ids }),
        queryRepository.getProductCardPeriodMap({ shopId, startDate, endDate, itemIds: ids }),
        queryRepository.getCampaignCoverageContext({ shopId, campaignId, startDate, endDate }),
        adPromotionRepository
          ? adPromotionRepository.list({ shopId, startDate, endDate, promotionType: 'SHOP_GMV_MAX', dataSource: 'MANUAL_IMPORT' })
          : [],
        repository.loadCampaignDaily({ shopId, campaignId, startDate, endDate }),
        typeof repository.loadCampaignHourly === 'function'
          ? repository.loadCampaignHourly({ shopId, campaignId, startDate, endDate })
          : Promise.resolve([]),
        typeof queryRepository.getCampaignSettingHistory === 'function'
          ? queryRepository.getCampaignSettingHistory({ shopId, campaignId })
          : Promise.resolve([]),
        typeof repository.loadGmsDeletedItems === 'function'
          ? repository.loadGmsDeletedItems({ shopId })
          : Promise.resolve([]),
      ]);
      const campaignSellerEvidence = aggregateGmsSellerEvidence(sellerEvidenceRows, startDate, endDate).get(campaignId) || null;
      const evidenceItems = campaignSellerEvidence?.items || {};
      analysis.diagnosis.items = analysis.diagnosis.items.map(item => ({
        ...item,
        ...(names.get(String(item.itemId)) || {}),
        recommendedRoi: recommended.get(String(item.itemId)) || null,
        productCard: productCard.get(String(item.itemId)) || null,
        voucherAmount: evidenceItems[String(item.itemId)]?.voucherAmount ?? null,
        voucheredSales: evidenceItems[String(item.itemId)]?.voucheredSales ?? null,
      }));
      if (campaignSellerEvidence) {
        analysis.diagnosis.campaign = {
          ...analysis.diagnosis.campaign,
          voucherAmount: campaignSellerEvidence.voucherAmount,
          voucheredSales: campaignSellerEvidence.voucheredSales,
        };
        analysis.sellerCentreEvidence = campaignSellerEvidence;
      }
      analysis.latestSetting = latest;
      analysis.dataQuality = evaluateItemCoverage({
        campaignExpense: analysis.diagnosis.campaign.expense,
        itemExpense: coverageContext.itemExpense,
        membershipCount: coverageContext.membershipCount,
        performanceItemCount: coverageContext.performanceItemCount,
      });
      analysis.dataQuality.storedItemCount = coverageContext.storedItemCount;
      analysis.daily = (Array.isArray(dailyRows) ? dailyRows : []).map(row => ({
        eventDate: String(row.event_date).slice(0, 10),
        performance: sumPerformance([row]),
      }));
      analysis.hourly = (Array.isArray(hourlyRows) ? hourlyRows : []).map(serializeHourlyRow);
      analysis.settingHistory = Array.isArray(settingHistory) ? settingHistory : [];
      analysis.deletedItems = (Array.isArray(deletedItems) ? deletedItems : [])
        .filter(item => item.campaignId == null || Number(item.campaignId) === campaignId);
      res.json(analysis);
    } catch (error) {
      next(error);
    }
  });

  router.post('/skill-jobs/campaigns/:campaignId', express.json({ limit: '32kb' }), async (req, res, next) => {
    try {
      if (typeof runSkillAnalysis !== 'function') throw new Error('Skill execution is not configured');
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      assertShopAccess(req, shopId);
      const campaignId = positiveInt(req.params.campaignId, 'campaignId');
      const startDate = isoDate(req.body && req.body.start_date, 'start_date');
      const endDate = isoDate(req.body && req.body.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      const language = normalizeReportLanguage(req.body && req.body.language);
      const job = skillJobManager.create({
        shopId, language,
        task: onProgress => runSkillAnalysis({
          shopId, campaignId, startDate, endDate, triggerType: 'MANUAL',
          triggerReason: req.body && req.body.reason ? String(req.body.reason).slice(0, 500) : null,
          outputLanguage: language, onProgress,
        }),
      });
      res.status(202).json({ job });
    } catch (error) { next(error); }
  });

  router.post('/skill-jobs/ad-groups', express.json({ limit: '32kb' }), async (req, res, next) => {
    try {
      if (typeof runAdGroupSkillAnalysis !== 'function') throw new Error('Ad Group Skill execution is not configured');
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      assertShopAccess(req, shopId);
      const promotionKey = String(req.body && req.body.promotion_key || '').trim();
      if (!promotionKey || promotionKey.length > 512) throw new Error('promotion_key is required');
      const startDate = isoDate(req.body && req.body.start_date, 'start_date');
      const endDate = isoDate(req.body && req.body.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      const language = normalizeReportLanguage(req.body && req.body.language);
      const job = skillJobManager.create({
        shopId, language,
        task: onProgress => runAdGroupSkillAnalysis({
          shopId, promotionKey, startDate, endDate, triggerType: 'MANUAL',
          triggerReason: req.body && req.body.reason ? String(req.body.reason).slice(0, 500) : null,
          outputLanguage: language, onProgress,
        }),
      });
      res.status(202).json({ job });
    } catch (error) { next(error); }
  });

  router.get('/skill-jobs/:jobId', (req, res, next) => {
    try {
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      assertShopAccess(req, shopId);
      const job = skillJobManager.get(req.params.jobId, { shopId });
      if (!job) return res.status(404).json({ error: 'SKILL_JOB_NOT_FOUND' });
      res.json({ job });
    } catch (error) { next(error); }
  });

  router.post('/ad-groups/skill-report', express.json({ limit: '32kb' }), async (req, res, next) => {
    try {
      if (typeof runAdGroupSkillAnalysis !== 'function') throw new Error('Ad Group Skill execution is not configured');
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const promotionKey = String(req.body && req.body.promotion_key || '').trim();
      if (!promotionKey || promotionKey.length > 512) throw new Error('promotion_key is required');
      const startDate = isoDate(req.body && req.body.start_date, 'start_date');
      const endDate = isoDate(req.body && req.body.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      const result = await runAdGroupSkillAnalysis({
        shopId,
        promotionKey,
        startDate,
        endDate,
        triggerType: 'MANUAL',
        triggerReason: req.body && req.body.reason ? String(req.body.reason).slice(0, 500) : null,
      });
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get('/ad-groups/skill-report', async (req, res, next) => {
    try {
      if (!skillReportRepository) throw new Error('Skill report repository is not configured');
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      assertShopAccess(req, shopId);
      const promotionKey = String(req.query.promotion_key || '').trim();
      if (!promotionKey || promotionKey.length > 512) throw new Error('promotion_key is required');
      const startDate = req.query.start_date ? isoDate(req.query.start_date, 'start_date') : null;
      const endDate = req.query.end_date ? isoDate(req.query.end_date, 'end_date') : null;
      if ((startDate && !endDate) || (!startDate && endDate)) throw new Error('start_date and end_date must be supplied together');
      if (startDate && startDate > endDate) throw new Error('start_date must be <= end_date');
      const row = await skillReportRepository.latest({
        shopId,
        promotionKey,
        completedOnly: true,
        periodStart: startDate,
        periodEnd: endDate,
      });
      if (!row) return res.status(404).json({ error: 'SKILL_REPORT_NOT_FOUND' });
      res.json({
        id: row.id,
        shopId: Number(row.shop_id),
        campaignId: row.campaign_id,
        period: { startDate: String(row.period_start).slice(0,10), endDate: String(row.period_end).slice(0,10) },
        generatedAt: row.generated_at,
        report: row.report_json,
        context: {
          maturity: row.maturity_json || null,
          timeContext: row.time_context_json || null,
          itemCurrentWindow: row.item_current_window_json || null,
          campaignMetrics: row.campaign_metrics_json || null,
          dataQuality: row.data_quality_json || null,
          campaign: row.campaign_context_json || null,
        },
      });
    } catch (error) { next(error); }
  });

  router.get('/ad-groups/operations', async (req, res, next) => {
    try {
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      assertShopAccess(req, shopId);
      const groupStartDate = isoDate(req.query.group_start_date, 'group_start_date');
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      const itemCountRaw = req.query.item_count;
      const itemCount = itemCountRaw === undefined || itemCountRaw === '' ? null : Number(itemCountRaw);
      if (itemCount !== null && (!Number.isSafeInteger(itemCount) || itemCount < 0)) throw new Error('item_count must be a non-negative integer');
      if (!queryRepository || typeof queryRepository.resolveAdGroupOperationCampaign !== 'function') {
        throw new Error('Ad Group operation history is unavailable');
      }
      const link = await queryRepository.resolveAdGroupOperationCampaign({ shopId, groupStartDate, itemCount });
      const operations = link.campaignId && typeof queryRepository.loadCampaignOperations === 'function'
        ? await queryRepository.loadCampaignOperations({ shopId, campaignId: link.campaignId, startDate, endDate })
        : [];
      res.json({
        shopId,
        groupStartDate,
        startDate,
        endDate,
        operationCampaignId: link.campaignId || null,
        match: link.match,
        candidates: link.candidates || [],
        operations,
      });
    } catch (error) { next(error); }
  });

  router.get('/campaigns/:campaignId/skill-report', async (req, res, next) => {
    try {
      if (!skillReportRepository) throw new Error('Skill report repository is not configured');
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const campaignId = positiveInt(req.params.campaignId, 'campaignId');
      const report = await skillReportRepository.latest({ shopId, campaignId });
      if (!report) {
        res.status(404).json({ error: 'SKILL_REPORT_NOT_FOUND' });
        return;
      }
      res.json(report);
    } catch (error) {
      next(error);
    }
  });

  router.post('/campaigns/:campaignId/skill-report', express.json({ limit: '32kb' }), async (req, res, next) => {
    try {
      if (typeof runSkillAnalysis !== 'function') throw new Error('Skill execution is not configured');
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const campaignId = positiveInt(req.params.campaignId, 'campaignId');
      const startDate = isoDate(req.body && req.body.start_date, 'start_date');
      const endDate = isoDate(req.body && req.body.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      const result = await runSkillAnalysis({
        shopId,
        campaignId,
        startDate,
        endDate,
        triggerType: 'MANUAL',
        triggerReason: req.body && req.body.reason ? String(req.body.reason).slice(0, 500) : null,
      });
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get('/items/:itemId/timeline', async (req, res, next) => {
    try {
      const shopId = positiveInt(req.query.shop_id, 'shop_id');
      const itemId = positiveInt(req.params.itemId, 'itemId');
      const startDate = isoDate(req.query.start_date, 'start_date');
      const endDate = isoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      const events = await queryRepository.getItemTimeline({
        shopId, itemId, startDate, endDate,
      });
      res.json({ shopId, itemId, startDate, endDate, events });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

function serializeHourlyRow(row) {
  const impressions = Number(row.impressions || 0);
  const clicks = Number(row.clicks || 0);
  const expense = row.expense == null ? null : Number(row.expense);
  const broadGmv = row.broad_gmv == null ? null : Number(row.broad_gmv);
  const directGmv = row.direct_gmv == null ? null : Number(row.direct_gmv);
  const broadOrders = Number(row.broad_orders || 0);
  const directOrders = Number(row.direct_orders || 0);
  const optNum = value => (value == null ? null : Number(value));
  return {
    eventDate: String(row.event_date || '').slice(0, 10),
    hour: Number(row.hour),
    impressions,
    clicks,
    ctr: impressions ? clicks / impressions : 0,
    expense,
    cpc: expense != null && clicks ? expense / clicks : null,
    broadGmv,
    broadOrders,
    broadUnits: optNum(row.broad_units),
    broadRoas: expense && broadGmv != null ? broadGmv / expense : null,
    broadCvr: optNum(row.broad_cvr) ?? (clicks ? broadOrders / clicks : null),
    broadAcos: optNum(row.broad_acos) ?? (expense != null && broadGmv ? expense / broadGmv : null),
    directGmv,
    directOrders,
    directUnits: optNum(row.direct_units),
    directRoas: row.direct_roas != null
      ? Number(row.direct_roas)
      : (expense && directGmv != null ? directGmv / expense : null),
    directCvr: optNum(row.direct_cvr) ?? (clicks ? directOrders / clicks : null),
    directAcos: optNum(row.direct_acos) ?? (directGmv != null && expense != null && directGmv ? expense / directGmv : null),
    costPerConversion: optNum(row.cost_per_conversion) ?? (expense != null && broadOrders ? expense / broadOrders : null),
    costPerDirectConversion: optNum(row.cost_per_direct_conversion) ?? (expense != null && directOrders ? expense / directOrders : null),
    syncedAt: row.synced_at || null,
  };
}

module.exports = {
  positiveInt,
  isoDate,
  optionalCode,
  sourceEvidenceMetric,
  aggregateGmsSellerEvidence,
  parseShopIds,
  eventMixForRange,
  comparisonContext,
  eventSetForRange,
  storeDetailMetrics,
  addSkuPeriodComparison,
  skuContributionSummary,
  serializeHourlyRow,
  createShopeeAnalyticsRouter,
};
