'use strict';

/**
 * 回归测试：ERP 能拿到、但前端以前没展示的字段，现在都补上了。
 *
 * 覆盖：
 *   1. 店铺经营 BI：后端 shop.bi 的 13 项字段，主表放 3 项，其余 10 项通过
 *      「经营明细」details 展开集中展示，并标注来源为品牌主体（Brand Portal）接口；
 *   2. 退货明细商品单价 itemPrice、券 isAdmin 平台券标识、折扣 purchaseLimit 限购；
 *   3. 事件明细原因码与详情不再二选一、健康全指标弹窗补豁免到期日 exemptionEndDate；
 *   4. 四张表的 CSV 导出同步补上这些列；
 *   5. 关键函数（erpBiDetailHtml / erpBiValue）在沙箱里真实执行验证。
 *
 * ★ 只针对主副本：另两副本的 web 文件是别的分支正在同步的半成品，本轮不触碰。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
const healthUi = fs.readFileSync(path.join(root, 'web/shop-health-ui-v1.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

test('店铺经营 BI：13 项字段全集 + 展开面板，主表加经营明细列', () => {
  // 后端已返回的全部 13 项，前端字段表里都要有。
  for (const key of ['sales', 'orders', 'unitsSold', 'productClicks', 'productViews',
    'uniqueVisitors', 'itemConversionRate', 'orderConversionRate', 'voucherSales',
    'voucherBuyers', 'voucherUsageRate', 'voucherCir', 'voucherCost']) {
    assert.match(app, new RegExp(`key: '${key}'`), `BI 字段 ${key} 未登记`);
  }
  assert.ok(app.includes('const ERP_BI_FIELDS = ['), '缺少 BI 字段全集定义');
  assert.ok(app.includes('function erpBiDetailHtml('), '缺少经营明细展开面板函数');
  assert.ok(app.includes('{ key: \'biDetail\', label: \'经营明细\' }'), '各店表没有「经营明细」列');
  assert.match(app, /<details class="erp-bi-details">/, '经营明细没有用 details 展开');
  assert.match(app, /数据来源：品牌主体（Brand Portal）经营接口，非 ERP 应用提供/, '经营明细没有标注来源');
  assert.ok(css.includes('.erp-bi-grid'), '缺少经营明细展开面板样式');
});

test('店铺经营导出 10 项扩展字段：后端读出并在经营明细分组展示', () => {
  const repo = require('node:fs').readFileSync(path.join(root, 'src/shop-bi-repository.js'), 'utf8');
  for (const column of ['sales_per_order', 'cancelled_orders', 'cancelled_sales',
    'returned_orders', 'returned_sales', 'buyers', 'new_buyers',
    'existing_buyers', 'potential_buyers', 'repeat_purchase_rate']) {
    assert.match(repo, new RegExp(`row\\.${column}`), `仓储未读取 ${column}`);
  }
  for (const key of ['salesPerOrder', 'cancelledOrders', 'cancelledSales',
    'returnedOrders', 'returnedSales', 'buyers', 'newBuyers',
    'existingBuyers', 'potentialBuyers', 'repeatPurchaseRate']) {
    assert.match(app, new RegExp(`key: '${key}'`), `前端未登记扩展字段 ${key}`);
  }
  assert.match(app, /const ERP_BI_EXPORT_FIELDS = \[/, '缺少导出扩展字段定义');
  assert.match(app, /数据来源：卖家中心「店铺数据（Shop Statistics）」报表导入/, '导出扩展字段没有标注来源');
  assert.match(app, /展开 \$\{ERP_BI_FIELDS\.length \+ ERP_BI_EXPORT_FIELDS\.length\} 项/, '展开按钮文案未计入 10 项导出字段');
  assert.doesNotMatch(app, /展开 \$\{ERP_BI_FIELDS\.length\} 项/, '展开按钮仍只报 13 项');

  const overviewUi = fs.readFileSync(path.join(root, 'web/platform-connections-overview-ui-v1.js'), 'utf8');
  assert.doesNotMatch(overviewUi, /展开 13 项/, '平台接入经营明细抽屉仍写死 13 项');
  assert.match(overviewUi, /展开 \$\{BI_FIELDS\.length\} 项/, '平台接入抽屉按钮未使用实际项数');
  assert.match(overviewUi, /const BI_EXPORT_OFFSET = 13;/, '抽屉缺少两组来源分界');
  assert.match(overviewUi, /数据来源：卖家中心「店铺数据（Shop Statistics）」报表导入/, '抽屉缺少导出来源标注');
});

test('退货单价 / 券平台券 / 折扣限购字段都补上了', () => {
  assert.match(app, /item\.itemPrice !== null/, '退货明细没有补商品单价');
  assert.match(app, /voucher\.isAdmin === true/, '券明细没有补平台券标识');
  assert.match(app, /item\.purchaseLimit !== null/, '折扣完整明细没有补限购数');
  assert.match(app, /<span class="erp-item-price">/, '退货单价没有渲染节点');
});

test('事件原因码与详情同时展示，不再二选一', () => {
  // 旧的 reasonCode || detail || '—' 已移除。
  assert.doesNotMatch(app, /event\.reasonCode \|\| event\.detail \|\| '—'/, '事件仍把原因码与详情二选一');
  assert.match(app, /原因码 \$\{escapeHtml\(event\.reasonCode\)\}/, '事件明细没有分别显示原因码');
  assert.match(app, /<small class="erp-event-reason[^>]*>\$\{escapeHtml\(detail\)\}<\/small>/, '事件明细没有显示详情');
});

test('健康全指标弹窗补豁免到期日列', () => {
  assert.match(healthUi, /metric\.exemptionEndDate \|\| '—'/, '全指标弹窗没有渲染豁免到期日');
  assert.match(healthUi, /<th scope="col">豁免到期<\/th>/, '全指标弹窗表头没有豁免到期列');
});

test('CSV 导出同步补列：退货单价 / 平台券 / 事件原因码与详情拆分', () => {
  assert.match(app, /'商品单价'/, '退货 CSV 没有商品单价列');
  assert.match(app, /'平台券'/, '券 CSV 没有平台券列');
  assert.match(app, /'原因码', '详情'/, '事件 CSV 没有拆分原因码与详情');
  // 退货 CSV body 里把 itemPrice 带出来。
  assert.match(app, /item\.itemPrice === null \|\| item\.itemPrice === undefined \? '' : item\.itemPrice/, '退货 CSV 没有写商品单价值');
});

test('经营明细函数真实执行：金额带原币、百分比、计数，空值不崩', () => {
  // 抽取真实函数源码放进沙箱执行。
  const start = app.indexOf('const ERP_BI_FIELDS = [');
  const endMarker = '/** 优惠券按当前时间落在哪个阶段';
  const end = app.indexOf(endMarker, start);
  assert.ok(start > 0 && end > start, '找不到 ERP_BI_FIELDS / erpBiDetailHtml 源码段');
  const source = app.slice(start, end);

  const sandbox = {
    erpOriginalMoney: (value, currency) => `${value} ${currency || ''}`.trim(),
    pctOrDash: value => `${Number(value) * 100}%`,
    numOrDash: value => String(value),
    escapeHtml: value => String(value),
    console,
  };
  vm.runInNewContext(
    `${source}\nthis.__api = { ERP_BI_FIELDS, ERP_BI_EXPORT_FIELDS, erpBiValue, erpBiDetailHtml };`,
    sandbox,
  );
  const { ERP_BI_FIELDS, ERP_BI_EXPORT_FIELDS, erpBiValue, erpBiDetailHtml } = sandbox.__api;

  assert.equal(ERP_BI_FIELDS.length, 13, '品牌主体字段全集应是 13 项');
  assert.equal(ERP_BI_EXPORT_FIELDS.length, 10, '卖家中心导出扩展字段应是 10 项');
  const bi = {
    sales: 1000, itemConversionRate: 0.05, orders: 42, voucherCir: 0.1,
    salesPerOrder: 250, newBuyers: 8, existingBuyers: 12, repeatPurchaseRate: 0.2,
  };
  const byKey = Object.fromEntries(ERP_BI_FIELDS.map(f => [f.key, f]));
  assert.equal(erpBiValue(bi, byKey.sales, 'IDR'), '1000 IDR', '金额按原币格式化');
  assert.equal(erpBiValue(bi, byKey.itemConversionRate, 'IDR'), '5%', '百分比格式化');
  assert.equal(erpBiValue(bi, byKey.orders, 'IDR'), '42', '计数格式化');
  assert.equal(erpBiValue(bi, byKey.voucherSales, 'IDR'), '—', '空值显示破折号');

  const html = erpBiDetailHtml(bi, 'IDR');
  assert.match(html, /营业额/, '面板应列出有值的字段');
  assert.match(html, /1000 IDR/, '面板应带出格式化值');
  assert.match(html, /数据来源：品牌主体/, '面板应标注来源');
  assert.match(html, /数据来源：卖家中心「店铺数据（Shop Statistics）」报表导入/, '面板应标注导出来源');
  assert.match(html, /客单价/, '面板应列出客单价');
  assert.match(html, /250 IDR/, '面板应带出客单价数值');
  assert.match(html, /新买家数/, '面板应列出新买家数');
  assert.match(html, /20%/, '面板应格式化复购率');
  assert.doesNotMatch(html, /商品浏览/, '面板不应列出空值字段（productViews 未提供）');
  assert.match(erpBiDetailHtml(null, 'IDR'), /还没有经营数据/, '无 BI 数据时给提示');
});
