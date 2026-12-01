'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SERVER = path.join(ROOT, 'server.js');
const INDEX = path.join(ROOT, 'index.html');
const API_MODULE = path.join(ROOT, 'ci-inbound-export-api.js');
const REQUIRE_LINE = "require('./ci-inbound-export-api.js')({ app, query, queryOne, asyncHandler, requireApiPermission });";
const SERVER_ANCHOR = "app.get('/api/skus', requireApiPermission('sku_view'), asyncHandler((req, res) => {";
const SCRIPT_TAG = '<script src="assets/ci-inbound-export.js?v=20261201-1"></script>';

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

ensureServerRegistration();
ensureIndexScriptLast();
console.log('[CI-INBOUND-EXPORT] API registered and export UI placed last');
