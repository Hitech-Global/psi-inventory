-- GMS 已删除/被移除商品清单（list_gms_user_deleted_item）。
-- 平台按店铺返回清单，附带一个 campaign_id；接口可拿到，页面需要展示。
CREATE TABLE IF NOT EXISTS shopee_ad_gms_deleted_items (
  shop_id bigint NOT NULL,
  campaign_id bigint,
  item_id bigint NOT NULL,
  raw_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_shopee_ad_gms_deleted_items_campaign
  ON shopee_ad_gms_deleted_items (shop_id, campaign_id);
