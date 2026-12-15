'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildPriceSystemReferenceLookup } = require('../price-system-api');

const root = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'assets', 'price-system.js'), 'utf8');
const api = fs.readFileSync(path.join(root, 'price-system-api.js'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'migrations', 'price-system.js'), 'utf8');

test('reference values are matched by exact SKU and missing source values stay blank', () => {
  const lookup = buildPriceSystemReferenceLookup([
    { sku_code: 'NT01', values: { fob: 100 }, value_currencies: { fob: 'USD' } },
    { sku_code: 'NT02', values: { fob: null }, value_currencies: {} },
    { sku_code: 'NT03', values: { fob: 0 }, value_currencies: {} }
  ], 'fob', 'IDR', true);

  assert.equal(lookup.valuesBySku.get('NT01'), 100);
  assert.equal(lookup.valuesBySku.get('NT02'), null);
  assert.equal(lookup.valuesBySku.get('NT03'), 0);
  assert.equal(lookup.valuesBySku.has('NT04'), false);
  assert.equal(lookup.currenciesBySku.get('NT01'), 'USD');
  assert.equal(lookup.currenciesBySku.get('NT02'), 'IDR');
});

test('reference currency metadata is only produced when the source field is quotation-synced', () => {
  const lookup = buildPriceSystemReferenceLookup([
    { sku_code: 'NT01', values: { fob: 100 }, value_currencies: { fob: 'USD' } }
  ], 'fob', 'IDR', false);
  assert.equal(lookup.valuesBySku.get('NT01'), 100);
  assert.equal(lookup.currenciesBySku.size, 0);
});

test('sales channels can be switched without removing the top price-scheme selector', () => {
  assert.match(ui, /onchange="psSelectScheme\(this\.value\)"/);
  assert.match(ui, /ps-channel-switcher/);
  assert.match(ui, /ps-channel-button/);
  assert.match(ui, /sales_channel\|\|s\.platform/);
  assert.match(ui, /id="ps-channel"/);
  assert.match(ui, /psOpenChannelSchemeModal/);
});

test('reference field configuration stays inside the existing fee-field editor', () => {
  assert.match(ui, /id="ps-reference-scheme"/);
  assert.match(ui, /id="ps-reference-field"/);
  assert.match(ui, /psReferenceSourceChanged/);
  assert.match(ui, /psReferenceFieldChanged/);
  assert.match(ui, /field_type==='reference'/);
  assert.match(ui, /field_type==='formula'\|\|f\.field_type==='reference'/);
});

test('reference setup stays within the same country and brand and cycles are rejected, while cross-scope copy detaches references safely', () => {
  assert.match(api, /只能引用同一国家、同一品牌下其他销售渠道方案的字段/);
  assert.match(api, /referenceChainReachesScheme\(sourceScheme\.id, scheme\.id\)/);
  assert.match(api, /价格方案之间存在循环引用/);
  assert.match(api, /source_scheme_id = \?/);
  assert.match(migration, /source_scheme_id TEXT NOT NULL DEFAULT ''/);
  assert.match(migration, /source_field_key TEXT NOT NULL DEFAULT ''/);
  const schemeCopyStart = api.indexOf("app.post('/api/price-system/schemes/:id/copy'");
  const schemeCopyEnd = api.indexOf("app.get('/api/price-system/schemes/:id/fields'", schemeCopyStart);
  const schemeCopy = api.slice(schemeCopyStart, schemeCopyEnd);
  assert.doesNotMatch(schemeCopy, /方案包含跨渠道引用字段，复制时必须保持相同国家和品牌/);
  assert.match(schemeCopy, /detachReferences: !sameReferenceScope/);
  assert.match(schemeCopy, /srp_reference_detached/);
  const fieldCopyStart = api.indexOf("app.post('/api/price-system/schemes/:id/fields/copy'");
  const fieldCopyEnd = api.indexOf("app.get('/api/price-system/schemes/:id/data'", fieldCopyStart);
  const fieldCopy = api.slice(fieldCopyStart, fieldCopyEnd);
  assert.match(fieldCopy, /detachReferences: !sameReferenceScope/);
  assert.match(fieldCopy, /cross_scope_reference_detached/);
});


