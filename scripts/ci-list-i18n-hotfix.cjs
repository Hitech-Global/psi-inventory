'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app.js');
const I18N = path.join(ROOT, 'i18n.js');
const DATE_FILTER = path.join(ROOT, 'assets', 'ci-single-date-filter.js');
const APP_MARKER = '// CI-PL-COMPLETE-I18N-V1';
const I18N_MARKER = '// CI-PL-COMPLETE-I18N-DICT-V1';
const DATE_MARKER = '// CI-PL-DATE-RANGE-LOCALE-V1';

function once(src, from, to, label) {
  const count = src.split(from).length - 1;
  if (count === 0 && src.includes(to)) return src;
  if (count !== 1) throw new Error('[CI-PL-I18N] ' + label + ' anchor mismatch: ' + count);
  return src.replace(from, to);
}

function patchAppSource(src) {
  // Repair malformed marker placement from the previous build-time hotfix.
  if (src.includes(APP_MARKER)) {
    return src.replace(/async\s+(\/\/ CI-PL-COMPLETE-I18N-V1)\s*\nfunction renderCI\(\)\s*\{/, APP_MARKER + '\nasync function renderCI(){');
  }

  src = once(
    src,
    "function ciClearanceLabel(v){return v==='formal'?'正清':v==='non_formal'?'非正清':'未设置';}",
    "function ciClearanceLabel(v){return v==='formal'?t('ci.clearance.formal','正清'):v==='non_formal'?t('ci.clearance.non_formal','非正清'):t('ci.clearance.unset','未设置');}\n"
      + "function ciPaymentStatusLabel(status){var keys={unpaid:'status.unpaid',paid:'status.paid',partial_paid:'status.partial_paid',pending_approval:'status.pending_approval',approved:'status.approved',rejected:'status.rejected',partial_deduction:'status.partial_deduction',partial_rounding:'status.partial_rounding',deduction_settled:'status.deduction_settled',partial_payment_partial_deduction:'status.partial_payment_partial_deduction',reversed:'status.reversed',cancelled:'status.cancelled'};var key=keys[String(status||'')];return key?t(key,String(status||'—')):(status||'—');}",
    'clearance and payment status label helpers'
  );

  src = once(
    src,
    `function fillCISelect(id, values, current){
  const sel=document.getElementById(id); if(!sel)return;
  const keep=values.indexOf(current)>=0?current:'';
  sel.innerHTML='<option value="">'+t('common.all','全部')+'</option>'+values.map(function(v){return '<option value="'+esc(String(v))+'"'+(v===keep?' selected':'')+'>'+esc(String(v))+'</option>';}).join('');
}`,
    `function fillCISelect(id, values, current){
  const sel=document.getElementById(id); if(!sel)return;
  const keep=values.indexOf(current)>=0?current:'';
  // Translate display text only; keep the original country value for API filtering.
  sel.innerHTML='<option value="">'+t('common.all','全部')+'</option>'+values.map(function(v){
    const raw=String(v);
    const label=id==='ci-country'&&typeof countryLabel==='function'?countryLabel(raw):raw;
    return '<option value="'+esc(raw)+'"'+(v===keep?' selected':'')+'>'+esc(label)+'</option>';
  }).join('');
}`,
    'country filter labels'
  );

  src = once(
    src,
    `countries.forEach(function(c){body+='<option value="'+esc(c.code)+'"'+(c.default_currency?' data-cur="'+esc(c.default_currency)+'"':'')+'>'+esc(c.name)+(c.flag?' '+c.flag:'')+'</option>';});`,
    `countries.forEach(function(c){body+='<option value="'+esc(c.code)+'"'+(c.default_currency?' data-cur="'+esc(c.default_currency)+'"':'')+'>'+esc(countryLabel(c.name))+(c.flag?' '+c.flag:'')+'</option>';});`,
    'historical CI country selector labels'
  );

  src = once(
    src,
    `[t('gen.L5822.4','国家'),h.country]`,
    `[t('gen.L5822.4','国家'),countryLabel(h.country)]`,
    'historical CI detail country label'
  );

  src = once(
    src,
    `else if(f==='country'){var cv=ci[f];if(typeof getLang==='function'&&getLang()==='en'){cv=({'印度尼西亚':'Indonesia','泰国':'Thailand','马来西亚':'Malaysia'})[cv]||cv;}v=esc(cv);}`,
    `else if(f==='country'){var cv=ci[f];v=esc(countryLabel(cv));}`,
    'CI detail country label for all supported languages'
  );

  src = once(
    src,
    "const ciFilterControls = '<div class=\"filter-group\"><label>'+t('logistics.detail.logistics_status','物流状态')+'</label><select id=\"ci-logistics-fs\"><option value=\"\">'+t('common.all','全部')+'</option>'+logisticsFilterOptions('')+'</select></div><div class=\"filter-group\"><label>清关方式</label><select id=\"ci-clearance-filter\" onchange=\"onCIFilterChange()\"><option value=\"\">全部</option><option value=\"formal\">正清</option><option value=\"non_formal\">非正清</option><option value=\"unset\">未设置</option></select></div>",
    "const ciFilterControls = '<div class=\"filter-group\"><label>'+t('logistics.detail.logistics_status','物流状态')+'</label><select id=\"ci-logistics-fs\"><option value=\"\">'+t('common.all','全部')+'</option>'+logisticsFilterOptions('')+'</select></div><div class=\"filter-group\"><label>'+t('ci.clearance.filter','清关方式')+'</label><select id=\"ci-clearance-filter\" onchange=\"onCIFilterChange()\"><option value=\"\">'+t('common.all','全部')+'</option><option value=\"formal\">'+t('ci.clearance.formal','正清')+'</option><option value=\"non_formal\">'+t('ci.clearance.non_formal','非正清')+'</option><option value=\"unset\">'+t('ci.clearance.unset','未设置')+'</option></select></div>",
    'clearance filter labels'
  );

  const oldColumns = "  var columns=[\n    ['CI号','ci.no'],['CI类型','ci.col.type'],['品牌','field.brand'],['国家','field.country'],\n    ['仓库','field.target_warehouse'],['清关方式','ci.clearance_type'],['CI日期','field.ci_date'],\n    ['CI金额','ci.amount'],['总运费','ci.col.total_freight'],\n    ['运费占比','ci.col.freight_ratio'],['已付金额','ci.paid_amount'],['未结金额','ci.unpaid_amount'],\n    ['付款状态','ci.payment_status'],['物流状态','ci.col.logistics_status'],\n    ['入库状态','ci.col.inbound_status'],['到期日','field.due_date'],['操作','common.actions']\n  ];";
  const newColumns = "  var columns=[\n    ['CI号','ci.no'],['CI类型','ci.col.type'],['品牌','field.brand'],['国家','field.country'],\n    ['仓库','field.target_warehouse'],['清关方式','ci.clearance_type'],['CI日期','field.ci_date'],\n    ['CI金额','ci.amount'],['总运费','ci.col.total_freight'],\n    ['运费占比','ci.col.freight_ratio'],['已付金额','ci.paid_amount'],['未结金额','ci.unpaid_amount'],\n    ['尾款到期日','ci.final_balance_due_date'],['付款状态','ci.payment_status'],['物流状态','ci.col.logistics_status'],['操作','common.actions']\n  ];";
  src = once(src, oldColumns, newColumns, 'unified CI table column labels');

  src = once(
    src,
    "    tr.appendChild(cell(srcTable,sourceRow,['尾款状态','付款状态','Balance Payment Status','Payment Status']));",
    "    var paymentStatusCell=cell(srcTable,sourceRow,['尾款状态','付款状态','Balance Payment Status','Payment Status']);paymentStatusCell.textContent=ciPaymentStatusLabel(c.balance_payment_status);tr.appendChild(paymentStatusCell);",
    'operational payment status cell'
  );
  src = once(
    src,
    "    tr.appendChild(moneyCell(c.balance_unpaid_amount));\n    var paymentStatusCell=cell(srcTable,sourceRow,['尾款状态','付款状态','Balance Payment Status','Payment Status']);paymentStatusCell.textContent=ciPaymentStatusLabel(c.balance_payment_status);tr.appendChild(paymentStatusCell);\n    tr.appendChild(cell(srcTable,sourceRow,['物流状态','Logistics Status']));\n    tr.appendChild(cell(srcTable,sourceRow,['入库状态','Inbound Status']));\n    tr.appendChild(cell(srcTable,sourceRow,['到期日','Due Date'],fmtDate(c.due_date)));",
    "    tr.appendChild(moneyCell(c.balance_unpaid_amount));\n    tr.appendChild(cell(srcTable,sourceRow,['尾款到期日','到期日','Due Date'],fmtDate(c.due_date)));\n    var paymentStatusCell=cell(srcTable,sourceRow,['尾款状态','付款状态','Balance Payment Status','Payment Status']);paymentStatusCell.textContent=ciPaymentStatusLabel(c.balance_payment_status);tr.appendChild(paymentStatusCell);\n    tr.appendChild(cell(srcTable,sourceRow,['物流状态','Logistics Status']));",
    'operational row due-date position and inbound-status removal'
  );
  src = once(
    src,
    "    tr.appendChild(moneyCell(h.unpaid_amount));\n    tr.appendChild(cell(srcTable,sourceRow,['付款状态','Payment Status']));\n    tr.appendChild(textCell('—'));\n    tr.appendChild(textCell('—'));\n    tr.appendChild(cell(srcTable,sourceRow,['到期日','Due Date']));",
    "    tr.appendChild(moneyCell(h.unpaid_amount));\n    tr.appendChild(cell(srcTable,sourceRow,['尾款到期日','到期日','Due Date'],fmtDate(h.due_date)));\n    var historicalPaymentStatusCell=cell(srcTable,sourceRow,['付款状态','Payment Status']);historicalPaymentStatusCell.textContent=ciPaymentStatusLabel(h.payment_status);tr.appendChild(historicalPaymentStatusCell);\n    tr.appendChild(textCell('—'));",
    'historical row due-date position and inbound-status removal'
  );

  src = once(
    src,
    "    tr.appendChild(cell(srcTable,sourceRow,['付款状态','Payment Status']));",
    "    var historicalPaymentStatusCell=cell(srcTable,sourceRow,['付款状态','Payment Status']);historicalPaymentStatusCell.textContent=ciPaymentStatusLabel(h.payment_status);tr.appendChild(historicalPaymentStatusCell);",
    'historical payment status cell'
  );

  src = once(
    src,
    "      ['导入历史已付',h.historical_paid_amount],['后续已付',h.subsequent_paid_amount],\n      ['抵扣',h.deduction_amount],['抹零',h.rounding_amount]",
    "      [t('ci.historical_paid','导入历史已付'),h.historical_paid_amount],[t('ci.subsequent_paid','后续已付'),h.subsequent_paid_amount],\n      [t('ci.deduction','抵扣'),h.deduction_amount],[t('ci.rounding','抹零'),h.rounding_amount]",
    'historical payment detail labels'
  );

  src = once(src, `showToast('没有编辑历史 CI 的权限','danger')`, `showToast(t('ci.error.history_edit_permission','You do not have permission to edit historical CIs.'),'danger')`, 'historical CI permission toast');
  src = once(src, `showToast('历史 CI 已更新','success')`, `showToast(t('ci.toast.historical_updated','Historical CI updated successfully'),'success')`, 'historical CI updated toast');
  src = once(src, `showToast('请至少选择两个批次','warning')`, `showToast(t('ci.error.minimum_two_batches','Please select at least two batches.'),'warning')`, 'combined freight minimum batch toast');
  src = once(src, `showToast('请填写有效的合并派送费金额','warning')`, `showToast(t('ci.error.invalid_combined_delivery_fee','Please enter a valid combined delivery fee.'),'warning')`, 'combined freight amount toast');
  src = once(src, `showToast('请选择清关方式：正清或非正清','warning')`, `showToast(t('ci.error.clearance_method_required','Please select a clearance method: formal or non-formal.'),'warning')`, 'CI clearance validation toast');
  src = src.replace("showToast('请选择清关方式：正清或非正清','danger')", "showToast(t('ci.error.clearance_method_required','Please select a clearance method: formal or non-formal.'),'danger')");
  return src.replace('async function renderCI(){', APP_MARKER + '\nasync function renderCI(){');
}

function patchI18nSource(src) {
  if (src.includes(I18N_MARKER)) return src;
  const anchor = '})();';
  const additions = `
  ${I18N_MARKER}
  // The legacy English/Indonesian hidden source-table templates had fewer columns than the current renderer.
  // Keep their header order identical to renderOperationalCITable so unified-row extraction never shifts data.
  var ciSourceHeader = "<div class=\\"table-container\\" style=\\"box-shadow:none;border-radius:0\\"><table class=\\"data-table\\"><thead><tr><th>CI No</th><th>CI Type</th><th>Related PI</th><th>Brand</th><th>Country</th><th>Warehouse</th><th>Clearance Type</th><th>Ship Date</th><th>Currency</th><th>CI Amount</th><th>Paid Deposit</th><th>Payable Balance</th><th>Paid Balance</th><th>Balance Payment Status</th><th>Related Logistics Batch</th><th>Logistics Status</th><th>Inbound Status</th><th>Status</th><th>Actions</th></tr></thead><tbody>";
  I18N.dict.en["gen.L5761.2"] = ciSourceHeader;
  I18N.dict.id["gen.L5761.2"] = ciSourceHeader;
  // Historical CI hidden source header must match the 15-cell renderer row in every locale.
  var hciSourceHeader = '<div class="table-container" style="box-shadow:none;border-radius:0"><table class="data-table"><thead><tr><th>Historical CI No</th><th>CI Type</th><th>Brand</th><th>Country</th><th>Date</th><th>Currency</th><th>Total Goods Value</th><th>Imported Historical Payments</th><th>Subsequent Payments</th><th>Deduction</th><th>Rounding</th><th>Outstanding Amount</th><th>Payment Status</th><th>Due Date</th><th>Actions</th></tr></thead><tbody>';
  I18N.dict.en["gen.L5764.2"] = hciSourceHeader;
  I18N.dict.id["gen.L5764.2"] = hciSourceHeader;
  I18N.dict.zh["ci.type.operational"]="运营CI"; I18N.dict.en["ci.type.operational"]="Operations CI"; I18N.dict.id["ci.type.operational"]="CI Operasional";
  I18N.dict.zh["ci.type.historical"]="历史CI"; I18N.dict.en["ci.type.historical"]="Historical CI"; I18N.dict.id["ci.type.historical"]="CI Historis";
  I18N.dict.zh["ci.clearance.filter"]="清关方式"; I18N.dict.en["ci.clearance.filter"]="Clearance Method"; I18N.dict.id["ci.clearance.filter"]="Metode Kepabeanan";
  I18N.dict.zh["ci.clearance.formal"]="正清"; I18N.dict.en["ci.clearance.formal"]="Formal Customs Clearance"; I18N.dict.id["ci.clearance.formal"]="Jalur Bea Cukai Resmi";
  I18N.dict.zh["ci.clearance.non_formal"]="非正清"; I18N.dict.en["ci.clearance.non_formal"]="Non-formal Customs Clearance"; I18N.dict.id["ci.clearance.non_formal"]="Jalur Bea Cukai Non-formal";
  I18N.dict.zh["ci.clearance.unset"]="未设置"; I18N.dict.en["ci.clearance.unset"]="Not Set"; I18N.dict.id["ci.clearance.unset"]="Belum Diatur";
  I18N.dict.zh["ci.clearance.updated"]="历史 CI 清关方式已更新"; I18N.dict.en["ci.clearance.updated"]="Historical CI clearance method updated"; I18N.dict.id["ci.clearance.updated"]="Metode kepabeanan CI historis diperbarui";
  I18N.dict.zh["ci.no"]="CI号"; I18N.dict.en["ci.no"]="CI No."; I18N.dict.id["ci.no"]="No. CI";
  I18N.dict.zh["ci.col.type"]="CI类型"; I18N.dict.en["ci.col.type"]="CI Type"; I18N.dict.id["ci.col.type"]="Tipe CI";
  I18N.dict.zh["ci.clearance_type"]="清关方式"; I18N.dict.en["ci.clearance_type"]="Clearance Method"; I18N.dict.id["ci.clearance_type"]="Metode Kepabeanan";
  I18N.dict.zh["ci.col.logistics_status"]="物流状态"; I18N.dict.en["ci.col.logistics_status"]="Logistics Status"; I18N.dict.id["ci.col.logistics_status"]="Status Logistik";
  I18N.dict.zh["ci.amount"]="CI金额"; I18N.dict.en["ci.amount"]="CI Amount"; I18N.dict.id["ci.amount"]="Jumlah CI";
  I18N.dict.zh["ci.paid_amount"]="已付金额"; I18N.dict.en["ci.paid_amount"]="Paid Amount"; I18N.dict.id["ci.paid_amount"]="Jumlah Dibayar";
  I18N.dict.zh["ci.unpaid_amount"]="未结金额"; I18N.dict.en["ci.unpaid_amount"]="Outstanding Amount"; I18N.dict.id["ci.unpaid_amount"]="Jumlah Belum Dibayar";
  I18N.dict.zh["ci.payment_status"]="付款状态"; I18N.dict.en["ci.payment_status"]="Payment Status"; I18N.dict.id["ci.payment_status"]="Status Pembayaran";
  I18N.dict.zh["ci.final_balance_due_date"]="尾款到期日"; I18N.dict.en["ci.final_balance_due_date"]="Final Balance Due Date"; I18N.dict.id["ci.final_balance_due_date"]="Tanggal Jatuh Tempo Pelunasan";
  I18N.dict.zh["ci.historical_paid"]="导入历史已付"; I18N.dict.en["ci.historical_paid"]="Previously Paid (Imported)"; I18N.dict.id["ci.historical_paid"]="Pembayaran Historis (Impor)";
  I18N.dict.zh["ci.subsequent_paid"]="后续已付"; I18N.dict.en["ci.subsequent_paid"]="Subsequent Payments"; I18N.dict.id["ci.subsequent_paid"]="Pembayaran Berikutnya";
  I18N.dict.zh["ci.deduction"]="抵扣"; I18N.dict.en["ci.deduction"]="Deduction"; I18N.dict.id["ci.deduction"]="Pengurangan";
  I18N.dict.zh["ci.rounding"]="抹零"; I18N.dict.en["ci.rounding"]="Rounding Adjustment"; I18N.dict.id["ci.rounding"]="Penyesuaian Pembulatan";
  I18N.dict.en["status.pending_approval"]="Pending Approval"; I18N.dict.id["status.pending_approval"]="Menunggu Persetujuan";
  I18N.dict.en["status.approved"]="Approved"; I18N.dict.id["status.approved"]="Disetujui";
  I18N.dict.en["status.rejected"]="Rejected"; I18N.dict.id["status.rejected"]="Ditolak";
  I18N.dict.en["status.partial_deduction"]="Partially Deducted"; I18N.dict.id["status.partial_deduction"]="Sebagian Dikurangi";
  I18N.dict.en["status.partial_rounding"]="Partially Rounded"; I18N.dict.id["status.partial_rounding"]="Sebagian Dibulatkan";
  I18N.dict.en["status.deduction_settled"]="Fully Settled by Deduction"; I18N.dict.id["status.deduction_settled"]="Lunas melalui Pengurangan";
  I18N.dict.en["status.partial_payment_partial_deduction"]="Partially Paid and Deducted"; I18N.dict.id["status.partial_payment_partial_deduction"]="Sebagian Dibayar dan Dikurangi";
  I18N.dict.en["status.reversed"]="Reversed"; I18N.dict.id["status.reversed"]="Dibatalkan";
  I18N.dict.en["status.cancelled"]="Cancelled"; I18N.dict.id["status.cancelled"]="Dibatalkan";
  // Complete English and Bahasa Indonesia labels used by current CI/PL lists, forms and details.
  I18N.dict.en["ci.col.ship_date"]="Ship Date"; I18N.dict.id["ci.col.ship_date"]="Tanggal Pengiriman";
  I18N.dict.en["ci.col.related_logistics"]="Related Logistics Batch"; I18N.dict.id["ci.col.related_logistics"]="Batch Logistik Terkait";
  I18N.dict.en["ci.col.inbound_status"]="Inbound Status"; I18N.dict.id["ci.col.inbound_status"]="Status Barang Masuk";
  I18N.dict.en["ci.status.shipped"]="Shipped"; I18N.dict.id["ci.status.shipped"]="Dikirim";
  I18N.dict.en["ci.more_pi"]="more"; I18N.dict.id["ci.more_pi"]="lainnya";
  I18N.dict.en["ci.collapse"]="Show less"; I18N.dict.id["ci.collapse"]="Ciutkan";
  I18N.dict.en["gen.L5783.2"]="For historical purchase amount and payable management only; does not affect inventory, WAC, or order forecasts."; I18N.dict.id["gen.L5783.2"]="Hanya untuk pengelolaan nilai pembelian historis dan utang; tidak memengaruhi inventaris, WAC, atau prakiraan pesanan.";
  I18N.dict.en["ci.no.auto"]="Leave blank to generate automatically"; I18N.dict.id["ci.no.auto"]="Kosongkan untuk dibuat otomatis";
  I18N.dict.en["ci.no.hint"]="Leave blank to generate automatically; entered values must be unique."; I18N.dict.id["ci.no.hint"]="Kosongkan untuk dibuat otomatis; nomor yang diisi harus unik.";
  I18N.dict.en["app.select"]="Please select"; I18N.dict.id["app.select"]="Silakan pilih";
  I18N.dict.en["hci.footer_btns"]="<button class=\\"btn btn-secondary\\" onclick=\\"closeModal()\\">Cancel</button><button class=\\"btn btn-primary\\" id=\\"hci-save\\" onclick=\\"saveHistoricalCI()\\">Import</button>";
  I18N.dict.id["hci.footer_btns"]="<button class=\\"btn btn-secondary\\" onclick=\\"closeModal()\\">Batal</button><button class=\\"btn btn-primary\\" id=\\"hci-save\\" onclick=\\"saveHistoricalCI()\\">Impor</button>";
  I18N.dict.en["hci.gross_auto_hint"]="When a PI is linked, the historical CI gross amount is calculated automatically from the CI line items."; I18N.dict.id["hci.gross_auto_hint"]="Jika PI ditautkan, total nilai barang CI historis dihitung otomatis dari rincian item CI.";
  I18N.dict.en["hci.gross_auto_required"]="Select the related PI and enter the shipped quantity and unit price for each CI item; the gross amount is calculated automatically."; I18N.dict.id["hci.gross_auto_required"]="Pilih PI terkait dan isi jumlah pengiriman serta harga satuan setiap item CI; total nilai barang akan dihitung otomatis.";
  I18N.dict.en["ci.new_ci"]="Create CI"; I18N.dict.id["ci.new_ci"]="Buat CI";
  I18N.dict.en["ci.type.op"]="Operations CI"; I18N.dict.id["ci.type.op"]="CI Operasional";
  I18N.dict.en["ci.type.hist"]="Historical CI"; I18N.dict.id["ci.type.hist"]="CI Historis";
  I18N.dict.en["ci.type.hint"]="Operations CIs can be linked to multiple PIs; historical CIs are only for historical purchase amount management."; I18N.dict.id["ci.type.hint"]="CI Operasional dapat ditautkan ke beberapa PI; CI Historis hanya untuk pengelolaan nilai pembelian historis.";
  I18N.dict.en["app.cancel"]="Cancel"; I18N.dict.id["app.cancel"]="Batal";
  I18N.dict.en["ci.select_pi"]="Select Related PI"; I18N.dict.id["ci.select_pi"]="Pilih PI Terkait";
  I18N.dict.en["field.shipment_batch"]="Shipment Batch"; I18N.dict.id["field.shipment_batch"]="Batch Pengiriman";
  I18N.dict.en["ci.select_pi_first"]="Please select a supplier and PI first."; I18N.dict.id["ci.select_pi_first"]="Silakan pilih pemasok dan PI terlebih dahulu.";
  I18N.dict.en["ci.new_op_ci"]="Create Operations CI"; I18N.dict.id["ci.new_op_ci"]="Buat CI Operasional";
  I18N.dict.en["app.create"]="Create"; I18N.dict.id["app.create"]="Buat";
  I18N.dict.en["ci.no_pi_sel"]="Please select at least one PI."; I18N.dict.id["ci.no_pi_sel"]="Silakan pilih minimal satu PI.";
  I18N.dict.en["ci.ship_date_req"]="Please enter the actual shipment date."; I18N.dict.id["ci.ship_date_req"]="Silakan isi tanggal pengiriman aktual.";
  I18N.dict.en["ci.no_items"]="Please add at least one shipment item."; I18N.dict.id["ci.no_items"]="Silakan tambahkan setidaknya satu item pengiriman.";
  I18N.dict.en["app.creating"]="Creating..."; I18N.dict.id["app.creating"]="Membuat...";
  I18N.dict.en["ci.created"]="CI created successfully"; I18N.dict.id["ci.created"]="CI berhasil dibuat";
  I18N.dict.en["ci.error.history_edit_permission"]="You do not have permission to edit historical CIs."; I18N.dict.id["ci.error.history_edit_permission"]="Anda tidak memiliki izin untuk mengedit CI historis.";
  I18N.dict.en["ci.toast.historical_updated"]="Historical CI updated successfully"; I18N.dict.id["ci.toast.historical_updated"]="CI historis berhasil diperbarui.";
  I18N.dict.en["ci.error.minimum_two_batches"]="Please select at least two batches."; I18N.dict.id["ci.error.minimum_two_batches"]="Silakan pilih minimal dua batch.";
  I18N.dict.en["ci.error.invalid_combined_delivery_fee"]="Please enter a valid combined delivery fee."; I18N.dict.id["ci.error.invalid_combined_delivery_fee"]="Silakan masukkan jumlah biaya pengiriman gabungan yang valid.";
  I18N.dict.en["ci.error.clearance_method_required"]="Please select a clearance method: formal or non-formal."; I18N.dict.id["ci.error.clearance_method_required"]="Silakan pilih metode kepabeanan: formal atau non-formal.";
  I18N.dict.en["permission.denied"]="You do not have permission to perform this action."; I18N.dict.id["permission.denied"]="Anda tidak memiliki izin untuk melakukan tindakan ini.";
  I18N.dict.en["modal.body.viewCI"]="<div class=\\"detail-card\\" style=\\"box-shadow:none;padding:0\\"><div class=\\"detail-section\\"><h3>Basic Information</h3><div class=\\"detail-grid\\">{v1}<div class=\\"detail-item\\"><span class=\\"detail-label\\">Actual Shipment Date</span><span class=\\"detail-value{v2}\\">{v3}</span></div>{v4}{v5}{v6}</div></div></div>";
  I18N.dict.id["modal.body.viewCI"]="<div class=\\"detail-card\\" style=\\"box-shadow:none;padding:0\\"><div class=\\"detail-section\\"><h3>Informasi Dasar</h3><div class=\\"detail-grid\\">{v1}<div class=\\"detail-item\\"><span class=\\"detail-label\\">Tanggal Pengiriman Aktual</span><span class=\\"detail-value{v2}\\">{v3}</span></div>{v4}{v5}{v6}</div></div></div>";
  I18N.dict.id["html.renderCI"] = '<div id="flash-container"></div><div class="filter-bar"><div class="filter-form"><div class="filter-group"><label>Jenis Dokumen</label><select id="ci-source-mode" onchange="onCISourceModeChange()"><option value="operational">CI Operasional</option><option value="historical">CI Historis</option><option value="all">Semua</option></select></div>{v3}<div class="filter-actions"><button class="btn btn-primary btn-sm" onclick="loadCI()">Cari</button>{v1}{v2}</div></div></div><div class="table-section"><div class="table-section-title"><div class="table-section-title-left">🚚 Daftar CI/PL</div></div><div id="ci-purchase-summary"></div><div id="ci-table"></div></div>';
`;
  if (src.split(anchor).length !== 2) throw new Error('[CI-PL-I18N] i18n closing anchor mismatch');
  return src.replace(anchor, additions + '\n' + anchor);
}


function patchDateFilterSource(src) {
  if (src.includes(DATE_MARKER)) return src;
  const from = `        var label = state.from && state.to ? state.from + ' 至 ' + state.to : (state.from || state.to || '');
        trigger.title = label;`;
  const to = `        var lang = typeof global.getLang === 'function' ? global.getLang() : 'zh';
        var separator = lang === 'zh' ? ' 至 ' : ' – ';
        var label = state.from && state.to ? state.from + separator + state.to : (state.from || state.to || '');
        trigger.title = label;`;
  const count = src.split(from).length - 1;
  if (count !== 1) throw new Error('[CI-PL-I18N] date range trigger anchor mismatch: ' + count);
  return src.replace('(function (global) {', '(function (global) {\n  ' + DATE_MARKER).replace(from, to);
}

function apply() {
  const app = fs.readFileSync(APP, 'utf8');
  const i18n = fs.readFileSync(I18N, 'utf8');
  const dateFilter = fs.readFileSync(DATE_FILTER, 'utf8');
  const nextApp = patchAppSource(app);
  const nextI18n = patchI18nSource(i18n);
  const nextDateFilter = patchDateFilterSource(dateFilter);
  if (nextApp !== app) fs.writeFileSync(APP, nextApp, 'utf8');
  if (nextI18n !== i18n) fs.writeFileSync(I18N, nextI18n, 'utf8');
  if (nextDateFilter !== dateFilter) fs.writeFileSync(DATE_FILTER, nextDateFilter, 'utf8');
  console.log('[CI-PL-I18N] complete CI/PL translations applied');
}

if (require.main === module) apply();
module.exports = { APP_MARKER, I18N_MARKER, DATE_MARKER, patchAppSource, patchI18nSource, patchDateFilterSource };

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]