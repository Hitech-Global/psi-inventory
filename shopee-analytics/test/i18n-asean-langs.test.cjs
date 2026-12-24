'use strict';

/**
 * 东盟多语言契约：id（印尼语）/ th（泰文）/ vi（越南语）三种新语言，
 * 以及英文补全（EXACT 表未覆盖的词条由 i18n-langs-v1.js 提供）。
 * 西语 es / 葡语 pt 保持不变。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function makeEl() {
  return {
    nodeType: 1, lang: '', textContent: '', dataset: {},
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return null; }, addEventListener() {},
    appendChild() {}, querySelectorAll() { return []; },
  };
}

function loadI18n() {
  const source = read('web/i18n-v1.js');
  const langsSource = read('web/i18n-langs-v1.js');
  const ptesSource = read('web/i18n-pt-es-v1.js');
  const document = {
    nodeType: 9, title: '电商运营系统', readyState: 'loading',
    documentElement: makeEl(), body: makeEl(), head: { appendChild() {} },
    addEventListener() {}, getElementById() { return null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    createElement: makeEl, createTreeWalker() { return { nextNode() { return false; } }; },
  };
  const storage = new Map();
  const events = [];
  const sandbox = {
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 },
    NodeFilter: { SHOW_TEXT: 4 },
    document,
    localStorage: {
      getItem(k) { return storage.has(k) ? storage.get(k) : null; },
      setItem(k, v) { storage.set(k, String(v)); },
    },
    navigator: { language: 'zh-CN' },
    MutationObserver: function () { this.observe = () => {}; },
    CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    setTimeout, console, location: { search: '', href: '' },
  };
  sandbox.window = sandbox;
  sandbox.dispatchEvent = e => events.push(e);
  // 先执行语言词典，再执行引擎（模拟页面 defer 顺序）。
  // pt/es 词典也已拆分为独立文件，一并加载。
  vm.runInNewContext(langsSource, sandbox, { filename: 'web/i18n-langs-v1.js' });
  assert.ok(sandbox.window.ShopeeI18nLangs, '语言词典必须挂到 window');
  vm.runInNewContext(ptesSource, sandbox, { filename: 'web/i18n-pt-es-v1.js' });
  assert.ok(sandbox.window.ShopeeI18nPtEs, 'pt/es 词典必须挂到 window');
  vm.runInNewContext(source, sandbox, { filename: 'web/i18n-v1.js' });
  return { api: sandbox.window.ShopeeI18n, langs: sandbox.window.ShopeeI18nLangs, document, storage, events };
}

// ── 1. 词典文件结构 ────────────────────────────────────────────
{
  const { langs } = loadI18n();
  for (const l of ['en', 'id', 'th', 'vi']) {
    const t = langs.DICTS[l];
    assert.ok(t && typeof t.has === 'function' && typeof t.get === 'function', `缺少 ${l} 词典`);
    assert.ok(t.size >= 200, `${l} 词条过少`);
  }
  for (const l of ['id', 'th', 'vi']) {
    assert.ok(langs.PATTERNS[l].length >= 44, `${l} 模式替换串应不少于 44 条`);
  }
  assert.strictEqual(langs.PATTERNS.id.length, langs.PATTERNS.th.length, '三语模式替换串条数应一致');
  assert.strictEqual(langs.PATTERNS.id.length, langs.PATTERNS.vi.length, '三语模式替换串条数应一致');
  assert.strictEqual(langs.META.intlLocale.id, 'id-ID');
  assert.strictEqual(langs.META.intlLocale.th, 'th-TH');
  assert.strictEqual(langs.META.intlLocale.vi, 'vi-VN');
}

// ── 2. 引擎支持 7 语言 ────────────────────────────────────────
{
  const { api, document, storage, events } = loadI18n();
  assert.strictEqual(api.locale(), 'zh');

  api.setLocale('id');
  assert.strictEqual(api.locale(), 'id');
  assert.strictEqual(document.documentElement.lang, 'id');
  assert.strictEqual(api.intlLocale(), 'id-ID');
  assert.strictEqual(api.isChinese(), false);
  assert.strictEqual(api.isEnglish(), false);
  assert.strictEqual(storage.get('shopee-analytics-locale'), 'id');
  assert.ok(events.some(e => e.type === 'shopee:localechange' && e.detail.locale === 'id'), '切换要广播事件');

  api.setLocale('th');
  assert.strictEqual(document.documentElement.lang, 'th');
  assert.strictEqual(api.intlLocale(), 'th-TH');

  api.setLocale('vi');
  assert.strictEqual(document.documentElement.lang, 'vi');
  assert.strictEqual(api.intlLocale(), 'vi-VN');

  api.setLocale('es');
  assert.strictEqual(api.locale(), 'es');
  api.setLocale('pt');
  assert.strictEqual(api.locale(), 'pt');
}

// ── 3. 精确词条翻译（以中文原文为键）─────────────────────────
{
  const { api } = loadI18n();
  // 印尼语
  assert.strictEqual(api.translate('电商运营系统', 'id'), 'Sistem Operasi E-Commerce');
  assert.strictEqual(api.translate('订单', 'id'), 'Pesanan');
  assert.strictEqual(api.translate('平台接入', 'id'), 'Koneksi Platform');
  // 泰文
  assert.strictEqual(api.translate('订单', 'th'), 'คำสั่งซื้อ');
  assert.strictEqual(api.translate('达人', 'th'), 'ครีเอเตอร์');
  // 越南语
  assert.strictEqual(api.translate('订单', 'vi'), 'Đơn hàng');
  assert.strictEqual(api.translate('平台接入', 'vi'), 'Kết nối Nền tảng');
  // 西语 / 葡语不受影响
  assert.strictEqual(api.translate('订单', 'es'), 'Pedidos');
  assert.strictEqual(api.translate('订单', 'pt'), 'Pedidos');
  // 未匹配保持原文，不编造
  assert.strictEqual(api.translate('完全未知的文案XYZ', 'id'), '完全未知的文案XYZ');
  // 中文目标保持原文
  assert.strictEqual(api.translate('订单', 'zh'), '订单');
}

// ── 4. 英文补全（EXACT 表未覆盖的词条）───────────────────────
{
  const { api } = loadI18n();
  // 这些词条原本只在三语词典中、英文 EXACT 缺失，现由 EN_EXTRA 补全
  assert.strictEqual(api.translate('等待成熟度证据。', 'en'), 'Waiting for maturity evidence.');
  assert.strictEqual(api.translate('分析服务不可用', 'en'), 'Analytics service unavailable');
  assert.strictEqual(api.translate('店铺数', 'en'), 'Shops');
  // EXACT 中已有翻译的词条：EXACT 优先，仍显示英文
  assert.strictEqual(api.translate('经营总览', 'en'), 'Business Overview');
  assert.strictEqual(api.translate('联盟营销', 'en'), 'Affiliate Marketing');
}

// ── 5. 模式（含数字/日期的动态文案）翻译 ─────────────────────
{
  const { api } = loadI18n();
  assert.strictEqual(api.translate('已授权店铺数 3', 'id'), '3 toko berotorisasi');
  assert.strictEqual(api.translate('已授权店铺数 3', 'th'), '3 ร้านที่อนุญาตแล้ว');
  assert.strictEqual(api.translate('已授权店铺数 3', 'vi'), '3 Cửa hàng được ủy quyền');
  assert.strictEqual(api.translate('视频已连 2', 'id'), 'Video terhubung 2');
  assert.strictEqual(api.translate('最新数据：今天', 'vi'), 'Dữ liệu mới nhất: Hôm nay');
  // 英文模式仍用原 PATTERNS
  assert.strictEqual(api.translate('已授权店铺数 3', 'en'), 'Authorized 3 shops');
}

// ── 6. 页面语言开关与文案 ────────────────────────────────────
{
  const index = read('web/index.html');
  for (const l of ['zh', 'en', 'id', 'th', 'vi', 'pt', 'es']) {
    assert.ok(index.includes(`data-locale="${l}"`), `首页缺少 ${l} 语言按钮`);
  }
  // i18n-langs-v1.js / i18n-pt-es-v1.js 已改为按需加载：index.html 不再静态引入，
  // 而是由 i18n-v1.js 在切换到对应语言时动态注入。
  const engine = read('web/i18n-v1.js');
  assert.ok(index.includes('/i18n-v1.js?v='), '首页必须引入 i18n 引擎（带版本号）');
  assert.ok(engine.includes('/i18n-langs-v1.js'), '引擎必须按需引用语言词典');
  assert.ok(engine.includes('/i18n-pt-es-v1.js'), '引擎必须按需引用 pt/es 词典');

  for (const page of ['login.html', 'about.html', 'connections.html']) {
    const html = read('web/' + page);
    for (const l of ['id', 'th', 'vi']) {
      assert.ok(html.includes(`data-lang="${l}"`), `${page} 缺少 ${l} 按钮`);
    }
  }
  const login = read('web/login.html');
  assert.ok(login.includes("const SUPPORTED = ['zh', 'en', 'id', 'th', 'vi', 'pt', 'es'];"));
  assert.ok((login.match(/data-id="/g) || []).length >= 9, 'login 缺少 id 文案');
  const about = read('web/about.html');
  assert.strictEqual((about.match(/data-th="/g) || []).length, 26, 'about 26 条文案都要有 th');
  assert.strictEqual((about.match(/data-vi="/g) || []).length, 26, 'about 26 条文案都要有 vi');
  const conn = read('web/connections.html');
  assert.ok(conn.includes("const SUPPORTED = new Set(['zh', 'en', 'id', 'th', 'vi', 'pt', 'es']);"));
  for (const l of ['id', 'th', 'vi']) assert.ok(conn.includes(`      ${l}: {`), `connections 缺少 ${l} 词典`);
}

// ── 7. 二级模块回退：不出现中文 ──────────────────────────────
{
  const platform = read('web/platform-connections-ui-v1.js');
  assert.ok(platform.includes("if (saved === 'id' || saved === 'th' || saved === 'vi') return 'en';"), 'platform 新语言回退英文');
  const pref = read('web/workspace-preferences-ui-v1.js');
  assert.ok(pref.includes("id: { expand: 'Luaskan'"), '侧栏缺少 id');
  assert.ok(pref.includes("th: { expand: 'ขยาย'"), '侧栏缺少 th');
  assert.ok(pref.includes("vi: { expand: 'Mở rộng'"), '侧栏缺少 vi');
}

// ── 8. 运行时切换语言：带空白的文本节点必须保留原文映射 ──────────
// 回归：模板文本节点普遍带换行/缩进，之前 renderedByAnyLocale 用未保留空白的
// translateCore 比较且跳过当前语言，导致二次补扫把原文映射删掉，切语言后界面不变。
{
  const source = read('web/i18n-v1.js');
  const langsSource = read('web/i18n-langs-v1.js');
  const ptesSource = read('web/i18n-pt-es-v1.js');
  const node = { nodeType: 3, nodeValue: '\n   订单  \n', parentElement: { closest() { return null; } } };
  const document = {
    nodeType: 9, title: '电商运营系统', readyState: 'loading',
    documentElement: makeEl(), body: makeEl(),
    addEventListener() {}, getElementById() { return null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    createElement: makeEl,
    createTreeWalker() {
      let done = false;
      return { nextNode() { if (done) return false; done = true; return node; }, get currentNode() { return node; } };
    },
  };
  const storage = new Map();
  const sandbox = {
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 },
    NodeFilter: { SHOW_TEXT: 4 },
    document,
    localStorage: {
      getItem(k) { return storage.has(k) ? storage.get(k) : null; },
      setItem(k, v) { storage.set(k, String(v)); },
    },
    navigator: { language: 'zh-CN' },
    MutationObserver: function () { this.observe = () => {}; },
    CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    setTimeout, console, location: { search: '', href: '' },
  };
  sandbox.window = sandbox;
  sandbox.dispatchEvent = () => {};
  vm.runInNewContext(langsSource, sandbox, { filename: 'web/i18n-langs-v1.js' });
  vm.runInNewContext(ptesSource, sandbox, { filename: 'web/i18n-pt-es-v1.js' });
  vm.runInNewContext(source, sandbox, { filename: 'web/i18n-v1.js' });
  const api = sandbox.window.ShopeeI18n;

  api.setLocale('th');
  assert.strictEqual(node.nodeValue, '\n   คำสั่งซื้อ  \n', '切泰语要保留首尾空白并译出正文');
  // 模拟 lateSweep / MutationObserver 的第二次整树翻译：原文映射不能被删
  api.apply(document);
  assert.strictEqual(node.nodeValue, '\n   คำสั่งซื้อ  \n');
  // 用户从泰语下拉选英语：界面应真正切到英语，而不是停在泰语
  api.setLocale('en');
  assert.strictEqual(node.nodeValue, '\n   Orders  \n', '从泰语切英语必须重新译成英语');
  api.setLocale('pt');
  assert.strictEqual(node.nodeValue, '\n   Pedidos  \n', '英语再切葡语');
  api.setLocale('zh');
  assert.strictEqual(node.nodeValue, '\n   订单  \n', '切回中文要还原带空白的原文');
}

// ── 9. 深度覆盖：长说明 / 能力表 / 弹窗动态模式 / 地区名 ────────
{
  const { api } = loadI18n();
  const long = '这一组每日数据由 Shopee Brand Portal（品牌主体）提供，需在「平台接入」完成 Brand Portal 授权；未授权时只能靠卖家中心导出，且不会自动更新。「直播应用」授权了也不够：平台上没有「列出这家店播过哪几场」的端点，店铺直播总览（几场·几小时·多少人看·多少单）只能走 Brand Portal。';
  for (const l of ['en', 'id', 'th', 'vi', 'pt', 'es']) {
    assert.doesNotMatch(api.translate(long, l), /[\u4E00-\u9FFF]/, `${l} 长说明必须整段译出`);
    assert.doesNotMatch(api.translate('点击查看 271 条明细', l), /[\u4E00-\u9FFF]/, `${l} 明细条数模式`);
    assert.doesNotMatch(api.translate('可用物流 6 种 · 启用 6 种', l), /[\u4E00-\u9FFF]/, `${l} 可用物流模式`);
    assert.doesNotMatch(api.translate('商品描述 7 张图', l), /[\u4E00-\u9FFF]/, `${l} 商品描述模式`);
    assert.strictEqual(api.translate('中国台湾（TW）', 'en'), 'Taiwan, China (TW)');
  }
  assert.strictEqual(api.translate('ERP System 类', 'en'), 'ERP System');
  assert.strictEqual(api.translate('落地动作', 'en'), 'Action to take');
  assert.strictEqual(api.translate('营业额、订单数、销量、商品点击、商品浏览、访客数、商品转化率、下单转化率、优惠券销售额、用券买家数、用券率、券折扣率、券成本', 'en'),
    'Sales, orders, units sold, product clicks, product views, visitors, product conversion rate, order conversion rate, coupon sales, coupon buyers, coupon usage rate, coupon discount rate, coupon cost');
}

console.log('ASEAN languages (id/th/vi) + English completion contract: ok');
