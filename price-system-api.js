'use strict';

const { createPriceSystemQuotationSync } = require('./price-system-quotation-sync');
const { createRedragonCiQuotationSync } = require('./redragon-ci-quotation-sync');
const { previousEqualRange: priceSalesPreviousEqualRange } = require('./assets/rp-sales-period');
const { buildWeekdaySalesWeights, formatLocalYmd, shiftYmd, simulateProjectedWac } = require('./projected-wac');

const {
  BUILTIN_PRICE_VARIABLES,
  evaluateFormula,
  createFormulaEvaluator,
  getFormulaVariables,
  validateFormula
} = require('./price-system-formula');

function parseCategories(value) {
  if (Array.isArray(value)) return value.map(v => String(v || '').trim()).filter(Boolean);
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.map(v => String(v || '').trim()).filter(Boolean) : [];
  } catch (e) { return []; }
}

function parseFormulaRules(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  try { const parsed = JSON.parse(value || '{}'); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}; }
  catch (e) { return {}; }
}

function remapFieldCategorySettings(field, targetCategories) {
  const hasTargetCategories = Array.isArray(targetCategories);
  const destinationCategories = hasTargetCategories
    ? Array.from(new Set(targetCategories.map(category => String(category || '').trim()).filter(Boolean)))
    : [];
  const destinationCategorySet = new Set(destinationCategories);
  const sourceApplicableCategories = parseCategories(field && field.applicable_categories);
  const matchedApplicableCategories = hasTargetCategories
    ? sourceApplicableCategories.filter(category => destinationCategorySet.has(category))
    : sourceApplicableCategories;
  // Empty scope means "all categories" in the price system. If none of the source
  // categories exist in the destination brand, apply the field to destination categories
  // rather than retaining invalid category names from the source scheme.
  const applicableCategories = sourceApplicableCategories.length && hasTargetCategories && !matchedApplicableCategories.length
    ? destinationCategories
    : matchedApplicableCategories;
  const sourceFormulaRules = parseFormulaRules(field && field.formula_rules);
  let formulaRules = sourceFormulaRules;
  if (hasTargetCategories) {
    const fallbackExpression = String(sourceFormulaRules['未分类'] || '').trim();
    formulaRules = {};
    destinationCategories.forEach(category => {
      // Keep an explicit destination rule (including an intentionally blank rule).
      // When copying across brands with different category taxonomies, use the
      // source "未分类" expression only for destination categories with no rule.
      if (Object.prototype.hasOwnProperty.call(sourceFormulaRules, category)) {
        const expression = String(sourceFormulaRules[category] || '').trim();
        if (expression) formulaRules[category] = expression;
      } else if (fallbackExpression) {
        formulaRules[category] = fallbackExpression;
      }
    });
    // Preserve the unclassified rule for SKUs that have no category in the master.
    if (Object.prototype.hasOwnProperty.call(sourceFormulaRules, '未分类')) {
      const expression = String(sourceFormulaRules['未分类'] || '').trim();
      if (expression) formulaRules['未分类'] = expression;
    }
  }
  return { applicable_categories: applicableCategories, formula_rules: formulaRules };
}

function buildPriceSystemReferenceLookup(sourceRows, sourceFieldKey, fallbackCurrency, includeCurrencies) {
  const valuesBySku = new Map();
  const currenciesBySku = new Map();
  const fieldKey = String(sourceFieldKey || '').trim();
  (Array.isArray(sourceRows) ? sourceRows : []).forEach(sourceRow => {
    const skuCode = String(sourceRow && sourceRow.sku_code || '').trim();
    if (!skuCode || !fieldKey) return;
    const raw = sourceRow && sourceRow.values ? sourceRow.values[fieldKey] : null;
    valuesBySku.set(skuCode, raw == null || raw === '' ? null : Number(raw));
    if (includeCurrencies) {
      const currencyCode = sourceRow && sourceRow.value_currencies && sourceRow.value_currencies[fieldKey] || fallbackCurrency || '';
      currenciesBySku.set(skuCode, String(currencyCode).trim().toUpperCase());
    }
  });
  return { valuesBySku, currenciesBySku };
}

function detachedReferenceFieldType(field, resolvedType) {
  const resolved = String(resolvedType || '').trim().toLowerCase();
  if (['amount', 'percent', 'number'].includes(resolved)) return resolved;
  const displayFormat = String(field && field.display_format || '').trim().toLowerCase();
  if (displayFormat === 'percent' || String(field && field.unit || '').trim() === '%') return 'percent';
  if (displayFormat === 'number') return 'number';
  return 'amount';
}

function buildCopiedFieldRows(sourceFields, targetSchemeId, genId, targetCategories, copyOptions) {
  const options = copyOptions || {};
  return (Array.isArray(sourceFields) ? sourceFields : []).map(field => {
    const decimalPlaces = Number(field.decimal_places == null ? 2 : field.decimal_places);
    const sortOrder = Number(field.sort_order == null ? 0 : field.sort_order);
    const categorySettings = remapFieldCategorySettings(field, targetCategories);
    let fieldType = String(field.field_type || 'amount');
    let sourceSchemeId = String(field.source_scheme_id || '');
    let sourceFieldKey = String(field.source_field_key || '');
    const detachedReference = !!options.detachReferences && fieldType === 'reference';
    if (detachedReference) {
      const resolvedType = typeof options.resolveReferenceType === 'function' ? options.resolveReferenceType(field) : '';
      fieldType = detachedReferenceFieldType(field, resolvedType);
      sourceSchemeId = '';
      sourceFieldKey = '';
    }
    return {
      id: genId('psf'),
      scheme_id: targetSchemeId,
      field_key: String(field.field_key || '').trim(),
      field_name: String(field.field_name || '').trim(),
      field_type: fieldType,
      unit: String(field.unit || ''),
      applicable_categories: JSON.stringify(categorySettings.applicable_categories),
      formula: detachedReference ? '' : String(field.formula || ''),
      formula_rules: JSON.stringify(detachedReference ? {} : categorySettings.formula_rules),
      display_format: String(field.display_format || 'auto'),
      decimal_places: Number.isFinite(decimalPlaces) ? decimalPlaces : 2,
      sync_wac: !detachedReference && Number(field.sync_wac || 0) === 1 ? 1 : 0,
      sync_quotation: !detachedReference && Number(field.sync_quotation || 0) === 1 ? 1 : 0,
      source_scheme_id: sourceSchemeId,
      source_field_key: sourceFieldKey,
      sort_order: Number.isFinite(sortOrder) ? sortOrder : 0,
      is_active: Number(field.is_active == null ? 1 : field.is_active) === 1 ? 1 : 0
    };
  });
}
function isPriceSystemSrpConfigured(scheme) {
  if (!scheme) return false;
  return !!(
    (String(scheme.srp_source_scheme_id || '').trim() && String(scheme.srp_source_field_key || '').trim()) ||
    String(scheme.srp_formula || '').trim() ||
    Object.keys(parseFormulaRules(scheme.srp_formula_rules)).length
  );
}

function buildPriceSystemFieldCopyPlan(options) {
  const opts = options || {};
  const sourceFields = (Array.isArray(opts.sourceFields) ? opts.sourceFields : [])
    .filter(field => field && Number(field.is_active == null ? 1 : field.is_active) === 1);
  const targetFields = (Array.isArray(opts.targetFields) ? opts.targetFields : [])
    .filter(field => field && Number(field.is_active == null ? 1 : field.is_active) === 1);
  const sourceScheme = opts.sourceScheme || {};
  const targetScheme = opts.targetScheme || {};
  const requestedKeys = Array.from(new Set((Array.isArray(opts.fieldKeys) ? opts.fieldKeys : [])
    .map(value => String(value || '').trim()).filter(Boolean)));
  const sourceByKey = new Map(sourceFields.map(field => [String(field.field_key || '').trim(), field]));
  const targetKeys = new Set(targetFields.map(field => String(field.field_key || '').trim()));
  const selectedByKey = new Map();
  const skippedFields = [];
  const missingDependencies = new Set();
  const unknownFieldKeys = new Set();
  const autoIncludedKeys = [];
  const autoIncludedSet = new Set();
  const sourceSrpConfigured = isPriceSystemSrpConfigured(sourceScheme);
  const targetSrpConfigured = isPriceSystemSrpConfigured(targetScheme);
  let includeSrp = false;
  let srpDependenciesProcessed = false;

  function addAutoKey(key) {
    const normalized = String(key || '').trim();
    if (!normalized || autoIncludedSet.has(normalized)) return;
    autoIncludedSet.add(normalized);
    autoIncludedKeys.push(normalized);
  }

  function processFormulaDependencies(field) {
    if (!field || String(field.field_type || '') !== 'formula') return;
    const expressions = [field.formula].concat(Object.values(parseFormulaRules(field.formula_rules)));
    expressions.forEach(expression => {
      if (!String(expression || '').trim()) return;
      getFormulaVariables(normalizeFormulaExpression(expression, sourceFields)).forEach(variable => {
        const key = String(variable || '').trim();
        if (!key || key === String(field.field_key || '').trim()) return;
        // SRP is a built-in per-SKU input in the destination scheme. When a
        // copied fee formula references SRP, keep that dependency bound to the
        // destination scheme's own SRP (manual, formula, or reference) rather
        // than importing or requiring the source scheme's SRP configuration.
        if (BUILTIN_PRICE_VARIABLES.includes(key)) return;
        if (targetKeys.has(key) || selectedByKey.has(key)) return;
        const dependency = sourceByKey.get(key);
        if (dependency) addField(dependency, true);
        else missingDependencies.add(key);
      });
    });
  }

  function ensureSrp(explicit) {
    if (targetSrpConfigured) {
      if (explicit) skippedFields.push({ field_key: 'srp', reason: 'srp_already_configured' });
      return false;
    }
    if (!sourceSrpConfigured) {
      if (explicit) skippedFields.push({ field_key: 'srp', reason: 'srp_not_configured' });
      else missingDependencies.add('srp');
      return false;
    }
    if (!includeSrp) {
      includeSrp = true;
      if (!explicit) addAutoKey('srp');
    }
    if (!srpDependenciesProcessed) {
      srpDependenciesProcessed = true;
      if (!String(sourceScheme.srp_source_scheme_id || '').trim()) {
        const expressions = [sourceScheme.srp_formula].concat(Object.values(parseFormulaRules(sourceScheme.srp_formula_rules)));
        expressions.forEach(expression => {
          if (!String(expression || '').trim()) return;
          getFormulaVariables(normalizeFormulaExpression(expression, sourceFields)).forEach(variable => {
            const key = String(variable || '').trim();
            if (!key || key === 'srp') return;
            if (BUILTIN_PRICE_VARIABLES.includes(key)) return;
            if (targetKeys.has(key) || selectedByKey.has(key)) return;
            const dependency = sourceByKey.get(key);
            if (dependency) addField(dependency, true);
            else missingDependencies.add(key);
          });
        });
      }
    }
    return true;
  }

  function addField(field, automatic) {
    const key = String(field && field.field_key || '').trim();
    if (!key || targetKeys.has(key) || selectedByKey.has(key)) return;
    selectedByKey.set(key, field);
    if (automatic) addAutoKey(key);
    processFormulaDependencies(field);
  }

  requestedKeys.forEach(key => {
    if (key === 'srp') {
      ensureSrp(true);
      return;
    }
    const field = sourceByKey.get(key);
    if (!field) {
      unknownFieldKeys.add(key);
      return;
    }
    if (targetKeys.has(key)) {
      skippedFields.push({ field_key: key, reason: 'already_exists' });
      return;
    }
    addField(field, false);
  });

  const fields = Array.from(selectedByKey.values()).sort((a, b) => {
    const orderDiff = Number(a.sort_order || 0) - Number(b.sort_order || 0);
    return orderDiff || String(a.field_name || '').localeCompare(String(b.field_name || ''));
  });
  return {
    fields,
    includeSrp,
    autoIncludedKeys,
    skippedFields,
    missingDependencies: Array.from(missingDependencies).sort(),
    unknownFieldKeys: Array.from(unknownFieldKeys).sort()
  };
}

function deletePriceSystemSchemeRecords(schemeId, run) {
  const id = String(schemeId || '').trim();
  if (!id) throw new Error('价格方案 ID 不能为空');
  const tables = [
    ['price_system_fields', 'scheme_id'],
    ['price_system_values', 'scheme_id'],
    ['price_system_landing_costs', 'scheme_id'],
    ['price_system_srp_values', 'scheme_id'],
    ['price_system_versions', 'scheme_id'],
    ['price_system_schemes', 'id']
  ];
  tables.forEach(([table, key]) => run('DELETE FROM ' + table + ' WHERE ' + key + ' = ?', [id]));
  return true;
}

function buildForecastMetricMap(rows) {
  const metrics = new Map();
  (Array.isArray(rows) ? rows : []).forEach(row => {
    const skuCode = String(row && row.sku_code || '').trim();
    if (!skuCode) return;
    let metric = metrics.get(skuCode);
    if (!metric) { metric = { avg_sales_period: 0, total_avg_sales_period: 0, available_qty: 0 }; metrics.set(skuCode, metric); }
    const average = Number(row.avg_sales_period);
    if (Number.isFinite(average)) metric.avg_sales_period = Math.max(metric.avg_sales_period, average);
    const totalAverage = Number(row.total_avg_sales_period);
    if (Number.isFinite(totalAverage)) metric.total_avg_sales_period = Math.max(metric.total_avg_sales_period, totalAverage);
    const available = Number(row.available_qty);
    if (Number.isFinite(available)) metric.available_qty += available;
  });
  metrics.forEach(metric => {
    metric.available_turnover = metric.avg_sales_period > 0
      ? Math.round(metric.available_qty / metric.avg_sales_period * 10) / 10
      : null;
  });
  return metrics;
}

