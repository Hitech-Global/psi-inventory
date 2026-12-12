'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRedragonCiQuotationSync, normalizeRedragonCiDate } = require('../redragon-ci-quotation-sync');

function createHarness() {
  const currentRows = [
    {
      source_ci_id: 'ci-id', ci_no: 'CI-ID', ci_date: '2026-11-20', country: '印度尼西亚', supplier_id: 'supplier-redragon',
      currency: 'RMB', created_at: '2026-11-20T01:00:00Z', updated_at: '2026-11-20T01:00:00Z',
      source_item_id: 'item-id', sku_code: 'RDGS515', master_sku_code: 'RDGS515',
      unit_price: '71', net_unit_price: '69.58', product_type: '音箱', model: 'Speaker', spec: ''
    },
    {
      source_ci_id: 'ci-my', ci_no: 'CI-MY', ci_date: '2026-11-20', country: '马来西亚', supplier_id: 'supplier-redragon',
      currency: 'RMB', created_at: '2026-11-20T02:00:00Z', updated_at: '2026-11-21T02:00:00Z',
      source_item_id: 'item-my', sku_code: 'RDGS515', master_sku_code: 'RDGS515',
      unit_price: '72', net_unit_price: '70.56', product_type: '音箱', model: 'Speaker', spec: ''
    },
    {
      source_ci_id: 'ci-mouse', ci_no: 'CI-MOUSE', ci_date: '2026-10-16', country: '泰国', supplier_id: 'supplier-redragon',
      currency: 'RMB', created_at: '2026-10-16T01:00:00Z', updated_at: '2026-10-16T01:00:00Z',
      source_item_id: 'item-mouse', sku_code: 'RDM724W', master_sku_code: 'RDM724W',
      unit_price: '41.9', net_unit_price: '41.062', product_type: '游戏鼠标', model: 'M724', spec: ''
    },
    {
      // This SKU is discontinued/stopped in the SKU master but its CI FOB must remain usable.
      source_ci_id: 'ci-k733', ci_no: 'HIT20260717-1A', ci_date: '2026-07-29', country: '印度尼西亚', supplier_id: 'supplier-redragon',
      currency: 'RMB', created_at: '2026-07-29T01:00:00Z', updated_at: '2026-07-29T01:00:00Z',
      source_item_id: 'item-k733', sku_code: 'RDK733RGB', master_sku_code: 'RDK733RGB',
      unit_price: '69.2', net_unit_price: '67.816', product_type: '游戏键盘', model: 'K733', spec: '',
      master_status: 'discontinued', master_lifecycle_status: 'stopped'
    }
  ];
  const historicalRows = [
    {
      source_ci_id: 'hci-old', ci_no: 'HIST-RDGS515', ci_date: '2026-05-25', country: 'TH', supplier_id: 'supplier-redragon',
      currency: 'RMB', created_at: '2026-05-25T01:00:00Z', updated_at: '2026-05-25T01:00:00Z',
      source_item_id: 'hitem-old', sku_code: 'RDGS515', master_sku_code: 'RDGS515',
      unit_price: '60', net_unit_price: '58.8', product_type: '音箱', model: 'Speaker', spec: ''
    },
    {
      source_ci_id: 'hci-keyboard', ci_no: 'HIST-RDBM2995', ci_date: '2026-05-15', country: 'ID', supplier_id: 'supplier-redragon',
      currency: 'RMB', created_at: '2026-05-15T01:00:00Z', updated_at: '2026-05-15T01:00:00Z',
      source_item_id: 'hitem-keyboard', sku_code: 'RDBM2995', master_sku_code: 'RDBM2995',
      unit_price: '41.9', net_unit_price: '41.9', product_type: '办公鼠标', model: '', spec: ''
    }
  ];
  const quotes = [
    {
      id: 'manual-rdgs515', sku_code: 'RDGS515', brand: 'Redragon', quote_date: '2026-11-20',
      quote_price: 68, currency: 'RMB', supplier_id: 'supplier-manual', source_sheet: 'Manual',
      product_type: '音箱', remark: 'manual'
    },
    {
      id: 'old-ci-row', sku_code: 'OLD-SKU', brand: 'Redragon', quote_date: '2026-01-01',
      quote_price: 10, currency: 'RMB', supplier_id: '', source_sheet: 'CI',
      product_type: '未分类', remark: 'stale'
    },
    {
      id: 'existing-ci-mouse', sku_code: 'RDM724W', brand: 'Redragon', quote_date: '2026-07-01',
      quote_price: 40, currency: 'RMB', supplier_id: 'supplier-redragon', source_sheet: 'CI',
      product_type: '游戏鼠标', remark: 'old CI', supplier_part_no: 'RDM724W',
      supplier_part_no_key: 'RDM724W', psi_sku_code: 'RDM724W', match_status: 'matched',
      model: 'M724', spec: '', source_row: 0
    }
  ];
  const queries = [];
  const runs = [];
  const syncCalls = [];
  let idCounter = 0;

  function query(sql) {
    queries.push(sql);
    if (sql.includes('FROM commercial_invoices ci')) return { rows: currentRows };
    if (sql.includes('FROM historical_commercial_invoices h')) return { rows: historicalRows };
    if (sql.includes('FROM quotation_prices')) return { rows: quotes.filter(row => row.brand.toLowerCase() === 'redragon') };
    throw new Error('Unexpected query: ' + sql);
  }

  function run(sql, params) {
    runs.push({ sql, params });
    if (sql.startsWith('INSERT INTO quotation_prices')) {
      const [id, sku_code, brand, product_type, quote_price, currency, quote_date, remark,
        import_batch_id, created_at, updated_at, supplier_id, supplier_part_no, supplier_part_no_key,
        psi_sku_code, match_status, model, spec, source_sheet, source_row] = params;
      quotes.push({
        id, sku_code, brand, product_type, quote_price, currency, quote_date, remark,
        import_batch_id, created_at, updated_at, supplier_id, supplier_part_no, supplier_part_no_key,
        psi_sku_code, match_status, model, spec, source_sheet, source_row
      });
      return;
    }
    if (sql.startsWith('UPDATE quotation_prices')) {
      const [sku_code, brand, product_type, quote_price, currency, quote_date, remark,
        import_batch_id, updated_at, supplier_id, supplier_part_no, supplier_part_no_key,
        psi_sku_code, match_status, model, spec, source_sheet, source_row, id] = params;
      const row = quotes.find(item => item.id === id);
      assert.ok(row, 'update target must exist');
      Object.assign(row, {
        sku_code, brand, product_type, quote_price, currency, quote_date, remark,
        import_batch_id, updated_at, supplier_id, supplier_part_no, supplier_part_no_key,
        psi_sku_code, match_status, model, spec, source_sheet, source_row
      });
      return;
    }
    if (sql.startsWith('DELETE FROM quotation_prices')) {
      const id = params[0];
      const index = quotes.findIndex(item => item.id === id);
      if (index >= 0) quotes.splice(index, 1);
      return;
    }
    throw new Error('Unexpected write: ' + sql);
  }

  const sync = (keys, actor, reason) => {
    syncCalls.push({ keys, actor, reason });
    return { schemes_updated: 1, sku_updated: keys.length };
  };
  const refresh = createRedragonCiQuotationSync({
    query,
    run,
    genId: prefix => prefix + '-' + (++idCounter),
    syncPriceSystemQuotationForKeys: sync
  });

  return { currentRows, historicalRows, quotes, queries, runs, syncCalls, refresh };
}

