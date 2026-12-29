-- Shopee Analytics V1 schema (PostgreSQL)
-- Isolated foundation only. This file is NOT wired into inventory startup migrations.

-- ============================================================================================
-- 店铺直播表现（Brand Portal 直播数据）
-- ============================================================================================
-- Brand Portal 的直播表现按店铺按天给出：直播场次、直播时长、观看次数、观看人数、
-- 直播确认的订单与成交额。与销售表现分表存放，因为两者的口径不同：销售表现是
-- 整个店铺的成交，直播表现只是直播带来的那一部分。
--
-- 时长统一存成小时。接口可能以小时或分钟给出，读进来时换算，页面读出来不用再判断。
-- 店铺每天的视频表现。
--
-- 视频是主播（user）的东西而不是店铺的东西，所以它按 user_id 授权、
-- 按 user_id 调用；这里仍然按店铺记，因为看视频表现的人看的是店铺。
CREATE TABLE IF NOT EXISTS shopee_video_daily (
  shop_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  videos BIGINT,
  views BIGINT,
  effective_views BIGINT,
  viewers BIGINT,
  watch_duration_seconds NUMERIC(20,3),
  likes BIGINT,
  shares BIGINT,
  comments BIGINT,
  new_followers BIGINT,
  buyers BIGINT,
  add_to_cart BIGINT,
  orders BIGINT,
  units_sold BIGINT,
  sales NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date)
);

-- 每个视频一条：它有多好看，以及它带来了多少生意。
CREATE TABLE IF NOT EXISTS shopee_video_item (
  shop_id BIGINT NOT NULL,
  -- ★ 平台给的视频编号是**字符串** ——
  --   post_id 是 "dcLWUUBoCgBtwadaAAAAAA==" 那样，
  --   video_upload_id 是 "id-11110124-..." 那样，
  --   平台从来没给过数字编号。原来的 BIGINT 装不下它，
  --   所以这一列一直是空的。
  video_id TEXT NOT NULL,
  event_date DATE NOT NULL,
  title TEXT,
  status TEXT,
  published_at TIMESTAMPTZ,
  views BIGINT,
  effective_views BIGINT,
  viewers BIGINT,
  watch_duration_seconds NUMERIC(20,3),
  likes BIGINT,
  shares BIGINT,
  comments BIGINT,
  buyers BIGINT,
  add_to_cart BIGINT,
  orders BIGINT,
  sales NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, video_id, event_date)
);

-- 每一场直播一行。
--
-- 一场直播不是一天，所以按它开始的那天记。当天的合计是从这些场次
-- 算出来的 —— 一天两场就是两场，不会被算成一行。
CREATE TABLE IF NOT EXISTS shopee_livestream_session (
  shop_id BIGINT NOT NULL,
  session_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  title TEXT,
  started_at TEXT,
  ended_at TEXT,
  views BIGINT,
  viewers BIGINT,
  peak_viewers BIGINT,
  watch_duration_seconds NUMERIC(20,3),
  clicks BIGINT,
  add_to_cart BIGINT,
  orders BIGINT,
  units_sold BIGINT,
  buyers BIGINT,
  sales NUMERIC(20,6),
  comments BIGINT,
  shares BIGINT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, session_id)
);

CREATE INDEX IF NOT EXISTS idx_shopee_livestream_session_date
  ON shopee_livestream_session (shop_id, event_date);

CREATE TABLE IF NOT EXISTS shopee_shop_livestream_daily (
  shop_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  live_sessions BIGINT,
  live_hours NUMERIC(20,6),
  live_views BIGINT,
  live_viewers BIGINT,
  confirmed_orders BIGINT,
  confirmed_sales NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date)
);

-- ============================================================================================
-- TikTok Shop (区域：东南亚 ROW；自有店铺；纯 GMV Max 广告)
-- ============================================================================================
-- 与 Shopee 侧的差异决定了表结构：
--   * 标识是 (shop_id, shop_cipher) 二元组。一个 access token 可覆盖卖家名下多个店铺，
--     每店有自己的 cipher。只存 shop_id 会导致 cipher 串店 —— 请求打到 A 店却带着 B 店的
--     cipher，读到别的品牌的数据。因此 cipher 与 shop_id 存在同一行，成对写入成对读取。
--   * Marketing API 的凭据域完全独立（不同的 app 体系、24 小时 token、独立刷新调度）。

-- Shop Open API 凭据：cipher 与 shop_id 成对存储
CREATE TABLE IF NOT EXISTS tiktok_shop_tokens (
  app_key TEXT NOT NULL,
  region_group TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  shop_cipher TEXT NOT NULL,
  token_blob TEXT NOT NULL,
  token_iv TEXT NOT NULL,
  token_tag TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_refresh_at TIMESTAMPTZ,
  refresh_error TEXT,
  seller_type TEXT,
  region TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (app_key, region_group, shop_id)
);

-- Marketing API 凭据：与 Shop API 完全分开的存储分区
-- token 仅 24 小时有效，刷新调度按 expires_at 扫描
CREATE TABLE IF NOT EXISTS tiktok_marketing_tokens (
  app_id TEXT NOT NULL,
  advertiser_id TEXT NOT NULL,
  token_blob TEXT NOT NULL,
  token_iv TEXT NOT NULL,
  token_tag TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  last_refresh_at TIMESTAMPTZ,
  refresh_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (app_id, advertiser_id)
);
-- 官方 Marketing 广告主 token 可能为长期 token；旧库兼容迁移。
ALTER TABLE tiktok_marketing_tokens ALTER COLUMN expires_at DROP NOT NULL;

-- 原始 API 快照：对齐 shopee_raw_api_snapshots 的结构，复用查询与回放工具
-- 与 Shopee 版的差异：店铺标识是 (shop_id, shop_cipher) 二元组，
-- 因此 shop_cipher 也进表，且区域组与广告账户 ID 分列存放。
CREATE TABLE IF NOT EXISTS tiktok_raw_api_snapshots (
  id BIGSERIAL PRIMARY KEY,
  region_group TEXT NOT NULL,
  endpoint_key TEXT NOT NULL,
  shop_id TEXT,
  shop_cipher TEXT,
  advertiser_id TEXT,
  event_date_from DATE,
  event_date_to DATE,
  request_fingerprint TEXT NOT NULL,
  request_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  response_json JSONB NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tiktok_raw_endpoint_shop_synced
  ON tiktok_raw_api_snapshots(endpoint_key, shop_id, synced_at DESC);
CREATE INDEX IF NOT EXISTS idx_tiktok_raw_region_advertiser_synced
  ON tiktok_raw_api_snapshots(region_group, advertiser_id, synced_at DESC);

-- 授权 state：保存哈希而非明文，一次性消费（DELETE ... RETURNING 即为消费动作）
CREATE TABLE IF NOT EXISTS tiktok_oauth_states (
  state_hash TEXT PRIMARY KEY,
  region_group TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tiktok_oauth_states_expiry
  ON tiktok_oauth_states(expires_at);

-- Marketing / Accounts OAuth 的服务端一次性 state。
-- 不存明文；跨 analytics/auth 子域也不依赖 cookie。
CREATE TABLE IF NOT EXISTS tiktok_business_oauth_states (
  state_hash TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('marketing','account')),
  redirect_uri TEXT NOT NULL,
  context_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_tiktok_business_oauth_states_expiry
  ON tiktok_business_oauth_states(expires_at);

-- Accounts API（TikTok 自有账号）独立凭据分区。
CREATE TABLE IF NOT EXISTS tiktok_account_tokens (
  client_id TEXT NOT NULL,
  open_id TEXT NOT NULL,
  token_blob TEXT NOT NULL,
  token_iv TEXT NOT NULL,
  token_tag TEXT NOT NULL,
  scopes TEXT[] NOT NULL DEFAULT '{}',
  expires_at TIMESTAMPTZ NOT NULL,
  refresh_expires_at TIMESTAMPTZ,
  last_refresh_at TIMESTAMPTZ,
  refresh_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, open_id)
);
CREATE INDEX IF NOT EXISTS idx_tiktok_account_tokens_expiry
  ON tiktok_account_tokens(expires_at);

CREATE TABLE IF NOT EXISTS shopee_app_tokens (
  app_role TEXT NOT NULL,
  shop_id BIGINT NOT NULL,
  token_blob TEXT NOT NULL,
  token_iv TEXT NOT NULL,
  token_tag TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_refresh_at TIMESTAMPTZ,
  refresh_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (app_role, shop_id)
);

CREATE TABLE IF NOT EXISTS shopee_raw_api_snapshots (
  id BIGSERIAL PRIMARY KEY,
  app_role TEXT NOT NULL,
  endpoint_key TEXT NOT NULL,
  shop_id BIGINT,
  event_date_from DATE,
  event_date_to DATE,
  request_fingerprint TEXT NOT NULL,
  request_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  response_json JSONB NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_shopee_raw_endpoint_shop_synced
  ON shopee_raw_api_snapshots(endpoint_key, shop_id, synced_at DESC);

CREATE TABLE IF NOT EXISTS shopee_shop_profiles (
  shop_id BIGINT PRIMARY KEY,
  display_name TEXT NOT NULL,
  country_code TEXT NOT NULL,
  country_name TEXT,
  brand_code TEXT NOT NULL,
  brand_name TEXT,
  currency TEXT NOT NULL,
  timezone TEXT NOT NULL,
  brand_portal_timezone TEXT,
  marketplace_region TEXT,
  analytics_start_date DATE,
  gms_campaign_seed_ids BIGINT[] NOT NULL DEFAULT '{}'::bigint[],
  active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  -- ★ 卖家账号分组（3PF 场景）——
  --   一个卖家账号（同一套用户名密码）下面挂着**好几个不同的 shop_id**：
  --   比如 joypeeros3pf.my 下面有 joypeeros3pf.my / redragon111.my /
  --   redragonmalaysia.my / redragonos3pf.my 四个店，各有各的店号。
  --   而平台一次授权返回的令牌**覆盖所有被勾选的店** ——
  --   所以「哪个店属于哪个账号」不只是显示用的标签，
  --   它决定了重新授权时该勾哪几个店。
  --   存的是**账号标识**（卖家中心里那个店铺域名，或自定义的名字）。
  account_group TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ★ 档案里新增的列在老库上不存在 —— 用 DO 块加，
--   与上面那张主播对应表同样的理由：
--   整份 schema 是一次执行过去的，一处报错后面全都不会再跑。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename='shopee_shop_profiles')
     AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name='shopee_shop_profiles'
          AND column_name='account_group'
     ) THEN
    ALTER TABLE shopee_shop_profiles ADD COLUMN account_group TEXT;
    CREATE INDEX IF NOT EXISTS shopee_shop_profiles_account_group_idx
      ON shopee_shop_profiles (account_group);
  END IF;
END $$;

-- 主播与店铺的对应：视频与直播的令牌是按主播（user_id）管的，
-- 而我们要看的是店铺，所以要记住谁是谁。
--
-- ★ 这两条必须放在建表之后，而且要包在 DO 块里：
--   在一张还不存在的表上做 ALTER 会报错（42P01），而整份 schema 是
--   一次执行过去的 —— 一处出错，后面所有的建表都不会再跑。
--   生产库上这张表早就有了，所以这个错只在**全新的库**上现形：
--   建库跑一次就撞上（CI 的集成测试就是这么红的）。
--   包在 DO 块里，这段就与先后无关了。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables
             WHERE schemaname = 'public' AND tablename = 'shopee_shop_profiles') THEN
    ALTER TABLE shopee_shop_profiles
      ADD COLUMN IF NOT EXISTS video_user_id BIGINT;
    ALTER TABLE shopee_shop_profiles
      ADD COLUMN IF NOT EXISTS livestream_user_id BIGINT;
  END IF;
