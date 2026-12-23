'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Derive a stable asset version from the contents of the web directory.
 *
 * Previously assetVersion was Date.now().toString(36) on every process start,
 * so any container restart (including a backend-only deploy or a healthguard
 * recycle) changed all 38 script URLs and forced browsers to re-download
 * ~460 KB of compressed JS/CSS even when not a single byte had changed.
 *
 * Hashing the actual files keeps immutable browser cache across unrelated
 * deploys, while any content change still produces a new URL immediately.
 * The result is also used as scriptRevision, so stale-page detection keeps
 * working: a browser holding an older page has a different hash.
 */
function computeAssetVersion(webDir) {
  const hash = crypto.createHash('sha256');
  const visit = dir => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        hash.update(path.relative(webDir, full).replace(/\\/g, '/'));
        hash.update('\0');
        hash.update(fs.readFileSync(full));
        hash.update('\0');
      }
    }
  };
  visit(webDir);
  return hash.digest('hex').slice(0, 16);
}

module.exports = { computeAssetVersion };
