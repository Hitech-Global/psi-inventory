'use strict';

/**
 * 视频 / 联盟：金额列的折人民币口径 + 视频表现表的列宽布局。
 *
 * 1. 系统设置里已经配置了汇率（IDR 2700 等），页面却仍显示「未配置汇率」——
 *    根因不是汇率没配，而是后端只给一部分金额列算过 xxxCny：
 *    · 视频表现：确认销售额 confirmedSales 没算；
 *    · 视频按天：确认销售额 + 转化单 / 确认转化单 / 发现场 / 确认发现场销售额 4 列没算；
 *    · 转化订单明细：品牌佣金 / 成交 / 退款 / 达人佣金 / MCN 佣金 / 服务费 与商品明细都没算。
 *    本测试锁住这些字段：配置了汇率的币种必须算得出来，缺汇率才进 missingCurrencies。
 * 2. 视频表现表 table-layout:fixed，新增 3 列（确认订单 / 确认销量 / 确认销售额）+ 类型列后，
 *    列宽表只写到第 15 列，后 4 列被挤到零宽、表头文字叠在一起 —— 锁住 19 列都有列宽、
 *    min-width 覆盖列宽合计。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const { attachShopContentCny, buildRateMap } = require('../src/exchange-rate-service');

const rateMap = buildRateMap([{ currency: 'IDR', ratePerCny: 2700 }]);

test('汇率：视频表现与视频按天的 6 个金额口径都用已配置的汇率折人民币', () => {
  const out = attachShopContentCny({
    videos: [
      { currency: 'IDR', sales: 270000, confirmedSales: 135000 },
    ],
    videoDaily: [
      {
        currency: 'IDR',
        sales: 270000,
        confirmedSales: 270000,
        placedConversionSales: 135000,
        confirmedConversionSales: 135000,
        placedDiscoverySales: 54000,
        confirmedDiscoverySales: 54000,
      },
    ],
  }, rateMap);

  assert.equal(out.videos[0].salesCny, 100);
  assert.equal(out.videos[0].confirmedSalesCny, 50, '视频表现 · 确认销售额也要折人民币');
  const d = out.videoDaily[0];
  assert.equal(d.salesCny, 100);
  assert.equal(d.confirmedSalesCny, 100);
  assert.equal(d.placedConversionSalesCny, 50, '转化单销售额要折人民币');
  assert.equal(d.confirmedConversionSalesCny, 50, '确认转化单销售额要折人民币');
  assert.equal(d.placedDiscoverySalesCny, 20, '发现场销售额要折人民币');
  assert.equal(d.confirmedDiscoverySalesCny, 20, '确认发现场销售额要折人民币');
  assert.deepEqual(out.fx.missingCurrencies, [], '汇率配好了就不该有任何币种进缺汇率清单');
});

test('汇率：转化订单的订单级金额与商品明细金额都折人民币', () => {
  const out = attachShopContentCny({
    affiliateConversions: [
      {
        currency: 'IDR',
        brandCommission: 2700,
        purchaseValue: 54000,
        refundAmount: 0,
        affiliateCommission: 1350,
        mcnCommission: 1350,
        serviceFee: 270,
        items: [
          {
            price: 27000,
            purchaseValue: 54000,
            refundAmount: 0,
            brandCommission: 2700,
            commissionToAffiliate: 1350,
            commissionToMcn: 1350,
            serviceFee: 270,
          },
        ],
      },
    ],
  }, rateMap);
  const row = out.affiliateConversions[0];
  assert.equal(row.brandCommissionCny, 1);
  assert.equal(row.purchaseValueCny, 20);
  assert.equal(row.refundAmountCny, 0);
  assert.equal(row.affiliateCommissionCny, 0.5);
  assert.equal(row.mcnCommissionCny, 0.5);
  assert.equal(row.serviceFeeCny, 0.1);
  const item = row.items[0];
  assert.equal(item.priceCny, 10);
  assert.equal(item.purchaseValueCny, 20);
  assert.equal(item.brandCommissionCny, 1);
  assert.equal(item.commissionToAffiliateCny, 0.5);
  assert.equal(item.commissionToMcnCny, 0.5);
  assert.equal(item.serviceFeeCny, 0.1);
});

test('汇率：真的没配汇率的币种仍然给 null，不拿别的币种顶', () => {
  const out = attachShopContentCny({
    videoDaily: [{ currency: 'THB', sales: 1000, placedDiscoverySales: 100 }],
  }, rateMap);
  assert.equal(out.videoDaily[0].salesCny, null);
  assert.equal(out.videoDaily[0].placedDiscoverySalesCny, null);
  assert.deepEqual(out.fx.missingCurrencies, ['THB']);
});

test('前端：视频按天的拆分销售额与转化订单金额列都传了 cny 值', () => {
  const page = read('web/shop-content-ui-v1.js');
  for (const field of [
    'placedConversionSales', 'confirmedConversionSales',
    'placedDiscoverySales', 'confirmedDiscoverySales',
  ]) {
    assert.ok(
      page.includes(`moneyCell(row.${field}, rowCurrency(row), row.${field}Cny)`),
      `视频按天 ${field} 要传折人民币值，否则双显示 / 人民币口径会误报「未配置汇率」`,
    );
  }
  for (const field of [
    'brandCommission', 'purchaseValue', 'refundAmount',
    'affiliateCommission', 'mcnCommission', 'serviceFee',
  ]) {
    assert.ok(
      page.includes(`moneyCell(row.${field}, rowCurrency(row), row.${field}Cny)`),
      `转化订单 ${field} 要传折人民币值`,
    );
  }
});

test('路由：/shop-content/affiliate-conversions 给行附折人民币并返回 fx', () => {
  const router = read('src/http-router.js');
  const start = router.indexOf("'/shop-content/affiliate-conversions'");
  assert.ok(start > 0);
  const block = router.slice(start, start + 4000);
  assert.ok(block.includes('attachShopContentCny({ affiliateConversions: rows }'), '转化订单要按同一套汇率折算');
  assert.ok(block.includes('fx: withFx.fx'), '要回传 fx 元信息（缺少币种清单）');
});

test('布局：视频表现表 19 列都有列宽，min-width 覆盖列宽合计', () => {
  const css = read('web/styles.css');
  const widths = {};
  for (const match of css.matchAll(/([^{}]*#contentVideoHead[^{}]*)\{width:(\d+)px\}/g)) {
    for (const child of match[1].matchAll(/nth-child\((\d+)\)/g)) {
      widths[Number(child[1])] = Number(match[2]);
    }
  }
  for (let i = 1; i <= 19; i += 1) {
    assert.ok(widths[i] > 0, `视频表现表第 ${i} 列缺少列宽 —— fixed 布局下会被压成零宽、表头文字叠在一起`);
  }
  const sum = Object.values(widths).reduce((total, value) => total + value, 0);
  const minWidth = Number((css.match(/\.content-video-table\{table-layout:fixed;min-width:(\d+)px\}/) || [])[1]);
  assert.ok(minWidth >= sum, `video 表 min-width(${minWidth}) 要 ≥ 列宽合计(${sum})`);
});

test('布局：固定列宽表格的单元格必须省略溢出，店铺名不能压住数据日期', () => {
  const css = read('web/styles.css');
  assert.match(css, /#view-content \.content-video-table tbody td,\s*#view-content \.content-video-table thead th,[\s\S]{0,200}?overflow:hidden;text-overflow:ellipsis;white-space:nowrap/);
  assert.ok(Number((css.match(/#contentVideoHead th:nth-child\(4\)\{width:(\d+)px\}/) || [])[1]) >= 180,
    '店铺列需要足够宽度，避免常见店铺名被挤压');
  const js = read('web/shop-content-ui-v1.js');
  assert.match(js, /key: 'shopId'[^}]*cell: row => \{ const title = escapeHtml\(shopTitle\(row\.shopId\)\); return `<span title="\$\{title\}">\$\{title\}<\/span>`; \}/,
    '超长店铺名省略后仍要能悬停查看完整名称');
});