test('price scheme switching restores cached DOM views before rebuilding the SKU table', () => {
  const mainStart = ui.indexOf('function main(){');
  const cachedViewBranch = ui.indexOf('if(cachedView){', mainStart);
  const rowBuild = ui.indexOf('const rows=state.rows.map', mainStart);
  assert.ok(mainStart >= 0 && cachedViewBranch > mainStart && rowBuild > cachedViewBranch);
  assert.match(ui, /PS_MAX_SCHEME_VIEWS=6/);
  assert.match(ui, /function psStoreSchemeView/);
  assert.match(ui, /function psGetSchemeView/);
  assert.match(ui, /psCaptureSchemeView\(state\.schemeId\)/);
  assert.match(ui, /loadData\(id,\{useCache:true\}\)/);
  assert.match(ui, /psTouchSchemeView\(scheme\.id\)/);
});

test('scheme data cache is bounded, scope-aware, and prefetches same-country brand channels first', () => {
  assert.match(ui, /PS_MAX_SCHEME_DATA=12/);
  assert.match(ui, /PS_SCHEME_DATA_TTL=45000/);
  assert.match(ui, /function psEnsureCacheScope/);
  assert.match(ui, /function psScheduleSchemePrefetch/);
  assert.ok(ui.includes('const related=state.schemes.filter(item=>') && ui.includes('current.country') && ui.includes('current.brand'));
  assert.match(ui, /PS_MAX_SCHEME_PREFETCH=8/);
});

test('price scheme and inventory source mutations invalidate cached price views while formula previews do not', () => {
  assert.match(ui, /function psPriceSystemMutationAffectsCache/);
  assert.match(ui, /path\.indexOf\('\/formula\/preview'\)>=0\|\|path\.indexOf\('\/formula\/recalculate-preview'\)>=0/);
  assert.match(ui, /function psInstallApiMutationInvalidation/);
  assert.match(ui, /psInvalidateAllSchemeCaches\(\)/);
  assert.match(ui, /'\/api\/inventory'.*'\/api\/replenishment-suggestions'.*'\/api\/sales'.*'\/api\/quotations'.*'\/api\/wac-history'.*'\/api\/skus'/s);
});

test('scheme DOM cache keeps table scroll and only the six most recently used views', () => {
  const vm = require('node:vm');
  const start = ui.indexOf('// ==================== 价格方案瞬时切换缓存');
  const end = ui.indexOf('function tr(', start);
  assert.ok(start >= 0 && end > start);
  const source = ui.slice(start, end);
  const context = {
    state: { schemes: [], scheme: null, fields: [], rows: [], forecastStatsDays: 90 },
    currentUser: { id: 'cache-test-user', permissions: ['*'] },
    getLang: () => 'zh',
    tr: key => key,
    api: async () => ({}),
    setTimeout: fn => fn()
  };
  context.window = context;
  vm.runInNewContext(source, context);
  context.psEnsureCacheScope();

  const nodes = {};
  for (let i = 1; i <= 6; i++) {
    const id = 'scheme-' + i;
    context.psSetSchemeData(id, { scheme: { id }, fields: [], rows: [] }, context._psSchemeCache.generation);
    const scroller = { scrollTop: i * 10, scrollLeft: i * 20 };
    nodes[id] = {
      isConnected: false,
      parentNode: {},
      querySelector: selector => selector === '.ps-table-wrap' ? scroller : null,
      remove() { this.removed = true; this.parentNode = null; }
    };
    context.psStoreSchemeView(id, nodes[id]);
  }
  context.psTouchSchemeView('scheme-1');
  context.psSetSchemeData('scheme-7', { scheme: { id: 'scheme-7' }, fields: [], rows: [] }, context._psSchemeCache.generation);
  const scroller7 = { scrollTop: 0, scrollLeft: 0 };
  nodes['scheme-7'] = {
    isConnected: false, parentNode: {},
    querySelector: selector => selector === '.ps-table-wrap' ? scroller7 : null,
    remove() { this.removed = true; this.parentNode = null; }
  };
  context.psStoreSchemeView('scheme-7', nodes['scheme-7']);

  assert.equal(context._psSchemeCache.views.size, 6);
  assert.equal(context._psSchemeCache.views.has('scheme-1'), true);
  assert.equal(context._psSchemeCache.views.has('scheme-2'), false);
  assert.equal(nodes['scheme-2'].removed, true);
  assert.equal(context.psGetSchemeView('scheme-1').node, nodes['scheme-1']);

  context.psSetSchemeData('scheme-1', { scheme: { id: 'scheme-1', revision: 2 }, fields: [], rows: [] }, context._psSchemeCache.generation);
  assert.equal(context.psGetSchemeView('scheme-1'), null, 'a refreshed data version must not reuse the old DOM');
});


