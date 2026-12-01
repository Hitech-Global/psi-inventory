'use strict';

const assert = require('node:assert/strict');
const register = require('../ci-inbound-export-api.js');

function invokeEndpoint({ ci, plItems, skuRows }) {
  let routeHandler;
  const app = {
    get(path, permission, handler) {
      assert.equal(path, '/api/commercial-invoices/:id/inbound-export-data');
      routeHandler = handler;
    }
  };
  const queryOne = () => ci;
  const query = (sql) => {
    if (sql.includes('FROM packing_list_items')) return { rows: plItems };
    if (sql.includes('FROM skus')) return { rows: skuRows };
    throw new Error('Unexpected SQL: ' + sql);
  };
  register({
    app,
    query,
    queryOne,
    asyncHandler: fn => fn,
    requireApiPermission: permission => {
      assert.equal(permission, 'ci_view');
      return function permissionStub() {};
    }
  });

  const response = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  routeHandler({ params: { id: 'ci-test' } }, response);
  return response;
}

const ci = {
  id: 'ci-test',
  ci_no: 'HIT20261124-1A',
  country: '泰国',
  brand: 'Redragon',
  target_warehouse: '至速仓',
  ci_date: '2026-11-24',
  ci_status: 'shipped'
};
const plItems = [
  {
    pl_no: 'PL-TEST', sku_code: 'BAT M731', cartons: 2,
    qty_per_carton: 0, total_qty: 200, gross_weight: 31.82
  },
  {
    pl_no: 'PL-TEST', sku_code: 'RDK515RGBPRO', cartons: 30,
    qty_per_carton: 0, total_qty: 300, gross_weight: 355.8
  }
];
const skuRows = [
  { sku_code: 'BAT M731', barcode: '', carton_spec: '', qty_per_carton: 0 },
  { sku_code: 'RDM731', barcode: '6950376735508', carton_spec: '', qty_per_carton: 0 },
  { sku_code: 'RDK515RGBPRO', barcode: '6950376726155', carton_spec: '', qty_per_carton: 0 }
];

const response = invokeEndpoint({ ci, plItems, skuRows });
assert.equal(response.statusCode, 200);
assert.equal(response.body.items.length, 2);
assert.equal(response.body.items[0].barcode, '6950376735508');
assert.equal(response.body.items[0].qty_per_carton, 100);
assert.equal(response.body.items[0].gross_weight_per_carton, 15.91);
assert.equal(response.body.items[1].barcode, '6950376726155');
assert.equal(response.body.items[1].qty_per_carton, 10);
assert.equal(response.body.items[1].ean_source, 'sku_master');

const unsupported = invokeEndpoint({
  ci: { ...ci, country: '印尼' }, plItems, skuRows
});
assert.equal(unsupported.statusCode, 400);

const missing = invokeEndpoint({
  ci,
  plItems: [{ ...plItems[0], sku_code: 'UNKNOWN SKU' }],
  skuRows: []
});
assert.equal(missing.statusCode, 422);
assert.equal(missing.body.error_code, 'EAN_MISSING');
assert.deepEqual(missing.body.missing_skus, ['UNKNOWN SKU']);

const quantityMismatch = invokeEndpoint({
  ci,
  plItems: [{ ...plItems[0], sku_code: 'RDH541', cartons: 3, total_qty: 40, qty_per_carton: 10 }],
  skuRows: [{ sku_code: 'RDH541', barcode: '6950376731395', carton_spec: '', qty_per_carton: 0 }]
});
assert.equal(quantityMismatch.statusCode, 422);
assert.equal(quantityMismatch.body.error_code, 'PACKAGE_DATA_INVALID');
assert.deepEqual(quantityMismatch.body.invalid_skus, ['RDH541']);

console.log('ci-inbound-export-api tests passed');
