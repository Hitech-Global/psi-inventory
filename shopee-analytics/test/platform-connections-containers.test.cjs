'use strict';

/**
 * 「平台接入」这一页上，有几样东西曾经**一直是死的** ——
 * 而代码里都写着，测试也只查了源码里有没有那几行字，
 * 于是没人发现页面上一个都没有。
 *
 * ★ 病根：loadShopeeApps() 用 `host.innerHTML = ...`
 *   把整个区块**覆盖**掉 ——
 *   模板里的筛选按钮、能力分组、回调域名与两条提示，
 *   全被删了：
 *     · 筛选按钮没渲染 → 点了没反应，筛选功能是死的；
 *     · 能力分组容器没了 → 「这些应用的数据从哪来」整块不出现；
 *     · 回调域名提示没了 → 点「连接」被平台拦下时，
 *       读者只看到一屏英文 JSON，不知道该去后台改哪个应用；
 *     · 两条提示没了 → 授权没回来、回调没接住，都不再说话。
 *
 * ★ 这条测试盯的是**容器还在不在**，
 *   而不只是源码里有没有那几行字 ——
 *   后者正是上一次没发现问题的原因。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const source = read('web/platform-connections-ui-v1.js');
const styles = read('web/styles.css');

const test = () => {
  // ── 搭表格外壳的那一段，必须把容器都留着 ──────────────────────
  const builderAt = source.indexOf('function ensureAppsShell');
  assert(builderAt > 0, 'there is no shell builder — the section is rebuilt from scratch');
  const shellAt = source.indexOf('host.innerHTML = `', builderAt);
  assert(shellAt > 0, 'the shell builder does not build a shell');
  const shell = source.slice(shellAt, source.indexOf('`;', shellAt));
  for (const id of [
    'platformAppsFilter',
    'platformAppsGroups',
  ]) {
    assert(shell.includes(id),
      `the ${id} container is wiped away — whatever the feature behind it does, it does nothing`);
  }
  // 应用目录 / 回调域名 / 说明已按用户要求从页面移除。
  for (const id of ['platformAppsCallbackDomain', 'platformAppsNote', 'platformRedirectNote']) {
    assert(!shell.includes(id), `the ${id} block should no longer be rendered`);
  }

  // ★ 装载数据的那个函数不能自己重建整个区块 ——
  //   它只该调用搭外壳的那一个。
  const loadAt = source.indexOf('async function loadShopeeApps');
  assert(loadAt > 0, 'loadShopeeApps is gone');
  const loadAtEnd = source.indexOf('\n  async function ', loadAt + 10);
  const loadBody = source.slice(loadAt, loadAtEnd > 0 ? loadAtEnd : loadAt + 6000);
  assert(loadBody.includes('ensureAppsShell(host)'),
    'loadShopeeApps does not go through the shell builder — it rebuilds the section and wipes the containers');
  assert(!/host\.innerHTML = `\s*<div class="apps-head">/.test(loadBody),
    'loadShopeeApps still overwrites the section with a bare table');

  // ── 筛选按钮要真的能点 ────────────────────────────────────────
  assert(source.includes('data-apps-filter="pending"'), 'the filter has no pending button');
  assert(source.includes('data-apps-filter="usable"'), 'the filter has no usable button');
  assert(source.includes('data-apps-filter="platform_unavailable"'), 'the filter has no platform-unavailable button');
  assert(source.includes('data-apps-filter="not_integrated"'), 'the filter has no not-integrated button');
  // ★ 按下按钮之后，筛选的模式要真的写回去 ——
  //   不写回去，点了等于没点。
  assert(source.includes("box.dataset.mode = filterBtn.dataset.appsFilter"),
    'the filter does not remember which mode the reader picked');

  // ── 表格要塞得进窗口，不必横着拖 ─────────────────────────────
  assert(styles.includes('.apps-table td.apps-shop-cell{'), 'the merged shop cell has no style');
  assert(styles.includes('.apps-table td.apps-app{width:auto'), 'the application column is still pinned to a fixed width');
  assert(styles.includes('.apps-table td.apps-note{width:auto'), 'the note column is still pinned to a fixed width');
  assert(styles.includes('.apps-verdict{'), 'the verdict badge has no style');

  console.log('Platform connections containers survive the data load: ok');
};

test();
