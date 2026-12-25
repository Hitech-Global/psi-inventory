'use strict';

/**
 * 独立后台 /open-api-manager 已移除后的契约：
 * 平台接入弹窗仍是 Shopee/TikTok 授权与数据诊断的唯一入口，
 * 四个子分区与其真实数据模块不能被连带删掉。
 */

const assert = require('assert');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const exists = file => fs.existsSync(path.join(root, file));

test('独立后台的文件、路由与兼容代码已全部移除', () => {
  const removed = [
    'web/open-api-manager.html',
    'web/open-api-manager.css',
    'web/open-api-manager-ui-v1.js',
    'web/open-api-manager-overview-ui-v1.js',
    'web/open-api-manager-matrix-ui-v1.js',
    'src/open-api-manager-router.js',
  ];
  for (const file of removed) assert(!exists(file), `独立后台残留文件 ${file}`);

  const index = read('web/index.html');
  assert(!index.includes('开放平台管理'), '主站侧边栏不应再有开放平台管理入口');
  assert(!index.includes('href="/open-api-manager"'));

  const server = read('src/standalone-server.js');
  assert(!server.includes('createOpenApiManagerRouter'), '任务中心模块引用应已移除');
  assert(!server.includes("app.get('/open-api-manager'"), '独立页面路由应已移除');
  assert(!server.includes('managerHtml'), '独立页面版本注入应已移除');
  assert(server.includes("app.get(['/', '/index.html']"), '主站首页路由必须保留');

  const connections = read('web/platform-connections-ui-v1.js');
  assert(!connections.includes('OPEN_API_MANAGER'), '授权台独立模式标记应已移除');
  assert(!connections.includes('oam-standalone'), '独立后台样式开关应已移除');
  const app = read('web/app.js');
  assert(!app.includes('openSettingsTabFromUrl'), '仅服务于独立后台的 URL 兼容代码应已移除');
});

test('平台接入弹窗仍承载两平台与四个子分区', () => {
  const connections = read('web/platform-connections-ui-v1.js');
  for (const platform of ['shopee', 'tiktok']) {
    assert(connections.includes(`data-platform-tab="${platform}"`), `缺少平台 Tab ${platform}`);
  }
  for (const sub of ['auth', 'overview', 'matrix', 'guide']) {
    assert(connections.includes(`data-shopee-subtab="${sub}"`), `缺少子分区 ${sub}`);
    assert(connections.includes(`data-shopee-subpanel="${sub}"`), `缺少子分区面板 ${sub}`);
  }
  assert(connections.includes('showShopeeSub(\'auth\')'), '打开弹窗应回到授权入口');
  assert(connections.includes('window.ShopeeCapabilityAuth'), '能力边界模块仍须按需加载');
  assert(read('src/http-router.js').includes('/capability-packages'), 'API 权限包接口仍须保留');
});

test('静态资源版本号同源且已避开旧版缓存', () => {
  const index = read('web/index.html');
  const match = /<script src="\/app\.js\?v=([^"]+)"/.exec(index);
  assert(match, 'index.html 必须给 app.js 带版本号');
  const base = match[1].replace(/-event-layout-v2$/, '');
  assert(!base.includes('open-api-manager'), '版本号不应再指向已删除的独立后台');
  assert(read('web/app.js').includes(base));
  assert(read('web/platform-connections-ui-v1.js').includes(base));
});
