'use strict';

/**
 * 平台接入页上的应用名与 partner id。
 *
 * ★ 两个应用不能显示成同一个名字 ——
 *   后台的 Affiliate Marketing（2045585，联盟类）
 *   与后台的 Marketing（2041936，营销类）
 *   **是两个不同的应用**，
 *   系统里的角色分别是 MARKETING 与 STORE_OPS_BRAIN。
 *   ★ 名字要**按后台的应用**给，
 *   不是按系统的角色 ——
 *   早先就是按角色取的，于是两个都显示成了「Affiliate Marketing」。
 *
 * ★ partner id 要**显示出来**，不是「待确认」——
 *   「待确认」是猜的（靠「有没有授权过」推断「号填错了」），
 *   而号是可以核对的：
 *   拿着它去后台 App List 上一眼能对上。
 *   ★ 而且配的号本来就是正式号，
 *   没授权只是因为还没点「连接」。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const router = read('src/http-router.js');
const ui = read('web/platform-connections-ui-v1.js');
const backend = require('../src/backend-applications');

// ── 权威源里那两个确实是不同的应用 ──
assert.notEqual(
  backend.BACKEND_APPLICATIONS.AFFILIATE.backendName,
  backend.BACKEND_APPLICATIONS.MARKETING.backendName,
  'the affiliate application and the marketing application are two different ones',
);
assert.equal(backend.BACKEND_APPLICATIONS.AFFILIATE.backendName, 'Affiliate Marketing');
assert.equal(backend.BACKEND_APPLICATIONS.MARKETING.backendName, 'Marketing');
assert.equal(backend.ROLE_TO_BACKEND.MARKETING, 'AFFILIATE');
assert.equal(backend.ROLE_TO_BACKEND.STORE_OPS_BRAIN, 'MARKETING');

// ── 接口要把名字带出来，按后台的应用作键 ──
assert(
  router.includes('APPLICATION_CATALOGUE_NAMES'),
  'the endpoint must hand the names on',
);
assert(
  router.includes('applicationNames: APPLICATION_CATALOGUE_NAMES'),
  'and the connections page must receive them',
);
assert(
  router.includes('applicationPartnerIds: APPLICATION_CATALOGUE_PARTNER_IDS'),
  'and the partner ids too',
);
// ★ 名字是按后台的应用给的 ——
//   而系统的角色名跟后台的应用名不是一回事。
assert(
  router.includes('Object.entries(BACKEND_APPLICATIONS).map(([backend, application]) => [backend, application.backendName])'),
  'the names must be keyed by the application on the console',
);

// ── 页面用它 ──
assert(
  ui.includes('applicationNamesByBackend'),
  'the page must keep the names by application',
);
assert(
  ui.includes('const fromBackend = backend && applicationNamesByBackend[backend];'),
  'and look the name up by the application',
);
// ★ 不能拿按角色写的那份来查 ——
//   那是系统角色的键，跟后台应用的键撞在一起。
assert(
  !ui.includes('APPLICATION_DISPLAY_NAMES[backend]'),
  'it must not look the name up by the system role',
);

// ── partner id 显示出来 ──
assert(
  ui.includes('function applicationPartnerId(connection)'),
  'the partner id must be there to show',
);
assert(
  ui.includes('partner id ${esc(partnerId)}'),
  'and it must be shown',
);
// ★ 「待确认」那个猜法要去掉。
assert(
  !ui.includes("t('neverAuthorized')"),
  'the guessing marker must be gone',
);
// ★ 注释里可以提它（说明为什么删掉），
//   代码里不行 ——
//   那才是会误导人的地方。
const uiCode = ui.split('\n').filter(line => !/^\s*(\/\/|\*)/.test(line)).join('\n');
// ★ 那个集合的用法才算「猜」——
//   键名 neverAuthorizedNote 里也有这几个字母，那不算。
assert(
  !uiCode.includes('everAuthorized.has(') && !uiCode.includes('const everAuthorized'),
  'and so must the guessing behind it',
);
assert(
  !uiCode.includes('partner id 待确认'),
  'the wording must not say the id is unconfirmed',
);

// ── 说明要说实话 ──
assert(
  ui.includes('核对这一个号'),
  'the note must tell the reader to check the number against the console',
);

console.log('The console applications are told apart, and their ids are shown: ok');
