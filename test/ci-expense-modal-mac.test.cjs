'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const asset = fs.readFileSync(path.join(root, 'assets/ci-expense-modal-mac.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

assert.match(html, /assets\/ci-expense-modal-mac\.js\?v=/);
assert.match(asset, /global\.viewCICost = viewCICost/);
assert.match(asset, /shared-logistics-fees/);
assert.match(asset, /manual_freight_display_totals/);
assert.match(asset, /manual_freight_pending_fx/);
assert.match(asset, /ci\.cost\.kg_pl_gross_weight/);
assert.match(asset, /batch_totals_display/);
assert.match(asset, /fmtMoney\(value, code\)/);
assert.match(asset, /ci\.cost\.freight_fx_note/);
assert.match(asset, /ci\.cost\.currency_note/);
assert.match(asset, /hasPermission\('ci_edit'\)/);
assert.match(asset, /hasPermission\('payment_create'\)/);
assert.match(asset, /saveCiCostInputs/);
assert.match(asset, /onclick="toggleCiCostFlag\(' \+ jsArg\(id\) \+ ',/,
  'flag handlers must pass the JSON-quoted CI ID without wrapping it in a second quote pair');
assert.match(asset, /global\.t\(key, fallback, arguments\.length > 2 \? arguments\[2\] : undefined\)/,
  'translation helper must forward interpolation arguments for the CI number in the modal title');
const rateInputsStart = asset.indexOf('var skuRows');
const rateInputsEnd = asset.indexOf('ci.cost.summary', rateInputsStart);
assert.ok(rateInputsStart >= 0 && rateInputsEnd > rateInputsStart, 'duty-rate input section must exist');
assert.doesNotMatch(asset.slice(rateInputsStart, rateInputsEnd), /saveCiCostInputs/,
  'save action should not be hidden after the long SKU table');
const footerStart = asset.indexOf('var footer =');
const footerEnd = asset.indexOf('ensureStyles();', footerStart);
assert.ok(footerStart >= 0 && footerEnd > footerStart, 'CI cost modal footer must exist');
const modalFooter = asset.slice(footerStart, footerEnd);
assert.match(modalFooter, /canEdit && !summary\.cost_confirmed/,
  'save action must respect CI edit permission and cost-confirmed lock');
assert.ok(modalFooter.indexOf('saveCiCostInputs') >= 0 &&
  modalFooter.indexOf('saveCiCostInputs') < modalFooter.indexOf('closeModal'),
  'save action must be visible in the fixed modal footer before Close');
assert.match(modalFooter, /saveCiCostInputs\(' \+ jsArg\(id\) \+ '\)/,
  'save handler must receive the JSON-quoted CI ID exactly once');
