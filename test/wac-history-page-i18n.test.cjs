const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const app = fs.readFileSync(path.join(root,'app.js'),'utf8');
const dictionary = fs.readFileSync(path.join(root,'i18n.js'),'utf8');
const boxes = {};
const document = {documentElement:{},querySelectorAll:()=>[],getElementById:id=>boxes[id]||(boxes[id]={})};
const window = {};
vm.runInNewContext(dictionary,{window,document,localStorage:{getItem:()=>null}});
const country = app.slice(app.indexOf('function countryLabel('),app.indexOf('// ==================== CI 入库状态展示层派生'));
const section = app.slice(app.indexOf('function _wacMatrixMultiMarkup'),app.indexOf('async function renderInbound()'));
let modal = '';
const context = {window,document,t:window.t,getLang:window.getLang,esc:String,openModal:(...args)=>{modal=args.join(' ');}};
vm.createContext(context);
vm.runInContext(country+section,context);
const base={sku_code:'SKU1',brand:'Netac',country:'印度尼西亚',warehouse:'Bekasi',local_currency:'IDR',rmb_to_local_rate:2300};
const rows=[{...base,last_inbound_date:'2026-11-01',confirmed_at:'2026-11-02',new_avg_cost:100},{...base,last_inbound_date:'2026-12-01',confirmed_at:'2026-12-02',new_avg_cost:80,source_type:'historical_import',effective_end_date:'2026-12-31'}];
const noHan = text=>assert.ok(!/[\u4e00-\u9fff]/.test(text),'unexpected Chinese in localized output: '+text);
const numericSnapshots = [], payloadSnapshots = [];
for (const lang of ['zh','en','id']) {
  window.I18N.lang=lang;
  const filter=context._wacMatrixMultiMarkup('brand',window.t('wac.matrix.all_brands','全部品牌'));
  const calendar=context._wacHistoryCalendarMonthMarkup(new Date(2026,11,1),'left','','');
  const model=context._wacHistoryMatrixExportModel(rows,{countries:['印度尼西亚']});
  assert.equal(model.groups.length,1);
  assert.equal(model.rows[0][4],'80.00 IDR');
  assert.match(model.rows[0][5],/-20.00%/);
  numericSnapshots.push(JSON.stringify([model.rows[0][4],model.rows[0][5],model.rows[0][6],model.dates]));
  context.openWacHistoryImport();
  window._wacHistoryImportData=[{...base,_rowNum:2,new_avg_cost:80,last_inbound_date:'2026-12-01',_errors:[]}];
  window._wacHistoryImportPrecheck={ok:true,valid_count:1,duplicate_count:0,warnings:[]};
  context.renderWacHistoryImportPreview();
  context.renderWacHistoryImportStatus();
  payloadSnapshots.push(JSON.stringify(context._wacHistoryImportPayload()));
  if(lang!=='zh') {
    noHan(filter+calendar+JSON.stringify(model.headers)+JSON.stringify(model.rows));
    noHan(modal+boxes['wac-history-import-preview'].innerHTML+boxes['wac-history-import-status'].innerHTML);
  }
}
assert.equal(new Set(numericSnapshots).size,1,'language changes must not alter WAC values or dates');
assert.equal(new Set(payloadSnapshots).size,1,'language changes must not alter import payload');
console.log('WAC history i18n: three languages and numeric/import invariants passed');
