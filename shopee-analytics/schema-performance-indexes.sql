-- Hot-path indexes. All IF NOT EXISTS so schema application stays idempotent.
CREATE INDEX IF NOT EXISTS idx_shopee_orders_shop_create_time
  ON shopee_orders (shop_id, create_time DESC);
CREATE INDEX IF NOT EXISTS idx_shopee_returns_shop_order
  ON shopee_returns (shop_id, order_sn);
CREATE INDEX IF NOT EXISTS idx_shopee_returns_create_time
  ON shopee_returns (create_time DESC, return_sn DESC);
