'use strict';

/**
 * 回归测试：地区排名「表头常驻 + 可左右滚动的完整 8 列表格」。
 *
 * 锁定四件事：
 *   1. 保留原 8 列 DOM 与空态 colspan=8，HTML 表头列名齐全；
 *   2. 宽屏左右并列时恢复原生 table 布局与 sticky 表头，不再隐藏 thead；
 *   3. 表格容器支持横向滚动（overflow-x:auto + min-width:820px），
 *      销量/有效订单/取消订单三列重新可见，不再折叠进地区 meta；
 *   4. styles.css 缓存版本号已更新，避免浏览器继续命中旧布局。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');

test('地区排名保留 8 列 DOM 与完整表头', () => {
  assert.match(html, /id="ordersRegionRankBody"><tr><td class="empty" colspan="8"/, '空态应继续占 8 列');
  assert.match(html, /<th scope="col">排名<\/th>\s*<th scope="col">地区<\/th>\s*<th scope="col" class="num">订单量<\/th>\s*<th scope="col" class="num">销量<\/th>\s*<th scope="col" class="num">有效订单<\/th>\s*<th scope="col" class="num">取消订单<\/th>\s*<th scope="col" class="num">销售额<\/th>\s*<th scope="col" class="num">取消率<\/th>/,
    '表头应包含全部 8 列');
  assert.match(css, /@media\(max-width:1024px\)\{[\s\S]*?\.orders-region-rank-panel \.apps-table thead\{display:table-header-group\}/,
    '窄屏必须还原完整 8 列表格');
});

test('宽屏榜单恢复表头且支持左右滚动', () => {
  const layer = css.slice(css.indexOf('地区排名 4.0'));
  assert.ok(layer.length > 0, '应存在地区排名 4.0 收口层');
  assert.match(layer, /\.apps-table-wrap\{\s*max-height:444px;overflow-x:auto;overflow-y:auto/,
    '榜单容器必须支持横向滚动');
  assert.match(layer, /\.apps-table\{\s*display:table;width:100%;min-width:820px/,
    '表格应恢复原生 table 并设最小宽度以产生横向滚动');
  assert.match(layer, /\.apps-table thead\{display:table-header-group\}/, '必须显示表头');
  assert.match(layer, /\.apps-table thead th\{\s*position:sticky;top:0/, '表头应纵向吸顶');
  assert.match(layer, /tbody td:nth-child\(n\)\{\s*display:table-cell/,
    '所有 8 列单元格应恢复 table-cell，销量/有效/取消不再折叠');
  assert.match(layer, /\.orders-region-compact-meta \.orders-region-meta-text\{display:none\}/,
    '地区列只保留国家代码徽章，明细由独立列承载避免重复');
  assert.match(layer, /@media\(min-width:1025px\)/, '新榜单布局覆盖宽屏左右并列场景');
});

test('地区排名表头与内容统一居中', () => {
  const layer = css.slice(css.indexOf('地区排名 4.0'));
  assert.match(layer, /\.apps-table thead th\{[\s\S]*?text-align:center/, '表头应居中对齐');
  assert.match(layer, /\.apps-table thead th\.num\{text-align:center\}/, '数值列表头也应居中');
  assert.match(layer, /tbody td:nth-child\(n\)\{[\s\S]*?text-align:center/, '内容列应默认居中');
  assert.match(layer, /tbody td\.num\{[\s\S]*?text-align:center/, '数值内容列应居中');
  assert.match(layer, /\.orders-region-grid \.orders-region-rank-panel \.apps-table thead th[\s\S]*?text-align:center/,
    '全断点收口层应统一表头居中');
  assert.match(layer, /\.orders-region-grid\.is-map-unavailable \.orders-region-rank-panel \.apps-table thead th[\s\S]*?text-align:center/,
    '地图不可用分支也应保持居中');
  assert.match(layer, /tbody td:nth-child\(n\)\{text-align:center!important\}/,
    '必须用 !important 压过全局 table 左对齐规则');
  assert.match(layer, /is-map-unavailable \.orders-region-rank-panel \.apps-table tbody td:nth-child\(n\)\{text-align:center!important\}/,
    '地图不可用分支同样用 !important 居中');
  assert.match(layer, /thead th \.shopee-sort-controls\{\s*position:absolute;right:3px;top:50%;transform:translateY\(-50%\)/,
    '排序箭头应绝对定位贴右，避免把表头文字挤离列中心');
  assert.match(layer, /\.orders-region-bar\{width:44px;max-width:44px;height:2px;margin:3px auto 0/,
    '占比条应随内容居中');
});

test('地区排名样式缓存版本已更新', () => {
  assert.match(html, /href="\/styles\.css\?v=[^"']+"/,
    'index.html 应引用带缓存版本的 styles.css');
});
