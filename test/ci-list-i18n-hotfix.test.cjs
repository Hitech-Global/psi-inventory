'use strict';
const assert = require('node:assert/strict');
const { APP_MARKER, I18N_MARKER, DATE_MARKER, patchAppSource, patchI18nSource, patchDateFilterSource } = require('../scripts/ci-list-i18n-hotfix.cjs');

const appFixture = `
function fillCISelect(id, values, current){
  const sel=document.getElementById(id); if(!sel)return;
  const keep=values.indexOf(current)>=0?current:'';
  sel.innerHTML='<option value="">'+t('common.all','全部')+'</option>'+values.map(function(v){return '<option value="'+esc(String(v))+'"'+(v===keep?' selected':'')+'>'+esc(String(v))+'</option>';}).join('');
}
countries.forEach(function(c){body+='<option value="'+esc(c.code)+'"'+(c.default_currency?' data-cur="'+esc(c.default_currency)+'"':'')+'>'+esc(c.name)+(c.flag?' '+c.flag:'')+'</option>';});
[t('gen.L5822.4','国家'),h.country]
function renderCountry(v){ if(false){} else if(f==='country'){var cv=ci[f];if(typeof getLang==='function'&&getLang()==='en'){cv=({'印度尼西亚':'Indonesia','泰国':'Thailand','马来西亚':'Malaysia'})[cv]||cv;}v=esc(cv);} }
function renderToasts(){
  showToast('没有编辑历史 CI 的权限','danger');
  showToast('历史 CI 已更新','success');
  showToast('请至少选择两个批次','warning');
  showToast('请填写有效的合并派送费金额','warning');
  showToast('请选择清关方式：正清或非正清','warning');
}
function ciClearanceLabel(v){return v==='formal'?'正清':v==='non_formal'?'非正清':'未设置';}
async function renderCI(){
  const ciFilterControls = '<div class="filter-group"><label>'+t('logistics.detail.logistics_status','物流状态')+'</label><select id="ci-logistics-fs"><option value="">'+t('common.all','全部')+'</option>'+logisticsFilterOptions('')+'</select></div><div class="filter-group"><label>清关方式</label><select id="ci-clearance-filter" onchange="onCIFilterChange()"><option value="">全部</option><option value="formal">正清</option><option value="non_formal">非正清</option><option value="unset">未设置</option></select></div>';
}
function renderUnifiedCITable(operationalData,historicalData){
  var columns=[
    ['CI号','ci.no'],['CI类型','ci.col.type'],['品牌','field.brand'],['国家','field.country'],
    ['仓库','field.target_warehouse'],['清关方式','ci.clearance_type'],['CI日期','field.ci_date'],
    ['CI金额','ci.amount'],['总运费','ci.col.total_freight'],
    ['运费占比','ci.col.freight_ratio'],['已付金额','ci.paid_amount'],['未结金额','ci.unpaid_amount'],
    ['付款状态','ci.payment_status'],['物流状态','ci.col.logistics_status'],
    ['入库状态','ci.col.inbound_status'],['到期日','field.due_date'],['操作','common.actions']
  ];
  function addOpRow(srcTable,sourceRow,c){
    tr.appendChild(moneyCell(c.balance_unpaid_amount));
    tr.appendChild(cell(srcTable,sourceRow,['尾款状态','付款状态','Balance Payment Status','Payment Status']));
    tr.appendChild(cell(srcTable,sourceRow,['物流状态','Logistics Status']));
    tr.appendChild(cell(srcTable,sourceRow,['入库状态','Inbound Status']));
    tr.appendChild(cell(srcTable,sourceRow,['到期日','Due Date'],fmtDate(c.due_date)));
  }
  function addHistoricalRow(srcTable,sourceRow,h){
    tr.appendChild(moneyCell(h.unpaid_amount));
    tr.appendChild(cell(srcTable,sourceRow,['付款状态','Payment Status']));
    tr.appendChild(textCell('—'));
    tr.appendChild(textCell('—'));
    tr.appendChild(cell(srcTable,sourceRow,['到期日','Due Date']));
    var items=[
      ['导入历史已付',h.historical_paid_amount],['后续已付',h.subsequent_paid_amount],
      ['抵扣',h.deduction_amount],['抹零',h.rounding_amount]
    ];
  }
}
`;
const patched = patchAppSource(appFixture);
assert.ok(patched.includes(APP_MARKER));
assert.ok(patched.includes(APP_MARKER + '\nasync function renderCI(){'), 'marker must be placed before async function declaration');
assert.ok(!patched.includes('async ' + APP_MARKER), 'async keyword must remain attached to function');
assert.doesNotThrow(() => new Function(patched), 'patched app fixture must remain valid JavaScript');
const malformed = patched.replace(APP_MARKER + '\nasync function renderCI(){', 'async ' + APP_MARKER + '\nfunction renderCI(){');
const repaired = patchAppSource(malformed);
assert.ok(repaired.includes(APP_MARKER + '\nasync function renderCI(){'), 'previous malformed output must be repaired');
assert.doesNotThrow(() => new Function(repaired), 'repaired app fixture must remain valid JavaScript');
assert.ok(patched.includes("t('ci.clearance.formal','正清')"));
assert.ok(patched.includes("t('ci.clearance.filter','清关方式')"));
assert.ok(patched.includes("t('ci.error.history_edit_permission'"));
assert.ok(patched.includes("t('ci.toast.historical_updated'"));
assert.ok(patched.includes("t('ci.error.minimum_two_batches'"));
assert.ok(patched.includes("t('ci.error.invalid_combined_delivery_fee'"));
assert.ok(patched.includes("t('ci.error.clearance_method_required'"));
assert.ok(patched.includes("['尾款到期日','ci.final_balance_due_date']"));
assert.ok(patched.indexOf("['未结金额','ci.unpaid_amount']") < patched.indexOf("['尾款到期日','ci.final_balance_due_date']"));
assert.ok(!patched.includes("['入库状态','ci.col.inbound_status']"), 'inbound status column must be removed');
assert.ok(!patched.includes("['入库状态','Inbound Status']"), 'operational inbound cell must be removed');
assert.ok(patched.includes("['尾款到期日','到期日','Due Date']"), 'operational due date cell must follow outstanding amount');
assert.ok(patched.includes("['尾款到期日','到期日','Due Date']"), 'historical due date cell must follow outstanding amount');
assert.ok(patched.includes('ciPaymentStatusLabel(c.balance_payment_status)'));
assert.ok(patched.includes('ciPaymentStatusLabel(h.payment_status)'));
assert.ok(patched.includes("t('ci.historical_paid','导入历史已付')"));
assert.equal(patchAppSource(patched), patched, 'app patch must be idempotent');

