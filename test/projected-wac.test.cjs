'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildWeekdaySalesWeights,
  forecastDemandForDateRange,
  simulateProjectedWac
} = require('../projected-wac');

test('weekday weights use historical distribution but normalize to a mean of one', () => {
  const rows = [];
  const start = '2026-11-30'; // Monday
  for (let day = 0; day < 14; day++) {
    const date = new Date(start + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + day);
    const ymd = date.toISOString().slice(0, 10);
    rows.push({ sku_code: 'SKU-A', sale_date: ymd, qty: date.getUTCDay() === 1 ? 20 : 10 });
  }
  const weights = buildWeekdaySalesWeights(rows, start, '2026-12-13').get('SKU-A');
  assert.equal(weights.length, 7);
  assert.ok(weights[1] > weights[0]);
  assert.ok(Math.abs(weights.reduce((sum, value) => sum + value, 0) / 7 - 1) < 1e-12);
});

test('monthly total forecast is distributed across days without changing a full 30-day total', () => {
  assert.equal(forecastDemandForDateRange(1500, [1, 1, 1, 1, 1, 1, 1], '2026-12-01', '2026-12-07'), 350);
  assert.equal(forecastDemandForDateRange(1500, [1, 1, 1, 1, 1, 1, 1], '2026-12-01', '2026-12-30'), 1500);
});

test('projected WAC simulates sequential arrivals using remaining stock at each ETA', () => {
  const result = simulateProjectedWac({
    startDate: '2026-12-01', currentStockQty: 100, currentWac: 100,
    monthlyForecast: 300, incomingUnitCost: 50,
    weekdayWeights: [1, 1, 1, 1, 1, 1, 1],
    batches: [
      { batch_no: 'BATCH-1', eta_date: '2026-12-05', quantity: 100 },
      { batch_no: 'BATCH-2', eta_date: '2026-12-10', quantity: 100 }
    ]
  });
  assert.equal(result.batches.length, 2);
  assert.equal(result.batches[0].forecast_demand_before_arrival, 50);
  assert.equal(result.batches[0].remaining_stock_before_arrival, 50);
  assert.ok(Math.abs(result.batches[0].projected_wac_after_arrival - (10000 / 150)) < 1e-9);
  assert.equal(result.batches[1].forecast_demand_before_arrival, 50);
  assert.equal(result.batches[1].remaining_stock_before_arrival, 100);
  assert.ok(Math.abs(result.projected_wac - (350 / 6)) < 1e-9);
  assert.equal(result.remaining_stock_qty, 200);
});

test('same-day inbound batches share one pre-arrival demand calculation', () => {
  const result = simulateProjectedWac({
    startDate: '2026-12-01', currentStockQty: 100, currentWac: 100,
    monthlyForecast: 300, incomingUnitCost: 50,
    weekdayWeights: [1, 1, 1, 1, 1, 1, 1],
    batches: [
      { batch_no: 'BATCH-A', eta_date: '2026-12-05', quantity: 100 },
      { batch_no: 'BATCH-B', eta_date: '2026-12-05', quantity: 100 }
    ]
  });
  assert.equal(result.batches.length, 2);
  assert.equal(result.batches[0].forecast_demand_before_arrival, 50);
  assert.equal(result.batches[1].forecast_demand_before_arrival, 50);
  assert.equal(result.batches[0].remaining_stock_before_arrival, 50);
  assert.equal(result.batches[1].remaining_stock_before_arrival, 150);
  assert.equal(result.remaining_stock_qty, 250);
  assert.equal(result.forecasted_demand_total, 50);
  assert.equal(result.consumed_sales_total, 50);
  assert.ok(Math.abs(result.projected_wac - 60) < 1e-9);
});

test('stockout demand is not allowed to create negative inventory or backlog', () => {
  const result = simulateProjectedWac({
    startDate: '2026-12-01', currentStockQty: 10, currentWac: 100,
    monthlyForecast: 3000, incomingUnitCost: 50,
    batches: [{ batch_no: 'BATCH-1', eta_date: '2026-12-05', quantity: 100 }]
  });
  assert.equal(result.batches[0].remaining_stock_before_arrival, 0);
  assert.equal(result.batches[0].consumed_sales_before_arrival, 10);
  assert.equal(result.batches[0].unmet_demand_before_arrival, 490);
  assert.equal(result.projected_wac, 50);
  assert.equal(result.remaining_stock_qty, 100);
});

test('projection fails closed when current stock has no confirmed WAC', () => {
  const result = simulateProjectedWac({
    startDate: '2026-12-01', currentStockQty: 10, currentWac: null,
    monthlyForecast: 300, incomingUnitCost: 50,
    batches: [{ batch_no: 'BATCH-1', eta_date: '2026-12-05', quantity: 100 }]
  });
  assert.equal(result.projected_wac, null);
  assert.equal(result.reason, 'missing_current_wac');
});

test('projection does not treat missing monthly forecast or incoming cost as zero', () => {
  const missingForecast = simulateProjectedWac({
    startDate: '2026-12-01', currentStockQty: 10, currentWac: 100,
    monthlyForecast: null, incomingUnitCost: 50,
    batches: [{ batch_no: 'BATCH-1', eta_date: '2026-12-05', quantity: 100 }]
  });
  assert.equal(missingForecast.projected_wac, null);
  assert.equal(missingForecast.reason, 'missing_forecast');

  const missingCost = simulateProjectedWac({
    startDate: '2026-12-01', currentStockQty: 10, currentWac: 100,
    monthlyForecast: 300, incomingUnitCost: null,
    batches: [{ batch_no: 'BATCH-1', eta_date: '2026-12-05', quantity: 100 }]
  });
  assert.equal(missingCost.projected_wac, null);
  assert.equal(missingCost.reason, 'missing_incoming_cost');
});

test('projection fails closed when an inbound batch has no ETA or confirmed quantity', () => {
  const result = simulateProjectedWac({
    startDate: '2026-12-01', currentStockQty: 100, currentWac: 100,
    monthlyForecast: 300, incomingUnitCost: 50,
    batches: [
      { batch_no: 'BATCH-1', eta_date: '2026-12-05', quantity: 100 },
      { batch_no: 'BATCH-2', eta_date: '2026-12-10', quantity: 0, quantity_unknown: true }
    ]
  });
  assert.equal(result.projected_wac, null);
  assert.equal(result.reason, 'incomplete_inbound_batch_data');
  assert.equal(result.unestimated_batch_count, 1);
});


test('optimized weekday-count forecast matches day-by-day calculation across varied calendar ranges',()=>{
  const weights=[0.55,0.8,1.1,1.35,0.95,1.4,0.85];
  const startBase=Date.parse('2024-01-01T00:00:00Z');
  for(let i=0;i<180;i++){
    const startDate=new Date(startBase+i*13*86400000).toISOString().slice(0,10);
    const length=1+(i*37%420);
    const endDate=new Date(startBase+(i*13+length-1)*86400000).toISOString().slice(0,10);
    const monthly=137.25+(i*19.7);
    const actual=forecastDemandForDateRange(monthly,weights,startDate,endDate);
    const normalized=weights.map(value=>value/(weights.reduce((sum,item)=>sum+item,0)/7));
    const daily=monthly/30;
    let expected=0;
    for(let day=0;day<length;day++){
      const weekday=new Date(startBase+(i*13+day)*86400000).getUTCDay();
      expected+=daily*normalized[weekday];
    }
    assert.ok(Math.abs(actual-expected)<1e-9*Math.max(1,Math.abs(expected)),`${startDate} to ${endDate}: ${actual} != ${expected}`);
  }
});