END $$;


-- 视频的编号在平台那边是字符串（post_id / video_upload_id），
-- 原来这一列是 BIGINT ——
-- 平台从来没给过数字编号，所以这一列一直存不进东西。
-- 改成 TEXT；已经建好的库也要改，否则新代码写不进去。
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'shopee_video_item'
       AND data_type = 'bigint' AND column_name = 'video_id'
  ) THEN
    ALTER TABLE shopee_video_item
      ALTER COLUMN video_id TYPE TEXT USING video_id::TEXT;
  END IF;
END $$;


-- 每个视频的卡片信息与更多口径（封面、视频链接、时长、完播率、销量、确认口径）。
--
-- ★ 这些字段平台的 get_video_performance_list 一直在返回，
--   只是以前只挑了观看 / 点赞 / 评论 / 订单 / 销售额写进列，其余留在 raw_json 里。
--   现在单独成列：页面要显示封面缩略图、时长、完播率，CSV 也要带上。
-- ★ 时间字段都是**毫秒**（duration 例 16067、avg_views_duration 例 4525）——
--   watch_duration_seconds 这一列的名字说的是秒，这里就存秒（除以 1000），
--   页面读出来不用再判断单位。
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'shopee_video_item'
  ) THEN
    ALTER TABLE shopee_video_item
      ADD COLUMN IF NOT EXISTS cover_image_url TEXT,
      ADD COLUMN IF NOT EXISTS video_url TEXT,
      ADD COLUMN IF NOT EXISTS duration_seconds NUMERIC(20,3),
      ADD COLUMN IF NOT EXISTS completion_rate NUMERIC(20,8),
      ADD COLUMN IF NOT EXISTS post_type BIGINT,
      ADD COLUMN IF NOT EXISTS units_sold BIGINT,
      ADD COLUMN IF NOT EXISTS confirmed_orders BIGINT,
      ADD COLUMN IF NOT EXISTS confirmed_sales NUMERIC(20,6),
      ADD COLUMN IF NOT EXISTS confirmed_units BIGINT;
  END IF;
END $$;

-- 历史行从 raw_json 回填（幂等：只补空着的列；按 post_id / video_upload_id 对上那条）。
-- 用子查询把 raw_json->'list' 展开成一行行（目标表的别名不能在 FROM 的函数参数里直接引）。
UPDATE shopee_video_item v
   SET cover_image_url = COALESCE(v.cover_image_url, s.e->>'cover_image_url'),
       video_url = COALESCE(v.video_url, s.e->>'video_url'),
       duration_seconds = COALESCE(v.duration_seconds, NULLIF(s.e->>'duration', '')::numeric / 1000),
       completion_rate = COALESCE(v.completion_rate, NULLIF(s.e->>'completion_rate', '')::numeric),
       post_type = COALESCE(v.post_type, NULLIF(s.e->>'post_type', '')::bigint),
       units_sold = COALESCE(v.units_sold, NULLIF(s.e->>'placed_item_sold', '')::bigint),
       confirmed_orders = COALESCE(v.confirmed_orders, NULLIF(s.e->>'confirmed_orders', '')::bigint),
       confirmed_sales = COALESCE(v.confirmed_sales, NULLIF(s.e->>'confirmed_sales', '')::numeric),
       confirmed_units = COALESCE(v.confirmed_units, NULLIF(s.e->>'confirmed_item_sold', '')::bigint),
       watch_duration_seconds = CASE
         WHEN (s.e ? 'avg_views_duration') AND NULLIF(s.e->>'avg_views_duration', '') IS NOT NULL
           THEN NULLIF(s.e->>'avg_views_duration', '')::numeric / 1000
         ELSE v.watch_duration_seconds
       END
  FROM (
    SELECT v2.shop_id, v2.video_id, v2.event_date,
           jsonb_array_elements(
             CASE WHEN jsonb_typeof(v2.raw_json->'list') = 'array' THEN v2.raw_json->'list' ELSE '[]'::jsonb END
           ) AS e
      FROM shopee_video_item v2
  ) s
 WHERE s.shop_id = v.shop_id
   AND s.video_id = v.video_id
   AND s.event_date = v.event_date
   AND (s.e->>'post_id' = v.video_id OR s.e->>'video_upload_id' = v.video_id);

-- 视频按天的「观看时长」以前一直是空的：平台给的字段叫 avg_view_duration（毫秒），
-- 代码的候选名里写的是 avg_watch_duration，没对上。历史行同样从 raw 回填。
UPDATE shopee_video_daily d
   SET watch_duration_seconds = NULLIF(d.raw_json->'key_metric'->>'avg_view_duration', '')::numeric / 1000
 WHERE d.watch_duration_seconds IS NULL
   AND jsonb_typeof(d.raw_json->'key_metric') = 'object'
   AND NULLIF(d.raw_json->'key_metric'->>'avg_view_duration', '') IS NOT NULL;


-- A profile is also the canonical shop-scope registry.  Import-only shops may
-- legitimately have no API-reported country, currency, or timezone yet; those
-- facts must remain unavailable rather than being guessed during CSV import.
ALTER TABLE shopee_shop_profiles
  ALTER COLUMN country_code DROP NOT NULL,
  ALTER COLUMN brand_code DROP NOT NULL,
  ALTER COLUMN currency DROP NOT NULL,
  ALTER COLUMN timezone DROP NOT NULL;
ALTER TABLE shopee_shop_profiles
  ADD COLUMN IF NOT EXISTS operator_label TEXT,
  ADD COLUMN IF NOT EXISTS import_source_shop_name TEXT,
  ADD COLUMN IF NOT EXISTS data_source_capability TEXT NOT NULL DEFAULT 'MANUAL_IMPORT';
ALTER TABLE shopee_shop_profiles
  ALTER COLUMN data_source_capability SET DEFAULT 'MANUAL_IMPORT';
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'shopee_shop_profiles_data_source_capability_check'
  ) THEN
    ALTER TABLE shopee_shop_profiles
      ADD CONSTRAINT shopee_shop_profiles_data_source_capability_check
      CHECK (data_source_capability IN ('API_AND_MANUAL', 'MANUAL_IMPORT'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_shopee_shop_profiles_country_brand
  ON shopee_shop_profiles(country_code, brand_code, active, sort_order, shop_id);

CREATE TABLE IF NOT EXISTS shopee_shops (
  shop_id BIGINT PRIMARY KEY,
  shop_name TEXT,
  region TEXT,
  currency TEXT,
  timezone TEXT,
  status TEXT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shopee_products (
  shop_id BIGINT NOT NULL,
  item_id BIGINT NOT NULL,
  item_name TEXT,
  item_sku TEXT,
  item_status TEXT,
  category_id BIGINT,
  update_time BIGINT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id)
);

-- 商品主图（从 raw_json 提取，页面显示缩略图）与类目名称（由类目树映射）。
-- 用 ADD COLUMN IF NOT EXISTS，已有库重建 schema 时幂等。
ALTER TABLE shopee_products
  ADD COLUMN IF NOT EXISTS image_urls JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE shopee_products
  ADD COLUMN IF NOT EXISTS category_name TEXT;

-- 类目树：get_category 拍平后的 category_id → 名称，供商品明细显示。
CREATE TABLE IF NOT EXISTS shopee_categories (
  category_id BIGINT PRIMARY KEY,
  category_name TEXT,
  parent_category_id BIGINT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shopee_product_models (
  shop_id BIGINT NOT NULL,
  item_id BIGINT NOT NULL,
  model_id BIGINT NOT NULL,
  model_name TEXT,
  model_sku TEXT,
  current_price NUMERIC(20,6),
  original_price NUMERIC(20,6),
  stock INTEGER,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id, model_id)
);

-- 商品级促销活动（get_item_promotion 的 success_list[].promotion[]）：
-- 一次同步拿到的活动类型/起止时间/活动价/预留库存；每次同步按商品整组替换。
-- ★ 同一 promotion_id 会按规格（model_id）分别返回、活动价不同，model_id=0 表示商品级（不限规格）。
CREATE TABLE IF NOT EXISTS shopee_product_promotions (
  shop_id BIGINT NOT NULL,
  item_id BIGINT NOT NULL,
  promotion_id BIGINT NOT NULL,
  model_id BIGINT NOT NULL DEFAULT 0,
  promotion_type TEXT,
  start_time BIGINT,
  end_time BIGINT,
  promotion_staging TEXT,
  promotion_price NUMERIC(20,6),
  reserved_stock INTEGER,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id, promotion_id, model_id)
);

CREATE TABLE IF NOT EXISTS shopee_ad_campaigns (
  shop_id BIGINT NOT NULL,
  campaign_id BIGINT NOT NULL,
  ad_type TEXT,
  campaign_type_raw TEXT,
  campaign_type_normalized TEXT,
  region TEXT,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, campaign_id)
);

