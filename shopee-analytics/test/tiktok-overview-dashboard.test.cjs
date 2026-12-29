'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const webDir = path.join(__dirname, '..', 'web');
const read = name => fs.readFileSync(path.join(webDir, name), 'utf8');

test('TikTok 侧边栏改名「经营总览」，页面复用 Shopee 驾驶舱卡片网格', () => {
  const html = read('index.html');
  assert.match(html, /<button class="side-item" data-view="tiktok" type="button">经营总览<\/button>/);
  assert.match(html, /<h2>TikTok 经营总览<\/h2>/);
  assert.match(html, /<div id="tiktokOverviewDashboard" class="hidden"><\/div>/);
  assert.match(html, /<details id="tiktokOverviewDetailSections" class="od-detail-wrap hidden">/);
  assert.match(html, /<script src="\/tiktok-overview-dashboard-v1\.js\?v=/);
  assert.match(read('overview-dashboard.css'), /\.od-tk-product-name/);
});

test('TikTok 经营总览全部使用真实接口，且三个口径互不推导', () => {
  const js = read('tiktok-overview-dashboard-v1.js');
  assert.match(js, /\/api\/shopee-analytics\/tiktok\/shops\/\$\{shopPath\}\/overview/);
  assert.match(js, /\/api\/shopee-analytics\/tiktok\/marketing\/daily/);
  assert.match(js, /\/api\/shopee-analytics\/tiktok\/shops\/\$\{shopPath\}\/orders\/regions/);
  assert.match(js, /\/api\/shopee-analytics\/tiktok\/shops\/\$\{shopPath\}\/products/);
  assert.match(js, /attributionBasis.*order_level/);
  assert.match(js, /platform_attributed/);
  assert.match(js, /paid_only/);
  assert.match(js, /三者互不推导，各自成行 \/ 成组，绝不合并成一个/);
  assert.match(js, /AMap\.DistrictLayer/);
  assert.match(js, /fitSeaView/);
});

test('日文词典覆盖 TikTok 经营总览驾驶舱新增词条', () => {
  const ja = read('i18n-langs-v1.js');
  assert.match(ja, /\["TikTok 经营总览", "TikTok 経営概要"\]/);
  assert.match(ja, /\["详细经营分析（TikTok 官方口径明细表 \/ 广告明细）"/);
  assert.match(ja, /\["订单实付\(CNY\)", "注文実払額\(CNY\)"\]/);
  assert.match(ja, /\["平台归因 GMV", "プラットフォーム帰属 GMV"\]/);
  assert.ok(ja.includes('^最新日：\\\\s*(\\\\S+)$'), '缺少「最新日」动态日文规则');
});
