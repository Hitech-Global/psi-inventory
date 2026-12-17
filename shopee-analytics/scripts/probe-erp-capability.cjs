#!/usr/bin/env node
'use strict';

/**
 * What the ERP application can actually do, right now, for each shop.
 *
 * The ledger says a shop is authorized. That is not the same as saying
 * the figures can be fetched: a token may have lapsed, the endpoint may
 * refuse, and the step may have been skipped without a word. So this
 * asks the platform directly, one shop at a time, and says what came
 * back for each of the three things the ERP application gives.
 *
 * Usage:
 *   node scripts/probe-erp-capability.cjs [--shop 1326456001] [--json]
 *
 * It only reads. It writes nothing to the database.
 */

const { createAnalyticsPool } = require('../src/pg');
const { loadAppCredential } = require('../src/config');
const { loadMasterKey } = require('../src/token-crypto');
const { ShopeeTokenRepository } = require('../src/token-repository');
const { ShopeeTokenManager } = require('../src/token-manager');
const { createRoleClient } = require('../src/client-factory');
const { fetchShopHealth } = require('../src/sync-account-health');
const { fetchShopTraffic } = require('../src/sync-business-insights');

function parseArgs(argv) {
  const args = { shopIds: [], json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--json') args.json = true;
    else if (value === '--shop') {
      const raw = String(argv[index + 1] || '');
      args.shopIds = raw.split(',').map(part => Number(part.trim())).filter(Number.isSafeInteger);
      index += 1;
    }
  }
  return args;
}

/**
 * One call, and what came of it.
 */
async function attempt(label, fn) {
  try {
    const result = await fn();
    return { label, ok: true, detail: result };
  } catch (error) {
    return {
      label,
      ok: false,
      error: error && error.message ? error.message : String(error),
      code: error && error.code ? error.code : null,
    };
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  const tokenRepository = new ShopeeTokenRepository({ pool, masterKey: loadMasterKey() });
  const tokenManager = new ShopeeTokenManager({
    tokenRepository,
    credentialLoader: role => loadAppCredential(role, { requireToken: false }),
  });
  const erp = createRoleClient('ERP', { tokenManager });

  try {
    const profiles = await pool.query(
      `SELECT p.shop_id, p.display_name, p.operator_label,
              EXISTS (SELECT 1 FROM shopee_app_tokens t
                      WHERE t.app_role='ERP' AND t.shop_id=p.shop_id) AS has_erp,
              EXISTS (SELECT 1 FROM shopee_app_tokens t
                      WHERE t.app_role='ADS' AND t.shop_id=p.shop_id) AS has_ads
       FROM shopee_shop_profiles p
       WHERE p.active = true
       ORDER BY p.shop_id`,
    );
    const rows = args.shopIds.length
      ? profiles.rows.filter(row => args.shopIds.includes(Number(row.shop_id)))
      : profiles.rows;

    const report = [];
    for (const row of rows) {
      const shopId = Number(row.shop_id);
      const entry = {
        shopId,
        name: row.operator_label || row.display_name,
        hasErpToken: Boolean(row.has_erp),
        hasAdsToken: Boolean(row.has_ads),
        checks: [],
      };

      const state = await tokenRepository.state({ appRole: 'ERP', shopId });
      entry.erpTokenState = state.state;
      entry.erpTokenExpiresAt = state.expiresAt ? state.expiresAt.toISOString() : null;

      if (state.state === 'none') {
        entry.checks.push({ label: 'token', ok: false, error: 'NO_ERP_TOKEN' });
        report.push(entry);
        continue;
      }

      const accessToken = await attempt('token', () => erp.getAccessToken(shopId));
      entry.checks.push(accessToken);
      if (!accessToken.ok) {
        report.push(entry);
        continue;
      }
      const token = accessToken.detail;

      entry.checks.push(await attempt('accountHealth', () => fetchShopHealth({
        client: erp.client,
        shopId,
        accessToken: token,
      })));
      entry.checks.push(await attempt('shopTraffic', () => fetchShopTraffic({
        client: erp.client,
        shopId,
        accessToken: token,
        startDate: new Date(Date.now() - 2 * 86400 * 1000).toISOString().slice(0, 10),
        endDate: new Date().toISOString().slice(0, 10),
      })));

      report.push(entry);
    }

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    for (const entry of report) {
      console.log(`\n=== ${entry.name} (#${entry.shopId}) ===`);
      console.log(`  ERP token : ${entry.erpTokenState}${entry.erpTokenExpiresAt ? ` (until ${entry.erpTokenExpiresAt})` : ''}`);
      console.log(`  ADS token : ${entry.hasAdsToken ? 'yes' : 'no'}`);
      for (const check of entry.checks) {
        if (check.ok) {
          console.log(`  ✓ ${check.label}`);
        } else {
          console.log(`  ✗ ${check.label}: ${check.error}${check.code ? ` [${check.code}]` : ''}`);
        }
      }
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}
