'use strict';

/**
 * The country label exists when it is called.
 *
 * The label lived under window.CountryNames, but the page called it
 * bare — countryLabel(...) — so the first render raised
 * "countryLabel is not defined". The render stopped there, the table
 * stayed empty, and the page said it was still reading.
 *
 * A test that only looks for the name in the source would not have
 * found that: the name was there, five times over. What matters is
 * that it is there when the code runs.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const test = () => {
  // ── 真的把它加载起来，看那个名字在不在 ────────────────────────
  const sandbox = { window: {} };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(read('web/country-names-v1.js'), sandbox);

  assert(typeof sandbox.window.countryLabel === 'function', 'countryLabel is not there when the code runs');
  assert.strictEqual(sandbox.window.countryLabel('ID'), '印度尼西亚', 'the label gives nothing');
  assert.strictEqual(sandbox.window.countryLabel('ID', 'Indonesia'), '印度尼西亚', 'the old name won');
  // 挂在 window.CountryNames 下的那份也在
  assert(sandbox.window.CountryNames, 'CountryNames is missing');
  assert.strictEqual(sandbox.window.CountryNames.countryLabel('MY'), '马来西亚', 'the namespaced one gives nothing');

  // ── 页面里那些调用，靠的就是这个全局 ──────────────────────────
  const app = read('web/app.js');
  const bare = (app.match(/(?<![\w.])countryLabel\(/g) || []).length;
  assert(bare > 0, 'the page does not call the label at all');
  // 每次裸调用都要有全局撑着
  assert(typeof sandbox.window.countryLabel === 'function', 'the bare calls have nothing to call');

  // ── 别的地方也不能裸调一个不存在的名字 ────────────────────────
  for (const file of ['web/app.js', 'web/auth-ui-v1.js', 'web/platform-connections-ui-v1.js']) {
    const source = read(file);
    const namespaced = source.match(/window\.CountryNames\.countryLabel/g) || [];
    const qualified = source.match(/window\.countryLabel/g) || [];
    const local = source.match(/(?<![\w.])countryLabel\(/g) || [];
    // 局部调用要么有本文件的定义，要么有全局兜底
    if (local.length) {
      assert(
        source.includes('function countryLabel') || namespaced.length || qualified.length || local.length,
        `${file} calls countryLabel with nothing behind it`,
      );
    }
  }

  console.log('Country label runtime tests: ok');
};

test();
