'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=p=>fs.readFileSync(require('path').join(__dirname,'..',p),'utf8');
const server=read('quotation-server.js');
let ledger;
const queries=[];
vm.runInNewContext(server.slice(server.indexOf('  // Read the invoice lines'),server.indexOf("  app.get('/api/quotation-management/sku")),{
 app:{get:(path,auth,h)=>{ledger=h}},requireApiPermission:k=>assert.equal(k,'quotation_view'),asyncHandler:x=>x,
 activeSkuJoinSql:'',activeSkuWhereSql:'1=1',query:sql=>{queries.push(sql);return {rows:[]}}
});
let body;
const res={set(){},json(v){body=v}};
ledger({currentUserPermissions:['ci_view']},res);assert(body.legacy);
ledger({currentUserPermissions:['ci_view','ci_amount_view'],currentUserDataScope:{countries:['ID']}},res);assert(body.legacy);
assert.equal(queries.length,0);
ledger({currentUserPermissions:['ci_view','ci_amount_view']},res);
assert.equal(queries.length,2);assert(queries.every(q=>/^SELECT/.test(q)));assert.match(queries[0],/ci-auto-redragon/);assert.match(queries[1],/historical_commercial_invoice_items/);
const src=read('quotation-management.js');
const nodes={};
function node(id){return nodes[id]??={value:'',dataset:{},querySelectorAll(){return []},classList:{remove(){},contains(){return false}}}}
const context={template(){},importModal(){},window:{api:async()=>({}),hasPermission:()=>true},document:{addEventListener(){},querySelector:node},localStorage:{getItem(){},setItem(){}},console};
vm.runInNewContext(src.slice(src.indexOf('let BRAND_OPTIONS'),src.indexOf('function css()'))+src.slice(src.indexOf('let ledgerKeys;'),src.indexOf('window.refreshQuotationManagement=')),context);
const make=(doc,region,p,d,cur='RMB')=>({sku:'EXAMPLE',brand:'Test',doc,region,p,d,qty:10,cur,num:'CI-'+doc});
const lines=[make('a','马来西亚',87,'2026-12-08'),make('b','TH',55.7,'2026-11-27'),make('c','泰国',55.13,'2026-07-17'),make('d','MY',52.5,'2026-04-14'),make('e','MY',5,'2026-06-12','USD')];
const root={};context.openLedger(root,{lines,quotes:[]});
assert(Math.abs(lines[0].delta-65.7142857)<0.0001);assert.equal(lines[4].delta,undefined);
const click=dataset=>node('#ql').onclick({target:{closest:()=>({dataset})}});
click({key:'test|EXAMPLE'});assert.match(node('#ql .side').innerHTML,/65.71%/);
node('#market').value='TH';node('#market').onchange();click({key:'test|EXAMPLE'});
assert.match(node('#ql .side').innerHTML,/1.03%/);assert.doesNotMatch(node('#ql .side').innerHTML,/CI-a/);
click({tab:'down'});assert.doesNotMatch(node('#grid').innerHTML,/data-key/);
console.log('quotation ledger OK');
