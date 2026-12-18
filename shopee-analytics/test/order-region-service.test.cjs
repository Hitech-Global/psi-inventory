'use strict';

/**
 * 订单地区分布的口径测试。
 *
 * ★ Shopee 只有国家码，TikTok 才有省 —— 省份榜不能凭空生出来。
 * ★ 金额按币种分开；取消单不算营业额；没地区的订单计入 unknown，不丢；
 *   TikTok 收货地址被清空时按店铺国家回填。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  aggregateOrderRegions,
  loadOrderRegions,
} = require('../src/order-region-service');

function shopeeOrder(region, status, currency, amount, qty = 1) {
  return {
    order_status: status, currency, total_amount: amount,
    raw_json: {
      region,
      item_list: [{ model_quantity_purchased: qty }],
    },
  };
}

function tiktokOrder(country, province, status, currency, amount, units = 1) {
  const district = [];
  if (country) district.push({ address_level: 'L0', iso_code: country, address_name: country });
  if (province) district.push({ address_level: 'L1', address_name: province });
  return {
    order_status: status, currency, gmv_order_total: amount, units,
    raw_json: { recipient_address: { district_info: district } },
  };
}

test('国家榜：两个平台可相加，金额按币种分开', () => {
  const result = aggregateOrderRegions({
    shopeeRows: [
      shopeeOrder('ID', 'COMPLETED', 'IDR', 100000, 2),
      shopeeOrder('ID', 'CANCELLED', 'IDR', 50000, 1),
    ],
    tiktokRows: [
      tiktokOrder('ID', 'Jawa Barat', 'COMPLETED', 'IDR', 80000, 3),
    ],
  });
  const id = result.countries.find(row => row.countryCode === 'ID');
  assert.ok(id);
  assert.equal(id.orders, 3, '两家平台各出订单，国家层相加');
  assert.equal(id.units, 2 + 1 + 3, '销量按件相加');
  assert.equal(id.revenueOrders, 2, '取消单不算营业额');
  assert.equal(id.cancelledOrders, 1);
  assert.equal(id.cancelRate, 33.33);
  assert.equal(id.moneyByCurrency.IDR, 180000, '100000 + 80000，取消单的 50000 不计');
  assert.deepEqual(Object.keys(id.moneyByCurrency), ['IDR']);
});

test('省份榜只来自 TikTok，Shopee 不会凭空长出省份', () => {
  const result = aggregateOrderRegions({
    shopeeRows: [shopeeOrder('ID', 'COMPLETED', 'IDR', 100000, 2)],
    tiktokRows: [
      tiktokOrder('ID', 'Jawa Barat', 'COMPLETED', 'IDR', 80000, 3),
      tiktokOrder('ID', 'DKI Jakarta', 'COMPLETED', 'IDR', 90000, 1),
    ],
  });
  assert.equal(result.provinces.length, 2, '只有两条 TikTok 省份记录');
  assert.ok(result.provinces.every(row => row.label.includes('·')));
  assert.equal(result.coverage.shopeeOrders, 1);
  assert.equal(result.coverage.tiktokOrders, 2);
});

test('TikTok 收货地址被平台清空时按店铺国家回填，不再落「未标注地区」', () => {
  const shop = { regionGroup: 'ROW', shopId: '7494470188527944708', region: 'ID' };
  const cancelled = tiktokOrder(null, null, 'CANCELLED', 'IDR', 0, 1);
  cancelled.region_group = shop.regionGroup;
  cancelled.shop_id = shop.shopId;
  const result = aggregateOrderRegions({ tiktokRows: [cancelled], tiktokShops: [shop] });
  const id = result.countries.find(row => row.countryCode === 'ID');
  assert.ok(id, '应归到印尼而不是未标注');
  assert.equal(id.orders, 1);
  assert.equal(id.cancelledOrders, 1);
  assert.equal(result.countries.some(row => row.countryCode === null), false);
  assert.equal(result.coverage.tiktokFilledByShopRegion, 1);
  assert.equal(result.coverage.tiktokWithoutCountry, 0);
});

test('店铺也没有国家时仍计入「未标注地区」', () => {
  const row = tiktokOrder(null, null, 'UNPAID', 'IDR', 0, 1);
  row.region_group = 'ROW';
  row.shop_id = '7494470188527944708';
  const result = aggregateOrderRegions({
    tiktokRows: [row],
    tiktokShops: [{ regionGroup: 'ROW', shopId: '7494470188527944708', region: null }],
  });
  const unknown = result.countries.find(row => row.countryCode === null);
  assert.equal(unknown.orders, 1);
  assert.equal(result.coverage.tiktokWithoutCountry, 1);
  assert.equal(result.coverage.tiktokFilledByShopRegion, 0);
});

test('没给地区的订单计入「未标注地区」，不丢单', () => {
  const result = aggregateOrderRegions({
    shopeeRows: [shopeeOrder(null, 'COMPLETED', 'IDR', 100000, 1)],
    tiktokRows: [tiktokOrder(null, null, 'COMPLETED', 'IDR', 50000, 1)],
  });
  const unknown = result.countries.find(row => row.countryCode === null);
  assert.equal(unknown.orders, 2);
  assert.equal(unknown.label, '未标注地区');
  assert.equal(result.coverage.shopeeWithoutRegion, 1);
  assert.equal(result.coverage.tiktokWithoutDistrict, 1);
});

test('币种不同不相加', () => {
  const result = aggregateOrderRegions({
    shopeeRows: [],
    tiktokRows: [
      tiktokOrder('ID', 'Jawa Barat', 'COMPLETED', 'IDR', 100000, 1),
      tiktokOrder('MY', 'Selangor', 'COMPLETED', 'MYR', 50, 1),
    ],
  });
  const idr = result.countries.find(row => row.countryCode === 'ID');
  const myr = result.countries.find(row => row.countryCode === 'MY');
  assert.deepEqual(idr.moneyByCurrency, { IDR: 100000 });
  assert.deepEqual(myr.moneyByCurrency, { MYR: 50 });
});

test('loadOrderRegions 用假 pool 验证 SQL 参数（含地区默认时区）', async () => {
  const calls = [];
  const pool = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('shopee_orders')) {
        return { rows: [shopeeOrder('TH', 'COMPLETED', 'THB', 200, 2)] };
      }
      return { rows: [tiktokOrder('SG', null, 'COMPLETED', 'SGD', 30, 1)] };
    },
  };
  const result = await loadOrderRegions({
    pool,
    shopIds: [123],
    tiktokShops: [{ regionGroup: 'ROW', shopId: '7496151954588993629' }],
    startDate: '2026-12-01', endDate: '2026-12-03', timezone: 'Asia/Bangkok',
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].params[0], [123]);
  assert.equal(calls[0].params[1], 'Asia/Bangkok');
  assert.deepEqual(calls[1].params[0], ['ROW']);
  assert.deepEqual(calls[1].params[1], ['7496151954588993629']);
  const th = result.countries.find(row => row.countryCode === 'TH');
  assert.deepEqual(th.moneyByCurrency, { THB: 200 });
  const sg = result.countries.find(row => row.countryCode === 'SG');
  assert.deepEqual(sg.moneyByCurrency, { SGD: 30 });
});

test('loadOrderRegions 参数校验', async () => {
  await assert.rejects(
    () => loadOrderRegions({ pool: null, startDate: '2026-01-01', endDate: '2026-01-02' }),
    /pool is required/,
  );
  await assert.rejects(
    () => loadOrderRegions({ pool: { query() {} }, startDate: '', endDate: '2026-01-02' }),
    /startDate \/ endDate are required/,
  );
});
