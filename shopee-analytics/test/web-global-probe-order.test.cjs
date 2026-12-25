'use strict';

/**
 * 前端「跨脚本全局探测」的执行顺序守卫。
 *
 * ★ 为什么要这个测试
 *   index.html 里所有脚本都用 defer，**defer 按文档顺序执行**。
 *   app.js 排在第 5 位，而它要用到的那些 UI 模块（platform-connections、
 *   tiktok-ui、funnel-ui …）排在第 8 位以后。
 *
 *   所以 app.js 在**页面加载那一刻**读 window.ShopeeXXX 时，那些全局
 *   **还不存在**。2026-12-10 线上就因此出过「点击平台接入没反应」：
 *   openConnectionsPanelFromUrl() 里的 `if (!opener) return;` 直接放弃，
 *   窗口永远不弹，而且 URL 里的 ?panel=connections 也没被清掉。
 *
 * ★ 这个测试守的是一条规则
 *   **页面加载那一刻会执行到的代码里，不允许裸读取别的脚本导出的全局。**
 *
 *   什么算「加载那一刻会执行」：
 *     - 顶层语句 —— 会执行；
 *     - 顶层 IIFE 的函数体 —— 也会执行（IIFE 是立即调用的）；
 *     - 具名函数 / 箭头函数的函数体 —— 不算（只有被调用时才执行）。
 *
 * ★ 只算「读取」不算「写入」
 *   `window.ShopeeI18n = api` 是脚本在**导出**自己的全局 —— 那是提供方，
 *   不该被算成违规。判断方式：看这个 MemberExpression 是不是某个
 *   AssignmentExpression 的 left。
 *
 * ★ 三个必须记住的坑（都踩过）
 *   1. 遍历 acorn 的 AST 要用 `for...in`，**不能**用 Object.keys：
 *      acorn 8 把部分子节点挂在原型链上，Object.keys 只返回 type/start/end，
 *      遍历会立刻断掉。
 *   2. 判断「v 是不是子节点」要写 `typeof v === 'object' && typeof v.type === 'string'`，
 *      **不能**写 `typeof v.type === 'object'` —— v.type 是字符串，
 *      那个条件恒为 false，遍历会静默停在浅层（实测只走到 290 个节点、
 *      0 个 MemberExpression，看起来像"没有这类代码"）。
 *   3. IIFE 的函数体在 AST 里是「CallExpression 的 callee」，
 *      只从 ExpressionStatement 那一层去找会漏掉 —— 要在遍历时用父节点
 *      判断当前函数是不是某个调用的 callee。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const webDir = path.join(__dirname, '..', 'web');
const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');

// index.html 真正加载的脚本（按文档顺序 = 执行顺序）
const loadedScripts = [];
const scriptRe = /<script src="\/([^"]+)"[^>]*>/g;
let m;
while ((m = scriptRe.exec(indexHtml)) !== null) {
  loadedScripts.push(m[1]);
}
assert.ok(loadedScripts.length > 0, 'index.html 应当加载脚本');

// 别的脚本导出的全局（用来判断某个 window.X 是不是"别人的"）
const exportedGlobals = new Set();
for (const file of loadedScripts) {
  const filePath = path.join(webDir, file);
  if (!fs.existsSync(filePath)) continue;
  const src = fs.readFileSync(filePath, 'utf8');
  for (const name of src.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)) {
    exportedGlobals.add(name[1]);
  }
}
assert.ok(exportedGlobals.size > 0, '应当能识别出各脚本导出的全局');

const isFn = node => node.type === 'FunctionDeclaration'
  || node.type === 'FunctionExpression'
  || node.type === 'ArrowFunctionExpression';

/**
 * 收集「加载那一刻会执行到的」跨脚本全局读取。
 */
