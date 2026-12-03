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

// ── The server must actually start ──
//
// A version that is read before it is set does not fail any of the checks
// above: the file reads right, the strings are all there, and the server
// dies on startup instead. So the app is built here, the way it is in
// production, and the version is read back out of it.
{
  const { createApp } = require('../src/standalone-server');
  // The repositories ask for a pool that can hand out a client too.
  const fakePool = {
    query: async () => ({ rows: [] }),
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release: () => {},
    }),
  };
  // The key has to be a real 32 bytes — the app checks that when it reads it.
  process.env.SHOPEE_TOKEN_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
  const app = createApp({ pool: fakePool });
  assert(app, 'the app must be built without throwing');
}

// ── 页面上的标记真的会被换掉 ──
//
// 上线时发现标记没被换掉：正则要求 name 在 content 之前，
// 而文件里正是那个顺序 —— 但也可能是别的顺序，
// 所以这里两个都试，并且真的跑一遍替换。
{
  const fs = require('node:fs');
  const path = require('node:path');
  const { writeScriptRevision } = require('../src/standalone-server');
  const html = fs.readFileSync(path.join(root, 'web', 'index.html'), 'utf8');

  // The very function the server runs — so the test cannot pass while
  // the server does something else.
  assert(writeScriptRevision(html, 'TESTREVISION').includes('TESTREVISION'),
    'the mark in the page must be replaced');
  // And the other order of the two attributes must work too — no single
  // pattern covers both, which is exactly what went wrong before.
  const reversed = html.replace(
    /<meta name="app-script-revision" content="[^"]*">/i,
    '<meta content="OLDMARK" name="app-script-revision">',
  );
  assert(writeScriptRevision(reversed, 'TESTREVISION').includes('TESTREVISION'),
    'the mark must be replaced whichever order the attributes are in');
  // And a page with no mark at all must be given one.
  const without = html.replace(/<meta[^>]*app-script-revision[^>]*>/i, '');
  assert(writeScriptRevision(without, 'TESTREVISION').includes('TESTREVISION'),
    'a page without the mark must be given one');
}

console.log('Stale page detection contract: ok');
