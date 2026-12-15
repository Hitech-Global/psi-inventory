'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'web', 'shop-health-ui-v1.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web', 'styles.css'), 'utf8');

function run() {
  // This is a visual-only pass. Nothing here may change the figures, the
  // standards or the way a shop is judged — only how they are shown.
  assert.ok(ui.includes('function progressBar('), 'figure-vs-standard bars are rendered');
  assert.ok(ui.includes('Math.round(value / line * 100)'), 'the bar length comes from figure over standard');
  assert.ok(ui.includes('Math.max(0, Math.min(100'), 'the bar length is clamped to 0..100');
  assert.ok(ui.includes('${progressBar(measure)}'), 'the bar is attached to each figure');

  // KPI cards: four main ones in a row, connection state as a separate strip.
  assert.ok(ui.includes('health-kpi-main'), 'main KPI cards have their own row');
  assert.ok(ui.includes('health-kpi-links'), 'connection state has its own strip');
  assert.ok(ui.includes('class="health-kpi-bar"'), 'KPI cards carry a share bar');
  assert.ok(ui.includes('card.value / total * 100'), 'the share bar is computed from the total');

  // Status dots and shop avatars turn reading into scanning.
  assert.ok(ui.includes('health-pill-dot'), 'status pills carry a semantic dot');
  assert.ok(ui.includes('health-shop-avatar'), 'shops carry an initial avatar');
  assert.ok(ui.includes('health-shop-id">${escapeHtml(country)}'), 'the shop id line carries the country');

  // None of the data contract from earlier passes may be broken.
  assert.ok(ui.includes('colspan="${measures.length + 7}"'), 'the empty row still spans every column');
  assert.ok(ui.includes('formatValue(measure.target, measure.kind)'), 'the standard is still written like the figure');
  assert.ok(ui.includes('label: \'店铺总数\''), 'the summary still counts the shops');
  assert.ok(ui.includes('<td class="health-country">'), 'the country column is still first');
  assert.ok(ui.includes('<th scope="row">'), 'the shop name is still a row header');

  // Styles: every visual token introduced must be defined, or the markup
  // renders plain and the whole pass is for nothing.
  for (const token of [
    '.health-kpi-main', '.health-kpi-links', '.health-kpi-bar',
    '.health-pill-dot', '.health-progress.met>i', '.health-progress.breached>i',
    '.health-shop-avatar', 'inset 3px 0 0 #f04438', '.health-all-btn',
  ]) {
    assert.ok(css.includes(token), `styles must define ${token}`);
  }
  // The old five-column grid must be overridden, otherwise the seventh card
  // still dangles on a half-empty second row.
  assert.ok(css.includes('.kpi-grid.health-summary{display:flex'), 'the five-column KPI grid is overridden');

  console.log('shop-health-visual-polish: ok');
}

if (require.main === module) run();
module.exports = run;
