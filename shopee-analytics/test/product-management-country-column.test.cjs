'use strict';

/**
 * 回归测试：商品明细表「国家列 + 图片列位置」。
 *
 * 用户要求：
 *   1) 图片列从首位移到「店铺」之后；
 *   2) 店铺前面（表格首列）新增「国家」列，显示对应信息。
 *
 * 最终列顺序：国家 → 店铺 → 图片 → 商品 → SKU → 状态 → 类目 → 价格 → 库存 → 更新时间
 * 国家只从店铺已落库的 countryName / countryCode 推断，认不出显示「—」，不编造。
 *
 * 本测试覆盖三份代码副本（主 / system-audit / tiktok-marketing），
 * 因为历史上有「只改了一份、线上仍是旧版」的事故。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const COPIES = ['psi-inventory', 'psi-inventory-system-audit', 'psi-inventory-tiktok-marketing'];
const SHOP_DIR = '/Users/martin/shopee';
const read = rel => fs.readFileSync(path.join(SHOP_DIR, rel), 'utf8');
const jsOf = d => read(`${d}/shopee-analytics/web/product-management-ui-v1.js`);
const cssOf = d => read(`${d}/shopee-analytics/web/styles.css`);

for (const d of COPIES) {
  test(`[${d}] 列顺序为国家→店铺→图片（图片不再首列）`, () => {
    const s = jsOf(d);
    // 新版对象列：`{ label: '国家' }, { label: '店铺' }, { label: '图片' }`
    // 旧版字符串列：'国家', '店铺', '图片'
    const objOrder = "{ label: '国家' },\n      { label: '店铺' },\n      { label: '图片' },";
    const strOrder = "'国家', '店铺', '图片'";
    assert.ok(s.includes(objOrder) || s.includes(strOrder),
      `${d}: renderItems 列定义应为 国家→店铺→图片`);

    // 老的「图片首列」必须消失（两种写法都禁止）
    assert.ok(!s.includes("const columns = ['图片', '店铺'"), `${d}: 仍有旧的图片首列字符串数组`);
    assert.ok(!s.includes("const columns = [\n      { label: '图片' },\n      { label: '店铺' },"),
      `${d}: 仍有旧的图片首列对象数组`);
  });

  test(`[${d}] 行渲染首格为国家单元格，且图片列在店铺之后`, () => {
    const s = jsOf(d);
    const row = s.slice(s.indexOf('body.innerHTML = rows.map'), s.indexOf('}).join(\'\')', s.indexOf('body.innerHTML = rows.map')));
    const iCountry = row.indexOf('${countryCell(row.shopId)}');
    const iShop = row.indexOf('shopTitle(row.shopId)');
    const iThumb = row.indexOf('${thumbCell(row)}');
    assert.ok(iCountry >= 0, `${d}: 行首应渲染国家单元格`);
    assert.ok(iShop >= 0 && iThumb >= 0, `${d}: 行内应有店铺与图片单元格`);
    assert.ok(iCountry < iShop, `${d}: 国家列应在店铺列之前`);
    assert.ok(iShop < iThumb, `${d}: 图片列应在店铺列之后`);
  });

  test(`[${d}] 国家信息只从店铺 countryName/countryCode 推断，不编造`, () => {
    const s = jsOf(d);
    assert.ok(s.includes('function countryCell'), `${d}: 应有 countryCell 辅助函数`);
    assert.ok(s.includes('shop.countryName || shop.countryCode'), `${d}: 应优先中文国名再退回国家代码`);
    assert.ok(s.includes('health-empty'), `${d}: 缺国家时应有「—」兜底`);
    // 国家标签样式复用既有口径（该副本需含 .orders-country-tag）
    assert.ok(s.includes('orders-country-tag'), `${d}: 国家单元格应复用 .orders-country-tag 样式`);
  });
}

// 主副本 + tiktok 副本有列宽布局块；system-audit 是旧版无此块。
// 主副本已切到紧凑自适应列宽（table-layout:auto;min-width:1700px），
// tiktok 副本仍保留固定列宽（120/132/66）——两种都保证「国家首列 + 足够宽度 + 横向滚动」。
for (const d of ['psi-inventory', 'psi-inventory-tiktok-marketing']) {
  test(`[${d}] CSS 列宽与冻结列按新列顺序重排`, () => {
    const css = cssOf(d);
    const fixedMinWidth = Number((css.match(/#productsHead\)\{table-layout:fixed;min-width:(\d+)px\}/) || [])[1] || 0);
    const autoMinWidth = Number((css.match(/#view-products \.content-table:has\(#productsHead\)\{table-layout:auto;min-width:(\d+)px\}/) || [])[1] || 0);
    const tableMinWidth = Math.max(fixedMinWidth, autoMinWidth);
    assert.ok(tableMinWidth >= 1360, `${d}: 表总宽应至少 1360px（当前 ${tableMinWidth}px）`);
    if (!fixedMinWidth) {
      assert.match(css, /\.pm-table-wrap\{[^}]*overflow:auto/, `${d}: 自适应宽表必须可横向滚动`);
    } else {
      // 国家(120) → 店铺(132) → 图片(66)
      const w1 = css.match(/th:nth-child\(1\)[\s\S]{0,120}?width:120px/);
      const w2 = css.match(/th:nth-child\(2\)[\s\S]{0,120}?width:132px/);
      const w3 = css.match(/th:nth-child\(3\)[\s\S]{0,120}?width:66px/);
      assert.ok(w1, `${d}: 第1列(国家)应宽 120px`);
      assert.ok(w2, `${d}: 第2列(店铺)应宽 132px`);
      assert.ok(w3, `${d}: 第3列(图片)应宽 66px`);
      // 冻结列改为国家(left:0) + 店铺(left:120)
      assert.ok(css.includes('td:nth-child(2){position:sticky;left:120px'), `${d}: 店铺冻结位置应改为 left:120px`);
      assert.ok(!css.includes('left:66px'), `${d}: 不应残留旧的图片冻结 left:66px`);
    }
  });
}

test('CSV 导出含国家列（主副本与 tiktok 副本）', () => {
  for (const d of ['psi-inventory', 'psi-inventory-tiktok-marketing']) {
    const s = jsOf(d);
    assert.ok(/const header = \[\s*'国家', '店铺ID'/.test(s), `${d}: CSV 导出首列应为国家`);
    assert.ok(s.includes('shop.countryName || shop.countryCode'), `${d}: CSV 国家口径应与页面一致`);
  }
});

test('后端商品接口返回店铺国家字段（数据链支撑，不编造）', () => {
  const router = read('psi-inventory/shopee-analytics/src/http-router.js');
  assert.ok(router.includes('countryName: countryName(shop.countryCode, shop.countryName)'),
    '商品接口应为店铺返回 countryName/countryCode，前端国家列才有真实来源');
});
