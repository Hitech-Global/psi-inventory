'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { patchAppPerfSource, patchIndexSource, patchServerSource } = require('../scripts/ci-edit-before-pl-hotfix.cjs');
const repoRoot = path.resolve(__dirname, '..');

const perf = patchAppPerfSource('/* perf */');
assert.equal(patchAppPerfSource(perf), perf, 'perf patch idempotent');
assert.match(perf, /CI-EDIT-BEFORE-PL-UI-V1/);
assert.match(perf, /\(ci\.packing_lists\|\|\[\]\)\.length>0/);
assert.match(perf, /api\('\/api\/commercial-invoices\/'\+id,'PUT',payload\)/);
assert.match(perf, /var ci=\(ctx && String\(ctx\.ciId\)===String\(id\) && ctx\.ci\)/, 'cached CI must be preferred for instant editor');
assert.match(perf, /id="eci-clearance-type"/, 'CI editor must expose clearance type');
assert.match(perf, /clearance_type:clearanceType/, 'CI editor must save clearance type');
new Function(perf);

const html = '<html><head><style>.x{}</style></head><body></body></html>';
const html1 = patchIndexSource(html);
assert.equal(patchIndexSource(html1), html1, 'css patch idempotent');
assert.match(html1, /CI-EDIT-BEFORE-PL-MAC-V1/);
assert.match(html1, /has\(#eci-ci-no\)/);

const serverSource = fs.readFileSync(path.join(repoRoot, 'server.js'), 'utf8');
const patchedServer = patchServerSource(serverSource);
assert.equal(patchServerSource(patchedServer), patchedServer, 'server patch idempotent');
assert.match(patchedServer, /CI-EDIT-PL-CI-NO-ONLY-V1/);
assert.match(patchedServer, /COALESCE\(related_ci_id, ''\) = '' AND related_ci_no = \?/, 'CI detail must include legacy PLs linked by CI number');

const editStart = patchedServer.indexOf("app.put('/api/commercial-invoices/:id'");
const editEnd = patchedServer.indexOf('// CI-SHIP-DATE-01', editStart);
assert.ok(editStart >= 0 && editEnd > editStart, 'CI edit route must exist');
const editRoute = patchedServer.slice(editStart, editEnd);
const lockedStart = editRoute.indexOf('if (generatedPl) {');
const lockedEnd = editRoute.indexOf('const fields', lockedStart);
assert.ok(lockedStart >= 0 && lockedEnd > lockedStart, 'generated-PL lock branch must exist');
const lockedBranch = editRoute.slice(lockedStart, lockedEnd);
assert.match(lockedBranch, /requestedKeys\.length !== 1 \|\| !\['ci_no', 'clearance_type'\]\.includes\(requestedKeys\[0\]\)/, 'generated PL must allow only a standalone CI-number or clearance-type edit');
assert.match(lockedBranch, /UPDATE packing_lists SET related_ci_no = \?/, 'rename must sync PL header CI number');
assert.match(lockedBranch, /UPDATE packing_list_items SET ci_no = \?/, 'rename must sync PL item CI number');
assert.match(lockedBranch, /UPDATE logistics_batches SET related_ci_no = \?/, 'rename must sync logistics batch CI number');
assert.match(lockedBranch, /UPDATE commercial_invoice_items SET ci_no = \?/, 'rename must sync CI item reference');
assert.doesNotMatch(lockedBranch, /UPDATE (?:wac_history|inbound_records|payment_requests|payable_items)/i, 'rename must preserve WAC, inbound and payment records');

const assetSource = fs.readFileSync(path.join(repoRoot, 'assets/ci-edit-save-handler-fix.js'), 'utf8');
assert.match(assetSource, /editCIWithPostPlNumberOnly/, 'post-PL editor override must load after app.js');
assert.match(assetSource, /tr\('ci\.edit\.title','Edit CI Number'\)/, 'post-PL editor title must use the localized CI-number label');
assert.match(assetSource, /tr\('ci\.edit\.ci_no','CI No\.'\)/, 'post-PL editor must use a localized CI-number-only field');
assert.match(assetSource, /api\('\/api\/commercial-invoices\/' \+ id, 'PUT', \{ ci_no: ciNo\.trim\(\) \}\)/, 'post-PL save must send only ci_no');
new Function(assetSource);

const indexSource = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
assert.ok(indexSource.indexOf('<script src="app.js"></script>') < indexSource.indexOf('assets/ci-edit-save-handler-fix.js?v=20261211-1'), 'number-only editor override must load after app.js');
new Function(patchedServer);

function makeHarness(options) {
  options = options || {};
  const ciRow = { id: 'ci-test', ci_no: 'OLD-CI', trade_mode: 'international', ci_status: 'ci_pl_uploaded', clearance_type: '' };
  const writes = [];
  let handler = null;
  const app = { put: (route, middleware, fn) => { if (route === '/api/commercial-invoices/:id') handler = fn; } };
  const queryOne = (sql) => {
    if (sql.includes('FROM commercial_invoices WHERE id = ?')) return { ...ciRow };
    if (sql.includes('FROM packing_lists WHERE related_ci_id = ?')) return options.hasPl === false ? null : { id: 'pl-test', pl_no: 'PL-TEST' };
    if (sql.includes('SELECT id FROM commercial_invoices WHERE ci_no = ?')) return options.duplicate ? { id: 'ci-other' } : null;
    return null;
  };
  const run = (sql, params) => {
    writes.push({ sql, params });
    if (sql.startsWith('UPDATE commercial_invoices SET ci_no')) ciRow.ci_no = params[0];
    if (sql.startsWith('UPDATE commercial_invoices SET clearance_type')) ciRow.clearance_type = params[0];
  };
  new Function(
    'app', 'requireApiPermission', 'asyncHandler', 'queryOne', 'run', 'transaction',
    'historicalCIDate', 'refreshForecastAfterProcurementMutationBestEffort', 'console',
    editRoute
  )(app, () => () => {}, fn => fn, queryOne, run, fn => fn(), () => {}, () => {}, { error: () => {} });
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return body; }
  };
  return { handler, ciRow, writes, res };
}

