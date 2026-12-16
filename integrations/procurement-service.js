'use strict';
const {IntegrationError}=require('./catalog-service');
const fail=(code,status)=>{throw new IntegrationError(code,status)};
function text(v){if(typeof v!=='string'||!v.length||v.length>150||v!==v.trim()||v==='*')fail('INVALID_INPUT',400);return v}
function authorize(grant,args){
 if(!grant||!Array.isArray(grant.scopes)||!grant.scopes.includes('procurement:read')||!Array.isArray(grant.brands)||!Array.isArray(grant.locations))fail('FORBIDDEN',403);
 const sku=text(args?.sku_code),brand=text(args?.brand).toLowerCase(),country=text(args?.country),warehouse=text(args?.warehouse);
 if(!grant.brands.includes(brand)||!grant.locations.some(l=>l&&l.country===country&&l.warehouse===warehouse))fail('FORBIDDEN',403);
 return [sku,country,warehouse,brand];
}
function paging(args){const limit=args.limit??20,offset=args.offset??0;if(!Number.isInteger(limit)||limit<1||limit>50||!Number.isInteger(offset)||offset<0||offset>5000)fail('INVALID_INPUT',400);return [limit,offset]}
function project(row,fields){return Object.fromEntries(fields.map(k=>[k,row[k]??null]))}
function page(rows,limit,offset,fields){return {items:rows.slice(0,limit).map(r=>project(r,fields)),has_more:rows.length>limit,next_offset:rows.length>limit&&offset+limit<=5000?offset+limit:null}}
const MASTER=" AND EXISTS (SELECT 1 FROM skus s WHERE s.sku_code=? AND LOWER(TRIM(s.brand))=?)";
function createProcurementService({read}={}){
 if(typeof read!=='function')throw new TypeError('read adapter required');
 return Object.freeze({
  // Materialized inventory facts, not a new PO/PI/CI calculation.
  async getPurchasePipeline(grant,args){
   const params=authorize(grant,args);
   const rows=await read("SELECT i.sku_code,i.country,i.warehouse,i.po_unconfirmed_pi_qty,i.pi_confirmed_unshipped_qty,i.in_transit_qty,i.updated_at FROM inventory i JOIN skus s ON s.sku_code=i.sku_code WHERE i.sku_code=? AND i.country=? AND i.warehouse=? AND LOWER(TRIM(s.brand))=? LIMIT 2",params);
   if(rows.length>1)fail('AMBIGUOUS_INVENTORY',409);
   if(!rows.length)return null;
   return {...project(rows[0],['sku_code','country','warehouse','po_unconfirmed_pi_qty','pi_confirmed_unshipped_qty','in_transit_qty','updated_at']),basis:'inventory_materialized'};
  },
  async listPurchaseHistory(grant,args){
   const [sku,country,warehouse,brand]=authorize(grant,args),[limit,offset]=paging(args);
   const kind=args.kind;
   if(kind!=='po'&&kind!=='pi')fail('INVALID_INPUT',400);
   const po=kind==='po';
   // PI destination fallback follows the existing inventory transit query.
   // Exact parent and master brand required; no supplier, monetary or attachment fields.
   const sql=po?
    "SELECT p.id AS document_id,p.po_no AS document_no,p.po_date AS document_date,p.po_status AS document_status,p.expected_delivery,i.id AS line_id,i.sku_code,i.po_qty,i.transferred_pi_qty FROM purchase_order_items i JOIN purchase_orders p ON p.id=i.po_id WHERE i.sku_code=? AND p.country=? AND p.target_warehouse=? AND LOWER(TRIM(p.brand))=?"+MASTER+" ORDER BY p.po_date DESC,p.id DESC,i.id DESC LIMIT ? OFFSET ?":
    "SELECT p.id AS document_id,p.pi_no AS document_no,p.pi_date AS document_date,p.pi_status AS document_status,p.expected_delivery,i.id AS line_id,i.sku_code,i.pi_confirmed_qty,i.shipped_qty FROM proforma_invoice_items i JOIN proforma_invoices p ON p.id=i.pi_id LEFT JOIN purchase_orders po ON p.related_po_id=po.id WHERE i.sku_code=? AND COALESCE(NULLIF(p.country,''),po.country)=? AND COALESCE(NULLIF(p.target_warehouse,''),po.target_warehouse)=? AND LOWER(TRIM(p.brand))=? AND (po.id IS NULL OR LOWER(TRIM(po.brand))=LOWER(TRIM(p.brand)))"+MASTER+" ORDER BY p.pi_date DESC,p.id DESC,i.id DESC LIMIT ? OFFSET ?";
   const rows=await read(sql,[sku,country,warehouse,brand,sku,brand,limit+1,offset]);
   return {kind,...page(rows,limit,offset,['document_id','document_no','document_date','document_status','expected_delivery','line_id','sku_code',...(po?['po_qty','transferred_pi_qty']:['pi_confirmed_qty','shipped_qty'])])};
  },
  // Batch PL quantities and recorded port ETA are facts, not net in-transit stock or warehouse ETA.
  async listShipmentBatches(grant,args){
   const [sku,country,warehouse,brand]=authorize(grant,args),[limit,offset]=paging(args);
   const sql="SELECT lb.id AS batch_id,lb.batch_no,ci.ci_no,lb.logistics_status,lb.transport_mode,lb.eta_date,lb.actual_arrival_date,lb.inbound_complete_date,SUM(pli.total_qty) AS batch_sku_qty FROM logistics_batches lb JOIN commercial_invoices ci ON ci.id=lb.related_ci_id JOIN packing_lists pl ON pl.logistics_batch_id=lb.id AND pl.related_ci_id=ci.id JOIN packing_list_items pli ON pli.pl_id=pl.id WHERE pli.sku_code=? AND lb.target_country=? AND lb.target_warehouse=? AND LOWER(TRIM(ci.brand))=? AND ci.country=? AND ci.target_warehouse=? AND ci.ci_status NOT IN ('cancelled')"+MASTER+" GROUP BY lb.id,lb.batch_no,ci.ci_no,lb.logistics_status,lb.transport_mode,lb.eta_date,lb.actual_arrival_date,lb.inbound_complete_date ORDER BY CASE WHEN lb.eta_date IS NULL OR lb.eta_date='' THEN 1 ELSE 0 END,lb.eta_date DESC,lb.id DESC LIMIT ? OFFSET ?";
   const rows=await read(sql,[sku,country,warehouse,brand,country,warehouse,sku,brand,limit+1,offset]);
   return {basis:'linked_pl_batch_quantity',eta_type:'recorded_port_eta',...page(rows,limit,offset,['batch_id','batch_no','ci_no','logistics_status','transport_mode','eta_date','actual_arrival_date','inbound_complete_date','batch_sku_qty'])};
  }
 });
}
module.exports={createProcurementService};
