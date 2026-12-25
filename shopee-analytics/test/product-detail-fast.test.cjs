'use strict';

/**
 * 商品详情加载提速：
 *   · 后端：23 个独立查询并行（上限 8 并发）、详情短缓存 30s；
 *   · 前端：悬停/聚焦预取 + 60s 内存缓存 + 同请求合并、页签懒渲染；
 *   · i18n：zh 跳过新增子树遍历，非 zh 批量合并并丢弃自身写回记录。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const { ProductManagementRepository } = require('../src/product-management-repository');

const repoSource = read('src/product-management-repository.js');
const ui = read('web/product-management-ui-v1.js');
const i18n = read('web/i18n-v1.js');

function detailPool({ delayMs = 0, failSql = '' } = {}) {
  const state = { queries: 0, active: 0, peak: 0 };
  const pool = {
    async query(sql) {
      state.queries += 1;
      state.active += 1;
      state.peak = Math.max(state.peak, state.active);
      try {
        if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
        if (failSql && sql.includes(failSql)) throw new Error('boom');
        if (sql.includes('FROM shopee_product_models')) return { rows: [] };
        if (sql.includes('FROM shopee_product_promotions')) return { rows: [] };
        if (sql.includes('GREATEST(quantity - cancelled_qty')) {
          return { rows: [{ sales30: 999, units30: 3, orders30: 2, daily: [] }] };
        }
        if (sql.includes('FROM shopee_products p')) {
          return { rows: [{
            shop_id: '1', item_id: '2', item_name: 'X', item_sku: null, item_status: 'NORMAL',
            category_id: null, category_name: null, image_urls: [],
            raw_json: { base_info: { item_name: 'X', has_model: false, item_status: 'NORMAL' } },
            update_time: '1', synced_at: null,
          }] };
        }
        return { rows: [] };
      } finally {
        state.active -= 1;
      }
    },
  };
  return { pool, state };
}

test('仓储：详情短缓存命中直接返回同一对象，不再查库', async () => {
  const { pool, state } = detailPool();
  const repo = new ProductManagementRepository({ pool });
  const first = await repo.getItemDetail({ shopIds: [1], shopId: 1, itemId: 2 });
  const afterFirst = state.queries;
  assert.ok(afterFirst > 5, '首次查了多条');
  const second = await repo.getItemDetail({ shopIds: [1], shopId: 1, itemId: 2 });
  assert.equal(second, first, '缓存命中返回同一对象');
  assert.equal(state.queries, afterFirst, '命中后没有新增查询');
});

test('仓储：详情缓存仍受可见店铺校验约束（越权不命中）', async () => {
  const { pool } = detailPool();
  const repo = new ProductManagementRepository({ pool });
  await repo.getItemDetail({ shopIds: [1], shopId: 1, itemId: 2 });
  const denied = await repo.getItemDetail({ shopIds: [99], shopId: 1, itemId: 2 });
  assert.equal(denied, null, '不在可见店铺内直接返回 null');
});

test('仓储：detailCacheTtlMs=0 关闭缓存；容量上限逐出最旧', async () => {
  const off = detailPool();
  const repoOff = new ProductManagementRepository({ pool: off.pool, detailCacheTtlMs: 0 });
  await repoOff.getItemDetail({ shopIds: [1], shopId: 1, itemId: 2 });
  const n = off.state.queries;
  await repoOff.getItemDetail({ shopIds: [1], shopId: 1, itemId: 2 });
  assert.ok(off.state.queries > n, '关闭缓存后每次都查库');

  const { pool } = detailPool();
  const repo = new ProductManagementRepository({ pool, detailCacheMax: 2 });
  await repo.getItemDetail({ shopIds: [1], shopId: 1, itemId: 2 });
  await repo.getItemDetail({ shopIds: [1], shopId: 1, itemId: 3 });
  await repo.getItemDetail({ shopIds: [1], shopId: 1, itemId: 4 });
  assert.equal(repo.detailCache.size, 2, '不超过容量上限');
  assert.equal(repo.detailCache.has('1:2'), false, '最早的被逐出');
});

test('仓储：详情独立查询并行执行（并发>1 且不超过 8），失败项回落不影响主体', async () => {
  const { pool, state } = detailPool({ delayMs: 15, failSql: 'GREATEST(quantity - cancelled_qty' });
  const repo = new ProductManagementRepository({ pool });
  const t0 = Date.now();
  const item = await repo.getItemDetail({ shopIds: [1], shopId: 1, itemId: 2 });
  const elapsed = Date.now() - t0;
  assert.ok(item && item.itemName === 'X', '主体正常返回');
  assert.ok(state.peak > 1, `并行执行（峰值并发 ${state.peak}）`);
  assert.ok(state.peak <= 8, `并发上限 8（峰值 ${state.peak}）`);
  assert.ok(elapsed < 23 * 15, `总耗时 ${elapsed}ms 明显小于逐条串行`);
  assert.equal(item.orderPerformance, null, '失败的那一条回落为 null');
});

test('仓储源码：并行任务清单覆盖详情补充块，且不再逐段 await', () => {
  assert.match(repoSource, /const detailTasks = \[/);
  assert.match(repoSource, /const workerCount = Math\.min\(8, detailTasks\.length\)/);
  assert.match(repoSource, /this\.detailCacheTtlMs = Math\.max\(0, Number\(detailCacheTtlMs\) \|\| 0\)/);
  assert.match(repoSource, /if \(hit && Date\.now\(\) - hit\.at < this\.detailCacheTtlMs\) return hit\.item/);
  // 原来的串行写法不应残留
  assert.doesNotMatch(repoSource, /extra = extraMap\.get\(`\$\{sid\}:\$\{iid\}`\) \|\| null;/);
});

test('前端：详情请求带 60s 缓存 + 同请求合并，打开详情走 fetchItemDetail', () => {
  assert.match(ui, /const DETAIL_CACHE_TTL = 60000/);
  assert.match(ui, /const detailInflight = new Map\(\)/);
  assert.match(ui, /function fetchItemDetail\(shopId, itemId\)/);
  assert.match(ui, /if \(detailInflight\.has\(key\)\) return detailInflight\.get\(key\)/, '并发请求合并');
  assert.match(ui, /const data = await fetchItemDetail\(shopId, itemId\)/, 'openProductDetail 使用缓存请求');
  assert.match(ui, /document\.addEventListener\('pointerover', prefetchFromEvent\)/, '悬停预取');
  assert.match(ui, /document\.addEventListener\('focusin', prefetchFromEvent\)/, '聚焦预取');
});

test('前端：详情页签懒渲染——只注入当前页签，切换时补注', () => {
  assert.match(ui, /detailTabHtml\.clear\(\);/);
  assert.match(ui, /tab\.id === activeTabId \? tab\.html : ''/, '首次只注入激活页签');
  assert.match(ui, /if \(on && !panel\.childNodes\.length && detailTabHtml\.has\(tabId\)\)/, '切换时懒注入');
  assert.match(ui, /panel\.innerHTML = detailTabHtml\.get\(tabId\)/);
});

test('前端：详情顶部经营快照与固定页签保留完整字段并突出异常', () => {
  const css = read('web/styles.css');
  assert.match(ui, /product-detail-overview-shell/);
  assert.match(ui, /product-detail-facts--snapshot/);
  assert.match(ui, /models\.some\(model => Number\(model\.stock\) === 0\)/, '任一 SKU 缺货都进入 P0 快照');
  assert.match(ui, /product-detail-facts--basic/, '完整基本信息仍保留在概览页签');
  assert.match(css, /\.product-detail-tabs\{position:static;[^}]*flex:0 0 auto/);
  assert.match(css, /\.product-detail-facts--basic\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(ui, /window\.ShopeeI18n\.apply\(body\)/, '详情主体注入后立即应用当前语言');
  assert.match(ui, /window\.ShopeeI18n\.apply\(panel\)/, '懒加载页签也应用当前语言');
});

test('前端：详情弹窗固定尺寸，仅页签内容滚动，切换不改变弹窗位置', () => {
  const css = read('web/styles.css');
  assert.match(css, /\.product-detail-modal\{[^}]*height:min\(860px,calc\(100dvh - 40px\)\)/, '桌面弹窗高度固定并受视口约束');
  assert.match(css, /\.product-detail-body\{display:flex;flex-direction:column;min-height:0;overflow:hidden/, '外层不随内容撑高');
  assert.match(css, /\.product-detail-tab-panels\{flex:1 1 auto;min-height:0;overflow:auto/, '仅内容区滚动');
  assert.match(css, /\.product-detail-overview-shell\{[^}]*flex:0 0 auto/, '图片与快照保持固定');
  assert.match(css, /\.product-detail-foot\{flex:0 0 auto/, '底部口径说明固定');
  assert.doesNotMatch(ui, /detailBody\.scrollTop = 0/, '切换页签不再滚动整个详情外层');
  assert.match(ui, /detailPanels\.scrollTop = 0/, '切换页签仅重置内容区滚动');
});

test('前端：促销摘要固定为有边界的信息卡，图片与文字列不互相撑压', () => {
  const css = read('web/styles.css');
  assert.match(css, /\.product-detail-promo\{\s*display:grid;grid-template-columns:96px minmax\(0,1fr\);[^}]*border:1px solid var\(--pm-line\)/, '促销摘要使用固定图片列与明确边界');
  assert.match(css, /\.product-detail-promo-img\{[^}]*position:relative;z-index:1;[^}]*min-width:0/, '图片列独立定位且不压缩');
  assert.match(css, /\.product-detail-promo-meta\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\);[^}]*min-width:0/, '文字列允许收缩并禁止溢出');
  assert.match(css, /\.product-detail-promo-meta \.product-detail-fact-value\{[^}]*overflow-wrap:anywhere/, '长促销 ID 不撑破卡片');
  assert.match(css, /\.product-detail-promo\{grid-template-columns:72px minmax\(0,1fr\)/, '移动端同步压缩固定图片列');
});

test('i18n：zh 跳过新增子树遍历；非 zh 批量合并且不丢弃排队期间的合法变更', () => {
  assert.match(i18n, /const pendingAdded = new Set\(\);/);
  assert.match(i18n, /if \(locale === 'zh'\) \{\s*pendingAdded\.clear\(\);/, '中文不扫描新增节点');
  assert.match(i18n, /queueMicrotask\(flush\)/, '非中文合并到微任务批量处理');
  assert.match(i18n, /other\.contains\(node\)/, '祖先已覆盖的节点不重复扫描');
  // 以前 flush 末尾用 takeRecords() 吞掉「排队期间别的微任务刚改但尚未送达」的变更，
  // 导致按钮文案恢复、异步表格刷新漏译；现在不再调用，翻译自身写回会在下一轮命中缓存成为空操作。
  assert.doesNotMatch(i18n, /if \(observer\) observer\.takeRecords\(\);/, '不再丢弃排队期间的合法变更');
  assert.doesNotMatch(i18n, /record\.addedNodes\?\.forEach\?\.\(translateTree\)/, '旧的逐条全树遍历已移除');
});
