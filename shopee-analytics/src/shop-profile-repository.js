'use strict';

const fs = require('fs');
const path = require('path');
const { countryName } = require('./country-names');
const { resolveShopTimezone } = require('./shop-timezone');

/**
 * ★ 级联删除时要清掉的 shopee_* 表 ——
 *   它们都带 shop_id，按这家店的编号存数据。
 * ★ 全部是 shopee 前缀：**不含任何 tiktok_* 表** ——
 *   TikTok 的 shop_id 是字符串，跟这里数字的店铺号是两套东西，
 *   拿数字店号去删会删错（或者删不到）。
 * ★ shopee_diagnosis_results 没有 shop_id，它通过 cycle_id
 *   挂在 shopee_analysis_cycles 上（ON DELETE CASCADE），
 *   所以删掉 cycles 时会自动跟着删，不必单列。
 * ★ shopee_event_calendar 是全局日历，不带 shop_id，不能删。
 */
const CASCADE_TABLES = [
  'shopee_video_daily',
  'shopee_video_item',
  'shopee_livestream_session',
  'shopee_shop_livestream_daily',
  'shopee_app_tokens',
  'shopee_raw_api_snapshots',
  'shopee_shops',
  'shopee_products',
  'shopee_product_models',
  'shopee_ad_campaigns',
  'shopee_ad_campaign_setting_history',
  'shopee_ad_campaign_membership_daily',
  'shopee_ad_campaign_daily',
  'shopee_ad_campaign_hourly',
  'shopee_ad_item_daily',
  'shopee_ad_gms_deleted_items',
  'shopee_recommended_roi_history',
  'shopee_orders',
  'shopee_order_items',
  'shopee_vouchers',
  'shopee_voucher_items',
  'shopee_discounts',
  'shopee_discount_items',
  'shopee_returns',
  'shopee_return_items',
  'shopee_shop_bi_daily',
  'shopee_product_traffic_daily',
  'shopee_affiliate_daily',
  'shopee_affiliate_content_daily',
  'shopee_affiliate_partner_daily',
  'shopee_seller_centre_ads_period',
  'shopee_shop_health_daily',
  'shopee_shop_health_events',
  'shopee_product_card_period',
  'shopee_product_card_daily',
  'shopee_shop_strategy_config',
  'shopee_item_strategy_config',
  'shopee_operation_history',
  'shopee_analysis_cycles',
  'shopee_skill_reports',
  'shopee_sync_state',
  'shopee_ad_promotion_daily',
  'shopee_ad_promotion_item_daily',
  'shopee_user_shops',
  'shopee_order_fees',
  // ★ 主表最后删 —— 上面的数据都清完再删档案本身。
  'shopee_shop_profiles',
];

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
    // ★ 增强编辑字段 —— 都是档案里本来就有的列，
    //   原来编辑弹窗没放进去，只能改数据库。现在放到页面上。
    if (patch.currency !== undefined) {
      const currency = String(patch.currency || '').trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new Error('currency must be a three-letter code');
      push('currency', currency);
    }
    // ★ 时区：空字符串 = 恢复「按国家自动推断」——
    //   档案里 timezone 那列存空，读的时候 resolveShopTimezone 会按
    //   country_code 推一个出来。显式填了时区才算「钉死」。
    if (patch.timezone !== undefined) {
      const timezone = String(patch.timezone || '').trim();
      if (timezone) {
        try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date()); }
        catch { throw new Error('timezone must be a valid IANA timezone'); }
      }
      push('timezone', timezone);
    }
    if (patch.sortOrder !== undefined) {
      const sortOrder = Number(patch.sortOrder);
      if (!Number.isFinite(sortOrder) || !Number.isInteger(sortOrder)) {
        throw new Error('sortOrder must be an integer');
      }
      push('sort_order', sortOrder);
    }
    // ★ 运营标签 —— 3PF 场景下平台接口返回的店铺名， readers 认的是它。
    if (patch.operatorLabel !== undefined) {
      const operatorLabel = String(patch.operatorLabel || '').trim();
      push('operator_label', operatorLabel || null);
    }
    if (patch.importSourceShopName !== undefined) {
      const importSourceShopName = String(patch.importSourceShopName || '').trim();
      push('import_source_shop_name', importSourceShopName || null);
    }
    if (patch.analyticsStartDate !== undefined) {
      const analyticsStartDate = String(patch.analyticsStartDate || '').trim();
      if (analyticsStartDate) {
        const parsed = new Date(`${analyticsStartDate}T00:00:00Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(analyticsStartDate)
          || !Number.isFinite(parsed.getTime())
          || parsed.toISOString().slice(0, 10) !== analyticsStartDate) {
          throw new Error('analyticsStartDate must be a valid YYYY-MM-DD date');
        }
      }
      push('analytics_start_date', analyticsStartDate || null);
    }
    if (!sets.length) throw new Error('nothing to update');

    // ★ 改了国家就可能改了时区 ——
    //   档案里的 timezone 是空的时候，时区是按 country_code 推断的
    //   （见 src/shop-timezone.js），推断值不落库，
    //   所以这里**不用**动 timezone 列，读的时候会自动按新国家重算。
    //   但档案里原本填死了时区的那几家，改国家后要提醒一句 ——
    //   否则读者会看到「改了国家，时区却没变」。
    const countryChanged = sets.some(set => set.startsWith('country_code='));
    // ★ 本次编辑里用户已经显式处理了时区（填值或清空），
    //   就说明他清楚时区的事，不必再用 pinned 挡一下。
    const timezoneTouched = sets.some(set => set.startsWith('timezone='));
    if (countryChanged && !timezoneTouched) {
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
         -- ★ 视频与直播属于主播个人（user），每日同步要用这两个 user_id 调
         --   VIDEO / ONLINE 应用；以前这里漏查，导致 videos/livestreams 步骤
         --   永远因 profile.videoUserId 为空而被跳过，令牌也无人续期。
         p.video_user_id,p.livestream_user_id,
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
      videoUserId: row.video_user_id == null ? null : Number(row.video_user_id),
      livestreamUserId: row.livestream_user_id == null ? null : Number(row.livestream_user_id),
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

  /**
   * ★ 删除一家店之前，先数清楚会波及多少数据 ——
   *   页面上要把这个数字摆给操作人看，
   *   他才知道自己按下去会删掉什么。
   * ★ 只数真实存在的表（老库可能缺某张表），缺的当 0。
   * ★ BRAND_PORTAL 令牌是按 principal_id 记的 ——
   *   如果这家店正好是某个品牌的主体，令牌不在它自己的 shop_id 下，
   *   这里单独数一份，避免「删了店却留着主体令牌」的悬空。
   */
  async countShopData(shopId) {
    const id = positiveShopId(shopId);
    const existing = await this.#shopDataTables(this.pool);
    const counts = {};
    for (const table of existing) {
      const result = await this.pool.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE shop_id=$1`,
        [id],
      );
      counts[table] = Number(result.rows[0] && result.rows[0].n || 0);
    }
    // 主体令牌：品牌主体 id 恰好是这家店，但令牌行的 shop_id 就是主体 id，
    // 已在上面对 shopee_app_tokens 的数里覆盖；这里只做提示，不重复计。
    const profile = await this.pool.query(
      'SELECT display_name,operator_label FROM shopee_shop_profiles WHERE shop_id=$1',
      [id],
    );
    return {
      shopId: id,
      displayName: String(profile.rows[0] && (profile.rows[0].operator_label || profile.rows[0].display_name) || id),
      tables: counts,
      totalRows: Object.values(counts).reduce((sum, n) => sum + n, 0),
    };
  }

  /**
   * ★ 删除前的兜底备份 ——
   *   「彻底清除」不可逆，所以删之前把这家店在每张表里的原始行
   *   原样导出成一份 JSON 落到服务端磁盘，万一删错还能照着恢复。
   * ★ 备份失败就让删除失败 —— 宁可不删，也不能没备份就删。
   */
  async backupShop(shopId, { backupDir } = {}) {
    const id = positiveShopId(shopId);
    const dir = backupDir
      || process.env.SHOPEE_SHOP_BACKUP_DIR
      || path.join(process.cwd(), 'delete-backups');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    const existing = await this.#shopDataTables(this.pool);
    const snapshot = {
      shopId: id,
      backedUpAt: new Date().toISOString(),
      note: 'Full row-level backup taken before a permanent shop deletion.',
      tables: {},
    };
    for (const table of existing) {
      const result = await this.pool.query(
        `SELECT * FROM ${table} WHERE shop_id=$1`,
        [id],
      );
      snapshot.tables[table] = result.rows;
    }
    // ★ 诊断结果是挂在 cycle 上的，没有 shop_id ——
    //   顺着这家店的 cycle 把诊断也备份下来，否则删了找不回。
    try {
      const diag = await this.pool.query(
        `SELECT d.* FROM shopee_diagnosis_results d
         JOIN shopee_analysis_cycles c ON c.id=d.cycle_id
         WHERE c.shop_id=$1`,
        [id],
      );
      snapshot.tables.shopee_diagnosis_results = diag.rows;
    } catch (error) { /* 老库没有这两张表时跳过 */ }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(dir, `shop-${id}-${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify(snapshot, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.chmodSync(file, 0o600);
    return { file, tables: Object.keys(snapshot.tables).length, bytes: fs.statSync(file).size };
  }

  /**
   * ★ 彻底删除一家店 ——
   *   在一个事务里把它在所有 shopee_* 表里的数据按 shop_id 清干净，
   *   任何一步失败就整体回滚，绝不留半删状态。
   * ★ 调用方必须**先** backupShop 成功，再调这个方法。
   */
  async cascadeDeleteShop(shopId) {
    const id = positiveShopId(shopId);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // ★ 诊断结果没有 shop_id，挂在 cycle 上。
      //   必须在删 cycles **之前** 按 cycle 归属补删一遍 ——
      //   外键 CASCADE 会随 cycles 删，但老库若没建外键，
      //   这一步就是唯一能把它删掉的兜底（放到 cycles 删完后再跑就晚了）。
      try {
        await client.query(
          `DELETE FROM shopee_diagnosis_results d USING shopee_analysis_cycles c
           WHERE d.cycle_id=c.id AND c.shop_id=$1`,
          [id],
        );
      } catch (error) { /* 老库没这两张表时忽略 */ }
      const existing = await this.#shopDataTables(client);
      for (const table of existing) {
        await client.query(`DELETE FROM ${table} WHERE shop_id=$1`, [id]);
      }
      await client.query('COMMIT');
      return { shopId: id, deletedTables: existing.length };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * 动态发现所有带 shop_id 的 shopee_* 数据表。
   * 静态清单用于保证删除顺序与兼容老库；动态发现用于兜住后来新增的
   * 直播/流量/商品广告历史表，避免删店后残留业务数据。
   */
  async #shopDataTables(runner) {
    const result = await runner.query(
      `SELECT table_name
         FROM information_schema.columns
        WHERE table_schema='public'
          AND table_name LIKE 'shopee\\_%' ESCAPE '\\'
          AND column_name='shop_id'`,
    ).catch(() => ({ rows: [] }));
    const discovered = new Set((result.rows || []).map(row => row.table_name));
    if (!discovered.size) return this.#existingTablesWith(runner, CASCADE_TABLES);

    const ordered = CASCADE_TABLES.filter(table => discovered.has(table));
    for (const table of discovered) {
      if (!ordered.includes(table) && table !== 'shopee_shop_profiles') ordered.push(table);
    }
    if (discovered.has('shopee_shop_profiles')) ordered.push('shopee_shop_profiles');
    return ordered;
  }

  /** 过滤出真实存在的表（用普通 pool）。 */
  async #existingTables(tables) {
    return this.#existingTablesWith(this.pool, tables);
  }

  /** 过滤出真实存在的表（可传事务里的 client）。 */
  async #existingTablesWith(runner, tables) {
    const result = await runner.query(
      `SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename = ANY($1::text[])`,
      [tables],
    );
    const present = new Set(result.rows.map(row => row.tablename));
    return tables.filter(table => present.has(table));
  }
}

module.exports = { ShopeeShopProfileRepository, CASCADE_TABLES };
