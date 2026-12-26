'use strict';

/**
 * 「系统设置 → 平台接入」弹窗全局增强层的契约测试。
 *
 * 覆盖 A/B/C/D 四组：任务中心与铃铛、平台隔离缓存与列拖拽、只读/骨架屏/错误态、
 * 数据概览与矩阵增强；并真实起一次任务中心 HTTP 服务验证任务生命周期。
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

async function startServer() {
  const { createPlatformConnectionsConsoleRouter } = require(path.join(root, 'src/platform-connections-console-router.js'));
  const app = express();
  app.use('/api/shopee-analytics/platform-connections', createPlatformConnectionsConsoleRouter({ pool: null }));
  const server = http.createServer(app);
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    server, base: `http://127.0.0.1:${server.address().port}/api/shopee-analytics/platform-connections`,
  })));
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

test('A：后端任务中心、埋点与路由挂载契约', async () => {
  const { server, base } = await startServer();
  try {
    const created = await api(base, '/tasks', {
      method: 'POST',
      body: JSON.stringify({ type: 'export-ledger', label: '导出授权台账', platform: 'shopee', payload: { rows: [{ 店铺: 'A', 状态: '已连通' }] } }),
    });
    assert.strictEqual(created.status, 202);
    assert(created.data.id, '任务必须带 ID');
    const done = await waitTask(base, created.data.id);
    assert.strictEqual(done.status, 'SUCCEEDED');
    assert(done.downloadUrl.startsWith('/api/shopee-analytics/platform-connections/tasks/'));
    const download = await fetch(new URL(done.downloadUrl, 'http://127.0.0.1:' + server.address().port));
    assert.strictEqual(download.status, 200);
    // fetch().text() 会按 WHATWG 规范剥掉 BOM，所以直接看字节。
    const buffer = Buffer.from(await download.arrayBuffer());
    assert(buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF, 'CSV 需带 UTF-8 BOM');
    const csv = buffer.toString('utf8');
    assert(csv.includes('店铺') && csv.includes('已连通'), 'CSV 需带真实行');

    // 平台隔离：shopee 的任务不会出现在 tiktok 列表里。
    const other = await api(base, '/tasks', {
      method: 'POST', body: JSON.stringify({ type: 'refresh-status', label: '刷新 TikTok 状态', platform: 'tiktok' }),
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
    const events = await api(base, '/events?platform=shopee');
    assert(events.data.events.some(item => item.event === 'page.switch'));

    const invalid = await api(base, '/tasks', { method: 'POST', body: JSON.stringify({ type: 'not-a-task' }) });
    assert.strictEqual(invalid.status, 400);
    assert(invalid.data.request_id, '错误响应需带 request_id');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('A：铃铛、通知面板、任务弹窗与导出接管挂在弹窗内', () => {
  const index = read('web/index.html');
  assert(index.includes('/platform-connections-console.css?v='), '需引入增强层样式');
  const ui = read('web/platform-connections-console-ui-v1.js');
  for (const marker of ['#pcBell', 'oamNoticePanel', 'oamOverlay', 'oamToastStack', 'oamSkeleton', 'oamNarrow', 'oamReadonly']) {
    assert(ui.includes(marker), `缺少全局层 ${marker}`);
  }
  assert(ui.includes('.connections-head-actions'), '铃铛必须挂在弹窗头部');
  assert(ui.includes("data-oam-action=\"close-dialog\""), '弹窗右上角需有关闭按钮');
  assert(ui.includes('遮罩点击不关闭'), '遮罩点击不应关闭弹窗');
  assert(ui.includes("event.key !== 'Escape'"), 'Esc 需逐层返回');
  assert(ui.includes('#authExportBtn'), '授权台「导出台账」需接管为异步任务');
  assert(ui.includes('危险操作二次确认'));
  assert(ui.includes('`${API}/platform-connections`'), '任务 API 必须指向平台接入任务中心');
  assert(!ui.includes('window.OPEN_API_MANAGER'), '不得复活独立后台标记');
});

test('B/C：平台隔离缓存、列拖拽、埋点、只读与骨架屏/错误态', () => {
  const ui = read('web/platform-connections-console-ui-v1.js');
  assert(/STORE_PREFIX \+ state\.platform/.test(ui), '缓存必须按平台隔离');
  assert(ui.includes('columnOrder') && ui.includes('moveColumn') && ui.includes('draggable = true'), '需支持列拖拽与顺序持久化');
  assert(ui.includes('widths') && ui.includes('dblclick'), '需支持列宽缓存');
  assert(ui.includes('function track(') && ui.includes('/events'), '需上报埋点');
  assert(/重新授权|批量重新授权/.test(ui) && /sync\.read|risk\.detail/.test(ui), '需覆盖重新授权/同步/风险详情埋点');
  assert(ui.includes('ROLE_REVIEWER') === false ? ui.includes("'REVIEWER'") : true, '只读角色需按 REVIEWER 判定');
  assert(ui.includes('oam-readonly') && ui.includes('MutationObserver'), '只读角色需隐藏写操作且跟随重绘');
  assert(ui.includes('window.innerWidth < 1200'), '需有 1200px 分辨率提示');
  assert(ui.includes("node.classList.toggle('hidden', !narrow)"), '分辨率提示需与骨架屏一样同步 .hidden class');
  assert(ui.includes('request_id') && ui.includes('重试'), '接口报错需展示 request_id + 重试');
  assert(ui.includes('lastErrorToast') && ui.includes('< 5000'), '同类接口报错需节流，避免自动补检刷屏');
  assert(ui.includes('showSkeleton'), '需有骨架屏');
  assert(ui.includes('POLL_ACTIVE_MS = 6000') && ui.includes('POLL_IDLE_MS = 60000'), '任务轮询需按活跃状态分级');
  assert(ui.includes('if (document.hidden) return;'), '隐藏标签页应暂停任务轮询');
  assert(ui.includes('if (state.pollInFlight) return state.pollInFlight;'), '重复刷新需复用进行中的请求');
  assert(!ui.includes('setInterval(refreshTasks'), '不得再使用固定高频 interval');
});

test('D：数据概览与矩阵增强挂在弹窗现有宿主上', () => {
  const overview = read('web/platform-connections-overview-ui-v1.js');
  const matrix = read('web/platform-connections-matrix-ui-v1.js');
  assert(overview.includes('#erpCapabilityRows') && overview.includes('#erpShopRows'), '概览需复用现有表格宿主');
  assert(overview.includes('/erp-capability'), '概览数据必须来自真实接口');
  assert(overview.includes('13 项') || overview.includes('BI_FIELDS'), '经营明细抽屉需展示 13 项');
  assert(overview.includes("dash('noauth', '未授权无权限')") && overview.includes("dash('nodata', '暂无业务数据')"), '空值需区分两种样式');
  assert(overview.includes('oam-sync-log'), '需有同步日志面板');
  assert(matrix.includes('#optHealthMatrixHost'), '矩阵增强需挂在现有宿主');
  assert(matrix.includes('transpose') && matrix.includes('oam-mini') && matrix.includes('oam-help-dot'), '需支持转置/进度条/表头问号');
  assert(matrix.includes('export-matrix'), '矩阵导出需走异步任务并带状态备注');
  assert(overview.includes('window.PlatformConnectionsConsole') && matrix.includes('window.PlatformConnectionsConsole'));
});

test('宿主：弹窗打开时懒加载三模块并驱动平台/分区状态', () => {
  const host = read('web/platform-connections-ui-v1.js');
  assert(host.includes('ensureConsole()'), 'open() 需挂载增强层');
  for (const file of ['platform-connections-console-ui-v1.js', 'platform-connections-overview-ui-v1.js', 'platform-connections-matrix-ui-v1.js']) {
    assert(host.includes(file), `需懒加载 ${file}`);
  }
  assert(host.includes('PlatformConnectionsConsole?.setPlatform?.(tab)'), '平台切换需同步增强层');
  assert(host.includes('PlatformConnectionsConsole?.setTab?.(tab)'), '子分区切换需同步增强层');
  const server = read('src/standalone-server.js');
  assert(server.includes("app.use('/api/shopee-analytics/platform-connections'"), '任务中心需挂到平台接入路径');
  assert(!server.includes("app.get('/open-api-manager'"), '不得复活独立路由');
});

test('全局框架模块可在无 DOM 副作用的前提下加载并暴露接口', () => {
  const source = read('web/platform-connections-console-ui-v1.js');
  const listeners = {};
  const sandbox = {
    window: { addEventListener() {}, setInterval: () => 1, crypto: null },
    document: {
      readyState: 'loading',
      addEventListener: (name, fn) => { listeners[name] = fn; },
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ classList: { add() {}, remove() {} }, dataset: {}, setAttribute() {}, appendChild() {}, firstElementChild: null }),
      documentElement: { classList: { add() {} } },
      head: { appendChild() {} },
      body: { appendChild() {} },
    },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    location: { hash: '', href: '/', search: '' },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}), clone() { return this; } }),
    MutationObserver: class { observe() {} },
    CustomEvent: class {},
    setTimeout, clearTimeout, setInterval, clearInterval, console,
  };
  sandbox.window.fetch = sandbox.fetch;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  assert(sandbox.window.PlatformConnectionsConsoleInit, '需暴露 init 入口');
  assert(sandbox.window.PlatformConnectionsConsole, '需暴露全局接口');
  for (const key of ['createTask', 'track', 'refreshTasks', 'exportCurrentView', 'openDialog', 'closeDialog', 'openGuideRisks']) {
    assert(typeof sandbox.window.PlatformConnectionsConsole[key] === 'function', `缺少接口 ${key}`);
  }
});
