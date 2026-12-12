(function(global){
  'use strict';
  // Translation is scoped to the quotation module. Never rewrite other pages,
  // product master data, or imported source workbooks.
  const TABLES = {en: {"报价管理":"Quotation Management","FOB 报价、价格趋势、最近采购价对比与品牌报告":"FOB quotes, price trends, last purchase comparisons, and brand reports","下载模板":"Download Template","导入报价":"Import Quotes","智能导入报价":"Smart Quote Import","品牌（工作表未提供品牌时使用）":"Brand (used when the worksheet has none)","默认报价日期":"Default Quote Date","供应商":"Supplier","品牌":"Brand","一级类目":"Primary Category","产品类型":"Product Type","SKU / 关键词":"SKU / Keywords","搜索 SKU、产品类型或品牌":"Search SKU, product type, or brand","搜索 SKU 或一级类目":"Search SKU or primary category","仅展示 SKU 主数据中已建档且未停产的商品；报价历史继续保留。FOB=0 表示未报价，不参与价格涨跌比较。":"Only active, registered SKU master products are shown. Quote history is retained. FOB = 0 means unquoted and is excluded from price-change comparisons.","开始日期":"Start Date","结束日期":"End Date","全部":"All","品牌默认报价币种以「系统管理 → 品牌设置」为准；可选币种以「系统管理 → 币种设置」中启用的币种为准。FOB=0 表示当日未报价，会保留历史记录，但不参与价格趋势、报价环比或采购价环比。":"Default quote currency comes from System Management → Brand Settings; available currencies come from Currency Settings. FOB = 0 means no quote for that date. The record is kept but excluded from price trends and comparisons.","SKU 列表":"SKU List","涨价 SKU":"Price Increases","降价 SKU":"Price Decreases","涨价":"Price Increases","降价":"Price Decreases","共 ":"Total "," 个有效 SKU":" active SKUs","暂无符合条件的有效 SKU 报价":"No quotes for matching active SKUs","最新FOB":"Latest FOB","币种":"Currency","报价日期":"Quote Date","较上次报价":"vs. Previous Quote","较上次采购价":"vs. Last Purchase","历史次数":"History Count","历史记录":"Historical Records","查看":"View","暂无报价数据，请先导入":"No quote data. Import a file to get started.","历史数据不足，暂无趋势图":"Not enough history to display a trend","加载中":"Loading","加载失败":"Failed to load","未关联":"Unlinked","已关联":"Linked","未报价":"No Quote","当前品牌暂无报价数据。":"No quote data for this brand.","暂无足够历史数据":"Not enough historical data","最新有效报价平均较上次":"Latest valid quote average vs. previous:","上涨":"Increased","下降":"Decreased","其中":"including","个条目最新记录为未报价":"items with no quote in their latest record","另有":"plus","条供应商料号尚未关联 PSI SKU":"supplier part numbers not linked to PSI SKUs","不参与内部采购价对比":"excluded from internal purchase-price comparisons","当前覆盖":"currently covers","个报价条目，共":"quote entries across","条历史记录":"historical records","与最近采购价可比的 SKU 中":"Among SKUs comparable with the last purchase price,","个高于上次采购价":"priced above the last purchase","个低于上次采购价":"priced below the last purchase","暂无可比数据":"No comparable data","暂无可比采购价":"No comparable purchase price","品牌报告":"Brand Report","自动生成 · 当前筛选口径":"Auto-generated · Current filters","导出品牌报告":"Export Brand Report","报价条目":"Quote Entries","本月更新":"Updated This Month","当前未报价":"Currently Unquoted","品牌报价趋势":"Brand Quote Trends","价格波动较大的 SKU":"Largest Price Movements","较上次采购价差异":"vs. Last Purchase Price","一级类目分布":"Primary Category Breakdown","产品类型分布":"Product Type Breakdown","品牌简报":"Brand Summary","采购简报":"Procurement Summary","供应商料号":"Supplier Part Number","返回品牌报告":"Back to Brand Report","记录日期":"Record Date","FOB 价格趋势":"FOB Price Trend","最近采购基准（CI）":"Latest Purchase Baseline (CI)","该报价尚未关联 PSI SKU，不参与内部采购价对比":"This quote is not linked to a PSI SKU and is excluded from internal purchase-price comparisons","最近 CI 同 SKU 存在不同原单价，已阻止比较":"Latest CI has conflicting original unit prices for this SKU; comparison is unavailable","历史报价记录":"Quote History","较上一有效报价":"vs. Previous Valid Quote","备注":"Remarks","未关联料号数":"Unlinked Part Numbers","有效报价记录":"Valid Quote Records","较上次报价平均变化":"Average Change vs. Previous Quote","高于上次采购价":"Above Last Purchase","低于上次采购价":"Below Last Purchase","价格异动":"Price Movements","最新报价":"Latest Quotes","品牌概览":"Brand Overview","关联状态":"Match Status","型号":"Model","规格":"Specifications","跳过已有记录":"Skip Existing Records","覆盖已有记录":"Overwrite Existing Records","取消":"Cancel","开始导入":"Start Import","关闭":"Close","后台继续":"Continue in Background","正在导入":"Importing","导入中":"Importing","导入完成":"Import Complete","导入失败":"Import Failed","导入已阻断":"Import Blocked","导入结果待确认":"Import Result Pending Verification","正在启动":"Starting","文件已接收":"File received","正在校验":"Validating","正在匹配 SKU 主数据和历史映射":"Matching SKU master data and saved mappings","正在写入报价":"Writing quotes","正在确认结果":"Verifying import results","准备中":"Preparing","识别工作表":"Recognizing worksheets","批量写入":"Writing records","确认完成":"Finalizing","处理进度":"Processing Progress","未报价记录":"Unquoted Records","数据库任务实时状态":"Live database import status","已用时间":"Elapsed Time","这是后台实际任务进度，不是模拟动画。可以选择":"This is actual background task progress, not a simulated animation. You can choose","离开弹窗":"leave this dialog","刷新页面后系统会根据任务 ID 自动恢复状态，不会重复提交":"The system will restore the task by its ID after a refresh without submitting it again","正在等待服务器登记导入任务，请稍后重试状态查询。":"Waiting for the server to register the import task. Retry checking its status shortly.","未指定供应商（不保存料号映射）":"No supplier selected (mapping not saved)","正在加载":"Loading","自动识别 Excel 所有工作表、表头位置和常见供应商字段，不需要先改成 PSI 模板。":"Automatically detects every Excel worksheet, headers, and common supplier columns. No PSI template preparation needed.","未匹配 PSI SKU 的供应商料号也可以导入；FOB 空白或 0 表示未报价。单个文件最大 50MB，单次最多 5,000 行。":"Supplier part numbers without a PSI SKU match can also be imported; a blank or zero FOB means no quote. Maximum 50 MB per file and 5,000 rows per import.","重复供应商 + SKU/料号 + 品牌 + 报价日期":"Duplicate key: Supplier + SKU/Part No. + Brand + Quote Date","重复供应商":"Duplicate supplier","跳过未识别工作表":"Ignored worksheets","未关联的报价仍可导入，会保留供应商料号并标记为":"Unlinked quotes can still be imported. Supplier part numbers are retained and marked as","不会参与内部 SKU 采购价对比。可在下方搜索 SKU 手动关联":"They will not enter internal SKU purchase-price comparisons. Search below to match a SKU manually","确认后系统会记住映射":"The mapping will be saved after confirmation","如果品牌能唯一识别供应商，提交时会自动关联":"When a brand identifies exactly one supplier, it will be selected automatically on submission","否则仅本次关联，不保存映射":"Otherwise, the match is valid for this import only and will not be saved","以下显示未关联料号，每页最多":"Showing unlinked part numbers, maximum","条。其他未关联记录也会正常导入":"per page. All other unlinked records will also be imported","型号 / 规格":"Model / Specifications","品牌 / 类型":"Brand / Type","未分类":"Uncategorized","没有找到匹配":"No matching SKU found","上一页":"Previous","下一页":"Next","显示":"Showing","搜索":"Search","文件过大。单个报价导入文件最大 50MB，请压缩无关图片或拆分工作表后重试。":"File too large. Maximum 50 MB per workbook. Remove unnecessary images or split the workbook and retry.","智能识别模块尚未加载，请刷新页面后重试。":"Smart recognition module is not loaded. Refresh and retry.","没有识别到可导入数据。请确认工作表包含供应商料号（Part No. / SKU）和报价（FOB / Price）列。":"No importable quote rows found. Verify the sheet contains a Part No. / SKU column and a FOB / Price column.","文件读取失败":"Failed to read file","导入校验失败":"Import validation failed","请先选择文件":"Select a file first","请先选择文件。":"Select a file first.","导入请求暂未返回，系统正在通过任务 ID 自动确认结果。请勿重复提交。":"The import request has not returned yet. The system is reconciling the result by task ID. Do not submit it again.","无法加载供应商和 SKU 主数据":"Unable to load supplier and SKU master data","当前报价历史还不足以判断整体价格方向。":"Quote history is insufficient to determine an overall price direction.","最新有效报价较上一轮平均下降":"The latest valid quote average fell","最新有效报价较上一轮平均上涨":"The latest valid quote average rose","采购侧可以优先查看降价 SKU，再结合库存和补货需求决定是否下单。":"Review discounted SKUs first, then consider inventory levels and replenishment needs before ordering.","采购侧应优先关注涨幅大的 SKU，并在下单前核对涨价原因。":"Review the SKUs with the largest increases and verify the reasons before ordering.","最新有效报价较上一轮整体持平，采购侧重点应放在单 SKU 异动和最近采购价差异。":"The latest valid quotes were flat overall. Focus on individual SKU movements and differences from recent purchase prices.","这些 SKU 当前报价更有采购优势，可优先结合补货需求复核。":"These SKUs are now more attractive to purchase. Review them against replenishment needs.","建议优先议价或核对涨价原因，再决定是否下单。":"Negotiate or verify the increase before ordering.","当前没有高于上次采购价的可比 SKU。":"No comparable SKUs are priced above the last purchase price.","币种不一致":"Currency Mismatch","报价与上次采购价币种不同，系统不会自动换算，因此不参与采购价环比。":"The quote and last purchase use different currencies. No automatic conversion is applied, so the comparison is excluded.","当前筛选范围内没有能与报价 SKU 对上的同币种历史 CI/PI 采购记录。":"No historical CI/PI purchase at the same currency matches the selected quote SKUs.","这部分应先向供应商补报价，不进入价格优劣判断。":"Request missing quotes from the supplier before ranking prices.","当前所选范围内没有未报价 SKU。":"No unquoted SKUs in the current selection.","优先查看波动最大的 SKU，确认是否需要提前锁价、议价或延后采购。":"Review the largest SKU price moves and decide whether to lock a price, negotiate, or postpone purchases.","当前品牌":"Current Brand","个 SKU 低于上次采购价":"SKUs below last purchase price","个 SKU 高于上次采购价":"SKUs above last purchase price","个 SKU 币种不一致":"SKUs with currency mismatch","个 SKU 当前未报价":"SKUs currently unquoted","个降价":"price decreases","个涨价":"price increases","新增":"Added","更新":"Updated","跳过":"Skipped","页":"Page","条":"records"}, id: {"报价管理":"Manajemen Penawaran","智能导入报价":"Impor Penawaran Cerdas","报价":"Penawaran","下载模板":"Unduh Templat","导入报价":"Impor Penawaran","品牌":"Merek","一级类目":"Kategori Utama","一级类目分布":"Distribusi Kategori Utama","产品类型":"Jenis Produk","供应商":"Pemasok","报价日期":"Tanggal Penawaran","涨价 SKU":"Harga Naik","降价 SKU":"Harga Turun","涨价":"Harga Naik","降价":"Harga Turun","共 ":"Total "," 个有效 SKU":" SKU aktif","暂无符合条件的有效 SKU 报价":"Tidak ada penawaran SKU aktif yang cocok","开始日期":"Tanggal Mulai","结束日期":"Tanggal Akhir","全部":"Semua","取消":"Batal","开始导入":"Mulai Impor","查看":"Lihat","未报价":"Belum Ada Penawaran","未关联":"Belum Tertaut","关闭":"Tutup"}};
  // Complete the visible quotation-management surface in Bahasa Indonesia.
  // Keep these as source-label mappings so dynamically rendered text and attributes
  // are translated consistently without changing SKU / supplier business data.
  Object.assign(TABLES.en, {
    '报价管理':'Quotation Management','FOB 报价、历史价格趋势与品牌报告':'FOB quotes, historical price trends, and brand reports',
    '一级类目':'Primary Category','SKU / 关键词':'SKU / Keywords','搜索 SKU 或一级类目':'Search SKU or primary category',
    '仅展示 SKU 主数据中已建档且未停产的商品；报价历史继续保留。FOB=0 表示未报价，不参与价格涨跌比较。':'Only registered, active products in the SKU master are shown. Quote history is retained. FOB = 0 means unquoted and is excluded from price-change comparisons.',
    '品牌':'Brand','开始日期':'Start Date','结束日期':'End Date','SKU 列表':'SKU List','查看':'View',
    '加载中…':'Loading…','加载失败：':'Failed to load: ','未分类':'Uncategorized','暂无符合条件的有效 SKU 报价':'No matching active SKU quotes',
    '暂无可比数据':'No comparable data','历史数据不足，暂无趋势图':'Not enough historical data to display a trend',
    '品牌报告':'Brand Report','自动生成 · 当前筛选口径':'Auto-generated · Current filters','导出品牌报告':'Export Brand Report',
    '报价条目':'Quote Entries','历史记录':'Historical Records','本月更新':'Updated This Month','当前未报价':'Currently Unquoted',
    '品牌报价趋势':'Brand Quote Trends','价格波动较大的 SKU':'Largest SKU Price Movements','一级类目分布':'Primary Category Breakdown',
    '品牌简报':'Brand Summary','当前品牌暂无报价数据。':'No quote data for the current brand.',
    '暂无足够历史数据':'Not enough historical data','上涨':'increased','下降':'decreased',
    '未关联':'Unlinked','已关联':'Linked','供应商料号：':'Supplier Part No.: ','未关联 PSI SKU':'not linked to a PSI SKU',
    'PSI SKU：':'PSI SKU: ','返回品牌报告':'Back to Brand Report','最新 FOB':'Latest FOB','记录日期':'Record Date',
    '历史有效报价':'Valid Quote History','FOB 价格趋势':'FOB Price Trend','历史报价记录':'Quote History',
    '较上一有效报价':'vs. Previous Valid Quote','备注':'Remarks','未报价':'Unquoted',
    '导入报价':'Import Quotes','字段：SKU、品牌、产品类型、FOB价格、币种、报价日期、备注（可选）':'Fields: SKU, Brand, Product Type, FOB Price, Currency, Quote Date, Remarks (optional)',
    'FOB 填 0 = 当日未报价；会保留记录，但不会作为价格参与趋势或环比。':'FOB = 0 means no quote for that date. The record is retained but excluded from price trends and comparisons.',
    '重复 SKU + 品牌 + 报价日期： ':'Duplicate SKU + Brand + Quote Date: ',
    '跳过已有记录':'Skip Existing Records','覆盖已有记录':'Overwrite Existing Records','取消':'Cancel','开始导入':'Start Import',
    '请先选择文件':'Please select a file first','导入完成：新增 ':'Import complete: added ','，更新 ':' , updated ', '，跳过 ':' , skipped ', '，未报价 ':' , unquoted ',
    '导入失败':'Import failed','导入失败：':'Import failed: ','已读取 ':'Read ',' 行，提交时整批校验。':' rows. All rows will be validated before submission.',
    '新增':'Added','更新':'Updated','跳过':'Skipped','未关联料号数':'Unlinked Part Numbers','有效报价记录':'Valid Quote Records',
    '较上次报价平均变化':'Average Change vs. Previous Quote','当前覆盖':'Currently covers','个报价条目，共':' quote entries across ',
    '条历史报价记录':' historical quote records','个条目最新记录为未报价':' entries are currently unquoted','条供应商料号尚未关联 PSI SKU':' supplier part numbers are not linked to PSI SKUs',
    '导入报价_导入模板.xlsx':'Quote_Import_Template.xlsx','报价导入模板':'Quote Import Template','报价报告_':'Quote_Report_'
  });
  Object.assign(TABLES.id, {
    '报价管理':'Manajemen Penawaran','FOB 报价、历史价格趋势与品牌报告':'Penawaran FOB, tren harga historis, dan laporan merek',
    '下载模板':'Unduh Templat','导入报价':'Impor Penawaran','品牌':'Merek','一级类目':'Kategori Utama','SKU / 关键词':'SKU / Kata Kunci',
    '搜索 SKU 或一级类目':'Cari SKU atau kategori utama','仅展示 SKU 主数据中已建档且未停产的商品；报价历史继续保留。FOB=0 表示未报价，不参与价格涨跌比较。':'Hanya produk aktif yang terdaftar di master SKU yang ditampilkan. Riwayat penawaran tetap disimpan. FOB = 0 berarti belum ada penawaran dan tidak dihitung dalam perbandingan harga.',
    '开始日期':'Tanggal Mulai','结束日期':'Tanggal Akhir','全部':'Semua','SKU 列表':'Daftar SKU','查看':'Lihat',
    '加载中…':'Memuat…','加载失败：':'Gagal memuat: ','未分类':'Tanpa Kategori','暂无符合条件的有效 SKU 报价':'Tidak ada penawaran SKU aktif yang sesuai',
    '暂无可比数据':'Tidak ada data yang dapat dibandingkan','历史数据不足，暂无趋势图':'Data historis belum cukup untuk menampilkan tren',
    '品牌报告':'Laporan Merek','自动生成 · 当前筛选口径':'Dibuat otomatis · Filter saat ini','导出品牌报告':'Ekspor Laporan Merek',
    '报价条目':'Item Penawaran','历史记录':'Riwayat','本月更新':'Diperbarui Bulan Ini','当前未报价':'Belum Ada Penawaran',
    '品牌报价趋势':'Tren Penawaran Merek','价格波动较大的 SKU':'SKU dengan Perubahan Harga Terbesar','一级类目分布':'Distribusi Kategori Utama',
    '品牌简报':'Ringkasan Merek','当前品牌暂无报价数据。':'Belum ada data penawaran untuk merek ini.',
    '暂无足够历史数据':'Data historis belum mencukupi','上涨':'naik','下降':'turun','未关联':'Belum Tertaut','已关联':'Tertaut',
    '供应商料号：':'Nomor Suku Cadang Pemasok: ','未关联 PSI SKU':'belum tertaut ke SKU PSI','PSI SKU：':'SKU PSI: ',
    '返回品牌报告':'Kembali ke Laporan Merek','最新 FOB':'FOB Terbaru','记录日期':'Tanggal Catatan','历史有效报价':'Riwayat Penawaran Valid',
    'FOB 价格趋势':'Tren Harga FOB','历史报价记录':'Riwayat Penawaran','较上一有效报价':'Dibanding Penawaran Valid Sebelumnya',
    '备注':'Catatan','未报价':'Belum Ada Penawaran','币种':'Mata Uang','报价日期':'Tanggal Penawaran','较上次报价':'Dibanding Penawaran Sebelumnya',
    '产品类型':'Jenis Produk','型号':'Model','规格':'Spesifikasi','供应商料号':'Nomor Suku Cadang Pemasok','关联状态':'Status Pencocokan',
    '导入报价':'Impor Penawaran','字段：SKU、品牌、产品类型、FOB价格、币种、报价日期、备注（可选）':'Kolom: SKU, Merek, Jenis Produk, Harga FOB, Mata Uang, Tanggal Penawaran, Catatan (opsional)',
    'FOB 填 0 = 当日未报价；会保留记录，但不会作为价格参与趋势或环比。':'FOB = 0 berarti tidak ada penawaran pada tanggal tersebut. Catatan tetap disimpan, tetapi tidak dihitung dalam tren atau perbandingan harga.',
    '重复 SKU + 品牌 + 报价日期： ':'Kunci duplikat SKU + Merek + Tanggal Penawaran: ','跳过已有记录':'Lewati Catatan yang Ada',
    '覆盖已有记录':'Timpa Catatan yang Ada','取消':'Batal','开始导入':'Mulai Impor','请先选择文件':'Pilih file terlebih dahulu',
    '导入完成：新增 ':'Impor selesai: ditambahkan ','，更新 ':' , diperbarui ','，跳过 ':' , dilewati ','，未报价 ':' , tanpa penawaran ',
    '导入失败':'Impor gagal','导入失败：':'Impor gagal: ','已读取 ':'Terbaca ',' 行，提交时整批校验。':' baris. Semua baris akan divalidasi sebelum dikirim.',
    '新增':'Ditambahkan','更新':'Diperbarui','跳过':'Dilewati','共 ':'Total ',' 个有效 SKU':' SKU aktif',
    '涨价 SKU':'SKU dengan Harga Naik','降价 SKU':'SKU dengan Harga Turun','涨价':'Harga Naik','降价':'Harga Turun',
    '最新FOB':'FOB Terbaru','较上次采购价':'Dibanding Harga Pembelian Terakhir','历史次数':'Jumlah Riwayat',
    '当前品牌暂无报价数据。':'Belum ada data penawaran untuk merek ini.','暂无可比采购价':'Tidak ada harga pembelian yang dapat dibandingkan',
    '品牌概览':'Ringkasan Merek','最新报价':'Penawaran Terbaru','价格异动':'Perubahan Harga','报价导入模板':'Templat Impor Penawaran',
    '报价报告_':'Laporan_Penawaran_','未关联料号数':'Jumlah Nomor Part yang Belum Tertaut','有效报价记录':'Catatan Penawaran Valid',
    '较上次报价平均变化':'Rata-rata Perubahan vs. Penawaran Sebelumnya','本月更新':'Diperbarui Bulan Ini','当前未报价':'Belum Ada Penawaran',
    '报价条目':'Item Penawaran','历史记录':'Riwayat','最新有效报价平均较上次':'Rata-rata penawaran valid terbaru dibanding sebelumnya:',
    '暂无足够历史数据':'Data historis belum mencukupi','其中':'termasuk','另有':'; selain itu ',
    '个条目最新记录为未报价':' item belum memiliki penawaran terbaru','条供应商料号尚未关联 PSI SKU':' nomor part pemasok belum tertaut ke SKU PSI',
    '历史数据不足，暂无趋势图':'Data historis belum cukup untuk menampilkan grafik tren','暂无可比数据':'Tidak ada data yang dapat dibandingkan',
    '自动生成 · 当前筛选口径':'Dibuat otomatis · Filter saat ini','品牌报价趋势':'Tren Penawaran Merek','价格波动较大的 SKU':'SKU dengan Perubahan Harga Terbesar',
    '一级类目分布':'Distribusi Kategori Utama','品牌简报':'Ringkasan Merek','记录日期':'Tanggal Catatan','FOB 价格趋势':'Tren Harga FOB',
    '历史报价记录':'Riwayat Penawaran','较上一有效报价':'Dibanding Penawaran Valid Sebelumnya','备注':'Catatan','返回品牌报告':'Kembali ke Laporan Merek',
    '导出品牌报告':'Ekspor Laporan Merek','取消':'Batal','关闭':'Tutup','开始导入':'Mulai Impor'
  });
  Object.assign(TABLES.en, {
    '采购简报':'Procurement Summary','个 SKU 有历史报价可比较':' SKUs have historical quotes for comparison',
    '涨跌幅仅按同一 SKU 的最新有效报价与上一条有效供应商报价计算。':'Price changes are calculated only by comparing the latest valid quote for each SKU with its previous valid supplier quote.',
    '个 SKU 当前未报价':' SKUs currently have no quote','这部分应先向供应商补报价。':'Request quotes from the supplier for these items first.',
    '当前所选范围内没有未报价 SKU。':'There are no unquoted SKUs in the current selection.',
    '个降价':' price decreases','个涨价':' price increases','优先查看波动最大的 SKU，确认是否需要提前锁价、议价或延后采购。':'Review the largest price movements first and decide whether to lock prices, negotiate, or delay purchasing.',
    '导入数据不能为空':'Import data cannot be empty','本次导入共 ':'This import contains ',' 行，单次最多支持 ':' rows; the maximum per import is ',' 行，请拆分后重试。':' rows. Split the file and try again.',
    '所选供应商不存在或已停用，请重新选择。':'The selected supplier does not exist or is inactive. Select another supplier.',
    '供应商料号为空':'Supplier part number is empty','品牌为空，请选择品牌或在表格中提供品牌':'Brand is missing. Select a brand or provide one in the worksheet.',
    'FOB 价格格式错误（空白或 0 表示未报价）':'Invalid FOB price (blank or 0 means unquoted)',
    '报价日期格式无法识别':'Unable to recognize the quote date format','币种为空':'Currency is missing',
    '手动选择的 PSI SKU 不存在或品牌不一致：':'The manually selected PSI SKU does not exist or its brand does not match: ',
    '手动映射指向无效 SKU：':'Manual mapping points to an invalid SKU: ','同一供应商料号被手动关联到多个 PSI SKU：':'The same supplier part number is manually linked to multiple PSI SKUs: ',
    '导入校验失败（':'Import validation failed (','行）':' rows)','导入已完成（刷新后自动确认）':'Import completed (automatically verified after refresh)',
    '导入进程在提交前中断，数据库未写入':'The import process stopped before submission. No data was written.',
    '导入已中断且确认零写入，可重新发起导入。':'The interrupted import was verified to have written no data. You can start it again.',
    '导入结果无法自动确认':'Unable to automatically verify the import result',
    '导入进程曾中断，检测到部分关联记录；请勿重复提交同一任务。':'The import was interrupted and some mapping records were detected. Do not submit the same task again.',
    '导入进程在写入前中断，数据库未写入':'The import stopped before writing. No data was written.',
    '导入已中断且确认尚未进入写入阶段，可重新发起导入。':'The interrupted import was verified not to have reached the write stage. You can start it again.',
    '报价数据校验完成':'Quote data validation completed','正在匹配 SKU 主数据和历史料号映射':'Matching SKU master data and historical part-number mappings',
    '正在批量写入报价和料号映射':'Writing quotes and part-number mappings','报价写入完成，正在确认结果':'Quotes written. Verifying the result.',
    '导入完成':'Import complete','报价导入失败':'Quote import failed','import_id 不能为空':'import_id is required',
    '本地模式不保留任务状态':'Task status is not retained in local mode','导入任务不存在':'Import task not found',
    '同一 import_id 的导入内容不一致，已拒绝重复提交':'Import content differs for the same import_id. Duplicate submission was rejected.',
    '报价文件已接收，准备导入':'Quote file received. Preparing to import.',
    '搜索 PSI SKU / 型号':'Search PSI SKU / Model','第 ':'Row ',' 行：':' : ',
    '报价导入完成：新增 ':'Quote import complete: added ','，更新 ':' , updated ','，跳过 ':' , skipped ','，未关联 ':' , unlinked '
  });
  Object.assign(TABLES.id, {
    '采购简报':'Ringkasan Pembelian','个 SKU 有历史报价可比较':' SKU memiliki penawaran historis untuk dibandingkan',
    '涨跌幅仅按同一 SKU 的最新有效报价与上一条有效供应商报价计算。':'Perubahan harga dihitung dengan membandingkan penawaran valid terbaru setiap SKU dengan penawaran valid pemasok sebelumnya.',
    '个 SKU 当前未报价':' SKU belum memiliki penawaran','这部分应先向供应商补报价。':'Minta penawaran harga dari pemasok untuk item ini terlebih dahulu.',
    '当前所选范围内没有未报价 SKU。':'Tidak ada SKU tanpa penawaran dalam pilihan saat ini.',
    '个降价':' harga turun','个涨价':' harga naik','优先查看波动最大的 SKU，确认是否需要提前锁价、议价或延后采购。':'Periksa perubahan harga SKU terbesar terlebih dahulu untuk menentukan apakah perlu mengunci harga, bernegosiasi, atau menunda pembelian.',
    '导入数据不能为空':'Data impor tidak boleh kosong','本次导入共 ':'Impor ini berisi ',' 行，单次最多支持 ':' baris; batas maksimum per impor adalah ',' 行，请拆分后重试。':' baris. Pisahkan file lalu coba lagi.',
    '所选供应商不存在或已停用，请重新选择。':'Pemasok yang dipilih tidak ditemukan atau sudah dinonaktifkan. Pilih pemasok lain.',
    '供应商料号为空':'Nomor part pemasok kosong','品牌为空，请选择品牌或在表格中提供品牌':'Merek belum diisi. Pilih merek atau isi pada lembar kerja.',
    'FOB 价格格式错误（空白或 0 表示未报价）':'Format harga FOB tidak valid (kosong atau 0 berarti belum ada penawaran)',
    '报价日期格式无法识别':'Format tanggal penawaran tidak dikenali','币种为空':'Mata uang belum diisi',
    '手动选择的 PSI SKU 不存在或品牌不一致：':'SKU PSI yang dipilih secara manual tidak ditemukan atau mereknya tidak cocok: ',
    '手动映射指向无效 SKU：':'Pemetaan manual mengarah ke SKU yang tidak valid: ','同一供应商料号被手动关联到多个 PSI SKU：':'Nomor part pemasok yang sama dipetakan secara manual ke beberapa SKU PSI: ',
    '导入校验失败（':'Validasi impor gagal (','行）':' baris)','导入已完成（刷新后自动确认）':'Impor selesai (diverifikasi otomatis setelah halaman dimuat ulang)',
    '导入进程在提交前中断，数据库未写入':'Proses impor terhenti sebelum pengiriman. Tidak ada data yang ditulis.',
    '导入已中断且确认零写入，可重新发起导入。':'Impor yang terhenti telah dipastikan tidak menulis data. Anda dapat memulai ulang.',
    '导入结果无法自动确认':'Hasil impor tidak dapat diverifikasi secara otomatis',
    '导入进程曾中断，检测到部分关联记录；请勿重复提交同一任务。':'Proses impor terhenti dan beberapa catatan pemetaan ditemukan. Jangan kirim ulang tugas yang sama.',
    '导入进程在写入前中断，数据库未写入':'Proses impor terhenti sebelum penulisan. Tidak ada data yang ditulis.',
    '导入已中断且确认尚未进入写入阶段，可重新发起导入。':'Impor terhenti sebelum tahap penulisan. Anda dapat memulai ulang.',
    '报价数据校验完成':'Validasi data penawaran selesai','正在匹配 SKU 主数据和历史料号映射':'Mencocokkan master SKU dan pemetaan nomor part historis',
    '正在批量写入报价和料号映射':'Menulis penawaran dan pemetaan nomor part secara massal','报价写入完成，正在确认结果':'Penawaran telah disimpan. Memverifikasi hasil.',
    '导入完成':'Impor selesai','报价导入失败':'Impor penawaran gagal','import_id 不能为空':'import_id wajib diisi',
    '本地模式不保留任务状态':'Status tugas tidak disimpan dalam mode lokal','导入任务不存在':'Tugas impor tidak ditemukan',
    '同一 import_id 的导入内容不一致，已拒绝重复提交':'Konten impor berbeda untuk import_id yang sama. Pengiriman duplikat ditolak.',
    '报价文件已接收，准备导入':'File penawaran diterima. Mempersiapkan impor.',
    '搜索 PSI SKU / 型号':'Cari SKU PSI / Model','第 ':'Baris ',' 行：':' : ',
    '报价导入完成：新增 ':'Impor penawaran selesai: ditambahkan ','，更新 ':' , diperbarui ','，跳过 ':' , dilewati ','，未关联 ':' , belum tertaut '
  });
  Object.assign(TABLES.en, {
    'FOB价格':'FOB Price','鼠标':'Mouse','U盘':'USB Flash Drive','有效SKU数':'Active SKU Count','历史报价记录数':'Historical Quote Records',
    '当前未报价SKU':'Currently Unquoted SKUs','品牌简报':'Brand Summary','PSI SKU':'PSI SKU','SKU':'SKU','报价导入模板':'Quote Import Template',
    '报价报告_':'Quote_Report_','报价管理_导入模板':'Quote_Import_Template'
  });
  Object.assign(TABLES.id, {
    'FOB价格':'Harga FOB','鼠标':'Mouse','U盘':'Flashdisk USB','有效SKU数':'Jumlah SKU Aktif','历史报价记录数':'Jumlah Riwayat Penawaran',
    '当前未报价SKU':'SKU Belum Ada Penawaran','品牌简报':'Ringkasan Merek','PSI SKU':'SKU PSI','SKU':'SKU',
    '报价导入模板':'Templat Impor Penawaran','报价报告_':'Laporan_Penawaran_','报价管理_导入模板':'Templat_Impor_Penawaran'
  });
  const SORTED = Object.fromEntries(Object.entries(TABLES).map(([lang,map])=>[
    lang,Object.entries(map).sort((a,b)=>b[0].length-a[0].length)
  ]));
  const originals = new WeakMap();
  const translated = new WeakMap();
  function lang(){
    return typeof global.getLang==='function' ? global.getLang() : 'zh';
  }
  function label(source){
    const s=String(source==null?'':source);
    const m=TABLES[lang()]||{};
    return Object.prototype.hasOwnProperty.call(m,s)?m[s]:s;
  }
  function convert(text,language){
    let value=String(text==null?'':text);
    for(const [source,target] of SORTED[language]||[]){
      if(value.includes(source))value=value.split(source).join(target);
    }
    return value;
  }
  function translateText(node,language){
    const value=node.nodeValue||'';
    const previous=translated.get(node);
    if(!originals.has(node)||value!==previous) originals.set(node,value);
    const original=originals.get(node);
    const next=language==='zh'?original:convert(original,language);
    if(value!==next)node.nodeValue=next;
    translated.set(node,next);
  }
  function translateAttr(node,attr,language){
    const value=node.getAttribute(attr);
    if(value==null)return;
    const key='data-quotation-original-'+attr;
    const last='data-quotation-translated-'+attr;
    const previous=node.getAttribute(last);
    if(!node.hasAttribute(key)||value!==previous) node.setAttribute(key,value);
    const original=node.getAttribute(key);
    const next=language==='zh'?original:convert(original,language);
    if(next!==value)node.setAttribute(attr,next);
    node.setAttribute(last,next);
  }
  function apply(root){
    if(!root || !root.ownerDocument)return;
    const language=lang();
    if(!TABLES[language]&&language!=='zh')return;
    const document=root.ownerDocument;
    if(root.nodeType===3)translateText(root,language);
    const walker=document.createTreeWalker(root,4);
    let n;
    while((n=walker.nextNode())){
      const parent=n.parentElement;
      if(parent&&/^(SCRIPT|STYLE|TEXTAREA)$/.test(parent.tagName))continue;
      translateText(n,language);
    }
    const elements=[root,...root.querySelectorAll('[placeholder],[title],[aria-label]')];
    for(const el of elements){
      if(!el||typeof el.getAttribute!=='function')continue;
      for(const attr of ['placeholder','title','aria-label'])translateAttr(el,attr,language);
    }
  }
  global.QuotationLocale=Object.freeze({label,apply,convert});
})(window);
