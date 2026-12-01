'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SERVER = path.join(ROOT, 'server.js');
const INDEX = path.join(ROOT, 'index.html');
const I18N = path.join(ROOT, 'i18n.js');
const API_MODULE = path.join(ROOT, 'ci-inbound-export-api.js');
const REQUIRE_LINE = "require('./ci-inbound-export-api.js')({ app, query, queryOne, asyncHandler, requireApiPermission });";
const SERVER_ANCHOR = "app.get('/api/skus', requireApiPermission('sku_view'), asyncHandler((req, res) => {";
const SCRIPT_TAG = '<script src="assets/ci-inbound-export.js?v=20261201-2"></script>';
const I18N_MARKER = '// CI_INBOUND_EXPORT_I18N_V1';

const TRANSLATIONS = [
  I18N_MARKER,
  "  I18N.dict.en['ci.inbound_export_button'] = 'Export Inbound Form';",
  "  I18N.dict.id['ci.inbound_export_button'] = 'Ekspor Formulir Inbound';",
  "  I18N.dict.en['ci.inbound_export_title'] = 'Export Zhisu Inbound Form';",
  "  I18N.dict.id['ci.inbound_export_title'] = 'Ekspor Formulir Inbound Zhisu';",
  "  I18N.dict.en['ci.inbound_export_loading'] = 'Exporting…';",
  "  I18N.dict.id['ci.inbound_export_loading'] = 'Mengekspor…';",
  "  I18N.dict.en['ci.inbound_export_success'] = 'Inbound form exported: {count} item lines';",
  "  I18N.dict.id['ci.inbound_export_success'] = 'Formulir inbound berhasil diekspor: {count} baris barang';",
  "  I18N.dict.en['ci.inbound_export_ci_not_found'] = 'CI not found or already deleted';",
  "  I18N.dict.id['ci.inbound_export_ci_not_found'] = 'CI tidak ditemukan atau sudah dihapus';",
  "  I18N.dict.en['ci.inbound_export_country_unsupported'] = 'Only Thailand and Malaysia CIs are supported';",
  "  I18N.dict.id['ci.inbound_export_country_unsupported'] = 'Hanya CI Thailand dan Malaysia yang didukung';",
  "  I18N.dict.en['ci.inbound_export_warehouse_unsupported'] = 'The target warehouse is not Zhisu; this inbound form cannot be used';",
  "  I18N.dict.id['ci.inbound_export_warehouse_unsupported'] = 'Gudang tujuan bukan Zhisu; formulir inbound ini tidak dapat digunakan';",
  "  I18N.dict.en['ci.inbound_export_ci_voided'] = 'Voided CIs cannot be exported';",
  "  I18N.dict.id['ci.inbound_export_ci_voided'] = 'CI yang dibatalkan tidak dapat diekspor';",
  "  I18N.dict.en['ci.inbound_export_pl_missing'] = 'No valid PL item details are linked to this CI';",
  "  I18N.dict.id['ci.inbound_export_pl_missing'] = 'Tidak ada detail barang PL valid yang terhubung ke CI ini';",
  "  I18N.dict.en['ci.inbound_export_ean_missing'] = 'These SKUs have no EAN in the SKU master: {skus}';",
  "  I18N.dict.id['ci.inbound_export_ean_missing'] = 'SKU berikut tidak memiliki EAN di master SKU: {skus}';",
  "  I18N.dict.en['ci.inbound_export_package_invalid'] = 'Carton count, quantity per carton, or total quantity is inconsistent for: {skus}';",
  "  I18N.dict.id['ci.inbound_export_package_invalid'] = 'Jumlah karton, kuantitas per karton, atau total kuantitas tidak konsisten untuk: {skus}';",
  "  I18N.dict.en['ci.inbound_export_failed'] = 'Failed to export inbound form';",
  "  I18N.dict.id['ci.inbound_export_failed'] = 'Gagal mengekspor formulir inbound';"
].join('\n');

function ensureServerRegistration() {
  if (!fs.existsSync(API_MODULE)) throw new Error('[CI-INBOUND-EXPORT] API module is missing');
  let source = fs.readFileSync(SERVER, 'utf8');
  source = source.split('\n').filter(line => line.trim() !== REQUIRE_LINE).join('\n');
  if (!source.includes(SERVER_ANCHOR)) {
    throw new Error('[CI-INBOUND-EXPORT] server.js insertion anchor not found');
  }
  source = source.replace(SERVER_ANCHOR, REQUIRE_LINE + '\n\n' + SERVER_ANCHOR);
  fs.writeFileSync(SERVER, source, 'utf8');
}

function ensureIndexScriptLast() {
  let source = fs.readFileSync(INDEX, 'utf8');
  source = source.replace(
    /\s*<script\s+src=(["'])assets\/ci-inbound-export\.js(?:\?[^"']*)?\1><\/script>/g,
    ''
  );
  if (!/<\/body>/i.test(source)) throw new Error('[CI-INBOUND-EXPORT] index.html body anchor not found');
  source = source.replace(/<\/body>/i, SCRIPT_TAG + '\n</body>');
  fs.writeFileSync(INDEX, source, 'utf8');
}

function ensureI18nTranslations() {
  let source = fs.readFileSync(I18N, 'utf8');
  if (source.includes(I18N_MARKER)) return;
  const closing = source.lastIndexOf('})();');
  if (closing < 0) throw new Error('[CI-INBOUND-EXPORT] i18n.js closure anchor not found');
  source = source.slice(0, closing) + TRANSLATIONS + '\n' + source.slice(closing);
  fs.writeFileSync(I18N, source, 'utf8');
}

ensureServerRegistration();
ensureIndexScriptLast();
ensureI18nTranslations();
console.log('[CI-INBOUND-EXPORT] API registered, export UI placed last, and translations installed');
