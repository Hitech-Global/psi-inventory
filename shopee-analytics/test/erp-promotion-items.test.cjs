'use strict';

/**
 * 回归测试：优惠券 / 折扣活动的「全部适用商品」可展开查看完整清单。
 *
 * 覆盖：
 *   1. 后端有按店铺 + 券/折扣编号取完整明细的接口与仓储查询；
 *   2. 前端两张表的单元格里有展开按钮，点击后按需拉取并渲染明细；
 *   3. 三份仓库副本（主 / system-audit / tiktok-marketing）同步。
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

test('三副本都有促销明细接口、仓储查询与展开渲染', () => {
  for (const copy of copies) {
    const router = fs.readFileSync(path.join(copy.root, 'src/http-router.js'), 'utf8');
    const repo = fs.readFileSync(path.join(copy.root, 'src/promotion-repository.js'), 'utf8');
    const app = fs.readFileSync(path.join(copy.root, 'web/app.js'), 'utf8');
    const css = fs.readFileSync(path.join(copy.root, 'web/styles.css'), 'utf8');
    assert.match(router, /router\.get\('\/erp-capability\/items'/, `${copy.name}: 缺少明细接口`);
    assert.match(router, /listVoucherItemsForErp\(db,/, `${copy.name}: 接口没查券适用商品`);
    assert.match(router, /listDiscountItemsForErp\(db,/, `${copy.name}: 接口没查折扣适用商品`);
    assert.match(repo, /async function listVoucherItemsForErp/, `${copy.name}: 仓储缺少券明细查询`);
    assert.match(repo, /async function listDiscountItemsForErp/, `${copy.name}: 仓储缺少折扣明细查询`);
    assert.match(app, /data-erp-kind="voucher"/, `${copy.name}: 券表没有展开按钮`);
    if (copy === copies[0]) assert.match(app, /erpDiscountMergedRowHtml\(/, `${copy.name}: 折扣表没有合并明细渲染`);
    assert.match(app, /async function erpItemsToggle/, `${copy.name}: 缺少展开交互`);
    assert.match(app, /erp-capability\/items\?/, `${copy.name}: 前端没调明细接口`);
    assert.ok(css.includes('.erp-expand-btn{'), `${copy.name}: 缺少展开按钮样式`);
  }
});

test('适用商品浮层支持点击外部 / Esc 收起且同时只展开一个', () => {
  const app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
  assert.match(app, /function erpCloseAllItemsPanels\(\)/, '缺少统一收起函数');
  assert.match(app, /document\.addEventListener\('pointerdown'/, '缺少全局点击外部监听');
  assert.match(app, /target\.closest\('\.erp-expand-wrap'\)/, '点击触发按钮与浮层内部时不应误收起');
  assert.match(app, /event\.key === 'Escape'/, '缺少 Esc 收起');
  // 打开新浮层前先收起其它浮层
  const toggleBody = app.slice(app.indexOf('async function erpItemsToggle'), app.indexOf('async function erpItemsToggle') + 1600);
  assert.match(toggleBody, /erpCloseAllItemsPanels\(\);\s*btn\.disabled = true;/, '打开新浮层前应关闭其它浮层');
});

test('适用商品浮层按视口定位并完整展示明细', () => {
  const app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');
  assert.match(app, /function erpPositionItemsPanel\(btn, panel\)/, '缺少浮层视口定位函数');
  assert.match(app, /erpPositionItemsPanel\(btn, panel\);\s*panel\.hidden = false;/, '展开前应先计算浮层位置');
  assert.match(app, /window\.addEventListener\('scroll', erpCloseAllItemsPanels, true\)/, '滚动时应收起浮层避免脱节');
  assert.match(css, /\.erp-detail-table \.erp-items-panel\{[^}]*position:fixed/, '浮层应脱离表格 overflow 容器');
  assert.match(css, /\.erp-detail-table \.erp-items-panel \.erp-item-list\{max-height:none;overflow:visible\}/, '明细列表不应再被 240px 固定高度裁断');
});

test('券明细查询映射商品名称 / SKU / 状态', async () => {
  const { listVoucherItemsForErp } = require('../src/promotion-repository');
  let captured = null;
  const pool = {
    async query(sql, params) {
      captured = { sql, params };
      return {
        rows: [
          { shop_id: '1101364305', voucher_id: '1572269806469120', item_id: '44215635738',
            item_name: '键盘', item_sku: 'K1', item_status: 'NORMAL' },
        ],
      };
    },
  };
  const items = await listVoucherItemsForErp(pool, { shopIds: [1101364305], shopId: 1101364305, voucherId: '1572269806469120' });
  assert.match(captured.sql, /shopee_voucher_items/, '必须查券适用商品表');
  assert.deepEqual(captured.params, [[1101364305], 1101364305, '1572269806469120']);
  assert.equal(items.length, 1);
  assert.equal(items[0].itemId, 44215635738);
  assert.equal(items[0].itemName, '键盘');
  assert.equal(items[0].itemSku, 'K1');
});

test('折扣明细查询映射规格、原价 / 促销价与库存', async () => {
  const { listDiscountItemsForErp } = require('../src/promotion-repository');
  let captured = null;
  const pool = {
    async query(sql, params) {
      captured = { sql, params };
      return {
        rows: [
          { shop_id: '1101364305', discount_id: '535115822547424', item_id: '41011240440', model_id: '0',
            original_price: '699000.000000', promotion_price: '422900.000000', promotion_stock: 0,
            item_name: 'REDRAGON K512', model_name: null, normal_stock: '326', purchase_limit: '0',
            product_name: 'REDRAGON K512', item_sku: 'RD-K512' },
        ],
      };
    },
  };
  const items = await listDiscountItemsForErp(pool, { shopIds: [1101364305], shopId: 1101364305, discountId: '535115822547424' });
  assert.match(captured.sql, /shopee_discount_items/, '必须查折扣明细表');
  assert.equal(items.length, 1);
  assert.equal(items[0].itemId, 41011240440);
  assert.equal(items[0].originalPrice, 699000);
  assert.equal(items[0].promotionPrice, 422900);
  assert.equal(items[0].normalStock, 326);
  assert.equal(items[0].itemSku, 'RD-K512');
});
