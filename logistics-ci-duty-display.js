'use strict';

// Resolve the duty amount shown in a logistics/WAC detail without mutating the
// legacy logistics_batches.customs_duty field. CI Import Duty is the canonical
// source when a CI has exactly one related logistics batch.
function resolveLogisticsDutyDisplay(batch, relatedBatchCount, ciDutyRows) {
  const freightCurrency = String((batch && batch.freight_currency) || '').trim().toUpperCase();
  const legacyAmount = Number(batch && batch.customs_duty) || 0;
  if (legacyAmount > 0) {
    return {
      wac_display_customs_duty: legacyAmount,
      wac_display_customs_duty_currency: freightCurrency,
      wac_customs_duty_source: 'legacy_batch',
      wac_unallocated_ci_customs_duty: 0,
      wac_unallocated_ci_customs_duty_currency: ''
    };
  }

  const rows = (Array.isArray(ciDutyRows) ? ciDutyRows : []).filter(row =>
    Number(row && row.payable_amount) > 0
  );
  const batchId = String((batch && batch.id) || '');
  const batchRows = rows.filter(row => String(row.logistics_batch_id || '') === batchId && batchId);
  const unscopedRows = rows.filter(row => !String(row.logistics_batch_id || '').trim());
  const empty = {
    wac_display_customs_duty: 0,
    wac_display_customs_duty_currency: freightCurrency,
    wac_customs_duty_source: 'none',
    wac_unallocated_ci_customs_duty: 0,
    wac_unallocated_ci_customs_duty_currency: ''
  };

  if (batchRows.length === 1) {
    return {
      ...empty,
      wac_display_customs_duty: Number(batchRows[0].payable_amount) || 0,
      wac_display_customs_duty_currency: String(batchRows[0].currency || freightCurrency).trim().toUpperCase(),
      wac_customs_duty_source: 'batch_ci_cost'
    };
  }
  if (batchRows.length > 1) {
    return {
      ...empty,
      wac_customs_duty_source: 'ambiguous_batch_ci_cost',
      wac_unallocated_ci_customs_duty: batchRows.reduce((sum, row) => sum + (Number(row.payable_amount) || 0), 0),
      wac_unallocated_ci_customs_duty_currency: String(batchRows[0].currency || freightCurrency).trim().toUpperCase()
    };
  }

  if (unscopedRows.length === 1 && Number(relatedBatchCount) === 1) {
    return {
      ...empty,
      wac_display_customs_duty: Number(unscopedRows[0].payable_amount) || 0,
      wac_display_customs_duty_currency: String(unscopedRows[0].currency || freightCurrency).trim().toUpperCase(),
      wac_customs_duty_source: 'ci_single_batch'
    };
  }

  if (unscopedRows.length > 0) {
    return {
      ...empty,
      wac_customs_duty_source: 'ci_unallocated',
      wac_unallocated_ci_customs_duty: unscopedRows.reduce((sum, row) => sum + (Number(row.payable_amount) || 0), 0),
      wac_unallocated_ci_customs_duty_currency: String(unscopedRows[0].currency || freightCurrency).trim().toUpperCase()
    };
  }

  return empty;
}

module.exports = { resolveLogisticsDutyDisplay };