(async function runRouteTests() {
  const valid = makeHarness();
  await valid.handler({ params: { id: 'ci-test' }, body: { ci_no: 'NEW-CI' } }, valid.res);
  assert.equal(valid.res.statusCode, 200);
  assert.equal(valid.ciRow.ci_no, 'NEW-CI');
  assert.equal(valid.writes.length, 5);
  assert.ok(valid.writes.some(x => /UPDATE packing_lists/.test(x.sql)));
  assert.ok(valid.writes.some(x => /UPDATE packing_list_items/.test(x.sql)));
  assert.ok(valid.writes.some(x => /UPDATE logistics_batches/.test(x.sql)));
  assert.doesNotMatch(valid.writes.map(x => x.sql).join('\n'), /wac_history|inbound_records|payment_requests|payable_items/i);

  const clearance = makeHarness();
  await clearance.handler({ params: { id: 'ci-test' }, body: { clearance_type: 'formal' } }, clearance.res);
  assert.equal(clearance.res.statusCode, 200, 'generated PL must retain the existing clearance-only edit');
  assert.equal(clearance.ciRow.clearance_type, 'formal');
  assert.equal(clearance.writes.length, 1);
  assert.match(clearance.writes[0].sql, /clearance_type = \\?/);

  const mixed = makeHarness();
  await mixed.handler({ params: { id: 'ci-test' }, body: { ci_no: 'NEW-CI', clearance_type: 'formal' } }, mixed.res);
  assert.equal(mixed.res.statusCode, 409, 'CI number and clearance type cannot be changed together after PL generation');
  assert.equal(mixed.writes.length, 0);

  const blocked = makeHarness();
  await blocked.handler({ params: { id: 'ci-test' }, body: { ci_no: 'NEW-CI', remark: 'blocked' } }, blocked.res);
  assert.equal(blocked.res.statusCode, 409);
  assert.equal(blocked.writes.length, 0);

  const duplicate = makeHarness({ duplicate: true });
  await duplicate.handler({ params: { id: 'ci-test' }, body: { ci_no: 'TAKEN' } }, duplicate.res);
  assert.equal(duplicate.res.statusCode, 409);
  assert.equal(duplicate.writes.length, 0);

  const blank = makeHarness();
  await blank.handler({ params: { id: 'ci-test' }, body: { ci_no: '  ' } }, blank.res);
  assert.equal(blank.res.statusCode, 400);
  assert.equal(blank.writes.length, 0);

  console.log('ci-edit-before-pl + post-PL CI-number-only: PASS');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});