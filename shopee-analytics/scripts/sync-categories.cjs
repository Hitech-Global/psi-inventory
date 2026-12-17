'use strict';

/**
 * 手动拉取 Shopee 站点类目树，回填 shopee_categories。
 *
 * get_category 是站点级公开接口，但本系统的 client 签名强制要 shop access_token，
 * 所以从库里取一家店的现有 token（任意已授权 ADS 的店即可）来签名。
 * 类目是站点级公共数据，拉一次可供所有店的商品明细显示类目名称。
 *
 * 用法（在有 runtime/.env 的部署环境里）：
 *   node shopee-analytics/scripts/sync-categories.cjs --shop-id 102291996 --role ADS
 *   node shopee-analytics/scripts/sync-categories.cjs --shop-id 102291996 --role ADS --language zh
 */

const { createAnalyticsPool } = require('../src/pg');
const { createRoleClient } = require('../src/client-factory');
const { CategoryRepository } = require('../src/category-repository');
const { syncCategories } = require('../src/category-sync');
const { loadAppCredential } = require('../src/config');
const { ShopeeTokenRepository } = require('../src/token-repository');
const { loadMasterKey } = require('../src/token-crypto');

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const role = (arg('role', 'ADS') || 'ADS').toUpperCase();
  const shopId = Number(arg('shop-id', null));
  if (!Number.isSafeInteger(shopId) || shopId <= 0) {
    throw new Error('A shop_id with a stored token is required: --shop-id <id>');
  }

  const pool = createAnalyticsPool();
  const categoryRepository = new CategoryRepository({ pool });
  const tokenRepository = new ShopeeTokenRepository({ pool, masterKey: loadMasterKey() });
  try {
    const token = await tokenRepository.load({ appRole: role, shopId });
    if (!token || !token.accessToken) {
      throw new Error(`No stored ${role} token for shop ${shopId}; authorize the app first`);
    }
    const cred = loadAppCredential(role, { requireToken: false });
    if (!cred.partnerId || !cred.partnerKey) {
      throw new Error(`No partner credentials for ${role}`);
    }
    const client = createRoleClient(role, { credential: cred }).client;
    const language = arg('language', 'en');
    const result = await syncCategories({
      client, shopId, accessToken: token.accessToken, categoryRepository, language,
    });
    const cached = await categoryRepository.count();
    console.log(`Categories fetched: ${result.categoryCount}, written: ${result.written}, cached total: ${cached}`);
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
