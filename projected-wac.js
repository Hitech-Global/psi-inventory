'use strict';

const WEEKDAY_COUNT = 7;

function normalizeYmd(value) {
  const match = String(value || '').trim().slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
  return match[0];
}

function formatLocalYmd(value) {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  if (!Number.isFinite(date.getTime())) return '';
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
}

function shiftYmd(value, offsetDays) {
  const ymd = normalizeYmd(value);
  if (!ymd) return '';
  const date = new Date(ymd + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + (Number(offsetDays) || 0));
  return date.toISOString().slice(0, 10);
}

function weekdayIndex(value) {
  const ymd = normalizeYmd(value);
  if (!ymd) return -1;
  return new Date(ymd + 'T00:00:00Z').getUTCDay();
}

function listWeekdayCounts(startDate, endDate) {
  const start = normalizeYmd(startDate);
  const end = normalizeYmd(endDate);
  const counts = Array(WEEKDAY_COUNT).fill(0);
  if (!start || !end || start > end) return counts;
  const startMs = Date.parse(start + 'T00:00:00Z');
  const endMs = Date.parse(end + 'T00:00:00Z');
  const totalDays = Math.floor((endMs - startMs) / 86400000) + 1;
  if (!Number.isFinite(totalDays) || totalDays <= 0) return counts;
  const fullWeeks = Math.floor(totalDays / WEEKDAY_COUNT);
  counts.fill(fullWeeks);
  const remainder = totalDays % WEEKDAY_COUNT;
  const firstWeekday = new Date(startMs).getUTCDay();
  for (let offset = 0; offset < remainder; offset += 1) {
    counts[(firstWeekday + offset) % WEEKDAY_COUNT] += 1;
  }
  return counts;
}

/**
 * Build a normalized weekday profile from actual daily sales.
 * The order-forecast monthly average remains the demand total; historical sales
 * only determine how that total is distributed across weekdays.
 */
function buildWeekdaySalesWeights(rows, startDate, endDate, smoothingRatio = 0.05) {
  const start = normalizeYmd(startDate);
  const end = normalizeYmd(endDate);
  const dayCounts = listWeekdayCounts(start, end);
  const periodDays = dayCounts.reduce((sum, count) => sum + count, 0);
  const totalsBySku = new Map();

  (Array.isArray(rows) ? rows : []).forEach(row => {
    const skuCode = String(row && row.sku_code || '').trim();
    const date = normalizeYmd(row && (row.sale_date || row.normalized_order_date || row.order_date));
    const qty = Number(row && row.qty);
    const weekday = weekdayIndex(date);
    if (!skuCode || !date || !start || !end || date < start || date > end || weekday < 0 || !Number.isFinite(qty) || qty <= 0) return;
    let totals = totalsBySku.get(skuCode);
    if (!totals) {
      totals = Array(WEEKDAY_COUNT).fill(0);
      totalsBySku.set(skuCode, totals);
    }
    totals[weekday] += qty;
  });

  const profiles = new Map();
  totalsBySku.forEach((weekdayTotals, skuCode) => {
    const totalSales = weekdayTotals.reduce((sum, qty) => sum + qty, 0);
    const globalDailyAverage = periodDays > 0 ? totalSales / periodDays : 0;
    if (totalSales <= 0 || dayCounts.some(count => count <= 0)) {
      profiles.set(skuCode, Array(WEEKDAY_COUNT).fill(1));
      return;
    }
    const smoothing = globalDailyAverage * Math.max(0, Number(smoothingRatio) || 0);
    const weekdayAverages = weekdayTotals.map((qty, index) => (qty / dayCounts[index]) + smoothing);
    const meanWeekdayAverage = weekdayAverages.reduce((sum, value) => sum + value, 0) / WEEKDAY_COUNT;
    profiles.set(
      skuCode,
      meanWeekdayAverage > 0
        ? weekdayAverages.map(value => value / meanWeekdayAverage)
        : Array(WEEKDAY_COUNT).fill(1)
    );
  });

  return profiles;
}

