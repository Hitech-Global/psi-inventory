'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const Rules=require('../assets/multi-file-import-rules.js');
const BigSeller=require('../assets/bigseller-sales-import.js');
const Zhisu=require('../assets/zhisu-sales-import.js');
const BigSellerStock=require('../assets/bigseller-inventory-import.js');
const ZhisuStock=require('../assets/zhisu-inventory-import.js');
const app=fs.readFileSync('app.js','utf8');
const index=fs.readFileSync('index.html','utf8');

test('inventory cross-file duplicate SKU/country/warehouse rows are all blocked',()=>{
  const rows=[
    {sku_code:'M724',country:'印度尼西亚',warehouse:'Bekasi Warehouse',_sourceFile:'ID-1.xlsx',_sourceFileId:0,_fileRowNum:2,_rowNum:2,_errors:[]},
    {sku_code:'M724',country:'印度尼西亚',warehouse:'Bekasi Warehouse',_sourceFile:'ID-2.xlsx',_sourceFileId:1,_fileRowNum:8,_rowNum:9,_errors:[]},
    {sku_code:'M724',country:'马来西亚',warehouse:'至速仓',_sourceFile:'MY.xlsx',_sourceFileId:2,_fileRowNum:3,_rowNum:10,_errors:[]}
  ];
  const groups=Rules.markInventoryCrossFileDuplicates(rows);
  assert.equal(groups.length,1);
  assert.deepEqual(groups[0].files,['ID-1.xlsx','ID-2.xlsx']);
  assert.ok(rows[0]._errors.some(error=>error.includes('跨文件重复')));
  assert.ok(rows[1]._errors.some(error=>error.includes('跨文件重复')));
  assert.equal(rows[2]._errors.length,0);
});

test('inventory duplicates inside one file retain the existing single-file behavior',()=>{
  const rows=[
    {sku_code:'SKU-A',country:'ID',warehouse:'Bekasi',_sourceFile:'same.xlsx',_sourceFileId:0,_errors:[]},
    {sku_code:'SKU-A',country:'ID',warehouse:'Bekasi',_sourceFile:'same.xlsx',_sourceFileId:0,_errors:[]}
  ];
  assert.equal(Rules.markInventoryCrossFileDuplicates(rows).length,0);
  assert.equal(rows[0]._errors.length,0);
  assert.equal(rows[1]._errors.length,0);
});

test('sales cross-file duplicate identity prefers order detail ID and normalizes BigSeller casing',()=>{
  const rows=[
    {source_system:'Bigseller',order_no:'A',order_detail_id:'D-1',sku_code:'M724',shop_platform:'线上渠道',_sourceFile:'a.xlsx',_sourceFileId:0,_fileRowNum:2,_rowNum:2},
    {source_system:'BigSeller',order_no:'B',order_detail_id:'D-1',sku_code:'M995',shop_platform:'线下渠道',_sourceFile:'b.xlsx',_sourceFileId:1,_fileRowNum:3,_rowNum:4},
    {source_system:'BigSeller',order_no:'A',order_detail_id:'D-2',sku_code:'M724',shop_platform:'线上渠道',_sourceFile:'c.xlsx',_sourceFileId:2,_fileRowNum:4,_rowNum:7}
  ];
  const groups=Rules.markSalesCrossFileDuplicates(rows);
  assert.equal(groups.length,1);
  assert.deepEqual(groups[0].files,['a.xlsx','b.xlsx']);
  assert.equal(rows[0]._multiFileDuplicate,true);
  assert.equal(rows[1]._multiFileDuplicate,true);
  assert.equal(rows[2]._multiFileDuplicate,undefined);
});

test('sales fallback identity includes source, order number, SKU and channel',()=>{
  const rows=[
    {source_system:'BigSeller',order_no:'A',order_detail_id:'',sku_code:'M724',shop_platform:'线上渠道',_sourceFile:'a.xlsx',_sourceFileId:0},
    {source_system:'Bigseller',order_no:'A',order_detail_id:'',sku_code:'M724',shop_platform:'线上渠道',_sourceFile:'b.xlsx',_sourceFileId:1},
    {source_system:'BigSeller',order_no:'A',order_detail_id:'',sku_code:'M724',shop_platform:'线下渠道',_sourceFile:'c.xlsx',_sourceFileId:2}
  ];
  const groups=Rules.markSalesCrossFileDuplicates(rows);
  assert.equal(groups.length,1);
  assert.deepEqual(groups[0].files,['a.xlsx','b.xlsx']);
  assert.equal(rows[2]._multiFileDuplicate,undefined);
});

