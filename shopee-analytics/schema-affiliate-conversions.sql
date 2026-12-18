-- Shopee AMS order-level affiliate conversion report.
-- One row per shop/order/affiliate attribution. Raw API payload is retained for audit.
CREATE TABLE IF NOT EXISTS shopee_affiliate_conversion (
  shop_id BIGINT NOT NULL,
  event_date DATE NOT NULL,
  order_sn TEXT NOT NULL,
  affiliate_id TEXT NOT NULL DEFAULT '',
  affiliate_name TEXT,
  affiliate_username TEXT,
  channel TEXT,
  order_type TEXT,
  order_status TEXT,
  verified_status TEXT,
  buyer_status TEXT,
  place_order_time TIMESTAMPTZ,
  order_completed_time TIMESTAMPTZ,
  conversion_completed_time TIMESTAMPTZ,
  order_brand_commission NUMERIC(20,6),
  linked_mcn TEXT,
  campaign_partner TEXT,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, order_sn, affiliate_id)
);

CREATE INDEX IF NOT EXISTS idx_shopee_affiliate_conversion_partner_date
  ON shopee_affiliate_conversion (shop_id, affiliate_id, event_date DESC);
CREATE INDEX IF NOT EXISTS idx_shopee_affiliate_conversion_username_date
  ON shopee_affiliate_conversion (shop_id, lower(affiliate_username), event_date DESC);
CREATE INDEX IF NOT EXISTS idx_shopee_affiliate_conversion_channel_date
  ON shopee_affiliate_conversion (shop_id, channel, event_date DESC);
