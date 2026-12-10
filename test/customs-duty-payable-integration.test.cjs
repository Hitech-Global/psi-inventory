'use strict';

process.env.DB_DRIVER = 'sqlite';
process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const db = require('../db');
const { run, query, queryOne, getDB } = db;

db.initDatabase();
const { app } = require('../server');

const AUTH_TOKEN = 'customs-duty-ledger-' + crypto.randomBytes(8).toString('hex');
const tokenHash = crypto.createHash('sha256').update(AUTH_TOKEN).digest('hex');

run("INSERT OR REPLACE INTO roles (id, name, permissions) VALUES ('role_customs_test', 'Customs test', '[\\"payment_create\\",\\"payment_view\\"]')");
run("INSERT OR REPLACE INTO users (id, username, name, role_id, status) VALUES ('user_customs_test', 'customs-test', 'Customs Test', 'role_customs_test', 'active')");
run("INSERT OR REPLACE INTO sessions (id, token_hash, user_id, created_at, expires_at) VALUES ('session_customs_test', ?, 'user_customs_test', datetime('now'), '2099-12-31 23:59:59')", [tokenHash]);

function resetData() {
  const d = getDB();
  d.exec(`
    DELETE FROM payment_allocations;
    DELETE FROM payment_transactions;
    DELETE FROM payment_settlement_logs;
    DELETE FROM payment_request_items;
    DELETE FROM payment_requests;
    DELETE FROM ci_cost_items;
    DELETE FROM payable_items;
    DELETE FROM commercial_invoices;
  `);
}

function seedCi(id, ciNo) {
  run(`
    INSERT INTO commercial_invoices
      (id, ci_no, ci_date, brand, country, currency, has_customs_duty, import_duty_total, cost_confirmed)
    VALUES (?, ?, '2026-12-01', 'Netac', '印度尼西亚', 'RMB', 1, 0, 0)
  `, [id, ciNo]);
}

