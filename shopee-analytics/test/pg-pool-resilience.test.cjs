'use strict';

const assert = require('node:assert');
const { analyticsPoolOptions, createAnalyticsPool } = require('../src/pg');

const defaults = analyticsPoolOptions({});
assert.strictEqual(defaults.max, 10, 'default pool concurrency should be higher than the old 5');
assert.strictEqual(defaults.connectionTimeoutMillis, 10000);
assert.strictEqual(defaults.idleTimeoutMillis, 30000);
assert.strictEqual(defaults.statement_timeout, 60000);
assert.strictEqual(defaults.idle_in_transaction_session_timeout, 30000);

const custom = analyticsPoolOptions({
  SHOPEE_ANALYTICS_POOL_MAX: '4',
  SHOPEE_ANALYTICS_STATEMENT_TIMEOUT_MS: '90000',
});
assert.strictEqual(custom.max, 4);
assert.strictEqual(custom.statement_timeout, 90000);

assert.strictEqual(analyticsPoolOptions({ SHOPEE_ANALYTICS_STATEMENT_TIMEOUT_MS: '0' }).statement_timeout, 0);
assert.strictEqual(analyticsPoolOptions({ SHOPEE_ANALYTICS_POOL_MAX: '999' }).max, 50);
assert.strictEqual(analyticsPoolOptions({ SHOPEE_ANALYTICS_POOL_MAX: 'bad' }).max, 10);

// Explicit max (e.g. the dedicated import worker's max=1) must still win.
const pool = createAnalyticsPool({ connectionString: 'postgres://example/db', max: 1 });
assert.strictEqual(pool.options.max, 1);
assert.strictEqual(pool.options.statement_timeout, 60000);
pool.end().catch(() => {});

console.log('pool resilience tests: ok');