test('normalizes CI dates to ISO date strings', () => {
  assert.equal(normalizeRedragonCiDate('2026/11/20'), '2026-11-20');
  assert.equal(normalizeRedragonCiDate('2026-11-20T10:30:00Z'), '2026-11-20');
  assert.equal(normalizeRedragonCiDate('invalid'), '');
});

test('uses the latest CI date per SKU across all countries and preserves the CI currency', () => {
  const db = createHarness();
  const result = db.refresh({ id: 'system', name: 'System' }, 'CI refresh');

  const ciQuotes = db.quotes.filter(row => row.brand === 'Redragon' && row.source_sheet === 'CI');
  const rdgs = ciQuotes.find(row => row.sku_code === 'RDGS515');
  const mouse = ciQuotes.find(row => row.sku_code === 'RDM724W');
  const keyboard = ciQuotes.find(row => row.sku_code === 'RDBM2995');
  const discontinuedKeyboard = ciQuotes.find(row => row.sku_code === 'RDK733RGB');

  assert.equal(result.latest_sku_count, 4);
  assert.equal(result.current_ci_lines, db.currentRows.length);
  assert.equal(result.historical_ci_lines, db.historicalRows.length);
  for (const stage of ['current_ci_query_ms','historical_ci_query_ms','candidate_build_ms','existing_quotes_query_ms','reconciliation_ms','price_system_sync_ms','total_ms']) {
    assert.ok(Number.isFinite(result.timings[stage]) && result.timings[stage] >= 0, 'missing non-negative timing: ' + stage);
  }
  assert.equal(rdgs.quote_date, '2026-11-20');
  assert.equal(rdgs.quote_price, 72, 'FOB uses CI unit_price, not the discounted net_unit_price');
  assert.equal(rdgs.currency, 'RMB');
  assert.equal(rdgs.supplier_id, 'supplier-redragon');
  assert.match(rdgs.remark, /CI-MY/);
  assert.equal(mouse.quote_date, '2026-10-16');
  assert.equal(keyboard.quote_date, '2026-05-15');
  assert.equal(discontinuedKeyboard.quote_date, '2026-07-29');
  assert.equal(discontinuedKeyboard.quote_price, 69.2);
  assert.equal(discontinuedKeyboard.currency, 'RMB');
  assert.equal(db.quotes.some(row => row.id === 'manual-rdgs515'), true, 'manual supplier quotation history is preserved');
  assert.equal(db.quotes.some(row => row.id === 'old-ci-row'), false, 'stale CI-derived quote rows are removed');
  assert.equal(db.quotes.some(row => row.id === 'existing-ci-mouse'), true, 'an existing CI row is updated in place');
  assert.equal(db.syncCalls.length, 1);
  assert.equal(db.syncCalls[0].keys.length, 5, 'the removed stale CI SKU and all current CI SKUs are rechecked in price-system sync');
  assert.equal(result.price_system_sync.sku_updated, 5);
  const ciSourceQueries = db.queries.filter(sql => sql.includes('FROM commercial_invoices ci') || sql.includes('FROM historical_commercial_invoices h'));
  assert.ok(ciSourceQueries.every(sql => sql.includes('sm.color_spec AS spec') && !sql.includes('sm.spec')));
  assert.ok(ciSourceQueries.every(sql => !sql.includes('sm.status') && !sql.includes('sm.lifecycle_status')),
    'CI FOB source selection must include discontinued/stopped SKU masters');
});

