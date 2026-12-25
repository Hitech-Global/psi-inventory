'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('web/index.html');
const css = read('web/styles.css');
const app = read('web/app.js');
const dash = read('web/shop-health-dashboard-ui-v1.js');
const server = read('src/standalone-server.js');

const healthView = html.slice(html.indexOf('id="view-health"'), html.indexOf('id="view-tiktok"'));

// 1. 页面骨架与原事件中心入口保持可用
for (const id of [
  'healthPanel', 'healthToolbar', 'healthShopMultiBtn', 'healthShopMultiPop', 'healthQuickRanges',
  'healthViewMode', 'healthBatchAction', 'healthBatchRun', 'healthSaveViewBtn',
  'healthSummary', 'healthCaliberBar', 'healthAlertBar', 'healthLoading',
  'healthOverviewHead', 'healthOverviewBody', 'healthHead', 'healthBody',
  'healthAllEventsBtn', 'healthExportBtn', 'healthRefreshBtn',
]) {
  assert.ok(healthView.includes(`id="${id}"`), `健康大盘缺少 #${id}`);
}
assert.ok(html.includes('data-health-events-all="1"'), '「全部事件中心」入口应保留');
assert.ok(html.includes('id="healthShopDetailModal"'), '缺少店铺指标详情弹窗');
assert.ok(html.includes('id="healthShopDetailBody"'), '详情弹窗缺少内容容器');
assert.ok(html.includes('/shop-health-dashboard-ui-v1.js'), '未引入健康大盘模块');
assert.ok(server.includes('/shop-health-dashboard-ui-v1.js'), '新模块需加入静态资源白名单');

// 2. 顶部筛选区 / 快捷时间 / 四视图 / 批量操作
for (const days of [7, 14, 30]) {
  assert.ok(healthView.includes(`data-health-quick-days="${days}"`), `缺少近 ${days} 天快捷按钮`);
}
for (const mode of ['shop', 'detail', 'brand', 'country']) {
  assert.ok(healthView.includes(`<option value="${mode}">`), `缺少视图 ${mode}`);
}
for (const action of ['export_abnormal', 'export_all', 'open_shopee', 'subscribe_alerts']) {
  assert.ok(healthView.includes(`value="${action}"`), `缺少批量操作 ${action}`);
}

// 3. 风险分级与达标降噪
assert.match(dash, /lateShipmentRate: 'P0',\s*nonFulfillmentRate: 'P0'/, '迟发率与未履约率应为 P0');
assert.match(dash, /cancellationRate: 'P1',\s*returnRefundRate: 'P1'/, '取消率与退货退款率应为 P1');
assert.match(dash, /csatRate: 'P2',\s*responseRate: 'P2',\s*preparationTime: 'P2'/, '体验类指标应为 P2');
assert.ok(dash.includes('function anomalyTags(row)'), '需要异常摘要标签组');
assert.ok(dash.includes('⛔ 违规处罚'), '违规处罚需独立危险徽章并优先展示');
assert.ok(dash.includes('level-met{color:var(--ink-3)') === false, '样式在 CSS 中');
assert.match(css, /\.health-metric-hit\.level-met\{color:var\(--ink-3\);font-weight:400\}/, '达标指标需灰字弱化');
assert.match(css, /\.health-metric-hit\.level-breached\{color:var\(--auth-red\);font-weight:750\}/, '超标指标需红色加粗');
assert.match(css, /\.health-violation-badge\{[^}]*background:var\(--auth-red\)/, '违规处罚徽章需独立红色');
assert.ok(dash.includes('data-health-tip='), '指标需 hover tooltip');
assert.ok(dash.includes('RULE_TEXT'), 'tooltip 需平台规则说明');
assert.ok(dash.includes('较上期'), 'tooltip 需环比变化');

// 4. 状态卡、口径浮标、告警栏
assert.ok(dash.includes('✅ 状态良好') && dash.includes('⚠️ 需关注') && dash.includes('🔴 需改进'), '4 张状态统计卡文案');
assert.ok(dash.includes('function sparkline('), '状态卡需环比微型折线');
assert.ok(dash.includes('data-health-status='), '卡片数字需支持点击筛选');
assert.ok(dash.includes('data-health-caliber-close'), '口径提示浮标需可关闭');
assert.ok(dash.includes('health-caliber-help'), '口径提示需问号 tooltip');
assert.ok(dash.includes('不自动更新，两类口径不可直接对比'), '口径提示需说明两类数据源边界');
for (const label of ['全部异常', '扣分处罚店铺', '迟发率超标', '未履约率超标', '退货率超标', '取消率超标']) {
  assert.ok(dash.includes(label), `快捷告警标签缺少 ${label}`);
}

// 5. 视图切换保持筛选、loading 标注数据源、保存视图、批量操作
assert.ok(dash.includes('const STORE_KEY ='), '筛选状态需持久化，切换视图不重置');
assert.ok(dash.includes('setLoading(loading)'), '需要 loading 状态');
assert.ok(dash.includes('正在同步数据源：API 同步指标'), 'loading 需标注 API 同步数据源');
assert.ok(dash.includes('导入数据'), 'loading 需标注导入数据源');
assert.ok(dash.includes('SAVED_VIEWS_KEY'), '需支持保存自定义筛选视图');
assert.ok(dash.includes('马来西亚Redragon高危店铺'), '保存视图示例文案');
assert.ok(dash.includes('function exportRows('), '需支持导出 CSV');
assert.ok(dash.includes('runBatch(action)'), '需支持批量操作');
assert.ok(dash.includes('SELLER_DOMAIN'), '需支持批量打开对应国家 Shopee 后台');
assert.ok(dash.includes('ALERTS_SUBSCRIBED_KEY'), '需支持批量订阅告警');

