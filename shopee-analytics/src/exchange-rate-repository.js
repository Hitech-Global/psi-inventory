'use strict';

/**
 * 汇率存取。
 *
 * ★ 只有一张表：exchange_rates（currency CHAR(3) PRIMARY KEY）。
 * ★ 口径：1 人民币 = rate_per_cny 单位外币（换算时 外币金额 ÷ 汇率 = 人民币）。
 * ★ 读给订单接口用；写只在「系统设置」里，且需要超管。
 * ★ listCurrencies() 返回订单库里真实出现过的币种 ——
 *   设置页据此把「还没配汇率的币种」也列出来，不用用户猜。
 */

class ExchangeRateRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  async listRates() {
    const result = await this.pool.query(
      `SELECT currency, to_char(round(rate_per_cny, 2), 'FM999999999990.00') AS rate_per_cny, source,
              to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS updated_at
         FROM exchange_rates
        ORDER BY currency`,
    );
    return result.rows;
  }

  /** 订单表里实际用到的币种，排除本币 CNY。 */
  async listCurrencies() {
    const result = await this.pool.query(
      `SELECT currency, SUM(orders)::int AS orders FROM (
         SELECT currency, COUNT(*)::int AS orders FROM shopee_orders GROUP BY currency
         UNION ALL
         SELECT currency, COUNT(*)::int AS orders FROM tiktok_orders GROUP BY currency
       ) c
        WHERE currency IS NOT NULL AND currency <> 'CNY'
        GROUP BY currency
        ORDER BY orders DESC, currency`,
    );
    return result.rows;
  }

  /** 批量写入：一次 PUT 是原子的一组，不留下「存了一半」的汇率。 */
  async upsertRates(rows) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const row of rows) {
        await client.query(
          `INSERT INTO exchange_rates (currency, rate_per_cny, source, updated_at)
           VALUES (upper($1), round($2::numeric, 2), 'MANUAL', now())
           ON CONFLICT (currency) DO UPDATE
             SET rate_per_cny = EXCLUDED.rate_per_cny,
                 source = 'MANUAL',
                 updated_at = now()`,
          [row.currency, row.ratePerCny],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return this.listRates();
  }

  async deleteRate(currency) {
    await this.pool.query('DELETE FROM exchange_rates WHERE currency = upper($1)', [currency]);
    return this.listRates();
  }
}

module.exports = { ExchangeRateRepository };
