'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const parser=require('../assets/supplier-doc-import-parser.js');
const plParser=require('../assets/pl-import-parser.js');

function fakeXlsx(){
  return {utils:{sheet_to_json(sheet,options){
    assert.equal(options.header,1);
    assert.equal(options.defval,'');
    return sheet.rows;
  }}};
}
function makeWorkbook(){
  return {
    SheetNames:['IN','PL-'],
    Sheets:{
      IN:{rows:[
        ['Eastern Times Electronics Technology Co. limited'],
        ['COMMERCIAL INVOICE'],
        [],
        ['Model No.','Description','Total Qty (PCS)','Unit Price RMB (FOB SZ)','Amount (RMB)','EAN CODE'],
        ['RD-ALPHA','Keyboard',100,12.5,1250,'06950376735508'],
        ['RD-BETA','Mouse',80,8.25,660,6950376735508],
        ['TOTAL:','',180,'',1910,'']
      ]},
      'PL-':{rows:[
        ['Eastern Times Electronics Technology Co. limited'],
        ['PACKING LIST'],
        [],
        ['INV NO: HIT20261201-1A'],
        ['Model No.','Description','QTY/CTN','Total CTN','Total QTY','N.W.','Total N.W.','G.W.','Total G.W.','EAN CODE','CBM','Total CBM'],
        ['RD-ALPHA','Keyboard',10,10,100,1,10,1.2,12,'',0.01,0.1],
        ['RD-BETA','Mouse',20,4,80,0.5,2,0.6,2.4,'',0.01,0.04],
        ['TOTAL:','',null,14,180,null,12,null,14.4,null,null,0.14]
      ]}
    }
  };
}
const skuRows=[
  {sku_code:'RDK-ALPHA',barcode:'06950376735508'},
  {sku_code:'RDM-BETA',barcode:'6950376735508'}
];
const ciItems=[
  {sku_code:'RDK-ALPHA',shipped_qty:100},
  {sku_code:'RDM-BETA',shipped_qty:80}
];

test('normalizes EAN values without dropping leading zeroes or scientific notation',()=>{
  assert.equal(parser.normalizeEan('06950376735508'),'06950376735508');
  assert.equal(parser.normalizeEan('6.950376735508E+12'),'6950376735508');
  assert.equal(parser.normalizeEan(6950376735508),'6950376735508');
});

test('finds the IN sheet and extracts supplier model, EAN, quantity, unit price and currency',()=>{
  const parsed=parser.parseSupplierInvoiceWorkbook(makeWorkbook(),fakeXlsx());
  assert.equal(parsed.sheet_name,'IN');
  assert.equal(parsed.currency,'RMB');
  assert.equal(parsed.items.length,2);
  assert.deepEqual(
    [parsed.items[0].model,parsed.items[0].ean_code,parsed.items[0].total_qty,parsed.items[0].unit_price],
    ['RD-ALPHA','06950376735508',100,12.5]
  );
  assert.deepEqual(
    [parsed.items[1].model,parsed.items[1].ean_code,parsed.items[1].total_qty,parsed.items[1].unit_price],
    ['RD-BETA','6950376735508',80,8.25]
  );
});

test('supports a two-row supplier invoice header with currency on the second header row',()=>{
  const parsed=parser.parseSupplierInvoiceRows([
    ['Model No.','Total Qty','Unit Price','EAN CODE'],
    ['','(PCS)','RMB',''],
    ['MODEL-A',10,2.5,'06950376735508']
  ],parser.findSupplierInvoiceSheet({
    SheetNames:['IN'],
    Sheets:{IN:{rows:[
      ['Model No.','Total Qty','Unit Price','EAN CODE'],
      ['','(PCS)','RMB',''],
      ['MODEL-A',10,2.5,'06950376735508']
    ]}}
  },fakeXlsx()).header,'IN');
  assert.equal(parsed.header_index,0);
  assert.equal(parsed.currency,'RMB');
  assert.equal(parsed.items.length,1);
  assert.equal(parsed.items[0].model,'MODEL-A');
});

