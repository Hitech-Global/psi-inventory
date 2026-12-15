'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { BUILTIN_PRICE_VARIABLES, evaluateFormula, createFormulaEvaluator, getFormulaVariables, validateFormula } = require('../price-system-formula');

test('evaluates arithmetic, precedence, parentheses and unary signs', () => {
  assert.ok(Math.abs(evaluateFormula('(purchase_price_rmb + freight) * 1.08', { purchase_price_rmb: 100, freight: 20 }) - 129.6) < 1e-9);
  assert.equal(evaluateFormula('-2 + 3 * 4', {}), 10);
  assert.equal(evaluateFormula('10 / (2 + 3)', {}), 2);
});

test('lists formula variables and validates against available fields', () => {
  assert.deepEqual(getFormulaVariables('fob + platform_fee / 100 + fob'), ['fob', 'platform_fee']);
  assert.equal(validateFormula('fob + platform_fee', ['fob', 'platform_fee']).valid, true);
  assert.throws(() => validateFormula('fob + missing', ['fob']), /未知字段/);
});

test('rejects unsupported characters, malformed syntax and division by zero', () => {
  assert.throws(() => evaluateFormula('process.exit(1)', {}), /不支持的字符|语法错误/);
  assert.throws(() => evaluateFormula('(1 + 2', {}), /括号/);
  assert.throws(() => evaluateFormula('10 / 0', {}), /除以 0/);
});

test('current and projected WAC are explicit built-in formula sources', () => {
  assert.ok(BUILTIN_PRICE_VARIABLES.includes('landing_cost'));
  assert.ok(BUILTIN_PRICE_VARIABLES.includes('projected_wac'));
  assert.equal(BUILTIN_PRICE_VARIABLES.includes('inventory_wac'), false);
  assert.equal(BUILTIN_PRICE_VARIABLES.includes('weighted_avg_cost'), false);
  assert.throws(() => validateFormula('weighted_avg_cost', BUILTIN_PRICE_VARIABLES), /未知字段/);
  assert.ok(Math.abs(evaluateFormula('landing_cost * 1.1', { landing_cost: 100 }) - 110) < 1e-9);
  assert.ok(Math.abs(evaluateFormula('projected_wac * 1.1', { projected_wac: 80 }) - 88) < 1e-9);
  assert.equal(validateFormula('landing_cost + platform_fee', ['landing_cost', 'platform_fee']).valid, true);
});

test('supports percentage literals and SRP as a formula dependency', () => {
  assert.ok(BUILTIN_PRICE_VARIABLES.includes('srp'));
  assert.ok(Math.abs(evaluateFormula('7.2% * srp', { srp: 1000 }) - 72) < 1e-9);
  assert.equal(evaluateFormula('8%', {}), 0.08);
  assert.ok(Math.abs(evaluateFormula('-7.2% * srp', { srp: 1000 }) + 72) < 1e-9);
  assert.equal(validateFormula('7.2% * srp', BUILTIN_PRICE_VARIABLES).valid, true);
});


test('supports Excel-style optional equals and MIN/MAX functions', () => {
  const formula = '=MIN(srp * 6.5%, 80000)';
  assert.equal(evaluateFormula(formula, { srp: 1000000 }), 65000);
  assert.equal(evaluateFormula('MIN(srp * 6.5%, 80000)', { srp: 2000000 }), 80000);
  assert.equal(evaluateFormula('MAX(5, 10, 3)', {}), 10);
  assert.equal(evaluateFormula('min(5, MAX(10, 3))', {}), 5);
  assert.deepEqual(getFormulaVariables('=MIN(srp * 6.5%, MAX(platform_fee, 80000))'), ['srp', 'platform_fee']);
  assert.equal(validateFormula(formula, ['srp']).valid, true);
});

test('supports Excel-style ROUND with integer, decimal and negative precision', () => {
  assert.equal(evaluateFormula('ROUND(0.97 * srp, 0)', { srp: 147098 }), 142685);
  assert.equal(evaluateFormula('ROUND(1.005, 2)', {}), 1.01);
  assert.equal(evaluateFormula('ROUND(12.3456, 2)', {}), 12.35);
  assert.equal(evaluateFormula('ROUND(149, -2)', {}), 100);
  assert.equal(evaluateFormula('ROUND(150, -2)', {}), 200);
  assert.equal(evaluateFormula('ROUND(-1.5, 0)', {}), -2);
  assert.equal(evaluateFormula('round(srp * 0.97, 0)', { srp: 147098 }), 142685);
  assert.deepEqual(getFormulaVariables('ROUND(srp * 0.97, 0)'), ['srp']);
  assert.equal(validateFormula('ROUND(srp * 0.97, 0)', ['srp']).valid, true);
});

