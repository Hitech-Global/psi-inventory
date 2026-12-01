'use strict';

/**
 * Registers the read-only data endpoint used by the Thailand/Malaysia
 * Zhisu warehouse inbound-form export.
 */
module.exports = function registerCiInboundExportApi(deps) {
  const app = deps && deps.app;
  const query = deps && deps.query;
  const queryOne = deps && deps.queryOne;
  const asyncHandler = deps && deps.asyncHandler;
  const requireApiPermission = deps && deps.requireApiPermission;

  if (!app || typeof query !== 'function' || typeof queryOne !== 'function' ||
      typeof asyncHandler !== 'function' || typeof requireApiPermission !== 'function') {
    throw new Error('CI inbound export API dependencies are incomplete');
  }

  const aliasMap = { 'BAT M731': 'RDM731' };
  app.get('/api/commercial-invoices/:id/inbound-export-data',
    requireApiPermission('ci_view'),
    asyncHandler((req, res) => {
      const ci = queryOne(
        'SELECT id, ci_no, country, brand, target_warehouse, ci_date, ci_status ' +
        'FROM commercial_invoices WHERE id = ?',
        [req.params.id]
      );
      if (!ci) return res.status(404).json({ error_code: 'CI_NOT_FOUND', error: 'CI不存在' });

      const countryKey = String(ci.country || '').trim().toLowerCase();
      const isThailand = ['泰国', 'thailand', 'th'].includes(countryKey);
      const isMalaysia = ['马来西亚', 'malaysia', 'my'].includes(countryKey);
      if (!isThailand && !isMalaysia) {
        return res.status(400).json({ error_code: 'COUNTRY_UNSUPPORTED', error: '入库单导出目前仅支持泰国和马来西亚的CI' });
      }
      if (!String(ci.target_warehouse || '').includes('至速仓')) {
        return res.status(400).json({ error_code: 'WAREHOUSE_UNSUPPORTED', error: '该CI的目标仓库不是至速仓，不能使用此入库单模板' });
      }
      if (['cancelled', 'reversed'].includes(String(ci.ci_status || '').toLowerCase())) {
        return res.status(400).json({ error_code: 'CI_VOIDED', error: '已作废的CI不能导出入库单' });
      }

      const plItems = query(
        'SELECT pli.id, pli.pl_id, COALESCE(pl.pl_no, pli.pl_no) AS pl_no, ' +
        'pli.sku_code, pli.cartons, pli.qty_per_carton, pli.total_qty, ' +
        'pli.gross_weight, pli.net_weight, pli.cbm ' +
        'FROM packing_list_items pli ' +
        'LEFT JOIN packing_lists pl ON pl.id = pli.pl_id ' +
        'WHERE (pl.related_ci_id = ? OR pl.related_ci_no = ? OR pli.ci_no = ?) ' +
        "AND LOWER(COALESCE(pl.status, '')) NOT IN ('void', 'cancelled', 'canceled', 'deleted') " +
        'ORDER BY COALESCE(pl.pl_no, pli.pl_no), pli.sku_code',
        [ci.id, ci.ci_no, ci.ci_no]
      ).rows;

      if (!plItems.length) {
        return res.status(409).json({ error_code: 'PL_NOT_FOUND', error: '该CI还没有关联有效的PL商品明细，暂时无法生成入库单' });
      }

      const lookupCodes = Array.from(new Set(
        plItems.flatMap(item => {
          const code = String(item.sku_code || '').trim();
          return [code, aliasMap[code] || ''].filter(Boolean);
        })
      ));
      const placeholders = lookupCodes.map(() => '?').join(',');
      const skuRows = lookupCodes.length
        ? query(
            'SELECT sku_code, barcode, carton_spec, qty_per_carton FROM skus ' +
            'WHERE sku_code IN (' + placeholders + ')',
            lookupCodes
          ).rows
        : [];
      const skuMap = new Map(skuRows.map(sku => [
        String(sku.sku_code || '').trim().toUpperCase(),
        sku
      ]));

      const missingEan = [];
      const invalidQty = [];
      const items = plItems.map(item => {
        const skuCode = String(item.sku_code || '').trim();
        const exact = skuMap.get(skuCode.toUpperCase());
        const aliasCode = aliasMap[skuCode];
        const alias = aliasCode ? skuMap.get(aliasCode.toUpperCase()) : null;
        const exactBarcode = String((exact && exact.barcode) || '').trim();
        const aliasBarcode = String((alias && alias.barcode) || '').trim();
        const barcode = exactBarcode || aliasBarcode;

        const cartons = Number(item.cartons) || 0;
        const totalQty = Number(item.total_qty) || 0;
        const masterQtyPerCarton = Number(
          (exact && exact.qty_per_carton) || (alias && alias.qty_per_carton) || 0
        );
        let qtyPerCarton = Number(item.qty_per_carton) || masterQtyPerCarton;
        if (!qtyPerCarton && cartons > 0 && totalQty % cartons === 0) {
          qtyPerCarton = totalQty / cartons;
        }

        if (!barcode) missingEan.push(skuCode);
        if (!Number.isInteger(cartons) || cartons <= 0 ||
            !Number.isInteger(totalQty) || totalQty <= 0 ||
            !Number.isInteger(qtyPerCarton) || qtyPerCarton <= 0 ||
            cartons * qtyPerCarton !== totalQty) {
          invalidQty.push(skuCode);
        }

        const grossWeight = Number(item.gross_weight) || 0;
        return {
          pl_no: item.pl_no || '',
          sku_code: skuCode,
          cartons,
          total_qty: totalQty,
          qty_per_carton: qtyPerCarton,
          gross_weight: grossWeight,
          gross_weight_per_carton: cartons > 0 && grossWeight > 0 ? grossWeight / cartons : 0,
          carton_spec: String(
            (exact && exact.carton_spec) || (alias && alias.carton_spec) || ''
          ),
          barcode,
          ean_source: exactBarcode ? 'sku_master' : aliasBarcode ? 'sku_alias' : ''
        };
      });

      if (missingEan.length) {
        return res.status(422).json({
          error_code: 'EAN_MISSING',
          error: '以下SKU在SKU主数据中没有EAN，已停止导出，避免生成缺少商品系统编码的入库单：' +
            Array.from(new Set(missingEan)).join('、'),
          missing_skus: Array.from(new Set(missingEan))
        });
      }
      if (invalidQty.length) {
        return res.status(422).json({
          error_code: 'PACKAGE_DATA_INVALID',
          error: 'PL明细的箱数、总数量或每箱数量不完整/不一致，无法准确生成入库单。请先核对每个SKU的包装数据：' +
            Array.from(new Set(invalidQty)).join('、'),
          invalid_skus: Array.from(new Set(invalidQty))
        });
      }

      return res.json({
        ci: {
          id: ci.id,
          ci_no: ci.ci_no,
          country: ci.country,
          brand: ci.brand,
          target_warehouse: ci.target_warehouse,
          ci_date: ci.ci_date
        },
        items
      });
    })
  );
};