test('both import pickers accept multiple files and drag/drop passes the full FileList',()=>{
  assert.match(app,/id="inv-file-input"[^>]*multiple[^>]*onchange="handleInvFiles\(this\.files\)/);
  assert.match(app,/id="sales-file-input"[^>]*multiple[^>]*onchange="handleSalesFiles\(this\.files\)/);
  assert.match(app,/handleInvFiles\(event\.dataTransfer\.files\)/);
  assert.match(app,/handleSalesFiles\(event\.dataTransfer\.files\)/);
  assert.match(app,/async function handleInvFiles/);
  assert.match(app,/async function handleSalesFiles/);
  assert.match(index,/multi-file-import-rules\.js/);
});

test('inventory multi-file duplicate checks fail closed before the existing precheck/import gate',()=>{
  assert.match(app,/markInventoryCrossFileDuplicates/);
  assert.match(app,/_invImportFileErrors/);
  assert.match(app,/window\._invImportParsing/);
  assert.match(app,/o\._local_errors=Array\.isArray\(r\._errors\)/);
  assert.match(app,/async function runInvPrecheck/);
});

test('sales preview and final import preserve global row references and display per-file source',()=>{
  assert.match(app,/o\._rowNum=r\._rowNum/);
  assert.match(app,/_serverPreview/);
  assert.match(app,/salesImportRowSource/);
  assert.match(app,/markSalesCrossFileDuplicates/);
});

test('sales multi-file parser dispatches native BigSeller and Zhisu adapters before the generic template parser',()=>{
  const start=app.indexOf('function parseSalesImportWorkbook(workbook,file)');
  const end=app.indexOf('function mergeSalesAdapterStats(results)',start);
  assert.ok(start>=0&&end>start);
  const parser=app.slice(start,end);
  assert.ok(parser.indexOf('BigSellerSalesImport.parseBigSellerWorkbook')>=0);
  assert.ok(parser.indexOf('ZhisuSalesImport.parseZhisuWorkbook')>parser.indexOf('BigSellerSalesImport.parseBigSellerWorkbook'));
  assert.ok(parser.indexOf('parseSalesImportRows(rows)')>parser.indexOf('ZhisuSalesImport.parseZhisuWorkbook'));
  assert.match(app,/window\._salesImportSourceMode='bigseller'/);
  assert.match(app,/window\._salesImportSkippedStats=bigSummary\.stats/);
  assert.match(app,/window\._salesImportSourceMode='zhisu'/);
  assert.match(app,/window\._salesImportZhisuStats=zhisuSummary\.stats/);
});

test('the native BigSeller Order-Goods workbook still resolves country, channel, status and SKU through its adapter',()=>{
  const headers=['下单时间','订单号','订单标记','订单状态','发货仓库','商品SKU','数量','包裹号','平台','平台店铺'];
  const workbook={SheetNames:['sheet1'],Sheets:{sheet1:{__rows:[headers,[
    '2026-11-06 18:18','ORDER-1','','已完成','Redragon Warehouse','RD-M724','1','PKG-1','Shopee','Redragon Indonesia OS'
  ]]}}};
  const parsed=BigSeller.parseBigSellerWorkbook(workbook,'Order-Goods-all.xlsx',{utils:{sheet_to_json:sheet=>sheet.__rows||[]}});
  assert.ok(parsed);
  assert.equal(parsed.records.length,1);
  assert.equal(parsed.records[0].source_system,'BigSeller');
  assert.equal(parsed.records[0].country,'印度尼西亚');
  assert.equal(parsed.records[0].shop_platform,'线上渠道');
  assert.equal(parsed.records[0].sku_code,'RD-M724');
  assert.equal(parsed.records[0].is_valid_order,1);
});

test('the native Zhisu workbook parser remains available to the multi-file sales path',()=>{
  assert.equal(typeof Zhisu.parseZhisuWorkbook,'function');
  assert.match(app,/ZhisuSalesImport\.parseZhisuWorkbook/);
});

test('inventory multi-file import dispatches BigSeller and Zhisu workbooks through their native adapters before the generic template parser',()=>{
  const start=app.indexOf('function parseInventoryImportWorkbook(workbook,file)');
  const end=app.indexOf('function invImportRowSource(rowNo)',start);
  assert.ok(start>=0&&end>start);
  const parser=app.slice(start,end);
  assert.ok(parser.indexOf('bigAdapter.parseBigSellerWorkbook')>=0);
  assert.ok(parser.indexOf('var isPsiTemplate=inventoryWorkbookLooksLikePsiTemplate(workbook)')>=0);
  assert.ok(parser.indexOf('var looksLikeZhisu=!isPsiTemplate&&inventoryWorkbookLooksLikeZhisu(workbook,filename)')>parser.indexOf('var isPsiTemplate='));
  assert.ok(parser.indexOf('zhisuAdapter.parseZhisuWorkbook')>parser.indexOf('bigAdapter.parseBigSellerWorkbook'));
  assert.ok(parser.indexOf('if(looksLikeZhisu&&zhisuAdapter')>parser.indexOf('var looksLikeZhisu='));
  assert.ok(parser.indexOf('parseInvImportRows(rows)')>parser.indexOf('if(looksLikeZhisu&&zhisuAdapter'));
  assert.match(app,/buildBekasiSourceMap/);
  assert.match(app,/resolveZhisuDestinations/);
  assert.match(app,/applyBigSellerInventoryMappings/);
  assert.match(app,/applyZhisuInventoryRecords/);
  assert.match(app,/所选库存文件的来源格式不一致/);
});

test('the native BigSeller inventory export keeps its original SKU, quantity, warehouse and snapshot-date mapping',()=>{
  const headers=['Image URL','SKU编号','名称','整仓可用','仓库','一级分类','SKU类型','加权成本价'];
  const wb={SheetNames:['单个SKU','组合SKU'],Sheets:{
    '单个SKU':{__rows:[headers,['','RD-M724','RD-M724','474','Redragon Warehouse','Redragon','Single SKU','140.00']]},
    '组合SKU':{__rows:[['SKU编号'],['COMBO-1']]}
  }};
  const parsed=BigSellerStock.parseBigSellerWorkbook(wb,'库存清单20261208074735111.xlsx','2026-12-08',{utils:{sheet_to_json:sheet=>sheet.__rows||[]}});
  assert.ok(parsed);
  assert.equal(parsed.records.length,1);
  assert.equal(parsed.records[0].sku_code,'RD-M724');
  assert.equal(parsed.records[0].available_qty,474);
  assert.equal(parsed.records[0]._sourceWarehouse,'Redragon Warehouse');
  assert.equal(parsed.records[0].brand,'');
  assert.equal(parsed.records[0].weighted_avg_cost,'');
  assert.equal(parsed.snapshotDate,'2026-12-08');
});

test('the native Zhisu inventory export keeps its specification SKU, available quantity and source warehouse mapping',()=>{
  const headers=['主键','仓库名称','商品名称','规格名称','库存数','占用库存数','可用库存数'];
  const wb={SheetNames:['数据'],Sheets:{数据:{__rows:[headers,['1','吉隆坡一号仓','M724','RDM724B','10','2','8']]}}};
  const parsed=ZhisuStock.parseZhisuWorkbook(wb,'仓库库存商品表_20261208.xls','2026-12-08',{utils:{sheet_to_json:sheet=>sheet.__rows||[]}});
  assert.ok(parsed);
  assert.equal(parsed.records.length,1);
  assert.equal(parsed.records[0].sku_code,'RDM724B');
  assert.equal(parsed.records[0].available_qty,8);
  assert.equal(parsed.records[0]._sourceWarehouse,'吉隆坡一号仓');
});

test('PSI standard inventory template is not routed through the broad Zhisu alias parser',()=>{
  const parser=app.slice(app.indexOf('function parseInventoryImportWorkbook(workbook,file)'),app.indexOf('function invImportRowSource(rowNo)'));
  assert.match(parser,/var isPsiTemplate=inventoryWorkbookLooksLikePsiTemplate\(workbook\)/);
  assert.match(parser,/var looksLikeZhisu=!isPsiTemplate&&inventoryWorkbookLooksLikeZhisu\(workbook,filename\)/);
  assert.match(parser,/if\(looksLikeZhisu&&zhisuAdapter/);
  assert.match(parser,/return \{mode:'template',parsed:\{records:records\},records:records/);
});
