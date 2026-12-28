'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const index = read('web/index.html');
const i18n = read('web/i18n-v1.js');
const labels = read('web/shopee-metric-labels.js');
const ui = read('web/product-card-ui-v2.js');
const app = read('web/app.js');
const adGroup = require('../src/shopee-ad-group-import');
const productAd = require('../src/product-ad-seller-centre-import');
const gms = require('../src/gms-seller-centre-reconciliation');

assert(index.includes('id="languageSwitch"'), 'top-right language switch is required');
assert(index.includes('data-locale="zh"') && index.includes('data-locale="en"'));
assert(index.includes('/i18n-v1.js'));
for (const token of ['localStorage.setItem', 'MutationObserver', 'ShopeeI18n']) assert(i18n.includes(token));
assert(!i18n.includes('window.location.reload()'), 'locale switch must not reload the page');
assert(i18n.includes('const originalText = new WeakMap()'), 'in-place locale switch must retain original DOM text');
assert(i18n.includes('const LOCALE_TO_ZH = new Map()'), 'locale switch must rebuild Chinese from translated text when DOM nodes are replaced');
assert(i18n.includes("parent.setAttribute('data-i18n-auto', 'true')"), 'auto-translated elements must be marked for Chinese restoration');
assert(i18n.includes('const KANA_RE = /[\\u3040-\\u30ff]/'), 'Japanese text must not overwrite the original Chinese DOM cache');
assert(i18n.includes('CJK_RE.test(current) && !KANA_RE.test(current)'), 'only Chinese normalization may update the original DOM cache');
assert(i18n.includes("new CustomEvent('shopee:localechange'"), 'locale switch must publish an in-place change event');
assert(app.includes('function restoreLocaleUiState()'), 'legacy reload recovery remains available for normal page reloads');

const exactShopeeHeaders = new Set([
  ...adGroup.REQUIRED_HEADERS,
  ...productAd.REQUIRED_HEADERS,
  ...gms.REQUIRED_HEADERS,
  'Keyword / Placement', 'Match Type', 'Search Volume', 'Bidding Method', 'Placement', 'Average Rank',
]);
for (const header of exactShopeeHeaders) assert(labels.includes(`en: '${header}'`) || labels.includes(`en: "${header}"`), `missing Shopee English label: ${header}`);
for (const key of ['dataDateSystem','productCountSystem']) assert(labels.includes(`${key}:`), `system-only label must remain explicit: ${key}`);
assert(ui.includes("metricCol('dataQuality')"), 'Ad Group data-quality field must remain explicit');
console.log('Shopee English UI and export-field mapping contract: ok');

// 语言、数据源状态和是谁在用，都在页面右上角 —— 原来在侧边栏左下角，
// 那是没人看的地方。
{
  const authUi = read('web/auth-ui-v1.js');
  assert.ok(!index.includes('class="sidebar-foot"'), 'the sidebar foot must be gone');
  assert.ok(index.includes('id="appTopTools"'), 'there must be a place at the top right');
  assert.ok(index.includes('id="languageSwitch"'), 'the language must be there');
  assert.ok(index.includes('id="healthBadge"'), 'the state of the data sources must be there');
  // The chip is made by the script and put in that place.
  assert.ok(authUi.includes("querySelector('#appTopTools')"), 'the chip must go to the top right');
  assert.ok(!authUi.includes("querySelector('.sidebar-foot')"), 'the chip must not go to the sidebar');
}

// 语言选择统一为下拉形式：主页面使用可访问的自定义下拉（触发按钮 + role="listbox" 菜单），
// 登录/关于/连接页使用原生 <select>；无论哪种形态都不能退回成平铺语言按钮。
{
  const login = read('web/login.html');
  const about = read('web/about.html');
  const connections = read('web/connections.html');
  const isSelectDropdown = html => /<select[^>]*id="(?:languageSwitch|langSelect)"[\s\S]*?<\/select>/.test(html);
  const isListboxDropdown = html => html.includes('id="languageSwitchTrigger"')
    && html.includes('aria-haspopup="listbox"')
    && html.includes('role="listbox"')
    && /role="option"[^>]*data-locale="zh"/.test(html)
    && /role="option"[^>]*data-locale="en"/.test(html);
  assert.ok(isSelectDropdown(index) || isListboxDropdown(index),
    'index language picker must be a dropdown (<select> or accessible listbox)');
  for (const [name, html] of Object.entries({ login, about, connections })) {
    assert.ok(isSelectDropdown(html), `${name} language picker must be a <select> dropdown`);
    assert.ok(!/<button[^>]*data-lang=/.test(html), `${name} must not use lang buttons`);
  }
  if (!isSelectDropdown(index)) {
    const switchBlock = index.slice(index.indexOf('id="languageSwitch"'), index.indexOf('id="densitySwitch"'));
    assert.ok(switchBlock.includes('role="listbox"'), 'custom dropdown options must live inside the listbox menu');
    assert.ok(!/<button[^>]*data-locale=/.test(index.replace(switchBlock, '')),
      'index must not render locale buttons outside the dropdown');
  }
  assert.ok(i18n.includes("host.tagName === 'SELECT'"), 'i18n must handle select dropdown');
  assert.ok(i18n.includes("addEventListener('change'"), 'i18n must switch locale on select change');
  assert.ok(i18n.includes("addEventListener('click'"), 'i18n must switch locale on custom dropdown option click');
  for (const [name, html] of Object.entries({ login, about, connections })) {
    assert.ok(html.includes("addEventListener('change'"), `${name} must switch locale on select change`);
  }
  // 缓存兜底：i18n 脚本必须带版本号（CDN/浏览器可能缓存旧版 JS）。
  assert.ok(index.includes('/i18n-v1.js?v='), 'i18n-v1.js must be cache-busted with a version');
  // 语言词典已改为按需加载：i18n-langs-v1.js / i18n-pt-es-v1.js 不再静态引入，
  // 而是由 i18n-v1.js 在切换到对应语言时动态注入，避免默认中文用户下载 3MB 词典。
  assert.ok(i18n.includes('/i18n-langs-v1.js'), 'i18n-v1.js must lazy-load i18n-langs-v1.js on demand');
  assert.ok(i18n.includes('/i18n-pt-es-v1.js'), 'i18n-v1.js must lazy-load i18n-pt-es-v1.js on demand');
}

// 侧栏内容入口统一叫「内容营销」（原「视频与直播」）：主站文案与全部语种词典同步。
{
  assert.match(index, /<button[^>]*data-view="content"[^>]*>内容营销<\/button>/,
    'sidebar content entry must read 内容营销');
  assert.ok(i18n.includes("['内容营销', 'Content Marketing']"), 'en dictionary missing 内容营销');
  const ptEs = read('web/i18n-pt-es-v1.js');
  assert.ok(ptEs.includes("['内容营销', 'Marketing de Conteúdo', 'Marketing de Contenidos']"),
    'pt/es dictionaries missing 内容营销');
  const langs = read('web/i18n-langs-v1.js');
  for (const entry of [
    "['内容营销', 'Pemasaran Konten']",
    "['内容营销', 'การตลาดเนื้อหา']",
    "['内容营销', 'Tiếp thị Nội dung']",
    '["内容营销", "コンテンツマーケティング"]',
  ]) {
    assert.ok(langs.includes(entry), `i18n-langs-v1.js missing ${entry}`);
  }
}
