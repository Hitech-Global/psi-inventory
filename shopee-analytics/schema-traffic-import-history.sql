-- What was imported, and when.
--
-- ★ Why this is separate from the data itself ——
--   `shopee_shop_bi_daily.synced_at` says when a row was last written.
--   It does not say which file it came from, or whether the shop was
--   recognised from the file name or picked by hand.
--   ★ When a set of figures looks wrong, the first question is
--   "which import put them there" — and that is what this table answers.
--
-- ★ The file bytes are never stored ——
--   only what was read out of them, and what it cost.
--   (The same rule the ad group import queue follows.)

CREATE TABLE IF NOT EXISTS shopee_traffic_import_history (
  id BIGSERIAL PRIMARY KEY,
  shop_id BIGINT NOT NULL,
  filename TEXT NOT NULL,
  -- ★ The shop name as the file name said it. Null when it was not
  --   the name that decided it.
  source_shop_name TEXT,
  -- ★ Whether the shop was recognised from the file name or picked by hand.
  --   The difference matters: a name that was recognised can be wrong
  --   in a way the reader would not expect.
  recognised_by_filename BOOLEAN NOT NULL DEFAULT false,
  -- ★ How sure the recognition was (0 to 1). Null when it was picked.
  recognition_confidence NUMERIC(4,3),
  period_start DATE,
  period_end DATE,
  day_count INTEGER NOT NULL DEFAULT 0,
  -- ★ How many of those days already had figures (they were overwritten)
  --   and how many were new. This is what the reader was told before
  --   they confirmed, so it is kept.
  overwritten_days INTEGER NOT NULL DEFAULT 0,
  added_days INTEGER NOT NULL DEFAULT 0,
  -- ★ Who did it.
  imported_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The history of one shop, newest first — that is how it is read.
CREATE INDEX IF NOT EXISTS idx_shopee_traffic_import_history_shop
  ON shopee_traffic_import_history(shop_id, created_at DESC);

-- The history of everything, newest first — the portfolio view.
CREATE INDEX IF NOT EXISTS idx_shopee_traffic_import_history_time
  ON shopee_traffic_import_history(created_at DESC);
