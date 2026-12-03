'use strict';

/**
 * The page has to be able to tell that it is looking at yesterday's copy.
 *
 * It happened. The server had been fixed for hours — the figures were
 * being fetched, the page had been rewritten — and a reader still saw
 * the message from days ago and concluded that nothing had been done.
 * The cause was ordinary: the browser had cached the script, and nothing
 * in the page said which copy it was.
 *
 * So the server says which revision it is, in two places, and the page
 * compares them. When they differ, the page says to refresh rather than
 * showing a message that was changed days ago.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const app = read('web/app.js');
const index = read('web/index.html');
const server = read('src/standalone-server.js');
const router = read('src/http-router.js');

// ── 页面带着标记 ──
assert(
  index.includes('name="app-script-revision"'),
  'the page must carry the revision the script is to be compared against',
);

// ── 服务器在两处说它这一版 ──
assert(
  server.includes('const scriptRevision = assetVersion;'),
  'the server must know its own revision',
);
assert(
  server.includes('app-script-revision'),
  'the server must write its revision into the page',
);
assert(
  router.includes('scriptRevision'),
  'the router must be told the revision so it can answer with it',
);
assert(
  router.includes('scriptRevision: typeof scriptRevision'),
  'the health endpoint must answer with the revision',
);
assert(
  server.includes('scriptRevision,'),
  'the server must pass the revision to the router',
);

// ── 页面拿它比对 ──
assert(
  app.includes('function pageScriptIsCurrent(serverRevision)'),
  'the page must be able to tell whether it is current',
);
assert(
  app.includes('warnIfPageIsStale(health && health.scriptRevision)'),
  'the page must compare the revision the server reports against its own',
);
assert(
  app.includes('强制刷新'),
  'a stale page must say what to do about it',
);

// And the comparison must actually be a comparison — a page that always
// said "current" would pass every one of the checks above.
assert(
  /pageRevision\s*===\s*String\(serverRevision\)/.test(app),
  'the revision must be compared, not merely read',
);

console.log('Stale page detection contract: ok');
