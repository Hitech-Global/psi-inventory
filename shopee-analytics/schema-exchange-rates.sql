-- 汇率：人民币（CNY）→ 外币的手工换算表。
--
-- ★ 为什么不放实时汇率 ——
--   免费公开接口没有 SLA，也拿不到财务结算用的那个价；
--   这里只存用户按自己财务口径录入的汇率，不自动抓、不猜、不平均。
-- ★ 1 人民币 = rate_per_cny 单位外币。
--   例如 1 CNY = 2200 IDR，就存 2200；1 CNY = 0.13 USD，就存 0.13。
--   换算外币金额时：人民币 = 外币金额 ÷ rate_per_cny。
-- ★ 历史订单按「当前配置的汇率」换算，不保存历史汇率快照 ——
--   页面上会写明这一点，避免被当成财务结算依据。
CREATE TABLE IF NOT EXISTS exchange_rates (
  currency CHAR(3) PRIMARY KEY,
  rate_per_cny NUMERIC(24, 12) NOT NULL CHECK (rate_per_cny > 0),
  source TEXT NOT NULL DEFAULT 'MANUAL',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
