'use strict';

/**
 * The ERP figures stopped and nobody noticed. Three separate things had
 * to be true for that to happen, and each of them is easy to bring back
 * by accident:
 *
 *   1. The shop had to be let in. The gate used to ask only about the
 *      advertising application, so five of the seven shops — the ones that
 *      had authorized ERP and not advertising — never entered a
 *      synchronization at all. Their page said "missing an ERP
 *      connection", which was false: they had been connected all along.
 *
 *   2. The reading had to be stored. The repositories were built by the
 *      runtime and then not passed to the service that does the work, so
 *      the endpoints answered and the figures went nowhere. The table
 *      stayed empty and the page could not tell an empty table from a
 *      shop that was never connected.
 *
 *   3. A missing permission had to stay a missing permission. The
 *      business insights endpoints answer "not found" to an application
 *      that has not had the permission pool turned on. Counting that as a
 *      synchronization failure would leave the daily synchronization red
 *      forever, and the real failures would drown in it.
 *
 * These are checks on the code, because all three are about code that
 * reads right and behaves wrong.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const runner = read('src/shop-sync-runner.js');
const backfill = read('src/backfill-runner.js');
const gate = read('scripts/sync-all-shops.cjs');
const permission = read('src/shopee-permission.js');
const insights = read('src/sync-business-insights.js');
const router = read('src/http-router.js');
const server = read('src/standalone-server.js');
const healthUi = read('web/shop-health-ui-v1.js');
const catalog = read('src/catalog.js');

// ── 1. The gate lets a shop in when either application is authorized ──
assert(
  gate.includes('!shop.oauthAuthorized && !shop.erpAuthorized'),
  'the gate must accept either application — a shop that authorized ERP has something to fetch',
);
assert(
  !gate.includes("reason: 'NO_ADS_TOKEN'"),
  'a shop must not be reported as missing its ads token when the reason is that it has no application at all',
);

// ── 2. The repositories reach the service that stores the readings ──
for (const [name, source] of [['daily sync', runner], ['backfill', backfill]]) {
  for (const repository of [
    'shopHealthRepository',
    'shopLivestreamRepository',
    'videoRepository',
    'livestreamRepository',
  ]) {
    assert(
      source.includes(`${repository}: runtime.${repository}`),
      `the ${name} must be given the ${repository} — without it the figures are fetched and dropped`,
    );
  }
}

// The runtime builds all four, so they are there to be passed on.
const runtime = read('src/sync-runtime.js');
for (const repository of [
  'shopHealthRepository',
  'shopLivestreamRepository',
  'videoRepository',
  'livestreamRepository',
]) {
  assert(runtime.includes(`${repository}:`), `the runtime must build the ${repository}`);
}

// ── 3. Each step asks about its own application ──
assert(
  runner.includes('const roleAuthorized = async role =>'),
  'a step must be able to ask whether this shop has that application',
);
assert(
  runner.includes('skipped: `NO_${role}_TOKEN`'),
  'a step whose application is not connected must be skipped rather than failed',
);
// The three ERP steps must not be gated on the advertising application.
for (const step of ["run('returns'", "run('shop-health'", "run('shop-traffic'"]) {
  const index = runner.indexOf(step);
  assert(index > 0, `the ${step} step must be there`);
  const line = runner.slice(index, runner.indexOf('\n', index));
  assert(!line.includes("role: 'ADS'"), `${step} must not wait on the advertising application`);
}

// ── 4. A missing permission is not a synchronization failure ──
assert(
  permission.includes('isPermissionRefusal'),
  'the difference between a wrong path and a missing permission must be recognized',
);
assert(
  insights.includes('isPermissionRefusal(endpoint, error)'),
  'the business insights endpoints must say when they were refused for a missing permission',
);
assert(
  insights.includes("refusal.code = 'SHOPEE_PERMISSION_NOT_GRANTED'"),
  'a refusal for a missing permission must say so in a way the runner can recognize',
);
assert(
  runner.includes("error.code === 'SHOPEE_PERMISSION_NOT_GRANTED'"),
  'the runner must keep a refused permission out of the failures',
);
assert(
  runner.includes('blockedByPermission'),
  'the refusal must be recorded so a reader can see there is something to arrange',
);
// Only the endpoints that really need a permission pool are treated this way.
assert(
  catalog.includes("permissionPool: 'BUSINESS_INSIGHTS'"),
  'the endpoints that need a permission pool must say which one',
);
const accountHealth = catalog.split('\n').find(line => line.includes('accountHealth:'));
assert(
  !accountHealth || !accountHealth.includes('permissionPool'),
  'an endpoint every application may call must not be treated as permission-gated',
);

// ── 5. The page says which of the three things happened ──
assert(
  router.includes('shopeeTokenRepository.state'),
  'the page must ask the token table whether the shop is authorized',
);
assert(
  router.includes("'NOT_AUTHORIZED'"),
  'a shop that never authorized ERP must be told as such',
);
assert(
  router.includes("'AUTHORIZATION_LAPSED'"),
  'a shop whose authorization lapsed must be told as such',
);
assert(
  router.includes("'NOT_SYNCED_YET'"),
  'a shop that is authorized but has no reading yet must be told as such',
);
// The phrase may appear in a comment that explains why it is gone —
// what must not remain is a reader being told it.
const renderedPhrases = healthUi
  .split('\n')
  .filter(line => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
  .join('\n');
assert(
  !renderedPhrases.includes('缺少 ERP 连接'),
  'the page must not call an authorized shop "missing an ERP connection"',
);
assert(
  healthUi.includes('已授权待同步'),
  'the page must show authorized shops that are waiting for their figures',
);
assert(
  healthUi.includes('未连接 ERP'),
  'the page must still say when a shop really is not connected',
);


// ── 6. The timezone is worked out once, and only once ──
//
// The same key written twice is a quiet error: the later one wins, and the
// one that was meant to stand is gone without a word. That is exactly what
// happened — the timezone was worked out from the country, and then the
// empty column was written over it, so five shops looked like they had no
// timezone and were skipped every time.
const profileRepository = read('src/shop-profile-repository.js');
const timezoneAssignments = [...profileRepository.matchAll(/^\s{6}timezone: (.+),$/gm)].map(match => match[1]);
assert(
  timezoneAssignments.length === 1,
  `the timezone must be assigned once — it is assigned ${timezoneAssignments.length} times`,
);
assert(
  timezoneAssignments[0] === 'resolveShopTimezone(row)',
  'the timezone must be the one worked out from the country, not the raw column',
);

// And the shop must be counted by that timezone, not by the raw column.
const selectionGate = read('scripts/sync-all-shops.cjs');
assert(
  selectionGate.includes('!shop.timezone'),
  'the gate must use the timezone the repository worked out',
);

console.log('ERP authorization and readings contract: ok');
