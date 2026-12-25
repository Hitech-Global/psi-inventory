'use strict';

/**
 * 「平台接入」TikTok Shop 页签格式契约（2026-12-25 收敛为单份店铺台账）。
 *
 * 背景：底部「已接入的 TikTok 店铺」与 TikTok Shop Open API 卡片内的「已授权店铺台账」
 * 读的是同一份数据（/tiktok/status 的 shops + tiktok_ledger_meta），列的是同一批店，
 * 已整体删除底部重复区块。这里守住收敛后的约束：
 *   1. 只有一份店铺台账 —— TikTok Shop 卡片内的 #platformTiktokShopList；
 *      底部容器、旧渲染函数、旧紧凑按钮组、旧专用样式都已删除；
 *   2. 店铺级属性（卖家类型、cipher 绑定、令牌到期/更新于、站点、ShopID）都在每一行里，
 *      应用级卡片只说整体；
 *   3. 不编造、不放宽 —— 令牌失效 / 刷新失败 / 连通异常由统一状态判定给红或橙；
 *   4. 重新授权、连通检测、刷新、备注、解绑、日志都走统一入口，不另起一套。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const webDir = path.join(__dirname, '..', 'web');
const ui = fs.readFileSync(path.join(webDir, 'platform-connections-ui-v1.js'), 'utf8');
const css = fs.readFileSync(path.join(webDir, 'styles.css'), 'utf8');
const oauth = fs.readFileSync(path.join(__dirname, '..', 'src', 'tiktok-oauth-service.js'), 'utf8');

// ---------------------------------------------------------------------------
// 1. 只保留一份店铺台账
// ---------------------------------------------------------------------------

function testDuplicateBottomBlockRemoved() {
  assert.doesNotMatch(ui, /id="platformTiktokApps"/, '底部重复容器 platformTiktokApps 必须已删除');
  assert.doesNotMatch(ui, /function renderTiktokShops\b/, '旧底部渲染函数 renderTiktokShops 必须已删除');
  assert.doesNotMatch(ui, /function renderTikTokBusinessTable\b/, '底部广告 / 达人简表必须已删除');
  assert.doesNotMatch(ui, /function tkCompactButtons\b/, '只服务底部表的紧凑按钮组必须已删除');
  assert.match(
    ui,
    /<div class="tk-shop-list" id="platformTiktokShopList"><\/div>/,
    'TikTok Shop 卡片内的唯一店铺台账容器缺失',
  );
}

function testSingleLedgerRenderedOnce() {
  const ledger = ui.match(/function renderTiktokLedger\(\)[\s\S]*?\n  \}/);
  assert.ok(ledger, '找不到 renderTiktokLedger');
  assert.match(ledger[0], /renderTiktokKpis\(\)/, '统计卡仍要渲染');
  assert.match(ledger[0], /renderTiktokShopList\(tkFilter\('shop', TK\.shopRows\)\)/, '台账只画一份');
  assert.doesNotMatch(ledger[0], /advertisers|accounts|renderTiktokShops|renderTikTokBusinessTable/, '不再画任何重复简表');
  // 旧专用样式随表清理；Shopee 那组列宽声明仍恰好 4 条
  assert.doesNotMatch(css, /tiktok-apps-table/, '旧底部表样式必须清理');
  assert.doesNotMatch(css, /apps-token-cell/, '旧令牌单元格样式必须清理');
  const shopeeWidths = [...css.matchAll(/\.apps-col-(?:shop|app|note|state|action)\{width:(\d+)px\}/g)];
  assert.strictEqual(shopeeWidths.length, 4, 'Shopee 那组 class 的 width 声明必须恰好 4 条');
}

// ---------------------------------------------------------------------------
// 2. 店铺级属性在行里
// ---------------------------------------------------------------------------

function testLedgerRowCarriesShopLevelAttributes() {
  const fn = ui.match(/function renderTiktokShopList\(shops\)[\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 renderTiktokShopList');
  assert.match(fn[0], /shop\.sellerType/, '行里要显示卖家类型');
  assert.match(fn[0], /shop\.cipherBound/, '行里要显示 cipher 绑定状态');
  assert.match(fn[0], /shop\.tokenExpiresAt/, '行里要显示令牌到期');
  assert.match(fn[0], /shop\.updatedAt/, '行里要显示最近更新（原底部表独有信息，删表后已迁入）');
  assert.match(fn[0], /t\('updatedAtLabel'/, '最近更新要走统一文案');
  assert.match(fn[0], /shop\.region/, '行里要显示店铺所在国家');
  assert.match(fn[0], /shop\.shopId/, '行里要显示店铺 ID');
  assert.match(fn[0], /data-copy-value=/, '店铺 ID 要有复制按钮');
  assert.match(fn[0], /data-tk-cipher/, 'Cipher 支持管理员单独复制');
  assert.match(ui, /function countryFlag\(/, '国家码要画成国旗');
  assert.match(ui, /0x1f1e6/, '国旗由区域指示符生成，不靠外部图片');
}

function testLedgerHasUnifiedStatesAndActions() {
  const fn = ui.match(/function renderTiktokShopList\(shops\)[\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 renderTiktokShopList');
  assert.match(fn[0], /tkStatusFor\('shop', shop\)/, '状态必须走统一判定');
  assert.match(fn[0], /tkCheckText\(meta\)/, '显示连通检测结果');
  assert.match(fn[0], /tkStatusChip\(status\)/, '状态徽标带自动续期标记');
  assert.match(fn[0], /tkActionButtons\('shop', shop\.shopId\)/, '操作走统一按钮组');
  assert.match(fn[0], /if \(!list\.length\)/, '空列表要走单独的一支');
  assert.match(fn[0], /暂无已授权店铺/, '没有店铺时要说明为什么');
  // 表头七列齐全，Cipher 不再单独占一列
  for (const head of ['店铺 / ShopID · Cipher', '站点', '访问令牌', '令牌到期时间', '连通检测结果 / 状态', '备注', '操作']) {
    assert.ok(fn[0].includes(head), `台账表头缺少「${head}」`);
  }
}

function testAppCardOnlyShowsOverallState() {
  const load = ui.match(/async function loadTiktok\(\)[\s\S]*?\n  \}/);
  assert.ok(load, '找不到 loadTiktok');
  // 应用级卡片只说整体：授权了几家、凭据配了没有。
  assert.match(load[0], /\[t\('shops'\)/, '卡片要显示已授权店铺数');
  assert.match(load[0], /\[t\('credential'\)/, '卡片要显示凭据状态');
  // ★ 店铺级属性不能留在应用级卡片上。
  assert.doesNotMatch(load[0], /\[t\('region'\)/, '区域组是店铺级属性，不该在卡片上');
  assert.doesNotMatch(load[0], /\[t\('sellerType'\)/, '卖家类型是店铺级属性，不该在卡片上');
  assert.doesNotMatch(load[0], /\[t\('cipher'\)/, 'cipher 绑定是店铺级属性，不该在卡片上');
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
  const status = ui.match(/function tkStatusOf\(kind, item, meta\)[\s\S]*?\n  \}/);
  assert.ok(status, '找不到 tkStatusOf');
  // 刷新错误指向撤销 / 401 / 不在授权列表 → 判红「已过期/平台撤销」，不能显示成已授权
  assert.match(
    status[0],
    /const revoked = \/revoke\|unauthor\|invalid\|expired\|401\|not\\s\*found\|无权限\/i\.test\(refreshError\)/,
    '令牌失效判定必须真的看 refreshError',
  );
  assert.match(status[0], /if \(revoked\) return \{ tone: 'error', label: '已过期\/平台撤销'/, '撤销类错误必须判红');
  assert.match(status[0], /if \(refreshError\) return \{ tone: 'orange', label: '刷新失败'/, '非撤销类刷新失败判橙');
  assert.match(status[0], /checkResult === '调用报错403' \|\| checkResult === '其他异常'/, '连通异常判橙');
  assert.match(status[0], /label: '正常已授权'/, '正常时显示正常已授权');
  // 未检测不能编造成功
  const checkText = ui.match(/function tkCheckText\(meta\)[\s\S]*?\n  \}/);
  assert.ok(checkText, '找不到 tkCheckText');
  assert.match(checkText[0], /checkResult === '未检测'/, '未检测如实显示');
  assert.match(checkText[0], /未检测<\/span>/, '未检测要有灰色标记');
}

function testAutoRenewChipExplainsWhyNotYellow() {
  const chip = ui.match(/function tkStatusChip\(status\)[\s\S]*?\n  \}/);
  assert.ok(chip, '找不到 tkStatusChip');
  assert.match(chip[0], /status\.autoRenew/, '可自动续期的令牌要挂「自动续期」标记');
  assert.match(chip[0], /自动续期/, '标记文案要写清自动续期');
}

// ---------------------------------------------------------------------------
// 4. 统一入口
// ---------------------------------------------------------------------------

function testReauthAndActionsReuseUnifiedEntries() {
  const actions = ui.match(/function tkActionButtons\(kind, id\)[\s\S]*?\n  \}/);
  assert.ok(actions, '找不到 tkActionButtons');
  assert.match(actions[0], /const reauthKind = kind === 'shop' \? 'shop'/, '店铺重新授权映射到 shop');
  assert.match(actions[0], /data-business-reauth="\$\{reauthKind\}"/, '重新授权走统一 data-business-reauth');
  assert.match(actions[0], /data-tk-check/, '连通检测入口');
  assert.match(actions[0], /data-tk-refresh/, '刷新入口');
  assert.match(actions[0], /data-tk-logs/, '查看日志入口');
  assert.match(actions[0], /isTikTokAdmin\(\) \? .*data-tk-remark/, '备注按钮仅管理员显示');
  assert.match(actions[0], /isTikTokAdmin\(\) \? .*data-tk-unbind/, '解绑按钮仅管理员显示');
  // 统一处理：data-business-reauth=shop → 点 platformTiktokConnect（复用配置自检）
  const handler = ui.match(/const bizReauth = event\.target\.closest\('\[data-business-reauth\]'\)[\s\S]*?\n    \}/);
  assert.ok(handler, '找不到 data-business-reauth 处理');
  assert.match(handler[0], /reauthKey === 'shop' \? 'platformTiktokConnect'/, 'shop 重新授权复用「连接店铺」');
  assert.match(handler[0], /if \(target\) target\.click\(\)/, '最终触发连接按钮');
  // 页面级「连接 TikTok 店铺」按钮仍复用同一条路
  const authorizeHandler = ui.match(/if \(event\.target\.closest\('\[data-tiktok-authorize\]'\)\)[\s\S]*?\n    \}/);
  assert.ok(authorizeHandler, '找不到 data-tiktok-authorize 处理');
  assert.match(authorizeHandler[0], /getElementById\('platformTiktokConnect'\)/, '要复用「连接店铺」按钮');
}

// ---------------------------------------------------------------------------
// 装配
// ---------------------------------------------------------------------------

const tests = [
  ['底部重复区块已删除', testDuplicateBottomBlockRemoved],
  ['店铺台账只渲染一份', testSingleLedgerRenderedOnce],
  ['店铺级属性在行里', testLedgerRowCarriesShopLevelAttributes],
  ['台账状态与操作走统一入口', testLedgerHasUnifiedStatesAndActions],
  ['应用级卡片只说整体', testAppCardOnlyShowsOverallState],
  ['后端每家店带区域组', testBackendSendsRegionGroupPerShop],
  ['令牌状态说实话', testTokenStateIsHonest],
  ['自动续期标记说明不误报黄', testAutoRenewChipExplainsWhyNotYellow],
  ['重新授权与操作统一入口', testReauthAndActionsReuseUnifiedEntries],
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