function findProjectedWacCostField(fields) {
  const candidates = (Array.isArray(fields) ? fields : []).filter(field => {
    if (!field || Number(field.sync_wac || 0) === 1) return false;
    const key = String(field.field_key || '').trim().toLowerCase();
    if (!key || key === 'landing_cost' || key === 'projected_wac') return false;
    const name = String(field.field_name || '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    return /^(?:new\s+)?landing\s+cost(?:\s+(?:idr|myr|thb|sgd|rmb|usd))?(?:\s*\([^)]*\))?$/.test(name) ||
      /^(?:新货|预计|预估)\s*landing\s*cost$/.test(name) ||
      /^(?:新货|预计|预估)到岸成本$/.test(name) ||
      /(?:^|_)new_landing_cost(?:_|$)/.test(key);
  });
  if (!candidates.length) return null;
  const preferred = candidates.filter(field => {
    const name = String(field.field_name || '').trim().toLowerCase();
    const key = String(field.field_key || '').trim().toLowerCase();
    return /^(?:new\s+|新货|预计|预估)/.test(name) || /(?:^|_)new_landing_cost(?:_|$)/.test(key);
  });
  const pool = preferred.length ? preferred : candidates;
  if (pool.length === 1) return pool[0];
  const formulas = pool.filter(field => field.field_type === 'formula');
  if (formulas.length === 1) return formulas[0];
  const references = pool.filter(field => field.field_type === 'reference');
  if (references.length === 1) return references[0];
  return null;
}

function isOfflinePriceSystemChannel(value) {
  return /(offline|线下|dealer|distributor|reseller|经销|寄售)/i.test(String(value || '').trim().toLowerCase());
}

function buildPriceSystemForecastAverageColumn(value) {
  return isOfflinePriceSystemChannel(value) ? 'offline_avg_sales_period' : 'online_avg_sales_period';
}

function buildPriceSystemSalesChannelFilter(value) {
  // Price-system schemes use the two replenishment forecast channels:
  // Offline schemes read offline sales; every other sales channel reads online sales.
  // Do not narrow online schemes to a single marketplace (Shopee/TikTok/etc.).
  if (isOfflinePriceSystemChannel(value)) {
    return {
      sql: " AND (sr.shop_platform LIKE '%线下%' OR lower(COALESCE(sr.shop_platform, '')) = 'offline')",
      params: []
    };
  }
  return {
    sql: " AND (sr.shop_platform LIKE '%线上%' OR lower(COALESCE(sr.shop_platform, '')) = 'online')",
    params: []
  };
}

function normalizePriceCurrencyCode(value) {
  const code = String(value || '').trim().toUpperCase();
  return code === 'CNY' ? 'RMB' : code;
}

function calculateLiveExchangeRate(fromCurrency, toCurrency, inventoryRates) {
  const from = normalizePriceCurrencyCode(fromCurrency);
  const to = normalizePriceCurrencyCode(toCurrency);
  if (!from || !to) throw new Error('实时汇率缺少来源币种或目标币种');
  if (from === to) {
    return { from_currency: from, to_currency: to, rate: 1, from_rate_date: '', to_rate_date: '', used_fallback: false };
  }
  const rates = inventoryRates && inventoryRates.rates && typeof inventoryRates.rates === 'object'
    ? inventoryRates.rates
    : (inventoryRates || {});
  const fromInfo = from === 'RMB' ? { rate: 1, source: 'base' } : rates[from];
  const toInfo = to === 'RMB' ? { rate: 1, source: 'base' } : rates[to];
  const fromRate = Number(fromInfo && fromInfo.rate);
  const toRate = Number(toInfo && toInfo.rate);
  if (!Number.isFinite(fromRate) || fromRate <= 0 || !Number.isFinite(toRate) || toRate <= 0) {
    throw new Error('实时汇率暂不可用：' + from + '/' + to + '，请检查库存总表汇率');
  }
  return {
    from_currency: from,
    to_currency: to,
    rate: toRate / fromRate,
    from_rate_date: String(fromInfo && fromInfo.date || ''),
    to_rate_date: String(toInfo && toInfo.date || ''),
    used_fallback: !!((fromInfo && fromInfo.source === 'fallback') || (toInfo && toInfo.source === 'fallback'))
  };
}

function summarizeFormulaExchangeRates(fields, rows) {
  const summary = {};
  (Array.isArray(fields) ? fields : []).forEach(field => {
    const fieldKey = String(field && field.field_key || '').trim();
    if (!fieldKey) return;
    const metas = (Array.isArray(rows) ? rows : [])
      .map(row => row && row.formula_exchange_rates && row.formula_exchange_rates[fieldKey])
      .filter(meta => meta && typeof meta === 'object');
    if (!metas.length) return;

    // A formula can legitimately use different source currencies for different SKUs.
    // Keep every distinct pair/rate so the table header can explain all conversions.
    const uniqueRates = new Map();
    metas.forEach(meta => {
      const from = normalizePriceCurrencyCode(meta.from_currency);
      const to = normalizePriceCurrencyCode(meta.to_currency);
      const rate = Number(meta.rate);
      // Same-currency values are identity conversions, not FX rates to show in the header.
      if (!from || !to || from === to || !Number.isFinite(rate) || rate <= 0) return;
      const normalizedRate = Math.round(rate * 1e8) / 1e8;
      const key = from + '/' + to + '|' + normalizedRate.toFixed(8);
      if (!uniqueRates.has(key)) {
        uniqueRates.set(key, Object.assign({}, meta, {
          from_currency: from,
          to_currency: to,
          rate: normalizedRate
        }));
      }
    });

    const rates = Array.from(uniqueRates.values()).sort((a, b) => {
      const pairA = a.from_currency + '/' + a.to_currency;
      const pairB = b.from_currency + '/' + b.to_currency;
      return pairA.localeCompare(pairB) || Number(a.rate) - Number(b.rate);
    });
    if (!rates.length) return;
    summary[fieldKey] = Object.assign({}, rates[0], {
      mixed: rates.length > 1,
      rates,
      used_fallback: metas.some(meta => !!meta.used_fallback)
    });
  });
  return summary;
}

function formulaForCategory(field, category) {
  const rules = parseFormulaRules(field && field.formula_rules);
  if (Object.keys(rules).length) {
    const key = String(category || '').trim();
    const expression = Object.prototype.hasOwnProperty.call(rules, key) ? String(rules[key] || '').trim() : '';
    return expression || null;
  }
  return String(field && field.formula || '').trim() || null;
}

const BUILTIN_FORMULA_LABELS = Object.freeze({
  purchase_price_rmb: ['SKU主数据采购价 RMB', 'SKU Master Purchase Price RMB', 'Harga Beli Master SKU RMB', '采购价 RMB', 'Purchase Price RMB', 'Harga Beli RMB'],
  purchase_price_usd: ['SKU主数据采购价 USD', 'SKU Master Purchase Price USD', 'Harga Beli Master SKU USD', '采购价 USD', 'Purchase Price USD', 'Harga Beli USD'],
  standard_purchase_price: ['标准采购价', 'Standard Purchase Price', 'Harga Beli Standar'],
  reference_customs_rate: ['参考关税税率', 'Reference Customs Rate', 'Tarif Bea Cukai Referensi'],
  landing_cost: ['最新确认 WAC', 'Latest Confirmed WAC', 'WAC Terkonfirmasi Terbaru', '系统 Landing Cost', 'System Landing Cost', 'Landing Cost Sistem'],
  stock_qty: ['库存数量', 'Stock Qty', 'Jumlah Stok'],
  exchange_rate: ['实时汇率', 'Live Exchange Rate', 'Kurs Real-Time'],
  srp: ['SRP']
});

function normalizeFormulaExpression(expression, fields) {
  let result = String(expression == null ? '' : expression);
  const aliases = [];
  Object.keys(BUILTIN_FORMULA_LABELS).forEach(key => BUILTIN_FORMULA_LABELS[key].forEach(label => aliases.push([label, key])));
  (fields || []).forEach(field => { if (field && field.field_key && field.field_name) aliases.push([String(field.field_name), String(field.field_key)]); });
  aliases.sort((a, b) => b[0].length - a[0].length);
  aliases.forEach(([label, key]) => { if (label && label !== key) result = result.split(label).join(key); });
  return result;
}
function isCategoryApplicable(field, category) {
  if (field && field.field_type === 'formula' && Object.keys(parseFormulaRules(field.formula_rules)).length) return !!formulaForCategory(field, category);
  const categories = parseCategories(field.applicable_categories);
  return categories.length === 0 || categories.includes(String(category || '').trim());
}

function stableVersionValue(value) {
  if (Array.isArray(value)) return value.map(stableVersionValue);
  if (value && typeof value === 'object') {
    const result = {};
    Object.keys(value).sort().forEach(key => { result[key] = stableVersionValue(value[key]); });
    return result;
  }
  return value;
}

function sameVersionValue(left, right) {
  return JSON.stringify(stableVersionValue(left)) === JSON.stringify(stableVersionValue(right));
}

function normalizeVersionFieldValue(field, key) {
  if (!field) return null;
  const value = field[key];
  if (key === 'applicable_categories') return parseCategories(value);
  if (key === 'formula_rules') return parseFormulaRules(value);
  if (key === 'sync_wac' || key === 'sync_quotation' || key === 'is_active') return Number(value || 0) === 1;
  if (key === 'sort_order' || key === 'decimal_places') return value == null || value === '' ? null : Number(value);
  return String(value == null ? '' : value);
}

function buildPriceSystemVersionDiff(currentSnapshot, previousSnapshot, options) {
  const opts = options || {};
  const hasPrevious = opts.hasPrevious !== false;
  const canViewQuotation = opts.canViewQuotation !== false;
  const current = currentSnapshot && typeof currentSnapshot === 'object' ? currentSnapshot : {};
  const previous = hasPrevious && previousSnapshot && typeof previousSnapshot === 'object' ? previousSnapshot : {};
  const currentScheme = current.scheme || {};
  const previousScheme = previous.scheme || {};
  const currentFields = Array.isArray(current.fields) ? current.fields : [];
  const previousFields = Array.isArray(previous.fields) ? previous.fields : [];
  const hiddenQuotationKeys = new Set();
  if (!canViewQuotation) {
    previousFields.concat(currentFields).forEach(field => {
      if (Number(field && field.sync_quotation || 0) === 1) hiddenQuotationKeys.add(String(field.field_key || ''));
    });
  }
  const schemeProperties = [
    ['currency', 'currency'],
    ['srp_formula', 'srp_formula'],
    ['srp_sort_order', 'srp_sort_order'],
    ['status', 'status'],
    ['shop_name', 'shop_name'],
    ['platform', 'platform']
  ];
  const schemeChanges = [];
  schemeProperties.forEach(([key, label]) => {
    const before = previousScheme[key] == null ? null : previousScheme[key];
    const after = currentScheme[key] == null ? null : currentScheme[key];
    if (!sameVersionValue(before, after)) {
      schemeChanges.push({
        scope: 'scheme',
        property_key: key,
        property_label: label,
        old_value: before,
        new_value: after,
        action: before == null ? 'added' : (after == null ? 'removed' : 'updated')
      });
    }
  });

  const fieldProperties = [
    ['field_name', 'field_name'],
    ['field_type', 'field_type'],
    ['unit', 'unit'],
    ['applicable_categories', 'applicable_categories'],
    ['formula', 'formula'],
    ['formula_rules', 'formula_rules'],
    ['display_format', 'display_format'],
    ['decimal_places', 'decimal_places'],
    ['sync_wac', 'sync_wac'],
    ['sync_quotation', 'sync_quotation'],
    ['source_scheme_id', 'source_scheme_id'],
    ['source_field_key', 'source_field_key'],
    ['sort_order', 'sort_order'],
    ['is_active', 'is_active']
  ];
  const oldFieldMap = new Map(previousFields.map(field => [String(field.field_key || ''), field]));
  const newFieldMap = new Map(currentFields.map(field => [String(field.field_key || ''), field]));
  const fieldKeys = Array.from(new Set(Array.from(oldFieldMap.keys()).concat(Array.from(newFieldMap.keys())))).sort();
  const fieldChanges = [];
  fieldKeys.forEach(fieldKey => {
    if (!fieldKey || hiddenQuotationKeys.has(fieldKey)) return;
    const beforeField = oldFieldMap.get(fieldKey) || null;
    const afterField = newFieldMap.get(fieldKey) || null;
    if (!beforeField && !afterField) return;
    const action = !beforeField ? 'added' : (!afterField ? 'removed' : 'updated');
    fieldProperties.forEach(([key, label]) => {
      const before = normalizeVersionFieldValue(beforeField, key);
      const after = normalizeVersionFieldValue(afterField, key);
      if (!sameVersionValue(before, after)) {
        fieldChanges.push({
          scope: 'field',
          field_key: fieldKey,
          field_name: String(afterField && afterField.field_name || beforeField && beforeField.field_name || fieldKey),
          property_key: key,
          property_label: label,
          old_value: before,
          new_value: after,
          action
        });
      }
    });
  });

  function mapRows(rows, keyFn) {
    const result = new Map();
    (Array.isArray(rows) ? rows : []).forEach(row => {
      const key = keyFn(row);
      if (key) result.set(key, row);
    });
    return result;
  }
  function amountValue(row, fallbackCurrency) {
    if (!row) return null;
    const numeric = Number(row.value);
    return {
      value: Number.isFinite(numeric) ? numeric : row.value,
      currency: String(row.currency || fallbackCurrency || '').trim().toUpperCase()
    };
  }
  function sameAmountValue(left, right) {
    if (!left || !right) return left === right;
    return Number(left.value) === Number(right.value) && left.currency === right.currency;
  }
  const skuChanges = [];
  const oldValues = mapRows(previous.values, row => String(row.sku_code || '') + '|' + String(row.field_key || ''));
  const newValues = mapRows(current.values, row => String(row.sku_code || '') + '|' + String(row.field_key || ''));
  const valueKeys = Array.from(new Set(Array.from(oldValues.keys()).concat(Array.from(newValues.keys())))).sort();
  valueKeys.forEach(key => {
    const beforeRow = oldValues.get(key) || null;
    const afterRow = newValues.get(key) || null;
    const row = afterRow || beforeRow;
    const fieldKey = String(row.field_key || '');
    if (hiddenQuotationKeys.has(fieldKey)) return;
    const before = amountValue(beforeRow, previousScheme.currency);
    const after = amountValue(afterRow, currentScheme.currency);
    if (sameAmountValue(before, after)) return;
    const field = newFieldMap.get(fieldKey) || oldFieldMap.get(fieldKey) || null;
    skuChanges.push({
      change_type: 'manual_value',
      action: !beforeRow ? 'added' : (!afterRow ? 'removed' : 'updated'),
      sku_code: String(row.sku_code || ''),
      field_key: fieldKey,
      field_name: String(field && field.field_name || fieldKey),
      old_value: before,
      new_value: after
    });
  });

  const oldSrp = mapRows(previous.srpValues, row => String(row.sku_code || ''));
  const newSrp = mapRows(current.srpValues, row => String(row.sku_code || ''));
  Array.from(new Set(Array.from(oldSrp.keys()).concat(Array.from(newSrp.keys())))).sort().forEach(skuCode => {
    const beforeRow = oldSrp.get(skuCode) || null;
    const afterRow = newSrp.get(skuCode) || null;
    const before = amountValue(beforeRow, previousScheme.currency);
    const after = amountValue(afterRow, currentScheme.currency);
    if (sameAmountValue(before, after)) return;
    skuChanges.push({
      change_type: 'srp_value',
      action: !beforeRow ? 'added' : (!afterRow ? 'removed' : 'updated'),
      sku_code: skuCode,
      field_key: 'srp',
      field_name: 'SRP',
      old_value: before,
      new_value: after
    });
  });

  function landingCostValue(row, fallbackCurrency) {
    if (!row) return null;
    const amount = amountValue(row, fallbackCurrency);
    return Object.assign(amount, {
      ci_no: String(row.ci_no || ''),
      warehouse: String(row.warehouse || ''),
      version_no: Number(row.version_no || 0),
      last_inbound_date: String(row.last_inbound_date || '')
    });
  }
  function sameLandingCost(left, right) {
    if (!left || !right) return left === right;
    return sameAmountValue(left, right) &&
      left.ci_no === right.ci_no &&
      left.warehouse === right.warehouse &&
      left.version_no === right.version_no &&
      left.last_inbound_date === right.last_inbound_date;
  }
  const oldLanding = mapRows(previous.landingCosts, row => String(row.sku_code || ''));
  const newLanding = mapRows(current.landingCosts, row => String(row.sku_code || ''));
  Array.from(new Set(Array.from(oldLanding.keys()).concat(Array.from(newLanding.keys())))).sort().forEach(skuCode => {
    const beforeRow = oldLanding.get(skuCode) || null;
    const afterRow = newLanding.get(skuCode) || null;
    const before = beforeRow ? landingCostValue(beforeRow, previousScheme.currency) : null;
    const after = afterRow ? landingCostValue(afterRow, currentScheme.currency) : null;
    if (sameLandingCost(before, after)) return;
    skuChanges.push({
      change_type: 'landing_cost',
      action: !beforeRow ? 'added' : (!afterRow ? 'removed' : 'updated'),
      sku_code: skuCode,
      field_key: 'landing_cost',
      field_name: 'Landing Cost',
      old_value: before,
      new_value: after
    });
  });

  const actionCounts = { added: 0, removed: 0, updated: 0 };
  schemeChanges.concat(fieldChanges, skuChanges).forEach(change => {
    if (actionCounts[change.action] != null) actionCounts[change.action] += 1;
  });
  skuChanges.sort((left, right) =>
    String(left.sku_code || '').localeCompare(String(right.sku_code || '')) ||
    String(left.change_type || '').localeCompare(String(right.change_type || '')) ||
    String(left.field_key || '').localeCompare(String(right.field_key || ''))
  );
  return {
    scheme_changes: schemeChanges,
    field_changes: fieldChanges,
    sku_changes: skuChanges,
    summary: {
      scheme_changes: schemeChanges.length,
      field_changes: fieldChanges.length,
      sku_changes: skuChanges.length,
      added: actionCounts.added,
      removed: actionCounts.removed,
      updated: actionCounts.updated
    },
    has_previous: hasPrevious
  };
}

function primaryCategoryMapForSkus(skuRows) {
  const categories = new Map();
  (skuRows || []).forEach(sku => {
    const code = String(sku.sku_code || '').trim();
    if (!code) return;
    categories.set(code, String(sku.category || '').trim() || '未分类');
  });
  return categories;
}

// Supplier/catalogue SKU aliases resolve to a canonical PSI SKU for WAC only.
// Keep the original scheme row and its SKU code unchanged.
const WAC_SKU_ALIASES = Object.freeze({ 'BAT M731': 'RDM731' });

function wacLookupSkuCodes(skuCodes) {
  const codes = Array.from(new Set((skuCodes || []).map(code => String(code || '').trim()).filter(Boolean)));
  return Array.from(new Set(codes.concat(codes.map(code => WAC_SKU_ALIASES[code]).filter(Boolean))));
}

function wacAliasCodesForCanonical(canonicalCode, skuCodes) {
  return (skuCodes || []).map(code => String(code || '').trim())
    .filter(code => WAC_SKU_ALIASES[code] === canonicalCode);
}

function createPriceSystemWacSync(deps) {
  const { query, queryOne, run, genId } = deps;
  const aliasCache = new Map();
  const schemeCache = new Map();
  function countryAliases(country) {
    const name = String(country || '').trim();
    const cacheKey = name.toLowerCase();
    if (aliasCache.has(cacheKey)) return aliasCache.get(cacheKey);
    const row = queryOne('SELECT code FROM countries WHERE name = ?', [name]);
    const code = String(row && row.code || '').trim().toUpperCase();
    const aliases = ({
      ID: ['ID', 'IND', 'INDONESIA', 'Indonesia', '\u5370\u5c3c', '\u5370\u5ea6\u5c3c\u897f\u4e9a', '\u5370\u5ea6\u5c3c\u897f\u4e9a\u5171\u548c\u56fd'],
      MY: ['MY', 'MALAYSIA', 'Malaysia', '\u9a6c\u6765', '\u9a6c\u6765\u897f\u4e9a'],
      TH: ['TH', 'THAILAND', 'Thailand', '\u6cf0\u56fd'],
      SG: ['SG', 'SINGAPORE', 'Singapore', '\u65b0\u52a0\u5761']
    })[code] || [name];
    const result = Array.from(new Set([name].concat(aliases).map(value => String(value || '').trim().toLowerCase()).filter(Boolean)));
    aliasCache.set(cacheKey, result);
    return result;
  }
  function activeSchemesForBrand(brand) {
    const cacheKey = String(brand || '').trim().toLowerCase();
    if (!schemeCache.has(cacheKey)) schemeCache.set(cacheKey, query("SELECT ps.* FROM price_system_schemes ps WHERE ps.status = 'active' AND LOWER(ps.brand) = LOWER(?) AND EXISTS (SELECT 1 FROM price_system_fields pf WHERE pf.scheme_id = ps.id AND pf.is_active = 1 AND COALESCE(pf.sync_wac, 0) = 1) ORDER BY ps.country, ps.platform, ps.shop_name", [brand]).rows);
    return schemeCache.get(cacheKey);
  }
  function createSnapshotVersion(schemeId, actor, note) {
    const scheme = queryOne('SELECT * FROM price_system_schemes WHERE id = ?', [schemeId]);
    if (!scheme) return null;
    const fields = query('SELECT * FROM price_system_fields WHERE scheme_id = ? ORDER BY sort_order, field_name', [schemeId]).rows;
    const values = query('SELECT sku_code, field_key, value, currency FROM price_system_values WHERE scheme_id = ? ORDER BY sku_code, field_key', [schemeId]).rows;
    const landingCosts = query('SELECT * FROM price_system_landing_costs WHERE scheme_id = ? ORDER BY sku_code', [schemeId]).rows;
    const srpValues = query('SELECT * FROM price_system_srp_values WHERE scheme_id = ? ORDER BY sku_code', [schemeId]).rows;
    const previous = queryOne('SELECT MAX(version_no) AS max_version FROM price_system_versions WHERE scheme_id = ?', [schemeId]);
    const versionNo = Number(previous && previous.max_version || 0) + 1;
    run('INSERT INTO price_system_versions (id, scheme_id, version_no, snapshot_json, note, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?)', [genId('psv'), schemeId, versionNo, JSON.stringify({ scheme, fields, values, landingCosts, srpValues }), String(note || ''), String(actor && actor.id || ''), String(actor && actor.name || '')]);
    return versionNo;
  }
  return function syncPriceSystemLandingCostsForWacKeys(wacKeys, actor, reason) {
    aliasCache.clear();
    schemeCache.clear();
    const uniqueKeys = new Map();
    (Array.isArray(wacKeys) ? wacKeys : []).forEach(raw => {
      const skuCode = String(raw && raw.sku_code || '').trim();
      const country = String(raw && raw.country || '').trim();
      if (!skuCode || !country) return;
      const key = skuCode + '\u0000' + country.toLowerCase();
      const previous = uniqueKeys.get(key) || {};
      uniqueKeys.set(key, { sku_code: skuCode, country, brand: String(raw && raw.brand || previous.brand || '').trim() });
    });
    const keys = Array.from(uniqueKeys.values());
    if (!keys.length) return { schemes_updated: 0, sku_updated: 0, sku_cleared: 0, versions: [] };
    const brandBySku = new Map();
    const skuCodes = Array.from(new Set(keys.map(key => key.sku_code)));
    for (let i = 0; i < skuCodes.length; i += 400) {
      const part = skuCodes.slice(i, i + 400);
      query('SELECT sku_code, brand FROM skus WHERE COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\') AND sku_code IN (' + part.map(() => '?').join(',') + ')', part).rows.forEach(row => brandBySku.set(String(row.sku_code || '').trim(), String(row.brand || '').trim()));
    }
    const keysByScheme = new Map();
    keys.forEach(key => {
      const brand = brandBySku.get(key.sku_code) || key.brand;
      if (!brand) return;
      activeSchemesForBrand(brand).forEach(scheme => {
        if (!countryAliases(scheme.country).includes(key.country.toLowerCase())) return;
        if (!keysByScheme.has(scheme.id)) keysByScheme.set(scheme.id, { scheme, skuCodes: new Set() });
        keysByScheme.get(scheme.id).skuCodes.add(key.sku_code);
      });
    });
    const summary = { schemes_updated: 0, sku_updated: 0, sku_cleared: 0, versions: [] };
    keysByScheme.forEach(({ scheme, skuCodes: schemeSkuSet }) => {
      const schemeSkuCodes = Array.from(schemeSkuSet);
      const aliases = countryAliases(scheme.country);
      const latestBySku = new Map();
      const existingBySku = new Map();
      for (let i = 0; i < schemeSkuCodes.length; i += 400) {
        const part = schemeSkuCodes.slice(i, i + 400);
        const lookupPart = wacLookupSkuCodes(part);
        const placeholders = lookupPart.map(() => '?').join(',');
        const latestRows = query(
          "SELECT wh.id, wh.sku_code, wh.brand, wh.country, wh.warehouse, wh.new_avg_cost, wh.local_currency, wh.ci_no, wh.version_no, wh.confirmed_at, wh.last_inbound_date FROM wac_history wh WHERE wh.sku_code IN (" + placeholders + ") AND LOWER(wh.country) IN (" + aliases.map(() => '?').join(',') + ") AND (COALESCE(wh.brand, '') = '' OR LOWER(wh.brand) = LOWER(?)) AND COALESCE(wh.is_locked, 0) = 1 AND LOWER(COALESCE(wh.confirmation_status, 'confirmed')) NOT IN ('reversed', 'void', 'cancelled') AND wh.confirmed_at IS NOT NULL AND wh.confirmed_at <> '' ORDER BY COALESCE(NULLIF(wh.confirmed_at, ''), NULLIF(wh.last_inbound_date, ''), wh.created_at) DESC, wh.version_no DESC, wh.created_at DESC",
          lookupPart.concat(aliases, [scheme.brand])
        ).rows;
        latestRows.forEach(row => {
          const skuCode = String(row.sku_code || '').trim();
          if (!skuCode || row.new_avg_cost == null || String(row.new_avg_cost).trim() === '') return;
          if (!latestBySku.has(skuCode)) latestBySku.set(skuCode, row);
          wacAliasCodesForCanonical(skuCode, schemeSkuCodes).forEach(aliasCode => {
            if (!latestBySku.has(aliasCode)) latestBySku.set(aliasCode, row);
          });
        });
        query('SELECT * FROM price_system_landing_costs WHERE scheme_id = ? AND sku_code IN (' + part.map(() => '?').join(',') + ')', [scheme.id].concat(part)).rows.forEach(row => existingBySku.set(String(row.sku_code || '').trim(), row));
      }
      let updated = 0;
      let cleared = 0;
      schemeSkuCodes.forEach(skuCode => {
        const wac = latestBySku.get(skuCode);
        const existing = existingBySku.get(skuCode);
        if (!wac) {
          if (existing) { run('DELETE FROM price_system_landing_costs WHERE scheme_id = ? AND sku_code = ?', [scheme.id, skuCode]); cleared++; }
          return;
        }
        const value = Number(wac.new_avg_cost);
        if (!Number.isFinite(value) || value < 0) return;
        const rawCurrency = String(wac.local_currency || scheme.currency || '').trim().toUpperCase();
        const landingCost = { wac_history_id: wac.id, value, currency: rawCurrency === 'CNY' ? 'RMB' : rawCurrency, warehouse: wac.warehouse || '', ci_no: wac.ci_no || '', version_no: Number(wac.version_no || 0), confirmed_at: wac.confirmed_at || '', last_inbound_date: String(wac.last_inbound_date || '').slice(0, 10) };
        const unchanged = existing && String(existing.wac_history_id || '') === String(landingCost.wac_history_id || '') && Number(existing.value) === landingCost.value && String(existing.currency || '') === landingCost.currency && String(existing.warehouse || '') === landingCost.warehouse && String(existing.ci_no || '') === landingCost.ci_no && Number(existing.version_no || 0) === landingCost.version_no && String(existing.confirmed_at || '') === landingCost.confirmed_at && String(existing.last_inbound_date || '') === landingCost.last_inbound_date;
        if (unchanged) return;
        run("INSERT INTO price_system_landing_costs (id, scheme_id, sku_code, wac_history_id, value, currency, warehouse, ci_no, version_no, confirmed_at, last_inbound_date, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(scheme_id, sku_code) DO UPDATE SET wac_history_id = excluded.wac_history_id, value = excluded.value, currency = excluded.currency, warehouse = excluded.warehouse, ci_no = excluded.ci_no, version_no = excluded.version_no, confirmed_at = excluded.confirmed_at, last_inbound_date = excluded.last_inbound_date, updated_by = excluded.updated_by, updated_at = datetime('now')", [genId('pslc'), scheme.id, skuCode, landingCost.wac_history_id, landingCost.value, landingCost.currency, landingCost.warehouse, landingCost.ci_no, landingCost.version_no, landingCost.confirmed_at, landingCost.last_inbound_date, actor && actor.id || 'system']);
        updated++;
      });
      if (updated || cleared) {
        const note = String(reason || 'WAC auto sync') + ': updated ' + updated + ' SKU(s), cleared ' + cleared + ' invalid cost(s)';
        const versionNo = createSnapshotVersion(scheme.id, actor || { id: 'system', name: 'System' }, note);
        summary.schemes_updated++;
        summary.sku_updated += updated;
        summary.sku_cleared += cleared;
        summary.versions.push({ scheme_id: scheme.id, version_no: versionNo, updated, cleared });
      }
    });
    return summary;
  };
}

function registerPriceSystemRoutes(app, deps) {
  const {
    query, queryOne, run, transaction, genId,
    requireApiPermission, asyncHandler, needsDataScopeFilter, resolveInventoryCurrencyRates, fetchImpl,
    buildSalesDataScopeFilter, salesOrderDateExpr, withAsyncPoolClient
  } = deps;
  function requirePricePermissions(write) {
    return (req, res, next) => {
      const permissions = req.currentUserPermissions || [];
      const wildcard = permissions.includes('*');
      if (!wildcard && (!permissions.includes('sku_view') || !permissions.includes('inventory_view') || !permissions.includes('ci_amount_view') || (write && !permissions.includes('sku_edit')))) {
        return res.status(403).json({ error: '价格体系需要 SKU 查看、库存查看、金额查看' + (write ? '及 SKU 编辑' : '') + '权限' });
      }
      next();
    };
  }
  const canRead = requirePricePermissions(false);
  const canWrite = requirePricePermissions(true);
  const canViewWac = requireApiPermission('inbound_view');
  const syncPriceSystemLandingCostsForWacKeys = createPriceSystemWacSync(deps);
  const syncPriceSystemQuotationForKeys = createPriceSystemQuotationSync(deps);
  const refreshRedragonCiQuotationData = createRedragonCiQuotationSync(Object.assign({}, deps, { syncPriceSystemQuotationForKeys }));
  // A price-scheme read must not rescan every current and historical Redragon CI on each channel switch.
  // Keep the latest-FOB reconciliation fresh while limiting this full scan to once per minute per process.
  const REDRAGON_CI_QUOTATION_REFRESH_INTERVAL_MS = 60 * 1000;
  let lastRedragonCiQuotationRefreshAt = 0;
  function schemeAccess(req, res, scheme) {
    if (!scheme) {
      res.status(404).json({ error: '价格方案不存在' });
      return false;
    }
    if (typeof needsDataScopeFilter === 'function' && needsDataScopeFilter(req)) {
      const scope = req.currentUserDataScope || {};
      if (isCountryRestricted(req)) {
        const country = queryOne('SELECT id FROM countries WHERE name = ?', [scheme.country]);
        const allowedCountryIds = scopedCountryIds(req);
        if (!country || !allowedCountryIds.includes(country.id)) {
          res.status(403).json({ error: '没有查看该国家价格数据的权限' });
          return false;
        }
      }
      if (Array.isArray(scope.brands) && scope.brands.length && !scope.brands.includes(scheme.brand)) {
        res.status(403).json({ error: '没有查看该品牌价格数据的权限' });
        return false;
      }
    }
    return true;
  }

  function listSchemesForUser(req) {
    let sql = "SELECT * FROM price_system_schemes WHERE status = 'active'";
    const params = [];
    if (typeof needsDataScopeFilter === 'function' && needsDataScopeFilter(req)) {
      const scope = req.currentUserDataScope || {};
      if (isCountryRestricted(req)) {
        const allowedCountryIds = scopedCountryIds(req);
        if (!allowedCountryIds.length) return [];
        const names = query(
          'SELECT name FROM countries WHERE id IN (' + allowedCountryIds.map(() => '?').join(',') + ')',
          allowedCountryIds
        ).rows.map(r => r.name).filter(Boolean);
        if (!names.length) return [];
        sql += ' AND country IN (' + names.map(() => '?').join(',') + ')';
        params.push(...names);
      }
      if (Array.isArray(scope.brands) && scope.brands.length) {
        sql += ' AND brand IN (' + scope.brands.map(() => '?').join(',') + ')';
        params.push(...scope.brands);
      }
    }
    sql += ' ORDER BY country, brand, platform, shop_name';
    return query(sql, params).rows.map(row => Object.assign({}, row, { sales_channel: String(row.platform || '') }));
  }

  function referenceChainReachesScheme(startSchemeId, targetSchemeId, visited) {
    const start = String(startSchemeId || '');
    const target = String(targetSchemeId || '');
    if (!start || !target) return false;
    if (start === target) return true;
    const seen = visited || new Set();
    if (seen.has(start)) return false;
    seen.add(start);
    const fieldDependencies = query("SELECT DISTINCT source_scheme_id FROM price_system_fields WHERE scheme_id = ? AND field_type = 'reference' AND is_active = 1 AND COALESCE(source_scheme_id, '') <> ''", [start]).rows;
    const schemeDependency = query("SELECT srp_source_scheme_id AS source_scheme_id FROM price_system_schemes WHERE id = ? AND COALESCE(srp_source_scheme_id, '') <> ''", [start]).rows;
    const dependencies = fieldDependencies.concat(schemeDependency);
    return dependencies.some(row => referenceChainReachesScheme(row.source_scheme_id, target, seen));
  }

  function getSchemeOrNull(id) {
    const row = queryOne('SELECT * FROM price_system_schemes WHERE id = ?', [id]);
    return row ? Object.assign({}, row, { sales_channel: String(row.platform || '') }) : null;
  }

  function fieldRequiresQuotationPermission(schemeId, fieldKey, visited) {
    const schemeKey = String(schemeId || '').trim();
    const key = String(fieldKey || '').trim();
    if (!schemeKey || !key) return false;
    const seen = visited || new Set();
    const visitKey = schemeKey + '|' + key;
    if (seen.has(visitKey)) return false;
    seen.add(visitKey);
    if (key === 'srp') {
      const scheme = getSchemeOrNull(schemeKey);
      return !!(scheme && scheme.srp_source_scheme_id && scheme.srp_source_field_key &&
        fieldRequiresQuotationPermission(scheme.srp_source_scheme_id, scheme.srp_source_field_key, seen));
    }
    const field = queryOne(
      'SELECT field_type, sync_quotation, source_scheme_id, source_field_key FROM price_system_fields WHERE scheme_id = ? AND field_key = ? AND is_active = 1',
      [schemeKey, key]
    );
    if (!field) return false;
    if (Number(field.sync_quotation || 0) === 1) return true;
    return field.field_type === 'reference' && !!field.source_scheme_id && !!field.source_field_key &&
      fieldRequiresQuotationPermission(field.source_scheme_id, field.source_field_key, seen);
  }

  function scopedCountryIds(req) {
    const scope = req.currentUserDataScope || {};
    const ids = Array.isArray(scope.countries) ? scope.countries.slice() : [];
    if (Array.isArray(scope.warehouses) && scope.warehouses.length) {
      const rows = query(
        "SELECT DISTINCT country_id FROM warehouses WHERE id IN (" + scope.warehouses.map(() => '?').join(',') + ") AND country_id != ''",
        scope.warehouses
      ).rows;
      rows.forEach(row => { if (row.country_id && !ids.includes(row.country_id)) ids.push(row.country_id); });
    }
    return ids;
  }

  function isCountryRestricted(req) {
    if (typeof needsDataScopeFilter !== 'function' || !needsDataScopeFilter(req)) return false;
    const scope = req.currentUserDataScope || {};
    return !!((scope.countries && scope.countries.length) || (scope.warehouses && scope.warehouses.length));
  }

  function scopedWarehouseNames(req) {
    if (typeof needsDataScopeFilter !== 'function' || !needsDataScopeFilter(req)) return null;
    const scope = req.currentUserDataScope || {};
    if (!Array.isArray(scope.warehouses) || !scope.warehouses.length) return null;
    return query('SELECT name FROM warehouses WHERE id IN (' + scope.warehouses.map(() => '?').join(',') + ')', scope.warehouses).rows.map(row => row.name).filter(Boolean);
  }

  function projectedInboundBatchesBySku(scheme, skuCodes, scopeWarehouseNames, sharedReads = new Map()) {
    const batchesBySku = new Map();
    const countryAliases = wacCountryAliases(scheme, sharedReads);
    for (let offset = 0; offset < skuCodes.length; offset += 400) {
      const chunk = skuCodes.slice(offset, offset + 400);
      let warehouseFilter = '';
      const params = chunk.concat(chunk, countryAliases);
      if (scopeWarehouseNames !== null) {
        if (!scopeWarehouseNames.length) warehouseFilter += ' AND 1 = 0';
        else {
          warehouseFilter += ' AND COALESCE(NULLIF(lb.target_warehouse, \'\'), ci.target_warehouse) IN (' + scopeWarehouseNames.map(() => '?').join(',') + ')';
          params.push(...scopeWarehouseNames);
        }
      }
      const rows = readSharedSchemeRows(sharedReads,
        'WITH ci_skus AS (' +
          'SELECT ci_id, sku_code, SUM(COALESCE(shipped_qty, 0)) AS shipped_qty ' +
          'FROM commercial_invoice_items WHERE sku_code IN (' + chunk.map(() => '?').join(',') + ') GROUP BY ci_id, sku_code' +
        '), arrived AS (' +
          'SELECT lb2.related_ci_id AS ci_id, pli2.sku_code, SUM(COALESCE(pli2.total_qty, 0)) AS arrived_qty ' +
          'FROM logistics_batches lb2 JOIN packing_lists pl2 ON pl2.logistics_batch_id = lb2.id ' +
          'JOIN packing_list_items pli2 ON pli2.pl_id = pl2.id ' +
          'WHERE lb2.logistics_status = \'completed\' AND lb2.related_ci_id IS NOT NULL AND pli2.sku_code IN (' + chunk.map(() => '?').join(',') + ') ' +
          'GROUP BY lb2.related_ci_id, pli2.sku_code' +
        ') ' +
        'SELECT lb.id AS batch_id, lb.batch_no, COALESCE(NULLIF(CAST(lb.actual_arrival_date AS TEXT), \'\'), NULLIF(CAST(lb.eta_date AS TEXT), \'\'), \'\') AS eta_date, COALESCE(NULLIF(lb.target_warehouse, \'\'), ci.target_warehouse) AS warehouse, ' +
          'lb.related_ci_id AS ci_id, ci.ci_no, cs.sku_code, cs.shipped_qty, COALESCE(a.arrived_qty, 0) AS arrived_qty, ' +
          'COALESCE(SUM(pli.total_qty), 0) AS packing_qty ' +
        'FROM logistics_batches lb ' +
        'JOIN commercial_invoices ci ON ci.id = lb.related_ci_id ' +
        'JOIN ci_skus cs ON cs.ci_id = ci.id ' +
        'LEFT JOIN arrived a ON a.ci_id = ci.id AND a.sku_code = cs.sku_code ' +
        'LEFT JOIN packing_lists pl ON pl.logistics_batch_id = lb.id ' +
        'LEFT JOIN packing_list_items pli ON pli.pl_id = pl.id AND pli.sku_code = cs.sku_code ' +
        'WHERE COALESCE(lb.related_ci_id, \'\') <> \'\' ' +
          'AND COALESCE(ci.ci_status, \'\') NOT IN (\'cancelled\', \'void\', \'reversed\', \'作废\') ' +
          'AND LOWER(COALESCE(ci.trade_mode, \'international\')) <> \'domestic\' ' +
          'AND COALESCE(lb.logistics_status, \'\') NOT IN (\'completed\', \'cancelled\', \'void\', \'作废\') ' +
          'AND LOWER(COALESCE(NULLIF(lb.target_country, \'\'), ci.country, \'\')) IN (' + countryAliases.map(() => '?').join(',') + ') ' +
          '' +
          warehouseFilter +
        ' GROUP BY lb.id, lb.batch_no, COALESCE(NULLIF(CAST(lb.actual_arrival_date AS TEXT), \'\'), NULLIF(CAST(lb.eta_date AS TEXT), \'\'), \'\'), COALESCE(NULLIF(lb.target_warehouse, \'\'), ci.target_warehouse), lb.related_ci_id, ci.ci_no, cs.sku_code, cs.shipped_qty, a.arrived_qty ' +
        'ORDER BY lb.eta_date, lb.batch_no',
        params
      ) || [];

      const unbatchedParams = chunk.concat(chunk, countryAliases);
      let unbatchedWarehouseSql = '';
      if (scopeWarehouseNames !== null) {
        if (!scopeWarehouseNames.length) unbatchedWarehouseSql += ' AND 1 = 0';
        else {
          unbatchedWarehouseSql += ' AND ci.target_warehouse IN (' + scopeWarehouseNames.map(() => '?').join(',') + ')';
          unbatchedParams.push(...scopeWarehouseNames);
        }
      }
      const unbatchedRows = readSharedSchemeRows(sharedReads,
        'WITH ci_skus AS (' +
          'SELECT ci_id, sku_code, SUM(COALESCE(shipped_qty, 0)) AS shipped_qty ' +
          'FROM commercial_invoice_items WHERE sku_code IN (' + chunk.map(() => '?').join(',') + ') GROUP BY ci_id, sku_code' +
        '), arrived AS (' +
          'SELECT lb.related_ci_id AS ci_id, pli.sku_code, SUM(COALESCE(pli.total_qty, 0)) AS arrived_qty ' +
          'FROM logistics_batches lb JOIN packing_lists pl ON pl.logistics_batch_id = lb.id ' +
          'JOIN packing_list_items pli ON pli.pl_id = pl.id ' +
          'WHERE lb.logistics_status = \'completed\' AND lb.related_ci_id IS NOT NULL AND pli.sku_code IN (' + chunk.map(() => '?').join(',') + ') ' +
          'GROUP BY lb.related_ci_id, pli.sku_code' +
        ') ' +
        'SELECT ci.id AS ci_id, ci.ci_no, ci.target_warehouse AS warehouse, cs.sku_code, cs.shipped_qty, COALESCE(a.arrived_qty, 0) AS arrived_qty ' +
        'FROM commercial_invoices ci JOIN ci_skus cs ON cs.ci_id = ci.id ' +
        'LEFT JOIN arrived a ON a.ci_id = ci.id AND a.sku_code = cs.sku_code ' +
        'WHERE COALESCE(ci.ci_status, \'\') NOT IN (\'cancelled\', \'void\', \'reversed\', \'作废\') ' +
          'AND LOWER(COALESCE(ci.trade_mode, \'international\')) <> \'domestic\' ' +
          'AND COALESCE(ci.country, \'\') <> \'\' AND COALESCE(ci.target_warehouse, \'\') <> \'\' ' +
          'AND LOWER(COALESCE(ci.country, \'\')) IN (' + countryAliases.map(() => '?').join(',') + ') ' +
          'AND cs.shipped_qty > COALESCE(a.arrived_qty, 0) ' +
          'AND NOT EXISTS (SELECT 1 FROM logistics_batches lb WHERE lb.related_ci_id = ci.id AND COALESCE(lb.logistics_status, \'\') NOT IN (\'completed\', \'cancelled\', \'void\', \'作废\'))' +
          unbatchedWarehouseSql +
        ' ORDER BY ci.ci_no, cs.sku_code',
        unbatchedParams
      ) || [];
      unbatchedRows.forEach(row => {
        const quantity = Math.max(0, (Number(row.shipped_qty) || 0) - (Number(row.arrived_qty) || 0));
        if (quantity <= 0) return;
        const skuCode = String(row.sku_code || '').trim();
        if (!batchesBySku.has(skuCode)) batchesBySku.set(skuCode, []);
        batchesBySku.get(skuCode).push({
          batch_id: 'unbatched:' + String(row.ci_id || '') + ':' + skuCode,
          batch_no: String(row.ci_no || 'CI') + ' (unassigned transit)',
          ci_no: String(row.ci_no || ''),
          warehouse: String(row.warehouse || ''),
          eta_date: '',
          quantity
        });
      });

      const domesticParams = chunk.concat(countryAliases);
      let domesticWarehouseSql = '';
      if (scopeWarehouseNames !== null) {
        if (!scopeWarehouseNames.length) domesticWarehouseSql += ' AND 1 = 0';
        else {
          domesticWarehouseSql += ' AND ci.target_warehouse IN (' + scopeWarehouseNames.map(() => '?').join(',') + ')';
          domesticParams.push(...scopeWarehouseNames);
        }
      }
      const domesticRows = readSharedSchemeRows(sharedReads,
        'WITH ci_skus AS (' +
          'SELECT ci_id, sku_code, SUM(COALESCE(shipped_qty, 0)) AS shipped_qty ' +
          'FROM commercial_invoice_items WHERE sku_code IN (' + chunk.map(() => '?').join(',') + ') GROUP BY ci_id, sku_code' +
        ') ' +
        'SELECT (\'domestic:\' || ci.id) AS batch_id, ci.ci_no AS batch_no, ' +
          'CAST(ci.actual_arrival_date AS TEXT) AS eta_date, ci.target_warehouse AS warehouse, ' +
          'ci.id AS ci_id, ci.ci_no, cs.sku_code, cs.shipped_qty ' +
        'FROM commercial_invoices ci JOIN ci_skus cs ON cs.ci_id = ci.id ' +
        'WHERE LOWER(COALESCE(ci.trade_mode, \'international\')) = \'domestic\' ' +
          'AND COALESCE(ci.ci_status, \'\') NOT IN (\'cancelled\', \'void\', \'reversed\', \'作废\') ' +
          'AND LOWER(COALESCE(ci.ci_logistics_status, \'\')) <> \'completed\' ' +
          'AND COALESCE(ci.country, \'\') <> \'\' AND COALESCE(ci.target_warehouse, \'\') <> \'\' ' +
          'AND LOWER(COALESCE(ci.country, \'\')) IN (' + countryAliases.map(() => '?').join(',') + ') ' +
          '' +
          domesticWarehouseSql +
        ' ORDER BY ci.actual_arrival_date, ci.ci_no',
        domesticParams
      ) || [];
      domesticRows.forEach(row => {
        const quantity = Math.max(0, Number(row.shipped_qty) || 0);
        if (quantity <= 0) return;
        const skuCode = String(row.sku_code || '').trim();
        if (!batchesBySku.has(skuCode)) batchesBySku.set(skuCode, []);
        batchesBySku.get(skuCode).push({
          batch_id: String(row.batch_id || ''),
          batch_no: String(row.batch_no || ''),
          ci_no: String(row.ci_no || ''),
          warehouse: String(row.warehouse || ''),
          eta_date: String(row.eta_date || '').slice(0, 10),
          quantity,
          domestic: true
        });
      });

      const groups = new Map();
      rows.forEach(row => {
        const identity = JSON.stringify([String(row.ci_id || ''), String(row.sku_code || '')]);
        if (!groups.has(identity)) groups.set(identity, []);
        groups.get(identity).push(row);
      });
      groups.forEach(groupRows => {
        const shippedQty = Math.max(0, ...groupRows.map(row => Number(row.shipped_qty) || 0));
        const arrivedQty = Math.max(0, ...groupRows.map(row => Number(row.arrived_qty) || 0));
        let remainingTransitQty = Math.max(0, shippedQty - arrivedQty);
        const knownRows = groupRows
          .filter(row => Number(row.packing_qty) > 0)
          .sort((a, b) => String(a.eta_date || '').localeCompare(String(b.eta_date || '')) || String(a.batch_no || '').localeCompare(String(b.batch_no || '')));
        const missingRows = groupRows.filter(row => !(Number(row.packing_qty) > 0));
        const quantities = new Map();
        const overAllocatedBatchIds = new Set();
        knownRows.forEach(row => {
          const requestedQty = Math.max(0, Number(row.packing_qty) || 0);
          const quantity = Math.min(remainingTransitQty, requestedQty);
          if (quantity > 0) quantities.set(String(row.batch_id), quantity);
          if (requestedQty > quantity) overAllocatedBatchIds.add(String(row.batch_id));
          remainingTransitQty = Math.max(0, remainingTransitQty - quantity);
        });
        if (missingRows.length === 1 && remainingTransitQty > 0) {
          quantities.set(String(missingRows[0].batch_id), remainingTransitQty);
        }
        const unknownBatchIds = new Set(overAllocatedBatchIds);
        if (missingRows.length > 1 && remainingTransitQty > 0) missingRows.forEach(row => unknownBatchIds.add(String(row.batch_id)));
        if (missingRows.length === 0 && remainingTransitQty > 0) {
          const first = groupRows[0];
          const skuCode = String(first.sku_code || '').trim();
          if (skuCode) {
            if (!batchesBySku.has(skuCode)) batchesBySku.set(skuCode, []);
            batchesBySku.get(skuCode).push({
              batch_id: 'unallocated:' + String(first.ci_id || '') + ':' + skuCode,
              batch_no: String(first.ci_no || 'CI') + ' (unallocated transit)',
              ci_no: String(first.ci_no || ''),
              warehouse: String(first.warehouse || ''),
              eta_date: '',
              quantity: 0,
              quantity_unknown: true
            });
          }
        }
        groupRows.forEach(row => {
          const quantity = Number(quantities.get(String(row.batch_id)) || 0);
          const quantityUnknown = unknownBatchIds.has(String(row.batch_id));
          if (quantity <= 0 && !quantityUnknown) return;
          const skuCode = String(row.sku_code || '').trim();
          if (!batchesBySku.has(skuCode)) batchesBySku.set(skuCode, []);
          batchesBySku.get(skuCode).push({
            batch_id: String(row.batch_id || ''),
            batch_no: String(row.batch_no || ''),
            ci_no: String(row.ci_no || ''),
            warehouse: String(row.warehouse || ''),
            eta_date: String(row.eta_date || '').slice(0, 10),
            quantity,
            quantity_unknown: quantityUnknown
          });
        });
      });
    }
    batchesBySku.forEach(rows => rows.sort((a, b) =>
      String(a.eta_date || '').localeCompare(String(b.eta_date || '')) ||
      String(a.batch_no || '').localeCompare(String(b.batch_no || ''))
    ));
    return batchesBySku;
  }

  function wacCountryAliases(scheme, sharedReads) {
    const sql = 'SELECT code FROM countries WHERE name = ?';
    const params = [scheme.country];
    const row = sharedReads ? readSharedSchemeRow(sharedReads, sql, params) : queryOne(sql, params);
    const code = String(row && row.code || '').trim().toUpperCase();
    const aliases = {
      ID: ['ID', 'IND', 'INDONESIA', 'Indonesia', '\u5370\u5c3c', '\u5370\u5ea6\u5c3c\u897f\u4e9a', '\u5370\u5ea6\u5c3c\u897f\u4e9a\u5171\u548c\u56fd'],
      MY: ['MY', 'MALAYSIA', 'Malaysia', '\u9a6c\u6765', '\u9a6c\u6765\u897f\u4e9a'],
      TH: ['TH', 'THAILAND', 'Thailand', '\u6cf0\u56fd'],
      SG: ['SG', 'SINGAPORE', 'Singapore', '\u65b0\u52a0\u5761']
    }[code] || [scheme.country];
    return Array.from(new Set([scheme.country].concat(aliases).map(value => String(value || '').toLowerCase())));
  }

  function latestWacRowsForSkus(req, scheme, skuCodes) {
    const latest = new Map();
    const countryAliases = wacCountryAliases(scheme);
    const warehouses = scopedWarehouseNames(req);
    for (let i = 0; i < skuCodes.length; i += 400) {
      const part = skuCodes.slice(i, i + 400);
      const lookupPart = wacLookupSkuCodes(part);
      let sql = "SELECT wh.id, wh.sku_code, wh.brand, wh.country, wh.warehouse, wh.new_avg_cost, wh.local_currency, wh.ci_no, wh.version_no, wh.confirmed_at, wh.last_inbound_date FROM wac_history wh WHERE wh.sku_code IN (" + lookupPart.map(() => '?').join(',') + ") AND LOWER(wh.country) IN (" + countryAliases.map(() => '?').join(',') + ") AND (COALESCE(wh.brand, '') = '' OR LOWER(wh.brand) = LOWER(?)) AND COALESCE(wh.is_locked, 0) = 1 AND LOWER(COALESCE(wh.confirmation_status, 'confirmed')) NOT IN ('reversed', 'void', 'cancelled') AND wh.confirmed_at IS NOT NULL AND wh.confirmed_at <> ''";
      const params = lookupPart.concat(countryAliases, [scheme.brand]);
      if (warehouses) {
        if (!warehouses.length) sql += ' AND 1 = 0';
        else { sql += ' AND wh.warehouse IN (' + warehouses.map(() => '?').join(',') + ')'; params.push(...warehouses); }
      }
      sql += " ORDER BY COALESCE(NULLIF(wh.confirmed_at, ''), NULLIF(wh.last_inbound_date, ''), wh.created_at) DESC, wh.version_no DESC, wh.created_at DESC";
      query(sql, params).rows.forEach(row => {
        const skuCode = String(row.sku_code || '').trim();
        if (!skuCode || latest.has(skuCode) || row.new_avg_cost == null || String(row.new_avg_cost).trim() === '') return;
        const value = Number(row.new_avg_cost);
        if (!Number.isFinite(value) || value < 0) return;
        const rawCurrency = String(row.local_currency || scheme.currency || '').trim().toUpperCase();
        const resolved = {
          wac_history_id: row.id, value, currency: rawCurrency === 'CNY' ? 'RMB' : rawCurrency,
          warehouse: row.warehouse || '', ci_no: row.ci_no || '', version_no: Number(row.version_no || 0),
          confirmed_at: row.confirmed_at || '', last_inbound_date: String(row.last_inbound_date || '').slice(0, 10)
        };
        latest.set(skuCode, resolved);
        wacAliasCodesForCanonical(skuCode, skuCodes).forEach(aliasCode => {
          if (!latest.has(aliasCode)) latest.set(aliasCode, resolved);
        });
      });
    }
    return latest;
  }

  function createVersion(schemeId, user, note) {
    const scheme = getSchemeOrNull(schemeId);
    if (!scheme) return null;
    const fields = query('SELECT * FROM price_system_fields WHERE scheme_id = ? ORDER BY sort_order, field_name', [schemeId]).rows;
    const values = query('SELECT sku_code, field_key, value, currency FROM price_system_values WHERE scheme_id = ? ORDER BY sku_code, field_key', [schemeId]).rows;
    const landingCosts = query('SELECT * FROM price_system_landing_costs WHERE scheme_id = ? ORDER BY sku_code', [schemeId]).rows;
    const srpValues = query('SELECT * FROM price_system_srp_values WHERE scheme_id = ? ORDER BY sku_code', [schemeId]).rows;
    const previous = queryOne('SELECT MAX(version_no) AS max_version FROM price_system_versions WHERE scheme_id = ?', [schemeId]);
    const versionNo = Number(previous && previous.max_version || 0) + 1;
    const snapshot = { scheme, fields, values, landingCosts, srpValues };
    run(
      'INSERT INTO price_system_versions (id, scheme_id, version_no, snapshot_json, note, created_by, created_by_name) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [genId('psv'), schemeId, versionNo, JSON.stringify(snapshot), String(note || ''), String(user && user.id || ''), String(user && user.name || '')]
    );
    return versionNo;
  }

  function userStamp(req) {
    return { id: req.currentUserId || '', name: req.currentUserName || '' };
  }

  function allowedFormulaVariables(fields, excludeKey) {
    const allowed = new Set(BUILTIN_PRICE_VARIABLES.filter(key => key !== excludeKey));
    (fields || []).forEach(field => {
      if (field && field.field_key && field.field_key !== excludeKey) allowed.add(field.field_key);
    });
    return Array.from(allowed);
  }

  // The built-in SRP field lives on price_system_schemes rather than
  // price_system_fields. Use one definition for initial data, field settings,
  // and live formula previews so references cannot diverge between paths.
  function buildBuiltinSrpField(scheme) {
    const sourceSchemeId = String(scheme && scheme.srp_source_scheme_id || '').trim();
    const sourceFieldKey = String(scheme && scheme.srp_source_field_key || '').trim();
    const isReference = !!(sourceSchemeId && sourceFieldKey);
    return {
      id: 'builtin-srp',
      scheme_id: scheme.id,
      field_key: 'srp',
      field_name: 'SRP',
      field_type: isReference ? 'reference' : 'formula',
      unit: scheme.currency || '',
      display_format: 'amount',
      decimal_places: 2,
      applicable_categories: [],
      formula: String(scheme.srp_formula || ''),
      formula_rules: String(scheme.srp_formula_rules || '{}'),
      source_scheme_id: isReference ? sourceSchemeId : '',
      source_field_key: isReference ? sourceFieldKey : '',
      sync_wac: false,
      sync_quotation: false,
      is_builtin_srp: true,
      sort_order: Number.isFinite(Number(scheme.srp_sort_order)) ? Number(scheme.srp_sort_order) : 999999
    };
  }

  // Follow reference metadata recursively, including a scheme-level SRP.
  // This preserves the original field type through multi-hop channel references.
  function getFormulaFieldDefinition(schemeId, fieldKey) {
    const schemeKey = String(schemeId || '').trim();
    const key = String(fieldKey || '').trim();
    if (!schemeKey || !key) return null;
    const field = queryOne(
      'SELECT field_type, source_scheme_id, source_field_key FROM price_system_fields WHERE scheme_id = ? AND field_key = ? AND is_active = 1',
      [schemeKey, key]
    );
    if (field) return field;
    if (key !== 'srp') return null;
    const scheme = getSchemeOrNull(schemeKey);
    if (!scheme) return null;
    const sourceSchemeId = String(scheme.srp_source_scheme_id || '').trim();
    const sourceFieldKey = String(scheme.srp_source_field_key || '').trim();
    if (sourceSchemeId && sourceFieldKey) {
      return { field_type: 'reference', source_scheme_id: sourceSchemeId, source_field_key: sourceFieldKey };
    }
    return { field_type: 'formula', source_scheme_id: '', source_field_key: '' };
  }

  function resolvePriceSystemReferenceFieldType(schemeId, fieldKey, visited) {
    const schemeKey = String(schemeId || '').trim();
    const key = String(fieldKey || '').trim();
    if (!schemeKey || !key) return '';
    const seen = visited || new Set();
    const visitKey = schemeKey + '|' + key;
    if (seen.has(visitKey)) return '';
    seen.add(visitKey);
    const definition = getFormulaFieldDefinition(schemeKey, key);
    if (!definition) return '';
    const fieldType = String(definition.field_type || '').trim().toLowerCase();
    if (fieldType !== 'reference') return fieldType;
    return resolvePriceSystemReferenceFieldType(definition.source_scheme_id, definition.source_field_key, seen);
  }

  function formulaEvaluationOptions(fields) {
    const sourceTypeCache = new Map();

    function effectiveFieldType(field, visited) {
      if (!field) return '';
      const fieldType = String(field.field_type || '').trim().toLowerCase();
      if (fieldType !== 'reference') return fieldType;

      const resolvedReferenceType = String(field.reference_value_type || '').trim().toLowerCase();
      if (resolvedReferenceType && resolvedReferenceType !== 'reference') return resolvedReferenceType;

      const sourceSchemeId = String(field.source_scheme_id || '').trim();
      const sourceFieldKey = String(field.source_field_key || '').trim();
      if (!sourceSchemeId || !sourceFieldKey) return '';
      const cacheKey = sourceSchemeId + '|' + sourceFieldKey;
      if (sourceTypeCache.has(cacheKey)) return sourceTypeCache.get(cacheKey);
      const seen = visited || new Set();
      if (seen.has(cacheKey)) return '';
      const nextSeen = new Set(seen);
      nextSeen.add(cacheKey);

      const sourceField = getFormulaFieldDefinition(sourceSchemeId, sourceFieldKey);
      const result = effectiveFieldType(sourceField, nextSeen);
      sourceTypeCache.set(cacheKey, result);
      return result;
    }

    return {
      percentVariables: (fields || [])
        .filter(field => field && field.field_key && effectiveFieldType(field, new Set()) === 'percent')
        .map(field => String(field.field_key))
    };
  }

  function formulaUsesLiveExchangeRate(expression, fields) {
    try {
      return getFormulaVariables(normalizeFormulaExpression(expression, fields)).includes('exchange_rate');
    } catch (error) {
      return false;
    }
  }

  // Reuse source scheme metadata during FX dependency inspection and rate preparation only.
  function getFxSourceScheme(id, sourceSchemes) {
    if (!sourceSchemes.has(id)) sourceSchemes.set(id, getSchemeOrNull(id));
    return sourceSchemes.get(id);
  }

  function schemeRequiresLiveExchangeRate(scheme, fields, visited, sourceSchemes = new Map()) {
    if (!scheme) return false;
    const seen = visited || new Set();
    const schemeId = String(scheme.id || '');
    if (!schemeId || seen.has(schemeId)) return false;
    seen.add(schemeId);
    const currentFields = Array.isArray(fields) ? fields : query(
      'SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1',
      [schemeId]
    ).rows;
    const hasOwnFxFormula = currentFields.some(field => {
      const formulas = [field.formula].concat(Object.values(parseFormulaRules(field.formula_rules)));
      return formulas.some(expression => String(expression || '').trim() && formulaUsesLiveExchangeRate(expression, currentFields));
    }) || [scheme.srp_formula].concat(Object.values(parseFormulaRules(scheme.srp_formula_rules))).some(expression =>
      String(expression || '').trim() && formulaUsesLiveExchangeRate(expression, currentFields)
    );
    if (hasOwnFxFormula) return true;
    for (const field of currentFields.filter(item => item && item.field_type === 'reference' && item.source_scheme_id)) {
      const sourceScheme = getFxSourceScheme(field.source_scheme_id, sourceSchemes);
      if (!sourceScheme || seen.has(String(sourceScheme.id || ''))) continue;
      const sourceFields = query(
        'SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1',
        [sourceScheme.id]
      ).rows;
      if (schemeRequiresLiveExchangeRate(sourceScheme, sourceFields, seen, sourceSchemes)) return true;
    }
    return false;
  }

  async function resolveSchemeInventoryRates(scheme, fields, sourceSchemes = new Map()) {
    const currencySet = new Set(['RMB', normalizePriceCurrencyCode(scheme && scheme.currency)]);
    query('SELECT code FROM currencies WHERE status = ?', ['active']).rows.forEach(row => {
      const code = normalizePriceCurrencyCode(row.code);
      if (code) currencySet.add(code);
    });
    query(
      'SELECT DISTINCT currency FROM price_system_values WHERE scheme_id = ? AND currency IS NOT NULL AND currency != ?',
      [scheme.id, '']
    ).rows.forEach(row => {
      const code = normalizePriceCurrencyCode(row.currency);
      if (code) currencySet.add(code);
    });
    (fields || []).filter(field => field && field.field_type === 'reference' && field.source_scheme_id).forEach(field => {
      const sourceScheme = getFxSourceScheme(field.source_scheme_id, sourceSchemes);
      if (sourceScheme && sourceScheme.currency) currencySet.add(normalizePriceCurrencyCode(sourceScheme.currency));
    });
    const currencies = Array.from(currencySet).filter(Boolean);
    const today = new Date().toISOString().split('T')[0];
    if (typeof resolveInventoryCurrencyRates === 'function') {
      try {
        return await resolveInventoryCurrencyRates({
          currencies,
          today,
          fetchImpl: fetchImpl || (typeof fetch === 'function' ? fetch : null)
        });
      } catch (error) {
        // If the shared inventory resolver is temporarily unavailable, use the same
        // exchange_rates cache as a clearly marked fallback rather than breaking the page.
      }
    }
    const rates = {};
    currencies.forEach(currency => {
      if (currency === 'RMB') {
        rates[currency] = { rate: 1, date: today, source: 'base' };
        return;
      }
      const row = queryOne(
        'SELECT rate, rate_date FROM exchange_rates WHERE from_currency = ? AND to_currency = ? ORDER BY rate_date DESC, created_at DESC LIMIT 1',
        [currency, 'RMB']
      );
      const foreignToRmb = Number(row && row.rate);
      rates[currency] = Number.isFinite(foreignToRmb) && foreignToRmb > 0
        ? { rate: 1 / foreignToRmb, date: String(row.rate_date || ''), source: 'fallback' }
        : null;
    });
    return { rates, rate_date: today, used_fallback: true };
  }

  function resolveFormulaExchangeRate(expression, context) {
    const scheme = context.scheme || {};
    const targetCurrency = normalizePriceCurrencyCode(scheme.currency);
    const sku = context.sku || {};
    const skuCode = String(sku.sku_code || context.skuCode || '').trim();
    const fieldMap = context.fieldMap || new Map();
    const storedBySku = context.storedCurrencyBySku || new Map();
    const storedCurrencies = storedBySku.get(skuCode) || {};
    const referenceCurrenciesByField = context.referenceCurrenciesByField || new Map();
    const landingCost = context.landingCost || null;
    const currencies = [];

    function currencyForVariable(key) {
      if (key === 'purchase_price_usd') return 'USD';
      if (key === 'purchase_price_rmb') return 'RMB';
      if (key === 'standard_purchase_price') return normalizePriceCurrencyCode(sku.purchase_currency || targetCurrency);
      if (key === 'landing_cost') return normalizePriceCurrencyCode(landingCost && landingCost.currency || targetCurrency);
      if (key === 'srp') return targetCurrency;
      if (key === 'stock_qty' || key === 'inventory_qty' || key === 'reference_customs_rate' || key === 'exchange_rate') return '';
      const field = fieldMap.get(key);
      if (!field) return '';
      const fieldType = String(field.field_type || '').toLowerCase();
      if (fieldType === 'percent' || fieldType === 'number' || field.display_format === 'percent' || field.reference_value_type === 'percent') return '';
      if (Number(field.sync_wac || 0) === 1) return normalizePriceCurrencyCode(landingCost && landingCost.currency || targetCurrency);
      if (fieldType === 'formula') return normalizePriceCurrencyCode(field.unit || targetCurrency);
      if (fieldType === 'reference') {
        const perSku = referenceCurrenciesByField.get(key);
        return normalizePriceCurrencyCode((perSku && perSku.get(skuCode)) || storedCurrencies[key] || field.unit || targetCurrency);
      }
      return normalizePriceCurrencyCode(storedCurrencies[key] || field.unit || targetCurrency);
    }

    getFormulaVariables(expression).forEach(key => {
      if (key === 'exchange_rate') return;
      const currency = currencyForVariable(key);
      if (currency) currencies.push(currency);
    });
    const uniqueCurrencies = Array.from(new Set(currencies));
    const foreignCurrencies = uniqueCurrencies.filter(currency => currency !== targetCurrency);
    if (foreignCurrencies.length > 1) {
      throw new Error('公式引用了多种不同外币，无法自动确定实时汇率；请拆分公式或统一币种');
    }
    const fromCurrency = foreignCurrencies[0] || (uniqueCurrencies.includes(targetCurrency) ? targetCurrency : '');
    if (!fromCurrency || !targetCurrency) {
      throw new Error('实时汇率需要与一个有币种的金额字段一起使用，例如 FOB * 实时汇率');
    }
    return calculateLiveExchangeRate(fromCurrency, targetCurrency, context.fxRates);
  }

  function storedCurrencyMapForSku(schemeId, skuCode, suppliedCurrencies) {
    const currencyRows = query(
      'SELECT field_key, currency FROM price_system_values WHERE scheme_id = ? AND sku_code = ?',
      [schemeId, skuCode]
    ).rows;
    const values = {};
    currencyRows.forEach(row => {
      const code = normalizePriceCurrencyCode(row.currency);
      if (code) values[row.field_key] = code;
    });
    const supplied = suppliedCurrencies && typeof suppliedCurrencies === 'object' && !Array.isArray(suppliedCurrencies)
      ? suppliedCurrencies
      : {};
    Object.keys(supplied).forEach(key => {
      const code = normalizePriceCurrencyCode(supplied[key]);
      if (code) values[key] = code;
    });
    return new Map([[skuCode, values]]);
  }

  function referenceCurrencyMapForSku(skuCode, suppliedCurrencies) {
    const map = new Map();
    const supplied = suppliedCurrencies && typeof suppliedCurrencies === 'object' && !Array.isArray(suppliedCurrencies)
      ? suppliedCurrencies
      : {};
    Object.keys(supplied).forEach(key => {
      const code = normalizePriceCurrencyCode(supplied[key]);
      if (code) map.set(key, new Map([[skuCode, code]]));
    });
    return map;
  }

  // Share only identical read-only queries inside one authorized scheme-data request.
  // The map is discarded with the request; no persistent or cross-user cache is introduced.
  function readSharedSchemeRows(sharedReads, sql, params) {
    const key = JSON.stringify([sql, params]);
    if (sharedReads.has(key)) return sharedReads.get(key);
    const rows = query(sql, params).rows;
    sharedReads.set(key, rows);
    return rows;
  }

  function readSharedSchemeRow(sharedReads, sql, params = []) {
    const key = JSON.stringify(['one', sql, params]);
    if (sharedReads.has(key)) return sharedReads.get(key);
    const row = queryOne(sql, params);
    sharedReads.set(key, row);
    return row;
  }

  async function getSchemeData(req, res, scheme, detailSku) {
    const requestStartedAt = Date.now();
    const accessStartedAt = Date.now();
    if (!schemeAccess(req, res, scheme)) return;
    const accessCheckMs = Date.now() - accessStartedAt;
    const canViewQuotation = (req.currentUserPermissions || []).includes('*') || (req.currentUserPermissions || []).includes('quotation_view');
    let redragonRefreshMs = 0;
    let redragonRefreshAttempted = false;
    let redragonRefreshSummary = null;
    if (canViewQuotation && String(scheme.brand || '').trim().toLowerCase() === 'redragon') {
      const now = Date.now();
      if (now - lastRedragonCiQuotationRefreshAt >= REDRAGON_CI_QUOTATION_REFRESH_INTERVAL_MS) {
        redragonRefreshAttempted = true;
        lastRedragonCiQuotationRefreshAt = now;
        const refreshStartedAt = Date.now();
        try {
          redragonRefreshSummary = refreshRedragonCiQuotationData({ id: 'system', name: 'System' }, 'Redragon price system refresh');
        } catch (syncError) {
          lastRedragonCiQuotationRefreshAt = 0;
          console.error('[price-system] Redragon CI FOB refresh failed', syncError && syncError.message || syncError);
        } finally {
          redragonRefreshMs = Date.now() - refreshStartedAt;
        }
      }
    }
    const fieldLoadStartedAt = Date.now();
    const sharedReads = new Map();
    const rawFields = readSharedSchemeRows(sharedReads,
      'SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1 ORDER BY sort_order, field_name',
      [scheme.id]
    );
    const fieldCatalogMs = Date.now() - fieldLoadStartedAt;
    const fxStartedAt = Date.now();
    const fxSourceSchemes = new Map();
    const fxRates = schemeRequiresLiveExchangeRate(scheme, rawFields, undefined, fxSourceSchemes)
      ? await resolveSchemeInventoryRates(scheme, rawFields, fxSourceSchemes)
      : null;
    const fxResolveMs = Date.now() - fxStartedAt;
    const cache = new Map();
    const buildStartedAt = Date.now();
    const data = buildSchemeData(req, res, scheme, [], cache, fxRates, detailSku, sharedReads);
    const buildSchemeDataMs = Date.now() - buildStartedAt;
    const responseStartedAt = Date.now();
    if (data && res && typeof res.json === 'function') res.json(data);
    const responseWriteMs = Date.now() - responseStartedAt;
    console.info('[price-system-request-perf]', JSON.stringify({
      scheme_id: scheme.id,
      country: scheme.country,
      brand: scheme.brand,
      sales_channel: scheme.sales_channel || scheme.platform,
      detail_only: !!detailSku,
      sku_count: data && Array.isArray(data.rows) ? data.rows.length : 0,
      field_count: data && Array.isArray(data.fields) ? data.fields.length : 0,
      access_check_ms: accessCheckMs,
      redragon_ci_refresh_attempted: redragonRefreshAttempted,
      redragon_ci_refresh_ms: redragonRefreshMs,
      redragon_ci_source_lines: redragonRefreshSummary && Number(redragonRefreshSummary.source_lines || 0),
      redragon_ci_current_lines: redragonRefreshSummary && Number(redragonRefreshSummary.current_ci_lines || 0),
      redragon_ci_historical_lines: redragonRefreshSummary && Number(redragonRefreshSummary.historical_ci_lines || 0),
      redragon_ci_timings: redragonRefreshSummary && redragonRefreshSummary.timings || null,
      redragon_ci_sync_keys: redragonRefreshSummary && Number(redragonRefreshSummary.keys_synced || 0),
      redragon_price_system_sync_timings: redragonRefreshSummary && redragonRefreshSummary.price_system_sync && redragonRefreshSummary.price_system_sync.timings || null,
      redragon_price_system_sync_updated: redragonRefreshSummary && redragonRefreshSummary.price_system_sync && Number(redragonRefreshSummary.price_system_sync.sku_updated || 0),
      redragon_price_system_sync_schemes: redragonRefreshSummary && redragonRefreshSummary.price_system_sync && Number(redragonRefreshSummary.price_system_sync.schemes_checked || 0),
      redragon_price_system_sync_quote_rows: redragonRefreshSummary && redragonRefreshSummary.price_system_sync && Number(redragonRefreshSummary.price_system_sync.quotation_rows || 0),
      redragon_ci_updated: redragonRefreshSummary && Number(redragonRefreshSummary.updated || 0),
      redragon_ci_inserted: redragonRefreshSummary && Number(redragonRefreshSummary.inserted || 0),
      redragon_ci_deleted: redragonRefreshSummary && Number(redragonRefreshSummary.deleted || 0),
      field_catalog_ms: fieldCatalogMs,
      fx_resolve_ms: fxResolveMs,
      fx_currency_count: fxRates && fxRates.rates ? Object.keys(fxRates.rates).length : 0,
      fx_realtime_count: fxRates && fxRates.rates ? Object.values(fxRates.rates).filter(rate => rate && rate.source === 'realtime').length : 0,
      fx_db_today_count: fxRates && fxRates.rates ? Object.values(fxRates.rates).filter(rate => rate && rate.source === 'db_today').length : 0,
      fx_fallback_count: fxRates && fxRates.rates ? Object.values(fxRates.rates).filter(rate => rate && rate.source === 'fallback').length : 0,
      fx_rate_date: fxRates && fxRates.rate_date || null,
      build_scheme_data_ms: buildSchemeDataMs,
      response_write_ms: responseWriteMs,
      request_total_ms: Date.now() - requestStartedAt
    }));
    return data;
  }

  function buildSchemeData(req, res, scheme, referenceStack, cache, fxRates, detailSku, sharedReads = new Map(), scenario = null) {
    const perfStartedAt = Date.now();
    const perf = {};
    if (!scheme) throw new Error('引用的来源价格方案不存在');
    if (referenceStack.includes(String(scheme.id))) throw new Error('价格方案之间存在循环引用，请检查引用关系');
    if (cache.has(String(scheme.id))) return cache.get(String(scheme.id));
    const rawFields = readSharedSchemeRows(sharedReads,
      'SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1 ORDER BY sort_order, field_name',
      [scheme.id]
    );
    perf.fieldLoadMs = Date.now() - perfStartedAt;
    const params = [scheme.country];
    let warehouseFilter = '';
    let scopeWarehouseNames = null;
    if (typeof needsDataScopeFilter === 'function' && needsDataScopeFilter(req)) {
      const scope = req.currentUserDataScope || {};
      if (Array.isArray(scope.warehouses) && scope.warehouses.length) {
        const names = readSharedSchemeRows(sharedReads,
          'SELECT name FROM warehouses WHERE id IN (' + scope.warehouses.map(() => '?').join(',') + ')',
          scope.warehouses
        ).map(r => r.name).filter(Boolean);
        if (!names.length) {
          warehouseFilter = ' AND 1 = 0';
          scopeWarehouseNames = [];
        } else {
          scopeWarehouseNames = names;
          warehouseFilter = ' AND warehouse IN (' + names.map(() => '?').join(',') + ')';
          params.push(...names);
        }
      }
    }
    const detailSkuFilter = detailSku ? ' AND s.sku_code = ?' : '';
    const skuRows = readSharedSchemeRows(sharedReads,
      'SELECT s.sku_code, s.brand, s.category, s.model, s.purchase_currency, ' +
      's.standard_purchase_price, s.purchase_price_rmb, s.purchase_price_usd, s.reference_customs_rate, ' +
      'COALESCE(i.stock_qty, 0) AS stock_qty, i.last_inbound_date AS last_inbound_date ' +
      'FROM skus s LEFT JOIN (' +
      'SELECT sku_code, SUM(COALESCE(available_qty, 0)) AS stock_qty, MAX(last_inbound_date) AS last_inbound_date ' +
      'FROM inventory WHERE country = ?' + warehouseFilter + ' AND sku_code IN (SELECT sku_code FROM skus WHERE brand = ?) GROUP BY sku_code' +
      ') i ON i.sku_code = s.sku_code WHERE s.brand = ? AND (COALESCE(s.status, \'normal\') NOT IN (\'stopped\', \'discontinued\') OR COALESCE(i.stock_qty, 0) > 0)' + detailSkuFilter + ' ' +
      'ORDER BY CASE WHEN COALESCE(s.category, \'\') = \'\' THEN 1 ELSE 0 END, s.category, s.sku_code',
      params.concat([scheme.brand, scheme.brand], detailSku ? [detailSku] : [])
    );
    perf.skuInventoryMs = Date.now() - perfStartedAt - perf.fieldLoadMs;
    const forecastMetricRows = [];
    const skuCodes = skuRows.map(row => String(row.sku_code || '').trim()).filter(Boolean);
    for (let offset = 0; offset < skuCodes.length; offset += 400) {
      const chunk = skuCodes.slice(offset, offset + 400);
      let forecastWarehouseFilter = '';
      const forecastParams = [scheme.country, ...chunk];
      if (scopeWarehouseNames !== null) {
        if (!scopeWarehouseNames.length) forecastWarehouseFilter += ' AND 1 = 0';
        else {
          forecastWarehouseFilter += ' AND rs.target_warehouse IN (' + scopeWarehouseNames.map(() => '?').join(',') + ')';
          forecastParams.push(...scopeWarehouseNames);
        }
      }
      const forecastRows = query(
        'SELECT rs.sku_code, rs.' + buildPriceSystemForecastAverageColumn(scheme.sales_channel || scheme.platform) + ' AS avg_sales_period, rs.avg_sales_period AS total_avg_sales_period, COALESCE(i.available_qty, 0) AS available_qty ' +
        'FROM replenishment_suggestions rs LEFT JOIN inventory i ON rs.sku_code = i.sku_code AND rs.country = i.country AND rs.target_warehouse = i.warehouse ' +
        'WHERE rs.country = ? AND rs.sku_code IN (' + chunk.map(() => '?').join(',') + ')' +
        forecastWarehouseFilter +
        ' AND rs.target_warehouse NOT IN (SELECT warehouse_name FROM consignment_inventory_lots WHERE warehouse_name IS NOT NULL AND warehouse_name != \'\')' +
        ' AND rs.target_warehouse NOT IN (SELECT name FROM warehouses WHERE LOWER(name) LIKE \'%consign%\' AND status = \'active\')',
        forecastParams
      ).rows;
      forecastMetricRows.push(...forecastRows);
    }
    const forecastMetricBySku = buildForecastMetricMap(forecastMetricRows);
    perf.forecastMs = Date.now() - perfStartedAt - perf.fieldLoadMs - perf.skuInventoryMs;
    const projectionToday = formatLocalYmd(new Date());
    const projectionHistoryEnd = shiftYmd(projectionToday, -1);
    const projectionHistoryStart = shiftYmd(projectionHistoryEnd, -89);
    const weekdaySalesRows = [];
    let salesHistoryQueryMs = 0;
    if (projectionHistoryStart && projectionHistoryEnd && typeof salesOrderDateExpr === 'function' && typeof buildSalesDataScopeFilter === 'function') {
      const salesDate = salesOrderDateExpr('sr.order_date');
      const salesScopeFilter = buildSalesDataScopeFilter(req, 'sr');
      for (let offset = 0; offset < skuCodes.length; offset += 400) {
        const chunk = skuCodes.slice(offset, offset + 400);
        const historyQueryStartedAt = Date.now();
        const historyRows = readSharedSchemeRows(sharedReads,
          `SELECT sr.sku_code, ${salesDate} AS sale_date, SUM(sr.quantity) AS qty
           FROM sales_records sr
           WHERE sr.sku_code IN (${chunk.map(() => '?').join(',')})
             AND sr.country = ?
             AND sr.is_valid_order = 1
             AND sr.order_date >= ? AND sr.order_date <= ?${salesScopeFilter.sql}
           GROUP BY sr.sku_code, ${salesDate}`,
          chunk.concat([scheme.country, projectionHistoryStart, projectionHistoryEnd], salesScopeFilter.params)
        ) || [];
        salesHistoryQueryMs += Date.now() - historyQueryStartedAt;
        weekdaySalesRows.push(...historyRows);
      }
    }
    const salesHistoryWeightStartedAt = Date.now();
    const weekdaySalesWeightsBySku = buildWeekdaySalesWeights(weekdaySalesRows, projectionHistoryStart, projectionHistoryEnd);
    perf.salesHistoryQueryMs = salesHistoryQueryMs;
    perf.salesHistoryWeightBuildMs = Date.now() - salesHistoryWeightStartedAt;
    perf.salesHistoryRowCount = weekdaySalesRows.length;
    perf.salesHistorySkuCount = new Set(weekdaySalesRows.map(row => String(row.sku_code || '').trim()).filter(Boolean)).size;
    perf.salesHistoryMs = Date.now() - perfStartedAt - perf.fieldLoadMs - perf.skuInventoryMs - perf.forecastMs;
    const inboundBatchesBySku = projectedInboundBatchesBySku(scheme, skuCodes, scopeWarehouseNames, sharedReads);
    const unestimatedInboundBatchCountBySku = new Map();
    inboundBatchesBySku.forEach((batches, skuCode) => {
      let count = 0;
      batches.forEach(batch => {
        if (batch.quantity_unknown || !(Number(batch.quantity) > 0) || !String(batch.eta_date || '').trim()) count += 1;
      });
      unestimatedInboundBatchCountBySku.set(skuCode, count);
    });
    perf.inboundProjectionMs = Date.now() - perfStartedAt - perf.fieldLoadMs - perf.skuInventoryMs - perf.forecastMs - perf.salesHistoryMs;
    const salesStatsDaysRow = readSharedSchemeRow(sharedReads, "SELECT value FROM system_config WHERE key = 'sales_stats_days'");
    const forecastStatsDays = Math.max(1, parseInt(salesStatsDaysRow && salesStatsDaysRow.value || '90', 10) || 90);
    const categorySetupStartedAt = Date.now();
    const categoryBySku = primaryCategoryMapForSkus(skuRows, scheme.brand);
    const currentCategories = Array.from(new Set(categoryBySku.values()));
    perf.categorySetupMs = Date.now() - categorySetupStartedAt;
    const canViewQuotation = (req.currentUserPermissions || []).includes('*') || (req.currentUserPermissions || []).includes('quotation_view');
    const fieldMappingStartedAt = Date.now();
    const fields = rawFields.filter(field => canViewQuotation || Number(field.sync_quotation || 0) !== 1).map(field => {
      const categorySettings = remapFieldCategorySettings(field, currentCategories);
      return Object.assign({}, field, {
        applicable_categories: categorySettings.applicable_categories,
        formula_rules: categorySettings.formula_rules,
        sync_wac: Number(field.sync_wac || 0) === 1,
        sync_quotation: Number(field.sync_quotation || 0) === 1
      });
    });
    if (!fields.some(field => field.field_key === 'srp')) {
      fields.push(buildBuiltinSrpField(scheme));
    }
    fields.sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0) || String(a.field_name || '').localeCompare(String(b.field_name || '')));
    perf.fieldMappingMs = Date.now() - fieldMappingStartedAt;
    const detailValueFilter = detailSku ? ' AND sku_code = ?' : '';
    const detailValueParams = detailSku ? [scheme.id, detailSku] : [scheme.id];
    const storedRows = query(
      'SELECT sku_code, field_key, value, currency FROM price_system_values WHERE scheme_id = ?' + detailValueFilter,
      detailValueParams
    ).rows;
    const landingCostRows = query('SELECT * FROM price_system_landing_costs WHERE scheme_id = ?' + detailValueFilter, detailValueParams).rows;
    const landingCostBySku = new Map(landingCostRows.map(row => [row.sku_code, row]));
    const srpRows = query('SELECT sku_code, value FROM price_system_srp_values WHERE scheme_id = ?' + detailValueFilter, detailValueParams).rows;
    const manualSrpBySku = new Map(srpRows.map(row => [row.sku_code, Number(row.value)]));
    const storedBySku = new Map();
    const storedCurrencyBySku = new Map();
    storedRows.forEach(v => {
      if (!storedBySku.has(v.sku_code)) storedBySku.set(v.sku_code, {});
      if (!storedCurrencyBySku.has(v.sku_code)) storedCurrencyBySku.set(v.sku_code, {});
      storedBySku.get(v.sku_code)[v.field_key] = v.value == null ? null : Number(v.value);
      storedCurrencyBySku.get(v.sku_code)[v.field_key] = String(v.currency || '').trim().toUpperCase();
    });
    const fieldMap = new Map(fields.map(f => [f.field_key, f]));
    // The quotation currency field list is scheme metadata; do not filter all fields for every SKU.
    const quotationCurrencyFields = fields.filter(field => Number(field.sync_quotation || 0) === 1 || field.reference_sync_quotation === true);
    const projectedWacCostField = findProjectedWacCostField(fields);
    const referenceValuesByField = new Map();
    const referenceCurrenciesByField = new Map();
    // Resolve reference metadata once per configured field, not once per SKU.
    // Keeping these lookups outside skuRows.map avoids an N+1 query pattern
    // (getSchemeOrNull + getFormulaFieldDefinition for every referenced cell).
    const referenceSetupStartedAt = Date.now();
    const referenceMetadataByField = new Map();
    const referencePerfDetails = [];
    const referenceSchemeLookup = new Map();
    const referenceFieldMetadataCache = new Map();
    fields.filter(field => field.field_type === 'reference').forEach(field => {
      const referenceFieldStartedAt = Date.now();
      const sourceSchemeId = String(field.source_scheme_id || '');
      const sourceSchemeLookupStartedAt = Date.now();
      let sourceScheme = referenceSchemeLookup.get(sourceSchemeId);
      if (sourceScheme === undefined) {
        sourceScheme = getSchemeOrNull(sourceSchemeId) || null;
        referenceSchemeLookup.set(sourceSchemeId, sourceScheme);
      }
      const sourceSchemeLookupMs = Date.now() - sourceSchemeLookupStartedAt;
      if (!sourceScheme) {
        referenceValuesByField.set(field.field_key, new Map());
        referenceMetadataByField.set(field.field_key, { sourceScheme: null, sourceField: null });
        return;
      }
      if (String(sourceScheme.country || '') !== String(scheme.country || '') || String(sourceScheme.brand || '') !== String(scheme.brand || '')) throw new Error('引用来源必须与当前方案属于同一国家和品牌：' + field.field_name);
      if (!schemeAccess(req, res, sourceScheme)) throw new Error('没有权限读取引用来源价格方案：' + sourceScheme.id);
      const sourceCacheHit = cache.has(sourceSchemeId);
      const sourceBuildStartedAt = Date.now();
      const sourceData = scenario
        ? buildSchemeData(req, res, sourceScheme, referenceStack.concat(String(scheme.id)), cache, fxRates, detailSku, sharedReads, scenario)
        : buildSchemeData(req, res, sourceScheme, referenceStack.concat(String(scheme.id)), cache, fxRates, detailSku, sharedReads);
      const sourceBuildMs = Date.now() - sourceBuildStartedAt;
      const sourceFieldKey = String(field.source_field_key || '').trim();
      const sourceField = sourceData.fields.find(item => item.field_key === sourceFieldKey);
      // Reuse source field metadata across references to the same source field.
      const sourceFieldCacheKey = sourceSchemeId + '|' + sourceFieldKey;
      let sourceFieldMetadata = referenceFieldMetadataCache.get(sourceFieldCacheKey);
      let sourceFieldMetadataMs = 0;
      // Raw reference metadata is only consumed by the requested SKU calculation detail.
      // Normal scheme values and formatting already use sourceData and sourceField above.
      if (detailSku && sourceFieldMetadata === undefined) {
        const metadataStartedAt = Date.now();
        sourceFieldMetadata = getFormulaFieldDefinition(field.source_scheme_id, sourceFieldKey);
        sourceFieldMetadataMs = Date.now() - metadataStartedAt;
        referenceFieldMetadataCache.set(sourceFieldCacheKey, sourceFieldMetadata || null);
      }
      referenceMetadataByField.set(field.field_key, { sourceScheme, sourceField: sourceFieldMetadata });
      referencePerfDetails.push({
        field_key: String(field.field_key || ''),
        source_scheme_id: sourceSchemeId,
        source_field_key: sourceFieldKey,
        source_scheme_lookup_ms: sourceSchemeLookupMs,
        source_build_ms: sourceBuildMs,
        source_field_metadata_ms: sourceFieldMetadataMs,
        source_cache_hit: sourceCacheHit,
        source_sku_count: Array.isArray(sourceData.rows) ? sourceData.rows.length : 0,
        elapsed_ms: Date.now() - referenceFieldStartedAt
      });
      if (!sourceField) { referenceValuesByField.set(field.field_key, new Map()); return; }
      const sourceValueType = sourceField.reference_value_type || sourceField.field_type;
      field.reference_value_type = sourceValueType;
      field.reference_sync_quotation = Number(sourceField.sync_quotation || 0) === 1 || sourceField.reference_sync_quotation === true;
      field.display_format = sourceField.display_format || 'auto';
      field.unit = String(sourceField.unit || ((sourceValueType === 'amount' || sourceField.display_format === 'amount') ? (sourceScheme.currency || '') : ''));
      field.decimal_places = sourceField.decimal_places == null ? 2 : sourceField.decimal_places;
      const referenceLookup = buildPriceSystemReferenceLookup(sourceData.rows, sourceFieldKey, sourceScheme.currency, field.reference_sync_quotation);
      referenceValuesByField.set(field.field_key, referenceLookup.valuesBySku);
      referenceCurrenciesByField.set(field.field_key, referenceLookup.currenciesBySku);
    });

    perf.referenceSetupMs = Date.now() - referenceSetupStartedAt;
    perf.referenceCount = referencePerfDetails.length;
    perf.referenceUniqueSourceCount = referenceSchemeLookup.size;
    perf.referenceDetails = referencePerfDetails;
    const formulaOptionsStartedAt = Date.now();
    const formulaOptions = formulaEvaluationOptions(fields);
    const evaluateSchemeFormula = createFormulaEvaluator(formulaOptions);
    perf.formulaOptionsMs = Date.now() - formulaOptionsStartedAt;
    const formulaCompileStartedAt = Date.now();
    // Compile category-specific formula metadata once per scheme load, not once per SKU.
    // This preserves the existing category rules while avoiding repeated JSON parsing,
    // alias normalization and identifier scanning for every row.
    const categoryMetaByField = new Map();
    const fieldCategoryApplicable = (field, category) => {
      const byCategory = categoryMetaByField.get(String(field && field.field_key || ''));
      const meta = byCategory && byCategory.get(String(category || '').trim());
      return meta ? meta.applicable : isCategoryApplicable(field, category);
    };
    fields.forEach(field => {
      const fieldKey = String(field && field.field_key || '');
      const applicableCategories = parseCategories(field && field.applicable_categories);
      const formulaRules = field && field.field_type === 'formula' ? parseFormulaRules(field.formula_rules) : {};
      const hasFormulaRules = Object.keys(formulaRules).length > 0;
      const byCategory = new Map();
      currentCategories.forEach(category => {
        const categoryName = String(category || '').trim();
        const categoryFormula = field.field_type === 'formula'
          ? (hasFormulaRules
            ? (Object.prototype.hasOwnProperty.call(formulaRules, categoryName) ? String(formulaRules[categoryName] || '').trim() || null : null)
            : String(field.formula || '').trim() || null)
          : null;
        const applicable = field.field_type === 'formula' && hasFormulaRules
          ? !!categoryFormula
          : (!applicableCategories.length || applicableCategories.includes(categoryName));
        const expression = categoryFormula ? normalizeFormulaExpression(categoryFormula, fields) : '';
        byCategory.set(categoryName, {
          applicable,
          hasFormulaRules,
          expression,
          variables: expression ? getFormulaVariables(expression) : []
        });
      });
      categoryMetaByField.set(fieldKey, byCategory);
    });
    perf.formulaCompileMs = Date.now() - formulaCompileStartedAt;
    const today = new Date();
    let projectedWacBuildMs = 0;
    let fieldResolutionMs = 0;
    let rowAssemblyMs = 0;
    const rows = skuRows.map(sku => {
      const rowStartedAt = Date.now();
      const skuCode = String(sku.sku_code || '').trim();
      const skuCategory = categoryBySku.get(skuCode) || '未分类';
      const forecastMetric = forecastMetricBySku.get(sku.sku_code) || null;
      const inboundDate = String(sku.last_inbound_date || '').trim();
      let daysSinceLastInbound = null;
      if (inboundDate) {
        const parsedInboundDate = new Date(inboundDate);
        if (!Number.isNaN(parsedInboundDate.getTime())) daysSinceLastInbound = Math.floor((today - parsedInboundDate) / 86400000);
      }
      const stored = storedBySku.get(sku.sku_code) || {};
      const landingCost = scenario&&scenario.sku===sku.sku_code&&scheme.brand===scenario.brand&&scheme.currency===scenario.currency&&wacCountryAliases(scheme,sharedReads).includes(String(scenario.country).trim().toLowerCase())
        ? {value:scenario.value,currency:scenario.currency}
        : landingCostBySku.get(sku.sku_code) || null;
      const base = {
        purchase_price_rmb: Number(sku.purchase_price_rmb || 0),
        purchase_price_usd: Number(sku.purchase_price_usd || 0),
        standard_purchase_price: Number(sku.standard_purchase_price || 0),
        reference_customs_rate: Number(sku.reference_customs_rate || 0),
        landing_cost: landingCost && landingCost.value != null && Number.isFinite(Number(landingCost.value)) ? Number(landingCost.value) : null,
        projected_wac: null,
        stock_qty: Number(sku.stock_qty || 0),
        inventory_qty: Number(sku.stock_qty || 0)
      };
      const resolved = {};
      const resolving = new Set();
      const errors = {};
      const missingInputMessages = {};
      const formulaExchangeRates = {};
      const collectCalculationDetails = !!detailSku && String(sku.sku_code || '').trim() === String(detailSku).trim();
      const calculationDetails = {};

      function resolveField(key) {
        if (Object.prototype.hasOwnProperty.call(resolved, key)) return resolved[key];
        const field = fieldMap.get(key);
        if (!field) return Object.prototype.hasOwnProperty.call(base, key) ? base[key] : 0;
        const categoryMeta = categoryMetaByField.get(key) && categoryMetaByField.get(key).get(skuCategory);
        const categoryFormula = field.field_type === 'formula' ? (categoryMeta && categoryMeta.expression || null) : null;
        if (field.field_type === 'formula' && categoryMeta && categoryMeta.hasFormulaRules && !categoryFormula) { resolved[key] = null; return null; }
        if (!fieldCategoryApplicable(field, skuCategory)) { resolved[key] = 0; return 0; }
        if (field.field_type === 'reference') {
          const sourceValues = referenceValuesByField.get(field.field_key);
          const raw = sourceValues && sourceValues.has(String(sku.sku_code || '').trim()) ? sourceValues.get(String(sku.sku_code || '').trim()) : null;
          resolved[key] = raw == null || !Number.isFinite(Number(raw)) ? null : Number(raw);
          const referenceMetadata = referenceMetadataByField.get(field.field_key) || {};
          const sourceScheme = referenceMetadata.sourceScheme || null;
          const sourceField = referenceMetadata.sourceField || null;
          if (collectCalculationDetails) calculationDetails[key] = {
            kind: 'reference',
            field_name: field.field_name || key,
            source_scheme: sourceScheme ? [sourceScheme.country, sourceScheme.brand, sourceScheme.sales_channel || sourceScheme.platform].filter(Boolean).join(' / ') : '',
            source_field: sourceField && sourceField.field_name || field.source_field_key || '',
            source_sku: String(sku.sku_code || ''),
            result: resolved[key],
            currency: field.unit || scheme.currency || ''
          };
          if (resolved[key] == null) {
            const message = '来源方案中未找到该 SKU 的对应字段值：' + (field.field_name || key);
            errors[key] = message;
            missingInputMessages[key] = [message];
          }
          return resolved[key];
        }
        if (field.field_key === 'srp' && manualSrpBySku.has(sku.sku_code)) { resolved[key] = manualSrpBySku.get(sku.sku_code); return resolved[key]; }
        if (Number(field.sync_wac || 0) === 1) {
          const rawWac = landingCost && landingCost.value != null ? Number(landingCost.value) : null;
          resolved[key] = rawWac !== null && Number.isFinite(rawWac) ? rawWac : null;
          if (collectCalculationDetails) calculationDetails[key] = {
            kind: 'sync_wac',
            field_name: field.field_name || key,
            source: 'WAC 历史记录',
            source_date: landingCost && (landingCost.last_inbound_date || landingCost.confirmed_at) || '',
            source_ci: landingCost && landingCost.ci_no || '',
            source_warehouse: landingCost && landingCost.warehouse || '',
            source_version: landingCost && landingCost.version_no != null ? Number(landingCost.version_no) : null,
            result: resolved[key],
            currency: landingCost && landingCost.currency || scheme.currency || ''
          };
          if (resolved[key] == null) {
            const message = '未找到有效的已确认 WAC，请先补齐成本';
            errors[key] = message;
            missingInputMessages[key] = [message];
          }
          return resolved[key];
        }
        if (Number(field.sync_quotation || 0) === 1) {
          const raw = stored[key];
          resolved[key] = raw == null || raw === '' || !Number.isFinite(Number(raw)) ? null : Number(raw);
          if (collectCalculationDetails) calculationDetails[key] = {
            kind: 'sync_quotation',
            field_name: field.field_name || key,
            source: '报价管理',
            result: resolved[key],
            currency: (storedCurrencyBySku.get(sku.sku_code) || {})[key] || field.unit || scheme.currency || ''
          };
          if (resolved[key] == null) {
            const message = '该 SKU 没有匹配到有效报价：' + (field.field_name || key);
            errors[key] = message;
            missingInputMessages[key] = [message];
          }
          return resolved[key];
        }
        if (field.field_type !== 'formula') {
          const raw = stored[key];
          resolved[key] = raw == null ? 0 : Number(raw);
          if (collectCalculationDetails) calculationDetails[key] = {
            kind: 'manual',
            field_name: field.field_name || key,
            result: resolved[key],
            currency: field.unit || scheme.currency || ''
          };
          return resolved[key];
        }
        if (resolving.has(key)) {
          errors[key] = '公式存在循环引用';
          return 0;
        }
        resolving.add(key);
        let expression = '';
        let usesLiveExchangeRate = false;
        try {
          const vars = Object.assign({}, base, resolved);
          expression = categoryMeta && categoryMeta.expression || '';
          const expressionVariables = categoryMeta && categoryMeta.variables || [];
          usesLiveExchangeRate = expressionVariables.includes('exchange_rate');
          if (usesLiveExchangeRate) {
            const exchangeRateMeta = resolveFormulaExchangeRate(expression, {
              scheme, sku, fieldMap, storedCurrencyBySku, referenceCurrenciesByField, landingCost, fxRates
            });
            formulaExchangeRates[key] = exchangeRateMeta;
            vars.exchange_rate = exchangeRateMeta.rate;
          }
          const missingDependencies = [];
          const missingInputCauses = [];
          expressionVariables.forEach(dep => {
            if (fieldMap.has(dep)) {
              vars[dep] = resolveField(dep);
              const dependencyField = fieldMap.get(dep);
              if (vars[dep] == null && (dependencyField.field_type === 'reference' || dependencyField.field_type === 'formula' || Number(dependencyField.sync_quotation || 0) === 1 || Number(dependencyField.sync_wac || 0) === 1)) {
                missingDependencies.push(dependencyField.field_name || dep);
                const causes = missingInputMessages[dep];
                if (Array.isArray(causes) && causes.length) missingInputCauses.push(...causes);
                else if (errors[dep]) missingInputCauses.push(errors[dep]);
              }
            } else if (dep === 'landing_cost' && vars[dep] == null) {
              missingDependencies.push('最新确认 WAC');
              missingInputCauses.push('未找到有效的已确认 WAC，请先补齐成本');
            } else if (dep === 'projected_wac' && vars[dep] == null) {
              missingDependencies.push('预估 WAC');
              missingInputCauses.push('未找到有效的预估 WAC，请先检查预估成本');
            }
          });
          const uniqueCauses = Array.from(new Set(missingInputCauses.filter(Boolean)));
          resolved[key] = missingDependencies.length ? null : (expression ? evaluateSchemeFormula(expression, vars) : 0);
          if (expression) {
            const builtinNames = {
              purchase_price_rmb: 'SKU 主数据采购价 RMB',
              purchase_price_usd: 'SKU 主数据采购价 USD',
              standard_purchase_price: '标准采购价',
              reference_customs_rate: '参考关税税率',
              landing_cost: 'Landing Cost / 最新确认 WAC',
              projected_wac: '预估 WAC',
              srp: 'SRP',
              stock_qty: '库存数量',
              inventory_qty: '库存数量',
              exchange_rate: '实时汇率'
            };
            const percentSet = new Set(formulaOptions.percentVariables || []);
            expressionVariables.forEach(dep => {
              const dependencyField = fieldMap.get(dep);
              if (dependencyField && (dependencyField.field_type === 'percent' || dependencyField.display_format === 'percent' || String(dependencyField.unit || '').trim() === '%')) percentSet.add(dep);
            });
            if (collectCalculationDetails) {
            const inputs = expressionVariables.map(dep => {
              const dependencyField = fieldMap.get(dep);
              const rawValue = vars[dep] == null ? null : Number(vars[dep]);
              let nested = calculationDetails[dep] || null;
              if (!nested && dep === 'landing_cost') {
                nested = {
                  kind: 'sync_wac',
                  field_name: builtinNames[dep],
                  source: 'WAC 历史记录',
                  source_date: landingCost && (landingCost.last_inbound_date || landingCost.confirmed_at) || '',
                  source_ci: landingCost && landingCost.ci_no || '',
                  source_warehouse: landingCost && landingCost.warehouse || '',
                  source_version: landingCost && landingCost.version_no != null ? Number(landingCost.version_no) : null,
                  result: rawValue,
                  currency: landingCost && landingCost.currency || scheme.currency || ''
                };
              } else if (!nested && dep === 'exchange_rate' && formulaExchangeRates[key]) {
                nested = { kind: 'source', field_name: builtinNames[dep], source: formulaExchangeRates[key].source || '库存总表', result: rawValue, rate: formulaExchangeRates[key].rate };
              } else if (!nested && ['purchase_price_rmb','purchase_price_usd','standard_purchase_price','reference_customs_rate','stock_qty','inventory_qty','projected_wac','srp'].includes(dep)) {
                nested = { kind: 'source', field_name: builtinNames[dep] || dep, source: ['purchase_price_rmb','purchase_price_usd','standard_purchase_price','reference_customs_rate'].includes(dep) ? 'SKU 主数据' : dep === 'stock_qty' || dep === 'inventory_qty' ? '库存总表' : dep === 'projected_wac' ? '预估 WAC 模型' : '价格方案', result: rawValue };
              }
              return {
                key: dep,
                name: dependencyField && dependencyField.field_name || builtinNames[dep] || dep,
                value: rawValue,
                is_percent: percentSet.has(dep),
                display_value: rawValue,
                unit: dependencyField
                  ? (dependencyField.unit || (dependencyField.field_type === 'amount' || dependencyField.display_format === 'amount' ? scheme.currency || '' : ''))
                  : (dep === 'purchase_price_rmb' ? 'RMB' : dep === 'purchase_price_usd' ? 'USD' : ['standard_purchase_price','landing_cost','projected_wac','srp'].includes(dep) ? scheme.currency || '' : (dep === 'stock_qty' || dep === 'inventory_qty' ? 'pcs' : '')),
                nested
              };
            });
            const readableFormula = expression.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, token => {
              if (['MIN', 'MAX', 'ROUND'].includes(token.toUpperCase())) return token.toUpperCase();
              const dependencyField = fieldMap.get(token);
              return dependencyField && dependencyField.field_name || builtinNames[token] || token;
            });
            const substitutedFormula = expression.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, token => {
              if (['MIN', 'MAX', 'ROUND'].includes(token.toUpperCase())) return token.toUpperCase();
              if (!Object.prototype.hasOwnProperty.call(vars, token) || vars[token] == null) return token;
              const rawValue = Number(vars[token]);
              return percentSet.has(token) ? String(rawValue) + '%' : String(rawValue);
            });
            calculationDetails[key] = {
              kind: 'formula',
              field_name: field.field_name || key,
              formula: expression,
              readable_formula: readableFormula,
              substituted_formula: substitutedFormula,
              inputs,
              result: resolved[key],
              error: missingDependencies.length ? ('公式依赖缺失：' + missingDependencies.join('、') + (uniqueCauses.length ? '；' + uniqueCauses.join('；') : '')) : '',
              currency: field.unit || (field.display_format === 'amount' || (field.display_format !== 'number' && field.display_format !== 'percent' && field.field_type === 'formula') ? scheme.currency || '' : ''),
              exchange_rate: formulaExchangeRates[key] || null
            };
            }
          }
          if (missingDependencies.length) {
            errors[key] = '公式依赖的引用字段缺少对应 SKU 数值、自动同步报价或 WAC：' + missingDependencies.join('、') +
              (uniqueCauses.length ? '；具体原因：' + uniqueCauses.join('；') : '');
            missingInputMessages[key] = uniqueCauses.length ? uniqueCauses : ['公式依赖缺失：' + missingDependencies.join('、')];
          }
        } catch (e) {
          errors[key] = e.message;
          resolved[key] = usesLiveExchangeRate ? null : 0;
        }
        resolving.delete(key);
        return resolved[key];
      }

      const costFieldApplies = projectedWacCostField && fieldCategoryApplicable(projectedWacCostField, skuCategory);
      let incomingUnitCost = costFieldApplies ? resolveField(projectedWacCostField.field_key) : null;
      const incomingCostResolutionError = !!(projectedWacCostField && errors[projectedWacCostField.field_key]);
      const incomingCostManualMissing = !!(projectedWacCostField && costFieldApplies &&
        projectedWacCostField.field_type !== 'formula' &&
        projectedWacCostField.field_type !== 'reference' &&
        Number(projectedWacCostField.sync_quotation || 0) !== 1 &&
        stored[projectedWacCostField.field_key] == null);
      if (incomingCostResolutionError || incomingCostManualMissing) incomingUnitCost = null;
      const currentWacCurrency = normalizePriceCurrencyCode(landingCost && landingCost.currency || scheme.currency);
      const skuCodeForCostCurrency = String(sku.sku_code || '').trim();
      const incomingReferenceCurrencyMap = projectedWacCostField && referenceCurrenciesByField.get(projectedWacCostField.field_key);
      const incomingStoredCurrencies = storedCurrencyBySku.get(sku.sku_code) || {};
      const incomingCostCurrency = normalizePriceCurrencyCode(
        (incomingReferenceCurrencyMap && incomingReferenceCurrencyMap.get(skuCodeForCostCurrency)) ||
        incomingStoredCurrencies[projectedWacCostField && projectedWacCostField.field_key] ||
        (projectedWacCostField && projectedWacCostField.unit) ||
        scheme.currency
      );
      const skuInboundBatches = inboundBatchesBySku.get(skuCode) || [];
      const unestimatedBatchCount = unestimatedInboundBatchCountBySku.get(skuCode) || 0;
      const currencyMismatch = !!(currentWacCurrency && incomingCostCurrency && currentWacCurrency !== incomingCostCurrency);
      const projection = simulateProjectedWac({
        startDate: projectionToday,
        currentStockQty: Number(sku.stock_qty || 0),
        currentWac: landingCost && landingCost.value != null ? Number(landingCost.value) : null,
        monthlyForecast: forecastMetric ? Number(forecastMetric.total_avg_sales_period || 0) : null,
        incomingUnitCost: currencyMismatch ? null : incomingUnitCost,
        weekdayWeights: weekdaySalesWeightsBySku.get(String(sku.sku_code || '').trim()),
        batches: skuInboundBatches
      });
      if (currencyMismatch) projection.reason = 'currency_mismatch';
      else if (!projectedWacCostField) projection.reason = 'missing_incoming_cost_field';
      else if (!costFieldApplies) projection.reason = 'cost_field_not_applicable';
      else if (incomingCostResolutionError) projection.reason = 'incoming_cost_unavailable';
      if (unestimatedBatchCount > 0) {
        projection.reason = 'incomplete_inbound_batch_data';
        projection.projected_wac = null;
        projection.next_projected_wac = null;
      }
      projection.currency = currentWacCurrency || incomingCostCurrency || scheme.currency || '';
      projection.cost_field_key = projectedWacCostField ? projectedWacCostField.field_key : '';
      projection.cost_field_name = projectedWacCostField ? projectedWacCostField.field_name : '';
      projection.history_start_date = projectionHistoryStart;
      projection.history_end_date = projectionHistoryEnd;
      projection.history_days = 90;
      projection.unestimated_batch_count = unestimatedBatchCount;
      projection.inbound_batches = skuInboundBatches;
      projection.inbound_batch_count = skuInboundBatches.length;
      base.projected_wac = projection.projected_wac;
      projectedWacBuildMs += Date.now() - rowStartedAt;
      const fieldResolutionStartedAt = Date.now();

      const values = {};
      fields.forEach(field => {
        if (!fieldCategoryApplicable(field, skuCategory)) values[field.field_key] = null;
        else if (Number(field.sync_wac || 0) === 1) values[field.field_key] = resolveField(field.field_key);
        else if (field.field_type === 'formula' || field.field_type === 'reference') values[field.field_key] = resolveField(field.field_key);
        else {
          values[field.field_key] = stored[field.field_key] == null ? null : Number(stored[field.field_key]);
          if (detailSku && String(sku.sku_code || '').trim() === String(detailSku).trim()) resolveField(field.field_key);
        }
      });

      let srp = null;
      let srpSource = '';
      if (manualSrpBySku.has(sku.sku_code)) { srp = manualSrpBySku.get(sku.sku_code); srpSource = 'manual'; }
      else if (fieldMap.has('srp') && fieldMap.get('srp').field_type === 'reference') {
        srp = resolveField('srp'); srpSource = 'reference';
      } else if (fieldMap.has('srp') && String(fieldMap.get('srp').formula || '').trim()) {
        srp = resolveField('srp'); srpSource = 'formula';
      }
      values.srp = srp;
      fieldResolutionMs += Date.now() - fieldResolutionStartedAt;
      const rowAssemblyStartedAt = Date.now();
      const valueCurrencies = {};
      const storedCurrenciesForSku = storedCurrencyBySku.get(sku.sku_code) || {};
      quotationCurrencyFields.forEach(field => {
        if (field.reference_sync_quotation === true) {
          const referenceCurrencies = referenceCurrenciesByField.get(field.field_key);
          valueCurrencies[field.field_key] = (referenceCurrencies && referenceCurrencies.get(skuCode)) || '';
        } else {
          valueCurrencies[field.field_key] = storedCurrenciesForSku[field.field_key] || '';
        }
      });
      const resultRow = {
        sku_code: sku.sku_code, brand: sku.brand || '', category: skuCategory, model: sku.model || '',
        stock_qty: Number(sku.stock_qty || 0),
        forecast_avg_sales: forecastMetric ? Number(forecastMetric.avg_sales_period || 0) : null,
        available_turnover: forecastMetric ? forecastMetric.available_turnover : null,
        days_since_last_inbound: daysSinceLastInbound,
        last_inbound_date: inboundDate,
        purchase_currency: sku.purchase_currency || '',
        landing_cost: landingCost ? { wac_history_id:landingCost.wac_history_id, value:Number(landingCost.value), currency:landingCost.currency||scheme.currency||'', warehouse:landingCost.warehouse||'', ci_no:landingCost.ci_no||'', version_no:Number(landingCost.version_no||0), confirmed_at:landingCost.confirmed_at||'', last_inbound_date:landingCost.last_inbound_date||'' } : null,
        projected_wac: projection.projected_wac,
        projected_wac_meta: projection,
        values, value_currencies: valueCurrencies, formula_context: Object.assign({}, base, values), formula_exchange_rates: formulaExchangeRates, calculation_details: collectCalculationDetails ? calculationDetails : undefined, srp, srp_source:srpSource, formula_errors:errors
      };
      rowAssemblyMs += Date.now() - rowAssemblyStartedAt;
      return resultRow;
    });

    const formulaFxStartedAt = Date.now();
    const formulaFx = summarizeFormulaExchangeRates(fields, rows);
    perf.formulaFxSummaryMs = Date.now() - formulaFxStartedAt;
    perf.formulaAndRowsMs = Date.now() - perfStartedAt - perf.fieldLoadMs - perf.skuInventoryMs - perf.forecastMs - perf.salesHistoryMs - perf.inboundProjectionMs;
    perf.totalMs = Date.now() - perfStartedAt;
    perf.projectedWacBuildMs = projectedWacBuildMs;
    perf.fieldResolutionMs = fieldResolutionMs;
    perf.rowAssemblyMs = rowAssemblyMs;
    perf.categorySetupMs = perf.categorySetupMs || 0;
    perf.fieldMappingMs = perf.fieldMappingMs || 0;
    perf.referenceSetupMs = perf.referenceSetupMs || 0;
    perf.formulaOptionsMs = perf.formulaOptionsMs || 0;
    perf.formulaCompileMs = perf.formulaCompileMs || 0;
    perf.formulaFxSummaryMs = perf.formulaFxSummaryMs || 0;
    console.info('[price-system-perf]', JSON.stringify({ scheme_id: scheme.id, country: scheme.country, brand: scheme.brand, sales_channel: scheme.sales_channel || scheme.platform, sku_count: skuRows.length, field_count: fields.length, detail_only: !!detailSku, ...perf }));
    const result = { scheme, fields, rows, forecast_stats_days: forecastStatsDays, formula_fx: formulaFx };
    cache.set(String(scheme.id), result);
    return result;
  }

  // Read-only cost scenarios. Never invoke quotation sync or persist scenario results.
  app.post('/api/price-system/wac-impact',canRead,canViewWac,asyncHandler(async(req,res)=>{
    const {brand,country,currency,schemeId,sku,prior,next}=req.body||{};
    res.set('Cache-Control','private, no-store');
    const schemes=listSchemesForUser(req).filter(s=>s.brand===brand&&s.currency===currency&&wacCountryAliases(s).includes(String(country||'').trim().toLowerCase()));
    if(!schemeId)return res.json({choices:schemes.map(s=>({id:s.id,label:[s.platform,s.shop_name].filter(Boolean).join(' · ')}))});
    const scheme=schemes.find(s=>s.id===schemeId);
    if(!scheme)return res.status(403).json({error:'Scheme unavailable'});
    if(!schemeAccess(req,res,scheme))return;
    if(typeof sku!=='string'||!sku||sku.length>180||![prior,next].every(v=>Number.isFinite(v)&&v>0))return res.status(400).json({error:'Missing WAC'});
    const reads=new Map();
    const raw=readSharedSchemeRows(reads,'SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1 ORDER BY sort_order, field_name',[scheme.id]);
    const sources=new Map();
    const fx=schemeRequiresLiveExchangeRate(scheme,raw,undefined,sources)?await resolveSchemeInventoryRates(scheme,raw,sources):null;
    const runScenario=value=>buildSchemeData(req,res,scheme,[],new Map(),fx,sku,reads,{sku,value,currency,brand,country});
    const before=runScenario(prior),after=runScenario(next);
    const read=(d,k)=>{const r=d.rows.find(x=>x.sku_code===sku);return r&&!r.formula_errors?.[k]&&Number.isFinite(r.values[k])?r.values[k]:null};
    const changes=before.fields.filter(f=>f.field_type==='formula'&&/wac/i.test(f.field_name)&&/profit rate/i.test(f.field_name)&&!/forecast/i.test(f.field_name))
      .map(f=>({name:f.field_name,before:read(before,f.field_key),after:read(after,f.field_key)})).filter(x=>x.before!=null&&x.after!=null);
    res.json({changes});
  }));

  app.get('/api/price-system/schemes', canRead, asyncHandler((req, res) => {
    res.json(listSchemesForUser(req));
  }));

  app.post('/api/price-system/schemes', canWrite, asyncHandler((req, res) => {
    try {
      const country = String(req.body.country || '').trim();
      const brand = String(req.body.brand || '').trim();
      const platform = String(req.body.sales_channel || req.body.platform || '').trim();
      const shopName = String(req.body.shop_name || '').trim();
      if (!country || !brand || !platform) return res.status(400).json({ error: '国家、品牌和销售渠道不能为空' });
      const countryRow = queryOne('SELECT id, default_currency FROM countries WHERE name = ? AND status = ?', [country, 'active']);
      if (!countryRow) return res.status(400).json({ error: '请选择有效国家' });
      if (typeof needsDataScopeFilter === 'function' && needsDataScopeFilter(req)) {
        const scope = req.currentUserDataScope || {};
        if (isCountryRestricted(req) && !scopedCountryIds(req).includes(countryRow.id)) {
          return res.status(403).json({ error: '没有在该国家创建价格方案的权限' });
        }
        if (Array.isArray(scope.brands) && scope.brands.length && !scope.brands.includes(brand)) {
          return res.status(403).json({ error: '没有在该品牌创建价格方案的权限' });
        }
      }
      const brandRow = queryOne('SELECT COUNT(*) AS count FROM skus WHERE brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')', [brand]);
      if (!brandRow || Number(brandRow.count || 0) === 0) return res.status(400).json({ error: '品牌下没有 SKU 主数据' });
      const duplicate = queryOne(
        'SELECT id FROM price_system_schemes WHERE country = ? AND brand = ? AND platform = ? AND shop_name = ?',
        [country, brand, platform, shopName]
      );
      if (duplicate) return res.status(409).json({ error: '该国家、品牌、销售渠道和店铺已存在价格方案' });
      const id = genId('ps');
      run(
        'INSERT INTO price_system_schemes (id, country, brand, platform, shop_name, currency, status, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, country, brand, platform, shopName, String(req.body.currency || countryRow.default_currency || '').trim().toUpperCase(), 'active', String(req.body.notes || ''), req.currentUserId || '']
      );
      createVersion(id, userStamp(req), '创建价格方案');
      const schemeSkuKeys = query('SELECT sku_code, brand FROM skus WHERE brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')', [brand]).rows.map(row => ({ sku_code: row.sku_code, brand: row.brand || brand, country }));
      syncPriceSystemLandingCostsForWacKeys(schemeSkuKeys, userStamp(req), 'New price scheme initial WAC sync');
      res.json(getSchemeOrNull(id));
    } catch (e) {
      res.status(500).json({ error: e.message || '创建价格方案失败' });
    }
  }));

  app.post('/api/price-system/schemes/:id/copy', canWrite, asyncHandler((req, res) => {
    try {
      const source = getSchemeOrNull(req.params.id);
      if (!schemeAccess(req, res, source)) return;
      if (String(source.status || '').toLowerCase() !== 'active') return res.status(400).json({ error: '只能复制启用中的价格方案' });

      const country = String(req.body.country || '').trim();
      const brand = String(req.body.brand || '').trim();
      const platform = String(req.body.sales_channel || req.body.platform || '').trim();
      const shopName = String(req.body.shop_name || '').trim();
      if (!country || !brand || !platform) return res.status(400).json({ error: '国家、品牌和销售渠道不能为空' });

      const countryRow = queryOne('SELECT id, default_currency FROM countries WHERE name = ? AND status = ?', [country, 'active']);
      if (!countryRow) return res.status(400).json({ error: '请选择有效国家' });
      if (typeof needsDataScopeFilter === 'function' && needsDataScopeFilter(req)) {
        const scope = req.currentUserDataScope || {};
        if (isCountryRestricted(req) && !scopedCountryIds(req).includes(countryRow.id)) {
          return res.status(403).json({ error: '没有在该国家创建价格方案的权限' });
        }
        if (Array.isArray(scope.brands) && scope.brands.length && !scope.brands.includes(brand)) {
          return res.status(403).json({ error: '没有在该品牌创建价格方案的权限' });
        }
      }
      const targetSkuRows = query('SELECT sku_code, brand, category FROM skus WHERE brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')', [brand]).rows;
      if (!targetSkuRows.length) return res.status(400).json({ error: '品牌下没有 SKU 主数据' });
      const targetCategories = Array.from(new Set(primaryCategoryMapForSkus(targetSkuRows).values())).sort((a, b) => a.localeCompare(b));
      const duplicate = queryOne(
        'SELECT id FROM price_system_schemes WHERE country = ? AND brand = ? AND platform = ? AND shop_name = ?',
        [country, brand, platform, shopName]
      );
      if (duplicate) return res.status(409).json({ error: '该国家、品牌、销售渠道和店铺已存在价格方案' });

      const id = genId('ps');
      const sourceFields = query(
        'SELECT * FROM price_system_fields WHERE scheme_id = ? ORDER BY sort_order, field_name, id',
        [source.id]
      ).rows;
      if (sourceFields.some(field => Number(field.sync_quotation || 0) === 1) && !(req.currentUserPermissions || []).includes('*') && !(req.currentUserPermissions || []).includes('quotation_view')) return res.status(403).json({ error: '复制包含自动同步报价字段的方案需要报价管理查看权限' });
      const sameReferenceScope = String(source.country || '') === country && String(source.brand || '') === brand;
      const sourceHasSrpReference = !!(String(source.srp_source_scheme_id || '').trim() && String(source.srp_source_field_key || '').trim());
      const srpReferenceDetached = sourceHasSrpReference && !sameReferenceScope;
      const detachedReferenceFields = sameReferenceScope ? [] : sourceFields
        .filter(field => field.field_type === 'reference')
        .map(field => String(field.field_key || field.field_name || '').trim())
        .filter(Boolean);
      const copiedFields = buildCopiedFieldRows(sourceFields, id, genId, targetCategories, {
        detachReferences: !sameReferenceScope,
        resolveReferenceType: field => resolvePriceSystemReferenceFieldType(source.id, field.field_key)
      });
      const copiedSrpFormula = srpReferenceDetached ? '' : String(source.srp_formula || '');
      const copiedSrpFormulaRules = srpReferenceDetached ? '{}' : String(source.srp_formula_rules || '{}');
      transaction(() => {
        run(
          'INSERT INTO price_system_schemes (id, country, brand, platform, shop_name, currency, status, srp_formula, srp_formula_rules, srp_source_scheme_id, srp_source_field_key, srp_sort_order, freeze_field_key, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [id, country, brand, platform, shopName, String(req.body.currency || countryRow.default_currency || '').trim().toUpperCase(), 'active', copiedSrpFormula, copiedSrpFormulaRules, sameReferenceScope ? String(source.srp_source_scheme_id || '') : '', sameReferenceScope ? String(source.srp_source_field_key || '') : '', Number(source.srp_sort_order == null ? 999999 : source.srp_sort_order), String(source.freeze_field_key || '__sku'), String(req.body.notes || ''), req.currentUserId || '']
        );
        copiedFields.forEach(field => {
          run(
            'INSERT INTO price_system_fields (id, scheme_id, field_key, field_name, field_type, unit, applicable_categories, formula, formula_rules, display_format, decimal_places, sync_wac, sync_quotation, source_scheme_id, source_field_key, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [field.id, field.scheme_id, field.field_key, field.field_name, field.field_type, field.unit, field.applicable_categories, field.formula, field.formula_rules, field.display_format, field.decimal_places, field.sync_wac, field.sync_quotation, field.source_scheme_id, field.source_field_key, field.sort_order, field.is_active]
          );
        });
        createVersion(id, userStamp(req), '从价格方案复制配置：' + String(source.country || '') + ' / ' + String(source.brand || '') + ' / ' + String(source.platform || ''));
      });

      // Copy only reusable configuration. SKU-specific fees, manual SRP overrides and old WAC links
      // remain independent; the new scheme gets a fresh WAC sync for its destination country.
      const schemeSkuKeys = targetSkuRows
        .map(row => ({ sku_code: row.sku_code, brand: row.brand || brand, country }));
      syncPriceSystemLandingCostsForWacKeys(schemeSkuKeys, userStamp(req), 'Copied price scheme initial WAC sync');
      syncPriceSystemQuotationForKeys(schemeSkuKeys, userStamp(req), 'Copied price scheme initial quotation sync');
      res.status(201).json(Object.assign({}, getSchemeOrNull(id), {
        detached_reference_fields: detachedReferenceFields,
        srp_reference_detached: srpReferenceDetached
      }));
    } catch (e) {
      res.status(500).json({ error: e.message || '复制价格方案失败' });
    }
  }));

  app.get('/api/price-system/schemes/:id/fields', canRead, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const canViewQuotation = (req.currentUserPermissions || []).includes('*') || (req.currentUserPermissions || []).includes('quotation_view');
    const fields = query('SELECT id, scheme_id, field_key, field_name, field_type, unit, applicable_categories, formula, formula_rules, display_format, decimal_places, sync_wac, sync_quotation, source_scheme_id, source_field_key, sort_order FROM price_system_fields WHERE scheme_id = ? AND is_active = 1 ORDER BY sort_order, field_name', [scheme.id]).rows
      .filter(field => canViewQuotation || !fieldRequiresQuotationPermission(scheme.id, field.field_key))
      .map(field => Object.assign({}, field, { sync_wac: Number(field.sync_wac || 0) === 1, sync_quotation: Number(field.sync_quotation || 0) === 1 }));
    if (!fields.some(field => field.field_key === 'srp')) {
      fields.push(buildBuiltinSrpField(scheme));
    }
    if (!canViewQuotation && fieldRequiresQuotationPermission(scheme.id, 'srp')) {
      const srpIndex = fields.findIndex(field => field.field_key === 'srp');
      if (srpIndex >= 0) fields.splice(srpIndex, 1);
    }
    res.json({ scheme, fields });
  }));

  app.post('/api/price-system/schemes/:id/fields/copy', canWrite, asyncHandler((req, res) => {
    try {
      const target = getSchemeOrNull(req.params.id);
      if (!schemeAccess(req, res, target)) return;
      if (String(target.status || '').toLowerCase() !== 'active') return res.status(400).json({ error: '目标价格方案已停用，不能复制字段' });

      const sourceId = String(req.body && req.body.source_scheme_id || '').trim();
      if (!sourceId) return res.status(400).json({ error: '请选择来源价格方案' });
      if (sourceId === String(target.id)) return res.status(400).json({ error: '不能从当前价格方案复制字段' });
      const source = getSchemeOrNull(sourceId);
      if (!schemeAccess(req, res, source)) return;
      if (String(source.status || '').toLowerCase() !== 'active') return res.status(400).json({ error: '只能从启用中的价格方案复制字段' });
      const sameReferenceScope = String(source.country || '') === String(target.country || '') && String(source.brand || '') === String(target.brand || '');

      const requestedKeys = Array.isArray(req.body && req.body.field_keys)
        ? Array.from(new Set(req.body.field_keys.map(value => String(value || '').trim()).filter(Boolean)))
        : [];
      if (!requestedKeys.length) return res.status(400).json({ error: '请至少选择一个要复制的字段' });

      const sourceFields = query(
        'SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1 ORDER BY sort_order, field_name, id',
        [source.id]
      ).rows;
      const targetFields = query(
        'SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1 ORDER BY sort_order, field_name, id',
        [target.id]
      ).rows;
      let plan;
      try {
        plan = buildPriceSystemFieldCopyPlan({
          sourceFields,
          targetFields,
          sourceScheme: source,
          targetScheme: target,
          fieldKeys: requestedKeys
        });
      } catch (error) {
        return res.status(400).json({ error: error.message || '来源方案字段公式无法解析' });
      }
      if (plan.unknownFieldKeys.length) return res.status(400).json({ error: '来源方案中找不到字段：' + plan.unknownFieldKeys.join('、') });
      if (plan.missingDependencies.length) {
        return res.status(409).json({
          error: '所选公式依赖以下字段，但来源方案中不存在，无法安全复制：' + plan.missingDependencies.join('、'),
          missing_dependencies: plan.missingDependencies
        });
      }

      const permissions = req.currentUserPermissions || [];
      const canViewQuotation = permissions.includes('*') || permissions.includes('quotation_view');
      const quoteSensitiveFields = plan.fields.filter(field => sameReferenceScope || field.field_type !== 'reference');
      if (!canViewQuotation && quoteSensitiveFields.some(field => fieldRequiresQuotationPermission(source.id, field.field_key))) {
        return res.status(403).json({ error: '复制包含自动同步报价或引用报价的字段需要报价管理查看权限' });
      }
      if (!permissions.includes('*') && !permissions.includes('inbound_view') && plan.fields.some(field => Number(field.sync_wac || 0) === 1)) {
        return res.status(403).json({ error: '复制 WAC 自动同步字段需要入库查看权限' });
      }

      const targetHasWac = targetFields.some(field => Number(field.sync_wac || 0) === 1);
      const targetHasQuotation = targetFields.some(field => Number(field.sync_quotation || 0) === 1);
      const autoIncluded = new Set(plan.autoIncludedKeys);
      const skippedFields = plan.skippedFields.slice();
      const copiedSourceFields = [];
      for (const field of plan.fields) {
        let reason = '';
        if (Number(field.sync_wac || 0) === 1 && targetHasWac) reason = 'wac_field_exists';
        else if (Number(field.sync_quotation || 0) === 1 && targetHasQuotation) reason = 'quotation_field_exists';
        if (!reason) {
          copiedSourceFields.push(field);
          continue;
        }
        const fieldKey = String(field.field_key || '');
        const isFormulaDependency = plan.fields.some(other => {
          if (String(other.field_key || '') === fieldKey || String(other.field_type || '') !== 'formula') return false;
          const expressions = [other.formula].concat(Object.values(parseFormulaRules(other.formula_rules)));
          return expressions.some(expression => String(expression || '').trim() &&
            getFormulaVariables(normalizeFormulaExpression(expression, sourceFields)).includes(fieldKey));
        });
        const isSrpDependency = !!(plan.includeSrp && !String(source.srp_source_scheme_id || '').trim() &&
          [source.srp_formula].concat(Object.values(parseFormulaRules(source.srp_formula_rules)))
            .some(expression => String(expression || '').trim() &&
              getFormulaVariables(normalizeFormulaExpression(expression, sourceFields)).includes(fieldKey)));
        if (autoIncluded.has(fieldKey) || isFormulaDependency || isSrpDependency) {
          return res.status(409).json({ error: '公式依赖字段 ' + String(field.field_name || field.field_key) + ' 与目标方案现有的自动同步字段设置冲突，请先调整目标方案后再复制' });
        }
        skippedFields.push({ field_key: field.field_key, reason });
      }

      const targetSkuRows = query('SELECT sku_code, brand, category FROM skus WHERE brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')', [target.brand]).rows;
      if (!targetSkuRows.length) return res.status(400).json({ error: '目标品牌下没有 SKU 主数据' });
      const targetCategories = Array.from(new Set(primaryCategoryMapForSkus(targetSkuRows).values())).sort((a, b) => a.localeCompare(b));
      const detachedReferenceFields = sameReferenceScope ? [] : copiedSourceFields
        .filter(field => field.field_type === 'reference')
        .map(field => String(field.field_key || field.field_name || '').trim())
        .filter(Boolean);
      const copiedRows = buildCopiedFieldRows(copiedSourceFields, target.id, genId, targetCategories, {
        detachReferences: !sameReferenceScope,
        resolveReferenceType: field => resolvePriceSystemReferenceFieldType(source.id, field.field_key)
      });
      const maxSortOrder = targetFields.reduce((max, field) => Math.max(max, Number(field.sort_order || 0)), Number(target.srp_sort_order == null ? 999999 : target.srp_sort_order));
      copiedRows.forEach((field, index) => { field.sort_order = maxSortOrder + (index + 1) * 10; });

      const sourceSrpIsReference = !!(String(source.srp_source_scheme_id || '').trim() && String(source.srp_source_field_key || '').trim());
      const srpReferenceDetached = !!(plan.includeSrp && sourceSrpIsReference && !sameReferenceScope);
      const copySrp = !!plan.includeSrp && !srpReferenceDetached;
      if (srpReferenceDetached) skippedFields.push({ field_key: 'srp', reason: 'cross_scope_reference_detached' });
      const srpSettings = copySrp
        ? remapFieldCategorySettings({ applicable_categories: '[]', formula_rules: source.srp_formula_rules || '{}' }, targetCategories)
        : null;
      const formulaFields = targetFields.concat(copiedRows);
      const formulaOptions = formulaEvaluationOptions(formulaFields);
      try {
        copiedRows.filter(field => field.field_type === 'formula').forEach(field => {
          const rules = parseFormulaRules(field.formula_rules);
          const expressions = Object.values(rules).length ? Object.values(rules) : [field.formula];
          expressions.forEach(expression => {
            if (!String(expression || '').trim()) return;
            validateFormula(normalizeFormulaExpression(expression, formulaFields), allowedFormulaVariables(formulaFields, field.field_key), formulaOptions);
          });
        });
        if (copySrp && !String(source.srp_source_scheme_id || '').trim()) {
          const srpRules = srpSettings && srpSettings.formula_rules || {};
          const expressions = Object.values(srpRules).length ? Object.values(srpRules) : [source.srp_formula];
          expressions.forEach(expression => {
            if (!String(expression || '').trim()) return;
            validateFormula(normalizeFormulaExpression(expression, formulaFields), allowedFormulaVariables(formulaFields, 'srp'), formulaOptions);
          });
        }
      } catch (error) {
        return res.status(400).json({ error: error.message || '复制的公式与目标方案字段不匹配' });
      }

      const referenceConfigs = copiedRows
        .filter(field => field.field_type === 'reference')
        .map(field => ({ label: field.field_name || field.field_key, scheme_id: field.source_scheme_id, field_key: field.source_field_key }));
      if (copySrp && source.srp_source_scheme_id && source.srp_source_field_key) {
        referenceConfigs.push({ label: 'SRP', scheme_id: source.srp_source_scheme_id, field_key: source.srp_source_field_key });
      }
      for (const reference of referenceConfigs) {
        const referenceScheme = getSchemeOrNull(reference.scheme_id);
        if (!referenceScheme || String(referenceScheme.status || '').toLowerCase() !== 'active') {
          return res.status(400).json({ error: '字段 ' + reference.label + ' 的引用来源方案不存在或已停用，无法复制' });
        }
        if (String(referenceScheme.country || '') !== String(target.country || '') || String(referenceScheme.brand || '') !== String(target.brand || '')) {
          return res.status(400).json({ error: '字段 ' + reference.label + ' 含跨渠道引用，只能复制到相同国家和品牌的价格方案' });
        }
        if (!schemeAccess(req, res, referenceScheme)) return;
        if (referenceChainReachesScheme(referenceScheme.id, target.id)) {
          return res.status(400).json({ error: '字段 ' + reference.label + ' 的引用会形成循环依赖，请先解除原方案引用' });
        }
        if (reference.field_key === 'srp') {
          if (!isPriceSystemSrpConfigured(referenceScheme)) return res.status(400).json({ error: '字段 ' + reference.label + ' 引用的来源 SRP 尚未配置' });
        } else {
          const referencedField = queryOne(
            'SELECT field_key FROM price_system_fields WHERE scheme_id = ? AND field_key = ? AND is_active = 1',
            [referenceScheme.id, reference.field_key]
          );
          if (!referencedField) return res.status(400).json({ error: '字段 ' + reference.label + ' 引用的来源字段不存在或已停用' });
        }
        if (fieldRequiresQuotationPermission(referenceScheme.id, reference.field_key) && !canViewQuotation) {
          return res.status(403).json({ error: '复制字段 ' + reference.label + ' 需要报价管理查看权限' });
        }
      }

      if (!copiedRows.length && !copySrp) {
        return res.json({
          success: true,
          copied_count: 0,
          copied_fields: [],
          auto_included_fields: [],
          srp_copied: false,
          skipped_fields: skippedFields,
          detached_reference_fields: detachedReferenceFields,
          srp_reference_detached: srpReferenceDetached,
          version_no: null
        });
      }

      transaction(() => {
        copiedRows.forEach(field => {
          run(
            'INSERT INTO price_system_fields (id, scheme_id, field_key, field_name, field_type, unit, applicable_categories, formula, formula_rules, display_format, decimal_places, sync_wac, sync_quotation, source_scheme_id, source_field_key, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [field.id, field.scheme_id, field.field_key, field.field_name, field.field_type, field.unit, field.applicable_categories, field.formula, field.formula_rules, field.display_format, field.decimal_places, field.sync_wac, field.sync_quotation, field.source_scheme_id, field.source_field_key, field.sort_order, field.is_active]
          );
        });
        if (copySrp) {
          run(
            "UPDATE price_system_schemes SET srp_formula = ?, srp_formula_rules = ?, srp_source_scheme_id = ?, srp_source_field_key = ?, srp_sort_order = ?, updated_at = datetime('now') WHERE id = ?",
            [
              String(source.srp_formula || ''),
              JSON.stringify(srpSettings && srpSettings.formula_rules || {}),
              String(source.srp_source_scheme_id || ''),
              String(source.srp_source_field_key || ''),
              maxSortOrder + (copiedRows.length + 1) * 10,
              target.id
            ]
          );
        }
      });

      const skuKeys = targetSkuRows.map(row => ({ sku_code: row.sku_code, brand: row.brand || target.brand, country: target.country }));
      const syncVersions = [];
      if (copiedRows.some(field => Number(field.sync_wac || 0) === 1)) {
        const sync = syncPriceSystemLandingCostsForWacKeys(skuKeys, userStamp(req), 'Copy price-system WAC field configuration');
        if (sync && Array.isArray(sync.versions)) syncVersions.push(...sync.versions);
      }
      if (copiedRows.some(field => Number(field.sync_quotation || 0) === 1)) {
        const sync = syncPriceSystemQuotationForKeys(skuKeys, userStamp(req), 'Copy price-system quotation field configuration');
        if (sync && Array.isArray(sync.versions)) syncVersions.push(...sync.versions);
      }
      let versionNo = null;
      if (copiedRows.length || copySrp) {
        const targetWasVersioned = syncVersions.some(item => String(item.scheme_id || '') === String(target.id));
        if (!targetWasVersioned) versionNo = createVersion(target.id, userStamp(req), '从其他价格方案复制费用字段配置');
        else {
          const latestVersion = queryOne('SELECT MAX(version_no) AS version_no FROM price_system_versions WHERE scheme_id = ?', [target.id]);
          versionNo = latestVersion ? Number(latestVersion.version_no || 0) : null;
        }
      }
      res.json({
        success: true,
        copied_count: copiedRows.length,
        copied_fields: copiedRows.map(field => field.field_key),
        auto_included_fields: plan.autoIncludedKeys,
        srp_copied: copySrp,
        skipped_fields: skippedFields,
        detached_reference_fields: detachedReferenceFields,
        srp_reference_detached: srpReferenceDetached,
        version_no: versionNo
      });
    } catch (e) {
      const status = Number(e && e.statusCode);
      res.status(status >= 400 && status < 600 ? status : 500).json({ error: e.message || '复制费用字段失败' });
    }
  }));

  app.get('/api/price-system/schemes/:id/calculation-detail', canRead, asyncHandler(async (req, res) => {
    try {
      const scheme = getSchemeOrNull(req.params.id);
      if (!schemeAccess(req, res, scheme)) return;
      const sku = String(req.query.sku || '').trim();
      const fieldKey = String(req.query.field || '').trim();
      if (!sku || !fieldKey) return res.status(400).json({ error: 'sku and field are required' });
      const data = await getSchemeData(req, { json() {} }, scheme, sku);
      const row = data && data.rows && data.rows.find(item => String(item.sku_code || '').trim() === sku);
      if (!row) return res.status(404).json({ error: 'SKU not found in this price scheme' });
      const field = (data.fields || []).find(item => String(item.field_key || '') === fieldKey);
      if (!field) return res.status(404).json({ error: 'Price field not found in this scheme' });
      res.json({ detail: row.calculation_details && row.calculation_details[fieldKey] || null, error: row.formula_errors && row.formula_errors[fieldKey] || '', value: row.values && Object.prototype.hasOwnProperty.call(row.values, fieldKey) ? row.values[fieldKey] : null });
    } catch (e) { res.status(500).json({ error: e.message || '读取计算明细失败' }); }
  }));

  app.get('/api/price-system/schemes/:id/data', canRead, asyncHandler(async (req, res) => {
    try { await getSchemeData(req, res, getSchemeOrNull(req.params.id)); }
    catch (e) { res.status(500).json({ error: e.message || '读取价格数据失败' }); }
  }));

  // Selected-period sales for the current country/brand/channel scheme.
  // The comparison window is the immediately preceding equal-length period.
  // This is read-only display data and does not affect pricing or replenishment formulas.
  app.get('/api/price-system/schemes/:id/sales-period', canRead, asyncHandler(async (req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const start = String(req.query.start || '');
    const end = String(req.query.end || '');
    const previous = priceSalesPreviousEqualRange(start, end);
    if (!previous) {
      return res.status(400).json({ error: 'start and end must be valid YYYY-MM-DD dates with start <= end' });
    }
    if (typeof buildSalesDataScopeFilter !== 'function' || typeof withAsyncPoolClient !== 'function') {
      return res.status(500).json({ error: '价格体系销量统计依赖不可用' });
    }

    const channelFilter = buildPriceSystemSalesChannelFilter(scheme.sales_channel || scheme.platform);
    const shopName = String(scheme.shop_name || '').trim();
    const shopFilterSql = shopName ? " AND lower(COALESCE(sr.remark, '')) LIKE ?" : '';
    const shopFilterParams = shopName ? ['%店铺=' + shopName.toLowerCase() + '%'] : [];
    const salesScopeFilter = buildSalesDataScopeFilter(req, 'sr');
    const salesDate = 'sr.order_date';
    const data = {};

    const skuCodes = await withAsyncPoolClient(async aq => {
      const codes = (await aq(
        'SELECT sku_code FROM skus WHERE brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\') ORDER BY sku_code',
        [scheme.brand]
      )).map(row => String(row.sku_code || '').trim()).filter(Boolean);
      for (let offset = 0; offset < codes.length; offset += 400) {
        const chunk = codes.slice(offset, offset + 400);
        const salesRows = await aq(
          `SELECT sr.sku_code,
                  COALESCE(sr.country, '') AS country,
                  COALESCE(SUM(CASE WHEN ${salesDate} >= ? AND ${salesDate} <= ? THEN sr.quantity ELSE 0 END), 0) AS current_qty,
                  COALESCE(SUM(CASE WHEN ${salesDate} >= ? AND ${salesDate} <= ? THEN sr.quantity ELSE 0 END), 0) AS previous_qty
           FROM sales_records sr
           WHERE sr.sku_code IN (${chunk.map(() => '?').join(',')})
             AND ${salesDate} >= ? AND ${salesDate} <= ?
             AND sr.is_valid_order = 1
             AND COALESCE(sr.country, '') = ?${channelFilter.sql || ''}${shopFilterSql}${salesScopeFilter.sql}
           GROUP BY sr.sku_code, COALESCE(sr.country, '')`,
          [start, end, previous.start, previous.end]
            .concat(chunk, [previous.start, end, scheme.country])
            .concat(channelFilter.params || [], shopFilterParams, salesScopeFilter.params)
        );
        salesRows.forEach(row => {
          const key = String(row.sku_code || '').trim() + '|' + String(row.country || '');
          data[key] = {
            current_qty: Number(row.current_qty) || 0,
            previous_qty: Number(row.previous_qty) || 0
          };
        });
      }
      return codes;
    });

    res.set('Cache-Control', 'private, no-store');
    return res.json({
      success: true,
      range: { start, end, previous_start: previous.start, previous_end: previous.end, days: previous.days },
      data
    });
  }));
