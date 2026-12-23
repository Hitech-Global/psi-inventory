'use strict';

const express = require('express');
const { ShopeeProductAdsShopRepository, summarizeProductAdsRows } = require('./product-ads-shop-repository');
const { ShopeeProductAdsOverviewEvidenceRepository } = require('./product-ads-overview-evidence');
const { normalizeShopProductAdsPayload } = require('./sync-product-ads-overview');
const { ExchangeRateRepository } = require('./exchange-rate-repository');
const { buildRateMap, convertToCny, fxMeta } = require('./exchange-rate-service');
const { resolveShopCurrency } = require('./shop-currency');

function requirePositiveInt(value, name) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
  return n;
}

function requireShopIds(query) {
  if (query.shop_id && query.shop_ids) throw new Error('Use either shop_id or shop_ids, not both');
  if (query.shop_ids !== undefined) {
    const ids = String(query.shop_ids).split(',').map(value => requirePositiveInt(value.trim(), 'shop_ids'));
    const unique = [...new Set(ids)];
    if (!unique.length || unique.length > 100) throw new Error('shop_ids must contain between 1 and 100 shop IDs');
    return { shopIds: unique, shopId: unique.length === 1 ? unique[0] : null, multi: unique.length > 1 };
  }
  const shopId = requirePositiveInt(query.shop_id, 'shop_id');
  return { shopIds: [shopId], shopId, multi: false };
}

const MONEY_FIELDS = ['directGmv', 'broadGmv', 'expense', 'voucherAmount', 'voucheredSales'];
const DERIVED_MONEY_FIELDS = [
  'cpc', 'costPerConversion', 'costPerDirectConversion', 'directRoas', 'broadRoas', 'directAcos', 'broadAcos',
];

function convertMoneyFields(row, currency, rateMap, missing) {
  if (!row) return row;
  const converted = { ...row };
  for (const field of MONEY_FIELDS) {
    if (converted[field] !== null && converted[field] !== undefined) {
      converted[field] = convertToCny(converted[field], currency, rateMap, missing);
    }
  }
  return converted;
}

function maskIncompleteFxRows(rows, missing) {
  if (!missing.size) return rows;
  return rows.map(row => {
    const masked = { ...row };
    for (const field of [...MONEY_FIELDS, ...DERIVED_MONEY_FIELDS]) masked[field] = null;
    return masked;
  });
}

function aggregateDailyRows(rows) {
  const byDate = new Map();
  for (const row of rows) {
    if (!byDate.has(row.eventDate)) byDate.set(row.eventDate, []);
    byDate.get(row.eventDate).push(row);
  }
  return [...byDate.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([eventDate, group]) => ({
    ...summarizeProductAdsRows(group),
    eventDate,
    shopCount: new Set(group.map(row => Number(row.shopId)).filter(Boolean)).size,
  }));
}

function aggregateHourlyRows(rows) {
  const byHour = new Map();
  for (const row of rows) {
    if (!byHour.has(row.hour)) byHour.set(row.hour, []);
    byHour.get(row.hour).push(row);
  }
  return [...byHour.entries()].sort(([left], [right]) => left - right).map(([hour, group]) => ({
    ...summarizeProductAdsRows(group),
    hour,
    latestEventDate: group.map(row => row.latestEventDate).filter(Boolean).sort().at(-1) || null,
    lastSyncedAt: group.map(row => row.lastSyncedAt).filter(Boolean).sort().at(-1) || null,
  }));
}

function aggregateAttribution(rows, currencyByShop, rateMap, missing) {
  const result = {
    productAds: { expense: 0, impressions: 0, clicks: 0 },
    gms: { expense: 0, impressions: 0, clicks: 0 },
  };
  for (const row of rows) {
    const bucket = result[row.campaignType] || result.productAds;
    bucket.expense += convertToCny(row.expense, currencyByShop.get(row.shopId), rateMap, missing) || 0;
    bucket.impressions += row.impressions;
    bucket.clicks += row.clicks;
  }
  if (missing.size) {
    result.productAds.expense = null;
    result.gms.expense = null;
  }
  return result;
}

