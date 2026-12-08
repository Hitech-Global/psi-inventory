(function (root) {
  'use strict';
  function clean(value) { return String(value === null || value === undefined ? '' : value).trim(); }
  function fileIdentity(row) {
    if (row && row._sourceFileId !== undefined && row._sourceFileId !== null) return 'id:' + String(row._sourceFileId);
    return 'name:' + clean(row && row._sourceFile);
  }
  function fileName(row) { return clean(row && row._sourceFile) || '未命名文件'; }
  function markInventoryCrossFileDuplicates(records) {
    var groups = new Map();
    (records || []).forEach(function (row) {
      var sku=clean(row && row.sku_code),country=clean(row && row.country),warehouse=clean(row && row.warehouse);
      if(!sku||!country||!warehouse)return;
      var key=JSON.stringify([sku,country,warehouse]);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(row);
    });
    var duplicates=[];
    groups.forEach(function(rows) {
      if(new Set(rows.map(fileIdentity)).size<2)return;
      var names=Array.from(new Set(rows.map(fileName))),first=rows[0];
      var message='跨文件重复：SKU '+clean(first.sku_code)+' / '+clean(first.country)+' / '+clean(first.warehouse)+' 同时出现在多个文件（'+names.join('、')+'），请去重后重新导入';
      rows.forEach(function(row) {
        row._multiFileDuplicate=true;row._duplicateFiles=names.slice();
        if(!Array.isArray(row._errors))row._errors=[];
        if(row._errors.indexOf(message)<0)row._errors.push(message);
      });
      duplicates.push({sku_code:clean(first.sku_code),country:clean(first.country),warehouse:clean(first.warehouse),files:names,
        rows:rows.map(function(row){return {source_file:fileName(row),file_row:Number(row._fileRowNum||0),import_row:Number(row._rowNum||0)};}),count:rows.length});
    });
    return duplicates;
  }
  function salesIdentity(row) {
    var source=clean(row && row.source_system);
    if(!source)return null;
    if(source.toLowerCase()==='bigseller')source='bigseller';
    var detailId=clean(row && row.order_detail_id);
    if(detailId)return JSON.stringify([source,'detail',detailId]);
    var orderNo=clean(row && row.order_no),sku=clean(row && row.sku_code);
    if(!orderNo||!sku)return null;
    return JSON.stringify([source,'business',orderNo,sku,String(row && row.shop_platform || '')]);
  }
  function markSalesCrossFileDuplicates(records) {
    var groups=new Map();
    (records||[]).forEach(function(row){var key=salesIdentity(row);if(!key)return;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);});
    var duplicates=[];
    groups.forEach(function(rows) {
      if(new Set(rows.map(fileIdentity)).size<2)return;
      var names=Array.from(new Set(rows.map(fileName)));
      rows.forEach(function(row){row._multiFileDuplicate=true;row._duplicateFiles=names.slice();});
      duplicates.push({files:names,rows:rows.map(function(row){return {source_file:fileName(row),file_row:Number(row._fileRowNum||0),import_row:Number(row._rowNum||0)};}),count:rows.length});
    });
    return duplicates;
  }
  var api={markInventoryCrossFileDuplicates:markInventoryCrossFileDuplicates,markSalesCrossFileDuplicates:markSalesCrossFileDuplicates};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  root.MultiFileImportRules=api;
})(typeof window!=='undefined'?window:(typeof globalThis!=='undefined'?globalThis:this));
