'use strict';

const { countryName } = require('./country-names');
const { resolveShopTimezone } = require('./shop-timezone');

/**
 * A shop's number, as a number.
 *
 * The number comes from the platform, so it is checked rather than
 * trusted: a value that is not a positive whole number would be stored
 * as a shop and would then be asked for figures that cannot exist.
 */
function positiveShopId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('shopId must be a positive integer');
  return id;
}

class ShopeeShopProfileRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  async upsert(profile) {
    const shopId = Number(profile.shopId ?? profile.shop_id);
    if (!Number.isSafeInteger(shopId) || shopId <= 0) throw new Error('shopId must be a positive integer');

    const displayName = String(profile.displayName ?? profile.display_name ?? '').trim();
    const countryCode = String(profile.countryCode ?? profile.country_code ?? '').trim().toUpperCase();
    const brandCode = String(profile.brandCode ?? profile.brand_code ?? '').trim().toUpperCase();
    const currency = String(profile.currency ?? '').trim().toUpperCase();
    const timezone = String(profile.timezone ?? '').trim();

    if (!displayName) throw new Error('displayName is required');
    if (!countryCode) throw new Error('countryCode is required');
    if (!brandCode) throw new Error('brandCode is required');
    if (!currency) throw new Error('currency is required');
    if (!timezone) throw new Error('timezone is required');