test('re-running the CI refresh is idempotent', () => {
  const db = createHarness();
  db.refresh({ id: 'system', name: 'System' }, 'First refresh');
  const second = db.refresh({ id: 'system', name: 'System' }, 'Second refresh');

  assert.equal(second.inserted, 0);
  assert.equal(second.updated, 0);
  assert.equal(second.deleted, 0);
  assert.equal(second.unchanged, 4);
  assert.equal(db.quotes.filter(row => row.source_sheet === 'CI').length, 4);
});

test('quotation management and price system both refresh Redragon CI FOB before reading', () => {
  const root = path.resolve(__dirname, '..');
  const quotationServer = fs.readFileSync(path.join(root, 'quotation-server.js'), 'utf8');
  const priceSystemApi = fs.readFileSync(path.join(root, 'price-system-api.js'), 'utf8');
  const priceSync = fs.readFileSync(path.join(root, 'price-system-quotation-sync.js'), 'utf8');

  assert.ok(quotationServer.includes('createRedragonCiQuotationSync'));
  assert.ok(quotationServer.includes('Quotation management refresh'));
  assert.ok(quotationServer.includes('Quotation SKU detail refresh'));
  assert.ok(quotationServer.includes("COALESCE(source_sheet, '') <> 'CI'"));
  assert.ok(priceSystemApi.includes('Redragon price system refresh'));
  assert.ok(priceSystemApi.includes('REDRAGON_CI_QUOTATION_REFRESH_INTERVAL_MS = 60 * 1000'));
  assert.match(priceSystemApi, /now - lastRedragonCiQuotationRefreshAt >= REDRAGON_CI_QUOTATION_REFRESH_INTERVAL_MS/);
  assert.ok(priceSystemApi.includes('lastRedragonCiQuotationRefreshAt = 0;'), 'a failed refresh must be retried on a later read');
  assert.ok(priceSystemApi.includes('createRedragonCiQuotationSync'));
  assert.ok(priceSync.includes('COALESCE(q.updated_at,q.created_at) DESC'));
});