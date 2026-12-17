'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '../assets/ci-inbound-export.js'), 'utf8');
const records = [
  { id: 'my-1', ci_no: 'HIT20261124-2A', country: 'Malaysia', target_warehouse: '至速仓', ci_status: 'shipped' },
  { id: 'id-2', ci_no: 'NHT261125A', country: 'Indonesia', target_warehouse: 'Bekasi Warehouse', ci_status: 'shipped' },
  { id: 'th-3', ci_no: 'HIT20261124-1A', country: 'Thailand', target_warehouse: '至速仓', ci_status: 'shipped' },
  { id: 'void-4', country: 'Thailand', target_warehouse: '至速仓', ci_status: 'cancelled' }
];
function row(id, { detail = false, historic = false, stale = [] } = {}) {
  const classes = detail ? ['ci-list-logi-row'] : ['clickable-detail-row'];
  const buttons = [...stale];
  const cell = {
    querySelectorAll(selector) {
      if (selector === '[data-ci-inbound-export]') return buttons.map(value => ({
        remove() { buttons.splice(buttons.indexOf(value), 1); }
      }));
      return [];
    },
    querySelector() { return null; },
    insertAdjacentHTML(_where, markup) {
      const match = markup.match(/data-ci-inbound-export="([^"]+)"/);
      assert.ok(match, 'button must have exact CI ID');
      buttons.push(match[1]);
    }
  };
  return {
    buttons,
    classList: { contains: name => classes.includes(name) },
    getAttribute: name => name === 'onclick' && !detail
      ? "rowClickView(event,'" + (historic ? 'viewHistoricalCI' : 'viewCI') + "','" + id + "')" : null,
    querySelector: () => detail ? null : cell
  };
}
let rows;
let click;
let requests = [];
let alerts = [];
let response = { ci: { id: 'wrong' }, items: [] };
const window = {
  document: {
    getElementById: () => ({}),
    createElement: name => {
      assert.equal(name, 'div', 'mismatched response must not start workbook or download');
      return { innerHTML: '', querySelectorAll: selector => selector === 'tbody tr.clickable-detail-row'
        ? rows.filter(r => r.classList.contains('clickable-detail-row')) : rows };
    },
    addEventListener: (name, fn) => { if (name === 'click') click = fn; }
  },
  renderOperationalCITable: () => '<table><tbody></tbody></table>',
  alert: msg => alerts.push(msg),
  api: async url => { requests.push(url); return response; }
};
vm.runInNewContext(code, { window });
function verify(order, data, expected) {
  rows = order;
  window.renderOperationalCITable(data);
  assert.deepEqual(rows.map(r => r.buttons), expected);
}
async function main() {
  const my = row('my-1'), indonesia = row('id-2', { stale: ['th-3'] }), th = row('th-3'), cancelled = row('void-4');
  verify([my, row('', { detail: true }), indonesia, row('', { detail: true }), th, row('', { detail: true }), cancelled],
    records, [['my-1'], [], [], [], ['th-3'], [], []]);
  // Rendering again must not duplicate buttons; physical ordering is independent of data ordering.
  verify([th, row('', { detail: true }), my, indonesia, cancelled], records, [['th-3'], [], ['my-1'], [], []]);
  verify([my, th, row('th-3', { historic: true })], [records[2]], [[], ['th-3'], []]);
  verify([th], [records[2], records[2]], [[]]);
  verify([th], [records[2]], [['th-3']]);
  function button(id, parent) {
    return { dataset: {}, textContent: 'Export', disabled: false,
      setAttribute() {}, removeAttribute() {},
      closest(selector) { return selector === 'tr' ? parent : this; },
      getAttribute: () => id
    };
  }
  let b = button('th-3', indonesia);
  click({ target: b, preventDefault() {}, stopPropagation() {} });
  assert.equal(requests.length, 0);
  assert.equal(alerts.length, 1);
  b = button('th-3', th);
  click({ target: b, preventDefault() {}, stopPropagation() {} });
  assert.equal(b.disabled, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, ['/api/commercial-invoices/th-3/inbound-export-data']);
  assert.equal(alerts.length, 2);
  assert.equal(b.disabled, false);
  assert.equal(b.textContent, 'Export');
  assert.equal(b.dataset.exporting, '0');
  console.log('ci-inbound-export binding tests passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
