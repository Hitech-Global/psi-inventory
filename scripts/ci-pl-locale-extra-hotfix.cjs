'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app.js');
const I18N = path.join(ROOT, 'i18n.js');
const APP_MARKER = '// CI-PL-EXTRA-LOCALE-V1';
const I18N_MARKER = '// CI-PL-EXTRA-LOCALE-DICT-V1';

function once(src, from, to, label) {
  const count = src.split(from).length - 1;
  if (count !== 1) throw new Error('[CI-PL-EXTRA-I18N] ' + label + ' anchor mismatch: ' + count);
  return src.replace(from, to);
}

function patchApp(src) {
  if (src.includes(APP_MARKER)) return src;
  const pairs = [
    ["openModal('新增合并派送费用',", "openModal(t('ci.shared_fee.title','Add Combined Delivery Fee'),", 'shared freight modal title'],
    ["+'<div>正在加载物流批次及币种，请稍候…</div></div>',", "+'<div>'+t('ci.shared_fee.loading','Loading logistics batches and currencies…')+'</div></div>',", 'shared freight loading text'],
    ["loading.innerHTML='这张 CI 目前不足两个物流批次，无法合并派送费。';", "loading.textContent=t('ci.shared_fee.min_batches','This CI has fewer than two logistics batches and cannot use combined delivery fees.');", 'shared freight minimum batches'],
    ["+'<div style=\"color:#6e6e73;font-size:12px;margin:0 0 14px\">只生成一笔应付与付款审批；费用按运输方式自动分摊：海运 CBM，空运 KG。</div>'", "+'<div style=\"color:#6e6e73;font-size:12px;margin:0 0 14px\">'+t('ci.shared_fee.description','Creates one payable and payment approval; allocates sea freight by CBM and air freight by KG.')+'</div>'", 'shared freight description'],
    ["+'<div class=\"form-group\"><label>付款对象（自动匹配货代）</label><input id=\"sfee-payee\" readonly placeholder=\"请选择参与分摊的物流批次\"></div>'", "+'<div class=\"form-group\"><label>'+t('ci.shared_fee.payee','Payment Recipient (matched to forwarder)')+'</label><input id=\"sfee-payee\" readonly placeholder=\"'+t('ci.shared_fee.select_batches','Select logistics batches to allocate')+'\"></div>'", 'shared freight payee'],
    ["+'<div class=\"form-group\"><label>费用币种 *</label><select id=\"sfee-cur\">'", "+'<div class=\"form-group\"><label>'+t('ci.shared_fee.currency','Fee Currency')+' *</label><select id=\"sfee-cur\">'", 'shared freight currency'],
    ["+'<div class=\"form-group form-group-full\"><label>合并派送费金额 *</label><input type=\"number\" min=\"0.01\" step=\"0.01\" id=\"sfee-amt\" placeholder=\"实际支付的派送费总金额\"></div>'", "+'<div class=\"form-group form-group-full\"><label>'+t('ci.shared_fee.amount','Combined Delivery Fee')+' *</label><input type=\"number\" min=\"0.01\" step=\"0.01\" id=\"sfee-amt\" placeholder=\"'+t('ci.shared_fee.amount_placeholder','Actual total delivery fee paid')+'\"></div>'", 'shared freight amount'],
    ["+'<div class=\"form-group form-group-full\"><label>选择参与分摊的物流批次（至少两个）</label>'", "+'<div class=\"form-group form-group-full\"><label>'+t('ci.shared_fee.batch_select','Select logistics batches to allocate (at least two)')+'</label>'", 'shared freight batch selector'],
    ["+(sea?'海运':'空运')", "+(sea?t('ci.shared_fee.sea','Sea'):t('ci.shared_fee.air','Air'))", 'shared freight transport mode'],
    ["+(sea?' · '+cbm.toFixed(2)+' CBM':' · 按KG')", "+(sea?' · '+cbm.toFixed(2)+' CBM':' · '+t('ci.shared_fee.by_kg','by KG'))", 'shared freight KG basis'],
    ["+'<div style=\"margin-top:3px;color:#667085\">货代：'+esc(b.forwarder_name||'未设置')+'</div></span></label>';", "+'<div style=\"margin-top:3px;color:#667085\">'+t('ci.shared_fee.forwarder','Forwarder')+': '+esc(b.forwarder_name||t('ci.clearance.unset','Not Set'))+'</div></span></label>';", 'shared freight forwarder'],
    ["html+='</div><div id=\"sfee-payee-hint\" style=\"color:#667085;font-size:12px;margin-top:7px\">勾选批次后自动确定付款货代；不同货代不可合并。</div></div>'", "html+='</div><div id=\"sfee-payee-hint\" style=\"color:#667085;font-size:12px;margin-top:7px\">'+t('ci.shared_fee.payee_hint','The payee is determined from selected batches; batches with different forwarders cannot be combined.')+'</div></div>'", 'shared freight payee hint'],
    ["+'<div style=\"font-size:12px;color:#8b5e00;margin-bottom:7px\">同时选择海运和空运时，请明确划分两种运输方式的费用金额。</div>'", "+'<div style=\"font-size:12px;color:#8b5e00;margin-bottom:7px\">'+t('ci.shared_fee.mixed_hint','When selecting both sea and air batches, enter the fee amount for each transport mode.')+'</div>'", 'shared freight mixed hint'],
    ["+'<label>海运金额 <input type=\"number\" min=\"0.01\" step=\"0.01\" id=\"sfee-sea\" style=\"width:125px\"></label>'", "+'<label>'+t('ci.shared_fee.sea_amount','Sea Freight Amount')+' <input type=\"number\" min=\"0.01\" step=\"0.01\" id=\"sfee-sea\" style=\"width:125px\"></label>'", 'shared freight sea amount'],
    ["+'<label>空运金额 <input type=\"number\" min=\"0.01\" step=\"0.01\" id=\"sfee-air\" style=\"width:125px\"></label>'", "+'<label>'+t('ci.shared_fee.air_amount','Air Freight Amount')+' <input type=\"number\" min=\"0.01\" step=\"0.01\" id=\"sfee-air\" style=\"width:125px\"></label>'", 'shared freight air amount'],
    ["+'<div class=\"form-group form-group-full\"><label>备注</label><input id=\"sfee-rem\" placeholder=\"清关完成后合并派送\"></div>'", "+'<div class=\"form-group form-group-full\"><label>'+t('field.source_note','Remark')+'</label><input id=\"sfee-rem\" placeholder=\"'+t('ci.shared_fee.remark_placeholder','Combined delivery after customs clearance')+'\"></div>'", 'shared freight remark'],
    ["mc.querySelector('.modal-title').textContent='新增合并派送费用 — '+ci.ci_no;", "mc.querySelector('.modal-title').textContent=t('ci.shared_fee.title_with_no','Combined Delivery Fee — {v1}',{v1:ci.ci_no});", 'shared freight dynamic title'],
    ["loading.textContent='加载失败：'+(e.message||'网络错误')+'。请关闭后重试。';", "loading.textContent=t('ci.shared_fee.load_failed','Failed to load: {v1}. Close and try again.',{v1:e.message||t('ci.shared_fee.network_error','Network error')});", 'shared freight load failure'],
    ["body+='<div class=\"form-group\"><label>清关方式 <span class=\"required\">*</span></label><select id=\"nci-clearance-type\"><option value=\"\">请选择</option><option value=\"formal\">正清</option><option value=\"non_formal\">非正清</option><option value=\"domestic\">国内贸易</option></select></div></div>';", "body+='<div class=\"form-group\"><label>'+t('ci.clearance.filter','Clearance Method')+' <span class=\"required\">*</span></label><select id=\"nci-clearance-type\"><option value=\"\">'+t('app.select','Please select')+'</option><option value=\"formal\">'+t('ci.clearance.formal','Formal clearance')+'</option><option value=\"non_formal\">'+t('ci.clearance.non_formal','Non-formal clearance')+'</option><option value=\"domestic\">'+t('pi.trade_mode.domestic','Domestic Trade')+'</option></select></div></div>';", 'new CI clearance selector'],
    ["return {error:'所选物流批次资料已失效'};", "return {error:t('ci.shared_fee.batch_invalid','Selected logistics batch information is no longer valid.')};", 'shared freight stale batch error'],
    ["return {error:'存在未设置货代的批次，请先完善物流信息'};", "return {error:t('ci.shared_fee.forwarder_missing','Some batches have no forwarder. Complete the logistics information first.')};", 'shared freight missing forwarder error'],
    ["return {error:'所选批次的货代ID资料不一致，请先修正'};", "return {error:t('ci.shared_fee.forwarder_data_mismatch','Forwarder IDs do not match. Correct the batch information first.')};", 'shared freight forwarder data error'],
    ["return {error:'不同货代的物流批次不能合并付款，请分别创建费用'};", "return {error:t('ci.shared_fee.different_forwarders','Batches with different forwarders cannot be combined. Create separate fees.')};", 'shared freight different forwarder error'],
    ["if(hint)hint.textContent=matched.error?matched.error:matched.name?'已匹配货代：'+matched.name+'（仅限同一货代）':'勾选批次后自动匹配货代；不同货代不能合并。';", "if(hint)hint.textContent=matched.error?matched.error:matched.name?t('ci.shared_fee.matched_forwarder','Matched forwarder: {v1} (same forwarder only)',{v1:matched.name}):t('ci.shared_fee.payee_hint','The payee is determined from selected batches; batches with different forwarders cannot be combined.');", 'shared freight dynamic payee hint'],
    ["matched.error||'请先选择同一货代的批次'", "matched.error||t('ci.shared_fee.same_forwarder_required','Select batches from the same forwarder first.')", 'shared freight same forwarder validation'],
    ["window.confirm('这会创建一笔真实的应付费用并提交付款审批。确认继续？')", "window.confirm(t('ci.shared_fee.confirm','This will create a payable expense and submit it for payment approval. Continue?'))", 'shared freight confirmation'],
    ["btn.textContent='提交中…';", "btn.textContent=t('ci.shared_fee.submitting','Submitting…');", 'shared freight submitting state'],
    ["showToast(r.auto_submitted?'已创建合并派送费并提交审批':'费用已保存，但自动提交审批失败，请到付款列表核对',r.auto_submitted?'success':'warning');", "showToast(r.auto_submitted?t('ci.shared_fee.created','Combined delivery fee created and submitted for approval'):t('ci.shared_fee.saved_not_submitted','Fee saved, but automatic approval submission failed. Check the payment list.'),r.auto_submitted?'success':'warning');", 'shared freight submission result toast'],
    ["'<div class=\"detail-item\"><span class=\"detail-label\">清关方式</span><span class=\"detail-value\">'+ciClearanceLabelForCI(ci.clearance_type,ci.trade_mode)+'</span></div>'", "'<div class=\"detail-item\"><span class=\"detail-label\">'+t('ci.clearance.filter','Clearance Method')+'</span><span class=\"detail-value\">'+ciClearanceLabelForCI(ci.clearance_type,ci.trade_mode)+'</span></div>'", 'CI detail clearance label']
  ];
  for (const [from,to,label] of pairs) src = once(src, from, to, label);
  const modalStart=src.indexOf('async function openSharedLogisticsFeeModal(ciId){');
  const modalEnd=src.indexOf('async function loadCILogistics(ciId){',modalStart);
  if(modalStart<0||modalEnd<=modalStart) throw new Error('[CI-PL-EXTRA-I18N] shared freight modal block missing');
  let modalBlock=src.slice(modalStart,modalEnd);
  const cancelHtml='\u0027<button class="btn btn-secondary" onclick="closeModal()">取消</button>\u0027';
  if(modalBlock.split(cancelHtml).length-1!==2) throw new Error('[CI-PL-EXTRA-I18N] shared freight cancel buttons mismatch');
  modalBlock=modalBlock.replaceAll(cancelHtml,'\u0027<button class="btn btn-secondary" onclick="closeModal()">\u0027+t(\u0027app.cancel\u0027,\u0027Cancel\u0027)+\u0027</button>\u0027');
  src=src.slice(0,modalStart)+modalBlock+src.slice(modalEnd);
  const submitLabel='创建并提交付款审批';
  if (src.split(submitLabel).length - 1 !== 2) throw new Error('[CI-PL-EXTRA-I18N] shared freight submit labels mismatch');
  src = src.replaceAll(submitLabel, "'+t('ci.shared_fee.submit','Create and Submit Payment Approval')+'");
  return src.replace("async function renderCI(){", APP_MARKER + "\nasync function renderCI(){");
}

