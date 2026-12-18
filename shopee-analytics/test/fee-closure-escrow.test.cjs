'use strict';

/**
 * 回归测试：订单费用闭环除了佣金合计，也把已算好的托管金额（escrow）摆出来。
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

test('三副本费用闭环都渲染托管金额（折人民币）与原币明细', () => {
  for (const copy of copies) {
    const ui = fs.readFileSync(path.join(copy.root, 'web/optimization-ui.js'), 'utf8');
    assert.match(ui, /托管金额（折人民币）/, `${copy.name}: 缺少托管金额 KPI`);
    assert.match(ui, /data\.escrowTotal/, `${copy.name}: 没读 escrowTotal`);
    assert.match(ui, /data\.escrowByCurrency/, `${copy.name}: 没读 escrowByCurrency`);
    assert.match(ui, /data\.unknownCurrencyCount/, `${copy.name}: 没读 unknownCurrencyCount`);
  }
});
