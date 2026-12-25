'use strict';

/**
 * 授权管理 / 批量操作 / 操作日志弹窗必须带可见的关闭按钮。
 *
 * 曾经把这三个子弹窗直接写进内嵌「平台接入」面板的 host.innerHTML，
 * 于是通用规则 .connections-backdrop.is-embedded .connections-close{display:none}
 * 命中了它们的 ✕，同时内嵌宽度规则把它们撑成整片面板。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'web/platform-connections-ui-v1.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');

test('授权子弹窗不留在内嵌面板里，关闭按钮可见', () => {
  const shellAt = source.indexOf('function ensureAppsShell');
  assert(shellAt > 0, '缺少外壳构建函数');
  const shell = source.slice(shellAt, source.indexOf('async function loadShopeeApps', shellAt));
  const template = shell.slice(shell.indexOf('host.innerHTML = `'), shell.indexOf('`;', shell.indexOf('host.innerHTML = `')));
  for (const id of ['authManageModal', 'authBatchModal', 'authLogsModal']) {
    assert(!template.includes(`id="${id}"`), `${id} 不能嵌在内嵌面板的 host.innerHTML 里`);
  }

  const modalsAt = source.indexOf('function ensureAuthModals');
  assert(modalsAt > 0, '缺少独立挂载子弹窗的函数');
  const modals = source.slice(modalsAt, source.indexOf('async function loadShopeeApps', modalsAt));
  assert(modals.includes('document.body.appendChild'), '子弹窗必须挂到 document.body');
  for (const id of ['authManageClose', 'authBatchClose', 'authLogsClose']) {
    assert(modals.includes(`id="${id}"`), `缺少关闭按钮 ${id}`);
    assert(source.includes(`closeAuthModal('${id.replace('Close', 'Modal')}')`), `缺少 ${id} 的关闭处理`);
  }
  assert(source.includes("classList.contains('auth-backdrop')"), '点击遮罩空白应可关闭弹窗');

  assert(
    !styles.includes('.connections-backdrop.is-embedded .connections-close{display:none}'),
    '内嵌隐藏关闭按钮的规则必须限定为直接子元素，否则会误伤授权子弹窗',
  );
  assert(
    styles.includes('.connections-backdrop.is-embedded > .connections-modal > .connections-head > .connections-close{display:none}'),
    '内嵌面板自身的关闭按钮仍应隐藏',
  );
  assert(!styles.includes('.connections-backdrop.is-embedded .connections-modal{'),
    '内嵌宽度规则必须限定为直接子元素，否则会撑大授权子弹窗');
});

test('Shopee 页签的浮层都有退出路径', () => {
  // 自定义列浮层：✕ + 点外部关闭
  assert(source.includes('id="authColumnClose"'), '自定义列浮层缺少关闭按钮');
  assert(source.includes("!event.target.closest('#authColumnPopover') && !event.target.closest('#authColumnBtn')"),
    '自定义列浮层缺少点击外部关闭');
  // 授权倒计时：可关闭
  assert(source.includes('id="authCountdownClose"'), '授权倒计时提示缺少关闭按钮');
  assert(source.includes('function dismissAuthCountdown'), '缺少关闭倒计时的处理');
  // 放大态：✕ 可见 + 点遮罩还原
  assert(styles.includes('.connections-backdrop.is-embedded.is-expanded > .connections-modal > .connections-head > .connections-close{display:block}'),
    '放大态缺少可见的关闭按钮');
  assert(source.includes("mainBackdrop.classList.contains('is-expanded')"), '放大态缺少点击遮罩返回');
  // Esc 逐层返回
  for (const id of ['shopDeleteModal', 'shopProfileEditModal', 'authBatchModal', 'authLogsModal', 'authManageModal', 'authColumnPopover']) {
    assert(source.includes(`'${id}'`), `Esc 返回链缺少 ${id}`);
  }
  assert(source.includes("togglePlatformExpand(false)"), 'Esc 未处理放大态还原');
});
