'use strict';

const BUILTIN_PRICE_VARIABLES = Object.freeze([
  'purchase_price_rmb',
  'purchase_price_usd',
  'exchange_rate',
  'standard_purchase_price',
  'reference_customs_rate',
  'landing_cost',
  'projected_wac',
  'srp',
  'stock_qty',
  'inventory_qty'
]);

function roundFormulaValue(value, digits) {
  if (!Number.isInteger(digits)) throw new Error('ROUND 函数第二个参数必须是整数');
  if (Math.abs(digits) > 12) throw new Error('ROUND 函数保留位数必须在 -12 到 12 之间');
  const factor = 10 ** Math.abs(digits);
  const absoluteValue = Math.abs(value);
  const scaled = digits >= 0 ? absoluteValue * factor : absoluteValue / factor;
  if (!Number.isFinite(scaled)) throw new Error('ROUND 计算结果不是有效数字');
  // Round half away from zero and compensate for common binary floating-point
  // representations such as 1.005 * 100 === 100.49999999999999.
  const tolerance = Number.EPSILON * Math.max(1, scaled) * 2;
  const rounded = Math.floor(scaled + 0.5 + tolerance);
  const result = (value < 0 ? -1 : 1) * (digits >= 0 ? rounded / factor : rounded * factor);
  if (!Number.isFinite(result)) throw new Error('ROUND 计算结果不是有效数字');
  return result;
}

const SUPPORTED_FORMULA_FUNCTIONS = Object.freeze({
  MIN: (...values) => Math.min(...values),
  MAX: (...values) => Math.max(...values),
  ROUND: roundFormulaValue
});

function normalizeExpression(expression) {
  let source = String(expression == null ? '' : expression).trim();
  if (source.startsWith('=')) {
    source = source.slice(1).trim();
    if (source.startsWith('=')) throw new Error('公式开头只能有一个等号');
  }
  return source;
}

function tokenize(expression) {
  const source = normalizeExpression(expression);
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    if (/\s/.test(source[i])) { i++; continue; }
    const rest = source.slice(i);
    const number = rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
    if (number) {
      tokens.push({ type: 'number', value: Number(number[0]) });
      i += number[0].length;
      continue;
    }
    const identifier = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (identifier) {
      tokens.push({ type: 'identifier', value: identifier[0] });
      i += identifier[0].length;
      continue;
    }
    if ('+-*/(),%'.includes(source[i])) {
      tokens.push({ type: source[i], value: source[i] });
      i++;
      continue;
    }
    throw new Error('公式包含不支持的字符：' + source[i]);
  }
  if (tokens.length > 500) throw new Error('公式过长，请拆分计算');
  return tokens;
}

function getFormulaVariables(expression) {
  const seen = new Set();
  const tokens = tokenize(expression);
  tokens.forEach((token, index) => {
    if (token.type !== 'identifier') return;
    if (tokens[index + 1] && tokens[index + 1].type === '(') return;
    seen.add(token.value);
  });
  return Array.from(seen);
}

function buildPercentVariables(options) {
  return new Set(
    options && Array.isArray(options.percentVariables)
      ? options.percentVariables.map(name => String(name || '').trim()).filter(Boolean)
      : []
  );
}

function evaluateFormula(expression, variables, options) {
  return evaluateFormulaTokens(tokenize(expression), variables, buildPercentVariables(options));
}

// Scope the token cache to one scheme evaluation; never reuse SKU values or results.
function createFormulaEvaluator(options) {
  const percentVariables = buildPercentVariables(options);
  const tokenCache = new Map();
  const maxCachedExpressions = 256;
  return function evaluateCachedFormula(expression, variables) {
    let tokens = tokenCache.get(expression);
    if (!tokens) {
      tokens = tokenize(expression);
      if (tokenCache.size >= maxCachedExpressions) tokenCache.delete(tokenCache.keys().next().value);
      tokenCache.set(expression, tokens);
    }
    return evaluateFormulaTokens(tokens, variables, percentVariables);
  };
}

