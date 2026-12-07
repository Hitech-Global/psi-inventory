'use strict';

/**
 * 漏斗里一个空格子到底意味着什么。
 *
 * 「—」会被读成 0，可空格子其实有好几种互不相干的原因：
 *   没授权 Brand Portal、今天还没同步、以及最要紧的一种 ——
 *   店铺健康端点只给「当期 / 上期」两个滚动读数，不带日期参数，
 *   漏抓一天就永久丢一天，事后无论重抓还是回填都补不回来。
 *
 * 这里把原因算出来，页面照着写，不再让一个「—」替所有情况背锅。
 * 规则只在这一处定义：漏斗页、状态页告警、回填说明都引用它。
 */

const DAY_STATUS = Object.freeze({
  OK: 'ok',
  NOT_EXPECTED: 'not_expected',
  PENDING: 'pending',
  UNRECOVERABLE: 'unrecoverable',
  NEEDS_BRAND_PORTAL: 'needs_brand_portal',
  NOT_SYNCED: 'not_synced',
  // ★ Brand Portal 已经授权，但这一天没有直播场次 ——
  //   不是没接通，是那天没开播（或平台还没结算）。
  NO_LIVESTREAM: 'no_livestream',
  // ★ 平台还没把这一天算出来 ——
  //   AMS（联盟营销）的数比日历晚约两天才落库，
  //   晚于平台结算日的那几格不是漏抓。
  PENDING_SETTLEMENT: 'pending_settlement',
});

/** 页面上显示什么。前后端共用一份，避免各写各的。 */
const STATUS_TEXT = Object.freeze({
  [DAY_STATUS.PENDING]: {
    label: '待同步',
    hint: '今天的读数还没抓回来，同步跑完后会出现。',
  },
  [DAY_STATUS.UNRECOVERABLE]: {
    label: '未同步',
    hint: '端点只返回当期/上期读数，不带日期参数；这一天的真实读数已无法回溯补齐。',
  },
  [DAY_STATUS.NEEDS_BRAND_PORTAL]: {
    // ★ 标签要写**哪个应用** ——
    //   只写「需授权」会让人以为刚才授权过的那个应用还是没生效。
    label: '需 Brand Portal',
    hint: '这一组每日数据由 Shopee Brand Portal（品牌主体）提供，需在「平台接入」完成 Brand Portal 授权；'
      + '未授权时只能靠卖家中心导出，且不会自动更新。'
      + '「直播应用」授权了也不够：平台上没有「列出这家店播过哪几场」的端点，'
      + '店铺直播总览（几场·几小时·多少人看·多少单）只能走 Brand Portal。',
  },
  [DAY_STATUS.NO_LIVESTREAM]: {
    label: '当天无直播',
    hint: 'Brand Portal 已授权，但这一天没有直播场次的数据 —— 当天没开播，或平台还没结算这一天。',
  },
  [DAY_STATUS.NOT_SYNCED]: {
    label: '未同步',
    hint: '这一天没有该数据源的记录，检查当日同步是否跑过。',
  },
  [DAY_STATUS.PENDING_SETTLEMENT]: {
    label: '待结算',
    hint: 'AMS（联盟营销）的数比日历晚约两天才落库，平台还没算到这一天；'
      + '同步会一直补到平台把它结算出来为止。',
  },
});

