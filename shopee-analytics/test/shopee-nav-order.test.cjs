'use strict';

/**
 * Shopee 一级导航顺序契约。
 *
 * 锁住运营动线：经营总览 → 产品管理 → Shopee订单 → 店铺活动 →
 * 流量诊断 → 内容营销 → 店铺健康 → 数据状态。
 * 「店铺诊断」已并入流量诊断的第三个页签，不再作为一级导航单列。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, 'web', file), 'utf8');

function shopeeGroup(html) {
  const match = html.match(/<div class="side-group-title">Shopee<\/div>([\s\S]*?)<\/div>/);
  assert.ok(match, '找不到 Shopee 侧栏分组');
  return match[1];
}

test('Shopee 分组按钮按 经营/产品/订单/活动/流量/内容/健康/数据状态 排列', () => {
  const block = shopeeGroup(read('index.html'));
  const items = [...block.matchAll(/data-view="([^"]+)"[^>]*>\s*([^<]+?)\s*<\/button>/g)]
    .map((m) => [m[1], m[2].trim()]);
  assert.deepEqual(items, [
    ['overview', '经营总览'],
    ['products', '产品管理'],
    ['orders', 'Shopee订单'],
    ['erp', '店铺活动'],
    ['traffic', '流量诊断'],
    ['content', '内容营销'],
    ['health', '店铺健康'],
    ['status', '数据状态'],
  ], 'Shopee 一级导航顺序应与运营动线一致');
});

test('首项默认选中，且分组内不含店铺诊断一级入口', () => {
  const block = shopeeGroup(read('index.html'));
  assert.match(block, /class="side-item active" data-view="overview"/);
  assert.equal((block.match(/class="side-item active"/g) || []).length, 1);
  assert.ok(!/data-view="store"/.test(block), '店铺诊断应只作为流量诊断的页签存在');
  assert.ok(!/data-view="tiktok/.test(block), 'Shopee 分组不应混入 TikTok 视图');
});

test('所有一级导航视图都有对应的 section，且高亮逻辑按 data-view 匹配', () => {
  const html = read('index.html');
  const app = read('app.js');
  const expected = {
    overview: '#view-overview', products: '#view-products', orders: '#view-orders',
    erp: '#view-erp', traffic: '#view-ads', content: '#view-content',
    health: '#view-health', status: '#view-status',
  };
  for (const [view, section] of Object.entries(expected)) {
    assert.ok(html.includes(`id="${section.slice(1)}"`), `缺少 ${section}`);
  }
  assert.match(app, /button\.dataset\.view === view \|\| \(button\.dataset\.view === 'traffic' && isTrafficView\(view\)\)/,
    '侧栏高亮应继续按 data-view 判定，不能依赖按钮顺序');
});