// 6. 详情弹窗内容
assert.ok(dash.includes('全部指标'), '详情弹窗需全部指标表');
assert.ok(dash.includes('违规 / 处罚事件'), '详情弹窗需违规处罚清单');
assert.ok(dash.includes('Shopee 后台 ↗'), '违规处罚需 Shopee 后台跳转链接');
assert.ok(dash.includes('指标事件列表'), '详情弹窗需指标事件列表');

// 7. app.js 接线
assert.ok(app.includes('window.ShopeeHealthDashboard?.render(data)'), '健康数据加载后需渲染大盘');
assert.ok(app.includes('window.ShopeeHealthDashboard?.setLoading?.(true)'), '读取时需显示 loading');
assert.ok(app.includes('window.ShopeeHealthDashboard?.getState?.()'), '切视图时需携带健康大盘筛选状态');

// 8. P0：核心指标列回补、数据日期与来源、口径「0 条」释义
for (const id of ['healthColumnsBtn', 'healthColumnsPop', 'healthCustomRangeBtn', 'healthCustomStart', 'healthCustomEnd', 'healthCustomApply', 'healthSearch', 'healthSearchClear', 'healthResetBtn', 'healthSavedViewOptions']) {
  assert.ok(healthView.includes(`id="${id}"`), `健康大盘缺少 #${id}`);
}
for (const col of ["shopRating", "lateShipmentRate", "nonFulfillmentRate", "cancellationRate", "csatRate", "preparationTime", "returnRefundRate", "responseRate"]) {
  assert.ok(dash.includes(`${col}:`), `可配置指标列缺少 ${col}`);
}
assert.ok(dash.includes('数据日期：${date}'), '店铺副行 title 需显示完整数据日期');
assert.ok(dash.includes('${date ? esc(date) : \'—\'}'), '店铺副行需显示紧凑日期');
assert.ok(/\.health-shop-id\{[^}]*text-overflow:ellipsis/.test(css), '店铺副行需省略保护避免重叠');
assert.ok(dash.includes('API 同步'), '店铺副行需显示数据来源');
assert.ok(dash.includes('0 条表示平台未返回明细，不是问题不存在'), '口径说明需解释 0 条并非问题不存在');
assert.ok(dash.includes('MISSING_TIP'), '空读数需有 hover 释义');

// 9. P1：异常标签限 3 个 + N、违规去重、总数卡中性构成条、0 值告警折叠
assert.ok(dash.includes('tags.slice(0, 3)'), '异常摘要最多显示 3 个标签');
assert.ok(dash.includes('class="health-anomaly-more"'), '异常摘要需 +N 展开入口');
assert.ok(dash.includes("tag.level !== 'violation'"), '违规列显示时异常摘要不再重复扣分标签');
assert.ok(dash.includes('health-kpi-composition'), '总数卡需显示状态构成条');
assert.ok(/health-kpi-card\.total\{border-color:var\(--line\)/.test(css), '总数卡需中性配色');
assert.ok(dash.includes('showZeroAlerts'), '0 值告警需可折叠');
assert.match(css, /\.health-alert-chip\.is-neutral\{/, '全部异常标签需中性配色');
assert.match(css, /\.health-anomaly\.breached\.risk-P1\{background:var\(--auth-orange-soft\)/, 'P1 语义色需统一');

// 10. P2：自定义日期 / 重置 / 搜索 / 选中即浮出 / 视图管理 / 所见即所得导出 / 冻结列 / 排序
assert.ok(dash.includes('function setCustomRange('), '需支持自定义日期筛选');
assert.ok(dash.includes('function resetFilters('), '需支持一键重置');
assert.ok(dash.includes('state.search'), '需支持店铺搜索');
assert.ok(dash.includes('function renderColumnsPopover('), '需支持列配置弹层');
assert.ok(dash.includes('data-health-saved-default=') && dash.includes('data-health-saved-rename='), '已存视图需支持设为默认与重命名');
assert.ok(dash.includes('healthSavedViewOptions'), '已存视图需并入视图下拉');
assert.ok(dash.includes('...metrics.map(col => col.label)'), 'CSV 导出需跟随当前可见列');
assert.ok(dash.includes('health-sticky-check') && dash.includes('health-sticky-ops'), '表格需冻结首尾列');
assert.ok(dash.includes('data-health-sort='), '表头需支持排序并显示排序箭头');
assert.match(css, /position:sticky;z-index:3;background:#fff/, '冻结列需有背景避免穿透');
assert.ok(app.includes('hs.shopIds.length === 1'), '事件中心跳转需携带大盘店铺上下文');

// 11. 指标事件列表翻页：10 / 20 / 50 条每页
assert.ok(dash.includes('function renderMetricEventSection('), '指标事件列表需独立分页渲染');
assert.ok(dash.includes('[10, 20, 50]'), '每页条数需支持 10 / 20 / 50');
assert.ok(dash.includes('id="healthEventPageSize"'), '需提供每页条数选择器');
assert.ok(dash.includes('data-health-event-page='), '需提供翻页按钮');
assert.ok(dash.includes('healthMetricEventsPager'), '分页条需渲染在指标事件列表下方');
assert.match(css, /\.health-event-pager\{/, '分页条需有样式');

console.log('shop-health-dashboard-v2: ok');
