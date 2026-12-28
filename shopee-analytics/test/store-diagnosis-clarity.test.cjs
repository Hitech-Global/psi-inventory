'use strict';

/**
 * 店铺诊断页「缺数」表达契约。
 *
 * ★ 五项经营结果来自同一份卖家中心店铺数据报表 ——
 *   整份没导入时不能把两项说成「导出导入」、三项说成「没有数据」，
 *   也不能铺五个「—」占屏，更不该把「71 SKU」说成全店商品数。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const {
  metricSources,
  sourceSummary,
  sourceLabel,
  sourceHint,
} = require('../src/metric-sources');
const { ShopeeQueryRepository } = require('../src/query-repository');

// ── 缺 BI 时五项统一标「待导入」 ──
const missing = metricSources({ shopBiAvailable: false }, { shopBiMissing: true });
for (const key of ['sales', 'orders', 'productClicks', 'clickToOrder', 'aov']) {
  assert.equal(missing[key], 'pending', `${key} 必须说成待导入，而不是导出导入/没有数据`);
}
assert.equal(sourceSummary(missing).kind, 'pending');
assert.equal(sourceSummary(missing).pendingCount, 5);
assert.equal(sourceLabel('pending'), '待导入');
assert.ok(sourceHint('pending').includes('店铺数据报表'));

// ── 总览页沿用原细分口径，不被诊断页改动波及 ──
const legacy = metricSources({ shopBiAvailable: false }, {});
assert.equal(legacy.sales, 'import');
assert.equal(legacy.productClicks, 'none');

// ── 已导入 Product Card 周期要查得出来，用于说明「数据在，只是周期不匹配」 ──
(async () => {
  const calls = [];
  const repo = new ShopeeQueryRepository({
    pool: {
      query: async (sql, params) => {
        calls.push({ sql, params });
        return { rows: [
          { start_date: '2026-12-20', end_date: '2026-12-26', rows: 71 },
          { start_date: '2026-12-13', end_date: '2026-12-19', rows: 68 },
        ] };
      },
    },
  });
  const periods = await repo.getShopProductCardPeriods({ shopId: 1520133690 });
  assert.equal(periods.length, 2);
  assert.equal(periods[0].startDate, '2026-12-20');
  assert.equal(periods[0].endDate, '2026-12-26');
  assert.equal(periods[0].rows, 71);
  assert.ok(calls[0].sql.includes('GROUP BY start_date, end_date'));
  assert.deepEqual(calls[0].params, [1520133690, 12]);

  const html = read('web/index.html');
  const app = read('web/app.js');
  const styles = read('web/styles.css');
  const router = read('src/http-router.js');

  // ── 页面结构：空列可收起、补数引导有容器 ──
  for (const marker of ['id="storeDataGuide"', 'data-store-bi-col', 'data-store-pc-col']) {
    assert.ok(html.includes(marker), `index.html 缺少 ${marker}`);
  }
  assert.ok(html.includes('/app.js?v=20261228-store-diagnosis-traffic-tab-v2'), '静态资源版本需升级');
  assert.ok(html.includes('/styles.css?v=20261228-store-diagnosis-traffic-tab-v2'), '样式版本需升级');

  // ── 补数入口指向报表导入，而不是 OAuth 授权 ──
  for (const marker of ['openShopTrafficImport', 'ShopeeTrafficImport', 'storeGuideImportBtn']) {
    assert.ok(app.includes(marker), `app.js 缺少 ${marker}`);
  }
  assert.ok(app.includes('店铺数据（Shop Statistics）'), '必须说清缺的是哪份报表');
  assert.ok(!app.includes('biStatus.onclick = () => goToPlatformConnections()'), 'BI 徽标不应再跳平台接入');

  // ── SKU 计数语义、覆盖天数、周期范围 ──
  assert.ok(app.includes('个有广告数据的商品'), 'SKU 计数需说明是广告商品数');
  assert.ok(app.includes('已覆盖 ${num(biDays)}/${num(expectedDays)} 天'), '需显式标注 BI 覆盖天数');
  assert.ok(app.includes('productCardPeriodText'), '需展示已导入但周期对不上的 Product Card 区间');
  assert.ok(app.includes('经营数据未同步'), '增长来源缺数时要说明原因');
  assert.ok(app.includes('classList.toggle(\'bi-missing\', biMissing)'), '需按可用性收起空列');
  assert.ok(app.includes('classList.toggle(\'pc-missing\', pcMissing)'), '需按 Product Card 匹配情况收起空列');

  // ── 既有安全文案不能被改掉 ──
  assert.ok(app.includes('不计算广告占比和非广告销售'), '保留归因安全提示');
  assert.ok(app.includes('moneyOrDash(metrics.sales'), '保留 BI 空值安全渲染');

  assert.ok(styles.includes('#storeDetail.bi-missing [data-store-bi-col]'), '样式需收起 BI 空列');
  assert.ok(styles.includes('#storeDetail.pc-missing [data-store-pc-col]'), '样式需收起 Product Card 空列');
  assert.ok(styles.includes('.metric-source.pending'), '待导入标签需有样式');
  assert.ok(styles.includes('.store-data-guide'), '补数引导需有样式');

  assert.ok(router.includes('shopBiMissing:'), 'detail 路由需按整份报表缺失标注来源');
  assert.ok(router.includes('expectedDays'), 'detail 路由需给出周期天数');
  assert.ok(router.includes('biCoverage'), 'detail 路由需给出 BI 覆盖率');
  assert.ok(router.includes('productCardPeriods'), 'detail 路由需暴露已导入周期');

  console.log('Store diagnosis missing-data clarity contract: ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
