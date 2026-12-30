'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
const ui=fs.readFileSync(path.join(root,'po-plan-ui.js'),'utf8');
const extract=(source,startMarker,endMarker)=>{const start=source.indexOf(startMarker),end=source.indexOf(endMarker,start);assert.ok(start>=0&&end>start,'export function anchors must exist');return source.slice(start,end);};
const appExport=extract(app,'async function exportPO(id){','// ==================== 单据作废 / 删除');
const planExport=extract(ui,'async function exportPOPlan(id,button){','function drawPOPlan(data){');
for(const [name,source] of [['PO management',appExport],['PO plan',planExport]]){
  assert.match(source,/export\.ci\.field/);
  assert.match(source,/export\.ci\.value/);
  assert.match(source,/const infoRows=\[\[/);
  assert.match(source,/detailRows=\[\['SKU',quantityLabel\]\]/);
  assert.match(source,/aoa_to_sheet\(rows\)/);
  assert.match(source,/ws\['!cols'\]=Array\.from/);
  assert.match(source,/Math\.min\(60,width\)/);
  assert.doesNotMatch(source,/json_to_sheet\(infoRows\)/);
}
assert.match(appExport,/t\('app\.891','PO编号'\)/);
assert.match(planExport,/L\('export\.field\.po_no','PO编号'\)/);
console.log('po-export-layout: PASS (shared two-column layout and bilingual auto-fit widths)');

const filename=require('node:vm').runInNewContext(extract(app,'function poExportFilename(po){','async function exportPO(id){')+';poExportFilename');
for(const source of [appExport,planExport])assert.ok(source.includes('XLSX.writeFile(wb,poExportFilename(po))'));
for(const brand of ['Netac','Redragon','GoPro','']){
  const po=Object.freeze({brand,po_no:'PO-20261230-ID-04638934'});
  assert.equal(filename(po),brand?'PO-'+brand+'-20261230-ID-04638934.xlsx':'PO-20261230-ID-04638934.xlsx');
}
assert.equal(filename({brand:'A/B',po_no:'123'}),'PO-A-B-123.xlsx');
