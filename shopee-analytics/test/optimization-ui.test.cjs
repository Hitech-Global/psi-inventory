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

  // P1-③ 导入中心：入口 + 无端点原因
  assert(ui.includes('ensureImportCenter'), 'import center exists');
  assert(ui.includes('openShopTrafficImportBtn'), 'visitor import wired to existing modal');
  assert(ui.includes('openSellerCentreAdImportBtn'), 'ad report import wired to existing modal');
  assert(ui.includes('openStatusImportBtn'), 'general import wired to existing modal');
  assert(ui.includes('Brand Ads') && ui.includes('Live Ads'), 'no-endpoint ad channels explained');
  assert(ui.includes('无接口'), 'explains why export/import is the only way');
  assert(ui.includes('openShopLivestreamImportBtn'), 'livestream report import wired to existing modal');
  assert(css.includes('.tone-bad'), 'expired/never states use a distinct danger tone');
  assert(ui.includes('href="#platformShopeeApps"'), 'Brand Portal guide links to the authorization table above');
  // 数据健康矩阵已合并到「系统设置 → 平台接入 → Shopee」子页签，不再挂在数据状态页顶部。
  assert(ui.includes("document.getElementById('platformPanelShopee')"), 'health matrix mounts inside the platform Shopee tab');
  assert(ui.includes("document.getElementById('shopeeCapabilityGuide')"), 'health matrix sits ahead of the capability guide');
  assert(!ui.includes("const matrix = document.getElementById('optHealthMatrixHost');"), 'freshness host must not depend on the moved matrix host');

  // 口径与纪律文案
  assert(ui.includes('来源等级'), 'source grade shown');
  assert(ui.includes('不能断定店铺从未直播'), 'livestream wording does not overclaim');

  // 样式到位
  assert(css.includes('.opt-panel'), 'opt panel styles');
  assert(css.includes('.opt-import-grid'), 'import center styles');
  assert(css.includes('.opt-import-btn'), 'import button styles');
};

module.exports = test;
