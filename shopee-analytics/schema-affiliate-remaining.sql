-- 联盟营销（AMS）剩余只读接口：定向活动配置、店铺开放推广设置、未加入/可加入商品、
-- 达人档案（推荐 / 已管理 / 查询）、商品优化建议与商品建议佣金率。
--
-- ★ 这些接口与 schema-affiliate-extra.sql 里的表现/账单接口同属 AMS 应用：
--     get_targeted_campaign_list / get_targeted_campaign_settings  定向活动列表与设置
--     get_auto_add_new_product_toggle_status / get_shop_suggested_rate  店铺设置与建议佣金率
--     get_open_campaign_not_added_product / get_targeted_campaign_addable_product_list  商品池
--     get_recommended_affiliate_list / get_managed_affiliate_list / query_affiliate_list  达人
--     get_optimization_suggestion_product / batch_get_products_suggested_rate  优化建议与佣金率
-- ★ 快照类表（店铺设置、商品池、达人档案、优化建议、建议佣金率）按店铺整体替换；
--   定向活动按活动保留列表字段，设置（预算 / 留言 / 商品 / 达人）单独更新。
-- ★ 金额都是店铺币种原值，页面读取时统一折人民币。

CREATE TABLE IF NOT EXISTS shopee_affiliate_targeted_campaign (
  shop_id                       BIGINT      NOT NULL,
  campaign_id                   BIGINT      NOT NULL,
  campaign_name                 TEXT,
  campaign_status               TEXT,
  campaign_source               TEXT,
  period_start_time             TIMESTAMPTZ,
  period_end_time               TIMESTAMPTZ,
  last_editor                   TEXT,
  last_edit_time                TIMESTAMPTZ,
  affiliate_count               INTEGER,
  item_count                    INTEGER,
  min_rate                      NUMERIC(10, 2),
  max_rate                      NUMERIC(10, 2),
  is_set_budget                 BOOLEAN,
  budget                        NUMERIC(20, 6),
  budget_cost                   NUMERIC(20, 6),
  seller_message                TEXT,
  pending_terminated_time       TIMESTAMPTZ,
  settings_status               TEXT        NOT NULL DEFAULT 'pending',
  settings_error                TEXT,
  settings_synced_at            TIMESTAMPTZ,
  raw_json                      JSONB       NOT NULL DEFAULT '{}'::jsonb,
  settings_raw_json             JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at                     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, campaign_id)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_targeted_campaign_item (
  shop_id                         BIGINT      NOT NULL,
  campaign_id                     BIGINT      NOT NULL,
  item_id                         BIGINT      NOT NULL,
  item_name                       TEXT,
  rate                            NUMERIC(10, 2),
  max_commission_rate_current_day NUMERIC(10, 2),
  commission_protection_list      JSONB       NOT NULL DEFAULT '[]'::jsonb,
  raw_json                        JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at                       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, campaign_id, item_id)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_targeted_campaign_affiliate (
  shop_id       BIGINT      NOT NULL,
  campaign_id   BIGINT      NOT NULL,
  affiliate_id  BIGINT      NOT NULL,
  raw_json      JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, campaign_id, affiliate_id)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_shop_setting (
  shop_id                    BIGINT      PRIMARY KEY,
  auto_add_is_open           BOOLEAN,
  auto_add_commission_rate   NUMERIC(10, 2),
  suggested_min_rate         NUMERIC(10, 2),
  suggested_max_rate         NUMERIC(10, 2),
  managed_affiliate_count    INTEGER,
  raw_json                   JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_open_campaign_not_added_product (
  shop_id             BIGINT      NOT NULL,
  item_id             BIGINT      NOT NULL,
  item_name           TEXT,
  sales               BIGINT,
  display_price       TEXT,
  display_price_num   NUMERIC(20, 6),
  stock               BIGINT,
  is_in_blacklist     BOOLEAN,
  with_open_campaign  BOOLEAN,
  raw_json            JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_targeted_campaign_addable_product (
  shop_id             BIGINT      NOT NULL,
  item_id             BIGINT      NOT NULL,
  item_name           TEXT,
  sales               BIGINT,
  display_price       TEXT,
  display_price_num   NUMERIC(20, 6),
  stock               BIGINT,
  is_in_blacklist     BOOLEAN,
  raw_json            JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_profile (
  shop_id                    BIGINT      NOT NULL,
  affiliate_id               BIGINT      NOT NULL,
  affiliate_name             TEXT,
  user_name                  TEXT,
  portrait_url               TEXT,
  popular_social_media       JSONB       NOT NULL DEFAULT '{}'::jsonb,
  social_medias              JSONB       NOT NULL DEFAULT '[]'::jsonb,
  total_click                BIGINT,
  order_range_min            BIGINT,
  order_range_max            BIGINT,
  gmv_range_min              BIGINT,
  gmv_range_max              BIGINT,
  is_orange_tick_kol         BOOLEAN,
  is_good_fulfillment        BOOLEAN,
  promote_category_ids       JSONB       NOT NULL DEFAULT '[]'::jsonb,
  top_popular_contents       JSONB       NOT NULL DEFAULT '[]'::jsonb,
  top_selling_products       JSONB       NOT NULL DEFAULT '[]'::jsonb,
  is_recommended             BOOLEAN     NOT NULL DEFAULT false,
  is_managed                 BOOLEAN     NOT NULL DEFAULT false,
  is_queried                 BOOLEAN     NOT NULL DEFAULT false,
  profile_synced_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  raw_json                   JSONB       NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (shop_id, affiliate_id)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_optimization_suggestion (
  shop_id                     BIGINT      NOT NULL,
  filter_key                  TEXT        NOT NULL,
  item_id                     BIGINT      NOT NULL,
  item_name                   TEXT,
  rcmd_reason                 JSONB       NOT NULL DEFAULT '[]'::jsonb,
  campaign_id                 BIGINT,
  commission_rate             NUMERIC(10, 2),
  period_start_time           TIMESTAMPTZ,
  period_end_time             TIMESTAMPTZ,
  affiliate_count             INTEGER,
  item_sold                   BIGINT,
  campaign_status             TEXT,
  l2_category_order_count     BIGINT,
  suggest_min_rate            NUMERIC(10, 2),
  suggest_max_rate            NUMERIC(10, 2),
  prefill_rate                NUMERIC(10, 2),
  prefill_subsidy_rate        NUMERIC(10, 2),
  display_price               TEXT,
  display_price_num           NUMERIC(20, 6),
  has_subsidy_data            BOOLEAN,
  raw_json                    JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, filter_key, item_id)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_product_suggested_rate (
  shop_id       BIGINT      NOT NULL,
  item_id       BIGINT      NOT NULL,
  item_name     TEXT,
  min_rate      NUMERIC(10, 2),
  max_rate      NUMERIC(10, 2),
  raw_json      JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_affiliate_targeted_campaign_item_lookup
  ON shopee_affiliate_targeted_campaign_item (shop_id, campaign_id);

CREATE INDEX IF NOT EXISTS idx_affiliate_targeted_campaign_affiliate_lookup
  ON shopee_affiliate_targeted_campaign_affiliate (shop_id, campaign_id);
