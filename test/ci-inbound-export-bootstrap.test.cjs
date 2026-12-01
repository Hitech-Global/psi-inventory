'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-inbound-export-bootstrap-'));
try {
  fs.mkdirSync(path.join(temp, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(temp, 'ci-inbound-export-api.js'), 'module.exports = function () {};\\n');
  fs.writeFileSync(path.join(temp, 'server.js'), "const app = {};\\napp.get('/api/skus', requireApiPermission('sku_view'), asyncHandler((req, res) => {\\n});\\n");
  fs.writeFileSync(path.join(temp, 'index.html'), '<html><body><script src="app.js"></script></body></html>\\n');
  fs.writeFileSync(path.join(temp, 'i18n.js'), "(function () {\\n  var I18N = { dict: { en: {}, id: {} } };\\n})();\\n");
  fs.copyFileSync(path.join(__dirname, '..', 'scripts', 'ci-inbound-export-bootstrap.cjs'),
    path.join(temp, 'scripts', 'ci-inbound-export-bootstrap.cjs'));

  const bootstrap = path.join(temp, 'scripts', 'ci-inbound-export-bootstrap.cjs');
  execFileSync(process.execPath, [bootstrap], { stdio: 'pipe' });
  execFileSync(process.execPath, [bootstrap], { stdio: 'pipe' });

  const server = fs.readFileSync(path.join(temp, 'server.js'), 'utf8');
  const index = fs.readFileSync(path.join(temp, 'index.html'), 'utf8');
  const i18n = fs.readFileSync(path.join(temp, 'i18n.js'), 'utf8');
  const requireLine = "require('./ci-inbound-export-api.js')({ app, query, queryOne, asyncHandler, requireApiPermission });";
  assert.equal(server.split(requireLine).length - 1, 1);
  assert.equal((index.match(/assets\\/ci-inbound-export\\.js\\?v=20261201-2/g) || []).length, 1);
  assert.ok(index.indexOf('assets/ci-inbound-export.js') > index.indexOf('app.js'));
  assert.equal((i18n.match(/CI_INBOUND_EXPORT_I18N_V1/g) || []).length, 1);
  assert.ok(i18n.includes("I18N.dict.en['ci.inbound_export_button'] = 'Export Inbound Form';"));

  console.log('ci-inbound-export-bootstrap tests passed');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
