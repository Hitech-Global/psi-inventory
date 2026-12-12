'use strict';

function clean(value) {
  return String(value == null ? '' : value).trim();
}

function normalizeDate(value) {
  const raw = clean(value);
  if (!raw) return '';
  const match = raw.match(/^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})/);
  if (match) {
    return match[1] + '-' + String(match[2]).padStart(2, '0') + '-' + String(match[3]).padStart(2, '0');
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) return raw.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
}

function normalizeCurrency(value) {
  const code = clean(value).toUpperCase();
  return code === 'CNY' ? 'RMB' : code;
}

function compareCandidates(a, b) {
  return String(b.quote_date).localeCompare(String(a.quote_date)) ||
    Number(b.source_priority || 0) - Number(a.source_priority || 0) ||
    String(b.updated_at || '').localeCompare(String(a.updated_at || '')) ||
    String(b.created_at || '').localeCompare(String(a.created_at || '')) ||
    String(b.ci_no || '').localeCompare(String(a.ci_no || '')) ||
    String(b.source_item_id || '').localeCompare(String(a.source_item_id || ''));
}

function createRedragonCiQuotationSync(deps) {
  const {
    query,
    run,
    genId,
    syncPriceSystemQuotationForKeys
  } = deps;

  if (typeof query !== 'function' || typeof run !== 'function' || typeof genId !== 'function') {
    throw new Error('Redragon CI quotation sync requires query, run and genId');
  }

  function loadCurrentCiRows() {
    return query(
      "SELECT ci.id AS source_ci_id, ci.ci_no, ci.ci_date, ci.brand, ci.country, ci.currency, ci.supplier_id, ci.created_at, ci.updated_at, " +
      "i.id AS source_item_id, i.sku_code, i.unit_price, i.net_unit_price, " +
      "sm.sku_code AS master_sku_code, sm.category AS product_type, sm.model, sm.color_spec AS spec " +
      "FROM commercial_invoices ci " +
      "INNER JOIN commercial_invoice_items i ON i.ci_id = ci.id " +
      "INNER JOIN skus sm ON UPPER(TRIM(sm.sku_code)) = UPPER(TRIM(i.sku_code)) AND LOWER(TRIM(sm.brand)) = 'redragon' " +
      "WHERE LOWER(TRIM(ci.brand)) = 'redragon' " +
      "AND LOWER(TRIM(COALESCE(ci.trade_mode, 'international'))) NOT IN ('domestic', 'local', '国内贸易') " +
      "AND LOWER(TRIM(COALESCE(ci.ci_status, ''))) NOT IN ('void', 'voided', 'cancelled', 'canceled', 'deleted')",
      []
    ).rows || [];
  }

  function loadHistoricalCiRows() {
    return query(
      "SELECT h.id AS source_ci_id, h.historical_ci_no AS ci_no, h.ci_date, h.brand_name AS brand, h.country, h.currency, h.supplier_id, h.created_at, h.updated_at, " +
      "i.id AS source_item_id, i.sku_code, i.unit_price, i.net_unit_price, " +
      "sm.sku_code AS master_sku_code, sm.category AS product_type, sm.model, sm.color_spec AS spec " +
      "FROM historical_commercial_invoices h " +
      "INNER JOIN historical_commercial_invoice_items i ON i.hci_id = h.id " +
      "INNER JOIN skus sm ON UPPER(TRIM(sm.sku_code)) = UPPER(TRIM(i.sku_code)) AND LOWER(TRIM(sm.brand)) = 'redragon' " +
      "WHERE LOWER(TRIM(h.brand_name)) = 'redragon'",
      []
    ).rows || [];
  }

  function refresh(actor, reason) {
    const refreshStartedAt = Date.now();
    const timings = {};
    const currentCiStartedAt = Date.now();
    const currentCiRows = loadCurrentCiRows();
    timings.current_ci_query_ms = Date.now() - currentCiStartedAt;
    const historicalCiStartedAt = Date.now();
    const historicalCiRows = loadHistoricalCiRows();
    timings.historical_ci_query_ms = Date.now() - historicalCiStartedAt;
    const sourceRows = currentCiRows.map(row => Object.assign({}, row, { source_priority: 2 }))
      .concat(historicalCiRows.map(row => Object.assign({}, row, { source_priority: 1 })));
    const candidateBuildStartedAt = Date.now();
    const candidates = [];

    sourceRows.forEach(row => {
      const skuCode = clean(row.master_sku_code || row.sku_code);
      const quoteDate = normalizeDate(row.ci_date);
      const currency = normalizeCurrency(row.currency);
      const unitPrice = Number(row.unit_price);
      const fallbackNetPrice = Number(row.net_unit_price);
      const quotePrice = Number.isFinite(unitPrice) && unitPrice > 0
        ? unitPrice
        : (Number.isFinite(fallbackNetPrice) && fallbackNetPrice > 0 ? fallbackNetPrice : 0);
      if (!skuCode || !quoteDate || !currency || !Number.isFinite(quotePrice) || quotePrice <= 0) return;

      candidates.push({
        sku_code: skuCode,
        brand: 'Redragon',
        product_type: clean(row.product_type) || '未分类',
        quote_price: quotePrice,
        currency,
        quote_date: quoteDate,
        remark: 'CI自动同步：' + clean(row.ci_no) + (clean(row.country) ? ' / ' + clean(row.country) : ''),
        supplier_id: clean(row.supplier_id),
        supplier_part_no: skuCode,
        supplier_part_no_key: skuCode.toUpperCase(),
        psi_sku_code: skuCode,
        match_status: 'matched',
        model: clean(row.model),
        spec: clean(row.spec),
        source_ci_id: clean(row.source_ci_id),
        source_item_id: clean(row.source_item_id),
        source_priority: Number(row.source_priority || 0),
        updated_at: clean(row.updated_at),
        created_at: clean(row.created_at)
      });
    });

    candidates.sort(compareCandidates);
    const latestBySku = new Map();
    candidates.forEach(row => {
      const key = row.sku_code.toUpperCase();
      if (!latestBySku.has(key)) latestBySku.set(key, row);
    });
    timings.candidate_build_ms = Date.now() - candidateBuildStartedAt;

    const existingQuotesStartedAt = Date.now();
    const existingRows = query(
      "SELECT id, sku_code, quote_date, quote_price, currency, remark, product_type, source_sheet, source_row, supplier_id, " +
      "supplier_part_no, supplier_part_no_key, psi_sku_code, match_status, model, spec, updated_at, created_at " +
      "FROM quotation_prices WHERE LOWER(TRIM(brand)) = 'redragon'",
      []
    ).rows || [];
    timings.existing_quotes_query_ms = Date.now() - existingQuotesStartedAt;
    const reconciliationStartedAt = Date.now();
    const existingCiRows = existingRows.filter(row => clean(row.source_sheet).toUpperCase() === 'CI');
    const existingCiBySku = new Map();
    existingCiRows.slice().sort((a, b) =>
      String(b.quote_date || '').localeCompare(String(a.quote_date || '')) ||
      String(b.updated_at || '').localeCompare(String(a.updated_at || '')) ||
      String(b.created_at || '').localeCompare(String(a.created_at || ''))
    ).forEach(row => {
      const key = clean(row.sku_code).toUpperCase();
      if (key && !existingCiBySku.has(key)) existingCiBySku.set(key, row);
    });

    const sameDateSupplier = new Map();
    existingRows.forEach(row => {
      const key = clean(row.supplier_id) + '|' + clean(row.sku_code).toUpperCase() + '|' + clean(row.quote_date);
      if (clean(row.supplier_id) && !sameDateSupplier.has(key)) sameDateSupplier.set(key, row);
    });

    const now = new Date().toISOString();
    const keepIds = new Set();
    const keysToSync = new Map();
    let inserted = 0;
    let updated = 0;
    let unchanged = 0;
    let deleted = 0;

    latestBySku.forEach((candidate, skuKey) => {
      const sameDate = sameDateSupplier.get(candidate.supplier_id + '|' + skuKey + '|' + candidate.quote_date) || null;
      const existingCi = existingCiBySku.get(skuKey) || null;
      const target = sameDate || existingCi;
      const values = [
        candidate.sku_code,
        'Redragon',
        candidate.product_type,
        candidate.quote_price,
        candidate.currency,
        candidate.quote_date,
        candidate.remark,
        'ci-auto-redragon',
        now,
        candidate.supplier_id,
        candidate.supplier_part_no,
        candidate.supplier_part_no_key,
        candidate.psi_sku_code,
        'matched',
        candidate.model,
        candidate.spec,
        'CI',
        0
      ];

      if (target) {
        const unchangedRow =
          clean(target.sku_code).toUpperCase() === skuKey &&
          clean(target.brand || 'Redragon').toLowerCase() === 'redragon' &&
          clean(target.product_type) === candidate.product_type &&
          Number(target.quote_price) === candidate.quote_price &&
          normalizeCurrency(target.currency) === candidate.currency &&
          normalizeDate(target.quote_date) === candidate.quote_date &&
          clean(target.remark) === candidate.remark &&
          clean(target.supplier_id) === candidate.supplier_id &&
          clean(target.supplier_part_no) === candidate.supplier_part_no &&
          clean(target.supplier_part_no_key) === candidate.supplier_part_no_key &&
          clean(target.psi_sku_code) === candidate.psi_sku_code &&
          clean(target.match_status) === 'matched' &&
          clean(target.model) === candidate.model &&
          clean(target.spec) === candidate.spec &&
          clean(target.source_sheet).toUpperCase() === 'CI' &&
          Number(target.source_row || 0) === 0;
        if (unchangedRow) {
          unchanged++;
        } else {
          run(
            "UPDATE quotation_prices SET sku_code=?, brand=?, product_type=?, quote_price=?, currency=?, quote_date=?, remark=?, import_batch_id=?, updated_at=?, supplier_id=?, supplier_part_no=?, supplier_part_no_key=?, psi_sku_code=?, match_status=?, model=?, spec=?, source_sheet=?, source_row=? WHERE id=?",
            values.concat([target.id])
          );
          updated++;
        }
        keepIds.add(target.id);
      } else {
        const id = genId('quote_ci');
        run(
          "INSERT INTO quotation_prices (id, sku_code, brand, product_type, quote_price, currency, quote_date, remark, import_batch_id, created_at, updated_at, supplier_id, supplier_part_no, supplier_part_no_key, psi_sku_code, match_status, model, spec, source_sheet, source_row) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [id].concat(values.slice(0, 8), now, values[8], ...values.slice(9))
        );
        keepIds.add(id);
        inserted++;
      }

      keysToSync.set('redragon|' + skuKey, { sku_code: candidate.sku_code, brand: 'Redragon' });
    });

    existingCiRows.forEach(row => {
      if (keepIds.has(row.id)) return;
      run('DELETE FROM quotation_prices WHERE id=?', [row.id]);
      deleted++;
      const skuCode = clean(row.sku_code);
      if (skuCode) keysToSync.set('redragon|' + skuCode.toUpperCase(), { sku_code: skuCode, brand: 'Redragon' });
    });

    timings.reconciliation_ms = Date.now() - reconciliationStartedAt;
    let priceSystemSync = null;
    const keys = Array.from(keysToSync.values());
    const priceSystemSyncStartedAt = Date.now();
    if (keys.length && typeof syncPriceSystemQuotationForKeys === 'function') {
      priceSystemSync = syncPriceSystemQuotationForKeys(
        keys,
        actor || { id: 'system', name: 'System' },
        reason || 'Redragon CI FOB auto sync'
      );
    }
    timings.price_system_sync_ms = Date.now() - priceSystemSyncStartedAt;
    timings.total_ms = Date.now() - refreshStartedAt;

    return {
      source_lines: sourceRows.length,
      current_ci_lines: currentCiRows.length,
      historical_ci_lines: historicalCiRows.length,
      timings,
      matched_lines: candidates.length,
      latest_sku_count: latestBySku.size,
      inserted,
      updated,
      unchanged,
      deleted,
      keys_synced: keys.length,
      price_system_sync: priceSystemSync
    };
  }

  return refresh;
}

module.exports = { createRedragonCiQuotationSync, normalizeRedragonCiDate: normalizeDate };