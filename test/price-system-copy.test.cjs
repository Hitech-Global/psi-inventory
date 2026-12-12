'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCopiedFieldRows, remapFieldCategorySettings, buildPriceSystemFieldCopyPlan } = require('../price-system-api');

test('copies reusable field configuration with new field IDs and target scheme ID', () => {
  const sourceFields = [
    {
      id: 'old-field-1',
      scheme_id: 'source-scheme',
      field_key: 'platform_fee',
      field_name: 'Platform Fee',
      field_type: 'percent',
      unit: '%',
      applicable_categories: JSON.stringify(['游戏鼠标', '游戏键盘']),
      formula: '',
      formula_rules: '{}',
      display_format: 'percent',
      decimal_places: 3,
      sync_wac: 0,
      sort_order: 20,
      is_active: 1
    },
    {
      id: 'old-field-2',
      scheme_id: 'source-scheme',
      field_key: 'landing_cost',
      field_name: 'Landing Cost',
      field_type: 'amount',
      unit: 'IDR',
      applicable_categories: '[]',
      formula: '',
      formula_rules: '{}',
      display_format: 'amount',
      decimal_places: 2,
      sync_wac: 1,
      sort_order: 10,
      is_active: 1
    },
    {
      id: 'old-field-3',
      scheme_id: 'source-scheme',
      field_key: 'category_formula',
      field_name: 'Category Formula',
      field_type: 'formula',
      unit: '',
      applicable_categories: '[]',
      formula: '',
      formula_rules: JSON.stringify({ 游戏鼠标: 'srp*8%', 游戏键盘: 'srp*9%' }),
      display_format: 'number',
      decimal_places: 4,
      sync_wac: 0,
      sort_order: 30,
      is_active: 0
    }
  ];
  const generated = [];
  const rows = buildCopiedFieldRows(sourceFields, 'target-scheme', prefix => {
    const id = prefix + '-' + (generated.length + 1);
    generated.push(id);
    return id;
  }, ['游戏鼠标', '游戏键盘']);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.id), ['psf-1', 'psf-2', 'psf-3']);
  assert.ok(rows.every(row => row.scheme_id === 'target-scheme'));
  assert.ok(rows.every(row => !sourceFields.some(source => source.id === row.id)));
  assert.equal(rows[0].field_key, 'platform_fee');
  assert.deepEqual(JSON.parse(rows[0].applicable_categories), ['游戏鼠标', '游戏键盘']);
  assert.equal(rows[0].display_format, 'percent');
  assert.equal(rows[0].decimal_places, 3);
  assert.equal(rows[1].sync_wac, 1);
  assert.equal(rows[1].sort_order, 10);
  assert.deepEqual(JSON.parse(rows[2].formula_rules), { 游戏鼠标: 'srp*8%', 游戏键盘: 'srp*9%' });
  assert.equal(rows[2].is_active, 0);
});

test('copies cross-channel reference configuration to the destination scheme', () => {
  const rows = buildCopiedFieldRows([{
    id: 'reference-field', scheme_id: 'source-scheme', field_key: 'fob',
    field_name: 'FOB', field_type: 'reference', source_scheme_id: 'source-channel-scheme',
    source_field_key: 'fob', applicable_categories: '[]', formula_rules: '{}'
  }], 'target-scheme', prefix => prefix + '-new', ['SSD']);
  assert.equal(rows[0].field_type, 'reference');
  assert.equal(rows[0].source_scheme_id, 'source-channel-scheme');
  assert.equal(rows[0].source_field_key, 'fob');
});

test('copies quotation auto-sync settings to the destination scheme', () => {
  const rows = buildCopiedFieldRows([{
    id: 'source-quote-field', field_key: 'fob', field_name: 'FOB', field_type: 'amount',
    applicable_categories: '[]', formula_rules: '{}', sync_wac: 0, sync_quotation: 1
  }], 'target', prefix => prefix + '-new', ['SSD']);
  assert.equal(rows[0].sync_quotation, 1);
  assert.equal(rows[0].sync_wac, 0);
});

