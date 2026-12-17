'use strict';

/**
 * 店铺「重新编辑 + 彻底删除」契约测试。
 *
 * 验证：
 *  - updateProfile 支持增强字段（currency / timezone / sortOrder / operatorLabel /
 *    importSourceShopName / analyticsStartDate）并做格式校验；
 *  - 显式改时区时不再被「国家→时区 pinned」拦下；
 *  - countShopData 按 shop_id 统计存在的表；
 *  - backupShop 删除前落盘 JSON 备份；
 *  - cascadeDeleteShop 在事务里按正确顺序删除（诊断结果先于 cycles），
 *    失败则 ROLLBACK。
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { ShopeeShopProfileRepository, CASCADE_TABLES } = require('../src/shop-profile-repository');

function fakePool({ tables, failOn = null } = {}) {
  const statements = [];
  const client = {
    async query(sql, args) {
      statements.push({ sql, args, tx: true });
      if (failOn && sql.includes(failOn)) throw new Error('boom');
      if (/FROM pg_tables/.test(sql)) {
        return { rows: (tables || []).map(tablename => ({ tablename })) };
      }
      return { rows: [] };
    },
    release() {},
  };
  const pool = {
    statements,
    async query(sql, args) {
      statements.push({ sql, args });
      if (/FROM pg_tables/.test(sql)) {
        return { rows: (tables || []).map(tablename => ({ tablename })) };
      }
      if (/SELECT shop_id FROM shopee_shop_profiles/.test(sql)) return { rows: [{ shop_id: 1 }] };
      if (/SELECT timezone FROM shopee_shop_profiles/.test(sql)) return { rows: [{ timezone: 'Asia/Jakarta' }] };
      if (/SELECT display_name,operator_label FROM shopee_shop_profiles/.test(sql)) {
        return { rows: [{ display_name: 'Redragon ID', operator_label: 'REDRAGON' }] };
      }
      if (/SELECT \* FROM shopee_shop_profiles/.test(sql)) return { rows: [{ shop_id: 1, display_name: 'Redragon ID' }] };
      if (/SELECT d\.\* FROM shopee_diagnosis_results/.test(sql)) return { rows: [{ id: 9 }] };
      if (/SELECT shop_id,display_name/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
    async connect() { return client; },
  };
  return { pool, statements };
}

(async () => {
  // ---------- 1. 增强字段写入 ----------
  {
    const { pool, statements } = fakePool();
    const repo = new ShopeeShopProfileRepository({ pool });
    await repo.updateProfile(1, {
      currency: 'idr',
      timezone: 'Asia/Jakarta',
      sortOrder: '3',
      operatorLabel: 'REDRAGON',
      importSourceShopName: 'redragon.id',
      analyticsStartDate: '2026-01-01',
      displayName: 'Redragon ID',
    }).catch(() => null);
    const update = statements.find(s => /^UPDATE shopee_shop_profiles SET/.test(s.sql.trim()));
    assert.ok(update, 'should issue UPDATE');
    for (const col of ['currency', 'timezone', 'sort_order', 'operator_label',
      'import_source_shop_name', 'analytics_start_date']) {
      assert.ok(update.sql.includes(col), `UPDATE must set ${col}`);
    }
    assert.ok(update.args.includes('IDR'), 'currency should be upper-cased');
    assert.ok(update.args.includes(3), 'sortOrder should be a number');
  }

  // ---------- 2. 格式校验 ----------
  {
    const { pool } = fakePool();
    const repo = new ShopeeShopProfileRepository({ pool });
    await assert.rejects(repo.updateProfile(1, { currency: 'RUPIAH' }), /currency/);
    await assert.rejects(repo.updateProfile(1, { analyticsStartDate: '01/01/2026' }), /analyticsStartDate/);
    await assert.rejects(repo.updateProfile(1, { analyticsStartDate: '2026-02-30' }), /analyticsStartDate/);
    await assert.rejects(repo.updateProfile(1, { timezone: 'Mars/Olympus' }), /timezone/);
    await assert.rejects(repo.updateProfile(1, { sortOrder: '1.5' }), /sortOrder/);
  }

  // ---------- 3. 显式改时区绕开 pinned 拦截 ----------
  {
    const { pool, statements } = fakePool();
    const repo = new ShopeeShopProfileRepository({ pool });
    const updated = await repo.updateProfile(1, { countryCode: 'MY', timezone: '' }).catch(() => null);
    assert.strictEqual(updated, null, 'empty list() result ok');
    const pinnedQuery = statements.find(s => /SELECT timezone FROM shopee_shop_profiles/.test(s.sql));
    assert.ok(!pinnedQuery, 'explicit timezone should skip the pinned-country check');
  }

  // ---------- 4. 影响面统计 ----------
  {
    const present = ['shopee_shop_profiles', 'shopee_orders', 'shopee_order_items'];
    const { pool } = fakePool({ tables: present });
    // 让 count 变有数
    pool.query = async (sql, args) => {
      if (/FROM pg_tables/.test(sql)) return { rows: present.map(t => ({ tablename: t })) };
      if (/SELECT count\(\*\)::int/.test(sql)) return { rows: [{ n: 5 }] };
      if (/SELECT display_name,operator_label/.test(sql)) {
        return { rows: [{ display_name: 'Redragon ID', operator_label: 'REDRAGON' }] };
      }
      return { rows: [] };
    };
    const repo = new ShopeeShopProfileRepository({ pool });
    const impact = await repo.countShopData(1);
    assert.strictEqual(impact.displayName, 'REDRAGON');
    assert.strictEqual(impact.totalRows, 15);
    assert.strictEqual(impact.tables.shopee_orders, 5);
    assert.ok(!('shopee_products' in impact.tables), 'missing tables should not be counted');
  }

  // ---------- 4b. 动态发现新增历史表，避免删店残留 ----------
  {
    const { pool } = fakePool();
    pool.query = async sql => {
      if (/FROM information_schema\.columns/.test(sql)) {
        return { rows: [
          { table_name: 'shopee_shop_profiles' },
          { table_name: 'shopee_product_ads_shop_daily' },
          { table_name: 'shopee_traffic_import_history' },
        ] };
      }
      if (/SELECT count\(\*\)::int/.test(sql)) return { rows: [{ n: 2 }] };
      if (/SELECT display_name,operator_label/.test(sql)) return { rows: [{ display_name: 'Shop', operator_label: null }] };
      return { rows: [] };
    };
    const repo = new ShopeeShopProfileRepository({ pool });
    const impact = await repo.countShopData(1);
    assert.strictEqual(impact.tables.shopee_product_ads_shop_daily, 2);
    assert.strictEqual(impact.tables.shopee_traffic_import_history, 2);
  }

  // ---------- 5. 备份落盘 ----------
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-del-test-'));
    const present = ['shopee_shop_profiles', 'shopee_orders', 'shopee_analysis_cycles'];
    const { pool } = fakePool({ tables: present });
    const repo = new ShopeeShopProfileRepository({ pool });
    const result = await repo.backupShop(1, { backupDir: dir });
    assert.ok(fs.existsSync(result.file), 'backup file should exist');
    assert.strictEqual(fs.statSync(result.file).mode & 0o777, 0o600, 'backup file must be owner-only');
    const snapshot = JSON.parse(fs.readFileSync(result.file, 'utf8'));
    assert.strictEqual(snapshot.shopId, 1);
    assert.ok(Array.isArray(snapshot.tables.shopee_orders));
    assert.deepStrictEqual(snapshot.tables.shopee_diagnosis_results, [{ id: 9 }]);
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // ---------- 6. 级联删除：事务 + 顺序 ----------
  {
    const present = ['shopee_shop_profiles', 'shopee_orders', 'shopee_analysis_cycles', 'shopee_app_tokens'];
    const { pool, statements } = fakePool({ tables: present });
    const repo = new ShopeeShopProfileRepository({ pool });
    const result = await repo.cascadeDeleteShop(1);
    assert.strictEqual(result.deletedTables, 4);
    const txSql = statements.filter(s => s.tx).map(s => s.sql);
    assert.strictEqual(txSql[0], 'BEGIN');
    assert.ok(txSql[txSql.length - 1] === 'COMMIT');
    const diagIdx = txSql.findIndex(sql => /DELETE FROM shopee_diagnosis_results/.test(sql));
    const cyclesIdx = txSql.findIndex(sql => /DELETE FROM shopee_analysis_cycles/.test(sql));
    assert.ok(diagIdx > 0 && cyclesIdx > 0 && diagIdx < cyclesIdx,
      'diagnosis cleanup must run before cycles are deleted');
    const profileIdx = txSql.findIndex(sql => /DELETE FROM shopee_shop_profiles/.test(sql));
    assert.strictEqual(profileIdx, txSql.indexOf('COMMIT') - 1, 'profile table is deleted last');
    // tiktok 表绝不能出现
    assert.ok(!txSql.some(sql => /tiktok_/.test(sql)), 'must never touch tiktok tables');
  }

  // ---------- 7. 级联删除失败要回滚 ----------
  {
    const present = ['shopee_shop_profiles', 'shopee_orders'];
    const { pool, statements } = fakePool({ tables: present, failOn: 'DELETE FROM shopee_orders' });
    const repo = new ShopeeShopProfileRepository({ pool });
    await assert.rejects(repo.cascadeDeleteShop(1), /boom/);
    const txSql = statements.filter(s => s.tx).map(s => s.sql);
    assert.ok(txSql.includes('ROLLBACK'), 'failure should roll back');
    assert.ok(!txSql.includes('COMMIT'), 'failure must not commit');
  }

  // ---------- 8. 删除清单必须覆盖 shopee 表且排除 tiktok ----------
  {
    assert.ok(CASCADE_TABLES.includes('shopee_shop_profiles'));
    assert.ok(CASCADE_TABLES.includes('shopee_app_tokens'));
    assert.ok(CASCADE_TABLES.includes('shopee_user_shops'));
    assert.ok(CASCADE_TABLES.every(t => t.startsWith('shopee_')), 'only shopee_* tables');
    assert.ok(!CASCADE_TABLES.some(t => t.startsWith('tiktok_')), 'no tiktok tables');
  }

  // ---------- 9. 停用/删除后的店铺不能再出现在健康页 ----------
  {
    const router = fs.readFileSync(path.join(__dirname, '..', 'src', 'http-router.js'), 'utf8');
    const healthRoute = router.slice(router.indexOf("router.get('/shop-health'"));
    const body = healthRoute.slice(0, healthRoute.indexOf('router.get(', 10));
    assert.ok(/listShops\(\{\s*activeOnly:\s*true\s*\}\)/.test(body),
      'shop-health must only list active shops');
    const ui = fs.readFileSync(path.join(__dirname, '..', 'web', 'platform-connections-ui-v1.js'), 'utf8');
    assert.ok(ui.includes('/api/shopee-analytics/shops?include_inactive=1'),
      'connections panel must load inactive shops so they can still be edited or deleted');
  }

  console.log('shop delete + enhanced edit tests: ok');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
