'use strict';

/**
 * 产品管理页 KPI 汇总卡等高对齐：
 *   全局 .kpi-grid{align-items:start} 会让每张卡按自身内容高，
 *   说明文字换行的卡片（如「库存合计」）被撑高，一排方框底部不齐。
 *   本页覆盖为等高 + 内部三段对齐，说明统一预留两行并贴底，过长省略但不撑高。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const styles = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');
const ui = fs.readFileSync(path.join(root, 'web/product-management-ui-v1.js'), 'utf8');

test('产品管理 KPI 汇总卡：同一行等高对齐，覆盖全局 align-items:start', () => {
  assert.match(styles, /\.kpi-grid\{align-items:start\}/, '全局规则存在（其它页保持按内容高）');
  assert.match(styles, /#view-products \.content-summary\{align-items:stretch\}/, '产品管理页覆盖为等高');
  assert.match(styles, /#view-products \.content-summary \.kpi\{[^}]*display:flex;flex-direction:column;min-height:/, '卡片纵向三段布局且统一最小高度');
});

test('产品管理 KPI 汇总卡：标题与数字不换行，说明预留两行并贴底', () => {
  assert.match(styles, /#view-products \.content-summary \.kpi \.label\{[^}]*white-space:nowrap/, '标题不换行');
  assert.match(styles, /#view-products \.content-summary \.kpi \.value\{[^}]*white-space:nowrap/, '数字不换行');
  assert.match(styles, /#view-products \.content-summary \.kpi \.kpi-sub\{[^}]*margin-top:auto;[^}]*min-height:34px;[^}]*-webkit-line-clamp:2/, '说明预留两行、贴底对齐、最多两行');
  assert.match(ui, /<div class="kpi-sub" title="\$\{escapeHtml\(card\.hint\)\}"/, '说明加 title，省略时仍可查看完整口径');
});
