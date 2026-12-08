'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPostgresSalesImportAdapter } = require('../sales-import-service');

test('PostgreSQL sales candidate matching analyzes staging rows and uses set-based joins', async () => {
  const calls = [];
  const db = {
    async run(sql, params = []) {
      calls.push({ type: 'run', sql, params });
      return { rowCount: 1 };
    },
    async query(sql, params = []) {
      calls.push({ type: 'query', sql, params });
      return { rows: [] };
    }
  };
  const adapter = createPostgresSalesImportAdapter(db, { batchSize: 1000 });
  await adapter.stageRows([{
    source_row_no: 2,
    input_order: 0,
    source_system: 'BigSeller',
    order_no: 'ORDER-1',
    order_detail_id: 'DETAIL-1',
    order_date: '2026-11-16',
    shop_platform: '线上渠道',
    platform: 'Shopee',
    platform_store: 'Redragon Official Store',
    brand: 'Redragon',
    sku_code: 'M724',
    quantity: 1,
    is_valid_order: 1,
    original_order_status: 'Completed',
    remark: '',
    country: '印度尼西亚',
    errors: []
  }]);
  await adapter.loadCandidates();

  const analyzeIndex = calls.findIndex(call => call.type === 'run' && /^ANALYZE\s+/i.test(call.sql.trim()));
  const matchIndex = calls.findIndex(call => call.type === 'query');
  assert.ok(analyzeIndex >= 0, 'staging table must be analyzed after bulk load');
  assert.ok(matchIndex > analyzeIndex, 'candidate lookup must run after ANALYZE');

  const sql = calls[matchIndex].sql;
  assert.match(sql, /WITH matched_ids AS/i);
  assert.match(sql, /UNION/i);
  assert.match(sql, /JOIN\s+"?sales_import_stage_/i);
  assert.match(sql, /FROM\s+sales_records\s+sr/i);
  assert.match(sql, /CASE WHEN lower\(sr\.source_system\)='bigseller'/i);
  assert.match(sql, /CASE WHEN lower\(s\.source_system\)='bigseller'/i);
  assert.match(sql, /WHERE sr\.id IN \(SELECT id FROM matched_ids\)/i);
  assert.doesNotMatch(sql, /EXISTS\s*\(/i, 'avoid correlated EXISTS scans over the full sales table');
  assert.doesNotMatch(sql, /\)\s*OR\s*EXISTS/i);

  await adapter.writePlan({
    importBatchId: 'IMPORT-PG-TEST',
    classified: [
      { action: 'update', existing_id: 'EXISTING-1' },
      { action: 'insert', record_id: 'NEW-1' }
    ],
    records: [
      {
        id: 'EXISTING-1', source_system: 'BigSeller', order_no: 'ORDER-OLD',
        order_detail_id: 'DETAIL-OLD', order_date: '2026-11-15',
        shop_platform: '线上渠道', platform: 'Shopee',
        platform_store: 'Redragon Indonesia OS', brand: 'Redragon',
        sku_code: 'M724', quantity: 2, is_valid_order: 1,
        original_order_status: 'Completed', remark: '', country: '印度尼西亚'
      },
      {
        id: 'NEW-1', source_system: 'BigSeller', order_no: 'ORDER-NEW',
        order_detail_id: 'DETAIL-NEW', order_date: '2026-11-16',
        shop_platform: '线上渠道', platform: 'TikTok',
        platform_store: 'Redragon Indonesia TT', brand: 'Redragon',
        sku_code: 'M724', quantity: 3, is_valid_order: 1,
        original_order_status: 'Completed', remark: '', country: '印度尼西亚'
      }
    ]
  });

  const planCreate = calls.find(call => call.type === 'run' && /CREATE TEMP TABLE .*_plan/i.test(call.sql));
  const planInsert = calls.find(call => call.type === 'run' && /INSERT INTO .*_plan SELECT \* FROM jsonb_to_recordset/i.test(call.sql));
  const update = calls.find(call => call.type === 'run' && /UPDATE sales_records sr SET/i.test(call.sql));
  const insert = calls.find(call => call.type === 'run' && /INSERT INTO sales_records/i.test(call.sql));
  assert.match(planCreate.sql, /platform TEXT DEFAULT ''/);
  assert.match(planCreate.sql, /platform_store TEXT DEFAULT ''/);
  assert.match(planInsert.sql, /platform TEXT, platform_store TEXT/);
  assert.match(update.sql, /platform=p\.platform, platform_store=p\.platform_store/);
  assert.match(insert.sql, /shop_platform, platform, platform_store, brand, sku_code/);
  assert.match(insert.sql, /SELECT id, source_system, order_no, order_detail_id, order_date, shop_platform, platform, platform_store/);
});
