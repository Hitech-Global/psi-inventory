'use strict';

const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const core = require('../assets/ci-inbound-export.js');

async function main() {
  assert.equal(core.normalizeCountry('泰国'), '泰国');
  assert.equal(core.normalizeCountry('Malaysia'), '马来西亚');
  assert.equal(core.normalizeCountry('Indonesia'), '');

  assert.equal(core.isSupportedCI({
    country: '泰国', target_warehouse: '至速仓', ci_status: 'shipped'
  }), true);
  assert.equal(core.isSupportedCI({
    country: '马来西亚', target_warehouse: '至速仓', ci_status: 'shipped'
  }), true);
  assert.equal(core.isSupportedCI({
    country: '泰国', target_warehouse: 'Bekasi Warehouse', ci_status: 'shipped'
  }), false);
  assert.equal(core.isSupportedCI({
    country: '泰国', target_warehouse: '至速仓', ci_status: 'cancelled'
  }), false);

  assert.deepEqual(core.parseCartonSpec('45 x 30 x 20 cm'), {
    length: 45, width: 30, height: 20
  });
  assert.deepEqual(core.parseCartonSpec('450*300*200mm'), {
    length: 45, width: 30, height: 20
  });
  assert.equal(core.parseCartonSpec('40pcs/carton'), null);

  const payload = {
    ci: { ci_no: 'HIT20261124-1A', country: '泰国' },
    items: [
      {
        sku_code: 'RDH541', cartons: 2, total_qty: 40, qty_per_carton: 20,
        gross_weight: 18.42, gross_weight_per_carton: 9.21,
        carton_spec: '', barcode: '6950376731395'
      },
      {
        sku_code: 'RDK515RGB', cartons: 110, total_qty: 1100, qty_per_carton: 10,
        gross_weight: 1225.4, gross_weight_per_carton: 11.14,
        carton_spec: '450*300*200mm', barcode: '6950376724595'
      }
    ]
  };
  const rows = core.buildDataRows(payload.items);
  assert.deepEqual(rows[0], [1, 2, '', '', '', '', 9.21, '6950376731395', 20]);
  assert.deepEqual(rows[1], [2, 110, '', 45, 20, 30, 11.14, '6950376724595', 10]);

  const workbook = await core.buildWorkbook(ExcelJS, payload);
  assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), ['入库明细', '说明']);
  const detail = workbook.getWorksheet('入库明细');
  assert.equal(detail.getCell('A1').value, 'Package NO./箱子序号');
  assert.equal(detail.getCell('E1').value, 'Package Height/箱子高度 (cm)');
  assert.equal(detail.getCell('F1').value, 'Package Weight/箱子宽度 (cm)');
  assert.equal(detail.getCell('H2').value, '6950376731395');
  assert.equal(detail.getCell('G2').value, 9.21);
  assert.equal(detail.getCell('D3').value, 45);
  assert.equal(detail.getCell('E3').value, 20);
  assert.equal(detail.getCell('F3').value, 30);
  assert.equal(detail.getCell('I3').value, 10);
  assert.equal(detail.getCell('A1').fill.fgColor.argb, 'FFFFFF00');
  assert.equal(detail.getRow(2).height, 17.25);
  assert.ok(detail.getCell('A1').note);
  assert.ok(workbook.getWorksheet('说明').getCell('B1').note);
  assert.equal(workbook.getWorksheet('说明').getCell('A6').value, '注意：黄色单元格必填');

  const buffer = await workbook.xlsx.writeBuffer();
  const reloaded = new ExcelJS.Workbook();
  await reloaded.xlsx.load(buffer);
  assert.equal(reloaded.getWorksheet('入库明细').getCell('H2').value, '6950376731395');
  assert.equal(reloaded.getWorksheet('入库明细').rowCount, 3);

  console.log('ci-inbound-export tests passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
