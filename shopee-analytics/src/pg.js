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

  const pool = new Pool({
    ...options,
    ...(max === undefined ? {} : { max: positiveInt(max, options.max, { min: 1, max: 50 }) }),
    ...base,
    application_name: 'shopee-analytics-v1',
    types: analyticsPgTypes,
  });

  attachSlowQueryLogging(pool, env);
  return pool;
}

// 慢查询监控（性能可观测性）：
//   记录耗时超过阈值的 SQL 查询，便于定位导致页面变慢的长查询。
//   阈值默认 1000ms，可用 SHOPEE_ANALYTICS_SLOW_QUERY_MS 调整；
//   设为 0 关闭。通过监听 pool 的 connect 事件给每个 client 包装 query，
//   覆盖 pool.query 与 pool.connect → client.query 两条路径。
function attachSlowQueryLogging(pool, env) {
  const thresholdMs = positiveInt(env.SHOPEE_ANALYTICS_SLOW_QUERY_MS, 1000, { min: 50, max: 600000 });
  if (!thresholdMs) return;

  // 把 SQL 压成单行、截断，去掉参数值，避免刷屏与泄漏敏感值。
  const summarize = (text) => {
    let s = text && text.text ? text.text : String(text || '?');
    s = s.replace(/\s+/g, ' ').trim();
    if (s.length > 300) s = s.slice(0, 300) + '…';
    return s;
  };

  pool.on('connect', (client) => {
    const original = client.query.bind(client);
    client.query = async function wrappedQuery(text, ...args) {
      const start = process.hrtime.bigint();
      try {
        return await original(text, ...args);
      } finally {
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        if (ms >= thresholdMs) {
          console.warn(`[SLOW QUERY] ${ms.toFixed(0)}ms ${summarize(text)}`);
        }
      }
    };
  });
}

module.exports = {
  PG_DATE_OID,
  analyticsPgTypes,
  analyticsPgConfig,
  analyticsPoolOptions,
  createAnalyticsPool,
  attachSlowQueryLogging,
};
