'use strict';

/**
 * 回归测试：订单详情弹窗把后端已返回、以前没渲染的字段摆出来。
 *
 * 字段：region / payTime / fulfillmentFlag / cod / estimatedShippingFee /
 * actualShippingFee / reverseShippingFee / cancelReason / cancelBy / buyerCancelReason。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const copies = [
  { name: 'psi-inventory', root },
  { name: 'psi-inventory-system-audit', root: path.join(__dirname, '..', '..', '..', 'psi-inventory-system-audit', 'shopee-analytics') },
  { name: 'psi-inventory-tiktok-marketing', root: path.join(__dirname, '..', '..', '..', 'psi-inventory-tiktok-marketing', 'shopee-analytics') },
];

test('三副本订单详情弹窗都渲染这些字段', () => {
  for (const copy of copies) {
    const ui = fs.readFileSync(path.join(copy.root, 'web/shop-orders-ui-v1.js'), 'utf8');
    for (const field of ['data.region', 'data.payTime', 'data.fulfillmentFlag', 'data.cod',
      'data.estimatedShippingFee', 'data.actualShippingFee', 'data.reverseShippingFee',
      'data.cancelReason', 'data.cancelBy', 'data.buyerCancelReason']) {
      assert.ok(ui.includes(field), `${copy.name}: 弹窗没有渲染 ${field}`);
    }
  }
});

test('订单详情运费带人民币换算值', () => {
  const { attachDetailCny } = require('../src/exchange-rate-service');
  const detail = attachDetailCny({
    currency: 'IDR', totalAmount: 27000, items: [], feeGroups: [],
    estimatedShippingFee: 2700, actualShippingFee: 5400, reverseShippingFee: null,
  }, { IDR: 2700 });
  assert.equal(detail.estimatedShippingFeeCny, 1);
  assert.equal(detail.actualShippingFeeCny, 2);
  assert.equal(detail.reverseShippingFeeCny, null);
  assert.equal(detail.totalAmountCny, 10);
});
