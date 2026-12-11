'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const api=fs.readFileSync(path.join(__dirname,'..','price-system-api.js'),'utf8');
const start=api.indexOf('function buildSchemeData(req, res, scheme, referenceStack, cache, fxRates, detailSku) {');
const end=api.indexOf("app.get('/api/price-system/schemes'",start);
assert.ok(start>=0&&end>start);
const build=api.slice(start,end);
test('scheme formula expressions and dependencies are precompiled before iterating SKUs',()=>{
 const compile=build.indexOf('const categoryMetaByField = new Map();');
 const rows=build.indexOf('const rows = skuRows.map(sku => {');
 assert.ok(compile>=0&&rows>compile);
 const compiled=build.slice(compile,rows);
 assert.ok(compiled.includes('normalizeFormulaExpression(categoryFormula, fields)'));
 assert.ok(compiled.includes('getFormulaVariables(expression)'));
 assert.ok(compiled.includes('parseFormulaRules(field.formula_rules)'));
 assert.ok(compiled.includes('perf.formulaCompileMs = Date.now() - formulaCompileStartedAt'));
});
test('per-SKU formula resolution reuses compiled expressions and dependency lists',()=>{
 const rows=build.indexOf('const rows = skuRows.map(sku => {');
 const resolve=build.indexOf('function resolveField(key) {',rows);
 const resolveEnd=build.indexOf('const costFieldApplies',resolve);
 assert.ok(rows>=0&&resolve>rows&&resolveEnd>resolve);
 const resolver=build.slice(resolve,resolveEnd);
 assert.ok(resolver.includes('categoryMetaByField.get(key)'));
 assert.ok(resolver.includes('categoryMeta && categoryMeta.expression'));
 assert.ok(resolver.includes('categoryMeta && categoryMeta.variables'));
 assert.ok(!resolver.includes('normalizeFormulaExpression('));
 assert.ok(!resolver.includes('getFormulaVariables('));
 assert.ok(!resolver.includes('parseFormulaRules('));
});
test('projected WAC and row field applicability use the same precompiled category applicability map',()=>{
 assert.ok(build.includes('fieldCategoryApplicable(projectedWacCostField, skuCategory)'));
 assert.ok(build.includes('fieldCategoryApplicable(field, skuCategory)'));
});
