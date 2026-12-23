'use strict';

/**
 * 「平台接入」弹窗要一眼看得懂、点得动（P0/P1/P2 重排）。
 *
 * 读者打开这个窗口只想知道三件事：
 *   1. 还差多少、哪几家有问题；
 *   2. 先从哪一家开始补；
 *   3. 哪些技术细节（回调域名、partner id）可以等需要时再看。
 *
 * 所以这一页现在有：
 *   · 顶部结论条（待处理计数 + 问题灯 + 唯一的入口按钮）；
 *   · 默认只看未完成（带店铺号跳进来时例外，否则高亮找不到那家店）；
 *   · 搜索 + 品牌筛选；
 *   · 行内「连接」降为次级按钮，主色只留给结论条那一颗；
 *   · 应用目录 / 回调域名 / 说明收进底部「高级信息」；
 *   · 刷新有回音（刷新中 / 刷新于 HH:MM）；
 *   · 小屏把表格折成店铺卡片列表。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const source = read('web/platform-connections-ui-v1.js');
const styles = read('web/styles.css');

const test = () => {
  // ── 顶部结论条 ────────────────────────────────────────────────
  assert(source.includes('id="platformAppsVerdict"'), 'the verdict bar container is missing');
  assert(source.includes('function renderVerdictBar('), 'the verdict bar is never rendered');
  assert(source.includes('platformVerdictPending'), 'the verdict bar has no way to show pending rows');
  assert(source.includes('apps-verdictbar'), 'the verdict bar has no class');
  assert(styles.includes('.apps-verdictbar{'), 'the verdict bar is not styled');
  assert(styles.includes('.apps-verdict-action{'), 'the one primary action is not styled');
  assert(source.includes('apps-alert-chip'), 'the per-shop problem chips are missing');

  // ── 默认只看未完成 ────────────────────────────────────────────
  // ★ 只在真实页面里由 loadShopeeApps 打标触发（渲染函数本身仍按 dataset.mode 走，
  //   这样单测沙盒里的渲染保持不变）。
  assert(source.includes('filterBox.dataset.autoDefault'), 'the default-to-pending hint is missing');
  assert(source.includes("filterBox.dataset.mode = preferred"), 'the default filter is never applied');
  assert(source.includes('delete filterBox.dataset.userPicked'), 'the reader\'s own pick is not respected');
  assert(source.includes('modal.dataset.focusShop'), 'opening for one shop does not remember it');
  // 读者点过筛选之后要记住（userPicked），否则一刷新又跳回「只看未完成」。
  assert(source.includes('box.dataset.userPicked = \'1\''), 'the filter click is not remembered');

  // ── 搜索 + 品牌筛选 ───────────────────────────────────────────
  assert(source.includes('id="platformAppsSearch"'), 'the search box is missing');
  assert(source.includes('id="platformAppsBrand"'), 'the brand filter is missing');
  assert(source.includes('matchesKeyword'), 'the search is not wired into the table');
  assert(source.includes('lastShopeeData'), 'search does not reuse the loaded data');
  assert(styles.includes('.apps-search{'), 'the search box is not styled');
  assert(styles.includes('.apps-brand-filter{'), 'the brand filter is not styled');

  // ── 店铺标题行：进度 + 缺口 ───────────────────────────────────
  assert(source.includes('apps-shop-gap'), 'the per-shop gap badge is missing');
  assert(styles.includes('.apps-shop-gap{'), 'the gap badge is not styled');

  // ── 行内按钮降级 ──────────────────────────────────────────────
  assert(styles.includes('.platform-modal .apps-connect{'), 'the row connect action is not restyled');
  const connectRule = styles.slice(styles.indexOf('.platform-modal .apps-connect{'));
  assert(connectRule.slice(0, 200).includes('background:#fff'),
    'the row connect action must be a secondary button, not another filled primary');

  // ── 高级信息折叠组 ────────────────────────────────────────────
  assert(source.includes('<details class="apps-advanced" id="platformAdvanced">'),
    'the advanced section is missing');
  assert(source.includes('advancedTitle'), 'the advanced section has no title');
  assert(styles.includes('.apps-advanced-head{'), 'the advanced section is not styled');
  // 目录 / 回调域名 / 两条提示仍在高级信息里面。
  const advancedAt = source.indexOf('id="platformAdvanced"');
  const advancedBlock = source.slice(advancedAt, source.indexOf('</details>`;', advancedAt));
  for (const id of ['platformAppsCatalogue', 'platformAppsCallbackDomain', 'platformAppsNote', 'platformRedirectNote']) {
    assert(advancedBlock.includes(id), `${id} must live inside the advanced section`);
  }

  // ── 刷新有回音 ────────────────────────────────────────────────
  assert(source.includes('id="platformRefreshHint"'), 'there is no place for the refresh feedback');
  assert(source.includes("t('refreshedAt'"), 'the refresh time is never shown');
  assert(styles.includes('.connections-refresh-hint{'), 'the refresh hint is not styled');
  assert(styles.includes('.connections-refresh-hint.is-error{'), 'failed refreshes are not visually distinct');
  assert(source.includes("t('refreshFailed')"), 'a failed refresh must not be reported as success');
  assert(source.includes('lastShopeeSummary'), 'the Shopee summary must survive a transient failure');
  assert(source.includes('sessionStorage.setItem(SHOPEE_CACHE_KEY'), 'successful binding data must survive a page reload in this tab');
  assert(source.includes('restoreShopeeData();'), 'the page must restore its last successful binding snapshot before fetching');
  assert(source.includes('rememberShopeeData({ statuses, shops, connections })'), 'successful reads must refresh the tab snapshot');
  assert(source.includes('connections = lastShopeeData.connections'), 'a failed status read must not erase known bindings');
  assert(source.includes('statuses = lastShopeeData.statuses'), 'a failed app status read must not turn known authorizations into pending');
  assert(source.includes("if (!host.querySelector('table'))"), 'the per-shop table must survive a transient failure');

  // ── 新增店铺在最上方，且只占一行 ─────────────────────────────
  const addShopAt = source.indexOf('<details class="apps shop-add" id="platformShopAdd">');
  const appsHostAt = source.indexOf('id="platformShopeeApps"');
  assert(addShopAt > 0, 'the add-shop block is gone');
  assert(addShopAt < appsHostAt,
    'add-shop must sit above the shop table so the reader does not scroll to the bottom for it');
  assert(source.includes('id="shopAddCountry"') && source.includes('wireAddShopForm'),
    'the add-shop form must still be wired');
  assert(styles.includes('.platform-modal details.shop-add{'),
    'the add-shop block has no compact top-bar styling');

  // ── 结论条更紧凑：明细默认折叠 ────────────────────────────────
  assert(source.includes('class="apps-verdict-details"'), 'the pending detail chips are not folded away');
  assert(source.includes("t('verdictDetails'"), 'the folded details have no summary label');
  assert(styles.includes('.apps-verdict-details>summary{'), 'the folded details are not styled');

  // ── 桌面更宽 · 小屏卡片 ──────────────────────────────────────
  assert(styles.includes('.connections-modal.platform-modal{width:min(1040px,100%)'),
    'the window is still squeezed into 880px on a desktop');
  assert(styles.includes('@media(max-width:720px)'), 'there is no small-screen layout');
  assert(styles.includes('tr.apps-conn-row{display:grid;grid-template-columns:1fr auto'),
    'small screens do not fold the table into shop cards');

  console.log('Platform connections friendly layout tests: ok');
};

test();
