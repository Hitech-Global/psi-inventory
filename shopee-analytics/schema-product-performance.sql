-- 商品经营指标（联盟营销 AMS 口径）：get_product_performance 按商品按天返回。
-- ★ 这是官方开放平台能拿到的、按 item_id 关联的真实经营数据：
--   sales（销售额，店铺货币最小单位）、items_sold（销量件数）、orders（订单数）、
--   clicks（点击）、est_commission（预估佣金）、roi、total_buyers / new_buyers。
--   ★ 口径说明：这是联盟营销带来的转化，不是全店商品的完整自然销量；
--     全口径的浏览/曝光/加购/转化率在 shopee_product_traffic_daily（卖家中心导出）。
--     两者按 (shop_id, item_id) 互补，展示时各有标注，不混为一谈。
CREATE TABLE IF NOT EXISTS shopee_product_performance_daily (
  shop_id         BIGINT      NOT NULL,
  item_id         BIGINT      NOT NULL,
  event_date      DATE        NOT NULL,
  sales           NUMERIC(20, 6),
  items_sold      BIGINT,
  orders          BIGINT,
  clicks          BIGINT,
  est_commission  NUMERIC(20, 6),
  roi             NUMERIC(12, 4),
  total_buyers    BIGINT,
  new_buyers      BIGINT,
  raw_json        JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id, event_date)
);

CREATE INDEX IF NOT EXISTS idx_product_perf_item_date
  ON shopee_product_performance_daily (shop_id, item_id, event_date DESC);