test('distinguishes a legitimate zero-price line from a missing unit price',()=>{
  const parsed=parser.parseSupplierInvoiceRows([
    ['Model No.','Description','Total Qty (PCS)','Unit Price RMB','EAN CODE'],
    ['FREE-SAMPLE','Sample',5,0,'1234567890123'],
    ['MISSING-PRICE','Mouse',10,'','1234567890124']
  ],{
    headerIndex:0,headerRowSpan:1,currency:'RMB',
    columns:{model:0,description:1,qty:2,price:3,ean:4}
  },'IN');
  assert.equal(parsed.items[0].has_unit_price,true);
  assert.equal(parsed.items[0].unit_price,0);
  assert.equal(parsed.items[1].has_unit_price,false);
});

test('maps supplier invoice rows to internal SKU through the SKU master EAN field',()=>{
  const invoice=parser.parseSupplierInvoiceWorkbook(makeWorkbook(),fakeXlsx());
  const mapped=parser.mapSupplierInvoiceItemsToSkus(invoice.items,skuRows);
  assert.deepEqual(mapped.map(item=>item.sku_code),['RDK-ALPHA','RDM-BETA']);
  assert.ok(mapped.every(item=>item.match_status==='matched'));
  assert.ok(mapped.every(item=>item.match_method==='EAN匹配'));
});

test('flags unknown and duplicate EANs for manual SKU matching instead of guessing',()=>{
  const mapped=parser.mapSupplierInvoiceItemsToSkus([
    {model:'UNKNOWN-MODEL',ean_code:'1234567890123',total_qty:1,unit_price:2},
    {model:'DUPLICATE-MODEL',ean_code:'06950376735508',total_qty:1,unit_price:2}
  ],[
    {sku_code:'SKU-A',barcode:'06950376735508'},
    {sku_code:'SKU-B',barcode:'06950376735508'}
  ]);
  assert.equal(mapped[0].match_status,'ean_not_found');
  assert.equal(mapped[0].sku_code,'');
  assert.equal(mapped[1].match_status,'ambiguous_ean');
  assert.equal(mapped[1].sku_code,'');
});

test('maps a PL without EAN by exact supplier Model No. to the IN EAN and then to the CI SKU',()=>{
  const workbook=makeWorkbook();
  const invoice=parser.parseSupplierInvoiceWorkbook(workbook,fakeXlsx());
  const plSheet=plParser.findPackingListSheet(workbook,fakeXlsx());
  const parsedPL=plParser.parsePackingListRows(plSheet.rows,plSheet.headerIndex);
  const mapped=parser.mapPackingListItemsToSkus(parsedPL.items,invoice.items,skuRows,ciItems);
  assert.deepEqual(mapped.map(item=>item.sku_code),['RDK-ALPHA','RDM-BETA']);
  assert.ok(mapped.every(item=>item.match_status==='matched'));
  assert.ok(mapped.every(item=>item.match_method==='CI型号→EAN匹配'));
  assert.deepEqual(mapped.map(item=>item.total_qty),[100,80]);
});

test('uses EAN directly when the PL already includes it, without relying on the IN model map',()=>{
  const mapped=parser.mapPackingListItemsToSkus([
    {sku_code:'FUTURE-MODEL',source_model:'FUTURE-MODEL',ean_code:'06950376735508',total_qty:10}
  ],[],skuRows,ciItems);
  assert.equal(mapped[0].sku_code,'RDK-ALPHA');
  assert.equal(mapped[0].match_status,'matched');
  assert.equal(mapped[0].match_method,'PL EAN匹配');
});

test('uses the current CI as a safe disambiguator only when exactly one EAN candidate is in that CI',()=>{
  const skuRowsWithDuplicate=[
    {sku_code:'SKU-A',barcode:'06950376735508'},
    {sku_code:'SKU-B',barcode:'06950376735508'}
  ];
  const oneCandidate=parser.mapPackingListItemsToSkus([
    {source_model:'MODEL-A',sku_code:'MODEL-A',ean_code:'06950376735508',total_qty:10}
  ],[],skuRowsWithDuplicate,[{sku_code:'SKU-B',shipped_qty:10}]);
  assert.equal(oneCandidate[0].sku_code,'SKU-B');
  assert.equal(oneCandidate[0].match_status,'matched');

  const ambiguous=parser.mapPackingListItemsToSkus([
    {source_model:'MODEL-A',sku_code:'MODEL-A',ean_code:'06950376735508',total_qty:10}
  ],[],skuRowsWithDuplicate,[{sku_code:'SKU-A',shipped_qty:10},{sku_code:'SKU-B',shipped_qty:10}]);
  assert.equal(ambiguous[0].sku_code,'');
  assert.equal(ambiguous[0].match_status,'ambiguous_ean');
});