test('does not carry SKU-specific price values or WAC links in copied field config', () => {
  const rows = buildCopiedFieldRows([{
    id: 'source-field',
    field_key: 'commission',
    field_name: 'Commission',
    field_type: 'percent',
    applicable_categories: '[]',
    formula_rules: '{}',
    value: 12,
    wac_history_id: 'old-wac-id'
  }], 'target', prefix => prefix + '-new', ['Mouse']);
  assert.equal(Object.prototype.hasOwnProperty.call(rows[0], 'value'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(rows[0], 'wac_history_id'), false);
});

test('handles empty or incomplete source field settings safely', () => {
  assert.deepEqual(buildCopiedFieldRows([], 'target', () => 'unused'), []);
  const rows = buildCopiedFieldRows([{ field_key: 'misc', field_name: 'Misc' }], 'target', () => 'new-field', ['Misc']);
  assert.equal(rows[0].field_type, 'amount');
  assert.equal(rows[0].display_format, 'auto');
  assert.equal(rows[0].decimal_places, 2);
  assert.equal(rows[0].sync_wac, 0);
  assert.equal(rows[0].is_active, 1);
  assert.deepEqual(JSON.parse(rows[0].applicable_categories), []);
});

test('remaps copied category scopes and formula rules to categories in the destination SKU master', () => {
  const rows = buildCopiedFieldRows([
    {
      field_key: 'platform_fee',
      field_name: 'Platform Fee',
      field_type: 'percent',
      applicable_categories: JSON.stringify(['Accessories', 'Card Reader', '未分类']),
      formula_rules: '{}'
    },
    {
      field_key: 'profit_rate',
      field_name: 'Profit Rate',
      field_type: 'formula',
      applicable_categories: '[]',
      formula: '',
      formula_rules: JSON.stringify({
        Accessories: 'srp*8%',
        'Card Reader': 'srp*9%',
        '未分类': 'srp*10%'
      })
    }
  ], 'target', prefix => prefix + '-new', ['Mouse', '未分类']);

  assert.deepEqual(JSON.parse(rows[0].applicable_categories), ['未分类']);
  assert.deepEqual(JSON.parse(rows[1].formula_rules), { Mouse: 'srp*10%', '未分类': 'srp*10%' });
});

test('does not retain old formula categories when none exist in the destination brand', () => {
  const rows = buildCopiedFieldRows([{
    field_key: 'profit_rate',
    field_name: 'Profit Rate',
    field_type: 'formula',
    applicable_categories: '[]',
    formula: '',
    formula_rules: JSON.stringify({
      Accessories: 'srp*8%',
      'Card Reader': 'srp*9%'
    })
  }], 'target', () => 'new-field', ['Mouse']);

  assert.deepEqual(JSON.parse(rows[0].formula_rules), {});
});

test('uses the unclassified formula as a fallback for destination-only categories', () => {
  const settings = remapFieldCategorySettings({
    applicable_categories: '[]',
    formula_rules: JSON.stringify({
      Accessories: 'srp*8%',
      'Card Reader': 'srp*9%',
      '未分类': 'srp*10%'
    })
  }, ['Mouse', 'Keyboard']);

  assert.deepEqual(settings.formula_rules, {
    Mouse: 'srp*10%',
    Keyboard: 'srp*10%',
    '未分类': 'srp*10%'
  });
});

test('keeps exact category formulas and fills only unmapped destination categories', () => {
  const settings = remapFieldCategorySettings({
    applicable_categories: '[]',
    formula_rules: JSON.stringify({
      Mouse: 'srp*8%',
      '未分类': 'srp*10%'
    })
  }, ['Mouse', 'Keyboard']);

  assert.deepEqual(settings.formula_rules, {
    Mouse: 'srp*8%',
    Keyboard: 'srp*10%',
    '未分类': 'srp*10%'
  });
});

test('scoped fields with no matching source category use only destination categories', () => {
  const rows = buildCopiedFieldRows([{
    field_key: 'commission',
    field_name: 'Commission',
    field_type: 'percent',
    applicable_categories: JSON.stringify(['Accessories', 'Card Reader']),
    formula_rules: '{}'
  }], 'target', () => 'new-field', ['Mouse', 'Keyboard']);

  assert.deepEqual(JSON.parse(rows[0].applicable_categories), ['Mouse', 'Keyboard']);
});

test('filters stale categories from already-copied scheme data using current SKU master categories', () => {
  const settings = remapFieldCategorySettings({
    applicable_categories: '[]',
    formula_rules: JSON.stringify({
      Accessories: 'srp*8%',
      'Card Reader': 'srp*9%',
      '未分类': 'srp*10%'
    })
  }, ['未分类']);

  assert.deepEqual(settings.applicable_categories, []);
  assert.deepEqual(settings.formula_rules, { '未分类': 'srp*10%' });
});


test('selective field copy automatically includes missing formula dependencies and reuses target fields', () => {
  const sourceFields = [
    { field_key: 'commission', field_name: 'Commission', field_type: 'percent', formula: '', formula_rules: '{}', sort_order: 10, is_active: 1 },
    { field_key: 'shipping_fee', field_name: 'Shipping Fee', field_type: 'amount', formula: '', formula_rules: '{}', sort_order: 20, is_active: 1 },
    { field_key: 'profit', field_name: 'Profit', field_type: 'formula', formula: 'commission+shipping_fee', formula_rules: '{}', sort_order: 30, is_active: 1 }
  ];
  const targetFields = [
    { field_key: 'commission', field_name: 'Existing Commission', field_type: 'percent', is_active: 1 }
  ];
  const plan = buildPriceSystemFieldCopyPlan({
    sourceFields,
    targetFields,
    sourceScheme: {},
    targetScheme: {},
    fieldKeys: ['profit']
  });

  assert.deepEqual(plan.fields.map(field => field.field_key), ['shipping_fee', 'profit']);
  assert.deepEqual(plan.autoIncludedKeys, ['shipping_fee']);
  assert.deepEqual(plan.missingDependencies, []);
  assert.deepEqual(plan.skippedFields, []);
});

test('selective field copy includes SRP and its formula dependencies when SRP is selected', () => {
  const sourceFields = [
    { field_key: 'service_fee', field_name: 'Service Fee', field_type: 'amount', formula: '', formula_rules: '{}', sort_order: 10, is_active: 1 },
    { field_key: 'platform_fee', field_name: 'Platform Fee', field_type: 'percent', formula: '', formula_rules: '{}', sort_order: 20, is_active: 1 }
  ];
  const plan = buildPriceSystemFieldCopyPlan({
    sourceFields,
    targetFields: [],
    sourceScheme: { srp_formula: 'service_fee+platform_fee', srp_formula_rules: '{}' },
    targetScheme: { srp_formula: '', srp_formula_rules: '{}' },
    fieldKeys: ['srp']
  });

  assert.equal(plan.includeSrp, true);
  assert.deepEqual(plan.fields.map(field => field.field_key), ['service_fee', 'platform_fee']);
  assert.deepEqual(plan.autoIncludedKeys, ['service_fee', 'platform_fee']);
  assert.deepEqual(plan.missingDependencies, []);
});

test('selective field copy reuses an already configured target SRP instead of overwriting it', () => {
  const plan = buildPriceSystemFieldCopyPlan({
    sourceFields: [
      { field_key: 'profit', field_name: 'Profit', field_type: 'formula', formula: 'srp*8%', formula_rules: '{}', is_active: 1 }
    ],
    targetFields: [],
    sourceScheme: { srp_formula: 'landing_cost*1.2', srp_formula_rules: '{}' },
    targetScheme: { srp_formula: 'existing_formula', srp_formula_rules: '{}' },
    fieldKeys: ['profit']
  });

  assert.equal(plan.includeSrp, false);
  assert.deepEqual(plan.fields.map(field => field.field_key), ['profit']);
  assert.deepEqual(plan.missingDependencies, []);
});

test('selective field copy reports missing formula dependencies instead of creating broken formulas', () => {
  const plan = buildPriceSystemFieldCopyPlan({
    sourceFields: [
      { field_key: 'profit', field_name: 'Profit', field_type: 'formula', formula: 'unknown_fee+srp', formula_rules: '{}', is_active: 1 }
    ],
    targetFields: [],
    sourceScheme: {},
    targetScheme: {},
    fieldKeys: ['profit']
  });

  assert.deepEqual(plan.missingDependencies, ['unknown_fee']);
  assert.deepEqual(plan.fields.map(field => field.field_key), ['profit']);
});

test('selective field copy skips fields whose keys already exist in the target scheme', () => {
  const plan = buildPriceSystemFieldCopyPlan({
    sourceFields: [
      { field_key: 'commission', field_name: 'Commission', field_type: 'percent', is_active: 1 }
    ],
    targetFields: [
      { field_key: 'commission', field_name: 'Commission (existing)', field_type: 'percent', is_active: 1 }
    ],
    sourceScheme: {},
    targetScheme: {},
    fieldKeys: ['commission']
  });

  assert.deepEqual(plan.fields, []);
  assert.deepEqual(plan.skippedFields, [{ field_key: 'commission', reason: 'already_exists' }]);
});


test('selective field copy normalizes Chinese built-in formula labels before resolving dependencies', () => {
  const sourceFields = [
    { field_key: 'platform_fee', field_name: '平台服务费', field_type: 'percent', formula: '', formula_rules: '{}', sort_order: 10, is_active: 1 },
    { field_key: 'profit', field_name: 'Profit', field_type: 'formula', formula: '最新确认 WAC+平台服务费', formula_rules: '{}', sort_order: 20, is_active: 1 }
  ];
  const plan = buildPriceSystemFieldCopyPlan({
    sourceFields,
    targetFields: [],
    sourceScheme: {},
    targetScheme: {},
    fieldKeys: ['profit']
  });

  assert.deepEqual(plan.fields.map(field => field.field_key), ['platform_fee', 'profit']);
  assert.deepEqual(plan.autoIncludedKeys, ['platform_fee']);
  assert.deepEqual(plan.missingDependencies, []);
});

test('selective field copy normalizes Chinese field labels inside category formula rules', () => {
  const sourceFields = [
    { field_key: 'service_fee', field_name: '平台服务费', field_type: 'amount', formula: '', formula_rules: '{}', sort_order: 10, is_active: 1 },
    { field_key: 'profit', field_name: 'Profit', field_type: 'formula', formula: '', formula_rules: JSON.stringify({ 'Accessories': '实时汇率*平台服务费' }), sort_order: 20, is_active: 1 }
  ];
  const plan = buildPriceSystemFieldCopyPlan({
    sourceFields,
    targetFields: [],
    sourceScheme: {},
    targetScheme: {},
    fieldKeys: ['profit']
  });

  assert.deepEqual(plan.fields.map(field => field.field_key), ['service_fee', 'profit']);
  assert.deepEqual(plan.autoIncludedKeys, ['service_fee']);
  assert.deepEqual(plan.missingDependencies, []);
});

test('selective SRP copy normalizes Chinese built-in and field labels before resolving dependencies', () => {
  const sourceFields = [
    { field_key: 'platform_fee', field_name: '平台服务费', field_type: 'percent', formula: '', formula_rules: '{}', sort_order: 10, is_active: 1 }
  ];
  const plan = buildPriceSystemFieldCopyPlan({
    sourceFields,
    targetFields: [],
    sourceScheme: { srp_formula: '最新确认 WAC+平台服务费', srp_formula_rules: '{}' },
    targetScheme: {},
    fieldKeys: ['srp']
  });

  assert.equal(plan.includeSrp, true);
  assert.deepEqual(plan.fields.map(field => field.field_key), ['platform_fee']);
  assert.deepEqual(plan.autoIncludedKeys, ['platform_fee']);
  assert.deepEqual(plan.missingDependencies, []);
});


test('formula SRP dependency uses destination SRP without requiring source SRP configuration', () => {
  const plan = buildPriceSystemFieldCopyPlan({
    sourceFields: [
      { field_key: 'platform_fee', field_name: 'Platform Fee', field_type: 'formula', formula: 'srp*8%', formula_rules: '{}', is_active: 1 }
    ],
    targetFields: [],
    sourceScheme: {},
    targetScheme: {},
    fieldKeys: ['platform_fee']
  });

  assert.equal(plan.includeSrp, false);
  assert.deepEqual(plan.fields.map(field => field.field_key), ['platform_fee']);
  assert.deepEqual(plan.autoIncludedKeys, []);
  assert.deepEqual(plan.missingDependencies, []);
});

test('formula SRP dependency does not import source SRP formula into a destination scheme', () => {
  const plan = buildPriceSystemFieldCopyPlan({
    sourceFields: [
      { field_key: 'platform_fee', field_name: 'Platform Fee', field_type: 'formula', formula: 'srp*8%', formula_rules: '{}', is_active: 1 }
    ],
    targetFields: [],
    sourceScheme: { srp_formula: 'landing_cost*1.2', srp_formula_rules: '{}' },
    targetScheme: {},
    fieldKeys: ['platform_fee']
  });

  assert.equal(plan.includeSrp, false);
  assert.deepEqual(plan.fields.map(field => field.field_key), ['platform_fee']);
  assert.deepEqual(plan.missingDependencies, []);
});

test('category formulas may use destination SRP without copying source SRP settings', () => {
  const plan = buildPriceSystemFieldCopyPlan({
    sourceFields: [
      { field_key: 'platform_fee', field_name: 'Platform Fee', field_type: 'formula', formula: '', formula_rules: JSON.stringify({ 'Accessories': 'srp*8%' }), is_active: 1 }
    ],
    targetFields: [],
    sourceScheme: {},
    targetScheme: {},
    fieldKeys: ['platform_fee']
  });

  assert.equal(plan.includeSrp, false);
  assert.deepEqual(plan.missingDependencies, []);
});


test('cross-scope scheme copy detaches reference fields into editable fields while preserving the resolved numeric type', () => {
  const rows = buildCopiedFieldRows([{
    id: 'reference-field',
    field_key: 'commission',
    field_name: 'Commission',
    field_type: 'reference',
    unit: '%',
    display_format: 'percent',
    source_scheme_id: 'source-channel-scheme',
    source_field_key: 'commission',
    applicable_categories: '[]',
    formula_rules: '{}'
  }], 'target-scheme', () => 'new-reference-field', ['Mouse'], {
    detachReferences: true,
    resolveReferenceType: () => 'percent'
  });

  assert.equal(rows[0].field_type, 'percent');
  assert.equal(rows[0].source_scheme_id, '');
  assert.equal(rows[0].source_field_key, '');
  assert.equal(rows[0].unit, '%');
  assert.equal(rows[0].display_format, 'percent');
  assert.equal(rows[0].formula, '');
  assert.deepEqual(JSON.parse(rows[0].formula_rules), {});
});

test('cross-scope copied references fall back to the destination-safe display type when source metadata is unavailable', () => {
  const rows = buildCopiedFieldRows([{
    id: 'reference-field',
    field_key: 'service_fee',
    field_name: 'Service Fee',
    field_type: 'reference',
    unit: 'IDR',
    display_format: 'amount',
    source_scheme_id: 'source-channel-scheme',
    source_field_key: 'service_fee',
    applicable_categories: '[]',
    formula_rules: '{}'
  }], 'target-scheme', () => 'new-service-fee', ['Mouse'], {
    detachReferences: true,
    resolveReferenceType: () => ''
  });

  assert.equal(rows[0].field_type, 'amount');
  assert.equal(rows[0].source_scheme_id, '');
  assert.equal(rows[0].source_field_key, '');
});