CREATE TABLE IF NOT EXISTS shopee_ad_campaign_setting_history (
  shop_id BIGINT NOT NULL,
  campaign_id BIGINT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  status TEXT,
  bidding_method TEXT,
  campaign_budget NUMERIC(20,6),
  target_roas NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (shop_id, campaign_id, observed_at)
);

CREATE TABLE IF NOT EXISTS shopee_ad_campaign_membership_daily (
  shop_id BIGINT NOT NULL,
  campaign_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  item_id BIGINT NOT NULL,
  membership_state TEXT NOT NULL DEFAULT 'ACTIVE',
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, campaign_id, event_date, item_id)
);

CREATE TABLE IF NOT EXISTS shopee_ad_campaign_daily (
  shop_id BIGINT NOT NULL,
  campaign_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  impressions BIGINT NOT NULL DEFAULT 0,
  clicks BIGINT NOT NULL DEFAULT 0,
  expense NUMERIC(20,6) NOT NULL DEFAULT 0,
  broad_gmv NUMERIC(20,6) NOT NULL DEFAULT 0,
  broad_orders BIGINT NOT NULL DEFAULT 0,
  broad_units BIGINT NOT NULL DEFAULT 0,
  direct_gmv NUMERIC(20,6),
  direct_roas NUMERIC(20,6),
  direct_orders BIGINT NOT NULL DEFAULT 0,
  direct_units BIGINT NOT NULL DEFAULT 0,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (shop_id, campaign_id, event_date)
);

CREATE TABLE IF NOT EXISTS shopee_ad_campaign_hourly (
  shop_id BIGINT NOT NULL,
  campaign_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  hour SMALLINT NOT NULL CHECK (hour BETWEEN 0 AND 23),
  impressions BIGINT NOT NULL DEFAULT 0,
  clicks BIGINT NOT NULL DEFAULT 0,
  expense NUMERIC(20,6) NOT NULL DEFAULT 0,
  broad_gmv NUMERIC(20,6) NOT NULL DEFAULT 0,
  broad_orders BIGINT NOT NULL DEFAULT 0,
  direct_gmv NUMERIC(20,6),
  direct_roas NUMERIC(20,6),
  direct_orders BIGINT NOT NULL DEFAULT 0,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (shop_id, campaign_id, event_date, hour)
);

CREATE TABLE IF NOT EXISTS shopee_ad_item_daily (
  shop_id BIGINT NOT NULL,
  campaign_id BIGINT NOT NULL,
  item_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  impressions BIGINT NOT NULL DEFAULT 0,
  clicks BIGINT NOT NULL DEFAULT 0,
  expense NUMERIC(20,6) NOT NULL DEFAULT 0,
  broad_gmv NUMERIC(20,6) NOT NULL DEFAULT 0,
  broad_orders BIGINT NOT NULL DEFAULT 0,
  broad_units BIGINT NOT NULL DEFAULT 0,
  direct_gmv NUMERIC(20,6),
  direct_roas NUMERIC(20,6),
  direct_orders BIGINT NOT NULL DEFAULT 0,
  direct_units BIGINT NOT NULL DEFAULT 0,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (shop_id, campaign_id, item_id, event_date)
);

CREATE TABLE IF NOT EXISTS shopee_recommended_roi_history (
  shop_id BIGINT NOT NULL,
  item_id BIGINT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  lower_value NUMERIC(20,6),
  lower_percentile INTEGER,
  exact_value NUMERIC(20,6),
  exact_percentile INTEGER,
  upper_value NUMERIC(20,6),
  upper_percentile INTEGER,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (shop_id, item_id, observed_at)
);

CREATE TABLE IF NOT EXISTS shopee_orders (
  shop_id BIGINT NOT NULL,
  order_sn TEXT NOT NULL,
  order_status TEXT,
  create_time BIGINT,
  update_time BIGINT,
  currency TEXT,
  total_amount NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, order_sn)
);

CREATE TABLE IF NOT EXISTS shopee_order_items (
  shop_id BIGINT NOT NULL,
  order_sn TEXT NOT NULL,
  item_id BIGINT NOT NULL,
  model_id BIGINT NOT NULL DEFAULT 0,
  item_sku TEXT,
  model_sku TEXT,
  quantity INTEGER NOT NULL DEFAULT 0,
  original_price NUMERIC(20,6),
  unit_price NUMERIC(20,6),
  promotion_type TEXT,
  promotion_id BIGINT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (shop_id, order_sn, item_id, model_id)
);

CREATE TABLE IF NOT EXISTS shopee_vouchers (
  shop_id BIGINT NOT NULL,
  voucher_id BIGINT NOT NULL,
  voucher_code TEXT,
  voucher_name TEXT,
  voucher_type INTEGER,
  reward_type INTEGER,
  start_time BIGINT,
  end_time BIGINT,
  percentage NUMERIC(20,6),
  discount_amount NUMERIC(20,6),
  max_price NUMERIC(20,6),
  min_basket_price NUMERIC(20,6),
  usage_quantity INTEGER,
  current_usage INTEGER,
  is_admin BOOLEAN,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, voucher_id)
);

CREATE TABLE IF NOT EXISTS shopee_voucher_items (
  shop_id BIGINT NOT NULL,
  voucher_id BIGINT NOT NULL,
  item_id BIGINT NOT NULL,
  PRIMARY KEY (shop_id, voucher_id, item_id)
);

CREATE TABLE IF NOT EXISTS shopee_discounts (
  shop_id BIGINT NOT NULL,
  discount_id BIGINT NOT NULL,
  discount_name TEXT,
  status TEXT,
  start_time BIGINT,
  end_time BIGINT,
  source INTEGER,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, discount_id)
);

CREATE TABLE IF NOT EXISTS shopee_discount_items (
  shop_id BIGINT NOT NULL,
  discount_id BIGINT NOT NULL,
  item_id BIGINT NOT NULL,
  model_id BIGINT NOT NULL DEFAULT 0,
  original_price NUMERIC(20,6),
  promotion_price NUMERIC(20,6),
  promotion_stock INTEGER,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (shop_id, discount_id, item_id, model_id)
);

CREATE TABLE IF NOT EXISTS shopee_returns (
  shop_id BIGINT NOT NULL,
  return_sn TEXT NOT NULL,
  order_sn TEXT,
  status TEXT,
  reason TEXT,
  currency TEXT,
  refund_amount NUMERIC(20,6),
  create_time BIGINT,
  update_time BIGINT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, return_sn)
);

CREATE TABLE IF NOT EXISTS shopee_return_items (
  shop_id BIGINT NOT NULL,
  return_sn TEXT NOT NULL,
  item_id BIGINT NOT NULL,
  model_id BIGINT NOT NULL DEFAULT 0,
  quantity INTEGER NOT NULL DEFAULT 0,
  item_price NUMERIC(20,6),
  refund_amount NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (shop_id, return_sn, item_id, model_id)
);

-- 店铺的经营数据，按天。
--
-- 卖家中心的报表把同一批数字给了三种口径：已下单、已确认、已付款。三种
-- 口径的访客与点击完全相同（那是店铺级的数），但订单数与销售额不同。
-- 所以口径是一列，而不是三张表。
--
-- 访客与点击在三行里重复，是有意的：查询任何口径都能拿到完整的一行，
-- 不用再回头拼另一张表。
CREATE TABLE IF NOT EXISTS shopee_shop_bi_daily (
  shop_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  sales NUMERIC(20,6),
  orders BIGINT,
  units_sold BIGINT,
  product_clicks BIGINT,
  product_views BIGINT,
  unique_visitors BIGINT,
  item_conversion_rate NUMERIC(20,8),
  order_conversion_rate NUMERIC(20,8),
  voucher_sales NUMERIC(20,6),
  voucher_buyers BIGINT,
  voucher_usage_rate NUMERIC(20,8),
  voucher_cir NUMERIC(20,8),
  voucher_cost NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date)
);

