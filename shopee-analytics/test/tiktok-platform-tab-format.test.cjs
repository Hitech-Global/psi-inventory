'use strict';

/**
 * 「平台接入」弹窗里的 TikTok Shop 页签，要和 Shopee 页签是同一种格式。
 *
 * 覆盖三组约束：
 *   1. **结构对齐** —— Shopee 那边是「应用级卡片 + 下面的目录」，
 *      TikTok 这边不能只有一个孤零零的卡片；
 *   2. **店铺级属性放进行里** —— 区域组 / 卖家类型 / cipher 绑定
 *      是**每家店**各有一份，挂在应用级卡片上显示成「（无）」，
 *      读者会以为没配好；
 *   3. **不编造、不放宽** —— 没有接入就明说没有，
 *      令牌失效要说失效，不能显示成已授权。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const webDir = path.join(__dirname, '..', 'web');
const ui = fs.readFileSync(path.join(webDir, 'platform-connections-ui-v1.js'), 'utf8');
const oauth = fs.readFileSync(path.join(__dirname, '..', 'src', 'tiktok-oauth-service.js'), 'utf8');

// ---------------------------------------------------------------------------
// 1. 结构对齐
// ---------------------------------------------------------------------------

function testTiktokTabHasShopDirectory() {
  assert.match(
    ui,
    /<div class="apps" id="platformTiktokApps"><\/div>/,
    'TikTok 页签要有店铺目录区 —— 和 Shopee 那边是同一个 class',
  );
  // ★ 以前这里只有一个空的 ul，写着「暂无店铺」——
  //   它既不是目录，也看不出每家店的状态。
  assert.doesNotMatch(
    ui,
    /id="platformTiktokShops"/,
    '旧的空店铺列表已经换成目录区了',
  );
}

function testShopDirectoryUsesSameStylesAsShopee() {
  const render = ui.match(/function renderTiktokShops\([\s\S]*?\n  \}/);
  assert.ok(render, '找不到 renderTiktokShops');
  // ★ 复用 Shopee 那一套 class —— 两边读起来才是一套东西。
  assert.match(render[0], /class="apps-head"/, '要复用 apps-head 的标题块');
  assert.match(render[0], /class="apps-table-wrap"/, '要复用 apps-table-wrap');
  assert.match(render[0], /class="apps-table tiktok-apps-table"/, '要复用 apps-table');
  for (const col of ['apps-col-shop', 'apps-col-seller', 'apps-col-state', 'apps-col-action']) {
    assert.match(render[0], new RegExp(col), `列样式缺少 ${col}`);
  }
}

function testColumnsHaveTheirOwnWidths() {
  // ★ 表是 table-layout:fixed —— 列宽只由**表头**决定，
  //   内容再长也只是换行。所以列宽必须在表头上声明，
  //   而且得有能撑住那几个字的宽度。
  //   ★ 2026-12-23：cipher 绑定并进状态列，空操作列收窄 —— 店铺列拿到更多宽度。
  const render = ui.match(/function renderTiktokShops\([\s\S]*?\n  \}/);
  assert.ok(render, '找不到 renderTiktokShops');
  assert.match(render[0], /apps-col-expires/, '访问令牌这一列要有自己的 class');
  assert.match(render[0], /apps-col-state/, '状态列要带 cipher 绑定');

  const css = fs.readFileSync(path.join(webDir, 'styles.css'), 'utf8');
  assert.match(css, /\.tiktok-apps-table\s*\{[^}]*white-space:\s*nowrap/, '格子不许换行');
  // ★ 不能蹭 Shopee 那几个 class ——
  //   它们的 width 声明条数被另一个测试守着（店铺表五列，四个定宽、一个自适应）。
  //   往里插一条 `.apps-col-app{width:...}`，那个守卫就数错个数了。
  const shopeeWidths = [...css.matchAll(/\.apps-col-(?:shop|app|note|state|action)\{width:(\d+)px\}/g)];
  assert.strictEqual(
    shopeeWidths.length, 4,
    'Shopee 那组 class 的 width 声明必须恰好 4 条 —— TikTok 的列不许混进去',
  );
  assert.match(css, /\.tiktok-apps-table :is\(\.apps-col-expires\)\{width:\d+px\}/, '访问令牌列要有宽度');
  assert.match(css, /\.tiktok-apps-table :is\(\.apps-col-state\)\{width:\d+px\}/, '状态列要有宽度');
  // ★ 固定列加起来别太宽 —— 窄窗口里要放得下（弹窗宽约 992，店铺列还要留 250+）。
  const widths = [...css.matchAll(/\.tiktok-apps-table :is\(\.apps-col-\w+\)\{width:(\d+)px\}/g)]
    .map(m => Number(m[1]));
  assert.ok(widths.length >= 2, '至少要给两列定宽');
  assert.ok(
    widths.reduce((a, b) => a + b, 0) <= 640,
    `TikTok 那几列加起来 ${widths.reduce((a, b) => a + b, 0)}px，太宽了`,
  );
}

// ---------------------------------------------------------------------------
// 2. 店铺级属性放进行里
// ---------------------------------------------------------------------------

function testAppCardOnlyShowsOverallState() {
  const load = ui.match(/async function loadTiktok\(\)[\s\S]*?\n  \}/);
  assert.ok(load, '找不到 loadTiktok');
  // 应用级卡片只说整体：授权了几家、凭据配了没有。
  assert.match(load[0], /\[t\('shops'\)/, '卡片要显示已授权店铺数');
  assert.match(load[0], /\[t\('credential'\)/, '卡片要显示凭据状态');
  // ★ 店铺级属性不能留在应用级卡片上 ——
  //   它们显示成「（无）」时，读者会以为没配好，
  //   其实是每家店各有一份、该在行里看。
  assert.doesNotMatch(load[0], /\[t\('region'\)/, '区域组是店铺级属性，不该在卡片上');
  assert.doesNotMatch(load[0], /\[t\('sellerType'\)/, '卖家类型是店铺级属性，不该在卡片上');
  assert.doesNotMatch(load[0], /\[t\('cipher'\)/, 'cipher 绑定是店铺级属性，不该在卡片上');
}

function testShopRowCarriesShopLevelAttributes() {
  const render = ui.match(/function renderTiktokShops\([\s\S]*?\n  \}/);
  assert.ok(render, '找不到 renderTiktokShops');
  assert.match(render[0], /shop\.sellerType/, '行里要显示卖家类型');
  assert.match(render[0], /shop\.cipherBound/, '行里要显示 cipher 绑定状态');
  assert.match(render[0], /shop\.tokenExpiresAt/, '行里要显示令牌到期');
  assert.match(render[0], /shop\.region/, '行里要显示店铺所在国家（不留 regionGroup 的 ROW）');
  assert.match(render[0], /shop\.shopId/, '行里要显示店铺 ID');
}

function testBackendSendsRegionGroupPerShop() {
  assert.match(oauth, /region_group, expires_at/, '查询要带上 region_group');
  assert.match(
    oauth,
    /regionGroup: String\(row\.region_group \|\| regionGroup\)/,
    '每家店都要带自己的区域组 —— 只在顶上写一个的话，读者不知道哪一行属于哪一组',
  );
}

// ---------------------------------------------------------------------------
// 3. 不编造、不放宽
// ---------------------------------------------------------------------------

function testTokenStateIsHonest() {
  const render = ui.match(/function renderTiktokShops\([\s\S]*?\n  \}/);
  assert.ok(render, '找不到 renderTiktokShops');
  // 令牌刷不动 → 说失效，不能显示成已授权。
  // ★ 只查「代码里出现过 refreshError」不够 ——
  //   把判定写成 `const broken = false` 的话，那个词照样在代码里，
  //   但失效的店会被显示成已授权。所以要查**判定表达式本身**。
  assert.match(
    render[0],
    /const broken = Boolean\(shop\.refreshError\)/,
    '「令牌失效」这个判定必须真的看 refreshError —— 否则失效的店会被显示成已授权',
  );
  assert.match(render[0], /shop\.refreshError/, '要看刷新错误');
  assert.match(render[0], /tiktokAuthorizationExpired/, '令牌失效要有自己的说法');
  assert.match(render[0], /tiktokAuthorized/, '正常时显示已授权');
  // 没接入就说没接入 —— 不能给一张编出来的空表。
  assert.match(render[0], /tiktokNoShops/, '没有店铺时要说明为什么');
  assert.match(render[0], /if \(!list\.length\)/, '空列表要走单独的一支');
}

function testReconnectReusesTheSamePath() {
  const render = ui.match(/function renderTiktokShops\([\s\S]*?\n  \}/);
  assert.ok(render, '找不到 renderTiktokShops');
  assert.match(
    render[0],
    /data-tiktok-authorize="1"/,
    '令牌失效时要有「重新授权」按钮',
  );
  // ★ 它必须走「连接店铺」那条路 —— 不复用的话会跳过配置自检，
  //   读者点了只拿到一个读不懂的错误码。
  const handler = ui.match(/if \(event\.target\.closest\('\[data-tiktok-authorize\]'\)\)[\s\S]*?\n    \}/);
  assert.ok(handler, '找不到「重新授权」的处理');
  assert.match(handler[0], /getElementById\('platformTiktokConnect'\)/, '要复用「连接店铺」按钮');
}

function testShopTableMergesColumnsAndShowsRenewal() {
  const render = ui.match(/function renderTiktokShops\([\s\S]*?\n  \}/);
  assert.ok(render, '找不到 renderTiktokShops');
  // 状态列把「已授权」与「cipher 绑定」合在一颗徽标里，不再单占一列。
  assert.match(render[0], /t\('tiktokCipherBound'\)/, '状态列要显示 cipher 已绑定');
  assert.match(render[0], /t\('tiktokCipherMissing'\)/, '未绑定时要说明');
  assert.match(render[0], /t\('tokenAutoRenew'/, '令牌到期要说明是访问令牌自动续期，而不是授权失效');
  assert.match(render[0], /t\('updatedAtLabel'/, '要显示最近更新时间');
  // 长 ID 配复制按钮；国旗按国家码生成。
  assert.match(render[0], /data-copy-value=/, '店铺 ID 要有复制按钮');
  assert.match(ui, /function countryFlag\(/, '国家码要画成国旗');
  assert.match(ui, /0x1f1e6/, '国旗由区域指示符生成，不靠外部图片');
  // 表头不得再单独出现 cipher 列。
  assert.doesNotMatch(render[0], /tiktokColCipher/, 'cipher 不再单独占一列');
}

// ---------------------------------------------------------------------------
// 装配
// ---------------------------------------------------------------------------

const tests = [
  ['TikTok 页签有店铺目录区', testTiktokTabHasShopDirectory],
  ['目录复用 Shopee 的样式', testShopDirectoryUsesSameStylesAsShopee],
  ['列宽有自己的一份', testColumnsHaveTheirOwnWidths],
  ['应用级卡片只说整体', testAppCardOnlyShowsOverallState],
  ['店铺级属性在行里', testShopRowCarriesShopLevelAttributes],
  ['后端每家店带区域组', testBackendSendsRegionGroupPerShop],
  ['令牌状态说实话', testTokenStateIsHonest],
  ['重新授权走同一条路', testReconnectReusesTheSamePath],
  ['合并列并说明续期', testShopTableMergesColumnsAndShowsRenewal],
];

async function main() {
  let passed = 0;
  const failures = [];
  for (const [name, fn] of tests) {
    try {
      await fn();
      passed += 1;
    } catch (error) {
      failures.push({ name, error });
    }
  }
  if (failures.length) {
    for (const f of failures) {
      process.stderr.write(`❌ ${f.name}\n   ${f.error && f.error.message}\n`);
    }
    throw new Error(`${failures.length} 个测试失败（共 ${tests.length} 个）`);
  }
  process.stdout.write(`tiktok platform tab format tests passed (${passed} cases)\n`);
}

main().catch((error) => {
  process.stderr.write(`${error && error.stack ? error.stack : error}\n`);
  process.exit(1);
});
