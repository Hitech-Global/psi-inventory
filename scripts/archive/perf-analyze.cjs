/**
 * 性能分析：把真实 schema 装进临时 PG，灌入与生产相当的数据量，
 * 然后用 EXPLAIN ANALYZE 找出**缺索引**导致的慢查询。
 *
 * 为什么要自己起库而不是问生产：
 *   - 生产库连不上（Postgres 只在容器网络内）
 *   - 就算连上了，EXPLAIN ANALYZE 会真的执行查询，污染生产
 *   - 本地起库可以反复实验、对比优化前后
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..');
const SA = path.join(ROOT, 'shopee-analytics');

async function main() {
  const client = new Client({
    host: '/tmp', port: 55432, user: 'postgres', database: 'postgres',
  });
  await client.connect();

  const seed = async (label, sql) => {
    const t0 = Date.now();
    try {
      await client.query(sql);
      console.log(`  ✓ ${label} (${Date.now() - t0}ms)`);
    } catch (e) {
      console.log(`  ✗ ${label} → ${e.message.split('\n')[0].slice(0, 90)}`);
    }
  };

  console.log('=== 灌入测试数据（列名按真实 schema）===');
  await seed('shopee_shop_profiles × 8', `
    INSERT INTO shopee_shop_profiles (shop_id, display_name, country_code, currency, timezone, active, sort_order)
    SELECT 1000+g, 'shop-'||g, CASE g%3 WHEN 0 THEN 'ID' WHEN 1 THEN 'MY' ELSE 'TH' END,
           'IDR', 'Asia/Jakarta', true, g
    FROM generate_series(1,8) g ON CONFLICT DO NOTHING`);

  await seed('shopee_shops × 8', `
    INSERT INTO shopee_shops (shop_id, shop_name, region, currency, timezone, status)
    SELECT 1000+g, 'shop-'||g, 'SEA', 'IDR', 'Asia/Jakarta', 'active'
    FROM generate_series(1,8) g ON CONFLICT DO NOTHING`);

  await seed('shopee_products × 5000', `
    INSERT INTO shopee_products (shop_id, item_id, item_name, update_time)
    SELECT 1000+(g%8), 900000+g, 'product-'||g, 1700000000+g
    FROM generate_series(1,5000) g ON CONFLICT DO NOTHING`);

  await seed('shopee_ad_campaign_daily × 40000', `
    INSERT INTO shopee_ad_campaign_daily
      (shop_id, campaign_id, event_date, impressions, clicks, expense, broad_gmv, direct_gmv, synced_at)
    SELECT 1000+(g%8), 800000+(g%400), DATE '2026-11-01' + (g%30), g%1000, g%50, g%10, g%30, g%25, now()
    FROM generate_series(1,40000) g ON CONFLICT DO NOTHING`);

  await seed('shopee_orders × 15000', `
    INSERT INTO shopee_orders (shop_id, order_sn, order_status, create_time, update_time, currency, total_amount)
    SELECT 1000+(g%8), 'SN'||g, 'COMPLETED', 1700000000+g*60, 1700000000+g*60, 'IDR', g%900
    FROM generate_series(1,15000) g ON CONFLICT DO NOTHING`);

  await seed('shopee_shop_health_daily × 3000', `
    INSERT INTO shopee_shop_health_daily (shop_id, event_date, shop_rating, late_shipment_rate, synced_at)
    SELECT 1000+(g%8), DATE '2026-11-01' + (g%30), 4.5, (g%10)/100.0, now()
    FROM generate_series(1,3000) g ON CONFLICT DO NOTHING`);

  // ── 数据量最大的表 ─────────────────────────────────────────────
  const bigTables = await client.query(`
    SELECT relname, n_live_tup, pg_size_pretty(pg_total_relation_size(relid)) AS sz
    FROM pg_stat_user_tables WHERE n_live_tup > 100
    ORDER BY n_live_tup DESC LIMIT 10`);
  console.log('\n=== 数据量最大的表 ===');
  for (const r of bigTables.rows) {
    console.log(`  ${r.relname.padEnd(38)} ${String(r.n_live_tup).padStart(7)} 行  ${r.sz}`);
  }

  // ── 找出「有 ORDER BY / WHERE 但没索引」的查询模式 ────────────
  // 这里不猜：从 repository 代码里抓真实的 SQL 片段，逐条 EXPLAIN。
  console.log('\n=== 关键查询 EXPLAIN（真实 SQL 模式）===');
  const queries = [
    ['广告日数据：按店铺+日期区间', `
      SELECT shop_id, campaign_id, event_date, impressions, clicks, expense
      FROM shopee_ad_campaign_daily
      WHERE shop_id = $1 AND event_date BETWEEN $2 AND $3
      ORDER BY event_date DESC, campaign_id`],
    ['订单：按店铺+状态+时间倒序', `
      SELECT order_sn, order_status, create_time, total_amount
      FROM shopee_orders
      WHERE shop_id = $1 AND order_status = $2
      ORDER BY create_time DESC LIMIT 100`],
    ['店铺健康：按店铺+日期倒序', `
      SELECT shop_id, event_date, shop_rating, late_shipment_rate
      FROM shopee_shop_health_daily
      WHERE shop_id = $1
      ORDER BY event_date DESC`],
    ['商品：按店铺', `
      SELECT item_id, item_name FROM shopee_products
      WHERE shop_id = $1 ORDER BY update_time DESC LIMIT 50`],
    ['广告：按日期聚合（无店铺过滤）', `
      SELECT event_date, SUM(impressions) imp, SUM(clicks) clk, SUM(expense) exp
      FROM shopee_ad_campaign_daily
      WHERE event_date BETWEEN $1 AND $2
      GROUP BY event_date ORDER BY event_date`],
  ];

  for (const [label, sql] of queries) {
    const params = sql.includes('$2 AND') && label.includes('广告日数据')
      ? [1001, '2026-11-01', '2026-11-30']
      : sql.includes('$2') ? [1001, 'COMPLETED']
        : sql.includes('$1 AND $2') ? ['2026-11-01', '2026-11-30']
          : [1001];
    try {
      const plan = await client.query('EXPLAIN (ANALYZE, BUFFERS) ' + sql, params);
      const text = plan.rows.map(r => r['QUERY PLAN']).join('\n');
      const execTime = (text.match(/Execution Time: ([\d.]+)/) || [])[1];
      const seqScans = (text.match(/Seq Scan/g) || []).length;
      const sortMs = (text.match(/Sort Method.*?:\s*([\d.]+)/) || [])[1];
      const usesIndex = /Index Scan|Index Only Scan|Bitmap Index Scan/.test(text);
      console.log(`\n  【${label}】`);
      console.log(`    执行 ${execTime} ms | 顺序扫描 ${seqScans} 次 | 走索引 ${usesIndex ? '是' : '否'}${sortMs ? ' | 排序 ' + sortMs + ' ms' : ''}`);
      if (seqScans > 0) {
        const scanLine = text.split('\n').filter(l => /Seq Scan/.test(l)).slice(0, 2).join(' | ');
        console.log(`    ${scanLine.replace(/\s+/g, ' ').slice(0, 150)}`);
      }
    } catch (e) {
      console.log(`\n  【${label}】失败：${e.message.split('\n')[0].slice(0, 100)}`);
    }
  }

  await client.end();
}

main().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
