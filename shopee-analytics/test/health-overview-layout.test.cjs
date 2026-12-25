'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'web', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web', 'styles.css'), 'utf8');

function run() {
  // The overview strip (KPI cards + connection chips) lives inside the health
  // panel, between the panel head and the notices/table. Before this pass it
  // floated above the panel and pushed the table down while half the row sat
  // empty on the right.
  const viewStart = html.indexOf('id="view-health"');
  assert.ok(viewStart >= 0, 'the health view exists');
  const nextView = html.indexOf('id="view-tiktok"', viewStart);
  const view = html.slice(viewStart, nextView > viewStart ? nextView : undefined);

  assert.equal((view.match(/id="healthSummary"/g) || []).length, 1, 'there is exactly one overview host');
  const panelAt = view.indexOf('id="healthPanel"');
  const summaryAt = view.indexOf('id="healthSummary"');
  const noticeAt = view.indexOf('id="healthNotice"');
  const tableAt = view.indexOf('health-table-wrap');
  assert.ok(panelAt >= 0 && summaryAt >= 0 && noticeAt >= 0 && tableAt >= 0, 'all health blocks exist');
  assert.ok(summaryAt > panelAt, 'the overview is inside the health panel');
  assert.ok(summaryAt > view.indexOf('class="panel-head"'), 'the overview sits below the panel head');
  assert.ok(summaryAt < noticeAt, 'the overview comes before the notices');
  assert.ok(noticeAt < tableAt, 'the notices stay above the table');

  // Styles that make the strip compact and use the right-hand space.
  assert.ok(css.includes('#healthPanel #healthSummary{'), 'the in-panel overview has its own layout rule');
  const overviewRule = css.slice(css.indexOf('#healthPanel #healthSummary{'));
  assert.ok(overviewRule.includes('flex-direction:row'), 'cards and chips share one row');
  assert.ok(overviewRule.includes('flex-wrap:wrap'), 'the row wraps on narrow screens');
  assert.ok(overviewRule.includes('margin-left:auto'), 'connection chips are pushed to the right');
  assert.ok(
    css.includes('#healthPanel #healthSummary .health-kpi-links{'),
    'the connection chips are aligned to the right side'
  );
  assert.ok(
    css.includes('#healthPanel .panel-head > div:first-child{'),
    'the section title and its note share one line'
  );
  assert.ok(
    css.includes('#healthPanel #healthSummary .health-kpi .kpi-value{font-size:22px}'),
    'the KPI figures are compact inside the panel'
  );

  // Everything that was in the highlighted block is still on the page.
  assert.ok(html.includes('数据概览｜店铺健康监控大盘'), 'the section title is still shown');
  assert.ok(html.includes('按 Shopee 平台自定的达标线判定'), 'the section note is still shown');
  assert.ok(css.includes('#view-health .panel-head p{'), 'the quieted section note rule is kept');
  assert.ok(css.includes('#healthNotice .health-source-note{'), 'the quieted source note rule is kept');

  console.log('health-overview-layout: ok');
}

if (require.main === module) {
  run();
}

module.exports = { run };
