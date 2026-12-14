'use strict';

/**
 * 联盟营销（AMS）那一格的状态：平台还没结算 ≠ 漏抓。
 *
 * 起因（2026-12-07）：Redragon Indonesia OS 的漏斗页上，
 * 12-06 的 AMS 八个格子全是「—」，用户问「为啥没有同步」。
 *
 * 实测（生产真令牌问 AMS 端点）：
 *   12-07 → 「cannot be later than latest data date」
 *   12-06 → 「cannot be later than latest data date」
 *   12-05 → 真实数据（sales 6206404 / orders 24 / clicks 560）
 * 库里 12-05 那行的 synced_at 是 12-07 02:34 —— 平台晚约两天才落库。
 *
 * 所以「—」必须写明是「待结算」，不能留一个会被读成 0 的横杠。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const {
  DAY_STATUS, STATUS_TEXT, classifyAffiliateDay, buildDayStatus,
} = require('../src/data-gap-status');
const { METRIC_FLAG_KEYS } = require('../src/shop-funnel');

const TODAY = '2026-12-07';

test('平台结算日之后的格子标「待结算」，不是「未同步」', () => {
  const status = classifyAffiliateDay({
    date: '2026-12-06', present: false, latestDate: '2026-12-05', today: TODAY,
  });
  assert.equal(status, DAY_STATUS.PENDING_SETTLEMENT);
  assert.equal(STATUS_TEXT[status].label, '待结算');
});

test('已经有数的那天是 ok', () => {
  const status = classifyAffiliateDay({
    date: '2026-12-05', present: true, latestDate: '2026-12-05', today: TODAY,
  });
  assert.equal(status, DAY_STATUS.OK);
});

test('结算日之前的空格是真漏了，标「未同步」', () => {
  const status = classifyAffiliateDay({
    date: '2026-12-03', present: false, latestDate: '2026-12-05', today: TODAY,
  });
  assert.equal(status, DAY_STATUS.NOT_SYNCED);
});

test('从没接过 AMS 的店不算缺口', () => {
  const status = classifyAffiliateDay({
    date: '2026-12-06', present: false, latestDate: null, today: TODAY,
  });
  assert.equal(status, DAY_STATUS.NOT_EXPECTED);
});

test('未来的日期不归它管', () => {
  const status = classifyAffiliateDay({
    date: '2026-12-09', present: false, latestDate: '2026-12-05', today: TODAY,
  });
  assert.equal(status, DAY_STATUS.NOT_EXPECTED);
});

test('buildDayStatus 会给每一天带上 affiliate 状态', () => {
  const days = [
    { eventDate: '2026-12-05', affiliatePresent: true },
    { eventDate: '2026-12-06', affiliatePresent: false },
    { eventDate: '2026-12-07', affiliatePresent: false },
  ];
  const { byDate } = buildDayStatus({
    days, today: TODAY, firstHealthDate: null, affiliateLatestDate: '2026-12-05',
  });
  assert.equal(byDate['2026-12-05'].affiliate, DAY_STATUS.OK);
  assert.equal(byDate['2026-12-06'].affiliate, DAY_STATUS.PENDING_SETTLEMENT);
  assert.equal(byDate['2026-12-07'].affiliate, DAY_STATUS.PENDING_SETTLEMENT);
});

test('联盟营销那八个指标都挂到 affiliate 缺口标记上', () => {
  for (const key of [
    'affiliateGmv', 'affiliateOrders', 'affiliateCommission', 'affiliateRoas',
    'affiliateFreeSamples', 'affiliateContentViews', 'affiliateContentViewers',
    'affiliateProductClicks',
  ]) {
    assert.equal(METRIC_FLAG_KEYS[key], 'affiliate', `${key} 没有挂上缺口标记`);
  }
});

// ★ 直播组：没接 Brand Portal vs 当天没开播 ——
//   用户反馈「Redragon Indonesia OS 的 livestream 应用已经授权了，
//   为啥提示还需要授权」—— 标签必须写清要授权的是**哪个应用**。
test('直播组缺数：没接 Brand Portal 说「需 Brand Portal」，接了但没数说「当天无直播」', () => {
  const { buildDayStatus, DAY_STATUS, STATUS_TEXT } = require('../src/data-gap-status');
  const days = [{ eventDate: '2026-12-06', livePresent: false }];

  const notConnected = buildDayStatus({
    days, today: '2026-12-07', firstHealthDate: null, brandPortalAuthorized: false,
  });
  assert.equal(notConnected.byDate['2026-12-06'].livestream, DAY_STATUS.NEEDS_BRAND_PORTAL);
  assert.equal(STATUS_TEXT[DAY_STATUS.NEEDS_BRAND_PORTAL].label, '需 Brand Portal');
  assert.match(STATUS_TEXT[DAY_STATUS.NEEDS_BRAND_PORTAL].hint, /直播应用.*也不够/,
    '提示必须说明「直播应用授权了也不够」');

  const connected = buildDayStatus({
    days, today: '2026-12-07', firstHealthDate: null, brandPortalAuthorized: true,
  });
  assert.equal(connected.byDate['2026-12-06'].livestream, DAY_STATUS.NO_LIVESTREAM);
  assert.equal(STATUS_TEXT[DAY_STATUS.NO_LIVESTREAM].label, '当天无直播');
});
