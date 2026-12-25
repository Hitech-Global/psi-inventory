'use strict';

/**
 * 回归测试：ERP 能拿到的数据，前端都要在合适的位置展现出来。
 *
 * 覆盖：
 *   1. 接口把已落库的优惠券 / 折扣活动 / 退货逐单明细读出来，事件不再截断在 200 条；
 *   2. 页面新增退货退款明细、优惠券、折扣活动三张表与事件类型筛选；
 *   3. 仓储查询的映射与去重键（事件去重带 shop_id、allow limit=null 不截断）；
 *   4. 三份仓库副本（主 / system-audit / tiktok-marketing）同步。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
// ★ 另外两个历史工作副本（system-audit / tiktok-marketing）已不存在，只校验当前主仓库。
const copies = [{ name: 'psi-inventory', root }];

const readCopy = (copy, rel) => fs.readFileSync(path.join(copy.root, rel), 'utf8');

test('三副本接口都读取券 / 折扣 / 退货明细，且事件不再截断', () => {
  for (const copy of copies) {
    const router = readCopy(copy, 'src/http-router.js');
    assert.match(router, /listVouchersForErp\(db,/, `${copy.name}: 接口没有读取优惠券`);
    assert.match(router, /listDiscountsForErp\(db,/, `${copy.name}: 接口没有读取折扣活动`);
    assert.match(router, /returnRepository\.listDetails\(/, `${copy.name}: 接口没有读取退货逐单明细`);
    assert.match(router, /listEvents\(\{ shopIds: allowed, limit: null \}\)/, `${copy.name}: 事件仍被截断`);
    assert.match(router, /key: 'vouchers'/, `${copy.name}: 能力清单没有优惠券`);
    assert.match(router, /key: 'discounts'/, `${copy.name}: 能力清单没有折扣活动`);
    assert.match(router, /returnRefundCny/, `${copy.name}: 汇总缺少退款折人民币`);
    assert.match(router, /voucherCount/, `${copy.name}: 汇总缺少优惠券数`);
    assert.match(router, /discountCount/, `${copy.name}: 汇总缺少折扣数`);
    assert.doesNotMatch(router, /listEvents\(\{ shopIds: allowed, limit: 200 \}\)/, `${copy.name}: 还在用 200 条上限`);
  }
});

test('页面有优惠券 / 折扣活动 / 事件筛选，退货明细已并入订单页并由弹窗复用渲染', () => {
  for (const copy of copies) {
    const html = readCopy(copy, 'web/index.html');
    const app = readCopy(copy, 'web/app.js');
    const css = readCopy(copy, 'web/styles.css');
    for (const id of ['erpVoucherRows', 'erpDiscountRows', 'healthEventsModalFilter', 'erpVoucherFilter', 'erpDiscountFilter']) {
      assert.ok(html.includes(`id="${id}"`), `${copy.name}: 页面缺少 #${id}`);
    }
    assert.doesNotMatch(html, /id="erpPaneReturns"|id="erpReturnRows"/, `${copy.name}: ERP 页不应再有退货退款页签与明细表`);
    for (const fn of ['renderErpReturns(data)', 'renderErpVouchers(data)', 'renderErpDiscounts(data)', 'renderErpEvents(data)']) {
      assert.ok(app.includes(`function ${fn}`), `${copy.name}: 缺少渲染函数 ${fn}`);
    }
    assert.match(app, /row\.refundCny/, `${copy.name}: 退货金额没有折人民币口径`);
    assert.match(app, /renderErpReturnsInto\(/, `${copy.name}: 订单页弹窗需复用退货明细渲染`);
    // ★ 四张明细表不再整表塞进概览接口，改走分页接口（section=returns|vouchers|discounts|events）。
    assert.match(app, /erp-capability\/details\?/, `${copy.name}: 明细没有走分页接口`);
    assert.match(app, /section === 'vouchers'/, `${copy.name}: 没渲染优惠券`);
    assert.match(app, /section === 'discounts'/, `${copy.name}: 没渲染折扣活动`);
    assert.match(app, /ERP_RETURN_REASON_LABELS/, `${copy.name}: 退货原因没有翻译`);
    assert.ok(css.includes('.erp-cell-stack'), `${copy.name}: 缺少明细单元格样式`);
  }
});

test('店铺活动导航与页头改名，多语言词条齐备', () => {
  const html = readCopy(copies[0], 'web/index.html');
  const i18n = readCopy(copies[0], 'web/i18n-v1.js');
  const langs = readCopy(copies[0], 'web/i18n-langs-v1.js');
  const ptEs = readCopy(copies[0], 'web/i18n-pt-es-v1.js');
  assert.match(html, /data-view="erp"[^>]*>店铺活动<\/button>/, '侧栏应显示店铺活动');
  assert.match(html, /<h2>店铺活动<\/h2>/, '页头应显示店铺活动');
  assert.match(html, /aria-label="店铺活动分组"/, '页签分组名称应同步');
  assert.match(i18n, /\['店铺活动', 'Store Activities'\]/, '英语词条缺失');
  assert.match(ptEs, /\['店铺活动', 'Atividades da Loja', 'Actividades de la Tienda'\]/, '葡语/西语词条缺失');
  for (const text of ['Aktivitas Toko', 'กิจกรรมร้านค้า', 'Hoạt động cửa hàng', '店舗活動']) {
    assert.ok(langs.includes(`['店铺活动', '${text}']`) || langs.includes(`["店铺活动", "${text}"]`), `缺少店铺活动翻译：${text}`);
  }
});

test('事件去重键带 shop_id，limit=null 表示不截断', async () => {
  const { ShopeeShopHealthRepository } = require('../src/shop-health-repository');
  let captured = null;
  const row = (shopId) => ({
    shop_id: shopId, event_date: '2026-12-01T00:00:00.000Z', event_kind: 'penalty_point',
    event_id: 'E-1', metric_key: null, reason_code: '6', order_sn: null, item_id: null,
    title: '扣分', detail: null, severity: null,
  });
  const pool = {
    async query(sql, params) {
      captured = { sql, params };
      return { rows: [row(1), row(1), row(2)] };
    },
  };
  const repo = new ShopeeShopHealthRepository({ pool });
  const events = await repo.listEvents({ shopIds: null, limit: null });
  assert.equal(captured.params[1], null, 'limit=null 要原样传给 SQL');
  assert.equal(events.length, 2, '两家店的同一 event_id 都要保留，同一家店的重复只留一条');
  assert.deepEqual(events.map(e => e.shopId), [1, 2]);
});

test('退货明细带出商品行、原因原文与退款金额', async () => {
  const { ShopeeReturnRepository } = require('../src/return-repository');
  let capturedSql = '';
  const pool = {
    async query(sql) {
      capturedSql = sql;
      return {
        rows: [{
          shop_id: '1520133690', return_sn: 'R1', order_sn: 'O1', status: 'ACCEPTED',
          reason: 'FUNCTIONAL_DMG', currency: 'IDR', refund_amount: '724824.000000',
          create_time: '1788275475', update_time: '1789054843',
          text_reason: '灯不亮', return_solution: 'refund', return_refund_type: 'RR',
          tracking_number: 'TRK1', logistics_status: 'DONE', needs_logistics: 'true',
          items: [{ itemId: 50056170265, modelId: 310561007800, quantity: 1, itemPrice: 937500,
            refundAmount: 724824, name: 'Keyboard', itemSku: 'K686', variationSku: 'RDK686' }],
        }],
      };
    },
    async connect() { throw new Error('not used'); },
  };
  const repo = new ShopeeReturnRepository({ pool });
  const rows = await repo.listDetails({ shopIds: [1], limit: 500 });
  assert.match(capturedSql, /shopee_return_items/, '必须联查退货商品表');
  assert.match(capturedSql, /text_reason/, '必须带出原因原文');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].returnSn, 'R1');
  assert.equal(rows[0].refundAmount, 724824);
  assert.equal(rows[0].textReason, '灯不亮');
  assert.equal(rows[0].needsLogistics, true);
  assert.equal(rows[0].items.length, 1);
  assert.equal(rows[0].items[0].refundAmount, 724824);
  assert.equal(rows[0].items[0].variationSku, 'RDK686');
});

test('优惠券与折扣查询映射平台原值', async () => {
  const { listVouchersForErp, listDiscountsForErp } = require('../src/promotion-repository');
  const voucherPool = {
    async query() {
      return {
        rows: [{
          shop_id: '1200242732', voucher_id: '1557743774351360', voucher_code: 'CODE1',
          voucher_name: '测试券', voucher_type: 1, reward_type: 2, start_time: '1795366800',
          end_time: '1796059199', percentage: '1.000000', discount_amount: null,
          max_price: '100000.000000', min_basket_price: '50000.000000',
          usage_quantity: 999999, current_usage: 1, is_admin: false, item_count: 3,
          synced_at: '2026-12-17T10:00:00.000Z',
        }],
      };
    },
  };
  const vouchers = await listVouchersForErp(voucherPool, { shopIds: [1], limit: 10 });
  assert.equal(vouchers[0].voucherType, 1);
  assert.equal(vouchers[0].rewardType, 2);
  assert.equal(vouchers[0].percentage, 1);
  assert.equal(vouchers[0].maxPrice, 100000);
  assert.equal(vouchers[0].itemCount, 3);
  assert.equal(vouchers[0].syncedAt, '2026-12-17T10:00:00.000Z');

  const discountPool = {
    async query() {
      return {
        rows: [{
          shop_id: '1802203712', discount_id: '531623922057299', discount_name: 'Daily Price',
          status: 'ongoing', start_time: '1796055000', end_time: '1806508740', source: 0,
          item_count: 80, sku_count: 61,
          sample: [{ itemId: 1, modelId: 2, name: 'A', modelName: 'M', originalPrice: 3999, promotionPrice: 2139 }],
          synced_at: '2026-12-17T10:00:00.000Z',
        }],
      };
    },
  };
  const discounts = await listDiscountsForErp(discountPool, { shopIds: [1], limit: 10 });
  assert.equal(discounts[0].name, 'Daily Price');
  assert.equal(discounts[0].status, 'ongoing');
  assert.equal(discounts[0].itemCount, 80);
  assert.equal(discounts[0].skuCount, 61);
  assert.equal(discounts[0].sample[0].promotionPrice, 2139);
});

test('ERP 优惠券 / 折扣明细表有明确列宽并允许折行，避免文字溢出重叠', () => {
  const html = readCopy(copies[0], 'web/index.html');
  const app = readCopy(copies[0], 'web/app.js');
  const css = readCopy(copies[0], 'web/styles.css');
  // ★ 两张 ERP 明细表带专用类：不再跟着 .apps-table 把列宽平均切开
  assert.match(html, /<table class="apps-table erp-detail-table erp-vouchers-table">/, '优惠券表缺少明细表类');
  assert.match(html, /<table class="apps-table erp-detail-table erp-discounts-table">/, '折扣活动表缺少明细表类');
  assert.match(css, /\.erp-detail-table\{table-layout:fixed;min-width:1160px\}/, '明细表需要固定布局与最小宽度');
  assert.match(css, /\.erp-detail-table tbody td\{[^}]*white-space:normal/, '明细表单元格要允许换行');
  for (let i = 1; i <= 9; i += 1) {
    assert.match(
      css,
      new RegExp(`\\.erp-vouchers-table thead th:nth-child\\(${i}\\)\\{width:[0-9.]+%\\}`),
      `优惠券表缺少第 ${i} 列列宽`,
    );
  }
  // ★ 有效期拆成「开始 / 结束 / 状态」三行，不再一条长日期溢出到「发放 / 已用」列
  assert.match(app, /erp-period/, '优惠券有效期应拆行显示');
  assert.match(app, /validityStart/, '有效期开始日期应单独变量渲染');
  assert.match(app, /validityEnd/, '有效期结束日期应单独变量渲染');
  // ★ 展开的商品清单改为浮层，不受「适用商品」窄列宽度限制
  assert.match(css, /\.erp-detail-table \.erp-items-panel\{[^}]*position:absolute/, '商品明细面板应脱离窄列宽度');
  assert.match(app, /erp-expand-wrap/, '展开按钮应包在定位容器内');
});

test('ERP 折扣活动「展开全部明细」在当前列表展示全部规格', () => {
  const html = readCopy(copies[0], 'web/index.html');
  const app = readCopy(copies[0], 'web/app.js');
  const css = readCopy(copies[0], 'web/styles.css');
  const i18n = readCopy(copies[0], 'web/i18n-v1.js');
  const langs = readCopy(copies[0], 'web/i18n-langs-v1.js');
  const ptEs = readCopy(copies[0], 'web/i18n-pt-es-v1.js');
  // ★ 弹窗结构：标题 / 副标题 / 活动信息 / 搜索 / 表格容器
  assert.match(html, /<div id="erpDiscountDetailModal" class="modal-backdrop hidden"/, '缺少折扣明细弹窗');
  assert.match(html, /<h2 id="erpDiscountDetailTitle">折扣活动明细<\/h2>/, '弹窗标题缺失');
  assert.match(html, /<p id="erpDiscountDetailSub">正在读取明细…<\/p>/, '弹窗副标题缺失');
  assert.match(html, /<input type="search" id="erpDiscountDetailSearch"[^>]*placeholder="搜索商品 \/ 规格 \/ SKU"/, '弹窗缺少搜索框');
  assert.match(html, /<div id="erpDiscountDetailBody" class="erp-discount-detail-body"><\/div>/, '弹窗缺少表格容器');
  // ★ 折扣按钮在当前活动行下方展开完整规格列表，不再打断活动对比。
  assert.match(app, /aria-expanded="false" aria-controls="\$\{detailId\}" data-erp-kind="discount"/, '折扣「展开全部明细」按钮应关联行内明细');
  assert.match(app, /class="erp-discount-inline-row" hidden/, '缺少行内明细容器');
  assert.match(app, /if \(btn\.getAttribute\('data-erp-kind'\) === 'discount'\) \{\s*erpToggleDiscountInline\(btn\);/, '点击折扣展开应切换行内明细');
  assert.match(app, /function erpToggleDiscountInline\(/, '缺少行内折扣明细逻辑');
  assert.match(app, /function erpDiscountItemsTableHtml\(/, '缺少可复用的完整明细表格渲染');
  assert.match(app, /erpDiscountItemsTableHtml\(items, ctx\.currency\(shopId\)\)/, '行内明细应展示完整商品与规格');
  assert.match(css, /\.erp-discount-inline-row td\{[^}]*background:#f8fafc/, '行内明细需要有清晰边界');
  assert.match(css, /\.erp-discount-inline-panel\{[^}]*max-height:420px;overflow:auto/, '行内明细需要独立滚动');
  // 明细表列：商品 / 规格、原价、促销价、折扣、促销库存、常规库存、限购
  for (const col of ['商品 / 规格', '原价', '促销价', '折扣', '促销库存', '常规库存', '限购']) {
    assert.ok(app.includes('>' + col + '<'), `折扣明细表缺少列头：${col}`);
  }
  assert.match(app, /没有匹配的明细/, '搜索无结果时需要提示');
  // ★ 弹窗明细表不加全局排序箭头：价格列是「3,999 THB」文本，按字符串排序会排错。
  assert.match(app, /<th scope="col" data-no-sort>商品 \/ 规格<\/th>/, '弹窗表头应跳过全局排序箭头注入');
  assert.match(app, /data-erp-discount-retry/, '加载失败时需要重试按钮');
  // ★ 弹窗样式：固定高度、内部滚动、表格固定列宽
  assert.match(css, /\.erp-discount-detail-modal\{width:min\(1120px,96vw\);max-height:calc\(100vh - 48px\);display:flex;flex-direction:column;overflow:hidden\}/, '弹窗需要固定高度并内部滚动');
  assert.match(css, /\.erp-discount-detail-table\{width:100%;min-width:860px;table-layout:fixed/, '折扣明细表需要固定列宽');
  assert.match(css, /\.erp-discount-detail-table thead th\{position:sticky;top:0/, '明细表头需吸顶');
  // ★ 新增文案六语言齐备
  for (const key of ['折扣活动明细', '正在读取明细…', '搜索商品 / 规格 / SKU', '常规库存', '没有匹配的明细', '重试']) {
    assert.ok(i18n.includes(`"${key}"`) || i18n.includes(`'${key}'`), `i18n-v1 缺少词条：${key}`);
    assert.ok(langs.includes(`["${key}"`) || langs.includes(`['${key}'`), `i18n-langs 缺少词条：${key}`);
  }
  assert.ok(i18n.includes('显示 (\\d+) \\/ (\\d+) 条明细'), '缺少「显示 N / M 条明细」计数模式');
  for (const repl of ['Menampilkan $1 / $2 item', 'แสดง $1 / $2 รายการ', 'Hiển thị $1 / $2 mục']) {
    assert.ok(langs.includes(repl), `langs 缺少计数替换串：${repl}`);
  }
  for (const key of ['折扣活动明细', '正在读取明细…', '搜索商品 / 规格 / SKU', '常规库存', '没有匹配的明细', '重试']) {
    assert.ok(ptEs.includes(`"${key}"`), `i18n-pt-es 缺少词条：${key}`);
  }
  for (const repl of ['Exibindo $1 / $2 itens', 'Mostrando $1 / $2 elementos']) {
    assert.ok(ptEs.includes(repl), `pt/es 缺少计数替换串：${repl}`);
  }
});