function aggregateExactEvidence(exactEvidence, shopIds, currencyByShop, rateMap, missing) {
  if (!Array.isArray(exactEvidence)) return exactEvidence || null;
  const byShop = new Map(exactEvidence.map(row => [Number(row.shop_id), row]));
  if (shopIds.some(shopId => !byShop.has(shopId))) return null;
  const result = { source_format: 'MULTI_SHOP_SELLER_CENTRE_EVIDENCE', source_ref: null };
  for (const field of ['add_to_cart', 'voucher_amount', 'vouchered_sales']) {
    const values = shopIds.map(shopId => evidenceNumber(byShop.get(shopId), field));
    if (!values.every(value => value !== null)) {
      result[field] = null;
    } else if (field === 'add_to_cart') {
      result[field] = values.reduce((sum, value) => sum + value, 0);
    } else {
      const converted = values.map((value, index) => convertToCny(value, currencyByShop.get(shopIds[index]), rateMap, missing));
      result[field] = missing.size ? null : converted.reduce((sum, value) => sum + value, 0);
    }
  }
  const clicks = shopIds.reduce((sum, shopId) => sum + Number(byShop.get(shopId).clicks || 0), 0);
  result.add_to_cart_rate = result.add_to_cart !== null && clicks > 0 ? result.add_to_cart / clicks : null;
  return result;
}

function requireIsoDate(value, name) {
  const raw = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error(`${name} must be YYYY-MM-DD`);
  return raw;
}