test('does not silently map a supplier model when the IN sheet maps it to multiple EANs',()=>{
  const mapped=parser.mapPackingListItemsToSkus([
    {source_model:'MODEL-X',sku_code:'MODEL-X',ean_code:'',total_qty:10}
  ],[
    {model:'MODEL-X',ean_code:'06950376735508'},
    {model:'MODEL-X',ean_code:'6950376735508'}
  ],skuRows,ciItems);
  assert.equal(mapped[0].sku_code,'');
  assert.equal(mapped[0].match_status,'ambiguous_model');
});

test('parses Netac-style ITEM/PART NO invoices with dual USD/CNY prices and no EAN column',()=>{
  const workbook={SheetNames:['PL','PI'],Sheets:{
    PL:{rows:[['PACKING LIST']]},
    PI:{rows:[['NETAC TECHNOLOGY CO., LTD.'],['COMMERCIAL INVOICE'],[],['Marks& NOS.','ITEM/PART NO.','Description','QTY. (PCS)','Unit Price (US$)','Unit Price (CNY)','Amount (US$)','Amount (CNY)','HS CODE'],['N/M','NT02P500PRO-032G-R','P500 Extreme Pro 32GB',20,4.88,32.74,'','',85235111],['N/M','NT02P500STN-016G-S','P500 Standard 16GB',120,4.15,27.84,'','',85235111],['TOTAL:','','',140,'','','','','']] }
  }};
  const parsed=parser.parseSupplierInvoiceWorkbook(workbook,fakeXlsx());
  assert.equal(parsed.sheet_name,'PI');assert.deepEqual(parsed.currencies,['USD','RMB']);assert.equal(parsed.currency,'');
  assert.equal(parsed.items.length,2);assert.equal(parsed.items[0].ean_code,'');assert.equal(parsed.items[0].model,'NT02P500PRO-032G-R');
  assert.deepEqual(parsed.items[0].unit_prices,{USD:4.88,RMB:32.74});assert.equal(parsed.items[0].has_unit_price,false);
  assert.deepEqual(parser.selectSupplierInvoicePrice(parsed.items[0],'USD'),{unit_price:4.88,has_unit_price:true,currency:'USD'});
  assert.deepEqual(parser.selectSupplierInvoicePrice(parsed.items[0],'CNY'),{unit_price:32.74,has_unit_price:true,currency:'RMB'});
  assert.equal(parser.selectSupplierInvoicePrice(parsed.items[0],'IDR').has_unit_price,false);
});

test('maps Netac ITEM/PART NO exactly to internal SKU when EAN is absent',()=>{
  const items=[{model:'NT02P500PRO-032G-R',ean_code:'',total_qty:20,unit_prices:{USD:4.88,RMB:32.74}},{model:'NT02P500STN-016G-S',ean_code:'',total_qty:120,unit_prices:{USD:4.15,RMB:27.84}}];
  const mapped=parser.mapSupplierInvoiceItemsToSkus(items,[{sku_code:'NT02P500PRO-032G-R'},{sku_code:'NT02P500STN-016G-S'}]);
  assert.deepEqual(mapped.map(item=>item.sku_code),['NT02P500PRO-032G-R','NT02P500STN-016G-S']);
  assert.ok(mapped.every(item=>item.match_status==='matched'));assert.ok(mapped.every(item=>item.match_method==='内部SKU精确匹配'));
});

