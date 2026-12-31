(function (global) {
  // CI-PL-INDONESIAN-WAC-LOCALE-V1
  'use strict';

  if (!global || typeof document === 'undefined' || global.__ciWacIntegrationInstalled) return;
  global.__ciWacIntegrationInstalled = true;

  function esc(value) {
    return typeof global.esc === 'function'
      ? global.esc(value)
      : String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
          .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function tr(key, fallback) {
    return typeof global.t === 'function' ? global.t(key, fallback) : fallback;
  }
  // Only translate fixed module UI phrases; never rewrite SKU, batch, price, or note values.
  var CI_WAC_EN = {"关税（关联CI）":"Import Duty (Linked CI)","CI关税未分配":"Unallocated CI Import Duty","合并运费分摊（已计入WAC）":"Shared Freight Allocation (Included in WAC)","上方费用为物流批次自身录入费用；合并账单按原分摊比例折算为目标本币后，在此单独列示。":"The costs above are entered directly on this logistics batch. Shared bills are converted to the target local currency using their original allocation ratios and shown separately here.","本批合并运费分摊合计":"Total Shared Freight Allocated to This Batch","最后实际付款日期":"Last Actual Payment Date","CI商品成本汇率":"CI Goods Cost FX Rate","合并账单":"Shared Freight Bill","分摊依据":"Allocation Basis","本批分摊金额":"Amount Allocated to This Batch","实际付款及汇率快照":"Actual Payments and FX Snapshots","该物流批次尚未进入 WAC 待确认阶段。请检查物流状态是否已到仓，以及 PL 是否存在有效商品数量；满足条件后系统会将状态更新为待确认 WAC。":"This batch is not eligible for WAC confirmation yet. Verify warehouse arrival and positive PL quantities; it will then become pending WAC confirmation.","不会删除物流批次、CI、PL、付款记录，也不会修改库存数量、当前WAC或WAC历史。":"This does not delete logistics, CI, PL, or payment records, and does not change inventory quantities, current WAC, or WAC history.","恢复后需要重新填写或导入原库存，并手动确认，不会自动计算。":"After restoring, enter or import original stock quantities and confirm manually. No calculation is triggered automatically.","当前批次暂时无法加载WAC计算详情，请检查物流批次、PL明细及WAC阻断原因后重试。":"WAC calculation details cannot be loaded. Check the batch, PL items, and any WAC blockers before retrying.","历史批次已人工核算，无需再次计算":"Historical batch calculated manually; no further WAC calculation is required","该物流批次已标记为无需计算":"This logistics batch was marked as no calculation required","确定将物流批次":"Mark logistics batch","标记为无需计算吗？":"as no WAC calculation required?","确定恢复物流批次":"Restore logistics batch","的WAC待确认任务吗？":"to the pending WAC queue?","WAC处理状态":"WAC Processing Status","物流批次详情 / WAC成本详情":"Logistics Batch / WAC Cost Details","物流批次详情 / WAC":"Logistics Batch / WAC","物流批次详情":"Logistics Batch Details","物流费用概览":"Logistics Cost Overview","PL装箱明细":"PL Packing Details","CTN数量":"Cartons","总数量":"Total Quantity","总毛重(KG)":"Gross Weight (kg)","总净重(KG)":"Net Weight (kg)","总体积(CBM)":"Total Volume (CBM)","清关方式":"Customs Clearance","天":"days","无需计算":"No Calculation Required","暂不可计算":"Not Ready for WAC","WAC预览":"WAC Preview","处理原因（必填）":"Reason (required)","标记无需计算":"Mark as No Calculation","确认标记无需计算":"Confirm No Calculation","恢复WAC待确认任务":"Restore WAC Pending","确认恢复":"Confirm Restore","取消":"Cancel","关闭":"Close","请填写无需计算的原因":"Enter a reason for skipping WAC","处理中":"Processing","已标记为无需计算":"Marked as no calculation required","标记无需计算失败":"Failed to mark WAC as not required","恢复中":"Restoring","批次已恢复到WAC待确认列表":"Batch restored to pending WAC confirmation","恢复失败，请刷新后重试":"Restore failed. Refresh and retry","物流批次详情加载失败":"Failed to load logistics batch details","当前版本未加载WAC CC功能，请刷新页面后重试":"WAC CC is unavailable in this version. Refresh and retry","可以在CI列表对应物流批次行点击 CC 补充发送。":"You can send additional CC notifications from the logistics batch row in the CI list."};
  var CI_WAC_EN_EXTRA = {"物流单号":"Logistics Batch No.","PL单号":"PL No.","关联CI":"Related CI","品牌":"Brand","货代":"Forwarder","运输方式":"Transport Mode","目标国家":"Target Country","目标仓库":"Target Warehouse","提货日期":"Pickup Date","出发日期":"Departure Date","预计到港":"Estimated Arrival","到货日期":"Arrival Date","物流状态":"Logistics Status","批次总数量":"Batch Total Quantity","箱数":"Cartons","总体积":"Total Volume","实际运输时效":"Actual Transit Time"," 天":" days","无PL明细":"No PL details","关税":"Import Duty","运费币种":"Freight Currency","国际运费":"International Freight","本地费用":"Local Charges","报关服务费":"Customs Service Fee","派送费":"Delivery Fee","综合运费":"Total Freight","其他费用":"Other Fees","WAC预览已打开，正在后台读取物流批次和PL明细…":"WAC Preview is open. Loading logistics batch and PL details in the background…","当前批次的WAC预览未能打开。尚未提交WAC确认；可以检查上方错误提示后重试.":"The WAC preview for this batch could not be opened. No WAC confirmation was submitted; check the error above and try again.","物流批次详情加载超时，请检查网络后重试。":"Loading logistics batch details timed out. Check your connection and try again.","PL明细加载超时，请检查网络后重试。":"Loading PL details timed out. Check your connection and try again.","物流批次不存在":"Logistics batch not found","未知错误":"Unknown error","。WAC成本预览不受影响。":". The WAC cost preview is unaffected.","WAC详情正在加载，请稍候。":"Loading WAC details. Please wait.","WAC预览加载超时；尚未提交确认，请稍后重试。":"WAC preview loading timed out. No confirmation was submitted; please try again later.","WAC预览加载失败":"Failed to load WAC preview","WAC预览暂不可用 - ":"WAC Preview Unavailable - ","正在确认…":"Confirming…","抄送人员列表加载超时，请稍后重试。":"Loading the CC recipient list timed out. Please try again later.","飞书群组列表加载超时，不影响 WAC 确认；可稍后重试。":"Loading Feishu groups timed out. WAC confirmation is unaffected; please try again later.","WAC通知记录加载超时，请稍后刷新重试。":"Loading WAC notification history timed out. Refresh and try again later.","WAC已提交，物流批次列表刷新超时；可手动刷新页面查看最新状态。":"WAC was submitted, but refreshing the logistics batch list timed out. Refresh the page to see the latest status.","合并运费信息刷新超时，请稍后刷新页面。":"Refreshing shared freight information timed out. Please refresh the page later.","清关方式":"Customs Clearance","暂不可计算":"Not Ready for WAC","物流/PL明细加载失败：":"Failed to load logistics/PL details: ","标记无需计算 - ":"Mark as No Calculation - ","确定将物流批次":"Mark logistics batch ","标记为无需计算吗？":" as no WAC calculation required?","确定恢复物流批次":"Restore logistics batch ","的WAC待确认任务吗？":" to the pending WAC queue? ","恢复后需要重新填写或导入原库存，并手动确认，不会自动计算。":"After restoring, enter or import the original stock quantities and confirm manually. No calculation will be triggered automatically.","恢复中…":"Restoring…","恢复失败，请刷新后重试":"Restore failed. Refresh and try again.","可以在CI列表对应物流批次行点击 CC 补充发送。":"You can send additional CC notifications from the logistics batch row in the CI list.","可以在WAC物流批次列表点击 CC 补充发送。":"You can send additional CC notifications from the WAC logistics batch list."};
  var CI_WAC_ID = {"关税（关联CI）":"Bea Masuk (CI Terkait)","CI关税未分配":"Bea Masuk CI Belum Dialokasikan","合并运费分摊（已计入WAC）":"Alokasi Ongkir Gabungan (Termasuk dalam WAC)","上方费用为物流批次自身录入费用；合并账单按原分摊比例折算为目标本币后，在此单独列示。":"Biaya di atas dicatat langsung pada batch logistik ini. Tagihan gabungan dikonversi ke mata uang lokal tujuan sesuai rasio alokasi awal dan ditampilkan secara terpisah di sini.","本批合并运费分摊合计":"Total Alokasi Ongkir Gabungan untuk Batch Ini","最后实际付款日期":"Tanggal Pembayaran Aktual Terakhir","CI商品成本汇率":"Kurs Biaya Barang CI","合并账单":"Tagihan Gabungan","分摊依据":"Dasar Alokasi","本批分摊金额":"Jumlah Alokasi Batch Ini","实际付款及汇率快照":"Snapshot Pembayaran Aktual dan Kurs","该物流批次尚未进入 WAC 待确认阶段。请检查物流状态是否已到仓，以及 PL 是否存在有效商品数量；满足条件后系统会将状态更新为待确认 WAC。":"Batch logistik ini belum memenuhi syarat untuk konfirmasi WAC. Periksa apakah status logistik sudah tiba di gudang dan PL memiliki kuantitas barang yang valid. Setelah syarat terpenuhi, status akan berubah menjadi menunggu konfirmasi WAC.","不会删除物流批次、CI、PL、付款记录，也不会修改库存数量、当前WAC或WAC历史。":"Batch logistik, CI, PL, dan catatan pembayaran tidak akan dihapus. Jumlah stok, WAC saat ini, dan riwayat WAC juga tidak akan diubah.","恢复后需要重新填写或导入原库存，并手动确认，不会自动计算。":"Setelah dipulihkan, masukkan atau impor stok awal dan lakukan konfirmasi secara manual. Tidak ada perhitungan otomatis.","当前批次暂时无法加载WAC计算详情，请检查物流批次、PL明细及WAC阻断原因后重试。":"Detail perhitungan WAC untuk batch ini tidak dapat dimuat. Periksa batch logistik, rincian PL, dan alasan penghambat WAC, lalu coba lagi.","历史批次已人工核算，无需再次计算":"Batch historis telah dihitung secara manual; tidak perlu dihitung ulang","该物流批次已标记为无需计算":"Batch logistik ini telah ditandai tidak perlu dihitung","确定将物流批次":"Tandai batch logistik ","标记为无需计算吗？":" sebagai tidak perlu dihitung?","确定恢复物流批次":"Pulihkan batch logistik ","的WAC待确认任务吗？恢复后需要重新填写或导入原库存，并手动确认，不会自动计算。":"ke antrean WAC yang menunggu konfirmasi? Setelah dipulihkan, stok awal harus diisi atau diimpor kembali dan dikonfirmasi secara manual. Perhitungan tidak berjalan otomatis.","WAC处理状态":"Status Proses WAC","物流批次详情 / WAC成本详情":"Detail Batch Logistik / Biaya WAC","物流批次详情 / WAC":"Detail Batch Logistik / WAC","物流批次详情":"Detail Batch Logistik","物流费用概览":"Ringkasan Biaya Logistik","PL装箱明细":"Rincian Pengepakan PL","CTN数量":"Jumlah Karton","总数量":"Total Kuantitas","总毛重(KG)":"Berat Kotor Total (kg)","总净重(KG)":"Berat Bersih Total (kg)","总体积(CBM)":"Volume Total (CBM)","清关方式":"Metode Kepabeanan","天":"hari","无需计算":"Tidak Perlu Dihitung","暂不可计算":"Belum Dapat Dihitung","WAC预览":"Pratinjau WAC","处理原因（必填）":"Alasan (wajib diisi)","标记无需计算":"Tandai Tidak Perlu Dihitung","确认标记无需计算":"Konfirmasi","恢复WAC待确认任务":"Pulihkan Antrean Konfirmasi WAC","确认恢复":"Konfirmasi Pemulihan","取消":"Batal","关闭":"Tutup","请填写无需计算的原因":"Silakan isi alasan untuk tidak menghitung WAC","处理中":"Memproses","已标记为无需计算":"Ditandai sebagai tidak perlu dihitung","标记无需计算失败":"Gagal menandai sebagai tidak perlu dihitung","恢复中":"Memulihkan","批次已恢复到WAC待确认列表":"Batch telah dikembalikan ke daftar WAC yang menunggu konfirmasi","恢复失败，请刷新后重试":"Pemulihan gagal. Segarkan halaman lalu coba lagi.","物流批次详情加载失败":"Gagal memuat detail batch logistik","当前版本未加载WAC CC功能，请刷新页面后重试":"Fitur WAC CC tidak tersedia pada versi ini. Segarkan halaman lalu coba lagi.","可以在CI列表对应物流批次行点击 CC 补充发送。":"Anda dapat mengirim CC tambahan dengan mengeklik CC pada baris batch logistik terkait di daftar CI.","物流单号":"No. Batch Logistik","PL单号":"No. PL","关联CI":"CI Terkait","品牌":"Merek","货代":"Forwarder","运输方式":"Metode Transportasi","目标国家":"Negara Tujuan","目标仓库":"Gudang Tujuan","提货日期":"Tanggal Pengambilan","出发日期":"Tanggal Keberangkatan","预计到港":"Estimasi Kedatangan","到货日期":"Tanggal Tiba","物流状态":"Status Logistik","批次总数量":"Total Kuantitas Batch","箱数":"Jumlah Karton","总体积":"Total Volume","实际运输时效":"Durasi Pengiriman Aktual"," 天":" hari","无PL明细":"Tidak ada detail PL","关税":"Bea Masuk","运费币种":"Mata Uang Ongkir","国际运费":"Ongkir Internasional","本地费用":"Biaya Lokal","报关服务费":"Biaya Jasa Kepabeanan","派送费":"Biaya Pengiriman","综合运费":"Total Ongkir","其他费用":"Biaya Lainnya","WAC预览已打开，正在后台读取物流批次和PL明细…":"Pratinjau WAC telah dibuka. Sedang memuat batch logistik dan rincian PL di latar belakang…","当前批次的WAC预览未能打开。尚未提交WAC确认；可以检查上方错误提示后重试。":"Pratinjau WAC untuk batch ini tidak dapat dibuka. Konfirmasi WAC belum dikirim; periksa pesan kesalahan di atas lalu coba lagi.","物流批次详情加载超时，请检查网络后重试。":"Waktu pemuatan detail batch logistik habis. Periksa koneksi internet lalu coba lagi.","PL明细加载超时，请检查网络后重试。":"Waktu pemuatan rincian PL habis. Periksa koneksi internet lalu coba lagi.","物流批次不存在":"Batch logistik tidak ditemukan","未知错误":"Kesalahan tidak diketahui","。WAC成本预览不受影响。":". Pratinjau biaya WAC tidak terpengaruh.","WAC详情正在加载，请稍候。":"Detail WAC sedang dimuat, harap tunggu.","WAC预览加载超时；尚未提交确认，请稍后重试。":"Waktu pemuatan pratinjau WAC habis; konfirmasi belum dikirim. Silakan coba lagi nanti.","WAC预览加载失败":"Gagal memuat pratinjau WAC","WAC预览暂不可用 - ":"Pratinjau WAC Belum Tersedia - ","正在确认…":"Sedang mengonfirmasi…","抄送人员列表加载超时，请稍后重试。":"Waktu pemuatan daftar penerima CC habis. Coba lagi nanti.","飞书群组列表加载超时，不影响 WAC 确认；可稍后重试。":"Waktu pemuatan daftar grup Feishu habis. Konfirmasi WAC tidak terpengaruh; coba lagi nanti.","WAC通知记录加载超时，请稍后刷新重试。":"Waktu pemuatan riwayat notifikasi WAC habis. Segarkan halaman dan coba lagi nanti.","WAC已提交，物流批次列表刷新超时；可手动刷新页面查看最新状态。":"WAC telah dikirim, tetapi daftar batch logistik gagal diperbarui tepat waktu. Segarkan halaman secara manual untuk melihat status terbaru.","合并运费信息刷新超时，请稍后刷新页面。":"Waktu pembaruan informasi ongkir gabungan habis. Segarkan halaman lagi nanti.","标记无需计算 - ":"Tandai Tidak Perlu Dihitung - ","处理中…":"Memproses…","恢复中…":"Memulihkan…","物流/PL明细加载失败：":"Gagal memuat detail logistik/PL: ","的WAC待确认任务吗？":" ke antrean WAC yang menunggu konfirmasi? ","可以在WAC物流批次列表点击 CC 补充发送。":"Anda dapat mengirim CC tambahan dari daftar batch logistik WAC."};
  var CI_WAC_EN_TERMS = Object.entries(Object.assign({}, CI_WAC_EN, CI_WAC_EN_EXTRA)).sort(function(a,b){return b[0].length-a[0].length;});
  var CI_WAC_ID_TERMS = Object.entries(CI_WAC_ID).sort(function(a,b){return b[0].length-a[0].length;});
  function localizeCiWacModal() {
    var lang=typeof global.getLang==='function'?global.getLang():'zh';
    if(lang!=='en'&&lang!=='id')return;
    var terms=lang==='id'?CI_WAC_ID_TERMS:CI_WAC_EN_TERMS;
    var dialog=document.getElementById('modal-content')||document.querySelector('#modal-overlay .modal');
    if(!dialog||!document.createTreeWalker)return;
    var walker=document.createTreeWalker(dialog,4);
    var node;
    while((node=walker.nextNode())){
      var parent=node.parentElement;
      if(parent&&/^(INPUT|SCRIPT|STYLE)$/.test(parent.tagName))continue;
      var value=node.nodeValue||'';
      if(!/[\u3400-\u9fff]/.test(value))continue;
      var next=value;
      for(var i=0;i<terms.length;i++){
        var phrase=terms[i];
        if(next.indexOf(phrase[0])!==-1)next=next.split(phrase[0]).join(phrase[1]);
      }
      if(next!==value)node.nodeValue=next;
    }
  }
  function openLocalizedCiWacModal() {
    global.openModal.apply(global,arguments);
    wireReview();
    localizeCiWacModal();
  }

  function date(value) {
    return value ? (typeof global.fmtDate === 'function' ? global.fmtDate(value) : value) : '—';
  }
  function money(value, currency) {
    return typeof global.fmtMoney === 'function'
      ? global.fmtMoney(value, currency)
      : ((currency ? currency + ' ' : '') + Number(value || 0).toFixed(2));
  }
  function field(label, value) {
    return '<div class="detail-item"><span class="detail-label">' + esc(label) +
      '</span><span class="detail-value">' + esc(value == null || value === '' ? '—' : value) + '</span></div>';
  }
  function country(value) {
    return typeof global.countryLabel === 'function' ? global.countryLabel(value) : (value || '—');
  }
  function logisticsStatus(value) {
    return typeof global.logisticsStatusLabelByKey === 'function'
      ? global.logisticsStatusLabelByKey(value)
      : (value || '—');
  }

  function renderLogisticsDetail(log, plData, wacMeta) {
    var mode = tr('logistics.mode.' + (log.transport_mode || ''), log.transport_mode || '—');
    var clearance = log.clearance_type === 'formal'
      ? tr('ci.clearance.formal', '正清')
      : log.clearance_type === 'non_formal'
        ? tr('ci.clearance.non_formal', '非正清')
        : tr('ci.clearance.unset', '未设置');
    var fields = [
      field(tr('logistics.detail.batch_no', '物流单号'), log.batch_no),
      field(tr('logistics.detail.pl_no', 'PL单号'), log.pl_no),
      field(tr('logistics.detail.related_ci', '关联CI'), log.related_ci_no),
      field(tr('logistics.detail.brand', '品牌'), log.brand),
      field(tr('logistics.detail.forwarder', '货代'), log.forwarder_name),
      field(tr('logistics.detail.transport_mode', '运输方式'), mode),
      field(tr('logistics.detail.target_country', '目标国家'), country(log.target_country)),
      field(tr('logistics.detail.target_warehouse', '目标仓库'), log.target_warehouse),
      field('清关方式', clearance),
      field(tr('logistics.detail.pickup_date', '提货日期'), date(log.pickup_date)),
      field(tr('logistics.detail.depart_date', '出发日期'), date(log.depart_date)),
      field(tr('logistics.detail.eta', '预计到港'), date(log.eta_date)),
      field(tr('logistics.detail.arrival_date', '到货日期'), date(log.actual_arrival_date)),
      field(tr('logistics.detail.logistics_status', '物流状态'), logisticsStatus(log.logistics_display_status)),
      field(tr('logistics.detail.batch_total_quantity', '批次总数量'), log.batch_total_quantity == null ? '—' : Number(log.batch_total_quantity).toLocaleString() + ' PCS'),
      field(tr('logistics.detail.cartons', '箱数'), log.total_cartons == null ? '—' : log.total_cartons),
      field(tr('logistics.detail.total_cbm', '总体积'), Number(log.total_cbm || 0).toFixed(3) + ' CBM'),
      field(tr('logistics.detail.actual_transit_days', '实际运输时效'), log.actual_transit_days == null ? '—' : log.actual_transit_days + ' 天')
    ].join('');

    var items = plData && Array.isArray(plData.items) ? plData.items : [];
    var dutyAmount = log.wac_display_customs_duty == null
      ? log.customs_duty : log.wac_display_customs_duty;
    var dutyCurrency = log.wac_display_customs_duty_currency || log.freight_currency;
    var dutyLabel = log.wac_customs_duty_source === 'ci_single_batch'
      ? tr('logistics.detail.customs_duty_ci_source', '关税（关联CI）')
      : tr('logistics.detail.customs_duty', '关税');
    var feeFields = [
      ['freight','国际运费',log.international_freight],
      ['local_charges','本地费用',log.local_charges],
      ['customs_service_fee','报关服务费',log.customs_service_fee],
      ['delivery_fee','派送费',log.delivery_fee],
      ['other_fees','其他费用',log.other_fees]
    ].filter(x=>Number(x[2])).map(x=>field(tr('logistics.detail.'+x[0],x[1]),money(x[2],log.freight_currency))).join('');
    if(Number(dutyAmount))feeFields+=field(dutyLabel,money(dutyAmount,dutyCurrency));
    if (Number(log.wac_unallocated_ci_customs_duty) > 0) {
      feeFields += field(
        tr('logistics.detail.ci_duty_unallocated', 'CI关税未分配'),
        money(log.wac_unallocated_ci_customs_duty, log.wac_unallocated_ci_customs_duty_currency || log.freight_currency)
      );
    }

    var sharedFees = wacMeta && Array.isArray(wacMeta.shared_freight_breakdown)
      ? wacMeta.shared_freight_breakdown : [];
    var sharedFreightSection = '';
    if (sharedFees.length && !log.wac_review?.fees) {
      var localCurrency = wacMeta.local_currency || '';
      var sharedTotal = sharedFees.reduce(function (sum, fee) {
        return sum + (Number(fee.freight_cost_local) || 0);
      }, 0);
      var fxRate = Number(wacMeta.product_fx_rate) || 0;
      var fxLabel = fxRate > 0
        ? '1 ' + (wacMeta.ci_currency || '') + ' = ' + fxRate.toFixed(2) + ' ' + localCurrency
        : '—';
      var sharedRows = sharedFees.map(function (fee) {
        var basis = String(fee.basis || '').toUpperCase() + ' ' +
          (Number(fee.basis_value) || 0).toFixed(3);
        var events = Array.isArray(fee.payment_events) ? fee.payment_events : [];
        var paymentHtml = events.length
          ? events.map(function (event) {
              var originalAmount = Number(event.amount || 0).toLocaleString(undefined, {
                minimumFractionDigits: 2, maximumFractionDigits: 2
              });
              var localAmount = Number(event.local_amount || 0).toLocaleString(undefined, {
                minimumFractionDigits: 2, maximumFractionDigits: 2
              });
              var rate = Number(event.local_rate) || 0;
              var rateText = rate > 0
                ? '1 ' + esc(event.original_currency || '') + ' = ' + rate.toFixed(2) + ' ' + esc(event.local_currency || '')
                : '—';
              return '<div style="margin:2px 0">' + esc(date(event.paid_date)) + ' · ' +
                esc(originalAmount) + ' ' + esc(event.original_currency || '') + ' → ' +
                esc(localAmount) + ' ' + esc(event.local_currency || '') +
                ' <span style="color:var(--text-secondary)">(' + rateText + ')</span></div>';
            }).join('')
          : '—';
        return '<tr><td>' + esc(fee.bill_no || '—') + '</td>' +
          '<td>' + esc(basis) + '</td>' +
          '<td style="text-align:right">' + esc(money(fee.freight_cost_local, localCurrency)) + '</td>' +
          '<td>' + paymentHtml + '</td></tr>';
      }).join('');
      sharedFreightSection =
        '<div class="detail-section ci-wac-logistics-section">' +
          '<h3>合并运费分摊（已计入WAC）</h3>' +
          '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px">' +
            '上方费用为物流批次自身录入费用；合并账单按原分摊比例折算为目标本币后，在此单独列示。' +
          '</div>' +
          '<div class="detail-grid">' +
            field('本批合并运费分摊合计', money(sharedTotal, localCurrency)) +
            field('最后实际付款日期', date(wacMeta.freight_last_paid_date)) +
            field('CI商品成本汇率', fxLabel) +
          '</div>' +
          '<div class="table-container" style="box-shadow:none;border-radius:0;overflow:auto;margin-top:8px">' +
            '<table class="data-table" style="font-size:12px;min-width:760px"><thead><tr>' +
              '<th>合并账单</th><th>分摊依据</th><th style="text-align:right">本批分摊金额</th><th>实际付款及汇率快照</th>' +
            '</tr></thead><tbody>' + sharedRows + '</tbody></table></div>' +
        '</div>';
    }

    const T=(zh,en,id)=>({en,id})[global.getLang?.()]||zh;
    const review=log.wac_review, r=review&&!review.unavailable?review:null;
    const fmt=(v,n=2)=>v==null||v===''||!Number.isFinite(Number(v))?'—':Number(v).toLocaleString('en-US',{maximumFractionDigits:n,minimumFractionDigits:n===2?2:0});
    const cash=(v,c)=>v==null?'—':esc(c||'')+' '+fmt(v);
    const row=a=>'<tr>'+a.map(x=>'<td>'+x+'</td>').join('')+'</tr>';
    const head=a=>'<thead><tr>'+a.map(x=>'<th>'+esc(x)+'</th>').join('')+'</tr></thead>';
    const table=(cols,rows)=>'<div class="wr-scroll"><table>'+head(cols)+'<tbody>'+rows+'</tbody></table></div>';
    const refs=(bills,events,shared)=>'<details><summary>'+esc(bills.filter(Boolean).join(', ')||T('结算记录','Settlement','Pelunasan'))+'</summary>'+
      (shared?'<small>'+T('以下为整张账单付款','Whole bill payments','Pembayaran seluruh tagihan')+'</small>':'')+
      (events||[]).map(e=>'<div>'+esc(date(e.paid_date))+' · '+cash(e.amount,e.original_currency)+' × '+fmt(e.local_rate,8)+' → '+cash(e.local_amount,e.local_currency)+'</div>').join('')+'</details>';
    const paid=T('已付','Paid','Lunas'),pending=T('待结算','Unsettled','Belum lunas');
    const base=T('批次运费','Batch freight','Ongkir batch'),delivery=T('独立派送费','Delivery fee','Biaya pengiriman'),split=T('合并派送分摊','Shared delivery','Alokasi pengiriman');
    const when=events=>esc((events||[]).map(e=>String(e.paid_date||'').slice(0,10)).sort().pop()||'—');
    const local=r?.currency||wacMeta?.local_currency;
    const lines=[];
    if(r){
      if(+log.total_freight>0)lines.push(row([base,cash(log.total_freight,log.freight_currency),cash(r.local,local),r.local!=null?paid:pending,when(r.logs),refs(r.own.map(o=>o.request_no),r.logs)]));
      for(const f of r.fees){
        const state=f.approval_status==='pending'?T('待审批','Pending approval','Menunggu persetujuan'):f.approval_status==='rejected'?T('已拒绝','Rejected','Ditolak'):f.payment_status==='paid'?paid:global.ciPaymentStatusLabel?.(f.payment_status)||pending;
        lines.push(row([+f.batches===1?delivery:split,cash(f.amount_minor/100,f.currency),cash(f.local,local),esc(state),when(f.events),refs([f.request_no],f.events,+f.batches>1)]));
      }
    }
    const feeTitle=T('运输费用','Transport charges','Biaya transportasi');
    const gap=T('结算或分摊信息不完整，请核对付款及装箱数据。','Check settlement and packing data before using totals.','Periksa pelunasan dan data kemasan.');
    const amount=lines.length?table([T('费用','Charge','Biaya'),T('本批原币','Batch share','Porsi batch'),T('本批折合','Batch cost','Biaya batch')+' '+(local||''),T('付款','Payment','Pembayaran'),T('最后付款日','Last paid','Terakhir dibayar'),T('付款单与汇率','Payment & FX','Pembayaran dan kurs')],lines.join('')):'';
    const matched=wacMeta&&global._wacPreview?.meta===wacMeta?global._wacPreview:null;
    const blocked=matched?.blockers?.length||0;
    const preview=matched&&!blocked?matched:null;
    const bySku=new Map((preview?.items||[]).map((x,i)=>[x.sku_code,{x,i}]));
    const skuMap=new Map();
    for(const item of items){
      const k=item.sku_code;
      if(!skuMap.has(k))skuMap.set(k,{});
      const agg=skuMap.get(k);
      for(const key of ['total_qty','cartons','gross_weight','net_weight','cbm'])agg[key]=(agg[key]||0)+Number(item[key]||0);
    }
    const keys=[...new Set([...skuMap.keys(),...bySku.keys()])];
    const dataRows=keys.map(k=>{
      const pl=skuMap.get(k)||{},entry=bySku.get(k),x=entry?.x,q=x?.batch_qty??pl.total_qty;
      const fees=x?.allocation_details?.freight;
      const share=Array.isArray(fees)?fees.filter(e=>e.source_type==='shared_freight').reduce((s,e)=>s+Number(e.allocated_amount),0):r?.estimate?.[k];
      const prior=wacMeta?.already_confirmed?x?.original_avg_cost:x?.current_wac;
      const pct=prior>0&&x?.new_wac!=null?((x.new_wac/prior-1)*100).toFixed(2)+'%':'—';
      const pull=(key,fallback)=>entry&&!wacMeta.already_confirmed?'<span data-wr-read="wac-'+key+'-'+entry.i+'">'+fallback+'</span>':fallback;
      const unit=(v,title)=>v==null||!q?'—':'<button type="button" data-wr-calc="'+esc(title+' · '+fmt(v,4)+' ÷ '+fmt(q,0)+' = '+fmt(v/q,4))+'">'+fmt(v/q,4)+'</button>';
      return row([esc(k),fmt(q,0),fmt(pl.cartons,0),fmt(pl.gross_weight,3),fmt(pl.net_weight,3),fmt(pl.cbm,7),
        unit(share,k),unit(x?.freight_cost_local,k),fmt(x?.unit_landing_cost,4),fmt(prior,4),pull('new',fmt(x?.new_wac,4)),pull('change',pct)]);
    }).join('');
    const cost=T('成本','Cost','Biaya'),plLabel=T('装箱','Packing','Kemasan'),full=T('完整','All','Semua');
    const cols=['SKU',T('件数','Qty','Jumlah'),'CTN',T('毛重 KG','Gross kg','Bruto kg'),T('净重 KG','Net kg','Neto kg'),'CBM',
      (preview?'':T('预估','Est. ','Est. '))+T('派送/件','Delivery/unit','Kirim/unit'),T('运费/件（含派送）','Freight incl. delivery/unit','Ongkir termasuk kirim/unit'),T('到仓/件','Landed/unit','Biaya/unit'),T('原 WAC','Old WAC','WAC lama'),T('新 WAC','New WAC','WAC baru'),'Δ %'];
    const compact=T('运输与单据信息','Shipment details','Rincian pengiriman');
    const state=blocked?T('确认受阻','Blocked','Terhambat')+' · '+blocked:wacMeta?.already_confirmed?T('已确认','Confirmed','Dikonfirmasi'):preview?T('核算预览','Preview','Pratinjau'):'';
    const asset=!!(global.XLSX&&keys.length);
    const summary=[log.brand,country(log.target_country),log.target_warehouse,mode,clearance,logisticsStatus(log.logistics_display_status),log.related_ci_no,fmt(log.batch_total_quantity,0)+' pcs',fmt(log.total_cartons,0)+' CTN',fmt(log.total_cbm,3)+' CBM'].filter(Boolean);
    return `<section class="detail-section ci-wac-logistics-section wr" data-batch="${esc(log.id)}" data-number="${esc(log.batch_no)}" data-brand="${esc(log.brand)}" data-pending="${!preview}">
    <style>
    .wr{font-variant-numeric:tabular-nums;line-height:1.5}.wr .wr-bar{display:flex;align-items:center;flex-wrap:wrap;gap:8px 16px;margin:8px 0 12px}
    .wr .wr-bar strong{font-size:16px}.wr small{font-size:12px;color:var(--text-secondary,#636973)}
    .wr details>summary{cursor:pointer;color:#1366b8}.wr details[open]>summary{margin-bottom:9px}
    .wr .wr-scroll{overflow:auto;max-height:36vh;border-radius:9px;border:1px solid var(--border,#e4e6ea);margin:6px 0 12px}
    .wr table{width:100%;border-spacing:0;border-collapse:separate;font-size:12px}
    .wr table :is(td,th){text-align:right!important;white-space:nowrap;padding:9px 12px;border:0;border-bottom:1px solid var(--border,#e9ebef)}
    .wr table :is(td,th):first-child{text-align:left!important;font-weight:600;position:sticky;left:0;background:var(--bg-primary,white);z-index:1}
    .wr table th,.wr table th:first-child{position:sticky;top:0;background:var(--bg-secondary,#f6f7fa);z-index:2}.wr table th:first-child{z-index:3}
    .wr[data-pending=true] [data-view] tr>:nth-child(n+8),.wr [data-view=cost] tr>:nth-child(n+3):nth-child(-n+6),.wr [data-view=pl] tr>:nth-child(n+7){display:none}
    .wr button{background:transparent;color:#1264b2;font:inherit;border:none;cursor:pointer;padding:3px 6px;border-radius:6px}
    .wr button[aria-pressed=true]{background:#e1efff;color:#094e9b;font-weight:600}.wr button:hover{background:#edf4fc}
    .wr .wr-note{font-size:12px;color:#975500;padding:6px 0}.wr .detail-grid{margin:10px 0}
    .wr .wr-editor[data-mode=cost] tr>[data-column=detail],.wr .wr-editor[data-mode=cost] tr>[data-column=packing],.wr .wr-editor[data-mode=pl] tr>:nth-child(n+7),.wr .wr-editor[data-mode=all] tr>:nth-child(7){display:none!important}
    .wr .wr-editor[data-mode=pl]{min-width:700px!important}
    .wr .wr-editor tr>:first-child{background:var(--surface,#fff);z-index:1}
    .wr .wr-editor thead tr>:first-child{z-index:5!important}
    .wr .wac-opbar button{border:1px solid var(--border,#dcdfe4);border-radius:7px;padding:6px 10px}
    .wr .wac-table-scroll{border:1px solid var(--border,#e4e6ea);border-radius:9px;margin:8px 0}
    .wr .wr-editor input{border:1px solid var(--border,#cdd1d6);border-radius:6px}
    </style>
    <div class="wr-bar"><strong>${esc(state)}</strong>${summary.map(v=>'<span>'+esc(v)+'</span>').join('')}</div>
    <div data-wr-summary></div>
    <details><summary>${compact}</summary><div class="detail-grid">${fields}</div></details>
    ${blocked?'<div class="wr-note">'+(matched.blockers||[]).map(b=>esc(tr('blocker.'+b.code,b.message||b.code))).join(' · ')+'</div>':''}
    <div class="wr-bar"><strong>${feeTitle}</strong>${r?.settled!=null&&lines.length?'<b>'+T('已结算合计','Total settled','Total lunas')+' '+cash(r.settled,local)+'</b>':''}
    ${preview?.meta.freight_local_amount!=null&&r?.settled!=null&&Math.abs(r.settled-preview.meta.freight_local_amount)>0.01?'<small>WAC · '+cash(preview.meta.freight_local_amount,wacMeta.local_currency)+'</small>':''}</div>
    <div data-wr-fees>${amount}</div>${review?.unavailable||r&&(!r.valid||r.settled==null)?'<div class="wr-note">'+gap+'</div>':''}
    ${!r?'<small>'+T('仅显示可用批次数据，独立费用未核实。','Additional charges not verified.','Biaya tambahan belum diverifikasi.')+'</small>':''}
    ${feeFields?'<details '+(!amount||Number(log.wac_unallocated_ci_customs_duty)>0?'open':'')+'><summary>'+T('原始运费与其他费用','Original charges & duty','Rincian biaya dan bea')+'</summary><div class="detail-grid">'+feeFields+'</div></details>':''}
    ${sharedFreightSection}
    ${keys.length?`<div class="wr-bar"><strong>SKU · ${keys.length}</strong><small>${esc(local||'')}</small>
    ${(preview?[['cost',cost],['pl',plLabel],['all',full]]:[['pl',plLabel],['all',full]]).map(([key,label])=>'<button type="button" data-wr-mode="'+key+'" aria-pressed="'+(key===(preview?'cost':'all'))+'">'+label+'</button>').join('')}
    ${asset?'<button type="button" data-wr-export style="margin-left:auto">'+T('导出明细','Export','Ekspor')+'</button>':''}</div>
    <div data-view="${preview?'cost':'all'}">${table(cols,dataRows)}</div>
    <small data-wr-output aria-live="polite">${T('点击单位费用查看计算过程。派送费已包含在对应运费中，请勿重复相加。','Select a unit charge for its calculation. Delivery is part of freight.','Klik biaya satuan untuk rinciannya. Ongkir termasuk pengiriman.')}</small>`:'<small>'+esc(tr('logistics.detail.no_pl_items','无PL明细'))+'</small>'}
    ${preview&&preview.items?.length&&['inbound_view','sku_view','inventory_view','ci_amount_view'].every(k=>global.hasPermission?.(k))?`<details data-impact><summary>${T('利润影响 · 按当前价格方案试算','Margin impact · current prices','Dampak margin · harga saat ini')}</summary>
    <div class="wr-bar"><select aria-label="Scheme"></select><select aria-label="SKU">${preview.items.map((x,i)=>'<option value="'+i+'">'+esc(x.sku_code)+'</option>').join('')}</select>
    <button type="button">${T('重新测算','Recalculate','Hitung ulang')}</button><output></output></div></details>`:''}
    </section>`;
  }
  function wireReview(){
    const modal=document.getElementById('modal-content');
    const root=modal?.querySelector('.wr');
    if(!root||root.dataset.bound)return;
    root.dataset.bound='1';
    const status=root.nextElementSibling;
    if(root.dataset.pending==='true'&&status?.classList.contains('detail-section')&&status.querySelector('h3')?.textContent==='WAC处理状态')root.before(status);
    const grid=root.querySelector('[data-view]');
    const T=(zh,en,id)=>({en,id})[global.getLang?.()]||zh;
    const totals=modal.querySelector('[data-wac-summary]');
    const scroll=modal.querySelector('.wac-table-scroll');
    const editor=scroll?.querySelector('table');
    let setMode=null;
    if(totals&&root.dataset.pending!=='true')root.querySelector('[data-wr-summary]').append(totals);
    if(totals&&grid&&editor&&root.dataset.pending!=='true'&&editor.tHead?.rows[0]?.cells.length===12){
      const source=[...grid.querySelectorAll('tbody tr')];
      const byCode=new Map(source.map(row=>[row.cells[0].textContent.trim(),row]));
      const lines=[...editor.tBodies[0].rows];
      const header=editor.tHead.rows[0];
      
      if(lines.length&&lines.every(row=>row.cells.length===12&&byCode.has(row.cells[0].textContent.trim()))){
        const toolbar=grid.previousElementSibling;
        const op=modal.querySelector('.wac-opbar');
        const extra=document.createElement('details');
        const title=document.createElement('summary');
        title.textContent=T('关税、其他费用与计算公式','Duty, other costs & formulas','Bea, biaya lain dan rumus');
        extra.append(title);
        modal.querySelectorAll('[data-wac-extra],[data-wac-formulas]').forEach(x=>extra.append(x));
        const direct=modal.querySelector('[data-wac-direct]');
        if(direct){
          if(root.querySelector('[data-wr-fees] table'))direct.remove();
          else extra.prepend(direct);
        }
        modal.querySelector('[data-wac-batch-info]')?.remove();
        toolbar.before(extra);
        if(op)grid.before(op);
        grid.before(scroll);
        grid.hidden=true;grid.style.display='none';
        const current=global._wacPreview.items;
        const itemMap=new Map(current.map(x=>[String(x.sku_code).trim(),x]));
        header.cells[5].textContent=T('到仓/件','Landed/unit','Biaya/unit');
        header.cells[8].textContent=T('原 WAC','Old WAC','WAC lama');
        header.cells[10].textContent=T('新 WAC','New WAC','WAC baru');
        header.cells[11].textContent='Δ %';
        header.cells[3].textContent='FOB ('+global._wacPreview.meta.ci_currency+')';
        const packing=grid.querySelector('thead tr');
        const augment=(tr,src,isHead)=>{
          const cells=Array.from(tr.cells);
          const add=(index,before,kind)=>{
            const node=src.cells[index].cloneNode(true);
            node.dataset.column=kind;
            tr.insertBefore(node,cells[before]);
          };
          [2,4,6,9].forEach(i=>cells[i].dataset.column='detail');
          [2,3,4,5].forEach(i=>add(i,2,'packing'));
          add(6,5,'detail');add(7,5,'cost');
          if(!isHead){
            const item=itemMap.get(cells[0].textContent.trim());
            if(item&&item.old_qty!=null&&!cells[7].querySelector('input'))cells[7].dataset.raw=item.old_qty;
          }
          for(const cell of tr.cells){
            cell.style.setProperty('text-align',cell===cells[0]?'left':'right','important');
            cell.style.whiteSpace='nowrap';
            if(isHead){cell.style.position='sticky';cell.style.top='0';}
          }
        };
        augment(header,packing,true);
        lines.forEach(tr=>augment(tr,byCode.get(tr.cells[0].textContent.trim()),false));
        editor.classList.add('wr-editor');
        editor.style.minWidth='1000px';
        setMode=mode=>{
          editor.dataset.mode=mode;
          scroll.scrollLeft=0;
        };
        setMode('cost');
      }
    }
    const sync=()=>root.querySelectorAll('[data-wr-read]').forEach(el=>{
      const src=document.getElementById(el.dataset.wrRead);
      if(src&&modal.contains(src))el.textContent=src.textContent;
    });
    sync();
    if(grid){
      // Observe only the canonical result cells. No independent WAC formula.
      const obs=new MutationObserver(sync);
      root.querySelectorAll('[data-wr-read]').forEach(el=>{
        const src=document.getElementById(el.dataset.wrRead);
        if(src)obs.observe(src,{childList:true,characterData:true,subtree:true});
      });
    }
    const impact=root.querySelector('[data-impact]');
    if(impact){
      const preview=global._wacPreview,m=preview.meta;
      const T=(zh,en,id)=>({en,id})[global.getLang?.()]||zh;
      const scheme=impact.querySelector('select'),sku=impact.querySelector('select:last-of-type'),result=impact.querySelector('output');
      const request=payload=>global.api('/api/price-system/wac-impact','POST',{brand:root.dataset.brand,country:m.country,currency:m.local_currency,...payload});
      let seq=0;
      const hint=T('请先填写原库存，确保新旧 WAC 均有效。','Valid old and new WAC required.','WAC lama dan baru harus valid.');
      const missing=T('无可比 WAC 毛利率','No comparable WAC margins','Margin WAC tidak tersedia');
      const refresh=async()=>{
        const token=++seq;
        const item=preview.items[sku.value];
        if(!scheme.value||!item){result.textContent=missing;return}
        const prior=Number(m.already_confirmed?item.original_avg_cost:item.current_wac);
        const next=Number(m.already_confirmed?item.new_wac:document.getElementById('wac-new-'+sku.value)?.dataset.previewValue);
        if(!(prior>0&&next>0)){result.textContent=hint;return}
        result.textContent='…';
        try{
          const resp=await request({schemeId:scheme.value,sku:item.sku_code,prior,next});
          if(token!==seq||!root.isConnected)return;
          result.textContent=resp.changes.map(x=>x.name+'   '+(100*x.before).toFixed(2)+'% → '+(100*x.after).toFixed(2)+'%').join('   ·   ')||missing;
        }catch(err){if(token===seq)result.textContent=err.message}
      };
      impact.ontoggle=async()=>{
        if(!impact.open||scheme.options.length)return;
        result.textContent='…';
        try{
          const data=await request({});
          data.choices.forEach(s=>scheme.add(new Option(s.label,s.id)));
          refresh();
        }catch(err){result.textContent=err.message}
      };
      scheme.onchange=sku.onchange=refresh;
      const stale=new MutationObserver(()=>{if(scheme.options.length){++seq;result.textContent=T('成本已变更，请重新测算','Costs changed. Recalculate.','Biaya berubah. Hitung ulang.')}});
      for(const cell of modal.querySelectorAll('[id^="wac-new-"]'))stale.observe(cell,{attributes:true,attributeFilter:['data-preview-value']});
      impact.querySelector('button').onclick=refresh;
    }
    root.onclick=e=>{
      const btn=e.target.closest('button');
      if(!btn)return;
      if(btn.dataset.wrMode){
        grid.dataset.view=btn.dataset.wrMode;
        if(setMode)setMode(btn.dataset.wrMode);
        root.querySelectorAll('[data-wr-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));
      }
      if(btn.dataset.wrCalc)root.querySelector('[data-wr-output]').textContent=btn.dataset.wrCalc;
      if(btn.hasAttribute('data-wr-export')){
        sync();
        const XLSX=global.XLSX,wb=XLSX.utils.book_new();
        const rows=[...grid.querySelectorAll('tr')].map((tr,idx)=>[...tr.cells].map((cell,i)=>{
          const v=cell.textContent.trim(),n=v.replace(/,/g,'');
          return idx&&i&&/^-?\d+(\.\d+)?$/.test(n)?Number(n):v;
        }));
        if(root.dataset.pending==='true')rows.forEach(r=>r.splice(7));
        if(setMode){
          rows.length=0;
          for(const [i,tr] of Array.from(editor.rows).entries()){
            rows.push([...tr.cells].filter((_,j)=>j!==6).map((cell,j)=>{
              const v=cell.querySelector('input')?.value??cell.dataset.raw??cell.textContent.trim();
              const raw=v.replace(/,/g,'');
              return i&&j&&/^-?\d+(\.\d+)?$/.test(raw)?Number(raw):v;
            }));
          }
        }
        const sheet=XLSX.utils.aoa_to_sheet(rows);
        sheet['!cols']=rows[0].map((name,i)=>({wch:Math.min(46,Math.max(14,name.length*2,...rows.slice(1).map(x=>String(x[i]).length+2)))}));
        XLSX.utils.book_append_sheet(wb,sheet,'SKU');
        const info=[...root.querySelectorAll('.wr-bar')].slice(0,2).map(x=>[x.textContent.trim()]);
        if(totals)for(const tile of totals.querySelectorAll(':scope > div'))info.push([...tile.children].map(x=>x.textContent));
        for(const tr of root.querySelectorAll('.wr-scroll:not([data-view] *) tr'))info.push([...tr.cells].map(c=>c.textContent));
        XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(info),'WAC');
        XLSX.writeFile(wb,'WAC-'+root.dataset.number+'.xlsx');
      }
    };
    if(typeof global.editLog==='function'&&global.hasPermission?.('logistics_edit')&&!modal.querySelector('#wac-old-0')&&root.dataset.pending==='true'&&!modal.querySelector('[onclick*="submitWacConfirm"]')){
      const footer=modal.querySelector('.modal-footer');
      if(footer){
        const button=document.createElement('button');button.className='btn btn-secondary';
        button.textContent=tr('common.edit','编辑');
        button.onclick=()=>{global.closeModal();global.editLog(root.dataset.batch)};
        footer.prepend(button);
      }
    }
  }
  function openExcludedDetail(log, plData, reason) {
    var body = '<div class="form-card" style="box-shadow:none;padding:0">' +
      renderLogisticsDetail(log, plData) +
      '<div class="detail-section"><h3>WAC处理状态</h3>' +
      '<div style="padding:12px 14px;border:1px solid var(--border);border-radius:9px;background:var(--bg-secondary)">' +
      '<strong>无需计算</strong><div style="margin-top:6px;font-size:12px;color:var(--text-secondary)">' +
      esc(reason || '该物流批次已标记为无需计算') + '</div></div></div></div>';
    openLocalizedCiWacModal('物流批次详情 / WAC - ' + (log.batch_no || ''), body,
      '<button class="btn btn-secondary" onclick="closeModal()">' + esc(tr('common.close', '关闭')) + '</button>',
      'modal-wac');
  }

  function openNotReadyDetail(log, plData) {
    var body = '<div class="form-card" style="box-shadow:none;padding:0">' +
      renderLogisticsDetail(log, plData) +
      '<div class="detail-section"><h3>WAC处理状态</h3>' +
      '<div style="padding:12px 14px;border:1px solid #f5d6d3;border-radius:9px;background:#fff8f7">' +
      '<strong>暂不可计算</strong><div style="margin-top:6px;font-size:12px;color:var(--text-secondary)">' +
      '该物流批次尚未进入 WAC 待确认阶段。请检查物流状态是否已到仓，以及 PL 是否存在有效商品数量；满足条件后系统会将状态更新为待确认 WAC。' +
      '</div></div></div></div>';
    openLocalizedCiWacModal('物流批次详情 / WAC - ' + (log.batch_no || ''), body,
      '<button class="btn btn-secondary" onclick="closeModal()">' + esc(tr('common.close', '关闭')) + '</button>',
      'modal-wac');
  }

  function fetchWacLogisticsDetail(id) {
    return withWacApiTimeout(
      global.api('/api/logistics-batches/' + encodeURIComponent(id) + '?wac_review=1'),
      15000,
      tr('wac.logistics_timeout', '物流批次详情加载超时，请检查网络后重试。')
    ).then(function (log) {
      if (!log || !log.pl_id) return { log: log, plData: null };
      return withWacApiTimeout(
        global.api('/api/packing-lists/' + encodeURIComponent(log.pl_id)),
        15000,
        tr('wac.pl_timeout', 'PL明细加载超时，请检查网络后重试。')
      ).then(function (plData) {
        return { log: log, plData: plData };
      });
    });
  }

  function wacLogisticsLoadingHtml() {
    return '<div class="detail-section" id="ci-wac-logistics-loading">' +
      '<h3>物流批次详情</h3>' +
      '<div style="font-size:12px;color:var(--text-secondary)">WAC预览已打开，正在后台读取物流批次和PL明细…</div></div>';
  }

  function loadWacLogisticsContext(id, ciId, seq) {
    return Promise.resolve().then(function () {
      return fetchWacLogisticsDetail(id);
    }).then(function (context) {
      if (seq !== global.__ciWacDetailSeq) return;
      var log = context.log;
      var plData = context.plData;
      if (!log) throw new Error(tr('ci.wac.batch_not_found','物流批次不存在'));

      global.__ciWacActiveCiId = ciId || log.related_ci_id || '';
      var modal = document.getElementById('modal-content');
      var overlay = document.getElementById('modal-overlay');
      var body = modal && modal.querySelector('.modal-body');
      var card = body && body.querySelector('.form-card');
      if (!modal || !modal.classList.contains('modal-wac') || !card ||
          (overlay && !overlay.classList.contains('show'))) return;

      var placeholder = card.querySelector('#ci-wac-logistics-loading');
      if (placeholder) placeholder.remove();
      if (!card.querySelector('.ci-wac-logistics-section')) {
        var preview = global._wacPreview;
        var wacMeta = preview && preview.meta &&
          String(preview.meta.batch_no || '') === String(log.batch_no || '')
          ? preview.meta : null;
        card.insertAdjacentHTML('afterbegin', renderLogisticsDetail(log, plData, wacMeta));
        wireReview();
      }
      var title = modal.querySelector('.modal-title');
      var hasPreview = !!(global._wacPreview && global._wacPreview.meta);
      if (title) title.textContent = (hasPreview ? '物流批次详情 / WAC成本详情 - ' : '物流批次详情 / WAC预览未加载 - ') + (log.batch_no || id);
      localizeCiWacModal();
    }).catch(function (error) {
      if (seq !== global.__ciWacDetailSeq) return;
      var modal = document.getElementById('modal-content');
      var card = modal && modal.querySelector('.modal-body .form-card');
      var placeholder = card && card.querySelector('#ci-wac-logistics-loading');
      if (placeholder) {
        placeholder.innerHTML = '<h3>物流批次详情</h3><div style="font-size:12px;color:#b45309">物流/PL明细加载失败：' +
          esc(error && error.message || '未知错误') + '。WAC成本预览不受影响。</div>';
        localizeCiWacModal();
      }
    });
  }

  var wacDetailBusy = false;
  async function viewLogWacDetail(batchId, ciId, wacStatus, exclusionReason) {
    var id = String(batchId || '');
    if (!id) return;
    if (wacDetailBusy) {
      if (typeof global.showToast === 'function') {
        global.showToast(tr('wac.detail_loading', 'WAC详情正在加载，请稍候。'), 'info');
      }
      return;
    }
    wacDetailBusy = true;
    var seq = (global.__ciWacDetailSeq || 0) + 1;
    global.__ciWacDetailSeq = seq;
    try {
      global.__ciWacActiveCiId = ciId || '';

      // Non-WAC states still need the logistics record first. For pending/confirmed
      // WAC, open the cost preview first; logistics and PL details are supplementary.
      if (wacStatus === 'excluded' || wacStatus === 'not_ready' || !wacStatus) {
        var context = await fetchWacLogisticsDetail(id);
        if (seq !== global.__ciWacDetailSeq) return;
        global.__ciWacActiveCiId = ciId || context.log.related_ci_id || '';
        if (wacStatus === 'excluded') {
          openExcludedDetail(context.log, context.plData, exclusionReason);
        } else {
          openNotReadyDetail(context.log, context.plData);
        }
        return;
      }

      // Clear any previous batch preview so a failed request cannot reuse stale cost facts.
      global._wacPreview = null;
      await withWacApiTimeout(
        global.wacConfirm(id),
        30000,
        tr('wac.preview_timeout', 'WAC预览加载超时；尚未提交确认，请稍后重试。')
      );
      if (seq !== global.__ciWacDetailSeq) return;

      var modal = document.getElementById('modal-content');
      var overlay = document.getElementById('modal-overlay');
      var body = modal && modal.querySelector('.modal-body');
      var card = body && body.querySelector('.form-card');
      if (modal && modal.classList.contains('modal-wac') && card &&
          overlay && overlay.classList.contains('show')) {
        if (!card.querySelector('.ci-wac-logistics-section') &&
            !card.querySelector('#ci-wac-logistics-loading')) {
          card.insertAdjacentHTML('afterbegin', wacLogisticsLoadingHtml());
        }
        var preview = global._wacPreview;
        var title = modal.querySelector('.modal-title');
        if (title) title.textContent = '物流批次详情 / WAC成本详情 - ' + ((preview && preview.meta && preview.meta.batch_no) || id);
        localizeCiWacModal();
      } else {
        openLocalizedCiWacModal('WAC预览暂不可用 - ' + id,
          '<div class="form-card" style="box-shadow:none;padding:0">' +
          '<div class="detail-section"><h3>WAC预览</h3><div style="font-size:12px;color:var(--text-secondary)">当前批次的WAC预览未能打开。尚未提交WAC确认；可以检查上方错误提示后重试。</div></div>' +
          wacLogisticsLoadingHtml() + '</div>',
          '<button class="btn btn-secondary" onclick="closeModal()">' + esc(tr('common.close', '关闭')) + '</button>',
          'modal-wac');
      }

      // Do not await this: a slow logistics/PL detail endpoint must not keep the
      // WAC action in a loading state after the cost preview has already opened.
      Promise.resolve().then(function () {
        return loadWacLogisticsContext(id, ciId, seq);
      });
    } catch (error) {
      if (seq === global.__ciWacDetailSeq && typeof global.showToast === 'function') {
        global.showToast(error && error.message || tr('ci.wac.preview_failed','WAC预览加载失败'), 'danger');
      }
    } finally {
      wacDetailBusy = false;
    }
  }

  var excludeContext = null;
  function openCIWacExclude(batchId, ciId, batchNo) {
    excludeContext = { batchId: String(batchId || ''), ciId: String(ciId || ''), batchNo: String(batchNo || '') };
    var body = '<div style="font-size:13px;margin-bottom:10px">确定将物流批次 <strong>' + esc(excludeContext.batchNo || excludeContext.batchId) +
      '</strong> 标记为无需计算吗？</div>' +
      '<label for="ci-wac-exclusion-reason" style="display:block;margin-bottom:6px;font-size:12px;color:var(--text-secondary)">处理原因（必填）</label>' +
      '<textarea id="ci-wac-exclusion-reason" rows="3" style="width:100%;box-sizing:border-box;border:1px solid var(--border-color);border-radius:8px;padding:9px 10px;resize:vertical">历史批次已人工核算，无需再次计算</textarea>' +
      '<div style="margin-top:9px;font-size:12px;color:var(--text-secondary)">不会删除物流批次、CI、PL、付款记录，也不会修改库存数量、当前WAC或WAC历史。</div>';
    openLocalizedCiWacModal('标记无需计算 - ' + (excludeContext.batchNo || excludeContext.batchId), body,
      '<button class="btn btn-secondary" onclick="closeModal()">取消</button>' +
      '<button class="btn btn-primary" id="ci-wac-exclusion-submit" onclick="submitCIWacExclude()">确认标记无需计算</button>',
      'modal-wac');
  }

  async function submitCIWacExclude() {
    if (!excludeContext || !excludeContext.batchId) return;
    var reason = String((document.getElementById('ci-wac-exclusion-reason') || {}).value || '').trim();
    if (!reason) {
      global.showToast(tr('ci.wac.reason_required','请填写无需计算的原因'), 'warning');
      return;
    }
    var button = document.getElementById('ci-wac-exclusion-submit');
    if (button) { button.disabled = true; button.textContent = '处理中…'; }
    try {
      await global.api('/api/wac/batches/exclude', 'POST', {
        batch_ids: [excludeContext.batchId],
        reason: reason
      });
      var ciId = excludeContext.ciId;
      global.closeModal();
      global.showToast(tr('ci.wac.excluded','已标记为无需计算'), 'success');
      excludeContext = null;
      if (ciId && typeof global.refreshCIListLogistics === 'function') {
        await global.refreshCIListLogistics(ciId);
      }
    } catch (error) {
      global.showToast(error && error.message || tr('ci.wac.exclude_failed','标记无需计算失败'), 'danger');
      if (button) { button.disabled = false; button.textContent = '确认标记无需计算'; }
    }
  }

  var restoreContext = null;
  function openCIWacRestore(batchId, ciId, batchNo) {
    restoreContext = { batchId: String(batchId || ''), ciId: String(ciId || ''), batchNo: String(batchNo || '') };
    var body = '<div style="font-size:13px">确定恢复物流批次 <strong>' + esc(restoreContext.batchNo || restoreContext.batchId) +
      '</strong> 的WAC待确认任务吗？恢复后需要重新填写或导入原库存，并手动确认，不会自动计算。</div>';
    openLocalizedCiWacModal('恢复WAC待确认任务', body,
      '<button class="btn btn-secondary" onclick="closeModal()">取消</button>' +
      '<button class="btn btn-primary" id="ci-wac-restore-submit" onclick="submitCIWacRestore()">确认恢复</button>',
      'modal-wac');
  }

  async function submitCIWacRestore() {
    if (!restoreContext || !restoreContext.batchId) return;
    var button = document.getElementById('ci-wac-restore-submit');
    if (button) { button.disabled = true; button.textContent = '恢复中…'; }
    try {
      await global.api('/api/wac/batches/' + encodeURIComponent(restoreContext.batchId) + '/restore-exclusion', 'POST', {});
      var ciId = restoreContext.ciId;
      global.closeModal();
      global.showToast(tr('ci.wac.restored','批次已恢复到WAC待确认列表'), 'success');
      restoreContext = null;
      if (ciId && typeof global.refreshCIListLogistics === 'function') {
        await global.refreshCIListLogistics(ciId);
      }
    } catch (error) {
      global.showToast(error && error.message || tr('ci.wac.restore_failed','恢复失败，请刷新后重试'), 'danger');
      if (button) { button.disabled = false; button.textContent = '确认恢复'; }
    }
  }

  function openWacCcFromCI(batchId, ciId, batchNo) {
    global.__ciWacActiveCiId = ciId || '';
    var rows = Array.isArray(global._wacBatchRows) ? global._wacBatchRows.slice() : [];
    rows = rows.filter(function (row) { return String(row.id) !== String(batchId); });
    rows.push({ id: String(batchId), batch_no: String(batchNo || batchId), wac_status: 'confirmed' });
    global._wacBatchRows = rows;
    if (typeof global.openWacCcModal === 'function') global.openWacCcModal(batchId);
    else global.showToast(tr('ci.wac.cc_unavailable','当前版本未加载WAC CC功能，请刷新页面后重试'), 'warning');
  }

  // Replace the legacy empty-history hint: the standalone WAC queue is retired; CC now starts from CI.
  var originalRenderWacNotificationHistory = global.renderWacNotificationHistory;
  if (typeof originalRenderWacNotificationHistory === 'function' && !originalRenderWacNotificationHistory.__ciWacWrapped) {
    var wrappedRenderWacNotificationHistory = function () {
      return originalRenderWacNotificationHistory.apply(this, arguments)
        .replace('可以在WAC物流批次列表点击 CC 补充发送。', '可以在CI列表对应物流批次行点击 CC 补充发送。');
    };
    wrappedRenderWacNotificationHistory.__ciWacWrapped = true;
    wrappedRenderWacNotificationHistory.__original = originalRenderWacNotificationHistory;
    global.renderWacNotificationHistory = wrappedRenderWacNotificationHistory;
  }

  var originalSubmitWacConfirm = global.submitWacConfirm;
  var wacSubmitBusy = false;
  if (typeof originalSubmitWacConfirm === 'function' && !originalSubmitWacConfirm.__ciWacWrapped) {
    var wrappedSubmitWacConfirm = async function (batchId) {
      if (wacSubmitBusy) return;
      wacSubmitBusy = true;

      var ciId = global.__ciWacActiveCiId || '';
      var button = document.getElementById('wac-confirm-btn');
      var buttonText = button ? button.textContent : '';
      if (button) {
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
        button.textContent = tr('wac.submitting', '正在确认…');
      }

      // The old WAC page is hidden and redirected to the CI list. Avoid refreshing
      // its three legacy lists after a successful inline CI confirmation.
      var originalLoadWacPending = global.loadWacPending;
      var noOpLoadWacPending = function () { return Promise.resolve(); };
      var suppressLegacyRefresh = !!ciId && typeof originalLoadWacPending === 'function';
      global.__ciWacConfirmSubmitted = false;
      if (suppressLegacyRefresh) global.loadWacPending = noOpLoadWacPending;

      var result;
      try {
        result = await originalSubmitWacConfirm.apply(this, arguments);
      } finally {
        if (suppressLegacyRefresh && global.loadWacPending === noOpLoadWacPending) {
          global.loadWacPending = originalLoadWacPending;
        }

        var isOpen = !!(document.getElementById('modal-overlay') &&
          document.getElementById('modal-overlay').classList.contains('show'));
        if (button && isOpen && button.isConnected) {
          button.disabled = false;
          button.removeAttribute('aria-busy');
          button.textContent = buttonText;
        }

        var submitted = global.__ciWacConfirmSubmitted === true;
        global.__ciWacConfirmSubmitted = false;
        if (submitted && ciId && typeof global.refreshCIListLogistics === 'function') {
          global.__ciWacActiveCiId = '';
          // The WAC transaction is already committed. Refresh the expanded CI row
          // in the background so a slow list read cannot hold the submit action open.
          setTimeout(function () {
            try {
              Promise.resolve(global.refreshCIListLogistics(ciId)).catch(function (error) {
                if (typeof global.showToast === 'function') {
                  global.showToast(tr('wac.refresh_failed', 'WAC已确认，但物流列表刷新失败，请手动刷新页面。'), 'warning');
                }
              });
            } catch (error) {
              if (typeof global.showToast === 'function') {
                global.showToast(tr('wac.refresh_failed', 'WAC已确认，但物流列表刷新失败，请手动刷新页面。'), 'warning');
              }
            }
          }, 0);
        } else if (!isOpen && ciId) {
          global.__ciWacActiveCiId = '';
        }
        wacSubmitBusy = false;
      }
      return result;
    };
    wrappedSubmitWacConfirm.__ciWacWrapped = true;
    wrappedSubmitWacConfirm.__original = originalSubmitWacConfirm;
    global.submitWacConfirm = wrappedSubmitWacConfirm;
  }

  function hideLegacyWacPage() {
    var item = document.querySelector('.sidebar-item[data-page="inbound"]');
    if (item) item.remove();
  }
  var originalRenderSidebar = global.renderSidebar;
  if (typeof originalRenderSidebar === 'function' && !originalRenderSidebar.__ciWacWrapped) {
    var wrappedRenderSidebar = function () {
      var result = originalRenderSidebar.apply(this, arguments);
      hideLegacyWacPage();
      return result;
    };
    wrappedRenderSidebar.__ciWacWrapped = true;
    wrappedRenderSidebar.__original = originalRenderSidebar;
    global.renderSidebar = wrappedRenderSidebar;
  }
  var originalShowPage = global.showPage;
  if (typeof originalShowPage === 'function' && !originalShowPage.__ciWacWrapped) {
    var wrappedShowPage = function (page) {
      if (page === 'inbound') return originalShowPage.call(this, 'ci');
      return originalShowPage.apply(this, arguments);
    };
    wrappedShowPage.__ciWacWrapped = true;
    wrappedShowPage.__original = originalShowPage;
    global.showPage = wrappedShowPage;
  }

  var style = document.getElementById('ci-wac-integration-style');
  if (!style) {
    style = document.createElement('style');
    style.id = 'ci-wac-integration-style';
    style.textContent = '.sidebar-item[data-page="inbound"]{display:none!important}' +
      '.ci-wac-logistics-section{margin-bottom:14px}' +
      '.ci-wac-logistics-section .detail-grid{gap:10px 16px}';
    document.head.appendChild(style);
  }
  hideLegacyWacPage();

  function withWacApiTimeout(promise, timeoutMs, message) {
    var timer = null;
    var timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error(message)); }, timeoutMs);
    });
    return Promise.race([Promise.resolve(promise), timeout]).finally(function () {
      if (timer) clearTimeout(timer);
    });
  }

  // WAC detail is read-only until the user submits the separate confirmation form.
  // Bound these GET requests so a stalled network request cannot leave the action pending forever.
  function installWacApiTimeouts() {
    var originalApi = global.api;
    if (typeof originalApi !== 'function' || originalApi.__ciWacApiTimeoutWrapped) return;
    var wrappedApi = function (url, method, body, opts) {
      var verb = String(method || 'GET').toUpperCase();
      var path = String(url || '').split('?')[0];
      if (verb === 'POST' && /^\/api\/wac\/confirm\/[^/]+$/.test(path)) {
        return Promise.resolve(originalApi.apply(this, arguments)).then(function (result) {
          global.__ciWacConfirmSubmitted = true;
          return result;
        });
      }
      if (verb !== 'GET') return originalApi.apply(this, arguments);

      var timeoutMs = 0;
      var message = '';
      if (/^\/api\/logistics-batches\/[^/]+$/.test(path)) {
        timeoutMs = 15000;
        message = tr('wac.logistics_timeout', '物流批次详情加载超时，请检查网络后重试。');
      } else if (/^\/api\/packing-lists\/[^/]+$/.test(path)) {
        timeoutMs = 15000;
        message = tr('wac.pl_timeout', 'PL明细加载超时，请检查网络后重试。');
      } else if (/^\/api\/wac\/preview\/[^/]+$/.test(path)) {
        timeoutMs = 20000;
        message = tr('wac.preview_timeout', 'WAC预览加载超时；尚未提交确认，请稍后重试。');
      } else if (path === '/api/wac/cc-candidates') {
        timeoutMs = 10000;
        message = tr('wac.cc_timeout', '抄送人员列表加载超时，请稍后重试。');
      } else if (path === '/api/wac/cc-groups') {
        timeoutMs = 10000;
        message = tr('wac.cc_groups_timeout', '飞书群组列表加载超时，不影响 WAC 确认；可稍后重试。');
      } else if (/^\/api\/wac\/notifications\/[^/]+$/.test(path)) {
        timeoutMs = 10000;
        message = tr('wac.notifications_timeout', 'WAC通知记录加载超时，请稍后刷新重试。');
      } else if (/^\/api\/commercial-invoices\/[^/]+\/logistics-batches$/.test(path)) {
        timeoutMs = 15000;
        message = tr('wac.refresh_timeout', 'WAC已提交，物流批次列表刷新超时；可手动刷新页面查看最新状态。');
      } else if (/^\/api\/commercial-invoices\/[^/]+\/shared-logistics-fees$/.test(path)) {
        timeoutMs = 15000;
        message = tr('wac.shared_freight_refresh_timeout', '合并运费信息刷新超时，请稍后刷新页面。');
      }
      if (!timeoutMs) return originalApi.apply(this, arguments);
      return withWacApiTimeout(originalApi.apply(this, arguments), timeoutMs, message);
    };
    wrappedApi.__ciWacApiTimeoutWrapped = true;
    wrappedApi.__original = originalApi;
    global.api = wrappedApi;
  }

  installWacApiTimeouts();

  global.viewLogWacDetail = viewLogWacDetail;
  global.openCIWacExclude = openCIWacExclude;
  global.submitCIWacExclude = submitCIWacExclude;
  global.openCIWacRestore = openCIWacRestore;
  global.submitCIWacRestore = submitCIWacRestore;
  global.openWacCcFromCI = openWacCcFromCI;
})(typeof window !== 'undefined' ? window : globalThis);