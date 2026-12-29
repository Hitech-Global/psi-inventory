'use strict';

/**
 * TikTok 导航各页面 · 参照 Shopee 页面版式的契约测试。
 *
 * 锁住这几件事，避免以后改版又把它们改回去：
 *   1. 侧栏 TikTok 分组按 Shopee 的动线排序（经营 → 产品 → 订单 → 店铺活动 → 诊断 → 广告 → 漏斗 → 健康/达人 → API 明细）；
 *   2. 每个 TikTok 页面都有统一的页头（tk-page-head：标题 + 说明 + 操作）；
 *   3. 汇总卡片用的 kpi-card 样式真的存在（此前只有类名没有样式，卡片被摊成一行字）；
 *   4. 订单页汇总不再挂 health-summary（那会把卡片竖排成一条窄列），改用订单量 / 营业额两行；
 *   5. 经营数据页的二级页签与选中店铺的取值（selected is not defined 回归）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const html = read('web/index.html');
const css = read('web/styles.css');
const app = read('web/app.js');
const ui = read('web/tiktok-ui-v1.js');
const langs = read('web/i18n-langs-v1.js');

// ── 1. 侧栏顺序 ────────────────────────────────────────────────
{
  const group = html.match(/<div class="side-group-title">TikTok<\/div>([\s\S]*?)<\/div>/);
  assert.ok(group, '找不到 TikTok 侧栏分组');
  const views = [...group[1].matchAll(/data-view="(tiktok[^"]*)"/g)].map(m => m[1]);
  assert.deepStrictEqual(views, [
    'tiktok', 'tiktok-products', 'tiktok-orders', 'tiktok-promotions', 'tiktok-store', 'tiktok-ads',
    'tiktok-funnel', 'tiktok-health', 'tiktok-creators', 'tiktok-openapi',
  ], 'TikTok 侧栏顺序：经营 → 产品 → 订单 → 店铺活动 → 诊断 → 广告 → 漏斗 → 健康/达人 → API 明细');
}

// ── 2. 每个页面都有统一页头 ─────────────────────────────────────
{
  const views = ['tiktok', 'tiktok-store',
    'tiktok-ads', 'tiktok-health', 'tiktok-creators', 'tiktok-funnel'];
  for (const view of views) {
    const start = html.indexOf(`<section id="view-${view}"`);
    assert.ok(start >= 0, `缺少 #view-${view}`);
    const next = html.indexOf('<section id="view-', start + 20);
    const block = html.slice(start, next > 0 ? next : html.length);
    assert.ok(block.includes('class="tk-page-head"'), `#view-${view} 缺少统一页头 tk-page-head`);
    assert.match(block, /<div class="tk-page-head">\s*<div>\s*<h2>[^<]+<\/h2>\s*<p[ >]/, `#view-${view} 页头应有标题与说明`);
  }
  for (const view of ['tiktok-products', 'tiktok-orders']) {
    const start = html.indexOf(`<section id="view-${view}"`);
    const end = html.indexOf('<section id="view-', start + 20);
    const block = html.slice(start, end > 0 ? end : html.length);
    assert.match(block, /<div class="panel-head">\s*<div>\s*<h2>[^<]+<\/h2>\s*<p[ >]/,
      `TikTok ${view} 页应沿用 Shopee 的 panel-head 页头`);
  }
  assert.ok(css.includes('.tk-page-head{display:flex'), 'styles.css 缺少 .tk-page-head 样式');
  assert.ok(css.includes('.tk-toolbar{display:flex'), 'styles.css 缺少 .tk-toolbar 样式');
}

// ── 3. KPI 卡片样式存在（此前是裸类名） ─────────────────────────
{
  assert.ok(ui.includes('class="kpi-card"'), 'kpiCardsHtml 应继续产出 kpi-card 卡片');
  assert.ok(css.includes('.kpi-card{display:flex'), 'styles.css 必须定义 .kpi-card（否则汇总卡被摊成一行字）');
  assert.ok(css.includes('.kpi-card .kpi-label{'), 'styles.css 缺少 .kpi-card .kpi-label');
  assert.ok(css.includes('.kpi-card .kpi-value{'), 'styles.css 缺少 .kpi-card .kpi-value');
  assert.ok(css.includes('.kpi-card .kpi-hint{'), 'styles.css 缺少 .kpi-card .kpi-hint');
  assert.ok(css.includes('section[id^="view-tiktok"] .kpi-grid{grid-template-columns:repeat(auto-fit'),
    'TikTok 汇总网格应按可用宽度铺满');
}

// ── 4. 订单页汇总不再竖排 ───────────────────────────────────────
{
  assert.match(html, /<section id="tiktokOrdersSummary" class="orders-summary-grid hidden">/,
    '订单页汇总容器应改为 orders-summary-grid');
  assert.ok(!/id="tiktokOrdersSummary"[^>]*health-summary/.test(html),
    'tiktokOrdersSummary 不能再挂 health-summary（会命中纵向 flex 变成长条）');
  assert.ok(ui.includes('class="kpi-count-row"') && ui.includes('class="kpi-revenue-row"'),
    '订单页汇总应分订单量一行、营业额按币种一行');
  assert.ok(css.includes('#tiktokOrdersSummary.orders-summary-grid{display:flex;flex-direction:column'),
    'styles.css 缺少 TikTok 订单页汇总布局');
  assert.ok(css.includes('#tiktokOrdersSummary .kpi-count-row>.kpi{flex:1 1 0;min-width:0}'),
    '订单量卡应等宽铺满一行');
}

// ── 5. 经营数据页二级页签 + selected 回归 ────────────────────────
{
  assert.ok(html.includes('id="tiktokTabs"'), '缺少 TikTok 经营数据页签容器');
  for (const tab of ['overview', 'live', 'catalog']) {
    assert.ok(html.includes(`data-tiktok-tab="${tab}"`), `缺少页签 ${tab}`);
    assert.ok(html.includes(`data-tiktok-panel="${tab}"`), `缺少页签面板 ${tab}`);
  }
  assert.ok(html.includes('class="view-tabs" id="tiktokTabs"'), '页签复用 Shopee 的 view-tabs 样式');
  assert.ok(app.includes("closest('.view-tab[data-tiktok-tab]')"), 'app.js 缺少 TikTok 页签切换事件');
  assert.ok(app.includes("host.querySelectorAll('[data-tiktok-panel]')"), '页签切换应控制面板显隐');
  // 回归：loadTikTokData 里要声明 selected，不能再用未定义变量。
  const fn = app.slice(app.indexOf('async function loadTikTokData()'), app.indexOf('async function loadTikTokProductCatalog()'));
  const code = fn.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const declared = code.indexOf('const selected = shops.find(');
  const firstUse = code.indexOf('selected.shopId');
  assert.ok(declared >= 0, 'loadTikTokData 必须自己解析 selected（否则报 selected is not defined）');
  assert.ok(firstUse === -1 || firstUse > declared, '函数体引用 selected 前必须已声明');
}

// ── 6. 新增文案有英文词条 ───────────────────────────────────────
{
  for (const key of ['直播与视频', '商品与订单', '诊断结论', 'SPS 指标明细', '达人列表']) {
    assert.ok(langs.includes(`['${key}',`), `i18n 英文词典缺少: ${key}`);
  }
}

console.log('TikTok navigation pages aligned with Shopee layout: ok');
