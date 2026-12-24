'use strict';

/**
 * 订单统计 / 订单地区分布页测试。
 *
 * 覆盖：
 *   1. 前端接线（tab / 容器 / 脚本 / 两个新接口）；
 *   2. 后端路由注册；
 *   3. 趋势按日 / 周 / 月聚合的口径；
 *   4. 高德 Key 是占位符 —— 不能把真 Key 写进仓库。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'web/orders-insights-ui-v1.js'), 'utf8');
const router = fs.readFileSync(path.join(root, 'src/http-router.js'), 'utf8');

// ── 1. 接线 ─────────────────────────────────────────────
assert.match(html, /id="ordersTabs"/, '缺少订单页内部页签');
assert.match(html, /data-orders-tab="stats"[^>]*>订单统计<\/button>/, '缺少「订单统计」页签');
assert.match(html, /data-orders-tab="regions"[^>]*>订单地区分布<\/button>/, '缺少「订单地区分布」页签');
for (const id of [
  'ordersStatsPanel', 'ordersTrend', 'ordersTrendLegend', 'ordersGranularity',
  'ordersRegionsPanel', 'ordersRegionLevel', 'ordersRegionMetric',
  'ordersRegionSearch', 'ordersRegionQueryBtn', 'ordersRegionMap',
  'ordersRegionMapNote', 'ordersRegionRankBody', 'ordersRegionRankInfo',
]) {
  assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
}
assert.match(html, /<script src="\/orders-insights-ui-v1\.js(?:\?[^"]*)?" defer><\/script>/, '缺少订单统计 UI 脚本');
assert.match(html, /<script src="\/amap-key-runtime\.js" defer><\/script>/, '缺少高德 Key 运行时注入脚本引用');
const keyRuntime = fs.readFileSync(path.join(root, 'web/amap-key-runtime.js'), 'utf8');
assert.match(keyRuntime, /window\.__AMAP_KEY__\s*=\s*''/, '默认 Key 必须是空串，不能入库真实 Key');
assert.match(keyRuntime, /window\.__AMAP_SECURITY_CODE__\s*=\s*''/, '默认安全密钥必须是空串，不能入库真实密钥');
const entrypoint = fs.readFileSync(path.join(root, 'deploy/desktop/docker-entrypoint.sh'), 'utf8');
assert.match(entrypoint, /AMAP_WEB_KEY/, '启动入口应按 AMAP_WEB_KEY 生成运行时文件');
assert.match(entrypoint, /AMAP_WEB_SECURITY_CODE/, '启动入口应按 AMAP_WEB_SECURITY_CODE 生成运行时文件');
const dockerfile = fs.readFileSync(path.join(root, 'deploy/desktop/Dockerfile'), 'utf8');
assert.match(dockerfile, /ENTRYPOINT \["\/usr\/local\/bin\/shopee-entrypoint\.sh"\]/, 'Dockerfile 应通过入口脚本生成运行时 Key');
assert.match(app, /window\.OrdersInsights\?\.load\(\)/, 'loadOrders 未触发新模块');
assert.match(router, /router\.get\('\/orders\/stats'/, '缺少订单统计接口');
assert.match(router, /router\.get\('\/orders\/regions'/, '缺少订单地区分布接口');

// ── 2. 高德 Key 占位符 ───────────────────────────────────
assert.match(ui, /const AMAP_KEY_PLACEHOLDER = 'AMAP_KEY_PLACEHOLDER'/, '高德 Key 必须是显式占位符');
assert.match(ui, /function amapKey\(\)/, 'Key 必须延迟到函数调用时读取（全局探测约束）');
assert.match(ui, /amapKey\(\) === AMAP_KEY_PLACEHOLDER/, '占位符未替换时不得加载地图');
assert.match(ui, /dashboard|console\.amap\.com/, '应给出高德 Key 的申请入口说明');
assert.match(ui, /function amapSecurityCode\(\)/, '应读取安全密钥（JS API 2.0 必备）');
assert.match(ui, /window\._AMapSecurityConfig\s*=/, '加载 SDK 前应写入 _AMapSecurityConfig');
assert.match(ui, /host\.innerHTML = '';[\s\S]{0,120}new window\.AMap\.Map\(/, '创建地图前必须先清掉加载中占位，否则占位层会盖住底图');
assert.match(ui, /AMAP_LANGUAGE_BY_LOCALE\s*=\s*\{[^}]*en:\s*'en'/, '底图语言应按界面语言映射到 languageCode');
assert.match(ui, /languageCode:\s*amapLanguageCode\(\)/, '创建地图时应传 languageCode，英文界面才能显示英文底图标注');
assert.match(ui, /logoLanguage:/, '左下角 logo 语言应跟随界面语言');
assert.match(ui, /shopee:localechange[\s\S]{0,400}mapInstance\.destroy\(\)/, '切换语言后应销毁并按新语言重建地图实例');
assert.match(ui, /function mapText\(zh, en\)/, '地图占位/提示文案应随界面语言切换');
assert.match(ui, /AMap\.DistrictLayer\.World/, '国家着色应使用高德官方世界行政区划图层，不自行绘制国界');
assert.match(ui, /function heatColor\(ratio\)/, '订单量应按色阶映射到国家填充色');
assert.match(ui, /COUNTRY_LABEL_EN\s*=\s*Object\.freeze/, '地图国家标签应有英文名');
assert.match(ui, /orders-map-legend/, '地图应渲染高/低色阶图例');
assert.match(ui, /new window\.AMap\.Text\(/, '有数据的国家应绘制名称标签');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');
assert.match(css, /\.orders-map-legend-bar\{[^}]*linear-gradient\(to top/, '图例色条应与国家着色色阶一致');
assert.match(ui, /function selectCountry\(code[,)]/, '点击国家应有选中态与详情切换逻辑');
assert.match(ui, /orders-map-popup/, '点击国家应弹出订单详情卡');
assert.match(ui, /label\.on\('click', \(\) => selectCountry\(code\)\)/, '点击地图上的国家名应打开该国订单信息');
assert.match(ui, /showLabel:\s*false/, '应关闭底图小字标注，避免字体发虚重叠，改用高对比国家药丸标签');
assert.match(ui, /AMAP_SOC_TO_ISO2/, '应支持从高德 SOC 反查 ISO2 国家代码');
assert.match(ui, /getDistrictByContainerPos/, '鼠标悬停国家面时应通过高德官方拾取接口识别国家');
assert.match(ui, /mapInstance\.on\('mousemove'/, '地图应绑定 mousemove 显示对应国家订单摘要');
assert.match(ui, /orders-map-tooltip/, '悬停国家应显示订单摘要浮层');
assert.match(ui, /label\.dom\.addEventListener\('mouseenter'/, '悬停国家名标签也应显示订单摘要');
assert.match(css, /\.orders-map-tooltip\{position:absolute/, '悬停摘要浮层样式应存在');
assert.match(ui, /data-country-code=/, '排名行应可点击查看对应国家订单信息');
assert.match(css, /\.orders-map-popup\{position:absolute/, '详情卡样式应存在');

// ── 3. 趋势聚合（vm 加载真实模块）─────────────────────────
function loadModule() {
  const nodes = new Map();
  const makeNode = () => ({
    innerHTML: '', textContent: '', value: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, setAttribute() {},
  });
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
  };
  const window = { addEventListener() {} };
  const sandbox = { window, document, URLSearchParams, console };
  vm.createContext(sandbox);
  vm.runInContext(ui, sandbox, { filename: 'orders-insights-ui-v1.js' });
  return { api: window.OrdersInsights, nodes };
}

const { api } = loadModule();
assert.ok(api && typeof api.aggregateByGranularity === 'function', 'OrdersInsights 未导出聚合函数');

const days = [
  { date: '2026-12-01', revenueOrders: 2, revenueUnits: 5, gmvByCurrency: { IDR: 100 } },
  { date: '2026-12-02', revenueOrders: 3, revenueUnits: 7, gmvByCurrency: { IDR: 200 } },
  { date: '2026-12-08', revenueOrders: 4, revenueUnits: 9, gmvByCurrency: { IDR: 400 } },
];

test('按日：每天一行，数值不合并', () => {
  const rows = api.aggregateByGranularity(days, 'day');
  assert.equal(rows.length, 3);
  assert.deepEqual(Array.from(rows, row => row.key), ['2026-12-01', '2026-12-02', '2026-12-08']);
  assert.equal(rows[1].gmvByCurrency.IDR, 200);
});

test('按月：同月合并，金额按币种累加', () => {
  const rows = api.aggregateByGranularity(days, 'month');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].key, '2026-12');
  assert.equal(rows[0].revenueOrders, 9);
  assert.equal(rows[0].revenueUnits, 21);
  assert.equal(rows[0].gmvByCurrency.IDR, 700);
});

test('按周：以周一为起点分组', () => {
  const rows = api.aggregateByGranularity(days, 'week');
  assert.equal(rows.length, 2, '12/01–12/02 同一周，12/08 下一周');
  assert.deepEqual(Array.from(rows, row => row.key), ['2026-11-30', '2026-12-07']);
  assert.equal(rows[0].revenueOrders, 5);
  assert.equal(rows[1].revenueOrders, 4);
});

test('国家中心点只给已知国家，缺的国家不会被编造坐标', () => {
  assert.ok(Array.isArray(api.COUNTRY_CENTERS.ID));
  assert.equal(api.COUNTRY_CENTERS['UNKNOWN'], undefined);
});
