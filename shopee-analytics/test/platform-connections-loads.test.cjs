'use strict';

/**
 * The window script runs to the end.
 *
 * The export list names everything the window offers. Naming something
 * that is not there — because it was removed and the list was not — makes
 * the whole file throw at that line, so the window is never handed to
 * the page at all. Clicking it then does nothing, and nothing says why.
 *
 * The list looks right in the source. Only running the script says
 * otherwise, so this runs it.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const test = () => {
  const source = read('web/platform-connections-ui-v1.js');

  // ── 名单上的每一个都得真的存在 ────────────────────────────────
  const match = source.match(/window\.ShopeePlatformConnections = \{([^}]*)\}/);
  assert(match, 'the window is not handed to the page');
  const names = match[1].split(',').map(part => part.trim()).filter(Boolean);
  assert(names.length, 'the list of names is empty');
  for (const name of names) {
    const defined = new RegExp(`function ${name}\\b`).test(source)
      || new RegExp(`(const|let|var) ${name}\\b`).test(source);
    assert(defined, `${name} is on the list but is not there — the whole file throws on that line`);
  }

  // ── ★ 真的把它跑起来 ───────────────────────────────────────────
  //   一个最小的浏览器：window、document、sessionStorage。
  const elements = new Map();
  const element = () => ({
    innerHTML: '',
    textContent: '',
    value: '',
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    style: {},
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    appendChild() {},
    focus() {},
    getAttribute() { return null; },
    setAttribute() {},
    closest() { return null; },
  });
  const document = {
    body: element(),
    documentElement: element(),
    createElement: () => element(),
    querySelector: sel => elements.get(sel) || null,
    querySelectorAll: () => [],
    getElementById: id => elements.get('#' + id) || null,
    addEventListener() {},
    removeEventListener() {},
  };
  const sandbox = {
    window: {},
    document,
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { href: 'http://localhost/', search: '', pathname: '/', hash: '' },
    navigator: { language: 'zh-CN' },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  };
  sandbox.window.window = sandbox.window;
  sandbox.window.document = document;
  sandbox.window.sessionStorage = sandbox.sessionStorage;
  sandbox.window.location = sandbox.location;
  sandbox.window.fetch = sandbox.fetch;
  vm.createContext(sandbox);

  // ★ 不许抛错 ★
  vm.runInContext(source, sandbox);

  // ★ 窗口真的交出去了吗 ★
  assert(sandbox.window.ShopeePlatformConnections, 'the window was never handed to the page');
  for (const name of ['open', 'close', 'showTab']) {
    assert(typeof sandbox.window.ShopeePlatformConnections[name] === 'function',
      `${name} is not there`);
  }

  console.log('Platform connections load tests: ok');
};

test();
