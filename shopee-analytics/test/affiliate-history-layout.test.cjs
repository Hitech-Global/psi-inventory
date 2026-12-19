'use strict';

/**
 * 回归测试：达人历史合作记录弹窗的布局优化。
 *
 * 优化点（2026-12-18）：
 *   1. KPI 从 17 张平铺卡改成「4 张主指标 + 13 张次级指标」分层；
 *   2. 两段说明文字收进可折叠的「数据口径说明」，不再打断视觉；
 *   3. 每日明细表补合计行（tfoot），数据一屏可读；
 *   4. 合作内容卡片区不再套固定高度滚动容器，标题长文本自然展开。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const page = read('web/shop-content-ui-v1.js');
const css = read('web/styles.css');

function makeNode() {
  return {
    innerHTML: '', textContent: '', className: '', dataset: {}, style: {}, value: '', disabled: false,
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    addEventListener() {}, appendChild() {}, remove() {}, click() {}, closest() { return null; },
    setAttribute() {}, removeAttribute() {}, querySelectorAll() { return []; }, querySelector() { return null; },
  };
}

function vmSandbox(payload) {
  const nodes = new Map();
  const document = {
    querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, makeNode()); return nodes.get(selector); },
    querySelectorAll() { return []; },
    createElement() { return makeNode(); },
    addEventListener() {},
  };
  const window = {
    addEventListener() {}, dispatchEvent() {},
    fetch: async () => ({ ok: true, status: 200, json: async () => payload }),
  };
  const sandbox = { window, document, console, URLSearchParams, fetch: window.fetch };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  return { window, nodes };
}

const payload = {
  shop: { shopId: 1, displayName: 'ID Store', currency: 'IDR' },
  currency: 'IDR',
  partner: { affiliateId: '9', affiliateName: 'Budi', affiliateUsername: 'budi' },
  summary: {
    firstDate: '2026-12-12', lastDate: '2026-12-14', activeDays: 2,
    sales: 140, orders: 3, itemsSold: 4, clicks: 7, commission: 14, roi: 10,
    contentCount: 1, conversionOrderCount: 1,
  },
  conversions: [{ channel: 'ShopeeVideo', orders: 3, commission: 14, firstDate: '2026-12-12', lastDate: '2026-12-14' }],
  contents: [{
    contentId: 'c1', channel: 'ShopeeVideo', title: 'Clip', coverImageUrl: '',
    days: 3, firstDate: '2026-12-12', lastDate: '2026-12-14',
    views: 500, likes: 9, comments: 2, orders: 4, itemsSold: 4, sales: 300,
  }],
  daily: [
    { eventDate: '2026-12-14', sales: 100, orders: 2, itemsSold: 3, clicks: 5, commission: 10, roi: 10, buyers: 2, newBuyers: 1 },
    { eventDate: '2026-12-12', sales: 40, orders: 1, itemsSold: 1, clicks: 2, commission: 4, roi: 10, buyers: 1, newBuyers: 0 },
  ],
};

test('渲染：KPI 分主次两层，主 4 次级 13，合计行与折叠说明都在', async () => {
  const { window, nodes } = vmSandbox(payload);
  window.ShopeeShopContent.openPartnerHistory({
    getAttribute(name) { return ({ 'data-shop-id': '1', 'data-affiliate-username': 'budi' })[name] || null; },
  });
  await new Promise(r => setImmediate(r));
  const body = nodes.get('#affiliatePartnerHistoryBody').innerHTML;
  assert.match(body, /class="affiliate-history-hero-kpis"/, '须有主指标容器');
  assert.match(body, /class="affiliate-history-hero-kpi"/, '须有主指标卡');
  assert.match(body, /class="affiliate-history-kpis"/, '须有次级指标容器');
  assert.match(body, /class="affiliate-history-method"/, '口径说明须可折叠');
  assert.match(body, /<summary>数据口径说明<\/summary>/);
  assert.match(body, /<tfoot><tr class="affiliate-history-total">/, '每日明细须有合计行');
  assert.match(body, /affiliate-history-content-wrap/, '内容列表区须去掉固定高度滚动');
  // 4 主 + 13 次级，共 17 项指标一个不少
  assert.equal((body.match(/class="affiliate-history-hero-kpi"/g) || []).length, 4);
  assert.equal((body.match(/class="affiliate-history-kpi"/g) || []).length, 13);
  for (const label of ['合作销售额', '预估佣金', 'ROI', '订单', '合作区间', '佣金率']) {
    assert.ok(body.includes(label), `缺少指标：${label}`);
  }
});

test('列表：合作内容改为表格列表呈现（封面+标题首列，指标逐列对齐），不再用卡片网格', async () => {
  const { window, nodes } = vmSandbox({
    ...payload,
    contents: [
      payload.contents[0],
      {
        contentId: 'c2', channel: 'ShopeeVideo', title: '第二条内容',
        coverImageUrl: 'https://img.example/c2.jpg', postTime: '2026-12-11T03:00:00.000Z',
        days: 2, firstDate: '2026-12-11', lastDate: '2026-12-12',
        views: 1200, likes: 30, comments: 5, orders: 7, itemsSold: 9, sales: 450,
      },
    ],
  });
  window.ShopeeShopContent.openPartnerHistory({
    getAttribute(name) { return ({ 'data-shop-id': '1', 'data-affiliate-username': 'budi' })[name] || null; },
  });
  await new Promise(r => setImmediate(r));
  const body = nodes.get('#affiliatePartnerHistoryBody').innerHTML;
  assert.ok(body.includes('合作内容（2 条）'));
  assert.match(body, /<table class="content-table affiliate-history-content-table">/, '合作内容须为表格列表');
  for (const head of ['内容', '渠道', '日期范围', '天数', '播放', '点赞', '评论', '销量', '订单', '销售额']) {
    assert.ok(body.includes(`data-no-sort>${head}</th>`), `列表缺少表头：${head}`);
  }
  assert.equal((body.match(/class="affiliate-history-content-row"/g) || []).length, 2, '每条内容一行');
  assert.match(body, /affiliate-history-content-main[\s\S]*affiliate-cover[\s\S]*<strong title="Clip">Clip<\/strong>/);
  assert.ok(body.includes('https://img.example/c2.jpg'), '封面缩略图仍保留');
  assert.ok(body.includes('第二条内容'));
  assert.ok(body.includes('1,200') && body.includes('450 IDR'), '指标按列展示');
  assert.ok(!body.includes('affiliate-history-card'), '不再输出旧卡片');
  assert.ok(!body.includes('affiliate-history-cards'), '不再使用卡片网格');
});

test('合计行：销售额与佣金按日累加，与顶部汇总一致', async () => {
  const { window, nodes } = vmSandbox(payload);
  window.ShopeeShopContent.openPartnerHistory({
    getAttribute(name) { return ({ 'data-shop-id': '1', 'data-affiliate-username': 'budi' })[name] || null; },
  });
  await new Promise(r => setImmediate(r));
  const body = nodes.get('#affiliatePartnerHistoryBody').innerHTML;
  const totalRow = body.match(/<tr class="affiliate-history-total">([\s\S]*?)<\/tr>/);
  assert.ok(totalRow, '须渲染合计行');
  assert.match(totalRow[1], /140/, '销售额合计 = 100+40');
  assert.match(totalRow[1], /14 IDR/, '佣金合计 = 10+4');
  assert.match(totalRow[1], />3</, '订单合计 = 2+1');
});

test('CSS：主指标突出、口径折叠、合计行吸底、响应式两列', () => {
  assert.match(css, /\.affiliate-history-hero-kpis\{[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/, '主指标四列');
  assert.match(css, /\.affiliate-history-hero-kpi strong\{[^}]*color:var\(--accent,#1570ef\)/, '主指标用强调色突出');
  assert.match(css, /\.affiliate-history-method\[open\] summary::before/, '口径说明展开箭头');
  assert.match(css, /\.affiliate-history-total td\{[^}]*position:sticky;bottom:0/, '合计行吸底');
  assert.match(css, /\.affiliate-history-body \.affiliate-history-content-wrap\{max-height:none\}/, '内容列表区无固定高度');
  assert.match(css, /\.affiliate-history-content-main\{[^}]*display:flex/, '内容首列封面+标题横向排列');
  assert.match(css, /\.affiliate-history-content-main \.affiliate-cover\{width:48px;height:64px/, '列表封面缩略尺寸');
  assert.match(css, /\.affiliate-history-body \.affiliate-history-content-table td\.affiliate-history-content-cell\{white-space:normal/, '内容标题允许换行');
  assert.match(css, /@media\(max-width:680px\)\{[\s\S]*?\.affiliate-history-hero-kpis\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/, '小屏主指标两列');
  assert.match(css, /\.affiliate-history-empty-content\{[^}]*border:1px dashed/, '空内容说明用虚线框突出');
});

test('空内容：有成交但无内容时给出平台口径说明，而非含糊占位', async () => {
  const { window, nodes } = vmSandbox({ ...payload, contents: [] });
  window.ShopeeShopContent.openPartnerHistory({
    getAttribute(name) { return ({ 'data-shop-id': '1', 'data-affiliate-username': 'budi' })[name] || null; },
  });
  await new Promise(r => setImmediate(r));
  const body = nodes.get('#affiliatePartnerHistoryBody').innerHTML;
  assert.match(body, /class="affiliate-history-empty-content"/, '须渲染结构化空状态，而非旧 .empty 占位');
  assert.match(body, /暂无关联内容/, '须有明确标题');
  assert.match(body, /内容表现.*只记录经由平台收录的视频\/直播内容产生归因的成交/, '须说明平台口径');
  assert.match(body, /站外渠道.*达人推广直链或未挂载内容/, '须列举未下发内容的常见原因');
  assert.match(body, /并非同步遗漏/, '须澄清不是同步丢失');
  assert.match(body, /3 笔合作成交/, '须带出该达人的成交笔数');
  assert.ok(!body.includes('这个达人在库里还没有关联到内容'), '不应再出现旧的含糊文案');
});
