'use strict';

/**
 * 平台接入页：读者一眼能看出「哪家店还差什么」。
 *
 * ★ 这一页原来每样东西都写着两遍：
 *   · 筛选按钮说了五个名字，分组卡片又说了同样的五个名字；
 *   · 每个应用行都写一遍 App Category 与 partner id ——
 *     而那是**应用的属性**，同一个应用在 7 家店里就是同一行字写 7 遍；
 *   · 「要去后台登记回调域名」对八个应用是同一句话，说了三十八遍；
 *   · 「按店铺授权」那一块把同样的连接又画了一遍。
 *
 * ★ 而且摘要的口径是错的 ——
 *   「56 个应用」：56 是**连接项**（7 店 × 8 应用），
 *   而后台 App List 上只有 **8 个应用**。
 *   读者拿着「56 个应用」去后台找，找不到。
 *
 * ★ 这些都不是「好看不好看」的问题 ——
 *   它们让读者读到的数字是错的，让读者读两遍同一件事，
 *   而他要的答案（哪家店还差几个）反而看不见。
 *
 * ── 这条测试盯的是那些**曾经真的坏掉过**的地方 ──
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const source = read('web/platform-connections-ui-v1.js');
const styles = read('web/styles.css');

const test = () => {
  // ── 摘要的口径 ──────────────────────────────────────────────
  //
  // ★ 「8 个应用」与「56 项连接」必须**分开写** ——
  //   混在一起，读者就分不清后台到底有 8 个应用还是 56 个。
  assert(source.includes('`${appCount} 个应用`'),
    'the summary must say how many applications there are');
  assert(source.includes('`${allRows.length} 项连接`'),
    'and it must say how many connections those make');
  // 旧的错口径不能回来。
  assert(!source.includes('`${allRows.length} 个应用`'),
    'the row count must not be called "applications" again');

  // ── 每个应用只说一次 ────────────────────────────────────────
  //
  // ★ App Category 与 partner id 是**应用**的属性 ——
  //   而表是「店铺 × 应用」，写进去就是同一个应用写 7 遍，
  //   而那两行还把应用列撑得很宽，
  //   「说明 / 授权状态 / 连接」三列被推出了屏幕。
  assert(source.includes('function renderApplicationCatalogue('),
    'there must be a place where each application is written once');
  assert(source.includes('id="platformAppsCatalogue"'),
    'and it must have a container on the page');
  // 它们确实在目录里。
  const catalogue = source.slice(source.indexOf('function renderApplicationCatalogue('));
  assert(catalogue.includes('applicationCategoriesByBackend[connection.backend]'),
    'the console category must be in the catalogue');
  assert(catalogue.includes('partnerIdMarkup(connection)'),
    'and so must the partner id');
  // ★ ★ 目录必须真的**在页面上** ——
  //   模板里那一处写的是 `<details ... hidden>`，
  //   而 hidden 是 **HTML 属性**，不是 class ——
  //   只去掉 class 上的 hidden，它仍然是 display:none，
  //   整个目录在页面上根本不存在（谁也不知道去哪儿找它）。
  //   → 两样都要去。
  assert(source.includes("panel.removeAttribute('hidden')"),
    'the hidden attribute must be removed too — otherwise the catalogue never appears');
  assert(source.includes("panel.classList.remove('hidden')"),
    'and so must the hidden class');
  // 表格行里不该再有它们。
  const rowBlock = source.slice(source.indexOf('function renderShopeeApps('),
    source.indexOf('function renderApplicationCatalogue('));
  assert(!rowBlock.includes('partnerIdMarkup(row.connection)'),
    'the partner id is still written on every application row');
  assert(!rowBlock.includes('applicationCategoryMarkup(row.connection)'),
    'the console category is still written on every application row');

  // ── 覆盖范围也不该在每行写一遍 ──────────────────────────────
  //
  // ★ 「这个应用覆盖什么」是应用级的说法 ——
  //   目录里说一次，表格里**只在悬停上带着**，
  //   可见的格子里不留它（那会把行撑高）。
  const catalogueBody = source.slice(source.indexOf('function renderApplicationCatalogue('));
  assert(catalogueBody.includes('connection.category'),
    'the catalogue must say what each application covers');
  // 表格行里它只能出现在 title 属性里。
  const visibleCategory = rowBlock.match(/<td class="apps-note"[^>]*>[^<]*\$\{esc\(row\.connection\.category\)\}/);
  assert(!visibleCategory,
    'the coverage text must not be printed in the cell');
  assert(rowBlock.includes('title="${esc(row.connection.category)}"'),
    'but it must still be there on hover');

  // ── 筛选按钮要带计数 ────────────────────────────────────────
  //
  // ★ 读者点下去才知道会看到几行，而点错了还得再点回来。
  assert(source.includes('function renderFilterCounts('),
    'the filter buttons must say how many rows they show');
  assert(source.includes('class="apps-filter-count"'),
    'and there must be a place in the button to put it');
  assert(styles.includes('.apps-filter-count{'),
    'the count must be styled');

  // ── 每家店要一眼看出连上了几个 ──────────────────────────────
  //
  // ★ 读者来这里只有一个问题：**这家店还差哪几个**。
  //   以前要一行行数过去才知道。
  assert(source.includes('shopProgress'),
    'each shop must say how many of its connections are made');
  assert(source.includes('apps-shop-progress'),
    'and it must have a place on the page');
  assert(styles.includes('.apps-shop-progress{'),
    'the progress badge must be styled');

  // ── 五列装进窗口，不用横着拖 ────────────────────────────────
  //
  // ★ 以前合并单元格里那些不换行的小字（`Asia/Kuala_Lumpur`）
  //   把店铺那一列撑到 714px，整张表 1133px，比 832px 的窗口宽一倍多。
  assert(styles.includes('table-layout:fixed'),
    'the table must lay its columns out by the declared widths');
  assert(styles.includes('.apps-col-shop{width:'),
    'and each column must have a declared width');
  assert(styles.includes('.apps-col-action{width:'),
    'all five of them');
  // ★ 五列加起来不能超过 832px（880 的窗口减去内边距）——
  //   超了就得横着拖，读者看不到「连接」按钮。
  const widths = [...styles.matchAll(/\.apps-col-(?:shop|app|note|state|action)\{width:(\d+)px\}/g)]
    .map(match => Number(match[1]));
  assert.strictEqual(widths.length, 4,
    'the four fixed columns must each declare a width (the fifth takes what is left)');
  const fixed = widths.reduce((sum, value) => sum + value, 0);
  assert(fixed < 832,
    `the declared columns add up to ${fixed}px — wider than the 832px the window leaves, `
    + 'so the reader has to drag the table sideways');

  // ── 店铺信息写成标题行，不再是竖着跨行的合并单元格 ──────────
  //
  // ★ 跨行的合并单元格与固定列宽**不兼容** ——
  //   浏览器会让表头那一格去吸收它跨行期间的宽度需求，
  //   而固定布局下这一格又被压成 21px，里面的字全叠在一起。
  assert(source.includes('class="apps-shop-head-row"'),
    'each shop must have its own heading row');
  // ★ 标题行横跨五列（colspan），不再用四个空格子把它填满 ——
  //   跨列之后店名、进度、国家·品牌·店号、账号分组、编辑按钮
  //   才能排成一行；压在 176px 的第一列里时它们只能竖着堆五行，
  //   行高被撑到 130px 上下，而右边四列全是空的。
  //   ★ 跨列与跨行不同：浏览器不会拿 colspan 去重算表头宽度，
  //     表格不会被撑到窗口外面。
  assert(source.includes('class="apps-shop-cell" colspan="5"'),
    'the heading row must span the full table width instead of being padded with empty cells');
  assert(styles.includes('.apps-shop-inner{width:auto'),
    'the shop block must be free to lay its parts out on one line');
  assert(styles.includes('.apps-shop-head-row>td{'),
    'the heading row must be styled apart from the application rows');

  // ── 「按店铺授权」与「新增店铺」折起来 ───────────────────────
  //
  // ★ 它们与上面那张表说的是同一批店、同一批连接 ——
  //   两处都摊开，读者要读两遍同样的东西；
  //   而加店是低频的事，不该占着首屏。
  assert(source.includes('<details class="apps shop-by-shop"'),
    'the shop-by-shop authorisations must be folded away');
  assert(source.includes('<details class="apps shop-add"'),
    'and so must adding a shop');

  // ── 窗口里不该有两个「刷新状态」 ─────────────────────────────
  //
  // ★ 卡片里那个与窗口头上那个做同一件事 ——
  //   读者点上面那个就够了。
  assert(!source.includes('id="platformShopeeRefresh"'),
    'the platform card must not have a second refresh button');

  // ── 内部代号不该给读者看 ────────────────────────────────────
  //
  // ★ ADS / STORE_OPS / ERP / BRAND_PORTAL 是**系统内部的角色名**，
  //   读者在后台 App List 上找不到它们 ——
  //   后台上的名字是「Shopee Ads / Shopee Brand Portal / …」。
  assert(!source.includes("'ADS / STORE_OPS / ERP / BRAND_PORTAL'"),
    'the internal role codes must not be shown to the reader');

  console.log('The platform connections page answers "which shop is still missing what": ok');
};

test();
