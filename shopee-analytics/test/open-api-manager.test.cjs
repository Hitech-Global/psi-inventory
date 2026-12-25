'use strict';

/**
 * /open-api-manager 独立后台的契约测试。
 *
 * 覆盖：独立路由与全局框架、两平台 × 四一级 Tab、平台隔离、
 * 任务中心（真实创建 / 轮询 / 下载 / 取消 / 埋点）、只读角色、
 * 弹窗规则、列拖拽与宽度缓存、TikTok auth_code 文案一致性。
 */

const assert = require('assert');
const { test } = require('node:test');
const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const express = require('express');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function startServer() {
  const { createOpenApiManagerRouter } = require(path.join(root, 'src/open-api-manager-router.js'));
  const app = express();
  app.use('/api/shopee-analytics/open-api-manager', createOpenApiManagerRouter({ pool: null }));
  const server = http.createServer(app);
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}/api/shopee-analytics/open-api-manager` })));
}

async function api(base, url, options = {}) {
  const response = await fetch(base + url, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
  });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch (error) { data = text; }
  return { status: response.status, data, headers: response.headers };
}

async function waitTask(base, id) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const { data } = await api(base, `/tasks/${id}`);
    if (['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(data.status)) return data;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('task did not finish');
}

test('独立页面带两平台 Tab、四一级 Tab 与全局层', () => {
  const html = read('web/open-api-manager.html');
  for (const label of ['授权与店铺', '数据概览', '数据健康矩阵', '能力边界与说明']) {
    assert(html.includes(`data-oam-tab="${{ '授权与店铺': 'auth', '数据概览': 'overview', '数据健康矩阵': 'matrix', '能力边界与说明': 'guide' }[label]}"`), `缺少一级 Tab ${label}`);
    assert(html.includes(label), `缺少 Tab 文案 ${label}`);
  }
  assert(html.includes('data-oam-platform="shopee"') && html.includes('data-oam-platform="tiktok"'));
  for (const marker of ['oamNoticePanel', 'oamOverlay', 'oamNarrow', 'oamReadonly', 'oamSkeleton', 'settingsPanelPlatform']) {
    assert(html.includes(`id="${marker}"`), `缺少全局层 ${marker}`);
  }
  assert(html.includes('window.OPEN_API_MANAGER = true'), '独立后台标记必须早于授权台模块');
  assert(/open-api-manager-ui-v1\.js/.test(html) && /open-api-manager-overview-ui-v1\.js/.test(html));
  assert(/open-api-manager-matrix-ui-v1\.js/.test(html));
  assert(/open-api-manager\.css/.test(html));
});

test('服务挂载独立路由与任务中心', () => {
  const server = read('src/standalone-server.js');
  assert(/app\.get\('\/open-api-manager', feishuAuth\.requireWebSession/.test(server), '缺少 /open-api-manager 页面路由');
  assert(/createOpenApiManagerRouter\(\{ pool \}\)/.test(server), '缺少任务中心挂载');
  assert(/versionLocalAssets\(managerHtml, assetVersion\)/.test(server), '独立页静态资源必须走版本注入');
});

test('授权台支持独立后台嵌入并导出子分区导航', () => {
  const source = read('web/platform-connections-ui-v1.js');
  assert(/window\.ShopeePlatformConnections\.showShopeeSub = showShopeeSub;/.test(source));
  assert(/const standalone = Boolean\(window\.OPEN_API_MANAGER\);/.test(source));
  assert(/if \(!window\.OPEN_API_MANAGER\) showShopeeSub\('auth'\);/.test(source), '独立后台切平台时不能抢走一级 Tab');
  assert(/if \(window\.OPEN_API_MANAGER\) \{ togglePlatformExpand\(false\); return; \}/.test(source), '独立后台 close 不跳回主站');
});

test('全局框架模块可加载并暴露导航 / 任务 / 埋点接口', () => {
  const source = read('web/open-api-manager-ui-v1.js');
  const elements = () => ({
    innerHTML: '', textContent: '', value: '', dataset: {}, hidden: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    style: {}, querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {}, appendChild() {}, focus() {},
    getAttribute() { return null; }, setAttribute() {}, closest() { return null; },
  });
  const document = {
    readyState: 'loading', documentElement: elements(), body: elements(),
    createElement: () => elements(), querySelector: () => null, querySelectorAll: () => [],
    getElementById: () => null, addEventListener() {}, removeEventListener() {},
  };
  const sandbox = {
    window: {}, document, console,
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    sessionStorage: { getItem: () => null, setItem() {} },
    localStorage: { getItem: () => null, setItem() {} },
    location: { href: 'http://localhost/open-api-manager', hash: '', pathname: '/open-api-manager', search: '' },
    history: { replaceState() {} }, fetch: async () => ({ ok: true, json: async () => ({}) }),
    MutationObserver: class { observe() {} }, CustomEvent: class {},
  };
  sandbox.window.window = sandbox.window;
  sandbox.window.document = document;
  sandbox.window.fetch = sandbox.fetch;
  vm.createContext(sandbox);
  assert.doesNotThrow(() => vm.runInContext(source, sandbox), '全局框架脚本不能抛错');
  const apiInstance = sandbox.window.OpenApiManager;
  assert(apiInstance, '框架未暴露 OpenApiManager');
  for (const name of ['setPlatform', 'setTab', 'createTask', 'track', 'refreshTasks', 'exportCurrentView', 'openGuideRisks']) {
    assert.strictEqual(typeof apiInstance[name], 'function', `缺少接口 ${name}`);
  }
  assert.strictEqual(apiInstance.TABS.map(tab => tab.key).join(','), 'auth,overview,matrix,guide');
});

test('状态语义色与交互规则在样式与框架里统一', () => {
  const css = read('web/open-api-manager.css');
  for (const variable of ['--oam-good', '--oam-p1', '--oam-p2', '--oam-p0', '--oam-bp']) {
    assert(css.includes(variable), `缺少状态色 ${variable}`);
  }
  assert(/th\.oam-draggable\{cursor:grab\}/.test(css), '缺少列拖拽样式');
  assert(/\.oam-narrow/.test(css), '缺少 1200px 提示样式');
  const ui = read('web/open-api-manager-ui-v1.js');
  assert(/遮罩点击不关闭/.test(ui) || /event\.target\.id === 'oamOverlay'/.test(ui));
  assert(/confirmDanger/.test(ui), '缺少危险操作二次确认');
  assert(/request_id/.test(ui), '接口报错必须展示 request_id 与重试');
  assert(/STORE_PREFIX \+ state\.platform/.test(ui), '列配置与视图必须按平台隔离');
  assert(/closest\('#authExportBtn'\)/.test(ui), '授权台导出台账必须接管为后台异步任务');
  assert(/createTask\('refresh-status'/.test(ui), '刷新状态必须走后台任务');
});

test('数据概览与矩阵增强模块覆盖 PRD 的交互闭环', () => {
  const overview = read('web/open-api-manager-overview-ui-v1.js');
  const matrix = read('web/open-api-manager-matrix-ui-v1.js');
  const app = read('web/app.js');
  assert(/window\.loadShopeeErpOverview = load;/.test(overview), '数据概览必须挂到授权台子页签的加载钩子');
  assert(/createTask\('read-data'/.test(overview), '读取数据必须走后台任务');
  assert(/openGuideRisks/.test(overview), '缺了怎么办必须能跳到风险与限制');
  assert(/oam-dash-noauth|dash\('noauth'/.test(overview) && /dash\('nodata'/.test(overview), '空值须区分未授权与暂无业务数据');
  assert(/oam-drawer/.test(overview), '经营明细须为右侧抽屉');
  for (const marker of ['transpose', 'issues', 'oam-mini', 'oam-help-dot', 'export-matrix', 'oamMatrixTaskHint']) {
    assert(matrix.includes(marker), `矩阵增强缺少 ${marker}`);
  }
  assert(/openSettingsTabFromUrl/.test(app), '左下角三个全局入口必须能落到主站设置页');
});

test('TikTok auth_code / cipher 文案与既有页面一致', () => {
  const html = read('web/open-api-manager.html');
  assert(/30 分钟内有效且只能用一次/.test(html));
  assert(/「店铺 ID \+ cipher」台账/.test(html));
  assert(/cipher 是调用店铺级接口的必要凭据/.test(html));
});

test('任务中心：创建 → 进度 → 导出下载 → 平台隔离 → 取消 → 埋点', async () => {
  const { server, base } = await startServer();
  try {
    const created = await api(base, '/tasks', {
      method: 'POST',
      body: JSON.stringify({ type: 'export-ledger', label: '导出授权台账', platform: 'shopee', payload: { rows: [{ 店铺: 'A', 状态: '已连通' }] } }),
    });
    assert.strictEqual(created.status, 202);
    assert(created.data.id && created.data.requestId, '任务必须有 id 与 requestId');
    assert.strictEqual(created.data.status, 'QUEUED');
    const done = await waitTask(base, created.data.id);
    assert.strictEqual(done.status, 'SUCCEEDED');
    assert.strictEqual(done.progress.percent, 100);
    assert(done.downloadUrl.includes(`/tasks/${created.data.id}/download`));
    const download = await fetch(`http://127.0.0.1:${server.address().port}${done.downloadUrl}`);
    assert.strictEqual(download.status, 200);
    const buffer = Buffer.from(await download.arrayBuffer());
    assert(buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF, 'CSV 需带 BOM，Excel 打开中文才不乱码');
    const csv = buffer.toString('utf8');
    assert(csv.includes('店铺') && csv.includes('已连通'), 'CSV 需带真实行');

    const other = await api(base, '/tasks', {
      method: 'POST',
      body: JSON.stringify({ type: 'refresh-status', label: '刷新 TikTok 状态', platform: 'tiktok' }),
    });
    assert.strictEqual(other.status, 202);
    const shopee = await api(base, '/tasks?platform=shopee');
    assert(shopee.data.tasks.every(task => task.platform === 'shopee'), '平台筛选串状态');
    const tiktok = await api(base, '/tasks?platform=tiktok');
    assert(tiktok.data.tasks.length >= 1 && tiktok.data.tasks.every(task => task.platform === 'tiktok'));

    const cancel = await api(base, '/tasks', {
      method: 'POST', body: JSON.stringify({ type: 'batch-reauth', label: '批量重新授权', platform: 'shopee' }),
    });
    const cancelled = await api(base, `/tasks/${cancel.data.id}/cancel`, { method: 'POST' });
    assert(['CANCELLED', 'SUCCEEDED'].includes(cancelled.data.status));

    const event = await api(base, '/events', {
      method: 'POST', body: JSON.stringify({ event: 'page.switch', platform: 'shopee', tab: 'guide' }),
    });
    assert.strictEqual(event.status, 202);
    assert.strictEqual(event.data.event, 'page.switch');
    const events = await api(base, '/events?platform=shopee');
    assert(events.data.events.some(item => item.event === 'page.switch'));

    const invalid = await api(base, '/tasks', { method: 'POST', body: JSON.stringify({ type: 'not-a-task' }) });
    assert.strictEqual(invalid.status, 400);
    assert(invalid.data.request_id, '错误响应需带 request_id');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('主站侧边栏不再暴露开放平台管理入口，但独立路由仍保留', () => {
  const index = read('web/index.html');
  assert(!index.includes('开放平台管理'), '主站侧边栏不应再有开放平台管理入口');
  assert(!index.includes('href="/open-api-manager"'), '主站侧边栏不应再链接到独立后台');
  assert(index.includes('data-view="settings"'), '系统设置入口必须保留');
  const server = read('src/standalone-server.js');
  assert(server.includes("app.get('/open-api-manager'"), '独立后台页面路由仍需保留，可直接输网址访问');
  assert(server.includes("'/api/shopee-analytics/open-api-manager'"), '任务中心路由仍需保留');
});
