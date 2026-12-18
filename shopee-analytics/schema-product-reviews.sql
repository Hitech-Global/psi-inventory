-- 商品级评价数/评分（第三方聚合服务，非 Shopee 官方开放平台能力）。
-- ★ 事实：Shopee 官方 Seller API 的 get_item_base_info / get_item_list 原始响应
--   均不含 rating_star / rating_count / 评价列表 —— 官方不提供商品级评价数据。
--   唯一官方评分是店铺级 shop_rating / CSAT（已在 shopee_shop_health_daily）。
--   商品级评分只能来自第三方聚合/爬虫服务（JustOneAPI、TMAPI 等，付费 token）。
-- ★ 站点覆盖：JustOneAPI 仅 ID/TW/TH；MY/SG 店需另一家服务或暂缺。
-- ★ 不编造：拉不到就留空，前端显示「—」。
CREATE TABLE IF NOT EXISTS shopee_product_reviews (
  shop_id        BIGINT      NOT NULL,
  item_id        BIGINT      NOT NULL,
  rating_star    NUMERIC(4, 2),          -- 平均评分（1~5）
  rating_count   BIGINT,                 -- 评价总数
  rating_1       BIGINT,                 -- 1 星评价数
  rating_2       BIGINT,
  rating_3       BIGINT,
  rating_4       BIGINT,
  rating_5       BIGINT,
  source         TEXT,                   -- 服务商标识：justone / tmapi / ...
  site           TEXT,                   -- 站点代码：ID / TW / TH / ...
  raw_json       JSONB       NOT NULL DEFAULT '{}'::jsonb,
  synced_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_product_reviews_shop
  ON shopee_product_reviews (shop_id);
