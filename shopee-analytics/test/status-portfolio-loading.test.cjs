'use strict';

/**
 * The data status page says what happened, and it does not wait for a date.
 *
 * The table was left saying "reading the shop status" and never said
 * anything else. Two things could cause that and neither was handled:
 * the page-wide date check returned before the status table was ever
 * asked for — and the status table asks how things are now, not about a
 * period — and the two calls that read the table had nothing to catch a
 * failure, so an error left the panel blank with no explanation.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');

const test = () => {
  // ── 状态表不受日期限制 ────────────────────────────────────────
  // ★ 产品管理页看的是商品档案的**当前状态**，也一样不受日期限制。
  assert(
    app.includes("!['status', 'products'].includes(state.view) && (!$('#startDate').value"),
    'the status table is still held back by the date check',
  );

  // ── 读状态表的那一句要说清楚失败是什么 ────────────────────────
  assert(
    app.includes('读取店铺状态失败'),
    'a failure reading the status is not reported anywhere',
  );

  // ── 两个读法都要有兜底 ────────────────────────────────────────
  const portfolio = app.slice(
    app.indexOf('async function loadStatusPortfolio'),
    app.indexOf('async function loadStatusPortfolio') + 1200,
  );
  assert(portfolio.includes('catch (error)'), 'reading the status table has no catch');

  const system = app.slice(
    app.indexOf('async function loadSystemStatus'),
    app.indexOf('async function loadSystemStatus') + 1400,
  );
  assert(system.includes('catch (error)'), 'reading the single shop status has no catch');

  // ── 外层也要有 status 的分支 ──────────────────────────────────
  const view = app.slice(
    app.indexOf('async function loadCurrentView'),
    app.indexOf('async function loadCurrentView') + 4000,
  );
  assert(view.includes("state.view === 'status'"), 'the outer handler does not know the status page');

  console.log('Status portfolio loading tests: ok');
};

test();