const i18nFixture = '(function(){\n  var I18N={dict:{zh:{},en:{},id:{}}};\n})();';
const i18nPatched = patchI18nSource(i18nFixture);
assert.ok(i18nPatched.includes(I18N_MARKER));
assert.ok(i18nPatched.includes('Final Balance Due Date'));
assert.ok(i18nPatched.includes('Clearance Method'));
assert.ok(i18nPatched.includes('Related Logistics Batch'));
assert.ok(i18nPatched.includes('I18N.dict.en["gen.L5761.2"] = ciSourceHeader'));
assert.ok(i18nPatched.includes('CI Operasional'));
assert.ok(i18nPatched.includes('Outstanding Amount'));
assert.ok(i18nPatched.includes('Informasi Dasar'), 'CI details must be translated into Bahasa Indonesia');
assert.ok(i18nPatched.includes('Tanggal Pengiriman'), 'CI shipment date must have Bahasa Indonesia translation');
assert.ok(i18nPatched.includes('hciSourceHeader'), 'historical CI hidden source table must use the locale-independent header mapping');
assert.ok(i18nPatched.includes('<th>Historical CI No</th><th>CI Type</th><th>Brand</th>'), 'historical CI source header must preserve the current 15-column order');
assert.ok(i18nPatched.includes('Buat CI Operasional'), 'CI creation actions must have Bahasa Indonesia translations');
assert.ok(i18nPatched.includes('Silakan pilih minimal satu PI'), 'CI validation must have Bahasa Indonesia translations');
assert.ok(i18nPatched.includes('I18N.dict.id["html.renderCI"]'), 'Indonesian CI page template must be updated');
assert.ok(i18nPatched.includes('{v3}'), 'Indonesian CI page template must preserve dynamic filters');
assert.equal(patchI18nSource(i18nPatched), i18nPatched, 'i18n patch must be idempotent');

const dateFixture = `(function (global) {
  function updateTrigger() {
        var label = state.from && state.to ? state.from + ' 至 ' + state.to : (state.from || state.to || '');
        trigger.title = label;
  }
})(window);`;
const datePatched = patchDateFilterSource(dateFixture);
assert.ok(datePatched.includes(DATE_MARKER));
assert.ok(datePatched.includes("lang === 'zh' ? ' 至 ' : ' – '"), 'date range separator must follow selected language');
assert.equal(patchDateFilterSource(datePatched), datePatched, 'date range locale patch must be idempotent');

console.log('CI/PL complete i18n hotfix: PASS');

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]