-- 这张表早就有了，所以后来加的列必须自己声明。
--
-- 写在 CREATE 里的列不会出现：表已经存在时，那一句整个被跳过，写在
-- 里面的列也就从来没有存在过，而且不会报错。所以每一列都单独声明。
ALTER TABLE shopee_shop_bi_daily
  ADD COLUMN IF NOT EXISTS order_status TEXT NOT NULL DEFAULT 'PAID',
  ADD COLUMN IF NOT EXISTS sales_per_order NUMERIC(20,6),
  ADD COLUMN IF NOT EXISTS cancelled_orders BIGINT,
  ADD COLUMN IF NOT EXISTS cancelled_sales NUMERIC(20,6),
  ADD COLUMN IF NOT EXISTS returned_orders BIGINT,
  ADD COLUMN IF NOT EXISTS returned_sales NUMERIC(20,6),
  ADD COLUMN IF NOT EXISTS buyers BIGINT,
  ADD COLUMN IF NOT EXISTS new_buyers BIGINT,
  ADD COLUMN IF NOT EXISTS existing_buyers BIGINT,
  ADD COLUMN IF NOT EXISTS potential_buyers BIGINT,
  ADD COLUMN IF NOT EXISTS repeat_purchase_rate NUMERIC(20,8);

-- 这一行的数是从哪儿来的。
--
-- ★ 为什么要有这一列 ——
--   访客、点击、转化率与销售额**平台取不到**
--   （那个端点平台上不存在，答 error_not_found），
--   它们只能从卖家中心导出的报表里带进来。
--   ★ 而这张表早就有 —— 没有这一列的话，
--   读的人分不清这一行是导入的还是同步来的，
--   而这两者的覆盖面差得很远：
--   导入的只到导入那天为止，同步的每天都有。
ALTER TABLE shopee_shop_bi_daily
  ADD COLUMN IF NOT EXISTS data_source TEXT NOT NULL DEFAULT 'UNKNOWN';

-- ★ 已经写进去的那些行 ——
--   2026-12-04 之前写进去的，全是从卖家中心导入的
--   （平台的同步从来没成功过）。
--   留成 UNKNOWN 只会让读的人以为「不知道」，
--   而其实知道 —— 那就是导入的。
UPDATE shopee_shop_bi_daily
   SET data_source = 'SELLER_CENTRE_EXPORT'
 WHERE data_source = 'UNKNOWN'
   AND raw_json ? 'visitors';

-- 口径进了键里，所以同一天的三个口径各占一行。
ALTER TABLE shopee_shop_bi_daily
  DROP CONSTRAINT IF EXISTS shopee_shop_bi_daily_pkey;
ALTER TABLE shopee_shop_bi_daily
  ADD PRIMARY KEY (shop_id, event_date, order_status);

-- 商品级的访客与加购：访客数、浏览量、跳出率、搜索点击、收藏、加购访客与件数。
--
-- 卖家中心的商品明细里有这些数，而开放平台的接口不给 —— 这是唯一能拿到
-- 加购与收藏的地方。
CREATE TABLE IF NOT EXISTS shopee_product_traffic_daily (
  shop_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  item_id BIGINT NOT NULL,
  order_status TEXT NOT NULL DEFAULT 'PAID',
  parent_sku TEXT,
  -- A key may not be an expression, so the sku is a column of its own
  -- and the empty one is the empty string rather than nothing.
  sku TEXT NOT NULL DEFAULT '',
  variation_id TEXT,
  row_kind TEXT NOT NULL DEFAULT 'PRODUCT',
  item_name TEXT,
  item_status TEXT,
  sales NUMERIC(20,6),
  orders BIGINT,
  units_sold BIGINT,
  buyers BIGINT,
  product_impression BIGINT,
  product_clicks BIGINT,
  ctr NUMERIC(20,8),
  unique_product_impressions BIGINT,
  unique_product_clicks BIGINT,
  product_visitors BIGINT,
  product_page_views BIGINT,
  bounce_visitors BIGINT,
  bounce_rate NUMERIC(20,8),
  search_clicks BIGINT,
  likes BIGINT,
  add_to_cart_visitors BIGINT,
  add_to_cart_units BIGINT,
  add_to_cart_rate NUMERIC(20,8),
  order_conversion_rate NUMERIC(20,8),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date, item_id, order_status, row_kind, sku)
);

CREATE INDEX IF NOT EXISTS idx_shopee_product_traffic_parent_sku
  ON shopee_product_traffic_daily (shop_id, parent_sku);

-- 联盟营销（Shopee Affiliate）的按天数据。
--
-- 开放平台不给这些数：联盟内容带来多少曝光、多少人看、多少人点进商品、
-- 卖出多少、佣金多少，都只在卖家中心的报表里。
CREATE TABLE IF NOT EXISTS shopee_affiliate_daily (
  shop_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  gmv NUMERIC(20,6),
  orders BIGINT,
  units BIGINT,
  commission NUMERIC(20,6),
  free_samples BIGINT,
  content_views BIGINT,
  content_viewers BIGINT,
  product_clicks BIGINT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date)
);

-- 联盟营销 · 每条内容（视频 / 直播）按天的表现。
--
-- AMS 的 get_content_performance 是**每条内容一行**（content_id、渠道、标题、
-- 带货达人与账号、商品数、播放、点赞、评论、订单、销量、销售额）。
-- 上面那张按天表只存了加总的数；这张把每一条也留下，回答「哪条内容在带量」。
CREATE TABLE IF NOT EXISTS shopee_affiliate_content_daily (
  shop_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  content_id TEXT NOT NULL,
  channel TEXT,
  title TEXT,
  affiliate_name TEXT,
  affiliate_username TEXT,
  post_time TIMESTAMPTZ,
  products BIGINT,
  views BIGINT,
  likes BIGINT,
  comments BIGINT,
  sales NUMERIC(20,6),
  orders BIGINT,
  items_sold BIGINT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date, content_id)
);
CREATE INDEX IF NOT EXISTS idx_shopee_affiliate_content_daily_date
  ON shopee_affiliate_content_daily (shop_id, event_date DESC);

-- 联盟营销 · 每个达人按天的表现。
--
-- AMS 的 get_affiliate_performance 是**每个达人一行**（达人编号、名字、账号、
-- 销售额、销量、订单、点击、预估佣金、ROI、买家、新买家）。
-- 用来回答「哪些达人在带量、佣金花在谁身上」。
CREATE TABLE IF NOT EXISTS shopee_affiliate_partner_daily (
  shop_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  affiliate_id TEXT NOT NULL,
  affiliate_name TEXT,
  affiliate_username TEXT,
  sales NUMERIC(20,6),
  orders BIGINT,
  items_sold BIGINT,
  clicks BIGINT,
  est_commission NUMERIC(20,6),
  roi NUMERIC(20,8),
  total_buyers BIGINT,
  new_buyers BIGINT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date, affiliate_id)
);
CREATE INDEX IF NOT EXISTS idx_shopee_affiliate_partner_daily_date
  ON shopee_affiliate_partner_daily (shop_id, event_date DESC);

-- 卖家中心导出的广告数据：整个区间的汇总，不是按天的。
--
-- 与按天同步的广告表分开存：粒度不同，放在一起会让"某天的花费"这种
-- 问题有两个答案。
CREATE TABLE IF NOT EXISTS shopee_seller_centre_ads_period (
  shop_id BIGINT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  ad_sequence BIGINT NOT NULL,
  ad_name TEXT,
  status TEXT,
  ads_type TEXT,
  product_id TEXT,
  bidding_method TEXT,
  placement TEXT,
  ad_start_date TIMESTAMPTZ,
  ad_end_date TIMESTAMPTZ,
  impression BIGINT,
  clicks BIGINT,
  ctr NUMERIC(20,8),
  add_to_cart BIGINT,
  add_to_cart_rate NUMERIC(20,8),
  conversions BIGINT,
  conversion_rate NUMERIC(20,8),
  cost_per_conversion NUMERIC(20,6),
  items_sold BIGINT,
  gmv NUMERIC(20,6),
  expense NUMERIC(20,6),
  roas NUMERIC(20,8),
  acos NUMERIC(20,8),
  product_impressions BIGINT,
  product_clicks BIGINT,
  voucher_amount NUMERIC(20,6),
  vouchered_sales NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, period_start, period_end, ad_sequence)
);

-- 店铺健康与履约：店铺评分、发货时效、取消率、退货退款率等。
--
-- 这些指标来自 account_health 端点，是"本期/上期"两个值而不是逐日序列，
-- 所以每天落一行快照 —— 记的是那天看到的数，天数多了自然成趋势。
-- 违规类指标（严重/其它违规/禁售/假货/垃圾信息）按事件数存。
CREATE TABLE IF NOT EXISTS shopee_shop_health_daily (
  shop_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  shop_rating NUMERIC(6,2),
  csat_rate NUMERIC(20,8),
  response_rate NUMERIC(20,8),
  late_shipment_rate NUMERIC(20,8),
  non_fulfillment_rate NUMERIC(20,8),
  preparation_time NUMERIC(20,8),
  cancellation_rate NUMERIC(20,8),
  return_refund_rate NUMERIC(20,8),
  pre_order_listing_rate NUMERIC(20,8),
  pre_order_listing_amount NUMERIC(20,8),
  severe_listing_violations NUMERIC(20,8),
  other_listing_violations NUMERIC(20,8),
  prohibited_listings NUMERIC(20,8),
  counterfeit_ip_infringement NUMERIC(20,8),
  spam_listings NUMERIC(20,8),
  fulfillment_failed BIGINT,
  listing_failed BIGINT,
  custom_service_failed BIGINT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date)
);

-- 平台给每个指标定的达标线（如迟发率 < 10%）。存下来，页面按它判
-- 达标与否，而不是自己编一个标准。
--
-- 必须单独 ALTER：表已经存在时，上面的 CREATE TABLE IF NOT EXISTS 会
-- 整个跳过，写在它里面的列也就永远不会出现 —— 而且不会报错。
ALTER TABLE shopee_shop_health_daily
  ADD COLUMN IF NOT EXISTS targets_json JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 店铺健康的事件明细：罚分、有问题的商品、迟发订单，以及每个指标背后
