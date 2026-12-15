'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { calculateLiveExchangeRate, summarizeFormulaExchangeRates } = require('../price-system-api');
const { BUILTIN_PRICE_VARIABLES, evaluateFormula } = require('../price-system-formula');

test('derives USD to IDR from the inventory summary RMB-base rates', () => {
  const result = calculateLiveExchangeRate('USD', 'IDR', {
    rates: {
      USD: { rate: 0.138, date: '2026-11-25', source: 'realtime' },
      IDR: { rate: 2732.24, date: '2026-11-25', source: 'db_today' }
    }
  });
  assert.equal(result.from_currency, 'USD');
  assert.equal(result.to_currency, 'IDR');
  assert.ok(Math.abs(result.rate - (2732.24 / 0.138)) < 1e-9);
  assert.equal(result.used_fallback, false);
});

test('supports RMB base and same-currency conversions', () => {
  const rates = { rates: { IDR: { rate: 2732.24, date: '2026-11-25', source: 'db_today' } } };
  assert.equal(calculateLiveExchangeRate('RMB', 'IDR', rates).rate, 2732.24);
  assert.equal(calculateLiveExchangeRate('IDR', 'IDR', rates).rate, 1);
  assert.equal(calculateLiveExchangeRate('CNY', 'IDR', rates).rate, 2732.24);
});

test('fails closed when either side of the live currency pair is unavailable', () => {
  assert.throws(() => calculateLiveExchangeRate('USD', 'IDR', { rates: { IDR: { rate: 2732.24 } } }), /实时汇率暂不可用/);
  assert.throws(() => calculateLiveExchangeRate('', 'IDR', { rates: {} }), /缺少来源币种/);
});

test('live exchange rate is available to formula validation and evaluation', () => {
  assert.ok(BUILTIN_PRICE_VARIABLES.includes('exchange_rate'));
  assert.equal(evaluateFormula('fob * exchange_rate', { fob: 4.38, exchange_rate: 18200 }), 79716);
  assert.throws(() => evaluateFormula('fob * exchange_rate', { fob: 4.38 }), /实时汇率暂不可用/);
});

test('summarizes every distinct source/target currency pair and rate for a formula column', () => {
  const summary = summarizeFormulaExchangeRates(
    [{ field_key: 'fob_thb' }],
    [
      { formula_exchange_rates: { fob_thb: { from_currency: 'RMB', to_currency: 'THB', rate: 4.56, used_fallback: false } } },
      { formula_exchange_rates: { fob_thb: { from_currency: 'USD', to_currency: 'THB', rate: 32.71, used_fallback: false } } },
      { formula_exchange_rates: { fob_thb: { from_currency: 'CNY', to_currency: 'THB', rate: 4.56, used_fallback: false } } },
      { formula_exchange_rates: { fob_thb: { from_currency: 'THB', to_currency: 'THB', rate: 1, used_fallback: false } } }
    ]
  );
  assert.equal(summary.fob_thb.mixed, true);
  assert.deepEqual(
    summary.fob_thb.rates.map(meta => [meta.from_currency, meta.to_currency, meta.rate]),
    [['RMB', 'THB', 4.56], ['USD', 'THB', 32.71]]
  );
});

test('omits same-currency identity conversions from formula header summaries', () => {
  const summary = summarizeFormulaExchangeRates(
    [{ field_key: 'fob_thb' }],
    [
      { formula_exchange_rates: { fob_thb: { from_currency: 'THB', to_currency: 'THB', rate: 1 } } },
      { formula_exchange_rates: { fob_thb: { from_currency: 'THB', to_currency: 'THB', rate: 1 } } }
    ]
  );
  assert.equal(Object.prototype.hasOwnProperty.call(summary, 'fob_thb'), false);
});