test('rejects invalid ROUND argument counts and precision values', () => {
  assert.throws(() => evaluateFormula('ROUND(1)', {}), /需要两个参数/);
  assert.throws(() => evaluateFormula('ROUND(1, 2, 3)', {}), /需要两个参数/);
  assert.throws(() => evaluateFormula('ROUND(1, 1.5)', {}), /必须是整数/);
  assert.throws(() => evaluateFormula('ROUND(1, 13)', {}), /-12 到 12/);
});

test('rejects unsupported functions, malformed function arguments and repeated equals', () => {
  assert.throws(() => evaluateFormula('SUM(1, 2)', {}), /不支持的公式函数/);
  assert.throws(() => evaluateFormula('constructor(1)', {}), /不支持的公式函数/);
  assert.throws(() => evaluateFormula('MIN(1,)', {}), /参数不能为空/);
  assert.throws(() => evaluateFormula('MIN(1, 2', {}), /括号不匹配/);
  assert.throws(() => evaluateFormula('==MIN(1, 2)', {}), /一个等号/);
  assert.throws(() => evaluateFormula('1, 2', {}), /多余内容/);
});

test('automatically normalizes referenced percentage fields without changing formula ratios', () => {
  const options = { percentVariables: ['dealer_profit_rate', 'ads_budget'] };
  assert.ok(Math.abs(evaluateFormula('srp * (1 - dealer_profit_rate)', { srp: 120700, dealer_profit_rate: 18 }, options) - 98974) < 1e-9);
  assert.equal(evaluateFormula('srp * ads_budget', { srp: 1000, ads_budget: 8 }, options), 80);
  assert.ok(Math.abs(evaluateFormula('srp * (1 - profit_rate)', { srp: 1000, profit_rate: 0.18 }, options) - 820) < 1e-9);
  assert.equal(validateFormula('srp * (1 - dealer_profit_rate)', ['srp', 'dealer_profit_rate'], options).valid, true);
});


test('supports live exchange-rate formula variable and fails closed when unavailable', () => {
  assert.ok(BUILTIN_PRICE_VARIABLES.includes('exchange_rate'));
  assert.equal(evaluateFormula('fob * exchange_rate', { fob: 4.38, exchange_rate: 18200 }), 79716);
  assert.equal(validateFormula('fob * exchange_rate', ['fob', ...BUILTIN_PRICE_VARIABLES]).valid, true);
  assert.throws(() => evaluateFormula('fob * exchange_rate', { fob: 4.38 }), /实时汇率暂不可用/);
});

test('does not silently convert missing formula inputs to zero', () => {
  assert.throws(() => evaluateFormula('wac_cost + 10', { wac_cost: null }), /缺少有效值/);
  assert.throws(() => evaluateFormula('wac_cost + 10', { wac_cost: '' }), /缺少有效值/);
  assert.throws(() => evaluateFormula('fob * exchange_rate', { fob: 4.38 }), /实时汇率暂不可用/);
});

test('request-local formula evaluator preserves original results and errors across SKU values and cache eviction', () => {
  const options = { percentVariables: ['fee', ' rate ', ''] };
  const evaluate = createFormulaEvaluator(options);
  const cases = [
    'ROUND(srp*(1-fee)-landing_cost,2)', '=MIN(srp*rate,MAX(5,landing_cost))',
    'fob*exchange_rate', '10/(srp-100)', 'srp + absent', 'ROUND(1,13)',
    '(-srp+2)*10%', 'MIN(1,)', 'srp + @', '', 'srp + landing_cost'
  ];
  const rows = [
    {srp:100,fee:8,rate:3,landing_cost:60,fob:4.38,exchange_rate:18200},
    {srp:250,fee:12,rate:1.5,landing_cost:100,fob:0,exchange_rate:1},
    {srp:0,fee:0,rate:0,landing_cost:null,fob:4.38,exchange_rate:null}
  ];
  const capture=fn=>{try{return {value:fn()};}catch(error){return {error:error.message};}};
  for(let pass=0;pass<2;pass++){
    for(const expression of cases)for(const row of rows)
      assert.deepEqual(capture(()=>evaluate(expression,row)),capture(()=>evaluateFormula(expression,row,options)));
    for(let i=0;i<300;i++)assert.equal(evaluate('srp + '+i,rows[0]),100+i);
  }
  const other=createFormulaEvaluator({percentVariables:[]});
  assert.equal(evaluate('srp*fee',rows[0]),8);
  assert.equal(other('srp*fee',rows[0]),800);
});
