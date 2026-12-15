'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
function section(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return src.slice(i,j);}
test('reusable formatters match original number rendering for every precision, including fractional inputs',()=>{
 const ctx={};vm.runInNewContext([section('const psNumberFormatters=','function forecastAverageLabel'),section('function formatAmountInput','const _psFieldCategoriesCache')].join('\n'),ctx);
 for(const p of [0,1,2,3,4,5,6,2.5,undefined,'',-1,7]){
  const places=Number.isFinite(Number(p))?Math.max(0,Math.min(6,Number(p))):2;
  for(const v of [0,-0,1.005,-12345.6789,123456789,0.00001,'12345.678',null,'','bad',Infinity]){
   const n=Number(v);const valid=v!=null&&v!==''&&Number.isFinite(n);
   assert.equal(ctx.formatAmountInput(v,p),valid?n.toLocaleString('en-US',{maximumFractionDigits:places}):'');
   assert.equal(ctx.fmt(v),valid?n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—');
   if(valid)assert.equal(ctx.psFormatNumber(n,places,places),n.toLocaleString('en-US',{minimumFractionDigits:places,maximumFractionDigits:places}));
  }
 }
 assert.ok(vm.runInNewContext('psNumberFormatters.size',ctx)<=14);
});
function setup(){
 const rows=[[1,20,3],[2,10,2],[3,30,1]].map(vals=>({dataset:{},children:vals.map(v=>({getAttribute:()=>String(v)}))}));
 let moves=0;
 const tbody={querySelectorAll:()=>rows.slice(),appendChild(fragment){moves+=fragment.rows.length;rows.splice(0,rows.length,...fragment.rows);}};
 const head={cells:[]};
 function header(){
  const th={classList:{contains:()=>false,add(){}},style:{},title:'',querySelector(sel){return sel==='.ps-sort-indicator'?this.indicator:null;},appendChild(node){this.indicator=node;},setAttribute(k,v){this[k]=v;},addEventListener(_name,fn){this.click=fn;}};
  Object.defineProperty(th,'cellIndex',{get:()=>head.cells.indexOf(th)});return th;
 }
 head.cells.push(header(),header(),header());
 const table={tBodies:[tbody],tHead:{rows:[head]}},container={querySelector:()=>table};
 const ctx={document:{createDocumentFragment:()=>({rows:[],appendChild(row){this.rows.push(row);}}),createElement:()=>({style:{}})},tr:k=>k};
 vm.runInNewContext("var _psTableSort=new WeakMap(); const psSortCollator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});\n"+section('function psSortCellValue(td)','function psDirtyCount()'),ctx);
 ctx.initPriceSystemTableSort(container);
 return {ctx,head,rows,table,get moves(){return moves;}};
}
test('already sorted rows and default order avoid DOM writes; changed order is stable',()=>{
 const h=setup();h.ctx.psApplyTableSort(h.table,0,'asc');assert.equal(h.moves,0);
 h.ctx.psApplyTableSort(h.table,0,'desc');assert.equal(h.moves,3);assert.deepEqual(h.rows.map(r=>r.children[0].getAttribute()),['3','2','1']);
 h.ctx.psApplyTableSort(h.table,0,'desc');assert.equal(h.moves,3);
 h.ctx.psApplyTableSort(h.table,0,'none');assert.equal(h.moves,6);assert.deepEqual(h.rows.map(r=>r.children[0].getAttribute()),['1','2','3']);
});
test('header uses its current cell index after another column is hidden or restored',()=>{
 const h=setup();const [first,second,third]=h.head.cells;
 const event={target:{closest:()=>null}};
 h.head.cells.splice(0,1);h.rows.forEach(r=>{r.hidden=r.children.shift();});
 second.click(event);assert.deepEqual(h.rows.map(r=>r.children[0].getAttribute()),['30','20','10']);assert.equal(second['aria-sort'],'descending');
 second.click(event);assert.deepEqual(h.rows.map(r=>r.children[0].getAttribute()),['10','20','30']);
 second.click(event);assert.deepEqual(h.rows.map(r=>r.children[0].getAttribute()),['20','10','30']);
 h.head.cells.unshift(first);h.rows.forEach(r=>r.children.unshift(r.hidden));
 third.click(event);assert.deepEqual(h.rows.map(r=>r.children[2].getAttribute()),['3','2','1']);
});