function evaluateFormulaTokens(tokens, variables, percentVariables) {
  if (!tokens.length) throw new Error('公式不能为空');
  let cursor = 0;
  const values = variables || {};

  function peek(type) { return cursor < tokens.length && tokens[cursor].type === type; }
  function take() { return tokens[cursor++]; }

  function parsePrimary() {
    if (peek('number')) return take().value;
    if (peek('identifier')) {
      const name = take().value;
      if (peek('(')) {
        const functionName = name.toUpperCase();
        const formulaFunction = Object.prototype.hasOwnProperty.call(SUPPORTED_FORMULA_FUNCTIONS, functionName) ? SUPPORTED_FORMULA_FUNCTIONS[functionName] : null;
        if (!formulaFunction) throw new Error('不支持的公式函数：' + name);
        take();
        if (peek(')')) throw new Error(functionName + ' 函数至少需要一个参数');
        const args = [];
        while (true) {
          args.push(parseExpression());
          if (peek(',')) {
            take();
            if (peek(')') || cursor >= tokens.length) throw new Error('函数参数不能为空');
            continue;
          }
          if (peek(')')) {
            take();
            break;
          }
          if (cursor >= tokens.length) throw new Error('公式括号不匹配');
          throw new Error('函数参数之间请使用逗号');
        }
        if (functionName === 'ROUND' && args.length !== 2) throw new Error('ROUND 函数需要两个参数：ROUND(数值, 保留位数)');
        const result = formulaFunction(...args);
        if (!Number.isFinite(result)) throw new Error('公式计算结果不是有效数字');
        return result;
      }
      if (!Object.prototype.hasOwnProperty.call(values, name) && name !== 'exchange_rate') {
        throw new Error('公式引用了未知字段：' + name);
      }
      if (values[name] == null || values[name] === '') {
        if (name === 'exchange_rate') throw new Error('实时汇率暂不可用，请检查库存总表汇率');
        throw new Error('公式引用字段缺少有效值：' + name);
      }
      let value = Number(values[name]);
      if (!Number.isFinite(value)) throw new Error('字段不是有效数字：' + name);
      if (name === 'exchange_rate' && value <= 0) throw new Error('实时汇率暂不可用，请检查库存总表汇率');
      if (percentVariables.has(name)) value /= 100;
      return value;
    }
    if (peek('(')) {
      take();
      const value = parseExpression();
      if (!peek(')')) throw new Error('公式括号不匹配');
      take();
      return value;
    }
    throw new Error('公式语法错误');
  }

  function parseUnary() {
    if (peek('+')) { take(); return parseUnary(); }
    if (peek('-')) { take(); return -parseUnary(); }
    let value = parsePrimary();
    if (peek('%')) { take(); value /= 100; }
    return value;
  }

  function parseTerm() {
    let value = parseUnary();
    while (peek('*') || peek('/')) {
      const operator = take().type;
      const right = parseUnary();
      if (operator === '/' && right === 0) throw new Error('公式不能除以 0');
      value = operator === '*' ? value * right : value / right;
    }
    return value;
  }

  function parseExpression() {
    let value = parseTerm();
    while (peek('+') || peek('-')) {
      const operator = take().type;
      const right = parseTerm();
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  }

  const result = parseExpression();
  if (cursor !== tokens.length) throw new Error('公式存在多余内容');
  if (!Number.isFinite(result)) throw new Error('公式计算结果不是有效数字');
  return result;
}

function validateFormula(expression, allowedVariables, options) {
  const variables = getFormulaVariables(expression);
  const allowed = new Set(allowedVariables || []);
  const unknown = variables.filter(name => !allowed.has(name));
  if (unknown.length) throw new Error('公式引用了未知字段：' + unknown.join(', '));
  const sample = {};
  variables.forEach(name => { sample[name] = 1; });
  evaluateFormula(expression, sample, options);
  return { valid: true, variables };
}

module.exports = {
  BUILTIN_PRICE_VARIABLES,
  SUPPORTED_FORMULA_FUNCTIONS,
  tokenize,
  getFormulaVariables,
  evaluateFormula,
  createFormulaEvaluator,
  validateFormula
};
