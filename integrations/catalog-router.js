'use strict';
const {randomUUID} = require('node:crypto');
const {IntegrationError} = require('./catalog-service');

// Dedicated router only. It is intentionally NOT mounted on the production app.
// authenticate must validate a service token independently of browser sessions.
function createCatalogRouter({express, authenticate, catalog, stockCost, sales, procurement, applicableWac, orderDate, audit = () => {}, maxConcurrent = 8} = {}) {
  if (!express || typeof authenticate !== 'function' || typeof catalog?.searchSku !== 'function' ||
      typeof catalog?.getSkuDetail !== 'function' || typeof audit !== 'function' ||
      !Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 64) throw new TypeError('invalid integration dependencies');
  if(stockCost!==undefined && (typeof stockCost?.getInventory!=='function'||typeof stockCost?.getConfirmedWacHistory!=='function')) throw new TypeError('invalid stock cost service');
  if(sales!==undefined && typeof sales?.getSalesSummary!=='function') throw new TypeError('invalid sales service');
  if(procurement!==undefined && ['getPurchasePipeline','listPurchaseHistory','listShipmentBatches'].some(k=>typeof procurement?.[k]!=='function')) throw new TypeError('invalid procurement service');
  if(orderDate!==undefined && typeof orderDate?.getOrderDate!=='function')throw new TypeError('invalid order date service');
  const router = express.Router();
  let inFlight = 0;
  router.use((req,res,next) => {
    res.set('Cache-Control','private, no-store');
    res.set('X-Content-Type-Options','nosniff');
    res.locals.integrationRequestId = randomUUID();
    res.set('X-Request-Id',res.locals.integrationRequestId);
    next();
  });
  function reject(res, status, code) {
    return res.status(status).json({error:{code,request_id:res.locals.integrationRequestId}});
  }
  function endpoint(operation, parse, invoke, method = 'GET') {
    return async (req,res) => {
      if (req.method !== method) {res.set('Allow',method);return reject(res,405,'METHOD_NOT_ALLOWED');}
      if (inFlight >= maxConcurrent) {res.set('Retry-After','1');return reject(res,503,'BUSY');}
      inFlight++;
      const start = Date.now();
      let grant, status=500, code='INTERNAL_ERROR';
      try {
        grant = await authenticate(req.get('Authorization'));
        const result = await invoke(grant,parse(req));
        status=200;code='OK';
        return res.json({data:result,request_id:res.locals.integrationRequestId});
      } catch (err) {
        if (err instanceof IntegrationError && [400,401,403,404,409].includes(err.status)) {status=err.status;code=err.code;}
        if (status===401) res.set('WWW-Authenticate','Bearer');
        return reject(res,status,code);
      } finally {
        inFlight--;
        // Do not log raw authorization, URL, query arguments, response or exception.
        try { await audit({request_id:res.locals.integrationRequestId,operation,client_id:grant?.client_id ?? null,status,code,duration_ms:Date.now()-start}); } catch (_) {}
      }
    };
  }
  function queryFields(req, allowed) {
    const q=req.query;
    if(Object.keys(q).some(k=>!allowed.includes(k)||typeof q[k]!=='string')) throw new IntegrationError('INVALID_INPUT',400);
    return q;
  }
  function integer(value) {
    if(value===undefined) return undefined;
    if(!/^\d{1,5}$/.test(value)) throw new IntegrationError('INVALID_INPUT',400);
    return Number(value);
  }
  router.all('/skus',endpoint('search_sku',req=>{
    const q=queryFields(req,['keyword','brand','limit','offset']);
    return {keyword:q.keyword,brand:q.brand,limit:integer(q.limit),offset:integer(q.offset)};
  },(g,a)=>catalog.searchSku(g,a)));
  if(typeof catalog.listSkuSnapshot==='function')router.all('/catalog/snapshot',endpoint('list_sku_snapshot',req=>{
    const q=queryFields(req,['brand','after','limit']);
    return {brand:q.brand,after:q.after,limit:integer(q.limit)};
  },(g,a)=>catalog.listSkuSnapshot(g,a)));
  router.all('/skus/:sku_code',endpoint('get_sku_detail',req=>{
    const q=queryFields(req,['brand']);
    return {sku_code:req.params.sku_code,brand:q.brand};
  },(g,a)=>catalog.getSkuDetail(g,a)));
  if(stockCost){
    function locationArgs(req,paginated){
      const q=queryFields(req,paginated?['brand','country','warehouse','limit','offset']:['brand','country','warehouse']);
      const args={sku_code:req.params.sku_code,brand:q.brand,country:q.country,warehouse:q.warehouse};
      if(paginated){args.limit=integer(q.limit);args.offset=integer(q.offset);}
      return args;
    }
    router.all('/inventory/:sku_code',endpoint('get_inventory',req=>locationArgs(req,false),(g,a)=>stockCost.getInventory(g,a)));
    router.all('/wac/history/:sku_code',endpoint('get_confirmed_wac_history',req=>locationArgs(req,true),(g,a)=>stockCost.getConfirmedWacHistory(g,a)));
  }
  if(applicableWac)router.all('/wac/applicable/:sku_code',endpoint('get_applicable_wac',req=>({...queryFields(req,['brand','country','warehouse','as_of_date']),sku_code:req.params.sku_code}),(g,a)=>applicableWac.getApplicableWac(g,a)));
  if(sales){
    if(typeof sales.getRateSales==='function')router.all('/sales/rate-quantities',endpoint('get_rate_sales',req=>queryFields(req,['brand','country','start','end']),(g,a)=>sales.getRateSales(g,a)));
    router.all('/sales/summary/:sku_code',endpoint('get_sales_summary',req=>{
      const q=queryFields(req,['brand','country','start','end','tab','platform','platform_store']);
      return {...q,sku_code:req.params.sku_code};
    },(g,a)=>sales.getSalesSummary(g,a)));
  }
  if(orderDate){
    // POST is read-only; order references stay out of URL/access logs.
    router.all('/sales/order-date',express.json({limit:'4kb',strict:true}),endpoint('get_order_date',req=>{
      if(!req.is('application/json')||!req.body||Object.keys(req.query).length)throw new IntegrationError('INVALID_INPUT',400);
      return req.body;
    },(g,a)=>orderDate.getOrderDate(g,a),'POST'));
  }
  if(procurement){
    const args=(req,paginated,history=false)=>{
      const q=queryFields(req,['brand','country','warehouse',...(paginated?['limit','offset']:[]),...(history?['kind']:[])]);
      return {...q,sku_code:req.params.sku_code,...(paginated?{limit:integer(q.limit),offset:integer(q.offset)}:{})};
    };
    router.all('/procurement/pipeline/:sku_code',endpoint('get_purchase_pipeline',req=>args(req,false),(g,a)=>procurement.getPurchasePipeline(g,a)));
    router.all('/procurement/history/:sku_code',endpoint('list_purchase_history',req=>args(req,true,true),(g,a)=>procurement.listPurchaseHistory(g,a)));
    router.all('/procurement/shipments/:sku_code',endpoint('list_shipment_batches',req=>args(req,true),(g,a)=>procurement.listShipmentBatches(g,a)));
  }
  router.use((req,res)=>reject(res,404,'NOT_FOUND'));
  router.use((err,req,res,next)=>{
    if(res.headersSent) return next(err);
    return reject(res,err instanceof URIError?400:500,err instanceof URIError?'INVALID_INPUT':'INTERNAL_ERROR');
  });
  return router;
}
module.exports = {createCatalogRouter};

