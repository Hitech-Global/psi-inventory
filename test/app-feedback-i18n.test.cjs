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
  const document = { body: null, querySelectorAll: () => [], querySelector: () => null };
  vm.runInNewContext(source, { window, document, console }, { timeout: 3000 });
  return { window, calls };
}

const samples = [
  ['品牌设置已保存','success'],
  ['SKU K552 数量必须大于0','warning'],
  ['同一内部SKU在供应商IN/CI中出现多行，请先核对并合并后再导入：RD-M724','warning'],
  ['文件解析失败：Invalid workbook','danger'],
  ['已新增 2 位抄送人员，创建 3 条飞书通知任务','success'],
  ['至少保留一张关联PO；如需完全取消关联，请先调整PI来源明细','warning'],
  ['只能合并同供应商、国家、品牌、币种、仓库的PO','warning'],
  ['部分 BigSeller 订单无法识别国家，已阻止这些行导入，请检查店铺名称。','warning'],
  ['BigSeller 销售文件解析失败：Invalid order workbook','danger'],
  ['没有符合支付方式、订单状态及 SKU 规则的至速仓销售记录。','warning'],
  ['WAC详情加载超过 60 秒，已停止等待。请刷新后重试；本次没有提交 WAC。','danger'],
  ['An API error from the server','danger']
];

for (const language of ['en', 'id']) {
  const h = harness(language);
  for (const [message,type] of samples) h.window.showToast(message,type);
  assert.deepEqual(h.calls.map(x => x.type), samples.map(x => x[1]));
  for (let i = 0; i < samples.length - 1; i++) {
    assert.ok(!/[\u3400-\u9fff]/.test(h.calls[i].message), language + ' feedback #' + i + ' must be localized');
  }
  assert.ok(h.calls[1].message.includes('K552'));
  assert.ok(h.calls[2].message.includes('RD-M724'));
  assert.ok(h.calls[3].message.includes('Invalid workbook'));
  assert.ok(h.calls[4].message.includes('2') && h.calls[4].message.includes('3'));
  assert.equal(h.calls[11].message, 'An API error from the server');
}

const zh = harness('zh');
zh.window.showToast('品牌设置已保存', 'success');
assert.equal(zh.calls[0].message, '品牌设置已保存');

const app = fs.readFileSync('app.js', 'utf8');
assert.ok(app.includes("showToast('品牌设置已保存'"));
assert.ok(source.includes('window.__translateAppFeedbackI18n = translate'));
console.log('Legacy app.js and import/logistics feedback localization EN/ID + Chinese preservation: PASS');