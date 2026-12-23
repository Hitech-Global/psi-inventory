'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { computeAssetVersion } = require('../src/asset-version');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-version-'));
try {
  fs.writeFileSync(path.join(dir, 'a.js'), 'console.log(1);');
  fs.writeFileSync(path.join(dir, 'b.css'), 'body{}');
  const v1 = computeAssetVersion(dir);
  assert.match(v1, /^[0-9a-f]{16}$/);
  assert.strictEqual(computeAssetVersion(dir), v1, 'same content must yield the same version');

  // Content change in any file must invalidate the version.
  fs.writeFileSync(path.join(dir, 'b.css'), 'body{color:red}');
  const v2 = computeAssetVersion(dir);
  assert.notStrictEqual(v2, v1, 'changing a file must change the version');

  // Addition of a new file must also invalidate the version.
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'sub', 'c.js'), 'window.x = 1;');
  assert.notStrictEqual(computeAssetVersion(dir), v2, 'adding a file must change the version');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

const server = fs.readFileSync(path.join(__dirname, '..', 'src', 'standalone-server.js'), 'utf8');
assert.match(server, /assetVersion = computeAssetVersion\(webDir\)/);

console.log('asset version content-hash tests: ok');
