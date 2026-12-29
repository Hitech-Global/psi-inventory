'use strict';
module.exports=function installLedger({app,query,requireApiPermission,asyncHandler,activeSkuJoinSql,activeSkuWhereSql,primaryQuotationCategory}){
  // Read the invoice lines directly. The legacy last-cost projection is intentionally
  // excluded: importing these events into quotation_prices would change pricing.
  app.get('/api/quotation-management/ledger', requireApiPermission('quotation_view'), asyncHandler((req,res)=>{
    res.set('Cache-Control','private, no-store');
    const permissions=req.currentUserPermissions||[], scope=req.currentUserDataScope||{};
    const limited=req.currentUserRole!=='role_admin'&&!permissions.includes('*')&&
      ['countries','warehouses','brands'].some(k=>scope[k]?.length);
    if(limited||!permissions.includes('ci_view')||!(permissions.includes('*')||permissions.includes('ci_amount_view')))
      return res.json({legacy:true});
    const quotes=query(`SELECT sm.sku_code sku,sm.brand,sm.category,sm.model,q.product_type,
      q.quote_date d,q.currency cur,q.quote_price p,q.supplier_id vendor,q.supplier_part_no part,q.remark note
      FROM quotation_prices q ${activeSkuJoinSql} WHERE ${activeSkuWhereSql}
      AND COALESCE(q.import_batch_id,'') <> 'ci-auto-redragon'
      AND NOT (COALESCE(q.source_sheet,'')='CI' AND COALESCE(q.remark,'') LIKE 'CI自动同步%')
      ORDER BY q.quote_date DESC,q.updated_at DESC,q.id`,[]).rows;
    const lines=query(`SELECT ci.id doc,ci.ci_no num,ci.ci_date d,ci.country region,ci.currency cur,
      ci.brand,i.sku_code sku,i.shipped_qty qty,i.unit_price p,i.net_unit_price net,i.pi_no pi,ci.actual_arrival_date arrival,
      sm.category,sm.model,0 hist,i.id lineid
      FROM commercial_invoices ci JOIN commercial_invoice_items i ON i.ci_id=ci.id
      LEFT JOIN skus sm ON upper(trim(sm.sku_code))=upper(trim(i.sku_code)) AND lower(trim(sm.brand))=lower(trim(ci.brand))
      WHERE i.shipped_qty>0 AND lower(trim(coalesce(ci.ci_status,''))) NOT IN ('void','voided','cancelled','canceled','deleted')
      AND lower(trim(coalesce(ci.trade_mode,''))) NOT IN ('domestic','local','国内贸易')
      UNION ALL SELECT h.id,h.historical_ci_no,h.ci_date,h.country,h.currency,h.brand_name,i.sku_code,
      i.shipped_qty,i.unit_price,i.net_unit_price,i.pi_no,NULL,sm.category,sm.model,1,i.id
      FROM historical_commercial_invoices h JOIN historical_commercial_invoice_items i ON i.hci_id=h.id
      LEFT JOIN skus sm ON upper(trim(sm.sku_code))=upper(trim(i.sku_code)) AND lower(trim(sm.brand))=lower(trim(h.brand_name))
      WHERE i.shipped_qty>0 ORDER BY d DESC,hist,doc,lineid`,[]).rows;
    for(const row of quotes)row.category=primaryQuotationCategory(row.category,row.product_type);
    res.json({quotes,lines});
  }));
};
