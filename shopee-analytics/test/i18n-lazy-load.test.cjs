'use strict';

/**
 * i18n 词典按需加载契约（性能优化）。
 *
 * 锁定三件事：
 *   1. 默认中文不加载任何额外词典（i18n-langs-v1.js / i18n-pt-es-v1.js），
 *      首屏 i18n 体积从 ~3.2MB 降到核心引擎 ~150KB；
 *   2. 切换到 en/id/th/vi 时动态加载 i18n-langs-v1.js（EN_EXTRA / 三语词典）；
 *   3. 切换到 pt/es 时动态加载 i18n-pt-es-v1.js（葡/西词典）。
 *
 * 词典文件仍保留（i18n-en-coverage / i18n-asean-langs 直接读文件做源码断言），
 * 只是 index.html 不再静态引入，改为由 i18n-v1.js 按需动态注入。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const i18n = read('web/i18n-v1.js');
const langs = read('web/i18n-langs-v1.js');
const ptes = read('web/i18n-pt-es-v1.js');

function makeEl() {
  return {
    nodeType: 1, lang: '', textContent: '', dataset: {},
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return null; }, addEventListener() {},
    appendChild() {}, querySelectorAll() { return []; },
  };
}

// 模拟 document.head.appendChild 的按需加载：根据 src 同步执行对应词典并触发 onload。
// truncateOnce=true 时模拟 CDN/隧道把首次词典响应截断（onload 仍触发，但全局对象未赋值）。
function makeSandbox(options) {
  const truncateOnce = !!(options && options.truncateOnce);
  const errorOnce = !!(options && options.errorOnce);
  const chunked = !!(options && options.chunked);
  const scripts = { '/i18n-langs-v1.js': langs, '/i18n-pt-es-v1.js': ptes };
  const scriptBufs = { '/i18n-langs-v1.js': Buffer.from(langs, 'utf8'), '/i18n-pt-es-v1.js': Buffer.from(ptes, 'utf8') };
  const blobScripts = {};
  let blobSeq = 0;
  const loaded = [];
  const truncated = [];
  const document = {
    nodeType: 9, title: '电商运营系统', readyState: 'loading',
    documentElement: makeEl(), body: makeEl(),
    head: {
      appendChild(s) {
        loaded.push(s.src);
        if (s.src.startsWith('blob:')) {
          const code = blobScripts[s.src];
          if (code) vm.runInNewContext(code, sandbox, { filename: s.src });
          if (s.onload) s.onload();
          return;
        }
        const base = s.src.split('?')[0];
        const code = scripts[base];
        if (!code) { if (s.onload) s.onload(); return; }
        // 首次（无 _dict_retry）故意不执行词典代码，模拟截断脚本：
        // truncateOnce 触发 onload（半截 JS），errorOnce 触发 onerror（gzip 解码失败）。
        if ((truncateOnce || errorOnce) && base === '/i18n-langs-v1.js' && !s.src.includes('_dict_retry=') && truncated.length === 0) {
          truncated.push(s.src);
          if (errorOnce && s.onerror) s.onerror();
          else if (s.onload) s.onload();
          return;
        }
        vm.runInNewContext(code, sandbox, { filename: base });
        if (s.onload) s.onload();
      },
    },
    addEventListener() {}, getElementById() { return null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    createElement() { return { _src: '', set src(v) { this._src = v; }, get src() { return this._src; }, onload: null, onerror: null }; },
    createTreeWalker() { return { nextNode() { return false; } }; },
  };
  const storage = new Map();
  const session = new Map();
  const events = [];
  const sandbox = {
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 },
    NodeFilter: { SHOW_TEXT: 4 },
    document,
    localStorage: {
      getItem(k) { return storage.has(k) ? storage.get(k) : null; },
      setItem(k, v) { storage.set(k, String(v)); },
    },
    sessionStorage: {
      getItem(k) { return session.has(k) ? session.get(k) : null; },
      setItem(k, v) { session.set(k, String(v)); },
    },
    navigator: { language: 'zh-CN' },
    MutationObserver: function () { this.observe = () => {}; },
    CustomEvent: function (t, i) { this.type = t; this.detail = i && i.detail; },
    setTimeout: () => 0, clearTimeout() {}, queueMicrotask(fn) { Promise.resolve().then(fn); },
    console, location: { search: '', href: '' }, Promise,
  };
  sandbox.window = sandbox;
  sandbox.dispatchEvent = e => events.push(e);
  if (chunked) {
    sandbox.fetch = (url) => {
      const u = new URL(url, 'https://analytics.hitechanalysis.top');
      const buf = scriptBufs[u.pathname];
      if (!buf) return Promise.reject(new Error('404'));
      const size = Number(u.searchParams.get('size')) || 196608;
      const idx = Number(u.searchParams.get('chunk'));
      const start = idx * size;
      const end = Math.min(buf.length, start + size);
      const part = buf.subarray(start, end);
      return Promise.resolve({
        ok: true,
        headers: {
          get: k => ({ 'X-Chunk-Total': String(Math.ceil(buf.length / size)), 'X-Chunk-Size': String(buf.length) })[k] || null,
        },
        arrayBuffer: () => Promise.resolve(part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength)),
      });
    };
    sandbox.Blob = function (parts) { this.parts = parts; };
    sandbox.URL = {
      createObjectURL(blob) {
        const id = 'blob:mock-' + (++blobSeq);
        blobScripts[id] = Buffer.concat(blob.parts.map(p => Buffer.from(p))).toString('utf8');
        return id;
      },
      revokeObjectURL(id) { delete blobScripts[id]; },
    };
  }
  return { sandbox, loaded, truncated, session };
}

const tick = () => new Promise(r => setTimeout(r, 0));

// ── 1. index.html 不再静态引入额外词典，但引擎保留按需引用 ──────
{
  const index = read('web/index.html');
  assert.ok(index.includes('/i18n-v1.js?v='), '引擎必须带版本号静态引入');
  assert.ok(!/<script[^>]+i18n-langs-v1\.js[^>]*>/.test(index), 'i18n-langs-v1.js 不应再静态引入');
  assert.ok(!/<script[^>]+i18n-pt-es-v1\.js[^>]*>/.test(index), 'i18n-pt-es-v1.js 不应再静态引入');
  assert.ok(i18n.includes('/i18n-langs-v1.js'), '引擎必须保留 i18n-langs-v1.js 按需引用');
  assert.ok(i18n.includes('/i18n-pt-es-v1.js'), '引擎必须保留 i18n-pt-es-v1.js 按需引用');
  const server = read('src/standalone-server.js');
  assert.ok(server.includes('X-Chunk-Total') && server.includes('X-Chunk-Size'), '服务端必须提供词典分片响应头');
}

// ── 2. 默认中文不加载任何额外词典 ──────────────────────────────
{
  const { sandbox, loaded } = makeSandbox();
  vm.runInNewContext(i18n, sandbox, { filename: 'web/i18n-v1.js' });
  const api = sandbox.window.ShopeeI18n;
  assert.strictEqual(api.locale(), 'zh');
  assert.strictEqual(loaded.length, 0, '默认中文不应加载任何额外词典');
  assert.strictEqual(api.translate('电商运营系统', 'en'), 'E-Commerce Operations System', '英文核心 EXACT 仍在引擎内');
}

// ── 3. 切英文动态加载 EN_EXTRA 补全 ───────────────────────────
async function testEnglishLazyLoad() {
  const { sandbox, loaded } = makeSandbox();
  vm.runInNewContext(i18n, sandbox, { filename: 'web/i18n-v1.js' });
  const api = sandbox.window.ShopeeI18n;
  api.setLocale('en');
  await tick(); await tick();
  assert.ok(loaded.includes('/i18n-langs-v1.js'), '切英文应动态加载 i18n-langs-v1.js');
  assert.strictEqual(api.locale(), 'en');
  // EN_EXTRA 补全的词条（核心 EXACT 未覆盖，由 i18n-langs-v1.js 提供）
  assert.strictEqual(api.translate('产品管理', 'en'), 'Product Management', 'EN_EXTRA 补全应生效');
}

// ── 4. 切葡语动态加载 pt/es 词典 ──────────────────────────────
async function testPtEsLazyLoad() {
  const { sandbox, loaded } = makeSandbox();
  vm.runInNewContext(i18n, sandbox, { filename: 'web/i18n-v1.js' });
  const api = sandbox.window.ShopeeI18n;
  api.setLocale('pt');
  await tick(); await tick();
  assert.ok(loaded.includes('/i18n-pt-es-v1.js'), '切葡语应动态加载 i18n-pt-es-v1.js');
  assert.strictEqual(api.locale(), 'pt');
  assert.strictEqual(api.translate('电商运营系统', 'pt'), 'Sistema de Operações de E-Commerce', 'pt 词典应生效');
  assert.strictEqual(api.translate('重置', 'pt'), 'Redefinir', 'pt 词典应生效');
}

// ── 5. 词典响应被 CDN/隧道截断时自动换 URL 重试恢复 ──────────────
async function testTruncatedDictRecovery() {
  const { sandbox, loaded, truncated, session } = makeSandbox({ truncateOnce: true });
  vm.runInNewContext(i18n, sandbox, { filename: 'web/i18n-v1.js' });
  const api = sandbox.window.ShopeeI18n;
  api.setLocale('ja');
  await tick(); await tick(); await tick();
  assert.strictEqual(truncated.length, 1, '应模拟到一次截断响应');
  assert.ok(loaded.some(u => u.includes('_dict_retry=')), '截断后应换带随机参数的 URL 重试');
  assert.strictEqual(api.translate('授权与店铺', 'ja'), '認可と店舗', '自动恢复后日文词典应生效');
  assert.strictEqual(api.translate('数据概览', 'ja'), 'データ概要', '自动恢复后日文词典应生效');
  assert.ok([...session.values()].some(v => v.includes('/i18n-langs-v1.js')), '验证通过的 URL 应记入会话缓存');
}

// ── 6. 词典响应加载失败（onerror）时同样换 URL 重试恢复 ───────────
async function testErrorDictRecovery() {
  const { sandbox, loaded, truncated } = makeSandbox({ errorOnce: true });
  vm.runInNewContext(i18n, sandbox, { filename: 'web/i18n-v1.js' });
  const api = sandbox.window.ShopeeI18n;
  api.setLocale('ja');
  await tick(); await tick(); await tick();
  assert.strictEqual(truncated.length, 1, '应模拟到一次 onerror 响应');
  assert.ok(loaded.some(u => u.includes('_dict_retry=')), 'onerror 后应换带随机参数的 URL 重试');
  assert.strictEqual(api.translate('数据概览', 'ja'), 'データ概要', '自动恢复后日文词典应生效');
}

// ── 7. 大词典按分片拉取并拼装执行 ──────────────────────────────
async function testChunkedDictLoad() {
  const { sandbox, loaded } = makeSandbox({ chunked: true });
  vm.runInNewContext(i18n, sandbox, { filename: 'web/i18n-v1.js' });
  const api = sandbox.window.ShopeeI18n;
  api.setLocale('ja');
  await tick(); await tick(); await tick(); await tick();
  assert.ok(loaded.length > 0 && loaded.every(u => u.startsWith('blob:mock-')), '分片模式应通过 Blob URL 执行词典');
  assert.strictEqual(api.translate('授权与店铺', 'ja'), '認可と店舗', '分片拼装后日文词典应完整生效');
  assert.strictEqual(api.translate('数据概览', 'ja'), 'データ概要', '分片拼装后日文词典应完整生效');
}

testEnglishLazyLoad()
  .then(testPtEsLazyLoad)
  .then(testTruncatedDictRecovery)
  .then(testErrorDictRecovery)
  .then(testChunkedDictLoad)
  .then(() => console.log('i18n lazy-load contract: ok'))
  .catch(err => { console.error(err); process.exit(1); });
