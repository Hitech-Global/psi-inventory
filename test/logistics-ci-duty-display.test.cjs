'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveLogisticsDutyDisplay } = require('../logistics-ci-duty-display');

test('shows the sole unscoped CI duty on its only linked logistics batch', () => {
  const result = resolveLogisticsDutyDisplay(
    { id: 'log-1', customs_duty: 0, freight_currency: 'IDR' },
    1,
    [{ logistics_batch_id: '', payable_amount: 31905229, currency: 'IDR' }]
  );
  assert.equal(result.wac_display_customs_duty, 31905229);
  assert.equal(result.wac_display_customs_duty_currency, 'IDR');
  assert.equal(result.wac_customs_duty_source, 'ci_single_batch');
  assert.equal(result.wac_unallocated_ci_customs_duty, 0);
});

test('does not duplicate a CI-level duty across multiple logistics batches', () => {
  const result = resolveLogisticsDutyDisplay(
    { id: 'log-1', customs_duty: 0, freight_currency: 'IDR' },
    2,
    [{ logistics_batch_id: '', payable_amount: 31905229, currency: 'IDR' }]
  );
  assert.equal(result.wac_display_customs_duty, 0);
  assert.equal(result.wac_customs_duty_source, 'ci_unallocated');
  assert.equal(result.wac_unallocated_ci_customs_duty, 31905229);
});

test('uses an explicitly batch-scoped CI duty even when the CI has multiple batches', () => {
  const result = resolveLogisticsDutyDisplay(
    { id: 'log-2', customs_duty: 0, freight_currency: 'IDR' },
    2,
    [{ logistics_batch_id: 'log-2', payable_amount: 1200, currency: 'IDR' }]
  );
  assert.equal(result.wac_display_customs_duty, 1200);
  assert.equal(result.wac_customs_duty_source, 'batch_ci_cost');
});

test('keeps legacy batch duty display separate from CI-level duty', () => {
  const result = resolveLogisticsDutyDisplay(
    { id: 'log-1', customs_duty: 500, freight_currency: 'IDR' },
    1,
    [{ logistics_batch_id: '', payable_amount: 31905229, currency: 'IDR' }]
  );
  assert.equal(result.wac_display_customs_duty, 500);
  assert.equal(result.wac_customs_duty_source, 'legacy_batch');
});

test('does not guess when the CI duty cost is ambiguous', () => {
  const result = resolveLogisticsDutyDisplay(
    { id: 'log-1', customs_duty: 0, freight_currency: 'IDR' },
    1,
    [
      { logistics_batch_id: '', payable_amount: 100, currency: 'IDR' },
      { logistics_batch_id: '', payable_amount: 200, currency: 'IDR' }
    ]
  );
  assert.equal(result.wac_display_customs_duty, 0);
  assert.equal(result.wac_customs_duty_source, 'ci_unallocated');
  assert.equal(result.wac_unallocated_ci_customs_duty, 300);
});
