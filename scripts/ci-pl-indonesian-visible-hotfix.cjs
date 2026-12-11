'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app.js');
const I18N = path.join(ROOT, 'i18n.js');
const WAC = path.join(ROOT, 'assets', 'ci-wac-integration.js');
const PKG = path.join(ROOT, 'package.json');
const APP_MARKER = '// CI-PL-INDONESIAN-VISIBLE-APP-V1';
const I18N_MARKER = '// CI-PL-INDONESIAN-VISIBLE-DICT-V1';
const WAC_MARKER = '// CI-PL-INDONESIAN-WAC-LOCALE-V1';

const enExtra = {
  '物流单号':'Logistics Batch No.','PL单号':'PL No.','关联CI':'Related CI','品牌':'Brand','货代':'Forwarder',
  '运输方式':'Transport Mode','目标国家':'Target Country','目标仓库':'Target Warehouse','提货日期':'Pickup Date',
  '出发日期':'Departure Date','预计到港':'Estimated Arrival','到货日期':'Arrival Date','物流状态':'Logistics Status',
  '批次总数量':'Batch Total Quantity','箱数':'Cartons','总体积':'Total Volume','实际运输时效':'Actual Transit Time',
  ' 天':' days','无PL明细':'No PL details','关税':'Import Duty','运费币种':'Freight Currency',
  '国际运费':'International Freight','本地费用':'Local Charges','报关服务费':'Customs Service Fee',
  '派送费':'Delivery Fee','综合运费':'Total Freight','其他费用':'Other Fees',
  'WAC预览已打开，正在后台读取物流批次和PL明细…':'WAC Preview is open. Loading logistics batch and PL details in the background…',
  '当前批次的WAC预览未能打开。尚未提交WAC确认；可以检查上方错误提示后重试.':'The WAC preview for this batch could not be opened. No WAC confirmation was submitted; check the error above and try again.',
  '物流批次详情加载超时，请检查网络后重试。':'Loading logistics batch details timed out. Check your connection and try again.',
  'PL明细加载超时，请检查网络后重试。':'Loading PL details timed out. Check your connection and try again.',
  '物流批次不存在':'Logistics batch not found','未知错误':'Unknown error','。WAC成本预览不受影响。':'. The WAC cost preview is unaffected.',
  'WAC详情正在加载，请稍候。':'Loading WAC details. Please wait.','WAC预览加载超时；尚未提交确认，请稍后重试。':'WAC preview loading timed out. No confirmation was submitted; please try again later.',
  'WAC预览加载失败':'Failed to load WAC preview','WAC预览暂不可用 - ':'WAC Preview Unavailable - ',
  '正在确认…':'Confirming…','抄送人员列表加载超时，请稍后重试。':'Loading the CC recipient list timed out. Please try again later.',
  '飞书群组列表加载超时，不影响 WAC 确认；可稍后重试。':'Loading Feishu groups timed out. WAC confirmation is unaffected; please try again later.',
  'WAC通知记录加载超时，请稍后刷新重试。':'Loading WAC notification history timed out. Refresh and try again later.',
  'WAC已提交，物流批次列表刷新超时；可手动刷新页面查看最新状态。':'WAC was submitted, but refreshing the logistics batch list timed out. Refresh the page to see the latest status.',
  '合并运费信息刷新超时，请稍后刷新页面。':'Refreshing shared freight information timed out. Please refresh the page later.',
  '清关方式':'Customs Clearance','暂不可计算':'Not Ready for WAC',
  '物流/PL明细加载失败：':'Failed to load logistics/PL details: ',
  '标记无需计算 - ':'Mark as No Calculation - ','确定将物流批次':'Mark logistics batch ',
  '标记为无需计算吗？':' as no WAC calculation required?','确定恢复物流批次':'Restore logistics batch ',
  '的WAC待确认任务吗？':' to the pending WAC queue? ',
  '恢复后需要重新填写或导入原库存，并手动确认，不会自动计算。':'After restoring, enter or import the original stock quantities and confirm manually. No calculation will be triggered automatically.',
  '恢复中…':'Restoring…','恢复失败，请刷新后重试':'Restore failed. Refresh and try again.',
  'WAC预览暂不可用 - ':'WAC Preview Unavailable - ',
  '可以在CI列表对应物流批次行点击 CC 补充发送。':'You can send additional CC notifications from the logistics batch row in the CI list.',
  '可以在WAC物流批次列表点击 CC 补充发送。':'You can send additional CC notifications from the WAC logistics batch list.'
};
const idMap = {
  '关税（关联CI）':'Bea Masuk (CI Terkait)','CI关税未分配':'Bea Masuk CI Belum Dialokasikan',
  '合并运费分摊（已计入WAC）':'Alokasi Ongkir Gabungan (Termasuk dalam WAC)',
  '上方费用为物流批次自身录入费用；合并账单按原分摊比例折算为目标本币后，在此单独列示。':'Biaya di atas dicatat langsung pada batch logistik ini. Tagihan gabungan dikonversi ke mata uang lokal tujuan sesuai rasio alokasi awal dan ditampilkan secara terpisah di sini.',
  '本批合并运费分摊合计':'Total Alokasi Ongkir Gabungan untuk Batch Ini','最后实际付款日期':'Tanggal Pembayaran Aktual Terakhir',
  'CI商品成本汇率':'Kurs Biaya Barang CI','合并账单':'Tagihan Gabungan','分摊依据':'Dasar Alokasi',
  '本批分摊金额':'Jumlah Alokasi Batch Ini','实际付款及汇率快照':'Snapshot Pembayaran Aktual dan Kurs',
  '该物流批次尚未进入 WAC 待确认阶段。请检查物流状态是否已到仓，以及 PL 是否存在有效商品数量；满足条件后系统会将状态更新为待确认 WAC。':'Batch logistik ini belum memenuhi syarat untuk konfirmasi WAC. Periksa apakah status logistik sudah tiba di gudang dan PL memiliki kuantitas barang yang valid. Setelah syarat terpenuhi, status akan berubah menjadi menunggu konfirmasi WAC.',
  '不会删除物流批次、CI、PL、付款记录，也不会修改库存数量、当前WAC或WAC历史。':'Batch logistik, CI, PL, dan catatan pembayaran tidak akan dihapus. Jumlah stok, WAC saat ini, dan riwayat WAC juga tidak akan diubah.',
  '恢复后需要重新填写或导入原库存，并手动确认，不会自动计算。':'Setelah dipulihkan, stok awal harus diisi atau diimpor kembali dan dikonfirmasi secara manual. Perhitungan tidak akan berjalan otomatis.',
  '当前批次暂时无法加载WAC计算详情，请检查物流批次、PL明细及WAC阻断原因后重试。':'Detail perhitungan WAC untuk batch ini tidak dapat dimuat. Periksa batch logistik, rincian PL, dan alasan penghambat WAC, lalu coba lagi.',
  '历史批次已人工核算，无需再次计算':'Batch historis telah dihitung secara manual; tidak perlu dihitung ulang',
  '该物流批次已标记为无需计算':'Batch logistik ini telah ditandai tidak perlu dihitung',
  '确定将物流批次':'Tandai batch logistik','标记为无需计算吗？':'sebagai tidak perlu dihitung?',
  '确定恢复物流批次':'Pulihkan batch logistik','的WAC待确认任务吗？恢复后需要重新填写或导入原库存，并手动确认，不会自动计算。':'ke antrean WAC yang menunggu konfirmasi? Setelah dipulihkan, stok awal harus diisi atau diimpor kembali dan dikonfirmasi secara manual. Perhitungan tidak berjalan otomatis.',
  'WAC处理状态':'Status Proses WAC','物流批次详情 / WAC成本详情':'Detail Batch Logistik / Biaya WAC',
  '物流批次详情 / WAC':'Detail Batch Logistik / WAC','物流批次详情':'Detail Batch Logistik',
  '物流费用概览':'Ringkasan Biaya Logistik','PL装箱明细':'Rincian Pengepakan PL',
  'CTN数量':'Jumlah Karton','总数量':'Total Kuantitas','总毛重(KG)':'Berat Kotor Total (kg)',
  '总净重(KG)':'Berat Bersih Total (kg)','总体积(CBM)':'Volume Total (CBM)','清关方式':'Metode Kepabeanan',
  '天':'hari','无需计算':'Tidak Perlu Dihitung','暂不可计算':'Belum Dapat Dihitung',
  'WAC预览':'Pratinjau WAC','处理原因（必填）':'Alasan (wajib diisi)','标记无需计算':'Tandai Tidak Perlu Dihitung',
  '确认标记无需计算':'Konfirmasi','恢复WAC待确认任务':'Pulihkan Antrean Konfirmasi WAC','确认恢复':'Konfirmasi Pemulihan',
  '取消':'Batal','关闭':'Tutup','请填写无需计算的原因':'Silakan isi alasan untuk tidak menghitung WAC',
  '处理中':'Memproses','已标记为无需计算':'Ditandai sebagai tidak perlu dihitung',
  '标记无需计算失败':'Gagal menandai sebagai tidak perlu dihitung','恢复中':'Memulihkan',
  '批次已恢复到WAC待确认列表':'Batch telah dikembalikan ke daftar WAC yang menunggu konfirmasi',
  '恢复失败，请刷新后重试':'Pemulihan gagal. Segarkan halaman lalu coba lagi.',
  '物流批次详情加载失败':'Gagal memuat detail batch logistik',
  '当前版本未加载WAC CC功能，请刷新页面后重试':'Fitur WAC CC tidak tersedia pada versi ini. Segarkan halaman lalu coba lagi.',
  '可以在CI列表对应物流批次行点击 CC 补充发送。':'Anda dapat mengirim CC tambahan dengan mengeklik CC pada baris batch logistik terkait di daftar CI.',
  '物流单号':'No. Batch Logistik','PL单号':'No. PL','关联CI':'CI Terkait','品牌':'Merek','货代':'Forwarder',
  '运输方式':'Metode Transportasi','目标国家':'Negara Tujuan','目标仓库':'Gudang Tujuan','提货日期':'Tanggal Pengambilan',
  '出发日期':'Tanggal Keberangkatan','预计到港':'Estimasi Kedatangan','到货日期':'Tanggal Tiba','物流状态':'Status Logistik',
  '批次总数量':'Total Kuantitas Batch','箱数':'Jumlah Karton','总体积':'Total Volume','实际运输时效':'Durasi Pengiriman Aktual',
  ' 天':' hari','无PL明细':'Tidak ada detail PL','关税':'Bea Masuk','运费币种':'Mata Uang Ongkir',
  '国际运费':'Ongkir Internasional','本地费用':'Biaya Lokal','报关服务费':'Biaya Jasa Kepabeanan',
  '派送费':'Biaya Pengiriman','综合运费':'Total Ongkir','其他费用':'Biaya Lainnya',
  'WAC预览已打开，正在后台读取物流批次和PL明细…':'Pratinjau WAC telah dibuka. Sedang memuat batch logistik dan rincian PL di latar belakang…',
  '当前批次的WAC预览未能打开。尚未提交WAC确认；可以检查上方错误提示后重试。':'Pratinjau WAC untuk batch ini tidak dapat dibuka. Konfirmasi WAC belum dikirim; periksa pesan kesalahan di atas lalu coba lagi.',
  '物流批次详情加载超时，请检查网络后重试。':'Waktu pemuatan detail batch logistik habis. Periksa koneksi internet lalu coba lagi.',
  'PL明细加载超时，请检查网络后重试。':'Waktu pemuatan rincian PL habis. Periksa koneksi internet lalu coba lagi.',
  '物流批次不存在':'Batch logistik tidak ditemukan','未知错误':'Kesalahan tidak diketahui',
  '。WAC成本预览不受影响。':'. Pratinjau biaya WAC tidak terpengaruh.',
  'WAC详情正在加载，请稍候。':'Detail WAC sedang dimuat, harap tunggu.',
  'WAC预览加载超时；尚未提交确认，请稍后重试。':'Waktu pemuatan pratinjau WAC habis; konfirmasi belum dikirim. Silakan coba lagi nanti.',
  'WAC预览加载失败':'Gagal memuat pratinjau WAC','WAC预览暂不可用 - ':'Pratinjau WAC belum tersedia - ',
  '正在确认…':'Sedang mengonfirmasi…',
  '抄送人员列表加载超时，请稍后重试。':'Waktu pemuatan daftar penerima CC habis. Coba lagi nanti.',
  '飞书群组列表加载超时，不影响 WAC 确认；可稍后重试。':'Waktu pemuatan daftar grup Feishu habis. Konfirmasi WAC tidak terpengaruh; coba lagi nanti.',
  'WAC通知记录加载超时，请稍后刷新重试。':'Waktu pemuatan riwayat notifikasi WAC habis. Segarkan halaman dan coba lagi nanti.',
  'WAC已提交，物流批次列表刷新超时；可手动刷新页面查看最新状态。':'WAC telah dikirim, tetapi daftar batch logistik gagal diperbarui tepat waktu. Segarkan halaman secara manual untuk melihat status terbaru.',
  '合并运费信息刷新超时，请稍后刷新页面。':'Waktu pembaruan informasi ongkir gabungan habis. Segarkan halaman lagi nanti.',
  '物流批次详情加载超时，请检查网络后重试。':'Waktu pemuatan detail batch logistik habis. Periksa koneksi internet lalu coba lagi.',
  'PL明细加载超时，请检查网络后重试。':'Waktu pemuatan rincian PL habis. Periksa koneksi internet lalu coba lagi.',
  '物流批次不存在':'Batch logistik tidak ditemukan',
  'WAC预览已打开，正在后台读取物流批次和PL明细…':'Pratinjau WAC telah dibuka. Sedang memuat batch logistik dan rincian PL di latar belakang…',
  '当前批次的WAC预览未能打开。尚未提交WAC确认；可以检查上方错误提示后重试。':'Pratinjau WAC untuk batch ini tidak dapat dibuka. Konfirmasi WAC belum dikirim; periksa pesan kesalahan di atas lalu coba lagi.',
  '确定将物流批次':'Tandai batch logistik','标记为无需计算吗？':'sebagai tidak perlu dihitung?',
  '处理原因（必填）':'Alasan (wajib diisi)',
  '历史批次已人工核算，无需再次计算':'Batch historis telah dihitung secara manual; tidak perlu dihitung ulang',
  '不会删除物流批次、CI、PL、付款记录，也不会修改库存数量、当前WAC或WAC历史。':'Batch logistik, CI, PL, dan catatan pembayaran tidak akan dihapus. Jumlah stok, WAC saat ini, dan riwayat WAC juga tidak akan diubah.',
  '标记无需计算 - ':'Tandai Tidak Perlu Dihitung - ',
  '确认标记无需计算':'Konfirmasi',
  '处理中…':'Memproses…',
  '请填写无需计算的原因':'Silakan isi alasan untuk tidak menghitung WAC',
  '已标记为无需计算':'Ditandai sebagai tidak perlu dihitung',
  '标记无需计算失败':'Gagal menandai sebagai tidak perlu dihitung',
  '确定恢复物流批次':'Pulihkan batch logistik',
  '的WAC待确认任务吗？恢复后需要重新填写或导入原库存，并手动确认，不会自动计算。':'ke antrean WAC yang menunggu konfirmasi? Setelah dipulihkan, stok awal harus diisi atau diimpor kembali dan dikonfirmasi secara manual. Perhitungan tidak berjalan otomatis.',
  '恢复WAC待确认任务':'Pulihkan Antrean Konfirmasi WAC','确认恢复':'Konfirmasi Pemulihan',
  '恢复中…':'Memulihkan…','批次已恢复到WAC待确认列表':'Batch telah dikembalikan ke daftar WAC yang menunggu konfirmasi',
  '恢复失败，请刷新后重试':'Pemulihan gagal. Segarkan halaman lalu coba lagi.',
  '物流批次详情加载失败':'Gagal memuat detail batch logistik',
  '当前版本未加载WAC CC功能，请刷新页面后重试':'Fitur WAC CC tidak tersedia pada versi ini. Segarkan halaman lalu coba lagi.',
  '可以在CI列表对应物流批次行点击 CC 补充发送。':'Anda dapat mengirim CC tambahan dengan mengeklik CC pada baris batch logistik terkait di daftar CI.',
  '暂不可计算':'Belum Dapat Dihitung','物流/PL明细加载失败：':'Gagal memuat detail logistik/PL: ',
  '标记无需计算 - ':'Tandai Tidak Perlu Dihitung - ','确定将物流批次':'Tandai batch logistik ',
  '标记为无需计算吗？':' sebagai tidak perlu dihitung?','确定恢复物流批次':'Pulihkan batch logistik ',
  '的WAC待确认任务吗？':' ke antrean WAC yang menunggu konfirmasi? ',
  '恢复后需要重新填写或导入原库存，并手动确认，不会自动计算。':'Setelah dipulihkan, masukkan atau impor stok awal dan lakukan konfirmasi secara manual. Tidak ada perhitungan otomatis.',
  '恢复中…':'Memulihkan…','恢复失败，请刷新后重试':'Pemulihan gagal. Segarkan halaman lalu coba lagi.',
  'WAC预览暂不可用 - ':'Pratinjau WAC Belum Tersedia - ',
  '可以在WAC物流批次列表点击 CC 补充发送。':'Anda dapat mengirim CC tambahan dari daftar batch logistik WAC.'
};