async function request(method, path, body) {
  const server = app.listen(0);
  try {
    const port = server.address().port;
    const response = await fetch('http://127.0.0.1:' + port + path, {
      method,
      headers: {
        'Cookie': 'session_token=' + AUTH_TOKEN,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

const customsBody = (ciId, overrides) => ({
  ci_id: ciId,
  payee_name: '海关',
  payable_amount: 125.5,
  currency: 'IDR',
  remark: 'CI Import Duty',
  has_deduction: 0,
  deduction_amount: 0,
  ...(overrides || {})
});

test('customs duty payment creates and reserves a payable item visible in the payable ledger', async () => {
  resetData();
  seedCi('ci-duty-1', 'NHT-TEST-DUTY-1');

  const created = await request('POST', '/api/payment-requests/customs-duty', customsBody('ci-duty-1'));
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.ok(created.body.id, 'payment request id should be returned');
  assert.ok(created.body.payable_item_id, 'payable item id should be returned');
  assert.ok(created.body.fee_no, 'payable fee number should be returned');

  const pr = queryOne('SELECT * FROM payment_requests WHERE id = ?', [created.body.id]);
  const payable = queryOne('SELECT * FROM payable_items WHERE id = ?', [created.body.payable_item_id]);
  const pri = queryOne('SELECT * FROM payment_request_items WHERE payment_request_id = ?', [created.body.id]);
  const cost = queryOne('SELECT * FROM ci_cost_items WHERE ci_id = ?', ['ci-duty-1']);
  const ci = queryOne('SELECT * FROM commercial_invoices WHERE id = ?', ['ci-duty-1']);

  assert.equal(pr.payment_category, 'customs_duty');
  assert.equal(pr.payment_subcategory, 'duty');
  assert.equal(pr.related_ci_no, 'NHT-TEST-DUTY-1');
  assert.equal(payable.source_type, 'ci');
  assert.equal(payable.source_id, 'ci-duty-1');
  assert.equal(payable.source_no, 'NHT-TEST-DUTY-1');
  assert.equal(payable.fee_type, 'duty');
  assert.equal(payable.category_code, 'customs_duty');
  assert.equal(payable.subcategory_code, 'duty');
  assert.equal(payable.payee_key, 'customs:海关');
  assert.equal(payable.currency, 'IDR');
  assert.equal(Number(payable.payable_amount_minor), 12550);
  assert.equal(payable.lifecycle_status, 'reserved');
  assert.equal(pri.payable_item_id, payable.id);
  assert.equal(Number(pri.requested_amount_minor), 12550);
  assert.equal(cost.payment_request_id, pr.id);
  assert.equal(cost.payable_item_id, payable.id);
  assert.equal(Number(cost.payable_amount), 125.5);
  assert.equal(cost.currency, 'IDR');
  assert.equal(Number(ci.import_duty_total), 125.5);

  const list = await request('GET', '/api/payable-items');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const row = (list.body.items || []).find(item => item.id === payable.id);
  assert.ok(row, 'new customs duty must be visible in the financial payable list');
  assert.equal(row.source_no, 'NHT-TEST-DUTY-1');
  assert.equal(row.fee_type, 'duty');

  const duplicate = await request('POST', '/api/payment-requests/customs-duty', customsBody('ci-duty-1'));
  assert.equal(duplicate.status, 409, 'the same CI duty must not create a second payable or payment request');
  assert.equal(query('SELECT id FROM payable_items WHERE source_type = ? AND source_id = ? AND fee_type = ?', ['ci', 'ci-duty-1', 'duty']).rows.length, 1);
});

test('customs duty payment reuses a logistics-generated duty payable item instead of duplicating it', async () => {
  resetData();
  seedCi('ci-duty-2', 'NHT-TEST-DUTY-2');

  run(`
    INSERT INTO payable_items
      (id, fee_no, source_type, source_id, source_no, source_ci_id, fee_type,
       category_code, subcategory_code, payee_type, payee_key, payee_name_snapshot,
       payer_entity_key, payer_name_snapshot, currency, payable_amount_minor,
       is_active, lifecycle_status)
    VALUES
      ('payitem-log-duty-2', 'PAY-ITEM-LOG-DUTY-2', 'logistics', 'log-2', 'LOG-2', 'ci-duty-2', 'duty',
       'customs_duty', 'duty', 'customs', 'customs:Uniair', 'Uniair',
       'self', '', 'IDR', 12550, 1, 'active')
  `);
  run(`
    INSERT INTO ci_cost_items
      (id, ci_id, ci_no, cost_category, cost_subcategory, payable_amount,
       paid_amount, include_in_landing_cost, payee_name, currency, remark,
       logistics_batch_id, payable_item_id)
    VALUES
      ('cci-log-duty-2', 'ci-duty-2', 'NHT-TEST-DUTY-2', 'customs_duty', 'duty', 125.5,
       0, 1, 'Uniair', 'IDR', 'Logistics duty', 'log-2', 'payitem-log-duty-2')
  `);

  const created = await request(
    'POST',
    '/api/payment-requests/customs-duty',
    customsBody('ci-duty-2', { payee_name: 'Uniair', remark: 'Logistics duty' })
  );
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.payable_item_id, 'payitem-log-duty-2');

  const payableRows = query(
    'SELECT * FROM payable_items WHERE source_ci_id = ? AND fee_type = ?',
    ['ci-duty-2', 'duty']
  ).rows;
  assert.equal(payableRows.length, 1, 'existing logistics duty payable must be reused');
  assert.equal(payableRows[0].id, 'payitem-log-duty-2');
  assert.equal(payableRows[0].lifecycle_status, 'reserved');

  const pri = queryOne('SELECT * FROM payment_request_items WHERE payment_request_id = ?', [created.body.id]);
  const cost = queryOne('SELECT * FROM ci_cost_items WHERE id = ?', ['cci-log-duty-2']);
  assert.equal(pri.payable_item_id, 'payitem-log-duty-2');
  assert.equal(cost.payment_request_id, created.body.id);
  assert.equal(cost.payable_item_id, 'payitem-log-duty-2');
});
