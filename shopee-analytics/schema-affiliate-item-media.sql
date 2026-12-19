-- 联盟营销：商品主图补全。
--
-- ★ AMS 的活动商品 / 优化建议 / 建议佣金率等接口只给 item_id + item_name，
--   不含图片；页面的商品缩略图统一从 shopee_products.image_urls 取。
--   但每日商品同步只拉 NORMAL 在售商品，已下架（SELLER_DELETE / DELETED）
--   的活动商品永远不会进 shopee_products，于是这些商品列只剩灰底占位。
--   本表单独存「下架商品」的主图：按 shop_id + item_id 落库，
--   attachProductMedia / loadProductMediaMap 在 shopee_products 查不到时回退到这里。
--   不写进 shopee_products，避免下架商品混进商品管理列表。
CREATE TABLE IF NOT EXISTS shopee_affiliate_item_media (
  shop_id    bigint      NOT NULL,
  item_id    bigint      NOT NULL,
  image_url  text,
  product_url text,
  item_name  text,
  synced_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_affiliate_item_media_shop
  ON shopee_affiliate_item_media (shop_id);
