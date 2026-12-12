'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('assets/app-feedback-i18n.js', 'utf8');

function harness(language) {
  const calls = [];
  const window = {
    getLang: () => language,
    showToast: (message, type) => calls.push({ message, type })
  };
  const document = {
    body: null,
    querySelectorAll: () => [],
    querySelector: () => null
  };
  vm.runInNewContext(source, { window, document, console }, { timeout: 3000 });
  return { window, calls };
}

for (const language of ['en', 'id']) {
  const h = harness(language);
  h.window.showToast('品牌设置已保存', 'success');
  assert.equal(h.calls[0].type, 'success');
  assert.ok(!/[\u3400-\u9fff]/.test(h.calls[0].message));
  assert.ok(h.calls[0].message.length > 0);

  h.window.showToast('SKU K552 数量必须大于0', 'warning');
  assert.ok(!/[\u3400-\u9fff]/.test(h.calls[1].message));
  assert.ok(h.calls[1].message.includes('K552'));

  h.window.showToast('同一内部SKU在供应商IN/CI中出现多行，请先核对并合并后再导入：RD-M724', 'warning');
  assert.ok(!/[\u3400-\u9fff]/.test(h.calls[2].message));
  assert.ok(h.calls[2].message.includes('RD-M724'));

  h.window.showToast('文件解析失败：Invalid workbook', 'danger');
  assert.ok(!/[\u3400-\u9fff]/.test(h.calls[4].message));
  assert.ok(h.calls[4].message.includes('Invalid workbook'));
  h.window.showToast('已新增 2 位抄送人员，创建 3 条飞书通知任务', 'success');
  assert.ok(!/[\u3400-\u9fff]/.test(h.calls[3].message));
  assert.ok(h.calls[3].message.includes('2') && h.calls[3].message.includes('3'));

  h.window.showToast('An API error from the server', 'danger');
  assert.equal(h.calls[5].message, 'An API error from the server');
}

const zh = harness('zh');
zh.window.showToast('品牌设置已保存', 'success');
assert.equal(zh.calls[0].message, '品牌设置已保存');

const app = fs.readFileSync('app.js', 'utf8');
assert.ok(app.includes("showToast('品牌设置已保存'"));
assert.ok(source.includes('window.__translateAppFeedbackI18n = translate'));
console.log('Legacy app.js feedback localization EN/ID + Chinese preservation: PASS');