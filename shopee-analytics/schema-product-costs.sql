CREATE TABLE IF NOT EXISTS shopee_product_costs (
  shop_id bigint NOT NULL,
  item_id bigint NOT NULL,
  model_id bigint NOT NULL DEFAULT 0,
  cost_price numeric(18,4),
  currency text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, item_id, model_id)
);

CREATE INDEX IF NOT EXISTS idx_shopee_product_costs_item
  ON shopee_product_costs (shop_id, item_id);
