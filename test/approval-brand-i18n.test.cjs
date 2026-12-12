'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync('app.js', 'utf8');
const i18n = fs.readFileSync('i18n.js', 'utf8');

const approvalStart = app.indexOf('function renderApprovalFlows(){');
const approvalEnd = app.indexOf('function renderApprovalCenter(){', approvalStart);
assert.ok(approvalStart >= 0 && approvalEnd > approvalStart, 'Approval Flow renderer must exist');
const approval = app.slice(approvalStart, approvalEnd);

const brandStart = app.indexOf('async function renderBrandSettings(){');
const brandEnd = app.indexOf('async function saveBrandSettings(){', brandStart);
assert.ok(brandStart >= 0 && brandEnd > brandStart, 'Brand Settings renderer must exist');
const brand = app.slice(brandStart, brandEnd);

const approvalKeys = [
  'approval_flow.title','approval_flow.description','approval_flow.purchase',
  'approval_flow.payment','approval_flow.purchase_approval','approval_flow.payment_approval',
  'approval_flow.enabled','approval_flow.disabled','approval_flow.unconfigured',
  'approval_flow.finance_node','approval_flow.payer_node','approval_flow.empty_nodes',
  'approval_flow.level_count','approval_flow.edit','approval_flow.add_node',
  'approval_flow.none','approval_flow.level_label','approval_flow.approver_label',
  'approval_flow.add_node_prompt'
];
const brandKeys = [
  'brand.default_quote_currency','brand.select_currency','brand.currency_disabled',
  'brand.currency_missing','brand.currency_hint'
];
for (const key of [...approvalKeys, ...brandKeys]) {
  const matches = i18n.match(new RegExp("['\"]" + key + "['\"]\\s*:", 'g')) || [];
  assert.ok(matches.length >= 2, 'English and Indonesian dictionaries must both define ' + key);
}
for (const key of approvalKeys) assert.ok(approval.includes("t('" + key + "'"), 'Approval Flow must use ' + key);
for (const key of brandKeys) assert.ok(brand.includes("t('" + key + "'"), 'Brand Settings must use ' + key);

for (const legacy of ['审批流管理</div>','配置企业采购、付款等业务审批规则</span>','暂无审批流</div>','默认报价币种</th>','请选择币种</option>','币种主数据不存在']) {
  assert.ok(!approval.includes(legacy) && !brand.includes(legacy), 'Legacy raw UI text remains: ' + legacy);
}
console.log('Approval Flow and Brand Settings EN/ID localization: PASS');