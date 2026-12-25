-- 平台接入 · TikTok 授权台账补充信息与操作日志（2026-12-25）
-- 说明：服务层首次访问也会幂等建表；这里纳入 apply-schema 便于一次性初始化。
CREATE TABLE IF NOT EXISTS tiktok_ledger_meta (
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  remark TEXT NOT NULL DEFAULT '',
  permission_tag TEXT,
  sub_accounts INTEGER,
  check_result TEXT,
  check_code TEXT,
  check_message TEXT,
  checked_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (target_kind, target_id)
);

CREATE TABLE IF NOT EXISTS tiktok_ledger_logs (
  id BIGSERIAL PRIMARY KEY,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT '',
  result TEXT NOT NULL DEFAULT '成功',
  detail TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tiktok_ledger_logs_target
  ON tiktok_ledger_logs(target_kind, target_id, created_at DESC);
