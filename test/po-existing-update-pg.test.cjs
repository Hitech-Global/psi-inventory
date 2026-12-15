'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Client}=require('pg');
const {_normalizeSql}=require('../db-pg');
const src=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
const start=src.indexOf('function writePOExistingRows('),end=src.indexOf('function poHasNoncancelledPI(',start);
assert.ok(start>=0&&end>start);
const ctx={};vm.runInNewContext(src.slice(start,end),ctx);
const schema="(id TEXT PRIMARY KEY, po_id TEXT NOT NULL, sku_code TEXT NOT NULL, po_qty INTEGER DEFAULT 0, unit_price NUMERIC(18,4), po_amount NUMERIC(18,4), transferred_pi_qty INTEGER DEFAULT 0, untransferred_pi_qty INTEGER DEFAULT 0, forecast_turnover_months DOUBLE PRECISION, remark TEXT, quote_unit_price NUMERIC(18,4), price_source TEXT)";
test('real PostgreSQL: typed bulk updates equal sequential legacy writes including preserved quote and PI columns',async()=>{
 const client=new Client({connectionString:process.env.PO_TEST_DATABASE_URL});
 await client.connect();
 try{
  await client.query('CREATE TEMP TABLE purchase_order_items '+schema);
  const samples=[
   [5,2.125,10.625,2,2.5,'keep','a'],
   [0,0,0,0,0,'','b'],
   [123,0.1234,123*0.1234,120,1.23456789,'印尼 / quote \u0027','c'],
   [100,12345678.1234,1234567812.34,99,7.25,'large','d'],
   [-1,1.2345,-1.2345,-1,-0.25,'negative test','e'],
  ];
  const original=async()=>{
   await client.query('TRUNCATE purchase_order_items');
   for(const r of samples)await client.query("INSERT INTO purchase_order_items(id,po_id,sku_code,transferred_pi_qty,quote_unit_price,price_source) VALUES($1,'PO',$1,3,9.8765,'quotation')",[r[6]]);
  };
  const select=async()=> (await client.query('SELECT * FROM purchase_order_items ORDER BY id')).rows;
  const apply=async(pg)=>{
   const calls=[];ctx.writePOExistingRows(samples,(sql,params)=>calls.push({sql,params}),pg);
   for(const c of calls)await client.query(_normalizeSql(c.sql),c.params);
   return {rows:await select(),count:calls.length};
  };
  assert.ok(samples.every(row=>ctx.canBatchPOExistingRow(row)));
  await original();const expected=await apply(false);
  await original();const actual=await apply(true);
  assert.equal(expected.count,5);assert.equal(actual.count,1);assert.deepEqual(actual.rows,expected.rows);
  assert.ok(actual.rows.every(r=>r.transferred_pi_qty===3&&r.quote_unit_price===9.8765&&r.price_source==='quotation'));
 }finally{await client.end();}
});
