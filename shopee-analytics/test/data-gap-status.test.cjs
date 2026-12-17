'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  DAY_STATUS,
  STATUS_TEXT,
  isoDay,
  addDays,
  enumerateDays,
  classifyDay,
  buildDayStatus,
  detectHealthGaps,
} = require('../src/data-gap-status');

test('date helpers stay in ISO form and walk whole days', () => {
  assert.equal(isoDay('2026-12-01T03:00:00Z'), '2026-12-01');
  assert.equal(isoDay(null), null);
  assert.equal(isoDay('nope'), null);
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(addDays('2026-12-01', -1), '2026-11-30');
  assert.deepEqual(enumerateDays('2026-11-29', '2026-12-01'), [
    '2026-11-29', '2026-11-30', '2026-12-01',
  ]);
  assert.deepEqual(enumerateDays('2026-12-02', '2026-12-01'), []);
});

test('classifyDay: only a past gap inside coverage is unrecoverable', () => {
  const today = '2026-12-07';
  const first = '2026-11-03';
  assert.equal(classifyDay({ date: '2026-11-30', present: true, firstDate: first, today }), DAY_STATUS.OK);
  // 接入之前不是缺口，是从来没有过
  assert.equal(classifyDay({ date: '2026-10-20', present: false, firstDate: first, today }), DAY_STATUS.NOT_EXPECTED);
  // 从没抓到过读数 = 没接入，不是漏抓
  assert.equal(classifyDay({ date: '2026-12-01', present: false, firstDate: null, today }), DAY_STATUS.NOT_EXPECTED);
  // 未来
  assert.equal(classifyDay({ date: '2026-12-08', present: false, firstDate: first, today }), DAY_STATUS.NOT_EXPECTED);
  // 今天还来得及
  assert.equal(classifyDay({ date: today, present: false, firstDate: first, today }), DAY_STATUS.PENDING);
  // 过去的日子，端点不给历史 —— 永久缺口
  assert.equal(classifyDay({ date: '2026-11-29', present: false, firstDate: first, today }), DAY_STATUS.UNRECOVERABLE);
  assert.equal(classifyDay({ date: '2026-12-01', present: false, firstDate: first, today }), DAY_STATUS.UNRECOVERABLE);
});

test('buildDayStatus marks 11/29 and 12/01 as unrecoverable, others ok', () => {
  const days = [
    { eventDate: '2026-11-29', healthPresent: false, visitorPresent: false, livePresent: false },
    { eventDate: '2026-11-30', healthPresent: true, visitorPresent: false, livePresent: false },
    { eventDate: '2026-12-01', healthPresent: false, visitorPresent: false, livePresent: false },
    { eventDate: '2026-12-07', healthPresent: false, visitorPresent: false, livePresent: false },
  ];
  const { byDate, healthGaps } = buildDayStatus({
    days, today: '2026-12-07', firstHealthDate: '2026-11-03',
  });
  assert.equal(byDate['2026-11-29'].shopHealth, DAY_STATUS.UNRECOVERABLE);
  assert.equal(byDate['2026-11-30'].shopHealth, DAY_STATUS.OK);
  assert.equal(byDate['2026-12-01'].shopHealth, DAY_STATUS.UNRECOVERABLE);
  assert.equal(byDate['2026-12-07'].shopHealth, DAY_STATUS.PENDING);
  assert.deepEqual(healthGaps.unrecoverableDates, ['2026-11-29', '2026-12-01']);
  assert.deepEqual(healthGaps.pendingDates, ['2026-12-07']);
  assert.equal(healthGaps.gapCount, 2);
  // 访客与直播两组缺数时写明需要授权 Brand Portal，而不是留一个「—」
  for (const date of Object.keys(byDate)) {
    assert.equal(byDate[date].visitor, DAY_STATUS.NEEDS_BRAND_PORTAL);
    assert.equal(byDate[date].livestream, DAY_STATUS.NEEDS_BRAND_PORTAL);
  }
  assert.equal(byDate['2026-11-30'].visitorPresent, undefined);
});

test('buildDayStatus leaves a shop that never had a reading unmarked', () => {
  const { byDate, healthGaps } = buildDayStatus({
    days: [{ eventDate: '2026-12-01', healthPresent: false }],
    today: '2026-12-07', firstHealthDate: null,
  });
  assert.equal(byDate['2026-12-01'].shopHealth, DAY_STATUS.NOT_EXPECTED);
  assert.equal(healthGaps.gapCount, 0);
});

test('detectHealthGaps finds the holes but does not flag today', () => {
  const gap = detectHealthGaps({
    today: '2026-12-07',
    firstDataDate: '2026-11-03',
    presentDates: ['2026-11-30', '2026-12-02', '2026-12-03', '2026-12-05', '2026-12-06', '2026-12-07'],
    lookbackDays: 7,
  });
  assert.equal(gap.checkedFrom, '2026-11-30');
  assert.equal(gap.checkedTo, '2026-12-06');
  assert.deepEqual(gap.missingDates, ['2026-12-01', '2026-12-04']);
  assert.equal(gap.yesterdayMissing, false);
});

test('detectHealthGaps raises the flag when yesterday itself is missing', () => {
  const gap = detectHealthGaps({
    today: '2026-12-07',
    firstDataDate: '2026-11-03',
    presentDates: ['2026-11-30', '2026-12-02', '2026-12-03', '2026-12-05'],
    lookbackDays: 7,
  });
  assert.equal(gap.yesterdayMissing, true);
  assert.ok(gap.missingDates.includes('2026-12-06'));
});

test('detectHealthGaps does not call "never connected" a gap', () => {
  const gap = detectHealthGaps({
    today: '2026-12-07', firstDataDate: null, presentDates: [],
  });
  assert.deepEqual(gap.missingDates, []);
  assert.equal(gap.yesterdayMissing, false);
});

test('detectHealthGaps does not punish a shop that only connected today', () => {
  const gap = detectHealthGaps({
    today: '2026-12-07', firstDataDate: '2026-12-07', presentDates: ['2026-12-07'],
  });
  assert.deepEqual(gap.missingDates, []);
  assert.equal(gap.yesterdayMissing, false);
});

test('STATUS_TEXT gives every visible status a label and a hint', () => {
  for (const status of [DAY_STATUS.PENDING, DAY_STATUS.UNRECOVERABLE,
    DAY_STATUS.NEEDS_BRAND_PORTAL, DAY_STATUS.NOT_SYNCED]) {
    assert.ok(STATUS_TEXT[status].label.length > 0);
    assert.ok(STATUS_TEXT[status].hint.length > 0);
  }
});
