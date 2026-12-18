-- 商品评论详情（官方 /api/v2/product/get_comment，PRODUCT / ERP 类型 token 有权限）。
-- ★ 2026-12-18 实测：按 item_id 分页（page_size 1~100，游标为 next_cursor），
--   返回 comment_id / comment / rating_star / buyer_username / order_sn /
--   model_id / create_time / media（image_url_list / video_url_list）。
-- ★ 商品级评分与评价总数仍以 shopee_product_extra（get_item_extra_info）为准，
--   本表只存已同步到的评论明细，按 (shop_id, item_id, comment_id) 幂等去重。
CREATE TABLE IF NOT EXISTS shopee_product_comments (
  shop_id        BIGINT NOT NULL,
  item_id        BIGINT NOT NULL,
  comment_id     BIGINT NOT NULL,
  rating_star    SMALLINT,
  comment        TEXT,
  buyer_username TEXT,
  order_sn       TEXT,
  model_id       BIGINT,
  media          JSONB,
  comment_time   TIMESTAMPTZ,
  hidden         BOOLEAN,
  raw_json       JSONB,
  synced_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id, comment_id)
);

CREATE INDEX IF NOT EXISTS idx_product_comments_item_time
  ON shopee_product_comments (shop_id, item_id, comment_time DESC);

CREATE INDEX IF NOT EXISTS idx_product_comments_shop
  ON shopee_product_comments (shop_id);
