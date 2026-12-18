'use strict';

/**
 * 一次性探测：评价数/评分能从哪些「官方」接口拿到？
 *  1) ERP  accountHealth  -> /api/v2/account_health/get_shop_performance  （店铺级 shop_rating）
 *  2) ADS  productBaseInfo -> /api/v2/product/get_item_base_info          （商品详情原始字段，确认有无 item_rating）
 *
 * 在 app 容器内运行（那里有 partner 凭证 / masterKey / DB）。
 * 只打一家店，遵守限流 —— 拿到字段结构就停。
 *
 *   docker exec -i shopee-analytics-app-1 node - < scripts/probe-rating.cjs
 */
const { createAnalyticsPool } = require('../src/pg');
const { createSyncRuntime } = require('../src/sync-runtime');

function unwrap(payload) {
  return payload && payload.response ? payload.response : payload || {};
}

const { ENDPOINTS } = require('../src/catalog');

async function tryCall(label, roleClient, shopId, endpointKey, params) {
  try {
    const accessToken = await roleClient.getAccessToken(shopId);
    const ep = ENDPOINTS[endpointKey];
    const payload = await roleClient.client.shopRequest({
      path: ep.path,
      shopId,
      accessToken,
      method: ep.method,
      query: params,
    });
    const data = unwrap(payload);
    console.log(`\n===== ${label} OK =====`);
    console.log('error:', payload.error, '| message:', payload.message);
    console.log(JSON.stringify(data).slice(0, 3500));
    return data;
  } catch (err) {
    console.log(`\n===== ${label} FAIL: ${err && err.message ? err.message : err} =====`);
    return null;
  }
}

async function main() {
  const shopId = Number(process.argv[2] || 1326456001);
  const pool = createAnalyticsPool();
  const runtime = createSyncRuntime({ pool });
  const { roleClients } = runtime;

  // 取一个真实在库的商品 id
  const itemRow = await pool.query(
    'SELECT item_id FROM shopee_products WHERE shop_id=$1 LIMIT 1', [shopId]
  );
  const itemId = itemRow.rows[0] && Number(itemRow.rows[0].item_id);
  console.log(`shop=${shopId} item=${itemId}`);
  console.log('roles:', Object.keys(roleClients).join(','));

  // 1) 官方店铺评分（ERP）
  if (roleClients.ERP) {
    await tryCall('ERP accountHealth (shop_rating)', roleClients.ERP, shopId, 'accountHealth', {});
  } else {
    console.log('\n===== ERP client 未配置 =====');
  }

  // 2) 商品详情原始字段（ADS）——确认有无 item_rating / rating_star / rating_count
  if (roleClients.ADS && itemId) {
    await tryCall('ADS productBaseInfo (item fields)', roleClients.ADS, shopId, 'productBaseInfo', { item_id_list: [itemId] });
  }

  await pool.end();
}

main().catch(err => { console.error('FATAL', err && err.stack || err); process.exit(1); });