function collectImmediateProbes(file) {
  const source = fs.readFileSync(path.join(webDir, file), 'utf8');
  const ast = acorn.parse(source, { ecmaVersion: 2022, sourceType: 'script' });

  // 父节点映射：判断"这是不是赋值的左边"以及"这个函数是不是被立即调用"都要用
  const parent = new Map();
  (function buildParents(node, p) {
    if (!node || typeof node.type !== 'string') return;
    if (p) parent.set(node, p);
    for (const key in node) {
      if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item && typeof item.type === 'string') buildParents(item, node);
        }
      } else if (value && typeof value === 'object' && typeof value.type === 'string') {
        buildParents(value, node);
      }
    }
  })(ast, null);

  const found = [];
  const lineOf = index => source.slice(0, index).split('\n').length;

  /** 这个成员表达式是不是在**写**它（赋值的左边）？ */
  function isWrite(member) {
    const p = parent.get(member);
    return Boolean(p && p.type === 'AssignmentExpression' && p.left === member);
  }

  /** 这个函数是不是被立即调用的（某个 CallExpression 的 callee，或其 callee 的 object）？ */
  function isImmediatelyInvoked(fn) {
    const p = parent.get(fn);
    if (!p) return false;
    // (function(){...})()  → 父是 CallExpression 且 callee === fn
    if (p.type === 'CallExpression' && p.callee === fn) return true;
    // (function(){...}).call(...) → 父是 MemberExpression 且 object === fn
    if (p.type === 'MemberExpression' && p.object === fn) {
      const gp = parent.get(p);
      if (gp && gp.type === 'CallExpression' && gp.callee === p) return true;
    }
    // 序列表达式里的最后一个
    if (p.type === 'SequenceExpression') {
      const last = p.expressions[p.expressions.length - 1];
      if (last === fn) {
        const gp = parent.get(p);
        if (gp && gp.type === 'CallExpression' && gp.callee === p) return true;
      }
    }
    return false;
  }

  function visit(node, immediate) {
    if (!node || typeof node.type !== 'string') return;

    if (node.type === 'MemberExpression'
        && node.object && node.object.type === 'Identifier' && node.object.name === 'window'
        && !node.computed && node.property && node.property.name) {
      const name = node.property.name;
      if (exportedGlobals.has(name) && immediate && !isWrite(node)) {
        found.push({
          line: lineOf(node.start),
          global: name,
          text: source.split('\n')[lineOf(node.start) - 1].trim(),
        });
      }
    }

    // ★ 用 for...in：acorn 把部分子节点挂在原型链上，Object.keys 取不到。
    // ★ 判断子节点要写 typeof v === 'object'，不是 typeof v.type === 'object'。
    for (const key in node) {
      if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (!item || typeof item.type !== 'string') continue;
          visitChild(item, immediate);
        }
      } else if (value && typeof value === 'object' && typeof value.type === 'string') {
        visitChild(value, immediate);
      }
    }
  }

  function visitChild(node, immediate) {
    if (isFn(node)) {
      // 函数体默认不是「加载那一刻」执行的 —— 除非它被立即调用。
      if (isImmediatelyInvoked(node)) {
        for (const key in node) {
          if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue;
          const v = node[key];
          if (v && typeof v === 'object' && typeof v.type === 'string' && !isFn(v)) {
            visit(v, immediate);
          } else if (Array.isArray(v)) {
            for (const item of v) {
              if (item && typeof item.type === 'string' && !isFn(item)) visit(item, immediate);
            }
          }
        }
      }
      return;
    }
    visit(node, immediate);
  }

  for (const stmt of ast.body) {
    if (isFn(stmt)) continue;   // 顶层具名函数：函数体不是加载那一刻执行的
    visit(stmt, true);
  }
  return found;
}

const problems = [];
for (const file of loadedScripts) {
  const filePath = path.join(webDir, file);
  if (!fs.existsSync(filePath)) continue;
  for (const probe of collectImmediateProbes(file)) {
    problems.push({
      file,
      line: probe.line,
      global: probe.global,
      text: probe.text.slice(0, 120),
    });
  }
}

assert.deepStrictEqual(
  problems,
  [],
  '页面加载那一刻会执行到的代码里，不允许裸读取别的脚本导出的全局。\n'
  + 'defer 按文档顺序执行：app.js 排第 5 位，它依赖的 UI 模块排在第 8 位以后，\n'
  + '所以那一刻那些全局还不存在。\n'
  + '要读取别的脚本，请：① 放进会被用户触发的函数里；\n'
  + '② 或在 DOMContentLoaded / load 之后再读；\n'
  + '③ 或改用事件委托（委托监听写在提供方的脚本里，天然安全）。\n'
  + '出问题: ' + JSON.stringify(problems, null, 2),
);

// ---- 已修的那处必须有兜底 -------------------------------------------------

const app = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
const panelBlock = app.slice(
  app.indexOf('(function openConnectionsPanelFromUrl()'),
  app.indexOf('// 「导入数据」在数据状态页里'),
);
assert.ok(panelBlock.length > 100, '找不到 openConnectionsPanelFromUrl');
assert.match(
  panelBlock,
  /lazyLoadScript\('\/platform-connections-ui-v1\.js(?:\?[^']*)?'\)\.then\(tryOpen\)/,
  'openConnectionsPanelFromUrl 必须懒加载平台接入模块后再开窗口',
);
assert.doesNotMatch(
  panelBlock,
  /if \(!opener\) return;/,
  '不能再在全局未就绪时直接放弃 —— 那正是「点了没反应」的成因',
);

console.log('web global probe order tests: ok');
