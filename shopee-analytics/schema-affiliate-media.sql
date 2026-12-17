-- 联盟营销：达人头像与内容封面。
--
-- ★ AMS 的 get_affiliate_performance / get_content_performance 目前只返回
--   业绩数字与名称、账号，不返回头像 / 封面 URL。这里先把列补上：
--   同步层会从接口返回里认 avatar_url / cover_image_url 等字段，
--   一旦平台补上（或从别的来源补齐），页面就自动显示真实图片；
--   没有 URL 的行，页面用首字母头像与渠道占位封面，不留白块。
ALTER TABLE shopee_affiliate_partner_daily
  ADD COLUMN IF NOT EXISTS avatar_url TEXT;

ALTER TABLE shopee_affiliate_content_daily
  ADD COLUMN IF NOT EXISTS cover_image_url TEXT;

-- 老行如果 raw_json 里已经带了头像 / 封面字段，顺手回填到列上。
UPDATE shopee_affiliate_partner_daily
   SET avatar_url = COALESCE(
         NULLIF(raw_json->>'avatar_url', ''),
         NULLIF(raw_json->>'affiliate_avatar', ''),
         NULLIF(raw_json->>'affiliate_avatar_url', ''),
         NULLIF(raw_json->>'avatar', ''))
 WHERE avatar_url IS NULL
   AND raw_json IS NOT NULL;

UPDATE shopee_affiliate_content_daily
   SET cover_image_url = COALESCE(
         NULLIF(raw_json->>'cover_image_url', ''),
         NULLIF(raw_json->>'cover_image', ''),
         NULLIF(raw_json->>'content_cover', ''),
         NULLIF(raw_json->>'cover', ''),
         NULLIF(raw_json->>'content_image', ''),
         NULLIF(raw_json->>'thumbnail', ''))
 WHERE cover_image_url IS NULL
   AND raw_json IS NOT NULL;
