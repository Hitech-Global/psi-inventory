(function(root){
'use strict';

function normalizeHeader(value){
  return String(value==null?'':value).trim().toLowerCase().replace(/[\s._()（）\[\]{}:：\/-]/g,'');
}
function normalizeModel(value){
  return String(value==null?'':value).trim().replace(/\s+/g,'').toUpperCase();
}
function normalizeEan(value){
  if(value==null)return '';
  let text=String(value).trim();
  if(!text)return '';
  if(/^[+-]?\d+(?:\.\d+)?e[+-]?\d+$/i.test(text)){
    const numeric=Number(text);
    if(!Number.isSafeInteger(numeric)||numeric<0)return '';
    text=String(numeric);
  }
  text=text.replace(/\.0+$/,'');
  return text.replace(/\D/g,'');
}
function parseNumber(value){
  if(typeof value==='number'&&Number.isFinite(value))return value;
  const text=String(value==null?'':value).replace(/,/g,'').trim();
  const match=text.match(/-?\d+(?:\.\d+)?/);
  return match?Number(match[0]):0;
}
function findIndex(headers,aliases,predicate){
  for(const alias of aliases||[]){
    const index=headers.findIndex(value=>value===alias);
    if(index>=0)return index;
  }
  return typeof predicate==='function'?headers.findIndex(predicate):-1;
}
function detectCurrency(header){
  const value=String(header==null?'':header).toUpperCase();
  if(/\bRMB\b|\bCNY\b/.test(value))return 'RMB';
  if(/\bUSD\b|\bUS\s*\$|\bUS\s*DOLLAR\b/.test(value))return 'USD';
  if(/\bIDR\b|\bRP\b/.test(value))return 'IDR';
  if(/\bTHB\b/.test(value))return 'THB';
  if(/\bMYR\b/.test(value))return 'MYR';
  if(/\bSGD\b/.test(value))return 'SGD';
  if(/\bEUR\b/.test(value))return 'EUR';
  if(/\bGBP\b/.test(value))return 'GBP';
  if(/\bVND\b/.test(value))return 'VND';
  if(/\bPHP\b/.test(value))return 'PHP';
  if(/\bAUD\b/.test(value))return 'AUD';
  if(/\bJPY\b/.test(value))return 'JPY';
  if(/\bKRW\b/.test(value))return 'KRW';
  if(/\bHKD\b/.test(value))return 'HKD';
  return '';
}
function buildInvoiceHeader(rows,index){
  const makeCandidate=span=>{
    const first=rows[index]||[];
    const second=span===2?(rows[index+1]||[]):[];
    const width=Math.max(first.length,second.length);
    const headers=[];const rawHeaders=[];
    for(let col=0;col<width;col++){
      const a=String(first[col]==null?'':first[col]).trim();
      const b=String(second[col]==null?'':second[col]).trim();
      const parts=span===2?[a,b].filter(Boolean):[a].filter(Boolean);
      headers.push(normalizeHeader(parts.join(' ')));rawHeaders.push(parts.join(' ').trim());
    }
    const model=findIndex(headers,['itempartno','partno','partnumber','itemno','supplierpartno','suppliermodelno','modelno','modelnumber','suppliermodel','productmodel','model','item','sku','skucode'],
      value=>value.includes('itempartno')||value.includes('partno')||value.includes('modelno')||value.includes('modelnumber'));
    const qty=findIndex(headers,['totalqty','totalqtypcs','totalquantity','quantitypcs','qtypcs','qty','quantity'],
      value=>/^totalqty/.test(value)||/^quantity/.test(value)||/^qty$/.test(value));
    const priceColumns=headers.map((value,col)=>{
      const isPrice=value.includes('unitprice')||value==='price'||value==='unitcost';
      return isPrice?{index:col,currency:detectCurrency(rawHeaders[col]||''),header:rawHeaders[col]||''}:null;
    }).filter(Boolean);
    const price=priceColumns.length?priceColumns[0].index:-1;
    const ean=findIndex(headers,['eancode','ean','ean13','barcode','gtin','gtin13'],value=>value.includes('ean')||value.includes('barcode')||value.includes('gtin'));
    const description=findIndex(headers,['description','productdescription','itemdescription','productname','name']);
    if(model<0||qty<0||price<0)return null;
    const currencies=Array.from(new Set(priceColumns.map(item=>item.currency).filter(Boolean)));
    const currency=currencies.length===1?currencies[0]:(priceColumns.length===1?priceColumns[0].currency:'');
    const currencyAmbiguous=priceColumns.length>1&&priceColumns.some(item=>!item.currency);
    return {headerIndex:index,headerRowSpan:span,columns:{model,qty,price,priceColumns,ean,description},currency,currencies,currencyAmbiguous,headers,rawHeaders};
  };
  const single=makeCandidate(1);
  if(single){
    const second=rows[index+1]||[];
    const secondPrice=String(second[single.columns.price]==null?'':second[single.columns.price]).trim();
    const secondQty=parseNumber(second[single.columns.qty]);
    if(!single.currency&&detectCurrency(secondPrice)&&!(secondQty>0)){const combined=makeCandidate(2);if(combined)return combined;}
    return single;
  }
  return index+1<rows.length?makeCandidate(2):null;
}
function findSupplierInvoiceSheet(workbook,XLSX){
  if(!workbook||!Array.isArray(workbook.SheetNames)||!XLSX||!XLSX.utils)return null;
  const names=workbook.SheetNames.slice().sort((a,b)=>{
    const score=name=>{
      const value=String(name||'').trim().toLowerCase();
      if(value==='pi'||/proforma/.test(value))return 0;
      if(value==='in'||value==='ci')return 1;
      if(/invoice|commercial|发票|商业发票/.test(value))return 2;
      return 3;
    };
    return score(a)-score(b);
  });
  for(const sheetName of names){
    const sheet=workbook.Sheets[sheetName];
    if(!sheet)continue;
    const rows=XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',raw:false});
    for(let index=0;index<rows.length;index++){
      const header=buildInvoiceHeader(rows,index);
      if(header)return {sheetName,rows,header};
    }
  }
  return null;
}
function parseSupplierInvoiceRows(rows,header,sheetName){
  if(!header||!Array.isArray(rows))return null;
  const columns=header.columns;const items=[];const start=header.headerIndex+header.headerRowSpan;
  const priceColumns=Array.isArray(columns.priceColumns)&&columns.priceColumns.length?columns.priceColumns:[{index:columns.price,currency:header.currency||'',header:''}];
  for(let index=start;index<rows.length;index++){
    const row=rows[index]||[];if(!row.some(value=>String(value==null?'':value).trim()!==''))continue;
    const model=String(row[columns.model]==null?'':row[columns.model]).trim();if(/^total\b/i.test(model))continue;
    const eanCode=columns.ean>=0?normalizeEan(row[columns.ean]):'';const totalQty=parseNumber(row[columns.qty]);
    const unitPrices={};let fallbackPrice;let fallbackHasPrice=false;
    priceColumns.forEach((priceColumn,priceIndex)=>{
      const raw=row[priceColumn.index];const hasPrice=raw!==undefined&&raw!==null&&String(raw).trim()!=='';if(!hasPrice)return;
      const amount=parseNumber(raw);if(priceColumn.currency&&!Object.prototype.hasOwnProperty.call(unitPrices,priceColumn.currency))unitPrices[priceColumn.currency]=amount;
      if(priceIndex===0){fallbackPrice=amount;fallbackHasPrice=true;}
    });
    const currencies=Array.from(new Set(priceColumns.map(item=>item.currency).filter(Boolean)));
    let unitPrice;let hasUnitPrice=false;
    if(header.currency&&Object.prototype.hasOwnProperty.call(unitPrices,header.currency)){unitPrice=unitPrices[header.currency];hasUnitPrice=true;}
    else if(currencies.length===1&&Object.prototype.hasOwnProperty.call(unitPrices,currencies[0])){unitPrice=unitPrices[currencies[0]];hasUnitPrice=true;}
    else if(priceColumns.length===1&&fallbackHasPrice){unitPrice=fallbackPrice;hasUnitPrice=true;}
    const description=columns.description>=0?String(row[columns.description]==null?'':row[columns.description]).trim():'';
    if(!model&&!eanCode)continue;if(!(totalQty>0)&&!(hasUnitPrice&&unitPrice>0))continue;
    items.push({source_row:index+1,model,description,ean_code:eanCode,total_qty:totalQty,unit_price:hasUnitPrice?unitPrice:undefined,unit_prices:unitPrices,currency:header.currency||'',has_unit_price:hasUnitPrice});
  }
  if(!items.length)return null;
  return {sheet_name:sheetName||'',currency:header.currency||'',currencies:Array.isArray(header.currencies)?header.currencies:[],currency_ambiguous:!!header.currencyAmbiguous,items,header_index:header.headerIndex};
}
function normalizeCurrencyCode(value){const code=String(value==null?'':value).trim().toUpperCase();return code==='CNY'?'RMB':code;}
function selectSupplierInvoicePrice(item,currency){
  const selected=normalizeCurrencyCode(currency);const unitPrices=item&&item.unit_prices&&typeof item.unit_prices==='object'?item.unit_prices:{};
  if(selected&&Object.prototype.hasOwnProperty.call(unitPrices,selected))return {unit_price:Number(unitPrices[selected]),has_unit_price:true,currency:selected};
  if(Object.keys(unitPrices).length)return {unit_price:0,has_unit_price:false,currency:selected};
  const fallbackCurrency=normalizeCurrencyCode(item&&item.currency);
  const hasFallback=!!(item&&item.has_unit_price!==false&&item.unit_price!==undefined&&item.unit_price!==null);
  if(hasFallback&&(!fallbackCurrency||!selected||fallbackCurrency===selected))return {unit_price:Number(item.unit_price)||0,has_unit_price:true,currency:fallbackCurrency||selected};
  return {unit_price:0,has_unit_price:false,currency:selected};
}
function parseSupplierInvoiceWorkbook(workbook,XLSX){
  const found=findSupplierInvoiceSheet(workbook,XLSX);
  if(!found)return null;
  return parseSupplierInvoiceRows(found.rows,found.header,found.sheetName);
}
function buildEanSkuIndex(skuRows){
  const index=new Map();
  (skuRows||[]).forEach(row=>{
    const ean=normalizeEan(row&& (row.barcode||row.ean_code||row.ean));
    const sku=String(row&&row.sku_code||'').trim();
    if(!ean||!sku)return;
    if(!index.has(ean))index.set(ean,[]);
    const matches=index.get(ean);
    if(!matches.some(value=>normalizeModel(value)===normalizeModel(sku)))matches.push(sku);
  });
  return index;
}
function buildSkuCodeIndex(skuRows){
  const index=new Map();
  (skuRows||[]).forEach(row=>{
    const sku=String(row&&row.sku_code||'').trim();
    if(sku)index.set(normalizeModel(sku),sku);
  });
  return index;
}
function mapSupplierInvoiceItemsToSkus(invoiceItems,skuRows){
  const eanIndex=buildEanSkuIndex(skuRows);
  const skuCodeIndex=buildSkuCodeIndex(skuRows);
  return (invoiceItems||[]).map(item=>{
    const ean=normalizeEan(item&&item.ean_code);
    const model=String(item&&item.model||'').trim();
    let skuCode='';
    let matchStatus='unmatched';
    let matchMethod='';
    if(ean){
      const matches=eanIndex.get(ean)||[];
      if(matches.length===1){skuCode=matches[0];matchStatus='matched';matchMethod='EAN匹配';}
      else if(matches.length>1){matchStatus='ambiguous_ean';matchMethod='EAN重复';}
      else{matchStatus='ean_not_found';matchMethod='EAN未匹配';}
    }else{
      const exact=skuCodeIndex.get(normalizeModel(model));
      if(exact){skuCode=exact;matchStatus='matched';matchMethod='内部SKU精确匹配';}
    }
    return {...item,sku_code:skuCode,match_status:matchStatus,match_method:matchMethod};
  });
}
function resolveEanAgainstCI(ean,eanIndex,ciSkuSet){
  const matches=eanIndex.get(ean)||[];
  if(matches.length===1)return matches[0];
  if(matches.length>1){
    const inCi=matches.filter(sku=>ciSkuSet.has(normalizeModel(sku)));
    if(inCi.length===1)return inCi[0];
    return '';
  }
  return '';
}
function mapPackingListItemsToSkus(plItems,invoiceItems,skuRows,ciItems){
  const eanIndex=buildEanSkuIndex(skuRows);
  const skuCodeIndex=buildSkuCodeIndex(skuRows);
  const ciSkuSet=new Set((ciItems||[]).map(item=>normalizeModel(item&&item.sku_code)).filter(Boolean));
  const modelEanIndex=new Map();
  (invoiceItems||[]).forEach(item=>{
    const model=normalizeModel(item&&item.model);
    const ean=normalizeEan(item&&item.ean_code);
    if(!model||!ean)return;
    if(!modelEanIndex.has(model))modelEanIndex.set(model,new Set());
    modelEanIndex.get(model).add(ean);
  });
  return (plItems||[]).map(item=>{
    const sourceModel=String(item&& (item.source_model||item.sku_code)||'').trim();
    let ean=normalizeEan(item&&item.ean_code);
    let skuCode='';
    let matchStatus='unmatched';
    let matchMethod='';
    if(ean){
      skuCode=resolveEanAgainstCI(ean,eanIndex,ciSkuSet);
      const allMatches=eanIndex.get(ean)||[];
      if(skuCode){matchStatus='matched';matchMethod=allMatches.length>1?'PL EAN + 当前CI唯一匹配':'PL EAN匹配';}
      else if(allMatches.length>1){matchStatus='ambiguous_ean';matchMethod='PL EAN对应多个SKU';}
      else{matchStatus='ean_not_found';matchMethod='PL EAN未匹配';}
    }else{
      const exact=skuCodeIndex.get(normalizeModel(sourceModel));
      if(exact){
        skuCode=exact;
        matchMethod='SKU精确匹配';
        matchStatus=ciSkuSet.has(normalizeModel(exact))?'matched':'not_in_ci';
      }else{
        const eans=modelEanIndex.get(normalizeModel(sourceModel));
        if(eans&&eans.size===1){
          ean=Array.from(eans)[0];
          skuCode=resolveEanAgainstCI(ean,eanIndex,ciSkuSet);
          const allMatches=eanIndex.get(ean)||[];
          if(skuCode){matchStatus='matched';matchMethod=allMatches.length>1?'CI型号→EAN + 当前CI唯一匹配':'CI型号→EAN匹配';}
          else if(allMatches.length>1){matchStatus='ambiguous_ean';matchMethod='CI型号对应EAN有多个SKU';}
          else{matchStatus='ean_not_found';matchMethod='CI型号对应EAN未匹配SKU';}
        }else if(eans&&eans.size>1){
          matchStatus='ambiguous_model';
          matchMethod='CI中同一型号对应多个EAN';
        }else{
          matchStatus='unmatched';
          matchMethod='未找到EAN映射';
        }
      }
    }
    if(skuCode&&!ciSkuSet.has(normalizeModel(skuCode)))matchStatus='not_in_ci';
    return {
      ...item,
      source_model:sourceModel,
      ean_code:ean,
      sku_code:matchStatus==='matched'?skuCode:'',
      suggested_sku_code:skuCode,
      match_status:matchStatus,
      match_method:matchMethod
    };
  });
}
const api={
  normalizeHeader,normalizeModel,normalizeEan,parseNumber,normalizeCurrencyCode,selectSupplierInvoicePrice,
  findSupplierInvoiceSheet,parseSupplierInvoiceRows,parseSupplierInvoiceWorkbook,
  buildEanSkuIndex,mapSupplierInvoiceItemsToSkus,mapPackingListItemsToSkus
};
root.SupplierDocImportParser=api;
if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
