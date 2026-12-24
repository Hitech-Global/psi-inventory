'use strict';

/**
 * 回归测试：地区排名「左身份 / 右数值」紧凑榜单布局。
 *
 * 锁定四件事：
 *   1. 保留原 8 列 DOM 与空态 colspan=8，窄屏仍能还原完整表格；
 *   2. 宽屏榜单把订单量 / 销售额 / 取消率放进三个独立 max-content 列，
 *      既消除行内大片空白，也杜绝金额与取消率共用网格区导致重叠；
 *   3. 排名徽章垂直居中，地区名与销量/有效/取消 meta 组成左侧身份区；
 *   4. styles.css 缓存版本号已更新，避免浏览器继续命中旧布局。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');

test('地区排名保留 8 列 DOM 与窄屏完整表回退', () => {
  assert.match(html, /id="ordersRegionRankBody"><tr><td class="empty" colspan="8"/, '空态应继续占 8 列');
  assert.match(html, /<th scope="col">排名<\/th>\s*<th scope="col">地区<\/th>\s*<th scope="col" class="num">订单量<\/th>/,
    '榜单应保留排名 / 地区 / 订单量等原表头');
  assert.match(css, /@media\(max-width:1024px\)\{[\s\S]*?\.orders-region-rank-panel \.apps-table thead\{display:table-header-group\}/,
    '窄屏必须还原完整 8 列表格');
});

test('宽屏榜单采用左身份 / 右三列独立数值区', () => {
  const layer = css.slice(css.indexOf('地区排名 3.1'));
  assert.ok(layer.length > 0, '应存在地区排名 3.1 收口层');
  assert.match(layer, /grid-template-columns:22px minmax\(0,1fr\) max-content max-content max-content/,
    '三个数值列应使用 max-content 独立宽度，避免重叠');
  assert.match(layer, /grid-template-areas:"rank identity orders money cancel"/,
    '订单量 / 销售额 / 取消率应各占独立列，不再共用网格区');
  assert.match(layer, /td:nth-child\(7\)\{\s*grid-area:money;justify-self:end;min-width:max-content/,
    '销售额应独占一列且不被压缩');
  assert.match(layer, /td:nth-child\(8\)\{\s*grid-area:cancel;justify-self:end;min-width:max-content/,
    '取消率应独占一列且不被压缩');
  assert.match(layer, /td:nth-child\(1\)\{grid-area:rank;align-self:center/,
    '排名徽章应垂直居中');
  assert.match(layer, /td:nth-child\(2\)\{\s*grid-area:identity/,
    '地区名与次级 meta 应归属左侧身份区');
  assert.match(layer, /@media\(min-width:1025px\)/, '新榜单布局仅覆盖宽屏左右并列场景');
});

test('地区排名样式缓存版本已更新', () => {
  assert.match(html, /href="\/styles\.css\?v=[^"]*region-rank-v4[^"]*"/,
    'index.html 应引用新版 styles.css 以避开浏览器缓存');
});
