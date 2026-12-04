'use strict';

/**
 * 发一张审阅的临时通行证。
 *
 * ★ 为什么不是给密码 ——
 *   密码是长期凭据：发出去就撒不掉，
 *   审阅完了它还在，谁存下来谁能用，
 *   而它只能改，不能收回。
 *   ★ 而这套机制的密码明文已经没了 ——
 *     只剩一个 scrypt 哈希，谁都不知道当初是什么。
 *     → 说明「靠密码分发」这个流程本来就不成立。
 *
 * ★ 通行证是**一次性的、限时的** ——
 *   过期作废、用掉就没、事后还能撤销、谁看过有记录。
 *   ★ 库里只存哈希 ——
 *     库被读走也换不出一个能用的链接。
 *
 * 用法：
 *   node scripts/issue-review-grant.cjs --hours 24 --note "Shopee app review"
 *   node scripts/issue-review-grant.cjs --shops 1326456001 --hours 6
 *   node scripts/issue-review-grant.cjs --list          # 看还有哪些没用的
 *   node scripts/issue-review-grant.cjs --revoke <哈希前8位>
 */

const crypto = require('crypto');
const { createAnalyticsPool } = require('../src/pg');

function parseArgs(argv) {
  const args = { hours: 24, shops: '', note: '', list: false, revoke: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === '--hours') { args.hours = Number(argv[i + 1]); i += 1; }
    else if (key === '--shops') { args.shops = String(argv[i + 1] || ''); i += 1; }
    else if (key === '--note') { args.note = String(argv[i + 1] || ''); i += 1; }
    else if (key === '--list') { args.list = true; }
    else if (key === '--revoke') { args.revoke = String(argv[i + 1] || ''); i += 1; }
  }
  return args;
}

function hashGrant(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** 令牌本身要好猜不出来，但也不能太长（要贴进链接） */
function newGrantToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function publicBase() {
  const base = String(process.env.FEISHU_EXTERNAL_BASE_URL || '').trim().replace(/\/$/, '');
  if (!base) throw new Error('FEISHU_EXTERNAL_BASE_URL is required to build the link');
  return base;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pool = createAnalyticsPool();
  try {
    if (args.list) {
      const rows = await pool.query(
        `SELECT id, left(token_hash, 8) AS token_prefix, shop_ids, note,
                expires_at, used_at, created_at
           FROM shopee_review_grants
          WHERE used_at IS NULL AND expires_at > now()
          ORDER BY created_at DESC`,
      );
      if (!rows.rows.length) {
        console.log('没有还在有效期内的通行证。');
        return;
      }
      console.log('还在有效期内的通行证：');
      for (const row of rows.rows) {
        console.log(`  #${row.id}  ${row.token_prefix}…  店铺 ${row.shop_ids || '(默认)'}`
          + `  到期 ${new Date(row.expires_at).toISOString()}  ${row.note || ''}`);
      }
      return;
    }

    if (args.revoke) {
      const rows = await pool.query(
        `UPDATE shopee_review_grants
            SET used_at = now()
          WHERE left(token_hash, 8) = $1 AND used_at IS NULL
          RETURNING id`,
        [args.revoke],
      );
      console.log(rows.rows.length
        ? `已作废 #${rows.rows.map(r => r.id).join(', ')}`
        : '没找到那个通行证（也许已经用过或已过期）。');
      return;
    }

    // ★ 发一张新的 ——
    const token = newGrantToken();
    const tokenHash = hashGrant(token);
    const hours = Number.isFinite(args.hours) && args.hours > 0 ? Math.min(336, args.hours) : 24;
    const shops = args.shops
      .split(',').map(s => Number(s.trim())).filter(Number.isSafeInteger).filter(n => n > 0).join(',');

    const inserted = await pool.query(
      `INSERT INTO shopee_review_grants (token_hash, shop_ids, note, expires_at)
       VALUES ($1, $2, $3, now() + ($4 || ' hours')::interval)
       RETURNING id, expires_at`,
      [tokenHash, shops, args.note || null, String(hours)],
    );

    const link = `${publicBase()}/review?grant=${encodeURIComponent(token)}`;
    console.log('');
    console.log('  审阅通行证已生成');
    console.log('  ─────────────────────────────────────────');
    console.log(`  链接    ${link}`);
    console.log(`  有效期  ${hours} 小时（到 ${new Date(inserted.rows[0].expires_at).toISOString()}）`);
    console.log(`  店铺    ${shops || '(沿用默认的那几家)'}`);
    console.log(`  备注    ${args.note || '(无)'}`);
    console.log(`  编号    #${inserted.rows[0].id}（作废它：--revoke ${inserted.rows[0].id}）`);
    console.log('  ─────────────────────────────────────────');
    console.log('  ★ 这一串只出现这一次 ——');
    console.log('    库里只留哈希，丢了就再发一张。');
    console.log('');
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});
