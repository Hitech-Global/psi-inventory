-- AMS 商品绩效多周期与分渠道快照（get_product_performance）：
--   period_type  Last7d | Last30d
--   order_type   ConfirmedOrder | PlacedOrder
--   channel      AllChannel | SocialMedia | ShopeeVideo | LiveStreaming
-- ★ 与按天表 shopee_product_performance_daily 互补，不改动其主键。
--   同一 (shop, item, period, order, channel) 重抓覆盖更新，保留最新滚动窗口快照。
-- ★ 平台给的是「估算佣金」(est_commission) 与 ROI（倍数），不是结算金额；
--   AllChannel 为平台口径的渠道合计，分渠道销售额之和通常与其一致，
--   点击可能存在归因差异，展示时按平台原值呈现，不强行配平。
CREATE TABLE IF NOT EXISTS shopee_product_performance_period (
  shop_id            BIGINT       NOT NULL,
  item_id            BIGINT       NOT NULL,
  period_type        TEXT         NOT NULL,
  order_type         TEXT         NOT NULL,
  channel            TEXT         NOT NULL,
  fetched_date_range TEXT,
  sales              NUMERIC(20, 6),
  items_sold         BIGINT,
  orders             BIGINT,
  clicks             BIGINT,
  est_commission     NUMERIC(20, 6),
  roi                NUMERIC(12, 4),
  total_buyers       BIGINT,
  new_buyers         BIGINT,
  raw_json           JSONB        NOT NULL DEFAULT '{}'::jsonb,
  synced_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id, period_type, order_type, channel)
);

CREATE INDEX IF NOT EXISTS idx_product_perf_period_lookup
  ON shopee_product_performance_period (shop_id, item_id, period_type, order_type, channel);
