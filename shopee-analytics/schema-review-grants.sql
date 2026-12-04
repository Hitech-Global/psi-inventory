-- 审阅访问的临时通行证。
--
-- ★ 为什么不用密码 ——
--   密码是**长期凭据**：发出去就撒不掉，
--   审阅完了它还在，谁存下来谁能用，
--   而它只能改，不能收回。
--   ★ 而且这套机制的密码明文已经没了 ——
--     只剩一个 scrypt 哈希，谁都不知道当初是什么。
--     → 说明「靠密码分发」这个流程本来就不成立。
--
-- ★ 这里放的是**一次性的、限时的**通行证 ——
--   · 限时：过期就作废
--   · 一次：用掉就没了（会话本身可以续几天，看数据不费劲）
--   · 可撤销：发出去之后还能作废
--   · 有记录：谁在什么时候看过
--
-- ★ 每一行只存**令牌��哈希**，不存令牌本身 ——
--   库被读走也换不出一个能用的链接。
CREATE TABLE IF NOT EXISTS shopee_review_grants (
  id BIGSERIAL PRIMARY KEY,
  -- ★ 只存哈希。令牌本身只在生成的那一刻存在。
  token_hash TEXT NOT NULL UNIQUE,
  -- ★ 逗号分隔的店铺 id；空表示沿用默认的那几家。
  shop_ids TEXT NOT NULL DEFAULT '',
  note TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shopee_review_grants_expires_idx
  ON shopee_review_grants (expires_at);

-- ★ 已经用掉的、或者过期的，不该再占着地方 ——
--   清理是运维的事，不该由审阅的人来记得。
CREATE OR REPLACE FUNCTION purge_shopee_review_grants()
RETURNS INTEGER AS $$
DECLARE
  removed INTEGER;
BEGIN
  DELETE FROM shopee_review_grants
   WHERE used_at IS NOT NULL
      OR expires_at < now() - interval '7 days';
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$$ LANGUAGE plpgsql;
