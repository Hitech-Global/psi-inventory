'use strict';

function positiveInt(value, fallback, min, max, name) {
  const parsed = value === undefined || value === null || value === ''
    ? fallback
    : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be ${min}..${max}`);
  }
  return parsed;
}

function hhmm(hour, minute) {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * 一天几次「全量刷新」由 SHOPEE_SYNC_DAILY_TIMES 决定，默认 2。
 *
 * ★ 为什么需要两次：店铺健康 / 店铺评分这类端点只回答「现在是多少」，
 *   漏抓一天就永久丢一天（见 data-gap-status.js）。一天只有一次机会太脆。
 *   两次分别落在 UTC 02:30 和 10:30 —— 印尼/泰国当地约 09:30 与 17:30，
 *   正好覆盖营业时段的开局与收尾。
 *
 * ★ 第一次沿用原有变量，保证老部署的行为不变；第二次单独可配。
 *   设 SHOPEE_SYNC_DAILY_TIMES=1 可退回每天一次。
 */
function schedulerConfig(env = process.env) {
  const hourlyMinute = positiveInt(
    env.SHOPEE_SYNC_HOURLY_MINUTE,
    10,
    0,
    59,
    'SHOPEE_SYNC_HOURLY_MINUTE',
  );
  const dailyUtcHour = positiveInt(
    env.SHOPEE_SYNC_DAILY_UTC_HOUR,
    2,
    0,
    23,
    'SHOPEE_SYNC_DAILY_UTC_HOUR',
  );
  const dailyUtcMinute = positiveInt(
    env.SHOPEE_SYNC_DAILY_UTC_MINUTE,
    30,
    0,
    59,
    'SHOPEE_SYNC_DAILY_UTC_MINUTE',
  );
  const times = positiveInt(
    env.SHOPEE_SYNC_DAILY_TIMES,
    2,
    1,
    2,
    'SHOPEE_SYNC_DAILY_TIMES',
  );

  const dailySlots = [{ hour: dailyUtcHour, minute: dailyUtcMinute }];
  if (times === 2) {
    const secondHour = positiveInt(
      env.SHOPEE_SYNC_DAILY_UTC_HOUR_2,
      10,
      0,
      23,
      'SHOPEE_SYNC_DAILY_UTC_HOUR_2',
    );
    const secondMinute = positiveInt(
      env.SHOPEE_SYNC_DAILY_UTC_MINUTE_2,
      30,
      0,
      59,
      'SHOPEE_SYNC_DAILY_UTC_MINUTE_2',
    );
    if (secondHour === dailyUtcHour && secondMinute === dailyUtcMinute) {
      throw new Error('The two daily sync slots must not be identical');
    }
    dailySlots.push({ hour: secondHour, minute: secondMinute });
  }
  // 按时间排序，slotIndex 0 恒为当天最早那一轮（skill 报告跟这一轮走）。
  dailySlots.sort((a, b) => a.hour - b.hour || a.minute - b.minute);

  return {
    hourlyMinute,
    dailyUtcHour,
    dailyUtcMinute,
    dailyTimes: times,
    dailySlots,
    runOnStart: env.SHOPEE_SYNC_RUN_ON_START === 'YES',
  };
}

function utcKeys(now = new Date()) {
  const date = now.toISOString().slice(0, 10);
  const hour = String(now.getUTCHours()).padStart(2, '0');
  return {
    date,
    hourKey: `${date}T${hour}`,
    minute: now.getUTCMinutes(),
    hour: now.getUTCHours(),
  };
}

/**
 * 记录某个 daily 时段已执行（成功或失败都记，避免同一天反复重试）。
 * key 里带日期，跨天自然失效；顺手把过期的 key 清掉，数组不会无限长。
 */
function markDailySlot(state, key, now = new Date()) {
  const today = utcKeys(now).date;
  const done = new Set(state.lastDailySlots || []);
  done.add(key);
  state.lastDailySlots = [...done].filter(entry => String(entry).startsWith(`${today}#`));
  state.lastDailyDate = today;
  return state;
}

/**
 * 到点了该跑什么。daily 优先于 hourly；同一时段每天只跑一次。
 * state.lastDailySlots 存 `${date}#${slotIndex}`，与旧的单值 lastDailyDate 不同。
 */
function dueJobs(now, config, state = {}) {
  const keys = utcKeys(now);
  const slots = Array.isArray(config.dailySlots) && config.dailySlots.length
    ? config.dailySlots
    : [{ hour: config.dailyUtcHour, minute: config.dailyUtcMinute }];
  const done = new Set(state.lastDailySlots || []);
  const jobs = [];

  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index];
    // 窗口是「该小时的 slotMinute 分之后」，与原实现一致；
    // worker 在这一个小时里没运行就会错过这一轮，第二轮是它的兜底。
    if (keys.hour !== slot.hour || keys.minute < slot.minute) continue;
    const key = `${keys.date}#${index}`;
    if (done.has(key)) continue;
    jobs.push({ mode: 'daily', key, slotIndex: index, primary: index === 0 });
    return jobs;
  }

  const hourlyDue =
    keys.minute >= config.hourlyMinute &&
    state.lastHourlyKey !== keys.hourKey;

  if (hourlyDue) jobs.push({ mode: 'hourly', key: keys.hourKey });
  return jobs;
}

/**
 * 给状态页看的只读摘要。只是把配置翻译出来，不声称 worker 此刻活着。
 */
function describeSchedule(config) {
  const slots = config.dailySlots || [];
  const times = slots.map(slot => hhmm(slot.hour, slot.minute));
  return {
    dailyRunsPerDay: slots.length,
    hourlyMinute: config.hourlyMinute,
    slots: slots.map(slot => ({
      hour: slot.hour,
      minute: slot.minute,
      utc: hhmm(slot.hour, slot.minute),
    })),
    text: times.length
      ? `自动刷新：每天 ${times.length} 次全量 API 抓取（UTC ${times.join(' / ')}），另有每小时增量（每小时第 ${config.hourlyMinute} 分）`
      : '',
  };
}

module.exports = {
  schedulerConfig,
  utcKeys,
  dueJobs,
  markDailySlot,
  describeSchedule,
  hhmm,
};
