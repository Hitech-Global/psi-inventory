-- 联盟营销：内容封面缓存表。
--
-- ★ 为什么单独一张表：
--   AMS 的 get_content_performance 只给内容编号与标题，不返回封面；
--   而内容明细每天重同步时是「整天先删再插」，把封面存在明细行上
--   会被下一次同步冲掉。封面由内容编号解析出来（公开分享页 og:image），
--   按内容编号存一份，明细行只是引用它。
CREATE TABLE IF NOT EXISTS shopee_affiliate_content_media (
  content_id TEXT PRIMARY KEY,
  shop_id BIGINT,
  channel TEXT,
  cover_image_url TEXT,
  source TEXT,
  status TEXT NOT NULL DEFAULT 'resolved',
  error TEXT,
  resolved_at TIMESTAMPTZ,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
