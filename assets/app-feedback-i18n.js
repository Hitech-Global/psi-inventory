(function () {
  'use strict';
  var lang = function () {
    try { return typeof window.getLang === 'function' ? window.getLang() : 'zh'; }
    catch (e) { return 'zh'; }
  };

  // Display-only localization for legacy app.js feedback that predates the shared
  // translation keys. API payloads, business rules, calculations and stored values
  // are deliberately not changed.
  var exact = {
    '品牌设置已保存':['Brand settings saved','Pengaturan merek berhasil disimpan'],
    'SKU已保存，但列表刷新失败，请重新搜索或刷新页面':['SKU saved, but the list could not be refreshed. Search again or refresh the page.','SKU berhasil disimpan, tetapi daftar gagal diperbarui. Cari kembali atau muat ulang halaman.'],
    '部分库存文件解析失败，本次未导入任何文件，请检查后重新选择。':['Some inventory files could not be parsed. No files were imported. Check them and select the files again.','Beberapa file inventaris gagal diproses. Tidak ada file yang diimpor. Periksa lalu pilih kembali file tersebut.'],
    '文件尚未全部成功解析，已取消导入。':['Not all files have been parsed successfully. Import cancelled.','Belum semua file berhasil diproses. Impor dibatalkan.'],
    '销售数据已导入，库存重算失败':['Sales data was imported, but inventory recalculation failed.','Data penjualan berhasil diimpor, tetapi perhitungan ulang inventaris gagal.'],
    '导入结果待确认':['Import result is pending confirmation.','Hasil impor menunggu konfirmasi.'],
    '导入失败，数据未写入':['Import failed. No data was written.','Impor gagal. Tidak ada data yang disimpan.'],
    '部分销售文件解析失败，本次未导入任何文件，请重新选择完整文件组。':['Some sales files could not be parsed. No files were imported. Select the complete file set again.','Beberapa file penjualan gagal diproses. Tidak ada file yang diimpor. Pilih kembali seluruh kumpulan file.'],
    '多文件校验模块未加载，已禁止销售导入。':['The multi-file validation module is unavailable. Sales import has been blocked.','Modul validasi multi-file tidak tersedia. Impor penjualan diblokir.'],
    '请先完成 SKU/品牌预检查并修正异常行':['Complete the SKU/brand pre-check and fix the invalid rows first.','Selesaikan pemeriksaan awal SKU/merek dan perbaiki baris yang bermasalah terlebih dahulu.'],
    'PO已创建成功，但预测同步暂未完成，请稍后刷新预测页面':['The PO was created, but forecast synchronization is not complete yet. Refresh the forecast page later.','PO berhasil dibuat, tetapi sinkronisasi perkiraan belum selesai. Muat ulang halaman perkiraan nanti.'],
    '供应商IN/CI文件仍有未匹配或异常行，请先完成全部SKU匹配；系统不会静默跳过商品':['The supplier IN/CI file still contains unmatched or invalid rows. Match all SKUs first; the system will not silently skip items.','File IN/CI pemasok masih memiliki baris yang belum cocok atau tidak valid. Cocokkan semua SKU terlebih dahulu; sistem tidak akan melewati item secara diam-diam.'],
    '相同SKU来自多张PO，SKU导入文件无法区分来源。请在PI表格按PO逐行录入数量和单价。':['The same SKU appears on multiple POs, so the SKU import file cannot identify the source. Enter the quantity and unit price row by row by PO in the PI table.','SKU yang sama muncul pada beberapa PO sehingga file impor SKU tidak dapat membedakan sumbernya. Masukkan jumlah dan harga satuan per baris berdasarkan PO di tabel PI.'],
    'PO明细仍在加载，请稍后再创建PI':['PO details are still loading. Create the PI later.','Detail PO masih dimuat. Buat PI beberapa saat lagi.'],
    '保存修改':['Save Changes','Simpan Perubahan'],
    '没有待应用的PL导入预览':['There is no PL import preview waiting to be applied.','Tidak ada pratinjau impor PL yang menunggu untuk diterapkan.'],
    'PL导入仍有未匹配或数量异常，请处理后再应用':['The PL import still has unmatched SKUs or quantity issues. Resolve them before applying.','Impor PL masih memiliki SKU yang belum cocok atau jumlah yang bermasalah. Selesaikan terlebih dahulu sebelum menerapkan.'],
    '请先选择CI':['Select a CI first.','Pilih CI terlebih dahulu.'],
    'PL明细不能为空':['PL details cannot be empty.','Detail PL tidak boleh kosong.'],
    '总毛重和总体积至少需要填写一项':['Enter at least one of total gross weight or total volume.','Isi setidaknya salah satu dari total berat kotor atau total volume.'],
    '当前筛选条件下没有可导出的WAC历史记录':['There are no WAC history records to export for the current filters.','Tidak ada riwayat WAC yang dapat diekspor dengan filter saat ini.'],
    'WAC历史矩阵导出失败':['Failed to export the WAC history matrix.','Gagal mengekspor matriks riwayat WAC.'],
    '仅支持 .xlsx / .xls / .csv 格式':['Only .xlsx, .xls and .csv files are supported.','Hanya file .xlsx, .xls, dan .csv yang didukung.'],
    '文件为空或仅包含表头':['The file is empty or contains only a header.','File kosong atau hanya berisi header.'],
    '未找到有效数据行':['No valid data rows were found.','Tidak ditemukan baris data yang valid.'],
    '模板下载失败':['Failed to download the template.','Gagal mengunduh template.'],
    '请先完成并通过预检查':['Complete and pass the pre-check first.','Selesaikan dan lolos pemeriksaan awal terlebih dahulu.'],
    '历史WAC导入完成':['Historical WAC import completed.','Impor WAC historis selesai.'],
    '历史WAC导入失败':['Historical WAC import failed.','Impor WAC historis gagal.'],
    '请选择待确认的WAC物流批次':['Select the WAC logistics batches awaiting confirmation.','Pilih batch logistik WAC yang menunggu konfirmasi.'],
    '标记失败，请刷新后重试':['Failed to mark the batch. Refresh and try again.','Gagal menandai batch. Muat ulang lalu coba lagi.'],
    '没有找到该无需计算记录，请刷新列表':['The excluded record was not found. Refresh the list.','Catatan yang dikecualikan tidak ditemukan. Muat ulang daftar.'],
    '该批次已有WAC历史记录，不能恢复到待确认队列':['This batch already has WAC history and cannot be returned to the pending confirmation queue.','Batch ini sudah memiliki riwayat WAC dan tidak dapat dikembalikan ke antrean konfirmasi.'],
    '批次已恢复到WAC待确认列表':['The batch has been restored to the WAC pending confirmation list.','Batch telah dikembalikan ke daftar WAC yang menunggu konfirmasi.'],
    '恢复失败，请刷新后重试':['Failed to restore the batch. Refresh and try again.','Gagal memulihkan batch. Muat ulang lalu coba lagi.'],
    '通知重试失败':['Failed to retry notifications.','Gagal mencoba ulang notifikasi.'],
    '抄送人员加载失败':['Failed to load CC recipients.','Gagal memuat penerima CC.'],
    '请至少选择一位新增抄送人员':['Select at least one additional CC recipient.','Pilih setidaknya satu penerima CC tambahan.'],
    '所选人员已有通知记录，未重复发送':['The selected recipients already have notification records. No duplicate notifications were sent.','Penerima yang dipilih sudah memiliki catatan notifikasi. Tidak ada notifikasi duplikat yang dikirim.'],
    '补充 CC 失败':['Failed to send additional CC.','Gagal mengirim CC tambahan.'],
    '抹零金额必须小于 2.00':['The rounding amount must be less than 2.00.','Jumlah pembulatan harus kurang dari 2,00.'],
    '该 CI 已生成 PL，不能编辑':['A PL has already been created for this CI. It cannot be edited.','PL sudah dibuat untuk CI ini. CI tidak dapat diedit.'],
    '已作废或冲销的 CI 不能编辑':['A voided or reversed CI cannot be edited.','CI yang dibatalkan atau dibalik tidak dapat diedit.'],
    'CI号不能为空':['CI number is required.','Nomor CI wajib diisi.'],
    'CI日期不能为空':['CI date is required.','Tanggal CI wajib diisi.'],
    '实际出货日期不能为空':['Actual shipping date is required.','Tanggal pengiriman aktual wajib diisi.'],
    '目标仓库不能为空':['Destination warehouse is required.','Gudang tujuan wajib diisi.'],
    '发货批次必须大于等于 1':['Shipment batch number must be at least 1.','Nomor batch pengiriman harus minimal 1.'],
    'CI 已更新':['CI updated successfully.','CI berhasil diperbarui.'],
    '至少保留一张关联PO；如需完全取消关联，请先调整PI来源明细':['At least one linked PO must remain. To remove all PO links, adjust the PI source details first.','Minimal satu PO terkait harus tetap ada. Untuk menghapus semua tautan PO, sesuaikan detail sumber PI terlebih dahulu.'],
    '只能合并同供应商、国家、品牌、币种、仓库的PO':['Only POs with the same supplier, country, brand, currency and warehouse can be combined.','Hanya PO dengan pemasok, negara, merek, mata uang, dan gudang yang sama yang dapat digabungkan.'],
    '加载PO失败，请重新选择':['Failed to load the PO. Select it again.','Gagal memuat PO. Pilih kembali.'],
    '加载已关联PO失败':['Failed to load the linked POs.','Gagal memuat PO yang terkait.'],
    '部分 BigSeller 订单无法识别国家，已阻止这些行导入，请检查店铺名称。':['Some BigSeller orders have an unrecognized country. Those rows were blocked from import. Check the shop names.','Beberapa pesanan BigSeller memiliki negara yang tidak dikenali. Baris tersebut diblokir dari impor. Periksa nama toko.'],
    '没有符合指定订单标记和订单状态规则的销售记录。':['No sales records match the specified order marker and order status rules.','Tidak ada catatan penjualan yang sesuai dengan penanda pesanan dan aturan status pesanan yang ditentukan.'],
    'BigSeller 销售文件读取失败，请重新上传。':['Failed to read the BigSeller sales file. Upload it again.','Gagal membaca file penjualan BigSeller. Unggah kembali.'],
    '没有符合支付方式、订单状态及 SKU 规则的至速仓销售记录。':['No Zhisu Warehouse sales records match the payment method, order status and SKU rules.','Tidak ada catatan penjualan Gudang Zhisu yang sesuai dengan metode pembayaran, status pesanan, dan aturan SKU.'],
    '部分至速仓订单的销售国家或仓库组合无法识别，相关行已阻止导入。':['The sales country or warehouse combination could not be identified for some Zhisu Warehouse orders. Those rows were blocked from import.','Negara penjualan atau kombinasi gudang untuk beberapa pesanan Gudang Zhisu tidak dapat dikenali. Baris terkait diblokir dari impor.'],
    'BigSeller 文件读取失败，请重新上传。':['Failed to read the BigSeller file. Upload it again.','Gagal membaca file BigSeller. Unggah kembali.'],
    'WAC详情加载超过 60 秒，已停止等待。请刷新后重试；本次没有提交 WAC。':['Loading WAC details exceeded 60 seconds and was stopped. Refresh and try again. WAC was not submitted.','Pemuatan detail WAC melebihi 60 detik dan dihentikan. Muat ulang lalu coba lagi; WAC kali ini tidak dikirim.'],
    'WAC详情加载失败':['Failed to load WAC details.','Gagal memuat detail WAC.']
  };

  var patterns = [
    [/^BigSeller 销售文件解析失败：(.*)$/,function(m,l){return l==='en'?'BigSeller sales file parsing failed: '+m[1]:'Pemrosesan file penjualan BigSeller gagal: '+m[1];}],
    [/^文件解析失败：(.*)$/,function(m,l){return l==='en'?'File parsing failed: '+m[1]:'Pemrosesan file gagal: '+m[1];}],
    [/^同一内部SKU在供应商IN\/CI中出现多行，请先核对并合并后再导入：(.+)$/,function(m,l){return l==='en'?'The same internal SKU appears on multiple rows in the supplier IN/CI file. Review and merge the rows before importing: '+m[1]:'SKU internal yang sama muncul pada beberapa baris file IN/CI pemasok. Periksa dan gabungkan baris tersebut sebelum mengimpor: '+m[1];}],
    [/^SKU (.+) 数量必须大于0$/,function(m,l){return l==='en'?'Quantity for SKU '+m[1]+' must be greater than 0.':'Jumlah SKU '+m[1]+' harus lebih besar dari 0.';}],
    [/^SKU (.+) 的PL数量超过CI剩余数量（剩余 (.+)，填写 (.+)）$/,function(m,l){return l==='en'?'PL quantity for SKU '+m[1]+' exceeds the remaining CI quantity (remaining: '+m[2]+', entered: '+m[3]+').':'Jumlah PL untuk SKU '+m[1]+' melebihi sisa jumlah CI (sisa: '+m[2]+', diisi: '+m[3]+').';}],
    [/^PL已应用：(.+)个SKU(.*)$/,function(m,l){return l==='en'?'PL applied: '+m[1]+' SKU(s)'+(m[2]?'; please verify the CI number referenced in the file again':''):'PL diterapkan: '+m[1]+' SKU'+(m[2]?'; periksa kembali nomor CI yang dirujuk dalam file':'');}],
    [/^文件识别完成：匹配 (.+) 行，待人工匹配 (.+) 行，请检查预览后应用$/,function(m,l){return l==='en'?'File recognized: '+m[1]+' matched row(s), '+m[2]+' row(s) require manual matching. Review the preview before applying.':'File berhasil dikenali: '+m[1]+' baris cocok, '+m[2]+' baris memerlukan pencocokan manual. Tinjau pratinjau sebelum menerapkan.';}],
    [/^创建成功：PL (.+) \/ 物流 (.+)$/,function(m,l){return l==='en'?'Created successfully: PL '+m[1]+' / Logistics '+m[2]:'Berhasil dibuat: PL '+m[1]+' / Logistik '+m[2];}],
    [/^WAC历史矩阵导出成功，共 (.+) 个SKU\/仓库组合$/,function(m,l){return l==='en'?'WAC history matrix exported: '+m[1]+' SKU/warehouse combination(s).':'Matriks riwayat WAC berhasil diekspor: '+m[1]+' kombinasi SKU/gudang.';}],
    [/^已标记 (.+) 个批次为无需计算$/,function(m,l){return l==='en'?'Marked '+m[1]+' batch(es) as excluded from calculation.':'Sebanyak '+m[1]+' batch ditandai untuk dikecualikan dari perhitungan.';}],
    [/^已重新发送失败通知 (.+) 条$/,function(m,l){return l==='en'?'Retried '+m[1]+' failed notification(s).':'Mencoba ulang '+m[1]+' notifikasi yang gagal.';}],
    [/^已新增 (.+) 位抄送人员，创建 (.+) 条飞书通知任务$/,function(m,l){return l==='en'?'Added '+m[1]+' CC recipient(s) and created '+m[2]+' Feishu notification task(s).':'Menambahkan '+m[1]+' penerima CC dan membuat '+m[2]+' tugas notifikasi Feishu.';}]
  ];

  function translate(message) {
    if (typeof message !== 'string') return message;
    var current = lang();
    if (current !== 'en' && current !== 'id') return message;
    if (exact[message]) return exact[message][current === 'en' ? 0 : 1];
    for (var i=0;i<patterns.length;i++) {
      var match = message.match(patterns[i][0]);
      if (match) return patterns[i][1](match,current);
    }
    return message;
  }

  if (typeof window.showToast === 'function' && !window.showToast.__appFeedbackI18n) {
    var original = window.showToast;
    var wrapped = function (message, type) {
      return original.call(this, translate(message), type);
    };
    wrapped.__appFeedbackI18n = true;
    window.showToast = wrapped;
  }

  // One legacy error-state button label is assigned after the page is rendered.
  function localizeLegacySaveButton(root) {
    if (lang() === 'zh') return;
    var scope = root || document;
    var buttons = [];
    if (scope.tagName === 'BUTTON') buttons.push(scope);
    if (scope.querySelectorAll) buttons = buttons.concat(Array.prototype.slice.call(scope.querySelectorAll('button')));
    for (var i=0;i<buttons.length;i++) {
      if ((buttons[i].textContent || '').trim() === '保存修改') {
        buttons[i].textContent = exact['保存修改'][lang() === 'en' ? 0 : 1];
      }
    }
  }
  if (typeof document !== 'undefined') {
    localizeLegacySaveButton(document);
    if (typeof MutationObserver !== 'undefined' && document.body) {
      var observer = new MutationObserver(function (records) {
        for (var i=0;i<records.length;i++) {
          var target = records[i].target && records[i].target.nodeType === 1 ? records[i].target : records[i].target && records[i].target.parentElement;
          if (target) localizeLegacySaveButton(target.closest ? (target.closest('button') || target) : target);
        }
      });
      observer.observe(document.body,{subtree:true,childList:true,characterData:true});
    }
  }

  window.__translateAppFeedbackI18n = translate;
})();