'use strict';

/**
 * TikTok 板块的店铺选择：只列**已接入的 TikTok 店铺**。
 *
 * 覆盖三组约束：
 *   1. **顶部那个「店铺」框在 TikTok 页签里换成 TikTok 店铺** ——
 *      它默认装的是 Shopee 店铺（按国家/品牌分组），
 *      两套 ID 体系互不相通，拿它去查 TikTok 数据只会选到不相干的店铺；
 *   2. **五个 TikTok 页签都要拿到店铺列表** ——
 *      之前只有「经营数据」会去读，别的页签的下拉框一直停在
 *      初始文案「尚未接入店铺」，看着像没接入，其实是压根没去读；
 *   3. **授权名单不能被放宽** ——
 *      TikTok 店铺的可见性是按店铺切的，没分配就是没分配；
 *      数字形态的 Shopee 店铺 ID 不能匹配到 TikTok 店铺（那是串店）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const webDir = path.join(__dirname, '..', 'web');
const app = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
const router = fs.readFileSync(path.join(__dirname, '..', 'src', 'http-router.js'), 'utf8');
const reviewerAuth = fs.readFileSync(path.join(__dirname, '..', 'src', 'reviewer-auth.js'), 'utf8');
const feishuAuth = fs.readFileSync(path.join(__dirname, '..', 'src', 'feishu-auth.js'), 'utf8');

const { parseCsvIds } = require('../src/reviewer-auth');

// ---------------------------------------------------------------------------
// 1. 顶部「店铺」框在 TikTok 页签里换成 TikTok 店铺
// ---------------------------------------------------------------------------

function testTopPickerSwitchesToTikTokShops() {
  assert.match(app, /const TIKTOK_VIEWS = Object\.freeze\(\[/, '缺少 TikTok 页签清单');
  assert.match(app, /function isTikTokView\(view\)/, '缺少 isTikTokView');

  // renderShopOptions 是顶部下拉的唯一入口 ——
  // 它在 TikTok 页签里必须转交给 TikTok 那份，不能把 Shopee 店铺灌进去。
  assert.match(
    app,
    /function renderShopOptions\([^)]*\)\s*\{[\s\S]{0,400}?if \(isTikTokView\(state\.view\)\) \{ renderTikTokTopShopOptions/,
    '顶部下拉在 TikTok 页签里必须换成 TikTok 店铺',
  );
  assert.match(
    app,
    /function renderTikTokTopShopOptions\(/,
    '缺少 TikTok 形态的顶部下拉渲染',
  );

  // ★ TikTok 那份只能列已接入的店铺 —— 数据源是 TikTok 店铺列表，
  //   不是 Shopee 的店铺目录。
  const render = app.match(/function renderTikTokTopShopOptions\([\s\S]*?\n\}/);
  assert.ok(render, '找不到 renderTikTokTopShopOptions');
  assert.match(render[0], /state\.tiktokShops/, 'TikTok 顶部下拉必须用 TikTok 店铺列表');
  assert.doesNotMatch(render[0], /state\.shops/, 'TikTok 顶部下拉不能拿 Shopee 店铺目录');
  assert.doesNotMatch(render[0], /filteredShops\(/, 'TikTok 顶部下拉不能走 Shopee 的筛选结果');

  // 没有已接入的店铺时，选项要说清是「没接入」，不能留空像控件坏了。
  assert.match(
    render[0],
    /尚未接入 TikTok 店铺/,
    '没有已接入的 TikTok 店铺时，顶部下拉要写明原因',
  );
}

function testTopPickerChangeGoesTikTokPath() {
  const fn = app.match(/function onShopChanged\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(fn, '找不到 onShopChanged');
  assert.match(
    fn[0],
    /if \(isTikTokView\(state\.view\)\)/,
    'TikTok 页签里改顶部下拉必须走 TikTok 那条路',
  );
  assert.match(fn[0], /state\.tiktokShopId = value/, '要记住当前看的 TikTok 店铺');
  // 五个页签各自的下拉框要跟着一起改。
  assert.match(fn[0], /TIKTOK_SHOP_PICKERS/, '要同步五个页签各自的 TikTok 店铺下拉框');
  assert.match(fn[0], /loadCurrentView\(\)/, '换店后要按新店重读');
}

// ---------------------------------------------------------------------------
// 1b. 店铺要标出是哪个平台的
// ---------------------------------------------------------------------------

function testShopOptionsCarryPlatformTag() {
  // ★ Shopee 那一列：标 [Shopee]。
  const shopee = app.match(/function renderShopOptions\([\s\S]*?\n\}/);
  assert.ok(shopee, '找不到 renderShopOptions');
  assert.match(shopee[0], /\[Shopee\]/, 'Shopee 店铺要标 [Shopee]');
  assert.doesNotMatch(shopee[0], /\[TikTok\]/, 'Shopee 那一列不能标成 TikTok');

  // ★ TikTok 那一列（顶部的）：标 [TikTok]。
  const top = app.match(/function renderTikTokTopShopOptions\([\s\S]*?\n\}/);
  assert.ok(top, '找不到 renderTikTokTopShopOptions');
  assert.match(top[0], /\[TikTok\]/, 'TikTok 店铺要标 [TikTok]');
  assert.doesNotMatch(top[0], /\[Shopee\]/, 'TikTok 那一列不能标成 Shopee');

  // ★ TikTok 五个页签各自的下拉框 —— 说法也要跟顶部一致，
  //   不然同一个页面里两种写法，读的人会以为是两回事。
  const list = app.match(/async function loadTikTokShopList\([\s\S]*?\n\}/);
  assert.ok(list, '找不到 loadTikTokShopList');
  assert.match(list[0], /\[TikTok\]/, 'TikTok 页签内的店铺下拉框也要标 [TikTok]');
  assert.doesNotMatch(list[0], /\[Shopee\]/, 'TikTok 页签内的下拉框不能标成 Shopee');
}

// ---------------------------------------------------------------------------
// 2. 五个页签都要拿到店铺列表
// ---------------------------------------------------------------------------

function testEveryTikTokTabLoadsShopList() {
  assert.match(
    app,
    /async function loadTikTokShopList\(/,
    '缺少 loadTikTokShopList',
  );
  const fn = app.match(/async function loadTikTokShopList\([\s\S]*?\n\}/);
  assert.ok(fn, '找不到 loadTikTokShopList');
  assert.match(
    fn[0],
    /\/api\/shopee-analytics\/tiktok\/shops/,
    '店铺列表必须来自 TikTok 的店铺接口',
  );
  assert.match(fn[0], /state\.tiktokShops = shops/, '要缓存店铺列表');

  // ★ 五个页签的加载分支都得先读列表 ——
  //   「店铺诊断」之前从不读，下拉框就一直停在「尚未接入店铺」。
  for (const view of ['tiktok-store', 'tiktok-ads', 'tiktok-health', 'tiktok-creators']) {
    const branch = app.match(
      new RegExp(`state\\.view === '${view}'\\)\\s*\\{[\\s\\S]{0,400}?\\n\\s*\\}`),
    );
    assert.ok(branch, `缺少 ${view} 的加载分支`);
    assert.match(
      branch[0],
      /loadTikTokShopList\(\)/,
      `${view} 页签必须先读 TikTok 店铺列表 —— 否则它的店铺下拉框永远是空的`,
    );
  }
}

function testShopListNotBlockedByDateGate() {
  // ★ 店铺列表跟日期无关 —— 日期没填时也必须能读出来，
  //   否则下拉框永远停在「尚未接入店铺」，看着像没接入店铺。
  const fn = app.match(/async function loadCurrentView\([\s\S]*?\n  const button = \$?\('#loadBtn'\)/);
  assert.ok(fn, '找不到 loadCurrentView 的开头');
  const listAt = fn[0].indexOf('loadTikTokShopList()');
  const gateAt = fn[0].indexOf("!$('#startDate').value");
  assert.ok(listAt >= 0, 'loadCurrentView 里没有读店铺列表');
  assert.ok(gateAt >= 0, '找不到日期门禁');
  assert.ok(
    listAt < gateAt,
    '店铺列表必须在日期门禁**之前**读 —— 否则日期没填时列表永远读不出来',
  );
}

function testTikTokShopPickersShareOneList() {
  assert.match(
    app,
    /const TIKTOK_SHOP_PICKERS = Object\.freeze\(\[/,
    '缺少五个 TikTok 店铺下拉框的清单',
  );
  const fn = app.match(/const TIKTOK_SHOP_PICKERS = Object\.freeze\(\[([\s\S]*?)\]\)/);
  assert.ok(fn, '找不到 TIKTOK_SHOP_PICKERS');
  for (const id of [
    'tiktokShopSelect', 'tiktokStoreSelect', 'tiktokAdsDiagnosisSelect',
    'tiktokHealthSelect', 'tiktokCreatorsSelect',
  ]) {
    assert.ok(fn[1].includes(id), `TikTok 店铺下拉框清单缺少 ${id}`);
  }
  // 加载列表的那段也要用同一份清单，不能再写一遍字面量。
  const load = app.match(/async function loadTikTokShopList\([\s\S]*?\n\}/);
  assert.ok(load, '找不到 loadTikTokShopList');
  assert.match(load[0], /TIKTOK_SHOP_PICKERS/, '填下拉框要用统一清单');
}

// ---------------------------------------------------------------------------
// 3. 授权名单不能被放宽
// ---------------------------------------------------------------------------

function testTikTokVisibilityKeepsShopScope() {
  const fn = router.match(/function canSeeTikTokShop\([\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 canSeeTikTokShop');
  assert.match(fn[0], /ROLE_SUPER_ADMIN/, '超管必须能看到全部');

  // ★ 两份名单取并集：shopIds（现有约定）+ tiktokShopIds（专门给 TikTok 的）。
  assert.match(fn[0], /req\.auth\.shopIds/, '必须仍然认 shopIds');
  assert.match(fn[0], /req\.auth\.tiktokShopIds/, '必须认 tiktokShopIds');
  assert.match(
    fn[0],
    /String\(id\) === target/,
    '比较时两边都要字符串化 —— TikTok 的 shop_id 是字符串',
  );

  // ★ 绝不能出现「名单为空就全放行」——
  //   授权名单是按店铺切的，没分配就是没分配。
  assert.doesNotMatch(
    fn[0],
    /if \(!allowed\.length\) return true/,
    '授权名单为空时不能全放行 —— 那等于没有授权控制',
  );
}

function testTikTokShopIdsAreNotCoercedToNumber() {
  // ★ TikTok 的 shop_id 是字符串，还可能超出 JS 安全整数范围 ——
  //   走 parseCsvIds 会被转成 Number，精度直接丢。
  assert.match(
    reviewerAuth,
    /function parseCsvStrings\(value\)/,
    '缺少保留字符串形态的解析函数',
  );
  assert.match(
    reviewerAuth,
    /tiktokShopIds: parseCsvStrings\(env\.SHOPEE_REVIEW_TIKTOK_SHOP_IDS\)/,
    '审阅通道要用字符串形态的 TikTok 店铺 ID 清单',
  );
  assert.match(
    feishuAuth,
    /tiktokShopIds: csvSet\(env\.FEISHU_TIKTOK_SHOP_IDS\)/,
    '飞书通道要用字符串形态的 TikTok 店铺 ID 清单',
  );

  // ★ parseCsvIds 本身仍然会把字符串丢掉 —— 这正是「授权名单里没法表达
  //   TikTok 店铺」的原因，所以 TikTok 店铺 ID 必须走另一条通道。
  assert.deepStrictEqual(
    parseCsvIds('8899yyyy'),
    [],
    'parseCsvIds 不该接受非数字 —— TikTok 店铺 ID 走 parseCsvStrings',
  );
  assert.deepStrictEqual(
    parseCsvIds('1101364305'),
    [1101364305],
    'Shopee 的数字店铺 ID 仍然要能解析',
  );
}

function testAuthContextCarriesTikTokScope() {
  assert.match(
    feishuAuth,
    /tiktokShopIds: Array\.isArray\(session\.user\.tiktokShopIds\)/,
    '飞书的 auth 上下文要带上 TikTok 店铺范围',
  );
  assert.match(
    feishuAuth,
    /enabled: false, role: ROLE_SUPER_ADMIN, shopIds: \[\], tiktokShopIds: \[\]/,
    '未启用认证时也要给一份空的 TikTok 范围',
  );
  assert.match(
    reviewerAuth,
    /tiktokShopIds \}/,
    '审阅会话要带 TikTok 店铺范围',
  );
}

// ---------------------------------------------------------------------------
// 装配
// ---------------------------------------------------------------------------

const tests = [
  ['顶部下拉在 TikTok 页签换成 TikTok 店铺', testTopPickerSwitchesToTikTokShops],
  ['顶部下拉的选择走 TikTok 逻辑', testTopPickerChangeGoesTikTokPath],
  ['店铺标出平台', testShopOptionsCarryPlatformTag],
  ['五个 TikTok 页签都读店铺列表', testEveryTikTokTabLoadsShopList],
  ['店铺列表不被日期门禁挡住', testShopListNotBlockedByDateGate],
  ['五个下拉框共用一份清单', testTikTokShopPickersShareOneList],
  ['授权名单的店铺范围不能放宽', testTikTokVisibilityKeepsShopScope],
  ['TikTok 店铺 ID 不被转成数字', testTikTokShopIdsAreNotCoercedToNumber],
  ['auth 上下文带 TikTok 范围', testAuthContextCarriesTikTokScope],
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
  process.stdout.write(`tiktok shop picker tests passed (${passed} cases)\n`);
}

main().catch((error) => {
  process.stderr.write(`${error && error.stack ? error.stack : error}\n`);
  process.exit(1);
});
