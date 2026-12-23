'use strict';

const { Pool, types } = require('pg');

const PG_DATE_OID = 1082;
const analyticsPgTypes = {
  getTypeParser(oid, format) {
    if (Number(oid) === PG_DATE_OID && (!format || format === 'text')) return value => value;
    return types.getTypeParser(oid, format);
  },
};

function analyticsPgConfig(env = process.env) {
  if (env.SHOPEE_ANALYTICS_DATABASE_URL) {
    return {
      connectionString: env.SHOPEE_ANALYTICS_DATABASE_URL,
    };
  }

  const host = env.SHOPEE_ANALYTICS_PGHOST;
  const database = env.SHOPEE_ANALYTICS_PGDATABASE;
  const user = env.SHOPEE_ANALYTICS_PGUSER;
  const password = env.SHOPEE_ANALYTICS_PGPASSWORD;

  if (!host || !database || !user || password === undefined) {
    throw new Error(
      'SHOPEE_ANALYTICS_DATABASE_URL or dedicated SHOPEE_ANALYTICS_PGHOST/PGDATABASE/PGUSER/PGPASSWORD is required; existing inventory DATABASE_URL is never used implicitly',
    );
  }

  const port = Number(env.SHOPEE_ANALYTICS_PGPORT || 5432);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error('SHOPEE_ANALYTICS_PGPORT must be 1..65535');
  }

  return {
    host,
    port,
    database,
    user,
    password,
  };
}

function positiveInt(value, fallback, { min = 1, max = 600000 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

// Pool resilience: the main app previously used max=5 with no statement or
// connect timeout, so a single slow/hung query or a briefly unreachable DB
// could stall every dashboard request behind it. Defaults are generous enough
// for normal analytics queries and backups (pg_dump uses its own connection),
// while bounding how long a bad query can hold a pool slot.
function analyticsPoolOptions(env = process.env) {
  const statementTimeoutMs = env.SHOPEE_ANALYTICS_STATEMENT_TIMEOUT_MS === '0'
    ? 0
    : positiveInt(env.SHOPEE_ANALYTICS_STATEMENT_TIMEOUT_MS, 60000);
  return {
    max: positiveInt(env.SHOPEE_ANALYTICS_POOL_MAX, 10, { min: 1, max: 50 }),
    connectionTimeoutMillis: positiveInt(env.SHOPEE_ANALYTICS_POOL_CONNECT_TIMEOUT_MS, 10000, { min: 100, max: 120000 }),
    idleTimeoutMillis: positiveInt(env.SHOPEE_ANALYTICS_POOL_IDLE_TIMEOUT_MS, 30000, { min: 100, max: 600000 }),
    statement_timeout: statementTimeoutMs,
    idle_in_transaction_session_timeout: positiveInt(env.SHOPEE_ANALYTICS_IDLE_TX_TIMEOUT_MS, 30000, { min: 100, max: 600000 }),
  };
}

function createAnalyticsPool({
  connectionString,
  max,
  env = process.env,
} = {}) {
  const base = connectionString
    ? { connectionString }
    : analyticsPgConfig(env);
  const options = analyticsPoolOptions(env);

  return new Pool({
    ...options,
    ...(max === undefined ? {} : { max: positiveInt(max, options.max, { min: 1, max: 50 }) }),
    ...base,
    application_name: 'shopee-analytics-v1',
    types: analyticsPgTypes,
  });
}

module.exports = {
  PG_DATE_OID,
  analyticsPgTypes,
  analyticsPgConfig,
  analyticsPoolOptions,
  createAnalyticsPool,
};