test('keeps a single currency pair compact when all SKUs use the same live rate', () => {
  const summary = summarizeFormulaExchangeRates(
    [{ field_key: 'fob_thb' }],
    [
      { formula_exchange_rates: { fob_thb: { from_currency: 'RMB', to_currency: 'THB', rate: 4.56 } } },
      { formula_exchange_rates: { fob_thb: { from_currency: 'RMB', to_currency: 'THB', rate: 4.56 } } }
    ]
  );
  assert.equal(summary.fob_thb.mixed, false);
  assert.equal(summary.fob_thb.rates.length, 1);
  assert.equal(summary.fob_thb.from_currency, 'RMB');
  assert.equal(summary.fob_thb.to_currency, 'THB');
  assert.equal(summary.fob_thb.rate, 4.56);
});

test('price system reuses the inventory currency resolver and exposes the compact pair in the column header', () => {
  const root = path.resolve(__dirname, '..');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const api = fs.readFileSync(path.join(root, 'price-system-api.js'), 'utf8');
  const ui = fs.readFileSync(path.join(root, 'assets/price-system.js'), 'utf8');
  assert.match(server, /resolveInventoryCurrencyRates, fetchImpl: fetch/);
  assert.match(api, /await resolveInventoryCurrencyRates/);
  assert.match(api, /formula_exchange_rates/);
  assert.match(ui, /\{key:'exchange_rate',label:'liveExchangeRate'\}/);
  assert.match(ui, /formulaExchangeRateLabel/);
  assert.match(ui, /from&&to&&from===to/);
  assert.match(ui, /join\(' → '\)/);
  assert.match(ui, /insertBefore\(indicator,fxSub\)/);
  assert.match(ui, /Array\.isArray\(meta\.rates\)/);
  assert.match(ui, /ps-fx-unit/);
  assert.match(api, /from === to/);
  assert.match(api, /summarizeFormulaExchangeRates\(fields, rows\)/);
});

test('FX dependency detection and currency preparation reuse source scheme metadata only inside one request', async () => {
 const vm = require('node:vm');
 const api = fs.readFileSync(path.join(__dirname,'..','price-system-api.js'),'utf8');
 const start=api.indexOf('  function getFxSourceScheme('),end=api.indexOf('  function resolveFormulaExchangeRate(',start);
 assert.ok(start>=0&&end>start);
 const schemes={A:{id:'A',currency:'USD'},B:{id:'B',currency:'THB'}};
 const refs=id=>({field_type:'reference',source_scheme_id:id});
 const catalogs={A:[refs('A')],B:[{field_type:'formula',formula:'fob * exchange_rate'}]};
 const lookupCalls=[],fieldCalls=[],rateCalls=[];
 const ctx={
  getSchemeOrNull(id){lookupCalls.push(id);return schemes[id]||null;},
  query(sql,params){if(sql.includes('price_system_fields')){fieldCalls.push(params[0]);return {rows:catalogs[params[0]]||[]};}if(sql.includes('FROM currencies'))return {rows:[{code:'IDR'}]};return {rows:[{currency:'MYR'}]};},
  parseFormulaRules:()=>({}),formulaUsesLiveExchangeRate:x=>String(x).includes('exchange_rate'),
  normalizePriceCurrencyCode:x=>String(x||'').toUpperCase(),
  fetchImpl: null,
  queryOne:()=>{throw Error('unexpected FX fallback');},
  resolveInventoryCurrencyRates:async({currencies,today})=>{rateCalls.push(currencies);return {rates:{USD:{rate:0.14}},rate_date:today};}
 };
 vm.runInNewContext(api.slice(start,end),ctx);
 const root={id:'root',currency:'IDR'},fields=[refs('A'),refs('A'),refs('missing'),refs('missing'),refs('B'),refs('B')];
 const shared=new Map();
 assert.equal(ctx.schemeRequiresLiveExchangeRate(root,fields,undefined,shared),true);
 assert.deepEqual(lookupCalls,['A','missing','B']);
 assert.deepEqual(fieldCalls,['A','B']);
 const rates=await ctx.resolveSchemeInventoryRates(root,fields,shared);
 assert.deepEqual(lookupCalls,['A','missing','B']);
 assert.deepEqual(Array.from(rateCalls[0]),['RMB','IDR','MYR','USD','THB']);
 assert.equal(rates.rates.USD.rate,0.14);
 assert.equal(ctx.schemeRequiresLiveExchangeRate(root,fields),true);
 assert.equal(lookupCalls.length,6);
});
