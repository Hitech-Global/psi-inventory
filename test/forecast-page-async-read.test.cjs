'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
const base='/api/replenishment-suggestions';
function section(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+a.length);assert.ok(i>=0&&j>i);return src.slice(i,j);}
function route(url){const a="app.get('"+url+"',",i=src.indexOf(a),j=src.indexOf('\n}));',i);assert.ok(i>=0&&j>i);return src.slice(i,j+5);}
const code=[section('function withInventorySalesRead(', "app.get('/api/inventory',"),section('function applyLiveForecastInventory(', '// 复盘只读'),...['','/summary','/revision','/daily-sales','/sales-filter-options'].map(p=>route(base+p))].join('\n');
const plain=x=>JSON.parse(JSON.stringify(x));
function fixture(){return {sku_code:'A',country:'ID',target_warehouse:'W',sales_m1:1,sales_m2:2,sales_m3:3,sales_m4:4,avg_sales_4m:2.5,avg_sales_period:10,inv_row_id:'I',inv_available_qty:20,inv_in_transit_qty:10,inv_pi_confirmed_unshipped_qty:5,inv_po_unconfirmed_pi_qty:99,suggested_qty:6,lifecycle_status:'growth',risk_level:'缺货风险',sales_status:'慢销',risk_tags:[],last_inbound_date:'2026-12-01'};}
function harness(driver,delay){
 const routes=new Map(),calls=[];let sync=0,pools=0;
 function rows(sql,params){calls.push({sql,params:plain(params)});
   if(sql.includes('__internal_replenishment_data_revision')||params.includes('__internal_replenishment_data_revision'))return [{value:'123'}];
   if(sql.includes('sales_stats_days'))return [{value:'90'}];
   if(sql.includes('SELECT rs.*'))return [fixture()];
   if(sql.includes('normalized_order_date'))return [{sku_code:'A',normalized_order_date:'2026-12-01',qty:4}];
   if(sql.includes('AS platform_store'))return [{platform_store:'Store'}];
   if(sql.includes('AS platform FROM sales_records'))return [{platform:'Shopee'}];
   throw Error('Unexpected query '+sql);
 }
 const ctx={app:{get(url,perm,fn){routes.set(url,{perm,fn});}},requireApiPermission:p=>p,asyncHandler:f=>f,process:{env:{DB_DRIVER:driver}},
 query(sql,params){sync++;if(driver==='pg')throw Error('synchronous PG read');return {rows:rows(sql,params)};},
 withAsyncPoolClient:async fn=>{pools++;return fn(async(sql,params)=>{if(delay)await delay;return rows(sql,params);});},
 appendConsignmentExclusion(sql,params){params.push('CONSIGNMENT');return sql+(sql.includes('WHERE')?' AND ':' WHERE ')+'rs.target_warehouse <> ?';},
 buildReplenishmentDataScopeFilter(){return {sql:' AND rs.country IN (?)',params:['ID']};},
 buildSalesDataScopeFilter(){return {sql:' AND country IN (?)',params:['ID']};},
 buildSalesPlatformStoreFilter(){return {sql:' AND platform = ?',params:['Shopee']};},
 normalizeRiskTags:x=>x||[],slimReplenishmentRow:x=>x,forecastDisplayT:(_lang,v)=>v,
 shiftYmdDate(date,n){const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);},
 salesOrderDateExpr:col=>col,buildDailySalesMetrics:()=>({last_7_days:4,last_14_days:4,last_30_days:4,avg_daily_sales:1,trend:'flat'}),
 projectDailySalesRow:(sku,daily,...rest)=>({...sku,daily,metrics:rest})};
 vm.runInNewContext(code,ctx);
 return {calls,get sync(){return sync;},get pools(){return pools;},async get(url,query={}){let body;const headers={};const r=routes.get(url);await r.fn({query,i18nLang:'zh'},{set(k,v){headers[k]=v;},json(v){body=plain(v);}});return {body,headers,perm:r.perm};}};
}
test('forecast primary and summary reads preserve filters, pool quantities, turnover and suggestion output',async()=>{
 const pg=harness('pg'),sq=harness('sqlite'),filters={country:'ID',warehouse:'W',brand:'Netac',keyword:'A',sales_status:'慢销',lifecycle_status:'growth'};
 for(const suffix of ['', '/summary']){
  const p=await pg.get(base+suffix,filters),s=await sq.get(base+suffix,filters);assert.deepEqual(p,s);assert.equal(p.perm,'replenishment_view');
  if(!suffix){assert.equal(p.body[0].total_inventory_pool,35);assert.equal(p.body[0].po_unconfirmed_pi_qty,99);assert.equal(p.body[0].suggested_qty,6);}
  else{assert.equal(p.body.totalPool,35);assert.equal(p.body.totalSalesPeriod,30);assert.equal(p.body.avgSalesPeriod,10);assert.equal(p.body.currentInventoryTurnover,2);assert.equal(p.body.afterOrderTurnover,3.5);assert.equal(p.body.needReplenish,1);}
 }
 assert.deepEqual(pg.calls,sq.calls);assert.equal(pg.sync,0);assert.equal(sq.sync,3);
 assert.deepEqual(pg.calls[0].params,['ID','W','Netac','%A%','%A%','慢销','growth','CONSIGNMENT','ID']);
});
test('daily sales, platform/store options and uncached revision retain identical SQL and results',async()=>{
 const pg=harness('pg'),sq=harness('sqlite');
 for(const [suffix,query] of [['/daily-sales',{country:'ID',tab:'online',start:'2026-12-01',end:'2026-12-02'}],['/sales-filter-options',{country:'ID',platform:'Shopee'}],['/revision',{}]]){
  const p=await pg.get(base+suffix,query),s=await sq.get(base+suffix,query);assert.deepEqual(p,s);
  if(suffix==='/daily-sales'){assert.deepEqual(p.body.dates,['2026-12-01','2026-12-02']);assert.deepEqual(p.body.skus[0].daily,[4,0]);}
  if(suffix==='/sales-filter-options')assert.deepEqual(p.body,{platforms:['Shopee'],stores:['Store']});
  if(suffix==='/revision'){assert.equal(p.body.revision,'123');assert.equal(p.headers['Cache-Control'],'private, no-store, max-age=0');}
 }
 assert.deepEqual(pg.calls,sq.calls);assert.equal(pg.sync,0);assert.equal(sq.sync,5);
 assert.match(pg.calls[1].sql,/is_valid_order = 1.*线上.*platform = \?.*country IN/);
 assert.match(pg.calls[3].sql,/GROUP BY LOWER\(TRIM\(platform_store\)\)/);
});
test('forecast list releases event loop while PG read is pending',async()=>{
 let release;const gate=new Promise(r=>{release=r;});const h=harness('pg',gate);
 let done=false;const p=h.get(base).then(()=>{done=true;});await new Promise(r=>setImmediate(r));assert.equal(done,false);assert.equal(h.sync,0);release();await p;assert.equal(done,true);
});
