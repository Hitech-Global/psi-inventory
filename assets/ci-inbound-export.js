(function (root) {
  'use strict';

  function tr(key, fallback) { return typeof root.t === 'function' ? root.t(key, fallback) : fallback; }

  function normalizeCountry(value) {
    const country = String(value || '').trim().toLowerCase();
    if (['泰国', 'thailand', 'th'].includes(country)) return '泰国';
    if (['马来西亚', 'malaysia', 'my'].includes(country)) return '马来西亚';
    return '';
  }

  function isSupportedCI(ci) {
    if (!ci || !normalizeCountry(ci.country)) return false;
    if (!String(ci.target_warehouse || '').includes('至速仓')) return false;
    return !['cancelled', 'reversed'].includes(String(ci.ci_status || '').toLowerCase());
  }

  // Bind each action to the operational row's identity, not its position.
  function rowCIId(row) {
    if (!row || !row.classList.contains('clickable-detail-row') ||
        row.classList.contains('ci-list-logi-row')) return '';
    const handler = String(row.getAttribute('onclick') || '');
    const match = handler.match(/^rowClickView\(\s*event\s*,\s*['"]viewCI['"]\s*,\s*(['"])([^'"]+)\1\s*\)\s*;?$/);
    return match ? match[2] : '';
  }

  function round2(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  }

  function parseCartonSpec(spec) {
    const source = String(spec || '').trim();
    if (!source) return null;
    const numbers = source.match(/\d+(?:\.\d+)?/g) || [];
    if (numbers.length < 3) return null;
    let values = numbers.slice(-3).map(Number);
    if (/(?:mm|毫米)/i.test(source)) values = values.map(value => value / 10);
    if (values.some(value => !Number.isFinite(value) || value <= 0)) return null;
    return {
      length: round2(values[0]),
      width: round2(values[1]),
      height: round2(values[2])
    };
  }

  function buildDataRows(items) {
    return (Array.isArray(items) ? items : []).map((item, index) => {
      const cartons = Number(item.cartons) || 0;
      const totalQty = Number(item.total_qty) || 0;
      const qtyPerCarton = Number(item.qty_per_carton) ||
        (cartons > 0 && totalQty % cartons === 0 ? totalQty / cartons : 0);
      const dimensions = parseCartonSpec(item.carton_spec);
      const perCartonWeight = Number(item.gross_weight_per_carton) ||
        (cartons > 0 && Number(item.gross_weight) > 0 ? Number(item.gross_weight) / cartons : 0);
      return [
        index + 1,
        cartons,
        '',
        dimensions ? dimensions.length : '',
        dimensions ? dimensions.height : '',
        dimensions ? dimensions.width : '',
        perCartonWeight > 0 ? round2(perCartonWeight) : '',
        String(item.barcode || '').trim(),
        qtyPerCarton
      ];
    });
  }

  function thinBorder() {
    const side = { style: 'thin', color: { argb: 'FF000000' } };
    return { top: { ...side }, right: { ...side }, bottom: { ...side }, left: { ...side } };
  }

  function styleHeaderCell(cell, fillColor) {
    cell.font = { name: '微软雅黑', size: 12, color: { argb: 'FF000000' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillColor } };
    cell.border = thinBorder();
  }

  function styleDataRow(row) {
    row.height = 17.25;
    row.eachCell({ includeEmpty: true }, cell => {
      cell.font = { name: '微软雅黑', size: 12, color: { argb: 'FF000000' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = thinBorder();
    });
  }

  async function buildWorkbook(ExcelJS, payload) {
    if (!ExcelJS || !ExcelJS.Workbook) throw new Error(tr('ci.inbound_export_exceljs_unavailable', 'ExcelJS is not available'));
    const ci = payload && payload.ci ? payload.ci : {};
    const items = Array.isArray(payload && payload.items) ? payload.items : [];
    if (!items.length) throw new Error(tr('ci.inbound_export_no_pl_items', 'This CI has no PL item details to export'));

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Hitech';
    workbook.subject = '至速仓入库单';
    workbook.title = '至速仓入库单 ' + String(ci.ci_no || '');

    const detail = workbook.addWorksheet('入库明细');
    detail.columns = [
      { width: 20.98 }, { width: 15.92 }, { width: 23.21 },
      { width: 21.13 }, { width: 20.68 }, { width: 22.02 },
      { width: 19.78 }, { width: 20.63 }, { width: 20.53 },
      { width: 23.22 }, { width: 24.40 }, { width: 30.21 }, { width: 36.32 }, { width: 9.14 }
    ];

    const detailHeaders = [
      'Package NO./箱子序号',
      'Package Qty 箱子数量',
      'Customized barcode/自定义箱条码',
      'Package Length/箱子长度 (cm)',
      'Package Height/箱子高度 (cm)',
      'Package Weight/箱子宽度 (cm)',
      'Package Weight/箱子重量 (kg)',
      'Goods System code/商品系统编码',
      'Qty per Package/每箱数量'
    ];
    const headerRow = detail.addRow(detailHeaders);
    headerRow.height = 39;
    headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      styleHeaderCell(cell, [1, 2, 8, 9].includes(colNumber) ? 'FFFFFF00' : 'FFE7E6E6');
    });
    detail.getCell('A1').note = '标识号：用于区分箱子的类型，不同类型箱子的标识号应当不同，标识号相同会视为同一个箱子';

    const rows = buildDataRows(items);
    rows.forEach(values => {
      const row = detail.addRow(values);
      styleDataRow(row);
      row.getCell(8).numFmt = '@';
      row.getCell(2).numFmt = '0';
      row.getCell(4).numFmt = '0.00';
      row.getCell(5).numFmt = '0.00';
      row.getCell(6).numFmt = '0.00';
      row.getCell(7).numFmt = '0.00';
      row.getCell(9).numFmt = '0';
    });

    const notes = workbook.addWorksheet('说明');
    notes.columns = [
      { width: 45.83 }, { width: 20.98 }, { width: 15.92 },
      { width: 21.13 }, { width: 20.68 }, { width: 22.02 },
      { width: 19.78 }, { width: 21.50 }, { width: 20.53 },
      { width: 23.22 }, { width: 24.40 }, { width: 30.21 }, { width: 36.32 }, { width: 9.14 }
    ];
    const noteHeaders = [
      '说明',
      'Package NO./箱子序号',
      'Package Qty/箱子数量',
      'Package Length/箱子长度 (cm)',
      'Package Width/箱子宽度 (cm)',
      'Package Height/箱子高度 (cm)',
      'Package Weight/箱子重量 (kg)',
      'Goods System code/商品系统编码',
      'Qty per Package/每箱数量'
    ];
    const noteHeader = notes.addRow(noteHeaders);
    noteHeader.height = 39;
    noteHeader.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const fill = colNumber === 1 ? 'FF00B0F0' :
        ([2, 3, 8, 9].includes(colNumber) ? 'FFFFFF00' : 'FFE7E6E6');
      styleHeaderCell(cell, fill);
    });
    notes.getCell('B1').note = '标识号：用于区分箱子的类型，不同类型箱子的标识号应当不同，标识号相同会视为同一个箱子';

    const examples = [
      [
        '箱子序号均为1，表示这是第1种箱子；箱子数量为10，表示第1种箱子共有10箱；每箱装了两个商品：ZS01 10个，ZS02 20个；箱子的尺寸和重量需要保持一致',
        '1', 10, '10', '20', '30', 2.5, 'ZS01', '10'
      ],
      ['', '1', 10, '10', '20', '30', 2.5, 'ZS02', '20'],
      [
        '标识号均为2，表示这是第2种箱子；箱子数量为20，表示第2种箱子共有20箱；每箱装了两个商品：ZS03 30个，ZS04 40个；箱子的尺寸和重量需要保持一致',
        '2', '20', '20', '30', '40', 3.5, 'ZS03', '30'
      ],
      ['', '2', '20', '20', '30', '40', 3.5, 'ZS04', '40']
    ];
    examples.forEach(values => {
      const row = notes.addRow(values);
      row.height = 36;
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        cell.font = { name: '微软雅黑', size: 12, color: { argb: 'FF000000' } };
        cell.alignment = {
          horizontal: colNumber === 1 ? 'left' : 'center',
          vertical: 'middle',
          wrapText: true
        };
        if (colNumber > 1) cell.border = thinBorder();
      });
    });
    const note = notes.addRow(['注意：黄色单元格必填']);
    note.getCell(1).font = { name: '微软雅黑', size: 12, bold: true, color: { argb: 'FF000000' } };
    note.getCell(1).alignment = { vertical: 'middle' };

    return workbook;
  }

  const core = {
    normalizeCountry,
    isSupportedCI,
    parseCartonSpec,
    buildDataRows,
    buildWorkbook
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = core;
  if (!root || !root.document) return;

  let excelJsPromise = null;

  function notify(message, type) {
    if (typeof root.showToast === 'function' && root.document.getElementById('toast-container')) {
      root.showToast(message, type || 'info');
    } else {
      root.alert(message);
    }
  }

  function escapeAttribute(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function addExportButtons(html, data) {
    if (!Array.isArray(data) || !data.length || !html || html.indexOf('<tbody') < 0) return html;
    const container = root.document.createElement('div');
    container.innerHTML = html;
    const byId = new Map();
    const duplicateIds = new Set();
    data.forEach(ci => {
      if (!ci || ci.id == null || String(ci.id) === '') return;
      const id = String(ci.id);
      if (byId.has(id)) duplicateIds.add(id);
      else byId.set(id, ci);
    });
    const rows = container.querySelectorAll('tbody tr.clickable-detail-row');
    rows.forEach(row => {
      const id = rowCIId(row);
      const ci = byId.get(id);
      const actionCell = row.querySelector('td.cell-actions');
      if (!actionCell) return;
      actionCell.querySelectorAll('[data-ci-inbound-export]').forEach(button => button.remove());
      if (!id || duplicateIds.has(id) || !isSupportedCI(ci)) return;
      const button = '<button type="button" class="action-btn ci-inbound-export-btn" ' +
        'data-ci-inbound-export="' + escapeAttribute(ci.id) + '" ' +
        'title="' + escapeAttribute(tr('ci.inbound_export_title', '导出至速仓入库单') + (ci.ci_no ? ' · ' + ci.ci_no : '')) + '">' +
        escapeAttribute(typeof root.t === 'function' ? root.t('ci.inbound_export_button', '导出入库单') : '导出入库单') + '</button>';
      const editButton = Array.from(actionCell.querySelectorAll('button'))
        .find(node => String(node.getAttribute('onclick') || '').includes('editCI('));
      const anchorButton = editButton || actionCell.querySelector('button');
      if (anchorButton) anchorButton.insertAdjacentHTML('afterend', button);
      else actionCell.insertAdjacentHTML('afterbegin', button);
    });
    return container.innerHTML;
  }

  function patchCIRenderer() {
    const original = root.renderOperationalCITable;
    if (typeof original !== 'function' || original.__ciInboundExportWrapped) return;
    const wrapped = function (data) {
      return addExportButtons(original.apply(this, arguments), data);
    };
    wrapped.__ciInboundExportWrapped = true;
    root.renderOperationalCITable = wrapped;
  }

  function loadExcelJS() {
    if (root.ExcelJS && root.ExcelJS.Workbook) return Promise.resolve(root.ExcelJS);
    if (excelJsPromise) return excelJsPromise;
    excelJsPromise = new Promise((resolve, reject) => {
      const script = root.document.createElement('script');
      script.src = '/node_modules/exceljs/dist/exceljs.min.js?v=4.4.0';
      script.onload = () => root.ExcelJS && root.ExcelJS.Workbook
        ? resolve(root.ExcelJS)
        : reject(new Error(tr('ci.inbound_export_exceljs_load_failed', 'Failed to load ExcelJS')));
      script.onerror = () => reject(new Error(tr('ci.inbound_export_exceljs_file_failed', 'Failed to load the ExcelJS file. Check the system deployment.')));
      root.document.head.appendChild(script);
    });
    return excelJsPromise;
  }

  function safeFilePart(value) {
    return String(value || '').replace(/[\\/:*?"<>|]/g, '-').trim() || 'CI';
  }

  function exportErrorMessage(error) {
    const payload = error && error.payload ? error.payload : {};
    const code = String(payload.error_code || '');
    const skus = (payload.missing_skus || payload.invalid_skus || []).join('、');
    const translate = (key, fallback, vars) => typeof root.t === 'function'
      ? root.t(key, fallback, vars)
      : fallback;
    const messages = {
      CI_NOT_FOUND: () => translate('ci.inbound_export_ci_not_found', 'CI不存在或已被删除'),
      COUNTRY_UNSUPPORTED: () => translate('ci.inbound_export_country_unsupported', '目前仅支持泰国和马来西亚的CI'),
      WAREHOUSE_UNSUPPORTED: () => translate('ci.inbound_export_warehouse_unsupported', '该CI的目标仓库不是至速仓，无法使用此入库单模板'),
      CI_VOIDED: () => translate('ci.inbound_export_ci_voided', '已作废的CI不能导出入库单'),
      PL_NOT_FOUND: () => translate('ci.inbound_export_pl_missing', '该CI没有关联有效的PL商品明细'),
      EAN_MISSING: () => translate('ci.inbound_export_ean_missing', '以下SKU在SKU主数据中没有EAN：{skus}', { skus }),
      PACKAGE_DATA_INVALID: () => translate('ci.inbound_export_package_invalid', '以下SKU的箱数、总数量或每箱数量不完整/不一致：{skus}', { skus })
    };
    if (messages[code]) return messages[code]();
    return error && error.message ? error.message : translate('ci.inbound_export_failed', '导出入库单失败');
  }

  async function exportInboundForm(ciId, button) {
    if (button && button.dataset.exporting === '1') return;
    const originalLabel = button ? button.textContent : '';
    if (button) {
      button.dataset.exporting = '1';
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.textContent = typeof root.t === 'function' ? root.t('ci.inbound_export_loading', '导出中…') : '导出中…';
    }
    try {
      if (typeof root.api !== 'function') throw new Error(tr('ci.inbound_export_api_not_ready', 'The system API is not ready. Refresh the page and try again.'));
      const payload = await root.api('/api/commercial-invoices/' +
        encodeURIComponent(ciId) + '/inbound-export-data');
      if (!payload || !payload.ci || String(payload.ci.id) !== String(ciId)) {
        throw new Error(tr('ci.inbound_export_identity_mismatch', 'CI不匹配，已停止导出。请刷新页面后重试。'));
      }
      const ExcelJS = await loadExcelJS();
      const workbook = await buildWorkbook(ExcelJS, payload);
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
      const url = root.URL.createObjectURL(blob);
      const link = root.document.createElement('a');
      const country = normalizeCountry(payload.ci && payload.ci.country) || '入库';
      link.href = url;
      link.download = '至速仓入库单_' + safeFilePart(payload.ci && payload.ci.ci_no) +
        '_' + country + '.xlsx';
      root.document.body.appendChild(link);
      link.click();
      link.remove();
      root.setTimeout(() => root.URL.revokeObjectURL(url), 1500);
      notify(typeof root.t === 'function'
        ? root.t('ci.inbound_export_success', '入库单已导出，共 {count} 条商品明细', { count: payload.items.length })
        : '入库单已导出，共 ' + payload.items.length + ' 条商品明细', 'success');
    } catch (error) {
      notify(exportErrorMessage(error), 'error');
    } finally {
      if (button) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        button.textContent = originalLabel;
        button.dataset.exporting = '0';
      }
    }
  }

  if (!root.document.getElementById('ci-inbound-export-style')) {
    const style = root.document.createElement('style');
    style.id = 'ci-inbound-export-style';
    style.textContent = '.ci-inbound-export-btn{white-space:nowrap;padding-left:7px;padding-right:7px}' +
      '.ci-inbound-export-btn:disabled{opacity:.55;cursor:wait}';
    root.document.head.appendChild(style);
  }

  patchCIRenderer();

  root.document.addEventListener('click', event => {
    const button = event.target && event.target.closest
      ? event.target.closest('[data-ci-inbound-export]')
      : null;
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    const id = button.getAttribute('data-ci-inbound-export');
    if (!id || rowCIId(button.closest('tr')) !== id) {
      notify(tr('ci.inbound_export_identity_mismatch', 'CI不匹配，已停止导出。请刷新页面后重试。'), 'error');
      return;
    }
    exportInboundForm(id, button);
  }, true);

  root.exportCiInboundForm = exportInboundForm;
})(typeof window !== 'undefined' ? window : globalThis);