function normalizeWeekdayWeights(weights) {
  if (!Array.isArray(weights) || weights.length !== WEEKDAY_COUNT) return Array(WEEKDAY_COUNT).fill(1);
  const normalized = weights.map(value => {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : 1;
  });
  const mean = normalized.reduce((sum, value) => sum + value, 0) / WEEKDAY_COUNT;
  return mean > 0 ? normalized.map(value => value / mean) : Array(WEEKDAY_COUNT).fill(1);
}

/**
 * Forecast demand from startDate through endDate, both inclusive.
 * A 30-day-normalized monthly forecast is distributed by the weekday weights.
 */
function forecastDemandForDateRange(monthlyAverage, weekdayWeights, startDate, endDate) {
  const monthly = Number(monthlyAverage);
  const start = normalizeYmd(startDate);
  const end = normalizeYmd(endDate);
  if (!Number.isFinite(monthly) || monthly < 0 || !start || !end || start > end) return 0;
  const weights = normalizeWeekdayWeights(weekdayWeights);
  const baseDaily = monthly / 30;
  const dayCounts = listWeekdayCounts(start, end);
  let weightedDays = 0;
  for (let weekday = 0; weekday < WEEKDAY_COUNT; weekday += 1) {
    weightedDays += dayCounts[weekday] * weights[weekday];
  }
  return baseDaily * weightedDays;
}

/**
 * Simulate stock consumption and sequential inbound batches.
 * All scheduled batches use the same price-scheme new Landing Cost value.
 * Sales demand that cannot be fulfilled during a stockout is not backlogged.
 */
