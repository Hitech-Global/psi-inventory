'use strict';

/**
 * 平台接入页：应用的名字、App Category、partner id。
 *
 * ★ 三个都要**正确显示** ——
 *   · 名字 —— 不能被挤成「Order Analy…」
 *   · App Category —— 后台 App List 上写着的那一项，
 *     它决定这个应用能拿到什么
 *   · Live partner id —— 后台上的正式号（204xxxx），
 *     读者拿着它去后台一眼能对上
 *
 * ★ ★★ partner id 是**这个应用的属性**，
 *   不是授权状态的一部分 ——
 *   ★ 早先「授权了就不显示」，
 *   于是已授权的那几行 partner id 是空的，
 *   而那恰恰是最该核对的地方。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const ui = read('web/platform-connections-ui-v1.js');
const styles = read('web/styles.css');
const router = read('src/http-router.js');
const backend = require('../src/backend-applications');

// ── 权威源跟后台 App List 一致 ──
// ★ 这一份是照着后台的 App List 抄的 ——
//   名字、类别、正式号、测试号，一个一个对过。
const FROM_CONSOLE = {
  ERP: ['Shopee ERP', 'ERP System', '2045604', '1244929'],
  BRAND_PORTAL: ['Shopee Brand Portal', 'Brand Portal Service', '2045597', '1244922'],
  AFFILIATE: ['Affiliate Marketing', 'Affiliate Marketing Solution Management', '2045585', '1244910'],
  ADS: ['Shopee Ads', 'Ads Service', '2045578', '1244903'],
  VIDEO: ['Video', 'Shopee Video Management', '2042665', '1241916'],
  ONLINE: ['Livestream', 'Livestream Management', '2042602', '1241853'],
  MARKETING: ['Marketing', 'Marketing', '2041936', '1241171'],
  ORDER_ANALYSIS: ['Order Analysis', 'Order Management', '2041187', '1240406'],
};
for (const [key, [name, category, live, test]] of Object.entries(FROM_CONSOLE)) {
  const application = backend.BACKEND_APPLICATIONS[key];
  assert(application, `${key} must be on file`);
  assert.strictEqual(application.backendName, name, `${key} name`);
  assert.strictEqual(application.appCategory, category, `${key} category`);
  assert.strictEqual(String(application.livePartnerId), live, `${key} live partner id`);
  assert.strictEqual(String(application.testPartnerId), test, `${key} test partner id`);
}

// ── 接口要带出来 ──
assert(router.includes('applicationCategories: APPLICATION_CATALOGUE_CATEGORIES'),
  'the endpoint must hand the categories on');
assert(router.includes('applicationPartnerIds: APPLICATION_CATALOGUE_PARTNER_IDS'),
  'and the partner ids');
assert(ui.includes('applicationCategoriesByBackend'), 'the page must keep the categories');

// ── 页面要显示三样 ──
assert(ui.includes('function applicationCategoryMarkup(connection)'),
  'the category must be there to show');
assert(ui.includes('App Category:'), 'and it must be shown');
assert(ui.includes('live partner id'), 'the partner id must be shown, and say it is the live one');

// ★ partner id 不该被授权状态挡住。
assert(
  !/function partnerIdMarkup\(connection, authorized\)/.test(ui),
  'the partner id must not depend on whether it is authorised',
);
assert(
  !/if \(authorized\) return '';/.test(
    ui.split('function partnerIdMarkup')[1].split('}')[0],
  ),
  'and it must not be hidden for the authorised ones',
);

// ── 名字不能被挤掉 ──
// ★ 表里的单元格默认 white-space:nowrap，
//   「Order Analysis」这样的名字会被挤成「Order Analy…」。
assert(
  /\.apps-app\{[^}]*white-space:normal/.test(styles),
  'the application column must be allowed to wrap',
);
assert(
  /\.apps-app\{[^}]*min-width/.test(styles),
  'and it must have a width of its own',
);
assert(ui.includes('apps-app-name'), 'the name gets a block of its own');

console.log('The console applications show their name, category and partner id: ok');