app.post('/api/price-system/schemes/:id/landing-cost/sync-wac', canWrite, canViewWac, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const skuCodes = query('SELECT sku_code FROM skus WHERE brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\') ORDER BY sku_code', [scheme.brand]).rows
      .map(row => String(row.sku_code || '').trim()).filter(Boolean);
    if (!skuCodes.length) return res.json({ success: true, matched_count: 0, unmatched_count: 0, changed_count: 0, unchanged_count: 0, unmatched_skus: [], version_no: null });
    const latest = latestWacRowsForSkus(req, scheme, skuCodes);
    const existingRows = query('SELECT sku_code, wac_history_id FROM price_system_landing_costs WHERE scheme_id = ?', [scheme.id]).rows;
    const existingBySku = new Map(existingRows.map(row => [row.sku_code, row.wac_history_id]));
    const matched = skuCodes.filter(code => latest.has(code));
    const unmatched = skuCodes.filter(code => !latest.has(code));
    const changed = matched.filter(code => existingBySku.get(code) !== latest.get(code).wac_history_id);
    const summary = { matched_count: matched.length, unmatched_count: unmatched.length, changed_count: changed.length, unchanged_count: matched.length - changed.length, unmatched_skus: unmatched.slice(0, 20) };
    if (req.body && req.body.preview) return res.json(Object.assign({ success: true, preview: true }, summary));
    if (changed.length) {
      transaction(() => changed.forEach(skuCode => {
        const wac = latest.get(skuCode);
        run("INSERT INTO price_system_landing_costs (id, scheme_id, sku_code, wac_history_id, value, currency, warehouse, ci_no, version_no, confirmed_at, last_inbound_date, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(scheme_id, sku_code) DO UPDATE SET wac_history_id = excluded.wac_history_id, value = excluded.value, currency = excluded.currency, warehouse = excluded.warehouse, ci_no = excluded.ci_no, version_no = excluded.version_no, confirmed_at = excluded.confirmed_at, last_inbound_date = excluded.last_inbound_date, updated_by = excluded.updated_by, updated_at = datetime('now')", [genId('pslc'), scheme.id, skuCode, wac.wac_history_id, wac.value, wac.currency, wac.warehouse, wac.ci_no, wac.version_no, wac.confirmed_at, wac.last_inbound_date, req.currentUserId || '']);
      }));
    }
    const versionNo = changed.length ? createVersion(scheme.id, userStamp(req), 'Batch sync Landing Cost from latest WAC') : null;
    res.json(Object.assign({ success: true, preview: false, version_no: versionNo }, summary));
  }));

  app.get('/api/price-system/schemes/:id/skus/:skuCode/wac-history', canRead, canViewWac, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const skuCode = String(req.params.skuCode || '').trim();
    if (!queryOne('SELECT sku_code FROM skus WHERE sku_code = ? AND brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')', [skuCode, scheme.brand])) return res.status(404).json({ error: 'SKU \u4e0d\u5b58\u5728\u6216\u4e0d\u5c5e\u4e8e\u5f53\u524d\u54c1\u724c' });
    const countryAliases = wacCountryAliases(scheme);
    let sql = "SELECT wh.id, wh.sku_code, wh.brand, wh.country, wh.warehouse, wh.new_avg_cost, wh.local_currency, wh.ci_no, wh.version_no, wh.confirmed_at, wh.last_inbound_date FROM wac_history wh WHERE wh.sku_code = ? AND LOWER(wh.country) IN (" + countryAliases.map(() => '?').join(',') + ") AND (COALESCE(wh.brand, '') = '' OR LOWER(wh.brand) = LOWER(?)) AND COALESCE(wh.is_locked, 0) = 1 AND LOWER(COALESCE(wh.confirmation_status, 'confirmed')) NOT IN ('reversed', 'void', 'cancelled') AND wh.confirmed_at IS NOT NULL AND wh.confirmed_at <> ''";
    const params = [skuCode].concat(countryAliases, [scheme.brand]);
    const warehouses = scopedWarehouseNames(req);
    if (warehouses) { if (!warehouses.length) sql += ' AND 1 = 0'; else { sql += ' AND wh.warehouse IN (' + warehouses.map(() => '?').join(',') + ')'; params.push(...warehouses); } }
    sql += " ORDER BY COALESCE(NULLIF(wh.confirmed_at, ''), NULLIF(wh.last_inbound_date, ''), wh.created_at) DESC, wh.version_no DESC, wh.created_at DESC LIMIT 200";
    const rows = query(sql, params).rows.filter(row => row.new_avg_cost != null && String(row.new_avg_cost).trim() !== '').map(row => { const raw=String(row.local_currency || scheme.currency || '').trim().toUpperCase(); return Object.assign({}, row, { new_avg_cost:Number(row.new_avg_cost), local_currency:raw==='CNY'?'RMB':raw, last_inbound_date:String(row.last_inbound_date || '').slice(0,10) }); });
    res.json({ rows });
  }));

  app.post('/api/price-system/schemes/:id/landing-cost', canWrite, canViewWac, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const skuCode = String(req.body && req.body.sku_code || '').trim();
    const historyId = String(req.body && req.body.wac_history_id || '').trim();
    if (!skuCode) return res.status(400).json({ error: '\u8bf7\u586b\u5199 SKU \u7f16\u7801' });
    if (!queryOne('SELECT sku_code FROM skus WHERE sku_code = ? AND brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')', [skuCode, scheme.brand])) return res.status(404).json({ error: 'SKU \u4e0d\u5b58\u5728\u6216\u4e0d\u5c5e\u4e8e\u5f53\u524d\u54c1\u724c' });
    if (!historyId) {
      run('DELETE FROM price_system_landing_costs WHERE scheme_id = ? AND sku_code = ?', [scheme.id, skuCode]);
      const versionNo = createVersion(scheme.id, userStamp(req), 'Clear Landing Cost: ' + skuCode);
      return res.json({ success: true, landing_cost: null, version_no: versionNo });
    }
    const countryAliases = wacCountryAliases(scheme);
    let sql = "SELECT wh.id, wh.sku_code, wh.brand, wh.country, wh.warehouse, wh.new_avg_cost, wh.local_currency, wh.ci_no, wh.version_no, wh.confirmed_at, wh.last_inbound_date FROM wac_history wh WHERE wh.id = ? AND wh.sku_code = ? AND LOWER(wh.country) IN (" + countryAliases.map(() => '?').join(',') + ") AND (COALESCE(wh.brand, '') = '' OR LOWER(wh.brand) = LOWER(?)) AND COALESCE(wh.is_locked, 0) = 1 AND LOWER(COALESCE(wh.confirmation_status, 'confirmed')) NOT IN ('reversed', 'void', 'cancelled') AND wh.confirmed_at IS NOT NULL AND wh.confirmed_at <> ''"
    const params = [historyId, skuCode].concat(countryAliases, [scheme.brand]);
    const warehouses = scopedWarehouseNames(req);
    if (warehouses) { if (!warehouses.length) sql += ' AND 1 = 0'; else { sql += ' AND wh.warehouse IN (' + warehouses.map(() => '?').join(',') + ')'; params.push(...warehouses); } }
    const wac = queryOne(sql, params);
    if (!wac) return res.status(400).json({ error: '\u6240\u9009 WAC \u5386\u53f2\u8bb0\u5f55\u65e0\u6548\u3001\u5df2\u51b2\u9500\u6216\u4e0e\u5f53\u524d SKU \u4e0d\u5339\u914d' });
    if (wac.new_avg_cost == null || String(wac.new_avg_cost).trim() === '') return res.status(400).json({ error: 'WAC cost is missing' });
    const value = Number(wac.new_avg_cost);
    if (!Number.isFinite(value) || value < 0) return res.status(400).json({ error: 'WAC \u6210\u672c\u4e0d\u662f\u6709\u6548\u7684\u975e\u8d1f\u6570' });
    const rawCurrency = String(wac.local_currency || scheme.currency || '').trim().toUpperCase();
    const landingCost = { wac_history_id:wac.id, value, currency:rawCurrency==='CNY'?'RMB':rawCurrency, warehouse:wac.warehouse||'', ci_no:wac.ci_no||'', version_no:Number(wac.version_no||0), confirmed_at:wac.confirmed_at||'', last_inbound_date:String(wac.last_inbound_date||'').slice(0,10) };
    run("INSERT INTO price_system_landing_costs (id, scheme_id, sku_code, wac_history_id, value, currency, warehouse, ci_no, version_no, confirmed_at, last_inbound_date, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(scheme_id, sku_code) DO UPDATE SET wac_history_id = excluded.wac_history_id, value = excluded.value, currency = excluded.currency, warehouse = excluded.warehouse, ci_no = excluded.ci_no, version_no = excluded.version_no, confirmed_at = excluded.confirmed_at, last_inbound_date = excluded.last_inbound_date, updated_by = excluded.updated_by, updated_at = datetime('now')", [genId('pslc'), scheme.id, skuCode, landingCost.wac_history_id, landingCost.value, landingCost.currency, landingCost.warehouse, landingCost.ci_no, landingCost.version_no, landingCost.confirmed_at, landingCost.last_inbound_date, req.currentUserId || '']);
    const versionNo = createVersion(scheme.id, userStamp(req), 'Update Landing Cost: ' + skuCode);
    res.json({ success: true, landing_cost: landingCost, version_no: versionNo });
  }));

  app.put('/api/price-system/schemes/:id', canWrite, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const body = req.body || {};
    const currency = String(body.currency || scheme.currency || '').trim().toUpperCase();
    const notes = body.notes == null ? scheme.notes : String(body.notes);
    const schemeDetailsChanged = currency !== String(scheme.currency || '').trim().toUpperCase() || notes !== String(scheme.notes || '');
    let freezeFieldKey = String(scheme.freeze_field_key || '__sku').trim() || '__sku';
    if (Object.prototype.hasOwnProperty.call(body, 'freeze_field_key')) {
      freezeFieldKey = String(body.freeze_field_key == null ? '' : body.freeze_field_key).trim();
      const builtInKeys = new Set(['none', '__category', '__sku', '__sales_period', '__sales_contribution', '__forecast_avg_sales', '__stock_qty', '__available_turnover', '__projected_wac']);
      if (!builtInKeys.has(freezeFieldKey)) {
        const field = queryOne('SELECT id FROM price_system_fields WHERE scheme_id = ? AND field_key = ? AND is_active = 1', [scheme.id, freezeFieldKey]);
        if (!field) return res.status(400).json({ error: '冻结列字段不存在或已停用' });
      }
    }
    run('UPDATE price_system_schemes SET currency = ?, notes = ?, freeze_field_key = ?, updated_at = datetime(\'now\') WHERE id = ?', [currency, notes, freezeFieldKey, scheme.id]);
    if (schemeDetailsChanged) createVersion(scheme.id, userStamp(req), '更新价格方案信息');
    res.json(getSchemeOrNull(scheme.id));
  }));

  app.post('/api/price-system/schemes/:id/formula/preview', canRead, asyncHandler(async (req, res) => {
    const previewStartedAt = Date.now();
    const previewTraceId = genId('psformula');
    console.info('[PRICE-FORMULA-PREVIEW] ' + previewTraceId + ' start scheme=' + String(req.params.id || ''));
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const body = req.body || {};
    const formula = String(body.formula || '').trim();
    const excludeKey = String(body.exclude_key || '').trim();
    const canViewQuotation = (req.currentUserPermissions || []).includes('*') || (req.currentUserPermissions || []).includes('quotation_view');
    const fields = query('SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1', [scheme.id]).rows
      .filter(field => canViewQuotation || Number(field.sync_quotation || 0) !== 1);
    console.info('[PRICE-FORMULA-PREVIEW] ' + previewTraceId + ' fields=' + fields.length + ' elapsedMs=' + (Date.now() - previewStartedAt));
    const formulaOptions = formulaEvaluationOptions(fields);
    const normalizedFormula = normalizeFormulaExpression(formula, fields);
    try {
      const validation = validateFormula(normalizedFormula, allowedFormulaVariables(fields, excludeKey), formulaOptions);
      const supplied = body.variables && typeof body.variables === 'object' && !Array.isArray(body.variables) ? body.variables : {};
      const variables = {};
      const previewFieldMap = new Map(fields.map(field => [field.field_key, field]));
      let exchangeRateMeta = null;
      if (validation.variables.includes('exchange_rate')) {
        const skuCode = String(body.sku_code || '').trim();
        if (!skuCode) throw new Error('实时汇率预览需要选择一个 SKU');
        const sku = queryOne(
          'SELECT sku_code, brand, category FROM skus WHERE brand = ? AND sku_code = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')',
          [scheme.brand, skuCode]
        );
        if (!sku) throw new Error('找不到用于汇率预览的 SKU：' + skuCode);
        const storedCurrencyBySku = storedCurrencyMapForSku(scheme.id, skuCode, body.value_currencies);
        const referenceCurrenciesByField = referenceCurrencyMapForSku(skuCode, body.value_currencies);
        const landingCostRow = queryOne(
          'SELECT currency FROM price_system_landing_costs WHERE scheme_id = ? AND sku_code = ?',
          [scheme.id, skuCode]
        );
        const fxRates = await resolveSchemeInventoryRates(scheme, fields);
        exchangeRateMeta = resolveFormulaExchangeRate(normalizedFormula, {
          scheme, sku, fieldMap: previewFieldMap, storedCurrencyBySku, referenceCurrenciesByField,
          landingCost: landingCostRow || null, fxRates
        });
      }
      validation.variables.forEach(key => {
        if (key === 'exchange_rate') {
          if (!exchangeRateMeta) throw new Error('实时汇率暂不可用，请检查库存总表汇率');
          variables[key] = exchangeRateMeta.rate;
          return;
        }
        const raw = Object.prototype.hasOwnProperty.call(supplied, key) ? supplied[key] : 0;
        const sourceField = previewFieldMap.get(key);
        if (body.sku_code && key === 'landing_cost' && (raw == null || raw === '')) throw new Error('当前 SKU 缺少有效的已确认 WAC，无法预览公式');
        if (body.sku_code && key === 'projected_wac' && (raw == null || raw === '')) throw new Error('当前 SKU 缺少有效的预估 WAC，无法预览公式');
        if (sourceField && Number(sourceField.sync_wac || 0) === 1 && (raw == null || raw === '')) throw new Error('当前 SKU 缺少有效的已确认 WAC：' + (sourceField.field_name || key));
        if (sourceField && Number(sourceField.sync_quotation || 0) === 1 && (raw == null || raw === '')) throw new Error('当前 SKU 没有匹配到有效报价：' + (sourceField.field_name || key));
        if ((sourceField && (sourceField.field_type === 'reference' || sourceField.field_type === 'formula')) && (raw == null || raw === '')) throw new Error('当前 SKU 缺少引用字段数值：' + key);
        const value = raw == null || raw === '' ? 0 : Number(raw);
        if (!Number.isFinite(value)) throw new Error('字段不是有效数字：' + key);
        variables[key] = value;
      });
      const result = evaluateFormula(normalizedFormula, variables, formulaOptions);
      console.info('[PRICE-FORMULA-PREVIEW] ' + previewTraceId + ' success elapsedMs=' + (Date.now() - previewStartedAt));
      res.json({ valid: true, variables: validation.variables, result, exchange_rate_meta: exchangeRateMeta });
    } catch (e) {
      console.warn('[PRICE-FORMULA-PREVIEW] ' + previewTraceId + ' validationError elapsedMs=' + (Date.now() - previewStartedAt) + ' message=' + String(e && e.message || e));
      res.status(400).json({ valid: false, error: e.message });
    }
  }));

  app.post('/api/price-system/schemes/:id/formula/recalculate-preview', canRead, asyncHandler(async (req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const body = req.body || {};
    const skuCode = String(body.sku_code || '').trim();
    if (!skuCode) return res.status(400).json({ error: 'SKU 编码不能为空' });
    const sku = queryOne(
      'SELECT sku_code, brand, category FROM skus WHERE brand = ? AND sku_code = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')',
      [scheme.brand, skuCode]
    );
    if (!sku) return res.status(404).json({ error: 'SKU 不存在或不属于当前品牌' });
    const category = primaryCategoryMapForSkus([sku]).get(skuCode) || '未分类';
    const canViewQuotation = (req.currentUserPermissions || []).includes('*') || (req.currentUserPermissions || []).includes('quotation_view');
    const fields = query(
      'SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1',
      [scheme.id]
    ).rows.filter(field => canViewQuotation || Number(field.sync_quotation || 0) !== 1).slice();
    if (!fields.some(field => field.field_key === 'srp')) fields.push(buildBuiltinSrpField(scheme));
    const fieldMap = new Map(fields.map(field => [field.field_key, field]));
    const formulaOptions = formulaEvaluationOptions(fields);
    const supplied = body.context && typeof body.context === 'object' && !Array.isArray(body.context)
      ? body.context
      : {};
    const context = {};
    try {
      allowedFormulaVariables(fields).forEach(key => {
        const raw = Object.prototype.hasOwnProperty.call(supplied, key) ? supplied[key] : null;
        const sourceField = fieldMap.get(key);
        const missingComputedValue = raw == null || raw === '';
        const value = missingComputedValue ? (key === 'landing_cost' || key === 'projected_wac' || (sourceField && (sourceField.field_type === 'reference' || sourceField.field_type === 'formula' || Number(sourceField.sync_quotation || 0) === 1 || Number(sourceField.sync_wac || 0) === 1)) ? null : 0) : Number(raw);
        if (value !== null && !Number.isFinite(value)) throw new Error('字段不是有效数字：' + key);
        context[key] = value;
      });
      const fxSourceSchemes = new Map();
      const requiresFx = schemeRequiresLiveExchangeRate(scheme, fields, undefined, fxSourceSchemes);
      // Currency metadata is only consumed by resolveFormulaExchangeRate.
      // Keep the original reads for FX-dependent schemes; ordinary previews need neither lookup.
      const storedCurrencyBySku = requiresFx ? storedCurrencyMapForSku(scheme.id, skuCode, body.value_currencies) : new Map();
      const referenceCurrenciesByField = requiresFx ? referenceCurrencyMapForSku(skuCode, body.value_currencies) : new Map();
      const landingCost = requiresFx ? (queryOne(
        'SELECT currency FROM price_system_landing_costs WHERE scheme_id = ? AND sku_code = ?',
        [scheme.id, skuCode]
      ) || null) : null;
      const fxRates = requiresFx ? await resolveSchemeInventoryRates(scheme, fields, fxSourceSchemes) : null;
      let manualSrp = null;
      if (body.manual_srp !== null && body.manual_srp !== undefined && body.manual_srp !== '') {
        manualSrp = Number(body.manual_srp);
        if (!Number.isFinite(manualSrp) || manualSrp < 0) throw new Error('SRP 必须为有效的非负数');
      }
      const resolved = {};
      const resolving = new Set();
      const errors = {};
      const missingInputMessages = {};
      const formulaExchangeRates = {};
      function resolveField(key) {
        if (key === 'srp' && manualSrp !== null) {
          resolved[key] = manualSrp;
          return manualSrp;
        }
        if (Object.prototype.hasOwnProperty.call(resolved, key)) return resolved[key];
        const field = fieldMap.get(key);
        if (!field) return Object.prototype.hasOwnProperty.call(context, key) ? context[key] : 0;
        if (!isCategoryApplicable(field, category)) {
          resolved[key] = 0;
          return 0;
        }
        if (field.field_type !== 'formula' || Number(field.sync_wac || 0) === 1) {
          resolved[key] = Object.prototype.hasOwnProperty.call(context, key) ? context[key] : 0;
          if (resolved[key] == null) {
            let message = '';
            if (Number(field.sync_wac || 0) === 1) message = '未找到有效的已确认 WAC，请先补齐成本';
            else if (Number(field.sync_quotation || 0) === 1) message = '该 SKU 没有匹配到有效报价：' + (field.field_name || key);
            else if (field.field_type === 'reference') message = '来源方案中未找到该 SKU 的对应字段值：' + (field.field_name || key);
            if (message) {
              errors[key] = message;
              missingInputMessages[key] = [message];
            }
          }
          return resolved[key];
        }
        const categoryFormula = formulaForCategory(field, category);
        if (!categoryFormula) {
          resolved[key] = null;
          return null;
        }
        if (resolving.has(key)) {
          errors[key] = '公式存在循环引用';
          resolved[key] = 0;
          return 0;
        }
        resolving.add(key);
        let expression = '';
        let usesLiveExchangeRate = false;
        try {
          expression = normalizeFormulaExpression(categoryFormula, fields);
          const expressionVariables = getFormulaVariables(expression);
          usesLiveExchangeRate = expressionVariables.includes('exchange_rate');
          const variables = Object.assign({}, context, resolved);
          if (usesLiveExchangeRate) {
            const exchangeRateMeta = resolveFormulaExchangeRate(expression, {
              scheme, sku, fieldMap, storedCurrencyBySku, referenceCurrenciesByField, landingCost, fxRates
            });
            formulaExchangeRates[key] = exchangeRateMeta;
            variables.exchange_rate = exchangeRateMeta.rate;
          }
          const missingComputedDependencies = [];
          const missingInputCauses = [];
          expressionVariables.forEach(dependency => {
            if (fieldMap.has(dependency)) {
              variables[dependency] = resolveField(dependency);
              const dependencyField = fieldMap.get(dependency);
              if (variables[dependency] == null && dependencyField && (dependencyField.field_type === 'reference' || dependencyField.field_type === 'formula' || Number(dependencyField.sync_quotation || 0) === 1 || Number(dependencyField.sync_wac || 0) === 1)) {
                missingComputedDependencies.push(dependencyField.field_name || dependency);
                const causes = missingInputMessages[dependency];
                if (Array.isArray(causes) && causes.length) missingInputCauses.push(...causes);
                else if (errors[dependency]) missingInputCauses.push(errors[dependency]);
              }
            } else if (dependency === 'landing_cost' && variables[dependency] == null) {
              missingComputedDependencies.push('最新确认 WAC');
              missingInputCauses.push('未找到有效的已确认 WAC，请先补齐成本');
            } else if (dependency === 'projected_wac' && variables[dependency] == null) {
              missingComputedDependencies.push('预估 WAC');
              missingInputCauses.push('未找到有效的预估 WAC，请先检查预估成本');
            }
          });
          const uniqueCauses = Array.from(new Set(missingInputCauses.filter(Boolean)));
          resolved[key] = missingComputedDependencies.length ? null : evaluateFormula(expression, variables, formulaOptions);
          if (missingComputedDependencies.length) {
            errors[key] = '公式依赖的引用字段缺少对应 SKU 数值、自动同步报价或 WAC：' + missingComputedDependencies.join('、') +
              (uniqueCauses.length ? '；具体原因：' + uniqueCauses.join('；') : '');
            missingInputMessages[key] = uniqueCauses.length ? uniqueCauses : ['公式依赖缺失：' + missingComputedDependencies.join('、')];
          }
        } catch (error) {
          errors[key] = error.message;
          resolved[key] = usesLiveExchangeRate ? null : 0;
        }
        resolving.delete(key);
        return resolved[key];
      }
      const values = {};
      fields.forEach(field => {
        if (field.field_type === 'reference') { values[field.field_key] = resolveField(field.field_key); return; }
        if (field.field_type !== 'formula') return;
        values[field.field_key] = isCategoryApplicable(field, category) && formulaForCategory(field, category)
          ? resolveField(field.field_key)
          : null;
      });
      const srp = manualSrp !== null
        ? manualSrp
        : (fieldMap.has('srp') ? resolveField('srp') : null);
      values.srp = srp;
      const formulaContext = Object.assign({}, context, resolved, { srp });
      res.json({
        sku_code: skuCode,
        category,
        values,
        srp,
        srp_source: manualSrp !== null ? 'manual' : (fieldMap.get('srp') && fieldMap.get('srp').field_type === 'reference' ? 'reference' : (formulaForCategory(fieldMap.get('srp'), category) ? 'formula' : '')),
        formula_context: formulaContext,
        formula_errors: errors,
        formula_exchange_rates: formulaExchangeRates,
        formula_fx: formulaExchangeRates
      });
    } catch (error) {
      res.status(400).json({ error: error.message || '公式重算失败' });
    }
  }));


  app.put('/api/price-system/schemes/:id/formula', canWrite, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const body = req.body || {};
    const fieldType = String(body.field_type || 'formula');
    if (fieldType === 'reference') {
      const sourceSchemeId = String(body.source_scheme_id || '').trim();
      const sourceFieldKey = String(body.source_field_key || '').trim();
      if (!sourceSchemeId || !sourceFieldKey) return res.status(400).json({ error: '请选择引用来源方案和字段' });
      if (sourceSchemeId === String(scheme.id)) return res.status(400).json({ error: '不能引用当前价格方案自身' });
      const sourceScheme = getSchemeOrNull(sourceSchemeId);
      if (!sourceScheme || String(sourceScheme.status || '').toLowerCase() !== 'active') return res.status(400).json({ error: '引用来源方案不存在或已停用' });
      if (String(sourceScheme.country || '') !== String(scheme.country || '') || String(sourceScheme.brand || '') !== String(scheme.brand || '')) return res.status(400).json({ error: '只能引用同一国家、同一品牌下其他销售渠道方案的字段' });
      if (!schemeAccess(req, res, sourceScheme)) return;
      const sourceField = sourceFieldKey === 'srp'
        ? { field_key: 'srp', field_name: 'SRP', field_type: 'formula', sync_quotation: 0 }
        : queryOne('SELECT field_key, field_name, field_type, sync_quotation FROM price_system_fields WHERE scheme_id = ? AND field_key = ? AND is_active = 1', [sourceScheme.id, sourceFieldKey]);
      if (!sourceField) return res.status(400).json({ error: '引用来源字段不存在或已停用' });
      if (fieldRequiresQuotationPermission(sourceScheme.id, sourceFieldKey) && !(req.currentUserPermissions || []).includes('*') && !(req.currentUserPermissions || []).includes('quotation_view')) return res.status(403).json({ error: '引用自动同步报价字段需要报价管理查看权限' });
      if (referenceChainReachesScheme(sourceScheme.id, scheme.id)) return res.status(400).json({ error: '引用会形成循环依赖，请选择其他来源方案' });
      run("UPDATE price_system_schemes SET srp_source_scheme_id = ?, srp_source_field_key = ?, updated_at = datetime('now') WHERE id = ?", [sourceScheme.id, sourceFieldKey, scheme.id]);
      createVersion(scheme.id, userStamp(req), '设置 SRP 引用来源');
      return res.json({ success: true, field_type: 'reference', source_scheme_id: sourceScheme.id, source_field_key: sourceFieldKey });
    }
    if (fieldType !== 'formula') return res.status(400).json({ error: 'SRP 只支持公式计算或引用其他方案字段' });
    const formula = String(body.srp_formula || '').trim();
    const formulaRules = parseFormulaRules(body.srp_formula_rules);
    const fields = query('SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1', [scheme.id]).rows;
    const allowedVariables = allowedFormulaVariables(fields, 'srp');
    const formulaOptions = formulaEvaluationOptions(fields);
    const normalizedRules = {};
    try {
      if (formula) validateFormula(normalizeFormulaExpression(formula, fields), allowedVariables, formulaOptions);
      Object.entries(formulaRules).forEach(([category, expression]) => {
        const normalized = normalizeFormulaExpression(String(expression || '').trim(), fields);
        if (!normalized) return;
        validateFormula(normalized, allowedVariables, formulaOptions);
        normalizedRules[String(category || '').trim()] = normalized;
      });
    } catch (e) { return res.status(400).json({ error: e.message }); }
    const uniqueRuleFormulas = Array.from(new Set(Object.values(normalizedRules)));
    const legacyFormula = formula || (uniqueRuleFormulas.length === 1 ? uniqueRuleFormulas[0] : '');
    run("UPDATE price_system_schemes SET srp_formula = ?, srp_formula_rules = ?, srp_source_scheme_id = '', srp_source_field_key = '', updated_at = datetime('now') WHERE id = ?", [legacyFormula, JSON.stringify(normalizedRules), scheme.id]);
    createVersion(scheme.id, userStamp(req), '更新 SRP 公式');
    res.json({ success: true, field_type: 'formula', srp_formula: legacyFormula, srp_formula_rules: normalizedRules });
  }));

  app.put('/api/price-system/schemes/:id/fields/order', canWrite, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const requested = Array.isArray(req.body && req.body.field_ids)
      ? req.body.field_ids.map(value => String(value || '').trim()).filter(Boolean)
      : [];
    const feeFields = query('SELECT id FROM price_system_fields WHERE scheme_id = ? AND is_active = 1', [scheme.id]).rows;
    const expected = feeFields.map(field => String(field.id)).concat(['builtin-srp']);
    if (requested.length !== expected.length || new Set(requested).size !== requested.length || expected.some(id => !requested.includes(id))) {
      return res.status(400).json({ error: '字段顺序数据不完整或包含无效字段，请刷新后重试' });
    }
    transaction(() => {
      requested.forEach((id, index) => {
        const sortOrder = (index + 1) * 10;
        if (id === 'builtin-srp') {
          run('UPDATE price_system_schemes SET srp_sort_order = ?, updated_at = datetime(\'now\') WHERE id = ?', [sortOrder, scheme.id]);
        } else {
          run('UPDATE price_system_fields SET sort_order = ?, updated_at = datetime(\'now\') WHERE id = ? AND scheme_id = ?', [sortOrder, id, scheme.id]);
        }
      });
    });
    const versionNo = createVersion(scheme.id, userStamp(req), '调整费用字段顺序');
    res.json({ success: true, field_ids: requested, version_no: versionNo });
  }));

  app.post('/api/price-system/schemes/:id/fields', canWrite, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const d = req.body || {};
    const fieldName = String(d.field_name || '').trim();
    const fieldKey = String(d.field_key || '').trim().toLowerCase();
    const fieldType = String(d.field_type || 'amount');
    const unit = String(d.unit || '').trim();
    const displayFormat = ['auto', 'amount', 'number', 'percent'].includes(String(d.display_format || 'auto')) ? String(d.display_format || 'auto') : 'auto';
    const decimalPlacesRaw = Number(d.decimal_places == null ? 2 : d.decimal_places);
    const decimalPlaces = Number.isFinite(decimalPlacesRaw) ? Math.max(0, Math.min(6, Math.round(decimalPlacesRaw))) : 2;
    const categories = Array.isArray(d.applicable_categories) ? d.applicable_categories.map(v => String(v || '').trim()).filter(Boolean) : [];
    const formula = String(d.formula || '').trim();
    const formulaRules = parseFormulaRules(d.formula_rules);
    const hasFormulaRules = Object.keys(formulaRules).length > 0;
    const syncWac = d.sync_wac === true || Number(d.sync_wac || 0) === 1;
    const syncQuotation = d.sync_quotation === true || Number(d.sync_quotation || 0) === 1;
    const sourceSchemeId = String(d.source_scheme_id || '').trim();
    const sourceFieldKey = String(d.source_field_key || '').trim();
    const allowedTypes = ['amount', 'percent', 'number', 'formula', 'reference'];
    if (syncWac && syncQuotation) return res.status(400).json({ error: '同一个字段不能同时自动同步 WAC 和报价' });
    if (fieldType === 'reference' && (syncWac || syncQuotation)) return res.status(400).json({ error: '引用字段不能同时开启 WAC 或报价自动同步' });
    if (syncQuotation && fieldType !== 'amount') return res.status(400).json({ error: '报价自动同步只能用于金额字段' });
    if (fieldType === 'reference') {
      if (!sourceSchemeId || !sourceFieldKey) return res.status(400).json({ error: '请选择引用来源方案和字段' });
      if (sourceSchemeId === String(scheme.id)) return res.status(400).json({ error: '不能引用当前价格方案自身' });
      const sourceScheme = getSchemeOrNull(sourceSchemeId);
      if (!sourceScheme || String(sourceScheme.status || '').toLowerCase() !== 'active') return res.status(400).json({ error: '引用来源方案不存在或已停用' });
      if (String(sourceScheme.country || '') !== String(scheme.country || '') || String(sourceScheme.brand || '') !== String(scheme.brand || '')) return res.status(400).json({ error: '只能引用同一国家、同一品牌下其他销售渠道方案的字段' });
      if (!schemeAccess(req, res, sourceScheme)) return;
      const sourceField = sourceFieldKey === 'srp'
        ? { field_key: 'srp', field_name: 'SRP', field_type: 'formula', sync_quotation: 0 }
        : queryOne('SELECT field_key, field_name, field_type, sync_quotation FROM price_system_fields WHERE scheme_id = ? AND field_key = ? AND is_active = 1', [sourceScheme.id, sourceFieldKey]);
      if (!sourceField) return res.status(400).json({ error: '引用来源字段不存在或已停用' });
      if (fieldRequiresQuotationPermission(sourceScheme.id, sourceFieldKey) && !(req.currentUserPermissions || []).includes('*') && !(req.currentUserPermissions || []).includes('quotation_view')) return res.status(403).json({ error: '引用自动同步报价字段需要报价管理查看权限' });
      if (referenceChainReachesScheme(sourceScheme.id, scheme.id)) return res.status(400).json({ error: '引用会形成循环依赖，请选择其他来源方案' });
    }

    if (!fieldName) return res.status(400).json({ error: '\u8d39\u7528\u5b57\u6bb5\u540d\u79f0\u4e0d\u80fd\u4e3a\u7a7a' });
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(fieldKey)) return res.status(400).json({ error: '\u5b57\u6bb5\u7f16\u7801\u65e0\u6548' });
    if (!allowedTypes.includes(fieldType)) return res.status(400).json({ error: '\u5b57\u6bb5\u7c7b\u578b\u65e0\u6548' });
    if (fieldType === 'formula' && !formula && !hasFormulaRules) return res.status(400).json({ error: '\u81f3\u5c11\u914d\u7f6e\u4e00\u4e2a\u7c7b\u76ee\u516c\u5f0f\u89c4\u5219' });
    if (syncWac && fieldType !== 'amount') return res.status(400).json({ error: 'WAC \u81ea\u52a8\u540c\u6b65\u53ea\u80fd\u7528\u4e8e\u91d1\u989d\u5b57\u6bb5' });
    if (syncWac && !(req.currentUserPermissions || []).includes('*') && !(req.currentUserPermissions || []).includes('inbound_view')) return res.status(403).json({ error: 'WAC \u81ea\u52a8\u540c\u6b65\u9700\u8981\u5165\u5e93\u67e5\u770b\u6743\u9650' });

    // SRP is presented as a formula field in the same field manager, while retaining
    // the existing scheme-level storage for backward compatibility with old versions.
    if (fieldKey === 'srp' || d.id === 'builtin-srp') {
      if (fieldKey !== 'srp' || fieldType !== 'formula' || !formula) return res.status(400).json({ error: 'SRP \u5fc5\u987b\u914d\u7f6e\u4e3a\u516c\u5f0f\u5b57\u6bb5' });
      const existingFieldsForSrp = query('SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1', [scheme.id]).rows;
      const formulaOptions = formulaEvaluationOptions(existingFieldsForSrp);
      try { validateFormula(normalizeFormulaExpression(formula, existingFieldsForSrp), allowedFormulaVariables(existingFieldsForSrp, 'srp'), formulaOptions); }
      catch (e) { return res.status(400).json({ error: e.message }); }
      run('UPDATE price_system_schemes SET srp_formula = ?, updated_at = datetime(\'now\') WHERE id = ?', [formula, scheme.id]);
      createVersion(scheme.id, userStamp(req), '\u66f4\u65b0 SRP \u516c\u5f0f\u5b57\u6bb5');
      return res.json({ id: 'builtin-srp', scheme_id: scheme.id, field_key: 'srp', field_name: 'SRP', field_type: 'formula', unit: '', applicable_categories: [], formula, sync_wac: false, is_builtin_srp: true, sort_order: Number.isFinite(Number(scheme.srp_sort_order)) ? Number(scheme.srp_sort_order) : 999999 });
    }

    const canViewQuotation = (req.currentUserPermissions || []).includes('*') || (req.currentUserPermissions || []).includes('quotation_view');
    const existingFields = query('SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1', [scheme.id]).rows
      .filter(field => canViewQuotation || Number(field.sync_quotation || 0) !== 1);
    const formulaOptions = formulaEvaluationOptions(existingFields);
    const existing = d.id ? queryOne('SELECT * FROM price_system_fields WHERE id = ? AND scheme_id = ?', [d.id, scheme.id]) : null;
    if (d.id && !existing) return res.status(404).json({ error: '\u8d39\u7528\u5b57\u6bb5\u4e0d\u5b58\u5728' });
    if ((syncQuotation || (existing && Number(existing.sync_quotation || 0) === 1)) && !(req.currentUserPermissions || []).includes('*') && !(req.currentUserPermissions || []).includes('quotation_view')) return res.status(403).json({ error: '报价自动同步需要报价管理查看权限' });
    if (existing && existing.field_key !== fieldKey) return res.status(400).json({ error: '\u5b57\u6bb5\u7f16\u7801\u521b\u5efa\u540e\u4e0d\u53ef\u4fee\u6539\uff0c\u907f\u514d\u5f71\u54cd\u5386\u53f2\u6570\u636e\u548c\u516c\u5f0f' });
    if (fieldKey === 'srp') return res.status(400).json({ error: 'srp \u662f\u7cfb\u7edf\u4fdd\u7559\u5b57\u6bb5\u7f16\u7801' });
    if (syncWac) {
      const otherWacField = queryOne('SELECT id FROM price_system_fields WHERE scheme_id = ? AND is_active = 1 AND sync_wac = 1 AND id <> ?', [scheme.id, existing ? existing.id : '']);
      if (otherWacField) return res.status(400).json({ error: '\u6bcf\u4e2a\u4ef7\u683c\u65b9\u6848\u53ea\u80fd\u8bbe\u7f6e\u4e00\u4e2a\u81ea\u52a8\u540c\u6b65 WAC \u7684\u5b57\u6bb5' });
    }
    if (syncQuotation) {
      const otherQuoteField = queryOne('SELECT id FROM price_system_fields WHERE scheme_id = ? AND is_active = 1 AND COALESCE(sync_quotation, 0) = 1 AND id <> ?', [scheme.id, existing ? existing.id : '']);
      if (otherQuoteField) return res.status(400).json({ error: '每个价格方案只能设置一个自动同步报价字段' });
    }
    const duplicate = queryOne('SELECT id FROM price_system_fields WHERE scheme_id = ? AND field_key = ? AND id <> ?', [scheme.id, fieldKey, existing ? existing.id : '']);
    if (duplicate) return res.status(409).json({ error: '\u5b57\u6bb5\u7f16\u7801\u5df2\u5b58\u5728' });
    if (fieldType === 'formula') {
      try {
        const allowedVariables = allowedFormulaVariables(existingFields, fieldKey);
        if (hasFormulaRules) {
          const categoryRows = query('SELECT sku_code, category FROM skus WHERE brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')', [scheme.brand]).rows;
          const validCategories = new Set(Array.from(primaryCategoryMapForSkus(categoryRows, scheme.brand).values()).filter(Boolean));
          Object.keys(formulaRules).forEach(category => {
            const expression = String(formulaRules[category] || '').trim();
            if (!category || !validCategories.has(category)) throw new Error('公式规则包含无效类目：' + category);
            if (!expression) throw new Error(category + ' 的计算公式不能为空');
            validateFormula(normalizeFormulaExpression(expression, existingFields), allowedVariables, formulaOptions);
          });
        } else validateFormula(normalizeFormulaExpression(formula, existingFields), allowedVariables, formulaOptions);
      } catch (e) { return res.status(400).json({ error: e.message }); }
    }

    const id = existing ? existing.id : genId('psf');
    const maxFieldOrder = existingFields.reduce((max, field) => Math.max(max, Number(field.sort_order || 0)), Number(scheme.srp_sort_order == null ? 999999 : scheme.srp_sort_order));
    const sortOrder = Number.isFinite(Number(d.sort_order)) ? Number(d.sort_order) : (existing ? existing.sort_order : maxFieldOrder + 10);
    if (existing && Number(existing.sync_wac || 0) === 1 && !syncWac) {
      if (fieldType === 'amount') query('SELECT sku_code, value, currency FROM price_system_landing_costs WHERE scheme_id = ?', [scheme.id]).rows.forEach(row => {
        run("INSERT INTO price_system_values (id, scheme_id, sku_code, field_key, value, currency, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(scheme_id, sku_code, field_key) DO UPDATE SET value = excluded.value, currency = excluded.currency, updated_by = excluded.updated_by, updated_at = datetime('now')", [genId('psv'), scheme.id, row.sku_code, fieldKey, Number(row.value), String(row.currency || ''), req.currentUserId || '']);
      });
      run('DELETE FROM price_system_landing_costs WHERE scheme_id = ?', [scheme.id]);
    }
    if (syncWac) run('DELETE FROM price_system_values WHERE scheme_id = ? AND field_key = ?', [scheme.id, fieldKey]);
    if (existing) {
      run(
        'UPDATE price_system_fields SET field_name = ?, field_type = ?, unit = ?, applicable_categories = ?, formula = ?, formula_rules = ?, display_format = ?, decimal_places = ?, sync_wac = ?, sync_quotation = ?, source_scheme_id = ?, source_field_key = ?, sort_order = ?, updated_at = datetime(\'now\') WHERE id = ? AND scheme_id = ?',
        [fieldName, fieldType, unit, JSON.stringify(hasFormulaRules ? [] : categories), formula, JSON.stringify(formulaRules), displayFormat, decimalPlaces, syncWac ? 1 : 0, syncQuotation ? 1 : 0, fieldType === 'reference' ? sourceSchemeId : '', fieldType === 'reference' ? sourceFieldKey : '', sortOrder, id, scheme.id]
      );
    } else {
      run(
        'INSERT INTO price_system_fields (id, scheme_id, field_key, field_name, field_type, unit, applicable_categories, formula, formula_rules, display_format, decimal_places, sync_wac, sync_quotation, source_scheme_id, source_field_key, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, scheme.id, fieldKey, fieldName, fieldType, unit, JSON.stringify(hasFormulaRules ? [] : categories), formula, JSON.stringify(formulaRules), displayFormat, decimalPlaces, syncWac ? 1 : 0, syncQuotation ? 1 : 0, fieldType === 'reference' ? sourceSchemeId : '', fieldType === 'reference' ? sourceFieldKey : '', sortOrder]
      );
    }
    if (syncWac) {
      const skuKeys = query('SELECT sku_code, brand FROM skus WHERE brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')', [scheme.brand]).rows.map(row => ({ sku_code: row.sku_code, brand: row.brand || scheme.brand, country: scheme.country }));
      const sync = syncPriceSystemLandingCostsForWacKeys(skuKeys, userStamp(req), 'Enable field WAC auto sync');
      const currentSchemeVersioned = sync && Array.isArray(sync.versions) && sync.versions.some(item => item.scheme_id === scheme.id);
      if (!currentSchemeVersioned) createVersion(scheme.id, userStamp(req), existing ? '\u4fee\u6539\u8d39\u7528\u5b57\u6bb5\uff1a' + fieldName : '\u65b0\u589e\u8d39\u7528\u5b57\u6bb5\uff1a' + fieldName);
    } else if (syncQuotation) {
      const skuKeys = query('SELECT sku_code, brand FROM skus WHERE brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')', [scheme.brand]).rows.map(row => ({ sku_code: row.sku_code, brand: row.brand || scheme.brand }));
      const sync = syncPriceSystemQuotationForKeys(skuKeys, userStamp(req), 'Enable field quotation auto sync');
      const currentSchemeVersioned = sync && Array.isArray(sync.versions) && sync.versions.some(item => item.scheme_id === scheme.id);
      if (!currentSchemeVersioned) createVersion(scheme.id, userStamp(req), existing ? '\u4fee\u6539\u8d39\u7528\u5b57\u6bb5\uff1a' + fieldName : '\u65b0\u589e\u8d39\u7528\u5b57\u6bb5\uff1a' + fieldName);
    } else createVersion(scheme.id, userStamp(req), existing ? '修改费用字段：' + fieldName : '新增费用字段：' + fieldName);
    res.json(queryOne('SELECT * FROM price_system_fields WHERE id = ?', [id]));
  }));

  app.delete('/api/price-system/schemes/:id/fields/:fieldId', canWrite, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const field = queryOne('SELECT * FROM price_system_fields WHERE id = ? AND scheme_id = ?', [req.params.fieldId, scheme.id]);
    if (!field) return res.status(404).json({ error: '费用字段不存在' });
    const externalReference = queryOne("SELECT id FROM price_system_fields WHERE source_scheme_id = ? AND source_field_key = ? AND field_type = 'reference' AND is_active = 1 LIMIT 1", [scheme.id, field.field_key]);
    if (externalReference) return res.status(409).json({ error: '该字段正被其他销售渠道方案引用，请先解除引用再删除' });
    if (Number(field.sync_quotation || 0) === 1 && !(req.currentUserPermissions || []).includes('*') && !(req.currentUserPermissions || []).includes('quotation_view')) return res.status(403).json({ error: '删除自动同步报价字段需要报价管理查看权限' });
    transaction(() => {
      run('DELETE FROM price_system_values WHERE scheme_id = ? AND field_key = ?', [scheme.id, field.field_key]);
      if (Number(field.sync_wac || 0) === 1) run('DELETE FROM price_system_landing_costs WHERE scheme_id = ?', [scheme.id]);
      run('DELETE FROM price_system_fields WHERE id = ? AND scheme_id = ?', [field.id, scheme.id]);
    });
    createVersion(scheme.id, userStamp(req), '删除费用字段：' + field.field_name);
    res.json({ success: true });
  }));

  app.post('/api/price-system/schemes/:id/values', canWrite, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const rows = Array.isArray(req.body && req.body.rows) ? req.body.rows : [];
    if (!rows.length) return res.status(400).json({ error: '没有需要保存的数据' });
    if (rows.length > 2000) return res.status(400).json({ error: '单次最多保存 2000 个 SKU，请分批导入' });
    const fields = query('SELECT * FROM price_system_fields WHERE scheme_id = ? AND is_active = 1', [scheme.id]).rows;
    const fieldMap = new Map(fields.map(f => [f.field_key, f]));
    const skuCodes = Array.from(new Set(rows.map(r => String(r && r.sku_code || '').trim()).filter(Boolean)));
    if (!skuCodes.length) return res.status(400).json({ error: '没有有效 SKU 编码' });
    const skuMap = new Map();
    for (let i = 0; i < skuCodes.length; i += 400) {
      const part = skuCodes.slice(i, i + 400);
      query('SELECT sku_code, brand, category FROM skus WHERE brand = ? AND sku_code IN (' + part.map(() => '?').join(',') + ')', [scheme.brand].concat(part))
        .rows.forEach(s => skuMap.set(s.sku_code, s));
    }
    const categoryBySku = primaryCategoryMapForSkus(Array.from(skuMap.values()), scheme.brand);
    skuMap.forEach(sku => { sku.category = categoryBySku.get(String(sku.sku_code || '').trim()) || '未分类'; });
    const errors = [];
    const normalized = [];
    const normalizedSrp = [];
    rows.forEach(row => {
      const skuCode = String(row && row.sku_code || '').trim();
      const sku = skuMap.get(skuCode);
      if (!sku) {
        errors.push({ sku_code: skuCode, reason: 'SKU 不存在或不属于当前品牌' });
        return;
      }
      const values = row && row.values && typeof row.values === 'object' ? row.values : {};
      if (Object.prototype.hasOwnProperty.call(row || {}, 'srp')) {
        const rawSrp = row.srp;
        if (rawSrp === null || rawSrp === '') normalizedSrp.push({ sku_code: skuCode, value: null });
        else { const srpValue = Number(rawSrp); if (!Number.isFinite(srpValue) || srpValue < 0) errors.push({ sku_code: skuCode, reason: 'SRP \u5fc5\u987b\u4e3a\u6709\u6548\u7684\u975e\u8d1f\u6570' }); else normalizedSrp.push({ sku_code: skuCode, value: srpValue }); }
      }
      Object.keys(values).forEach(key => {
        const field = fieldMap.get(key);
        if (!field) { errors.push({ sku_code: skuCode, reason: '费用字段不存在：' + key }); return; }
        if (field.field_type === 'formula' || field.field_type === 'reference') { errors.push({ sku_code: skuCode, reason: '公式或引用字段不能手动录入：' + field.field_name }); return; }
        if (Number(field.sync_wac || 0) === 1 || Number(field.sync_quotation || 0) === 1) { errors.push({ sku_code: skuCode, reason: '自动同步字段不能手动录入：' + field.field_name }); return; }
        if (!isCategoryApplicable(field, sku.category)) { errors.push({ sku_code: skuCode, reason: '该费用字段不适用于当前 SKU 类目：' + field.field_name }); return; }
        const raw = values[key];
        if (raw === null || raw === '') {
          normalized.push({ sku_code: skuCode, field_key: key, value: null });
          return;
        }
        const value = Number(raw);
        if (!Number.isFinite(value)) { errors.push({ sku_code: skuCode, reason: '金额必须为有效数字：' + field.field_name }); return; }
        normalized.push({ sku_code: skuCode, field_key: key, value });
      });
    });
    if (errors.length) return res.status(400).json({ error: '部分数据未通过校验，请修正后重试', errors: errors.slice(0, 100), error_count: errors.length });
    if (!normalized.length && !normalizedSrp.length) return res.status(400).json({ error: '\u6ca1\u6709\u53ef\u4fdd\u5b58\u7684\u8d39\u7528\u5b57\u6bb5\u6216 SRP \u6570\u636e' });
    transaction(() => {
      normalized.forEach(item => {
        if (item.value === null) {
          run('DELETE FROM price_system_values WHERE scheme_id = ? AND sku_code = ? AND field_key = ?', [scheme.id, item.sku_code, item.field_key]);
        } else {
          run(
            'INSERT INTO price_system_values (id, scheme_id, sku_code, field_key, value, currency, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime(\'now\')) ' +
            'ON CONFLICT(scheme_id, sku_code, field_key) DO UPDATE SET value = excluded.value, currency = excluded.currency, updated_by = excluded.updated_by, updated_at = datetime(\'now\')',
            [genId('psv'), scheme.id, item.sku_code, item.field_key, item.value, '', req.currentUserId || '']
          );
        }
      });
      normalizedSrp.forEach(item => {
        if (item.value === null) run('DELETE FROM price_system_srp_values WHERE scheme_id = ? AND sku_code = ?', [scheme.id, item.sku_code]);
        else run("INSERT INTO price_system_srp_values (id, scheme_id, sku_code, value, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(scheme_id, sku_code) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = datetime('now')", [genId('pssrp'), scheme.id, item.sku_code, item.value, req.currentUserId || '']);
      });
    });
    const versionNo = createVersion(scheme.id, userStamp(req), '保存 SKU 价格数据');
    res.json({ success: true, saved_cells: normalized.length + normalizedSrp.length, saved_srp: normalizedSrp.length, version_no: versionNo });
  }));

  app.get('/api/price-system/schemes/:id/versions', canRead, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    res.json(query(
      'SELECT id, version_no, note, created_by_name, created_at FROM price_system_versions WHERE scheme_id = ? ORDER BY version_no DESC LIMIT 100',
      [scheme.id]
    ).rows);
  }));

  app.get('/api/price-system/schemes/:id/versions/:versionId', canRead, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const version = queryOne('SELECT * FROM price_system_versions WHERE id = ? AND scheme_id = ?', [req.params.versionId, scheme.id]);
    if (!version) return res.status(404).json({ error: '历史版本不存在' });
    try { res.json({ version_no: version.version_no, note: version.note, created_at: version.created_at, snapshot: JSON.parse(version.snapshot_json || '{}') }); }
    catch (e) { res.status(500).json({ error: '历史版本数据损坏' }); }
  }));

  app.get('/api/price-system/schemes/:id/versions/:versionId/diff', canRead, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const version = queryOne('SELECT * FROM price_system_versions WHERE id = ? AND scheme_id = ?', [req.params.versionId, scheme.id]);
    if (!version) return res.status(404).json({ error: '历史版本不存在' });
    const previousVersion = queryOne(
      'SELECT id, version_no, snapshot_json, created_at FROM price_system_versions WHERE scheme_id = ? AND version_no < ? ORDER BY version_no DESC LIMIT 1',
      [scheme.id, Number(version.version_no)]
    );
    let currentSnapshot;
    let previousSnapshot = {};
    try {
      currentSnapshot = JSON.parse(version.snapshot_json || '{}');
      if (previousVersion) previousSnapshot = JSON.parse(previousVersion.snapshot_json || '{}');
    } catch (error) {
      return res.status(500).json({ error: '历史版本数据损坏，无法比较' });
    }
    const permissions = req.currentUserPermissions || [];
    const diff = buildPriceSystemVersionDiff(currentSnapshot, previousSnapshot, {
      hasPrevious: !!previousVersion,
      canViewQuotation: permissions.includes('*') || permissions.includes('quotation_view')
    });
    const requestedPage = parseInt(req.query && req.query.page || '1', 10);
    const requestedPageSize = parseInt(req.query && req.query.page_size || '100', 10);
    const pageSize = Math.min(200, Math.max(1, Number.isFinite(requestedPageSize) ? requestedPageSize : 100));
    const total = diff.sku_changes.length;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pageCount, Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1));
    const offset = (page - 1) * pageSize;
    res.json({
      version_no: Number(version.version_no),
      note: version.note || '',
      created_at: version.created_at || '',
      previous_version_no: previousVersion ? Number(previousVersion.version_no) : null,
      previous_created_at: previousVersion ? previousVersion.created_at || '' : '',
      scheme_changes: diff.scheme_changes,
      field_changes: diff.field_changes,
      sku_changes: diff.sku_changes.slice(offset, offset + pageSize),
      summary: diff.summary,
      has_previous: diff.has_previous,
      pagination: { page, page_size: pageSize, total, page_count: pageCount }
    });
  }));

  app.post('/api/price-system/schemes/:id/versions/:versionId/restore', canWrite, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const version = queryOne('SELECT * FROM price_system_versions WHERE id = ? AND scheme_id = ?', [req.params.versionId, scheme.id]);
    if (!version) return res.status(404).json({ error: '历史版本不存在' });
    let snapshot;
    try { snapshot = JSON.parse(version.snapshot_json || '{}'); }
    catch (e) { return res.status(500).json({ error: '历史版本数据损坏' }); }
    const snapshotFields = Array.isArray(snapshot.fields) ? snapshot.fields : [];
    if (snapshotFields.some(field => Number(field.sync_quotation || 0) === 1) && !(req.currentUserPermissions || []).includes('*') && !(req.currentUserPermissions || []).includes('quotation_view')) return res.status(403).json({ error: '恢复包含自动同步报价字段的版本需要报价管理查看权限' });
    const snapshotValues = Array.isArray(snapshot.values) ? snapshot.values : [];
    const snapshotLandingCosts = Array.isArray(snapshot.landingCosts) ? snapshot.landingCosts : [];
    const snapshotSrpValues = Array.isArray(snapshot.srpValues) ? snapshot.srpValues : [];
    transaction(() => {
      run("UPDATE price_system_schemes SET srp_formula = ?, srp_formula_rules = ?, srp_source_scheme_id = ?, srp_source_field_key = ?, currency = ?, srp_sort_order = ?, updated_at = datetime('now') WHERE id = ?", [
        snapshot.scheme && snapshot.scheme.srp_formula || '',
        snapshot.scheme && snapshot.scheme.srp_formula_rules || '{}',
        snapshot.scheme && snapshot.scheme.srp_source_scheme_id || '',
        snapshot.scheme && snapshot.scheme.srp_source_field_key || '',
        snapshot.scheme && snapshot.scheme.currency || scheme.currency,
        Number(snapshot.scheme && snapshot.scheme.srp_sort_order != null ? snapshot.scheme.srp_sort_order : 999999),
        scheme.id
      ]);
      run('DELETE FROM price_system_values WHERE scheme_id = ?', [scheme.id]);
      run('DELETE FROM price_system_landing_costs WHERE scheme_id = ?', [scheme.id]);
      run('DELETE FROM price_system_srp_values WHERE scheme_id = ?', [scheme.id]);
      run('DELETE FROM price_system_fields WHERE scheme_id = ?', [scheme.id]);
      snapshotFields.forEach(field => {
        run(
          'INSERT INTO price_system_fields (id, scheme_id, field_key, field_name, field_type, unit, applicable_categories, formula, formula_rules, display_format, decimal_places, sync_wac, sync_quotation, source_scheme_id, source_field_key, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [field.id || genId('psf'), scheme.id, field.field_key, field.field_name, field.field_type || 'amount', field.unit || '', typeof field.applicable_categories === 'string' ? field.applicable_categories : JSON.stringify(parseCategories(field.applicable_categories)), field.formula || '', JSON.stringify(parseFormulaRules(field.formula_rules)), field.display_format || 'auto', Number(field.decimal_places == null ? 2 : field.decimal_places), Number(field.sync_wac || 0), Number(field.sync_quotation || 0), String(field.source_scheme_id || ''), String(field.source_field_key || ''), Number(field.sort_order || 0), Number(field.is_active == null ? 1 : field.is_active)]
        );
      });
      snapshotValues.forEach(value => {
        if (value.value == null) return;
        run(
          'INSERT INTO price_system_values (id, scheme_id, sku_code, field_key, value, currency, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [genId('psv'), scheme.id, value.sku_code, value.field_key, Number(value.value), String(value.currency || ''), req.currentUserId || '']
        );
      });
      snapshotLandingCosts.forEach(value => run('INSERT INTO price_system_landing_costs (id, scheme_id, sku_code, wac_history_id, value, currency, warehouse, ci_no, version_no, confirmed_at, last_inbound_date, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [genId('pslc'), scheme.id, value.sku_code, value.wac_history_id, Number(value.value), value.currency || '', value.warehouse || '', value.ci_no || '', Number(value.version_no || 0), value.confirmed_at || '', value.last_inbound_date || '', req.currentUserId || '']));
      snapshotSrpValues.forEach(value => run('INSERT INTO price_system_srp_values (id, scheme_id, sku_code, value, updated_by) VALUES (?, ?, ?, ?, ?)', [genId('pssrp'), scheme.id, value.sku_code, Number(value.value), req.currentUserId || '']));
    });
    let nextVersion = createVersion(scheme.id, userStamp(req), '恢复历史版本 #' + version.version_no);
    const skuKeys = query('SELECT sku_code, brand FROM skus WHERE brand = ? AND COALESCE(status, \'normal\') NOT IN (\'stopped\', \'discontinued\')', [scheme.brand]).rows.map(row => ({ sku_code: row.sku_code, brand: row.brand || scheme.brand, country: scheme.country }));
    if (snapshotFields.some(field => Number(field.sync_wac || 0) === 1)) {
      const sync = syncPriceSystemLandingCostsForWacKeys(skuKeys, userStamp(req), 'Reconcile WAC after version restore');
      const restoredWacVersion = sync && Array.isArray(sync.versions) ? sync.versions.find(item => item.scheme_id === scheme.id) : null;
      if (restoredWacVersion) nextVersion = restoredWacVersion.version_no;
    }
    if (snapshotFields.some(field => Number(field.sync_quotation || 0) === 1)) {
      const sync = syncPriceSystemQuotationForKeys(skuKeys, userStamp(req), 'Reconcile quotation after version restore');
      const restoredQuoteVersion = sync && Array.isArray(sync.versions) ? sync.versions.find(item => item.scheme_id === scheme.id) : null;
      if (restoredQuoteVersion) nextVersion = restoredQuoteVersion.version_no;
    }
    res.json({ success: true, restored_version: version.version_no, version_no: nextVersion });
  }));

  app.delete('/api/price-system/schemes/:id/permanent', canWrite, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const externalReference = queryOne("SELECT id FROM price_system_fields WHERE source_scheme_id = ? AND field_type = 'reference' AND is_active = 1 LIMIT 1", [scheme.id]);
    if (externalReference) return res.status(409).json({ error: '该价格方案正被其他销售渠道方案引用，请先解除引用再删除' });
    try {
      transaction(() => deletePriceSystemSchemeRecords(scheme.id, run));
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: e.message || '删除价格方案失败' });
    }
  }));

  app.delete('/api/price-system/schemes/:id', canWrite, asyncHandler((req, res) => {
    const scheme = getSchemeOrNull(req.params.id);
    if (!schemeAccess(req, res, scheme)) return;
    const externalReference = queryOne("SELECT id FROM price_system_fields WHERE source_scheme_id = ? AND field_type = 'reference' AND is_active = 1 LIMIT 1", [scheme.id]);
    if (externalReference) return res.status(409).json({ error: '该价格方案正被其他销售渠道方案引用，请先解除引用再停用' });
    const hasQuotationSync = queryOne('SELECT id FROM price_system_fields WHERE scheme_id = ? AND is_active = 1 AND COALESCE(sync_quotation, 0) = 1', [scheme.id]);
    if (hasQuotationSync && !(req.currentUserPermissions || []).includes('*') && !(req.currentUserPermissions || []).includes('quotation_view')) return res.status(403).json({ error: '停用包含自动同步报价字段的方案需要报价管理查看权限' });
    run("UPDATE price_system_schemes SET status = 'disabled', updated_at = datetime('now') WHERE id = ?", [scheme.id]);
    createVersion(scheme.id, userStamp(req), '停用价格方案');
    res.json({ success: true });
  }));
}

module.exports = { registerPriceSystemRoutes, createPriceSystemWacSync, parseCategories, isCategoryApplicable, primaryCategoryMapForSkus, remapFieldCategorySettings, buildCopiedFieldRows, isPriceSystemSrpConfigured, buildPriceSystemFieldCopyPlan, buildPriceSystemReferenceLookup, deletePriceSystemSchemeRecords, buildForecastMetricMap, findProjectedWacCostField, isOfflinePriceSystemChannel, buildPriceSystemForecastAverageColumn, buildPriceSystemSalesChannelFilter, buildPriceSystemVersionDiff, calculateLiveExchangeRate, summarizeFormulaExchangeRates };