function simulateProjectedWac(options = {}) {
  const startDate = normalizeYmd(options.startDate);
  const hasMonthlyForecast = options.monthlyForecast !== null && options.monthlyForecast !== undefined && options.monthlyForecast !== '';
  const monthlyForecast = hasMonthlyForecast ? Number(options.monthlyForecast) : NaN;
  const hasIncomingUnitCost = options.incomingUnitCost !== null && options.incomingUnitCost !== undefined && options.incomingUnitCost !== '';
  const incomingUnitCost = hasIncomingUnitCost ? Number(options.incomingUnitCost) : NaN;
  let stockQty = Math.max(0, Number(options.currentStockQty) || 0);
  const hasCurrentWacInput = options.currentWac !== null && options.currentWac !== undefined && options.currentWac !== '';
  let currentWac = hasCurrentWacInput ? Number(options.currentWac) : NaN;
  const hasCurrentWac = Number.isFinite(currentWac) && currentWac >= 0;
  const normalizedBatches = (Array.isArray(options.batches) ? options.batches : [])
    .map(batch => ({
      batch_id: String(batch && batch.batch_id || ''),
      batch_no: String(batch && batch.batch_no || ''),
      ci_no: String(batch && batch.ci_no || ''),
      warehouse: String(batch && batch.warehouse || ''),
      eta_date: normalizeYmd(batch && batch.eta_date),
      quantity: Math.max(0, Number(batch && batch.quantity) || 0),
      quantity_unknown: !!(batch && batch.quantity_unknown)
    }))
    .sort((left, right) => left.eta_date.localeCompare(right.eta_date) || left.batch_no.localeCompare(right.batch_no));
  const unestimatedBatches = normalizedBatches.filter(batch =>
    batch.quantity_unknown || !batch.eta_date || batch.quantity <= 0
  );
  const batches = normalizedBatches.filter(batch =>
    !batch.quantity_unknown && batch.eta_date && batch.quantity > 0
  );

  const base = {
    current_stock_qty: stockQty,
    current_wac: hasCurrentWac ? currentWac : null,
    monthly_forecast: Number.isFinite(monthlyForecast) && monthlyForecast >= 0 ? monthlyForecast : null,
    incoming_unit_cost: Number.isFinite(incomingUnitCost) && incomingUnitCost >= 0 ? incomingUnitCost : null,
    batches: [],
    unestimated_batches: unestimatedBatches,
    unestimated_batch_count: unestimatedBatches.length,
    projected_wac: null,
    next_projected_wac: null,
    remaining_stock_qty: stockQty,
    forecasted_demand_total: 0,
    consumed_sales_total: 0,
    unmet_demand_total: 0,
    reason: ''
  };

  if (!startDate) { base.reason = 'invalid_start_date'; return base; }
  if (unestimatedBatches.length) { base.reason = 'incomplete_inbound_batch_data'; return base; }
  if (!batches.length) { base.reason = 'no_eta_batch'; return base; }
  if (!Number.isFinite(monthlyForecast) || monthlyForecast < 0) { base.reason = 'missing_forecast'; return base; }
  if (!Number.isFinite(incomingUnitCost) || incomingUnitCost < 0) { base.reason = 'missing_incoming_cost'; return base; }
  if (stockQty > 0 && !hasCurrentWac) { base.reason = 'missing_current_wac'; return base; }

  const weekdayWeights = normalizeWeekdayWeights(options.weekdayWeights);
  let cursor = startDate;
  let runningWac = hasCurrentWac ? currentWac : null;
  let forecastedDemandTotal = 0;
  let consumedSalesTotal = 0;
  let unmetDemandTotal = 0;

  const etaGroups = [];
  batches.forEach(batch => {
    const effectiveEta = batch.eta_date < cursor ? cursor : batch.eta_date;
    let group = etaGroups[etaGroups.length - 1];
    if (!group || group.effective_eta_date !== effectiveEta) {
      group = { effective_eta_date: effectiveEta, batches: [] };
      etaGroups.push(group);
    }
    group.batches.push(batch);
  });

  etaGroups.forEach(group => {
    const effectiveEta = group.effective_eta_date;
    const demand = forecastDemandForDateRange(monthlyForecast, weekdayWeights, cursor, effectiveEta);
    const consumed = Math.min(stockQty, demand);
    const unmet = Math.max(0, demand - consumed);
    const remainingBeforeArrival = Math.max(0, stockQty - consumed);
    forecastedDemandTotal += demand;
    consumedSalesTotal += consumed;
    unmetDemandTotal += unmet;

    stockQty = remainingBeforeArrival;
    group.batches.forEach(batch => {
      const batchStockBeforeArrival = stockQty;
      const totalBeforeArrivalValue = batchStockBeforeArrival * (runningWac == null ? 0 : runningWac);
      const totalAfterArrivalQty = batchStockBeforeArrival + batch.quantity;
      const projectedAfterArrival = totalAfterArrivalQty > 0
        ? (totalBeforeArrivalValue + batch.quantity * incomingUnitCost) / totalAfterArrivalQty
        : null;

      base.batches.push({
        batch_id: batch.batch_id,
        batch_no: batch.batch_no,
        ci_no: batch.ci_no,
        warehouse: batch.warehouse,
        eta_date: batch.eta_date,
        effective_eta_date: effectiveEta,
        quantity: batch.quantity,
        forecast_demand_before_arrival: demand,
        consumed_sales_before_arrival: consumed,
        unmet_demand_before_arrival: unmet,
        remaining_stock_before_arrival: batchStockBeforeArrival,
        projected_wac_after_arrival: projectedAfterArrival,
        stock_after_arrival: totalAfterArrivalQty
      });

      if (base.next_projected_wac == null) base.next_projected_wac = projectedAfterArrival;
      stockQty = totalAfterArrivalQty;
      runningWac = projectedAfterArrival;
    });
    cursor = shiftYmd(effectiveEta, 1);
  });

  base.projected_wac = runningWac;
  base.remaining_stock_qty = stockQty;
  base.forecasted_demand_total = forecastedDemandTotal;
  base.consumed_sales_total = consumedSalesTotal;
  base.unmet_demand_total = unmetDemandTotal;
  return base;
}

module.exports = {
  normalizeYmd,
  formatLocalYmd,
  shiftYmd,
  weekdayIndex,
  listWeekdayCounts,
  buildWeekdaySalesWeights,
  normalizeWeekdayWeights,
  forecastDemandForDateRange,
  simulateProjectedWac
};