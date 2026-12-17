'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const scriptPath = path.join(root, 'web', 'workspace-preferences-ui-v1.js');
const source = fs.readFileSync(scriptPath, 'utf8');

class FakeClassList {
  constructor() { this.values = new Set(); }
  toggle(name, force) {
    const enabled = force === undefined ? !this.values.has(name) : Boolean(force);
    if (enabled) this.values.add(name); else this.values.delete(name);
    return enabled;
  }
  contains(name) { return this.values.has(name); }
}

class FakeElement {
  constructor(text = '') {
    this.textContent = text;
    this.children = [];
    this.dataset = {};
    this.attrs = {};
    this.listeners = {};
    this.classList = new FakeClassList();
  }
  appendChild(child) { this.children.push(child); return child; }
  querySelector(selector) {
    if (selector === '.side-item-label') return this.children.find((child) => child.className === 'side-item-label') || null;
    if (selector === '.sidebar-collapse-label') return this.children.find((child) => child.className === 'sidebar-collapse-label') || null;
    if (selector === '.sidebar-collapse-icon') return this.children.find((child) => child.className === 'sidebar-collapse-icon') || null;
    return null;
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name] ?? null; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  click() { if (this.listeners.click) this.listeners.click(); }
}

function createHarness(initial = {}) {
  const storage = new Map(Object.entries(initial));
  const sideItem = new FakeElement('经营总览');
  const collapseLabel = new FakeElement('收起');
  collapseLabel.className = 'sidebar-collapse-label';
  const collapseIcon = new FakeElement('‹');
  collapseIcon.className = 'sidebar-collapse-icon';
  const collapseButton = new FakeElement();
  collapseButton.appendChild(collapseLabel);
  collapseButton.appendChild(collapseIcon);
  const compactButton = new FakeElement();
  compactButton.dataset.density = 'compact';
  const comfortableButton = new FakeElement();
  comfortableButton.dataset.density = 'comfortable';
  const body = new FakeElement();
  const events = {};
  const context = {
    document: {
      readyState: 'complete',
      body,
      querySelectorAll(selector) {
        if (selector === '.side-item') return [sideItem];
        if (selector === '#densitySwitch [data-density]') return [compactButton, comfortableButton];
        return [];
      },
      getElementById(id) { return id === 'sidebarCollapseBtn' ? collapseButton : null; },
      createElement() { return new FakeElement(); },
    },
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, String(value)); },
    },
    window: {
      ShopeeI18n: { isEnglish: () => false },
      addEventListener(name, callback) { events[name] = callback; },
    },
    requestAnimationFrame(callback) { callback(); },
  };
  vm.runInNewContext(source, context, { filename: scriptPath });
  return { body, sideItem, collapseButton, collapseIcon, compactButton, comfortableButton, storage, events };
}

test('默认使用紧凑密度并保留完整导航标签', () => {
  const app = createHarness();
  assert.equal(app.body.dataset.density, 'compact');
  assert.equal(app.sideItem.querySelector('.side-item-label').textContent, '经营总览');
  assert.equal(app.sideItem.dataset.short, '经');
  assert.equal(app.compactButton.getAttribute('aria-pressed'), 'true');
  assert.equal(app.collapseButton.getAttribute('aria-expanded'), 'true');
});

test('表格密度切换会更新状态并持久化', () => {
  const app = createHarness();
  app.comfortableButton.click();
  assert.equal(app.body.dataset.density, 'comfortable');
  assert.equal(app.storage.get('shopee-analytics-table-density'), 'comfortable');
  assert.equal(app.comfortableButton.getAttribute('aria-pressed'), 'true');
  assert.equal(app.compactButton.getAttribute('aria-pressed'), 'false');
});

test('侧栏收起状态会持久化并在重新加载时恢复', () => {
  const app = createHarness();
  app.collapseButton.click();
  assert.equal(app.body.classList.contains('sidebar-collapsed'), true);
  assert.equal(app.storage.get('shopee-analytics-sidebar-collapsed'), '1');
  assert.equal(app.collapseButton.getAttribute('aria-expanded'), 'false');
  assert.equal(app.collapseIcon.textContent, '›');

  const restored = createHarness(Object.fromEntries(app.storage));
  assert.equal(restored.body.classList.contains('sidebar-collapsed'), true);
  assert.equal(restored.collapseButton.getAttribute('aria-expanded'), 'false');
});

test('页面已接入偏好脚本、密度控件和侧栏按钮', () => {
  const html = fs.readFileSync(path.join(root, 'web', 'index.html'), 'utf8');
  assert.match(html, /id="sidebarCollapseBtn"/);
  assert.match(html, /id="densitySwitch"/);
  assert.match(html, /src="\/workspace-preferences-ui-v1\.js" defer/);
});
