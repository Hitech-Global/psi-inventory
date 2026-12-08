'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const Rules=require('../assets/multi-file-import-rules.js');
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