test('supports Part No and US$ labels without confusing USD and CNY unit prices',()=>{
  const parsed=parser.parseSupplierInvoiceRows([['Part No.','Description','Quantity (PCS)','Unit price US$','Unit price CNY'],['NT-SKU-1','Sample',5,1.25,8.4]],
    {headerIndex:0,headerRowSpan:1,currency:'',currencies:['USD','RMB'],currencyAmbiguous:false,columns:{model:0,description:1,qty:2,price:3,priceColumns:[{index:3,currency:'USD'},{index:4,currency:'RMB'}],ean:-1}},'PI');
  assert.deepEqual(parsed.items[0].unit_prices,{USD:1.25,RMB:8.4});assert.equal(parser.selectSupplierInvoicePrice(parsed.items[0],'RMB').unit_price,8.4);
});
test('parses Netac-style ITEM/PART NO invoices with dual USD/CNY prices and no EAN column',()=>{
  const workbook={SheetNames:['PL','PI'],Sheets:{
    PL:{rows:[['PACKING LIST']]},
    PI:{rows:[['NETAC TECHNOLOGY CO., LTD.'],['PROFORMA INVOICE'],[],['Marks& NOS.','ITEM/PART NO.','Description','QTY. (PCS)','Unit Price (US$)','Unit Price (CNY)','Amount (US$)','Amount (CNY)','HS CODE'],['N/M','NT02P500PRO-032G-R','P500 Extreme Pro 32GB',20,4.88,32.74,'','',85235111],['N/M','NT02P500STN-016G-S','P500 Standard 16GB',120,4.15,27.84,'','',85235111],['TOTAL:','','',140,'','','','','']] }
  }};
  const parsed=parser.parseSupplierInvoiceWorkbook(workbook,fakeXlsx());
  assert.equal(parsed.sheet_name,'PI');assert.deepEqual(parsed.currencies,['USD','RMB']);assert.equal(parsed.currency,'');
  assert.equal(parsed.items.length,2);assert.equal(parsed.items[0].ean_code,'');assert.equal(parsed.items[0].model,'NT02P500PRO-032G-R');
  assert.deepEqual(parsed.items[0].unit_prices,{USD:4.88,RMB:32.74});assert.equal(parsed.items[0].has_unit_price,false);
  assert.deepEqual(parser.selectSupplierInvoicePrice(parsed.items[0],'USD'),{unit_price:4.88,has_unit_price:true,currency:'USD'});
  assert.deepEqual(parser.selectSupplierInvoicePrice(parsed.items[0],'CNY'),{unit_price:32.74,has_unit_price:true,currency:'RMB'});
  assert.equal(parser.selectSupplierInvoicePrice(parsed.items[0],'IDR').has_unit_price,false);
});

test('maps Netac ITEM/PART NO exactly to internal SKU when EAN is absent',()=>{
  const items=[{model:'NT02P500PRO-032G-R',ean_code:'',total_qty:20,unit_prices:{USD:4.88,RMB:32.74}},{model:'NT02P500STN-016G-S',ean_code:'',total_qty:120,unit_prices:{USD:4.15,RMB:27.84}}];
  const mapped=parser.mapSupplierInvoiceItemsToSkus(items,[{sku_code:'NT02P500PRO-032G-R'},{sku_code:'NT02P500STN-016G-S'}]);
  assert.deepEqual(mapped.map(item=>item.sku_code),['NT02P500PRO-032G-R','NT02P500STN-016G-S']);
  assert.ok(mapped.every(item=>item.match_status==='matched'));assert.ok(mapped.every(item=>item.match_method==='内部SKU精确匹配'));
});

test('supports Part No and US$ labels without confusing USD and CNY unit prices',()=>{
  const parsed=parser.parseSupplierInvoiceRows([['Part No.','Description','Quantity (PCS)','Unit price US$','Unit price CNY'],['NT-SKU-1','Sample',5,1.25,8.4]],
    {headerIndex:0,headerRowSpan:1,currency:'',currencies:['USD','RMB'],currencyAmbiguous:false,columns:{model:0,description:1,qty:2,price:3,priceColumns:[{index:3,currency:'USD'},{index:4,currency:'RMB'}],ean:-1}},'PI');
  assert.deepEqual(parsed.items[0].unit_prices,{USD:1.25,RMB:8.4});assert.equal(parser.selectSupplierInvoicePrice(parsed.items[0],'RMB').unit_price,8.4);
});