test('reference field dropdown shows readable field names while retaining internal keys as option values', () => {
  assert.ok(ui.includes(`value="'+esc(item.field_key)+'">'+esc(item.field_name)+'</option>'`));
  assert.equal(ui.includes(`esc(item.field_name)+' ['+esc(item.field_key)+']`), false);
});

test('builtin SRP editor allows direct formula or reference mode and submits the selected source field', () => {
  assert.ok(ui.includes('const fieldTypeOptions=isSrp'));
  assert.ok(ui.includes('id="ps-field-type" onchange="psToggleFormula()"'));
  assert.ok(ui.includes("data.field_type==='reference'?{field_type:'reference',source_scheme_id:data.source_scheme_id,source_field_key:data.source_field_key}"));
  assert.ok(ui.includes("f.field_key==='srp'&&f.field_type!=='reference'"));
});

test('builtin SRP references are stored at scheme level, included in source fields, and cycle-checked', () => {
  assert.ok(migration.includes("srp_source_scheme_id TEXT NOT NULL DEFAULT ''"));
  assert.ok(migration.includes("srp_source_field_key TEXT NOT NULL DEFAULT ''"));
  assert.ok(api.includes('function buildBuiltinSrpField(scheme)'));
  assert.ok(api.includes("field_type: isReference ? 'reference' : 'formula'"));
  assert.ok(api.includes("srp_source_scheme_id = ?, srp_source_field_key = ?"));
  assert.ok(api.includes("srp_source_scheme_id AS source_scheme_id"));
  assert.ok(api.includes("referenceChainReachesScheme(sourceScheme.id, scheme.id)"));
  assert.ok(api.includes("srpSource = 'reference'"));
});

test('builtin SRP formula rules and reference settings survive history restore and scheme copy', () => {
  assert.ok(migration.includes("srp_formula_rules TEXT NOT NULL DEFAULT '{}'"));
  assert.ok(api.includes("formula_rules: String(scheme.srp_formula_rules || '{}')"));
  assert.ok(api.includes("srp_formula_rules = ?, srp_source_scheme_id = ?, srp_source_field_key = ?"));
  assert.ok(api.includes("snapshot.scheme && snapshot.scheme.srp_formula_rules || '{}'"));
  assert.ok(api.includes("sourceHasSrpReference"));
  assert.ok(api.includes("String(source.srp_source_scheme_id || '')"));
  assert.ok(ui.includes("srp_formula_rules:data.formula_rules"));
});


test('reference source selection and saving preserve quotation permissions through nested references', () => {
  assert.ok(api.includes('function fieldRequiresQuotationPermission'));
  assert.ok(api.includes('fieldRequiresQuotationPermission(sourceScheme.id, sourceFieldKey)'));
  assert.ok(api.includes('!fieldRequiresQuotationPermission(scheme.id, field.field_key)'));
  assert.ok(api.includes("fieldRequiresQuotationPermission(scheme.id, 'srp')"));
});

test('builtin SRP reference uses source field formatting instead of always forcing target currency', () => {
  assert.ok(ui.includes("f.field_key==='srp'&&f.field_type!=='reference'"));
  assert.ok(ui.includes("fieldText(value,sourceField||{field_type:'number',display_format:'number'})"));
});


