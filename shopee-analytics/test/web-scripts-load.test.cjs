'use strict';

/**
 * Every script on the page loads.
 *
 * A browser loads a script and moves on: if it throws while loading, the
 * page says nothing — the rest of that script simply is not there. The
 * platform connections window was in that state for a day: it threw
 * while loading, so the page never got the window, and clicking it did
 * nothing at all. Nothing said why.
 *
 * A test that looks for names in the source cannot see this — the names
 * were all there. Only running the script can.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const webDir = path.join(root, 'web');

/** A browser just enough for these scripts to load. */
function makeSandbox() {
  const element = () => ({
    innerHTML: '', textContent: '', value: '', dataset: {}, style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {}, appendChild() {}, focus() {},
    getAttribute() { return null; }, setAttribute() {}, closest() { return null; },
  });
  const elements = new Map();
  const document = {
    body: element(), head: element(), documentElement: element(), createElement: () => element(),
    querySelector: s => elements.get(s) || null, querySelectorAll: () => [],
    getElementById: i => elements.get('#' + i) || null,
    addEventListener() {}, removeEventListener() {},
  };
  const listeners = [];
  const sandbox = {
    window: {}, document, console,
    // 这些脚本加载时要用到的东西 —— 少了任何一样，
    // 它们就会因为「沙箱里没有」而抛错，而那不是它们自己的毛病。
    URLSearchParams, URL, URLSearchParams,
    Node: function Node() {}, Element: function Element() {}, HTMLElement: function HTMLElement() {},
    // 浏览器里本来就有的全局对象 —— 少了它们，脚本会因为「这里没有」而抛错，
    // 而那不是脚本自己的毛病。
    NodeFilter: { SHOW_ALL: -1, SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    IntersectionObserver: class { observe() {} disconnect() {} unobserve() {} },
    ResizeObserver: class { observe() {} disconnect() {} unobserve() {} },
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; Object.assign(this, init || {}); } },
    Event: class Event { constructor(type) { this.type = type; } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    CSS: { escape: value => String(value) },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { href: 'http://localhost/', search: '', pathname: '/', hash: '', origin: 'http://localhost' },
    navigator: { language: 'zh-CN', languages: ['zh-CN'] },
    history: { pushState() {}, replaceState() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    fetch: async () => ({ ok: true, json: async () => ({}), text: async () => '' }),
    addEventListener: (...args) => listeners.push(args),
    removeEventListener() {},
    dispatchEvent() {},
    innerWidth: 1280, innerHeight: 800,
  };
  sandbox.window.window = sandbox.window;
  sandbox.window.document = document;
  sandbox.window.sessionStorage = sandbox.sessionStorage;
  sandbox.window.localStorage = sandbox.localStorage;
  sandbox.window.location = sandbox.location;
  sandbox.window.navigator = sandbox.navigator;
  sandbox.window.fetch = sandbox.fetch;
  sandbox.window.addEventListener = sandbox.addEventListener;
  sandbox.window.removeEventListener = sandbox.removeEventListener;
  sandbox.window.dispatchEvent = sandbox.dispatchEvent;
  sandbox.window.matchMedia = sandbox.matchMedia;
  sandbox.window.requestAnimationFrame = sandbox.requestAnimationFrame;
  sandbox.window.URLSearchParams = URLSearchParams;
  sandbox.window.Node = sandbox.Node;
  sandbox.window.setTimeout = sandbox.setTimeout;
  sandbox.window.clearTimeout = sandbox.clearTimeout;
  sandbox.window.setInterval = sandbox.setInterval;
  sandbox.window.clearInterval = sandbox.clearInterval;
  sandbox.window.HTMLElement = sandbox.HTMLElement;
  sandbox.globalThis = sandbox.window;
  vm.createContext(sandbox);
  return sandbox;
}

const test = () => {
  const files = fs.readdirSync(webDir).filter(name => name.endsWith('.js')).sort();
  assert(files.length, 'there are no scripts to check');

  // ★ 分清两种失败：
  //   · 语法错、或者读到一个不存在的名字（ReferenceError）
  //     —— 这是脚本自己的毛病，浏览器会静静地把整个脚本丢掉，
  //       页面什么都不说，点那个入口就毫无反应。
  //   · 别的错（往 DOM 里塞东西时拿不到节点）
  //     —— 这是这个假浏览器不够，脚本本身没事。
  const broken = [];
  for (const name of files) {
    const source = fs.readFileSync(path.join(webDir, name), 'utf8');
    const sandbox = makeSandbox();
    try {
      vm.runInContext(source, sandbox);
    } catch (error) {
      const own = error instanceof ReferenceError
        || error instanceof SyntaxError
        || /is not defined/.test(String(error.message));
      if (own) broken.push({ name, message: error.message });
    }
  }

  assert.strictEqual(broken.length, 0,
    'these scripts fail while loading, so the page silently loses them:\n'
    + broken.map(item => `  · ${item.name}: ${item.message}`).join('\n'));

  // The window over the platform connections is the one that has to be
  // there: without it, clicking the entry does nothing.
  const sandbox = makeSandbox();
  const source = fs.readFileSync(path.join(webDir, 'platform-connections-ui-v1.js'), 'utf8');
  vm.runInContext(source, sandbox);
  assert(sandbox.window.ShopeePlatformConnections, 'the platform connections window was never handed to the page');
  for (const name of ['open', 'close', 'showTab']) {
    assert(typeof sandbox.window.ShopeePlatformConnections[name] === 'function', `${name} is not there`);
  }

  console.log(`Web scripts load tests: ok (${files.length} scripts)`);
};

test();