-- 具体是哪些订单、什么原因码。
--
-- 指标本身只说"取消率 0.16%"，明细说的是"哪一单被取消了、为什么" ——
-- 诊断要的是后者。
CREATE TABLE IF NOT EXISTS shopee_shop_health_events (
  shop_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  event_kind TEXT NOT NULL,
  event_id TEXT,
  metric_key TEXT,
  reason_code TEXT,
  order_sn TEXT,
  item_id BIGINT,
  title TEXT,
  detail TEXT,
  severity TEXT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date, event_kind, event_id)
);

CREATE INDEX IF NOT EXISTS idx_shopee_shop_health_events_kind
  ON shopee_shop_health_events (shop_id, event_kind, event_date DESC);

CREATE TABLE IF NOT EXISTS shopee_product_card_period (
  shop_id BIGINT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  item_id BIGINT NOT NULL,
  item_name TEXT,
  parent_sku TEXT,
  item_sku TEXT,
  impressions BIGINT,
  clicks BIGINT,
  ctr NUMERIC(20,8),
  visitors BIGINT,
  page_views BIGINT,
  add_to_cart_visitors BIGINT,
  add_to_cart_units BIGINT,
  add_to_cart_rate NUMERIC(20,8),
  orders BIGINT,
  buyers BIGINT,
  units BIGINT,
  sales NUMERIC(20,6),
  conversion_rate NUMERIC(20,8),
  source_file TEXT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, start_date, end_date, item_id)
);

CREATE TABLE IF NOT EXISTS shopee_product_card_daily (
  shop_id BIGINT NOT NULL,
  item_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  visitors BIGINT,
  page_views BIGINT,
  add_to_cart_visitors BIGINT,
  add_to_cart_units BIGINT,
  add_to_cart_rate NUMERIC(20,8),
  orders BIGINT,
  units BIGINT,
  sales NUMERIC(20,6),
  conversion_rate NUMERIC(20,8),
  source TEXT NOT NULL DEFAULT 'BI_IMPORT',
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id, event_date)
);

CREATE TABLE IF NOT EXISTS shopee_shop_strategy_config (
  shop_id BIGINT PRIMARY KEY,
  ad_spend_ratio_limit NUMERIC(12,8) NOT NULL DEFAULT 0.15,
  weekly_order_reference INTEGER NOT NULL DEFAULT 25,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shopee_item_strategy_config (
  shop_id BIGINT NOT NULL,
  item_id BIGINT NOT NULL,
  break_even_roas NUMERIC(20,8),
  note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id)
);

CREATE TABLE IF NOT EXISTS shopee_operation_history (
  id BIGSERIAL PRIMARY KEY,
  shop_id BIGINT NOT NULL,
  campaign_id BIGINT,
  item_id BIGINT,
  operation_type TEXT NOT NULL,
  reason TEXT,
  before_json JSONB,
  after_json JSONB,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_to TIMESTAMPTZ,
  actor_type TEXT,
  operator_raw TEXT,
  platform_raw TEXT,
  event_type_raw TEXT,
  source_format TEXT,
  source_fingerprint TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shopee_event_calendar (
  event_date DATE PRIMARY KEY,
  event_type TEXT NOT NULL,
  intensity TEXT NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS shopee_analysis_cycles (
  id BIGSERIAL PRIMARY KEY,
  shop_id BIGINT NOT NULL,
  campaign_id BIGINT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  cycle_no INTEGER NOT NULL,
  stage TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  UNIQUE(shop_id, campaign_id, start_date, end_date)
);

CREATE TABLE IF NOT EXISTS shopee_diagnosis_results (
  id BIGSERIAL PRIMARY KEY,
  cycle_id BIGINT REFERENCES shopee_analysis_cycles(id) ON DELETE CASCADE,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  diagnosis_json JSONB NOT NULL
);


CREATE TABLE IF NOT EXISTS shopee_skill_reports (
  id BIGSERIAL PRIMARY KEY,
  shop_id BIGINT NOT NULL,
  campaign_id BIGINT,
  promotion_key TEXT,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  data_cutoff TIMESTAMPTZ NOT NULL,
  trigger_type TEXT NOT NULL CHECK (trigger_type IN ('DAILY_AUTO','MANUAL','EVENT_REVIEW')),
  trigger_reason TEXT,
  skill_name TEXT NOT NULL,
  skill_version TEXT NOT NULL,
  package_schema_version TEXT NOT NULL,
  input_snapshot_json JSONB NOT NULL,
  report_json JSONB,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','COMPLETED','FAILED')),
  error_text TEXT,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shopee_skill_reports_campaign_time
  ON shopee_skill_reports(shop_id, campaign_id, generated_at DESC);

-- Skill reports support both numeric Shopee Campaign IDs and manual-import Ad Group promotion keys.
-- Existing desktop databases originally required campaign_id; relax that constraint without rewriting rows.
ALTER TABLE shopee_skill_reports
  ALTER COLUMN campaign_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS promotion_key TEXT;

CREATE INDEX IF NOT EXISTS idx_shopee_skill_reports_promotion_time
  ON shopee_skill_reports(shop_id, promotion_key, generated_at DESC)
  WHERE promotion_key IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname='shopee_skill_reports_scope_key_check'
      AND conrelid='shopee_skill_reports'::regclass
  ) THEN
    ALTER TABLE shopee_skill_reports
      ADD CONSTRAINT shopee_skill_reports_scope_key_check
      CHECK (
        (campaign_id IS NOT NULL AND promotion_key IS NULL)
        OR (campaign_id IS NULL AND promotion_key IS NOT NULL)
      );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS shopee_sync_state (
  app_role TEXT NOT NULL,
  endpoint_key TEXT NOT NULL,
  shop_id BIGINT NOT NULL,
  cursor_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  PRIMARY KEY (app_role, endpoint_key, shop_id)
);

-- 授权状态：每一次授权开始时留一条，等回调时用来对回它自己。
--
-- app_role 是这次授权走的是哪个应用 —— 退货、视频、直播、品牌大盘、
-- 联盟营销，各自是开放平台里的一个合作伙伴，各自有自己的凭据。
CREATE TABLE IF NOT EXISTS shopee_oauth_states (
  state_hash TEXT PRIMARY KEY,
  app_role TEXT NOT NULL CHECK (app_role IN (
    'ADS', 'ERP', 'BRAND_PORTAL', 'MARKETING', 'STORE_OPS_BRAIN',
    'ORDER_ANALYSIS', 'VIDEO', 'ONLINE', 'PRODUCT')),
  expected_shop_id BIGINT NOT NULL,
  redirect_uri TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);

-- 新增店铺：授权时顺带登记一家系统还不认识的店铺。
--
-- 一次授权只带得下一个 code，而店铺编号要到换成令牌时才知道，所以
-- 读者在授权前填的国家、品牌与显示名得先存下来，等回调时才知道
-- 该登记到谁名下。
--
-- register_mode 为空表示这是"给已有店铺连接口"，不涉及登记。
-- expected_shop_id 在登记模式下为 0：编号要等授权后才知道。
ALTER TABLE shopee_oauth_states
  ADD COLUMN IF NOT EXISTS register_mode TEXT;
ALTER TABLE shopee_oauth_states
  ADD COLUMN IF NOT EXISTS register_country_code TEXT;
ALTER TABLE shopee_oauth_states
  ADD COLUMN IF NOT EXISTS register_brand_code TEXT;
ALTER TABLE shopee_oauth_states
  ADD COLUMN IF NOT EXISTS register_display_name TEXT;

-- 授权回来了，但是败了。
--
-- ★ 「没走完」有两种，读者要分开看：
--   浏览器根本没回来（这一行是空的），
--   回来了但被挡了或者令牌没换到（这一行写着败在哪一步）。
-- ★ 不记下来，页面就只能笼统说一句「没有走完」，
--   读者第二次点「连接」还是会撞同一堵墙。
ALTER TABLE shopee_oauth_states
  ADD COLUMN IF NOT EXISTS failure_code TEXT;

-- 装的是旧库的，约束里只有最早的那几个应用 —— 放开它，让每个应用
-- 都能记下自己的授权。写法是幂等的，反复执行没有影响。
ALTER TABLE shopee_oauth_states
  DROP CONSTRAINT IF EXISTS shopee_oauth_states_app_role_check;
ALTER TABLE shopee_oauth_states
  ADD CONSTRAINT shopee_oauth_states_app_role_check
  CHECK (app_role IN (
    'ADS', 'ERP', 'BRAND_PORTAL', 'MARKETING', 'STORE_OPS_BRAIN',
    'ORDER_ANALYSIS', 'VIDEO', 'ONLINE', 'PRODUCT'));

CREATE INDEX IF NOT EXISTS idx_shopee_oauth_states_expiry
  ON shopee_oauth_states(expires_at) WHERE consumed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_shopee_ad_item_daily_campaign_date
  ON shopee_ad_item_daily(shop_id, campaign_id, event_date DESC);
CREATE INDEX IF NOT EXISTS idx_shopee_orders_update_time
  ON shopee_orders(shop_id, update_time DESC);
CREATE INDEX IF NOT EXISTS idx_shopee_returns_update_time
  ON shopee_returns(shop_id, update_time DESC);

CREATE INDEX IF NOT EXISTS idx_shopee_operation_item_time
  ON shopee_operation_history(shop_id, item_id, effective_from DESC);
CREATE INDEX IF NOT EXISTS idx_shopee_operation_campaign_time
  ON shopee_operation_history(shop_id, campaign_id, effective_from DESC);

ALTER TABLE shopee_operation_history
  ADD COLUMN IF NOT EXISTS actor_type TEXT,
  ADD COLUMN IF NOT EXISTS operator_raw TEXT,
  ADD COLUMN IF NOT EXISTS platform_raw TEXT,
  ADD COLUMN IF NOT EXISTS event_type_raw TEXT,
  ADD COLUMN IF NOT EXISTS source_format TEXT,
  ADD COLUMN IF NOT EXISTS source_fingerprint TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_shopee_operation_source_fingerprint
  ON shopee_operation_history(source_fingerprint)
  WHERE source_fingerprint IS NOT NULL;

-- Direct GMV is nullable by contract: an absent source field is unknown, not 0.
-- These ALTERs make the change safe for already-initialized desktop databases.
ALTER TABLE shopee_ad_campaign_daily
  ALTER COLUMN direct_gmv DROP NOT NULL,
  ALTER COLUMN direct_gmv DROP DEFAULT;
ALTER TABLE shopee_ad_campaign_hourly
  ALTER COLUMN direct_gmv DROP NOT NULL,
  ALTER COLUMN direct_gmv DROP DEFAULT;
ALTER TABLE shopee_ad_item_daily
  ALTER COLUMN direct_gmv DROP NOT NULL,
  ALTER COLUMN direct_gmv DROP DEFAULT;

ALTER TABLE shopee_ad_campaign_daily
  ADD COLUMN IF NOT EXISTS direct_roas NUMERIC(20,6);
ALTER TABLE shopee_ad_campaign_hourly
  ADD COLUMN IF NOT EXISTS direct_roas NUMERIC(20,6);
ALTER TABLE shopee_ad_item_daily
  ADD COLUMN IF NOT EXISTS direct_roas NUMERIC(20,6);

-- Unified promotion contract. API and manual ad-group data share the same
-- business fields; nullable metrics mean unavailable, never zero-by-default.
CREATE TABLE IF NOT EXISTS shopee_ad_promotion_daily (
  shop_id BIGINT NOT NULL,
  promotion_key TEXT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  granularity TEXT NOT NULL CHECK (granularity IN ('DAY','RANGE')),
  event_date DATE NOT NULL,
  promotion_type TEXT NOT NULL CHECK (promotion_type IN ('SHOP_GMV_MAX','AD_GROUP','INDIVIDUAL_AD')),
  data_source TEXT NOT NULL CHECK (data_source IN ('SHOPEE_API','MANUAL','MANUAL_IMPORT')),
  campaign_id BIGINT,
  campaign_name TEXT,
  source_ad_type TEXT,
  campaign_status TEXT,
  campaign_budget NUMERIC(20,6),
  target_roas NUMERIC(20,6),
  estimated_roas NUMERIC(20,6),
  impressions BIGINT,
  clicks BIGINT,
  expense NUMERIC(20,6),
  orders BIGINT,
  gmv NUMERIC(20,6),
  source_roas NUMERIC(20,6),
  direct_gmv NUMERIC(20,6),
  direct_roas NUMERIC(20,6),
  ctr NUMERIC(20,8),
  cvr NUMERIC(20,8),
  add_to_cart BIGINT,
  item_count INTEGER,
  data_quality_status TEXT NOT NULL CHECK (data_quality_status IN ('COMPLETE','PARTIAL','DATA_MISMATCH')),
  quality_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  remark TEXT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id,promotion_key,period_start,period_end)
);
CREATE TABLE IF NOT EXISTS shopee_ad_promotion_item_daily (
  shop_id BIGINT NOT NULL,
  promotion_key TEXT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  event_date DATE NOT NULL,
  item_id BIGINT NOT NULL,
  item_sku TEXT,
  product_name TEXT,
  impressions BIGINT,
  clicks BIGINT,
  expense NUMERIC(20,6),
  orders BIGINT,
  gmv NUMERIC(20,6),
  source_roas NUMERIC(20,6),
  direct_gmv NUMERIC(20,6),
  direct_roas NUMERIC(20,6),
  ctr NUMERIC(20,8),
  cvr NUMERIC(20,8),
  add_to_cart BIGINT,
  weekly_sales NUMERIC(20,6),
  data_quality_status TEXT NOT NULL CHECK (data_quality_status IN ('COMPLETE','PARTIAL','DATA_MISMATCH')),
  quality_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  remark TEXT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id,promotion_key,period_start,period_end,item_id)
);
CREATE INDEX IF NOT EXISTS idx_shopee_ad_promotion_daily_shop_period ON shopee_ad_promotion_daily(shop_id,period_start DESC,period_end DESC,promotion_type);
-- Additive and idempotent for databases created before Direct GMV was modeled
-- as a nullable source metric in the unified promotion contract.
ALTER TABLE shopee_ad_promotion_daily ADD COLUMN IF NOT EXISTS direct_gmv NUMERIC(20,6);
ALTER TABLE shopee_ad_promotion_daily ADD COLUMN IF NOT EXISTS direct_roas NUMERIC(20,6);
ALTER TABLE shopee_ad_promotion_item_daily ADD COLUMN IF NOT EXISTS direct_gmv NUMERIC(20,6);
ALTER TABLE shopee_ad_promotion_item_daily ADD COLUMN IF NOT EXISTS direct_roas NUMERIC(20,6);

