-- What was imported from a seller-centre livestream report, and when.
--
-- ★ Why this is separate from the data itself ——
--   `shopee_shop_livestream_daily.synced_at` says when a row was last written.
--   It does not say which file it came from, or whether the shop was
--   recognised from the file name or picked by hand, or how many days
--   it overwrote.
--   ★ When a set of figures looks wrong, the first question is
--   "which import put them there" — and that is what this table answers.
--
-- ★ The file bytes are never stored ——
--   only what was read out of them, and what it cost.

CREATE TABLE IF NOT EXISTS shopee_livestream_import_history (
  id BIGSERIAL PRIMARY KEY,
  shop_id BIGINT NOT NULL,
  filename TEXT NOT NULL,
  recognised_by_filename BOOLEAN NOT NULL DEFAULT false,
  recognition_confidence NUMERIC(4,3),
  period_start DATE,
  period_end DATE,
  day_count INTEGER NOT NULL DEFAULT 0,
  overwritten_days INTEGER NOT NULL DEFAULT 0,
  added_days INTEGER NOT NULL DEFAULT 0,
  imported_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The history of one shop, newest first — that is how it is read.
CREATE INDEX IF NOT EXISTS idx_shopee_livestream_import_history_shop
  ON shopee_livestream_import_history(shop_id, created_at DESC);

-- The history of everything, newest first — the portfolio view.
CREATE INDEX IF NOT EXISTS idx_shopee_livestream_import_history_time
  ON shopee_livestream_import_history(created_at DESC);
