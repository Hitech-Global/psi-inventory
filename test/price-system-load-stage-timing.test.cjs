'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const api = fs.readFileSync(path.join(__dirname, '..', 'price-system-api.js'), 'utf8');

test('price-system data build reports non-sensitive stage timings and workload counts', () => {
  assert.ok(api.includes("console.info('[price-system-perf]'"));
  for (const key of ['fieldLoadMs', 'skuInventoryMs', 'forecastMs', 'salesHistoryMs', 'inboundProjectionMs', 'formulaAndRowsMs', 'totalMs']) {
    assert.ok(api.includes(key), 'missing timing stage: ' + key);
  }
  assert.ok(api.includes('sku_count: skuRows.length'));
  assert.ok(api.includes('field_count: fields.length'));
  assert.ok(api.includes('detail_only: !!detailSku'));
});


test('price-system request timing includes pre-build CI refresh and exchange-rate stages',()=>{
  assert.ok(api.includes("console.info('[price-system-request-perf]'"));
  for (const key of ['access_check_ms','redragon_ci_refresh_attempted','redragon_ci_refresh_ms','redragon_ci_timings','redragon_ci_sync_keys','redragon_price_system_sync_timings','redragon_price_system_sync_updated','redragon_price_system_sync_schemes','redragon_price_system_sync_quote_rows','field_catalog_ms','fx_resolve_ms','fx_currency_count','fx_realtime_count','fx_db_today_count','build_scheme_data_ms','response_write_ms','request_total_ms']) {
    assert.ok(api.includes(key), 'missing request timing stage: ' + key);
  }
  assert.ok(api.includes('redragon_ci_source_lines'));
  assert.ok(api.includes('perf.salesHistoryQueryMs'));
  assert.ok(api.includes('perf.salesHistoryWeightBuildMs'));
  assert.ok(api.includes('perf.salesHistoryRowCount'));
  assert.ok(api.includes('AND sr.order_date >= ? AND sr.order_date <= ?'));
  assert.ok(api.includes('GROUP BY sr.sku_code, ${salesDate}'));
  assert.ok(api.includes('redragon_ci_updated'));
});

test('price-system request performance captures individual reference source build timings',()=>{
  for (const key of ['referencePerfDetails','referenceCount','referenceUniqueSourceCount','source_scheme_lookup_ms','source_build_ms','source_field_metadata_ms','source_cache_hit']) {
    assert.ok(api.includes(key), 'missing reference timing detail: ' + key);
  }
});
