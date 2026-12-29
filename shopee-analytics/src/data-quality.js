'use strict';

const { localIsoDate } = require('./sync-cycle-utils');
const { detectHealthGaps } = require('./data-gap-status');

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function ratio(numerator, denominator) {
  const n = numberOrNull(numerator);
  const d = numberOrNull(denominator);
  if (n === null || d === null || d === 0) return null;
  return n / d;
}

function evaluateItemCoverage({
  campaignExpense,
  itemExpense,
  membershipCount,
  performanceItemCount,
}) {
  const spendCoverage = ratio(itemExpense, campaignExpense);
  const itemCoverage = membershipCount > 0
    ? ratio(performanceItemCount, membershipCount)
    : null;

  const warnings = [];
  if (spendCoverage !== null && (spendCoverage < 0.97 || spendCoverage > 1.03)) {
    warnings.push({
      code: 'ITEM_SPEND_COVERAGE_GAP',
      severity: 'warning',
      message: '商品层花费合计与广告组花费存在明显差异，先检查分页、成员快照和归因口径。',
    });
  }
  if (itemCoverage !== null && itemCoverage < 1) {
    warnings.push({
      code: 'MEMBERSHIP_PERFORMANCE_GAP',
      severity: 'info',
      message: '部分广告组成员在所选周期没有商品层 performance；这不代表它们已被移出广告组。',
    });
  }

  return {
    spendCoverage,
    itemCoverage,
    membershipCount: Number(membershipCount || 0),
    performanceItemCount: Number(performanceItemCount || 0),
    warnings,
  };
}

function hoursSince(value, now = new Date()) {
  if (!value) return null;
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return null;
  return Math.max(0, (now.getTime() - time) / 3600000);
}

function freshnessState(value, {
  now = new Date(),
  freshHours = 6,
  staleHours = 30,
} = {}) {
  const hours = hoursSince(value, now);
  if (hours === null) return { state: 'MISSING', hours: null };
  if (hours <= freshHours) return { state: 'FRESH', hours };
  if (hours <= staleHours) return { state: 'AGING', hours };
  return { state: 'STALE', hours };
}

function buildSystemWarnings(status, now = new Date()) {
  const warnings = [];
  for (const source of status.sources || []) {
    const freshness = freshnessState(source.lastSyncedAt, { now });
    if (freshness.state === 'MISSING') {
      warnings.push({
        code: 'SOURCE_NEVER_SYNCED',
        severity: 'warning',
        source: source.source,
        message: `${source.source} 尚无同步记录。`,
      });
    } else if (freshness.state === 'STALE') {
      warnings.push({
        code: 'SOURCE_STALE',
        severity: 'warning',
        source: source.source,
        message: `${source.source} 数据已超过 30 小时未更新。`,
      });
    }
  }

  for (const token of status.tokens || []) {
    const expiresAt = token.expiresAt ? new Date(token.expiresAt) : null;
    if (!expiresAt || Number.isNaN(expiresAt.getTime())) {
      warnings.push({
        code: 'TOKEN_EXPIRY_UNKNOWN',
        severity: 'warning',
        source: token.appRole,
        message: `${token.appRole} Token 过期时间未知。`,
      });
      continue;
    }
    const remainingHours = (expiresAt.getTime() - now.getTime()) / 3600000;
    if (remainingHours <= 0) {
      // ★ 令牌过期是常规状态：同步前 TokenManager 会自动刷新，只有真正刷新失败
      //   （TOKEN_REFRESH_ERROR）才算店铺异常。否则长期留库的历史角色令牌会把
      //   所有店铺永久标成「异常」，让「正常店铺 0 / 异常店铺 10」失去意义。
      warnings.push({
        code: 'TOKEN_EXPIRED',
        severity: 'warning',
        source: token.appRole,
        message: `${token.appRole} Token 已过期，将在下一次同步前自动刷新；若刷新失败会单独告警。`,
      });
    } else if (remainingHours <= 1) {
      warnings.push({
        code: 'TOKEN_EXPIRING_SOON',
        severity: 'info',
        source: token.appRole,
        message: `${token.appRole} Token 将在 1 小时内过期，系统会在同步前自动刷新。`,
      });
    }
    if (token.refreshError) {
      warnings.push({
        code: 'TOKEN_REFRESH_ERROR',
        severity: 'error',
        source: token.appRole,
        message: `${token.appRole} 最近一次 Token 刷新失败：${token.refreshError}`,
      });
    }
  }

  // ★ 店铺健康的端点只给「当期 / 上期」两个滚动读数，漏抓一天就永久丢一天。
  //   不能等读者自己在漏斗表里发现一个洞 —— 昨天没读数，今天就报出来。
  //   按店铺自己的时区算「昨天」，跨时区的店才不会误报。
  const coverage = status.healthCoverageRaw || null;
  // ★ 时区也是会丢的数据：档案没填、country_code 也推不出来时，系统只能
  //   按 UTC 计日。这个兜底必须显式报出来，不能让读者以为「今天/昨天」
  //   一定和店铺当地日历一致（UTC 16:00–24:00 会差一天）。
  if (coverage && coverage.timezoneSource === 'unresolved') {
    warnings.push({
      code: 'SHOP_TIMEZONE_UNKNOWN',
      severity: 'warning',
      source: 'SHOP_PROFILE',
      message: '店铺档案未填 timezone，country_code 也不足以确定时区；当前按 UTC 计日，'
        + '可能与店铺当地日历差一天。请补 timezone 或 country_code（如 ID→Asia/Jakarta）。',
    });
  }
  if (coverage && Array.isArray(coverage.presentDates)) {
    let today;
    try {
      today = localIsoDate(now, coverage.timezone || 'UTC');
    } catch {
      today = localIsoDate(now, 'UTC');
    }
    const firstDataDate = coverage.presentDates.length
      ? coverage.presentDates.reduce((min, date) => (date < min ? date : min))
      : null;
    const gap = detectHealthGaps({
      today,
      firstDataDate,
      presentDates: coverage.presentDates,
      lookbackDays: 7,
    });
    if (gap.missingDates.length) {
      const shown = gap.missingDates.slice(0, 5).join('、');
      const more = gap.missingDates.length > 5 ? ` 等 ${gap.missingDates.length} 天` : '';
      warnings.push({
        code: 'SHOP_HEALTH_DAY_GAP',
        severity: gap.yesterdayMissing ? 'error' : 'warning',
        source: 'SHOP_HEALTH',
        message: `店铺健康在 ${shown}${more} 没有日读数；该端点只返回当期/上期读数，`
          + '漏抓一天即永久丢失、无法回溯。'
          + (gap.yesterdayMissing
            ? '昨天缺抓，请立即检查每日同步是否漏跑，并确认该店 ERP 授权有效。'
            : '请检查每日同步。'),
      });
    }
  }
  return warnings;
}

module.exports = {
  numberOrNull,
  ratio,
  evaluateItemCoverage,
  hoursSince,
  freshnessState,
  buildSystemWarnings,
};
