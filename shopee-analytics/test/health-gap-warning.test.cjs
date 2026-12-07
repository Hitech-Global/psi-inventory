'use strict';

/**
 * 数据状态页必须在「漏抓的次日」把店铺健康缺口报出来。
 *
 * 这个端点只返回当期/上期两个滚动读数，漏一天就永久丢一天。
 * 所以告警的关键不是「有没有空洞」，而是「昨天是不是没抓到」——
 * 昨天缺抓要立刻(error)提醒人去查同步，更早的空洞只是(warning)记录。
 * 「昨天」还得按店铺自己的时区算，跨时区的店才不会误报。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const { buildSystemWarnings } = require('../src/data-quality');

// 2026-12-07T02:00:00Z 在 Asia/Jakarta(UTC+7) 是当地 12-07 09:00，
// 所以「今天」= 12-07、「昨天」= 12-06。
const now = new Date('2026-12-07T02:00:00Z');

function statusWith(presentDates, timezone = 'Asia/Jakarta') {
  return {
    sources: [],
    tokens: [],
    healthCoverageRaw: { timezone, presentDates },
  };
}

function gapWarning(status, when = now) {
  return buildSystemWarnings(status, when)
    .find(warning => warning.code === 'SHOP_HEALTH_DAY_GAP');
}

test('昨天缺抓 -> error 级告警，列出缺的日期并说明无法回溯', () => {
  const warning = gapWarning(statusWith([
    '2026-11-30', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05',
  ]));
  assert.ok(warning, '昨天(12-06)没有读数，必须告警');
  assert.equal(warning.severity, 'error');
  assert.equal(warning.source, 'SHOP_HEALTH');
  assert.match(warning.message, /2026-12-01/);
  assert.match(warning.message, /2026-12-06/);
  assert.match(warning.message, /昨天/);
  assert.match(warning.message, /无法回溯/);
  assert.match(warning.message, /立即检查每日同步/);
});

test('只有更早的空洞 -> warning，不误报成昨天缺抓', () => {
  const warning = gapWarning(statusWith([
    '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05', '2026-12-06',
  ]));
  assert.ok(warning);
  assert.equal(warning.severity, 'warning');
  assert.match(warning.message, /2026-12-04/);
  assert.doesNotMatch(warning.message, /立即检查每日同步/);
});

test('检查窗口内每天都有读数 -> 不报缺口', () => {
  const days = [
    '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03',
    '2026-12-04', '2026-12-05', '2026-12-06',
  ];
  assert.equal(gapWarning(statusWith(days)), undefined);
});

test('从没接入（一条读数都没有）不报永久缺口', () => {
  // 归「未连接 ERP / 未同步」管，不能说成「丢了一天」。
  assert.equal(gapWarning(statusWith([])), undefined);
});

test('刚接入的店不因接入前的日子被罚', () => {
  assert.equal(gapWarning(statusWith(['2026-12-07'])), undefined);
});

test('没有 healthCoverageRaw 时保持旧行为，不新增告警', () => {
  const warnings = buildSystemWarnings({ sources: [], tokens: [] }, now);
  assert.ok(!warnings.some(warning => warning.code === 'SHOP_HEALTH_DAY_GAP'));
});

test('「昨天」按店铺时区算，不是服务器 UTC', () => {
  // UTC 12-06 20:00 = 雅加达 12-07 03:00。
  // 12-05 缺、12-06 有读数：
  //   UTC 视角「昨天」= 12-05(缺) -> error
  //   雅加达视角「昨天」= 12-06(有) -> warning
  const lateNight = new Date('2026-12-06T20:00:00Z');
  const presentDates = [
    '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02',
    '2026-12-03', '2026-12-04', '2026-12-06',
  ];
  const utc = gapWarning(statusWith(presentDates, 'UTC'), lateNight);
  const jakarta = gapWarning(statusWith(presentDates, 'Asia/Jakarta'), lateNight);
  assert.ok(utc && jakarta);
  assert.equal(utc.severity, 'error', 'UTC 视角昨天缺抓');
  assert.equal(jakarta.severity, 'warning', '雅加达视角昨天有读数');
});
