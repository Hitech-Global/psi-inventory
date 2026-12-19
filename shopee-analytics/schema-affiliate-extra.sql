-- 联盟营销（AMS）扩展数据：活动表现、开放推广商品、结算对账、平台更新时间。
--
-- ★ 这些数据都是 Affiliate Marketing（AMS）应用可以拿到的官方接口返回，
--   之前只接了店铺 / 达人 / 内容 / 转化订单四个接口；这里补齐剩下的：
--     get_campaign_key_metrics_performance   活动关键指标（开放 / 定向）
--     get_open_campaign_performance          开放推广商品表现
--     get_targeted_campaign_performance      定向推广活动表现
--     get_open_campaign_added_product        已加入开放推广的商品与佣金设置
--     get_validation_list                    月度结算账单列表
--     get_validation_report                  账单订单级对账明细
--     get_performance_data_update_time       平台效果数据最新更新日期
--
-- ★ 金额单位都是店铺币种的最小单位（与 est_commission 口径一致，不是人民币）——
--   页面展示时按店铺币种折人民币，口径与联盟日报一致。
-- ★ 「预估佣金」与「结算账单」是两套口径：前者是平台估算，后者是月度对账。

CREATE TABLE IF NOT EXISTS shopee_affiliate_campaign_key_metrics_daily (
  shop_id         BIGINT      NOT NULL,
  event_date      DATE        NOT NULL,
  campaign_type   TEXT        NOT NULL CHECK (campaign_type IN ('open', 'targeted')),
  affiliates      BIGINT,
  items_sold      BIGINT,
  sales           NUMERIC(20, 6),
  est_commission  NUMERIC(20, 6),
  raw_json        JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date, campaign_type)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_open_campaign_performance_daily (
  shop_id         BIGINT      NOT NULL,
  event_date      DATE        NOT NULL,
  item_id         BIGINT      NOT NULL,
  item_name       TEXT,
  affiliates      BIGINT,
  item_sold       BIGINT,
  sales           NUMERIC(20, 6),
  est_commission  NUMERIC(20, 6),
  raw_json        JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date, item_id)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_targeted_campaign_performance_daily (
  shop_id         BIGINT      NOT NULL,
  event_date      DATE        NOT NULL,
  campaign_id     BIGINT      NOT NULL,
  campaign_name   TEXT,
  affiliates      BIGINT,
  item_sold       BIGINT,
  sales           NUMERIC(20, 6),
  est_commission  NUMERIC(20, 6),
  raw_json        JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, event_date, campaign_id)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_open_campaign_product (
  shop_id                        BIGINT      NOT NULL,
  item_id                        BIGINT      NOT NULL,
  campaign_id                    BIGINT,
  item_name                      TEXT,
  campaign_status                TEXT,
  commission_rate                NUMERIC(10, 2),
  max_commission_rate_current_day NUMERIC(10, 2),
  period_start_time              TIMESTAMPTZ,
  period_end_time                TIMESTAMPTZ,
  pending_terminated_time        TIMESTAMPTZ,
  commission_protection_list     JSONB       NOT NULL DEFAULT '[]'::jsonb,
  raw_json                       JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_validation_bill (
  shop_id                     BIGINT      NOT NULL,
  validation_id               TEXT        NOT NULL,
  validation_month            INTEGER     NOT NULL,
  payment_method              INTEGER,
  campaign_source             TEXT,
  total_amount                NUMERIC(20, 6),
  deducted_amount             NUMERIC(20, 6),
  pending_amount              NUMERIC(20, 6),
  bill_status                 INTEGER,
  ams_credit_deducted_amount  NUMERIC(20, 6),
  offline_bills               JSONB       NOT NULL DEFAULT '[]'::jsonb,
  online_bill_raw             JSONB       NOT NULL DEFAULT '{}'::jsonb,
  -- 对账明细的回填状态：pending（未抓）/ synced（已抓完）/ failed（抓失败）
  report_status               TEXT        NOT NULL DEFAULT 'pending',
  report_synced_at            TIMESTAMPTZ,
  report_rows                 INTEGER,
  report_error                TEXT,
  raw_json                    JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, validation_id)
);

CREATE TABLE IF NOT EXISTS shopee_affiliate_validation_report_item (
  shop_id                                BIGINT      NOT NULL,
  validation_id                          TEXT        NOT NULL,
  validation_month                       INTEGER     NOT NULL,
  order_sn                               TEXT        NOT NULL,
  line_no                                INTEGER     NOT NULL,
  order_status                           TEXT,
  verified_status                        TEXT,
  place_order_time                       TEXT,
  order_completed_time                   TEXT,
  conversion_completed_time              TEXT,
  affiliate_id                           BIGINT,
  affiliate_name                         TEXT,
  affiliate_username                     TEXT,
  linked_mcn                             TEXT,
  order_brand_commission                 NUMERIC(20, 6),
  channel                                TEXT,
  order_type                             TEXT,
  buyer_status                           TEXT,
  campaign_partner                       TEXT,
  item_id                                BIGINT,
  item_name                              TEXT,
  model_id                               BIGINT,
  l1_category_id                         BIGINT,
  l2_category_id                         BIGINT,
  l3_category_id                         BIGINT,
  promotion_id                           TEXT,
  price                                  NUMERIC(20, 6),
  qty                                    BIGINT,
  seller_campaign_type                   TEXT,
  attr_campaign_id                       BIGINT,
  purchase_value                         NUMERIC(20, 6),
  refund_amount                          NUMERIC(20, 6),
  item_brand_commission                  NUMERIC(20, 6),
  item_brand_commission_rate_to_affiliate TEXT,
  item_brand_commission_to_affiliate     NUMERIC(20, 6),
  item_brand_commission_rate_to_mcn      TEXT,
  item_brand_commission_to_mcn           NUMERIC(20, 6),
  seller_service_fee_rate                TEXT,
  seller_service_fee                     NUMERIC(20, 6),
  raw_json                               JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at                              TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, validation_id, order_sn, line_no)
);

CREATE INDEX IF NOT EXISTS idx_affiliate_validation_report_lookup
  ON shopee_affiliate_validation_report_item (shop_id, validation_id, place_order_time DESC);

CREATE TABLE IF NOT EXISTS shopee_affiliate_update_time (
  shop_id           BIGINT      PRIMARY KEY,
  last_report_date  TEXT,
  raw_json          JSONB       NOT NULL DEFAULT '{}'::jsonb,
  fetched_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