function once(src, from, to, label) {
  const count = src.split(from).length - 1;
  if (count === 0 && src.includes(to)) return src;
  if (count !== 1) throw new Error('[CI-PL-ID-VISIBLE] ' + label + ' anchor mismatch: ' + count);
  return src.replace(from, to);
}
function patchApp(src) {
  if (src.includes(APP_MARKER)) return src;
  src = once(src,
    "if(!operationalData.length&&!historicalData.length)return '<div class=\"empty-state\"><div class=\"empty-icon\">🚚</div>暂无 CI 记录</div>';",
    "if(!operationalData.length&&!historicalData.length)return '<div class=\"empty-state\"><div class=\"empty-icon\">🚚</div>'+t('ci.empty_records','暂无 CI 记录')+'</div>';",
    'CI/PL empty state');
  src = once(src, "toggle.title='展开历史付款明细';", "toggle.title=t('ci.expand_historical_payment_detail','展开历史付款明细');", 'historical payment detail tooltip');
  return src.replace('async function renderCI(){', APP_MARKER + '\nasync function renderCI(){');
}
function patchWac(src) {
  if (src.includes(WAC_MARKER)) return src;
  const anchor = '  var CI_WAC_EN_TERMS = Object.entries(CI_WAC_EN).sort(function(a,b){return b[0].length-a[0].length;});';
  const replacement = '  var CI_WAC_EN_EXTRA = ' + JSON.stringify(enExtra) + ';\n' +
    '  var CI_WAC_ID = ' + JSON.stringify(idMap) + ';\n' +
    '  var CI_WAC_EN_TERMS = Object.entries(Object.assign({}, CI_WAC_EN, CI_WAC_EN_EXTRA)).sort(function(a,b){return b[0].length-a[0].length;});\n' +
    '  var CI_WAC_ID_TERMS = Object.entries(CI_WAC_ID).sort(function(a,b){return b[0].length-a[0].length;});';
  src = once(src, anchor, replacement, 'WAC locale dictionaries');
  src = once(src,
    "    if(typeof global.getLang!=='function'||global.getLang()!=='en')return;",
    "    var lang=typeof global.getLang==='function'?global.getLang():'zh';\n    if(lang!=='en'&&lang!=='id')return;\n    var terms=lang==='id'?CI_WAC_ID_TERMS:CI_WAC_EN_TERMS;",
    'WAC modal locale selector');
  src = once(src, 'var parent=node.parentElement;\n      if(parent&&/^(INPUT|TEXTAREA|SCRIPT|STYLE)$/.test(parent.tagName))continue;',
    'var parent=node.parentElement;\n      if(parent&&/^(INPUT|SCRIPT|STYLE)$/.test(parent.tagName))continue;',
    'WAC static textarea localization');
  src = once(src, 'for(var i=0;i<CI_WAC_EN_TERMS.length;i++){\n        var phrase=CI_WAC_EN_TERMS[i];',
    'for(var i=0;i<terms.length;i++){\n        var phrase=terms[i];',
    'WAC locale term selection');
  const toastPairs = [
    ["new Error('物流批次不存在')", "new Error(tr('ci.wac.batch_not_found','物流批次不存在'))"],
    ["global.showToast(error && error.message || 'WAC预览加载失败', 'danger')", "global.showToast(error && error.message || tr('ci.wac.preview_failed','WAC预览加载失败'), 'danger')"],
    ["global.showToast('请填写无需计算的原因', 'warning')", "global.showToast(tr('ci.wac.reason_required','请填写无需计算的原因'), 'warning')"],
    ["global.showToast('已标记为无需计算', 'success')", "global.showToast(tr('ci.wac.excluded','已标记为无需计算'), 'success')"],
    ["global.showToast(error && error.message || '标记无需计算失败', 'danger')", "global.showToast(error && error.message || tr('ci.wac.exclude_failed','标记无需计算失败'), 'danger')"],
    ["global.showToast('批次已恢复到WAC待确认列表', 'success')", "global.showToast(tr('ci.wac.restored','批次已恢复到WAC待确认列表'), 'success')"],
    ["global.showToast(error && error.message || '恢复失败，请刷新后重试', 'danger')", "global.showToast(error && error.message || tr('ci.wac.restore_failed','恢复失败，请刷新后重试'), 'danger')"],
    ["global.showToast('当前版本未加载WAC CC功能，请刷新页面后重试', 'warning')", "global.showToast(tr('ci.wac.cc_unavailable','当前版本未加载WAC CC功能，请刷新页面后重试'), 'warning')"]
  ];
  for (const pair of toastPairs) src = once(src, pair[0], pair[1], 'WAC toast ' + pair[0].slice(0, 34));
  return src.replace('(function (global) {', '(function (global) {\n  ' + WAC_MARKER);
}
function patchI18n(src) {
  if (src.includes(I18N_MARKER)) return src;
  const additions = [
    '  ' + I18N_MARKER,
    '  I18N.dict.zh["ci.empty_records"]="暂无 CI 记录"; I18N.dict.en["ci.empty_records"]="No CI records"; I18N.dict.id["ci.empty_records"]="Tidak ada catatan CI";',
    '  I18N.dict.zh["ci.expand_historical_payment_detail"]="展开历史付款明细"; I18N.dict.en["ci.expand_historical_payment_detail"]="Expand historical payment details"; I18N.dict.id["ci.expand_historical_payment_detail"]="Perluas rincian pembayaran historis";',
    '  I18N.dict.zh["ci.wac.batch_not_found"]="物流批次不存在"; I18N.dict.en["ci.wac.batch_not_found"]="Logistics batch not found"; I18N.dict.id["ci.wac.batch_not_found"]="Batch logistik tidak ditemukan";',
    '  I18N.dict.zh["ci.wac.preview_failed"]="WAC预览加载失败"; I18N.dict.en["ci.wac.preview_failed"]="Failed to load WAC preview"; I18N.dict.id["ci.wac.preview_failed"]="Gagal memuat pratinjau WAC";',
    '  I18N.dict.zh["ci.wac.reason_required"]="请填写无需计算的原因"; I18N.dict.en["ci.wac.reason_required"]="Enter a reason for skipping WAC"; I18N.dict.id["ci.wac.reason_required"]="Silakan isi alasan untuk tidak menghitung WAC";',
    '  I18N.dict.zh["ci.wac.excluded"]="已标记为无需计算"; I18N.dict.en["ci.wac.excluded"]="Marked as no calculation required"; I18N.dict.id["ci.wac.excluded"]="Ditandai sebagai tidak perlu dihitung";',
    '  I18N.dict.zh["ci.wac.exclude_failed"]="标记无需计算失败"; I18N.dict.en["ci.wac.exclude_failed"]="Failed to mark WAC as not required"; I18N.dict.id["ci.wac.exclude_failed"]="Gagal menandai sebagai tidak perlu dihitung";',
    '  I18N.dict.zh["ci.wac.restored"]="批次已恢复到WAC待确认列表"; I18N.dict.en["ci.wac.restored"]="Batch restored to pending WAC confirmation"; I18N.dict.id["ci.wac.restored"]="Batch telah dikembalikan ke daftar WAC yang menunggu konfirmasi";',
    '  I18N.dict.zh["ci.wac.restore_failed"]="恢复失败，请刷新后重试"; I18N.dict.en["ci.wac.restore_failed"]="Restore failed. Refresh and retry"; I18N.dict.id["ci.wac.restore_failed"]="Pemulihan gagal. Segarkan halaman lalu coba lagi.";',
    '  I18N.dict.zh["ci.wac.cc_unavailable"]="当前版本未加载WAC CC功能，请刷新页面后重试"; I18N.dict.en["ci.wac.cc_unavailable"]="WAC CC is unavailable in this version. Refresh and retry"; I18N.dict.id["ci.wac.cc_unavailable"]="Fitur WAC CC tidak tersedia pada versi ini. Segarkan halaman lalu coba lagi.";',
  ].join('\n');
  const anchor = '})();';
  if (src.split(anchor).length !== 2) throw new Error('[CI-PL-ID-VISIBLE] i18n closing anchor mismatch');
  return src.replace(anchor, additions + '\n' + anchor);
}
function apply() {
  const app=fs.readFileSync(APP,'utf8'), wac=fs.readFileSync(WAC,'utf8'), i18n=fs.readFileSync(I18N,'utf8');
  const nextApp=patchApp(app), nextWac=patchWac(wac), nextI18n=patchI18n(i18n);
  if(nextApp!==app)fs.writeFileSync(APP,nextApp,'utf8');
  if(nextWac!==wac)fs.writeFileSync(WAC,nextWac,'utf8');
  if(nextI18n!==i18n)fs.writeFileSync(I18N,nextI18n,'utf8');
  const pkg=JSON.parse(fs.readFileSync(PKG,'utf8'));
  let postinstall=pkg.scripts.postinstall;
  const scriptStep='node scripts/ci-pl-indonesian-visible-hotfix.cjs';
  const testStep='node test/ci-pl-indonesian-visible-hotfix.test.cjs';
  if(!postinstall.includes(scriptStep)){
    const anchor='node scripts/ci-pl-locale-extra-hotfix.cjs &&';
    if(!postinstall.includes(anchor))throw new Error('[CI-PL-ID-VISIBLE] postinstall script anchor mismatch');
    postinstall=postinstall.replace(anchor,anchor+' '+scriptStep+' &&');
  }
  if(!postinstall.includes(testStep)){
    if(!postinstall.includes(scriptStep+' &&'))throw new Error('[CI-PL-ID-VISIBLE] postinstall test anchor mismatch');
    postinstall=postinstall.replace(scriptStep+' &&',scriptStep+' && '+testStep+' &&');
  }
  if(postinstall!==pkg.scripts.postinstall){
    pkg.scripts.postinstall=postinstall;
    fs.writeFileSync(PKG,JSON.stringify(pkg,null,2)+'\n');
  }
  console.log('[CI-PL-ID-VISIBLE] Indonesian CI/PL hardcoded UI localized');
}
if(require.main===module)apply();
module.exports={APP_MARKER,I18N_MARKER,WAC_MARKER,patchApp,patchWac,patchI18n,idMap,enExtra};

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]