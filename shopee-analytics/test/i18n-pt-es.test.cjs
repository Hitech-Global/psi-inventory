'use strict';

/**
 * 葡萄牙语 / 西班牙语界面选项契约。
 *
 * 锁住四件事：
 *   1. 首页语言开关有 pt / es 按钮，其余独立页（登录、关于、平台接入）也有四语言切换；
 *   2. i18n 引擎能按 target 翻译精确词条与模式词条，并能在运行时切到 pt / es；
 *   3. 各页面自己的小词典（auth / platform / metric labels / connections）都有 pt、es；
 *   4. 语言标签写对（pt / es），本地化格式跟随所选语言。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function makeElement() {
  return {
    nodeType: 1,
    lang: '',
    textContent: '',
    dataset: {},
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    setAttribute() {},
    getAttribute() { return null; },
    addEventListener() {},
    appendChild() {},
    querySelectorAll() { return []; },
  };
}

function loadI18n() {
  const source = read('web/i18n-v1.js');
  const ptesSource = read('web/i18n-pt-es-v1.js');
  const document = {
    nodeType: 9,
    title: '电商运营系统',
    readyState: 'loading',
    documentElement: makeElement(),
    body: makeElement(),
    head: { appendChild() {} },
    addEventListener() {},
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement: makeElement,
    createTreeWalker() { return { nextNode() { return false; } }; },
  };
  const storage = new Map();
  const events = [];
  const sandbox = {
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 },
    NodeFilter: { SHOW_TEXT: 4 },
    document,
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, String(value)); },
    },
    navigator: { language: 'zh-CN' },
    MutationObserver: function MutationObserver() { this.observe = () => {}; },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
    setTimeout,
    console,
    location: { search: '', href: '' },
  };
  sandbox.window = sandbox;
  sandbox.dispatchEvent = event => events.push(event);
  // pt/es 词典已拆分为独立按需加载文件，模拟页面 defer 顺序：先词典后引擎。
  vm.runInNewContext(ptesSource, sandbox, { filename: 'web/i18n-pt-es-v1.js' });
  assert.ok(sandbox.window.ShopeeI18nPtEs, 'pt/es 词典必须挂到 window');
  vm.runInNewContext(source, sandbox, { filename: 'web/i18n-v1.js' });
  return { api: sandbox.window.ShopeeI18n, document, storage, events };
}

function loadMetricLabels(lang) {
  const source = read('web/shopee-metric-labels.js');
  const document = {
    nodeType: 9,
    readyState: 'complete',
    documentElement: { lang },
    addEventListener() {},
    querySelectorAll() { return []; },
  };
  const sandbox = { document, console };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'web/shopee-metric-labels.js' });
  return sandbox.window.ShopeeMetricLabels;
}

// ── 1. 语言开关 ────────────────────────────────────────────────
{
  const index = read('web/index.html');
  for (const locale of ['zh', 'en', 'pt', 'es']) {
    assert.ok(index.includes(`data-locale="${locale}"`), `首页缺少 ${locale} 语言按钮`);
  }
  const login = read('web/login.html');
  const about = read('web/about.html');
  const connections = read('web/connections.html');
  for (const [name, html] of [['login.html', login], ['about.html', about], ['connections.html', connections]]) {
    for (const locale of ['pt', 'es']) {
      assert.ok(html.includes(`data-lang="${locale}"`), `${name} 缺少 ${locale} 语言按钮`);
    }
  }
  assert.ok((login.match(/data-pt="/g) || []).length >= 9, 'login.html 缺少 pt 文案');
  assert.ok((login.match(/data-es="/g) || []).length >= 9, 'login.html 缺少 es 文案');
  assert.strictEqual((about.match(/data-pt="/g) || []).length, 26, 'about.html 的 26 条文案都要有 pt');
  assert.strictEqual((about.match(/data-es="/g) || []).length, 26, 'about.html 的 26 条文案都要有 es');
  assert.ok(connections.includes("const SUPPORTED = new Set(['zh', 'en', 'id', 'th', 'vi', 'pt', 'es']);"), 'connections.html 要识别七语言');
}

// ── 2. i18n 引擎 ───────────────────────────────────────────────
{
  const { api, document, storage, events } = loadI18n();
  assert.strictEqual(api.locale(), 'zh', '默认语言仍是中文');
  assert.strictEqual(api.isChinese(), true);
  assert.strictEqual(api.isEnglish(), false);
  assert.strictEqual(api.intlLocale(), 'zh-CN');

  assert.strictEqual(api.translate('电商运营系统', 'en'), 'E-Commerce Operations System');
  assert.strictEqual(api.translate('电商运营系统', 'pt'), 'Sistema de Operações de E-Commerce');
  assert.strictEqual(api.translate('电商运营系统', 'es'), 'Sistema de Operaciones de E-Commerce');
  assert.strictEqual(api.translate('重置', 'pt'), 'Redefinir');
  assert.strictEqual(api.translate('重置', 'es'), 'Restablecer');
  assert.strictEqual(api.translate('视频已连 3', 'pt'), 'Vídeo conectado 3');
  assert.strictEqual(api.translate('视频已连 3', 'es'), 'Vídeo conectado 3');
  assert.strictEqual(api.translate('未匹配的文案', 'pt'), '未匹配的文案', '没有词条时保持原文，不编造');
  assert.strictEqual(api.translate('电商运营系统', 'zh'), '电商运营系统', '中文目标保持原文');

  api.setLocale('pt');
  assert.strictEqual(api.locale(), 'pt');
  assert.strictEqual(document.documentElement.lang, 'pt');
  assert.strictEqual(document.title, 'Análise de Operações Shopee');
  assert.strictEqual(storage.get('shopee-analytics-locale'), 'pt');
  assert.strictEqual(api.intlLocale(), 'pt-BR');
  assert.strictEqual(api.isChinese(), false);
  assert.strictEqual(api.isEnglish(), false);
  assert.ok(events.some(event => event.type === 'shopee:localechange' && event.detail.locale === 'pt'), '切换要广播事件');

  api.setLocale('es');
  assert.strictEqual(document.documentElement.lang, 'es');
  assert.strictEqual(document.title, 'Analítica de Operaciones Shopee');
  assert.strictEqual(api.intlLocale(), 'es-ES');

  api.setLocale('fr');
  assert.strictEqual(api.locale(), 'es', '不支持的语言不能把界面切成空白');
}

// ── 3. 各模块自带词典 ──────────────────────────────────────────
{
  const labelsPt = loadMetricLabels('pt');
  const labelsEs = loadMetricLabels('es');
  const labelsEn = loadMetricLabels('en');
  const labelsZh = loadMetricLabels('zh-CN');
  assert.strictEqual(labelsZh.localeFromDocument(), 'zh');
  assert.strictEqual(labelsEn.localeFromDocument(), 'en');
  assert.strictEqual(labelsPt.localeFromDocument(), 'pt');
  assert.strictEqual(labelsEs.localeFromDocument(), 'es');
  assert.strictEqual(labelsPt.label('impressions'), 'Impressões');
  assert.strictEqual(labelsEs.label('impressions'), 'Impresiones');
  assert.strictEqual(labelsPt.label('sequence'), 'Ordem');
  assert.strictEqual(labelsEs.label('dataQuality'), 'Calidad de los datos');
  assert.strictEqual(labelsPt.label(''), '', '未知键回退键名');

  const auth = read('web/auth-ui-v1.js');
  assert.ok(auth.includes('pt: { settings:'), 'auth-ui 缺少 pt 词典');
  assert.ok(auth.includes('es: { settings:'), 'auth-ui 缺少 es 词典');
  assert.ok(auth.includes("if (l.startsWith('pt')) return 'pt';"), 'auth-ui 要识别 pt');

  const platform = read('web/platform-connections-ui-v1.js');
  assert.ok(platform.includes('    pt: {\n'), 'platform 词典缺少 pt');
  assert.ok(platform.includes('    es: {\n'), 'platform 词典缺少 es');
  assert.ok(platform.includes("if (saved === 'zh' || saved === 'en' || saved === 'pt' || saved === 'es' || saved === 'ja') return saved;"), 'platform locale 要识别四语言及日语');
  assert.ok(platform.includes('verdictPending: ({ count }) => `${count} aguardando`'), 'platform pt 函数型词条要保留插值');
  assert.ok(platform.includes('deleteConfirmLabel: ({ name }) => `Digite o nome da loja «${name}» para confirmar a exclusão:`'), 'platform pt 函数型词条参数要对齐');

  const preferences = read('web/workspace-preferences-ui-v1.js');
  assert.ok(preferences.includes("pt: { expand: 'Expandir', collapse: 'Recolher'"), '侧栏偏好缺少 pt');
  assert.ok(preferences.includes("es: { expand: 'Expandir', collapse: 'Contraer'"), '侧栏偏好缺少 es');
}

console.log('Portuguese / Spanish locale contract: ok');
