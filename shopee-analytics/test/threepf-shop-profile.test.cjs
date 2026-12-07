'use strict';

/**
 * 3PF 场景：同一个卖家账号下的多家店。
 * ============================================================================================
 * 背景（用户提问）：
 *   「关于跨境店-3PF，同一个用户名和密码下面有好几个不同ID的店铺，
 *     如果区分登录，对于授权错误信息的店铺，
 *     能否添加一个重新授权的按钮或者编辑的按钮」
 *
 * 截图给出的对应关系：
 *   joypeeros3pf.th     → 1826431247
 *   redragonos1.th      → 1802203712
 *   joypeeros3pf.my     → 1802206630
 *   redragonos3pf.my    → 1770037299
 *
 * ★ 而这四家背后的卖家账号只有两个：
 *   joypeeros3pf.* 与 redragonos*.th 属于「泰国 3PF」那一套账号，
 *   redragonos3pf.my / redragon111.my / redragonmalaysia.my 属于「马来西亚 3PF」那一套。
 *
 * ★ 平台侧的事实（决定了这一页要怎么做）：
 *   一次授权返回的令牌**覆盖所有被勾选的店** ——
 *   只勾一家，同账号的其它家就仍然是「未授权」，
 *   而读者在页面上看不到任何地方说明这是为什么。
 *   → 所以：账号分组要显示出来，重新授权前要提醒该勾哪几个店。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const router = read('src/http-router.js');
const profileRepo = read('src/shop-profile-repository.js');
const queryRepo = read('src/query-repository.js');
const schema = read('schema.sql');
const ui = read('web/platform-connections-ui-v1.js');
const indexHtml = read('web/index.html');
const styles = read('web/styles.css');

// ---- 档案里有账号分组这一列 ----
assert.match(schema, /account_group TEXT/, '档案要有账号分组这一列');
assert.match(
  schema,
  /ALTER TABLE shopee_shop_profiles ADD COLUMN account_group TEXT/,
  '老库上要能补上这一列 —— 用 DO 块，别让整份 schema 中断',
);
assert.match(
  schema,
  /IF EXISTS \(SELECT 1 FROM pg_tables[\s\S]*?shopee_shop_profiles[\s\S]*?EXISTS \(\s*SELECT 1 FROM information_schema\.columns/,
  '加列前要确认这张表存在（全新库上它还不存在）',
);

// ---- 读出来 ----
assert.match(profileRepo, /p\.account_group/, '档案仓库要读出这一列');
assert.match(profileRepo, /accountGroup: row\.account_group \|\| null/, '并且映射成 accountGroup');
assert.match(queryRepo, /p\.account_group/, '查询仓库也要读出这一列');
assert.match(queryRepo, /accountGroup: row\.account_group \|\| null/, '并且映射成 accountGroup');

// ---- 改档案 ----
assert.match(
  profileRepo,
  /async updateProfile\(shopId, patch = \{\}\)/,
  '要有改档案的方法',
);
assert.match(profileRepo, /push\('account_group', accountGroup \|\| null\)/,
  '账号分组要能改，而且允许清空 —— 普通店就是不属于任何分组');
assert.match(profileRepo, /push\('display_name', displayName\)/, '显示名要能改');
assert.match(profileRepo, /countryCode must be a two-letter code/, '国家代码要校验');
assert.match(
  profileRepo,
  /SHOP_TIMEZONE_PINNED/,
  '改了国家而档案里填死了时区 —— 要提醒，不要默默留着旧时区',
);

// ---- 接口 ----
assert.match(
  router,
  /router\.put\('\/shop-connections\/profile'/,
  '要有改档案的接口',
);
assert.match(
  router,
  /SUPER_ADMIN_REQUIRED[\s\S]{0,240}Only super admins can edit a shop record\./,
  '改档案是全局动作 —— 要超管，跟「新增店铺」一个级别',
);
assert.match(
  router,
  /assertShopAccess\(req, shopId\)/,
  '而且要检查这个人能不能看这家店',
);

// ---- 分组聚合 ----
assert.match(
  router,
  /const accountGroups = new Map\(\)/,
  '要把同账号的店聚到一起',
);
assert.match(
  router,
  /accountGroupShops:[\s\S]{0,200}accountGroups\.get\(shop\.accountGroup\)/,
  '每家店要带出同账号下的其它店',
);
assert.match(
  router,
  /accountGroupSize:[\s\S]{0,120}accountGroups\.get\(shop\.accountGroup\)/,
  '还要带出这个账号下有几家店',
);

// ---- 页面：账号分组标签 ----
assert.match(ui, /apps-shop-account/, '标题行要有账号分组的样式钩子');
assert.match(ui, /shop\.accountGroup/, '标题行要显示账号分组');
assert.match(ui, /accountGroupShops/, '要用同账号下的其它店来提示');
assert.match(
  ui,
  /accountGroupCount/,
  '要写明这个账号下有几家店 —— 这句是重新授权时的关键',
);

// ---- 页面：编辑按钮 ----
assert.match(ui, /data-shop-edit/, '标题行要有编辑按钮');
assert.match(ui, /openShopProfileEditor/, '点了要打开编辑弹窗');
assert.match(ui, /saveShopProfile/, '要能保存');
assert.match(
  ui,
  /shop-connections\/profile`[\s\S]{0,120}method: 'PUT'/,
  '保存要走 PUT 接口',
);
assert.match(
  ui,
  /'content-type': 'application\/json'/,
  '★ 带 body 的请求要声明 Content-Type —— 不然 express.json() 不解析，表现为「保存了但没改」',
);
assert.match(indexHtml, /id="shopProfileEditModal"/, '编辑弹窗要在页面里');
assert.match(indexHtml, /id="shopProfileEditAccountGroup"/, '弹窗里要有账号分组这一栏');
assert.match(indexHtml, /id="shopProfileEditDisplayName"/, '弹窗里要有显示名这一栏');
assert.match(styles, /\.apps-shop-edit\b/, '编辑按钮要有样式');
assert.match(styles, /\.shop-profile-edit-form\b/, '弹窗要有样式');

// ---- ★ 重新授权：3PF 账号要提醒勾哪几个店 ----
assert.match(
  ui,
  /data-reconnect-shop/,
  '「重新授权」要是按钮（要先确认再跳转）',
);
assert.match(
  ui,
  /reauthorizeGroupWarn/,
  '同账号多店时要提醒该勾哪几个',
);
assert.match(
  ui,
  /窗口|window\.confirm/,
  '提醒要用系统确认框',
);
assert.match(
  ui,
  /reauthorizeGroupWarn[\s\S]{0,400}勾上|勾漏/,
  '提醒里要说清「勾漏一家那家仍然是未授权」—— 这才是读者真正需要知道的那句话',
);
assert.match(
  ui,
  /record\.accountGroupShops/,
  '提醒里要列出同账号下的其它店',
);

// ---- 旧行为不能被破坏 ----
assert.match(ui, /data-reconnect-url/, '按钮要带着跳转地址');
assert.match(ui, /window\.location\.href = url/, '确认之后要真的跳过去');
// 「未授权」仍然是普通的连接链接 —— 只有「授权已失效」才走确认框
assert.match(
  ui,
  /t\('connect'\)/,
  '未授权的店还是普通连接链接',
);

console.log('3PF account grouping and shop profile editing tests: ok');
