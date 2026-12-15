'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const server=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
const start=server.indexOf("app.get('/api/proforma-invoices',");
const end=server.indexOf("app.get('/api/proforma-invoices/:id'",start);
assert.ok(start>=0&&end>start);
const rows=[
 {id:'cancel',pi_status:'cancelled',domestic_ci_id:'ci',_list_has_ci:1,_list_has_pl:1,need_deposit:0},
 {id:'domestic',pi_status:'pending',domestic_ci_id:'ci',_list_has_ci:0,_list_has_pl:1,need_deposit:0},
 {id:'ci',pi_status:'pending',_list_has_ci:1,_list_has_pl:1,need_deposit:0},
 {id:'pl',pi_status:'pending',_list_has_ci:0,_list_has_pl:1,deposit_payment_status:'paid',need_deposit:0},
 {id:'paid',pi_status:'pending',_list_has_ci:0,_list_has_pl:0,deposit_payment_status:'paid',need_deposit:1},
 {id:'cash',pi_status:'pending',_list_has_ci:0,_list_has_pl:0,paid_deposit:'0.01',need_deposit:1},
 {id:'open',pi_status:'pending',_list_has_ci:0,_list_has_pl:0,need_deposit:0,confirmed_qty_sum:10,shipped_qty_sum:2}
];
for(const driver of ['pg','sqlite'])test('PI list '+driver+' performs at most two reads and preserves lock and payment precedence',async()=>{
 let handler,calls=[],pool=0,body;
 const read=(sql,params)=>{calls.push({sql,params});if(sql.includes('FROM proforma_invoices pi'))return rows;if(sql.includes('GROUP BY pai.source_id'))return [{source_id:'paid',paid_minor:1,payable_minor:100,payable_paid:1},{source_id:'cash',paid_minor:1,payable_minor:100,payable_paid:0}];throw Error(sql);};
 const ctx={process:{env:{DB_DRIVER:driver}},app:{get(_u,_p,h){handler=h;}},requireApiPermission:()=>()=>{},asyncHandler:f=>f,n:v=>Number(v)||0,withAsyncPoolClient:async fn=>{pool++;return fn(async(sql,params)=>read(sql,params));},query:(sql,params)=>{assert.equal(driver,'sqlite');return {rows:read(sql,params)};},getPILockReason:()=>{throw Error('N+1 query');}};
 vm.runInNewContext(server.slice(start,end),ctx);
 await handler({query:{keyword:'NETAC'}},{json(v){body=v;}});
 assert.equal(calls.length,2);assert.equal(pool,driver==='pg'?1:0);
 assert.match(calls[0].sql,/cii\.pi_id = pi\.id/);assert.match(calls[0].sql,/ci\.ci_status != 'cancelled'/);assert.deepEqual(Array.from(calls[0].params),['%NETAC%','%NETAC%']);
 assert.deepEqual(Array.from(body,r=>r.lock_reason),['已作废','已生成CI','已生成CI','已生成PL','已付定金','已付定金','']);
 assert.equal(body[4].deposit_paid,true);assert.equal(body[5].deposit_paid,false);assert.equal(body[6].deposit_paid,true);
 assert.ok(body.every(r=>!('_list_has_ci' in r)&&!('_list_has_pl' in r)));
 calls=[];await handler({query:{ship_status:'partial_shipped'}},{json(v){body=v;}});assert.equal(calls.length,1);assert.equal(body.length,1);assert.equal(body[0].id,'open');
});
test('PI frontend keeps table on failure and guards stale requests',()=>{
 const ui=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
 const a=ui.slice(ui.indexOf('function piListStatus('),ui.indexOf("let _piKeyword"));
 assert.match(a,/host\._piListPending/);assert.match(a,/if\(!active\(\)\)return/);
 assert.match(a,/if\(active\(\)\)\{piListStatus\(host,'error'\)/);assert.match(a,/retry\.addEventListener\('click'/);
});
