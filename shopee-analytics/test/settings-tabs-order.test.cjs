'use strict';

/**
 * 设置页页签排列与默认页签契约。
 *
 * 顺序：平台接入 / 用户管理 / 角色管理 / 汇率设置；
 * 默认打开「平台接入」，且进入设置视图时按需挂载平台接入模块，避免默认面板空白。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, 'web', file), 'utf8');

function settingsTabBlock(html) {
  const start = html.indexOf('<div class="settings-tabs"');
  assert.ok(start >= 0, '缺少设置页页签容器');
  return html.slice(start, html.indexOf('</div>', start));
}

test('设置页四个页签按 平台接入 / 用户管理 / 角色管理 / 汇率设置 排列', () => {
  const block = settingsTabBlock(read('index.html'));
  const tabs = [...block.matchAll(/data-settings-tab="([^"]+)"[^>]*>\s*([^<]+?)\s*<\/button>/g)]
    .map((m) => [m[1], m[2]]);
  assert.deepEqual(tabs, [
    ['platform', '平台接入'],
    ['users', '用户管理'],
    ['roles', '角色管理'],
    ['system', '汇率设置'],
  ]);
});

test('默认选中平台接入，面板顺序与页签一致', () => {
  const html = read('index.html');
  const block = settingsTabBlock(html);
  assert.match(block, /class="settings-tab is-active" role="tab" data-settings-tab="platform"/);
  assert.match(block, /data-settings-tab="platform"\s+aria-selected="true"/);
  assert.equal((block.match(/aria-selected="true"/g) || []).length, 1);
  assert.match(html, /<div class="settings-panel" role="tabpanel" id="settingsPanelPlatform"/);
  assert.match(html, /<div class="settings-panel hidden" role="tabpanel" id="settingsPanelSystem"/);

  const view = html.slice(html.indexOf('<section id="view-settings"'), html.indexOf('<template id="diagnosisTemplate"'));
  const panelKeys = [...view.matchAll(/data-settings-panel="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(panelKeys, ['platform', 'users', 'roles', 'system']);
});

test('默认页签回退为平台接入，首次进入设置视图按需挂载平台接入模块', () => {
  const app = read('app.js');
  assert.match(app, /\['platform', 'users', 'roles', 'system'\]\.includes\(name\)\s*\?\s*name\s*:\s*'platform'/);
  assert.match(app, /if \(view === 'settings' && !document\.querySelector\('#platformConnectionsModal'\)\)/);
  assert.match(app, /lazyLoadScript\('\/platform-connections-ui-v1\.js(?:\?[^']*)?'\)\.then\(openPlatform\)/);
  const auth = read('auth-ui-v1.js');
  assert.doesNotMatch(auth, /showSettingsTab\?\.\('system'\)/);
});

test('设置页页签样式保持浅灰容器 + 蓝底白字选中态', () => {
  const css = read('styles.css');
  assert.match(css, /\.settings-tab\.is-active\{background:var\(--tab-accent\);color:#fff/);
});