-- Feishu login + store-scoped operator authorization.
CREATE TABLE IF NOT EXISTS shopee_users (
  id BIGSERIAL PRIMARY KEY,
  feishu_open_id TEXT UNIQUE,
  feishu_union_id TEXT UNIQUE,
  feishu_user_id TEXT UNIQUE,
  email TEXT,
  name TEXT NOT NULL,
  avatar_url TEXT,
  role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN','OPERATOR')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')),
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_shopee_users_email_ci
  ON shopee_users(lower(email)) WHERE email IS NOT NULL AND email <> '';

-- 本地账号（测试账号）：用户名 + 密码登录，可与飞书登录并存。
-- 密码只保存 scrypt 派生值（scrypt$<salt>$<hash>），不存明文。
ALTER TABLE shopee_users ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE shopee_users ADD COLUMN IF NOT EXISTS password_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_shopee_users_username_ci
  ON shopee_users(lower(username)) WHERE username IS NOT NULL AND username <> '';

CREATE TABLE IF NOT EXISTS shopee_user_shops (
  user_id BIGINT NOT NULL REFERENCES shopee_users(id) ON DELETE CASCADE,
  shop_id BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, shop_id)
);
CREATE INDEX IF NOT EXISTS idx_shopee_user_shops_shop
  ON shopee_user_shops(shop_id, user_id);