test('builtin SRP reference keeps inline manual override while displaying the referenced field unit and percentage scale', () => {
  assert.ok(ui.includes("const isReference=f.field_type==='reference'"));
  assert.ok(ui.includes("f.display_format==='percent'&&f.reference_value_type==='formula'?100:1"));
  assert.ok(ui.includes('data-value-scale=') && ui.includes('referenceScale'));
  assert.ok(ui.includes("r.srp_source==='manual'"));
  assert.ok(ui.includes("const valueScale=key==='srp'?Math.max(1,Number(input.getAttribute('data-value-scale')||1)):1"));
  assert.ok(ui.includes("Number(raw)/valueScale"));
  assert.ok(ui.includes("f.reference_sync_quotation&&quoteCode"));
  assert.ok(ui.includes("tr('srpReferenceManualHint')"));
});


test('field manager supports selective copying from another active pricing scheme', () => {
  assert.match(ui, /psOpenFieldCopyModal/);
  assert.match(ui, /psFieldCopySourceChanged/);
  assert.match(ui, /psToggleFieldCopySelection/);
  assert.match(ui, /psConfirmCopyFields/);
  assert.match(ui, /copyFieldsHint/);
  assert.match(ui, /\/api\/price-system\/schemes\/.*\/fields\/copy/);
  assert.match(api, /app\.post\('\/api\/price-system\/schemes\/:id\/fields\/copy'/);
  assert.match(api, /buildPriceSystemFieldCopyPlan/);
  assert.match(api, /autoIncludedKeys/);
});

test('selective field copy endpoint preserves existing target fields and does not copy SKU-specific values', () => {
  assert.match(api, /already_exists/);
  assert.match(api, /price_system_fields \(id, scheme_id, field_key, field_name, field_type, unit, applicable_categories, formula, formula_rules, display_format, decimal_places, sync_wac, sync_quotation, source_scheme_id, source_field_key, sort_order, is_active\)/);
  assert.match(api, /从其他价格方案复制费用字段配置/);
  assert.doesNotMatch(api.slice(api.indexOf("app.post('/api/price-system/schemes/:id/fields/copy'"), api.indexOf("app.get('/api/price-system/schemes/:id/data'")), /INSERT INTO price_system_values/);
});


test('copied fields carry the source scheme field visibility preferences without copying SKU values', () => {
  assert.match(ui, /psGetHiddenFieldIds\(sourceId,state\.fieldCopyFields\)/);
  assert.match(ui, /psSaveHiddenFieldIds\(targetId/);
  assert.match(ui, /copiedKeys\.has\(key\)/);
  assert.match(ui, /sourceHiddenKeys\.includes\(key\)/);
});
test('reference scheme and field metadata are prefetched once per reference field, not queried per SKU', () => {
  const preload = api.indexOf('const referenceMetadataByField = new Map();');
  const rowStart = api.indexOf('const rows = skuRows.map(sku => {');
  const rowEnd = api.indexOf('const formulaFx = summarizeFormulaExchangeRates(fields, rows);', rowStart);
  assert.ok(preload >= 0 && rowStart > preload && rowEnd > rowStart);
  assert.match(api.slice(preload, rowStart), /referenceMetadataByField\.set\(field\.field_key, \{ sourceScheme, sourceField: sourceFieldMetadata \}\)/);
  const rowBuilder = api.slice(rowStart, rowEnd);
  assert.match(rowBuilder, /referenceMetadataByField\.get\(field\.field_key\)/);
  assert.doesNotMatch(rowBuilder, /getSchemeOrNull\(field\.source_scheme_id\)/);
  assert.doesNotMatch(rowBuilder, /getFormulaFieldDefinition\(field\.source_scheme_id/);
});

test('shared scheme reads reuse exact queries only within a single request',()=>{
 const vm=require('node:vm'),start=api.indexOf('  function readSharedSchemeRows('),end=api.indexOf('  async function getSchemeData(',start);
 assert.ok(start>=0&&end>start);
 const calls=[];
 const ctx={query(sql,params){calls.push({sql,params});return {rows:[{n:calls.length}]};}};
 vm.runInNewContext(api.slice(start,end),ctx);
 const cache=new Map(),read=(sql,params)=>ctx.readSharedSchemeRows(cache,sql,params);
 const sql='SELECT sku_code FROM inventory WHERE country = ? AND warehouse = ?';
 const a=read(sql,['ID','A']);
 assert.equal(read(sql,['ID','A']),a);
 assert.equal(calls.length,1);
 assert.notEqual(read(sql,['ID','B']),a);
 assert.notEqual(read(sql,['MY','A']),a);
 assert.notEqual(read(sql+' AND sku_code = ?',['ID','A','SKU']),a);
 assert.equal(calls.length,4);
 const next=ctx.readSharedSchemeRows(new Map(),sql,['ID','A']);
 assert.notEqual(next,a);assert.equal(calls.length,5);
});
test('full scheme request shares identical field, inventory and history reads with its recursive references',()=>{
 const start=api.indexOf('  async function getSchemeData('),end=api.indexOf('    const inboundBatchesBySku = projectedInboundBatchesBySku',start);
 assert.ok(start>=0&&end>start);
 const part=api.slice(start,end);
 assert.match(part,/const sharedReads = new Map\(\)/);
 assert.match(part,/const rawFields = readSharedSchemeRows\(sharedReads,/);
 assert.match(part,/const skuRows = readSharedSchemeRows\(sharedReads,/);
 assert.match(part,/const historyRows = readSharedSchemeRows\(sharedReads,/);
 assert.match(api,/buildSchemeData\(req, res, sourceScheme, referenceStack\.concat\(String\(scheme\.id\)\), cache, fxRates, detailSku, sharedReads\)/);
});

test('recursive price schemes reuse three identical inbound reads without changing batch allocation or crossing scope',()=>{
 const vm=require('node:vm');
 const start=api.indexOf('  function projectedInboundBatchesBySku('),end=api.indexOf('  function wacCountryAliases(',start);
 const readStart=api.indexOf('  function readSharedSchemeRows('),readEnd=api.indexOf('  async function getSchemeData(',readStart);
 assert.ok(start>=0&&end>start&&readStart>=0&&readEnd>readStart);
 let calls=0;
 const ctx={wacCountryAliases:s=>[s.country.toLowerCase()],query(sql){
  calls++;
  if(sql.includes("NOT EXISTS (SELECT 1 FROM logistics_batches"))return {rows:[{ci_id:'u',ci_no:'CI-U',sku_code:'A',warehouse:'W1',shipped_qty:8,arrived_qty:3}]};
  if(sql.includes("ci.ci_logistics_status"))return {rows:[{batch_id:'domestic:d',batch_no:'CI-D',ci_no:'CI-D',sku_code:'A',warehouse:'W1',eta_date:'2026-12-30',shipped_qty:4}]};
  return {rows:[{batch_id:'b',batch_no:'B',ci_id:'i',ci_no:'CI-I',sku_code:'A',warehouse:'W1',eta_date:'2027-01-02',shipped_qty:12,arrived_qty:2,packing_qty:10}]};
 }};
 vm.runInNewContext(api.slice(readStart,readEnd)+api.slice(start,end),ctx);
 const shared=new Map(),run=(scheme,skus,scope,cache)=>ctx.projectedInboundBatchesBySku(scheme,skus,scope,cache);
 const a=run({country:'ID',sales_channel:'Shopee'},['A'],['W1'],shared);
 const b=run({country:'ID',sales_channel:'Offline'},['A'],['W1'],shared);
 assert.equal(calls,3);assert.deepEqual(JSON.parse(JSON.stringify(a.get('A'))),JSON.parse(JSON.stringify(b.get('A'))));
 assert.equal(a.get('A').length,3);assert.equal(a.get('A').reduce((n,r)=>n+r.quantity,0),19);
 assert.notEqual(a,b);assert.notEqual(a.get('A'),b.get('A'));
 run({country:'ID'},['A'],['W2'],shared);assert.equal(calls,6);
 run({country:'MY'},['A'],['W1'],shared);assert.equal(calls,9);
 run({country:'ID'},['A'],['W1'],new Map());assert.equal(calls,12);
});

test('full scheme reference loading omits detail-only metadata queries without changing reference values',()=>{
 const vm=require('node:vm');
 const start=api.indexOf('      const sourceFieldCacheKey = sourceSchemeId');
 const end=api.indexOf('      referencePerfDetails.push({',start);
 assert.ok(start>=0&&end>start);
 const code=api.slice(start,end);
 let reads=0;
 const ctx={
  sourceSchemeId:'S',sourceFieldKey:'srp',sourceScheme:{id:'S'},field:{source_scheme_id:'S',field_key:'R'},
  referenceFieldMetadataCache:new Map(),referenceMetadataByField:new Map(),
  getFormulaFieldDefinition(s,k){reads++;assert.equal(s,'S');assert.equal(k,'srp');return {field_type:'formula'};},
  detailSku:''
 };
 const run=()=>vm.runInNewContext('{'+code+'}',ctx);
 run();run();assert.equal(reads,0);
 assert.equal(ctx.referenceMetadataByField.get('R').sourceField,undefined);
 ctx.detailSku='SKU1';run();run();assert.equal(reads,1);
 assert.equal(ctx.referenceMetadataByField.get('R').sourceField.field_type,'formula');
 const rs=api.indexOf('const sourceValues = referenceValuesByField.get(field.field_key);');
 const re=api.indexOf("if (field.field_key === 'srp' && manualSrpBySku.has",rs);
 const resolve=api.slice(rs,re);
 assert.ok(rs>=0&&re>rs);
 assert.match(resolve,/resolved\[key\] = raw == null/);
 assert.match(resolve,/if \(collectCalculationDetails\) calculationDetails\[key\]/);
 assert.match(resolve,/if \(resolved\[key\] == null\)/);
});

test('shared scope metadata reads preserve single-row semantics and never cross requests',()=>{
 const vm=require('node:vm');
 const readStart=api.indexOf('  function readSharedSchemeRows('),readEnd=api.indexOf('  async function getSchemeData(',readStart);
 const start=api.indexOf('  function wacCountryAliases('),end=api.indexOf('  function latestWacRowsForSkus(',start);
 assert.ok(readStart>=0&&readEnd>readStart&&start>=0&&end>start);
 const oneCalls=[],manyCalls=[];
 const ctx={queryOne(sql,params){oneCalls.push([sql,params]);if(sql.includes('FROM countries'))return params[0]==='Indonesia'?{code:'ID'}:null;return {value:'90'};},query(sql,params){manyCalls.push([sql,params]);return {rows:[{name:'W1'}]};}};
 vm.runInNewContext(api.slice(readStart,readEnd)+api.slice(start,end),ctx);
 const shared=new Map();
 assert.ok(ctx.wacCountryAliases({country:'Indonesia'},shared).includes('id'));
 assert.ok(ctx.wacCountryAliases({country:'Indonesia'},shared).includes('indonesia'));
 assert.equal(oneCalls.length,1);
 assert.deepEqual(Array.from(ctx.wacCountryAliases({country:'unknown'},shared)),['unknown']);
 ctx.wacCountryAliases({country:'unknown'},shared);
 assert.equal(oneCalls.length,2);
 const sql="SELECT value FROM system_config WHERE key = 'sales_stats_days'";
 assert.equal(ctx.readSharedSchemeRow(shared,sql).value,'90');
 assert.equal(ctx.readSharedSchemeRow(shared,sql).value,'90');
 assert.equal(oneCalls.length,3);
 ctx.readSharedSchemeRows(shared,sql,[]);
 assert.equal(manyCalls.length,1);
 assert.equal(ctx.readSharedSchemeRow(shared,sql).value,'90');
 ctx.wacCountryAliases({country:'Indonesia'},new Map());
 ctx.wacCountryAliases({country:'Indonesia'});
 assert.equal(oneCalls.length,5);
 const scopeSql='SELECT name FROM warehouses WHERE id IN (?)';
 ctx.readSharedSchemeRows(shared,scopeSql,['a']);ctx.readSharedSchemeRows(shared,scopeSql,['a']);
 ctx.readSharedSchemeRows(shared,scopeSql,['b']);
 assert.equal(manyCalls.length,3);
});