function patchI18n(src) {
  if (src.includes(I18N_MARKER)) {
    if (src.includes('I18N.dict.en["ci.clearance.unknown"]')) return src;
    const lateDictionary = '  I18N.dict.en["ci.clearance.unknown"] = "Unrecognized clearance value"; I18N.dict.id["ci.clearance.unknown"] = "Nilai metode kepabeanan tidak dikenali";\n';
    return src.replace("})();", lateDictionary + "\n})();");
  }
  const additions = [
    '  I18N.dict.en["ci.shared_fee.title"]="Add Combined Delivery Fee"; I18N.dict.id["ci.shared_fee.title"]="Tambah Biaya Pengiriman Gabungan";',
    '  I18N.dict.en["ci.shared_fee.title_with_no"]="Combined Delivery Fee — {v1}"; I18N.dict.id["ci.shared_fee.title_with_no"]="Biaya Pengiriman Gabungan — {v1}";',
    '  I18N.dict.en["ci.shared_fee.loading"]="Loading logistics batches and currencies…"; I18N.dict.id["ci.shared_fee.loading"]="Memuat batch logistik dan mata uang…";',
    '  I18N.dict.en["ci.shared_fee.min_batches"]="This CI has fewer than two logistics batches and cannot use combined delivery fees."; I18N.dict.id["ci.shared_fee.min_batches"]="CI ini memiliki kurang dari dua batch logistik sehingga tidak dapat menggunakan biaya pengiriman gabungan.";',
    '  I18N.dict.en["ci.shared_fee.description"]="Creates one payable and payment approval; allocates sea freight by CBM and air freight by KG."; I18N.dict.id["ci.shared_fee.description"]="Membuat satu utang dan satu persetujuan pembayaran; biaya laut dialokasikan berdasarkan CBM dan biaya udara berdasarkan KG.";',
    '  I18N.dict.en["ci.shared_fee.payee"]="Payment Recipient (matched to forwarder)"; I18N.dict.id["ci.shared_fee.payee"]="Penerima Pembayaran (sesuai ekspedisi)";',
    '  I18N.dict.en["ci.shared_fee.select_batches"]="Select logistics batches to allocate"; I18N.dict.id["ci.shared_fee.select_batches"]="Pilih batch logistik untuk dialokasikan";',
    '  I18N.dict.en["ci.shared_fee.currency"]="Fee Currency"; I18N.dict.id["ci.shared_fee.currency"]="Mata Uang Biaya";',
    '  I18N.dict.en["ci.shared_fee.amount"]="Combined Delivery Fee"; I18N.dict.id["ci.shared_fee.amount"]="Biaya Pengiriman Gabungan";',
    '  I18N.dict.en["ci.shared_fee.amount_placeholder"]="Actual total delivery fee paid"; I18N.dict.id["ci.shared_fee.amount_placeholder"]="Total biaya pengiriman aktual yang dibayarkan";',
    '  I18N.dict.en["ci.shared_fee.batch_select"]="Select logistics batches to allocate (at least two)"; I18N.dict.id["ci.shared_fee.batch_select"]="Pilih batch logistik untuk dialokasikan (minimal dua)";',
    '  I18N.dict.en["ci.shared_fee.sea"]="Sea"; I18N.dict.id["ci.shared_fee.sea"]="Laut";',
    '  I18N.dict.en["ci.shared_fee.air"]="Air"; I18N.dict.id["ci.shared_fee.air"]="Udara";',
    '  I18N.dict.en["ci.shared_fee.by_kg"]="by KG"; I18N.dict.id["ci.shared_fee.by_kg"]="berdasarkan KG";',
    '  I18N.dict.en["ci.shared_fee.forwarder"]="Forwarder"; I18N.dict.id["ci.shared_fee.forwarder"]="Ekspedisi";',
    '  I18N.dict.en["ci.shared_fee.payee_hint"]="The payee is determined from selected batches; batches with different forwarders cannot be combined."; I18N.dict.id["ci.shared_fee.payee_hint"]="Penerima pembayaran ditentukan dari batch yang dipilih; batch dengan ekspedisi berbeda tidak dapat digabungkan.";',
    '  I18N.dict.en["ci.shared_fee.mixed_hint"]="When selecting both sea and air batches, enter the fee amount for each transport mode."; I18N.dict.id["ci.shared_fee.mixed_hint"]="Jika memilih batch laut dan udara sekaligus, masukkan jumlah biaya untuk setiap moda transportasi.";',
    '  I18N.dict.en["ci.shared_fee.sea_amount"]="Sea Freight Amount"; I18N.dict.id["ci.shared_fee.sea_amount"]="Jumlah Biaya Laut";',
    '  I18N.dict.en["ci.shared_fee.air_amount"]="Air Freight Amount"; I18N.dict.id["ci.shared_fee.air_amount"]="Jumlah Biaya Udara";',
    '  I18N.dict.en["ci.shared_fee.remark_placeholder"]="Combined delivery after customs clearance"; I18N.dict.id["ci.shared_fee.remark_placeholder"]="Pengiriman gabungan setelah proses bea cukai";',
    '  I18N.dict.en["ci.shared_fee.submit"]="Create and Submit Payment Approval"; I18N.dict.id["ci.shared_fee.submit"]="Buat dan Ajukan Persetujuan Pembayaran";',
    '  I18N.dict.en["ci.shared_fee.load_failed"]="Failed to load: {v1}. Close and try again."; I18N.dict.id["ci.shared_fee.load_failed"]="Gagal memuat: {v1}. Tutup dan coba lagi.";',
    '  I18N.dict.en["ci.shared_fee.network_error"]="Network error"; I18N.dict.id["ci.shared_fee.network_error"]="Kesalahan jaringan";',
    '  I18N.dict.en["ci.shared_fee.batch_invalid"]="Selected logistics batch information is no longer valid."; I18N.dict.id["ci.shared_fee.batch_invalid"]="Informasi batch logistik yang dipilih sudah tidak berlaku.";',
    '  I18N.dict.en["ci.shared_fee.forwarder_missing"]="Some batches have no forwarder. Complete the logistics information first."; I18N.dict.id["ci.shared_fee.forwarder_missing"]="Beberapa batch belum memiliki ekspedisi. Lengkapi informasi logistik terlebih dahulu.";',
    '  I18N.dict.en["ci.shared_fee.forwarder_data_mismatch"]="Forwarder IDs do not match. Correct the batch information first."; I18N.dict.id["ci.shared_fee.forwarder_data_mismatch"]="ID ekspedisi tidak sesuai. Perbaiki informasi batch terlebih dahulu.";',
    '  I18N.dict.en["ci.shared_fee.different_forwarders"]="Batches with different forwarders cannot be combined. Create separate fees."; I18N.dict.id["ci.shared_fee.different_forwarders"]="Batch dengan ekspedisi berbeda tidak dapat digabungkan. Buat biaya secara terpisah.";',
    '  I18N.dict.en["ci.shared_fee.matched_forwarder"]="Matched forwarder: {v1} (same forwarder only)"; I18N.dict.id["ci.shared_fee.matched_forwarder"]="Ekspedisi cocok: {v1} (hanya ekspedisi yang sama)";',
    '  I18N.dict.en["ci.shared_fee.same_forwarder_required"]="Select batches from the same forwarder first."; I18N.dict.id["ci.shared_fee.same_forwarder_required"]="Pilih batch dari ekspedisi yang sama terlebih dahulu.";',
    '  I18N.dict.en["ci.shared_fee.confirm"]="This will create a payable expense and submit it for payment approval. Continue?"; I18N.dict.id["ci.shared_fee.confirm"]="Tindakan ini akan membuat utang dan mengajukan persetujuan pembayaran. Lanjutkan?";',
    '  I18N.dict.en["ci.shared_fee.submitting"]="Submitting…"; I18N.dict.id["ci.shared_fee.submitting"]="Mengirim…";',
    '  I18N.dict.en["ci.shared_fee.created"]="Combined delivery fee created and submitted for approval"; I18N.dict.id["ci.shared_fee.created"]="Biaya pengiriman gabungan berhasil dibuat dan diajukan untuk persetujuan";',
    '  I18N.dict.en["ci.shared_fee.saved_not_submitted"]="Fee saved, but automatic approval submission failed. Check the payment list."; I18N.dict.id["ci.shared_fee.saved_not_submitted"]="Biaya tersimpan, tetapi pengajuan persetujuan otomatis gagal. Periksa daftar pembayaran.";',
    '  I18N.dict.en["ci.clearance.unknown"]="Unrecognized clearance value"; I18N.dict.id["ci.clearance.unknown"]="Nilai metode kepabeanan tidak dikenali";',
  ].join("\n");
  const marker = "  // CI-PL-EXTRA-LOCALE-DICT-V1\n";
  const close = "})();";
  if (src.split(close).length !== 2) throw new Error("[CI-PL-EXTRA-I18N] i18n closing anchor mismatch");
  return src.replace(close, marker + additions + "\n" + close);
}

function apply() {
  const app = fs.readFileSync(APP, 'utf8');
  const i18n = fs.readFileSync(I18N, 'utf8');
  const nextApp = patchApp(app);
  const nextI18n = patchI18n(i18n);
  if (nextApp !== app) fs.writeFileSync(APP, nextApp, 'utf8');
  if (nextI18n !== i18n) fs.writeFileSync(I18N, nextI18n, 'utf8');
  console.log('[CI-PL-EXTRA-I18N] localized shared freight and remaining CI controls');
}
if (require.main === module) apply();
module.exports = { APP_MARKER, I18N_MARKER, patchApp, patchI18n };

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]