CREATE TABLE IF NOT EXISTS shopee_auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES shopee_users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  absolute_expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_shopee_auth_sessions_user
  ON shopee_auth_sessions(user_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS shopee_auth_login_states (
  state_hash TEXT PRIMARY KEY,
  return_path TEXT NOT NULL DEFAULT '/',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_shopee_auth_login_states_expiry
  ON shopee_auth_login_states(expires_at) WHERE consumed_at IS NULL;

-- ============================================================================================
-- TikTok Shop 业务数据（最小闭环的落地表）
-- ============================================================================================
-- 为什么单独建表而不复用 Shopee 的表：
--   * 店铺标识是 (shop_id, shop_cipher) 二元组，TikTok 的 shop_id 是字符串，
--     与 Shopee 的 BIGINT shop_id 不是一回事，硬塞进同一张表会串店；
--   * 口径不同。TikTok 的订单侧**没有流量来源字段**（Open API 不返回），
--     所以 channel 只能是 unknown；GMV Max 是 platform_attributed、整合报表是 paid_only。
--     这些口径必须**逐行标注**，否则后续分析会把不同口径的数混算。
--
-- 三个 GMV 口径的落地规则（与 src/platforms/tiktok-adapter.js 的映射一致）：
--   订单实付      → gmv_order_total   （订单里的实付总额）
--   货款小计      → gmv_subtotal      （订单里的货款小计，不含运费）
--   结算收入      → gmv_settled       （只来自 finance 端点，订单侧永远为 NULL）
-- 三者**互不推导**：任何一个都不允许由另一个算出来，
-- 落库层因此拒绝同时出现两个口径的派生值（见 CHECK 约束与落库层校验）。

-- 订单主表：一次订单一行。主键含 shop_cipher 是为了成对绑定 ——
-- 同一 shop_id 若换了 cipher，说明凭据被重新授权过，历史数据不能混为一谈。
CREATE TABLE IF NOT EXISTS tiktok_orders (
  region_group TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  shop_cipher TEXT NOT NULL,
  order_id TEXT NOT NULL,
  order_status TEXT,
  attribution_basis TEXT NOT NULL DEFAULT 'order_level',
  channel TEXT NOT NULL DEFAULT 'unknown',
  currency TEXT,
  order_date DATE,
  units NUMERIC(20,6),
  gmv_order_total NUMERIC(20,6),
  gmv_subtotal NUMERIC(20,6),
  gmv_settled NUMERIC(20,6),
  shipping_fee NUMERIC(20,6),
  cancellations NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (region_group, shop_id, order_id),
  -- 订单侧的流量来源在 TikTok Open API 里不存在，只允许 unknown。
  CONSTRAINT tiktok_orders_channel_unknown CHECK (channel = 'unknown'),
  -- 订单侧的归因口径固定是 order_level（订单级事实），不是平台归因。
  CONSTRAINT tiktok_orders_basis_order_level CHECK (attribution_basis = 'order_level'),
  -- 结算收入只来自 finance 端点；订单行里出现它说明有人用订单推算了结算口径。
  CONSTRAINT tiktok_orders_settled_not_derived CHECK (gmv_settled IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_tiktok_orders_shop_date
  ON tiktok_orders(region_group, shop_id, order_date DESC);

-- 订单行明细：订单里的一行商品。
-- 分表而不是塞进订单主表的 JSON 里，是因为"按商品看销量/价格"是高频查询，
-- 而 JSONB 里的字段无法建索引。
CREATE TABLE IF NOT EXISTS tiktok_order_items (
  region_group TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  shop_cipher TEXT NOT NULL,
  order_id TEXT NOT NULL,
  line_item_id TEXT NOT NULL,
  product_id TEXT,
  sku_id TEXT,
  product_name TEXT,
  sku_name TEXT,
  quantity NUMERIC(20,6),
  unit_price NUMERIC(20,6),
  discount_amount NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (region_group, shop_id, order_id, line_item_id)
);
CREATE INDEX IF NOT EXISTS idx_tiktok_order_items_product
  ON tiktok_order_items(region_group, shop_id, product_id);

-- 商品主表：店铺在售商品的当前状态。
-- 注意这是**当前状态**，不是历史快照 —— Product API 不返回历史属性。
CREATE TABLE IF NOT EXISTS tiktok_products (
  region_group TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  shop_cipher TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_name TEXT,
  category_id TEXT,
  status TEXT,
  price NUMERIC(20,6),
  currency TEXT,
  sku_count NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (region_group, shop_id, product_id)
);

-- 店铺日汇总：每个口径一行，互不覆盖。
-- 主键含 attribution_basis 与 source 是关键：同一天里
-- "订单实付口径"与"平台归因口径"是两行而不是一行两列，
-- 因为它们的含义不同，混在一行里迟早会被当成同一个数相加。
CREATE TABLE IF NOT EXISTS tiktok_shop_daily (
  region_group TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  shop_cipher TEXT NOT NULL,
  event_date DATE NOT NULL,
  attribution_basis TEXT NOT NULL,
  source TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'unknown',
  -- 币种进主键：跨境店铺同一天可能出现多种币种，
  -- 不同币种的金额不能被后写的那一行覆盖掉。
  -- 未知币种统一写 'UNKNOWN'，因为主键列不允许 NULL。
  currency TEXT NOT NULL DEFAULT 'UNKNOWN',
  orders NUMERIC(20,6),
  units NUMERIC(20,6),
  spend NUMERIC(20,6),
  impressions NUMERIC(20,6),
  clicks NUMERIC(20,6),
  gmv_order_total NUMERIC(20,6),
  gmv_subtotal NUMERIC(20,6),
  gmv_settled NUMERIC(20,6),
  -- 成本与损耗：净收益 = 结算收入 − 佣金 − 物流 − 退款。
  -- 结算口径的行会带上这些；订单口径的行里它们是 NULL（订单里没有这些数）。
  refunds NUMERIC(20,6),
  commission NUMERIC(20,6),
  shipping NUMERIC(20,6),
  cancellations NUMERIC(20,6),
  baseline_natural_gmv NUMERIC(20,6),
  incremental_gmv NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (region_group, shop_id, event_date, attribution_basis, source, currency),
  -- 订单级事实没有流量来源，channel 只能是 unknown。
  CONSTRAINT tiktok_shop_daily_channel_unknown CHECK (channel = 'unknown'),
  -- 归因口径与来源必须是平台无关模型里已定义的那几个值。
  -- 写死在这里是为了让"口径"在库里就是受约束的，而不是只存在于代码注释里。
  CONSTRAINT tiktok_shop_daily_basis_known CHECK (
    attribution_basis IN (
      'platform_attributed','paid_only','derived_incremental',
      'derived_net','order_level','unknown'
    )
  ),
  CONSTRAINT tiktok_shop_daily_source_known CHECK (
    source IN (
      'gmv_max_report','integrated_report','finance_statement','shop_order','shop_analytics'
    )
  ),
  -- 三个 GMV 口径互不推导：同一行里不允许同时出现两个口径的金额。
  -- 订单实付与货款小计可以同源并存（都来自订单的 payment 字段），
  -- 但结算收入只能与它们分开存放。
  CONSTRAINT tiktok_shop_daily_no_cross_basis_gmv CHECK (
    gmv_settled IS NULL OR (gmv_order_total IS NULL AND gmv_subtotal IS NULL)
  ),
  -- 增量口径的基线与增量必须成对出现 —— 有增量必有基线，
  -- 否则读者无从判断这个增量是怎么算出来的。
  CONSTRAINT tiktok_shop_daily_incremental_needs_baseline CHECK (
    incremental_gmv IS NULL OR baseline_natural_gmv IS NOT NULL
  )
);
CREATE INDEX IF NOT EXISTS idx_tiktok_shop_daily_lookup
  ON tiktok_shop_daily(region_group, shop_id, event_date DESC, attribution_basis);

-- ============================================================================================
-- TikTok 广告全量明细（Marketing API 原始指标）
-- ============================================================================================
-- ★ 为什么不复用 tiktok_shop_daily
--   tiktok_shop_daily 是「店铺经营口径」表：主键按 (店/日/口径/来源/币种) 汇总，
--   指标列只有 spend/impressions/clicks/orders 几个基础字段。
--   Marketing API 实际能给出的远不止这些 —— 整合报表有 21 个指标（12 效果 + 9 互动），
--   且能下钻到 campaign 级别；GMV Max 也要按 campaign 拆开才能追溯到具体计划。
--   硬塞进 tiktok_shop_daily 会破坏它「一店主键」的口径纪律。
--   所以另开明细表，按广告账户 / 计划保存 API 原值，不动原有经营口径。
--
-- 两张明细表都同时保存两种口径，互不混算：
--   paid_only (整合报表)        → source = 'integrated_report'
--   platform_attributed (GMV Max) → source = 'gmv_max_report'
-- 两套口径的指标列不同 —— 这是有意的，和 tiktok_shop_daily 一样的口径纪律。
CREATE TABLE IF NOT EXISTS tiktok_ads_daily (
  region_group TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  advertiser_id TEXT NOT NULL,
  event_date DATE NOT NULL,
  attribution_basis TEXT NOT NULL,
  source TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'UNKNOWN',
  -- 整合报表指标（纯付费）
  spend NUMERIC(20,6),
  impressions NUMERIC(20,6),
  clicks NUMERIC(20,6),
  reach NUMERIC(20,6),
  frequency NUMERIC(20,6),
  ctr NUMERIC(20,6),
  cpc NUMERIC(20,6),
  cpm NUMERIC(20,6),
  conversion NUMERIC(20,6),
  cost_per_conversion NUMERIC(20,6),
  conversion_rate NUMERIC(20,6),
  total_purchase_value NUMERIC(20,6),
  video_play_actions NUMERIC(20,6),
  video_watched_2s NUMERIC(20,6),
  video_watched_6s NUMERIC(20,6),
  likes NUMERIC(20,6),
  comments NUMERIC(20,6),
  shares NUMERIC(20,6),
  follows NUMERIC(20,6),
  profile_visits NUMERIC(20,6),
  live_views NUMERIC(20,6),
  -- GMV Max 指标（平台归因）；整合报表行里为 NULL
  gross_revenue NUMERIC(20,6),
  orders NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (region_group, shop_id, advertiser_id, event_date, attribution_basis, source, currency),
  CONSTRAINT tiktok_ads_daily_basis_known CHECK (attribution_basis IN ('paid_only','platform_attributed')),
  CONSTRAINT tiktok_ads_daily_source_known CHECK (source IN ('gmv_max_report','integrated_report'))
);
CREATE INDEX IF NOT EXISTS idx_tiktok_ads_daily_lookup
  ON tiktok_ads_daily(region_group, shop_id, event_date DESC, attribution_basis);

CREATE TABLE IF NOT EXISTS tiktok_ads_campaign_daily (
  region_group TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  advertiser_id TEXT NOT NULL,
  event_date DATE NOT NULL,
  campaign_id TEXT NOT NULL,
  attribution_basis TEXT NOT NULL,
  source TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'UNKNOWN',
  spend NUMERIC(20,6),
  impressions NUMERIC(20,6),
  clicks NUMERIC(20,6),
  reach NUMERIC(20,6),
  frequency NUMERIC(20,6),
  ctr NUMERIC(20,6),
  cpc NUMERIC(20,6),
  cpm NUMERIC(20,6),
  conversion NUMERIC(20,6),
  cost_per_conversion NUMERIC(20,6),
  conversion_rate NUMERIC(20,6),
  total_purchase_value NUMERIC(20,6),
  video_play_actions NUMERIC(20,6),
  video_watched_2s NUMERIC(20,6),
  video_watched_6s NUMERIC(20,6),
  likes NUMERIC(20,6),
  comments NUMERIC(20,6),
  shares NUMERIC(20,6),
  follows NUMERIC(20,6),
  profile_visits NUMERIC(20,6),
  live_views NUMERIC(20,6),
  gross_revenue NUMERIC(20,6),
  orders NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (region_group, shop_id, advertiser_id, event_date, campaign_id, attribution_basis, source, currency),
  CONSTRAINT tiktok_ads_campaign_daily_basis_known CHECK (attribution_basis IN ('paid_only','platform_attributed')),
  CONSTRAINT tiktok_ads_campaign_daily_source_known CHECK (source IN ('gmv_max_report','integrated_report'))
);
CREATE INDEX IF NOT EXISTS idx_tiktok_ads_campaign_daily_lookup
  ON tiktok_ads_campaign_daily(region_group, shop_id, event_date DESC, campaign_id);

-- 广告计划元数据（/campaign/get/）：诊断页要把计划 ID 还原成可读名字。
CREATE TABLE IF NOT EXISTS tiktok_ads_campaigns (
  advertiser_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  campaign_name TEXT,
  objective_type TEXT,
  operation_status TEXT,
  secondary_status TEXT,
  campaign_type TEXT,
  budget NUMERIC(20,6),
  budget_mode TEXT,
  create_time TEXT,
  modify_time TEXT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (advertiser_id, campaign_id)
);

-- 广告账户信息（/advertiser/info/）：名称、币种、时区、状态、余额等。
CREATE TABLE IF NOT EXISTS tiktok_ads_advertisers (
  advertiser_id TEXT PRIMARY KEY,
  name TEXT,
  company TEXT,
  country TEXT,
  currency TEXT,
  timezone TEXT,
  status TEXT,
  account_type TEXT,
  balance NUMERIC(20,6),
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Marketing API 扩展元数据：GMV Max 绑定店铺 / 可投商品 / 广告组 / 广告 /
-- 身份主页 / 授权账户清单 / 素材库 / 视频表现。
-- 统一按 (advertiser_id, dataset, item_id) 存全量 payload 与原始响应，
-- 避免每新增一个只读端点就改表结构；不参与经营口径推导。
CREATE TABLE IF NOT EXISTS tiktok_marketing_extras (
  advertiser_id TEXT NOT NULL,
  dataset TEXT NOT NULL,
  item_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (advertiser_id, dataset, item_id)
);
CREATE INDEX IF NOT EXISTS idx_tiktok_marketing_extras_lookup
  ON tiktok_marketing_extras(dataset, advertiser_id, synced_at DESC);

-- Marketing API 扩展报表行：广告组级 / 广告级整合报表、受众画像报表。
-- 维度与指标按原始 JSONB 保存，支持任意维度组合与 21 项指标全量展示。
CREATE TABLE IF NOT EXISTS tiktok_marketing_report_rows (
  advertiser_id TEXT NOT NULL,
  dataset TEXT NOT NULL,
  event_date DATE NOT NULL,
  dimension_key TEXT NOT NULL,
  dimensions JSONB NOT NULL DEFAULT '{}'::jsonb,
  metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (advertiser_id, dataset, event_date, dimension_key)
);
CREATE INDEX IF NOT EXISTS idx_tiktok_marketing_report_rows_lookup
  ON tiktok_marketing_report_rows(dataset, advertiser_id, event_date DESC);

-- 每个广告账户每个扩展数据集的最近一次同步结果（含失败原因，便于页面如实展示）。
CREATE TABLE IF NOT EXISTS tiktok_marketing_sync_status (
  advertiser_id TEXT NOT NULL,
  dataset TEXT NOT NULL,
  ok BOOLEAN NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  code TEXT,
  message TEXT,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (advertiser_id, dataset)
);

-- 同步游标：TikTok 是 page_token 游标分页，不是时间戳增量。
-- 因此这里存的是"下一次要用的 page_token"以及它所属的窗口，
-- 断点续传时按 (region_group, endpoint_key, shop_id) 取回游标继续翻页。
-- 同一个键只保留一份游标：TikTok 的游标与查询窗口绑定，
-- 换窗口就换游标，混着存会导致翻到别的窗口的数据。
-- 达人（创作者）概览：TikTok 的达人联盟数据。
--
-- ★ 与 Shopee 的 shopee_affiliate_daily 不是一回事：
--   Shopee 那边只有店铺层面的达人汇总（GMV、佣金、样品数）；
--   TikTok 这边能拿到**单个达人**的表现 —— 粉丝数、达人的 GMV 与 GPM、
--   合作过的品牌、内容表现。这才是「达人概览」能做出东西来的原因。
--
-- 数据来源：/affiliate_seller/202608/marketplace_creators/{creator_user_id}
--   （Shop Open API 端点，要签名、走 x-tts-access-token —— 不是 Marketing API）
--
-- 一个达人一个时间点。达人表现是平台持续计算的快照，
-- 所以按天存，这样能看出达人的变化趋势。
CREATE TABLE IF NOT EXISTS tiktok_creator_daily (
  region_group TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  shop_cipher TEXT NOT NULL,
  creator_user_id TEXT NOT NULL,
  event_date DATE NOT NULL,
  username TEXT,
  nickname TEXT,
  avatar_url TEXT,
  selection_region TEXT,
  follower_count NUMERIC(20,6),
  brand_collaboration_count NUMERIC(20,6),
  units_sold NUMERIC(20,6),
  -- 金额一律带币种。跨境达人合作会跨市场，混币种相加没有意义。
  currency TEXT NOT NULL DEFAULT 'UNKNOWN',
  gmv NUMERIC(20,6),
  video_gmv NUMERIC(20,6),
  live_gmv NUMERIC(20,6),
  gpm NUMERIC(20,6),
  live_gpm NUMERIC(20,6),
  video_gpm NUMERIC(20,6),
  ec_live_engagement_rate NUMERIC(20,6),
  content_type TEXT,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (region_group, shop_id, creator_user_id, event_date, currency)
);

CREATE TABLE IF NOT EXISTS tiktok_sync_state (
  region_group TEXT NOT NULL,
  endpoint_key TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  cursor_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (region_group, endpoint_key, shop_id)
);
CREATE INDEX IF NOT EXISTS idx_tiktok_sync_state_cursor
  ON tiktok_sync_state(region_group, endpoint_key, updated_at DESC);

-- ============================================================================================
-- 订单费用明细（ERP payment/get_escrow_detail 每日抓取后落库）
-- ============================================================================================
-- ★ 为什么单独一张表，而不是往 shopee_orders.raw_json 里塞：
--   订单头与费用是**两个不同的来源、两种节奏**：
--   订单头每天跟着订单同步走，费用要等平台结算才有，而且订单状态一变
--   （待发货 → 待收货 → 已完成）费用还会再变一次。
--   混在一张表里，订单同步就会把已抓好的费用冲掉。
--
-- ★ 这里存的每个数都是平台原值：
--   raw_json 是接口的原始响应，一个字段都不改写；
--   fee_groups 是按平台字段分组后的行（与页面显示同一口径）；
--   下面那几列是常用金额的副本，方便汇总查询 —— 也都是抄来的，不做任何计算。
CREATE TABLE IF NOT EXISTS shopee_order_fees (
  shop_id BIGINT NOT NULL,
  order_sn TEXT NOT NULL,
  order_status TEXT,
  currency TEXT,
  buyer_total_amount NUMERIC(20,6),
  escrow_amount NUMERIC(20,6),
  commission_fee NUMERIC(20,6),
  service_fee NUMERIC(20,6),
  seller_transaction_fee NUMERIC(20,6),
  order_ams_commission_fee NUMERIC(20,6),
  buyer_paid_shipping_fee NUMERIC(20,6),
  actual_shipping_fee NUMERIC(20,6),
  fee_groups JSONB NOT NULL DEFAULT '[]'::jsonb,
  item_fees JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  source TEXT NOT NULL DEFAULT '/api/v2/payment/get_escrow_detail',
  order_status_at_fetch TEXT,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, order_sn)
);

CREATE INDEX IF NOT EXISTS shopee_order_fees_fetched_idx
  ON shopee_order_fees (fetched_at DESC);

-- ============================================================================================
-- TikTok Shop Open API 明细补齐（商品详情/库存/促销/退货/结算单/结算交易/SKU 表现等）
-- ============================================================================================
-- 原始响应同时写进 tiktok_raw_api_snapshots，这里存按业务主键展平后的明细行，
-- 供「API 明细」页查询、筛选与 CSV 导出；幂等覆盖，重复同步不会产生重复行。
CREATE TABLE IF NOT EXISTS tiktok_openapi_details (
  region_group TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  dataset TEXT NOT NULL,
  record_key TEXT NOT NULL,
  event_date DATE,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (region_group, shop_id, dataset, record_key)
);
CREATE INDEX IF NOT EXISTS idx_tiktok_openapi_details_shop_dataset
  ON tiktok_openapi_details (region_group, shop_id, dataset, event_date DESC, synced_at DESC);

CREATE TABLE IF NOT EXISTS tiktok_openapi_sync_state (
  region_group TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  dataset TEXT NOT NULL,
  last_count INTEGER NOT NULL DEFAULT 0,
  last_code TEXT,
  last_error TEXT,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (region_group, shop_id, dataset)
);

-- ============================================================================================
-- TikTok Accounts API 自有账号作品缓存（内容营销「短视频」页的账号来源）
-- ============================================================================================
-- 按 token 已授权 scope 请求全部可读字段（video.list 基础+互动、video.insights 深度指标），
-- 归一化后的行存 payload；「实时拉取账号视频」成功拉取后幂等 upsert，页面平时直接读缓存。
CREATE TABLE IF NOT EXISTS tiktok_account_videos (
  open_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (open_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_tiktok_account_videos_synced
  ON tiktok_account_videos (synced_at DESC);

-- ============================================================================================
-- TikTok 视频封面缓存（内容营销「短视频」页 · Marketing 广告视频封面兜底）
-- ============================================================================================
-- TikTok Marketing API 的广告元数据（/ad/get/）不返回视频封面图，只给 tiktok_item_id；
-- 这里按作品 ID 缓存从 TikTok 公开页解析到的封面链接（带签名过期时间），或记录最近一次失败原因
-- （失败 15 分钟内不重复请求，避免阻塞页面）。页面缺封面时读取本表回填。
CREATE TABLE IF NOT EXISTS tiktok_video_covers (
  item_id TEXT PRIMARY KEY,
  cover_url TEXT,
  source TEXT,
  expires_at TIMESTAMPTZ,
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
