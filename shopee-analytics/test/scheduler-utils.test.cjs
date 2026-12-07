'use strict';

const assert = require('assert');
const {
  schedulerConfig,
  dueJobs,
  utcKeys,
  markDailySlot,
  describeSchedule,
  hhmm,
} = require('../src/scheduler-utils');

const config = schedulerConfig({
  SHOPEE_SYNC_HOURLY_MINUTE: '10',
  SHOPEE_SYNC_DAILY_UTC_HOUR: '2',
  SHOPEE_SYNC_DAILY_UTC_MINUTE: '30',
  SHOPEE_SYNC_RUN_ON_START: 'YES',
});
assert.strictEqual(config.hourlyMinute, 10);
assert.strictEqual(config.dailyUtcHour, 2);
assert.strictEqual(config.runOnStart, true);
// 默认就是用户要求的「每天两次全量刷新」。
assert.strictEqual(config.dailyTimes, 2);
assert.deepStrictEqual(config.dailySlots, [
  { hour: 2, minute: 30 },
  { hour: 10, minute: 30 },
]);
assert.strictEqual(hhmm(2, 30), '02:30');

assert.deepStrictEqual(
  utcKeys(new Date('2026-09-18T02:31:00Z')),
  { date: '2026-09-18', hourKey: '2026-09-18T02', minute: 31, hour: 2 },
);

// 第一时段到点：daily 优先，hourly 被压住。
assert.deepStrictEqual(
  dueJobs(
    new Date('2026-09-18T02:31:00Z'),
    config,
    { lastHourlyKey: null, lastDailySlots: [] },
  ),
  [{ mode: 'daily', key: '2026-09-18#0', slotIndex: 0, primary: true }],
);

// 第一时段还没跑时，到了第二时段也只报当前这一轮（不会连补两轮）。
assert.deepStrictEqual(
  dueJobs(
    new Date('2026-09-18T10:31:00Z'),
    config,
    { lastHourlyKey: null, lastDailySlots: [] },
  ),
  [{ mode: 'daily', key: '2026-09-18#1', slotIndex: 1, primary: false }],
);

// 第一时段已跑完，第二时段到点 → 第二次全量。
assert.deepStrictEqual(
  dueJobs(
    new Date('2026-09-18T10:31:00Z'),
    config,
    { lastHourlyKey: null, lastDailySlots: ['2026-09-18#0'] },
  ),
  [{ mode: 'daily', key: '2026-09-18#1', slotIndex: 1, primary: false }],
);

// 两个时段都跑完 → 当天不再有 daily，只剩每小时增量。
assert.deepStrictEqual(
  dueJobs(
    new Date('2026-09-18T10:31:00Z'),
    config,
    { lastHourlyKey: null, lastDailySlots: ['2026-09-18#0', '2026-09-18#1'] },
  ),
  [{ mode: 'hourly', key: '2026-09-18T10' }],
);

// 两个时段之间、第一时段已跑 → 正常走 hourly。
assert.deepStrictEqual(
  dueJobs(
    new Date('2026-09-18T03:11:00Z'),
    config,
    { lastHourlyKey: null, lastDailySlots: ['2026-09-18#0'] },
  ),
  [{ mode: 'hourly', key: '2026-09-18T03' }],
);

// 同一时段的同一天不会重复触发；该小时的 hourly 也已被 daily 压掉。
assert.deepStrictEqual(
  dueJobs(
    new Date('2026-09-18T02:45:00Z'),
    config,
    { lastHourlyKey: '2026-09-18T02', lastDailySlots: ['2026-09-18#0'] },
  ),
  [],
);

// 跨天：key 带日期，昨天跑过不影响今天。
assert.deepStrictEqual(
  dueJobs(
    new Date('2026-09-19T02:31:00Z'),
    config,
    { lastHourlyKey: null, lastDailySlots: ['2026-09-18#0', '2026-09-18#1'] },
  ),
  [{ mode: 'daily', key: '2026-09-19#0', slotIndex: 0, primary: true }],
);

// 设 1 可退回旧行为：10:31 不再有第二次 daily。
const once = schedulerConfig({
  SHOPEE_SYNC_DAILY_TIMES: '1',
  SHOPEE_SYNC_HOURLY_MINUTE: '10',
});
assert.deepStrictEqual(once.dailySlots, [{ hour: 2, minute: 30 }]);
assert.deepStrictEqual(
  dueJobs(new Date('2026-09-18T10:31:00Z'), once, { lastHourlyKey: '2026-09-18T10', lastDailySlots: ['2026-09-18#0'] }),
  [],
);

// 第二时段可自定义，且按时间排序（slotIndex 0 恒为当天最早）。
const custom = schedulerConfig({
  SHOPEE_SYNC_DAILY_UTC_HOUR: '14',
  SHOPEE_SYNC_DAILY_UTC_MINUTE: '15',
  SHOPEE_SYNC_DAILY_UTC_HOUR_2: '1',
  SHOPEE_SYNC_DAILY_UTC_MINUTE_2: '5',
});
assert.deepStrictEqual(custom.dailySlots, [
  { hour: 1, minute: 5 },
  { hour: 14, minute: 15 },
]);
assert.deepStrictEqual(
  dueJobs(new Date('2026-09-18T01:06:00Z'), custom, { lastHourlyKey: null, lastDailySlots: [] }),
  [{ mode: 'daily', key: '2026-09-18#0', slotIndex: 0, primary: true }],
);

// 两个时段撞在同一分钟必须报错，否则会静默退化成一天一次。
assert.throws(
  () => schedulerConfig({
    SHOPEE_SYNC_DAILY_UTC_HOUR: '2',
    SHOPEE_SYNC_DAILY_UTC_MINUTE: '30',
    SHOPEE_SYNC_DAILY_UTC_HOUR_2: '2',
    SHOPEE_SYNC_DAILY_UTC_MINUTE_2: '30',
  }),
  /must not be identical/,
);

// 状态记录：去重、清理跨天 key、同步 lastDailyDate。
const state = { lastDailySlots: ['2026-09-18#0'], lastDailyDate: null };
markDailySlot(state, '2026-09-18#1', new Date('2026-09-18T10:31:00Z'));
assert.deepStrictEqual(state.lastDailySlots, ['2026-09-18#0', '2026-09-18#1']);
assert.strictEqual(state.lastDailyDate, '2026-09-18');
markDailySlot(state, '2026-09-18#1', new Date('2026-09-18T10:45:00Z'));
assert.deepStrictEqual(state.lastDailySlots, ['2026-09-18#0', '2026-09-18#1']);
markDailySlot(state, '2026-09-19#0', new Date('2026-09-19T02:31:00Z'));
assert.deepStrictEqual(state.lastDailySlots, ['2026-09-19#0']);
assert.strictEqual(state.lastDailyDate, '2026-09-19');

// 状态页摘要：让「每天两次」在系统里可见。
const summary = describeSchedule(config);
assert.strictEqual(summary.dailyRunsPerDay, 2);
assert.deepStrictEqual(summary.slots.map(slot => slot.utc), ['02:30', '10:30']);
assert.match(summary.text, /每天 2 次全量 API 抓取/);
assert.match(summary.text, /UTC 02:30 \/ 10:30/);
assert.match(summary.text, /每小时增量/);
assert.strictEqual(describeSchedule(once).dailyRunsPerDay, 1);

console.log('shopee scheduler utility tests: ok');