function isoDay(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function addDays(date, delta) {
  const day = isoDay(date);
  if (!day) return null;
  const cursor = new Date(`${day}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + delta);
  return cursor.toISOString().slice(0, 10);
}

function enumerateDays(startDate, endDate) {
  const start = isoDay(startDate);
  const end = isoDay(endDate);
  if (!start || !end || start > end) return [];
  const out = [];
  let cursor = start;
  while (cursor <= end) {
    out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}

/**
 * 单个数据源、某一天的状态。
 *
 * firstDate 是这家店这个来源第一次有读数的日子。在那之前的空白不是
 * 「漏抓」，是这家店还没接入；firstDate 为 null 时同理 —— 从没抓到过，
 * 那是授权或接入的问题，不该说成「丢了一天」。
 * 只有落在 [firstDate, 昨天] 之间的空白，才是这个端点救不回来的缺口：
 * 它只回答「现在是多少」，不回答「那天是多少」。
 */
/**
 * 联盟营销（AMS）那一格的状态。
 *
 * ★ 它跟店铺健康不一样 ——
 *   店铺健康的缺口是救不回来的（端点只给当期读数），
 *   而 AMS 平台只是**还没算**：实测问 12-06，平台答
 *   「cannot be later than latest data date」，
 *   12-07 凌晨就把 12-05 的数取到了（synced_at 就是那天）。
 *   所以晚于平台结算日的那几格标「待结算」，
 *   早于结算日却是空的，才是真漏了。
 */
function classifyAffiliateDay({ date, present, latestDate = null, today }) {
  const day = isoDay(date);
  const now = isoDay(today);
  if (!day || !now) return DAY_STATUS.NOT_EXPECTED;
  if (present) return DAY_STATUS.OK;
  if (day > now) return DAY_STATUS.NOT_EXPECTED;
  const latest = isoDay(latestDate);
  // 从没接过这一类数据 —— 不是缺口，是没接。
  if (!latest) return DAY_STATUS.NOT_EXPECTED;
  if (day > latest) return DAY_STATUS.PENDING_SETTLEMENT;
  // 已经有更晚的日子结算了，这天却是空的 —— 那是真的漏了。
  return DAY_STATUS.NOT_SYNCED;
}

function classifyDay({ date, present, firstDate = null, today }) {
  const day = isoDay(date);
  const now = isoDay(today);
  if (!day || !now) return DAY_STATUS.NOT_EXPECTED;
  if (present) return DAY_STATUS.OK;
  if (day > now) return DAY_STATUS.NOT_EXPECTED;
  const first = isoDay(firstDate);
  if (!first || day < first) return DAY_STATUS.NOT_EXPECTED;
  if (day === now) return DAY_STATUS.PENDING;
  return DAY_STATUS.UNRECOVERABLE;
}

/**
 * 漏斗页每个日期、每个数据源组的状态。
 *
 * days 是查询层给出的完整日期序列（含没有数据的日子），
 * 每个 day 带 healthPresent / visitorPresent / livePresent。
 */
function buildDayStatus({
  days = [], today, firstHealthDate = null, affiliateLatestDate = null, brandPortalAuthorized = null,
} = {}) {
  const byDate = {};
  const unrecoverableDates = [];
  const pendingDates = [];

  for (const day of days) {
    const date = isoDay(day.eventDate || day.date);
    if (!date) continue;
    const health = classifyDay({
      date, present: Boolean(day.healthPresent),
      firstDate: firstHealthDate, today,
    });
    // 访客与直播这两组只有一个自动来源：Brand Portal。没授权时
    // 单元格光秃秃一个「—」，读者得翻到表格下面才看得到原因。
    const visitor = day.visitorPresent ? DAY_STATUS.OK : DAY_STATUS.NEEDS_BRAND_PORTAL;
    // ★ 直播组：没接 Brand Portal → 要授权；
    //   授权了却没数 → 那天没开播（或平台还没结算）。
    const livestream = day.livePresent
      ? DAY_STATUS.OK
      : (brandPortalAuthorized === true ? DAY_STATUS.NO_LIVESTREAM : DAY_STATUS.NEEDS_BRAND_PORTAL);
    const affiliate = classifyAffiliateDay({
      date, present: Boolean(day.affiliatePresent),
      latestDate: affiliateLatestDate, today,
    });
    byDate[date] = { shopHealth: health, visitor, livestream, affiliate };
    if (health === DAY_STATUS.UNRECOVERABLE) unrecoverableDates.push(date);
    if (health === DAY_STATUS.PENDING) pendingDates.push(date);
  }

  return {
    byDate,
    healthGaps: {
      firstDataDate: isoDay(firstHealthDate),
      unrecoverableDates,
      pendingDates,
      gapCount: unrecoverableDates.length,
    },
  };
}

/**
 * 数据状态页的每日缺口检测。
 *
 * 只看「到昨天为止」的一段：今天还没抓不算漏，未来更不算。
 * 起点取 max(检查窗口起点, 该店第一次有读数的日子)，
 * 免得把店铺接入之前的日子也算成缺口。
 *
 * 这个端点漏一天就永久丢一天，所以只要昨天没有读数就必须当天报出来。
 */
function detectHealthGaps({
  today,
  firstDataDate = null,
  presentDates = [],
  lookbackDays = 7,
} = {}) {
  const now = isoDay(today);
  if (!now) return { checkedFrom: null, checkedTo: null, missingDates: [], yesterdayMissing: false };
  const checkedTo = addDays(now, -1);
  const windowStart = addDays(now, -Math.max(1, Number(lookbackDays) || 7));
  const first = isoDay(firstDataDate);
  // 从没抓到过读数 = 这家店还没接入，不是「漏抓了一天」。
  // 这种店归「未连接 ERP / 未同步」管，别在这里报成永久缺口。
  if (!first) {
    return {
      checkedFrom: null, checkedTo, firstDataDate: null,
      missingDates: [], yesterdayMissing: false,
    };
  }
  const checkedFrom = first > windowStart ? first : windowStart;
  if (checkedFrom > checkedTo) {
    return {
      checkedFrom, checkedTo, firstDataDate: first,
      missingDates: [], yesterdayMissing: false,
    };
  }
  const present = new Set((presentDates || []).map(isoDay).filter(Boolean));
  const missingDates = enumerateDays(checkedFrom, checkedTo)
    .filter(date => !present.has(date));
  return {
    checkedFrom,
    checkedTo,
    firstDataDate: first,
    missingDates,
    yesterdayMissing: missingDates.includes(checkedTo),
  };
}

module.exports = {
  DAY_STATUS,
  STATUS_TEXT,
  isoDay,
  addDays,
  enumerateDays,
  classifyDay,
  classifyAffiliateDay,
  buildDayStatus,
  detectHealthGaps,
};
