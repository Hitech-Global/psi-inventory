'use strict';

/**
 * 联盟营销 · 下级板块页签。
 *
 * 18 张表按信息类型拆成 8 个板块页签：总览 / 达人 / 内容 / 转化订单 / 开放推广 / 定向活动 / 优化建议 / 结算账单；
 * 每次只显示当前板块，支持点击、键盘左右/Home/End 切换与本地记忆。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const html = read('web/index.html');
const page = read('web/shop-content-ui-v1.js');
const css = read('web/styles.css');

const GROUPS = [
  ['overview', '总览', ['联盟营销日报', '活动关键指标']],
  ['partners', '达人', ['达人明细', '达人档案（推荐 / 已管理 / 定向活动关联）']],
  ['contents', '内容', ['内容明细']],
  ['conversions', '转化订单', ['转化订单明细']],
  ['open', '开放推广', ['开放推广商品表现', '开放推广店铺设置', '已加入开放推广商品', '未加入开放推广商品']],
  ['targeted', '定向活动', ['定向活动表现', '定向推广活动', '定向活动商品与佣金设置', '定向活动合作达人', '可加入定向活动商品']],
  ['optimization', '优化建议', ['商品优化建议', '商品建议佣金率']],
  ['bills', '结算账单', ['月度结算账单']],
];

function affiliatePanelHtml() {
  const start = html.indexOf('data-content-panel="affiliate"');
  const end = html.indexOf('<section id="view-products"');
  assert.ok(start > 0 && end > start, '找不到联盟营销页签或产品管理页');
  return html.slice(start, end);
}

test('HTML：联盟营销拆成 8 个下级板块页签，按钮与面板一一对应', () => {
  const panel = affiliatePanelHtml();
  for (const [key, label] of GROUPS) {
    const cap = key[0].toUpperCase() + key.slice(1);
    const buttonRe = new RegExp(`data-affiliate-tab="${key}"[^>]*>${label}</button>`);
    assert.match(panel, buttonRe, `缺下级页签按钮 ${label}`);
    assert.ok(panel.includes(`id="affiliateSubtab${cap}"`), `缺按钮 id affiliateSubtab${cap}`);
    assert.ok(panel.includes(`aria-controls="affiliateSubpanel${cap}"`), `按钮 ${label} aria-controls 不对`);
    assert.ok(panel.includes(`data-affiliate-panel="${key}"`), `缺板块面板 ${key}`);
    assert.ok(panel.includes(`id="affiliateSubpanel${cap}"`), `缺面板 id affiliateSubpanel${cap}`);
    assert.ok(panel.includes(`aria-labelledby="affiliateSubtab${cap}"`), `面板 ${key} aria-labelledby 不对`);
  }
  const buttonCount = (panel.match(/data-affiliate-tab="/g) || []).length;
  const subpanelCount = (panel.match(/data-affiliate-panel="/g) || []).length;
  assert.equal(buttonCount, GROUPS.length, '下级页签按钮数量应为 8');
  assert.equal(subpanelCount, GROUPS.length, '板块面板数量应为 8');
  // 默认只显示第一个板块（总览）
  assert.match(panel, /class="content-tab-panel affiliate-subpanel" data-affiliate-panel="overview"/);
  for (const [key] of GROUPS.slice(1)) {
    assert.match(panel, new RegExp(`class="content-tab-panel affiliate-subpanel hidden" data-affiliate-panel="${key}"`));
  }
  // 筛选条在板块页签上方
  assert.ok(panel.indexOf('id="contentAffiliateSearch"') < panel.indexOf('class="affiliate-subtabs"'), '筛选条应位于板块页签上方');
});

test('HTML：18 张表全部归入对应板块，无遗漏无重复', () => {
  const panel = affiliatePanelHtml();
  const splits = panel.split(/<div class="content-tab-panel affiliate-subpanel[^"]*" data-affiliate-panel="/).slice(1);
  assert.equal(splits.length, GROUPS.length);
  const seen = new Set();
  GROUPS.forEach(([key, , headings], index) => {
    const chunk = splits[index];
    assert.ok(chunk.startsWith(`${key}"`), `第 ${index + 1} 个板块顺序应为 ${key}`);
    const titles = Array.from(chunk.matchAll(/<h2>([^<]+)<\/h2>/g), m => m[1]);
    assert.deepEqual(titles, headings, `板块 ${key} 的面板标题/顺序不符`);
    for (const title of titles) {
      assert.ok(!seen.has(title), `面板重复归入：${title}`);
      seen.add(title);
    }
  });
  assert.equal(seen.size, 18, '应有 18 张联盟面板');
  // id 唯一性
  const ids = Array.from(panel.matchAll(/\sid="([^"]+)"/g), m => m[1]);
  assert.equal(new Set(ids).size, ids.length, '联盟页签内 id 不能重复');
});

test('JS：加载即绑定，点击切换板块并记住选择', () => {
  const { subtabButtons, subtabPanels, store, mainButtons } = vmSandbox();
  // 加载后尚未 render 就能切
  assert.equal(typeof subtabButtons[0].handlers.click[0], 'function', '加载后应挂上点击处理');
  // 模拟先切到联盟营销主页签
  mainButtons[2].handlers.click[0]();
  const targetedIndex = GROUPS.findIndex(([key]) => key === 'targeted');
  subtabButtons[targetedIndex].handlers.click[0]();
  assert.equal(subtabButtons[targetedIndex].attrs['aria-selected'], 'true');
  assert.equal(subtabButtons[0].attrs['aria-selected'], 'false');
  assert.ok(!subtabPanels[targetedIndex].classList.contains('hidden'), '定向活动板块应显示');
  assert.ok(subtabPanels[0].classList.contains('hidden'), '总览板块应收起');
  assert.equal(store.get('shopee-affiliate-subtab'), 'targeted');
  assert.equal(store.get('shopee-content-tab'), 'affiliate');
});

test('JS：键盘左右循环、Home/End 切换板块', () => {
  const { subtabButtons, subtabPanels, store } = vmSandbox();
  // 从默认 overview 左移 → 循环到最后一个 bills
  let prevented = false;
  subtabButtons[0].handlers.keydown[0]({ key: 'ArrowLeft', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(store.get('shopee-affiliate-subtab'), 'bills');
  assert.ok(!subtabPanels[GROUPS.length - 1].classList.contains('hidden'));
  // End → 仍是 bills；Home → overview
  subtabButtons[GROUPS.length - 1].handlers.keydown[0]({ key: 'Home', preventDefault() {} });
  assert.equal(store.get('shopee-affiliate-subtab'), 'overview');
  assert.ok(!subtabPanels[0].classList.contains('hidden'));
  // ArrowRight → partners
  subtabButtons[0].handlers.keydown[0]({ key: 'ArrowRight', preventDefault() {} });
  assert.equal(store.get('shopee-affiliate-subtab'), 'partners');
  assert.equal(subtabButtons[1].attrs['aria-selected'], 'true');
});

test('JS：刷新后按上次选择恢复板块，非法缓存回退总览', () => {
  const restored = vmSandbox({ storedSubtab: 'optimization' });
  assert.equal(restored.subtabButtons[6].attrs['aria-selected'], 'true');
  assert.ok(!restored.subtabPanels[6].classList.contains('hidden'));
  assert.ok(restored.subtabPanels[0].classList.contains('hidden'));

  const fallback = vmSandbox({ storedSubtab: 'not-a-tab' });
  assert.equal(fallback.subtabButtons[0].attrs['aria-selected'], 'true');
  assert.ok(!fallback.subtabPanels[0].classList.contains('hidden'));
});

test('JS 选择器限定在视频与直播页面板内，样式含横向滚动与激活态', () => {
  assert.match(page, /querySelectorAll\('#view-content \.affiliate-subtab\[data-affiliate-tab\]'\)/);
  assert.match(page, /querySelectorAll\('#view-content \.affiliate-subpanel\[data-affiliate-panel\]'\)/);
  assert.match(page, /const AFFILIATE_SUBTABS = \['overview', 'partners', 'contents', 'conversions', 'open', 'targeted', 'optimization', 'bills'\]/);
  assert.match(css, /\.affiliate-subtabs\{[^}]*overflow-x:auto/);
  assert.match(css, /\.affiliate-subtab\.active\{/);
  assert.match(css, /\.affiliate-subtab\{[^}]*white-space:nowrap/);
  // 顶部筛选变化时所有联盟板块表都要重绘（不能只更新最早的 3 张表，否则切到其他板块看到旧结果）
  assert.match(page, /const AFFILIATE_TABLES = \[[\s\S]*?'suggestedRates',\s*\];/);
  assert.match(page, /function activeGroupTables\(\) \{[\s\S]*?return AFFILIATE_TABLES;/);
  assert.match(page, /function repaintGroup\(tab\) \{[\s\S]*?: AFFILIATE_TABLES;/);
});

function makeClassList() {
  const set = new Set();
  return {
    add(...names) { names.forEach(n => set.add(n)); },
    remove(...names) { names.forEach(n => set.delete(n)); },
    toggle(name, force) {
      if (force === undefined) { if (set.has(name)) { set.delete(name); return false; } set.add(name); return true; }
      if (force) { set.add(name); return true; }
      set.delete(name); return false;
    },
    contains(name) { return set.has(name); },
  };
}

function makeNode() {
  const handlers = {};
  return {
    innerHTML: '', textContent: '', value: '', href: '', download: '', disabled: false,
    attrs: {}, classList: makeClassList(), handlers,
    addEventListener(type, fn) { (handlers[type] || (handlers[type] = [])).push(fn); },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return this.attrs[name] === undefined ? null : this.attrs[name]; },
    click() {},
    focus() {},
  };
}

function vmSandbox({ storedSubtab = null } = {}) {
  const nodes = new Map();
  const mainButtons = ['video', 'live', 'affiliate'].map(tab => {
    const node = makeNode();
    node.dataset = { contentTab: tab };
    return node;
  });
  const mainPanels = ['video', 'live', 'affiliate'].map(tab => {
    const node = makeNode();
    node.dataset = { contentPanel: tab };
    if (tab !== 'video') node.classList.add('hidden');
    return node;
  });
  const subtabButtons = GROUPS.map(([key]) => {
    const node = makeNode();
    node.dataset = { affiliateTab: key };
    return node;
  });
  const subtabPanels = GROUPS.map(([key], index) => {
    const node = makeNode();
    node.dataset = { affiliatePanel: key };
    if (index !== 0) node.classList.add('hidden');
    return node;
  });
  const store = new Map();
  if (storedSubtab !== null) store.set('shopee-affiliate-subtab', storedSubtab);
  const localStorage = {
    getItem(key) { return store.has(key) ? store.get(key) : null; },
    setItem(key, value) { store.set(key, String(value)); },
  };
  const document = {
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, makeNode());
      return nodes.get(selector);
    },
    querySelectorAll(selector) {
      if (selector === '#view-content .content-tab[data-content-tab]') return mainButtons;
      if (selector === '#view-content .content-tab-panel[data-content-panel]') return mainPanels;
      if (selector === '#view-content .affiliate-subtab[data-affiliate-tab]') return subtabButtons;
      if (selector === '#view-content .affiliate-subpanel[data-affiliate-panel]') return subtabPanels;
      return [];
    },
    createElement() { return makeNode(); },
    addEventListener() {},
  };
  const pageSizeStub = {
    OPTIONS: [10, 20, 50],
    isAllowed(value) { return [10, 20, 50].includes(Number(value)); },
    mount() {},
  };
  const window = {
    FxUi: undefined, PageSize: pageSizeStub, localStorage,
    addEventListener() {}, dispatchEvent() {},
  };
  const sandbox = {
    window, document, console,
    Blob: class { constructor(parts, options) { this.parts = parts; this.options = options; } },
    URL: { createObjectURL() { return 'blob:x'; }, revokeObjectURL() {} },
    Event: class { constructor(type) { this.type = type; } },
  };
  vm.createContext(sandbox);
  vm.runInContext(page, sandbox, { filename: 'shop-content-ui-v1.js' });
  return { window, document, nodes, store, mainButtons, mainPanels, subtabButtons, subtabPanels };
}
