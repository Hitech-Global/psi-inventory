'use strict';

/**
 * 产品管理工作台紧凑化契约：
 *   · 自定义列场景下使用自适应列宽，窄屏横向滚动，不再按旧 14 列顺序写死宽度；
 *   · 表格正文 11px、表头 10.5px、指标标签 9px，异常优先；
 *   · SKU 粒度展示价格、库存、经营、广告、评价与更新时间；
 *   · 风险表与折扣表使用独立固定列宽，避免长文本挤压操作列。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const ui = read('web/product-management-workspace-v1.js');
const styles = read('web/styles.css');

test('列宽：自定义列使用自适应布局，总宽 1700px 且横向滚动', () => {
  assert.match(styles, /#view-products \.content-table:has\(#productsHead\)\{table-layout:auto;min-width:1700px\}/);
  assert.doesNotMatch(styles, /#view-products \.content-table:has\(#productsHead\) th:nth-child\(1\)[\s\S]{0,140}?width:92px/);
  assert.match(styles, /\.pm-table-wrap\{[^}]*overflow:auto/);
  assert.match(styles, /\.pm-table thead th\{[^}]*position:sticky;top:0/);
});

test('行距与字号：11px 正文、10.5px 表头、9px 指标标签', () => {
  assert.match(styles, /#view-products \.content-table:has\(#productsHead\) th,\n#view-products \.content-table:has\(#productsHead\) td\{padding:6px 7px\}/);
  assert.match(styles, /#view-products \.content-table:has\(#productsHead\) tbody td\{font-size:11px;line-height:1\.35\}/);
  assert.match(styles, /\.pm-metric>span\{font-size:9px/);
  assert.match(styles, /\.pm-metric>b\{font-size:11px/);
});

test('类目与价格：类目带状态徽章，SKU 价格与成本同币种展示', () => {
  assert.match(ui, /(?:first|row)\.categoryName \|\| '—'/);
  assert.match(ui, /(?:first|row)\.itemStatus === 'NORMAL' \? '在售'/);
  assert.match(ui, /money\(originalPrice\(row\), currency\)/);
  assert.match(ui, /money\(row\.costPrice, currency\)/);
  assert.match(ui, /grossMargin < 0 \? 'pm-text-danger'/);
});

test('库存、更新时间与评价：缺货高亮、同步陈旧提示、低分弱化', () => {
  assert.match(ui, /row\.stock === 0 \? 'danger'/);
  assert.match(ui, /risk\.code === 'STALE'/);
  assert.match(ui, /lowRating \? 'warning'/);
  assert.match(ui, /day\((?:first|row)\.syncedAt\)/);
});

test('指标单元格：销量、销售额、浏览、广告花费、GMV、ROAS 与评价齐全', () => {
  assert.match(ui, /metric\('销量'/);
  assert.match(ui, /metric\('销售额'/);
  assert.match(ui, /metric\('浏览'/);
  assert.match(ui, /metric\('花费'/);
  assert.match(ui, /metric\('GMV'/);
  assert.match(ui, /metric\('ROAS'/);
  assert.match(ui, /metric\('评分'/);
  assert.match(ui, /metric\('评价'/);
});
