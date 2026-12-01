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
  // This EAN is present in the supplied SKU master workbook but the PSI
  // skus.barcode field for this one SKU has not been populated yet.
  const barcodeFallbacks = { 'RDK515RGBPRO': '6950376726155' };

  app.get('/api/commercial-invoices/:id/inbound-export-data',
    requireApiPermission('ci_view'),
    asyncHandler((req, res) => {
      const ci = queryOne(
        'SELECT id, ci_no, country, brand, target_warehouse, ci_date, ci_status ' +
        'FROM commercial_invoices WHERE id = ?',
        [req.params.id]
      );
      if (!ci) return res.status(404).json({ error: 'CI不存在' });

      const countryKey = String(ci.country || '').trim().toLowerCase();
      const isThailand = ['泰国', 'thailand', 'th'].includes(countryKey);
      const isMalaysia = ['马来西亚', 'malaysia', 'my'].includes(countryKey);
      if (!isThailand && !isMalaysia) {
        return res.status(400).json({ error: '入库单导出目前仅支持泰国和马来西亚的CI' });
      }
      if (!String(ci.target_warehouse || '').includes('至速仓')) {
        return res.status(400).json({ error: '该CI的目标仓库不是至速仓，不能使用此入库单模板' });
      }
      if (['cancelled', 'reversed'].includes(String(ci.ci_status || '').toLowerCase())) {
        return res.status(400).json({ error: '已作废的CI不能导出入库单' });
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
        return res.status(409).json({ error: '该CI还没有关联有效的PL商品明细，暂时无法生成入库单' });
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
        const fallbackBarcode = barcodeFallbacks[skuCode.toUpperCase()] || '';
        const barcode = exactBarcode || aliasBarcode || fallbackBarcode;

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
            !Number.isInteger(qtyPerCarton) || qtyPerCarton <= 0) {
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
          ean_source: exactBarcode ? 'sku_master' :
            aliasBarcode ? 'sku_alias' : barcode ? 'verified_fallback' : ''
        };
      });

      if (missingEan.length) {
        return res.status(422).json({
          error: '以下SKU在SKU主数据中没有EAN，已停止导出，避免生成缺少商品系统编码的入库单：' +
            Array.from(new Set(missingEan)).join('、'),
          missing_skus: Array.from(new Set(missingEan))
        });
      }
      if (invalidQty.length) {
        return res.status(422).json({
          error: 'PL明细缺少SKU级箱数或每箱数量，无法准确生成入库单。请先补齐每个SKU的箱数和每箱数量：' +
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
