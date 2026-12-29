'use strict';

/**
 * P0–P3 前端面板契约。
 * 只做静态契约：脚本被 index.html 引用、不侵入 app.js 的巨型文件、
 * 导入中心把「无接口只能导出导入」的原因和入口写清楚。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'web/optimization-ui.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

const test = () => {
  assert(index.includes('/optimization-ui.js'), 'index.html must load optimization-ui.js');

  // 通过现有视图事件挂载，不依赖修改 app.js
  assert(ui.includes("window.addEventListener('shopee:view-changed'"), 'mounts on existing view event');
  assert(ui.includes('optHealthMatrixHost'), 'health matrix host present');
  assert(ui.includes('optDecisionHost'), 'ad decision board host present');
  assert(ui.includes('optFeeHost'), 'fee closure host present');
  assert(ui.includes('optLiveHost'), 'livestream layer host present');
  // 数据新鲜度监控已并入店铺主表：独立的监控表不再渲染，
  // 全局摘要进顶部 #statusDomainSummary，逐店圆点与展开明细在 app.js。
  assert(!ui.includes('optFreshnessPanel'), 'standalone freshness table should be removed');
  assert(index.includes('id="statusDomainSummary"'), 'domain freshness summary host missing');
  assert(app.includes('statusDomainSummaryHtml'), 'domain summary renderer missing');
  assert(app.includes('statusDomainDotsHtml'), 'per-shop domain dots renderer missing');
  assert(app.includes('statusDomainDetailHtml'), 'per-shop domain detail renderer missing');
  assert(app.includes('覆盖 ${coverage}'), 'freshness still shows per-domain shop coverage');
  assert(app.includes('个域需关注'), 'freshness attention summary missing');
  assert(app.includes('status-domain-detail-reason'), 'freshness reason block missing');
  assert(app.includes("tone-${meta.tone}"), 'freshness state tones applied');

  // 数据导入中心与表格下方折叠区已移除：导入入口统一在顶部操作条，
  // 导入历史收进操作列的「导入历史」弹窗（按店铺查看访客 / 直播记录）。
  assert(!ui.includes('ensureImportCenter'), 'import center removed from status view');
  assert(!index.includes('statusExtraDetails'), 'import center fold removed');
  assert(!index.includes('statusHistoryDetails'), 'import history fold removed');
  assert(index.includes('id="statusHistoryModal"'), 'import history modal present');
  assert(index.includes('id="trafficImportHistoryRows"'), 'visitor history table lives in modal');
  assert(index.includes('id="livestreamImportHistoryRows"'), 'livestream history table lives in modal');
  assert(app.includes('data-history-shop'), 'history button in actions column');
  assert(app.includes('openStatusImportHistory'), 'history modal opener present');
  assert(app.includes('导入历史'), 'history action label present');
  assert(index.includes('openShopTrafficImportBtn') && index.includes('openShopLivestreamImportBtn'), 'top import entries kept');
  assert(css.includes('.tone-bad'), 'expired/never states use a distinct danger tone');
  // 数据健康矩阵已合并到「系统设置 → 平台接入 → Shopee」子页签，不再挂在数据状态页顶部。
  assert(ui.includes("document.getElementById('platformPanelShopee')"), 'health matrix mounts inside the platform Shopee tab');
  assert(ui.includes("document.getElementById('shopeeCapabilityGuide')"), 'health matrix sits ahead of the capability guide');
  assert(!ui.includes("const matrix = document.getElementById('optHealthMatrixHost');"), 'freshness host must not depend on the moved matrix host');

  // 口径与纪律文案
  assert(ui.includes('来源等级'), 'source grade shown');
  assert(ui.includes('不拿空表硬充看板'), 'livestream wording does not overclaim');

  // 样式到位
  assert(css.includes('.opt-panel'), 'opt panel styles');
  assert(css.includes('.status-history-modal'), 'history modal styles');
  assert(css.includes('.opt-import-btn'), 'import button styles');
};

module.exports = test;