    await this.pool.query(
      `INSERT INTO shopee_shop_profiles
       (shop_id,display_name,country_code,country_name,brand_code,brand_name,currency,timezone,
        brand_portal_timezone,brand_portal_principal_id,marketplace_region,analytics_start_date,gms_campaign_seed_ids,
        active,sort_order,note,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,now())
       ON CONFLICT (shop_id) DO UPDATE SET
        display_name=EXCLUDED.display_name,
        country_code=EXCLUDED.country_code,
        -- ★ 空的不要覆盖已有的：同步时有时带国家名、有时不带，
        --   「以新值为准」会把已经填好的名字清成空，页面再回落到代码，
        --   同一个国家于是出现两种写法。
        country_name=COALESCE(NULLIF(EXCLUDED.country_name,''),shopee_shop_profiles.country_name),
        brand_code=EXCLUDED.brand_code,
        brand_name=COALESCE(NULLIF(EXCLUDED.brand_name,''),shopee_shop_profiles.brand_name),
        currency=EXCLUDED.currency,
        timezone=EXCLUDED.timezone,
        brand_portal_timezone=EXCLUDED.brand_portal_timezone,
        brand_portal_principal_id=COALESCE(EXCLUDED.brand_portal_principal_id,shopee_shop_profiles.brand_portal_principal_id),
        marketplace_region=EXCLUDED.marketplace_region,
        analytics_start_date=EXCLUDED.analytics_start_date,
        gms_campaign_seed_ids=EXCLUDED.gms_campaign_seed_ids,
        active=EXCLUDED.active,
        sort_order=EXCLUDED.sort_order,
        note=EXCLUDED.note,
        updated_at=now()`,
      [
        shopId,
        displayName,
        countryCode,
        profile.countryName ?? profile.country_name ?? null,
        brandCode,
        profile.brandName ?? profile.brand_name ?? null,
        currency,
        timezone,
        profile.brandPortalTimezone ?? profile.brand_portal_timezone ?? null,
        profile.brandPortalPrincipalId ?? profile.brand_portal_principal_id ?? null,
        profile.marketplaceRegion ?? profile.marketplace_region ?? null,
        profile.analyticsStartDate ?? profile.analytics_start_date ?? null,
        (profile.gmsCampaignSeedIds ?? profile.gms_campaign_seed_ids ?? [])
          .map(Number).filter(Number.isSafeInteger),
        profile.active === undefined ? true : Boolean(profile.active),
        Number.isFinite(Number(profile.sortOrder ?? profile.sort_order))
          ? Number(profile.sortOrder ?? profile.sort_order)
          : 0,
        profile.note ?? null,
      ],
    );
  }

  async registerApiAuthorized({ shopId, operatorLabel = null }) {
    const id = Number(shopId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('shopId must be a positive integer');
    const label = operatorLabel == null ? null : String(operatorLabel).trim() || null;
    const token = await this.pool.query(
      `SELECT 1 FROM shopee_app_tokens WHERE app_role='ADS' AND shop_id=$1 LIMIT 1`,
      [id],
    );
    if (!token.rows.length) {
      const error = new Error(`No matching ADS OAuth token exists for shop ${id}`);
      error.code = 'ADS_TOKEN_REQUIRED'; error.status = 422; throw error;
    }
    await this.pool.query(
      `INSERT INTO shopee_shop_profiles
       (shop_id,display_name,operator_label,import_source_shop_name,data_source_capability,active,updated_at)
       VALUES ($1,$2,$3,NULL,'API_AND_MANUAL',true,now())
       ON CONFLICT (shop_id) DO UPDATE SET
         display_name=EXCLUDED.display_name,operator_label=EXCLUDED.operator_label,
         import_source_shop_name=NULL,data_source_capability='API_AND_MANUAL',active=true,updated_at=now()`,
      [id, `Shop ${id}`, label],
    );
    return (await this.list({ activeOnly: false })).find(row => row.shopId === id) || null;
  }

  async ensureAnalyticsStartDate({ shopId, startDate }) {
    const id = Number(shopId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('shopId must be a positive integer');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startDate || ''))) throw new Error('startDate must be YYYY-MM-DD');
    const result = await this.pool.query(
      `UPDATE shopee_shop_profiles
       SET analytics_start_date=COALESCE(analytics_start_date,$2::date),updated_at=now()
       WHERE shop_id=$1
       RETURNING to_char(analytics_start_date,'YYYY-MM-DD') AS analytics_start_date`,
      [id, startDate],
    );
    if (!result.rows.length) throw new Error(`Shop profile ${id} not found`);
    return result.rows[0].analytics_start_date;
  }

  /**
   * Record a shop that has just been authorized.
   *
   * A shop can be authorized before it is known here — the reader adds it
   * from the settings panel, and the shop's number only becomes known when
   * the code is exchanged. The shop is then on the platform, reachable
   * through the token, and it would be wrong to leave it unregistered: its
   * figures would never arrive because there would be nowhere to put them.
   */
  async registerApiShop({ shopId, countryCode, brandCode, displayName, importSourceShopName = null }) {
    const id = positiveShopId(shopId);
    const country = String(countryCode || '').trim().toUpperCase();
    const brand = String(brandCode || '').trim().toUpperCase();
    const name = String(displayName || '').trim() || `Shop ${id}`;
    if (!country) throw new Error('countryCode is required to register a shop');
    if (!brand) throw new Error('brandCode is required to register a shop');
    const sourceName = importSourceShopName == null ? null : String(importSourceShopName).trim() || null;
    await this.pool.query(
      `INSERT INTO shopee_shop_profiles
       (shop_id,display_name,operator_label,import_source_shop_name,country_code,brand_code,
        data_source_capability,active,updated_at)
       VALUES ($1,$2,$2,$3,$4,$5,'API_AND_MANUAL',true,now())
       ON CONFLICT (shop_id) DO UPDATE SET
         display_name=EXCLUDED.display_name,
         operator_label=EXCLUDED.operator_label,
         import_source_shop_name=COALESCE(EXCLUDED.import_source_shop_name,shopee_shop_profiles.import_source_shop_name),
         country_code=EXCLUDED.country_code,
         brand_code=EXCLUDED.brand_code,
         data_source_capability='API_AND_MANUAL',
         active=true,
         updated_at=now()`,
      [id, name, sourceName, country, brand],
    );
    return { shopId: id, displayName: name, countryCode: country, brandCode: brand };
  }

  async upsertMany(profiles) {
    for (const profile of profiles || []) await this.upsert(profile);
    return { configured: (profiles || []).length };
  }

  /**
   * 改一家店的档案。
   *
   * ★ 为什么需要它 ——
   *   3PF 场景下同一个卖家账号挂着好几家店，
   *   而它们的显示名、品牌、国家常常是**登记时随手填的**：
   *   「Redragon MY 3PF」跟「Redragon Thailand OS」可能都填了同一个国家，
   *   同一个账号下的几家店更是常常重名。
   *   读者在页面上分不清是哪一家，就没法判断授权有没有配对。
   *   → 所以要有一个就地改档案的入口。
   *
   * ★ 只改**档案**（我们自己记的东西）——
   *   不碰令牌、不碰平台上的任何设置。
   *   改国家代码会影响时区推断，所以时区留空时按新国家重算一次。
   *
   * @param {number} shopId
   * @param {object} patch displayName / brandCode / brandName / countryCode /
   *                       accountGroup / note / active
   * @returns {Promise<object|null>} 改完之后的档案
   */
  async updateProfile(shopId, patch = {}) {
    const id = Number(shopId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('shopId must be a positive integer');

    const exists = await this.pool.query(
      'SELECT shop_id FROM shopee_shop_profiles WHERE shop_id=$1',
      [id],
    );
    if (!exists.rows.length) return null;

    const sets = [];
    const values = [id];

    const push = (column, value) => {
      values.push(value);
      sets.push(`${column}=$${values.length}`);
    };

    if (patch.displayName !== undefined) {
      const displayName = String(patch.displayName || '').trim();
      if (!displayName) throw new Error('displayName cannot be empty');
      push('display_name', displayName);
    }
    if (patch.brandCode !== undefined) {
      const brandCode = String(patch.brandCode || '').trim().toUpperCase();
      if (!brandCode) throw new Error('brandCode cannot be empty');
      push('brand_code', brandCode);
    }
    if (patch.brandName !== undefined) {
      const brandName = String(patch.brandName || '').trim();
      push('brand_name', brandName || null);
    }
    if (patch.countryCode !== undefined) {
      const countryCode = String(patch.countryCode || '').trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(countryCode)) throw new Error('countryCode must be a two-letter code');
      push('country_code', countryCode);
    }
    if (patch.accountGroup !== undefined) {
      // ★ 空字符串是「这个店不属于任何账号分组」——
      //   这本身是一个合法的答案（3PF 之外的普通店就是这种）。
      const accountGroup = String(patch.accountGroup || '').trim();
      push('account_group', accountGroup || null);
    }
    if (patch.note !== undefined) {
      push('note', String(patch.note || '').trim() || null);
    }
    if (patch.active !== undefined) {
      push('active', Boolean(patch.active));
    }
    if (!sets.length) throw new Error('nothing to update');

    // ★ 改了国家就可能改了时区 ——
    //   档案里的 timezone 是空的时候，时区是按 country_code 推断的
    //   （见 src/shop-timezone.js），推断值不落库，
    //   所以这里**不用**动 timezone 列，读的时候会自动按新国家重算。
    //   但档案里原本填死了时区的那几家，改国家后要提醒一句 ——
    //   否则读者会看到「改了国家，时区却没变」。
    const countryChanged = sets.some(set => set.startsWith('country_code='));
    if (countryChanged) {
      const tz = await this.pool.query(
        'SELECT timezone FROM shopee_shop_profiles WHERE shop_id=$1',
        [id],
      );
      const pinned = String(tz.rows[0] && tz.rows[0].timezone || '').trim();
      if (pinned) {
        const error = new Error(
          `这家店的时区在档案里填的是 ${pinned}。改了国家之后它不会再自动跟着变 —— 请确认它是否还正确。`,
        );
        error.code = 'SHOP_TIMEZONE_PINNED';
        error.status = 409;
        error.shopId = id;
        error.pinnedTimezone = pinned;
        throw error;
      }
    }

    sets.push('updated_at=now()');
    await this.pool.query(
      `UPDATE shopee_shop_profiles SET ${sets.join(',')} WHERE shop_id=$1`,
      values,
    );
    return (await this.list({ activeOnly: false })).find(row => row.shopId === id) || null;
  }

  async list({ activeOnly = true } = {}) {
    const result = await this.pool.query(
      `SELECT
         p.shop_id,p.display_name,p.country_code,p.country_name,p.brand_code,p.brand_name,
         p.currency,p.timezone,p.brand_portal_timezone,p.brand_portal_principal_id,p.marketplace_region,
         to_char(p.analytics_start_date,'YYYY-MM-DD') AS analytics_start_date,
         p.gms_campaign_seed_ids,p.active,p.sort_order,p.note,p.updated_at,p.operator_label,p.import_source_shop_name,p.data_source_capability,
         p.account_group,
         s.shop_name AS api_shop_name,s.region AS api_region,s.status AS api_status,s.synced_at AS api_synced_at,
         EXISTS (SELECT 1 FROM shopee_app_tokens t WHERE t.app_role='ADS' AND t.shop_id=p.shop_id) AS oauth_authorized,
         EXISTS (SELECT 1 FROM shopee_app_tokens t WHERE t.app_role='ERP' AND t.shop_id=p.shop_id) AS erp_authorized,
         EXISTS (SELECT 1 FROM shopee_app_tokens t WHERE t.app_role='MARKETING' AND t.shop_id=p.shop_id) AS marketing_authorized,
         -- The backend's Marketing app (Live 2041936) is the one that may read the shop's own traffic; the MARKETING role is the affiliate app (Live 2045585), which may not.
         EXISTS (SELECT 1 FROM shopee_app_tokens t WHERE t.app_role='STORE_OPS_BRAIN' AND t.shop_id=p.shop_id) AS store_ops_brain_authorized,
         -- ★ Brand Portal 的令牌记在**品牌主体**上 ——
         --   比的是 principal_id，不是 shop_id。
         EXISTS (SELECT 1 FROM shopee_app_tokens t
                  WHERE t.app_role='BRAND_PORTAL'
                    AND p.brand_portal_principal_id IS NOT NULL
                    AND t.shop_id = p.brand_portal_principal_id) AS brand_portal_authorized
       FROM shopee_shop_profiles p
       LEFT JOIN shopee_shops s ON s.shop_id=p.shop_id
       WHERE ($1::boolean=false OR p.active=true)
       ORDER BY p.country_code,p.brand_code,p.sort_order,p.display_name,p.shop_id`,
      [activeOnly],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      displayName: row.operator_label || row.display_name,
      operatorLabel: row.operator_label,
      importSourceShopName: row.import_source_shop_name,
      dataSourceCapability: row.data_source_capability,
      countryCode: row.country_code,
      countryName: countryName(row.country_code, row.country_name),
      brandCode: row.brand_code,
      brandName: row.brand_name,
      currency: row.currency,
      // ★ 时区只写一次 ——
      //   上面已经按国家推导过了，这里再写一遍原始字段，
      //   就把推导出来的那个盖掉了：五家店于是又变成「没有时区」。
      //   （同一个 key 写两遍，后面的赢 —— 这是个安静的错误。）
      timezone: resolveShopTimezone(row),
      brandPortalTimezone: row.brand_portal_timezone,
      brandPortalPrincipalId: row.brand_portal_principal_id == null ? null : Number(row.brand_portal_principal_id),
      marketplaceRegion: row.marketplace_region,
      analyticsStartDate: row.analytics_start_date ? String(row.analytics_start_date).slice(0, 10) : null,
      gmsCampaignSeedIds: (row.gms_campaign_seed_ids || []).map(Number),
      active: row.active,
      sortOrder: row.sort_order,
      note: row.note,
      // ★ 卖家账号分组（3PF）——
      //   一个账号下面挂着好几个不同的 shop_id，
      //   页面上要把它们归到一起，读者才认得出「这几家是同一个账号」。
      accountGroup: row.account_group || null,
      updatedAt: row.updated_at,
      apiShopName: row.api_shop_name,
      apiRegion: row.api_region,
      apiStatus: row.api_status,
      apiSyncedAt: row.api_synced_at,
      oauthAuthorized: Boolean(row.oauth_authorized),
      // ★ ERP 是另一个应用、另一把钥匙 ——
      //   拿 ADS 的授权去代表 ERP，等于说「有广告授权的店才算接了 ERP」。
      //   于是七家店都有 ERP 授权，却有五家从没进过同步：
      //   页面上写着「缺少 ERP 连接」，其实它早就接上了。
      erpAuthorized: Boolean(row.erp_authorized),
      marketingAuthorized: Boolean(row.marketing_authorized),
      storeOpsBrainAuthorized: Boolean(row.store_ops_brain_authorized),
      brandPortalAuthorized: Boolean(row.brand_portal_authorized),
    }));
  }
}

module.exports = { ShopeeShopProfileRepository };