function dateOnlyIso(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') {
    const match = value.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const raw = String(value);
  const match = raw.match(/(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const year = parsed.getFullYear();
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const day = String(parsed.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return raw.slice(0, 10);
}

function addIsoDays(value, amount) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function dateCoverage(startDate, endDate, rows = []) {
  const available = new Set(rows.map(row => dateOnlyIso(row.eventDate ?? row.event_date)).filter(Boolean));
  const expectedDates = [];
  for (let date = startDate; date <= endDate; date = addIsoDays(date, 1)) expectedDates.push(date);
  const missingDates = expectedDates.filter(date => !available.has(date));
  return {
    expectedDays: expectedDates.length,
    availableDays: expectedDates.length - missingDates.length,
    missingDays: missingDates.length,
    missingDates,
    complete: missingDates.length === 0,
  };
}

function rawOptional(raw, names) {
  for (const name of names) {
    const value = raw && raw[name];
    if (value !== null && value !== undefined && value !== '') {
      const n = Number(value);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function serializeRow(row) {
  const impressions = Number(row.impressions || 0);
  const clicks = Number(row.clicks || 0);
  const directOrders = Number(row.direct_orders || 0);
  const broadOrders = Number(row.broad_orders || 0);
  const directGmv = row.direct_gmv == null ? null : Number(row.direct_gmv);
  const broadGmv = row.broad_gmv == null ? null : Number(row.broad_gmv);
  const expense = row.expense == null ? null : Number(row.expense);
  const raw = row.raw_json && typeof row.raw_json === 'object' ? row.raw_json : {};
  const addToCart = rawOptional(raw, ['add_to_cart','add_to_cart_count']);
  const voucherAmount = rawOptional(raw, ['voucher_amount']);
  const voucheredSales = rawOptional(raw, ['vouchered_sales']);
  return {
    shopId:Number(row.shop_id), eventDate:dateOnlyIso(row.event_date), impressions, clicks,
    ctr: impressions ? clicks / impressions : 0,
    directOrders, broadOrders, directUnits:Number(row.direct_units || 0), broadUnits:Number(row.broad_units || 0),
    directCvr: clicks ? directOrders / clicks : 0, broadCvr: clicks ? broadOrders / clicks : 0,
    directGmv, broadGmv, expense, cpc: clicks && expense != null ? expense / clicks : null,
    costPerConversion: row.cost_per_conversion == null ? (broadOrders && expense != null ? expense / broadOrders : null) : Number(row.cost_per_conversion),
    costPerDirectConversion: row.cost_per_direct_conversion == null ? (directOrders && expense != null ? expense / directOrders : null) : Number(row.cost_per_direct_conversion),
    directRoas: row.direct_roas == null ? (expense && directGmv != null ? directGmv / expense : null) : Number(row.direct_roas),
    broadRoas: row.broad_roas == null ? (expense && broadGmv != null ? broadGmv / expense : null) : Number(row.broad_roas),
    directAcos: expense != null && directGmv ? expense / directGmv : null, broadAcos: expense != null && broadGmv ? expense / broadGmv : null,
    addToCart, addToCartRate: addToCart == null ? null : (clicks ? addToCart / clicks : 0),
    voucherAmount, voucheredSales, syncedAt:row.synced_at || null,
  };
}

function evidenceNumber(row, key) {
  const value = row && row[key];
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function applyOverviewEvidence(row, evidence) {
  if (!evidence) return row;
  const addToCart = evidenceNumber(evidence, 'add_to_cart');
  const addToCartRate = evidenceNumber(evidence, 'add_to_cart_rate');
  const voucherAmount = evidenceNumber(evidence, 'voucher_amount');
  const voucheredSales = evidenceNumber(evidence, 'vouchered_sales');
  return {
    ...row,
    addToCart: addToCart ?? row.addToCart,
    addToCartRate: addToCartRate ?? (addToCart != null && row.clicks ? addToCart / row.clicks : row.addToCartRate),
    voucherAmount: voucherAmount ?? row.voucherAmount,
    voucheredSales: voucheredSales ?? row.voucheredSales,
    supplementalSource: evidence.source_format || null,
    supplementalSourceRef: evidence.source_ref || null,
  };
}

function evidenceCoverage(rows, expectedDays, exactEvidence = null) {
  const config = {
    addToCart: 'addToCart', addToCartRate: 'addToCartRate',
    voucherAmount: 'voucherAmount', voucheredSales: 'voucheredSales',
  };
  return Object.fromEntries(Object.entries(config).map(([name, field]) => {
    const exactKey = name.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
    const exactValue = evidenceNumber(exactEvidence, exactKey);
    const availableDays = rows.filter(row => row[field] !== null && row[field] !== undefined).length;
    return [name, {
      expectedDays,
      availableDays,
      complete: exactValue !== null || (expectedDays > 0 && availableDays === expectedDays),
      exactRange: exactValue !== null,
      source: exactValue !== null ? exactEvidence.source_format : (availableDays ? 'DAILY_EVIDENCE' : 'UNAVAILABLE'),
    }];
  }));
}

function maskIncompleteSupplementalSummary(summary, supplementalCoverage) {
  const result = { ...summary };
  for (const key of ['addToCart','addToCartRate','voucherAmount','voucheredSales']) {
    if (!supplementalCoverage?.[key]?.complete) result[key] = null;
  }
  return result;
}

const RECON_FIELDS = [
  'impressions', 'clicks', 'ctr', 'directOrders', 'broadOrders', 'directUnits', 'broadUnits',
  'directCvr', 'broadCvr', 'directGmv', 'broadGmv', 'expense', 'cpc', 'costPerConversion',
  'costPerDirectConversion', 'directRoas', 'broadRoas', 'directAcos', 'broadAcos',
];

function equivalentNumber(left, right, tolerance = 1e-9) {
  if (left == null && right == null) return true;
  if (left == null || right == null) return false;
  return Math.abs(Number(left) - Number(right)) <= tolerance;
}

function reconcileRows(rawRows, dbRows, startDate, endDate) {
  const rawMap = new Map(rawRows
    .map(row => ({ ...row, eventDate: dateOnlyIso(row.eventDate) }))
    .filter(row => row.eventDate >= startDate && row.eventDate <= endDate)
    .map(row => [row.eventDate, row]));
  const dbMap = new Map(dbRows
    .map(row => ({ ...row, eventDate: dateOnlyIso(row.eventDate) }))
    .map(row => [row.eventDate, row]));
  const dates = Array.from(new Set([...rawMap.keys(), ...dbMap.keys()])).sort();
  const mismatches = [];
  for (const date of dates) {
    const raw = rawMap.get(date);
    const db = dbMap.get(date);
    if (!raw || !db) {
      mismatches.push({ date, field: 'ROW', raw: Boolean(raw), db: Boolean(db) });
      continue;
    }
    for (const field of RECON_FIELDS) {
      if (!equivalentNumber(raw[field], db[field])) {
        mismatches.push({ date, field, raw: raw[field] ?? null, db: db[field] ?? null });
      }
    }
  }
  return {
    rawDays: rawMap.size,
    dbDays: dbMap.size,
    mismatchCount: mismatches.length,
    match: mismatches.length === 0,
    mismatches,
  };
}

function createProductAdsV2Router({ pool }) {
  const router = express.Router();
  const repository = new ShopeeProductAdsShopRepository({ pool });
  const evidenceRepository = new ShopeeProductAdsOverviewEvidenceRepository({ pool });

  router.get('/product-ads/overview', async (req, res, next) => {
    try {
      const { shopId, shopIds, multi } = requireShopIds(req.query);
      const startDate = requireIsoDate(req.query.start_date, 'start_date');
      const endDate = requireIsoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');
      const includeStatus = req.query.include_status !== '0' && req.query.include_status !== 'false';
      const [dbRows, evidenceRows, exactEvidenceRows, attributionResult, hourlyResult, dataStatus, shopCurrencies, rateRows] = await Promise.all([
        repository.list({ shopId, shopIds, startDate, endDate }),
        evidenceRepository.list({ shopId, shopIds, startDate, endDate }),
        evidenceRepository.findExact({ shopId, shopIds, startDate, endDate }),
        repository.attribution({ shopId, shopIds, startDate, endDate, byShop: multi }),
        repository.hourlySummary({ shopId, shopIds, startDate, endDate, byShop: multi }),
        includeStatus ? repository.dataStatus({ shopId, shopIds, startDate, endDate }) : Promise.resolve(null),
        repository.listShopCurrencies({ shopIds }),
        multi ? new ExchangeRateRepository({ pool }).listRates() : Promise.resolve([]),
      ]);
      const currencyByShop = new Map(shopCurrencies.map(row => [row.shopId, resolveShopCurrency(row)]));
      const rateMap = buildRateMap(rateRows);
      const missing = new Set();
      const priority = { SHOPEE_PRODUCT_ADS_OVERVIEW_EXPORT: 1, USER_VERIFIED_SCREENSHOT: 2 };
      const dailyEvidence = new Map();
      evidenceRows
        .filter(row => row.granularity === 'DAY' && row.period_start === row.period_end)
        .sort((a, b) => (priority[a.source_format] || 9) - (priority[b.source_format] || 9) || new Date(b.imported_at) - new Date(a.imported_at))
        .forEach(row => {
          const key = `${Number(row.shop_id)}|${row.period_start}`;
          if (!dailyEvidence.has(key)) dailyEvidence.set(key, row);
        });
      let rows = dbRows.map(serializeRow).map(row => applyOverviewEvidence(row, dailyEvidence.get(`${Number(row.shopId)}|${row.eventDate}`)));
      if (multi) rows = rows.map(row => convertMoneyFields(row, currencyByShop.get(Number(row.shopId)), rateMap, missing));
      const coverage = dateCoverage(startDate, endDate, rows);
      const daily = multi ? aggregateDailyRows(rows) : rows;
      const baseSummary = summarizeProductAdsRows(daily);
      const exactEvidence = multi ? aggregateExactEvidence(exactEvidenceRows, shopIds, currencyByShop, rateMap, missing) : exactEvidenceRows;
      const supplementalCoverage = evidenceCoverage(daily, coverage.expectedDays, exactEvidence);
      const evidenceSummary = exactEvidence ? applyOverviewEvidence(baseSummary, exactEvidence) : baseSummary;
      let summary = maskIncompleteSupplementalSummary(evidenceSummary, supplementalCoverage);
      let hourly = multi ? aggregateHourlyRows(hourlyResult.map(row => convertMoneyFields(row, currencyByShop.get(row.shopId), rateMap, missing))) : hourlyResult;
      const attribution = multi ? aggregateAttribution(attributionResult, currencyByShop, rateMap, missing) : attributionResult;
      if (multi && missing.size) {
        daily.splice(0, daily.length, ...maskIncompleteFxRows(daily, missing));
        hourly = maskIncompleteFxRows(hourly, missing);
        summary = maskIncompleteFxRows([summary], missing)[0];
      }
      const shopExpense = Number(summary.expense || 0);
      const shopImpressions = Number(summary.impressions || 0);
      const attributed = { productAds: attribution.productAds, gms: attribution.gms };
      const unattributed = {
        expense: missing.size ? null : Math.max(0, shopExpense - Number(attributed.productAds.expense || 0) - Number(attributed.gms.expense || 0)),
        impressions: Math.max(0, shopImpressions - attributed.productAds.impressions - attributed.gms.impressions),
      };
      const shopsWithData = [...new Set(rows.map(row => Number(row.shopId)).filter(Boolean))].sort((a, b) => a - b);
      const displayCurrency = multi ? 'CNY' : (currencyByShop.get(shopId) || resolveShopCurrency(shopCurrencies[0]) || null);
      res.json({
        shopId: multi ? null : shopId,
        shopIds,
        shopCount: shopIds.length,
        scope: multi ? 'ALL_SELECTED_SHOPS' : 'SINGLE_SHOP',
        displayCurrency,
        fx: multi ? fxMeta(rateMap, missing) : null,
        startDate,
        endDate,
        source: 'SHOPEE_API_ALL_CPC_DAILY',
        sourceEndpoint: '/api/v2/ads/get_all_cpc_ads_daily_performance',
        sourceScope: multi ? 'MULTI_SHOP_LEVEL_CPC_ADS' : 'SHOP_LEVEL_CPC_ADS',
        supplementalSource: 'SELLER_CENTRE_EVIDENCE_WHEN_AVAILABLE',
        dataAvailable: rows.length > 0,
        coverage,
        shopCoverage: {
          selectedShopCount: shopIds.length,
          shopsWithDataCount: shopsWithData.length,
          shopsWithData,
          shopsWithoutData: shopIds.filter(id => !shopsWithData.includes(id)),
        },
        dataStatus: dataStatus ? { ...dataStatus, shopCount: shopIds.length } : null,
        supplementalCoverage,
        exactEvidence: exactEvidence ? { sourceFormat: exactEvidence.source_format, sourceRef: exactEvidence.source_ref, importedAt: exactEvidence.imported_at } : null,
        attribution: { ...attributed, unattributed },
        daily,
        hourly,
        summary,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/product-ads/overview/reconciliation', async (req, res, next) => {
    try {
      const shopId = requirePositiveInt(req.query.shop_id, 'shop_id');
      const startDate = requireIsoDate(req.query.start_date, 'start_date');
      const endDate = requireIsoDate(req.query.end_date, 'end_date');
      if (startDate > endDate) throw new Error('start_date must be <= end_date');

      const [snapshotResult, dbRows] = await Promise.all([
        pool.query(
          `SELECT id,response_json,synced_at,event_date_from::text AS event_date_from,event_date_to::text AS event_date_to
           FROM shopee_raw_api_snapshots
           WHERE endpoint_key='adsAllCpcDailyPerformance'
             AND shop_id=$1
             AND event_date_from <= $2::date
             AND event_date_to >= $3::date
           ORDER BY synced_at DESC
           LIMIT 1`,
          [shopId, startDate, endDate],
        ),
        repository.list({ shopId, startDate, endDate }),
      ]);

      const snapshot = snapshotResult.rows[0] || null;
      if (!snapshot) {
        res.status(404).json({
          error: 'PRODUCT_CARD_RAW_SNAPSHOT_NOT_FOUND',
          shopId,
          startDate,
          endDate,
          message: 'No raw Product Card API snapshot fully covers the requested period.',
        });
        return;
      }

      const rawRows = normalizeShopProductAdsPayload(snapshot.response_json);
      const serializedDbRows = dbRows.map(serializeRow);
      const reconciliation = reconcileRows(rawRows, serializedDbRows, startDate, endDate);
      res.json({
        shopId,
        startDate,
        endDate,
        source: 'SHOPEE_API_ALL_CPC_DAILY',
        snapshot: {
          id: Number(snapshot.id),
          syncedAt: snapshot.synced_at,
          eventDateFrom: dateOnlyIso(snapshot.event_date_from),
          eventDateTo: dateOnlyIso(snapshot.event_date_to),
        },
        reconciliation,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

module.exports = {
  createProductAdsV2Router,
  dateOnlyIso,
  serializeRow,
  applyOverviewEvidence,
  evidenceCoverage,
  maskIncompleteSupplementalSummary,
  dateCoverage,
  reconcileRows,
  equivalentNumber,
  requireShopIds,
  convertMoneyFields,
  aggregateDailyRows,
  aggregateHourlyRows,
  aggregateAttribution,
  aggregateExactEvidence,
};
