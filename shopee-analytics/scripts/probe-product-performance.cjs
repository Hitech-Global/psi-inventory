'use strict';

/**
 * 一次性探测：get_product_performance（AMS 商品绩效）到底返回什么字段。
 * 在 app 容器内运行（那里有 partner 凭证 / masterKey / DB）。
 * 只打一家店、一个时间窗，遵守限流 —— 拿到字段结构就停。
 *
 *   docker exec -i shopee-analytics-app-1 node - < scripts/probe-product-performance.cjs
 */
const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');
const { ENDPOINTS } = require('../src/catalog');

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

function compactDate(d) {
  return String(d).replace(/-/g, '');
}

async function main() {
  const shopId = Number(process.argv[2] || 1326456001);
  const pool = createAnalyticsPool();
  const runtime = createSyncRuntime({ pool });
  const marketing = runtime.roleClients.MARKETING;
  if (!marketing) throw new Error('MARKETING client not configured');
  const accessToken = await marketing.getAccessToken(shopId);
  const client = marketing.client;

  // 昨天（平台 T+1，今天的数据还没算出来）
  const now = new Date();
  const d = new Date(now.getTime() - 24 * 3600 * 1000);
  const date = d.toISOString().slice(0, 10);
  const start = compactDate(date);
  const end = compactDate(date);

  // 平台数据 T+N 延迟：从 3 天前开始试，逐个往前找可用日。
  const queries = [0, 1, 2, 3].map(days => {
    const dd = new Date(d.getTime() - days * 24 * 3600 * 1000).toISOString().slice(0, 10);
    return {
      period_type: 'Day',
      start_date: compactDate(dd), end_date: compactDate(dd),
      order_type: 'ConfirmedOrder', channel: 'AllChannel',
      page_no: 1, page_size: 20,
    };
  });

  for (const query of queries) {
    try {
      const payload = await client.shopRequest({
        path: ENDPOINTS.amsProductPerformance.path,
        shopId, accessToken,
        method: ENDPOINTS.amsProductPerformance.method,
        query,
      });
      const response = unwrap(payload);
      console.log('--- query:', JSON.stringify(query));
      console.log('--- error:', payload.error, payload.message);
      console.log('--- response keys:', Object.keys(response || {}).join(', '));
      const list = response.list || response.item || response.product || [];
      console.log('--- list length:', Array.isArray(list) ? list.length : 'n/a');
      if (Array.isArray(list) && list.length) {
        console.log('--- first row:', JSON.stringify(list[0], null, 2));
      } else {
        console.log('--- raw response:', JSON.stringify(response, null, 2).slice(0, 2000));
      }
    } catch (err) {
      console.log('--- query:', JSON.stringify(query));
      console.log('--- ERROR:', String((err && err.message) || err));
    }
  }
  await pool.end();
}

main().catch(err => { console.error(String((err && err.stack) || err)); process.exit(1); });
