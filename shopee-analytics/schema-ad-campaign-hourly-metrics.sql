-- 小时级广告表现补充指标（get_product_campaign_hourly_performance）。
-- 接口返回与日表现同名字段：件数、转化率、单次转化成本、ACOS。
CREATE TABLE IF NOT EXISTS shopee_ad_campaign_hourly (
  shop_id bigint NOT NULL,
  campaign_id bigint NOT NULL,
  event_date date NOT NULL,
  hour smallint NOT NULL,
  impressions bigint NOT NULL DEFAULT 0,
  clicks bigint NOT NULL DEFAULT 0,
  expense numeric(20,6) NOT NULL DEFAULT 0,
  broad_gmv numeric(20,6) NOT NULL DEFAULT 0,
  broad_orders bigint NOT NULL DEFAULT 0,
  direct_gmv numeric(20,6),
  direct_orders bigint NOT NULL DEFAULT 0,
  synced_at timestamp with time zone NOT NULL DEFAULT now(),
  raw_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  direct_roas numeric(20,6),
  PRIMARY KEY (shop_id, campaign_id, event_date, hour)
);

ALTER TABLE shopee_ad_campaign_hourly
  ADD COLUMN IF NOT EXISTS broad_units bigint,
  ADD COLUMN IF NOT EXISTS direct_units bigint,
  ADD COLUMN IF NOT EXISTS broad_cvr numeric(20,10),
  ADD COLUMN IF NOT EXISTS direct_cvr numeric(20,10),
  ADD COLUMN IF NOT EXISTS cost_per_conversion numeric(20,6),
  ADD COLUMN IF NOT EXISTS cost_per_direct_conversion numeric(20,6),
  ADD COLUMN IF NOT EXISTS broad_acos numeric(20,10),
  ADD COLUMN IF NOT EXISTS direct_acos numeric(20,10);
