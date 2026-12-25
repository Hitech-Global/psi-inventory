'use strict';

/**
 * 授权与店铺管理台：一眼看清「哪家店还差什么」。
 *
 * 新架构把旧的「店铺标题行 + 应用子行」收敛为一店一行 + 应用徽章矩阵：
 *  · 应用数与连接项数分开统计，不把 70 项连接说成 70 个应用；
 *  · 能力说明长文本全部收进 hover tooltip，不在表里堆砌；
 *  · 店铺进度、告警分级、快捷筛选计数都直接可见；
 *  · 旧版嵌套子行、已删的高级信息与重复刷新按钮不得回来。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const source = read('web/platform-connections-ui-v1.js');
const styles = read('web/styles.css');

const test = () => {
  // ── 应用数与连接项数分开写 ──────────────────────────────────
  assert(source.includes('SHOPEE_CONNECTIONS.length} 个应用'),
    'the summary must say how many applications there are');
  assert(source.includes('待处理 ${stats.pendingItems} 项'),
    'and it must say how many connection items are pending');
  assert(!source.includes('`${allRows.length} 个应用`'),
    'the row count must not be called "applications" again');
  assert(source.includes('unusableEntries'),
    'the summary must count platform-unavailable applications, not rows');

  // ── 能力说明只在 hover tooltip，不在单元格里堆长文 ──────────
  assert(source.includes('title="${esc(item.tooltip)}"'),
    'each badge must carry its capability/status explanation on hover');
  assert(source.includes('title="${esc(item.conn.category)}"'),
    'the capability detail must stay on hover');
  assert(source.includes('function renderApplicationCatalogue('),
    'there must still be a place where each application is written once');
  assert(!source.includes('id="platformAppsCatalogue"'),
    'the application catalogue container has been removed from the page');

  // ── 筛选计数 ────────────────────────────────────────────────
  assert(source.includes('function renderFilterCounts('),
    'the filter buttons must say how many rows they show');
  assert(source.includes('class="apps-filter-count"'),
    'and there must be a place in the button to put it');
  assert(styles.includes('.apps-filter-count{'),
    'the count must be styled');
  assert(source.includes('data-auth-kpi='),
    'the KPI cards must be clickable filters');
  assert(source.includes('data-auth-quick='),
    'the quick filter chips must be present');

  // ── 每家店一眼看出连上几个、缺哪些 ──────────────────────────
  assert(source.includes('auth-summary'),
    'each shop must say how many of its applications are connected');
  assert(source.includes('缺失：${esc(row.missing.map(a => a.name).join'),
    'and it must name what is missing');
  assert(styles.includes('.auth-summary{'),
    'the progress badge must be styled');
  assert(styles.includes('.auth-badge-row{'),
    'the badge matrix must be styled');
  assert(styles.includes('.auth-badge.is-disabled{'),
    'the platform-limited badge must be visibly greyed out');
  assert(styles.includes('.auth-countdown{'),
    'the 30-minute authorization countdown must be styled');

  // ── 一店一行，无嵌套子行 ────────────────────────────────────
  assert(source.includes('class="auth-shop-row'),
    'there must be exactly one row per shop');
  assert(!source.includes('class="apps-conn-row'),
    'the old nested application sub-rows must not come back');
  assert(!source.includes('class="apps-shop-head-row"'),
    'the old shop heading rows must not come back');
  assert(!source.includes('<details class="apps shop-by-shop"'),
    'the shop-by-shop authorisations block must be removed');
  assert(source.includes('<details class="apps shop-add"'),
    'adding a shop must stay folded away in the toolbar');

  // ── 窗口里不该有两个「刷新状态」 ─────────────────────────────
  assert(!source.includes('id="platformShopeeRefresh"'),
    'the platform card must not have a second refresh button');

  // ── 内部代号不该给读者看 ────────────────────────────────────
  assert(!source.includes("'ADS / STORE_OPS / ERP / BRAND_PORTAL'"),
    'the internal role codes must not be shown to the reader');

  console.log('Platform connections scannable tests: ok');
};

test();
