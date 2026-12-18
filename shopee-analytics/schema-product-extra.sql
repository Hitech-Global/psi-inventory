-- 商品扩展信息（官方 get_item_extra_info）：
-- 返回 sale（累计销量）/ views（浏览量）/ likes（点赞）/
--      rating_star（平均评分）/ comment_count（评价数）。
-- 每个商品一行，按 (shop_id, item_id) 幂等覆盖。
CREATE TABLE IF NOT EXISTS shopee_product_extra (
  shop_id       BIGINT NOT NULL,
  item_id       BIGINT NOT NULL,
  sale          BIGINT,
  views         BIGINT,
  likes         BIGINT,
  rating_star   NUMERIC(4, 2),
  comment_count BIGINT,
  raw_json      JSONB,
  synced_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_shopee_product_extra_item ON shopee_product_extra (item_id);