assert.doesNotMatch(modalFooter, /saveCiCostInputs\(\\\\' \+ jsArg\(id\)/,
  'save handler must not wrap the JSON-quoted CI ID in a second set of quotes');
assert.match(asset, /confirmCiCosts/);
assert.match(asset, /allocateCosts/);
assert.match(asset, /createCustomsDutyPay/);
assert.match(asset, /createInspectionFeePay/);
assert.match(asset, /createWarehousePay/);
const actionInsert = asset.indexOf(`actions ? '<div class="ci-cost-actions">' + actions + '</div>' : ''`);
const bodyStart = asset.indexOf('var body =');
const bodyEnd = asset.indexOf('var footer =', bodyStart);
assert.ok(actionInsert > bodyStart && actionInsert < bodyEnd,
  'CI action buttons must be inserted into the modal body, not merely generated');
assert.match(asset, /if \(canPay && summary\.has_customs_duty && !summary\.cost_confirmed\)/,
  'customs duty payment action must remain gated by payment permission, duty flag, and unconfirmed costs');
assert.match(asset, /text-align:left!important/);
assert.doesNotMatch(asset, /text-right|text-align:right/i);
assert.doesNotMatch(asset, /landing_cost_total/);

const routeStart = server.indexOf("app.get('/api/commercial-invoices/:id/cost-summary'");
const routeEnd = server.indexOf("// 设置CI是否有关税/商检费用", routeStart);
assert.ok(routeStart >= 0 && routeEnd > routeStart, 'CI cost-summary route must exist');
const route = server.slice(routeStart, routeEnd);
assert.match(route, /goods_currency/);
assert.match(route, /customs_duty_currency/);
assert.match(route, /findDutyCountry\(dutyCountryKey\)/);
assert.match(route, /dutyCountryRaw !== dutyCountryKey \? findDutyCountry\(dutyCountryRaw\) : null/);
assert.match(route, /manualFreightDisplayTotals/);
assert.match(route, /settledConversion/);
assert.match(route, /manual_freight_display_totals/);
assert.match(route, /summary\.landing_cost_total\s*=\s*null/);
assert.doesNotMatch(route, /summary\.goods_amount\s*\+\s*summary\.warehouse_arrival_total/);

// Execute the rendered onclick handlers, after HTML attribute entity decoding,
// exactly as the browser would. A source-string-only test missed extra quotes
// around CI IDs, which made every restored action request a nonexistent CI.
const vm = require('node:vm');
const actionNames = ['confirmCiCosts', 'allocateCosts', 'createCustomsDutyPay',
  'createInspectionFeePay', 'createWarehousePay', 'saveCiCostInputs', 'toggleCiCostFlag'];

async function renderAndClick(id, permissions, confirmed) {
  const called = [];
  const requests = [];
  const errors = [];
  let modal;
  const sandbox = {
    document: {
      getElementById: () => null,
      createElement: () => ({}),
      head: { appendChild() {} }
    },
    esc: s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    api: async url => {
      requests.push(url);
      if (url.endsWith('/cost-summary')) return {
        has_customs_duty: 1, has_inspection_fee: 1, cost_confirmed: confirmed ? 1 : 0,
        goods_currency: 'RMB', customs_duty_currency: 'IDR', import_duty_total: 31905229,
        ci_items: [], cost_items: []
      };
      if (url.endsWith('/shared-logistics-fees')) return {};
      return { id, ci_no: 'NHT261125A', currency: 'RMB' };
    },
    hasPermission: permission => permissions.includes(permission),
    openModal: (title, body, footer) => { modal = { title, body, footer }; },
    showToast: error => errors.push(error),
    closeModal: () => {}
  };
  for (const name of actionNames) sandbox[name] = (...args) => called.push([name, ...args]);
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(asset, sandbox);
  await sandbox.viewCICost(id);
  assert.deepEqual(errors, [], 'modal must render without errors');
  assert.ok(modal, 'modal must be rendered');
  assert.ok(requests.includes('/api/commercial-invoices/' + encodeURIComponent(id)));
  const entities = { '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&#39;': "'" };
  const handlers = (modal.body + modal.footer).matchAll(/onclick="([^"]*)"/g);
  for (const match of handlers) {
    const handler = match[1].replace(/&(?:quot|amp|lt|gt|#39);/g, entity => entities[entity]);
    vm.runInContext(handler, sandbox);
  }
  return called;
}

async function testRenderedActions() {
  // A real-format CI ID and an escaping stress case must both round-trip intact.
  for (const id of ['ci_1796119309216_0w1lkg', 'ci_test_"\x27&<>']) {
    const called = await renderAndClick(id, ['ci_edit', 'payment_create'], false);
    for (const name of actionNames) {
      const matches = called.filter(call => call[0] === name);
      assert.equal(matches.length, name === 'toggleCiCostFlag' ? 2 : 1, name + ' must render and execute');
      for (const call of matches) assert.equal(call[1], id, name + ' must receive the exact CI ID');
    }
    assert.deepEqual(called.filter(call => call[0] === 'toggleCiCostFlag'), [
      ['toggleCiCostFlag', id, 0, null], ['toggleCiCostFlag', id, null, 0]
    ]);
  }
  const readonly = await renderAndClick('ci_readonly', [], false);
  assert.deepEqual(readonly, [], 'read-only roles must not receive mutation actions');
  const editOnly = await renderAndClick('ci_edit_only', ['ci_edit'], false);
  assert.ok(editOnly.some(call => call[0] === 'saveCiCostInputs'));
  assert.ok(!editOnly.some(call => call[0].startsWith('create')), 'payment permission must remain required');
  const locked = await renderAndClick('ci_locked', ['ci_edit', 'payment_create'], true);
  assert.deepEqual(locked, [['allocateCosts', 'ci_locked']], 'confirmed CI must retain its existing lock rules');
}

testRenderedActions().then(() => {
  console.log('CI expense modal Mac layout, currency and rendered click handlers: PASS');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
